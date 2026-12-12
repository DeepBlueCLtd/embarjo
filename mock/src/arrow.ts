/**
 * f=arrow (contract §2.2, vendor): Apache Arrow IPC stream. Column types: `time` and
 * `bucket_start` as Timestamp(ms, UTC); numbers as Float64 with nulls for missing values;
 * counts and other integers as Int32; text as Utf8.
 */
import {
  Float64,
  Table,
  TimestampMillisecond,
  Utf8,
  makeData,
  makeVector,
  tableToIPC,
  vectorFromArray,
} from 'apache-arrow';

export const ARROW_CONTENT_TYPE = 'application/vnd.apache.arrow.stream';

export type ArrowColumn =
  | { name: string; kind: 'time'; values: number[] }
  | { name: string; kind: 'number'; values: number[] }
  | { name: string; kind: 'int'; values: number[] }
  | { name: string; kind: 'text'; values: (string | null)[] };

function numberVector(values: number[]) {
  const n = values.length;
  const data = Float64Array.from(values, (v) => (Number.isNaN(v) ? 0 : v));
  const bitmap = new Uint8Array(Math.ceil(n / 8));
  let nulls = 0;
  values.forEach((v, i) => {
    if (Number.isNaN(v)) nulls++;
    else bitmap[i >> 3]! |= 1 << (i & 7);
  });
  return makeVector(
    makeData({
      type: new Float64(),
      data,
      length: n,
      nullCount: nulls,
      nullBitmap: nulls ? bitmap : null,
    }),
  );
}

export function arrowTable(columns: ArrowColumn[]): Table {
  const vectors: Record<string, ReturnType<typeof makeVector>> = {};
  for (const c of columns) {
    if (c.kind === 'time') {
      const data = BigInt64Array.from(c.values, (v) => BigInt(Math.round(v * 1000)));
      vectors[c.name] = makeVector(
        makeData({
          type: new TimestampMillisecond('UTC'),
          data: data as never,
          length: data.length,
        }),
      );
    } else if (c.kind === 'number') vectors[c.name] = numberVector(c.values);
    else if (c.kind === 'int') vectors[c.name] = makeVector(Int32Array.from(c.values));
    else vectors[c.name] = vectorFromArray(c.values, new Utf8()) as never;
  }
  return new Table(vectors);
}

export function arrowResponse(columns: ArrowColumn[], headers: Record<string, string>): Response {
  const bytes = tableToIPC(arrowTable(columns), 'stream');
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: { 'content-type': ARROW_CONTENT_TYPE, ...headers },
  });
}
