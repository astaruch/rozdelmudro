#!/usr/bin/env node
/**
 * scripts/check-version-bump.mjs
 *
 * Enforces shipped-bundle-aware client SemVer versioning (Rules V0-V3):
 *   - V0: root package.json version is valid SemVer and matches package-lock.json
 *         (top-level `version` and `packages[""].version`).
 *   - V1: shipped client input changes require head version > base version
 *         (waiver: `Version-Impact: none (<reason>)` in commit body).
 *   - V2: non-shipped changes must keep head version === base version so docs/test/CI
 *         merges preserve clean no-op Pages deploys and emit zero false Update banners
 *         (waiver: `Version-Impact: bump-only (<reason>)` in commit body).
 *   - V3: version never decreases (reverts roll forward with a new bump).
 *
 * Completely independent from `Docs-Impact:` / `DOCS_IMPACT_NONE=1`.
 * Local WIP override for V1/V2 only: `VERSION_IMPACT_NONE=1`.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ZERO_SHA_PATTERN,
  classifyShippedChanges,
  collectChangedFilesAgainstBase,
  compareSemver,
  findMalformedVersionImpactLines,
  hasVersionImpactBumpOnlyDirective,
  hasVersionImpactNoneDirective,
  isAuthenticRootCommit,
  parseSemver,
  readJsonFromDisk,
  readJsonFromGit,
  resolveVersionComparisonContext,
  tryGit,
} from './version-bump-lib.mjs';

export function validateHeadVersionManifests(headPkg, headLock) {
  const errors = [];
  const headVersion = typeof headPkg?.version === 'string' ? headPkg.version : null;
  const headParsed = parseSemver(headVersion);
  if (!headParsed) {
    errors.push(
      `Root package.json version "${String(headPkg?.version ?? '')}" is not valid SemVer (V0). Expected X.Y.Z or X.Y.Z-prerelease.`,
    );
  }

  const headLockVersion = typeof headLock?.version === 'string' ? headLock.version : null;
  const headLockRootVersion =
    typeof headLock?.packages?.['']?.version === 'string'
      ? headLock.packages[''].version
      : null;

  if (headParsed) {
    if (headLockVersion !== headParsed.raw) {
      errors.push(
        `package-lock.json top-level version ("${String(headLockVersion ?? '')}") does not match package.json ("${headParsed.raw}") (V0). Run "npm run version:bump" to keep root manifests in sync.`,
      );
    }
    if (headLockRootVersion !== headParsed.raw) {
      errors.push(
        `package-lock.json packages[""].version ("${String(headLockRootVersion ?? '')}") does not match package.json ("${headParsed.raw}") (V0). Run "npm run version:bump" to keep root manifests in sync.`,
      );
    }
  }

  return { errors, headParsed };
}

export function evaluateVersionBump({
  changedFiles = [],
  basePkg = null,
  headPkg = null,
  baseLock = null,
  headLock = null,
  mainTipPkg = null,
  mainTipLabel = 'origin/main',
  commitMessages = '',
  bypassVersionGuard = false,
} = {}) {
  const { errors, headParsed } = validateHeadVersionManifests(headPkg, headLock);

  const baseVersion = typeof basePkg?.version === 'string' ? basePkg.version : null;
  const baseParsed = basePkg ? parseSemver(baseVersion) : null;
  if (!baseParsed) {
    errors.push(
      `Base package.json version "${String(basePkg?.version ?? '')}" is missing or not valid SemVer (V0).`,
    );
  }

  if (errors.length > 0 || !headParsed || !baseParsed) {
    return { errors, shippedFiles: [], nonShippedFiles: [], waivedBy: null };
  }

  const cmp = compareSemver(headParsed, baseParsed);

  // V3: Strictly monotonic — never waived by directives or local bypass
  if (cmp < 0) {
    errors.push(
      `Client version decreased from ${baseParsed.raw} to ${headParsed.raw} (V3). Versions must be monotonic; roll forward with a new patch/minor bump (reverts must bump forward, never decrease).`,
    );
  }

  const { shippedFiles, nonShippedFiles } = classifyShippedChanges({
    changedFiles,
    basePkg,
    headPkg,
    baseLock,
    headLock,
  });

  const hasShippedChanges = shippedFiles.length > 0;
  const hasNoneDirective = hasVersionImpactNoneDirective(commitMessages);
  const hasBumpOnlyDirective = hasVersionImpactBumpOnlyDirective(commitMessages);
  const malformedDirectives = findMalformedVersionImpactLines(commitMessages);
  const malformedHint =
    malformedDirectives.length > 0
      ? ` (Hint: ignored malformed directive line "${malformedDirectives[0]}"; expected standalone "Version-Impact: none (<reason>)" or "Version-Impact: bump-only (<reason>)".)`
      : '';
  const waiveV1 = Boolean(bypassVersionGuard) || hasNoneDirective;
  const waiveV2 = Boolean(bypassVersionGuard) || hasBumpOnlyDirective;
  let waivedBy = null;

  // V1: Shipped client inputs changed -> head version must exceed base version
  if (hasShippedChanges && cmp === 0) {
    if (waiveV1) {
      waivedBy = hasNoneDirective ? 'Version-Impact: none' : 'VERSION_IMPACT_NONE=1';
    } else {
      const sample = shippedFiles.slice(0, 5).join(', ');
      const suffix = shippedFiles.length > 5 ? ` (+${shippedFiles.length - 5} more)` : '';
      errors.push(
        `Shipped client inputs changed (${sample}${suffix}) without bumping root package.json version (still ${headParsed.raw} vs base ${baseParsed.raw}) (V1). Run "npm run version:bump" or add "Version-Impact: none (<reason>)" to the commit message if the shipped bundle is genuinely unaffected.${malformedHint}`,
      );
    }
  }

  // V2: No shipped client inputs changed -> version must remain equal to base version
  if (!hasShippedChanges && cmp > 0) {
    if (waiveV2) {
      waivedBy = hasBumpOnlyDirective ? 'Version-Impact: bump-only' : 'VERSION_IMPACT_NONE=1';
    } else {
      errors.push(
        `Root package.json version was bumped (${baseParsed.raw} -> ${headParsed.raw}) even though no shipped client inputs changed (V2). Bumping version rotates the entry JS chunk and <meta name="rm-build-id">, breaking docs/test/CI no-op Pages deploys and triggering false Update banners on phones. Revert the bump or add "Version-Impact: bump-only (<reason>)" for an intentional catch-up release.${malformedHint}`,
      );
    }
  }

  // Stale-base duplicate guard: if this branch bumped above its merge-base, also verify
  // that main's tip has not already claimed or surpassed the chosen version.
  if (cmp > 0 && mainTipPkg && typeof mainTipPkg.version === 'string') {
    const mainTipParsed = parseSemver(mainTipPkg.version);
    if (mainTipParsed && compareSemver(headParsed, mainTipParsed) <= 0) {
      errors.push(
        `Client version ${headParsed.raw} collides with or trails ${mainTipLabel} (${mainTipParsed.raw}) (V1/stale-base). Sync with ${mainTipLabel} and re-run "npm run version:bump" so each release has a unique version.`,
      );
    }
  }

  return { errors, shippedFiles, nonShippedFiles, waivedBy };
}

function runCli() {
  const rootDir = resolve(process.cwd());
  if (tryGit(rootDir, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    console.error(
      'Client Version Bump Check FAILED: git repository metadata is unavailable (fail-closed).',
    );
    process.exit(1);
  }

  const explicitBase = (process.env.VERSION_BASE_REF || '').trim();
  const { baseRef, range, mainTipRef, isOnMain } = resolveVersionComparisonContext(rootDir, {
    explicitBaseRef: explicitBase,
  });

  const headPkg = readJsonFromDisk(rootDir, 'package.json');
  const headLock = readJsonFromDisk(rootDir, 'package-lock.json');

  if (!baseRef) {
    if (
      isOnMain &&
      (!explicitBase || ZERO_SHA_PATTERN.test(explicitBase)) &&
      isAuthenticRootCommit(rootDir)
    ) {
      const { errors, headParsed } = validateHeadVersionManifests(headPkg, headLock);
      if (errors.length > 0) {
        console.error('\nClient Version Bump Check FAILED:');
        for (const err of errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `Client Version Bump Check passed (initial root commit ${headParsed?.raw ?? String(headPkg?.version ?? '')}; V0 verified).`,
      );
      return;
    }
    console.error(
      'Client Version Bump Check FAILED: base commit package.json / package-lock.json could not be resolved (fail-closed).',
    );
    process.exit(1);
  }

  const basePkg = readJsonFromGit(rootDir, baseRef, 'package.json');
  const baseLock = readJsonFromGit(rootDir, baseRef, 'package-lock.json');

  if (!basePkg || !baseLock) {
    console.error(
      'Client Version Bump Check FAILED: base commit package.json / package-lock.json could not be resolved (fail-closed).',
    );
    process.exit(1);
  }

  const baseSha = tryGit(rootDir, ['rev-parse', '--verify', baseRef]);
  const mainTipSha = mainTipRef ? tryGit(rootDir, ['rev-parse', '--verify', mainTipRef]) : null;
  const mainTipPkg =
    mainTipRef && mainTipSha && mainTipSha !== baseSha
      ? readJsonFromGit(rootDir, mainTipRef, 'package.json')
      : null;

  let changedFiles;
  try {
    changedFiles = collectChangedFilesAgainstBase(rootDir, baseRef);
  } catch (err) {
    console.error(
      `Client Version Bump Check FAILED: ${err instanceof Error ? err.message : String(err)} (fail-closed).`,
    );
    process.exit(1);
  }
  // Only inspect commit messages strictly inside baseRef..HEAD so an older main commit's
  // Version-Impact directive can never silently waive uncommitted working-tree changes.
  const commitMessages = range ? tryGit(rootDir, ['log', '--format=%B', range]) || '' : '';

  const { errors, shippedFiles, waivedBy } = evaluateVersionBump({
    changedFiles,
    basePkg,
    headPkg,
    baseLock,
    headLock,
    mainTipPkg,
    mainTipLabel: mainTipRef || 'origin/main',
    commitMessages,
    bypassVersionGuard: process.env.VERSION_IMPACT_NONE === '1',
  });

  if (errors.length > 0) {
    console.error('\nClient Version Bump Check FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const baseVer = String(basePkg.version ?? '');
  const headVer = String(headPkg?.version ?? '');
  const waiverSuffix = waivedBy ? ` [waived via ${waivedBy}]` : '';
  console.log(
    `Client Version Bump Check passed (${headVer} vs base ${baseVer}; ${shippedFiles.length} shipped / ${changedFiles.length} total changed file(s)${range ? ` across ${range}` : ''})${waiverSuffix}.`,
  );
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli();
}
