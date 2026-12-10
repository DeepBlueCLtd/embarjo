/**
 * Map projections switchable at runtime (FR-35), including polar. The polar projections
 * are spherical polar stereographic, registered by hand so no projection library is
 * needed (offline, no GDAL). Not survey-grade: good for display, not for measurement.
 */
import Projection from 'ol/proj/Projection';
import { addCoordinateTransforms, addProjection, get as getProjection } from 'ol/proj';

const R = 6378137;
const D = Math.PI / 180;

function polar(code: string, north: boolean, lon0: number, trueLat: number): void {
  if (getProjection(code)) return;
  const k0 = (1 + Math.sin(Math.abs(trueLat) * D)) / 2;
  const s = north ? 1 : -1;
  const ext = 9_000_000;
  addProjection(
    new Projection({
      code,
      units: 'm',
      extent: [-ext, -ext, ext, ext],
      worldExtent: north ? [-180, 0, 180, 90] : [-180, -90, 180, 0],
    }),
  );
  addCoordinateTransforms(
    'EPSG:4326',
    code,
    ([lon, lat]) => {
      const rho = 2 * R * k0 * Math.tan(Math.PI / 4 - (s * lat! * D) / 2);
      const l = (lon! - lon0) * D;
      return [rho * Math.sin(l), -s * rho * Math.cos(l)];
    },
    ([x, y]) => {
      const rho = Math.hypot(x!, y!);
      const lat = s * (90 - (2 * Math.atan(rho / (2 * R * k0))) / D);
      const lon = lon0 + Math.atan2(x!, -s * y!) / D;
      return [((lon + 540) % 360) - 180, lat];
    },
  );
}

export const PROJECTIONS = [
  { id: 'EPSG:3857', label: 'Web Mercator' },
  { id: 'EPSG:4326', label: 'Equirectangular' },
  { id: 'polar-north', label: 'Polar stereographic (north)' },
  { id: 'polar-south', label: 'Polar stereographic (south)' },
] as const;
export type ProjectionId = (typeof PROJECTIONS)[number]['id'];

export function registerProjections(): void {
  polar('polar-north', true, -45, 70);
  polar('polar-south', false, 0, -71);
}

/** Choose a projection for a trip: polar above 75° latitude, otherwise Web Mercator. */
export function autoProjection(lat: number): ProjectionId {
  if (lat > 75) return 'polar-north';
  if (lat < -75) return 'polar-south';
  return 'EPSG:3857';
}

/** Whether a lon/lat ring can be drawn in a projection (drops the far pole's land). */
export function drawable(projection: ProjectionId, lats: number[]): boolean {
  if (projection === 'polar-north') return Math.max(...lats) > -60;
  if (projection === 'polar-south') return Math.min(...lats) < 60;
  return true;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}
