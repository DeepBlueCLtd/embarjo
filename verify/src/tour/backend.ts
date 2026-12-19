/** Requests the tour itself makes: the trace and the inspect routes (contract §9). */
import { ORIGIN } from '@embarjo/contracts';
import type { VerifyHost } from '../host';

export class InspectError extends Error {
  constructor(
    readonly code: string,
    description: string,
  ) {
    super(description);
  }
}

export async function json<T>(
  host: VerifyHost,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await host.transport(
    new Request(ORIGIN + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const doc = (await res.json()) as T & { code?: string; description?: string };
  if (!res.ok) throw new InspectError(doc.code ?? 'HttpError', doc.description ?? `${res.status}`);
  return doc;
}

export interface Root {
  id: string;
  label: string;
  path: string;
}
export interface Entry {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  size: number | null;
}
export interface TextRead {
  size: number;
  sha256: string;
  offset: number;
  length: number;
  text: string;
  eof: boolean;
}

const q = (params: Record<string, string | number>) =>
  Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

export const roots = async (host: VerifyHost) =>
  (await json<{ roots: Root[] }>(host, 'GET', '/_inspect/files')).roots;
export const listFolder = (host: VerifyHost, root: string, path: string) =>
  json<{ path: string; entries: Entry[] }>(host, 'GET', `/_inspect/files?${q({ root, path })}`);
export const readText = (host: VerifyHost, root: string, path: string, offset = 0) =>
  json<TextRead>(host, 'GET', `/_inspect/file?${q({ root, path, offset, limit: 262144 })}`);

export interface SqlResult {
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
}
export const sql = (host: VerifyHost, root: string, path: string, statement: string, limit = 200) =>
  json<SqlResult>(host, 'POST', '/_inspect/sql', { root, path, sql: statement, limit });

export interface NetcdfVariable {
  name: string;
  dimensions: string[];
  shape: number[];
  dtype: string;
  attributes: Record<string, unknown>;
}
export interface NetcdfDoc {
  size: number;
  dimensions: Record<string, number>;
  variables: NetcdfVariable[];
  attributes: Record<string, unknown>;
  slice?: {
    variable: string;
    index: Record<string, number>;
    dimensions: string[];
    shape: number[];
    coordinates: Record<string, number[]>;
    values: (number | null)[][] | (number | null)[];
  };
}
export const netcdf = (
  host: VerifyHost,
  root: string,
  path: string,
  variable?: string,
  index: Record<string, number> = {},
) =>
  json<NetcdfDoc>(
    host,
    'GET',
    `/_inspect/netcdf?${q({ root, path })}` +
      (variable
        ? `&${q({
            variable,
            index: Object.entries(index)
              .map(([d, i]) => `${d}:${i}`)
              .join(','),
          })}`
        : ''),
  );
