/**
 * Client persistence (C-05, FR-49, NFR-05): IndexedDB with versioned migrations. Holds
 * presets, layouts, saved queries, data-of-interest records, preferences, session restore
 * and tour progress. Export/import is the safeguard (FR-15). Times are UTC.
 */
export const DB_NAME = 'embarjo-client';

/** Each migration upgrades from version index to index + 1. Never edit a released one. */
export const MIGRATIONS: ((db: IDBDatabase, tx: IDBTransaction) => void)[] = [
  (db) => {
    db.createObjectStore('presets', { keyPath: 'id' });
    db.createObjectStore('savedQueries', { keyPath: 'id' });
    db.createObjectStore('dataOfInterest', { keyPath: 'id' });
    db.createObjectStore('kv');
  },
];

export const DB_VERSION = MIGRATIONS.length;
export const STORES = ['presets', 'savedQueries', 'dataOfInterest', 'kv'] as const;
export type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      for (let v = e.oldVersion; v < DB_VERSION; v++) MIGRATIONS[v]!(req.result, req.transaction!);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function run<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const r = fn(db.transaction(store, mode).objectStore(store));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

export const dbGetAll = <T>(store: StoreName) =>
  run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
export const dbPut = (store: StoreName, value: unknown, key?: string) =>
  run(store, 'readwrite', (s) => s.put(value, key));
export const dbDelete = (store: StoreName, key: string) =>
  run(store, 'readwrite', (s) => s.delete(key));
export const dbGet = <T>(store: StoreName, key: string) =>
  run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const dbClear = (store: StoreName) => run(store, 'readwrite', (s) => s.clear());

/** Ask the browser not to evict our data (NFR-05). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export interface ExportBundle {
  kind: 'embarjo-browser-data';
  version: number;
  exported: string;
  presets: unknown[];
  savedQueries: unknown[];
  dataOfInterest: unknown[];
  prefs: unknown;
  tours: unknown;
}

/** FR-15 "export all": everything browser-held except session restore. */
export async function exportAll(): Promise<ExportBundle> {
  return {
    kind: 'embarjo-browser-data',
    version: DB_VERSION,
    exported: new Date().toISOString(),
    presets: await dbGetAll('presets'),
    savedQueries: await dbGetAll('savedQueries'),
    dataOfInterest: await dbGetAll('dataOfInterest'),
    prefs: (await dbGet('kv', 'prefs')) ?? null,
    tours: JSON.parse(localStorage.getItem('embarjo-tours') ?? '[]'),
  };
}

export async function importAll(bundle: ExportBundle): Promise<void> {
  if (bundle.kind !== 'embarjo-browser-data')
    throw new Error('not an export of this app’s browser data');
  if (bundle.version > DB_VERSION)
    throw new Error(`export is from a newer version (${bundle.version}); upgrade first`);
  for (const store of ['presets', 'savedQueries', 'dataOfInterest'] as const) {
    for (const item of (bundle[store] ?? []) as unknown[]) await dbPut(store, item);
  }
  if (bundle.prefs) await dbPut('kv', bundle.prefs, 'prefs');
  if (Array.isArray(bundle.tours))
    localStorage.setItem('embarjo-tours', JSON.stringify(bundle.tours));
}

/**
 * OPS-04 rollback: the launcher's "reset browser data" opens the app with
 * `?reset-browser-data=1`. Before anything opens the database, delete it, then drop the
 * parameter; the analyst then imports the pre-upgrade export (FR-15).
 */
export async function resetIfRequested(location: Location, history: History): Promise<boolean> {
  const url = new URL(location.href);
  if (url.searchParams.get('reset-browser-data') !== '1') return false;
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
  url.searchParams.delete('reset-browser-data');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return true;
}
