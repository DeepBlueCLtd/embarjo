/**
 * Web Worker 2: the real build worker in its own Pyodide interpreter, so that the
 * process boundary of the PC is kept: the service can stop a build by ending this
 * interpreter, and a hung model freezes only this thread.
 */
import type { BootMessage, FromBuild, ToBuild } from './protocol';
import { type PyCallable, type Pyodide, parent, startPython, writeFiles } from './python';
import { blockingGet } from './syncHttp';

let port: MessagePort;
let run: PyCallable;
let py: Pyodide;
let ready: Promise<void>;
const send = (m: FromBuild, transfer: Transferable[] = []) => port.postMessage(m, transfer);

async function boot(m: BootMessage): Promise<void> {
  const log = (text: string) =>
    (self as unknown as Worker).postMessage({ op: 'log', text: `[build worker] ${text}` });
  py = await startPython(m.base, m.pyodide, m.manifest, m.manifest.packages.worker, log);
  Object.assign(self, { embarjoHttpGet: (url: string) => blockingGet(send, url) });
  py.runPython(`
import js
from embarjo_service import hosted_worker

hosted_worker.route_http(lambda url: tuple(js.embarjoHttpGet(url).to_py()))

def run(spec, emit):
    hosted_worker.run(spec, emit)
`);
  run = py.globals.get('run');
  (self as unknown as Worker).postMessage({ op: 'ready' });
}

async function build(m: ToBuild): Promise<void> {
  await ready;
  if (m.folder && py.FS.analyzePath(m.folder).exists)
    for (const name of py.FS.readdir(m.folder))
      if (name !== '.' && name !== '..') py.FS.unlink(`${m.folder}/${name}`);
  writeFiles(py, m.files);
  const out = (JSON.parse(m.spec) as { out: string | null }).out;
  if (out) py.FS.mkdirTree(parent(out));
  // Blocks this thread until the job's last line; each line is posted as it is written.
  run(m.spec, (line: string) => send({ t: 'line', id: m.id, line }));
  const files: Record<string, Uint8Array> = {};
  if (out && py.FS.analyzePath(out).exists) {
    files[out] = py.FS.readFile(out);
    py.FS.unlink(out);
  }
  send(
    { t: 'done', id: m.id, files },
    Object.values(files).map((f) => f.buffer as ArrayBuffer),
  );
}

self.onmessage = (e: MessageEvent<BootMessage>) => {
  port = e.ports[0]!;
  ready = boot(e.data);
  ready.catch((err: unknown) =>
    (self as unknown as Worker).postMessage({ op: 'failed', error: String(err) }),
  );
  port.onmessage = (ev: MessageEvent<ToBuild>) => {
    build(ev.data).catch((err: unknown) => {
      send({
        t: 'line',
        id: ev.data.id,
        line: JSON.stringify({ error: `build worker host: ${String(err)}` }),
      });
      send({ t: 'done', id: ev.data.id, files: {} });
    });
  };
};
