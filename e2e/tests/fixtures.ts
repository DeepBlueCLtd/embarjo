/**
 * Shared by every journey. The journeys run against two targets (V-06): the client on the
 * in-browser mock (playwright.config.ts) and the client served by the REAL service
 * (playwright.service.config.ts). A test asks the backend for its start page and for the
 * demo trip folders, and is otherwise the same on both. All data is SYNTHETIC.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect } from '@playwright/test';
import {
  copyUserData,
  dataRoot,
  demoUserData,
  FIRST_PORT,
  serviceLog,
  startService,
  type Service,
} from '../service/harness';

export { expect };

/** What a test starts from: the three demo trips already imported, or nothing at all. */
export type Catalogue = 'demo' | 'empty';

export interface Backend {
  kind: 'mock' | 'service';
  /** The folder that holds the demo trip folders, as the trip picker names it. */
  tripsFolder: string;
  /** The page to open for a catalogue. On the real service the first call starts it. */
  home(catalogue?: Catalogue): Promise<string>;
  /** The running real service; null on the mock, and before `home` on the service. */
  service(): Service | null;
  /**
   * Real service only: stop it, do `whileStopped` to its user data folder (a backup, a
   * restore), then start it again on that folder.
   */
  restart(whileStopped?: (userData: string) => void): Promise<Service>;
}

interface Options {
  target: 'mock' | 'service';
}

const backends = new WeakMap<Page, Backend>();

function backendOf(page: Page): Backend {
  const b = backends.get(page);
  if (!b) throw new Error("import `test` from './fixtures', not from '@playwright/test'");
  return b;
}

export const test = base.extend<Options & { backend: Backend; offHost: string[] }>({
  target: ['mock', { option: true }],

  // On the real service each parallel worker has its own port, so its own origin.
  baseURL: async ({ target, baseURL }, use, info) => {
    await use(
      target === 'service' ? `http://127.0.0.1:${FIRST_PORT + info.parallelIndex}/app/` : baseURL,
    );
  },

  backend: async ({ target }, use, info) => {
    if (target === 'mock') {
      await use({
        kind: 'mock',
        tripsFolder: '/data/demo-trips',
        home: (catalogue = 'demo') => Promise.resolve(catalogue === 'demo' ? './' : './?demo=none'),
        service: () => null,
        restart: () => Promise.reject(new Error('the mock has no service to restart')),
      });
      return;
    }
    const userData = join(info.outputDir, 'user-data');
    const port = FIRST_PORT + info.parallelIndex;
    let service: Service | null = null;
    let started: Catalogue | null = null;
    await use({
      kind: 'service',
      tripsFolder: join(dataRoot(), 'demo-trips'),
      home: async (catalogue = 'demo') => {
        if (started && started !== catalogue)
          throw new Error(`this test's service already runs on the ${started} catalogue`);
        if (!service) {
          if (catalogue === 'demo') copyUserData(demoUserData(), userData);
          else mkdirSync(userData, { recursive: true });
          service = await startService(userData, port);
          started = catalogue;
        }
        return './';
      },
      service: () => service,
      restart: async (whileStopped) => {
        await service?.stop();
        whileStopped?.(userData);
        service = await startService(userData, port);
        return service;
      },
    });
    // `service` is assigned inside the callbacks above, which the compiler cannot follow.
    const ran = service as Service | null;
    await ran?.stop();
    if (ran && info.status !== info.expectedStatus)
      await info.attach('service-log', { body: serviceLog(userData), contentType: 'text/plain' });
    // Each copy holds the three demo datasets: too large to keep, even for a failing test.
    rmSync(userData, { recursive: true, force: true });
  },

  // NFR-04: the app works offline, so a request to any other host fails the journey.
  offHost: [
    async ({ context }, use) => {
      const seen: string[] = [];
      context.on('request', (r) => {
        const url = new URL(r.url());
        if (/^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1')
          seen.push(r.url());
      });
      await use(seen);
      expect(seen, 'requests to a host other than 127.0.0.1 (NFR-04)').toEqual([]);
    },
    { auto: true },
  ],

  page: async ({ page, backend }, use) => {
    backends.set(page, backend);
    await use(page);
  },
});

/** The start page for this test's backend (see `Backend.home`). */
export function home(page: Page, catalogue: Catalogue = 'demo'): Promise<string> {
  return backendOf(page).home(catalogue);
}

/** A demo trip's folder as typed into the trip picker, e.g. `tripFolder(page, 'far-north')`. */
export function tripFolder(page: Page, name: string): string {
  const b = backendOf(page);
  return b.kind === 'mock' ? `${b.tripsFolder}/${name}` : join(b.tripsFolder, name);
}

/** Mark the app tour as seen, so it does not cover the page (tours have their own test). */
export async function skipTours(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('embarjo-tours', JSON.stringify(['app'])));
}

/** Collect page errors; journeys fail on any uncaught error (FR-53). */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Open the Datasets browser with the Load data button, unless it is already open. */
export async function openBrowser(page: Page): Promise<void> {
  const browser = page.getByTestId('datasets-browser');
  if (!(await browser.isVisible())) await page.getByRole('button', { name: /Load data/ }).click();
  await expect(browser).toBeVisible();
}

/** The Datasets browser's rows whose build state is current. */
export function currentDatasets(page: Page) {
  return page.locator('[data-testid^="db-row-"] .db-state.tone-ok');
}

/**
 * Open the app with the three synthetic demo trips and wait, in the Datasets browser,
 * until all three are built.
 */
export async function openWithDemo(page: Page): Promise<void> {
  await skipTours(page);
  await page.goto(await home(page));
  await openBrowser(page);
  await expect(currentDatasets(page)).toHaveCount(3, { timeout: 90_000 });
}

export function datasetRow(page: Page, text: string) {
  return page.locator('[data-testid^="db-row-"]', { hasText: text });
}

/** Load a demo trip in the Datasets browser and choose it in Context A. */
export async function openTrip(page: Page, text: string): Promise<void> {
  await openBrowser(page);
  const load = datasetRow(page, text).getByRole('button', { name: 'Load', exact: true });
  if (await load.count()) await load.click();
  await page.getByTestId('datasets-browser').getByRole('button', { name: 'Done' }).click();
  const choice = page.getByLabel('Context A dataset');
  const value = await choice.locator('option', { hasText: text }).getAttribute('value');
  await choice.selectOption(value!);
  await expect(page.locator('.status-footer')).toContainText(text);
}

/** Pick parameters in a parameter picker by visible text. */
export async function pickParams(page: Page, testId: string, names: RegExp[]): Promise<void> {
  await page.getByTestId(testId).first().click();
  for (const n of names)
    await page.locator('.param-popup .param-item').filter({ hasText: n }).first().click();
  await page.keyboard.press('Escape');
  await page.locator('.app-header .brand').click();
}

/** Add a panel with the top bar's Add panel button. */
export async function addPanel(page: Page, title: string): Promise<void> {
  await page.locator('.app-header').getByRole('button', { name: 'Add panel' }).click();
  await page
    .locator('.add-panel-popover .panel-tile', { has: page.locator('b', { hasText: title }) })
    .first()
    .click();
  await expect(page.locator('.add-panel-popover')).toBeHidden();
}

/**
 * Drag a selection across the first Timeline panel and save it as a manual annotation
 * with this note and tag (an annotation needs at least one tag). The Timeline must already
 * show a parameter.
 */
export async function annotateSelection(page: Page, note: string, tag: string): Promise<void> {
  const canvas = page.locator('.timeline-panel .u-over').first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  // Selection actions sit on the frame of every panel on the context.
  await expect(page.locator('.frame-selection').first()).toContainText('selected');
  await page.locator('.frame-selection').first().getByRole('button', { name: 'Annotate…' }).click();
  const dialog = page.getByTestId('annotate-dialog');
  await dialog.getByLabel('Note').fill(note);
  await dialog.getByLabel('Add tag').fill(tag);
  await dialog.getByLabel('Add tag').press('Enter');
  await dialog.getByRole('button', { name: 'Create annotation' }).click();
  await expect(dialog).toBeHidden();
}

/** Type a trip folder into the import dialog's picker and wait for its preview. */
export async function previewTrip(page: Page, name: string) {
  await openBrowser(page);
  await page.getByRole('button', { name: 'Import a new trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill(tripFolder(page, name));
  await dialog.getByRole('button', { name: 'Go', exact: true }).click();
  const preview = dialog.getByTestId('trip-preview');
  await expect(preview).toBeVisible();
  return { dialog, preview };
}

/** Choose an item of the app menu (the ⋯ button at the right of the top bar). */
export async function fromMenu(page: Page, item: string | RegExp): Promise<void> {
  const menu = page.locator('.app-header').getByRole('button', { name: 'Menu' });
  await expect(async () => {
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
    await page.getByRole('button', { name: item }).click({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
}
