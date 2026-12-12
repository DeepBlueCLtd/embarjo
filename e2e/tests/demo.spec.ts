/** In-app dialogs and the preview's reset demo button. All data is SYNTHETIC. */
import { expect, test } from '@playwright/test';
import { openWithDemo } from './fixtures';

test('[FR-49] saving a query asks for its name in the app, not a browser prompt', async ({
  page,
}) => {
  await openWithDemo(page);
  page.on('dialog', () => {
    throw new Error('a browser dialog opened');
  });
  await page
    .locator('.dataset', { hasText: '6 h' })
    .getByRole('button', { name: /Open in Context A/ })
    .click();
  await page.getByLabel('Saved queries').selectOption('__save');
  const ask = page.getByTestId('ask-dialog');
  await expect(ask).toBeVisible();
  await ask.getByRole('textbox').fill('Warm water');
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Saved queries')).toContainText('Warm water');
});

test('[D-12] reset demo clears this preview and starts again with the demo trips', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openWithDemo(page);
  await page
    .locator('.dataset', { hasText: '6 h' })
    .getByRole('button', { name: /Open in Context A/ })
    .click();
  await page.getByLabel('Saved queries').selectOption('__save');
  await page.getByTestId('ask-dialog').getByRole('textbox').fill('Before reset');
  await page.getByTestId('ask-dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Saved queries')).toContainText('Before reset');

  await page.getByTestId('reset-demo').click();
  await page.getByTestId('ask-dialog').getByRole('button', { name: 'Reset' }).click();
  await expect(page.locator('.dataset .badge.ready')).toHaveCount(3, { timeout: 120_000 });
  await expect(page).not.toHaveURL(/reset-browser-data/);
  await page
    .locator('.dataset', { hasText: '6 h' })
    .getByRole('button', { name: /Open in Context A/ })
    .click();
  await expect(page.getByLabel('Saved queries')).not.toContainText('Before reset');
});
