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
      'verify/public/pyodide/**',
      'verify/public/bundle/**',
      '**/.venv/**',
      'reports/**',
      '**/test-results/**',
      'playwright-report/**',
      'service/**',
      'helper/**',
      'launcher/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    // A file URL's pathname is not a usable path on Windows ('/D:/...'); the first
    // release build failed on it. Use fileURLToPath from node:url.
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[property.name='pathname'][object.type='NewExpression']:has(MetaProperty)",
          message: 'Use fileURLToPath(new URL(..., import.meta.url)); .pathname breaks on Windows.',
        },
      ],
    },
  },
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
      // Resetting local state when inputs change is used deliberately in a few places;
      // we do not run the React Compiler, so this stays a warning.
      'react-hooks/set-state-in-effect': 'warn',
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
