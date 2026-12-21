import {
  Float64,
  Int32,
  Table,
  TimestampMillisecond,
  Utf8,
  makeData,
  makeVector,
  tableToIPC,
  vectorFromArray,
} from 'apache-arrow';
import { describe, expect, test } from 'vitest';
import {
  ARROW_TYPE,
  capturing,
  captureOf,
  cellText,
  decode,
  isoTime,
  PAGE_ROWS,
  pageRows,
  pageStart,
  requestLine,
  tableOf,
  type ArrowCapture,
} from './arrow';

const T0 = Date.UTC(2026, 2, 2, 6, 0, 0);

/** A synthetic answer shaped as the observation routes give it: time, pack, a number
 * with gaps, text. */
function answer(rows: number): Uint8Array {
  const time = BigInt64Array.from({ length: rows }, (_, i) => BigInt(T0 + i * 1000));
  const table = new Table({
    time: makeVector(
      makeData({ type: new TimestampMillisecond('UTC'), data: time as never, length: rows }),
    ),
    pack: vectorFromArray(
      Array.from({ length: rows }, (_, i) => (i % 2 ? 'pack-b' : 'pack-a')),
      new Utf8(),
    ),
    depth: vectorFromArray(
      Array.from({ length: rows }, (_, i) => (i % 10 === 3 ? null : 10 + i / 3)),
      new Float64(),
    ),
    n: vectorFromArray(
      Array.from({ length: rows }, (_, i) => i),
      new Int32(),
    ),
  });
  return tableToIPC(table, 'stream');
}

const reply = (bytes: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(bytes as BodyInit, {
    status: 200,
    headers: { 'content-type': ARROW_TYPE, ...headers },
  });

describe('the Arrow inspector', () => {
  test('[VV-14] [FR-58] an answer is decoded into its schema, its batch count and its rows', () => {
    const { table, batches, fields } = decode(answer(120));
    expect(batches).toBe(1);
    expect(table.numRows).toBe(120);
    expect(fields).toEqual([
      { name: 'time', type: 'timestamp (ms, UTC)', nullable: true, nulls: 0 },
      { name: 'pack', type: 'text (utf8)', nullable: true, nulls: 0 },
      { name: 'depth', type: 'float64', nullable: true, nulls: 12 },
      { name: 'n', type: 'int32', nullable: true, nulls: 0 },
    ]);
  });

  test('[VV-14] [FR-58] times are shown as ISO 8601 UTC and a missing value as ∅', () => {
    const { table } = decode(answer(5));
    expect(pageRows(table, 0)).toEqual([
      ['2026-03-02T06:00:00Z', 'pack-a', '10', '0'],
      ['2026-03-02T06:00:01Z', 'pack-b', '10.33333333', '1'],
      ['2026-03-02T06:00:02Z', 'pack-a', '10.66666667', '2'],
      ['2026-03-02T06:00:03Z', 'pack-b', '∅', '3'],
      ['2026-03-02T06:00:04Z', 'pack-a', '11.33333333', '4'],
    ]);
    expect(isoTime(T0 + 250)).toBe('2026-03-02T06:00:00.250Z');
    expect(isoTime(BigInt(T0 / 1000), 0)).toBe('2026-03-02T06:00:00Z');
    expect(cellText(new Float64(), null)).toBe('∅');
  });

  test('[VV-14] [FR-58] rows are read a page at a time, and a row asked for is kept inside the table', () => {
    const { table } = decode(answer(120));
    expect(pageRows(table, 0)).toHaveLength(PAGE_ROWS);
    expect(pageRows(table, 100)).toHaveLength(20);
    expect(pageRows(table, 100)[0]![3]).toBe('100');
    expect(pageStart(0, 120)).toBe(0);
    expect(pageStart(75, 120)).toBe(50);
    expect(pageStart(9999, 120)).toBe(100);
    expect(pageStart(-4, 120)).toBe(0);
    expect(pageStart(NaN, 120)).toBe(0);
    expect(pageStart(3, 0)).toBe(0);
  });

  test('[VV-14] [FR-58] an answer with no rows still gives its schema', () => {
    const { table, fields } = decode(answer(0));
    expect(table.numRows).toBe(0);
    expect(fields.map((f) => f.name)).toEqual(['time', 'pack', 'depth', 'n']);
    expect(pageRows(table, 0)).toEqual([]);
  });

  test('[VV-14] [FR-58] the listener reports an Arrow answer and hands the client the same bytes', async () => {
    const bytes = answer(7);
    const seen: Omit<ArrowCapture, 'step'>[] = [];
    const transport = capturing(
      async (req) =>
        req.url.includes('f=arrow')
          ? reply(bytes, { 'x-uuv-number-matched': '7', 'x-other': 'kept' })
          : Response.json({ ok: true }),
      (c) => seen.push(c),
    );
    const url =
      'http://127.0.0.1:8743/collections/observations/items?dataset=d1&datetime=2026-03-02T06:00:00Z/2026-03-02T06:10:00Z&f=arrow';
    const res = await transport(new Request(url));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(res.headers.get('x-other')).toBe('kept');
    expect(res.headers.get('content-type')).toBe(ARROW_TYPE);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: 'GET',
      path: '/collections/observations/items',
      status: 200,
      bytes: bytes.length,
      batches: 1,
      rows: 7,
      headers: { 'x-uuv-number-matched': '7' },
      error: null,
    });
    expect(tableOf(seen[0]!.id)!.numRows).toBe(7);
    expect(requestLine(seen[0]!)).toBe(
      'GET observations · 2026-03-02T06:00:00Z to 2026-03-02T06:10:00Z',
    );
    // Anything that is not Arrow passes untouched and is not listed.
    const other = await transport(new Request('http://127.0.0.1:8743/collections'));
    expect(await other.json()).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
  });

  test('[VV-14] [FR-58] bytes that are not Arrow are reported as such, and the client still gets them', async () => {
    const seen: Omit<ArrowCapture, 'step'>[] = [];
    const junk = new TextEncoder().encode('not an arrow stream at all');
    const transport = capturing(
      async () => reply(junk),
      (c) => seen.push(c),
    );
    const res = await transport(new Request('http://127.0.0.1:8743/collections/x/items?f=arrow'));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(junk);
    expect(seen[0]!.error).toMatch(/metadata bytes/);
    expect(seen[0]!.rows).toBe(0);
    expect(tableOf(seen[0]!.id)).toBeNull();
    expect(() => decode(new Uint8Array(0))).toThrow('no Arrow schema');
    // A listener that throws does not break the request either.
    const broken = capturing(
      async () => reply(answer(1)),
      () => {
        throw new Error('listener failed');
      },
    );
    expect((await broken(new Request('http://127.0.0.1:8743/a?f=arrow'))).status).toBe(200);
  });

  test('[VV-14] [FR-58] only the newest answers keep their rows; an older one keeps its counts', async () => {
    const seen: Omit<ArrowCapture, 'step'>[] = [];
    const bytes = answer(100);
    // Room for two answers, not three.
    const transport = capturing(
      async () => reply(bytes),
      (c) => seen.push(c),
      bytes.length * 2,
    );
    for (let i = 0; i < 3; i++) await transport(new Request(`http://127.0.0.1:8743/q${i}`));
    expect(seen.map((c) => c.rows)).toEqual([100, 100, 100]);
    expect(tableOf(seen[0]!.id)).toBeNull();
    expect(tableOf(seen[1]!.id)).not.toBeNull();
    expect(tableOf(seen[2]!.id)).not.toBeNull();
    // An answer larger than the whole allowance is still kept while it is the newest.
    const one = capturing(
      async () => reply(bytes),
      (c) => seen.push(c),
      10,
    );
    await one(new Request('http://127.0.0.1:8743/big'));
    expect(tableOf(seen[3]!.id)).not.toBeNull();
    expect(tableOf(seen[2]!.id)).toBeNull();
  });

  test('[VV-14] [FR-58] a traced request is matched to its decoded answer by order and request line', () => {
    const http = (id: string, path: string, query: string, type = ARROW_TYPE) => ({
      id,
      kind: 'http',
      method: 'GET',
      path,
      query,
      response: { headers: { 'content-type': type } },
    });
    const capture = (id: string, path: string, query: string) =>
      ({ id, method: 'GET', path, query }) as ArrowCapture;
    const events = [
      http('t1', '/collections', '', 'application/json'),
      http('t2', '/collections/observations-10s/items', 'f=arrow&dataset=d1'),
      { id: 't3', kind: 'job' },
      http('t4', '/collections/observations/items', 'f=arrow&dataset=d1'),
    ];
    const captures = [
      capture('a1', '/collections/observations-10s/items', 'f=arrow&dataset=d1'),
      capture('a2', '/collections/observations/items', 'f=arrow&dataset=d1'),
    ];
    expect(captureOf(events[1]!, events, captures)?.id).toBe('a1');
    expect(captureOf(events[3]!, events, captures)?.id).toBe('a2');
    expect(captureOf(events[0]!, events, captures)).toBeNull();
    expect(captureOf(events[2]!, events, captures)).toBeNull();
    // An Arrow request the page did not see pass: no match rather than a wrong one.
    const extra = [http('t0', '/collections/observations/items', 'f=arrow&dataset=zz'), ...events];
    expect(captureOf(extra[2]!, extra, captures)).toBeNull();
  });
});
