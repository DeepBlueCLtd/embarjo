import { describe, expect, it } from 'vitest';
import {
  grabAt,
  panWindow,
  positionAfterWindowChange,
  positionAt,
  wheelAction,
  wheelContext,
} from './stripGestures';

const W: [number, number] = [1000, 2000];

describe('time strip: what a press grabs [FR-30] [FR-41]', () => {
  it('grabs the current time when the pointer is on it, ahead of panning the window', () => {
    expect(grabAt(1400, W, 400, 10, true)).toBe('cursor');
    expect(grabAt(1500, W, 400, 10, true)).toBe('pan');
  });
  it('grabs the start edge, not the current time, before replay has moved', () => {
    expect(grabAt(1000, W, 0, 10, true)).toBe('start');
  });
  it('grabs the current time over the end edge when replay has reached the end', () => {
    expect(grabAt(2000, W, 1000, 10, true)).toBe('cursor');
  });
  it('grabs edges, the body, or starts a new window elsewhere', () => {
    expect(grabAt(1995, W, 400, 10, true)).toBe('end');
    expect(grabAt(500, W, 400, 10, true)).toBe('new');
  });
  it('offers only the current time on a lane whose window cannot be edited', () => {
    expect(grabAt(1400, W, 400, 10, false)).toBe('cursor');
    expect(grabAt(1000, W, 0, 10, false)).toBe('cursor');
    expect(grabAt(1500, W, 400, 10, false)).toBeNull();
  });
});

describe('time strip: wheel and drag results [FR-30] [FR-41]', () => {
  it('pans on a plain wheel turn and zooms with Ctrl or Cmd', () => {
    const plain = { deltaX: 0, deltaY: 100, ctrlKey: false, metaKey: false };
    expect(wheelAction(plain)).toEqual({ pan: 0.1 });
    expect(wheelAction({ ...plain, deltaY: -100 })).toEqual({ pan: -0.1 });
    expect(wheelAction({ ...plain, ctrlKey: true })).toEqual({ zoom: 1.25 });
    expect(wheelAction({ ...plain, deltaY: -100, metaKey: true })).toEqual({ zoom: 0.8 });
  });
  it('moves the current time with Shift, also when Shift arrives as a sideways turn', () => {
    const shift = { ctrlKey: false, metaKey: false, shiftKey: true };
    expect(wheelAction({ ...shift, deltaX: 0, deltaY: 100 })).toEqual({ step: 0.02 });
    expect(wheelAction({ ...shift, deltaX: -100, deltaY: 0 })).toEqual({ step: -0.02 });
    expect(positionAt(1000 + 300 + 0.02 * 1000, [1000, 2000])).toBe(320);
  });
  it('follows a sideways turn when it is the larger', () => {
    expect(wheelAction({ deltaX: -30, deltaY: 2, ctrlKey: false, metaKey: false })).toEqual({
      pan: -0.1,
    });
  });
  it('pans keeping the length and stops at the ends of the trip', () => {
    expect(panWindow(W, [0, 5000], 100)).toEqual([1100, 2100]);
    expect(panWindow(W, [0, 2050], 100)).toEqual([1050, 2050]);
    expect(panWindow(W, [900, 5000], -500)).toEqual([900, 1900]);
  });
  it('keeps a dragged current time inside the window', () => {
    expect(positionAt(1300, W)).toBe(300);
    expect(positionAt(500, W)).toBe(0);
    expect(positionAt(9000, W)).toBe(1000);
  });
});

describe('the wheel from anywhere: which context it moves [FR-30]', () => {
  const a = { id: 'a', parent: null };
  const b = { id: 'b', parent: null };
  const rel = { id: 'r', parent: 'a' };
  it('moves the context of the lane or panel under the pointer', () => {
    expect(wheelContext([a, b], 'b')).toBe(b);
  });
  it('moves the first context when the pointer is over neither', () => {
    expect(wheelContext([a, b], null)).toBe(a);
    expect(wheelContext([], null)).toBeNull();
  });
  it('moves the parent of a relative context', () => {
    expect(wheelContext([a, rel], 'r')).toBe(a);
  });
});

describe('the current time when the window changes [FR-30] [FR-41]', () => {
  const old: [number, number] = [1000, 2000];
  it('stays at the same time on the trip while the new window still holds it', () => {
    expect(positionAfterWindowChange(old, [1200, 1800], 500)).toBe(300);
    expect(positionAfterWindowChange(old, [800, 2500], 500)).toBe(700);
  });
  it('moves to the end of a window shrunk to before it', () => {
    expect(positionAfterWindowChange(old, [1000, 1300], 500)).toBe(300);
  });
  it('moves to the start of a window shrunk or moved to after it', () => {
    expect(positionAfterWindowChange(old, [1700, 2000], 500)).toBe(0);
    expect(positionAfterWindowChange(old, [3000, 4000], 500)).toBe(0);
  });
});
