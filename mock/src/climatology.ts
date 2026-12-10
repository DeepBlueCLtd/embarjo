/**
 * SYNTHETIC climatology for the mock (FR-12, FR-16, contract §2.8): a smooth function of
 * latitude, longitude and month on a 1° grid, standing in for the scientists' NetCDF
 * until their variable list arrives (R-01).
 */
export const CLIMATOLOGY_VARIABLES: Record<string, { unit: string; title: string }> = {
  temperature: { unit: '°C', title: 'Sea water temperature (synthetic monthly mean)' },
  salinity: { unit: '1', title: 'Practical salinity (synthetic monthly mean)' },
};

export function climatologyValue(
  variable: string,
  lat: number,
  lon: number,
  month: number,
): number {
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
