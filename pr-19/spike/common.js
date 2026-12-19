// SPIKE CODE shared by both workers: boot Pyodide, unpack our Python code, report sizes.
export async function bootPyodide(indexURL, manifest, packages) {
  const t = performance.now();
  const { loadPyodide } = await import(indexURL + 'pyodide.mjs');
  const py = await loadPyodide({ indexURL });
  const tCore = performance.now() - t;
  await py.loadPackage(packages, { messageCallback: () => {} });
  const tPkgs = performance.now() - t - tCore;
  const zip = await (await fetch('bundle/' + manifest.pyZip)).arrayBuffer();
  py.unpackArchive(zip, 'zip', { extractDir: '/lib/embarjo' });
  py.runPython("import sys; sys.path.insert(0, '/lib/embarjo')");
  for (const h of manifest.harness) {
    py.FS.writeFile('/lib/embarjo/' + h, await (await fetch(h)).text());
  }
  return { py, coreMs: Math.round(tCore), packagesMs: Math.round(tPkgs) };
}

export function stats(py) {
  const res = performance.getEntriesByType('resource');
  const sum = (k) => res.reduce((a, r) => a + (r[k] || 0), 0);
  return {
    wasmHeapMB: Math.round(py._module.HEAP8.length / 1e6),
    resources: res.length,
    transferMB: +(sum('transferSize') / 1e6).toFixed(1),
    decodedMB: +(sum('decodedBodySize') / 1e6).toFixed(1),
    versions: JSON.parse(
      py.runPython(`
import json, importlib.metadata as m, sys
out = {"python": sys.version.split()[0]}
for n in ["fastapi","starlette","pydantic","numpy","pandas","pyarrow","xarray","netCDF4"]:
    try: out[n] = m.version(n)
    except Exception: pass
json.dumps(out)`),
    ),
  };
}
