/**
 * The tour, end to end, in headless Chromium (VV-14): the built page imports the bundled
 * synthetic trip through all eleven steps on the real service and build worker.
 *
 * Runs when EMBARJO_PYODIDE_DIST names a built verification page (verify/dist).
 */
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { describe, expect, test } from 'vitest';
import { serve } from '../serve.mjs';

const dist = process.env.EMBARJO_PYODIDE_DIST;

describe('verification tour in the browser', () => {
  test.skipIf(!dist)(
    '[VV-14] import a trip, steps 1 to 11, on the real service in the browser',
    async () => {
      const site = await serve(resolve(dist!));
      // The sandbox's proxy must not stand between Chromium and the loopback server.
      const browser = await chromium.launch({ args: ['--no-proxy-server'] });
      const logs: string[] = [];
      try {
        const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
        page.on('console', (m) => logs.push(m.text()));
        page.on('pageerror', (e) => logs.push(`page error: ${e.message}`));
        await page.goto(site.url);
        // The tour can be read, and Next pressed, before Python has loaded.
        await page.waitForSelector('.ve-next');
        expect(await page.textContent('[data-testid=where]')).toContain('Introduction');
        const shown = async () =>
          Number((await page.textContent('[data-testid=message-count]'))!.split(' ')[0]);
        let before = 0;
        for (let n = 1; n <= 11; n++) {
          await page.click('.ve-next');
          await page.waitForFunction(
            (step) => {
              const el = document.querySelector<HTMLElement>('.ve-page')!;
              return el.dataset.step === String(step) && el.dataset.busy === 'false';
            },
            n,
            { timeout: 240_000 },
          );
          expect(await page.textContent('[data-testid=where]')).toContain(`Step ${n} of 11`);
          expect(await page.locator('.ve-narration .ve-bad').count(), `step ${n} failed`).toBe(0);
          if (n === 1) await page.waitForSelector('[data-testid=file-text]');
          // The catalogue file, the climatology file and the dataset file open as the
          // steps that concern them are reached.
          if (n === 3 || n === 10) await page.waitForSelector('[data-testid=sqlite] .ve-open');
          if (n === 8) await page.waitForSelector('[data-testid=heat-map]');
          if (n === 7) {
            await page.waitForSelector('[data-testid=model-source]');
            await page.waitForSelector('[data-testid=chunks]');
          }
          if (n === 10) {
            await page.waitForSelector('[data-testid=stored]');
            expect(await page.textContent('[data-testid=stored]')).toContain('successful');
          }
          // Every step shows at least the messages of the one before; most add their own.
          const now = await shown();
          expect(now, `messages at step ${n}`).toBeGreaterThanOrEqual(before);
          before = now;
        }
        expect(before).toBeGreaterThan(30);
        // The placeholder panels drew from one result that the data layer asked for.
        await page.waitForFunction(
          () =>
            /\d rows stored/.test(
              document.querySelector('[data-testid=result]')?.textContent ?? '',
            ),
          null,
          { timeout: 120_000 },
        );
        await page.waitForSelector('[data-testid=plot]');
        // Every live specification check was judged, and none failed.
        await page.waitForFunction(
          () => {
            const badge = document.querySelector<HTMLElement>('[data-testid=checks]')!;
            return Number(badge.dataset.passed) >= 17 || Number(badge.dataset.failed) > 0;
          },
          null,
          { timeout: 60_000 },
        );
        await page.click('[data-testid=checks]');
        const failed = await page.locator('.ve-inspect-body .ve-fail').allTextContents();
        expect(failed, 'failed specification checks').toEqual([]);
        // A read-only SQL statement runs against the dataset file; a write is refused.
        await page.click('[data-node=datasets]');
        await page.click('.ve-entries button:has-text(".sqlite")');
        await page.fill('.ve-sql textarea', 'SELECT count(*) AS n FROM obs');
        await page.click('.ve-sql button');
        await page.waitForSelector('[data-testid=sql-result] td');
        expect(Number(await page.textContent('[data-testid=sql-result] td'))).toBeGreaterThan(1000);
        await page.fill('.ve-sql textarea', 'DELETE FROM obs');
        await page.click('.ve-sql button');
        await page.waitForSelector('.ve-inspect-body .ve-bad:has-text("Refused")');
        // A filter chip changes the view; the data layer asks again, with CQL2.
        const rows = () => page.textContent('[data-testid=result]');
        const unfiltered = await rows();
        await page.click('text=Add chip: Temperature > 12');
        await page.waitForFunction(
          (was) => {
            const text = document.querySelector('[data-testid=result]')?.textContent ?? '';
            return text !== was && /\d rows stored/.test(text);
          },
          unfiltered,
          { timeout: 120_000 },
        );
        expect(await page.locator('[data-panel=filter] code').textContent()).toContain('"op":">"');
      } catch (e) {
        throw new Error(`${String(e)}\n${logs.slice(-30).join('\n')}`, { cause: e });
      } finally {
        await browser.close();
        await site.close();
      }
    },
    600_000,
  );
});
