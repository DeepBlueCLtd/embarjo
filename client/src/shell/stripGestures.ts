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

/**
 * The replay position after a window changes from `old` to `next`: the current time keeps
 * its place on the trip, and when the new window leaves it outside it moves to the nearer
 * end of the new window.
 */
export function positionAfterWindowChange(
  old: [number, number],
  next: [number, number],
  position: number,
): number {
  return positionAt(old[0] + position, next);
}

/** Each wheel notch pans the window by this share of its length. */
export const WHEEL_PAN = 0.1;
/** Each wheel notch with Shift moves the current time by this share of the window. */
export const WHEEL_STEP = 0.02;

/**
 * The wheel, wherever the pointer is (see `wheelContext`). Plain: pan, later for a turn
 * down or right, by a tenth of the window. With Ctrl (or Cmd): zoom about the pointer, out
 * for a turn down. With Shift: move the current time, later for a turn down or right.
 * The larger of the two axes counts, because some systems turn Shift+wheel into a
 * sideways turn.
 */
export function wheelAction(e: {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey?: boolean;
}): { zoom: number } | { pan: number } | { step: number } | null {
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (delta === 0) return null;
  if (e.ctrlKey || e.metaKey) return { zoom: delta > 0 ? 1.25 : 0.8 };
  if (e.shiftKey) return { step: Math.sign(delta) * WHEEL_STEP };
  return { pan: Math.sign(delta) * WHEEL_PAN };
}

/**
 * Which context the wheel moves: the one of the lane or panel under the pointer, else
 * the first. A relative context has no window of its own, so its parent is moved.
 */
export function wheelContext<C extends { id: string; parent: string | null }>(
  contexts: C[],
  under: string | null,
): C | null {
  const hit = contexts.find((c) => c.id === under) ?? contexts[0] ?? null;
  return hit?.parent ? (contexts.find((c) => c.id === hit.parent) ?? null) : hit;
}

/**
 * Places that keep the wheel for themselves: the map zooms, pop-ups and dialogs scroll,
 * and a page that covers the panels (the Datasets browser) is not about time at all.
 */
const KEEPS_WHEEL =
  '.map-panel, .app-page, dialog, [role="dialog"], .param-popup, select, textarea';

/**
 * Whether something under the pointer already uses the wheel: the map, a dialog or
 * pop-up, or any list or pane that has more content than fits and so scrolls.
 */
export function keepsWheel(target: Element | null): boolean {
  for (let el = target; el && el !== document.body; el = el.parentElement) {
    if (el.matches(KEEPS_WHEEL)) return true;
    if (el.scrollHeight > el.clientHeight + 1) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
  }
  return false;
}
