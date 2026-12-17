/**
 * The mock's import steps (FR-04 to FR-06): group and order each sensor's file sequence,
 * check continuity, quarantine unreadable rows, drop exact repeats at file boundaries and
 * pair the sensors. Mirrors the service's build worker; shared vectors keep them aligned.
 */
import type {
  BoundaryIssue,
  DroppedRepeat,
  MappingEntry,
  QuarantinedRow,
  SensorSpan,
} from '@embarjo/contracts';
import { measuredName, RECORDER_INTERVAL_SECONDS, splitCsvLine, toIso } from '@embarjo/contracts';

export interface TripFile {
  name: string;
  text: string;
}

export interface SensorSeries {
  sensor: string;
  files: { name: string; hash: string; rows: number }[];
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
}

export interface ParsedTrip {
  sensors: SensorSeries[];
  quarantined: QuarantinedRow[];
  dropped: DroppedRepeat[];
  boundaries: BoundaryIssue[];
  totalRows: number;
}

/** At most two sensors are paired (FR-05, OQ-07). */
export const MAX_SENSORS = 2;

/**
 * Refusals checked before any row is read (preview, import and build alike): more than
 * two sensors (OQ-07), or two columns of one sensor that normalise to one name (OQ-06).
 */
export function tripShapeProblem(files: TripFile[]): { code: string; message: string } | null {
  const groups = groupFiles(files);
  const sensors = [...groups.keys()];
  if (sensors.length > MAX_SENSORS) {
    const extra = sensors.slice(MAX_SENSORS);
    return {
      code: 'TooManySensors',
      message: `files from ${sensors.length} sensors (${sensors.join(', ')}); at most ${MAX_SENSORS} are supported. Remove the files of ${extra.join(', ')}`,
    };
  }
  for (const [sensor, list] of groups) {
    for (const file of list) {
      const header = splitCsvLine(file.text.split(/\r?\n/, 1)[0] ?? '').map((h) => h.trim());
      const seen = new Map<string, string>();
      for (const h of header.slice(3)) {
        const name = measuredName(sensor, h);
        const other = seen.get(name);
        if (other !== undefined)
          return {
            code: 'ParameterNameClash',
            message: `${file.name}: columns "${other}" and "${h}" both become ${name}; rename one`,
          };
        seen.set(name, h);
      }
    }
  }
  return null;
}

/** Sensor and sequence number from a recorder file name, e.g. CTD_0003.csv. */
export function parseFileName(name: string): { sensor: string; seq: number } | null {
  const m = /^([A-Za-z][A-Za-z0-9]*)_(\d+)\.csv$/i.exec(name);
  return m ? { sensor: m[1]!.toLowerCase(), seq: Number(m[2]) } : null;
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Group files by sensor and order each sequence by its number. */
export function groupFiles(files: TripFile[]): Map<string, TripFile[]> {
  const groups = new Map<string, { seq: number; file: TripFile }[]>();
  for (const file of files) {
    const p = parseFileName(file.name);
    if (!p) continue;
    const list = groups.get(p.sensor) ?? [];
    list.push({ seq: p.seq, file });
    groups.set(p.sensor, list);
  }
  const out = new Map<string, TripFile[]>();
  for (const [sensor, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out.set(
      sensor,
      list.sort((a, b) => a.seq - b.seq).map((x) => x.file),
    );
  }
  return out;
}

const REPEAT_WINDOW = 64;

/** Parse one sensor's file sequence. Nothing is patched: bad rows are quarantined. */
export async function parseSensor(
  sensor: string,
  files: TripFile[],
  mapping: Map<string, MappingEntry>,
  quarantined: QuarantinedRow[],
  dropped: DroppedRepeat[],
  boundaries: BoundaryIssue[],
): Promise<SensorSeries> {
  const time: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  const numeric: Record<string, number[]> = {};
  const text: Record<string, (string | null)[]> = {};
  const fileInfo: SensorSeries['files'] = [];
  let lastTime = -Infinity;
  let previousTail = new Set<string>();
  let previousName = '';
  for (const file of files) {
    const lines = file.text.replace(/\r\n/g, '\n').split('\n');
    const header = splitCsvLine(lines[0] ?? '').map((h) => h.trim());
    const cols = header.slice(3).map((h) => {
      const name = measuredName(sensor, h);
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
      if (raw.trim() === '') continue;
      const line = i + 1;
      const cells = splitCsvLine(raw);
      const reject = (reason: string) => quarantined.push({ file: file.name, line, reason });
      if (cells.length !== header.length) {
        reject(`expected ${header.length} fields, found ${cells.length}`);
        continue;
      }
      const t = Date.parse(cells[0]!) / 1000;
      if (!Number.isFinite(t) || !cells[0]!.endsWith('Z')) {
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
            sensor,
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
    sensor,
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
  const sensors: SensorSeries[] = [];
  let totalRows = 0;
  for (const [sensor, list] of groupFiles(files)) {
    const s = await parseSensor(sensor, list, mapping, quarantined, dropped, boundaries);
    totalRows += s.time.length;
    sensors.push(s);
  }
  totalRows += quarantined.length + dropped.length;
  return { sensors, quarantined, dropped, boundaries, totalRows };
}

// Pairing ---------------------------------------------------------------------------------

export interface PairedData {
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
  spans: SensorSpan[];
  offsetWarning: string | null;
}

export const PAIR_TOLERANCE = 0.5;
export const OFFSET_WARNING_SECONDS = 0.2; // [proposed] FR-05

/**
 * FR-05: each row is matched to the other sensor's nearest reading within ±0.5 s; where
 * only one sensor has data the other's values are empty. Two sensors are supported; the
 * first (alphabetically) gives the row time and position where both are present.
 */
export function pairSensors(sensors: SensorSeries[]): PairedData {
  const [a, b] = sensors;
  if (!a) throw new Error('no sensor files found');
  const spans: SensorSpan[] = sensors.map((s) => ({
    sensor: s.sensor,
    time_start: s.time.length ? toIso(s.time[0]!) : null,
    time_end: s.time.length ? toIso(s.time[s.time.length - 1]!) : null,
    offset_start: null,
    offset_end: null,
  }));
  if (!b) {
    return {
      time: a.time,
      lat: a.lat,
      lon: a.lon,
      numeric: a.numeric,
      text: a.text,
      spans,
      offsetWarning: null,
    };
  }
  const rowsA: number[] = [];
  const rowsB: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.time.length || j < b.time.length) {
    const ta = i < a.time.length ? a.time[i]! : Infinity;
    const tb = j < b.time.length ? b.time[j]! : Infinity;
    if (Math.abs(ta - tb) <= PAIR_TOLERANCE) {
      // Prefer the nearer of b[j] and b[j+1] for a[i].
      const tb2 = j + 1 < b.time.length ? b.time[j + 1]! : Infinity;
      if (Math.abs(ta - tb2) < Math.abs(ta - tb)) {
        rowsA.push(-1);
        rowsB.push(j++);
        continue;
      }
      rowsA.push(i++);
      rowsB.push(j++);
    } else if (ta < tb) {
      rowsA.push(i++);
      rowsB.push(-1);
    } else {
      rowsA.push(-1);
      rowsB.push(j++);
    }
  }
  const n = rowsA.length;
  const time = new Float64Array(n);
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const offsets: number[] = [];
  for (let k = 0; k < n; k++) {
    const ia = rowsA[k]!;
    const ib = rowsB[k]!;
    const src = ia >= 0 ? a : b;
    const idx = ia >= 0 ? ia : ib;
    time[k] = src.time[idx]!;
    lat[k] = src.lat[idx]!;
    lon[k] = src.lon[idx]!;
    if (ia >= 0 && ib >= 0) offsets.push(b.time[ib]! - a.time[ia]!);
  }
  const pick = <T>(src: Record<string, T[] | Float64Array>, rows: number[], empty: T) =>
    Object.fromEntries(
      Object.entries(src).map(([name, arr]) => [
        name,
        rows.map((r) => (r >= 0 ? (arr[r] as T) : empty)),
      ]),
    );
  const numeric: Record<string, Float64Array> = {};
  for (const [name, arr] of Object.entries({
    ...pick(a.numeric, rowsA, NaN),
    ...pick(b.numeric, rowsB, NaN),
  })) {
    numeric[name] = Float64Array.from(arr as number[]);
  }
  const text = { ...pick(a.text, rowsA, null), ...pick(b.text, rowsB, null) } as Record<
    string,
    (string | null)[]
  >;
  let offsetWarning: string | null = null;
  if (offsets.length) {
    const k = Math.min(60, offsets.length);
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    const start = mean(offsets.slice(0, k));
    const end = mean(offsets.slice(-k));
    for (const s of spans) {
      s.offset_start = Number(start.toFixed(3));
      s.offset_end = Number(end.toFixed(3));
    }
    if (Math.abs(end - start) > OFFSET_WARNING_SECONDS) {
      offsetWarning = `pairing offset changed by ${(end - start).toFixed(2)} s between start and end of the overlap`;
    }
  }
  return { time, lat, lon, numeric, text, spans, offsetWarning };
}
