/**
 * FR-40: every panel has a tour, and every tour step points at something that exists.
 * This static check reads the sources; the Playwright journey `tours.spec.ts` also walks
 * every tour in a running app.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const shell = join(here, '../shell');

function sources(dir: string): string {
  return readdirSync(dir)
    .map((f) => join(dir, f))
    .map((p) =>
      statSync(p).isDirectory()
        ? sources(p)
        : /\.(tsx?|ts)$/.test(p)
          ? readFileSync(p, 'utf8')
          : '',
    )
    .join('\n');
}

const targetsIn = (src: string) =>
  new Set([...src.matchAll(/(?:data-tour|tour)="([^"]+)"/g)].map((m) => m[1]!));
const tourOf = (src: string) => [...src.matchAll(/target: '([^']+)'/g)].map((m) => m[1]!);

// Targets every panel has through its frame (context badge, PNG, help).
const frame = targetsIn(readFileSync(join(shell, 'PanelFrame.tsx'), 'utf8'));
const common = targetsIn(sources(join(here, 'common')));

describe('tours [FR-40]', () => {
  const panels = readdirSync(here).filter(
    (d) => d !== 'common' && statSync(join(here, d)).isDirectory(),
  );

  // 'tracks' is experimental: offered only in the rails shell prototype, toured like the rest.
  it('finds all seven panel types and the experimental track stack [FR-35] [FR-40]', () => {
    expect(panels.sort()).toEqual([
      'annotations',
      'datasets',
      'map',
      'plot',
      'sliders',
      'statistics',
      'table',
      'tracks',
    ]);
  });

  for (const p of panels) {
    it(`panel "${p}" has a tour whose steps all point at its own elements [FR-40]`, () => {
      const src = sources(join(here, p));
      const steps = tourOf(readFileSync(join(here, p, 'index.tsx'), 'utf8'));
      expect(steps.length).toBeGreaterThanOrEqual(2);
      const available = new Set([...targetsIn(src), ...frame, ...common]);
      for (const t of steps) expect(available, `tour target "${t}" in panel ${p}`).toContain(t);
    });
  }

  it('the app-wide tour points only at shell elements [FR-40]', () => {
    const shellSrc = sources(shell);
    const available = targetsIn(shellSrc);
    for (const t of tourOf(readFileSync(join(shell, 'appTour.ts'), 'utf8')))
      expect(available, `app tour target "${t}"`).toContain(t);
  });
});
