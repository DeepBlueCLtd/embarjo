import type { Page } from '@playwright/test';
import {
  addPanel,
  fromMenu,
  openBrowser,
  openTrip,
  openWithDemo,
  pickParams,
  skipTours,
  watchErrors,
  home,
  tripFolder,
  expect,
  test,
} from './fixtures';

/** `YYYY-MM-DD HH:MM:SS` in UTC, as the time inputs show it. */
const utc = (t: number) => new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' ');
const parseUtc = (s: string) => Date.parse(s.replace(' ', 'T') + 'Z') / 1000;

async function windowInputs(page: Page): Promise<[string, string]> {
  return [
    await page.getByLabel('Context A window start').inputValue(),
    await page.getByLabel('Context A window end').inputValue(),
  ];
}

test('an import never takes the screen; the footer flags it and opens its summary [V-06] [FR-08] [FR-50]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await skipTours(page);
  await page.goto(await home(page, 'empty'));
  const footer = page.locator('.status-footer');
  // Always shows version, dataset, window, context, preset and time zone (FR-50).
  for (const part of [
    'UUV Display Retrofit',
    'Dataset:',
    'Window:',
    'Context: Context A',
    'Preset:',
    'Times: UTC',
  ])
    await expect(footer).toContainText(part);
  await expect(footer).not.toHaveClass(/attention/);
  const calm = await footer.evaluate((e) => getComputedStyle(e).boxShadow);

  await page.getByRole('button', { name: /Load data/ }).click();
  await page.getByRole('button', { name: 'Import a new trip…' }).click();
  const dialog = page.getByTestId('import-dialog');
  // The picker opens on a folder by itself; wait for it before typing a path over it.
  await expect(dialog.getByRole('list', { name: 'Folder contents' })).toBeVisible();
  await dialog.getByLabel('Folder path').fill(tripFolder(page, 'north-atlantic-short'));
  await dialog.getByRole('button', { name: 'Go', exact: true }).click();
  await dialog.getByTestId('trip-preview').getByRole('button', { name: 'Import' }).click();
  await expect(dialog).toBeHidden();

  // Completion is a footer item, not a dialog (FR-08), and the footer changes colour.
  const ready = footer.locator('.footer-alert', { hasText: 'New dataset ready' });
  await expect(ready).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('status-panel')).toBeHidden();
  await expect(footer).toHaveClass(/attention/);
  expect(await footer.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe(calm);

  // Clicking it opens the import summary, with quarantined rows and a choice of preset.
  await ready.click();
  const summary = page.getByTestId('import-summary');
  await expect(summary).toContainText('Quarantined rows:');
  await expect(summary.locator('tbody tr').first()).toBeVisible();
  await expect(summary).toContainText('Open with preset:');
  await summary.getByRole('button', { name: 'Open in current layout' }).click();
  await expect(page.getByTestId('status-panel')).toBeHidden();
  await expect(footer).toContainText('Dataset: north-atlantic-short');
  await expect(footer).not.toContainText('Window: —');
  expect(errors).toEqual([]);
});

test('the time window is set by typed times, zoom and whole trip; replay sits once on the time strip [V-06] [FR-30]', async ({
  page,
}) => {
  await openWithDemo(page);
  await openTrip(page, 'mid-latitude, 6 h');
  const [start, end] = await windowInputs(page);
  const t0 = parseUtc(start);
  const t1 = parseUtc(end);

  // Typed start time.
  const typed = utc(t0 + 3600);
  await page.getByLabel('Context A window start').fill(typed);
  await page.getByLabel('Context A window start').press('Enter');
  await expect(page.getByLabel('Context A window start')).toHaveValue(typed);
  await expect(page.locator('.status-footer')).toContainText(`Window: ${typed}`);

  // Zoom in narrows the window; whole trip restores it.
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const [zs, ze] = await windowInputs(page);
  expect(parseUtc(ze) - parseUtc(zs)).toBeLessThan(t1 - (t0 + 3600));
  await page.getByRole('button', { name: 'Whole trip' }).click();
  expect(await windowInputs(page)).toEqual([start, end]);

  // The context's lane and the replay controls are on the time strip; saved windows are
  // on the context's card.
  const strip = page.locator('.timebar');
  await expect(strip.getByLabel('Context A time window over the trip')).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Play' })).toHaveCount(1);
  await expect(page.locator('.rail').getByLabel('Data of interest')).toBeVisible();

  // On the lane the wheel pans the window (same length, later); Ctrl+wheel zooms it.
  const lane = strip.getByLabel('Context A time window over the trip');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const [ps, pe] = (await windowInputs(page)).map(parseUtc);
  const box = (await lane.boundingBox())!;
  const xAt = (t: number) => box.x + ((t - t0) / (t1 - t0)) * box.width;
  await page.mouse.move(xAt((ps! + pe!) / 2), box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => parseUtc((await windowInputs(page))[0]!)).toBeGreaterThan(ps!);
  const [qs, qe] = (await windowInputs(page)).map(parseUtc);
  expect(qe! - qs!).toBe(pe! - ps!);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect
    .poll(async () => {
      const [a, b] = (await windowInputs(page)).map(parseUtc);
      return b! - a!;
    })
    .toBeLessThan(qe! - qs!);

  // The wheel works wherever the pointer is: over the dock it still pans the window.
  const [gs] = (await windowInputs(page)).map(parseUtc);
  await page.mouse.move(box.x + box.width / 2, box.y - 300);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => parseUtc((await windowInputs(page))[0]!)).toBeLessThan(gs!);
  // Shift+wheel moves the current time, not the window.
  const fixed = await windowInputs(page);
  const clock = strip.locator('.replay .muted').last();
  const rest = (await clock.textContent())!;
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await expect(clock).not.toHaveText(rest);
  expect(await windowInputs(page)).toEqual(fixed);
  await page.getByRole('button', { name: 'Rewind' }).click();

  // Dragging the current-time marker moves the current time and leaves the window alone.
  await page.getByRole('button', { name: 'Step forward' }).click();
  const elapsed = strip.locator('.replay .muted').last();
  const stepped = (await elapsed.textContent())!;
  const before = await windowInputs(page);
  const [ws, we] = before.map(parseUtc);
  const cursorX = xAt(ws! + 60);
  await page.mouse.move(cursorX, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(xAt((ws! + we!) / 2), box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(elapsed).not.toHaveText(stepped);
  expect(await windowInputs(page)).toEqual(before);

  // Shrinking the window to leave the current time outside moves it to the nearer end.
  await page.getByRole('button', { name: 'Rewind' }).click();
  await page.getByRole('button', { name: 'Step forward' }).click();
  await expect(elapsed).toHaveText(stepped);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(elapsed).toHaveText('0 s');
});

test('the map and scrolling lists keep the wheel for themselves [V-06] [FR-30] [FR-35]', async ({
  page,
}) => {
  await openWithDemo(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Map');
  await addPanel(page, 'Data table');
  await pickParams(page, 'table-columns', [/^Temperature/]);
  await expect(page.locator('.table-scroll tbody tr').first()).toBeVisible();
  const before = await windowInputs(page);
  for (const sel of ['.map-panel canvas', '.table-scroll']) {
    const b = (await page.locator(sel).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.wheel(0, 200);
  }
  // The table scrolled, and the time window did not move.
  await expect
    .poll(() => page.locator('.table-scroll').evaluate((e) => e.scrollTop))
    .toBeGreaterThan(0);
  expect(await windowInputs(page)).toEqual(before);
});

test('undo and redo cover browser-held changes; deleting an annotation asks first [V-06] [FR-38] [FR-39]', async ({
  page,
}) => {
  await openWithDemo(page);
  await openTrip(page, 'mid-latitude, 6 h');
  const [start] = await windowInputs(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const [zoomed] = await windowInputs(page);
  expect(zoomed).not.toBe(start);

  // The top bar's buttons and the keyboard shortcuts both undo and redo.
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await windowInputs(page))[0]).toBe(start);
  await page.getByRole('button', { name: 'Redo' }).click();
  expect((await windowInputs(page))[0]).toBe(zoomed);
  await page.locator('.app-header .brand').click();
  await page.keyboard.press('Control+z');
  expect((await windowInputs(page))[0]).toBe(start);
  await page.keyboard.press('Control+y');
  expect((await windowInputs(page))[0]).toBe(zoomed);

  // A server-side change is not undoable, so deleting asks for confirmation.
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const canvas = page.locator('.timeline-panel .u-over');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.locator('.frame-selection').getByRole('button', { name: 'Annotate…' }).click();
  const dialog = page.getByTestId('annotate-dialog');
  await dialog.getByLabel('Note').fill('Synthetic test note: undo check');
  await dialog.getByLabel('Add tag').fill('Eddy');
  await dialog.getByLabel('Add tag').press('Enter');
  await dialog.getByRole('button', { name: 'Create annotation' }).click();
  await expect(dialog).toBeHidden();
  await addPanel(page, 'Annotations');
  const panel = page.locator('.annotations-panel');
  const own = panel.locator('.annotation', { hasText: 'undo check' });
  await expect(own).toBeVisible();
  const before = await panel.locator('.annotation').count();
  await own.getByRole('button', { name: 'Delete annotation' }).click();
  await expect(own).toContainText('This cannot be undone');
  await own.getByRole('button', { name: 'Keep' }).click();
  await expect(panel.locator('.annotation')).toHaveCount(before);
});

test('keyboard shortcuts act and are listed in the in-app help [V-06] [FR-39]', async ({
  page,
}) => {
  await openWithDemo(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await page.locator('.app-header .brand').click();

  // Space plays and pauses replay; the arrows step the cursor.
  await page.keyboard.press('Space');
  await expect(page.locator('.timebar').getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.timebar').getByRole('button', { name: 'Play' })).toBeVisible();

  // S opens the status panel; ? the cheat sheet.
  await page.keyboard.press('s');
  await expect(page.getByTestId('status-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('status-panel')).toBeHidden();
  await page.keyboard.press('?');
  const help = page.getByTestId('help-dialog');
  await expect(help).toBeVisible();
  for (const keys of ['Space', 'N / Shift+N', 'Ctrl+Z', '← / →'])
    await expect(help).toContainText(keys);
});

/**
 * Choose an item of the app menu. The menu closes when the pointer leaves it, which also
 * happens if the top bar moves under a still pointer while data loads; so open it again
 * until the item has been pressed.
 */
test('copy state restores the session; a panel saves as PNG [V-06] [FR-54] [FR-55]', async ({
  page,
  context,
}) => {
  const errors = watchErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openWithDemo(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const zoomed = await windowInputs(page);

  await fromMenu(page, 'Copy state');
  const state = await page.evaluate(() => navigator.clipboard.readText());
  expect(state).toMatch(/^embarjo-state:1:/);

  // Change the session, then paste the state back.
  await page.getByRole('button', { name: 'Whole trip' }).click();
  expect(await windowInputs(page)).not.toEqual(zoomed);
  await fromMenu(page, /Export all/);
  await page.getByLabel('State string').fill(state);
  await page.getByRole('button', { name: 'Restore' }).click();
  expect(await windowInputs(page)).toEqual(zoomed);
  await expect(page.locator('.timeline-panel')).toBeVisible();

  // Restoring redraws the lanes once their data is back; until then there is nothing to
  // save, and the app says so instead of downloading. Wait for a parameter's lane, not
  // the thin lanes above it, which draw first.
  await expect(page.locator('.timeline-panel .u-wrap canvas').first()).toBeVisible();

  // Save as PNG (FR-55): the download is a PNG.
  const download = page.waitForEvent('download');
  await page
    .locator('.panel', { has: page.locator('.timeline-panel') })
    .getByRole('button', { name: 'PNG' })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  const bytes = await (await import('node:fs/promises')).readFile((await file.path())!);
  expect([...bytes.subarray(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG');
  expect(errors).toEqual([]);
});

test('a client error shows a visible notice the analyst can copy [V-06] [FR-53]', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await skipTours(page);
  await page.goto(await home(page, 'empty'));
  await expect(page.locator('.status-footer')).toBeVisible();
  // An uncaught error from anywhere in the page.
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error('synthetic test failure');
    }),
  );
  const notice = page.locator('.notice.error', { hasText: 'synthetic test failure' });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute('role', 'alert');
  await notice.getByRole('button', { name: 'Copy' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^\d{4}-\d\d-\d\dT.*Unexpected error: .*synthetic test failure/,
  );
});

// A sharp screen (more than one device pixel per CSS pixel) is where the time strip grew.
test.describe('on a small, sharp screen', () => {
  test.use({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2 });

  test('the Datasets browser stays on the screen: Done is always in view, the page never scrolls sideways and the wheel leaves time alone [V-06] [FR-13] [FR-30]', async ({
    page,
  }) => {
    await openWithDemo(page);
    await openTrip(page, 'far north');
    await openBrowser(page);
    const browser = page.getByTestId('datasets-browser');
    const done = browser.getByRole('button', { name: 'Done' });
    const spare = () =>
      page.evaluate(() => {
        const e = document.scrollingElement!;
        return { x: e.scrollWidth - e.clientWidth, y: e.scrollHeight - e.clientHeight };
      });
    await expect(done).toBeInViewport({ ratio: 1 });
    expect(await spare()).toEqual({ x: 0, y: 0 });

    // Turning the wheel over the page is not a time gesture: the window stays as it was,
    // and nothing grows.
    const before = await windowInputs(page);
    const strip = page.locator('.time-strip');
    const width = (await strip.boundingBox())!.width;
    await browser.locator('.db-list').hover();
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 120);
    await page.keyboard.down('Control');
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await page.waitForTimeout(300);
    expect(await windowInputs(page)).toEqual(before);
    expect((await strip.boundingBox())!.width).toBe(width);
    expect(await spare()).toEqual({ x: 0, y: 0 });
    await expect(done).toBeInViewport({ ratio: 1 });

    // Whatever a part of the screen holds, it scrolls in its own box and the page keeps
    // its size. Stand in for long content by making three parts far too wide.
    const wide = await page.addStyleTag({
      content:
        '.time-strip .replay { min-width: 1600px } .db-detail dl { min-width: 1600px } .db-list table { min-width: 1600px }',
    });
    for (const part of ['.time-strip', '.db-detail', '.db-list']) {
      const box = (await page.locator(part).boundingBox())!;
      expect(box.x + box.width, part).toBeLessThanOrEqual(1280);
      const inside = await page
        .locator(part)
        .evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).overflowX);
      expect(inside, part).toBe('auto');
    }
    expect(await spare()).toEqual({ x: 0, y: 0 });
    await expect(done).toBeInViewport({ ratio: 1 });
    await wide.evaluate((e) => (e as HTMLElement).remove());

    await done.click();
    await expect(browser).toBeHidden();

    // Back on the panels the wheel is a time gesture again, and the strip still fits.
    await page.locator('.status-footer').hover();
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await expect.poll(() => windowInputs(page)).not.toEqual(before);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    expect((await strip.boundingBox())!.width).toBe(width);
    expect(await spare()).toEqual({ x: 0, y: 0 });
  });
});

test.describe('on a short window', () => {
  test.use({ viewport: { width: 1100, height: 420 } });

  test('the time strip and the footer never leave the bottom of the screen; the middle shrinks and scrolls instead [V-06] [FR-30] [FR-50]', async ({
    page,
  }) => {
    await openWithDemo(page);
    const strip = page.locator('.time-strip');
    const footer = page.locator('.status-footer');
    const fits = async (when: string) => {
      const spare = await page.evaluate(() => {
        const e = document.scrollingElement!;
        return { x: e.scrollWidth - e.clientWidth, y: e.scrollHeight - e.clientHeight };
      });
      expect(spare, when).toEqual({ x: 0, y: 0 });
      // Nor may the shell be a box that can be scrolled: focus moving to something below
      // its edge would slide the whole screen up and the bottom out of sight.
      const shell = await page.locator('.app').evaluate((e) => {
        e.scrollTop = 500;
        const moved = e.scrollTop;
        e.scrollTop = 0;
        return { moved, overflow: getComputedStyle(e).overflowY };
      });
      expect(shell, when).toEqual({ moved: 0, overflow: 'clip' });
      await expect(strip, when).toBeInViewport({ ratio: 1 });
      await expect(footer, when).toBeInViewport({ ratio: 1 });
      const top = (await page.locator('.top-bar').boundingBox())!;
      expect(top.y, when).toBe(0);
    };
    await fits('in the Datasets browser');
    await expect(
      page.getByTestId('datasets-browser').getByRole('button', { name: 'Done' }),
    ).toBeInViewport({ ratio: 1 });

    await openTrip(page, 'far north');
    await fits('with a trip open');

    // Every context adds a card to the rail and a lane to the strip.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '+ Context' }).click();
    await expect(page.locator('.strip-lane')).toHaveCount(4);
    await fits('with four contexts');
    await addPanel(page, 'Data table');
    await fits('with a panel added');

    // On a tablet the browser's own bars come and go. The shell is as tall as what is
    // visible (dvh), not as tall as the screen with the bars hidden (vh).
    const heights = await page.evaluate(() =>
      [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === '.app')
        .map((r) => r.style.height)
        .filter(Boolean),
    );
    expect(heights).toEqual(['100dvh']);

    // The window can go on shrinking: the bottom of the screen is the last thing to give.
    await page.setViewportSize({ width: 1100, height: 300 });
    await fits('at 300 pixels high');
  });
});
