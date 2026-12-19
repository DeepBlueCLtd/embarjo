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
