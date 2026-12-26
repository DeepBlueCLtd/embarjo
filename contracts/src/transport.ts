/**
 * The transport seam (architecture §4.2). The client sends every request through one
 * Transport; the real app uses HTTP fetch, previews use the mock's in-browser handler.
 * Both take and return standard Fetch API objects, so nothing else can tell them apart.
 */
export type Transport = (request: Request) => Promise<Response>;

/** The fixed origin of the real service (NFR-09). */
export const ORIGIN = 'http://127.0.0.1:8743';

/** Contract version this package describes; reported as `x-uuv-api-version`. */
export const API_VERSION = '0.13';

/**
 * A Transport over HTTP to a base URL (default: the fixed origin). The body is read into
 * bytes first: passing the Request on would send it as a stream, and Chromium refuses a
 * streamed upload over HTTP/1.1, which the service speaks ("Failed to fetch").
 */
export function httpTransport(base: string = ORIGIN): Transport {
  return async (request) => {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, base);
    const bodyless = request.method === 'GET' || request.method === 'HEAD';
    return fetch(target.href, {
      method: request.method,
      headers: request.headers,
      body: bodyless ? undefined : await request.arrayBuffer(),
      signal: request.signal,
    });
  };
}
