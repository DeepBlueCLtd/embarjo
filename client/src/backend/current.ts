import type { Backend } from './backend';

let current: Backend | null = null;
export const setBackend = (b: Backend) => void (current = b);
export const getBackend = (): Backend | null => current;
