import { defineConfig } from 'vite';

// The build worker's blocking climatology read needs SharedArrayBuffer, which needs a
// cross-origin isolated page. Local servers send the headers; GitHub Pages cannot, so
// the page installs a service worker that adds them (decision record 0008).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  base: process.env.EMBARJO_BASE ?? './',
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  server: { port: 5183, headers: isolation },
  preview: { port: 5183, headers: isolation },
});
