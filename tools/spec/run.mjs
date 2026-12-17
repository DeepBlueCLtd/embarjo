// Runs one specification slice's conformance fixtures against the current TypeScript
// implementation (client, mock, contracts). Each slice's test file supplies one function
// per operation; see tools/tests/spec/. Every case must match today's behaviour,
// including those marked incidental or open, so the specification cannot drift.
import { describe, expect, test } from 'vitest';
import { fixtureProblems, loadFixtures } from './fixtures.mjs';

/**
 * @param slice     folder under docs/spec/
 * @param reqs      requirement IDs the slice covers, e.g. '[FR-05] [FR-06]'
 * @param operations operation name -> (given, case) => value. The value is compared with
 *                  expect.result, unless `whole` names the operation, in which case the
 *                  function returns the whole expect object (e.g. { error: 'X' }).
 * @param options   { whole: string[], skip: { operation: reason } } for operations the
 *                  TypeScript side does not implement (the service runs them).
 */
export function runSlice(slice, reqs, operations, { whole = [], skip = {} } = {}) {
  const fixtures = loadFixtures(slice);
  const wholeSet = new Set(whole);
  describe(`system specification conformance: ${slice} ${reqs}`, () => {
    test(`fixture files are well formed and every operation is run ${reqs}`, () => {
      for (const f of fixtures.values()) expect(fixtureProblems(f)).toEqual([]);
      expect([...fixtures.keys()].sort()).toEqual(
        [...Object.keys(operations), ...Object.keys(skip)].sort(),
      );
    });
    for (const [operation, file] of fixtures) {
      if (operation in skip) continue;
      describe(operation, () => {
        for (const c of file.cases) {
          test(`${c.id} ${c.title} (${c.status}) ${reqs}`, async () => {
            const run = operations[operation];
            const value = await run(structuredClone(c.given), c);
            const got = wholeSet.has(operation) ? value : { result: value };
            expect(rounded(got)).toEqual(rounded(c.expect));
          });
        }
      });
    }
  });
}

/** Calls fn and returns { result } or { error: code } from a thrown error with a code. */
export async function resultOrError(fn) {
  try {
    return { result: await fn() };
  } catch (e) {
    if (e && typeof e.code === 'string') return { error: e.code };
    throw e;
  }
}

/** True when `actual` contains `expected`: every key of an object, every item of a list. */
export function contains(actual, expected) {
  if (Array.isArray(expected))
    return Array.isArray(actual) && expected.every((e) => actual.some((a) => contains(a, e)));
  if (expected && typeof expected === 'object')
    return (
      !!actual &&
      typeof actual === 'object' &&
      Object.entries(expected).every(([k, v]) => contains(actual[k], v))
    );
  return actual === expected;
}

/**
 * Sends an httpExchange fixture's request through `handle` (a fetch-style handler) and
 * returns what the fixture's expect.response can be compared with.
 */
export async function exchange(handle, given, expected = {}) {
  const res = await sendRaw(handle, given);
  return { response: (await compareResponse(res, expected)).got };
}

/** Sends `{method, path, headers, body?}` through a fetch-style handler. */
export function sendRaw(handle, { method, path, headers = {}, body }) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const host = headers.host ?? '127.0.0.1:8743';
  return handle(new Request(`http://${host}${path}`, init));
}

/**
 * What an expected response (`status`, optional `code`, `contains`, `text`) can be
 * compared with, and the parsed JSON body.
 */
export async function compareResponse(res, expected) {
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  const got = { status: res.status };
  if ('code' in expected) got.code = json?.code;
  if ('contains' in expected)
    got.contains = contains(json, expected.contains) ? expected.contains : json;
  if ('text' in expected)
    got.text = expected.text.every((t) => text.includes(t)) ? expected.text : text;
  return { got, json };
}

/** The value at a dotted path such as `features.0.id`. */
export function pick(value, path) {
  return path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), value);
}

/** Replaces `{name}` in every string of `value` with saved values. */
export function substitute(value, saved) {
  if (typeof value === 'string') {
    const whole = /^\{(\w+)\}$/.exec(value);
    if (whole && whole[1] in saved) return saved[whole[1]];
    return value.replace(/\{(\w+)\}/g, (m, k) => (k in saved ? String(saved[k]) : m));
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, saved));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, saved)]));
  return value;
}

/** Every number rounded to 9 decimal places (conventions.md, Fixtures); -0 becomes 0. */
export function rounded(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 + 0 : x;
  if (Array.isArray(x)) return x.map(rounded);
  if (x && typeof x === 'object' && !(x instanceof Map))
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rounded(v)]));
  return x;
}
