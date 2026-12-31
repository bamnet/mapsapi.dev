import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/', 'coverage/'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'innerHTML',
          message:
            'Use safe DOM helpers (src/dom.ts) or textContent instead of innerHTML.',
        },
        {
          property: 'outerHTML',
          message: 'Use safe DOM helpers instead of outerHTML.',
        },
        {
          property: 'insertAdjacentHTML',
          message: 'Use safe DOM helpers instead of insertAdjacentHTML.',
        },
        {
          object: 'document',
          property: 'write',
          message: 'Do not use document.write.',
        },
      ],
    },
  },
  {
    files: ['vite.config.ts', 'eslint.config.js'],
    languageOptions: {
      globals: globals.node,
    },
  },
  eslintConfigPrettier
);
