/**
 * The HTTP transport sends request bodies as bytes. Re-wrapping a Request turns its body
 * into a stream, and Chromium refuses a streamed upload over HTTP/1.1 ("Failed to fetch"),
 * which is what the service on 127.0.0.1 speaks.
 */
import { afterEach, expect, test, vi } from 'vitest';
import { httpTransport } from './transport';

afterEach(() => vi.unstubAllGlobals());

test('[NFR-08] [NFR-09] httpTransport sends a POST body as bytes, not a stream', async () => {
  const seen: { input: unknown; init: RequestInit | undefined }[] = [];
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    seen.push({ input, init });
    return new Response('{}', { status: 200 });
  });
  const send = httpTransport('http://127.0.0.1:8743');
  await send(
    new Request('http://127.0.0.1:8743/processes/system-status/execution?x=1', {
      method: 'POST',
      body: JSON.stringify({ inputs: {} }),
      headers: { 'content-type': 'application/json' },
    }),
  );
  const { input, init } = seen[0]!;
  expect(input).not.toBeInstanceOf(Request);
  expect(String(input)).toBe('http://127.0.0.1:8743/processes/system-status/execution?x=1');
  expect(init?.method).toBe('POST');
  expect(init?.body).not.toBeInstanceOf(ReadableStream);
  expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('{"inputs":{}}');
  expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
});

test('[NFR-08] [NFR-09] httpTransport sends a GET without a body, to the given base', async () => {
  let init: RequestInit | undefined;
  let input: unknown;
  vi.stubGlobal('fetch', async (i: unknown, x?: RequestInit) => {
    input = i;
    init = x;
    return new Response('{}');
  });
  await httpTransport('http://127.0.0.1:9999')(new Request('http://127.0.0.1:8743/conformance'));
  expect(String(input)).toBe('http://127.0.0.1:9999/conformance');
  expect(init?.body).toBeUndefined();
});
