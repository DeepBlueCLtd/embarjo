/**
 * The inspector's view of the browser's database: what the analyst client keeps there,
 * store by store. The page reads it itself, so looking is not reported as the client's.
 */
import { DB_NAME } from '@client/persist/db';
import { openInspector, useTour } from './state';
import { readStores, TOUR_DB, type StoreContent } from './storageProbe';
import { useLoad } from './useLoad';

/** What each store of the client's database is for, in the analyst's words. */
const PURPOSE: Record<string, string> = {
  presets: 'the analyst’s own layouts',
  savedQueries: 'favourite filters',
  dataOfInterest: 'marked spans of a trip',
  kv: 'the last view (session) and preferences (prefs)',
};

const title = (value: unknown) => {
  const v = value as { name?: unknown; label?: unknown } | null;
  return typeof v?.name === 'string' ? v.name : typeof v?.label === 'string' ? v.label : '';
};

export function StorageView({ store }: { store: string | null }) {
  // Read again whenever the client has read or written, or the tour has moved on.
  const writes = useTour((s) => s.events.filter((e) => e.source === 'storage').length);
  const step = useTour((s) => s.step);
  const all = useLoad<StoreContent[]>(readStores, `storage:${writes}:${step}`, 'storage');
  if (all.error) return <p className="ve-bad">{all.error}</p>;
  if (!all.value) return <p className="ve-empty">Reading the browser’s database…</p>;
  if (all.value.length === 0)
    return (
      <p className="ve-empty" data-testid="storage-none">
        The client has not opened its browser database yet. It does so in the process “Layouts and
        favourites”.
      </p>
    );
  const open = all.value.find((s) => s.name === store) ?? null;
  return (
    <div data-testid="storage">
      <p className="ve-meta">
        IndexedDB database <code>{DB_NAME}</code>, held on this page as <code>{TOUR_DB}</code> so
        that the analyst client’s own data on this site is never touched. It is emptied each time
        this page loads.
      </p>
      <ul className="ve-entries">
        {all.value.map((s) => (
          <li key={s.name}>
            <button
              type="button"
              className={s.name === store ? 've-selected' : undefined}
              data-store={s.name}
              onClick={() => openInspector({ tab: 'storage', store: s.name })}
            >
              {s.name} <small>{PURPOSE[s.name] ?? ''}</small>
              <span>
                {s.records.length} record{s.records.length === 1 ? '' : 's'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && open.records.length === 0 && <p className="ve-empty">Nothing is kept here yet.</p>}
      {open?.records.map((r) => (
        <details key={r.key} open={open.records.length === 1} data-record={r.key}>
          <summary>
            <code>{r.key}</code> {title(r.value)}
          </summary>
          <pre className="ve-source">{JSON.stringify(r.value, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}
