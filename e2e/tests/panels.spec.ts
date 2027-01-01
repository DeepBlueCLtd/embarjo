/**
 * Panel types that no other journey opens (scatter plot, statistics), the map on a PC
 * without WebGL, in each projection and with an area drawn on it, and the Timeline's
 * y-axis range and error bars as the resolution switches. Like every journey they run on
 * the mock and on the real service. All data is SYNTHETIC.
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

/** Pixels on a panel's canvases that are not the commonest colour there: everything drawn. */
function inkPixels(panel: Locator): Promise<number> {
  return panel.evaluate((root) => {
    let n = 0;
    for (const c of root.querySelectorAll('canvas')) {
      if (c.width === 0 || c.height === 0) continue;
      const copy = document.createElement('canvas');
      copy.width = c.width;
      copy.height = c.height;
      const g = copy.getContext('2d')!;
      g.drawImage(c, 0, 0);
      const d = new Uint32Array(g.getImageData(0, 0, c.width, c.height).data.buffer);
      const seen = new Map<number, number>();
      for (const v of d) seen.set(v, (seen.get(v) ?? 0) + 1);
      n += d.length - Math.max(...seen.values());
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

test('the map\u2019s climatology overlay looks different at each depth, on one colour scale [V-06] [FR-35] [FR-12]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'far north');
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  const canvas = map.locator('.map-canvas');
  await page
    .locator('.panel', { has: map })
    .getByRole('button', { name: /Settings/ })
    .click();
  await map.getByLabel('Climatology overlay').selectOption('salinity');
  const legend = map.locator('.map-legend.clim');
  const picture = async (depth: string) => {
    await map.getByLabel('Climatology depth').selectOption(depth);
    await expect(legend).toContainText(`Climatology salinity at ${depth} m`);
    await page.waitForTimeout(500);
    if (process.env.EMBARJO_SHOTS)
      await map.screenshot({ path: `${process.env.EMBARJO_SHOTS}/salinity-${depth}m.png` });
    return {
      image: await canvas.screenshot(),
      text: await legend.locator('span').first().innerText(),
      scale: await legend.locator('span').nth(3).innerText(),
    };
  };
  const top = await picture('0');
  const lower = await picture('100');
  // The synthetic salinity rises with depth by the same amount everywhere, so each level
  // coloured on its own smallest and largest would look exactly like the one above it.
  expect(lower.image.equals(top.image)).toBe(false);
  expect(lower.text).not.toBe(top.text);
  expect(lower.scale).toBe(top.scale);
  // This far north the synthetic field has nothing below 100 m, and the legend says so.
  const below = await picture('150');
  expect(below.text).toContain('no values here');
  expect(below.image.equals(lower.image)).toBe(false);
  expect(errors).toEqual([]);
});

test('the map switches projection while it runs, polar included, and keeps the track in view [V-06] [FR-35]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'far north');
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  const canvas = map.locator('.map-canvas');
  const frame = page.locator('.panel', { has: map });
  // The map's settings are folded away until asked for.
  await frame.getByRole('button', { name: /Settings/ }).click();
  const projection = map.getByLabel('Projection');
  const drawn = async () => {
    await expect(map.locator('.map-status')).not.toContainText('loading');
    await expect.poll(() => colouredPixels(canvas)).toBeGreaterThan(100);
    await page.waitForTimeout(500);
    return canvas.screenshot();
  };

  // A trip this far north opens on the polar projection for its hemisphere.
  await expect(projection).toHaveValue('polar-north');
  expect(await projection.locator('option').allTextContents()).toEqual([
    'Web Mercator',
    'Equirectangular',
    'Polar stereographic (north)',
    'Polar stereographic (south)',
  ]);
  const pictures = [await drawn()];
  for (const id of ['EPSG:3857', 'EPSG:4326']) {
    await projection.selectOption(id);
    await expect(projection).toHaveValue(id);
    pictures.push(await drawn());
  }
  // Each projection lays the same track out differently.
  expect(pictures[0]!.equals(pictures[1]!)).toBe(false);
  expect(pictures[1]!.equals(pictures[2]!)).toBe(false);
  // The other pole's projection is offered too, and choosing it is not an error.
  await projection.selectOption('polar-south');
  await expect(projection).toHaveValue('polar-south');
  await projection.selectOption('polar-north');
  await drawn();

  // A mid-latitude trip opens on Web Mercator.
  await openTrip(page, 'mid-latitude, 6 h');
  await expect(projection).toHaveValue('polar-north'); // the analyst's choice is kept
  await addPanel(page, 'Map');
  await expect(page.locator('.map-panel').last().getByLabel('Projection')).toHaveValue('EPSG:3857');
  expect(errors).toEqual([]);
});

test('a Timeline shows the min to max envelope on an overview level, and none on raw rows [V-06] [FR-35] [FR-31]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 3 days');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const timeline = page.locator('.timeline-panel');
  const status = timeline.locator('.plot-status');
  const bars = timeline.getByLabel('Error bars');
  const lane = timeline.locator('.u-wrap').first();
  const ink = async () => {
    await expect(status).not.toContainText('loading');
    await page.waitForTimeout(600);
    return inkPixels(lane);
  };

  await expect(status).toContainText('overview');
  await expect(bars).toBeChecked();
  const withBars = await ink();
  await bars.uncheck();
  const without = await ink();
  // The envelope is an area round each line: ink the line alone does not have.
  expect(withBars - without).toBeGreaterThan(500);
  await bars.check();
  expect(await ink()).toBe(withBars);

  // Raw rows have no bucket to summarise: the switch changes nothing there.
  for (let i = 0; i < 10 && !/Raw rows/.test((await status.textContent()) ?? ''); i++) {
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(status).not.toContainText('loading');
  }
  await expect(status).toContainText('Raw rows');
  const raw = await ink();
  await bars.uncheck();
  expect(await ink()).toBe(raw);
  expect(errors).toEqual([]);
});

test('an area drawn on the map becomes an annotation, by itself or with a time range [V-06] [FR-45] [FR-35]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  await expect(map.locator('.map-status')).not.toContainText('loading');
  await expect.poll(() => colouredPixels(map.locator('.map-canvas'))).toBeGreaterThan(100);

  /** Draw a four-sided area round the middle of the map: three clicks and a double-click. */
  const drawArea = async () => {
    await map.getByRole('button', { name: 'Draw area' }).click();
    await expect(map.getByRole('button', { name: /^Drawing/ })).toBeVisible();
    const box = (await map.locator('.map-canvas').boundingBox())!;
    const at = (fx: number, fy: number) => [box.x + box.width * fx, box.y + box.height * fy];
    for (const [fx, fy] of [
      [0.3, 0.3],
      [0.7, 0.3],
      [0.7, 0.7],
    ]) {
      const [x, y] = at(fx!, fy!);
      await page.mouse.click(x!, y!);
      await page.waitForTimeout(350);
    }
    const [x, y] = at(0.3, 0.7);
    await page.mouse.dblclick(x!, y!);
    await expect(map.getByRole('button', { name: 'Draw area' })).toBeVisible();
  };
  const annotate = async (note: string, expected: RegExp) => {
    const tools = page.locator('.frame-selection').first();
    await tools.getByRole('button', { name: 'Annotate…' }).click();
    const dialog = page.getByTestId('annotate-dialog');
    await expect(dialog).toContainText(expected);
    await dialog.getByLabel('Note').fill(note);
    await dialog.getByLabel('Add tag').fill('Synthetic area');
    await dialog.getByLabel('Add tag').press('Enter');
    await dialog.getByRole('button', { name: 'Create annotation' }).click();
    await expect(dialog).toBeHidden();
  };

  // The area alone: every panel of the context offers the selection's actions.
  await drawArea();
  await expect(page.locator('.frame-selection').first()).toContainText('Area selected');
  await annotate('Synthetic note: area only', /with map area/);

  // A time range, then an area: the annotation holds both.
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const over = page.locator('.timeline-panel .u-over').first();
  const box = (await over.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.frame-selection').first()).toContainText('selected');
  await drawArea();
  await expect(page.locator('.frame-selection').first()).not.toContainText('Area selected');
  await annotate('Synthetic note: area and time', /with map area/);

  // What was stored, read from the export the analyst would hand on.
  await addPanel(page, 'Annotations');
  const panel = page.locator('.annotations-panel');
  await expect(panel.locator('.annotation', { hasText: 'area only' })).toBeVisible();
  await expect(panel.locator('.annotation', { hasText: 'area and time' })).toBeVisible();
  // Only the annotation with a time range has a bar; the area alone is in the list.
  const row = panel.locator('.gantt-row', { hasText: 'Synthetic area' });
  await expect(row.locator('.gantt-bar')).toHaveCount(1);
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'GeoJSON' }).click();
  const file = await download;
  const { readFile } = await import('node:fs/promises');
  const exported = JSON.parse(await readFile((await file.path())!, 'utf8')) as {
    features: {
      geometry: { type: string; coordinates: number[][][] } | null;
      properties: {
        note: string;
        time_start: string | null;
        time_end: string | null;
        source: string;
      };
    }[];
  };
  const mine = exported.features.filter((f) =>
    f.properties.note.startsWith('Synthetic note: area'),
  );
  expect(mine.map((f) => f.properties.note).sort()).toEqual([
    'Synthetic note: area and time',
    'Synthetic note: area only',
  ]);
  for (const f of mine) {
    expect(f.properties.source).toBe('manual');
    expect(f.geometry?.type).toBe('Polygon');
    const ring = f.geometry!.coordinates[0]!;
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    const lons = ring.map((c) => c[0]!);
    const lats = ring.map((c) => c[1]!);
    // Drawn round the middle of a map fitted to the track: a real area, near the trip.
    expect(Math.max(...lons) - Math.min(...lons)).toBeGreaterThan(0);
    expect(Math.max(...lats) - Math.min(...lats)).toBeGreaterThan(0);
    expect(Math.min(...lats)).toBeGreaterThan(20);
    expect(Math.max(...lats)).toBeLessThan(70);
  }
  const byNote = Object.fromEntries(mine.map((f) => [f.properties.note, f.properties]));
  expect(byNote['Synthetic note: area only']!.time_start).toBeNull();
  expect(byNote['Synthetic note: area and time']!.time_start).not.toBeNull();
  expect(Date.parse(byNote['Synthetic note: area and time']!.time_end!)).toBeGreaterThan(
    Date.parse(byNote['Synthetic note: area and time']!.time_start!),
  );
  expect(errors).toEqual([]);
});
