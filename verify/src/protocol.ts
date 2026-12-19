/**
 * Messages between the page, the service interpreter (Web Worker 1) and the build worker
 * interpreter (Web Worker 2). Decision record 0008.
 */

/** What the bundle folder holds (written by build-bundle.ts). */
export interface Manifest {
  /** Python sources and resources by path under the code root. */
  code: string;
  /** Synthetic trip files by absolute path in the interpreter's file system. */
  trips: string;
  /** Folder the service is given as its trip folder. */
  tripRoot: string;
  /** Other files placed in the user data folder, by name (a synthetic NetCDF file). */
  userFiles: string[];
  /** Packages each interpreter loads, from tools/pyodide/lock.json. */
  packages: { service: string[]; worker: string[] };
  pyodideVersion: string;
}

export interface BootMessage {
  op: 'boot';
  /** URL of the folder holding bundle/, ending in a slash. */
  base: string;
  /** URL of the vendored Pyodide folder, ending in a slash. */
  pyodide: string;
  manifest: Manifest;
  hangSeconds: number;
}

/** One HTTP exchange, as plain data so that it crosses thread and process boundaries. */
export interface PlainRequest {
  method: string;
  /** Absolute URL; its host becomes the Host header, as in a browser. */
  url: string;
  headers: [string, string][];
  body: Uint8Array | null;
}
export interface PlainResponse {
  status: number;
  headers: [string, string][];
  body: Uint8Array;
}

/** Page to the service interpreter. */
export type ToService =
  | BootMessage
  | { op: 'request'; id: number; request: PlainRequest }
  | { op: 'worker-port' }
  | { op: 'remove-file'; id: number; path: string }
  | { op: 'versions'; id: number };

/** Service interpreter to the page. */
export type FromService =
  | { op: 'log'; text: string }
  | { op: 'ready'; seconds: number }
  | { op: 'failed'; error: string }
  | { op: 'reply'; id: number; value?: unknown; error?: string }
  /** The job layer stopped a build worker (cancel or a hung model): end that interpreter. */
  | { op: 'stop-worker' };

/** Between the two interpreters, over a MessageChannel. */
export type ToBuild = {
  t: 'run';
  id: number;
  spec: string;
  /** Folder to empty before the files are written (the trip folder). */
  folder: string | null;
  files: Record<string, Uint8Array>;
};
export type FromBuild =
  | { t: 'line'; id: number; line: string }
  | { t: 'done'; id: number; files: Record<string, Uint8Array> }
  /** A blocking HTTP read: the answer goes into the shared buffer (see syncHttp.ts). */
  | { t: 'http'; url: string; buffer: SharedArrayBuffer };
