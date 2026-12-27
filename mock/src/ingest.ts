/**
 * The mock's import steps (FR-04 to FR-06): group and order each sensor pack's file
 * sequence, check continuity, quarantine unreadable rows, drop exact repeats at file
 * boundaries, and store one row per pack reading (FR-05, decision record 0007): packs are
 * never matched here. A pack is identified by the file-name prefix before the sequence
 * number (assumed until real files arrive). Mirrors the service's build worker; shared
 * fixtures keep them aligned.
 */
import type {
  BoundaryIssue,
  DroppedRepeat,
  MappingEntry,
  PackSpan,
  PreviewBoundary,
  QuarantinedRow,
  TripPreview,
} from '@embarjo/contracts';
import { measuredName, RECORDER_INTERVAL_SECONDS, splitCsvLine, toIso } from '@embarjo/contracts';

export interface TripFile {
  name: string;
  text: string;
}

export interface PackSeries {
  pack: string;
  files: { name: string; hash: string; rows: number }[];
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
}

export interface ParsedTrip {
  packs: PackSeries[];
  quarantined: QuarantinedRow[];
  dropped: DroppedRepeat[];
  boundaries: BoundaryIssue[];
  totalRows: number;
}

const headerNames = (file: TripFile) =>
  splitCsvLine(file.text.split(/\r?\n/, 1)[0] ?? '')
    .map((h) => h.trim())
    .slice(3)
    .map((h) => ({ header: h, name: measuredName(h) }));

/**
 * The mock holds files as text, so a file that is not UTF-8 reaches it with U+FFFD where
 * a byte could not be read. That character marks text to report (FR-69), as it does when
 * a UTF-8 file holds it.
 */
const notUtf8 = (line: string) => line.includes('\uFFFD');

/**
 * Refusals checked before any row is read (preview, import and build alike): a header
 * line that is not UTF-8 (FR-69), two columns that normalise to one name (OQ-06), or
 * packs that do not share the same columns (FR-02). Any number of packs is accepted
 * (decision record 0007).
 */
export function tripShapeProblem(files: TripFile[]): { code: string; message: string } | null {
  for (const list of groupFiles(files).values())
    for (const file of list)
      if (notUtf8(file.text.split('\n', 1)[0] ?? ''))
        return {
          code: 'NotUtf8',
          message:
            `${file.name}: the header line is not UTF-8 text, so its column names cannot be ` +
            'read; save the file as UTF-8 and import it again',
        };
  const columns = new Map<string, Set<string>>();
  for (const [pack, list] of groupFiles(files)) {
    const names = new Set<string>();
    for (const file of list) {
      const seen = new Map<string, string>();
      for (const { header: h, name } of headerNames(file)) {
        const other = seen.get(name);
        if (other !== undefined)
          return {
            code: 'ParameterNameClash',
            message: `${file.name}: columns "${other}" and "${h}" both become ${name}; rename one`,
          };
        seen.set(name, h);
      }
      for (const name of seen.keys()) names.add(name);
    }
    columns.set(pack, names);
  }
  const [first, ...rest] = [...columns.keys()];
  if (first === undefined) return null;
  const base = columns.get(first)!;
  for (const pack of rest) {
    const these = columns.get(pack)!;
    const onlyFirst = [...base].filter((n) => !these.has(n)).sort();
    const onlyThis = [...these].filter((n) => !base.has(n)).sort();
    if (onlyFirst.length || onlyThis.length) {
      const detail = [
        onlyFirst.length ? `${first} has ${onlyFirst.join(', ')}` : '',
        onlyThis.length ? `${pack} has ${onlyThis.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      return {
        code: 'PackColumnsDiffer',
        message: `sensor packs ${first} and ${pack} do not have the same columns (${detail}); every pack must carry the same instruments`,
      };
    }
  }
  return null;
}

/** Pack and sequence number from a recorder file name, e.g. PACK1_0003.csv. */
export function parseFileName(name: string): { pack: string; seq: number } | null {
  const m = /^([A-Za-z][A-Za-z0-9]*)_(\d+)\.csv$/i.exec(name);
  return m ? { pack: m[1]!.toLowerCase(), seq: Number(m[2]) } : null;
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Group files by pack and order each sequence by its number. */
export function groupFiles(files: TripFile[]): Map<string, TripFile[]> {
  const groups = new Map<string, { seq: number; file: TripFile }[]>();
  for (const file of files) {
    const p = parseFileName(file.name);
    if (!p) continue;
    const list = groups.get(p.pack) ?? [];
    list.push({ seq: p.seq, file });
    groups.set(p.pack, list);
  }
  const out = new Map<string, TripFile[]>();
  for (const [pack, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out.set(
      pack,
      list.sort((a, b) => a.seq - b.seq).map((x) => x.file),
    );
  }
  return out;
}

const REPEAT_WINDOW = 64;

/** Parse one pack's file sequence. Nothing is patched: bad rows are quarantined. */
export async function parsePack(
  pack: string,
  files: TripFile[],
  mapping: Map<string, MappingEntry>,
  quarantined: QuarantinedRow[],
  dropped: DroppedRepeat[],
  boundaries: BoundaryIssue[],
): Promise<PackSeries> {
  const time: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  const numeric: Record<string, number[]> = {};
  const text: Record<string, (string | null)[]> = {};
  const fileInfo: PackSeries['files'] = [];
  let lastTime = -Infinity;
  let previousTail = new Set<string>();
  let previousName = '';
  for (const file of files) {
    const lines = file.text.replace(/\r\n/g, '\n').split('\n');
    const header = splitCsvLine(lines[0] ?? '').map((h) => h.trim());
    const cols = header.slice(3).map((h) => {
      const name = measuredName(h);
      const kind = mapping.get(name)?.kind ?? 'continuous';
      return { name, numeric: kind === 'continuous' || kind === 'circular' };
    });
    for (const c of cols) {
      if (c.numeric) numeric[c.name] ??= new Array(time.length).fill(NaN);
      else text[c.name] ??= new Array(time.length).fill(null);
    }
    let rows = 0;
    let firstTimeInFile: number | null = null;
    let repeats = 0;
    const tail: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const raw = lines[i]!;
      const line = i + 1;
      const reject = (reason: string) => quarantined.push({ file: file.name, line, reason });
      if (notUtf8(raw)) {
        reject('line is not UTF-8 text');
        continue;
      }
      if (raw.trim() === '') continue;
      const cells = splitCsvLine(raw);
      if (cells.length !== header.length) {
        reject(`expected ${header.length} fields, found ${cells.length}`);
        continue;
      }
      const t = recorderTime(cells[0]!);
      if (t === null) {
        reject(`time "${cells[0]}" is not a UTC timestamp`);
        continue;
      }
      if (t <= lastTime) {
        if (rows === 0 && previousTail.has(raw)) {
          dropped.push({ file: file.name, line });
          repeats++;
          continue;
        }
        reject(`time ${cells[0]} does not increase`);
        continue;
      }
      // An empty position is not 0 (OQ-09): it quarantines the row.
      const la = cells[1]!.trim() === '' ? NaN : Number(cells[1]);
      const lo = cells[2]!.trim() === '' ? NaN : Number(cells[2]);
      if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
        reject('latitude or longitude is not a valid WGS84 position');
        continue;
      }
      const values: (number | string | null)[] = [];
      let bad: string | null = null;
      cols.forEach((c, k) => {
        const cell = cells[k + 3]!.trim();
        if (!c.numeric) values.push(cell === '' ? null : cell);
        else if (cell === '') values.push(NaN);
        else {
          const v = Number(cell);
          if (!Number.isFinite(v)) bad ??= `${header[k + 3]} value "${cell}" is not a number`;
          values.push(v);
        }
      });
      if (bad) {
        reject(bad);
        continue;
      }
      firstTimeInFile ??= t;
      if (rows === 0 && time.length > 0) {
        const gap = t - lastTime - RECORDER_INTERVAL_SECONDS;
        if (gap !== 0 || repeats > 0) {
          boundaries.push({
            pack,
            after_file: previousName,
            before_file: file.name,
            kind: gap > 0 ? 'gap' : 'overlap',
            seconds: gap > 0 ? gap : repeats,
            exact_repeats: repeats,
          });
        }
      }
      time.push(t);
      lat.push(la);
      lon.push(lo);
      cols.forEach((c, k) => {
        if (c.numeric) numeric[c.name]!.push(values[k] as number);
        else text[c.name]!.push(values[k] as string | null);
      });
      // Keep columns aligned when a later file lacks a column.
      for (const arr of Object.values(numeric)) if (arr.length < time.length) arr.push(NaN);
      for (const arr of Object.values(text)) if (arr.length < time.length) arr.push(null);
      lastTime = t;
      rows++;
      tail.push(raw);
      if (tail.length > REPEAT_WINDOW) tail.shift();
    }
    previousTail = new Set(tail);
    previousName = file.name;
    fileInfo.push({ name: file.name, hash: await sha256(file.text), rows });
  }
  return {
    pack,
    files: fileInfo,
    time: Float64Array.from(time),
    lat: Float64Array.from(lat),
    lon: Float64Array.from(lon),
    numeric: Object.fromEntries(Object.entries(numeric).map(([k, v]) => [k, Float64Array.from(v)])),
    text,
  };
}

export async function parseTrip(
  files: TripFile[],
  mapping: Map<string, MappingEntry>,
): Promise<ParsedTrip> {
  const quarantined: QuarantinedRow[] = [];
  const dropped: DroppedRepeat[] = [];
  const boundaries: BoundaryIssue[] = [];
  const packs: PackSeries[] = [];
  let totalRows = 0;
  for (const [pack, list] of groupFiles(files)) {
    const p = await parsePack(pack, list, mapping, quarantined, dropped, boundaries);
    totalRows += p.time.length;
    packs.push(p);
  }
  totalRows += quarantined.length + dropped.length;
  return { packs, quarantined, dropped, boundaries, totalRows };
}

// One row per pack reading ------------------------------------------------------------------

export interface Readings {
  time: Float64Array;
  pack: string[];
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
  spans: PackSpan[];
}

/** Order of two rows: by time, then pack id (code point order). */
const byTimeThenPack = (ta: number, pa: string, tb: number, pb: string) =>
  ta - tb || (pa < pb ? -1 : pa > pb ? 1 : 0);

/** FR-05: every pack's readings in one table keyed by (pack, time); packs are never matched. */
export function combinePacks(packs: PackSeries[]): Readings {
  if (!packs.length) throw new Error('no sensor pack files found');
  const spans: PackSpan[] = packs.map((p) => ({
    id: p.pack,
    time_start: p.time.length ? toIso(p.time[0]!) : null,
    time_end: p.time.length ? toIso(p.time[p.time.length - 1]!) : null,
    rows: p.time.length,
  }));
  const index: [number, number][] = [];
  packs.forEach((p, k) => p.time.forEach((_t, i) => index.push([k, i])));
  index.sort(([ka, ia], [kb, ib]) =>
    byTimeThenPack(packs[ka]!.time[ia]!, packs[ka]!.pack, packs[kb]!.time[ib]!, packs[kb]!.pack),
  );
  const take = (f: (p: PackSeries, i: number) => number) =>
    Float64Array.from(index, ([k, i]) => f(packs[k]!, i));
  const numNames = [...new Set(packs.flatMap((p) => Object.keys(p.numeric)))].sort();
  const txtNames = [...new Set(packs.flatMap((p) => Object.keys(p.text)))].sort();
  const numeric: Record<string, Float64Array> = {};
  for (const name of numNames) numeric[name] = take((p, i) => p.numeric[name]?.[i] ?? NaN);
  const text: Record<string, (string | null)[]> = {};
  for (const name of txtNames)
    text[name] = index.map(([k, i]) => packs[k]!.text[name]?.[i] ?? null);
  return {
    time: take((p, i) => p.time[i]!),
    pack: index.map(([k]) => packs[k]!.pack),
    lat: take((p, i) => p.lat[i]!),
    lon: take((p, i) => p.lon[i]!),
    numeric,
    text,
    spans,
  };
}

/**
 * A recorder time in seconds: YYYY-MM-DDTHH:MM:SS, an optional fraction, then Z. Nothing
 * looser is read as a time: a line taken for a later time than it holds would push the
 * good lines after it into quarantine.
 */
function recorderTime(cell: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(cell)) return null;
  const ms = Date.parse(cell);
  // Date.parse rolls 30 February into March and reads 24:00:00; neither is a recorder time.
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== cell.slice(0, 19))
    return null;
  return ms / 1000;
}

// Quick look (FR-02) --------------------------------------------------------------------------

/** The time of a data line, judged by its first field alone; null if blank or not UTC. */
function lineTime(raw: string): number | null {
  if (raw.trim() === '') return null;
  const cell = splitCsvLine(raw)[0] ?? '';
  return recorderTime(cell);
}

/**
 * What the preview shows, from each file's first and last timed line. Per pack, in id
 * order: files in order, the span, and a row count estimated from the recorder interval;
 * then the gaps and overlaps between one file's last time and the next file's first. No
 * other row is read, so quarantined rows and exact repeats are found only by the import.
 */
export function quickLook(files: TripFile[]): {
  packs: TripPreview['packs'];
  boundaries: PreviewBoundary[];
} {
  const packs: TripPreview['packs'] = [];
  const boundaries: PreviewBoundary[] = [];
  for (const [pack, list] of groupFiles(files)) {
    let start: number | null = null;
    let end: number | null = null;
    let rows = 0;
    let previous: { name: string; last: number } | null = null;
    for (const file of list) {
      const lines = file.text.split(/\r?\n/);
      let first: number | null = null;
      let last: number | null = null;
      for (let i = 1; i < lines.length && first === null; i++) first = lineTime(lines[i]!);
      for (let i = lines.length - 1; i >= 1 && last === null; i--) last = lineTime(lines[i]!);
      if (first === null || last === null) continue;
      if (previous) {
        const gap = first - previous.last - RECORDER_INTERVAL_SECONDS;
        if (gap !== 0)
          boundaries.push({
            pack,
            after_file: previous.name,
            before_file: file.name,
            kind: gap > 0 ? 'gap' : 'overlap',
            seconds: Math.abs(gap),
          });
      }
      start = start === null ? first : Math.min(start, first);
      end = end === null ? last : Math.max(end, last);
      rows += Math.max(0, Math.floor((last - first) / RECORDER_INTERVAL_SECONDS)) + 1;
      previous = { name: file.name, last };
    }
    packs.push({
      id: pack,
      files: list.map((f) => f.name),
      time_start: start === null ? null : toIso(start),
      time_end: end === null ? null : toIso(end),
      estimated_rows: rows,
    });
  }
  return { packs, boundaries };
}

/** How many numeric parameters the trip's headers name (for the size estimate). */
export function numericColumns(files: TripFile[], mapping: Map<string, MappingEntry>): number {
  const names = new Set(files.flatMap((f) => headerNames(f).map((h) => h.name)));
  return [...names].filter((n) => {
    const kind = mapping.get(n)?.kind ?? 'continuous';
    return kind === 'continuous' || kind === 'circular';
  }).length;
}
