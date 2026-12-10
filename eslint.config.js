import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/vendor/**',
      '**/.venv/**',
      'reports/**',
      'test-results/**',
      'playwright-report/**',
      'service/**',
      'helper/**',
      'launcher/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-dynamic-delete': 'off',
    },
  },
  {
    files: ['client/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The contract is the seam: the client never reaches into mock internals (AGENTS.md).
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@embarjo/mock/*', '**/mock/src/**'],
              message: 'Use the transport; never import mock internals.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['mock/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@embarjo/client*', '**/client/src/**'],
              message: 'The mock must not import from the client.',
            },
          ],
        },
      ],
    },
  },
);
