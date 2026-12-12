import { expect, test } from '@playwright/test';
import { addPanel, openTrip, openWithDemo, pickParams, watchErrors } from './fixtures';

test.beforeEach(async ({ page }) => {
  await openWithDemo(page);
});

test('explore: plot a measured and a derived parameter at raw resolution [V-06] [FR-31] [FR-35] [FR-36]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await pickParams(page, 'plot-y', [/^Temperature/, /surface_temp/]);
  const plot = page.locator('.plot-panel');
  await expect(plot.locator('.plot-status')).toContainText('Raw rows');
  await expect(plot.locator('.u-legend')).toContainText('surface_temp 1.0.0');
  await expect(plot.locator('canvas').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a long window uses an overview level and says so [V-06] [FR-31]', async ({ page }) => {
  await openTrip(page, 'mid-latitude, 3 days');
  await pickParams(page, 'plot-y', [/^Temperature/]);
  await expect(page.locator('.plot-panel .plot-status')).toContainText('overview');
});

test('select on the plot, annotate, and export the annotations [V-06] [FR-45] [FR-46] [FR-56]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await pickParams(page, 'plot-y', [/^Temperature/]);
  const canvas = page.locator('.plot-panel .u-over');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.plot-panel .selection-tools')).toContainText('selected');
  await page.locator('.plot-panel').getByRole('button', { name: 'Annotate…' }).click();
  const dialog = page.getByTestId('annotate-dialog');
  await dialog.getByLabel('Note').fill('Synthetic test note: warm patch');
  await dialog.getByLabel('Add tag').fill('Eddy');
  await dialog.getByLabel('Add tag').press('Enter');
  await dialog.getByRole('button', { name: 'Create annotation' }).click();
  await expect(dialog).toBeHidden();

  await addPanel(page, 'Annotations');
  const panel = page.locator('.annotations-panel');
  await expect(panel.locator('.annotation', { hasText: 'warm patch' })).toBeVisible();
  // Model annotations are listed and read-only (FR-47).
  const model = panel.locator('.annotation', { hasText: 'front_detector' }).first();
  await expect(model).toContainText('read-only');
  await expect(model.getByRole('button', { name: 'Delete annotation' })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
});

test('a slider filter becomes a chip and masks the data [V-06] [FR-32] [FR-33]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Sliders');
  const panel = page.locator('.sliders-panel');
  await panel.getByRole('button', { name: '+ Slider' }).click();
  const handle = panel.getByRole('slider').first();
  await expect(handle).toBeVisible();
  await handle.focus();
  for (let i = 0; i < 30; i++) await handle.press('ArrowDown');
  await expect(page.locator('.filterbar .chip')).toHaveCount(1);
  await expect(page.locator('.filterbar .chip')).toContainText('⇕');
});

test('compare two contexts side by side [V-06] [FR-29]', async ({ page }) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await page.getByRole('button', { name: /\+ Context/ }).click();
  await page.locator('.menu-items button').first().click();
  await expect(page.locator('.app-header .context-chip')).toHaveCount(2);
});

test('replay moves the cursor without rerunning models [V-06] [FR-41] [FR-42]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await page.locator('.timebar .play').click();
  await page.waitForTimeout(1500);
  await page.locator('.timebar .play').click();
  await expect(page.locator('.timebar')).not.toContainText(/⟲\s*0 s/);
});
