import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'contracts',
      'synth',
      'mock',
      'client',
      { test: { name: 'tools', include: ['tools/tests/**/*.test.mjs'] } },
    ],
  },
});
