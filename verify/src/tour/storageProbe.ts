/**
 * The browser storage probe: it reports what the analyst client's own persistence code
 * reads from and writes to the browser's database, as one more message tap. It only
 * listens, with two exceptions that keep the page honest and repeatable: the client's
 * database is opened under another name here, so that this page never reads or changes
 * what the analyst client keeps on the same site; and that database is deleted when the
 * page loads, so that every reader starts from the same empty storage.
 */
import { DB_NAME } from '@client/persist/db';
import { addEvent, tour } from './state';

/** The name the client's database has on this page. */
export const TOUR_DB = 'embarjo-verification-tour';

const OPS = ['put', 'get', 'getAll', 'delete', 'clear'] as const;
type Op = (typeof OPS)[number];

/** Transactions the page itself opened to look: they are not the client's, so not reported. */
const quiet = new WeakSet<IDBTransaction>();
let installed: Promise<void> | null = null;

/** A value as it can be shown and compared: what JSON keeps of it. */
const plain = (value: unknown): unknown =>
  value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);

const named = (value: unknown): string => {
  const name = (value as { name?: unknown; label?: unknown } | null)?.name;
  return typeof name === 'string' ? ` “${name}”` : '';
};

/** One line for the message log. */
export function storageLine(op: Op, store: string, key: unknown, value: unknown): string {
  const where = key === null || key === undefined ? store : `${store} · ${String(key)}`;
  if (op === 'put')
    return `put ${where}${named(value)} · ${JSON.stringify(value ?? null).length.toLocaleString('en-GB')} bytes as JSON`;
  if (op === 'get') return `get ${where} → ${value === null ? 'nothing kept' : 'found'}`;
  if (op === 'getAll') {
    const n = (value as unknown[]).length;
    return `getAll ${store} → ${n} record${n === 1 ? '' : 's'}`;
  }
  return `${op} ${where}`;
}

function report(op: Op, store: string, args: unknown[], result: unknown): void {
  // put(value, key?) answers with the key; get(key) and getAll() with what is kept.
  const key = op === 'put' ? result : op === 'getAll' || op === 'clear' ? null : args[0];
  const value = plain(op === 'put' ? args[0] : op === 'get' || op === 'getAll' ? result : null);
  addEvent('storage', op, storageLine(op, store, key, value), tour().step, {
    store,
    key: plain(key),
    ...(op === 'delete' || op === 'clear' ? {} : { value }),
  });
}

function tap(op: Op): void {
  const proto = IDBObjectStore.prototype as unknown as Record<
    Op,
    (this: IDBObjectStore, ...args: unknown[]) => IDBRequest
  >;
  const real = proto[op];
  proto[op] = function (...args) {
    const request = real.apply(this, args);
    if (this.transaction.db.name === TOUR_DB && !quiet.has(this.transaction)) {
      const store = this.name;
      request.addEventListener('success', () => report(op, store, args, request.result));
    }
    return request;
  };
}

function redirect(): void {
  const real = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name: string, version?: number) {
    if (name !== DB_NAME) return real.call(this, name, version);
    const request = real.call(this, TOUR_DB, version);
    // The client's own listener runs its migrations; this one only notes that it had to.
    let created = false;
    request.addEventListener('upgradeneeded', () => (created = true));
    request.addEventListener('success', () => {
      const db = request.result;
      const stores = [...db.objectStoreNames];
      addEvent(
        'storage',
        'open',
        created
          ? `open ${DB_NAME} version ${db.version} → new: the client’s migrations made ${stores.join(', ')}`
          : `open ${DB_NAME} version ${db.version} → ${stores.length} stores`,
        tour().step,
        { database: DB_NAME, heldAs: TOUR_DB, version: db.version, stores, created },
      );
    });
    return request;
  };
}

const settle = (request: IDBOpenDBRequest) =>
  new Promise<void>((resolve) => {
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

/** Start listening, from an empty database. Safe to call more than once. */
export function installStorageProbe(): Promise<void> {
  installed ??= (async () => {
    redirect();
    for (const op of OPS) tap(op);
    await settle(indexedDB.deleteDatabase(TOUR_DB));
  })();
  return installed;
}

export interface StoreContent {
  name: string;
  records: { key: string; value: unknown }[];
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('browser storage failed'));
  });

/**
 * Everything the client's database holds now, read by the page itself (and so not
 * reported as the client's). Empty until the client has opened its database: the page
 * never creates it.
 */
export async function readStores(): Promise<StoreContent[]> {
  await installStorageProbe();
  const known = await indexedDB.databases();
  if (!known.some((d) => d.name === TOUR_DB)) return [];
  const db = await done(indexedDB.open(TOUR_DB));
  try {
    const names = [...db.objectStoreNames];
    if (names.length === 0) return [];
    const tx = db.transaction(names, 'readonly');
    quiet.add(tx);
    const out: StoreContent[] = [];
    for (const name of names) {
      const store = tx.objectStore(name);
      const keys = await done(store.getAllKeys());
      const values = await done(store.getAll() as IDBRequest<unknown[]>);
      out.push({ name, records: keys.map((k, i) => ({ key: String(k), value: values[i] })) });
    }
    return out;
  } finally {
    db.close();
  }
}

/** One record, read by the page itself. */
export async function readRecord<T>(store: string, key: string): Promise<T | null> {
  const all = await readStores();
  const found = all.find((s) => s.name === store)?.records.find((r) => r.key === key);
  return found ? (found.value as T) : null;
}
