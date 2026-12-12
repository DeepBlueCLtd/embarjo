import { defineProject } from 'vitest/config';

export default defineProject({
  define: { __BACKEND__: JSON.stringify('mock') },
  test: { name: 'client', include: ['src/**/*.test.{ts,tsx}'], environment: 'jsdom' },
});
