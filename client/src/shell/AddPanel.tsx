/**
 * Adding panels (FR-35): the "Add panel" button in the header and the empty-dock start
 * screen. The app opens with no panels; the start screen offers every panel type as a
 * tile and the stored layouts (presets, FR-48) that open a realistic piece of analysis.
 */
import { useEffect, useRef, useState } from 'react';
import type { PanelDefinition } from '../panels/registry';
import { PANELS } from '../panels/registry';
import { useSavedPresets } from '../persist/presetsStore';
import { useStore } from '../state/store';
import { addPanel } from './Dock';
import { PRESETS, applyPreset } from './presets';
import { RAILS } from './rails/flag';
import { useUi } from './ui';

export function PanelIcon({ d, size = 16 }: { d?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d ?? 'M2.5 2.5h11v11h-11z'} />
    </svg>
  );
}

export function PanelTiles({ onPick }: { onPick?: (p: PanelDefinition) => void }) {
  return (
    <div className="panel-tiles" data-testid="panel-tiles">
      {PANELS.filter((p) => !(RAILS && p.type === 'datasets')).map((p) => (
        <button
          key={p.type}
          className="panel-tile"
          data-panel-type={p.type}
          onClick={() => {
            addPanel(p.type);
            onPick?.(p);
          }}
        >
          <span className="panel-tile-icon">
            <PanelIcon d={p.icon} size={22} />
          </span>
          <span className="panel-tile-text">
            <b>{p.title}</b>
            <span className="muted">{p.description}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** The header's Add panel button: a popover of panel tiles. */
export function AddPanelButton() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="add-panel" ref={ref} data-tour="app-add-panel">
      <button
        className="primary add-panel-button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen(!open)}
        title="Add a plot, map, table or other panel"
      >
        <span className="plus" aria-hidden="true">
          +
        </span>{' '}
        Add panel
      </button>
      {open && (
        <div className="add-panel-popover" role="menu" aria-label="Panel types">
          <PanelTiles onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Shown by the dock when it holds no panels: the app's start screen. */
export function EmptyDock() {
  const saved = useSavedPresets((s) => s.presets);
  const noTrips = useStore((s) => s.session.datasets.length === 0);
  return (
    <div className="empty-dock" data-testid="empty-dock">
      <div className="empty-dock-card">
        <h2>Start an analysis</h2>
        {noTrips && (
          <p className="empty-dock-import">
            No trips yet. Import a trip folder to start.{' '}
            <button className="primary" onClick={() => useUi.setState({ importOpen: true })}>
              Import trip…
            </button>
          </p>
        )}
        <h3>Add a panel</h3>
        <PanelTiles />
        <h3>Or open a stored layout</h3>
        <div className="layout-list">
          {[...PRESETS, ...saved].map((p) => (
            <button key={p.id} className="layout-item" onClick={() => applyPreset(p)}>
              <b>{p.name}</b>
              {p.description && <span className="muted">{p.description}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
