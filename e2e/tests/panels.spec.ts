/**
 * Panel types that no other journey opens (scatter plot, statistics), the map on a PC
 * without WebGL, and the y-axis range a Timeline keeps when the resolution switches. Like
 * every journey they run on the mock and on the real service. All data is SYNTHETIC.
 */
import type { Locator, Page } from '@playwright/test';
import {
  addPanel,
  expect,
  openTrip,
  openWithDemo,
  pickParams,
  test,
  watchErrors,
} from './fixtures';

/** Pixels on a panel's canvases that are clearly coloured (data), not background or grid. */
function colouredPixels(panel: Locator): Promise<number> {
  return panel.evaluate((root) => {
    let n = 0;
    for (const c of root.querySelectorAll('canvas')) {
      if (c.width === 0 || c.height === 0) continue;
      // A copy, so a canvas drawn by WebGL can be read as well.
      const copy = document.createElement('canvas');
      copy.width = c.width;
      copy.height = c.height;
      const g = copy.getContext('2d')!;
      g.drawImage(c, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3]! < 128) continue;
        const hi = Math.max(d[i]!, d[i + 1]!, d[i + 2]!);
        const lo = Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
        if (hi - lo > 90) n++;
      }
    }
    return n;
  });
}

/** The y-axis ranges the first Timeline keeps, by parameter, as the browser stores them. */
function keptRanges(page: Page): Promise<Record<string, [number, number]>> {
  return page.evaluate(
    () =>
      new Promise<Record<string, [number, number]>>((resolve, reject) => {
        const open = indexedDB.open('embarjo-client');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('kv').objectStore('kv').get('session');
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            const view = get.result as
              { panelSettings: Record<string, { timeline?: { yRanges?: object } }> } | undefined;
            const panel = Object.entries(view?.panelSettings ?? {}).find(([id]) =>
              id.startsWith('timeline'),
            );
            open.result.close();
            resolve((panel?.[1].timeline?.yRanges ?? {}) as Record<string, [number, number]>);
          };
        };
      }),
  );
}

test.beforeEach(async ({ page }) => {
  await openWithDemo(page);
});

test('scatter plot: one parameter against another, with a selection every panel of the context shows [V-06] [FR-35]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Scatter plot');
  const plot = page.locator('.plot-panel');
  await expect(plot).toContainText('Choose X and Y parameters');
  await pickParams(page, 'plot-x', [/^Temperature/]);
  await pickParams(page, 'plot-y', [/^Depth/]);
  await expect(plot.locator('.plot-status')).toContainText(/Raw rows · [\d,]+ rows/);
  const scatter = plot.locator('[data-testid^="scatter-"]');
  await expect.poll(() => colouredPixels(scatter)).toBeGreaterThan(200);

  // Lasso most of the plot: the selection is the context's, so a Timeline offers it too.
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await expect(page.locator('.frame-selection')).toHaveCount(0);
  const b = (await scatter.locator('canvas').first().boundingBox())!;
  const corner = (fx: number, fy: number) => [b.x + b.width * fx, b.y + b.height * fy] as const;
  await page.mouse.move(...corner(0.15, 0.1));
  await page.mouse.down();
  for (const [fx, fy] of [
    [0.9, 0.1],
    [0.9, 0.85],
    [0.15, 0.85],
    [0.15, 0.12],
  ] as const)
    await page.mouse.move(...corner(fx, fy), { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.frame-selection')).toHaveCount(2);
  await expect(page.locator('.frame-selection').first()).toContainText('selected');
  await page.locator('.frame-selection').first().getByLabel('Clear selection').click();
  await expect(page.locator('.frame-selection')).toHaveCount(0);

  // Colour by a third parameter adds its scale.
  await plot.getByLabel('Colour by').selectOption('z');
  await pickParams(page, 'plot-z', [/^Conductivity/]);
  await expect(plot.locator('.colour-bar')).toBeVisible();
  expect(errors).toEqual([]);
});

test('statistics: each enrichment gives its result, and counts what it left out [V-06] [FR-35] [FR-43]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Statistics');
  const stats = page.locator('.statistics-panel');
  await expect(stats).toContainText('Choose parameters.');
  await pickParams(page, 'stats-params', [/^Temperature/, /^Depth/]);

  // Descriptive: one row per parameter; counted and missing rows add up to the points read.
  const rows = stats.locator('.stats-table tbody tr');
  await expect(rows).toHaveCount(2);
  const status = (await stats.locator('.plot-status').textContent())!;
  expect(status).toContain('Raw rows');
  expect(status).toContain('missing values are excluded and counted, never filled');
  const points = Number(/([\d,]+) points/.exec(status)![1]!.replace(/,/g, ''));
  expect(points).toBeGreaterThan(1000);
  for (const row of await rows.all()) {
    const cells = (await row.locator('td').allTextContents()).map((c) => c.replace(/,/g, ''));
    expect(Number(cells[1]) + Number(cells[2])).toBe(points);
    const [mean, , min, p05, median, p95, max] = cells.slice(3).map(Number);
    expect(min).toBeLessThanOrEqual(p05!);
    expect(p05).toBeLessThanOrEqual(median!);
    expect(median).toBeLessThanOrEqual(p95!);
    expect(p95).toBeLessThanOrEqual(max!);
    expect(mean).toBeGreaterThanOrEqual(min!);
    expect(mean).toBeLessThanOrEqual(max!);
  }

  const kind = stats.getByLabel('Statistic');
  await kind.selectOption('rolling');
  await expect(stats.locator('.sparkline')).toHaveCount(2);
  await kind.selectOption('regression');
  await expect(stats.locator('.stats-result')).toContainText(/r² = [\d.e-]+ · n = [\d,]+/);
  await kind.selectOption('correlation');
  const corr = stats.locator('.corr-table tbody td');
  await expect(corr).toHaveCount(4);
  const r = (await corr.allTextContents()).map(Number);
  expect([r[0], r[3]]).toEqual([1, 1]);
  expect(r[1]).toBe(r[2]);
  expect(Math.abs(r[1]!)).toBeLessThanOrEqual(1);
  await kind.selectOption('kmeans');
  await expect(stats.locator('.stats-result')).toContainText('starting centroids saved');
  await expect(stats.locator('.stats-table tbody tr')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('the map draws the track on a PC without WebGL [V-06] [FR-35] [NFR-08]', async ({ page }) => {
  const errors = watchErrors(page);
  // From the next page load, the browser offers no WebGL.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
      if (type.startsWith('webgl') || type === 'experimental-webgl') return null;
      // eslint-disable-next-line prefer-rest-params
      return real.apply(this, arguments as never);
    } as typeof real;
  });
  await page.reload();
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  await expect(map.locator('.map-status')).toContainText('Canvas (no WebGL)');
  await expect(map.locator('.map-status')).toContainText('Raw rows');
  await expect(map.locator('.map-status')).not.toContainText('loading');
  await expect.poll(() => colouredPixels(map.locator('.map-canvas'))).toBeGreaterThan(200);
  expect(errors).toEqual([]);
});

test('a Timeline keeps its y-axis range when the resolution switches, until Fit y [V-06] [FR-31]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 3 days');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const status = page.locator('.timeline-panel .plot-status');
  await expect(status).toContainText('overview');
  await expect.poll(async () => Object.keys(await keptRanges(page))).toEqual(['temperature']);
  const overview = (await keptRanges(page)).temperature!;
  expect(overview[1]).toBeGreaterThan(overview[0]);

  // Zoom in until the panel reads raw rows: the range is the one it had.
  for (let i = 0; i < 10 && !/Raw rows/.test((await status.textContent()) ?? ''); i++) {
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(status).not.toContainText('loading');
  }
  await expect(status).toContainText('Raw rows');
  await page.waitForTimeout(1200);
  expect((await keptRanges(page)).temperature).toEqual(overview);

  // Fit y takes the range of the rows now in view, and that one is kept on the way back.
  await page.getByRole('button', { name: 'Fit y' }).click();
  await expect
    .poll(async () => (await keptRanges(page)).temperature ?? overview)
    .not.toEqual(overview);
  const raw = (await keptRanges(page)).temperature!;
  expect(raw[1] - raw[0]).toBeLessThan(overview[1] - overview[0]);
  await page.getByRole('button', { name: 'Whole trip' }).click();
  await expect(status).toContainText('overview');
  await expect(status).not.toContainText('loading');
  await page.waitForTimeout(1200);
  expect((await keptRanges(page)).temperature).toEqual(raw);
});
