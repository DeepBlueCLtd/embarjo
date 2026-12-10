/**
 * Synthetic trip generator (V-04, D-12, decision record 0003). Produces, per sensor, a
 * sequence of CSV files as the recorder writes them (CON-03): a header repeated in every
 * file, files closed at a maximum row count and numbered in sequence, 1 Hz rows of UTC
 * time, WGS84 lat/lon and the sensor's measurements.
 *
 * Every trip is SYNTHETIC. Planted features and awkward cases are listed in a ground-truth
 * record so tests and the demo can check they are found. Output is deterministic for a
 * given spec (seeded).
 */

export type SensorId = 'ctd' | 'nav';

export interface PlantedFront {
  kind: 'front';
  /** Seconds after trip start at which the front is crossed. */
  at: number;
  /** Temperature change across the front, °C. */
  deltaT: number;
  /** Width of the transition in seconds. */
  width: number;
}

export interface AwkwardCases {
  /** Seconds the nav sensor starts after the ctd sensor (sensor starting late). */
  navLateStart?: number;
  /** A gap of this many seconds after ctd file N (1-based). */
  ctdGapAfterFile?: { file: number; seconds: number };
  /** ctd file N+1 starts by repeating the last K rows of file N exactly. */
  ctdExactRepeatsAfterFile?: { file: number; rows: number };
  /** Lines in a ctd file that cannot be read (quarantined). */
  ctdBadLines?: { file: number; afterRow: number; text: string }[];
  /** A nav row whose time goes backwards (quarantined). */
  navOutOfOrder?: { file: number; afterRow: number };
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
  seed: number;
  fronts: PlantedFront[];
  awkward: AwkwardCases;
}

export interface SynthFile {
  sensor: SensorId;
  /** File name, e.g. CTD_0001.csv. */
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
  awkward: {
    navLateStartSeconds: number;
    gaps: { sensor: SensorId; after_file: string; seconds: number }[];
    exactRepeats: { sensor: SensorId; file: string; rows: number }[];
    quarantined: { sensor: SensorId; file: string; line: number }[];
  };
}

export const HEADERS: Record<SensorId, string[]> = {
  ctd: ['Time', 'Latitude', 'Longitude', 'Temperature', 'Conductivity', 'Pressure'],
  nav: ['Time', 'Latitude', 'Longitude', 'Heading', 'Speed', 'Depth', 'Mode'],
};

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

const iso = (epoch: number) => new Date(epoch * 1000).toISOString().replace('.000Z', 'Z');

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

function rowText(sensor: SensorId, epoch: number, s: TrackState): string {
  const common = `${iso(epoch)},${f(s.lat, 6)},${f(s.lon, 6)}`;
  return sensor === 'ctd'
    ? `${common},${f(s.temperature, 4)},${f(s.conductivity, 4)},${f(s.pressure, 2)}`
    : `${common},${f(s.heading, 2)},${f(s.speed, 3)},${f(s.depth, 2)},${s.mode}`;
}

const fileName = (sensor: SensorId, n: number) =>
  `${sensor.toUpperCase()}_${String(n).padStart(4, '0')}.csv`;

/** Generate a trip: its files (per sensor, in order) and its ground truth. */
export function generateTrip(spec: TripSpec): { files: SynthFile[]; truth: GroundTruth } {
  const start = Date.parse(spec.start) / 1000;
  const track = buildTrack(spec);
  const aw = spec.awkward;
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
    awkward: {
      navLateStartSeconds: aw.navLateStart ?? 0,
      gaps: [],
      exactRepeats: [],
      quarantined: [],
    },
  };
  const files: SynthFile[] = [];
  for (const sensor of ['ctd', 'nav'] as const) {
    const noise = rng(spec.seed + (sensor === 'ctd' ? 1 : 2)).normal;
    const header = HEADERS[sensor].join(',');
    let t = sensor === 'nav' ? (aw.navLateStart ?? 0) : 0;
    let fileNo = 1;
    let lines: string[] = [header];
    let rows: string[] = [];
    const flush = () => {
      files.push({ sensor, name: fileName(sensor, fileNo), text: lines.join('\n') + '\n' });
      fileNo++;
      lines = [header];
    };
    while (t <= spec.durationSeconds) {
      const text = rowText(sensor, start + t, stateAt(spec, track, t, noise));
      lines.push(text);
      rows.push(text);
      const rowInFile = lines.length - 1;
      if (sensor === 'ctd') {
        for (const bad of aw.ctdBadLines ?? []) {
          if (bad.file === fileNo && bad.afterRow === rowInFile) {
            lines.push(bad.text);
            truth.awkward.quarantined.push({
              sensor,
              file: fileName(sensor, fileNo),
              line: lines.length,
            });
          }
        }
      }
      if (
        sensor === 'nav' &&
        aw.navOutOfOrder?.file === fileNo &&
        aw.navOutOfOrder.afterRow === rowInFile
      ) {
        lines.push(
          rowText(sensor, start + t - 30, stateAt(spec, track, Math.max(t - 30, 0), noise)),
        );
        truth.awkward.quarantined.push({
          sensor,
          file: fileName(sensor, fileNo),
          line: lines.length,
        });
      }
      t++;
      if (rowInFile >= spec.rowsPerFile && t <= spec.durationSeconds) {
        const closed = fileName(sensor, fileNo);
        const closedNo = fileNo;
        flush();
        if (sensor === 'ctd' && aw.ctdGapAfterFile?.file === closedNo) {
          t += aw.ctdGapAfterFile.seconds;
          truth.awkward.gaps.push({
            sensor,
            after_file: closed,
            seconds: aw.ctdGapAfterFile.seconds,
          });
        }
        if (sensor === 'ctd' && aw.ctdExactRepeatsAfterFile?.file === closedNo) {
          const k = aw.ctdExactRepeatsAfterFile.rows;
          lines.push(...rows.slice(-k));
          truth.awkward.exactRepeats.push({ sensor, file: fileName(sensor, fileNo), rows: k });
        }
        rows = [];
      }
    }
    if (lines.length > 1) flush();
  }
  return { files, truth };
}
