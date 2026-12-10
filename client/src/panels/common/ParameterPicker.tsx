/**
 * Searchable parameter pop-up (FR-35): grouped into measured and derived, recently used
 * first; derived parameters show model and version (FR-36).
 */
import { useEffect, useRef, useState } from 'react';
import type { Parameter } from './params';
import { recentParameters, touchParameter } from './params';

export function ParameterPicker({
  parameters,
  value,
  onChange,
  multiple,
  filter,
  label,
  testId,
}: {
  parameters: Parameter[];
  value: string[];
  onChange: (v: string[]) => void;
  multiple?: boolean;
  filter?: (p: Parameter) => boolean;
  label: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const list = parameters
    .filter((p) => (filter ? filter(p) : true))
    .filter((p) => !q || `${p.title} ${p.name}`.toLowerCase().includes(q.toLowerCase()));
  const recent = recentParameters()
    .map((n) => list.find((p) => p.name === n))
    .filter((p): p is Parameter => !!p);
  const pick = (name: string) => {
    touchParameter(name);
    if (multiple)
      onChange(value.includes(name) ? value.filter((v) => v !== name) : [...value, name]);
    else {
      onChange([name]);
      setOpen(false);
    }
  };
  const item = (p: Parameter, key: string) => (
    <button
      key={key}
      className={`param-item ${value.includes(p.name) ? 'selected' : ''}`}
      onClick={() => pick(p.name)}
      title={p.name}
    >
      {multiple && (
        <input type="checkbox" readOnly checked={value.includes(p.name)} tabIndex={-1} />
      )}
      <span>{p.title}</span>
      <span className="muted">
        {p.unit}
        {p.model ? ` · ${p.model} ${p.modelVersion}` : ''}
      </span>
    </button>
  );
  const shown = value.map((v) => parameters.find((p) => p.name === v)?.title ?? v).join(', ');
  return (
    <div className="param-picker" ref={ref} data-tour="param-picker">
      <button onClick={() => setOpen(!open)} title={shown} aria-label={label} data-testid={testId}>
        {label}: {shown || 'choose…'} ▾
      </button>
      {open && (
        <div className="param-popup" role="listbox">
          <input
            autoFocus
            placeholder="Search parameters"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search parameters"
          />
          {recent.length > 0 && !q && (
            <>
              <div className="group">Recently used</div>
              {recent.map((p) => item(p, `r-${p.name}`))}
            </>
          )}
          <div className="group">Measured</div>
          {list.filter((p) => p.group === 'measured').map((p) => item(p, p.name))}
          <div className="group">Derived</div>
          {list.filter((p) => p.group === 'derived').map((p) => item(p, p.name))}
        </div>
      )}
    </div>
  );
}
