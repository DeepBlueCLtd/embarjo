import { useEffect, useState } from 'react';

interface Loaded<T> {
  key: string;
  same: string | undefined;
  value: T | null;
  error: string | null;
}

/**
 * Load a value whenever `key` changes; the key names everything the load depends on.
 * While a new load runs, the last value stays on show if it was for the same thing
 * (`same`): a folder asked for again at the next step, say.
 */
export function useLoad<T>(
  load: (() => Promise<T>) | null,
  key: string,
  same?: string,
): { value: T | null; error: string | null } {
  const [state, setState] = useState<Loaded<T>>({ key: '', same, value: null, error: null });
  useEffect(() => {
    if (!load) return;
    let live = true;
    load().then(
      (value) => live && setState({ key, same, value, error: null }),
      (e: unknown) =>
        live &&
        setState({ key, same, value: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => void (live = false);
  }, [key]);
  const current = state.key === key || (same !== undefined && state.same === same && state.key);
  return current ? state : { value: null, error: null };
}
