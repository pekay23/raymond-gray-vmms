import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/.wrangler/**', '**/.vite/**', '**/generated/**'] },
  {
    files: ['**/*.{js,mjs}'],
    ...js.configs.recommended,
    languageOptions: { globals: { ...globals.node, ...globals.browser, Bun: "readonly", chrome: "readonly" } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }] },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.browser, Bun: "readonly", chrome: "readonly" } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  // Existing platform wrapper is compiled by Wrangler with separate worker types.
  { files: ['apps/api/src/container-worker.ts'], rules: { '@typescript-eslint/ban-ts-comment': 'off' } },
  // The payroll projection consumes legacy PostgreSQL row shapes.
  { files: ['apps/api/src/vehicle-payroll-calculations.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  // Input validation and ANSI stripping intentionally match control characters.
  { files: ['apps/api/src/routes.ts', 'scripts/vmms-release-377.mjs', 'scripts/vmms-release-p03.mjs',
    'scripts/vmms-release-p04.mjs', 'scripts/vmms-release-parts.mjs'], rules: { 'no-control-regex': 'off' } },
  // Existing initializers in projections and test harnesses are tracked for cleanup.
  { files: ['apps/api/src/work-order-source-reports.ts', 'apps/api/src/workshop.ts', 'apps/web/src/api.ts',
    'apps/web/src/pages/service-requests.tsx', 'apps/web/src/vehicle-billing-workspace.tsx',
    'scripts/evidence-browser-real-services.mjs', 'scripts/stage-monthly-sales-db.mjs'],
    rules: { 'no-useless-assignment': 'off' } },
  // Cleanup failures must fail the isolated evidence checks.
  { files: ['apps/api/test/evidence.test.ts', 'scripts/evidence-backup-drill.mjs'],
    rules: { 'no-unsafe-finally': 'off' } },
  { files: ['scripts/work-plan-browser.mjs'], rules: { 'preserve-caught-error': 'off' } },
);
