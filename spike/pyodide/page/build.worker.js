// SPIKE CODE. Web Worker 2: the real build worker. Its climatology reads (urllib) become
// synchronous calls to Web Worker 1 over a SharedArrayBuffer.
import { bootPyodide, say, stats } from './common.js';

self.addEventListener('unhandledrejection', (e) =>
  say('unhandled: ' + (e.reason && e.reason.message)),
);
let py, W, port;

// Without isolation: JS Promise integration lets synchronous Python wait on a promise.
let nextId = 0;
const pending = new Map();
function asyncGet(target) {
  const id = ++nextId;
  say(`climatology read ${target.slice(0, 80)} (awaiting the service)`);
  return new Promise((resolve) => {
    pending.set(id, resolve);
    port.postMessage({ id, target });
  });
}

function syncGet(target) {
  if (!self.crossOriginIsolated) throw new Error('not cross-origin isolated: no SharedArrayBuffer');
  const sab = new SharedArrayBuffer(64 * 1024 * 1024);
  const head = new Int32Array(sab, 0, 2);
  port.postMessage({ target, sab });
  Atomics.wait(head, 0, 0);
  const n = head[0] - 1;
  const body = new TextDecoder().decode(new Uint8Array(sab, 8, n).slice());
  return [head[1], body];
}

async function boot({ indexURL, manifest }) {
  const b = await bootPyodide(indexURL, manifest, ['numpy', 'pandas']);
  py = b.py;
  self.spikeSyncGet = syncGet;
  self.spikeAsyncGet = asyncGet;
  py.runPython(`
import io, urllib.request, urllib.response
from js import spikeAsyncGet, spikeSyncGet, crossOriginIsolated
from pyodide.ffi import can_run_sync, run_sync
BRIDGE = []
ALLOW_JSPI = False  # it hung inside a build in Chrome; see the spike README
class _Bridge(urllib.request.BaseHandler):
    handler_order = 100
    def http_open(self, req):
        target = req.full_url.split("8743", 1)[1]
        # SharedArrayBuffer when isolated; JS Promise integration otherwise (in CI the
        # latter never resumed inside a build, although a shallow self-test does).
        if crossOriginIsolated or not can_run_sync() or not ALLOW_JSPI:
            BRIDGE.append("SharedArrayBuffer")
            status, body = spikeSyncGet(target).to_py()
        else:
            BRIDGE.append("JS Promise integration")
            status, body = run_sync(spikeAsyncGet(target)).to_py()
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "error", {}, io.BytesIO(body.encode()))
        r = urllib.response.addinfourl(io.BytesIO(body.encode()), {}, req.full_url, status)
        r.msg = "OK"
        return r
urllib.request.install_opener(urllib.request.build_opener(_Bridge))
`);
  W = py.pyimport('harness_worker');
  // Self-test: can synchronous Python wait on a promise that a timer resolves?
  self.spikeDelay = (ms) => new Promise((r) => setTimeout(() => r('timer ok'), ms));
  py.runPython(`
from pyodide.ffi import run_sync
from js import spikeDelay
def _selftest():
    return run_sync(spikeDelay(50))
`);
  const st = await Promise.race([
    py.globals.get('_selftest').callPromising(),
    new Promise((r) => setTimeout(() => r('self-test timed out'), 3000)),
  ]).catch((e) => 'self-test error ' + e.message);
  say('JS Promise integration self-test: ' + st);
  return { ...b, py: undefined };
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.op === 'port') {
    port = e.ports[0];
    return;
  }
  try {
    let value;
    if (m.op === 'boot') {
      boot(m).then(
        (v) => postMessage({ id: m.id, value: v }),
        (err) => postMessage({ id: m.id, error: String(err) }),
      );
      return;
    }
    if (m.op === 'build') {
      build(m).then(
        (v) => postMessage({ id: m.id, value: v }),
        (err) => postMessage({ id: m.id, error: String(err) }),
      );
      return;
    }
    if (m.op === 'stats') value = stats(py);
    postMessage({ id: m.id, value });
  } catch (err) {
    postMessage({ id: m.id, error: String((err && err.message) || err) });
  }
};

async function build(m) {
  for (const [p, data] of Object.entries(m.files)) {
    py.FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
    py.FS.writeFile(p, data);
  }
  py.FS.mkdirTree(m.spec.out.slice(0, m.spec.out.lastIndexOf('/')));
  const t = performance.now();
  // callPromising lets the build's synchronous Python wait on promises (run_sync).
  say(
    `build starting; callPromising is ${typeof W.run.callPromising}, JSPI ${'Suspending' in WebAssembly}`,
  );
  const lines = await W.run.callPromising(JSON.stringify(m.spec));
  say('build returned');
  const files = {};
  try {
    files[m.spec.out] = py.FS.readFile(m.spec.out);
  } catch {
    /* failed build: no file */
  }
  const bridge = [...new Set(py.globals.get('BRIDGE').toJs())];
  return { lines, files, ms: Math.round(performance.now() - t), bridge };
}
