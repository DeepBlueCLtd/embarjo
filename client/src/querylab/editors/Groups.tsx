/**
 * 2. Nested rule groups, after jQuery QueryBuilder, react-querybuilder and Apple's smart
 * playlists: every group is a box with its own AND/OR and its rules inside.
 */
import type { Group, Node } from '../model';
import { defaultRule, group } from '../model';
import { RuleEditor } from '../RuleEditor';
import type { EditorProps } from './types';

export function Groups({ root, onChange }: EditorProps) {
  return (
    <div className="ql-groups">
      <GroupBox g={root} level={0} onChange={(g) => onChange(g as Group)} />
    </div>
  );
}

function GroupBox(props: { g: Group; level: number; onChange: (n: Node | null) => void }) {
  const { g, level, onChange } = props;
  const setChild = (i: number, n: Node | null) => {
    const children = [...g.children];
    if (n) children[i] = n;
    else children.splice(i, 1);
    onChange({ ...g, children });
  };
  return (
    <div className={`ql-gbox lvl${level % 4}`}>
      <div className="ql-ghead">
        <button
          type="button"
          className={`ql-not ${g.not ? 'on' : ''}`}
          aria-pressed={g.not}
          onClick={() => onChange({ ...g, not: !g.not })}
        >
          NOT
        </button>
        <span className="ql-seg" role="group" aria-label="Combine with">
          {(['and', 'or'] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={g.combinator === c ? 'on' : ''}
              aria-pressed={g.combinator === c}
              onClick={() => onChange({ ...g, combinator: c })}
            >
              {c.toUpperCase()}
            </button>
          ))}
        </span>
        <span className="ql-muted ql-ghint">{g.combinator === 'and' ? 'all of' : 'any of'}</span>
        <span className="ql-spacer" />
        <button
          type="button"
          onClick={() => onChange({ ...g, children: [...g.children, defaultRule('depth')] })}
        >
          + Rule
        </button>
        <button
          type="button"
          onClick={() =>
            onChange({
              ...g,
              children: [
                ...g.children,
                group(g.combinator === 'and' ? 'or' : 'and', [defaultRule('sensor')]),
              ],
            })
          }
        >
          + Group
        </button>
        {level > 0 && (
          <button
            type="button"
            className="ql-icon"
            aria-label="Remove group"
            onClick={() => onChange(null)}
          >
            ×
          </button>
        )}
      </div>
      {g.children.length === 0 && (
        <p className="ql-muted ql-empty">No rules yet: every row matches.</p>
      )}
      {g.children.map((c, i) => (
        <div key={c.id} className="ql-gitem">
          {c.kind === 'rule' ? (
            <RuleEditor
              rule={c}
              onChange={(r) => setChild(i, r)}
              onRemove={() => setChild(i, null)}
            />
          ) : (
            <GroupBox g={c} level={level + 1} onChange={(n) => setChild(i, n)} />
          )}
        </div>
      ))}
    </div>
  );
}
