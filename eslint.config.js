import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-financesplit/**',
      'dist-visual-base/**',
      'dist-visual-head/**',
      'dist-visual-coverage/**',
      'dev-dist/**',
      'node_modules/**',
      'functions/lib/**',
      'functions/node_modules/**',
      'tools/firebase-cli/node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'test-results-visual/**',
      '.visual-baselines/**',
      '.visual-worktree-base/**',
      'visual-gallery/**',
      'coverage/**',
      'coverage-visual/**',
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['functions/src/accessPolicy.ts', 'functions/src/memberBatchCore.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['*'],
              message:
                'Shared functions/src pure core modules must remain ES2022 TypeScript with zero imports so both Cloud Functions and the static PWA can share them safely.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/__tests__/**', 'src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/functions/src/*',
                '!**/functions/src/accessPolicy',
                '!**/functions/src/memberBatchCore',
              ],
              message:
                'Browser code may only import pure functions/src/accessPolicy or functions/src/memberBatchCore (via src/domain/), never server modules.',
            },
          ],
        },
      ],
    },
  },
);
