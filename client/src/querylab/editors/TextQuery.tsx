/**
 * 3. Typed query with completions, after Kibana's KQL bar, Jira's JQL and GeoServer's
 * CQL/ECQL box: the query is CQL2 text, highlighted as it is typed, with suggestions for
 * the next field, operator or value and errors pointed at where they are.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Group } from '../model';
import { toCql2Text } from '../model';
import type { Completions } from '../parse';
import { ParseError, complete, parse, tokenize } from '../parse';
import type { EditorProps } from './types';

export function TextQuery({ root, onChange }: EditorProps) {
  const [src, setSrc] = useState(() => toCql2Text(root));
  const [error, setError] = useState<ParseError | null>(null);
  const [menu, setMenu] = useState<Completions | null>(null);
  const [pick, setPick] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const shade = useRef<HTMLPreElement>(null);
  const emitted = useRef<Group>(root);
  const caret = useRef<number | null>(null);

  // Put the caret after an accepted suggestion as soon as the new text is in place.
  useLayoutEffect(() => {
    if (caret.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [src]);

  // A query changed elsewhere (an example, another editor) replaces the text.
  useEffect(() => {
    if (root !== emitted.current) {
      setSrc(toCql2Text(root));
      setError(null);
      emitted.current = root;
    }
  }, [root]);

  const edit = (text: string, cursor: number) => {
    setSrc(text);
    try {
      const tree = parse(text);
      setError(null);
      emitted.current = tree;
      onChange(tree);
    } catch (e) {
      if (e instanceof ParseError) setError(e);
      else throw e;
    }
    const c = complete(text, cursor);
    setMenu(c.items.length ? c : null);
    setPick(0);
  };

  const accept = (i: number) => {
    if (!menu) return;
    const item = menu.items[i];
    if (!item) return;
    const text = src.slice(0, menu.from) + item.insert + src.slice(menu.to);
    const cursor = menu.from + item.insert.length;
    caret.current = cursor;
    edit(text, cursor);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === ' ' && e.ctrlKey) {
      e.preventDefault();
      const el = area.current!;
      const c = complete(src, el.selectionStart);
      setMenu(c.items.length ? c : null);
      return;
    }
    if (!menu) return;
    if (e.key === 'ArrowDown') setPick((p) => (p + 1) % menu.items.length);
    else if (e.key === 'ArrowUp') setPick((p) => (p - 1 + menu.items.length) % menu.items.length);
    else if (e.key === 'Enter' || e.key === 'Tab') accept(pick);
    else if (e.key === 'Escape') setMenu(null);
    else return;
    e.preventDefault();
  };

  const highlighted = useMemo(() => {
    const parts: React.ReactNode[] = [];
    let at = 0;
    for (const t of tokenize(src)) {
      if (t.start > at) parts.push(src.slice(at, t.start));
      const bad = error && t.start < error.end && t.end > error.start;
      parts.push(
        <span key={t.start} className={`tk-${t.type}${bad ? ' tk-err' : ''}`}>
          {src.slice(t.start, t.end)}
        </span>,
      );
      at = t.end;
    }
    parts.push(src.slice(at) + '\n');
    return parts;
  }, [src, error]);

  return (
    <div className="ql-textq">
      <div className={`ql-code ${error ? 'invalid' : ''}`}>
        <pre ref={shade} aria-hidden="true">
          {highlighted}
        </pre>
        <textarea
          ref={area}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label="CQL2 query"
          placeholder="depth > 100 AND sensor IN ('CTD', 'ADCP')"
          value={src}
          onChange={(e) => edit(e.target.value, e.target.selectionStart)}
          onKeyDown={onKey}
          onClick={(e) => {
            const c = complete(src, e.currentTarget.selectionStart);
            setMenu(c.items.length ? c : null);
          }}
          onBlur={() => setTimeout(() => setMenu(null), 150)}
          onScroll={(e) => {
            if (shade.current) shade.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      {menu && (
        <ul className="ql-menu" role="listbox" aria-label="Suggestions">
          {menu.items.slice(0, 12).map((c, i) => (
            <li
              key={c.label}
              role="option"
              aria-selected={i === pick}
              className={i === pick ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(i);
              }}
            >
              <code>{c.label}</code>
              {c.detail && <span className="ql-muted">{c.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className={`ql-status ${error ? 'bad' : 'good'}`} role="status">
        {error
          ? `${error.message} (at character ${error.start + 1}). The results show the last valid query.`
          : 'Valid CQL2. Tap in the query for suggestions; on a keyboard, Ctrl+Space, arrows and Enter.'}
      </p>
    </div>
  );
}
