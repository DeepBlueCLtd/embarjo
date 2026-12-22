/**
 * Common frame around every panel: context badge (FR-29), help button for the panel's
 * own tour (FR-40), save as PNG with the status footer burned in (FR-55).
 */
import { useRef, useState } from 'react';
import type { PanelDefinition } from '../panels/registry';
import { updateContext, useStore } from '../state/store';
import { formatDuration } from '../util/format';
import { annotateSelection } from './AnnotateDialog';
import { RAILS } from './rails/flag';
import { startTour } from '../tours/tour';
import { exportPanelPng } from './png';
import { setPanelContext } from './Dock';

export function ContextBadge({
  contextId,
  onChange,
}: {
  contextId: string | null;
  onChange?: (id: string) => void;
}) {
  const contexts = useStore((s) => s.view.contexts);
  const ctx = contexts.find((c) => c.id === contextId);
  return (
    <label
      className="context-badge"
      style={{ borderColor: ctx?.colour ?? '#888' }}
      title="Context this panel follows"
      data-tour="panel-context"
    >
      <span className="swatch" style={{ background: ctx?.colour ?? '#888' }} />
      <select
        value={contextId ?? ''}
        onChange={(e) => onChange?.(e.target.value)}
        aria-label="Context"
      >
        {contexts.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Panels whose toolbar is settings (chosen once), so the rails shell can fold it away. */
const FOLDING = ['plot', 'tracks', 'map', 'statistics', 'table'];

export function PanelFrame({
  def,
  panelId,
  contextId,
}: {
  def: PanelDefinition;
  panelId: string;
  contextId: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const Component = def.component;
  // Rails shell prototype: the context colour frames the panel and never colours its data;
  // settings fold away behind a button; selection actions sit on the frame of every panel.
  const ctx = useStore((s) => s.view.contexts.find((c) => c.id === contextId));
  const folding = RAILS && FOLDING.includes(def.type);
  // Open at first only where nothing can be drawn until a parameter is chosen.
  const [open, setOpen] = useState(
    () => def.type !== 'map' && useStore.getState().view.panelSettings[panelId] === undefined,
  );
  const sel = RAILS && def.usesContext ? (ctx?.selection?.time ?? null) : null;
  const classes = [
    'panel',
    `panel-${def.type}`,
    ...(RAILS && def.usesContext ? ['framed'] : []),
    ...(folding && !open ? ['settings-closed'] : []),
  ].join(' ');
  return (
    <div
      className={classes}
      ref={ref}
      data-panel-type={def.type}
      data-panel-id={panelId}
      style={
        RAILS && def.usesContext
          ? ({ '--ctx': ctx?.colour ?? '#888' } as React.CSSProperties)
          : undefined
      }
    >
      <div className="panel-frame-bar">
        {def.usesContext && (
          <ContextBadge contextId={contextId} onChange={(id) => setPanelContext(panelId, id)} />
        )}
        {folding && (
          <button
            className="icon"
            aria-expanded={open}
            title="Show or hide this panel's settings"
            onClick={() => setOpen(!open)}
          >
            ⚙ Settings {open ? '▴' : '▾'}
          </button>
        )}
        {sel && contextId && (
          <span className="selection-tools frame-selection">
            <span className="muted small">{formatDuration(sel[1] - sel[0])} selected</span>
            <button
              onClick={() =>
                updateContext(contextId, { window: [sel[0], sel[1]], selection: null })
              }
              title="Make the selection the context's time window"
            >
              Zoom
            </button>
            <button onClick={() => annotateSelection(contextId)}>Annotate…</button>
            <button
              className="icon"
              aria-label="Clear selection"
              onClick={() => updateContext(contextId, { selection: null }, false)}
            >
              ×
            </button>
          </span>
        )}
        <span className="spacer" />
        <button
          className="icon"
          title="Save panel as PNG (status footer included)"
          data-tour="panel-png"
          onClick={() => void exportPanelPng(panelId, def.title)}
        >
          PNG
        </button>
        <button
          className="icon"
          title={`${def.title}: short tour`}
          data-tour="panel-help"
          aria-label={`${def.title} help`}
          onClick={() => startTour(`panel-${def.type}`, def.tour, ref.current)}
        >
          ?
        </button>
      </div>
      <div className="panel-body">
        <Component panelId={panelId} contextId={contextId} />
      </div>
    </div>
  );
}
