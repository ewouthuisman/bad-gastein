// @ts-check
import { createRequire } from 'node:module';
import Module from 'node:module';

// typescript-eslint parses with the TypeScript JavaScript API, which TypeScript 7 (the native compiler this project
// builds with) no longer ships. Until typescript-eslint supports TypeScript 7, it gets TypeScript 6 under the alias
// `typescript-eslint-ts`: every `require('typescript')` made while linting goes there. `tsc -b` keeps using TypeScript 7.
const require = createRequire(import.meta.url);
const ts6 = require.resolve('typescript-eslint-ts');
const resolve = /** @type {any} */ (Module)._resolveFilename;
/** @type {any} */ (Module)._resolveFilename = function (
  /** @type {string} */ request,
  /** @type {unknown[]} */ ...rest
) {
  return request === 'typescript' ? ts6 : resolve.call(this, request, ...rest);
};

const { default: js } = await import('@eslint/js');
const { default: tseslint } = await import('typescript-eslint');
const { default: reactHooks } = await import('eslint-plugin-react-hooks');
const { default: globals } = await import('globals');
const { default: prettier } = await import('eslint-config-prettier');

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'public', 'node_modules', 'supabase/.temp', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['scripts/**', 'vite.config.ts', 'playwright.config.ts', 'e2e/**', '*.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['supabase/functions/**/*.ts'],
    languageOptions: { globals: { ...globals.denoBuiltin, Deno: 'readonly' } },
  },
  prettier,
);
