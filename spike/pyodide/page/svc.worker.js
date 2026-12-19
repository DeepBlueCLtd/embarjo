// SPIKE CODE. Web Worker 1: the real FastAPI service, called through ASGI.
import { bootPyodide, get, say, stats } from './common.js';

self.addEventListener('unhandledrejection', (e) =>
  say('unhandled: ' + (e.reason && e.reason.message)),
);
let py, H, app, port;
const builds = new Map();
let nextKey = 0;

async function boot({ indexURL, manifest }) {
  const b = await bootPyodide(indexURL, manifest, [
    'fastapi',
    'pydantic',
    'numpy',
    'pandas',
    'pyarrow',
    'xarray',
    'netcdf4',
  ]);
  py = b.py;
  // The trip's CSV files go into this interpreter's file system.
  const trip = await (await get('bundle/' + manifest.tripZip)).arrayBuffer();
  py.FS.mkdirTree(manifest.tripFolder);
  py.unpackArchive(trip, 'zip', { extractDir: manifest.tripFolder });
  say(`trip unpacked: ${py.FS.readdir(manifest.tripFolder).length - 2} files`);
  H = py.pyimport('harness_service');
  const t = performance.now();
  app = H.make_app('/data/user', manifest.tripRoot);
  return { ...b, py: undefined, appMs: Math.round(performance.now() - t) };
}

async function request({ method, target, body, headers }) {
  const enc = body ? new TextEncoder().encode(body) : new Uint8Array();
  const r = await H.asgi(app, method, target, py.toPy(enc), py.toPy(headers || {}));
  const [status, , bytes] = r.toJs();
  const raw = bytes.toJs ? bytes.toJs() : bytes;
  r.destroy();
  const text = new TextDecoder().decode(raw);
  return { status, bytes: raw.length, body: raw.length < 2e6 ? text : '' };
}

// The runner seam: hand the spec and the files it names to Web Worker 2, take back the
// lines and the dataset file it wrote.
function runWorker(specPy) {
  const spec = JSON.parse(py.globals.get('__import__')('json').dumps(specPy));
  const files = {};
  const add = (p) => {
    files[p] = py.FS.readFile(p);
  };
  for (const name of py.FS.readdir(spec.folder))
    if (name.endsWith('.csv')) add(spec.folder + '/' + name);
  for (const m of spec.models) add(m.abs_path);
  const key = ++nextKey;
  say(`handing build ${key} to the build worker (${Object.keys(files).length} files)`);
  return new Promise((resolve, reject) => {
    builds.set(key, { resolve, reject, spec });
    postMessage({ op: 'build', key, spec, files });
  });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.op === 'port') {
    port = e.ports[0];
    // Synchronous HTTP from the build worker: answer through ASGI, reply into its buffer.
    port.onmessage = async (ev) => {
      const { id, target, sab } = ev.data;
      say(`answering the build worker: ${target.slice(0, 80)}`);
      const r = await request({ method: 'GET', target });
      say(`answered ${r.status}, ${r.bytes} bytes`);
      if (!sab) return port.postMessage({ id, status: r.status, body: r.body });
      const bytes = new TextEncoder().encode(r.body);
      const head = new Int32Array(sab, 0, 2);
      const room = sab.byteLength - 8;
      const n = Math.min(bytes.length, room);
      new Uint8Array(sab, 8, n).set(bytes.subarray(0, n));
      head[1] = r.status;
      Atomics.store(head, 0, n + 1);
      Atomics.notify(head, 0);
    };
    return;
  }
  if (m.op === 'built') {
    const b = builds.get(m.key);
    builds.delete(m.key);
    if (m.error) return b.reject(new Error(m.error));
    for (const [p, data] of Object.entries(m.value.files)) {
      py.FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
      py.FS.writeFile(p, data);
    }
    return b.resolve(py.toPy(JSON.parse(m.value.lines)));
  }
  try {
    let value;
    if (m.op === 'boot') value = await boot(m);
    else if (m.op === 'request') value = await request(m);
    else if (m.op === 'runJobs') {
      const t = performance.now();
      await H.run_jobs(app, runWorker);
      const r = await request({ method: 'GET', target: '/jobs' });
      const jobs = JSON.parse(r.body).jobs.map((j) => ({ status: j.status, message: j.message }));
      value = { ms: Math.round(performance.now() - t), jobs };
    } else if (m.op === 'netcdf') {
      const t = performance.now();
      value = JSON.parse(
        py.runPython(`
import json, numpy as np, xarray as xr
ds = xr.Dataset({"temp": (("month","lat","lon"), np.random.default_rng(1).random((12,90,180)).astype("f4"))})
ds.to_netcdf("/tmp/spike.nc", engine="netcdf4")
back = xr.open_dataset("/tmp/spike.nc", engine="netcdf4")
json.dumps({"vars": list(back.data_vars), "mean": round(float(back.temp.mean()), 3)})`),
      );
      value.ms = Math.round(performance.now() - t);
    } else if (m.op === 'stats') value = stats(py);
    else if (m.op === 'trace') value = JSON.parse(H.trace_json());
    postMessage({ id: m.id, value });
  } catch (err) {
    postMessage({ id: m.id, error: String((err && err.message) || err) });
  }
};
