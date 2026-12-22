/**
 * D-13 acceptance: the stakeholder walkthrough is its own page over the same API. The
 * presenter steps with Next; each step's components glow with a label, and messages travel
 * between them. On the mock every build stage is live. All data is SYNTHETIC.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { openWithDemo, watchErrors } from './fixtures';

/** Press Next until the scenario ends; returns each step's title and active components. */
async function walk(page: Page, scenario: string) {
  await page.getByRole('button', { name: scenario }).click();
  const steps: { title: string; active: string[]; source: string }[] = [];
  const next = page.getByTestId('wt-next');
  for (let i = 0; i < 30; i++) {
    await expect(next).toBeEnabled({ timeout: 120_000 });
    await next.click();
    await expect(next).toBeEnabled({ timeout: 120_000 });
    const title = await page.locator('[data-testid=wt-narration] h2').innerText();
    if (title.startsWith('End of')) {
      const view = page.getByTestId('walkthrough');
      await expect(view, 'every message travelled along a connection').toHaveAttribute(
        'data-unrouted',
        '0',
      );
      return steps;
    }
    expect(title, 'no error from the backend').not.toContain('error');
    const active = await page
      .locator('.wt-node[data-state=active]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node')!));
    expect(active.length, `${title}: something is doing work`).toBeGreaterThan(0);
    for (const id of active)
      await expect(
        page.getByTestId(`doing-${id}`),
        `${title}: ${id} says what it does`,
      ).not.toBeEmpty();
    steps.push({ title, active, source: await page.getByTestId('wt-source').innerText() });
  }
  throw new Error('the scenario did not end');
}

test('[D-13] [FR-04] [FR-05] walkthrough: an import, stage by stage, all live on the mock', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await openWithDemo(page);
  await page.goto('./walkthrough.html');
  const steps = await walk(page, 'A trip is imported');
  const titles = steps.map((s) => s.title.replace(/^\d+\s*/, ''));
  expect(titles).toEqual([
    'A trip arrives as CSV files',
    'The client asks for an import',
    'Reading and checking the trip files',
    'One row per sensor pack reading',
    "Running the scientists' models",
    'Comparing with climatology',
    'Building overview levels',
    'Writing a new dataset version',
    'The build is finished',
  ]);
  for (const s of steps) expect(s.source, s.title).toContain('Live');
  const visited = (await page.getByTestId('walkthrough').getAttribute('data-visited'))!.split(',');
  const first = (id: string) => visited.indexOf(id);
  const pairs: [string, string][] = [
    ['csv', 'import'],
    ['import', 'runner'],
    ['runner', 'levels'],
    ['levels', 'store'],
  ];
  for (const [a, b] of pairs) expect(first(a), visited.join(',')).toBeLessThan(first(b));
  expect(errors).toEqual([]);
});

test('[D-13] [FR-32] walkthrough: the analyst explores, with real query results', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openWithDemo(page);
  await page.goto('./walkthrough.html');
  const steps = await walk(page, 'The analyst explores a trip');
  // Only the components this process uses are shown.
  await expect(page.locator('.wt-node:not([data-state=hidden])')).toHaveCount(4);
  await expect(page.locator('[data-node=import]')).toHaveAttribute('data-state', 'hidden');
  expect(steps.map((s) => s.title.replace(/^\d+\s*/, ''))).toEqual([
    'The analyst opens the catalogue',
    'The whole trip at a glance',
    'Zooming in',
    'A filtered query',
  ]);
  expect(errors).toEqual([]);
});

test('[D-13] [FR-20] [FR-11] walkthrough: a registration makes trips stale and one is rebuilt', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await openWithDemo(page);
  await page.goto('./walkthrough.html');
  const steps = await walk(page, 'A scientist registers a model');
  const titles = steps.map((s) => s.title.replace(/^\d+\s*/, ''));
  expect(titles.slice(0, 3)).toEqual([
    'A scientist registers a model',
    'Checks and a trial run',
    'The registry changes; trips go stale',
  ]);
  expect(titles).toContain('The client asks for a rebuild');
  expect(titles.at(-1)).toBe('The build is finished');
  expect(errors).toEqual([]);
});

test('[D-13] the walkthrough fits a tablet held landscape without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 690 });
  await page.goto('./walkthrough.html');
  await page.getByRole('button', { name: 'A trip is imported' }).click();
  await page.getByTestId('wt-next').click();
  await expect(page.getByTestId('wt-source')).toBeVisible({ timeout: 60_000 });
  const [scroll, height] = await page.evaluate(() => [
    document.documentElement.scrollHeight,
    window.innerHeight,
  ]);
  expect(scroll).toBeLessThanOrEqual(height);
});

test('[D-13] the app menu opens the walkthrough in a new tab', async ({ page }) => {
  await openWithDemo(page);
  await page.locator('.app-header').getByRole('button', { name: 'Menu' }).click();
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.locator('.menu-items button', { hasText: 'How it works' }).click(),
  ]);
  await expect(tab.getByTestId('walkthrough')).toBeVisible();
});
