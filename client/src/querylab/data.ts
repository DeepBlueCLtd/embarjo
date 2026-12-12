/**
 * Synthetic rows for the query lab: 2 400 one-minute summaries over six trips. Seeded,
 * so every reader sees the same counts. Synthetic data, labelled as such (D-12).
 */
import type { Row } from './model';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SENSORS = ['CTD', 'ADCP', 'Sonar', 'Nav'];
const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;

export function makeRows(n = 2400): Row[] {
  const r = rng(20261212);
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const trip = `T-0${1 + Math.floor((i / n) * 6)}`;
    const phase = (i % 400) / 400;
    const depth = Math.max(0, 230 * Math.sin(Math.PI * phase) ** 1.5 + (r() - 0.5) * 30);
    const temperature = 18 - depth * 0.055 + (r() - 0.5) * 3;
    const sensor = SENSORS[Math.floor(r() ** 1.3 * 4)]!;
    const q = r();
    rows.push({
      trip,
      sensor,
      depth: round(depth, 1),
      temperature: round(Math.max(2, temperature), 2),
      salinity: sensor === 'Nav' ? null : round(34.2 + depth / 250 + (r() - 0.5) * 0.8, 2),
      speed: round(Math.max(0, 2.5 + Math.sin(i / 37) * 1.8 + (r() - 0.5)), 2),
      quality: q < 0.78 ? 'good' : q < 0.94 ? 'suspect' : 'bad',
    });
  }
  return rows;
}

export const ROWS = makeRows();
