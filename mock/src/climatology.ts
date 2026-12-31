/**
 * SYNTHETIC climatology for the mock (FR-12, FR-16, FR-67, contract §2.8): a smooth
 * function of latitude, longitude, month and depth level on a 1° grid, standing in for
 * the scientists' NetCDF until their variable list arrives (R-01). Being a function, the
 * depth levels cost no stored data.
 */
import type { MappingEntry, MappingError } from '@embarjo/contracts';

export const CLIMATOLOGY_VARIABLES: Record<string, { unit: string; title: string }> = {
  temperature: { unit: '°C', title: 'Sea water temperature (synthetic monthly mean)' },
  salinity: { unit: '1', title: 'Practical salinity (synthetic monthly mean)' },
};

/** Depth levels, in metres below the surface (positive down): unevenly spaced. */
export const CLIMATOLOGY_LEVELS = [0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500];
/** North of this latitude there is no value below SHELF_DEPTH metres, as over a shallow sea. */
const SHELF_LAT = 60;
const SHELF_DEPTH = 100;

/**
 * The value at the level nearest `depth` (REF-21; the shallowest when none is given): no
 * value for a missing depth or one below the deepest level. Temperature falls towards
 * 4 °C with a 200 m scale and salinity rises by up to 0.3 with a 300 m scale, from the
 * surface value.
 */
export function climatologyValue(
  variable: string,
  lat: number,
  lon: number,
  month: number,
  depth: number | null = CLIMATOLOGY_LEVELS[0]!,
): number {
  const level = nearestLevel(CLIMATOLOGY_LEVELS, depth);
  if (level === null) return NaN;
  const surface = surfaceValue(variable, lat, lon, month);
  if (Math.floor(lat) + 0.5 > SHELF_LAT && level > SHELF_DEPTH) return NaN;
  if (variable === 'temperature') return round(4 + (surface - 4) * Math.exp(-level / 200));
  return round(surface + 0.3 * (1 - Math.exp(-level / 300)));
}

function surfaceValue(variable: string, lat: number, lon: number, month: number): number {
  // Use the 1° cell centre, as a gridded product would.
  const la = Math.floor(lat) + 0.5;
  const lo = Math.floor(lon) + 0.5;
  const season = Math.cos(((month - 8) / 12) * 2 * Math.PI) * (lat >= 0 ? 1 : -1);
  if (variable === 'temperature') {
    return round(
      Math.max(-1.8, 28 - 0.3 * Math.abs(la) + 2.5 * season + 0.4 * Math.sin((lo * Math.PI) / 60)),
    );
  }
  if (variable === 'salinity')
    return round(34.5 + 0.6 * Math.cos((la * Math.PI) / 90) + 0.1 * season);
  return NaN;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Unit spellings treated as the same unit (FR-17: spelling only, never conversion). */
const UNIT_ALIASES: Record<string, string> = {
  ...Object.fromEntries(
    [
      'degC',
      'deg_C',
      'deg C',
      'degree_C',
      'degrees_C',
      'degree_Celsius',
      'degrees_Celsius',
      'Celsius',
      'celsius',
    ].map((a) => [a, '°C']),
  ),
  ...Object.fromEntries(['PSU', 'psu', 'PSS-78', 'pss-78', 'PSS78'].map((a) => [a, '1'])),
};

export function sameUnit(a: string, b: string): boolean {
  const norm = (u: string) => UNIT_ALIASES[u.trim()] ?? u.trim();
  return norm(a) === norm(b);
}

/**
 * FR-17: every climatology variable a mapping names must be in the climatology in use, in
 * the parameter's unit. Errors carry the mapping line of the parameter.
 */
export function mappingProblems(
  entries: MappingEntry[],
  text: string,
  version: string,
): MappingError[] {
  const lines = new Map<string, number>();
  text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .forEach((raw, i) => {
      const name = (raw.split(',')[0] ?? '').trim();
      if (i > 0 && name && !lines.has(name)) lines.set(name, i + 1);
    });
  const errors: MappingError[] = [];
  for (const e of entries) {
    const v = e.climatology_variable;
    if (!v) continue;
    const line = lines.get(e.parameter) ?? 0;
    const known = CLIMATOLOGY_VARIABLES[v];
    if (!known)
      errors.push({
        line,
        reason: `climatology variable ${v} is not in the installed climatology (${version})`,
      });
    else if (!sameUnit(known.unit, e.unit))
      errors.push({
        line,
        reason: `${e.parameter} is in ${e.unit} but climatology variable ${v} is in ${known.unit}`,
      });
  }
  return errors;
}

/**
 * The level of a climatology with depth levels that answers for a depth (specification
 * REF-21): the nearest of the ascending `levels`, the deeper on a tie, the shallowest for
 * a depth above it, and none for a missing depth or one below the deepest level.
 */
export function nearestLevel(levels: number[], depth: number | null): number | null {
  if (depth === null || Number.isNaN(depth) || depth > levels[levels.length - 1]!) return null;
  let best = levels[0]!;
  for (const level of levels) if (Math.abs(level - depth) <= Math.abs(best - depth)) best = level;
  return best;
}
