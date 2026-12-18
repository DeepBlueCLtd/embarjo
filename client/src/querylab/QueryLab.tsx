/**
 * The query lab: five query-builder designs over one shared query, with its CQL2, JSON
 * and SQL renderings and live match count. Runs entirely in the browser on synthetic
 * rows; no backend. URL: ?ui=chips|groups|text|flow|facets&q=<example 1-5>.
 */
import { useMemo, useState } from 'react';
import type { EditorId, Group } from './model';
import {
  SAMPLES,
  countRules,
  evaluate,
  fits,
  problem,
  toCql2Json,
  toCql2Text,
  toSql,
} from './model';
import { ROWS } from './data';
import { Chips } from './editors/Chips';
import { Groups } from './editors/Groups';
import { TextQuery } from './editors/TextQuery';
import { FilterFlow } from './editors/FilterFlow';
import { Facets } from './editors/Facets';
import type { EditorProps } from './editors/types';

interface EditorInfo {
  id: EditorId;
  name: string;
  after: string;
  Component: (p: EditorProps) => React.ReactNode;
}

export const EDITORS: EditorInfo[] = [
  { id: 'chips', name: 'Chips', after: 'Kibana filter pills, embarjo today', Component: Chips },
  {
    id: 'groups',
    name: 'Rule groups',
    after: 'jQuery QueryBuilder, react-querybuilder',
    Component: Groups,
  },
  { id: 'text', name: 'Typed query', after: 'KQL, JQL, GeoServer ECQL', Component: TextQuery },
  { id: 'flow', name: 'Filter/flow', after: 'Young & Shneiderman 1993', Component: FilterFlow },
  { id: 'facets', name: 'Facets', after: 'Dynamic queries, Shneiderman 1994', Component: Facets },
];

type Out = 'cql2' | 'json' | 'sql';

export function QueryLab() {
  const params = new URLSearchParams(location.search);
  const [ui, setUi] = useState<EditorId>(
    EDITORS.some((e) => e.id === params.get('ui')) ? (params.get('ui') as EditorId) : 'chips',
  );
  const startSample = Math.min(SAMPLES.length, Math.max(1, Number(params.get('q')) || 3)) - 1;
  const [sample, setSample] = useState(startSample);
  const [root, setRoot] = useState<Group>(() => SAMPLES[startSample]!.make());
  const [out, setOut] = useState<Out>('cql2');
  const [copied, setCopied] = useState(false);

  const matches = useMemo(() => ROWS.filter((r) => evaluate(root, r) === true).length, [root]);
  const issue = problem(root);
  const editor = EDITORS.find((e) => e.id === ui)!;
  const Editor = editor.Component;
  const json = toCql2Json(root);
  const text =
    out === 'cql2'
      ? toCql2Text(root) || '(empty: every row matches)'
      : out === 'sql'
        ? toSql(root)
        : (JSON.stringify(json, null, 2) ?? 'null');
  const pct = (matches / ROWS.length) * 100;

  return (
    <div className="ql">
      <header className="ql-top">
        <div>
          <h1>Query lab</h1>
          <p className="ql-muted">Five ways to build the same query</p>
        </div>
        <span className="ql-badge">Synthetic data</span>
        <label className="ql-sample">
          <span className="ql-muted">Example</span>
          <select
            value={sample}
            onChange={(e) => {
              const i = Number(e.target.value);
              setSample(i);
              setRoot(SAMPLES[i]!.make());
            }}
          >
            {SAMPLES.map((s, i) => (
              <option key={s.title} value={i}>
                {i + 1}. {s.title}
              </option>
            ))}
            {sample === -1 && <option value={-1}>Edited</option>}
          </select>
        </label>
      </header>

      <nav className="ql-tabs" role="tablist" aria-label="Query builder design">
        {EDITORS.map((e, i) => {
          const f = fits(e.id, root);
          return (
            <button
              key={e.id}
              role="tab"
              type="button"
              aria-selected={ui === e.id}
              className={ui === e.id ? 'on' : ''}
              title={f.note ?? `${e.name} can show this query`}
              onClick={() => setUi(e.id)}
            >
              <span
                className={`ql-dot ${!f.ok ? 'no' : f.note ? 'warn' : 'ok'}`}
                aria-hidden="true"
              />
              <span className="ql-tabname">
                {i + 1}. {e.name}
              </span>
              <small>{e.after}</small>
            </button>
          );
        })}
      </nav>

      <main className="ql-main">
        <section className="ql-card ql-editor" aria-label={editor.name}>
          <Editor
            key={ui}
            root={root}
            rows={ROWS}
            onChange={(g) => {
              setRoot(g);
              setSample(-1);
            }}
          />
          {fits(ui, root).note && fits(ui, root).ok && (
            <p className="ql-note">{fits(ui, root).note}.</p>
          )}
        </section>

        <aside className="ql-card ql-result" aria-label="Result">
          <div className="ql-count">
            <b>{matches.toLocaleString('en-GB')}</b>
            <span className="ql-muted">
              of {ROWS.length.toLocaleString('en-GB')} rows · {countRules(root)}{' '}
              {countRules(root) === 1 ? 'rule' : 'rules'}
            </span>
          </div>
          <div className="ql-bar" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
          {issue && <p className="ql-warn">Incomplete rule: {issue.message}.</p>}
          <div className="ql-outtabs" role="tablist" aria-label="Rendering">
            {(['cql2', 'json', 'sql'] as const).map((o) => (
              <button
                key={o}
                type="button"
                role="tab"
                aria-selected={out === o}
                className={out === o ? 'on' : ''}
                onClick={() => setOut(o)}
              >
                {o === 'cql2' ? 'CQL2 text' : o === 'json' ? 'CQL2-JSON' : 'SQL'}
              </button>
            ))}
            <span className="ql-spacer" />
            <button
              type="button"
              className="ql-link"
              onClick={() => {
                void navigator.clipboard?.writeText(text).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                });
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="ql-out">{text}</pre>
        </aside>
      </main>
    </div>
  );
}
