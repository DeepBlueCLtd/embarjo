import {
  currentDatasets,
  openBrowser,
  openWithDemo,
  watchErrors,
  home,
  tripFolder,
  expect,
  test,
} from './fixtures';

test('first run: empty catalogue, the app tour leads into loading data [V-06] [FR-40] [FR-01]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto(await home(page, 'empty'));
  // The app-wide tour starts automatically the first time (FR-40).
  const card = page.locator('.tour-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Welcome');
  await card.getByRole('button', { name: /Next/ }).click();
  // On an empty catalogue the second step is Load data, which is where a trip is imported.
  await expect(card).toContainText('Load data');
  await expect(card).toContainText('Importing a new trip folder');
  // Finish the tour.
  for (let i = 0; i < 12 && (await card.isVisible()); i++)
    await card.getByRole('button', { name: /Next|Done|Finish/ }).click();
  await expect(card).toBeHidden();
  // The app starts with no panels: the start screen offers import, panels and layouts.
  await expect(page.getByTestId('empty-dock')).toContainText('No trips yet');
  await expect(page.locator('.panel')).toHaveCount(0);

  // Import with quarantined rows (FR-01, FR-04, FR-05), from the Datasets browser.
  await openBrowser(page);
  await page.getByRole('button', { name: 'Import a new trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  await expect(dialog.getByText('Data folders:')).toBeVisible();
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill(tripFolder(page, 'north-atlantic-short'));
  await dialog.getByRole('button', { name: 'Go', exact: true }).click();
  const preview = dialog.getByTestId('trip-preview');
  // A quick look (FR-02): spans and estimated rows; rows are checked by the import.
  await expect(preview).toContainText('Rows (estimated)');
  await expect(preview).toContainText('gap of');
  await expect(preview.getByTestId('preview-quick-note')).toContainText('counted by the import');
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(currentDatasets(page)).toHaveCount(1, { timeout: 60_000 });

  // The tour is not shown again.
  await page.reload();
  await expect(card).toBeHidden();
  await openBrowser(page);
  await expect(page.locator('[data-testid^="db-row-"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('importing the same file set again offers to open the existing dataset [V-06] [FR-07]', async ({
  page,
}) => {
  await openWithDemo(page);
  await page.getByRole('button', { name: 'Import a new trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  await expect(dialog.getByText('Data folders:')).toBeVisible();
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill(tripFolder(page, 'far-north'));
  await dialog.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(dialog.getByTestId('trip-preview')).toContainText('already imported');
  await dialog.getByRole('button', { name: 'Open existing' }).click();
  await expect(page.locator('.status-footer')).toContainText('far north');
  await expect(page.locator('[data-testid^="db-row-"]')).toHaveCount(3);
});

test('opens with no panels; a stored layout opens a realistic analysis [V-06] [FR-35] [FR-48]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem('embarjo-tours', JSON.stringify(['app'])));
  await page.goto(await home(page));
  const start = page.getByTestId('empty-dock');
  await expect(start).toBeVisible();
  await expect(page.locator('.panel')).toHaveCount(0);
  await expect(start.locator('.panel-tile')).toHaveCount(7);
  await start.locator('.layout-item', { hasText: 'Front survey' }).click();
  await expect(start).toBeHidden();
  await expect(page.locator('.panel')).toHaveCount(4);
  await expect(page.locator('.timeline-panel')).toBeVisible();
  expect(errors).toEqual([]);
});
