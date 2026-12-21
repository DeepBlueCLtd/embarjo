import { expect, test } from '@playwright/test';
import { addPanel, watchErrors } from './fixtures';

test('first run: empty catalogue, the app tour leads into importing a trip [V-06] [FR-40] [FR-01]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('./?demo=none');
  // The app-wide tour starts automatically the first time (FR-40).
  const card = page.locator('.tour-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Welcome');
  await card.getByRole('button', { name: /Next/ }).click();
  // On an empty catalogue the second step is importing a first trip.
  await expect(card).toContainText('Import a trip');
  // Finish the tour.
  for (let i = 0; i < 12 && (await card.isVisible()); i++)
    await card.getByRole('button', { name: /Next|Done|Finish/ }).click();
  await expect(card).toBeHidden();
  // The app starts with no panels: the start screen offers import, panels and layouts.
  await expect(page.getByTestId('empty-dock')).toContainText('No trips yet');
  await expect(page.locator('.panel')).toHaveCount(0);
  await addPanel(page, 'Datasets');

  // Import with quarantined rows (FR-01, FR-04, FR-05).
  await page.locator('.app-header').getByRole('button', { name: 'Import trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  await expect(dialog.getByText('Data folders:')).toBeVisible();
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill('/data/demo-trips/north-atlantic-short');
  await dialog.getByRole('button', { name: 'Go' }).click();
  const preview = dialog.getByTestId('trip-preview');
  // A quick look (FR-02): spans and estimated rows; rows are checked by the import.
  await expect(preview).toContainText('Rows (estimated)');
  await expect(preview).toContainText('gap of');
  await expect(preview.getByTestId('preview-quick-note')).toContainText('counted by the import');
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('.dataset .badge.ready')).toHaveCount(1, { timeout: 60_000 });

  // The tour is not shown again.
  await page.reload();
  await expect(page.locator('.dataset')).toHaveCount(1);
  await expect(card).toBeHidden();
  expect(errors).toEqual([]);
});

test('importing the same file set again offers to open the existing dataset [V-06] [FR-07]', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('embarjo-tours', JSON.stringify(['app'])));
  await page.goto('./');
  await addPanel(page, 'Datasets');
  await expect(page.locator('.dataset .badge.ready')).toHaveCount(3, { timeout: 90_000 });
  await page.locator('.app-header').getByRole('button', { name: 'Import trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  await expect(dialog.getByText('Data folders:')).toBeVisible();
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill('/data/demo-trips/far-north');
  await dialog.getByRole('button', { name: 'Go' }).click();
  await expect(dialog.getByTestId('trip-preview')).toContainText('already imported');
  await dialog.getByRole('button', { name: 'Open existing' }).click();
  await expect(page.locator('.status-footer')).toContainText('far north');
  await expect(page.locator('.dataset')).toHaveCount(3);
});

test('opens with no panels; a stored layout opens a realistic analysis [V-06] [FR-35] [FR-48]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem('embarjo-tours', JSON.stringify(['app'])));
  await page.goto('./');
  const start = page.getByTestId('empty-dock');
  await expect(start).toBeVisible();
  await expect(page.locator('.panel')).toHaveCount(0);
  await expect(start.locator('.panel-tile')).toHaveCount(7);
  await start.locator('.layout-item', { hasText: 'Front survey' }).click();
  await expect(start).toBeHidden();
  await expect(page.locator('.panel')).toHaveCount(4);
  await expect(page.locator('.plot-panel')).toBeVisible();
  expect(errors).toEqual([]);
});
