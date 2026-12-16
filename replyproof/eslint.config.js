// ESLint flat config.
// Tenant isolation rules follow Atlassian's "Tenant data isolation in Forge apps" guidance: Forge reuses warm
// runtimes across customers, so module-level state must be read-only or keyed by installation.
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

const TENANT = 'Tenant isolation: Forge reuses warm runtimes across customers. Keep module-level state read-only, or key it by installation.';
// Flags mutable module-level state: let/var, empty Set or any Map caches, and writes to globals. Read-only lookup
// tables such as new Set(['a', 'b']) and reading a global (globalThis.fetch) are fine.
const MODULE_DECL = ['Program > VariableDeclaration', 'Program > ExportNamedDeclaration > VariableDeclaration'];
const tenantIsolation = [
  ...MODULE_DECL.map((d) => ({ selector: `${d}[kind="let"]`, message: TENANT })),
  ...MODULE_DECL.map((d) => ({ selector: `${d}[kind="var"]`, message: TENANT })),
  ...MODULE_DECL.map((d) => ({ selector: `${d} > VariableDeclarator > NewExpression[callee.name=/^(Map|WeakMap|WeakSet)$/]`, message: TENANT })),
  ...MODULE_DECL.map((d) => ({ selector: `${d} > VariableDeclarator > NewExpression[callee.name="Set"][arguments.length=0]`, message: TENANT })),
  { selector: 'AssignmentExpression > MemberExpression.left[object.name=/^(globalThis|global)$/]', message: TENANT },
];

const quality = {
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
  eqeqeq: ['error', 'smart'],
  'prefer-const': 'error',
  'no-var': 'error',
  'no-throw-literal': 'error',
  'no-return-await': 'off',
  'object-shorthand': ['error', 'properties'],
};

export default [
  { ignores: ['node_modules/**', '.forge/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: { ...quality, 'no-restricted-syntax': ['error', ...tenantIsolation] },
  },
  {
    files: ['src/frontend/**/*.jsx'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser },
    },
    settings: { react: { version: '18.3' } },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs['recommended-latest'].rules,
      ...quality,
      'react/prop-types': 'off',
    },
  },
  {
    files: ['test/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: quality,
  },
];
