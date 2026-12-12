/**
 * Common frame around every panel: context badge (FR-29), help button for the panel's
 * own tour (FR-40), save as PNG with the status footer burned in (FR-55).
 */
import { useRef } from 'react';
import type { PanelDefinition } from '../panels/registry';
import { useStore } from '../state/store';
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
  return (
    <div
      className={`panel panel-${def.type}`}
      ref={ref}
      data-panel-type={def.type}
      data-panel-id={panelId}
    >
      <div className="panel-frame-bar">
        {def.usesContext && (
          <ContextBadge contextId={contextId} onChange={(id) => setPanelContext(panelId, id)} />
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
