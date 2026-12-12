import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};
const sha = process.env.GITHUB_SHA?.slice(0, 7);

// Mode "mock" builds the client with the in-browser mock backend (project site, PR
// previews); the default build talks to the real service on the same origin (AR-10).
export default defineConfig(({ mode }) => ({
  base: process.env.EMBARJO_BASE ?? './',
  plugins: [react()],
  define: {
    __BACKEND__: JSON.stringify(mode === 'mock' ? 'mock' : 'http'),
    __APP_VERSION__: JSON.stringify(sha ? `${pkg.version}+${sha}` : pkg.version),
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 4000,
    // Two pages over one backend, the analyst app and the stakeholder walkthrough (D-13),
    // plus the query lab, a standalone blog demonstrator with no backend (D-03).
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        walkthrough: fileURLToPath(new URL('./walkthrough.html', import.meta.url)),
        querylab: fileURLToPath(new URL('./querylab.html', import.meta.url)),
      },
    },
  },
  server: { port: 5173 },
}));
