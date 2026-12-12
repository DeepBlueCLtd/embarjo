/**
 * 5. Dynamic-query facets, after Shneiderman (1994), HomeFinder and Spotfire: a range
 * slider or a set of toggles per field, results updating as they move. Each histogram
 * shows the rows the other facets let through, so a person sees what a move would do.
 * Facets combine with AND only; a query with OR, NOT or nesting cannot be shown here.
 */
import type { Group, Row, Rule } from '../model';
import { FIELDS, evaluate, fits, group, rule, splitList } from '../model';
import type { EditorProps } from './types';

const BINS = 24;

export function Facets({ root, onChange, rows }: EditorProps) {
  const fit = fits('facets', root);
  if (!fit.ok)
    return (
      <div className="ql-cannot">
        <p>
          <b>Facets can’t show this query.</b> {fit.note}. A slider or a set of toggles per field
          can say only “every field within its range or choice, all at once”: the
          conjunction-of-disjunctions limit Shneiderman noted for dynamic queries in 1994.
        </p>
        <button type="button" className="ql-primary" onClick={() => onChange(group('and', []))}>
          Start an empty facet query
        </button>
      </div>
    );

  const rules = root.children as Rule[];
  const ruleFor = (name: string) => rules.find((r) => r.parameter === name);
  const set = (name: string, r: Rule | null) => {
    const others = rules.filter((x) => x.parameter !== name);
    const children = r ? [...others, r].sort((a, b) => order(a) - order(b)) : others;
    onChange({ ...root, combinator: 'and', children });
  };
  const others = (name: string): Row[] => {
    const g: Group = group(
      'and',
      rules.filter((x) => x.parameter !== name),
    );
    return rows.filter((r) => evaluate(g, r) === true);
  };

  return (
    <div className="ql-facets">
      {FIELDS.map((f) => {
        const r = ruleFor(f.name);
        const pool = others(f.name);
        if (f.range) {
          const [min, max] = f.range;
          let lo = min;
          let hi = max;
          if (r?.op === 'between') [lo, hi] = [Number(r.value), Number(r.value2)];
          else if (r?.op === '>' || r?.op === '>=') lo = Number(r.value);
          else if (r?.op === '<' || r?.op === '<=') hi = Number(r.value);
          const bins = (src: Row[]) => {
            const b = new Array<number>(BINS).fill(0);
            for (const row of src) {
              const v = row[f.name];
              if (typeof v !== 'number') continue;
              b[Math.min(BINS - 1, Math.max(0, Math.floor(((v - min) / (max - min)) * BINS)))]!++;
            }
            return b;
          };
          const all = bins(rows);
          const now = bins(pool);
          const peak = Math.max(1, ...all);
          const step = (max - min) / 100;
          const move = (a: number, b: number) => {
            const x = Math.round(Math.min(a, b) * 10) / 10;
            const y = Math.round(Math.max(a, b) * 10) / 10;
            set(
              f.name,
              x <= min && y >= max
                ? null
                : { ...rule(f.name, 'between', String(x), String(y)), id: r?.id ?? f.name },
            );
          };
          return (
            <div key={f.name} className={`ql-facet ${r ? 'active' : ''}`}>
              <div className="ql-fhead">
                <b>{f.title}</b>
                <span className="ql-muted">{r ? `${lo}–${hi} ${f.unit}` : 'any'}</span>
                {r && (
                  <button
                    type="button"
                    className="ql-icon"
                    aria-label={`Clear ${f.title}`}
                    onClick={() => set(f.name, null)}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="ql-hist" aria-hidden="true">
                {all.map((c, i) => {
                  const mid = min + ((i + 0.5) / BINS) * (max - min);
                  const inside = mid >= lo && mid <= hi;
                  return (
                    <span key={i} className="ql-bin" style={{ height: `${(c / peak) * 100}%` }}>
                      <span
                        className={inside ? 'in' : 'out'}
                        style={{ height: `${(now[i]! / Math.max(1, c)) * 100}%` }}
                      />
                    </span>
                  );
                })}
              </div>
              <div className="ql-range">
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={lo}
                  aria-label={`${f.title} from`}
                  onChange={(e) => move(Number(e.target.value), hi)}
                />
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={hi}
                  aria-label={`${f.title} to`}
                  onChange={(e) => move(lo, Number(e.target.value))}
                />
              </div>
            </div>
          );
        }
        const chosen = new Set(r ? splitList(r.value) : []);
        return (
          <div key={f.name} className={`ql-facet ${r ? 'active' : ''}`}>
            <div className="ql-fhead">
              <b>{f.title}</b>
              <span className="ql-muted">
                {r ? `${chosen.size} of ${f.values!.length}` : 'any'}
              </span>
            </div>
            <div className="ql-toggles">
              {f.values!.map((v) => {
                const n = pool.filter((row) => row[f.name] === v).length;
                const on = chosen.has(v);
                return (
                  <button
                    key={v}
                    type="button"
                    className={on ? 'on' : ''}
                    aria-pressed={on}
                    onClick={() => {
                      const next = new Set(chosen);
                      if (on) next.delete(v);
                      else next.add(v);
                      const list = f.values!.filter((x) => next.has(x));
                      set(
                        f.name,
                        list.length === 0 || list.length === f.values!.length
                          ? null
                          : { ...rule(f.name, 'in', list.join(', ')), id: r?.id ?? f.name },
                      );
                    }}
                  >
                    {v} <small>{n}</small>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const order = (r: Rule) => FIELDS.findIndex((f) => f.name === r.parameter);
