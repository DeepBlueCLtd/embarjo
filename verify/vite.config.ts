import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The build worker's blocking climatology read needs SharedArrayBuffer, which needs a
// cross-origin isolated page. Local servers send the headers; GitHub Pages cannot, so
// the page installs a service worker that adds them (decision record 0008).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  base: process.env.EMBARJO_BASE ?? './',
  plugins: [react()],
  resolve: {
    // The tour runs the analyst client's own state store, data layer and API module.
    alias: { '@client': here('../client/src') },
    dedupe: ['react', 'react-dom', 'zustand'],
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 4000,
    // Four pages over one backend: the tour, the two bench pages (EDR queries, filters),
    // and the plain backend check the contract tests drive.
    rollupOptions: {
      input: {
        tour: here('./index.html'),
        bench: here('./bench.html'),
        filters: here('./filters.html'),
        check: here('./check.html'),
      },
    },
  },
  server: { port: 5183, headers: isolation },
  preview: { port: 5183, headers: isolation },
});
