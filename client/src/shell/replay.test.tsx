/**
 * Replay: one clock for every context, its speed, the two ways a panel shows it, and no
 * query to the backend while it runs. The frames and their times are fed by the test, so
 * every figure below is exact. All data is SYNTHETIC.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { tableFromArrays, tableToIPC } from 'apache-arrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTransport } from '../api/api';
import { pump, useData } from '../data/dataLayer';
import { useCursor } from '../panels/common/view';
import { initialView, newContext, useStore } from '../state/store';
import { ReplayControls, stepCursor, togglePlay, useReplayClock } from './TimeBar';

const T0 = Date.parse('2026-03-02T06:00:00Z') / 1000;
const A: [number, number] = [T0, T0 + 3600];
const B: [number, number] = [T0 + 7200, T0 + 9000];

let frames: ((now: number) => void)[] = [];
let clock = 0;

/** Let `ms` of wall-clock time pass, in animation frames of `step` ms. */
function run(ms: number, step = 20): void {
  act(() => {
    for (let t = 0; t < ms; t += step) {
      clock += step;
      const due = frames;
      frames = [];
      for (const f of due) f(clock);
    }
  });
}

const position = () => useStore.getState().view.replay.position;
const cursor = (id: string) => renderHook(() => useCursor(id)).result.current;

beforeEach(() => {
  frames = [];
  clock = 1000;
  vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  useStore.setState({
    view: {
      ...initialView(),
      contexts: [
        { ...newContext(0), id: 'ctx-a', dataset: 'ds-synthetic', window: A },
        { ...newContext(1), id: 'ctx-b', dataset: 'ds-synthetic', window: B },
        // A relative context: the first one's window, ten minutes later.
        { ...newContext(2), id: 'ctx-c', dataset: 'ds-synthetic', parent: 'ctx-a', offset: 600 },
      ],
      replay: { position: 0, speed: 60, mode: 'whole' },
    },
    past: [],
    future: [],
  });
  useStore.getState().setSession((s) => ({ ...s, playing: false }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('replay: one clock drives every context [FR-41] [FR-30]', () => {
  it('moves each context’s cursor by the same elapsed time from its own window start', () => {
    renderHook(() => useReplayClock());
    expect(cursor('ctx-a').time).toBeNull();
    act(togglePlay);
    run(2000);
    // Two seconds at ×60 is two minutes of trip time, in every context.
    expect(position()).toBeCloseTo(120, 9);
    expect(cursor('ctx-a').time).toBeCloseTo(A[0] + 120, 6);
    expect(cursor('ctx-b').time).toBeCloseTo(B[0] + 120, 6);
    expect(cursor('ctx-c').time).toBeCloseTo(A[0] + 600 + 120, 6);
  });

  it('stops at the end of the shortest window, with every cursor inside its window', () => {
    renderHook(() => useReplayClock());
    useStore.getState().setView((v) => ({ ...v, replay: { ...v.replay, speed: 1800 } }), false);
    act(togglePlay);
    run(1500);
    // The second context is 1800 s long: the clock stops there, not at the first's 3600 s.
    expect(position()).toBe(1800);
    expect(useStore.getState().session.playing).toBe(false);
    expect(cursor('ctx-b').time).toBe(B[1]);
    expect(cursor('ctx-a').time).toBe(A[0] + 1800);
    run(1000);
    expect(position()).toBe(1800);
  });

  it('holds still while paused, and steps by one replay step each way, never before the start', () => {
    renderHook(() => useReplayClock());
    act(togglePlay);
    run(1000);
    act(togglePlay);
    const paused = position();
    run(3000);
    expect(position()).toBe(paused);
    act(() => stepCursor(60));
    expect(position()).toBeCloseTo(paused + 60, 9);
    act(() => stepCursor(-1e6));
    expect(position()).toBe(0);
  });

  it('is never an undo step, and sends no query: replay reads what is already loaded', async () => {
    const sent: string[] = [];
    setTransport((req) => {
      sent.push(new URL(req.url).pathname);
      const body = tableToIPC(
        tableFromArrays({
          time: Float64Array.from([T0 * 1000, (T0 + 1) * 1000]),
          temperature: Float64Array.from([11.5, 11.6]),
        }),
      );
      return Promise.resolve(new Response(body.slice().buffer as ArrayBuffer, { status: 200 }));
    });
    useData.setState({
      byContext: {},
      needs: { 'timeline-1': { context: 'ctx-a', params: ['temperature'] } },
    });
    await act(pump);
    expect(sent).toEqual(['/collections/observations/items']);
    expect(useData.getState().byContext['ctx-a']?.result?.columns.length).toBe(2);
    const loaded = useData.getState().byContext['ctx-a'];

    renderHook(() => useReplayClock());
    act(togglePlay);
    run(2000);
    act(togglePlay);
    act(() => stepCursor(60));
    await act(pump);
    expect(position()).toBeGreaterThan(120);
    expect(sent).toHaveLength(1);
    expect(useData.getState().byContext['ctx-a']).toBe(loaded);
    expect(useStore.getState().past).toEqual([]);
    useData.setState({ byContext: {}, needs: {} });
  });
});

describe('replay display: speed and the two modes [FR-42]', () => {
  it('runs at the speed chosen, and a change of speed takes effect at once', () => {
    renderHook(() => useReplayClock());
    render(<ReplayControls />);
    const speed = screen.getByLabelText('Replay speed');
    expect([...speed.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      '×1',
      '×10',
      '×60',
      '×300',
      '×1800',
    ]);
    fireEvent.change(speed, { target: { value: '1' } });
    fireEvent.click(screen.getByLabelText('Play'));
    run(1000);
    expect(position()).toBeCloseTo(1, 9);
    fireEvent.change(speed, { target: { value: '300' } });
    run(1000);
    expect(position()).toBeCloseTo(301, 9);
    fireEvent.change(speed, { target: { value: '10' } });
    run(500);
    expect(position()).toBeCloseTo(306, 9);
  });

  it('shows the whole window with a cursor mark, or only the data up to the cursor, in every context', () => {
    render(<ReplayControls />);
    act(() => stepCursor(300));
    for (const id of ['ctx-a', 'ctx-b', 'ctx-c']) expect(cursor(id).upTo).toBe(false);
    fireEvent.change(screen.getByLabelText('Replay display'), { target: { value: 'upto' } });
    for (const id of ['ctx-a', 'ctx-b', 'ctx-c']) {
      expect(cursor(id).upTo).toBe(true);
      expect(cursor(id).time).not.toBeNull();
    }
    // Back at the window start with replay stopped there is no cursor, so nothing is hidden.
    fireEvent.click(screen.getByLabelText('Rewind'));
    expect(cursor('ctx-a')).toEqual({ time: null, upTo: false });
    fireEvent.change(screen.getByLabelText('Replay display'), { target: { value: 'whole' } });
    act(() => stepCursor(300));
    expect(cursor('ctx-b')).toEqual({ time: B[0] + 300, upTo: false });
  });
});
