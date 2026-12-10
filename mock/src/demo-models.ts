/**
 * Demo JavaScript models for the mock (AR-09), written against the same interface as
 * the Python helper library's models. They are tuned to the SYNTHETIC demo trips: the
 * surface-equivalent temperature removes the synthetic thermocline, and the front
 * detector finds the planted fronts. Bad models exist to show resilience (V-05).
 */
import type { Chunk, EmittedAnnotation, JsModel } from './models';

const PROFILE = (p: number) => 3 * (1 - Math.exp(-p / 1.0094 / 80));

export const surfaceTemp: JsModel = {
  path: 'models/surface_temp.js',
  descriptor: {
    name: 'surface_temp',
    version: '1.0.0',
    inputs: ['ctd_temperature', 'ctd_pressure'],
    outputs: [{ name: 'temperature', unit: '°C', kind: 'continuous' }],
    annotations: [],
    seed: 0,
  },
  source: 'surface_temp v1: T + 3*(1-exp(-p/1.0094/80))',
  process(chunk) {
    const t = chunk.columns.ctd_temperature as Float64Array;
    const p = chunk.columns.ctd_pressure as Float64Array;
    const out = new Float64Array(t.length);
    for (let i = 0; i < t.length; i++) out[i] = t[i]! + PROFILE(p[i]!);
    return { outputs: { temperature: out } };
  },
};

const LOOKBACK = 300;
const THRESHOLD = 0.6;
const HYSTERESIS = 120;

interface FrontState {
  ring?: number[];
  times?: number[];
  open?: { start: number; end: number; lat: number[]; lon: number[]; peak: number } | null;
}

function closeFront(o: NonNullable<FrontState['open']>): EmittedAnnotation {
  const lats = o.lat;
  const lons = o.lon;
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  return {
    type: 'front',
    time_start: o.start,
    time_end: o.end,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
          [minLon, minLat],
        ],
      ],
    },
    note: `Front: surface-equivalent temperature changed by ${o.peak.toFixed(2)} °C over ${LOOKBACK} s`,
  };
}

export const frontDetector: JsModel = {
  path: 'models/front_detector.js',
  descriptor: {
    name: 'front_detector',
    version: '1.0.0',
    inputs: ['surface_temp__temperature'],
    outputs: [{ name: 'gradient', unit: '°C/min', kind: 'continuous' }],
    annotations: ['front'],
    seed: 0,
  },
  source: `front_detector v1: |dT| over ${LOOKBACK} s > ${THRESHOLD}`,
  process(chunk: Chunk, raw) {
    const state = raw as FrontState;
    const ring = (state.ring ??= []);
    const times = (state.times ??= []);
    const temp = chunk.columns.surface_temp__temperature as Float64Array;
    const gradient = new Float64Array(temp.length).fill(NaN);
    const annotations: EmittedAnnotation[] = [];
    for (let i = 0; i < temp.length; i++) {
      const t = chunk.time[i]!;
      const v = temp[i]!;
      if (Number.isNaN(v)) continue;
      while (times.length && times[0]! < t - LOOKBACK) {
        times.shift();
        ring.shift();
      }
      const d = ring.length ? v - ring[0]! : 0;
      gradient[i] = times.length ? (d / Math.max(t - times[0]!, 1)) * 60 : NaN;
      ring.push(v);
      times.push(t);
      if (Math.abs(d) > THRESHOLD) {
        // The window [t - LOOKBACK, t] spans the front; place the event at the window's middle.
        const centre = t - LOOKBACK / 2;
        if (!state.open) state.open = { start: centre, end: centre, lat: [], lon: [], peak: d };
        state.open.end = centre;
        state.open.lat.push(chunk.lat[i]!);
        state.open.lon.push(chunk.lon[i]!);
        if (Math.abs(d) > Math.abs(state.open.peak)) state.open.peak = d;
      } else if (state.open && t - LOOKBACK / 2 - state.open.end > HYSTERESIS) {
        annotations.push(closeFront(state.open));
        state.open = null;
      }
    }
    return { outputs: { gradient }, annotations };
  },
  finish(raw) {
    const state = raw as FrontState;
    return state.open ? [closeFront(state.open)] : [];
  },
};

export const turnRate: JsModel = {
  path: 'models/turn_rate.js',
  descriptor: {
    name: 'turn_rate',
    version: '1.0.0',
    inputs: ['nav_heading'],
    outputs: [
      { name: 'rate', unit: '°/s', kind: 'continuous' },
      { name: 'manoeuvre', unit: '', kind: 'categorical' },
    ],
    annotations: [],
    seed: 0,
  },
  source: 'turn_rate v1: wrapped heading difference per second',
  process(chunk, raw) {
    const state = raw as { last?: number; lastT?: number };
    const h = chunk.columns.nav_heading as Float64Array;
    const rate = new Float64Array(h.length).fill(NaN);
    const manoeuvre: (string | null)[] = new Array(h.length).fill(null);
    for (let i = 0; i < h.length; i++) {
      const v = h[i]!;
      if (Number.isNaN(v)) continue;
      if (state.last !== undefined && state.lastT !== undefined) {
        let d = v - state.last;
        if (d > 180) d -= 360;
        if (d < -180) d += 360;
        rate[i] = d / Math.max(chunk.time[i]! - state.lastT, 1);
        manoeuvre[i] = Math.abs(rate[i]!) > 0.015 ? 'turning' : 'straight';
      }
      state.last = v;
      state.lastT = chunk.time[i]!;
    }
    return { outputs: { rate, manoeuvre } };
  },
};

export const badCrash: JsModel = {
  path: 'models/bad_crash.js',
  descriptor: {
    name: 'bad_crash',
    version: '1.0.0',
    inputs: ['ctd_temperature'],
    outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
    annotations: [],
    seed: 0,
  },
  source: 'bad_crash v1: raises on the third chunk',
  process(chunk, raw) {
    const state = raw as { calls?: number };
    state.calls = (state.calls ?? 0) + 1;
    if (state.calls === 3)
      throw new Error('ZeroDivisionError: division by zero (deliberately bad model)');
    return { outputs: { value: new Float64Array(chunk.time.length) } };
  },
};

export const badHang: JsModel = {
  path: 'models/bad_hang.js',
  descriptor: {
    name: 'bad_hang',
    version: '1.0.0',
    inputs: ['ctd_temperature'],
    outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
    annotations: [],
    seed: 0,
  },
  source: 'bad_hang v1: never returns',
  process() {
    return new Promise(() => {});
  },
};

/** Model scripts present in the mock's virtual models/ folder. */
export const MODEL_LIBRARY: JsModel[] = [surfaceTemp, frontDetector, turnRate, badCrash, badHang];

/** Registered at first start, so the demo has derived parameters and model annotations. */
export const DEFAULT_REGISTERED = ['surface_temp', 'front_detector'];
