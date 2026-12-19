/** The verification extension in the mock (contract §9): off unless asked for. */
import { describe, expect, test } from 'vitest';
import { ORIGIN } from '@embarjo/contracts';
import { createMock } from './index';
import { CAPACITY, Trace } from './trace';

describe('verification extension', () => {
  test('[FR-58] without the option the routes do not exist and nothing is traced', async () => {
    const mock = await createMock({ seedDemo: false });
    const get = (path: string) => mock.handle(new Request(ORIGIN + path));
    expect((await (await get('/')).json())['x-uuv-verification']).toBe(false);
    for (const path of ['/_trace', '/_inspect/files', '/_inspect/file', '/_inspect/netcdf']) {
      const r = await get(path);
      expect([path, r.status, (await r.json()).code]).toEqual([path, 404, 'NotFound']);
    }
    const sql = await mock.handle(new Request(ORIGIN + '/_inspect/sql', { method: 'POST' }));
    expect(sql.status).toBe(404);
  });

  test('[FR-58] the trace is a ring: a slow reader is told how many events it missed', () => {
    const trace = new Trace(true);
    for (let i = 0; i < CAPACITY + 10; i++) trace.add('service', 'job', { n: i });
    const page = trace.since(0, 5);
    expect(page.dropped).toBe(10);
    expect(page.events.map((e) => e.seq)).toEqual([11, 12, 13, 14, 15]);
    expect(page.next).toBe(15);
    const off = new Trace(false);
    off.add('service', 'job', {});
    expect(off.events).toEqual([]);
  });
});
