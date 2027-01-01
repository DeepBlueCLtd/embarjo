/**
 * Display conventions and what leaves the app: themes, units, the status footer burned
 * into a saved image on both themes, and a whole session with nothing fetched from
 * beyond this PC. Like every journey they run on the mock and on the real service. All
 * data is SYNTHETIC.
 */
import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import {
  addPanel,
  expect,
  fromMenu,
  openTrip,
  openWithDemo,
  pickParams,
  test,
  watchErrors,
} from './fixtures';

type Rgb = [number, number, number];

interface Picture {
  width: number;
  height: number;
  /** The colour in the bottom right corner of the footer band, and of the image above it. */
  band: Rgb;
  page: Rgb;
  /** Pixels of the footer band that are not its background: the text. */
  footerInk: number;
  /** How far the footer's text is from its background, 0 to 255, at its strongest. */
  footerContrast: number;
  /** Clearly coloured pixels above the band: the data. */
  data: number;
  /** A fingerprint of the band's pixels, to tell one footer text from another. */
  footerPrint: number;
}

const FOOTER = 28;

/** Save a panel as PNG with its frame's button and measure the image in the browser. */
async function savePng(page: Page, frame: Locator): Promise<Picture> {
  const download = page.waitForEvent('download');
  await frame.getByRole('button', { name: 'PNG' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^[a-z-]+-\d{4}-\d\d-\d\dT\d{6}Z\.png$/);
  const base64 = (await readFile((await file.path())!)).toString('base64');
  return page.evaluate(
    async ({ base64, footer }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = document.createElement('canvas');
      c.width = bitmap.width;
      c.height = bitmap.height;
      const g = c.getContext('2d')!;
      g.drawImage(bitmap, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const at = (x: number, y: number): [number, number, number] => {
        const i = (y * c.width + x) * 4;
        return [d[i]!, d[i + 1]!, d[i + 2]!];
      };
      const band = at(c.width - 3, c.height - 3);
      let footerInk = 0;
      let footerContrast = 0;
      let footerPrint = 0;
      let data = 0;
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          const [r, gr, b] = at(x, y);
          if (y >= c.height - footer) {
            const far = Math.max(
              Math.abs(r - band[0]),
              Math.abs(gr - band[1]),
              Math.abs(b - band[2]),
            );
            if (far > 40) {
              footerInk++;
              footerPrint = (footerPrint * 31 + x * 7 + y) % 2147483647;
            }
            footerContrast = Math.max(footerContrast, far);
          } else if (Math.max(r, gr, b) - Math.min(r, gr, b) > 90) data++;
        }
      return {
        width: c.width,
        height: c.height,
        band,
        page: at(c.width - 3, 2),
        footerInk,
        footerContrast,
        data,
        footerPrint,
      };
    },
    { base64, footer: FOOTER },
  );
}

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const brightness = ([r, g, b]: Rgb) => (r + g + b) / 3;
const pageColour = (page: Page) =>
  page.evaluate(() => {
    const m = /(\d+), (\d+), (\d+)/.exec(getComputedStyle(document.body).backgroundColor)!;
    return [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number];
  });

test.beforeEach(async ({ page }) => {
  await openWithDemo(page);
});

test('light and dark themes switch, and a saved image carries the status footer on both [V-06] [FR-37] [FR-55]', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  const frame = page.locator('.panel', { has: page.locator('.timeline-panel') });
  await expect(page.locator('.timeline-panel .u-wrap canvas').first()).toBeVisible();
  await expect(page.locator('.timeline-panel .plot-status')).not.toContainText('loading');

  // Dark is where the app starts.
  expect(await theme(page)).toBe('dark');
  expect(brightness(await pageColour(page))).toBeLessThan(60);
  const dark = await savePng(page, frame);
  expect(dark.band).toEqual([0x26, 0x2b, 0x33]);
  expect(brightness(dark.page)).toBeLessThan(60);

  await fromMenu(page, /^Theme: dark/);
  expect(await theme(page)).toBe('light');
  expect(brightness(await pageColour(page))).toBeGreaterThan(200);
  await page.waitForTimeout(800); // the lanes redraw in the new colours
  const light = await savePng(page, frame);
  expect(light.band).toEqual([0xe8, 0xeb, 0xf0]);
  expect(brightness(light.page)).toBeGreaterThan(200);

  for (const picture of [dark, light]) {
    // The image is the panel with the footer band under it, the text readable on its
    // band and the data readable on its page.
    expect(picture.height).toBeGreaterThan(FOOTER + 100);
    expect(picture.footerInk).toBeGreaterThan(300);
    expect(picture.footerContrast).toBeGreaterThan(150);
    expect(picture.data).toBeGreaterThan(200);
  }
  expect([light.width, light.height]).toEqual([dark.width, dark.height]);

  // The band is the status footer as it reads when the image is saved: change what the
  // footer says and the band's text changes with it.
  const before = (await page.locator('.status-footer').textContent())!;
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('.status-footer')).not.toHaveText(before);
  await expect(page.locator('.timeline-panel .plot-status')).not.toContainText('loading');
  await page.waitForTimeout(800);
  const zoomed = await savePng(page, frame);
  expect(zoomed.band).toEqual(light.band);
  expect(zoomed.footerPrint).not.toBe(light.footerPrint);

  // The choice of theme is the analyst's: it is still there after the page is loaded again.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('.status-footer')).toBeVisible();
  expect(await theme(page)).toBe('light');
  await fromMenu(page, /^Theme: light/);
  expect(await theme(page)).toBe('dark');
  expect(errors).toEqual([]);
});

test('every parameter is offered with the unit its mapping declares, derived ones included [V-06] [FR-37]', async ({
  page,
}) => {
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Timeline');
  await page.getByTestId('timeline-params').first().click();
  const items = page.locator('.param-popup .param-item');
  await expect(items.first()).toBeVisible();
  const offered = (await items.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  const unitOf = (title: string) => {
    const found = offered.find((t) => t.startsWith(title));
    expect(found, `${title} is offered`).toBeTruthy();
    return found!.slice(title.length).trim();
  };
  // The measured parameters, with the units of the reference mapping.
  expect({
    Temperature: unitOf('Temperature'),
    Conductivity: unitOf('Conductivity'),
    Pressure: unitOf('Pressure'),
    Heading: unitOf('Heading'),
    Speed: unitOf('Speed'),
    Depth: unitOf('Depth'),
  }).toEqual({
    Temperature: '°C',
    Conductivity: 'mS/cm',
    Pressure: 'dbar',
    Heading: '°',
    Speed: 'm/s',
    Depth: 'm',
  });
  // Derived parameters carry a unit as well: a model's output, and the climatology
  // comparison of a measured parameter.
  expect(unitOf('gradient (front_detector')).toMatch(/\)°C\/min · front_detector/);
  expect(unitOf('Temperature: anomaly')).toMatch(/^°C · climatology/);
  expect(unitOf('Temperature: climatology')).toMatch(/^°C · climatology/);
});

test('a whole session asks nothing of any other computer [V-06] [NFR-04]', async ({
  page,
  offHost,
}) => {
  const errors = watchErrors(page);
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  // Import done by the demo; now the panels that draw from files of their own: the map's
  // basemap and climatology, the Timeline's plotting library, the statistics worker, the
  // guide.
  await openTrip(page, 'mid-latitude, 6 h');
  await addPanel(page, 'Map');
  const map = page.locator('.map-panel');
  await page
    .locator('.panel', { has: map })
    .getByRole('button', { name: /Settings/ })
    .click();
  await map.getByLabel('Climatology overlay').selectOption('temperature');
  await expect(map.locator('.map-status')).not.toContainText('loading');
  // The synthetic climatology has depth levels: the shallowest is drawn, and named.
  await expect(map.locator('.map-legend.clim')).toContainText('Climatology temperature at 0 m');
  await expect(map.getByLabel('Climatology depth').locator('option')).toHaveCount(12);
  await addPanel(page, 'Timeline');
  await pickParams(page, 'timeline-params', [/^Temperature/]);
  await addPanel(page, 'Statistics');
  await pickParams(page, 'stats-params', [/^Temperature/, /^Depth/]);
  await expect(page.locator('.statistics-panel .stats-table tbody tr')).toHaveCount(2);
  await fromMenu(page, 'Guide and shortcuts');
  await expect(page.getByTestId('help-dialog')).toBeVisible();

  // Everything the page loaded came from this PC, and nothing it asked for failed.
  const sources = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('script[src], link[href], img[src], iframe[src]')]
      .map((e) => (e as HTMLScriptElement).src || (e as HTMLLinkElement).href)
      .concat(performance.getEntriesByType('resource').map((r) => r.name)),
  );
  expect(sources.length).toBeGreaterThan(3);
  const elsewhere = sources.filter(
    (u) => /^(https?|wss?):/.test(u) && new URL(u).hostname !== '127.0.0.1',
  );
  expect(elsewhere).toEqual([]);
  expect(offHost).toEqual([]);
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});
