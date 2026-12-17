// One in-process mock with no datasets, shared by the specification's HTTP fixtures.
import { createMock } from '../../mock/src/index.ts';
import { exchange } from './run.mjs';

let mock;
export async function emptyMock() {
  mock ??= await createMock({ seedDemo: false, stepDelayMs: 2, hangMs: 2000 });
  return mock;
}

/** Runs an httpExchange fixture case against the empty mock. */
export async function httpExchange(given, c) {
  return exchange((await emptyMock()).handle, given, c.expect.response);
}
