/**
 * Keeps the session's server data current: catalogue, system status and jobs. Turns
 * build outcomes into footer attention items (FR-08, FR-50); nothing takes the screen.
 */
import type { DatasetProperties, Feature } from '@embarjo/contracts';
import { getConformance, getQueryables, listDatasets, systemStatus } from '../api/api';
import { useStore } from '../state/store';

let timer: ReturnType<typeof setTimeout> | null = null;
let previous = new Map<string, DatasetProperties>();
let first = true;

export async function refreshCatalogue(): Promise<Feature<DatasetProperties>[]> {
  const datasets = await listDatasets();
  const { setSession } = useStore.getState();
  const attention = [...useStore.getState().session.attention];
  for (const f of datasets) {
    const d = f.properties;
    const before = previous.get(d.id);
    if (!first) {
      const becameReady =
        (before?.status === 'building' || (before && before.job)) &&
        !d.job &&
        (d.status === 'ready' || d.status === 'partial') &&
        !d.pending_resolution;
      if (becameReady && before?.status === 'building') {
        attention.push({
          id: `ready-${d.id}-${Date.now()}`,
          kind: 'ready',
          dataset: d.id,
          message: `New dataset ready: ${d.label}`,
        });
      }
      if (before?.status === 'building' && d.status === 'failed') {
        attention.push({
          id: `failed-${d.id}-${Date.now()}`,
          kind: 'failed',
          dataset: d.id,
          message: `Import failed: ${d.label}`,
        });
      }
    }
    if (
      d.pending_resolution &&
      !attention.some((a) => a.kind === 'pending' && a.dataset === d.id)
    ) {
      attention.push({
        id: `pending-${d.id}`,
        kind: 'pending',
        dataset: d.id,
        message: `Build of ${d.label} awaits keep or discard`,
      });
    }
  }
  const pendingIds = new Set(
    datasets.filter((f) => f.properties.pending_resolution).map((f) => f.id),
  );
  const kept = attention.filter((a) => a.kind !== 'pending' || pendingIds.has(a.dataset ?? ''));
  previous = new Map(datasets.map((f) => [f.id, f.properties]));
  first = false;
  setSession((s) => ({ ...s, datasets, attention: kept }));
  // Queryables per dataset, fetched once per build.
  for (const f of datasets) {
    const d = f.properties;
    const cacheKey = `${d.id}`;
    const have = useStore.getState().session.queryables[cacheKey];
    const fresh =
      have &&
      (have as unknown as { _built?: string })._built ===
        `${d.status}:${d.models.map((m) => m.code_hash + m.outcome).join()}:${d.time_end}`;
    if ((d.status === 'ready' || d.status === 'partial') && !fresh) {
      try {
        const q = await getQueryables(d.id);
        (q as unknown as { _built?: string })._built =
          `${d.status}:${d.models.map((m) => m.code_hash + m.outcome).join()}:${d.time_end}`;
        setSession((s) => ({ ...s, queryables: { ...s.queryables, [cacheKey]: q } }));
      } catch {
        /* reported when used */
      }
    }
  }
  return datasets;
}

export async function refreshStatus(): Promise<void> {
  try {
    const status = await systemStatus();
    useStore.getState().setSession((s) => ({ ...s, status, serverUp: true }));
  } catch {
    useStore.getState().setSession((s) => ({ ...s, serverUp: false }));
  }
}

async function tick(): Promise<void> {
  try {
    await refreshStatus();
    await refreshCatalogue();
  } catch (e) {
    useStore.getState().setSession((s) => ({ ...s, serverUp: false }));
    void e;
  }
  const busy =
    !!useStore.getState().session.status?.running_job ||
    (useStore.getState().session.status?.queued_jobs.length ?? 0) > 0;
  timer = setTimeout(() => void tick(), busy ? 700 : 4000);
}

export async function startSync(): Promise<void> {
  try {
    const c = await getConformance();
    useStore.getState().setSession((s) => ({ ...s, conformance: c.conformsTo }));
  } catch {
    /* server down: shown in footer */
  }
  await tick();
}

/** Ask for a prompt refresh (after starting a job). */
export function nudge(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void tick(), 150);
}
