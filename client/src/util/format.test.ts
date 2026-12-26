/**
 * How times are shown: UTC unless the analyst switches to local time, and local times
 * with the offset in force at that instant. The zones are set by the test, so the
 * results do not depend on where it runs.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../state/store';
import { formatTime, parseIsoTime } from './format';

const at = (iso: string) => Date.parse(iso) / 1000;
const zone = (tz: string) => (process.env.TZ = tz);
let before: string | undefined;

beforeEach(() => {
  before = process.env.TZ;
  useStore.getState().setPrefs({ timeZone: 'UTC' });
});

afterEach(() => {
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
  useStore.getState().setPrefs({ timeZone: 'UTC' });
});

describe('times are shown in UTC unless the analyst switches [FR-37]', () => {
  it('shows UTC by default, whatever the zone of the PC', () => {
    const t = at('2026-07-01T12:34:56Z');
    for (const tz of ['Europe/London', 'Asia/Kolkata', 'America/St_Johns', 'UTC']) {
      zone(tz);
      expect(formatTime(t), tz).toBe('2026-07-01 12:34:56');
    }
  });

  it('follows the switch to local time and back', () => {
    zone('Europe/London');
    const t = at('2026-07-01T12:34:56Z');
    useStore.getState().setPrefs({ timeZone: 'local' });
    expect(formatTime(t)).toMatch(/^2026-07-01 13:34:56/);
    useStore.getState().setPrefs({ timeZone: 'UTC' });
    expect(formatTime(t)).toBe('2026-07-01 12:34:56');
  });

  it('reads a typed time without a zone as UTC, whatever the zone of the PC and the display', () => {
    zone('Asia/Kolkata');
    useStore.getState().setPrefs({ timeZone: 'local' });
    expect(parseIsoTime('2026-07-01 12:34:56')).toBe(at('2026-07-01T12:34:56Z'));
    expect(parseIsoTime(' 2026-07-01T12:34:56 ')).toBe(at('2026-07-01T12:34:56Z'));
    // A time that states its zone keeps it.
    expect(parseIsoTime('2026-07-01T12:34:56+05:30')).toBe(at('2026-07-01T07:04:56Z'));
    expect(parseIsoTime('2026-07-01T12:34:56Z')).toBe(at('2026-07-01T12:34:56Z'));
  });

  it('shows a time that cannot be read as a dash, not as a wrong time', () => {
    expect(formatTime(NaN)).toBe('—');
    expect(formatTime(NaN, 'local')).toBe('—');
  });
});

describe('local time carries the offset in force at each instant [FR-78]', () => {
  it('shows both offsets on a day when the clocks go forward', () => {
    zone('Europe/London');
    expect(formatTime(at('2026-03-29T00:30:00Z'), 'local')).toBe('2026-03-29 00:30:00 +00:00');
    expect(formatTime(at('2026-03-29T01:30:00Z'), 'local')).toBe('2026-03-29 02:30:00 +01:00');
  });

  it('tells apart the hour that happens twice when the clocks go back', () => {
    zone('Europe/London');
    const first = formatTime(at('2026-10-25T00:30:00Z'), 'local');
    const second = formatTime(at('2026-10-25T01:30:00Z'), 'local');
    expect(first).toBe('2026-10-25 01:30:00 +01:00');
    expect(second).toBe('2026-10-25 01:30:00 +00:00');
  });

  it('writes offsets behind UTC and offsets that are not whole hours', () => {
    zone('Asia/Kolkata');
    expect(formatTime(at('2026-07-01T12:00:00Z'), 'local')).toBe('2026-07-01 17:30:00 +05:30');
    zone('America/St_Johns');
    expect(formatTime(at('2026-01-15T12:00:00Z'), 'local')).toBe('2026-01-15 08:30:00 -03:30');
    expect(formatTime(at('2026-07-01T02:00:00Z'), 'local')).toBe('2026-06-30 23:30:00 -02:30');
  });

  it('gives a time of day alone the offset too, and UTC times none', () => {
    zone('Europe/London');
    expect(formatTime(at('2026-07-01T12:34:56Z'), 'local', false)).toBe('13:34:56 +01:00');
    expect(formatTime(at('2026-07-01T12:34:56Z'), 'UTC', false)).toBe('12:34:56');
  });
});
