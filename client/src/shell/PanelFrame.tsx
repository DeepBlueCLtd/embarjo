/**
 * Common frame around every panel: context badge (FR-29), help button for the panel's
 * own tour (FR-40), save as PNG with the status footer burned in (FR-55). A panel that
 * fails while drawing is kept inside its frame (NFR-16).
 */
import { Component as ReactComponent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { PanelDefinition } from '../panels/registry';
import { updateContext, useStore } from '../state/store';
import { formatDuration } from '../util/format';
import { annotateSelection } from './AnnotateDialog';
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

/**
 * Keeps a drawing failure inside the panel it happened in (NFR-16). Without it React
 * removes everything on the screen when any one panel throws while drawing.
 */
class PanelBoundary extends ReactComponent<
  { title: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="panel-failed" role="alert">
        <p>
          <strong>{this.props.title} could not be drawn.</strong> The other panels are not affected.
        </p>
        <p className="muted small">{error.message || 'No reason was given.'}</p>
        <button onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}

/** Panels whose toolbar is settings (chosen once), so the frame can fold it away. */
const FOLDING = ['plot', 'timeline', 'map', 'statistics', 'table'];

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
  // The context colour frames the panel and never colours its data;
  // settings fold away behind a button; selection actions sit on the frame of every panel.
  const ctx = useStore((s) => s.view.contexts.find((c) => c.id === contextId));
  const folding = FOLDING.includes(def.type);
  // Open at first only where nothing can be drawn until a parameter is chosen.
  const [open, setOpen] = useState(
    () => def.type !== 'map' && useStore.getState().view.panelSettings[panelId] === undefined,
  );
  const selection = def.usesContext ? (ctx?.selection ?? null) : null;
  const sel = selection?.time ?? null;
  const classes = [
    'panel',
    `panel-${def.type}`,
    ...(def.usesContext ? ['framed'] : []),
    ...(folding && !open ? ['settings-closed'] : []),
  ].join(' ');
  return (
    <div
      className={classes}
      ref={ref}
      data-panel-type={def.type}
      data-panel-id={panelId}
      data-context-id={def.usesContext ? (contextId ?? undefined) : undefined}
      style={
        def.usesContext ? ({ '--ctx': ctx?.colour ?? '#888' } as React.CSSProperties) : undefined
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
        {selection && contextId && (
          <span className="selection-tools frame-selection" data-tour="panel-selection">
            <span className="muted small">
              {sel ? `${formatDuration(sel[1] - sel[0])} selected` : 'Area selected'}
            </span>
            {sel && (
              <button
                onClick={() =>
                  updateContext(contextId, { window: [sel[0], sel[1]], selection: null })
                }
                title="Make the selection the context's time window"
              >
                Zoom
              </button>
            )}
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
          onClick={() => {
            // The tour points at settings too, so show them.
            setOpen(true);
            startTour(`panel-${def.type}`, def.tour, ref.current);
          }}
        >
          ?
        </button>
      </div>
      <div className="panel-body">
        <PanelBoundary key={def.type} title={def.title}>
          <Component panelId={panelId} contextId={contextId} />
        </PanelBoundary>
      </div>
    </div>
  );
}
