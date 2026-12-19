/**
 * A blocking HTTP read from the build worker interpreter to the service interpreter.
 *
 * The build worker reads climatology over HTTP in the middle of synchronous Python
 * (FR-27), and its code is not changed for the browser. So this thread posts the URL with
 * a SharedArrayBuffer and sleeps on it; the service thread writes the answer in and wakes
 * it. Layout: Int32[0] is 0 while waiting, then 1 + the body's length; Int32[1] is the
 * status; the body's UTF-8 bytes follow from byte 8.
 */
const HEADER = 8;
/** Room for one answer. A climatology cube for a trip is far smaller. */
export const ANSWER_BYTES = 32 * 1024 * 1024;

export function blockingGet(
  post: (m: { t: 'http'; url: string; buffer: SharedArrayBuffer }) => void,
  url: string,
): [number, string] {
  if (!self.crossOriginIsolated)
    throw new Error('the page is not cross-origin isolated, so there is no SharedArrayBuffer');
  const buffer = new SharedArrayBuffer(ANSWER_BYTES);
  const head = new Int32Array(buffer, 0, 2);
  post({ t: 'http', url, buffer });
  Atomics.wait(head, 0, 0);
  const length = head[0]! - 1;
  // TextDecoder does not take a view of shared memory: copy first.
  const body = new TextDecoder().decode(new Uint8Array(buffer, HEADER, length).slice());
  return [head[1]!, body];
}

export function answer(buffer: SharedArrayBuffer, status: number, body: Uint8Array): void {
  const head = new Int32Array(buffer, 0, 2);
  const room = buffer.byteLength - HEADER;
  let bytes = body;
  if (bytes.length > room) {
    status = 500;
    bytes = new TextEncoder().encode(
      JSON.stringify({ code: 'AnswerTooLarge', description: `${body.length} bytes` }),
    );
  }
  new Uint8Array(buffer, HEADER, bytes.length).set(bytes);
  head[1] = status;
  Atomics.store(head, 0, bytes.length + 1);
  Atomics.notify(head, 0);
}
