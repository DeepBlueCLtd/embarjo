// SPIKE CODE. Web Worker 2: the real build worker. Its climatology reads (urllib) become
// synchronous calls to Web Worker 1 over a SharedArrayBuffer.
import { bootPyodide, get, say, stats } from './common.js';

self.addEventListener('unhandledrejection', (e) =>
  say('unhandled: ' + (e.reason && e.reason.message)),
);
let py, W, port;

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
  py.runPython(`
import io, urllib.request, urllib.response
from js import spikeSyncGet
class _Bridge(urllib.request.BaseHandler):
    handler_order = 100
    def http_open(self, req):
        target = req.full_url.split("8743", 1)[1]
        status, body = spikeSyncGet(target).to_py()
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "error", {}, io.BytesIO(body.encode()))
        r = urllib.response.addinfourl(io.BytesIO(body.encode()), {}, req.full_url, status)
        r.msg = "OK"
        return r
urllib.request.install_opener(urllib.request.build_opener(_Bridge))
`);
  W = py.pyimport('harness_worker');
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
      for (const [p, data] of Object.entries(m.files)) {
        py.FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
        py.FS.writeFile(p, data);
      }
      py.FS.mkdirTree(m.spec.out.slice(0, m.spec.out.lastIndexOf('/')));
      const t = performance.now();
      const lines = W.run(JSON.stringify(m.spec));
      const files = {};
      const out = m.spec.out;
      try {
        files[out] = py.FS.readFile(out);
      } catch {
        /* failed build: no file */
      }
      value = { lines, files, ms: Math.round(performance.now() - t) };
    } else if (m.op === 'stats') value = stats(py);
    postMessage({ id: m.id, value });
  } catch (err) {
    postMessage({ id: m.id, error: String((err && err.message) || err) });
  }
};
