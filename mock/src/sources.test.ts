/** Source files that change after import (FR-07), in the mock. SYNTHETIC rows. */
import { expect, test } from 'vitest';
import { ORIGIN } from '@embarjo/contracts';
import { createMock } from './index';

const HEADER = 'Time,Latitude,Longitude,Temperature';
const file = (pack: number, from: number) =>
  [
    HEADER,
    ...Array.from({ length: 60 }, (_, i) => {
      const s = from + i;
      const t = `2026-03-02T06:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}Z`;
      return `${t},48.5,-16.2,${(13 + pack * 0.3 + s / 100).toFixed(2)}`;
    }),
  ].join('\n') + '\n';

test('[FR-07] a rebuild that finds a source file changed fails naming that file', async () => {
  const mock = await createMock({ seedDemo: false, seedModels: false, stepDelayMs: 0 });
  const folder = mock.instrumentation.addTripFiles('synthetic-changed', [
    { name: 'PACK1_0001.csv', text: file(0, 0) },
    { name: 'PACK1_0002.csv', text: file(0, 60) },
    { name: 'PACK2_0001.csv', text: file(1, 0) },
    { name: 'PACK2_0002.csv', text: file(1, 60) },
  ]);
  const exec = (process: string, inputs: unknown) =>
    mock.transport(
      new Request(`${ORIGIN}/processes/${process}/execution`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inputs }),
      }),
    );
  const finished = async (r: Response) => {
    expect(r.status).toBe(201);
    await mock.idle();
    return (await mock.transport(new Request(ORIGIN + r.headers.get('location')!))).json();
  };
  const imported = await finished(await exec('trip-import', { folder, label: 'changed' }));
  expect(imported.status).toBe('successful');

  mock.instrumentation.changeSourceFile(folder, 'PACK2_0001.csv');
  const job = await finished(await exec('dataset-rebuild', { dataset: imported.dataset }));
  expect(job.status).toBe('failed');
  expect(job.message).toBe('rebuild refused: source files missing or changed: PACK2_0001.csv');
  const d = await (
    await mock.transport(new Request(`${ORIGIN}/collections/datasets/items/${imported.dataset}`))
  ).json();
  expect(d.properties.sources_present).toBe(false);
  expect(d.properties.status).toBe('ready');
});
