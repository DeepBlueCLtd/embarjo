import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

export default defineProject({
  resolve: { alias: { '@client': fileURLToPath(new URL('../client/src', import.meta.url)) } },
  test: { name: 'verify', include: ['src/**/*.test.ts', 'tests/**/*.test.ts'] },
});
