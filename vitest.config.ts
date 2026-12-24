import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version?: string };

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '0.1.0'),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'functions/src/**/*.ts'],
      exclude: [
        '**/*.d.ts',
        'src/__tests__/**',
        'src/main.tsx',
        'src/domain/security/firestoreRuleEvaluator.ts',
        'src/components/TripSettingsPanel.tsx',
        // Server-only firebase-admin / onCall wrappers (covered by emulator suite, never imported in Vitest)
        'functions/src/index.ts',
        'functions/src/runtime.ts',
        'functions/src/policyCallable.ts',
      ],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: './coverage',
    },
  },
});
