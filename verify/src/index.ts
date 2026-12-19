/**
 * The verification environment's backend (decision record 0008): the real service and
 * build worker in two Pyodide interpreters, offered to a page as a Transport.
 */
export { startHost } from './host';
export type { HostOptions, VerifyHost } from './host';
export type { Manifest, PlainRequest, PlainResponse } from './protocol';
