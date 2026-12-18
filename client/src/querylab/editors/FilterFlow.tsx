/**
 * 4. Filter/flow, after Young and Shneiderman (1993): rows flow left to right through
 * filters. Filters in series are AND; parallel branches are OR; a NOT frame passes what
 * its contents stop. The pipe after each filter is drawn as thick as the rows left in it.
 */
import { useState } from 'react';
import type { Node } from '../model';
import {
  defaultRule,
  evaluate,
  findNode,
  insertBeside,
  label,
  removeNode,
  replaceNode,
  toggleNot,
} from '../model';
import { RuleEditor } from '../RuleEditor';
import type { EditorProps } from './types';

type Mask = boolean[];

export function FilterFlow({ root, onChange, rows }: EditorProps) {
  const [sel, setSel] = useState<string | null>(null);
  const total = rows.length;
  const all: Mask = rows.map(() => true);
  const selected = sel ? findNode(root, sel) : null;

  const pass = (n: Node, inMask: Mask): Mask =>
    rows.map((r, i) => inMask[i]! && evaluate(n, r) === true);
  const count = (m: Mask) => m.reduce((s, b) => s + (b ? 1 : 0), 0);
  const pipe = (m: Mask, key: string) => {
    const c = count(m);
    return (
      <span className="ql-pipe" key={key} title={`${c} rows`}>
        <span className="ql-water" style={{ height: `${2 + Math.round((c / total) * 10)}px` }} />
        <small>{c.toLocaleString('en-GB')}</small>
      </span>
    );
  };

  // Draws a node fed with `inMask`; returns the element and the rows it lets through.
  const draw = (n: Node, inMask: Mask, isRoot = false): [React.ReactNode, Mask] => {
    if (n.kind === 'rule') {
      const out = pass(n, inMask);
      const el = (
        <button
          type="button"
          key={n.id}
          className={`ql-fbox ${sel === n.id ? 'active' : ''}`}
          onClick={() => setSel(sel === n.id ? null : n.id)}
        >
          {label(n)}
        </button>
      );
      return [el, out];
    }
    let body: React.ReactNode;
    let inner: Mask;
    if (n.children.length === 0) {
      body = <span className="ql-muted ql-fempty">no filters</span>;
      inner = inMask;
    } else if (n.combinator === 'and') {
      const parts: React.ReactNode[] = [];
      let m = inMask;
      n.children.forEach((c, i) => {
        const [el, out] = draw(c, m);
        parts.push(el);
        if (i < n.children.length - 1) parts.push(pipe(out, `p${c.id}`));
        m = out;
      });
      body = <span className="ql-series">{parts}</span>;
      inner = m;
    } else {
      const lanes = n.children.map((c) => draw(c, inMask));
      inner = inMask.map((_, i) => lanes.some(([, out]) => out[i]));
      body = (
        <span className="ql-parallel">
          {lanes.map(([el], i) => (
            <span className="ql-lane" key={n.children[i]!.id}>
              {el}
            </span>
          ))}
        </span>
      );
    }
    const out = n.not ? pass(n, inMask) : inner;
    if (isRoot && !n.not) return [body, out];
    return [
      <span
        key={n.id}
        className={`ql-fgroup ${n.not ? 'neg' : ''} ${sel === n.id ? 'active' : ''}`}
      >
        <button
          type="button"
          className="ql-ftag"
          onClick={() => setSel(sel === n.id ? null : n.id)}
        >
          {n.not ? 'NOT' : n.combinator.toUpperCase()}
        </button>
        {body}
      </span>,
      out,
    ];
  };

  const [diagram, out] = draw(root, all, true);
  const target = selected ?? root;

  return (
    <div className="ql-flow">
      <div className="ql-flowscroll">
        <div className="ql-flowline">
          <span className="ql-end src">All rows</span>
          {pipe(all, 'in')}
          {diagram}
          {pipe(out, 'out')}
          <span className="ql-end sink">Matches</span>
        </div>
      </div>
      <div className="ql-popcard">
        {selected?.kind === 'rule' && (
          <RuleEditor rule={selected} onChange={(r) => onChange(replaceNode(root, r))} />
        )}
        {selected?.kind === 'group' && (
          <button
            type="button"
            onClick={() =>
              onChange(
                replaceNode(root, {
                  ...selected,
                  combinator: selected.combinator === 'and' ? 'or' : 'and',
                }),
              )
            }
          >
            Make {selected.combinator === 'and' ? 'parallel (OR)' : 'series (AND)'}
          </button>
        )}
        <span className="ql-muted">{selected ? '' : 'Tap a filter to edit it. Whole query:'}</span>
        <button
          type="button"
          onClick={() => onChange(insertBeside(root, target.id, 'and', defaultRule('depth')))}
        >
          + In series (AND)
        </button>
        <button
          type="button"
          onClick={() => onChange(insertBeside(root, target.id, 'or', defaultRule('sensor')))}
        >
          + In parallel (OR)
        </button>
        {selected && (
          <>
            <button type="button" onClick={() => onChange(toggleNot(root, selected.id))}>
              NOT
            </button>
            <button
              type="button"
              className="ql-danger"
              onClick={() => {
                onChange(removeNode(root, selected.id));
                setSel(null);
              }}
            >
              Remove
            </button>
          </>
        )}
      </div>
    </div>
  );
}
