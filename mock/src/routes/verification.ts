/**
 * The verification extension (FR-58, contract §9): the trace events and the read-only
 * inspect routes, over the mock's own files. The mock holds trip files and the mapping
 * file as text, and no SQLite or NetCDF file, so the SQL and NetCDF routes can only say
 * that a file is missing or of the wrong type, exactly as the service would for those files.
 */
import type { MockCore } from '../core';
import type { Router } from '../http';
import { HttpError, json, readJson } from '../http';
import { MAX_WAIT, PAGE } from '../trace';
import { ROOT } from '../vfs';

const FILE_LIMIT = 1_048_576;
const FILE_DEFAULT = 65_536;
const SQL_LIMIT = 1000;
const MAPPING = 'mapping.csv';

interface Entry {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  size: number | null;
}
type Found = { kind: 'folder'; entries: Entry[] } | { kind: 'file'; text: string };

const utf8 = (text: string) => new TextEncoder().encode(text);
const bad = (description: string, code = 'InvalidParameter') =>
  new HttpError(400, code, description);

function roots(core: MockCore): { id: string; label: string; path: string }[] {
  return [
    { id: 'user', label: 'User data folder', path: '/user' },
    { id: 'trips-1', label: 'Trip folder', path: ROOT },
    ...Object.values(core.state.datasets)
      .filter((d) => d.source_folder)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((d) => ({
        id: `dataset-${d.id}`,
        label: `Source files of ${d.label}`,
        path: d.source_folder,
      })),
  ];
}

/** The file or folder at `path` inside `root`; never anything outside it. */
function locate(core: MockCore, root: string | null, path: string | null): Found {
  const base = roots(core).find((r) => r.id === root);
  if (!base) throw new HttpError(404, 'NoSuchRoot', `no inspect root ${root}`);
  const parts: string[] = [];
  for (const part of (path ?? '').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw bad(`${path} is outside the root ${root}`, 'OutsideRoot');
      parts.pop();
    } else parts.push(part);
  }
  if ((path ?? '').startsWith('/')) throw bad(`${path} is outside the root ${root}`, 'OutsideRoot');
  const rel = parts.join('/');
  const missing = new HttpError(404, 'NoSuchFile', `no file ${path} in ${root}`);
  if (base.id === 'user') {
    const text = core.state.mapping.text;
    if (rel === '')
      return {
        kind: 'folder',
        entries: [{ name: MAPPING, path: MAPPING, kind: 'file', size: utf8(text).length }],
      };
    if (rel === MAPPING) return { kind: 'file', text };
    throw missing;
  }
  const full = rel ? `${base.path}/${rel}` : base.path;
  const folder = parts.slice(0, -1).join('/');
  const parent = folder ? `${base.path}/${folder}` : base.path;
  if (rel && core.vfs.isTripFolder(parent)) {
    const file = core.vfs.files(parent).find((f) => f.name === parts.at(-1));
    if (!file) throw missing;
    return { kind: 'file', text: file.text };
  }
  if (!core.vfs.exists(full)) throw missing;
  const entries = core.vfs.list(full).map((e) => ({
    name: e.name,
    path: rel ? `${rel}/${e.name}` : e.name,
    kind: e.kind,
    size:
      e.kind === 'file'
        ? utf8(core.vfs.files(full).find((f) => f.name === e.name)!.text).length
        : null,
  }));
  entries.sort(
    (a, b) =>
      Number(a.kind !== 'folder') - Number(b.kind !== 'folder') ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { kind: 'folder', entries };
}

function fileText(core: MockCore, root: string | null, path: string | null): string {
  const found = locate(core, root, path);
  if (found.kind !== 'file') throw bad(`${path} is a folder`, 'NotAFile');
  return found.text;
}

function int(url: URL, name: string, fallback: number, low: number, high: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^-?\d+$/.test(raw)) throw bad(`${name} must be a whole number`);
  const value = Number(raw);
  if (value < low || value > high) throw bad(`${name} must be between ${low} and ${high}`);
  return value;
}

/** Bytes `offset`..`offset+limit` of the text as whole characters, as the service gives them. */
export async function readText(text: string, offset: number, limit: number) {
  const all = utf8(text);
  let raw = all.subarray(offset, offset + limit);
  let start = 0;
  while (offset && start < raw.length && start < 3 && (raw[start]! & 0xc0) === 0x80) start++;
  let decoded: string | null = null;
  for (let trim = 0; trim < 4 && decoded === null; trim++) {
    const piece = raw.subarray(start, raw.length - trim);
    try {
      decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(piece);
      raw = piece;
    } catch {
      /* cut inside a character: try one byte less */
    }
  }
  if (decoded === null || decoded.includes('\0'))
    throw bad('the file is not a text file', 'NotText');
  const digest = await crypto.subtle.digest('SHA-256', all);
  return {
    size: all.length,
    sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
    offset: offset + start,
    length: raw.length,
    text: decoded,
    eof: offset + start + raw.length >= all.length,
  };
}

export function registerVerification(r: Router, core: MockCore): void {
  r.add('GET', '/_trace', async (_req, _p, url) => {
    const since = int(url, 'since', 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = int(url, 'limit', PAGE, 1, PAGE);
    const wait = Number(url.searchParams.get('wait') ?? '0');
    if (Number.isNaN(wait)) throw bad('wait must be a number of seconds');
    if (wait < 0 || wait > MAX_WAIT) throw bad(`wait must be between 0 and ${MAX_WAIT}`);
    return json(await core.trace.read(since, wait, limit));
  });

  r.add('GET', '/_inspect/files', (_req, _p, url) => {
    const root = url.searchParams.get('root');
    if (root === null) return json({ roots: roots(core) });
    const path = url.searchParams.get('path') ?? '';
    const found = locate(core, root, path);
    if (found.kind !== 'folder') throw bad(`${path} is a file`, 'NotAFolder');
    const clean = path.split('/').filter((p) => p && p !== '.');
    return json({ root, path: clean.join('/'), entries: found.entries });
  });

  r.add('GET', '/_inspect/file', async (_req, _p, url) => {
    const root = url.searchParams.get('root');
    const path = url.searchParams.get('path');
    const text = fileText(core, root, path);
    const offset = int(url, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = int(url, 'limit', FILE_DEFAULT, 1, FILE_LIMIT);
    return json({ root, path, ...(await readText(text, offset, limit)) });
  });

  r.add('POST', '/_inspect/sql', async (req) => {
    const body = await readJson<{ root?: string; path?: string; sql?: unknown; limit?: unknown }>(
      req,
    );
    if (typeof body !== 'object' || body === null || typeof body.sql !== 'string')
      throw bad('the body needs root, path and sql');
    const limit = body.limit ?? SQL_LIMIT;
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > SQL_LIMIT)
      throw bad(`limit must be between 1 and ${SQL_LIMIT}`);
    fileText(core, body.root ?? null, body.path ?? null);
    throw bad(`${body.path} is not an SQLite database`, 'NotSqlite');
  });

  r.add('GET', '/_inspect/netcdf', (_req, _p, url) => {
    const path = url.searchParams.get('path');
    fileText(core, url.searchParams.get('root'), path);
    throw bad(`${path} is not a NetCDF file`, 'NotNetcdf');
  });
}
