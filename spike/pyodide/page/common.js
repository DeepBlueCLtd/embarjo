// SPIKE CODE shared by both workers: boot Pyodide, unpack our Python code, report sizes.
const NAME = self.name || 'worker';
export const say = (s) =>
  postMessage({ log: `  [${NAME} ${(performance.now() / 1000).toFixed(1)} s] ${s}` });

// fetch, but a failure names the address and the status.
export async function get(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`fetch ${url} failed: ${e.message}`, { cause: e });
  }
  if (!res.ok) throw new Error(`fetch ${url} answered ${res.status}`);
  return res;
}

export async function bootPyodide(indexURL, manifest, packages) {
  const t = performance.now();
  say(`loading Pyodide from ${indexURL}`);
  const { loadPyodide } = await import(indexURL + 'pyodide.mjs').catch((e) => {
    throw new Error(`import ${indexURL}pyodide.mjs failed: ${e.message}`, { cause: e });
  });
  const py = await loadPyodide({ indexURL });
  const tCore = performance.now() - t;
  say(`Pyodide core ready; loading ${packages.join(', ')}`);
  await py.loadPackage(packages, {
    messageCallback: (m) => say(m),
    errorCallback: (m) => say('ERROR ' + m),
  });
  say('packages ready');
  const tPkgs = performance.now() - t - tCore;
  const zip = await (await get('bundle/' + manifest.pyZip)).arrayBuffer();
  py.unpackArchive(zip, 'zip', { extractDir: '/lib/embarjo' });
  py.runPython("import sys; sys.path.insert(0, '/lib/embarjo')");
  for (const h of manifest.harness) {
    py.FS.writeFile('/lib/embarjo/' + h, await (await get(h)).text());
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
