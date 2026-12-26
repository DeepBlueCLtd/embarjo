/**
 * What the bench pages share: starting the service in the tab, sending a request to it
 * as plain data, the service's own trace line for a request, and the reply's status,
 * notes and raw text on the page.
 */
import { ORIGIN } from '@embarjo/contracts';
import { startHost, type VerifyHost } from '../host';
import { ensureIsolated } from '../isolation';

export const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
export const say = (text: string) => (el('state').textContent = text);

export interface Reply {
  path: string;
  status: number;
  headers: Record<string, string>;
  bytes: number;
  ms: number;
  text: string;
  /** The reply as JSON, or null when it is not JSON. */
  doc: unknown;
}

/** Start the service; null when the page is reloading to isolate itself, or cannot. */
export async function start(): Promise<VerifyHost | null> {
  if (!(await ensureIsolated(say))) return null;
  const began = performance.now();
  const host = await startHost({
    // The site keeps one copy of Pyodide for every preview (VITE_PYODIDE_URL).
    pyodide: (import.meta.env.VITE_PYODIDE_URL as string | undefined) ?? 'pyodide/',
    onLog: (text) => console.log(text),
  });
  say(
    `Ready in ${((performance.now() - began) / 1000).toFixed(1)} s. The service is answering ` +
      `(Pyodide ${host.manifest.pyodideVersion}).`,
  );
  return host;
}

/**
 * One request to the service. A path is written as a reader would type it. A body is
 * sent as JSON with the app's own Origin, as a browser sends a POST from the app's page;
 * `commandLine` leaves the Origin out, as the command-line tool does.
 */
export async function ask(
  host: VerifyHost,
  method: string,
  path: string,
  body?: unknown,
  commandLine = false,
): Promise<Reply> {
  const began = performance.now();
  const headers: [string, string][] = [];
  if (body !== undefined) headers.push(['content-type', 'application/json']);
  if (method !== 'GET' && !commandLine) headers.push(['origin', ORIGIN]);
  const out = await host.call({
    method,
    url: ORIGIN + encodeURI(path),
    headers,
    body: body === undefined ? null : new TextEncoder().encode(JSON.stringify(body)),
  });
  const text = new TextDecoder().decode(out.body);
  let doc: unknown = null;
  try {
    doc = JSON.parse(text);
  } catch {
    // Not JSON: the raw text is shown as it came.
  }
  return {
    path,
    status: out.status,
    headers: Object.fromEntries(out.headers),
    bytes: out.body.length,
    ms: performance.now() - began,
    text,
    doc,
  };
}

/** Reads the service's own record of the last request to a path (contract §9). */
export function tracer(host: VerifyHost): (path: string) => Promise<string> {
  interface Event {
    kind: string;
    seq: number;
    method?: string;
    path?: string;
    query?: string;
    response?: { status: number; bytes: number };
  }
  let since = 0;
  return async (path) => {
    const page = (await ask(host, 'GET', `/_trace?since=${since}&limit=500`)).doc as {
      events: Event[];
      next: number;
    } | null;
    if (!page?.events) return '';
    since = page.next;
    const route = path.split('?')[0];
    const e = page.events.filter((v) => v.kind === 'http' && v.path === route).pop();
    if (!e) return '';
    return `The service's own trace, event ${e.seq}: ${e.method} ${e.path}${
      e.query ? `?${decodeURIComponent(e.query)}` : ''
    } answered ${e.response?.status}, ${e.response?.bytes} bytes.`;
  };
}

export function note(kind: 'good' | 'bad' | 'see', text: string): void {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  el('notes').append(li);
}

/** Show a reply's status line and its raw text (cut short until asked for in full). */
export function showReply(reply: Reply): boolean {
  const ok = reply.status >= 200 && reply.status < 300;
  const status = el('status');
  status.className = ok ? 'ok' : 'refused';
  status.textContent = `${reply.status} ${ok ? 'OK' : 'refused'} · ${reply.bytes} bytes · ${reply.ms.toFixed(0)} ms`;
  status.dataset.status = String(reply.status);
  const raw = reply.doc === null ? reply.text : JSON.stringify(reply.doc, null, 2);
  const limit = 20_000;
  const show = (all: boolean) => {
    const cut = !all && raw.length > limit;
    el('raw').textContent = cut ? `${raw.slice(0, limit)}\n…` : raw;
    el('raw-all').hidden = !cut;
  };
  el('raw-all').onclick = () => show(true);
  show(false);
  el('notes').replaceChildren();
  el('summary').textContent = '';
  el('readout').textContent = '';
  return ok;
}

/** The refusal's code and words, as the summary. */
export function showRefusal(reply: Reply): void {
  const problem = reply.doc as { code?: string; description?: string } | null;
  el('summary').textContent = problem?.code
    ? `${problem.code}: ${problem.description ?? ''}`
    : 'The service refused the request.';
}
