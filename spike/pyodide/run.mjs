// Run the spike page headless and print its results (SPIKE CODE).
//   (cd e2e && node ../spike/pyodide/run.mjs http://127.0.0.1:8800/ results.json)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

// Run from e2e/, so that its pinned Playwright is the one used.
const { chromium } = createRequire(process.cwd() + '/package.json')('@playwright/test');

const [url, outFile] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('console', (m) => console.log(m.text()));
page.on('pageerror', (e) => console.log('pageerror ' + e.message));
page.on('worker', (w) => w.on('console', (m) => console.log('worker: ' + m.text())));
page.on('requestfailed', (r) =>
  console.log('requestfailed ' + r.url() + ' ' + (r.failure() && r.failure().errorText)),
);
await page.goto(url + '#auto');
// The page may reload once to install its service worker, so poll across navigations.
const end = Date.now() + 15 * 60 * 1000;
for (;;) {
  const done = await page.evaluate(() => window.spikeDone === true).catch(() => false);
  if (done) break;
  if (Date.now() > end) throw new Error('timed out');
  await new Promise((r) => setTimeout(r, 1000));
}
const results = await page.evaluate(() => window.spikeResults);
writeFileSync(outFile, JSON.stringify(results, null, 1));
await browser.close();
