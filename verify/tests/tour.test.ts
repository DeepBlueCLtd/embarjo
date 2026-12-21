/**
 * The tour, end to end, in headless Chromium (VV-14): the built page imports the bundled
 * synthetic trip through all eleven steps on the real service and build worker, then adds
 * a model and rebuilds, registers a model that hangs, follows an analyst's query, and saves
 * and restores layouts and favourites in the browser's database.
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
    '[VV-14] [FR-20] [FR-25] import, add a model, a hung model and a query, on the real service in the browser',
    async () => {
      const site = await serve(resolve(dist!));
      // The sandbox's proxy must not stand between Chromium and the loopback server.
      const browser = await chromium.launch({ args: ['--no-proxy-server'] });
      const logs: string[] = [];
      try {
        const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
        page.on('console', (m) => logs.push(m.text()));
        page.on('pageerror', (e) => logs.push(`page error: ${e.message}`));
        // A short hang limit, so that the hung model is stopped within seconds.
        await page.goto(`${site.url}?hang=6`);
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
          expect(await page.locator('[data-testid=step-error]').count(), `step ${n} failed`).toBe(
            0,
          );
          if (n === 1) await page.waitForSelector('[data-testid=file-text]');
          // The catalogue file, the climatology file and the dataset file open as the
          // steps that concern them are reached.
          if (n === 3 || n === 10) await page.waitForSelector('[data-testid=sqlite] .ve-open');
          if (n === 3) {
            // The catalogue file stays open while the build goes on writing to it: the
            // row counts follow, without a step or a press, and agree with a count made
            // by hand.
            await page.waitForFunction(
              () => Number(document.querySelector('[data-rows-of=docs]')?.textContent) > 1,
              null,
              { timeout: 240_000 },
            );
            await page.fill('.ve-sql textarea', 'SELECT count(*) FROM docs');
            await page.click('.ve-sql button');
            await page.waitForSelector('[data-testid=sql-result] td');
            // The same statement, run again, is asked again.
            await page.click('.ve-sql button');
            await page.waitForFunction(
              () =>
                document.querySelector('[data-rows-of=docs]')?.textContent ===
                document.querySelector('[data-testid=sql-result] td')?.textContent,
              null,
              { timeout: 30_000 },
            );
          }
          if (n === 8) await page.waitForSelector('[data-testid=heat-map]');
          if (n === 7) {
            await page.waitForSelector('[data-testid=model-source]');
            await page.waitForSelector('[data-testid=chunks]');
          }
          if (n === 7) {
            // The optional illustration: step through it; its order is the worker's own.
            await page.click('[data-testid=explain-order]');
            await page.waitForSelector('[data-testid=order-popup] [data-model=surface_temp]');
            for (let i = 0; i < 20; i++) {
              const stepOn = page.locator('[data-testid=order-step]');
              if (await stepOn.isDisabled()) break;
              await stepOn.click();
            }
            expect(await page.textContent('[data-testid=order-result]')).toContain(
              'surface_temp, then front_detector',
            );
            expect(await page.textContent('[data-testid=order-result]')).toContain('The same.');
            expect(
              await page.getAttribute(
                '[data-testid=order-popup] [data-model=front_detector]',
                'data-state',
              ),
            ).toBe('placed');
            await page.keyboard.press('Escape');
            await page.waitForSelector('[data-testid=order-popup]', { state: 'detached' });
          }
          if (n === 6) {
            // The pack step reads the stored rows back from the dataset file (FR-04).
            await page.waitForFunction(() =>
              /moments more than one pack/.test(
                document.querySelector('[data-testid=pack-rows]')?.textContent ?? '',
              ),
            );
            const cells = page.locator('[data-testid=sqlite] .ve-grid td');
            await cells.first().waitFor();
            const packs = (await cells.allTextContents()).filter((t) => /^pack\d$/.test(t));
            expect(new Set(packs).size).toBeGreaterThan(1);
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
        // The rows of that result, decoded from Arrow: schema, counts, a page of rows
        // with times as ISO 8601 UTC, and the next page (FR-58).
        await page.click('[data-testid=arrow-here] .ve-open');
        await page.waitForSelector('[data-testid=arrow-rows] tbody tr');
        expect(await page.textContent('[data-testid=arrow-meta]')).toMatch(
          /[\d,]+ bytes · 1 record batch · [\d,]+ rows × \d+ columns/,
        );
        const schema = await page.locator('[data-testid=arrow-schema] tbody tr').allTextContents();
        expect(schema.some((r) => r.includes('timestamp (ms, UTC)'))).toBe(true);
        expect(schema.some((r) => r.startsWith('pack'))).toBe(true);
        const firstRow = page.locator('[data-testid=arrow-rows] tbody tr').first().locator('td');
        expect(await firstRow.nth(0).textContent()).toBe('1');
        expect(await firstRow.nth(1).textContent()).toMatch(
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/,
        );
        expect(await page.locator('[data-testid=arrow-rows] tbody tr').count()).toBeLessThanOrEqual(
          50,
        );
        expect(await page.textContent('[data-testid=arrow-range]')).toMatch(/^Rows 1 to 50 of /);
        await page.click('.ve-pager button:has-text("Next")');
        await page.waitForFunction(() =>
          document.querySelector('[data-testid=arrow-range]')?.textContent?.startsWith('Rows 51 '),
        );
        expect(await firstRow.nth(0).textContent()).toBe('51');
        // Every live specification check was judged, and none failed.
        const checked = async (atLeast: number) => {
          await page.waitForFunction(
            (n) => {
              const badge = document.querySelector<HTMLElement>('[data-testid=checks]')!;
              return Number(badge.dataset.passed) >= n || Number(badge.dataset.failed) > 0;
            },
            atLeast,
            { timeout: 60_000 },
          );
          await page.click('[data-testid=checks]');
          const failed = await page.locator('.ve-inspect-body .ve-fail').allTextContents();
          expect(failed, 'failed specification checks').toEqual([]);
        };
        await checked(18);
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
        await page.click('text=/Add chip: Temperature > /');
        await page.waitForFunction(
          (was) => {
            const text = document.querySelector('[data-testid=result]')?.textContent ?? '';
            return text !== was && /\d rows stored/.test(text);
          },
          unfiltered,
          { timeout: 120_000 },
        );
        expect(await page.locator('[data-panel=filter] code').textContent()).toContain('"op":">"');

        // The other processes: each starts from the trip as it stands, and runs once.
        let step = 11;
        const text = (id: string) => page.textContent(`[data-testid=${id}]`);
        const run = async (id: string, steps: number, each: (n: number) => Promise<void>) => {
          for (let n = 1; n <= steps; n++) {
            await page.click(n === 1 ? `[data-process=${id}]` : '.ve-next');
            step += 1;
            await page.waitForFunction(
              (at) => {
                const el = document.querySelector<HTMLElement>('.ve-page')!;
                return el.dataset.step === String(at) && el.dataset.busy === 'false';
              },
              step,
              { timeout: 240_000 },
            );
            expect(await text('where')).toContain(`Step ${n} of ${steps}`);
            expect(await page.locator('[data-testid=step-error]').count(), `${id} ${n}`).toBe(0);
            await each(n);
          }
          expect(await page.locator('.ve-next').isDisabled()).toBe(true);
          expect(await page.locator(`[data-process=${id}]`).isDisabled()).toBe(true);
        };

        // Add a model and rebuild (FR-20, FR-11): refused from a browser, registered from
        // the command line, the trip flagged, rebuilt on request, the flag cleared.
        await run('model', 8, async (n) => {
          if (n === 1) await page.waitForSelector('[data-testid=file-text]');
          if (n === 2) {
            expect(await page.textContent('.ve-narration')).toContain('403');
            expect(await text('registered')).toContain('active');
          }
          if (n === 3) expect(await text('flagged')).toContain('is stale');
          if (n === 7) {
            await page.waitForSelector('[data-testid=rebuilt]');
            expect(await text('rebuilt')).toContain('successful');
          }
          if (n === 8) expect(await text('cleared')).toContain('not stale');
        });

        // A model that hangs (FR-25): the service ends the worker's interpreter, the page
        // starts a fresh one, and the registration is refused.
        const ended = () => logs.filter((l) => l.includes('build worker interpreter ended')).length;
        const endedBefore = ended();
        await run('hang', 4, async (n) => {
          if (n === 2) {
            expect(await text('hung')).toContain('bad_hang start');
            expect(ended()).toBe(endedBefore + 1);
          }
          if (n === 4) expect(await text('refused')).toContain('Registered: no');
        });

        // An analyst's query: the service's counts agree with counts made on the file,
        // and the fresh build worker interpreter is not needed for any of it.
        await run('query', 5, async (n) => {
          if (n === 4) {
            await page.waitForSelector('[data-testid=sql-result] td');
            const inFile = Number(await page.textContent('[data-testid=sql-result] td'));
            expect(inFile).toBeGreaterThan(0);
            expect(await text('proof')).toContain(inFile.toLocaleString('en-GB'));
          }
        });
        await checked(35);

        // Layouts and favourites (FR-48, FR-49): the client's own persistence code on the
        // browser's database, a restart from what it kept, and nothing sent to the service.
        await run('storage', 6, async (n) => {
          if (n === 1) {
            await page.waitForSelector('[data-testid=storage] [data-store=savedQueries]');
            expect(await text('stores')).toContain('found none');
          }
          if (n === 2) {
            expect(await text('favourite')).toContain('Warm water');
            expect(await text('favourite')).toContain('after the write: 0');
            await page.waitForSelector('[data-testid=storage] [data-record^=q-]');
          }
          if (n === 3) expect(await text('layout')).toContain('600 s window, Temperature >');
          if (n === 4) {
            expect(await text('offered')).toContain('Offered favourites: Warm water');
            expect(await text('offered')).toContain('own: First ten minutes');
            expect(await page.textContent('[data-panel=saved]')).toContain('Warm water');
          }
          if (n === 5) expect(await text('loaded')).toContain('1 chip');
          if (n === 6) expect(await text('applied')).toContain('600 s window, Temperature >');
        });
        // The storage tap shows the client's reads and writes, and can be switched off.
        const withStorage = await shown();
        await page.locator('.ve-tap-storage input').uncheck();
        expect(await shown()).toBeLessThan(withStorage);
        // Storage is the page's own: the analyst client's database on this site is not made.
        expect(
          await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
        ).toEqual(['embarjo-verification-tour']);
        await checked(40);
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
