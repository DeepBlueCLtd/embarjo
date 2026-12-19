/**
 * The contract suite against the Pyodide target (V-01, decision record 0008): the real
 * service and build worker in two Pyodide interpreters inside headless Chromium, as the
 * verification environment runs them. It shows that the browser build behaves as the PC
 * build does, on Pyodide's library versions.
 *
 * Runs when EMBARJO_PYODIDE_DIST names a built verification page (verify/dist) whose
 * bundle holds the contract trips: `pnpm --filter @embarjo/verify bundle --trips 0,1:6`.
 */
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, describe, test } from 'vitest';
import { serve } from '../../verify/serve.mjs';
import type { Transport } from '../src/transport';
import { AREAS, defineContractTests } from './suite';

const dist = process.env.EMBARJO_PYODIDE_DIST;

interface Bridged {
  status: number;
  headers: [string, string][];
  body: string;
}

if (dist) {
  const site = await serve(resolve(dist));
  // The sandbox's proxy must not stand between Chromium and the loopback server.
  const browser: Browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const page: Page = await browser.newPage();
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => logs.push(`page error: ${e.message}`));
  await page.goto(`${site.url}check.html?hang=20`);
  await page
    .waitForFunction(() => 'embarjoVerify' in window, null, { timeout: 180_000 })
    .catch((e: unknown) => {
      throw new Error(`the Pyodide page did not start: ${String(e)}\n${logs.join('\n')}`);
    });

  const raw: Transport = async (req) => {
    const body = req.body ? Buffer.from(await req.arrayBuffer()).toString('base64') : null;
    const plain = { method: req.method, url: req.url, headers: [...req.headers], body };
    const out: Bridged = await page.evaluate(
      (r) =>
        (
          window as unknown as { embarjoVerify: { call(r: unknown): Promise<Bridged> } }
        ).embarjoVerify.call(r),
      plain,
    );
    const bytes = Buffer.from(out.body, 'base64');
    const empty = out.status === 204 || out.status === 304;
    return new Response(empty ? null : bytes, { status: out.status, headers: out.headers });
  };

  afterAll(async () => {
    await browser.close();
    await site.close();
  });

  const model = (name: string, inputs: string[], outputs: [string, string, string][]) => ({
    path: `models/${name}.py`,
    descriptor: {
      name,
      version: '1.0.0',
      inputs,
      outputs: outputs.map(([n, unit, kind]) => ({ name: n, unit, kind })),
      annotations: [],
      seed: 0,
    },
  });
  defineContractTests({
    name: 'pyodide',
    raw,
    areas: new Set(AREAS),
    removeSourceFile: (folder, name) =>
      page.evaluate(
        (path) =>
          (
            window as unknown as {
              embarjoVerify: { host: { removeFile(p: string): Promise<void> } };
            }
          ).embarjoVerify.host.removeFile(path),
        `${folder}/${name}`,
      ),
    fixtures: {
      goodModel: model(
        'turn_rate',
        ['heading'],
        [
          ['rate', '°/s', 'continuous'],
          ['manoeuvre', '', 'categorical'],
        ],
      ),
      crashingModel: model('bad_crash', ['temperature'], [['value', '°C', 'continuous']]),
    },
  });
} else {
  describe('pyodide contract tests', () => {
    test.skip('EMBARJO_PYODIDE_DIST not set: Pyodide contract tests skipped and reported', () => {});
  });
}
