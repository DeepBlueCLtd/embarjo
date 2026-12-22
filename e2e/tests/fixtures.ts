import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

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
  await page.goto('./');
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
