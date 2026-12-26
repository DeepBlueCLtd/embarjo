/**
 * A SYNTHETIC trip made for the filter bench (VV-14): two sensor packs on a survey of six
 * straight legs, with readings placed and valued so that the awkward cases of filtering
 * can be seen: readings exactly on the edge of an area, missing values, and a divisor
 * that is zero. Its values are chosen to exercise filters; they are not a physical record.
 * Not real data.
 */
export const CASES_FOLDER = 'bench/filter-cases';
export const CASES_START = '2026-05-04T09:00:00Z';
export const LEGS = 6;
export const LEG_SECONDS = 300;
/** Degrees of longitude a pack moves each second: every reading sits on this lattice. */
export const STEP = 0.0005;
export const WEST = -16.2;
export const SOUTH = 48.5;
/** Degrees of latitude between legs, and by which the second pack lies north of the first. */
export const LEG_GAP = 0.01;
export const PACK_GAP = 0.003;

/** Seconds of pack 1 without a temperature, and the rhythm of pack 2's single gaps. */
export const MISSING = { from: 400, to: 460, everyNth: 97 };
/** Seconds at the start of each leg during which the speed is exactly zero. */
export const HOLD_SECONDS = 5;

const HEADER = 'Time,Latitude,Longitude,Temperature,Conductivity,Pressure,Heading,Speed,Depth,Mode';

/** One reading of the trip, before it is written as text. */
export interface CaseRow {
  second: number;
  lat: number;
  lon: number;
  temperature: number | null;
  depth: number;
  speed: number;
  mode: string;
}

/** The reading of a pack (1 or 2) at a second of the trip. */
export function caseRow(pack: 1 | 2, second: number): CaseRow {
  const leg = Math.floor(second / LEG_SECONDS);
  const along = second % LEG_SECONDS;
  const steps = leg % 2 === 0 ? along : LEG_SECONDS - along;
  const lon = Number((WEST + steps * STEP).toFixed(4));
  const lat = Number((SOUTH + leg * LEG_GAP + (pack === 2 ? PACK_GAP : 0)).toFixed(4));
  const warm = Math.exp(-(((lon + 16.12) / 0.03) ** 2 + ((lat - 48.53) / 0.015) ** 2));
  const missing =
    pack === 1
      ? second >= MISSING.from && second < MISSING.to
      : second % MISSING.everyNth === MISSING.everyNth - 1;
  const hold = along < HOLD_SECONDS;
  return {
    second,
    lat,
    lon,
    temperature: missing ? null : Number((11 + 2 * warm + 0.002 * (second % 7)).toFixed(3)),
    depth: Number((40 + 20 * Math.sin((2 * Math.PI * second) / 600)).toFixed(2)),
    speed: hold ? 0 : 1.5,
    mode: hold ? 'hold' : along < 20 ? 'turn' : 'survey',
  };
}

/** The trip's files: one CSV file for each pack. */
export function casesTrip(): { name: string; text: string }[] {
  const start = Date.parse(CASES_START) / 1000;
  return ([1, 2] as const).map((pack) => {
    const lines = [HEADER];
    for (let second = 0; second < LEGS * LEG_SECONDS; second++) {
      const r = caseRow(pack, second);
      const time = new Date((start + second) * 1000).toISOString().replace('.000Z', 'Z');
      const leg = Math.floor(second / LEG_SECONDS);
      lines.push(
        [
          time,
          r.lat.toFixed(4),
          r.lon.toFixed(4),
          r.temperature === null ? '' : r.temperature.toFixed(3),
          (41 + 0.05 * r.depth).toFixed(3),
          (1.01 * r.depth).toFixed(2),
          leg % 2 === 0 ? '90.00' : '270.00',
          r.speed.toFixed(3),
          r.depth.toFixed(2),
          r.mode,
        ].join(','),
      );
    }
    return { name: `PACK${pack}_0001.csv`, text: `${lines.join('\n')}\n` };
  });
}
