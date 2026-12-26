/**
 * The filter bench, end to end, in headless Chromium on a phone-sized touch screen
 * (VV-14): the page imports its synthetic trip on the real service, and for each
 * ready-made case the service's answer is the one counted from how the trip is made and
 * agrees with the page's second method; then a condition set by hand, an area drawn by
 * taps, a reading read, and a filter the service refuses.
 *
 * Runs when EMBARJO_PYODIDE_DIST names a built verification page (verify/dist).
 */
import { resolve } from 'node:path';
import { chromium, devices } from '@playwright/test';
import { describe, expect, test } from 'vitest';
import { serve } from '../serve.mjs';

const dist = process.env.EMBARJO_PYODIDE_DIST;

describe('filter bench in the browser', () => {
  test.skipIf(!dist)(
    '[VV-14] [FR-32] [FR-34] [FR-66] conditions, areas and summary levels filtered by the real service and checked a second way',
    async () => {
      const site = await serve(resolve(dist!));
      // The sandbox's proxy must not stand between Chromium and the loopback server.
      const browser = await chromium.launch({ args: ['--no-proxy-server'] });
      const logs: string[] = [];
      try {
        const context = await browser.newContext({ ...devices['Pixel 7'] });
        const page = await context.newPage();
        page.on('pageerror', (e) => logs.push(`page error: ${e.message}`));
        await page.goto(`${site.url}filters.html`);
        let seen = '';
        const answered = async () => {
          await page.waitForFunction(
            (before) => {
              const s = document.querySelector<HTMLElement>('[data-testid=status]')!;
              return s.dataset.done !== undefined && s.dataset.done !== before;
            },
            seen,
            { timeout: 240_000 },
          );
          seen = (await page.getAttribute('[data-testid=status]', 'data-done'))!;
          const text = (id: string) => page.innerText(`[data-testid=${id}]`);
          return {
            status: await page.getAttribute('[data-testid=status]', 'data-status'),
            summary: await text('summary'),
            notes: await text('notes'),
            trace: await text('trace'),
          };
        };
        const tryCase = async (id: string) => {
          await page.tap(`[data-case=${id}]`);
          return answered();
        };
        const SAME = /keeps the same \d+ readings/;

        // The first case is sent as soon as the trip is imported.
        let a = await answered();
        expect(await page.innerText('[data-testid=state]')).toContain(
          'Imported a synthetic trip of 3600 readings from 2 packs',
        );
        expect(a.status).toBe('200');
        expect(a.summary).toMatch(/^Kept \d+ of 3600 readings/);
        expect(a.notes).toMatch(SAME);
        expect(a.notes).toContain('For 78 readings the filter is neither true nor false');
        expect(a.trace).toContain('POST /collections/observations/items');

        // Counted from how the trip is made: 101 readings a leg, 3 legs of pack 1, 2 of pack 2.
        a = await tryCase('edge');
        expect(a.summary).toBe('Kept 505 of 3600 readings (pack1 303, pack2 202).');
        expect(a.notes).toMatch(SAME);
        expect(a.notes).toContain(
          '208 readings lie exactly on an edge of the area; the service kept all of them',
        );

        a = await tryCase('hole');
        expect(a.notes).toMatch(SAME);
        expect(a.notes).toContain('the service kept all of them');

        // A filter and its opposite both drop the 78 readings without a temperature.
        a = await tryCase('missing');
        expect(a.notes).toMatch(SAME);
        const dropped = Number(/Kept (\d+)/.exec(a.summary)![1]);
        await page.locator('.condition input[type=checkbox]').uncheck();
        a = await answered();
        expect(dropped + Number(/Kept (\d+)/.exec(a.summary)![1])).toBe(3600 - 78);

        a = await tryCase('zero');
        expect(a.notes).toMatch(SAME);
        expect(a.notes).toContain('For 60 readings the filter is neither true nor false');

        // A summary level: by bucket every bucket is kept; exactly, only those with a
        // reading in the box.
        a = await tryCase('level-area');
        expect(a.summary).toBe('Kept 60 of 60 buckets (pack1 30, pack2 30), filtered by bucket.');
        expect(a.notes).toContain(
          'every one of the 15 buckets that hold a matching reading was kept',
        );
        await page.check('#exact');
        a = await answered();
        expect(a.summary).toBe('Kept 15 of 60 buckets (pack1 9, pack2 6), filtered exactly.');
        expect(a.notes).toContain('returned those buckets with the same counts');

        a = await tryCase('level-missing');
        expect(a.summary).toBe('Kept 20 of 60 buckets (pack1 2, pack2 18), filtered by bucket.');
        expect(a.notes).toContain('every one of the 20 buckets');

        // By hand: every reading, a text condition, then a box drawn with two taps.
        await page.selectOption('#level', 'observations');
        a = await answered();
        await page.locator('.condition [aria-label=Parameter]').selectOption('mode');
        a = await answered();
        await page.locator('.condition [aria-label=Comparison]').selectOption('=');
        a = await answered();
        await page.locator('.condition [aria-label=Value]').fill('hold');
        await page.locator('.condition [aria-label=Value]').blur();
        a = await answered();
        expect(a.summary).toBe('Kept 60 of 3600 readings (pack1 30, pack2 30).');
        expect(a.notes).toMatch(SAME);
        await page.selectOption('#area-kind', 'box');
        a = await answered();
        const map = page.locator('[data-testid=map]');
        const box = (await map.boundingBox())!;
        await map.tap({ position: { x: box.width * 0.1, y: box.height * 0.3 } });
        a = await answered();
        await map.tap({ position: { x: box.width * 0.5, y: box.height * 0.7 } });
        a = await answered();
        expect(a.status).toBe('200');
        expect(await page.inputValue('[data-testid=body]')).toContain('"bbox"');
        expect(a.notes).toMatch(/keeps the same \d+ readings?/);

        // Reading a reading says what the service did with it and the page's own result.
        await page.tap('[data-case=warm]');
        a = await answered();
        await page.tap('#mode-read');
        await map.tap({ position: { x: box.width / 2, y: box.height / 2 } });
        expect(await page.innerText('[data-testid=readout]')).toMatch(
          /^pack\d at \d\d:\d\d:\d\d, .*The service (kept|dropped) it\. The page's own result for it: (true|false|neither true nor false)\.$/,
        );

        // A filter the service refuses, typed by hand.
        await page.fill('[data-testid=body]', '{"op": ">", "args": [{"property": "mode"}, 3]}');
        await page.tap('#send');
        a = await answered();
        expect(a.status).toBe('400');
        expect(a.summary).toContain('InvalidFilter');
        expect(logs).toEqual([]);
      } finally {
        await browser.close();
        await site.close();
      }
    },
    600_000,
  );
});
