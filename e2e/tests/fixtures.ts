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

/**
 * Open the app with the three synthetic demo trips, add the Datasets panel (the app
 * starts with no panels) and wait until the trips are ready.
 */
export async function openWithDemo(page: Page): Promise<void> {
  await skipTours(page);
  await page.goto('./');
  await addPanel(page, 'Datasets');
  await expect(page.locator('.dataset .badge.ready')).toHaveCount(3, { timeout: 90_000 });
}

export function datasetRow(page: Page, text: string) {
  return page.locator('.dataset', { hasText: text });
}

/** Open a demo trip in Context A. */
export async function openTrip(page: Page, text: string): Promise<void> {
  await datasetRow(page, text)
    .getByRole('button', { name: /Open in Context A/ })
    .click();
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

/** Add a panel with the header's Add panel button. */
export async function addPanel(page: Page, title: string): Promise<void> {
  await page.locator('.app-header').getByRole('button', { name: 'Add panel' }).click();
  await page
    .locator('.add-panel-popover .panel-tile', { has: page.locator('b', { hasText: title }) })
    .first()
    .click();
  await expect(page.locator('.add-panel-popover')).toBeHidden();
}
