import { expect, test } from '@playwright/test';
import { addPanel, openTrip, openWithDemo } from './fixtures';

const PANELS = [
  'Timeline',
  'Scatter plot',
  'Map',
  'Data table',
  'Annotations',
  'Sliders',
  'Statistics',
];

test('every panel tour step points at something on screen [V-06] [FR-40]', async ({ page }) => {
  await openWithDemo(page);
  // Some targets exist only with a trip open: the pack tick boxes need a trip's packs.
  await openTrip(page, 'mid-latitude, 6 h');
  for (const p of PANELS) await addPanel(page, p);
  const panels = page.locator('.panel');
  const n = await panels.count();
  expect(n).toBeGreaterThanOrEqual(7);
  for (let i = 0; i < n; i++) {
    const panel = panels.nth(i);
    const type = await panel.getAttribute('data-panel-type');
    if (!(await panel.isVisible()))
      await page
        .locator('.dv-tab', { hasText: new RegExp(type ?? '', 'i') })
        .first()
        .click();
    await panel.locator('[data-tour="panel-help"]').click();
    const card = page.locator('.tour-card');
    await expect(card, `tour for ${type}`).toBeVisible();
    for (let s = 0; s < 10 && (await card.isVisible()); s++) {
      await expect(card, `step ${s} of ${type} tour has a target`).toHaveAttribute(
        'data-target-found',
        'yes',
      );
      await card.getByRole('button', { name: /Next|Done|Finish/ }).click();
    }
  }
});
