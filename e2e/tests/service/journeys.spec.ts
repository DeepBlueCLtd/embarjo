/**
 * The journeys that need more than a browser (V-06 with V-11): the scientist's command
 * line, the user data folder on disk and a service that stops and starts. They run only
 * against the REAL service (playwright.service.config.ts). All data is SYNTHETIC.
 */
import { appendFileSync, cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { execute, modelCli, syntheticDepthClimatology } from '../../service/harness';
import {
  addPanel,
  annotateSelection,
  currentDatasets,
  datasetRow,
  expect,
  home,
  openBrowser,
  openTrip,
  openWithDemo,
  pickParams,
  previewTrip,
  skipTours,
  test,
  watchErrors,
} from '../fixtures';

const SHORT = 'mid-latitude, 6 h';

/** The detail pane of the Datasets browser for one trip. */
async function detailOf(page: Page, text: string) {
  await openBrowser(page);
  await datasetRow(page, text).click();
  const detail = page.locator('.db-detail');
  await expect(detail.locator('h3')).toContainText(text);
  return detail;
}

test('register a model from the command line, then rebuild in the browser [V-06] [V-11] [FR-20] [FR-11]', async ({
  page,
  backend,
}) => {
  const errors = watchErrors(page);
  await openWithDemo(page);
  const service = backend.service()!;
  const cli = modelCli(service, [
    'register',
    join(service.userData, 'models', 'turn_rate.py'),
    '--user-data',
    service.userData,
  ]);
  expect(cli.status, cli.stdout + cli.stderr).toBe(0);

  // The registry change marks every dataset stale; nothing is rebuilt by itself (FR-11).
  const stale = page.locator('[data-testid^="db-row-"] .db-state.tone-warn', { hasText: 'Stale' });
  await expect(stale).toHaveCount(3);
  const detail = await detailOf(page, SHORT);
  await expect(detail).not.toContainText('turn_rate');
  await detail.getByRole('button', { name: 'Rebuild now' }).click();
  await expect(datasetRow(page, SHORT).locator('.db-state.tone-ok')).toHaveText('Current', {
    timeout: 90_000,
  });
  await expect(detail).toContainText('turn_rate');
  // The other two stay stale and viewable until the analyst rebuilds them.
  await expect(stale).toHaveCount(2);

  // The new model's output is a parameter the analyst can plot.
  await openTrip(page, SHORT);
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/turn/i]);
  await expect(page.locator('.timeline-panel')).toContainText(/turn/i);
  expect(errors).toEqual([]);
});

test('a model changed since registration blocks a build until it is registered again [V-06] [FR-19]', async ({
  page,
  backend,
}) => {
  await openWithDemo(page);
  const service = backend.service()!;
  const script = join(service.userData, 'models', 'front_detector.py');
  appendFileSync(script, '\n# edited after registration (synthetic test)\n');

  const detail = await detailOf(page, SHORT);
  await detail.getByRole('button', { name: 'Rebuild', exact: true }).click();
  // The build does not start: the job fails and says what to do (FR-19).
  await page
    .locator('.app-header')
    .getByRole('button', { name: /Status|Job/ })
    .click();
  const status = page.getByTestId('status-panel');
  await expect(status).toContainText('front_detector changed since registration', {
    timeout: 60_000,
  });
  await expect(status).toContainText('re-register or revert');
  await status.getByRole('button', { name: 'Close' }).click();
  // The dataset built before the change is still there to view.
  await expect(
    datasetRow(page, SHORT).locator('.db-state.loaded, .db-state.unloaded'),
  ).toBeVisible();

  const cli = modelCli(service, ['register', script, '--user-data', service.userData]);
  expect(cli.status, cli.stdout + cli.stderr).toBe(0);
  await expect(datasetRow(page, SHORT)).toContainText('Stale');
  await detail.getByRole('button', { name: 'Rebuild now' }).click();
  await expect(datasetRow(page, SHORT).locator('.db-state.tone-ok')).toHaveText('Current', {
    timeout: 90_000,
  });
});

test('a cold-start run becomes a run variant the analyst can view [V-06] [FR-28]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openWithDemo(page);
  const detail = await detailOf(page, 'far north');
  await expect(detail).toContainText('Full run only');
  await detail.getByRole('button', { name: 'Cold start…' }).click();
  const form = detail.getByTestId('cold-start-form');
  await form.getByLabel('Variant label').fill('From hour one');
  await form.getByRole('button', { name: 'Run models from a cold start' }).click();
  await expect(detail.locator('.variants')).toContainText('From hour one', { timeout: 90_000 });

  await openTrip(page, 'far north');
  const variant = page.getByLabel('Context A run variant');
  await variant.selectOption({ label: 'From hour one' });
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await expect(page.locator('.timeline-panel .u-over')).toBeVisible();
  await expect(page.locator('.status-footer')).toContainText('far north');
  expect(errors).toEqual([]);
});

test('delete a trip and import it again: manual annotations come back [V-06] [FR-13] [FR-07]', async ({
  page,
}) => {
  await openWithDemo(page);
  await openTrip(page, SHORT);
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await annotateSelection(page, 'Synthetic note kept across a delete', 'Eddy');

  const detail = await detailOf(page, SHORT);
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await detail.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(datasetRow(page, SHORT)).toContainText('Deleted, annotations kept');
  await expect(currentDatasets(page)).toHaveCount(2);

  // Importing the same files again is a new import, not "already imported" (FR-07).
  const { preview } = await previewTrip(page, 'north-atlantic-short');
  await expect(preview).toContainText('Rows (estimated)');
  await preview.getByLabel('Trip label').fill('Synthetic: imported again');
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(currentDatasets(page)).toHaveCount(3, { timeout: 90_000 });

  await openTrip(page, 'imported again');
  await addPanel(page, 'Annotations');
  await expect(
    page.locator('.annotations-panel .annotation', { hasText: 'kept across a delete' }),
  ).toBeVisible();
});

test('cancel a queued and a running import: nothing is left behind, and the trip imports again [V-06] [FR-09]', async ({
  page,
  backend,
}) => {
  await skipTours(page);
  await page.goto(await home(page, 'empty'));
  const first = await previewTrip(page, 'long-transect');
  await first.preview.getByRole('button', { name: 'Import' }).click();
  await expect(first.dialog).toBeHidden();
  const second = await previewTrip(page, 'far-north');
  await second.preview.getByRole('button', { name: 'Import' }).click();
  await expect(second.dialog).toBeHidden();

  // The status panel names the running job and the queue (FR-09).
  await page
    .locator('.app-header')
    .getByRole('button', { name: /Status|Job/ })
    .click();
  const status = page.getByTestId('status-panel');
  const running = status.locator('.job');
  await expect(running).toContainText('trip-import');
  const queued = status.locator('li', { hasText: 'trip-import' });
  await expect(queued).toHaveCount(1);
  await queued.getByRole('button', { name: 'Cancel' }).click();
  await expect(queued).toHaveCount(0);
  await running.getByRole('button', { name: 'Cancel' }).click();
  await expect(running).toHaveCount(0);
  await status.getByRole('button', { name: 'Close' }).click();

  // The previous state stays: an empty catalogue, and no partly built file on disk.
  await expect(page.locator('[data-testid^="db-row-"]')).toHaveCount(0);
  const files = () => {
    const folder = join(backend.service()!.userData, 'datasets');
    return existsSync(folder) ? readdirSync(folder) : [];
  };
  await expect.poll(files).toEqual([]);

  const again = await previewTrip(page, 'far-north');
  await expect(again.preview).toContainText('Rows (estimated)');
  await again.preview.getByRole('button', { name: 'Import' }).click();
  await expect(currentDatasets(page)).toHaveCount(1, { timeout: 120_000 });
});

test('back up the user data folder with the browser data in it, lose both, restore both [V-06] [V-11] [FR-15] [FR-49]', async ({
  page,
  backend,
  browser,
}, info) => {
  await openWithDemo(page);
  await openTrip(page, SHORT);
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await annotateSelection(page, 'Synthetic note in the backup', 'Eddy');
  await page.getByLabel('Saved queries').selectOption('__save');
  await page.getByTestId('ask-dialog').getByRole('textbox').fill('Query in the backup');
  await page.getByTestId('ask-dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Saved queries')).toContainText('Query in the backup');

  // Back up (FR-15): export the browser data into the user data folder, close the app,
  // copy the folder.
  const userData = backend.service()!.userData;
  await page.locator('.app-header').getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /browser data/ }).click();
  const download = page.waitForEvent('download');
  await page.getByTestId('data-dialog').getByRole('button', { name: 'Export all' }).click();
  const exported = join(userData, 'browser-data.json');
  await (await download).saveAs(exported);
  await page.close();
  const backup = join(info.outputDir, 'backup');
  // Lose everything: the service comes back on an empty user data folder.
  await backend.restart((folder) => {
    cpSync(folder, backup, { recursive: true });
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true });
  });

  // A different browser profile holds none of the browser data either.
  const context = await browser.newContext();
  const url = `${backend.service()!.origin}/app/`;
  const lost = await context.newPage();
  await skipTours(lost);
  await lost.goto(url);
  await expect(lost.getByTestId('empty-dock')).toContainText('No trips yet');
  await lost.close();

  // Restore: copy the folder back with the app closed, start, import the browser data.
  await backend.restart((folder) => {
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true });
    cpSync(backup, folder, { recursive: true });
  });
  const fresh = await context.newPage();
  const errors = watchErrors(fresh);
  await skipTours(fresh);
  await fresh.goto(url);
  await fresh.getByRole('button', { name: /Load data/ }).click();
  // The datasets are as they were: current, not stale, nothing to rebuild.
  await expect(currentDatasets(fresh)).toHaveCount(3);
  await fresh.locator('.app-header').getByRole('button', { name: 'Menu' }).click();
  await fresh.getByRole('button', { name: /browser data/ }).click();
  await fresh
    .getByTestId('data-dialog')
    .getByLabel('Import browser data')
    .setInputFiles(join(backend.service()!.userData, 'browser-data.json'));
  await expect(fresh.locator('.notice', { hasText: 'Browser data imported' })).toBeVisible();
  await fresh.getByTestId('data-dialog').getByRole('button', { name: 'Close' }).click();

  const load = datasetRow(fresh, SHORT).getByRole('button', { name: 'Load', exact: true });
  if (await load.count()) await load.click();
  await fresh.getByTestId('datasets-browser').getByRole('button', { name: 'Done' }).click();
  const choice = fresh.getByLabel('Context A dataset');
  await choice.selectOption({
    label: await choice.locator('option', { hasText: SHORT }).innerText(),
  });
  await expect(fresh.getByLabel('Saved queries')).toContainText('Query in the backup');
  await addPanel(fresh, 'Annotations');
  await expect(
    fresh.locator('.annotations-panel .annotation', { hasText: 'note in the backup' }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
  rmSync(backup, { recursive: true, force: true });
});

test('a climatology with depth levels: the map draws the level the analyst chooses [V-06] [FR-35] [FR-12] [FR-16]', async ({
  page,
  backend,
}) => {
  const errors = watchErrors(page);
  await openWithDemo(page);
  const service = backend.service()!;
  // The scientist installs a climatology that has depth levels (SYNTHETIC, 0 to 500 m).
  const installed = await execute(service.origin, 'climatology-install', {
    path: syntheticDepthClimatology(service.userData),
  });
  expect(installed.ok, JSON.stringify(installed)).toBe(true);

  await openTrip(page, SHORT);
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  await page
    .locator('.panel', { has: map })
    .getByRole('button', { name: /Settings/ })
    .click();
  await expect(map.getByLabel('Climatology depth')).toHaveCount(0);
  // Every level is asked for at once, so that all are coloured on one scale.
  const every = page.waitForResponse((r) => /climatology\/cube\?/.test(r.url()));
  await map.getByLabel('Climatology overlay').selectOption('temperature');
  const asked = await every;
  expect(new URL(asked.url()).searchParams.has('z')).toBe(false);
  expect((await asked.json()).domain.axes.z.values).toHaveLength(12);
  // The levels offered are the climatology's own, shallowest first and chosen.
  const depth = map.getByLabel('Climatology depth');
  await expect(depth.locator('option')).toHaveText([
    'at 0 m',
    'at 5 m',
    'at 10 m',
    'at 20 m',
    'at 30 m',
    'at 50 m',
    'at 75 m',
    'at 100 m',
    'at 150 m',
    'at 200 m',
    'at 300 m',
    'at 500 m',
  ]);
  await expect(depth).toHaveValue('0');
  const legend = map.locator('.map-legend.clim');
  await expect(legend).toContainText('Climatology temperature at 0 m');
  // The legend gives the one scale for every level, and what the level drawn holds.
  const scale = async () => [
    await legend.locator('span').nth(1).innerText(),
    await legend.locator('span').nth(3).innerText(),
  ];
  const drawn = async () => {
    const m = /at \d+ m \((-?[\d.]+) to (-?[\d.]+)\)/.exec(
      await legend.locator('span').first().innerText(),
    );
    return m ? ([Number(m[1]), Number(m[2])] as [number, number]) : null;
  };
  const whole = await scale();
  const atSurface = (await drawn())!;
  expect(atSurface[1]).toBe(Number(whole[1]));

  // Choosing a depth asks the service nothing more: the level is already held.
  let again = 0;
  page.on('request', (r) => {
    if (/climatology\/cube\?/.test(r.url())) again++;
  });
  await depth.selectOption('200');
  await expect(legend).toContainText('Climatology temperature at 200 m');
  // The synthetic field cools with depth: the level drawn is colder, on the same scale,
  // so its colours sit lower on the ramp than the surface's did.
  await expect.poll(async () => (await drawn())?.[1]).toBeLessThan(atSurface[0]);
  expect(await scale()).toEqual(whole);
  expect(again).toBe(0);
  expect(errors).toEqual([]);
});
