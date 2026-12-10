/**
 * D-13 acceptance: the stakeholder view runs the analyst and scientist journeys and every
 * block lights in order from real mock events. All data is SYNTHETIC.
 */
import { expect, test } from '@playwright/test';
import { openWithDemo, watchErrors } from './fixtures';

test('[D-13] [FR-20] [FR-11] stakeholder view: blocks light in order; registration offers a rebuild', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await openWithDemo(page);
  await page.getByRole('button', { name: /^Help/ }).click();
  await page.locator('.menu-items button', { hasText: 'How it works' }).click();
  const view = page.getByTestId('stakeholder-view');
  await expect(view).toBeVisible();

  await page.getByTestId('sv-start').click();
  await expect(page.getByTestId('sv-explain')).toContainText('Journey complete', {
    timeout: 180_000,
  });
  const order = (await view.getAttribute('data-order'))!.split(',');
  expect(order.slice(0, 2)).toEqual(['csv', 'import']);
  const pairs: [string, string][] = [
    ['import', 'runner'],
    ['runner', 'store'],
    ['store', 'api'],
    ['api', 'client'],
  ];
  for (const [before, after] of pairs)
    expect(order.indexOf(before), order.join(',')).toBeLessThan(order.indexOf(after));
  await expect(view.locator('.sv-client-rows')).toContainText('(filtered)');

  const cmd = page.getByLabel('Scientist command');
  await cmd.fill('embarjo-model register models/turn_rate.js');
  await cmd.press('Enter');
  await expect(page.getByTestId('sv-console')).toContainText('registered', { timeout: 30_000 });
  await expect(page.getByTestId('sv-stale')).toBeVisible();
  await page.getByRole('button', { name: 'Rebuild now' }).click();
  await expect(page.getByTestId('sv-explain')).toContainText('Rebuild of', { timeout: 180_000 });
  expect(errors).toEqual([]);
});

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
