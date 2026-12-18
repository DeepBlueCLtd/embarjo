/**
 * 1. Filter chips, after Kibana's filter pills and embarjo's own Filter Builder (FR-32):
 * a line of chips, one per condition, edited in a small card. A nested group is a chip
 * of its own that opens to show its chips, one level at a time.
 */
import { Fragment, useState } from 'react';
import type { Group, Node } from '../model';
import {
  defaultRule,
  field,
  findNode,
  group,
  label,
  mapNode,
  removeNode,
  replaceNode,
} from '../model';
import { opLabel } from '../../shell/filterQuery';
import { RuleEditor } from '../RuleEditor';
import type { EditorProps } from './types';

export function Chips({ root, onChange }: EditorProps) {
  const [path, setPath] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const groups = [
    root,
    ...path.map((id) => findNode(root, id)).filter((n): n is Group => n?.kind === 'group'),
  ];
  const g = groups.at(-1)!;
  const setG = (next: Group) => onChange(next.id === root.id ? next : replaceNode(root, next));
  const editingNode = editing ? findNode(g, editing) : null;

  const add = (n: Node) => {
    onChange(
      mapNode(root, g.id, (x) => (x.kind === 'group' ? { ...x, children: [...x.children, n] } : x)),
    );
    if (n.kind === 'rule') setEditing(n.id);
    else setPath([...groups.slice(1).map((x) => x.id), n.id]);
  };

  return (
    <div className="ql-chips">
      {groups.length > 1 && (
        <nav className="ql-crumbs" aria-label="Group">
          {groups.map((x, i) => (
            <Fragment key={x.id}>
              {i > 0 && <span className="ql-muted">›</span>}
              <button
                type="button"
                className="ql-link"
                aria-current={i === groups.length - 1}
                onClick={() => {
                  setPath(groups.slice(1, i + 1).map((y) => y.id));
                  setEditing(null);
                }}
              >
                {i === 0 ? 'Whole query' : `Group ${i}`}
              </button>
            </Fragment>
          ))}
        </nav>
      )}
      <div className="ql-chiprow">
        <button
          type="button"
          className={`ql-not ${g.not ? 'on' : ''}`}
          aria-pressed={g.not}
          title="Negate this group"
          onClick={() => setG({ ...g, not: !g.not })}
        >
          NOT
        </button>
        {g.not && <span className="ql-paren">(</span>}
        {g.children.map((c, i) => (
          <Fragment key={c.id}>
            {i > 0 && (
              <button
                type="button"
                className={`ql-join ${g.combinator}`}
                title="Switch AND / OR for this group"
                onClick={() => setG({ ...g, combinator: g.combinator === 'and' ? 'or' : 'and' })}
              >
                {g.combinator.toUpperCase()}
              </button>
            )}
            <Chip
              node={c}
              active={editing === c.id}
              onOpen={() =>
                c.kind === 'rule'
                  ? setEditing(editing === c.id ? null : c.id)
                  : (setPath([...groups.slice(1).map((x) => x.id), c.id]), setEditing(null))
              }
              onRemove={() => {
                onChange(removeNode(root, c.id));
                if (editing === c.id) setEditing(null);
              }}
            />
          </Fragment>
        ))}
        {g.not && <span className="ql-paren">)</span>}
        <button type="button" className="ql-add" onClick={() => add(defaultRule('depth'))}>
          + Filter
        </button>
        <button
          type="button"
          className="ql-add"
          onClick={() => add(group(g.combinator === 'and' ? 'or' : 'and', []))}
        >
          + Group
        </button>
      </div>
      {editingNode?.kind === 'rule' && (
        <div className="ql-popcard">
          <RuleEditor
            rule={editingNode}
            autoFocus
            onChange={(r) => onChange(replaceNode(root, r))}
          />
          <button type="button" className="ql-primary" onClick={() => setEditing(null)}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}

function RuleText({ node: n }: { node: Node }) {
  // A group inside a group chip stays folded; it opens one level at a time.
  if (n.kind === 'group')
    return (
      <span className="ql-fold" title={label(n)}>
        {n.not ? 'NOT ' : ''}(…{n.children.length})
      </span>
    );
  return (
    <>
      <b>{field(n.parameter)?.title}</b> <span className="ql-op">{opLabel(n.op)}</span>
      {n.op === 'between' ? ` ${n.value}…${n.value2}` : n.op === 'isNull' ? '' : ` ${n.value}`}
    </>
  );
}

function Chip(props: { node: Node; active: boolean; onOpen: () => void; onRemove: () => void }) {
  const { node: n } = props;
  // A group reads as its own bracketed mini-row: ( a AND b ), with NOT in front if negated.
  const body =
    n.kind === 'rule' ? (
      <RuleText node={n} />
    ) : (
      <>
        {n.not && <span className="ql-minjoin not">NOT</span>}
        <span className="ql-brk">(</span>
        {n.children.length === 0 && <span className="ql-muted">empty</span>}
        {n.children.map((c, i) => (
          <Fragment key={c.id}>
            {i > 0 && (
              <span className={`ql-minjoin ${n.combinator}`}>{n.combinator.toUpperCase()}</span>
            )}
            <RuleText node={c} />
          </Fragment>
        ))}
        <span className="ql-brk">)</span>
        <span className="ql-edit" aria-hidden="true">
          ✎
        </span>
      </>
    );
  return (
    <span className={`ql-chip ${n.kind} ${props.active ? 'active' : ''}`}>
      <button
        type="button"
        className="ql-chipbody"
        onClick={props.onOpen}
        title={n.kind === 'group' ? `Edit group: ${label(n)}` : label(n)}
        aria-label={n.kind === 'group' ? `Edit group ${label(n)}` : undefined}
      >
        {body}
      </button>
      <button type="button" className="ql-x" aria-label="Remove" onClick={props.onRemove}>
        ×
      </button>
    </span>
  );
}
