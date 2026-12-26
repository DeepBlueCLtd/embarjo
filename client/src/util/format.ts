/**
 * Time and number display (FR-37): times stored in UTC, displayed in UTC by default. A
 * local time carries the offset in force at that instant (FR-78), so the two sides of a
 * clock change can be told apart.
 */
import { useStore } from '../state/store';

export function formatTime(
  t: number,
  zone: 'UTC' | 'local' = useStore.getState().prefs.timeZone,
  withDate = true,
): string {
  const d = new Date(t * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  if (zone === 'UTC') {
    const s = d.toISOString();
    return withDate ? `${s.slice(0, 10)} ${s.slice(11, 19)}` : s.slice(11, 19);
  }
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  const east = -d.getTimezoneOffset();
  const offset = `${east < 0 ? '-' : '+'}${p(Math.floor(Math.abs(east) / 60))}:${p(Math.abs(east) % 60)}`;
  return withDate ? `${date} ${time} ${offset}` : `${time} ${offset}`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 120) return `${Math.round(seconds)} s`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172800) return `${(seconds / 3600).toFixed(1)} h`;
  return `${(seconds / 86400).toFixed(1)} days`;
}

export function formatNumber(x: number | null | undefined, digits = 3): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return x.toExponential(2);
  return Number(x.toPrecision(digits + 2)).toString();
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.round(n / 1e3)} kB`;
}

export const parseIsoTime = (s: string): number =>
  Date.parse(s.trim().replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s.trim()) ? '' : 'Z')) /
  1000;
