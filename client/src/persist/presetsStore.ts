/** Analysts' own presets ("save as", FR-48), saved queries and data-of-interest records (FR-49). */
import { create } from 'zustand';
import type { Preset } from '../shell/presets';
import type { FilterChip } from '../state/store';
import { useStore } from '../state/store';
import { dbDelete, dbGetAll, dbPut } from './db';

export interface SavedQuery {
  id: string;
  name: string;
  filters: Omit<FilterChip, 'context'>[];
}

export interface DataOfInterest {
  id: string;
  label: string;
  dataset: string;
  window: [number, number];
}

interface Saved {
  presets: Preset[];
  queries: SavedQuery[];
  records: DataOfInterest[];
}

export const useSavedPresets = create<Saved>(() => ({ presets: [], queries: [], records: [] }));

export async function loadSaved(): Promise<void> {
  try {
    useSavedPresets.setState({
      presets: await dbGetAll<Preset>('presets'),
      queries: await dbGetAll<SavedQuery>('savedQueries'),
      records: await dbGetAll<DataOfInterest>('dataOfInterest'),
    });
  } catch (e) {
    useStore.getState().notify('error', `Browser storage unavailable: ${(e as Error).message}`);
  }
}

export async function savePresetAs(name: string): Promise<Preset> {
  const view = useStore.getState().view;
  const preset: Preset = {
    id: `user-${Date.now().toString(36)}`,
    name,
    description: 'Saved by the analyst',
    readOnly: false,
    view: structuredClone(view),
  };
  await dbPut('presets', preset);
  await loadSaved();
  return preset;
}

export async function deletePreset(id: string): Promise<void> {
  await dbDelete('presets', id);
  await loadSaved();
}

export async function saveQuery(name: string, contextId: string): Promise<void> {
  const filters = useStore
    .getState()
    .view.filters.filter((f) => f.context === contextId)
    .map(({ context: _c, ...rest }) => rest);
  await dbPut('savedQueries', {
    id: `q-${Date.now().toString(36)}`,
    name,
    filters,
  } satisfies SavedQuery);
  await loadSaved();
}

export async function deleteQuery(id: string): Promise<void> {
  await dbDelete('savedQueries', id);
  await loadSaved();
}

export async function saveDataOfInterest(record: Omit<DataOfInterest, 'id'>): Promise<void> {
  await dbPut('dataOfInterest', { ...record, id: `doi-${Date.now().toString(36)}` });
  await loadSaved();
}

export async function deleteDataOfInterest(id: string): Promise<void> {
  await dbDelete('dataOfInterest', id);
  await loadSaved();
}
