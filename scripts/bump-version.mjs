#!/usr/bin/env node
/**
 * scripts/bump-version.mjs
 *
 * Zero-dependency, idempotent client SemVer bump helper (`npm run version:bump`).
 *
 * Usage:
 *   npm run version:bump                        # Auto-infer minor/patch from shipped commits vs base
 *   npm run version:bump -- patch|minor|major   # Explicit level (also accepts --patch|--minor|--major|--auto)
 *   npm run version:bump -- --dry-run           # Print planned version without modifying files
 *   npm run version:bump -- --minor --force     # Intentional catch-up bump on non-shipped branch (pair with Version-Impact: bump-only)
 *
 * Computes the next version strictly relative to the base branch tip (origin/main / main),
 * making repeated runs idempotent and safe after rebasing onto a newer main. Atomically
 * updates ONLY root package.json.version, package-lock.json.version, and
 * package-lock.json.packages[""].version (never runs npm install or edits functions/).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bumpSemver,
  classifyShippedChanges,
  collectChangedFilesAgainstBase,
  compareSemver,
  isDirectShippedPath,
  normalizeRepoPath,
  parseSemver,
  readJsonFromDisk,
  readJsonFromGit,
  resolveVersionComparisonContext,
  tryGit,
  tryGitRaw,
} from './version-bump-lib.mjs';

const FEAT_SUBJECT_PATTERN = /^feat(?:\([^)]*\))?!?\s*:/i;
const BREAKING_SUBJECT_PATTERN = /^[a-z]+(?:\([^)]*\))?!\s*:/i;
const BREAKING_BODY_PATTERN = /^\s*BREAKING[ -]CHANGE\s*:/m;

export function parseBumpCliArgs(argv = []) {
  let mode = 'auto';
  let dryRun = false;
  let force = false;
  let explicitModeSet = false;

  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === '--force' || arg === '--bump-only') {
      force = true;
      continue;
    }
    const normalized = arg.startsWith('--') ? arg.slice(2) : arg;
    if (
      normalized === 'auto' ||
      normalized === 'patch' ||
      normalized === 'minor' ||
      normalized === 'major'
    ) {
      if (explicitModeSet && mode !== normalized) {
        throw new Error(`Conflicting bump levels specified: "${mode}" and "${normalized}".`);
      }
      mode = normalized;
      explicitModeSet = true;
      continue;
    }
    throw new Error(
      `Unknown argument "${arg}". Usage: npm run version:bump [-- --auto|--patch|--minor|--major] [--dry-run] [--force]`,
    );
  }

  return { mode, dryRun, force };
}

export function parseGitCommitRecords(rawLog = '') {
  if (!rawLog) return [];
  const commits = [];
  const rawRecords = rawLog.split('\x1e');
  for (const rawRecord of rawRecords) {
    const trimmed = rawRecord.trim();
    if (!trimmed) continue;
    const parts = rawRecord.split('\x1f');
    const sha = (parts[0] ?? '').trim();
    const subject = (parts[1] ?? '').trim();
    const rest = parts.slice(2).join('\x1f');
    const [bodyPart = '', filesPart = ''] = rest.split('\x1d');
    const body = bodyPart.trim();
    const files = filesPart
      .split(/[\0\n]+/)
      .map((line) => normalizeRepoPath(line))
      .filter(Boolean);
    if (sha || subject) {
      commits.push({ sha, subject, body, files });
    }
  }
  return commits;
}

export function inferBumpLevelFromCommits(
  commits = [],
  { baseVersion = '0.1.0', overallShippedFiles = [] } = {},
) {
  const parsedBase = parseSemver(baseVersion);
  const isPreMajor = !parsedBase || parsedBase.major === 0;
  const shippedManifestSet = new Set(
    overallShippedFiles
      .map((f) => normalizeRepoPath(f))
      .filter((f) => f === 'package.json' || f === 'package-lock.json'),
  );

  let inferred = 'patch';

  for (const commit of commits) {
    const files = Array.isArray(commit.files) ? commit.files : [];
    const touchesShippedClient = files.some((rawFile) => {
      const file = normalizeRepoPath(rawFile);
      if (isDirectShippedPath(file)) return true;
      return shippedManifestSet.has(file);
    });
    if (!touchesShippedClient) continue;

    const subject = String(commit.subject ?? '');
    const body = String(commit.body ?? '');
    const isBreaking =
      BREAKING_SUBJECT_PATTERN.test(subject) || BREAKING_BODY_PATTERN.test(body);
    if (isBreaking) {
      if (!isPreMajor) {
        return 'major';
      }
      inferred = 'minor';
      continue;
    }

    if (FEAT_SUBJECT_PATTERN.test(subject)) {
      inferred = 'minor';
    }
  }

  return inferred;
}

export function planVersionBump({
  mode = 'auto',
  force = false,
  changedFiles = [],
  basePkg = null,
  headPkg = null,
  baseLock = null,
  headLock = null,
  mainTipPkg = null,
  commits = [],
} = {}) {
  const baseVersion = typeof basePkg?.version === 'string' ? basePkg.version : null;
  const headVersion = typeof headPkg?.version === 'string' ? headPkg.version : null;
  if (!parseSemver(baseVersion)) {
    throw new Error(`Base package.json has invalid SemVer version "${String(baseVersion ?? '')}".`);
  }
  if (!parseSemver(headVersion)) {
    throw new Error(
      `Current package.json has invalid SemVer version "${String(headVersion ?? '')}".`,
    );
  }

  let effectiveBaseVersion = baseVersion;
  const mainTipVersion = typeof mainTipPkg?.version === 'string' ? mainTipPkg.version : null;
  if (mainTipVersion && parseSemver(mainTipVersion)) {
    if (compareSemver(mainTipVersion, effectiveBaseVersion) > 0) {
      effectiveBaseVersion = mainTipVersion;
    }
  }

  const { shippedFiles, nonShippedFiles } = classifyShippedChanges({
    changedFiles,
    basePkg,
    headPkg,
    baseLock,
    headLock,
  });

  if (shippedFiles.length === 0 && !force) {
    // V2 compares non-shipped branches against the branch merge-base version (baseVersion),
    // not a newer main tip (effectiveBaseVersion), so stale docs/test/CI branches stay accurate.
    return {
      action: 'skip-no-shipped',
      baseVersion,
      currentVersion: headVersion,
      nextVersion: baseVersion,
      level: null,
      preservedHigherManualVersion: false,
      shippedFiles,
      nonShippedFiles,
    };
  }

  const level =
    mode === 'auto'
      ? inferBumpLevelFromCommits(commits, {
          baseVersion: effectiveBaseVersion,
          overallShippedFiles: shippedFiles,
        })
      : mode;

  const computedNextVersion = bumpSemver(effectiveBaseVersion, level);
  const preservedHigherManualVersion =
    mode === 'auto' && compareSemver(headVersion, computedNextVersion) > 0;
  const nextVersion = preservedHigherManualVersion ? headVersion : computedNextVersion;
  const lockTop = typeof headLock?.version === 'string' ? headLock.version : null;
  const lockRoot =
    typeof headLock?.packages?.['']?.version === 'string' ? headLock.packages[''].version : null;

  const alreadyAtTarget =
    headVersion === nextVersion && lockTop === nextVersion && lockRoot === nextVersion;

  return {
    action: alreadyAtTarget ? 'noop-already-bumped' : 'bump',
    baseVersion: effectiveBaseVersion,
    currentVersion: headVersion,
    nextVersion,
    level,
    preservedHigherManualVersion,
    shippedFiles,
    nonShippedFiles,
  };
}

function writeFileAtomic(filePath, content) {
  const tmpName = `.rm-version-bump-${process.pid}-${randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = join(dirname(filePath), tmpName);
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export function applyVersionBumpToManifests(rootDir, nextVersion) {
  if (!parseSemver(nextVersion)) {
    throw new Error(`Refusing to write invalid SemVer version "${String(nextVersion)}".`);
  }

  const pkgPath = join(rootDir, 'package.json');
  const lockPath = join(rootDir, 'package-lock.json');

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  if (!pkg || typeof pkg !== 'object') {
    throw new Error('Root package.json is not a valid JSON object.');
  }
  if (!lock || typeof lock !== 'object' || !lock.packages || !lock.packages['']) {
    throw new Error('Root package-lock.json is missing packages[""] metadata.');
  }

  const alreadySynced =
    pkg.version === nextVersion &&
    lock.version === nextVersion &&
    lock.packages[''].version === nextVersion;

  if (alreadySynced) {
    return { changed: false, updatedFiles: [] };
  }

  pkg.version = nextVersion;
  lock.version = nextVersion;
  lock.packages[''].version = nextVersion;

  writeFileAtomic(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileAtomic(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

  return { changed: true, updatedFiles: ['package.json', 'package-lock.json'] };
}

function runCli() {
  const rootDir = resolve(process.cwd());
  let parsedArgs;
  try {
    parsedArgs = parseBumpCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Version Bump FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  if (tryGit(rootDir, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    console.error('Version Bump FAILED: git repository metadata is unavailable.');
    process.exit(1);
  }

  const { baseRef, range, mainTipRef } = resolveVersionComparisonContext(rootDir, {
    explicitBaseRef: process.env.VERSION_BASE_REF || '',
  });

  const headPkg = readJsonFromDisk(rootDir, 'package.json');
  const headLock = readJsonFromDisk(rootDir, 'package-lock.json');
  const basePkg = baseRef ? readJsonFromGit(rootDir, baseRef, 'package.json') : null;
  const baseLock = baseRef ? readJsonFromGit(rootDir, baseRef, 'package-lock.json') : null;

  if (!baseRef || !basePkg || !baseLock || !headPkg || !headLock) {
    console.error(
      'Version Bump FAILED: could not read root/base package.json and package-lock.json.',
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
    console.error(`Version Bump FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  let rawCommitLog = '';
  if (range) {
    const logOut = tryGitRaw(rootDir, [
      'log',
      '--no-merges',
      '--format=%x1e%H%x1f%s%x1f%b%x1d',
      '--name-only',
      '--no-renames',
      '-z',
      range,
    ]);
    if (logOut === null) {
      console.error(`Version Bump FAILED: could not read commit log for range "${range}".`);
      process.exit(1);
    }
    rawCommitLog = logOut;
  }
  const commits = parseGitCommitRecords(rawCommitLog);

  const plan = planVersionBump({
    mode: parsedArgs.mode,
    force: parsedArgs.force,
    changedFiles,
    basePkg,
    headPkg,
    baseLock,
    headLock,
    mainTipPkg,
    commits,
  });

  if (plan.action === 'skip-no-shipped') {
    if (plan.currentVersion !== plan.baseVersion) {
      console.log(
        `No shipped client inputs changed vs base ${plan.baseVersion}, but root package.json is currently ${plan.currentVersion} — revert to ${plan.baseVersion} or add "Version-Impact: bump-only (<reason>)" so check:version (V2) passes.`,
      );
    } else {
      console.log(
        `No shipped client inputs changed vs base ${plan.baseVersion} — no version bump needed (V2). Use --force for an intentional catch-up release paired with "Version-Impact: bump-only (<reason>)".`,
      );
    }
    return;
  }

  if (plan.action === 'noop-already-bumped') {
    if (plan.preservedHigherManualVersion) {
      console.log(
        `Preserving higher manual client version ${plan.nextVersion} (above auto-inferred ${plan.level} from ${plan.baseVersion}); root package.json and package-lock.json are in sync.`,
      );
    } else {
      console.log(
        `Root package.json and package-lock.json are already synced at ${plan.nextVersion} (${plan.level} from ${plan.baseVersion}).`,
      );
    }
    return;
  }

  if (parsedArgs.dryRun) {
    if (plan.preservedHigherManualVersion) {
      console.log(
        `[dry-run] Would sync package-lock.json to preserved higher manual version ${plan.nextVersion} (above auto-inferred ${plan.level} from ${plan.baseVersion}).`,
      );
    } else {
      console.log(
        `[dry-run] Would bump client version: ${plan.currentVersion} -> ${plan.nextVersion} (${plan.level} from base ${plan.baseVersion}; ${plan.shippedFiles.length} shipped file(s)).`,
      );
    }
    return;
  }

  applyVersionBumpToManifests(rootDir, plan.nextVersion);
  if (plan.preservedHigherManualVersion) {
    console.log(
      `Preserved higher manual client version ${plan.nextVersion} and synced package-lock.json (above auto-inferred ${plan.level} from ${plan.baseVersion}).`,
    );
  } else {
    console.log(
      `Bumped client version: ${plan.currentVersion} -> ${plan.nextVersion} (${plan.level} from base ${plan.baseVersion}) in package.json and package-lock.json.`,
    );
  }
  if (parsedArgs.force && plan.shippedFiles.length === 0) {
    console.log(
      'Reminder: no shipped client inputs changed — include "Version-Impact: bump-only (<reason>)" in the commit body so check:version (V2) passes.',
    );
  }
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli();
}
