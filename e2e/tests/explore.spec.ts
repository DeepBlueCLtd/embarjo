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
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/, /surface_temp/]);
  const plot = page.locator('.timeline-panel');
  await expect(plot.locator('.plot-status')).toContainText('Raw rows');
  // Each parameter is a lane; a derived one names its model and version.
  await expect(plot.locator('.track-head', { hasText: 'surface_temp 1.0.0' })).toBeVisible();
  await expect(plot.locator('canvas').first()).toBeVisible();
  // Colour every lane by a third parameter, on one scale with a colour bar.
  await plot.getByLabel('Colour by').selectOption('z');
  await pickParams(page, 'timeline-z', [/^Depth/]);
  await expect(plot.getByTestId('timeline-colour-bar')).toContainText('Depth');
  expect(errors).toEqual([]);
});

test('a long window uses an overview level and says so [V-06] [FR-31]', async ({ page }) => {
  await openTrip(page, 'mid-latitude, 3 days');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await expect(page.locator('.timeline-panel .plot-status')).toContainText('overview');
});

test('select on the plot, annotate, and export the annotations [V-06] [FR-45] [FR-46] [FR-56]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const canvas = page.locator('.timeline-panel .u-over');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  // Selection actions sit on the frame of every panel on the context.
  await expect(page.locator('.frame-selection')).toContainText('selected');
  await page.locator('.frame-selection').getByRole('button', { name: 'Annotate…' }).click();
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
  // The chip appears on the context's card.
  await expect(page.locator('.ctx-card .filter-chip')).toHaveCount(1);
  await expect(page.locator('.ctx-card .filter-chip')).toContainText('⇕');
});

test('compare two contexts side by side [V-06] [FR-29]', async ({ page }) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await page.getByRole('button', { name: '+ Context', exact: true }).click();
  await expect(page.locator('.ctx-card')).toHaveCount(2);
  // Each context has its own lane on the time strip; replay appears once.
  await expect(page.locator('.strip-lane')).toHaveCount(2);
  await expect(page.locator('.timebar .play')).toHaveCount(1);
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

test('build a filter in the popup, edit it from its chip, then remove it [V-06] [FR-32]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  const bar = page.locator('.ctx-card').first();
  await bar.getByRole('button', { name: '+ Filter' }).click();
  const dialog = page.getByTestId('filter-dialog');
  await expect(dialog).toContainText('Add filter');
  const param = dialog.getByLabel('Parameter');
  const temperature = param.locator('option', { hasText: /^Temperature/ }).first();
  const label = (await temperature.textContent())!;
  await param.selectOption((await temperature.getAttribute('value'))!);
  await dialog.getByLabel('Operator').selectOption('>');
  await dialog.getByLabel('Value').fill('5');
  await dialog.getByRole('button', { name: '+ Condition' }).click();
  await dialog.getByRole('button', { name: /Match any/ }).click();
  // The new condition opens in the edit card below the popup's chips.
  await dialog.getByLabel('Operator').selectOption('isNull');
  await expect(dialog.getByTestId('filter-preview')).toContainText('OR');
  await dialog.getByRole('button', { name: 'Add filter' }).click();
  await expect(dialog).toBeHidden();

  // The chip shows the query as tokens: parameter, operator, value, combinator.
  const chip = bar.locator('.filter-chip');
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('.token.param').first()).toHaveText(label);
  await expect(chip.locator('.token.op').first()).toHaveText('>');
  await expect(chip.locator('.token.value').first()).toHaveText('5');
  await expect(chip.locator('.token.logic')).toHaveText('OR');

  // Double-click reopens it for editing, filled in from the chip.
  await chip.dblclick();
  await expect(dialog).toContainText('Edit filter');
  await expect(dialog.getByLabel('Value')).toHaveValue('5');
  await dialog.getByLabel('Value').fill('7');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('.token.value').first()).toHaveText('7');

  // The pencil opens the same editor; × removes the chip.
  await chip.getByRole('button', { name: /^Edit filter/ }).click();
  await expect(dialog).toContainText('Edit filter');
  await page.keyboard.press('Escape');
  await chip.getByRole('button', { name: /^Remove filter/ }).click();
  await expect(chip).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('build a filter with a nested group, shown as a bracketed chip [V-06] [FR-32]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  const bar = page.locator('.ctx-card').first();
  await bar.getByRole('button', { name: '+ Filter' }).click();
  const dialog = page.getByTestId('filter-dialog');
  const chips = dialog.getByTestId('builder-chips');
  await dialog.getByLabel('Value').fill('5');

  // + Group adds a group with the opposite combinator and opens it on a new condition.
  await chips.getByRole('button', { name: '+ Group' }).click();
  await expect(dialog.getByRole('navigation', { name: 'Open group' })).toContainText('Group 1');
  await expect(dialog.getByRole('button', { name: /Match any/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByLabel('Value').fill('2');
  await chips.getByRole('button', { name: '+ Condition' }).click();
  await dialog.getByLabel('Operator').selectOption('isNull');
  await dialog.getByRole('checkbox', { name: 'NOT (this group)' }).check();

  // Back at the top, the group is one chip: NOT ( … OR … ).
  await dialog.getByRole('button', { name: 'Whole filter' }).click();
  const group = chips.locator('.builder-chip.group');
  await expect(group).toHaveCount(1);
  await expect(group.locator('.token.paren')).toHaveText(['(', ')']);
  await expect(group).toContainText('OR');
  await expect(group).toContainText('NOT');
  await dialog.getByRole('button', { name: 'Add filter' }).click();
  await expect(dialog).toBeHidden();

  const chip = bar.locator('.filter-chip');
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('.group-tokens .token.paren')).toHaveText(['(', ')']);
  await expect(chip.locator('.token.logic')).toHaveText(['AND', 'NOT', 'OR']);

  // Reopened, the group chip opens its own level again.
  await chip.dblclick();
  await dialog.getByRole('button', { name: /^Open group/ }).click();
  await expect(dialog.getByRole('checkbox', { name: 'NOT (this group)' })).toBeChecked();
  await expect(dialog.getByLabel('Value')).toHaveValue('2');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
