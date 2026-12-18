/** One rule's field, operator and value: shared by every editor in the query lab. */
import { NUMERIC_OPS, TEXT_OPS, opLabel } from '../shell/filterQuery';
import type { Rule } from './model';
import { FIELDS, defaultRule, field, isNumeric, splitList } from './model';

export function RuleEditor(props: {
  rule: Rule;
  onChange: (r: Rule) => void;
  onRemove?: () => void;
  autoFocus?: boolean;
}) {
  const { rule: r, onChange, onRemove } = props;
  const f = field(r.parameter)!;
  const num = isNumeric(r.parameter);
  const ops = num ? NUMERIC_OPS : TEXT_OPS;
  const set = (patch: Partial<Rule>) => onChange({ ...r, ...patch });

  const changeField = (name: string) => {
    const d = defaultRule(name);
    onChange({ ...d, id: r.id });
  };
  const changeOp = (op: string) => {
    if (num)
      return set({ op, value2: op === 'between' && !r.value2 ? String(f.range![1]) : r.value2 });
    const first = splitList(r.value)[0] ?? f.values![0]!;
    set({ op, value: op === 'like' ? r.value : first });
  };

  let value: React.ReactNode = null;
  if (r.op === 'isNull') {
    // no value to enter
  } else if (num) {
    const input = (v: string, key: 'value' | 'value2', aria: string) => (
      <input
        className="ql-num"
        type="number"
        inputMode="decimal"
        step="any"
        aria-label={aria}
        value={v}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    );
    value = (
      <>
        {input(r.value, 'value', `${f.title} value`)}
        {r.op === 'between' && <span className="ql-muted">and</span>}
        {r.op === 'between' && input(r.value2, 'value2', `${f.title} upper value`)}
        {f.unit && <span className="ql-muted">{f.unit}</span>}
      </>
    );
  } else if (r.op === 'in') {
    const chosen = new Set(splitList(r.value));
    value = (
      <span className="ql-toggles" role="group" aria-label={`${f.title} values`}>
        {f.values!.map((v) => (
          <button
            key={v}
            type="button"
            className={chosen.has(v) ? 'on' : ''}
            aria-pressed={chosen.has(v)}
            onClick={() => {
              if (chosen.has(v)) chosen.delete(v);
              else chosen.add(v);
              set({ value: f.values!.filter((x) => chosen.has(x)).join(', ') });
            }}
          >
            {v}
          </button>
        ))}
      </span>
    );
  } else if (r.op === 'like') {
    value = (
      <input
        className="ql-text"
        aria-label={`${f.title} pattern`}
        placeholder="T-0%"
        value={r.value}
        onChange={(e) => set({ value: e.target.value })}
      />
    );
  } else {
    value = (
      <select
        aria-label={`${f.title} value`}
        value={r.value}
        onChange={(e) => set({ value: e.target.value })}
      >
        {f.values!.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    );
  }

  return (
    <span className="ql-rule">
      <select
        aria-label="Field"
        value={r.parameter}
        autoFocus={props.autoFocus}
        onChange={(e) => changeField(e.target.value)}
      >
        {FIELDS.map((x) => (
          <option key={x.name} value={x.name}>
            {x.title}
          </option>
        ))}
      </select>
      <select aria-label="Operator" value={r.op} onChange={(e) => changeOp(e.target.value)}>
        {ops.map((o) => (
          <option key={o} value={o}>
            {opLabel(o)}
          </option>
        ))}
      </select>
      {value}
      {onRemove && (
        <button
          type="button"
          className="ql-icon"
          aria-label="Remove rule"
          title="Remove"
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </span>
  );
}
