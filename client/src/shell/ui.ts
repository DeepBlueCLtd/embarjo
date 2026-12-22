/** Transient UI state: which dialogs are open. Not part of the undoable view. */
import { create } from 'zustand';

export interface UiState {
  statusOpen: boolean;
  summaryFor: string | null;
  focusAttention: string | null;
  importOpen: boolean;
  helpOpen: boolean;
  presetsOpen: boolean;
  dataOpen: boolean;
  /** Context whose selection is being annotated (FR-45). */
  annotateContext: string | null;
  /** The Filter Builder popup (FR-32): a new filter (id null) or the chip being edited. */
  filterEdit: { id: string | null; context?: string } | null;
  /** Rails shell prototype: the place shown in the main area, and the open drawer. */
  railsPage: 'workspace' | 'datasets';
  railsDrawer: 'annotations' | null;
}

export const useUi = create<UiState>(() => ({
  statusOpen: false,
  summaryFor: null,
  focusAttention: null,
  importOpen: false,
  helpOpen: false,
  presetsOpen: false,
  dataOpen: false,
  annotateContext: null,
  filterEdit: null,
  railsPage: 'workspace',
  railsDrawer: null,
}));
