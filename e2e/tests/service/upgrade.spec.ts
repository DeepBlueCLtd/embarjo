/**
 * Upgrade and roll back, with the browser's own data (V-06 with V-08 and V-11): the
 * launcher starts the service on the installed app's fixed origin, backs up `user.sqlite`
 * before a new version first runs, and puts it back on rollback. Real service only. There
 * is one version of the software, so the upgrade is the launcher finding that an older
 * version ran last; no data migration runs here. All data is SYNTHETIC.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import {
  copyUserData,
  demoUserData,
  INSTALLED_ORIGIN,
  launch,
  makeAppFolder,
  stopLaunched,
} from '../../service/harness';
import {
  addPanel,
  annotateSelection,
  currentDatasets,
  expect,
  openBrowser,
  openTrip,
  pickParams,
  test,
  watchErrors,
} from '../fixtures';

const APP = `${INSTALLED_ORIGIN}/app/`;
const SHORT = 'mid-latitude, 6 h';

async function saveQuery(page: Page, name: string): Promise<void> {
  await page.getByLabel('Saved queries').selectOption('__save');
  await page.getByTestId('ask-dialog').getByRole('textbox').fill(name);
  await page.getByTestId('ask-dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Saved queries')).toContainText(name);
}

/** Open the app with the short trip in Context A, a Timeline and the Annotations list. */
async function openApp(context: BrowserContext, url = APP): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  await openBrowser(page);
  await expect(currentDatasets(page)).toHaveCount(3);
  await openTrip(page, SHORT);
  if (!(await page.locator('.timeline-panel').count())) {
    await addPanel(page, 'Timeline');
    await pickParams(page, 'timeline-params', [/^Temperature/]);
  }
  if (!(await page.locator('.annotations-panel').count())) await addPanel(page, 'Annotations');
  return page;
}

const note = (page: Page, text: string) =>
  page.locator('.annotations-panel .annotation', { hasText: text });

async function openBrowserData(page: Page) {
  await page.locator('.app-header').getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /browser data/ }).click();
  return page.getByTestId('data-dialog');
}

test('upgrade keeps server and browser data; rollback restores both to before the upgrade [V-06] [V-08] [V-11] [OPS-04] [NFR-05] [FR-15]', async ({
  context,
}, info) => {
  const app = join(info.outputDir, 'app');
  const userData = join(info.outputDir, 'user');
  mkdirSync(app, { recursive: true });
  copyUserData(demoUserData(), userData);
  makeAppFolder(app, userData);
  await context.addInitScript(() => localStorage.setItem('embarjo-tours', JSON.stringify(['app'])));
  const start = (...args: string[]) => {
    const run = launch(app, args);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    return run.stdout;
  };

  try {
    // The version in use: an annotation (server data) and a saved query (browser data).
    start();
    let page = await openApp(context);
    const errors = watchErrors(page);
    await annotateSelection(page, 'Synthetic note from before the upgrade', 'Eddy');
    await expect(note(page, 'before the upgrade')).toBeVisible();
    await saveQuery(page, 'Query before the upgrade');
    // Before upgrading, the analyst exports the browser data into the user data folder.
    const data = await openBrowserData(page);
    const download = page.waitForEvent('download');
    await data.getByRole('button', { name: 'Export all' }).click();
    const exported = join(userData, 'browser-data-before-upgrade.json');
    await (await download).saveAs(exported);
    expect(errors).toEqual([]);
    await page.close();
    await stopLaunched(userData);

    // Upgrade: a newer version's first start backs up user.sqlite (OPS-04).
    writeFileSync(join(userData, 'app-version.txt'), '0.0.1\n');
    expect(start()).toContain('Backed up user data');
    expect(readdirSync(join(userData, 'backups')).join()).toContain('user-0.0.1-before-');
    // Same origin, same browser profile: both kinds of data are still there (NFR-05).
    page = await openApp(context);
    await expect(note(page, 'before the upgrade')).toBeVisible();
    await expect(page.getByLabel('Saved queries')).toContainText('Query before the upgrade');
    // Work done on the new version, which a rollback gives up.
    await annotateSelection(page, 'Synthetic note from after the upgrade', 'Eddy');
    await expect(note(page, 'after the upgrade')).toBeVisible();
    await saveQuery(page, 'Query after the upgrade');

    // Rollback is refused while the app runs, then restores the backup.
    expect(launch(app, ['--restore-backup']).status).toBe(1);
    await page.close();
    await stopLaunched(userData);
    expect(start('--restore-backup')).toContain('Restored');

    // Start again and reset the browser data, as the launcher's option does, then import
    // the export made before the upgrade.
    start('--reset-browser-data');
    page = await openApp(context, `${APP}?reset-browser-data=1`);
    await expect(page).not.toHaveURL(/reset-browser-data/);
    await expect(note(page, 'before the upgrade')).toBeVisible();
    await expect(note(page, 'after the upgrade')).toHaveCount(0);
    await expect(page.getByLabel('Saved queries')).not.toContainText('Query');
    const restore = await openBrowserData(page);
    await restore.getByLabel('Import browser data').setInputFiles(exported);
    await expect(page.locator('.notice', { hasText: 'Browser data imported' })).toBeVisible();
    await restore.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByLabel('Saved queries')).toContainText('Query before the upgrade');
    await expect(page.getByLabel('Saved queries')).not.toContainText('Query after the upgrade');
  } finally {
    await stopLaunched(userData);
    // The copies of the demo datasets and of the client are too large to keep.
    rmSync(userData, { recursive: true, force: true });
    rmSync(app, { recursive: true, force: true });
  }
});
