/**
 * The backend check page: start the two interpreters, show the library versions, import
 * the synthetic trip and follow the trace. The tour and inspectors build on the same host.
 */
import { ORIGIN } from '@embarjo/contracts';
import { startHost, type VerifyHost } from './host';
import { ensureIsolated } from './isolation';
import type { PlainRequest } from './protocol';

const el = (id: string) => document.getElementById(id)!;
const say = (text: string) => (el('state').textContent = text);

interface TraceEvent {
  seq: number;
  time: string;
  source: string;
  kind: string;
  [key: string]: unknown;
}

function describe(e: TraceEvent): string {
  const { seq, time, source, kind, ...rest } = e;
  let text: string;
  if (kind === 'http') {
    const r = rest.response as { status: number; bytes: number };
    text = `${rest.method as string} ${rest.path as string} → ${r.status}, ${r.bytes} bytes, ${rest.ms as number} ms`;
  } else if (kind === 'job') {
    text = `${rest.job as string} ${rest.status as string} ${rest.progress as number}% ${rest.message as string}`;
  } else {
    text = JSON.stringify(rest).slice(0, 300);
  }
  return `${String(seq).padStart(4)} ${time.slice(11, 23)} ${source}/${kind}  ${text}`;
}

async function json<T>(host: VerifyHost, method: string, path: string, body?: unknown): Promise<T> {
  const res = await host.transport(
    new Request(ORIGIN + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return (await res.json()) as T;
}

/** Follow the trace for as long as the page lives: each read waits for the next event. */
async function follow(host: VerifyHost): Promise<void> {
  let since = 0;
  for (;;) {
    const page = await json<{ events: TraceEvent[]; next: number }>(
      host,
      'GET',
      `/_trace?since=${since}&wait=20`,
    );
    since = page.next;
    const box = el('trace');
    for (const e of page.events) {
      const line = document.createElement('div');
      line.className = e.source;
      line.textContent = describe(e);
      box.append(line);
    }
    if (page.events.length) box.scrollTop = box.scrollHeight;
  }
}

/** Requests as plain data with base64 bodies, for a test runner outside the page. */
function bridge(host: VerifyHost) {
  const encode = (bytes: Uint8Array) => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  return {
    host,
    async call(r: Omit<PlainRequest, 'body'> & { body: string | null }) {
      const body = r.body === null ? null : Uint8Array.from(atob(r.body), (c) => c.charCodeAt(0));
      const out = await host.call({ ...r, body });
      return { status: out.status, headers: out.headers, body: encode(out.body) };
    },
  };
}

async function main(): Promise<void> {
  if (!(await ensureIsolated(say))) return;
  const started = performance.now();
  const params = new URLSearchParams(location.search);
  const host = await startHost({
    // The site keeps one copy of Pyodide for every preview (VITE_PYODIDE_URL).
    pyodide: (import.meta.env.VITE_PYODIDE_URL as string | undefined) ?? 'pyodide/',
    hangSeconds: Number(params.get('hang') ?? 120),
    onLog: (text) => console.log(text),
  });
  Object.assign(window, { embarjoVerify: bridge(host) });
  say(`Ready in ${((performance.now() - started) / 1000).toFixed(1)} s. The service is answering.`);
  const versions = await host.versions();
  el('versions').innerHTML =
    '<tr><th>Library</th><th>In this tab (Pyodide ' +
    host.manifest.pyodideVersion +
    ')</th></tr>' +
    Object.entries(versions)
      .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
      .join('');
  void follow(host);

  const importButton = el('import') as HTMLButtonElement;
  const filesButton = el('files') as HTMLButtonElement;
  importButton.disabled = filesButton.disabled = false;
  importButton.onclick = async () => {
    importButton.disabled = true;
    const listing = await json<{ entries: { path: string; kind: string }[] }>(
      host,
      'POST',
      '/processes/fs-list/execution',
      { inputs: { path: `${host.manifest.tripRoot}/demo-trips` } },
    );
    const folder = listing.entries[0]!.path;
    const t0 = performance.now();
    const job = await json<{ jobID: string }>(host, 'POST', '/processes/trip-import/execution', {
      inputs: { folder, label: 'Synthetic trip', on_existing: 'rebuild' },
    });
    for (;;) {
      const state = await json<{ status: string; progress: number; message: string }>(
        host,
        'GET',
        `/jobs/${job.jobID}`,
      );
      say(`Import: ${state.status}, ${state.progress}%, ${state.message}`);
      if (!['accepted', 'queued', 'running'].includes(state.status)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    say(`${el('state').textContent} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
    importButton.disabled = false;
  };
  const netcdf = host.manifest.userFiles.find((name) => name.endsWith('.nc'));
  const netcdfButton = el('netcdf') as HTMLButtonElement;
  netcdfButton.hidden = !netcdf;
  netcdfButton.disabled = false;
  netcdfButton.onclick = async () => {
    const doc = await json<{
      dimensions: Record<string, number>;
      slice: { values: (number | null)[][] };
    }>(host, 'GET', `/_inspect/netcdf?root=user&path=${netcdf}&variable=temperature&index=time:0`);
    const cells = doc.slice.values.flat().filter((v): v is number => v !== null);
    say(
      `${netcdf}: ${Object.entries(doc.dimensions)
        .map(([k, n]) => `${k} ${n}`)
        .join(
          ', ',
        )}; January temperature ${Math.min(...cells).toFixed(1)} to ${Math.max(...cells).toFixed(1)} °C (synthetic)`,
    );
  };
  filesButton.onclick = async () => {
    const listing = await json<{ entries: { name: string; kind: string; size: number | null }[] }>(
      host,
      'GET',
      '/_inspect/files?root=user',
    );
    say(
      'User data folder: ' +
        listing.entries.map((e) => e.name + (e.kind === 'folder' ? '/' : '')).join(', '),
    );
  };
}

main().catch((err: unknown) => say(`Failed: ${String(err)}`));
