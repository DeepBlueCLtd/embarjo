/**
 * Arrow responses, made readable. The trace gives a binary body's size only, so the page
 * keeps the bytes of each Arrow answer the client received, on their way through the
 * transport, and decodes them with the library the client itself uses. It only listens:
 * the client gets the same bytes, status and headers.
 */
import type { Transport } from '@embarjo/contracts';
import {
  RecordBatchReader,
  Table,
  type DataType,
  type RecordBatch,
  type Schema,
} from 'apache-arrow';

export const ARROW_TYPE = 'application/vnd.apache.arrow.stream';
/** Rows on one page of the table: few enough to draw at once on a tablet. */
export const PAGE_ROWS = 50;
/** Decoded answers are kept up to this many bytes in all; the newest is always kept. */
export const KEEP_BYTES = 32 * 1024 * 1024;

export interface ArrowField {
  name: string;
  /** The type in words, for example "timestamp (ms, UTC)". */
  type: string;
  nullable: boolean;
  /** Rows of this column that hold no value. */
  nulls: number;
}

/** One Arrow answer as the page lists it. The table itself is held apart (`tableOf`). */
export interface ArrowCapture {
  id: string;
  step: number;
  time: string;
  method: string;
  path: string;
  query: string;
  status: number;
  bytes: number;
  batches: number;
  rows: number;
  fields: ArrowField[];
  /** The response headers that say how the rows were chosen, when present. */
  headers: Record<string, string>;
  /** Set when the bytes could not be read as an Arrow stream. */
  error: string | null;
}

const UNITS = ['s', 'ms', 'µs', 'ns'];

/** An Arrow type in words. */
export function typeName(type: DataType): string {
  const t = type as DataType & { unit?: number; timezone?: string | null; bitWidth?: number };
  const text = String(type);
  if (text.startsWith('Timestamp'))
    return `timestamp (${UNITS[t.unit ?? 1]}${t.timezone ? `, ${t.timezone}` : ', no zone'})`;
  if (text === 'Utf8' || text === 'LargeUtf8') return 'text (utf8)';
  if (/^Float\d+$/.test(text)) return `float${text.slice(5)}`;
  if (/^U?int\d+$/i.test(text)) return text.toLowerCase();
  return text;
}

const MS_PER_UNIT = [1000, 1, 0.001, 0.000001];

/** A time as ISO 8601 UTC: whole seconds are written without a fraction. */
export function isoTime(value: number | bigint, unit = 1): string {
  const ms = Number(value) * MS_PER_UNIT[unit]!;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return String(value);
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** One cell as text. A missing value is ∅; a time is ISO 8601 UTC. */
export function cellText(type: DataType, value: unknown): string {
  if (value === null || value === undefined) return '∅';
  if (String(type).startsWith('Timestamp'))
    return isoTime(value as number | bigint, (type as DataType & { unit?: number }).unit);
  if (typeof value === 'number')
    return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(10)));
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return value;
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

export interface Decoded {
  table: Table;
  batches: number;
  fields: ArrowField[];
}

/** Read an Arrow IPC stream. Throws when the bytes are not one. */
export function decode(bytes: Uint8Array): Decoded {
  // The schema is read first: the reader lets go of it once the last batch is read.
  const reader = RecordBatchReader.from(bytes).open();
  const schema = reader.schema as Schema | undefined;
  if (!schema) throw new Error('the bytes hold no Arrow schema');
  const batches: RecordBatch[] = [...reader];
  const table = batches.length ? new Table(batches) : new Table(schema);
  return {
    table,
    batches: batches.length,
    fields: table.schema.fields.map((f) => ({
      name: f.name,
      type: typeName(f.type),
      nullable: f.nullable,
      nulls: table.getChild(f.name)?.nullCount ?? 0,
    })),
  };
}

/** The first row of the page that holds `row`, kept inside the table. */
export function pageStart(row: number, rows: number, size = PAGE_ROWS): number {
  if (rows <= 0 || !Number.isFinite(row)) return 0;
  const inside = Math.min(Math.max(0, Math.floor(row)), rows - 1);
  return Math.floor(inside / size) * size;
}

/** The rows of one page as text, in column order. Only these rows are read. */
export function pageRows(table: Table, start: number, size = PAGE_ROWS): string[][] {
  const end = Math.min(table.numRows, start + size);
  const columns = table.schema.fields.map((f) => ({
    type: f.type,
    vector: table.getChild(f.name)!,
  }));
  const out: string[][] = [];
  for (let i = Math.max(0, start); i < end; i++)
    out.push(columns.map((c) => cellText(c.type, c.vector.get(i))));
  return out;
}

/** The decoded tables, newest last. Held outside the page's state: they are large. */
const tables = new Map<string, { table: Table; bytes: number }>();

/** The table of a listed answer, or null once it has been let go to save memory. */
export const tableOf = (id: string): Table | null => tables.get(id)?.table ?? null;

function keep(id: string, table: Table, bytes: number, limit: number): void {
  tables.set(id, { table, bytes });
  let held = 0;
  for (const t of tables.values()) held += t.bytes;
  for (const [old, t] of tables) {
    if (held <= limit || old === id) break;
    tables.delete(old);
    held -= t.bytes;
  }
}

const SHOWN_HEADERS = ['x-uuv-number-matched', 'x-uuv-filter-mode'];
let captured = 0;

/**
 * A transport that reports each Arrow answer passing through it. Everything else passes
 * untouched; the client's own read of the answer is not disturbed.
 */
export function capturing(
  transport: Transport,
  report: (capture: Omit<ArrowCapture, 'step'>) => void,
  limit = KEEP_BYTES,
): Transport {
  return async (req) => {
    const url = new URL(req.url);
    const method = req.method;
    const res = await transport(req);
    if (!(res.headers.get('content-type') ?? '').startsWith(ARROW_TYPE)) return res;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const capture: Omit<ArrowCapture, 'step'> = {
      id: `a${++captured}`,
      time: new Date().toISOString(),
      method,
      path: url.pathname,
      query: url.search.slice(1),
      status: res.status,
      bytes: bytes.length,
      batches: 0,
      rows: 0,
      fields: [],
      headers: Object.fromEntries(
        SHOWN_HEADERS.flatMap((h) => {
          const v = res.headers.get(h);
          return v === null ? [] : [[h, v]];
        }),
      ),
      error: null,
    };
    try {
      const { table, batches, fields } = decode(bytes);
      Object.assign(capture, { batches, rows: table.numRows, fields });
      keep(capture.id, table, bytes.length, limit);
    } catch (e) {
      capture.error = e instanceof Error ? e.message : String(e);
    }
    try {
      report(capture);
    } catch {
      // Listening must never break the client's request.
    }
    return new Response(bytes as BodyInit, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
}

interface HttpLike {
  id: string;
  kind: string;
  method?: unknown;
  path?: unknown;
  query?: unknown;
  response?: unknown;
}

const isArrowEvent = (e: HttpLike) =>
  e.kind === 'http' &&
  (
    (e.response as { headers?: Record<string, string> } | undefined)?.headers?.['content-type'] ??
    ''
  ).startsWith(ARROW_TYPE);

/**
 * The listed answer that a traced request received. The trace and the page count Arrow
 * answers separately and in the same order, so the nth of one is the nth of the other;
 * the request line is compared as well, and no match is better than a wrong one.
 */
export function captureOf(
  event: HttpLike,
  events: HttpLike[],
  captures: ArrowCapture[],
): ArrowCapture | null {
  if (!isArrowEvent(event)) return null;
  const nth = events.filter(isArrowEvent).findIndex((e) => e.id === event.id);
  const c = captures[nth];
  if (!c || c.method !== event.method || c.path !== event.path) return null;
  return c.query === (event.query ?? '') ? c : null;
}

/** The request line of a listed answer, for a list entry. */
export function requestLine(c: Pick<ArrowCapture, 'method' | 'path' | 'query'>): string {
  const params = new URLSearchParams(c.query);
  const collection = /\/collections\/([^/]+)\//.exec(c.path)?.[1] ?? c.path;
  const window = params.get('datetime');
  return `${c.method} ${collection}${window ? ` · ${window.replace('/', ' to ')}` : ''}`;
}
