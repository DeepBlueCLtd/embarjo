/**
 * The EDR query bench, end to end, in headless Chromium on a phone-sized touch screen
 * (VV-14): each of the five query types the service answers is asked of the real service
 * and its answer described and cross-checked; a type it does not offer shows the
 * service's refusal; the synthetic
 * NetCDF file is installed and a place outside its grid has no value.
 *
 * Runs when EMBARJO_PYODIDE_DIST names a built verification page (verify/dist).
 */
import { resolve } from 'node:path';
import { chromium, devices } from '@playwright/test';
import { describe, expect, test } from 'vitest';
import { serve } from '../serve.mjs';

const dist = process.env.EMBARJO_PYODIDE_DIST;

describe('EDR query bench in the browser', () => {
  test.skipIf(!dist)(
    '[VV-14] [FR-12] [FR-16] position, radius, area, cube and trajectory asked of the real service from a phone-sized page',
    async () => {
      const site = await serve(resolve(dist!));
      // The sandbox's proxy must not stand between Chromium and the loopback server.
      const browser = await chromium.launch({ args: ['--no-proxy-server'] });
      const logs: string[] = [];
      try {
        const context = await browser.newContext({ ...devices['Pixel 7'] });
        const page = await context.newPage();
        page.on('pageerror', (e) => logs.push(`page error: ${e.message}`));
        await page.goto(`${site.url}bench.html`);
        let seen = '';
        /** Wait for the answer to the next request, and return what the page says of it. */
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
            request: await page.inputValue('[data-testid=request]'),
            summary: await text('summary'),
            notes: await text('notes'),
            trace: await text('trace'),
          };
        };

        // Position: sent as soon as the service answers, and checked against the cube.
        let a = await answered();
        expect(a.status).toBe('200');
        expect(a.request).toBe('/collections/climatology/position?coords=POINT(-20.3 55.4)');
        expect(a.summary).toContain('12 months');
        expect(a.notes).toContain('cell centred at -20.5, 55.5');
        expect(a.notes).toContain('are the same');
        expect(a.trace).toContain('GET /collections/climatology/position');
        expect(await page.locator('[data-testid=series] svg').count()).toBe(2);

        // A tap on the map moves the place and asks again.
        const map = page.locator('[data-testid=map]');
        await map.tap({ position: { x: 60, y: 80 } });
        a = await answered();
        expect(a.request).not.toContain('POINT(-20.3 55.4)');
        expect(a.status).toBe('200');
        expect(a.notes).toContain('are the same');

        // Cube: a grid, and a tap in reading mode gives a returned cell's values.
        await page.tap('[data-type=cube]');
        a = await answered();
        expect(a.request).toBe('/collections/climatology/cube?bbox=-30,48,-12,60');
        expect(a.summary).toContain('19 across × 13 up = 247 cells');
        await page.tap('#fit');
        await page.tap('#mode-read');
        const box = (await map.boundingBox())!;
        await map.tap({ position: { x: box.width / 2, y: box.height / 2 } });
        expect(await page.innerText('[data-testid=readout]')).toMatch(
          /Cell centred at -?[\d.]+, [\d.]+, Jan: temperature [\d.]+, salinity [\d.]+/,
        );
        await page.tap('#mode-set');

        // Area: the service answers the box around the shape, and the page says so.
        await page.tap('[data-type=area]');
        a = await answered();
        expect(a.status).toBe('200');
        expect(a.summary).toContain('368 cells');
        expect(a.notes).toContain('186 of the 368 cells returned lie wholly outside the shape');

        // Months that run over the year end come back in the order asked.
        await page.selectOption('#from', '11');
        a = await answered();
        await page.selectOption('#to', '2');
        a = await answered();
        expect(a.summary).toContain('4 months (Nov, Dec, Jan, Feb)');

        // Radius: the cells within the distance, agreeing with the page's own sum over a cube.
        await page.selectOption('#from', '');
        a = await answered();
        await page.tap('[data-type=radius]');
        a = await answered();
        expect(a.status).toBe('200');
        expect(a.request).toContain('/radius?coords=POINT(');
        expect(a.request).toContain('&within=300&within-units=km');
        expect(a.summary).toMatch(/^\d+ cells within the distance, × 12 months/);
        expect(a.notes).toContain('has the same cells and the same values');
        await page.selectOption('#units', 'nmi');
        a = await answered();
        expect(a.request).toContain('&within=300&within-units=nmi');
        expect(a.notes).toContain('has the same cells and the same values');

        // Trajectory: one value per point, agreeing with a position query at each.
        await page.tap('[data-type=trajectory]');
        a = await answered();
        expect(a.status).toBe('200');
        expect(a.request).toBe(
          '/collections/climatology/trajectory?coords=LINESTRING(-32 47,-10 50,-18 62)&datetime=2000-01-15T00:00:00Z',
        );
        expect(a.summary).toContain('A path of 3 points');
        expect(a.notes).toContain('every value is the same');
        expect(await page.locator('[data-testid=series] tr').count()).toBe(4);
        // Each point with its own time, typed by hand: August, then February.
        await page.fill(
          '[data-testid=request]',
          '/collections/climatology/trajectory?coords=LINESTRINGM(-16.2 48.5 1785542400,-15.1 49.2 1802260800)&parameter-name=temperature',
        );
        await page.tap('#send');
        a = await answered();
        expect(await page.innerText('[data-testid=series]')).toMatch(
          /Aug[\s\S]*15\.646[\s\S]*Feb[\s\S]*10\.36/,
        );
        expect(a.notes).toContain('every value is the same');

        // A type the service does not offer: its own refusal.
        await page.tap('[data-type=corridor]');
        a = await answered();
        expect(a.status).toBe('404');
        expect(a.summary).toContain('NotFound');

        // A request edited by hand that the service refuses.
        await page.fill('[data-testid=request]', '/collections/climatology/cube?bbox=1,2,3');
        await page.tap('#send');
        a = await answered();
        expect(a.status).toBe('400');
        expect(a.summary).toContain('bbox must be west,south,east,north');

        // The built-in synthetic climatology has depth levels, so the page offers a depth.
        expect(await page.isVisible('[data-testid=surface-only]')).toBe(false);
        expect(await page.isVisible('[data-testid=depth]')).toBe(true);

        // The synthetic NetCDF file installed: a place outside its grid has no value.
        await page.tap('#install');
        await answered();
        expect(await page.getAttribute('[data-testid=field]', 'data-version')).toContain(
          'climatology-synthetic',
        );
        await page.fill(
          '[data-testid=request]',
          '/collections/climatology/position?coords=POINT(-60 20)&datetime=2000-03-15T00:00:00Z',
        );
        await page.tap('#send');
        a = await answered();
        expect(a.status).toBe('200');
        expect(a.notes).toContain('no cell of the grid holds this place');
        expect(a.notes).toContain('are null');

        // That file has no depth levels. A depth added by hand: the climatology is surface
        // only, so it is refused.
        expect(await page.innerText('[data-testid=surface-only]')).toContain('surface only');
        expect(await page.isVisible('[data-testid=depth]')).toBe(false);
        await page.fill(
          '[data-testid=request]',
          '/collections/climatology/cube?bbox=-30,48,-12,60&z=100',
        );
        await page.tap('#send');
        a = await answered();
        expect(a.status).toBe('400');
        expect(a.summary).toContain('surface only');

        // The synthetic file with depth levels: the page offers a depth again, the answer
        // names its level, and the page's own nearest-level rule gives the same one.
        await page.tap('#install-depth');
        await answered();
        expect(await page.getAttribute('[data-testid=field]', 'data-version')).toContain(
          'synthetic-depth-climatology',
        );
        expect(await page.innerText('[data-testid=levels]')).toContain(
          'Levels: 0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500.',
        );
        expect(await page.isVisible('[data-testid=surface-only]')).toBe(false);
        // No depth asked: a position is answered at the shallowest level, as the cube says too.
        await page.tap('[data-type=position]');
        a = await answered();
        expect(a.status).toBe('200');
        expect(a.notes).toContain('Answered at 0 m.');
        expect(a.notes).toContain('the page expects the shallowest level: the same.');
        expect(a.notes).toMatch(/Checked with .*cube.*values are the same\./);
        // 65 m lies between the 50 m and 75 m levels, nearer 75.
        await page.fill('[data-testid=depth]', '65');
        await page.locator('[data-testid=depth]').blur();
        a = await answered();
        expect(await page.inputValue('[data-testid=request]')).toContain('&z=65');
        expect(a.notes).toContain(
          "Answered at 75 m. For z=65 the page's own working of the nearest-level rule gives 75 m: the same.",
        );
        expect(a.notes).toMatch(/Checked with .*z=65.*values are the same\./);
        // A range on a cube: the levels within it, and the map draws the first.
        await page.fill('[data-testid=depth]', '20/75');
        await page.locator('[data-testid=depth]').blur();
        a = await answered();
        await page.tap('[data-type=cube]');
        a = await answered();
        expect(a.notes).toContain('Answered at 20 m, 30 m, 50 m, 75 m.');
        expect(a.notes).toContain('gives 20 m, 30 m, 50 m, 75 m: the same. The map draws 20 m.');
        // Below the deepest level the service refuses, and lists its levels.
        await page.fill('[data-testid=depth]', '600');
        await page.locator('[data-testid=depth]').blur();
        a = await answered();
        expect(a.status).toBe('400');
        expect(a.summary).toContain('below the deepest level');
        expect(logs).toEqual([]);
      } finally {
        await browser.close();
        await site.close();
      }
    },
    600_000,
  );
});
