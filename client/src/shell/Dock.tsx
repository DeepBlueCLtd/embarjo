/**
 * Dockable panels (C-01, decision record 0003: dockview). Any number of panels of each
 * type (FR-35); the layout is part of the serialisable view, so presets and Copy state
 * restore it (FR-48, FR-54).
 */
import {
  DockviewReact,
  themeDark,
  themeLight,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { useEffect, useMemo, useRef } from 'react';
import { currentPanelType, panelByType } from '../panels/registry';
import { useStore } from '../state/store';
import { PanelFrame } from './PanelFrame';

let api: DockviewApi | null = null;
let applying = false;

export function dockApi(): DockviewApi | null {
  return api;
}

export interface PanelParams {
  type: string;
  context: string | null;
}

let seq = 0;
export function addPanel(
  type: string,
  context: string | null = useStore.getState().view.contexts[0]?.id ?? null,
): string | null {
  if (!api) return null;
  const def = panelByType(type);
  if (!def) return null;
  const id = `${type}-${Date.now().toString(36)}-${++seq}`;
  const active = api.activeGroup;
  api.addPanel({
    id,
    component: 'panel',
    title: def.title,
    params: { type, context: def.usesContext ? context : null } satisfies PanelParams,
    ...(active ? { position: { referenceGroup: active.id, direction: 'right' as const } } : {}),
  });
  return id;
}

export function setPanelContext(panelId: string, context: string): void {
  const p = api?.getPanel(panelId);
  if (!p) return;
  p.api.updateParameters({ ...(p.params as unknown as PanelParams), context });
  saveLayout();
}

/** Copy the dock layout into the view (undoable), as presets and Copy state need it. */
export function saveLayout(): void {
  if (!api || applying) return;
  const layout = api.toJSON();
  useStore
    .getState()
    .setView(
      (v) => (JSON.stringify(v.layout) === JSON.stringify(layout) ? v : { ...v, layout }),
      true,
    );
}

/** Restore a layout from the view (preset, undo, Copy state). */
export function applyLayout(layout: unknown): void {
  if (!api) return;
  if (JSON.stringify(api.toJSON()) === JSON.stringify(layout)) return;
  applying = true;
  try {
    if (layout) api.fromJSON(layout as Parameters<DockviewApi['fromJSON']>[0]);
    else api.clear();
  } finally {
    applying = false;
  }
}

function PanelHost(props: IDockviewPanelProps<PanelParams>) {
  const settings = useStore((st) => st.view.panelSettings[props.api.id]);
  const def = panelByType(currentPanelType(props.params.type, settings));
  // A panel from an older saved view takes its present name.
  const title = def?.title;
  const panelApi = props.api;
  useEffect(() => {
    if (title && panelApi.title !== title) panelApi.setTitle(title);
  }, [title, panelApi]);
  if (!def) return <div className="panel-missing">Unknown panel type {props.params.type}</div>;
  return <PanelFrame def={def} panelId={props.api.id} contextId={props.params.context} />;
}

export function Dock({
  onReady,
  empty,
}: {
  onReady: (api: DockviewApi) => void;
  /** Shown while the dock holds no panels. */
  empty?: React.FunctionComponent;
}) {
  const theme = useStore((s) => s.prefs.theme);
  const components = useMemo(() => ({ panel: PanelHost }), []);
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  }, [onReady]);
  return (
    <div className="dock" data-tour="app-dock">
      <DockviewReact
        theme={theme === 'dark' ? themeDark : themeLight}
        components={components}
        {...(empty ? { watermarkComponent: empty } : {})}
        onReady={(e: DockviewReadyEvent) => {
          api = e.api;
          e.api.onDidLayoutChange(() => saveLayout());
          ready.current(e.api);
        }}
      />
    </div>
  );
}
