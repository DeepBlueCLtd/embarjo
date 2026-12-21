/**
 * The inspector: files as the service sees them, the registered models, and one message
 * in full. Everything is read through the service's read-only inspect routes or its
 * ordinary API, so the same views work against a service on a PC.
 */
import { useEffect, useRef } from 'react';
import type { ModelRegistryProperties } from '@embarjo/contracts';
import { listModels } from '@client/api/api';
import { listFolder, readText, roots, type Entry, type Root, type TextRead } from './backend';
import { ArrowView } from './Arrow';
import { captureOf } from './arrow';
import { AllChecks } from './Checks';
import { NetcdfView, SqliteView } from './Data';
import { StorageView } from './Storage';
import { openInspector, useTour, useVisible, type Inspector as Open } from './state';
import { clock, describe, tapOf, TAPS } from './trace';
import { useLoad } from './useLoad';

type FilesOpen = Extract<Open, { tab: 'files' }>;

function FileText({ open, text }: { open: FilesOpen; text: TextRead }) {
  // The preview reads no rows: quarantined lines are those the build worker reported.
  const report = useVisible().find((e) => e.source === 'worker' && e.kind === 'quarantine');
  const quarantined = (report?.first ?? []) as { file: string; line: number; reason: string }[];
  const bad = new Map(
    quarantined.filter((q) => q.file === open.file).map((q) => [q.line, q.reason]),
  );
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    target.current?.scrollIntoView({ block: 'center' });
  }, [open.file, open.line, text]);
  const lines = text.text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const name = /^(.+)_(\d+)\.csv$/i.exec(open.file ?? '');
  return (
    <>
      <p className="ve-meta">
        {text.size.toLocaleString('en-GB')} bytes · {lines.length.toLocaleString('en-GB')} lines
        {!text.eof && ' (first part)'}
        {name && ` · pack ${name[1]}, file ${Number(name[2])}`}
        <br />
        SHA-256 <code>{text.sha256}</code>
      </p>
      <div className="ve-text" data-testid="file-text">
        {lines.map((line, i) => {
          const reason = bad.get(i + 1);
          const here = open.line === i + 1;
          return (
            <div
              key={i}
              ref={here ? target : undefined}
              className={reason ? 've-bad' : here ? 've-here' : undefined}
            >
              {reason && (
                <b>
                  line {i + 1} is quarantined: {reason}
                </b>
              )}
              <i>{i + 1}</i>
              <span>{line.replace(/\r$/, '')}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

function Files({ open }: { open: FilesOpen }) {
  const host = useTour((s) => s.host);
  // A dataset's source root appears once it is imported: ask again as the tour moves on.
  const step = useTour((s) => s.step);
  const all = useLoad<Root[]>(host ? () => roots(host) : null, `roots:${step}:${!!host}`, 'roots');
  const root = open.root || all.value?.[0]?.id || '';
  const listing = useLoad<{ entries: Entry[] }>(
    host && root ? () => listFolder(host, root, open.path) : null,
    `list:${root}:${open.path}:${step}`,
    `${root}:${open.path}`,
  );
  const filePath = open.file ? (open.path ? `${open.path}/${open.file}` : open.file) : '';
  const kind = /\.sqlite$/i.test(open.file ?? '')
    ? 'sqlite'
    : /\.nc$/i.test(open.file ?? '')
      ? 'netcdf'
      : 'text';
  const text = useLoad<TextRead>(
    host && root && open.file && kind === 'text' ? () => readText(host, root, filePath) : null,
    `text:${root}:${filePath}`,
  );
  if (!host) return <p className="ve-empty">Files can be opened once the service has started.</p>;
  const go = (patch: Partial<FilesOpen>) =>
    openInspector({ ...open, root, line: null, sql: null, ...patch });
  const up = open.path.split('/').slice(0, -1).join('/');
  return (
    <>
      <div className="ve-crumbs">
        <select
          value={root}
          onChange={(e) => go({ root: e.target.value, path: '', file: null })}
          aria-label="Root"
        >
          {(all.value ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <code>/{open.path}</code>
        {open.path && (
          <button type="button" onClick={() => go({ path: up, file: null })}>
            Up
          </button>
        )}
      </div>
      {listing.error && <p className="ve-bad">{listing.error}</p>}
      <ul className="ve-entries">
        {(listing.value?.entries ?? []).map((e) => (
          <li key={e.name}>
            <button
              type="button"
              className={e.name === open.file ? 've-selected' : undefined}
              onClick={() =>
                e.kind === 'folder'
                  ? go({ path: open.path ? `${open.path}/${e.name}` : e.name, file: null })
                  : go({ file: e.name })
              }
            >
              {e.kind === 'folder' ? `${e.name}/` : e.name}
              {e.size !== null && <small>{e.size.toLocaleString('en-GB')} bytes</small>}
            </button>
          </li>
        ))}
      </ul>
      {text.error && (
        <p className="ve-bad">
          {open.file}: {text.error}
        </p>
      )}
      {text.value && <FileText open={open} text={text.value} />}
      {kind === 'sqlite' && (
        <SqliteView host={host} root={root} path={filePath} sql={open.sql ?? null} />
      )}
      {kind === 'netcdf' && <NetcdfView host={host} root={root} path={filePath} />}
    </>
  );
}

interface Stats {
  n: number;
  nan: number;
  min?: number;
  max?: number;
}
const stats = (s: Stats) =>
  s.min === undefined
    ? `${s.n} values`
    : `${s.min.toFixed(2)} to ${s.max!.toFixed(2)}, ${s.nan} empty`;

function Models({ name }: { name: string | null }) {
  const host = useTour((s) => s.host);
  const step = useTour((s) => s.step);
  const seen = useVisible();
  const models = useLoad<ModelRegistryProperties[]>(
    host ? listModels : null,
    `models:${!!host}:${step}`,
  );
  const model = models.value?.find((m) => m.name === name) ?? models.value?.[0];
  const source = useLoad<TextRead>(
    host && model ? () => readText(host, 'user', model.path) : null,
    `source:${model?.path}`,
  );
  if (!host) return <p className="ve-empty">Models can be opened once the service has started.</p>;
  if (models.error) return <p className="ve-bad">{models.error}</p>;
  if (!model) return <p className="ve-empty">Reading the model registry…</p>;
  const chunks = seen.filter((e) => e.kind === 'model-chunk' && e.model === model.name);
  return (
    <>
      <div className="ve-crumbs">
        {models.value!.map((m) => (
          <button
            key={m.name}
            type="button"
            className={m.name === model.name ? 've-selected' : undefined}
            onClick={() => openInspector({ tab: 'model', name: m.name })}
          >
            {m.name}
          </button>
        ))}
      </div>
      <p className="ve-meta">
        {model.name} {model.version} · {model.state} · runs once per{' '}
        {model.scope === 'pack' ? 'pack' : 'build, over all packs'}
        <br />
        in: {model.inputs.join(', ')} · out:{' '}
        {model.outputs.map((o) => `${o.name} (${o.unit || o.kind})`).join(', ')}
        {model.annotations.length > 0 && ` · annotations: ${model.annotations.join(', ')}`}
        <br />
        registered hash {model.hash_matches ? 'matches' : 'DOES NOT match'} the file ·{' '}
        <code>{model.path}</code>
      </p>
      {chunks.length > 0 && (
        <table className="ve-facts" data-testid="chunks">
          <thead>
            <tr>
              <th>Chunk</th>
              <th>In</th>
              <th>Out</th>
            </tr>
          </thead>
          <tbody>
            {chunks.map((e, i) => (
              <tr key={e.id}>
                <td>
                  {i + 1}: {(e.rows as number).toLocaleString('en-GB')} rows
                </td>
                <td>
                  {Object.entries(e.inputs as Record<string, Stats>).map(([k, s]) => (
                    <div key={k}>
                      {k}: {stats(s)}
                    </div>
                  ))}
                </td>
                <td>
                  {Object.entries(e.outputs as Record<string, Stats>).map(([k, s]) => (
                    <div key={k}>
                      {k}: {stats(s)}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {source.error && <p className="ve-bad">{source.error}</p>}
      {source.value && (
        <pre className="ve-source" data-testid="model-source">
          {source.value.text}
        </pre>
      )}
    </>
  );
}

const pretty = (text: unknown) => {
  if (typeof text !== 'string') return JSON.stringify(text, null, 2);
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

function Message({ id }: { id: string | null }) {
  const e = useTour((s) => s.events.find((x) => x.id === id));
  // An Arrow answer's bytes are not in the trace; the page kept and decoded them.
  const decoded = useTour((s) => (e ? captureOf(e, s.events, s.arrow) : null));
  if (!e) return <p className="ve-empty">Press a line in the message log to open it here.</p>;
  const { id: _id, step, seq, time, source, kind, ...rest } = e;
  const http = kind === 'http' ? (rest as unknown as HttpEvent) : null;
  return (
    <>
      <p className="ve-meta">
        {TAPS.find((t) => t.id === tapOf(e))!.label} · {clock(e)} UTC · step {step}
        {source !== 'client' && ` · trace event ${seq}`}
        <br />
        {describe(e)}
      </p>
      {http ? (
        <>
          <h5>Request</h5>
          <pre className="ve-source">
            {`${http.method} ${http.path}${http.query ? `?${http.query}` : ''}\n`}
            {Object.entries(http.request.headers).map(([k, v]) => `${k}: ${v}\n`)}
            {http.request.body ? `\n${pretty(http.request.body)}` : ''}
          </pre>
          <h5>
            Response {http.response.status} · {http.response.bytes.toLocaleString('en-GB')} bytes
          </h5>
          <pre className="ve-source">
            {Object.entries(http.response.headers).map(([k, v]) => `${k}: ${v}\n`)}
            {http.response.body
              ? `\n${pretty(http.response.body)}`
              : decoded
                ? '\n(Arrow: a binary table)'
                : '\n(binary or empty body: not shown)'}
          </pre>
          {decoded && (
            <p>
              <button
                type="button"
                className="ve-open"
                data-testid="open-arrow"
                onClick={() => openInspector({ tab: 'arrow', id: decoded.id })}
              >
                See its {decoded.rows.toLocaleString('en-GB')} rows as a table
              </button>
            </p>
          )}
        </>
      ) : (
        <pre className="ve-source">{pretty(rest)}</pre>
      )}
      <p className="ve-hint">{time}</p>
    </>
  );
}

interface HttpEvent {
  method: string;
  path: string;
  query: string;
  request: { headers: Record<string, string>; body: string | null };
  response: { status: number; bytes: number; headers: Record<string, string>; body: string | null };
}

const TABS = [
  ['files', 'Files'],
  ['model', 'Models'],
  ['storage', 'Browser'],
  ['arrow', 'Arrow'],
  ['message', 'Message'],
  ['checks', 'Checks'],
] as const;

export function InspectorPane() {
  const open = useTour((s) => s.inspector);
  const pick = (tab: (typeof TABS)[number][0]) =>
    openInspector(
      tab === 'files'
        ? { tab, root: '', path: '', file: null, line: null }
        : tab === 'model'
          ? { tab, name: null }
          : tab === 'message'
            ? { tab, id: null }
            : tab === 'storage'
              ? { tab, store: null }
              : tab === 'arrow'
                ? { tab, id: null }
                : { tab },
    );
  return (
    <section className="ve-inspector" aria-label="Inspector">
      <nav>
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={open.tab === id ? 've-selected' : undefined}
            onClick={() => pick(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="ve-inspect-body">
        {open.tab === 'files' && <Files open={open} />}
        {open.tab === 'model' && <Models name={open.name} />}
        {open.tab === 'storage' && <StorageView store={open.store} />}
        {open.tab === 'arrow' && <ArrowView id={open.id} row={open.row ?? 0} />}
        {open.tab === 'message' && <Message id={open.id} />}
        {open.tab === 'checks' && <AllChecks />}
      </div>
    </section>
  );
}
