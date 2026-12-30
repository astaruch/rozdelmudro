import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyVersionBumpToManifests,
  inferBumpLevelFromCommits,
  parseBumpCliArgs,
  parseGitCommitRecords,
  planVersionBump,
} from '../../scripts/bump-version.mjs';
import { evaluateVersionBump } from '../../scripts/check-version-bump.mjs';
import {
  bumpSemver,
  classifyShippedChanges,
  collectChangedFilesAgainstBase,
  compareSemver,
  hasShippedPackageJsonChange,
  hasShippedPackageLockChange,
  hasVersionImpactBumpOnlyDirective,
  hasVersionImpactNoneDirective,
  isDirectShippedPath,
  parseSemver,
  resolveVersionComparisonContext,
} from '../../scripts/version-bump-lib.mjs';

function makePkg(
  version: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: 'rozdel-mudro',
    version,
    scripts: { build: 'tsc -b && vite build', test: 'vitest run' },
    dependencies: { react: '^19.0.0', firebase: '^13.4.0' },
    devDependencies: {
      eslint: '^10.16.0',
      vitest: '^5.1.2',
      vite: '^8.4.0',
      'vite-plugin-pwa': '^2.0.0',
      tailwindcss: '^4.3.5',
      '@tailwindcss/vite': '^4.3.5',
      '@vitejs/plugin-react': '^6.3.0',
      typescript: '^5.8.2',
    },
    overrides: { glob: '^14.0.2' },
    ...extra,
  };
}

function makeLock(
  version: string,
  extraPackages: Record<string, Record<string, unknown>> = {},
  rootOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: 'rozdel-mudro',
    version,
    lockfileVersion: 3,
    packages: {
      '': {
        name: 'rozdel-mudro',
        version,
        dependencies: { react: '^19.0.0', firebase: '^13.4.0' },
        devDependencies: {
          eslint: '^10.16.0',
          vite: '^8.4.0',
          'vite-plugin-pwa': '^2.0.0',
        },
        ...rootOverrides,
      },
      'node_modules/react': {
        version: '19.0.0',
        integrity: 'sha512-react',
      },
      'node_modules/firebase': {
        version: '13.4.0',
        integrity: 'sha512-firebase',
        dependencies: { '@firebase/firestore': '4.7.0' },
      },
      'node_modules/@firebase/firestore': {
        version: '4.7.0',
        integrity: 'sha512-firestore',
      },
      'node_modules/eslint': {
        version: '10.16.0',
        dev: true,
        integrity: 'sha512-eslint',
      },
      'node_modules/vite': {
        version: '8.4.0',
        dev: true,
        integrity: 'sha512-vite',
        dependencies: { rollup: '^4.30.0' },
        peerDependencies: { '@types/node': '^22.0.0' },
        peerDependenciesMeta: { '@types/node': { optional: true } },
      },
      'node_modules/@types/node': {
        version: '22.10.0',
        dev: true,
        integrity: 'sha512-types-node',
        dependencies: { 'undici-types': '~6.20.0' },
      },
      'node_modules/undici-types': {
        version: '6.20.0',
        dev: true,
        integrity: 'sha512-undici-types',
      },
      'node_modules/@types/react': {
        version: '19.3.3',
        devOptional: true,
        integrity: 'sha512-types-react',
        dependencies: { csstype: '^3.2.2' },
      },
      'node_modules/csstype': {
        version: '3.2.4',
        devOptional: true,
        integrity: 'sha512-csstype',
      },
      'node_modules/rollup': {
        version: '4.30.0',
        dev: true,
        integrity: 'sha512-rollup',
      },
      'node_modules/vite-plugin-pwa': {
        version: '2.0.0',
        dev: true,
        integrity: 'sha512-pwa',
        dependencies: { 'workbox-precaching': '^7.3.0' },
      },
      'node_modules/workbox-precaching': {
        version: '7.3.0',
        dev: true,
        integrity: 'sha512-workbox',
      },
      ...extraPackages,
    },
  };
}

describe('Shipped-bundle-aware client version guard (V0-V3)', () => {
  it('parses, compares, and bumps SemVer versions including prereleases', () => {
    expect(parseSemver('0.1.0')).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      prerelease: [],
      raw: '0.1.0',
    });
    expect(parseSemver('v0.1.0')).toBeNull();
    expect(parseSemver('0.1')).toBeNull();
    expect(parseSemver('01.0.0')).toBeNull();
    expect(parseSemver('0.1.0+build.1')).toBeNull();
    expect(parseSemver(' 0.1.0 ')).toBeNull();

    expect(compareSemver('0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.1', '0.1.0')).toBe(1);
    expect(compareSemver('0.2.0', '0.1.9')).toBe(1);
    expect(compareSemver('1.0.0', '0.99.99')).toBe(1);
    expect(compareSemver('0.1.0', '0.1.1')).toBe(-1);

    // Prerelease ordering per SemVer 2.0.0 §11
    expect(compareSemver('0.2.0-alpha.1', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0-alpha.1', '0.2.0-alpha.2')).toBe(-1);
    expect(compareSemver('0.2.0-alpha.2', '0.2.0-alpha.10')).toBe(-1);
    expect(compareSemver('0.2.0-1', '0.2.0-alpha')).toBe(-1);
    expect(compareSemver('0.2.0-alpha', '0.2.0-alpha.1')).toBe(-1);
    expect(compareSemver('0.2.0-beta', '0.2.0-alpha')).toBe(1);

    expect(bumpSemver('0.1.0', 'patch')).toBe('0.1.1');
    expect(bumpSemver('0.1.0', 'minor')).toBe('0.2.0');
    expect(bumpSemver('0.1.0', 'major')).toBe('1.0.0');
    expect(bumpSemver('0.2.0-rc.1', 'patch')).toBe('0.2.0');
    expect(bumpSemver('0.2.0-rc.1', 'minor')).toBe('0.2.0');
    expect(bumpSemver('0.2.1-rc.1', 'minor')).toBe('0.3.0');
    expect(bumpSemver('1.0.0-rc.1', 'major')).toBe('1.0.0');
  });

  it('classifies shipped vs non-shipped file paths accurately', () => {
    for (const shipped of [
      'index.html',
      'public/frame-buster.js',
      'public/icons/icon-192.png',
      'vite.config.ts',
      'tsconfig.json',
      'tsconfig.app.json',
      'src/App.tsx',
      'src/sw.ts',
      'src/styles/index.css',
      'src/i18n/onboardingStrings.ts',
      'src/domain/math/split.ts',
      'src/domain/security/accessPolicy.ts',
      'src/domain/memberBatch.ts',
      'functions/src/accessPolicy.ts',
      'functions/src/memberBatchCore.ts',
    ]) {
      expect(isDirectShippedPath(shipped), `expected shipped: ${shipped}`).toBe(true);
    }

    for (const nonShipped of [
      'src/__tests__/appUpdateAndChunkRecovery.test.tsx',
      'src/components/Foo.test.tsx',
      'src/domain/math/split.spec.ts',
      'src/domain/security/firestoreRuleEvaluator.ts',
      'src/domain/security/index.ts',
      'docs/SPEC.md',
      'README.md',
      'CONTRIBUTING.md',
      'AGENTS.md',
      'e2e/app-shell.spec.ts',
      'e2e-emulator/rules.test.ts',
      'scripts/check-version-bump.mjs',
      'functions/src/handlers.ts',
      'functions/package.json',
      'tools/firebase-cli/package.json',
      'firestore.rules',
      'firestore.indexes.json',
      'firebase.json',
      'tsconfig.node.json',
      '.github/workflows/ci.yml',
      '.agents/skills/pre-merge-gate/SKILL.md',
    ]) {
      expect(isDirectShippedPath(nonShipped), `expected non-shipped: ${nonShipped}`).toBe(false);
    }
  });

  it('inspects package.json and package-lock.json semantically without self-triggering on version/scripts/lint edits', () => {
    const basePkg = makePkg('0.1.0');
    const baseLock = makeLock('0.1.0');

    // Version-only bump, scripts-only edits, typescript (noEmit), and lint/test/types devDeps are NOT shipped changes
    const versionAndScriptsPkg = makePkg('0.2.0', {
      scripts: {
        build: 'tsc -b && vite build',
        test: 'vitest run',
        'check:version': 'node scripts/check-version-bump.mjs',
      },
      devDependencies: {
        ...(basePkg.devDependencies as Record<string, string>),
        eslint: '^10.17.0',
        vitest: '^5.2.0',
        typescript: '^5.9.0',
        '@types/react': '^19.4.0',
      },
    });
    const versionAndLintLock = makeLock('0.2.0', {
      'node_modules/eslint': {
        version: '10.17.0',
        dev: true,
        integrity: 'sha512-eslint-new',
      },
      'node_modules/@types/node': {
        version: '22.11.0',
        dev: true,
        integrity: 'sha512-types-node-new',
        dependencies: { 'undici-types': '~6.21.0' },
      },
      'node_modules/undici-types': {
        version: '6.21.0',
        dev: true,
        integrity: 'sha512-undici-types-new',
      },
      'node_modules/@types/react': {
        version: '19.4.0',
        devOptional: true,
        integrity: 'sha512-types-react-new',
        dependencies: { csstype: '^3.2.5' },
      },
      'node_modules/csstype': {
        version: '3.2.5',
        devOptional: true,
        integrity: 'sha512-csstype-new',
      },
    });
    expect(hasShippedPackageJsonChange(basePkg, versionAndScriptsPkg)).toBe(false);
    expect(hasShippedPackageLockChange(baseLock, versionAndLintLock)).toBe(false);

    // Runtime dependency, override, scripts.build, or build-toolchain devDep changes ARE shipped
    expect(
      hasShippedPackageJsonChange(
        basePkg,
        makePkg('0.1.0', {
          scripts: { build: 'tsc -b && vite build --mode staging', test: 'vitest run' },
        }),
      ),
    ).toBe(true);
    expect(
      hasShippedPackageJsonChange(
        basePkg,
        makePkg('0.1.0', { dependencies: { react: '^19.1.0', firebase: '^13.4.0' } }),
      ),
    ).toBe(true);
    expect(
      hasShippedPackageJsonChange(basePkg, makePkg('0.1.0', { overrides: { glob: '^14.1.0' } })),
    ).toBe(true);
    expect(
      hasShippedPackageJsonChange(
        basePkg,
        makePkg('0.1.0', {
          devDependencies: {
            ...(basePkg.devDependencies as Record<string, string>),
            vite: '^8.5.0',
          },
        }),
      ),
    ).toBe(true);
    expect(
      hasShippedPackageJsonChange(
        basePkg,
        makePkg('0.1.0', {
          devDependencies: {
            ...(basePkg.devDependencies as Record<string, string>),
            '@tailwindcss/vite': '^4.4.0',
          },
        }),
      ),
    ).toBe(true);

    // Lockfile runtime transitive change (!dev) IS shipped
    expect(
      hasShippedPackageLockChange(
        baseLock,
        makeLock('0.1.0', {
          'node_modules/@firebase/firestore': {
            version: '4.7.1',
            integrity: 'sha512-firestore-patched',
          },
        }),
      ),
    ).toBe(true);

    // Lockfile build-toolchain transitive change (reachable from vite / vite-plugin-pwa even with dev: true) IS shipped
    expect(
      hasShippedPackageLockChange(
        baseLock,
        makeLock('0.1.0', {
          'node_modules/workbox-precaching': {
            version: '7.3.1',
            dev: true,
            integrity: 'sha512-workbox-patched',
          },
        }),
      ),
    ).toBe(true);

    // Installed non-@types optional peer of vite (e.g., sass preprocessor) IS shipped if present
    const lockWithSass = makeLock('0.1.0', {
      'node_modules/vite': {
        version: '8.4.0',
        dev: true,
        integrity: 'sha512-vite',
        dependencies: { rollup: '^4.30.0' },
        peerDependencies: { '@types/node': '^22.0.0', sass: '^1.80.0' },
        peerDependenciesMeta: { '@types/node': { optional: true }, sass: { optional: true } },
      },
      'node_modules/sass': {
        version: '1.80.0',
        dev: true,
        integrity: 'sha512-sass-1',
      },
    });
    const lockWithUpdatedSass = makeLock('0.1.0', {
      'node_modules/vite': {
        version: '8.4.0',
        dev: true,
        integrity: 'sha512-vite',
        dependencies: { rollup: '^4.30.0' },
        peerDependencies: { '@types/node': '^22.0.0', sass: '^1.80.0' },
        peerDependenciesMeta: { '@types/node': { optional: true }, sass: { optional: true } },
      },
      'node_modules/sass': {
        version: '1.81.0',
        dev: true,
        integrity: 'sha512-sass-2',
      },
    });
    expect(hasShippedPackageLockChange(lockWithSass, lockWithUpdatedSass)).toBe(true);

    // Malformed or missing manifests fail closed as shipped
    expect(hasShippedPackageJsonChange(null, basePkg)).toBe(true);
    expect(hasShippedPackageLockChange(baseLock, null)).toBe(true);

    // Real repository package-lock.json check: types/lint/test packages never trigger false positives,
    // while real runtime and build-toolchain packages do.
    const realLock = JSON.parse(
      readFileSync(resolve(process.cwd(), 'package-lock.json'), 'utf8'),
    ) as { packages: Record<string, { version?: string }> };
    for (const nonShippedKey of [
      'node_modules/@types/node',
      'node_modules/undici-types',
      'node_modules/@types/react',
      'node_modules/csstype',
      'node_modules/eslint',
      'node_modules/vitest',
      'node_modules/typescript',
    ]) {
      const mutated = structuredClone(realLock);
      expect(mutated.packages[nonShippedKey], `expected ${nonShippedKey} in real lockfile`).toBeDefined();
      mutated.packages[nonShippedKey]!.version = '99.99.99';
      expect(
        hasShippedPackageLockChange(realLock, mutated),
        `expected non-shipped in real lockfile: ${nonShippedKey}`,
      ).toBe(false);
    }
    for (const shippedKey of ['node_modules/vite', 'node_modules/react']) {
      const mutated = structuredClone(realLock);
      expect(mutated.packages[shippedKey], `expected ${shippedKey} in real lockfile`).toBeDefined();
      mutated.packages[shippedKey]!.version = '99.99.99';
      expect(
        hasShippedPackageLockChange(realLock, mutated),
        `expected shipped in real lockfile: ${shippedKey}`,
      ).toBe(true);
    }
  });

  it('enforces V0 SemVer validity and package-lock.json synchronization', () => {
    const basePkg = makePkg('0.1.0');
    const baseLock = makeLock('0.1.0');

    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md'],
        basePkg,
        baseLock,
        headPkg: makePkg('v0.1.0'),
        headLock: makeLock('v0.1.0'),
      }).errors[0],
    ).toContain('V0');

    const desyncedTop = makeLock('0.1.0');
    desyncedTop.version = '0.2.0';
    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: desyncedTop,
      }).errors,
    ).toEqual([expect.stringContaining('top-level version')]);

    const desyncedRoot = makeLock('0.1.0');
    (desyncedRoot.packages as Record<string, Record<string, unknown>>)['']!.version = '0.2.0';
    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: desyncedRoot,
      }).errors,
    ).toEqual([expect.stringContaining('packages[""].version')]);

    // Missing basePkg MUST fail closed (V0), never return errors: []
    expect(
      evaluateVersionBump({
        changedFiles: ['src/App.tsx'],
        basePkg: null,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
      }).errors,
    ).toEqual([expect.stringContaining('missing or not valid SemVer (V0)')]);
  });

  it('enforces V1 (shipped changes require bump) and ignores Docs-Impact: none', () => {
    const basePkg = makePkg('0.1.0');
    const baseLock = makeLock('0.1.0');

    // Missing bump on src/** fails V1
    const failRes = evaluateVersionBump({
      changedFiles: ['src/App.tsx'],
      basePkg,
      baseLock,
      headPkg: makePkg('0.1.0'),
      headLock: makeLock('0.1.0'),
    });
    expect(failRes.shippedFiles).toEqual(['src/App.tsx']);
    expect(failRes.errors).toEqual([expect.stringContaining('(V1)')]);

    // Docs-Impact: none MUST NOT waive V1
    const docsWaiverRes = evaluateVersionBump({
      changedFiles: ['src/App.tsx'],
      basePkg,
      baseLock,
      headPkg: makePkg('0.1.0'),
      headLock: makeLock('0.1.0'),
      commitMessages: 'refactor(ui): tidy comments\n\nDocs-Impact: none (comments only)',
    });
    expect(docsWaiverRes.errors).toEqual([expect.stringContaining('(V1)')]);

    // Bumping version passes V1
    expect(
      evaluateVersionBump({
        changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.1'),
        headLock: makeLock('0.1.1'),
      }).errors,
    ).toEqual([]);

    // Explicit Version-Impact: none (<reason>) waives V1
    expect(
      evaluateVersionBump({
        changedFiles: ['src/App.tsx'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
        commitMessages: 'chore(ui): comment cleanup\n\nVersion-Impact: none (comments only)',
      }).errors,
    ).toEqual([]);
  });

  it('enforces V2 (non-shipped changes must not bump) and supports Version-Impact: bump-only', () => {
    const basePkg = makePkg('0.1.0');
    const baseLock = makeLock('0.1.0');

    // Docs/tests/CI/scripts/functions only with NO bump passes cleanly
    expect(
      evaluateVersionBump({
        changedFiles: [
          'docs/SPEC.md',
          'src/__tests__/appUpdateAndChunkRecovery.test.tsx',
          'src/domain/security/firestoreRuleEvaluator.ts',
          'functions/src/handlers.ts',
          '.github/workflows/ci.yml',
          'package.json',
        ],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0', {
          scripts: {
            build: 'tsc -b && vite build',
            test: 'vitest run',
            'check:version': 'node x',
          },
        }),
        headLock: makeLock('0.1.0'),
      }).errors,
    ).toEqual([]);

    // Non-shipped PR with accidental bump fails V2
    const accidentalBump = evaluateVersionBump({
      changedFiles: ['docs/SPEC.md', 'package.json', 'package-lock.json'],
      basePkg,
      baseLock,
      headPkg: makePkg('0.2.0'),
      headLock: makeLock('0.2.0'),
    });
    expect(accidentalBump.shippedFiles).toEqual([]);
    expect(accidentalBump.errors).toEqual([expect.stringContaining('(V2)')]);

    // Version-Impact: none does NOT waive V2
    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md', 'package.json', 'package-lock.json'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        commitMessages: 'docs: update\n\nVersion-Impact: none (wrong directive)',
      }).errors,
    ).toEqual([expect.stringContaining('(V2)')]);

    // Version-Impact: bump-only (<reason>) waives V2 (e.g., catch-up release)
    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md', 'package.json', 'package-lock.json'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        commitMessages:
          'chore(release): bump client version to 0.2.0\n\nVersion-Impact: bump-only (catch-up for PR #6)',
      }).errors,
    ).toEqual([]);
  });

  it('enforces V3 monotonicity unconditionally and catches stale-base collisions without false positives on docs branches', () => {
    const basePkg = makePkg('0.2.0');
    const baseLock = makeLock('0.2.0');

    // Decreasing version fails V3 even when bypassVersionGuard or directives are present
    const decrease = evaluateVersionBump({
      changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
      basePkg,
      baseLock,
      headPkg: makePkg('0.1.0'),
      headLock: makeLock('0.1.0'),
      commitMessages:
        'revert: rollback\n\nVersion-Impact: none (revert)\nVersion-Impact: bump-only (revert)',
      bypassVersionGuard: true,
    });
    expect(decrease.errors).toEqual([expect.stringContaining('(V3)')]);

    // Stale-base collision: branch bumped 0.1.0 -> 0.2.0 while origin/main is already 0.2.0
    const collision = evaluateVersionBump({
      changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
      basePkg: makePkg('0.1.0'),
      baseLock: makeLock('0.1.0'),
      headPkg: makePkg('0.2.0'),
      headLock: makeLock('0.2.0'),
      mainTipPkg: makePkg('0.2.0'),
      mainTipLabel: 'origin/main',
    });
    expect(collision.errors).toEqual([expect.stringContaining('collides with or trails origin/main')]);

    // Stale docs-only branch (0.1.0 === base 0.1.0) when origin/main moved to 0.2.0 MUST pass (no false V3/collision)
    const staleDocs = evaluateVersionBump({
      changedFiles: ['docs/SPEC.md'],
      basePkg: makePkg('0.1.0'),
      baseLock: makeLock('0.1.0'),
      headPkg: makePkg('0.1.0'),
      headLock: makeLock('0.1.0'),
      mainTipPkg: makePkg('0.2.0'),
      mainTipLabel: 'origin/main',
    });
    expect(staleDocs.errors).toEqual([]);
  });

  it('parses Version-Impact directives strictly and resolves git comparison ranges accurately', () => {
    expect(hasVersionImpactNoneDirective('Version-Impact: none (comments only)')).toBe(true);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (comments only).')).toBe(true);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (JSDoc only (no emit))')).toBe(true);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (no)')).toBe(false);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (     )')).toBe(false);
    expect(hasVersionImpactNoneDirective('Version-Impact: none\n(multi line)')).toBe(false);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (example) waives V1')).toBe(false);
    expect(hasVersionImpactNoneDirective('Version-Impact: none (example) (extra)')).toBe(false);
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only (PR #6 catch-up)')).toBe(
      true,
    );
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only (PR #6 catch-up).')).toBe(
      true,
    );
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only ()')).toBe(false);
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only (   )')).toBe(false);
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only\n(multi line)')).toBe(
      false,
    );
    expect(hasVersionImpactBumpOnlyDirective('Version-Impact: bump-only (catch-up) note')).toBe(
      false,
    );

    // Malformed Version-Impact line surfaces a clear parse hint alongside V1 failure
    expect(
      evaluateVersionBump({
        changedFiles: ['src/App.tsx'],
        basePkg: makePkg('0.1.0'),
        baseLock: makeLock('0.1.0'),
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
        commitMessages: 'chore: cleanup\n\nVersion-Impact: none (no)',
      }).errors[0],
    ).toContain('ignored malformed directive line');

    // Waived evaluations report waivedBy for CI audit-trail logging
    expect(
      evaluateVersionBump({
        changedFiles: ['docs/SPEC.md', 'package.json', 'package-lock.json'],
        basePkg: makePkg('0.1.0'),
        baseLock: makeLock('0.1.0'),
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        commitMessages: 'chore(release): catch-up\n\nVersion-Impact: bump-only (PR #6 catch-up)',
      }),
    ).toMatchObject({ errors: [], waivedBy: 'Version-Impact: bump-only' });

    expect(
      classifyShippedChanges({
        changedFiles: ['./src/App.tsx', 'src\\App.tsx', 'docs/SPEC.md'],
      }),
    ).toEqual({
      shippedFiles: ['src/App.tsx'],
      nonShippedFiles: ['docs/SPEC.md'],
    });

    // Real temporary git repo integration test for resolveVersionComparisonContext
    const repoDir = mkdtempSync(join(tmpdir(), 'rm-version-ctx-'));
    try {
      const git = (args: string[]) =>
        execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
      git(['init', '-b', 'main']);
      git(['config', 'user.name', 'Test']);
      git(['config', 'user.email', 'test@users.noreply.github.com']);

      writeFileSync(join(repoDir, 'package.json'), JSON.stringify(makePkg('0.1.0'), null, 2));
      writeFileSync(join(repoDir, 'package-lock.json'), JSON.stringify(makeLock('0.1.0'), null, 2));
      git(['add', '.']);
      git(['commit', '-m', 'chore: initial']);
      const sha1 = git(['rev-parse', 'HEAD']);

      // Cut a fresh feature branch with 0 commits ahead of main: range must be null (never re-audit main!)
      git(['checkout', '-b', 'feat/new-work']);
      const freshBranchCtx = resolveVersionComparisonContext(repoDir);
      expect(freshBranchCtx.baseRef).toBe(sha1);
      expect(freshBranchCtx.range).toBeNull();

      // Add a commit on feature branch: range is sha1..HEAD
      writeFileSync(join(repoDir, 'README.md'), 'hello\n');
      git(['add', 'README.md']);
      git(['commit', '-m', 'docs: add readme']);
      const branchCtx = resolveVersionComparisonContext(repoDir);
      expect(branchCtx.baseRef).toBe(sha1);
      expect(branchCtx.range).toBe(`${sha1}..HEAD`);

      // Explicit all-zero SHA is ignored and falls back to branch merge-base
      const zeroShaCtx = resolveVersionComparisonContext(repoDir, {
        explicitBaseRef: '0000000000000000000000000000000000000000',
      });
      expect(zeroShaCtx.baseRef).toBe(sha1);

      // Explicit valid SHA resolves directly
      const explicitCtx = resolveVersionComparisonContext(repoDir, { explicitBaseRef: sha1 });
      expect(explicitCtx.baseRef).toBe(sha1);
      expect(explicitCtx.range).toBe(`${sha1}..HEAD`);

      // Dirty working tree on main compares against HEAD with range === null (no stale commit waiver)
      git(['checkout', 'main']);
      writeFileSync(join(repoDir, 'README.md'), 'dirty\n');
      const dirtyMainCtx = resolveVersionComparisonContext(repoDir);
      expect(dirtyMainCtx.baseRef).toBe(sha1);
      expect(dirtyMainCtx.range).toBeNull();

      // Advance main to a second commit (0.2.0), then cut a 0-commit feature branch at stale ancestor sha1
      rmSync(join(repoDir, 'README.md'), { force: true });
      writeFileSync(join(repoDir, 'package.json'), JSON.stringify(makePkg('0.2.0'), null, 2));
      writeFileSync(join(repoDir, 'package-lock.json'), JSON.stringify(makeLock('0.2.0'), null, 2));
      git(['add', 'package.json', 'package-lock.json']);
      git(['commit', '-m', 'chore(release): bump to 0.2.0']);

      git(['checkout', '-b', 'feat/stale-zero-commit', sha1]);
      const staleCleanCtx = resolveVersionComparisonContext(repoDir);
      expect(staleCleanCtx).toEqual({
        baseRef: sha1,
        range: null,
        mainTipRef: 'main',
        isOnMain: false,
      });

      writeFileSync(join(repoDir, 'README.md'), 'uncommitted\n');
      const staleDirtyCtx = resolveVersionComparisonContext(repoDir);
      expect(staleDirtyCtx).toEqual({
        baseRef: sha1,
        range: null,
        mainTipRef: 'main',
        isOnMain: false,
      });
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('allows an authentic non-shallow root commit on main with valid V0 manifests, while failing closed on mismatch, shallow clones, or unresolvable explicit base', () => {
    const scriptPath = resolve(process.cwd(), 'scripts/check-version-bump.mjs');
    const rootRepo = mkdtempSync(join(tmpdir(), 'rm-ver-root-'));
    const shallowRepo = mkdtempSync(join(tmpdir(), 'rm-ver-shallow-'));
    const runCheck = (cwd: string, versionBaseRef?: string) => {
      try {
        const stdout = execFileSync(process.execPath, [scriptPath], {
          cwd,
          encoding: 'utf8',
          env: {
            ...process.env,
            VERSION_BASE_REF: versionBaseRef ?? '',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { exitCode: 0, output: stdout };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return {
          exitCode: e.status ?? 1,
          output: `${e.stdout ?? ''}${e.stderr ?? ''}`,
        };
      }
    };
    const gitIn = (cwd: string, args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();

    try {
      gitIn(rootRepo, ['init', '-b', 'main']);
      gitIn(rootRepo, ['config', 'user.name', 'Test User']);
      gitIn(rootRepo, ['config', 'user.email', 'test@example.com']);
      writeFileSync(join(rootRepo, 'package.json'), JSON.stringify(makePkg('1.0.0'), null, 2));
      writeFileSync(join(rootRepo, 'package-lock.json'), JSON.stringify(makeLock('1.0.0'), null, 2));
      gitIn(rootRepo, ['add', 'package.json', 'package-lock.json']);
      gitIn(rootRepo, ['commit', '-m', 'chore: initial public release']);

      // Empty VERSION_BASE_REF passes V0
      const emptyBase = runCheck(rootRepo, '');
      expect(emptyBase.exitCode).toBe(0);
      expect(emptyBase.output).toContain('initial root commit 1.0.0; V0 verified');

      // All-zero VERSION_BASE_REF (GitHub first push to main) passes V0
      const zeroBase = runCheck(rootRepo, '0000000000000000000000000000000000000000');
      expect(zeroBase.exitCode).toBe(0);
      expect(zeroBase.output).toContain('initial root commit 1.0.0; V0 verified');

      // Unresolvable non-zero VERSION_BASE_REF must still fail closed
      const badExplicit = runCheck(rootRepo, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
      expect(badExplicit.exitCode).toBe(1);
      expect(badExplicit.output).toContain('could not be resolved (fail-closed)');

      // Mismatched lockfile version on authentic root commit must fail V0
      writeFileSync(join(rootRepo, 'package-lock.json'), JSON.stringify(makeLock('0.5.0'), null, 2));
      const mismatch = runCheck(rootRepo, '');
      expect(mismatch.exitCode).toBe(1);
      expect(mismatch.output).toContain('(V0)');

      // Restore valid lockfile and add a second commit, then shallow clone depth=1
      writeFileSync(join(rootRepo, 'package-lock.json'), JSON.stringify(makeLock('1.0.0'), null, 2));
      writeFileSync(join(rootRepo, 'README.md'), 'second\n');
      gitIn(rootRepo, ['add', 'README.md']);
      gitIn(rootRepo, ['commit', '-m', 'docs: add readme']);

      gitIn(shallowRepo, ['clone', '--depth', '1', `file://${rootRepo}`, '.']);
      const shallowResult = runCheck(shallowRepo, '');
      expect(shallowResult.exitCode).toBe(1);
      expect(shallowResult.output).toContain('could not be resolved (fail-closed)');
    } finally {
      rmSync(rootRepo, { recursive: true, force: true });
      rmSync(shallowRepo, { recursive: true, force: true });
    }
  });
});

describe('Idempotent client version:bump helper', () => {
  it('parses CLI flags and rejects unknown or conflicting arguments', () => {
    expect(parseBumpCliArgs([])).toEqual({ mode: 'auto', dryRun: false, force: false });
    expect(parseBumpCliArgs(['--', 'minor', '--dry-run'])).toEqual({
      mode: 'minor',
      dryRun: true,
      force: false,
    });
    expect(parseBumpCliArgs(['--major', '--force'])).toEqual({
      mode: 'major',
      dryRun: false,
      force: true,
    });
    expect(parseBumpCliArgs(['--patch', '--bump-only'])).toEqual({
      mode: 'patch',
      dryRun: false,
      force: true,
    });
    expect(() => parseBumpCliArgs(['--minor', '--patch'])).toThrow(/Conflicting bump levels/);
    expect(() => parseBumpCliArgs(['--wat'])).toThrow(/Unknown argument/);
  });

  it('infers minor only from frontend/shipped feat commits and keeps 0.x breaking changes at minor unless explicit major', () => {
    // Fix on shipped file -> patch
    expect(
      inferBumpLevelFromCommits(
        [{ sha: '1', subject: 'fix(ui): align padding', body: '', files: ['src/App.tsx'] }],
        { baseVersion: '0.1.0' },
      ),
    ).toBe('patch');

    // Backend/CI feat + frontend fix -> patch (non-shipped feat must NOT bump client minor!)
    expect(
      inferBumpLevelFromCommits(
        [
          {
            sha: '1',
            subject: 'feat(functions): add push debounce',
            body: '',
            files: ['functions/src/pushTrigger.ts'],
          },
          {
            sha: '2',
            subject: 'feat(ci): add check:version',
            body: '',
            files: ['.github/workflows/ci.yml', 'package.json'],
          },
          { sha: '3', subject: 'fix(ui): fix focus trap', body: '', files: ['src/App.tsx'] },
        ],
        { baseVersion: '0.1.0', overallShippedFiles: ['src/App.tsx'] },
      ),
    ).toBe('patch');

    // Frontend feat -> minor
    expect(
      inferBumpLevelFromCommits(
        [
          {
            sha: '1',
            subject: 'feat(onboarding): add 2-step invite flow',
            body: '',
            files: ['src/components/InviteJoinView.tsx'],
          },
        ],
        { baseVersion: '0.1.0' },
      ),
    ).toBe('minor');

    // Breaking change in 0.x stays minor (requires explicit --major for 1.0.0); in >=1.x promotes to major
    expect(
      inferBumpLevelFromCommits(
        [
          {
            sha: '1',
            subject: 'feat(ui)!: overhaul navigation',
            body: '',
            files: ['src/App.tsx'],
          },
        ],
        { baseVersion: '0.2.0' },
      ),
    ).toBe('minor');
    expect(
      inferBumpLevelFromCommits(
        [
          {
            sha: '1',
            subject: 'refactor(ui): new hash routes',
            body: 'BREAKING CHANGE: old routes removed',
            files: ['src/App.tsx'],
          },
        ],
        { baseVersion: '1.2.0' },
      ),
    ).toBe('major');

    // Uncommitted shipped edits with zero commits default to patch
    expect(inferBumpLevelFromCommits([], { baseVersion: '0.2.0' })).toBe('patch');
  });

  it('plans base-relative idempotent bumps, respects V2 no-op skip, and recomputes above a newer main tip', () => {
    const basePkg = makePkg('0.1.0');
    const baseLock = makeLock('0.1.0');

    // Non-shipped branch skips without --force (protects V2)
    expect(
      planVersionBump({
        changedFiles: ['docs/SPEC.md'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
      }),
    ).toMatchObject({ action: 'skip-no-shipped', nextVersion: '0.1.0', level: null });

    // Stale non-shipped branch (base 0.1.0, mainTip 0.2.0) reports merge-base 0.1.0 (not mainTip 0.2.0)
    // so clean stale branches stay silent and accidentally bumped branches are still flagged.
    expect(
      planVersionBump({
        changedFiles: ['docs/SPEC.md'],
        basePkg: makePkg('0.1.0'),
        baseLock: makeLock('0.1.0'),
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
        mainTipPkg: makePkg('0.2.0'),
      }),
    ).toMatchObject({
      action: 'skip-no-shipped',
      baseVersion: '0.1.0',
      currentVersion: '0.1.0',
      nextVersion: '0.1.0',
    });
    expect(
      planVersionBump({
        changedFiles: ['docs/SPEC.md', 'package.json', 'package-lock.json'],
        basePkg: makePkg('0.1.0'),
        baseLock: makeLock('0.1.0'),
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        mainTipPkg: makePkg('0.2.0'),
      }),
    ).toMatchObject({
      action: 'skip-no-shipped',
      baseVersion: '0.1.0',
      currentVersion: '0.2.0',
      nextVersion: '0.1.0',
    });

    // Non-shipped branch with --force --minor plans intentional catch-up bump
    expect(
      planVersionBump({
        mode: 'minor',
        force: true,
        changedFiles: ['docs/SPEC.md'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.1.0'),
        headLock: makeLock('0.1.0'),
      }),
    ).toMatchObject({ action: 'bump', baseVersion: '0.1.0', nextVersion: '0.2.0', level: 'minor' });

    // Already bumped to 0.2.0 -> idempotent noop (never double-bumps to 0.3.0)
    expect(
      planVersionBump({
        changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        commits: [{ sha: '1', subject: 'feat(ui): add banner', body: '', files: ['src/App.tsx'] }],
      }),
    ).toMatchObject({ action: 'noop-already-bumped', baseVersion: '0.1.0', nextVersion: '0.2.0' });

    // Newer mainTipPkg (0.2.0) causes base-relative recomputation to 0.3.0
    expect(
      planVersionBump({
        changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
        basePkg,
        baseLock,
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
        mainTipPkg: makePkg('0.2.0'),
        commits: [{ sha: '1', subject: 'feat(ui): add banner', body: '', files: ['src/App.tsx'] }],
      }),
    ).toMatchObject({ action: 'bump', baseVersion: '0.2.0', nextVersion: '0.3.0', level: 'minor' });

    // Explicit major jumps 0.2.0 -> 1.0.0
    expect(
      planVersionBump({
        mode: 'major',
        changedFiles: ['src/App.tsx'],
        basePkg: makePkg('0.2.0'),
        baseLock: makeLock('0.2.0'),
        headPkg: makePkg('0.2.0'),
        headLock: makeLock('0.2.0'),
      }),
    ).toMatchObject({ action: 'bump', nextVersion: '1.0.0', level: 'major' });

    // Auto mode MUST preserve an already-higher manual version (e.g. 1.0.0 on a fix: branch) instead of downgrading
    expect(
      planVersionBump({
        mode: 'auto',
        changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
        basePkg: makePkg('0.2.0'),
        baseLock: makeLock('0.2.0'),
        headPkg: makePkg('1.0.0'),
        headLock: makeLock('1.0.0'),
        commits: [{ sha: '1', subject: 'fix(ui): polish', body: '', files: ['src/App.tsx'] }],
      }),
    ).toMatchObject({
      action: 'noop-already-bumped',
      nextVersion: '1.0.0',
      preservedHigherManualVersion: true,
    });

    // If package.json is manually bumped to 1.0.0 while lockfile lags at 0.2.0, auto mode syncs lockfile to 1.0.0 without downgrading
    expect(
      planVersionBump({
        mode: 'auto',
        changedFiles: ['src/App.tsx', 'package.json'],
        basePkg: makePkg('0.2.0'),
        baseLock: makeLock('0.2.0'),
        headPkg: makePkg('1.0.0'),
        headLock: makeLock('0.2.0'),
        commits: [{ sha: '1', subject: 'fix(ui): polish', body: '', files: ['src/App.tsx'] }],
      }),
    ).toMatchObject({
      action: 'bump',
      nextVersion: '1.0.0',
      preservedHigherManualVersion: true,
    });

    // Explicit --patch overrides back to exact base-relative patch level when intentionally requested
    expect(
      planVersionBump({
        mode: 'patch',
        changedFiles: ['src/App.tsx', 'package.json', 'package-lock.json'],
        basePkg: makePkg('0.2.0'),
        baseLock: makeLock('0.2.0'),
        headPkg: makePkg('1.0.0'),
        headLock: makeLock('1.0.0'),
      }),
    ).toMatchObject({
      action: 'bump',
      nextVersion: '0.2.1',
      preservedHigherManualVersion: false,
    });
  });

  it('atomically updates ONLY root package.json and package-lock.json version fields and leaves functions/package.json byte-identical', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'rm-version-write-'));
    try {
      mkdirSync(join(tmpDir, 'functions'), { recursive: true });
      writeFileSync(
        join(tmpDir, 'package.json'),
        `${JSON.stringify(makePkg('0.1.0'), null, 2)}\n`,
      );
      writeFileSync(
        join(tmpDir, 'package-lock.json'),
        `${JSON.stringify(makeLock('0.1.0'), null, 2)}\n`,
      );
      const originalFunctionsPkg = `${JSON.stringify({ name: 'functions', version: '3.0.0-alpha.0' }, null, 2)}\n`;
      writeFileSync(join(tmpDir, 'functions/package.json'), originalFunctionsPkg);

      const first = applyVersionBumpToManifests(tmpDir, '0.2.0');
      expect(first).toEqual({ changed: true, updatedFiles: ['package.json', 'package-lock.json'] });

      const updatedPkg = JSON.parse(readFileSync(join(tmpDir, 'package.json'), 'utf8')) as {
        version: string;
        scripts: Record<string, string>;
      };
      const updatedLock = JSON.parse(readFileSync(join(tmpDir, 'package-lock.json'), 'utf8')) as {
        version: string;
        packages: Record<string, { version?: string }>;
      };
      expect(updatedPkg.version).toBe('0.2.0');
      expect(updatedLock.version).toBe('0.2.0');
      expect(updatedLock.packages['']?.version).toBe('0.2.0');
      expect(readFileSync(join(tmpDir, 'functions/package.json'), 'utf8')).toBe(
        originalFunctionsPkg,
      );

      // Second invocation is an exact no-op
      expect(applyVersionBumpToManifests(tmpDir, '0.2.0')).toEqual({
        changed: false,
        updatedFiles: [],
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs bump-version.mjs and check-version-bump.mjs end-to-end against a real git branch idempotently', () => {
    const repoRoot = resolve(process.cwd());
    const bumpScript = resolve(repoRoot, 'scripts/bump-version.mjs');
    const checkScript = resolve(repoRoot, 'scripts/check-version-bump.mjs');
    const repoDir = mkdtempSync(join(tmpdir(), 'rm-version-e2e-'));
    try {
      const git = (args: string[]) =>
        execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
      git(['init', '-b', 'main']);
      git(['config', 'user.name', 'Test']);
      git(['config', 'user.email', 'test@users.noreply.github.com']);

      mkdirSync(join(repoDir, 'src'), { recursive: true });
      writeFileSync(
        join(repoDir, 'package.json'),
        `${JSON.stringify(makePkg('0.1.0'), null, 2)}\n`,
      );
      writeFileSync(
        join(repoDir, 'package-lock.json'),
        `${JSON.stringify(makeLock('0.1.0'), null, 2)}\n`,
      );
      writeFileSync(join(repoDir, 'src/App.tsx'), 'export const App = () => null;\n');
      git(['add', '.']);
      git(['commit', '-m', 'chore: initial']);

      git(['checkout', '-b', 'feat/awesome-ui']);
      writeFileSync(join(repoDir, 'src/App.tsx'), 'export const App = () => "v2";\n');
      git(['add', 'src/App.tsx']);
      git(['commit', '-m', 'feat(ui): awesome new view']);

      // Before bumping, check:version MUST fail (V1)
      let failedBeforeBump = false;
      try {
        execFileSync(process.execPath, [checkScript], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        failedBeforeBump = true;
      }
      expect(failedBeforeBump).toBe(true);

      // Run bump-version twice -> bumps 0.1.0 -> 0.2.0 once and stays idempotent on second run
      const out1 = execFileSync(process.execPath, [bumpScript], {
        cwd: repoDir,
        encoding: 'utf8',
      });
      expect(out1).toContain('0.1.0 -> 0.2.0');
      const out2 = execFileSync(process.execPath, [bumpScript], {
        cwd: repoDir,
        encoding: 'utf8',
      });
      expect(out2).toContain('already synced at 0.2.0');

      // After bumping, check:version MUST pass
      const checkOut = execFileSync(process.execPath, [checkScript], {
        cwd: repoDir,
        encoding: 'utf8',
      });
      expect(checkOut).toContain('Client Version Bump Check passed (0.2.0 vs base 0.1.0');

      // Verify parseGitCommitRecords handles empty and multi-commit multiline BREAKING CHANGE logs
      expect(parseGitCommitRecords('')).toEqual([]);
      const parsedCommits = parseGitCommitRecords(
        `\x1eaaa111\x1ffix(ui): small tweak\x1fBody line 1\nBody line 2\x1d\nsrc/App.tsx\n\n` +
          `\x1ebbb222\x1frefactor(router): new routes\x1fDetails here\n\nBREAKING CHANGE: removed legacy route\x1d\nsrc/sync/hashRouter.ts\ndocs/SPEC.md\n`,
      );
      expect(parsedCommits).toEqual([
        {
          sha: 'aaa111',
          subject: 'fix(ui): small tweak',
          body: 'Body line 1\nBody line 2',
          files: ['src/App.tsx'],
        },
        {
          sha: 'bbb222',
          subject: 'refactor(router): new routes',
          body: 'Details here\n\nBREAKING CHANGE: removed legacy route',
          files: ['src/sync/hashRouter.ts', 'docs/SPEC.md'],
        },
      ]);
      expect(inferBumpLevelFromCommits(parsedCommits, { baseVersion: '1.0.0' })).toBe('major');

      // Commit the bump and merge into main with --no-ff, then verify VERSION_BASE_REF=beforeMainSha
      git(['add', 'package.json', 'package-lock.json']);
      git(['commit', '-m', 'chore(release): bump client version to 0.2.0']);
      git(['checkout', 'main']);
      const beforeMainSha = git(['rev-parse', 'HEAD']);
      git(['merge', '--no-ff', 'feat/awesome-ui', '-m', 'Merge pull request #99 from feat/awesome-ui']);
      const mergeCheckOut = execFileSync(process.execPath, [checkScript], {
        cwd: repoDir,
        encoding: 'utf8',
        env: { ...process.env, VERSION_BASE_REF: beforeMainSha },
      });
      expect(mergeCheckOut).toContain('Client Version Bump Check passed (0.2.0 vs base 0.1.0');
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('detects shipped files moved out of public/ or src/ via --no-renames and fails closed on invalid git diff refs', () => {
    const repoRoot = resolve(process.cwd());
    const bumpScript = resolve(repoRoot, 'scripts/bump-version.mjs');
    const checkScript = resolve(repoRoot, 'scripts/check-version-bump.mjs');
    const repoDir = mkdtempSync(join(tmpdir(), 'rm-version-rename-'));
    try {
      const git = (args: string[]) =>
        execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();
      git(['init', '-b', 'main']);
      git(['config', 'user.name', 'Test']);
      git(['config', 'user.email', 'test@users.noreply.github.com']);

      mkdirSync(join(repoDir, 'public'), { recursive: true });
      mkdirSync(join(repoDir, 'docs'), { recursive: true });
      writeFileSync(
        join(repoDir, 'package.json'),
        `${JSON.stringify(makePkg('0.2.0'), null, 2)}\n`,
      );
      writeFileSync(
        join(repoDir, 'package-lock.json'),
        `${JSON.stringify(makeLock('0.2.0'), null, 2)}\n`,
      );
      writeFileSync(join(repoDir, 'public/robots.txt'), 'User-agent: *\nDisallow:\n');
      git(['add', '.']);
      git(['commit', '-m', 'chore: initial']);
      const baseSha = git(['rev-parse', 'HEAD']);

      git(['checkout', '-b', 'refactor/move-asset']);
      git(['mv', 'public/robots.txt', 'docs/robots.txt']);
      git(['commit', '-m', 'refactor: move robots asset to docs']);

      // --no-renames must emit BOTH deleted public/robots.txt and added docs/robots.txt
      const changed = collectChangedFilesAgainstBase(repoDir, baseSha);
      expect(changed).toContain('public/robots.txt');
      expect(changed).toContain('docs/robots.txt');

      // check:version MUST fail V1 because a shipped public/ file was removed
      let failedV1 = false;
      try {
        execFileSync(process.execPath, [checkScript], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        failedV1 = true;
      }
      expect(failedV1).toBe(true);

      // version:bump detects the shipped change and bumps patch 0.2.0 -> 0.2.1
      const bumpOut = execFileSync(process.execPath, [bumpScript], {
        cwd: repoDir,
        encoding: 'utf8',
      });
      expect(bumpOut).toContain('0.2.0 -> 0.2.1');

      // Filenames containing quotes or tabs are never C-quoted thanks to -z NUL splitting
      const weirdRel = 'public/we"ird\tname.txt';
      writeFileSync(join(repoDir, weirdRel), 'hello\n');
      const changedWithWeird = collectChangedFilesAgainstBase(repoDir, baseSha);
      expect(changedWithWeird).toContain(weirdRel);
      expect(isDirectShippedPath(weirdRel)).toBe(true);

      // Invalid base ref fails closed (throws instead of returning [])
      expect(() => collectChangedFilesAgainstBase(repoDir, 'nonexistent-ref-deadbeef')).toThrow(
        /Failed to inspect changed files/,
      );
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('enforces CI, release-tag isolation, and Pages deploy version traceability workflow contracts', () => {
    const repoRoot = resolve(process.cwd());
    const ciWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const deployPagesWorkflow = readFileSync(
      resolve(repoRoot, '.github/workflows/deploy-pages.yml'),
      'utf8',
    );
    const tagWorkflow = readFileSync(
      resolve(repoRoot, '.github/workflows/tag-release.yml'),
      'utf8',
    );

    // ci.yml runs check:version on pull_request and push:main (push triggers on main only)
    expect(ciWorkflow).toContain('npm run check:version');
    expect(ciWorkflow).toContain(
      "if: github.event_name == 'pull_request' || github.ref == 'refs/heads/main'",
    );
    expect(ciWorkflow).toContain(
      "VERSION_BASE_REF: ${{ github.event_name == 'push' && github.event.before || '' }}",
    );

    // deploy-pages.yml must NOT block production deploys on check:version, but DOES append (vX.Y.Z)
    expect(deployPagesWorkflow).not.toContain('check:version');
    expect(deployPagesWorkflow).toContain('app_version: ${{ steps.app-version.outputs.value }}');
    expect(deployPagesWorkflow).toContain('APP_VERSION: ${{ needs.build.outputs.app_version }}');
    expect(deployPagesWorkflow).toContain(
      'publish rozdelmudro@${SOURCE_SHA:0:7} (v${APP_VERSION})',
    );

    // tag-release.yml stays strictly isolated: top-level read-only, job-level contents: write only,
    // zero top-level or job-level concurrency group, zero setup-node / npm install, SHA-pinned checkout,
    // tokenless version-resolution step importing repo code before GH_TOKEN is exposed strictly to gh api,
    // SemVer downgrade guard (BEFORE_SHA + highest-tag fallback), and separate stderr HTTP 404 / 422 handling.
    const uncommentedTagLines = tagWorkflow
      .split('\n')
      .filter((line) => !/^\s*#/.test(line));
    const uncommentedTagYaml = uncommentedTagLines.join('\n');
    const topLevelSections = new Map<string, string>();
    let currentKey: string | null = null;
    for (const line of uncommentedTagLines) {
      const topMatch = /^([a-zA-Z0-9_-]+):(.*)$/.exec(line);
      if (topMatch) {
        currentKey = topMatch[1]!;
        topLevelSections.set(currentKey, `${line}\n`);
      } else if (currentKey) {
        topLevelSections.set(currentKey, `${topLevelSections.get(currentKey) ?? ''}${line}\n`);
      }
    }
    const topPerms = topLevelSections.get('permissions') ?? '';
    const jobsSection = topLevelSections.get('jobs') ?? '';
    expect(topPerms).toContain('contents: read');
    expect(topPerms).not.toContain('write');
    expect(uncommentedTagYaml).not.toMatch(/^\s*concurrency:/m);
    expect(jobsSection).toMatch(/^\s{4}permissions:\n\s{6}contents:\s*write/m);
    expect(tagWorkflow).toContain("paths:\n      - 'package.json'");
    expect(tagWorkflow).toContain('persist-credentials: false');
    expect(tagWorkflow).not.toContain('actions/setup-node');
    expect(tagWorkflow).not.toMatch(/npm\s+(?:ci|install)\b/);
    expect(tagWorkflow).toContain('compareSemver');
    expect(tagWorkflow).toContain('refusing to mint backwards tag');
    expect(tagWorkflow).toContain("git tag -l 'v*'");
    expect(tagWorkflow).toContain("grep -qE 'HTTP 404|404 Not Found'");
    expect(tagWorkflow).toContain("grep -qE 'HTTP 422|Reference already exists'");
    expect(tagWorkflow).not.toContain('2>&1');
    // Verify GH_TOKEN is scoped strictly to the gh api step (after the repo-code resolve-version step)
    const resolveStepIdx = uncommentedTagYaml.indexOf('id: resolve-version');
    const apiStepIdx = uncommentedTagYaml.indexOf('- name: Create vX.Y.Z Git tag via GitHub API');
    const ghTokenIdx = uncommentedTagYaml.indexOf('GH_TOKEN:');
    expect(resolveStepIdx).toBeGreaterThan(-1);
    expect(apiStepIdx).toBeGreaterThan(resolveStepIdx);
    expect(ghTokenIdx).toBeGreaterThan(apiStepIdx);
    expect(uncommentedTagYaml.slice(resolveStepIdx, apiStepIdx)).not.toContain('GH_TOKEN');
    expect(uncommentedTagYaml.slice(apiStepIdx)).not.toContain('version-bump-lib.mjs');
    expect(tagWorkflow).toContain(
      "github.ref == 'refs/heads/main' && github.repository == 'astaruch/rozdelmudro'",
    );
    expect(tagWorkflow).toContain('gh api --method POST "repos/${GITHUB_REPOSITORY}/git/refs"');
  });
});
