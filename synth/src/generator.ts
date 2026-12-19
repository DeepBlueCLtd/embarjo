/**
 * Synthetic trip generator (V-04, D-12, decision record 0007). Produces, per sensor pack, a
 * sequence of CSV files as the recorder writes them (CON-03): a header repeated in every
 * file, files closed at a maximum row count and numbered in sequence, 1 Hz rows of UTC
 * time, WGS84 lat/lon and the pack's measurements. Every pack carries the same
 * instruments (the same columns) on the same vehicle; packs may start at different times
 * and their clocks may be offset by a fraction of a second.
 *
 * Every trip is SYNTHETIC. Planted features and awkward cases are listed in a ground-truth
 * record so tests and the demo can check they are found. Output is deterministic for a
 * given spec (seeded).
 */

/** Pack ids are the lower-cased file-name prefix: PACK1_0001.csv is pack1. */
export type PackId = string;

export interface PlantedFront {
  kind: 'front';
  /** Seconds after trip start at which the front is crossed. */
  at: number;
  /** Temperature change across the front, °C. */
  deltaT: number;
  /** Width of the transition in seconds. */
  width: number;
}

/** Awkward cases. "First pack" is pack1; "last pack" is the highest-numbered pack. */
export interface AwkwardCases {
  /** Seconds the last pack starts after the others (a pack starting late). */
  lateStart?: number;
  /** A gap of this many seconds after the first pack's file N (1-based). */
  gapAfterFile?: { file: number; seconds: number };
  /** The first pack's file N+1 starts by repeating the last K rows of file N exactly. */
  exactRepeatsAfterFile?: { file: number; rows: number };
  /** Lines in a first-pack file that cannot be read (quarantined). */
  badLines?: { file: number; afterRow: number; text: string }[];
  /** A last-pack row whose time goes backwards (quarantined). */
  outOfOrder?: { file: number; afterRow: number };
}

export interface TripSpec {
  /** Folder name for the trip. Not part of identity: the import label is (CON-03). */
  folder: string;
  label: string;
  start: string;
  durationSeconds: number;
  lat: number;
  lon: number;
  /** Initial heading, degrees true. */
  heading: number;
  /** Speed over ground, m/s. */
  speed: number;
  /** Rows per file before the recorder opens the next. */
  rowsPerFile: number;
  /** Number of sensor packs (2 or more expected). */
  packs: number;
  /** Clock offset of each pack after the first, seconds (e.g. 0.4); default 0. */
  packOffsets?: number[];
  seed: number;
  fronts: PlantedFront[];
  awkward: AwkwardCases;
}

export interface SynthFile {
  pack: PackId;
  /** File name, e.g. PACK1_0001.csv. */
  name: string;
  text: string;
}

export interface GroundTruth {
  synthetic: true;
  folder: string;
  label: string;
  start: string;
  end: string;
  fronts: { time_start: string; time_end: string; lat: number; lon: number; deltaT: number }[];
  packs: PackId[];
  awkward: {
    lateStart: { pack: PackId; seconds: number } | null;
    gaps: { pack: PackId; after_file: string; seconds: number }[];
    exactRepeats: { pack: PackId; file: string; rows: number }[];
    quarantined: { pack: PackId; file: string; line: number }[];
  };
}

/** The one header every pack writes (all packs carry the same instruments, CON-03). */
export const HEADER = [
  'Time',
  'Latitude',
  'Longitude',
  'Temperature',
  'Conductivity',
  'Pressure',
  'Heading',
  'Speed',
  'Depth',
  'Mode',
];

const MODES = ['survey', 'transit', 'loiter'] as const;

/** Deterministic PRNG (mulberry32) with a Gaussian helper. */
export function rng(seed: number): { uniform: () => number; normal: () => number } {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = Math.max(uniform(), 1e-12);
    const v = uniform();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { uniform, normal };
}

const iso = (epoch: number) =>
  new Date(Math.round(epoch * 1000)).toISOString().replace('.000Z', 'Z');

/** The physical state of the vehicle and water at a second after trip start. */
export interface TrackState {
  lat: number;
  lon: number;
  heading: number;
  speed: number;
  depth: number;
  temperature: number;
  conductivity: number;
  pressure: number;
  mode: string;
}

/** Precompute track positions so lookups at any second are cheap and deterministic. */
function buildTrack(spec: TripSpec): {
  lat: Float64Array;
  lon: Float64Array;
  heading: Float64Array;
} {
  const n = spec.durationSeconds + 1;
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const heading = new Float64Array(n);
  const r = rng(spec.seed ^ 0x9e3779b9);
  let la = spec.lat;
  let lo = spec.lon;
  let h = spec.heading;
  let turnRate = 0;
  for (let i = 0; i < n; i++) {
    if (i % 1800 === 0) turnRate = (r.uniform() - 0.5) * 0.02; // gentle turns, deg/s
    h = (h + turnRate + 360) % 360;
    const rad = (h * Math.PI) / 180;
    la += (spec.speed * Math.cos(rad)) / 111_320;
    lo += (spec.speed * Math.sin(rad)) / (111_320 * Math.max(Math.cos((la * Math.PI) / 180), 0.05));
    if (lo > 180) lo -= 360;
    if (lo < -180) lo += 360;
    lat[i] = la;
    lon[i] = lo;
    heading[i] = h;
  }
  return { lat, lon, heading };
}

export function stateAt(
  spec: TripSpec,
  track: ReturnType<typeof buildTrack>,
  t: number,
  noise: () => number,
): TrackState {
  const depth = 100 - 90 * Math.cos((2 * Math.PI * t) / 1200); // yo-yo, 10..190 m, 20 min
  const surface = 12 - 0.00002 * t + Math.abs(spec.lat) * -0.05 + 4;
  let frontShift = 0;
  for (const f of spec.fronts)
    frontShift += (f.deltaT / 2) * (1 + Math.tanh((t - f.at) / (f.width / 4)));
  const temperature = surface + frontShift - 3 * (1 - Math.exp(-depth / 80)) + 0.01 * noise();
  const salinity = 35 + 0.05 * Math.sin(t / 5000);
  const conductivity =
    42.914 * (salinity / 35) * (1 + 0.0191 * (temperature - 15)) + 0.002 * noise();
  const phase = Math.floor(t / 3600) % MODES.length;
  return {
    lat: track.lat[t]!,
    lon: track.lon[t]!,
    heading: track.heading[t]!,
    speed: spec.speed + 0.05 * noise(),
    depth: depth + 0.05 * noise(),
    temperature,
    conductivity,
    pressure: depth * 1.0094 + 0.02 * noise(),
    mode: MODES[phase]!,
  };
}

const f = (x: number, d: number) => x.toFixed(d);

/** A pack's reading: the shared state with the pack's own small bias and position offset. */
function rowText(k: number, epoch: number, s: TrackState): string {
  const lat = s.lat + k * 2e-6; // packs a fraction of a metre apart on one vehicle
  const lon = s.lon - k * 2e-6;
  const temperature = s.temperature + 0.02 * k;
  return [
    iso(epoch),
    f(lat, 6),
    f(lon, 6),
    f(temperature, 4),
    f(s.conductivity, 4),
    f(s.pressure, 2),
    f(s.heading, 2),
    f(s.speed, 3),
    f(s.depth, 2),
    s.mode,
  ].join(',');
}

export const packId = (k: number): PackId => `pack${k + 1}`;

const fileName = (k: number, n: number) => `PACK${k + 1}_${String(n).padStart(4, '0')}.csv`;

/** Generate a trip: its files (per pack, in order) and its ground truth. */
export function generateTrip(spec: TripSpec): { files: SynthFile[]; truth: GroundTruth } {
  const start = Date.parse(spec.start) / 1000;
  const track = buildTrack(spec);
  const aw = spec.awkward;
  const last = spec.packs - 1;
  const truth: GroundTruth = {
    synthetic: true,
    folder: spec.folder,
    label: spec.label,
    start: iso(start),
    end: iso(start + spec.durationSeconds),
    fronts: spec.fronts
      .filter((fr) => fr.at < track.lat.length)
      .map((fr) => ({
        time_start: iso(start + fr.at - fr.width / 2),
        time_end: iso(start + fr.at + fr.width / 2),
        lat: Number(track.lat[fr.at]!.toFixed(5)),
        lon: Number(track.lon[fr.at]!.toFixed(5)),
        deltaT: fr.deltaT,
      })),
    packs: Array.from({ length: spec.packs }, (_v, k) => packId(k)),
    awkward: {
      lateStart: aw.lateStart ? { pack: packId(last), seconds: aw.lateStart } : null,
      gaps: [],
      exactRepeats: [],
      quarantined: [],
    },
  };
  const files: SynthFile[] = [];
  for (let k = 0; k < spec.packs; k++) {
    const pack = packId(k);
    const first = k === 0;
    const isLast = k === last && k > 0;
    const offset = k === 0 ? 0 : (spec.packOffsets?.[k - 1] ?? 0);
    const noise = rng(spec.seed + k + 1).normal;
    const header = HEADER.join(',');
    let t = isLast ? (aw.lateStart ?? 0) : 0;
    let fileNo = 1;
    let lines: string[] = [header];
    let rows: string[] = [];
    const flush = () => {
      files.push({ pack, name: fileName(k, fileNo), text: lines.join('\n') + '\n' });
      fileNo++;
      lines = [header];
    };
    while (t <= spec.durationSeconds) {
      const text = rowText(k, start + t + offset, stateAt(spec, track, t, noise));
      lines.push(text);
      rows.push(text);
      const rowInFile = lines.length - 1;
      if (first) {
        for (const bad of aw.badLines ?? []) {
          if (bad.file === fileNo && bad.afterRow === rowInFile) {
            lines.push(bad.text);
            truth.awkward.quarantined.push({ pack, file: fileName(k, fileNo), line: lines.length });
          }
        }
      }
      if (isLast && aw.outOfOrder?.file === fileNo && aw.outOfOrder.afterRow === rowInFile) {
        lines.push(
          rowText(k, start + t - 30 + offset, stateAt(spec, track, Math.max(t - 30, 0), noise)),
        );
        truth.awkward.quarantined.push({ pack, file: fileName(k, fileNo), line: lines.length });
      }
      t++;
      if (rowInFile >= spec.rowsPerFile && t <= spec.durationSeconds) {
        const closed = fileName(k, fileNo);
        const closedNo = fileNo;
        flush();
        if (first && aw.gapAfterFile?.file === closedNo) {
          t += aw.gapAfterFile.seconds;
          truth.awkward.gaps.push({ pack, after_file: closed, seconds: aw.gapAfterFile.seconds });
        }
        if (first && aw.exactRepeatsAfterFile?.file === closedNo) {
          const n = aw.exactRepeatsAfterFile.rows;
          lines.push(...rows.slice(-n));
          truth.awkward.exactRepeats.push({ pack, file: fileName(k, fileNo), rows: n });
        }
        rows = [];
      }
    }
    if (lines.length > 1) flush();
  }
  return { files, truth };
}
