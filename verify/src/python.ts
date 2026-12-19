/** Starting one Pyodide interpreter with our code in it; shared by both Web Workers. */
import type { Manifest } from './protocol';

/** The few parts of Pyodide's API used here (it is loaded by URL, not as a package). */
export interface PyProxy {
  destroy(): void;
  toJs(options?: { create_proxies?: boolean }): unknown;
}
export type PyCallable = PyProxy & ((...args: unknown[]) => unknown);
export interface Pyodide {
  loadPackage(names: string[], options?: { messageCallback?: (m: string) => void }): Promise<void>;
  runPython(code: string): unknown;
  globals: { get(name: string): PyCallable };
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: Uint8Array | string): void;
    readFile(path: string): Uint8Array;
    readdir(path: string): string[];
    unlink(path: string): void;
    analyzePath(path: string): { exists: boolean };
  };
  version: string;
}

export const CODE_ROOT = '/lib/embarjo';

export function parent(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export function writeFiles(py: Pyodide, files: Record<string, Uint8Array | string>): void {
  for (const [path, data] of Object.entries(files)) {
    py.FS.mkdirTree(parent(path));
    py.FS.writeFile(path, data);
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Load Pyodide from the vendored copy beside the page (never a CDN), the packages this
 * interpreter needs, and our Python sources.
 */
export async function startPython(
  base: string,
  indexURL: string,
  manifest: Manifest,
  packages: string[],
  log: (text: string) => void,
): Promise<Pyodide> {
  const mod = (await import(/* @vite-ignore */ indexURL + 'pyodide.mjs')) as {
    loadPyodide(options: { indexURL: string }): Promise<Pyodide>;
  };
  const py = await mod.loadPyodide({ indexURL });
  log(`Pyodide ${py.version} started; loading ${packages.join(', ')}`);
  await py.loadPackage(packages, { messageCallback: () => undefined });
  const code = await getJson<Record<string, string>>(base + 'bundle/' + manifest.code);
  writeFiles(
    py,
    Object.fromEntries(Object.entries(code).map(([path, text]) => [`${CODE_ROOT}/${path}`, text])),
  );
  py.runPython(
    `import os, sys\nsys.path.insert(0, "${CODE_ROOT}")\nos.environ["EMBARJO_RESOURCES"] = "${CODE_ROOT}"`,
  );
  return py;
}

/** Versions of the interpreter and the libraries that differ from the PC's locked ones. */
export function versions(py: Pyodide): Record<string, string> {
  return JSON.parse(
    py.runPython(`
import json, sys, importlib.metadata as md
out = {"python": sys.version.split()[0]}
for name in ["fastapi", "starlette", "pydantic", "numpy", "pandas", "pyarrow", "xarray", "netCDF4"]:
    try:
        out[name] = md.version(name)
    except md.PackageNotFoundError:
        pass
json.dumps(out)`) as string,
  ) as Record<string, string>;
}
