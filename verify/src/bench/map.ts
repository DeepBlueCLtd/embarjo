/**
 * The bench's map: a plain canvas in which a degree of longitude is as wide as a degree
 * of latitude, with a graticule, the coastline the service serves, dragging, pinching and
 * taps. Each bench page paints its own layers under and over the coastline.
 */
export type LonLat = [number, number];

export interface MapHooks {
  /** Painted on the background, under the graticule and the coastline. */
  under?(g: CanvasRenderingContext2D): void;
  /** Painted last. */
  over?(g: CanvasRenderingContext2D): void;
  /** A touch or click that did not drag, in canvas pixels. */
  tap?(x: number, y: number): void;
}

const FINEST = 0.00001;
const COARSEST = 1.2;
const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60];

export interface BenchMap {
  view: { lon: number; lat: number; degPerPx: number };
  coastline: LonLat[][];
  px(lon: number, lat: number): [number, number];
  place(x: number, y: number): LonLat;
  /** The pixel box (left, top, width, height) of a cell about its centre. */
  rect(x: number, y: number, hx: number, hy: number): [number, number, number, number];
  zoom(factor: number, x?: number, y?: number): void;
  /** Show a box, with a margin; `least` is the smallest span shown, in degrees. */
  fit(west: number, south: number, east: number, north: number, least?: number): void;
  draw(): void;
}

export function createMap(
  canvas: HTMLCanvasElement,
  view: BenchMap['view'],
  hooks: MapHooks,
): BenchMap {
  const px = (lon: number, lat: number): [number, number] => [
    canvas.clientWidth / 2 + (lon - view.lon) / view.degPerPx,
    canvas.clientHeight / 2 - (lat - view.lat) / view.degPerPx,
  ];
  const place = (x: number, y: number): LonLat => [
    view.lon + (x - canvas.clientWidth / 2) * view.degPerPx,
    view.lat - (y - canvas.clientHeight / 2) * view.degPerPx,
  ];
  const map: BenchMap = {
    view,
    coastline: [],
    px,
    place,
    rect(x, y, hx, hy) {
      const [l, t] = px(x - hx, y + hy);
      const [r, b] = px(x + hx, y - hy);
      return [l, t, r - l, b - t];
    },
    zoom(factor, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
      const before = place(x, y);
      view.degPerPx = Math.min(COARSEST, Math.max(FINEST, view.degPerPx * factor));
      const after = place(x, y);
      view.lon += before[0] - after[0];
      view.lat += before[1] - after[1];
      draw();
    },
    fit(west, south, east, north, least = 1) {
      view.lon = (west + east) / 2;
      view.lat = (south + north) / 2;
      view.degPerPx = Math.min(
        COARSEST,
        Math.max(
          FINEST,
          (Math.max(east - west, least) * 1.3) / canvas.clientWidth,
          (Math.max(north - south, least) * 1.3) / canvas.clientHeight,
        ),
      );
      draw();
    },
    draw,
  };

  function draw(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#eaf2f8';
    g.fillRect(0, 0, w, h);
    hooks.under?.(g);

    // Graticule, with labels.
    const span = w * view.degPerPx;
    const step = STEPS.find((s) => span / s <= 8) ?? 60;
    const label = (v: number) => `${Number(v.toFixed(3))}°`;
    g.strokeStyle = 'rgba(27, 39, 51, 0.18)';
    g.fillStyle = '#5a6b7a';
    g.lineWidth = 1;
    g.font = '10px system-ui, sans-serif';
    const [west, north] = place(0, 0);
    const [east, south] = place(w, h);
    for (let i = Math.ceil(west / step); i * step <= east; i++) {
      const [x] = px(i * step, 0);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
      g.fillText(label(i * step), x + 2, h - 3);
    }
    for (let i = Math.ceil(south / step); i * step <= north; i++) {
      const [, y] = px(0, i * step);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      g.fillText(label(i * step), 2, y - 2);
    }

    // The coastline, from the service's own basemap collection.
    g.strokeStyle = '#3b4a58';
    g.lineWidth = 1;
    for (const line of map.coastline) {
      g.beginPath();
      line.forEach(([lon, lat], i) => {
        const [x, y] = px(lon, lat);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.stroke();
    }
    hooks.over?.(g);
  }

  // Dragging moves the map, two fingers or the wheel zoom it, and a touch that did not
  // move is a tap.
  const down = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let spread = 0;
  const at = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (down.size === 0) moved = 0;
    down.set(e.pointerId, at(e));
    spread = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const now = at(e);
    down.set(e.pointerId, now);
    if (down.size === 1) {
      moved += Math.abs(now.x - was.x) + Math.abs(now.y - was.y);
      if (moved > 8) {
        view.lon -= (now.x - was.x) * view.degPerPx;
        view.lat += (now.y - was.y) * view.degPerPx;
        draw();
      }
    } else if (down.size === 2) {
      moved = 99;
      const [a, b] = [...down.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (spread > 0 && d > 0) map.zoom(spread / d, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
      spread = d;
    }
  });
  const up = (e: PointerEvent) => {
    const was = down.get(e.pointerId);
    down.delete(e.pointerId);
    spread = 0;
    if (was && e.type === 'pointerup' && down.size === 0 && moved <= 8) hooks.tap?.(was.x, was.y);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const p = at(e);
      map.zoom(e.deltaY > 0 ? 1.25 : 0.8, p.x, p.y);
    },
    { passive: false },
  );
  new ResizeObserver(draw).observe(canvas);
  return map;
}

/** The lines of a GeoJSON coastline collection, as the service's basemap route gives it. */
export function coastLines(doc: unknown): LonLat[][] {
  const features =
    (doc as { features?: { geometry?: { type: string; coordinates: unknown } }[] } | null)
      ?.features ?? [];
  return features.flatMap((f) =>
    f.geometry?.type === 'LineString'
      ? [f.geometry.coordinates as LonLat[]]
      : f.geometry?.type === 'MultiLineString'
        ? (f.geometry.coordinates as LonLat[][])
        : [],
  );
}
