/**
 * A static server for the built verification page, sending the cross-origin isolation
 * headers (so no service worker is needed locally). Used by the contract tests against
 * the Pyodide target, and from the command line:
 *
 *   node verify/serve.mjs [folder] [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

/** Serve `root` on 127.0.0.1; port 0 picks a free one. Resolves to the URL and a close(). */
export function serve(root, port = 0) {
  const base = resolve(root);
  const server = createServer(async (req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
    if (path.endsWith(sep) || path.endsWith('/')) path = join(path, 'index.html');
    const file = join(base, path);
    try {
      if (!file.startsWith(base)) throw new Error('outside');
      const data = await readFile(file);
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
        'cache-control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  return new Promise((done) => {
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      done({ url, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [root = fileURLToPath(new URL('./dist', import.meta.url)), port = '5183'] =
    process.argv.slice(2);
  const { url } = await serve(root, Number(port));
  console.log(`verification page at ${url}`);
}
