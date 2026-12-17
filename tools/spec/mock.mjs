// One in-process mock with no datasets, shared by the specification's HTTP fixtures.
import { createMock } from '../../mock/src/index.ts';
import { compareResponse, exchange, pick, sendRaw, substitute } from './run.mjs';

let mock;
export async function emptyMock() {
  mock ??= await createMock({ seedDemo: false, stepDelayMs: 2, hangMs: 2000 });
  return mock;
}

/** Runs an httpExchange fixture case against the empty mock. */
export async function httpExchange(given, c) {
  return exchange((await emptyMock()).handle, given, c.expect.response);
}

/**
 * Runs an httpScenario fixture case (conventions.md) against a fresh mock with no
 * datasets: adds the case's trip folders, then sends each step in turn.
 */
export async function httpScenario(given, c) {
  const mock = await createMock({
    seedDemo: false,
    seedModels: false,
    stepDelayMs: 0,
    hangMs: 2000,
  });
  const root = '/data';
  for (const [folder, files] of Object.entries(given.trips ?? {}))
    mock.instrumentation.addTripFiles(folder, files);
  const saved = { trips: root };
  const responses = [];
  for (const [i, step] of given.steps.entries()) {
    const raw = c.expect.responses[i] ?? {};
    if (step.removeFile) {
      const { folder, name } = substitute(step.removeFile, saved);
      mock.instrumentation.removeSourceFile(`${root}/${folder}`, name);
      responses.push(raw);
      continue;
    }
    const request = substitute(step.request, saved);
    request.headers = { ...given.headers, ...request.headers };
    let res = await sendRaw(mock.handle, request);
    if (step.wait) {
      await mock.idle();
      res = await sendRaw(mock.handle, {
        method: 'GET',
        path: new URL(res.headers.get('location'), 'http://x').pathname,
        headers: given.headers ?? {},
      });
    }
    const want = substitute(raw, saved);
    const { got, json } = await compareResponse(res, want);
    for (const [name, path] of Object.entries(step.save ?? {})) saved[name] = pick(json, path);
    // Report the fixture's own (unsubstituted) expectation when the response matches it.
    responses.push(JSON.stringify(got) === JSON.stringify(want) ? raw : got);
  }
  return { responses };
}
