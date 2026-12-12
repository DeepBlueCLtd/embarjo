/** Walkthrough layouts: shallow, every connection routed, and only right angles. */
import { expect, test } from 'vitest';
import type { NodeId } from './components';
import { LAYOUTS, NODES, roundedPath, routeLayout } from './components';
import { fitStep } from './steps';

test('[D-13] every connection joins two shown components and gets a route', () => {
  for (const [name, layout] of Object.entries(LAYOUTS)) {
    for (const [a, b] of layout.edges) {
      expect(layout.at[a], `${name}: ${a}`).toBeDefined();
      expect(layout.at[b], `${name}: ${b}`).toBeDefined();
    }
    expect(routeLayout(layout)).toHaveLength(layout.edges.length);
    expect(layout.at[layout.fold], `${name}: fold target shown`).toBeDefined();
  }
  expect(Object.keys(LAYOUTS.overview.at).sort()).toEqual(NODES.map((n) => n.id).sort());
});

test('[D-13] routes are horizontal and vertical runs joined by rounded corners', () => {
  for (const layout of Object.values(LAYOUTS))
    for (const r of routeLayout(layout)) {
      const parts = r.d.match(/[MLQ][^MLQ]*/g)!;
      let [x, y] = parts[0]!.slice(1).trim().split(/\s+/).map(Number) as [number, number];
      for (const p of parts.slice(1)) {
        const n = p.slice(1).trim().split(/\s+/).map(Number);
        const [nx, ny] = n.slice(-2) as [number, number];
        if (p[0] === 'L') expect(nx === x || ny === y, `${r.a}-${r.b}: ${p}`).toBe(true);
        [x, y] = [nx, ny];
      }
    }
  expect(
    roundedPath([
      [0, 0],
      [0, 50],
      [100, 50],
    ]),
  ).toContain('Q 0 50');
});

test('[D-13] work on a hidden component is shown on the layout fold component', () => {
  const step = fitStep(
    {
      title: 't',
      narration: 'n',
      source: 'live',
      active: { csv: 'Files read in order', import: 'Reading · 2%' },
      messages: [
        { from: 'jobs', to: 'import', label: 'start' },
        { from: 'levels', to: 'store', label: 'write' },
      ],
    },
    LAYOUTS.scientist,
  );
  expect(step.active).toEqual({ jobs: 'Reading · 2%' });
  expect(step.messages).toEqual([{ from: 'jobs' as NodeId, to: 'store', label: 'write' }]);
});
