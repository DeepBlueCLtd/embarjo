/**
 * Pointer and wheel rules of a context's lane on the time strip (FR-30, FR-41): what a
 * press grabs, and how the wheel moves the window. Pure, so the rules can be tested.
 */
export type Grab = 'cursor' | 'start' | 'end' | 'pan' | 'new';

/**
 * What a press at time `t` grabs. `tolerance` is the reach of an edge or of the current
 * time, in seconds. The current time wins over the window's edges and body once replay
 * has left the window's start; at the start it lies on the start edge, and the edge wins.
 * A lane whose window cannot be edited (a relative context) offers only the current time.
 */
export function grabAt(
  t: number,
  window: [number, number],
  position: number,
  tolerance: number,
  editable: boolean,
): Grab | null {
  const cursor = window[0] + position;
  if ((position > 0 || !editable) && Math.abs(t - cursor) < tolerance) return 'cursor';
  if (!editable) return null;
  if (Math.abs(t - window[0]) < tolerance) return 'start';
  if (Math.abs(t - window[1]) < tolerance) return 'end';
  return t > window[0] && t < window[1] ? 'pan' : 'new';
}

/** The window moved by `dt` seconds, its length kept, held inside the trip's span. */
export function panWindow(
  window: [number, number],
  span: [number, number],
  dt: number,
): [number, number] {
  const length = Math.min(window[1] - window[0], span[1] - span[0]);
  const start = Math.min(Math.max(window[0] + dt, span[0]), span[1] - length);
  return [start, start + length];
}

/** The current time dragged to `t`: seconds since the window's start, kept inside it. */
export function positionAt(t: number, window: [number, number]): number {
  return Math.min(Math.max(t - window[0], 0), window[1] - window[0]);
}

/** Each wheel notch pans the window by this share of its length. */
export const WHEEL_PAN = 0.1;

/**
 * The wheel on a lane. Plain: pan, later for a turn down or right, by a tenth of the
 * window. With Ctrl (or Cmd): zoom about the pointer, out for a turn down.
 */
export function wheelAction(e: {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
}): { zoom: number } | { pan: number } | null {
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (delta === 0) return null;
  if (e.ctrlKey || e.metaKey) return { zoom: delta > 0 ? 1.25 : 0.8 };
  return { pan: Math.sign(delta) * WHEEL_PAN };
}
