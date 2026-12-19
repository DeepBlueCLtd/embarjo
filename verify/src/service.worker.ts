/**
 * Web Worker 1: the real service in a Pyodide interpreter. Requests from the page are
 * passed to the application; builds are handed to the build worker interpreter over a
 * MessageChannel, with the files they read; the build worker's blocking HTTP reads are
 * answered from here.
 */
import type { FromBuild, FromService, PlainRequest, ToBuild, ToService } from './protocol';
import { type PyCallable, type Pyodide, parent, startPython, versions, writeFiles } from './python';
import { answer } from './syncHttp';

const post = (m: FromService, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, transfer);
const log = (text: string) => post({ op: 'log', text: `[service] ${text}` });

let py: Pyodide;
let request: PyCallable;
let workerLine: PyCallable;
let workerDone: PyCallable;
let port: MessagePort | null = null;
/** Builds started while the build worker interpreter is being replaced. */
const waiting: ToBuild[] = [];

/** The host's half of the runner seam: start a build worker elsewhere with its files. */
function startWorker(id: number, spec: string, paths: PyCallable): void {
  const files: Record<string, Uint8Array> = {};
  for (const path of paths.toJs() as string[]) files[path] = py.FS.readFile(path);
  const folder = (JSON.parse(spec) as { folder?: string }).folder ?? null;
  const message: ToBuild = { t: 'run', id, spec, folder, files };
  if (port) port.postMessage(message);
  else waiting.push(message);
}

/** Stopping a worker means ending its interpreter; the page starts a fresh one. */
function stopWorker(_id: number): void {
  port?.close();
  port = null;
  post({ op: 'stop-worker' });
}

async function exchange(
  r: PlainRequest,
): Promise<{ status: number; headers: [string, string][]; body: Uint8Array }> {
  const url = new URL(r.url);
  const headers: [string, string][] = [
    ['host', url.host],
    ...r.headers.filter(([k]) => k !== 'host'),
  ];
  const out = (await request(
    r.method,
    url.pathname + url.search,
    headers,
    r.body ?? new Uint8Array(),
  )) as [number, [string, string][], Uint8Array];
  return { status: out[0], headers: out[1], body: out[2] };
}

function listen(p: MessagePort): void {
  port = p;
  p.onmessage = (e: MessageEvent<FromBuild>) => {
    const m = e.data;
    if (m.t === 'line') workerLine(m.id, m.line);
    else if (m.t === 'done') {
      writeFiles(py, m.files);
      workerDone(m.id);
    } else {
      void exchange({ method: 'GET', url: m.url, headers: [], body: null }).then(
        (r) => answer(m.buffer, r.status, r.body),
        (err: unknown) => answer(m.buffer, 500, new TextEncoder().encode(String(err))),
      );
    }
  };
  for (const message of waiting.splice(0)) p.postMessage(message);
}

async function boot(m: Extract<ToService, { op: 'boot' }>): Promise<void> {
  const started = performance.now();
  py = await startPython(m.base, m.pyodide, m.manifest, m.manifest.packages.service, log);
  const get = async (name: string) => {
    const res = await fetch(m.base + 'bundle/' + name);
    if (!res.ok) throw new Error(`${name} answered ${res.status}`);
    return res;
  };
  writeFiles(py, (await (await get(m.manifest.trips)).json()) as Record<string, string>);
  py.FS.mkdirTree('/data/user');
  for (const name of m.manifest.userFiles)
    py.FS.writeFile('/data/user/' + name, new Uint8Array(await (await get(name)).arrayBuffer()));
  Object.assign(self, { embarjoStartWorker: startWorker, embarjoStopWorker: stopWorker });
  // The only Python written for the browser: converting values at the boundary.
  py.runPython(`
import js
from pyodide.ffi import to_js
from embarjo_service.hosted import Host

host = Host(
    "/data/user",
    "${m.manifest.tripRoot}",
    js.embarjoStartWorker,
    js.embarjoStopWorker,
    hang_seconds=${m.hangSeconds},
)

async def request(method, target, headers, body):
    status, out_headers, out = await host.request(
        method, target, [tuple(h) for h in headers.to_py()], body.to_bytes()
    )
    return to_js([status, out_headers, out])

async def start():
    await host.start()
`);
  request = py.globals.get('request');
  const host = py.globals.get('host') as unknown as {
    worker_line: PyCallable;
    worker_done: PyCallable;
  };
  workerLine = host.worker_line;
  workerDone = host.worker_done;
  await (py.globals.get('start')() as Promise<void>);
  post({ op: 'ready', seconds: (performance.now() - started) / 1000 });
}

self.onmessage = (e: MessageEvent<ToService>) => {
  const m = e.data;
  if (m.op === 'boot') {
    boot(m).catch((err: unknown) => post({ op: 'failed', error: String(err) }));
  } else if (m.op === 'worker-port') {
    listen(e.ports[0]!);
  } else if (m.op === 'request') {
    exchange(m.request).then(
      (value) => post({ op: 'reply', id: m.id, value }, [value.body.buffer as ArrayBuffer]),
      (err: unknown) => post({ op: 'reply', id: m.id, error: String(err) }),
    );
  } else if (m.op === 'remove-file') {
    try {
      py.FS.unlink(m.path);
      post({ op: 'reply', id: m.id, value: parent(m.path) });
    } catch (err) {
      post({ op: 'reply', id: m.id, error: String(err) });
    }
  } else if (m.op === 'versions') {
    post({ op: 'reply', id: m.id, value: versions(py) });
  }
};
