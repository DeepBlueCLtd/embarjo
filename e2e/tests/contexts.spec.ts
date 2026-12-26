/**
 * What a context holds beyond its dataset: a relative context that follows its parent's
 * window, and several range sliders that narrow the same data together. Like every
 * journey they run on the mock and on the real service. All data is SYNTHETIC.
 */
import type { Page } from '@playwright/test';
import {
  addPanel,
  expect,
  openTrip,
  openWithDemo,
  pickParams,
  test,
  watchErrors,
} from './fixtures';

const seconds = (text: string) => Date.parse(text.replace(' ', 'T') + 'Z') / 1000;

async function windowOf(page: Page, context: string): Promise<[number, number]> {
  return [
    seconds(await page.getByLabel(`${context} window start`).inputValue()),
    seconds(await page.getByLabel(`${context} window end`).inputValue()),
  ];
}

/** The rows a Timeline says it holds, once it has finished reading. */
async function rowsShown(page: Page): Promise<number> {
  const status = page.locator('.timeline-panel .plot-status').first();
  await expect(status).toContainText(/[\d,]+ rows/);
  await expect(status).not.toContainText('loading');
  return Number(/([\d,]+) rows/.exec((await status.textContent())!)![1]!.replace(/,/g, ''));
}

test.beforeEach(async ({ page }) => {
  await openWithDemo(page);
});

test('a relative context follows its parent window by its offset, and only an absolute context can be a parent [V-06] [FR-29]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const parent = await windowOf(page, 'Context A');
  expect(parent[1] - parent[0]).toBeGreaterThan(3600);

  // One hour behind to start with: same dataset, same length, shifted.
  await page.getByRole('button', { name: '+ Relative to A' }).click();
  const card = page.getByRole('region', { name: 'Context B' });
  await expect(card).toBeVisible();
  await expect(page.getByLabel('Context B offset in minutes')).toHaveValue('60');
  await expect(page.getByLabel('Context B dataset')).toHaveValue(
    await page.getByLabel('Context A dataset').inputValue(),
  );
  expect(await windowOf(page, 'Context B')).toEqual([parent[0] + 3600, parent[1] + 3600]);

  // Its window is its parent's to set: the inputs and zoom buttons are not offered.
  await expect(page.getByLabel('Context B window start')).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Zoom in' })).toBeDisabled();

  // Change the offset, then the parent's window: the relative context follows both.
  await page.getByLabel('Context B offset in minutes').fill('-30');
  expect(await windowOf(page, 'Context B')).toEqual([parent[0] - 1800, parent[1] - 1800]);
  await page
    .getByRole('region', { name: 'Context A' })
    .getByRole('button', { name: 'Zoom in' })
    .click();
  const zoomed = await windowOf(page, 'Context A');
  expect(zoomed).not.toEqual(parent);
  expect(await windowOf(page, 'Context B')).toEqual([zoomed[0] - 1800, zoomed[1] - 1800]);

  // A panel bound to the relative context reads the shifted window, and says which
  // context it is on.
  await addPanel(page, 'Timeline');
  const frame = page.locator('.panel', { has: page.locator('.timeline-panel') });
  await frame.getByLabel('Context', { exact: true }).selectOption({ label: 'Context B' });
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const length = zoomed[1] - zoomed[0];
  const rows = await rowsShown(page);
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThanOrEqual((length + 1) * 3);

  // Relative contexts hang off an absolute one only: no "relative to B" is offered, and
  // removing the parent removes the context that followed it.
  await expect(page.getByRole('button', { name: /^\+ Relative to/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: '+ Relative to A' })).toBeVisible();
  await page.getByRole('button', { name: '+ Context', exact: true }).click();
  await expect(page.locator('.ctx-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove Context A' }).click();
  await expect(page.locator('.ctx-card')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Context B' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('several sliders narrow the data together, each with its own histogram and chip, in the panel and beside the context [V-06] [FR-33] [FR-32]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const all = await rowsShown(page);

  await addPanel(page, 'Sliders');
  const panel = page.locator('.dv-dockview .sliders-panel');
  const chips = page.locator('.ctx-card .filter-chip');
  const add = panel.getByRole('button', { name: '+ Slider' });
  await add.click();
  await add.click();
  await add.click();
  const columns = panel.locator('.slider-col');
  await expect(columns).toHaveCount(3);
  // Each new slider takes a parameter no other slider has.
  expect(new Set(await columns.locator('.slider-title').allTextContents()).size).toBe(3);
  // Each has its own parameter drop-down; choose three that vary along the trip.
  const titles = ['Temperature', 'Depth', 'Conductivity'];
  for (const [i, title] of titles.entries()) {
    await columns.nth(i).locator('.param-picker button').first().click();
    await page
      .locator('.param-popup .param-item')
      .filter({ hasText: new RegExp(`^${title}`) })
      .first()
      .click();
    await page.keyboard.press('Escape');
    await expect(columns.nth(i).locator('.slider-title')).toHaveText(title);
  }
  // Each draws the histogram of its own parameter.
  for (const column of await columns.all())
    await expect(column.locator('.slider-hist rect')).toHaveCount(30);
  await expect(chips).toHaveCount(0);

  /** Pull a slider's lower handle up by a share of its range. */
  const raise = async (index: number, steps: number) => {
    const handle = columns.nth(index).getByRole('slider', { name: /minimum$/ });
    await handle.focus();
    for (let i = 0; i < steps; i++) await handle.press('ArrowUp');
  };
  const settle = async (count: number) => {
    await expect(chips).toHaveCount(count);
    await page.waitForTimeout(400);
    return rowsShown(page);
  };

  await raise(0, 35);
  const first = await settle(1);
  expect(first).toBeLessThan(all);
  expect(first).toBeGreaterThan(0);
  await expect(chips.first()).toContainText(titles[0]!);

  await raise(1, 35);
  const both = await settle(2);
  await expect(chips.nth(1)).toContainText(titles[1]!);

  // The second alone, by switching the first chip off: then AND is checked by counting.
  await chips.first().getByRole('checkbox').uncheck();
  await page.waitForTimeout(400);
  const second = await rowsShown(page);
  await chips.first().getByRole('checkbox').check();
  expect(await settle(2)).toBe(both);
  expect(second).toBeLessThan(all);
  expect(both).toBeLessThanOrEqual(Math.min(first, second));
  expect(both).toBeLessThan(Math.max(first, second));
  // Rows passing both are at least those neither slider turns away.
  expect(both).toBeGreaterThanOrEqual(first + second - all);

  // The same sliders sit beside the context, and a change there is the same change.
  const card = page.getByRole('region', { name: 'Context A' });
  await card.getByRole('button', { name: /Range sliders · 3/ }).click();
  const beside = card.locator('.ctx-sliders .slider-col');
  await expect(beside).toHaveCount(3);
  expect(await beside.locator('.slider-title').allTextContents()).toEqual(titles);

  // Removing a slider removes its part of the filter and nothing else.
  await beside
    .nth(0)
    .getByRole('button', { name: /^Remove .* slider$/ })
    .click();
  await expect(columns).toHaveCount(2);
  expect(await settle(1)).toBe(second);
  await expect(chips.first()).toContainText(titles[1]!);
  await expect(card.getByRole('button', { name: /Range sliders · 2/ })).toBeVisible();
  expect(errors).toEqual([]);
});
