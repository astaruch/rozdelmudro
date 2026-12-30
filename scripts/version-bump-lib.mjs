/**
 * scripts/version-bump-lib.mjs
 *
 * Shared zero-dependency SemVer parser/comparator, shipped-bundle classifier,
 * and Git comparison helpers used by `scripts/check-version-bump.mjs` and
 * `scripts/bump-version.mjs`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const GIT_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
export const ZERO_SHA_PATTERN = /^0+$/;

/**
 * Matches strict SemVer X.Y.Z or X.Y.Z-prerelease (no leading 'v', no '+build'
 * metadata so Git tag names vX.Y.Z remain canonical and match unit test checks).
 */
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

const NUMERIC_IDENT_PATTERN = /^(0|[1-9]\d*)$/;

export const SHIPPED_PATH_PATTERNS = [
  /^index\.html$/,
  /^public\//,
  /^vite\.config\.ts$/,
  /^tsconfig\.json$/,
  /^tsconfig\.app\.json$/,
  /^src\//,
  /^functions\/src\/accessPolicy\.ts$/,
  /^functions\/src\/memberBatchCore\.ts$/,
];

export const NON_SHIPPED_SRC_PATTERNS = [
  /^src\/__tests__\//,
  /^src\/.*\.(?:test|spec)\.[cm]?[jt]sx?$/i,
  /^src\/domain\/security\/firestoreRuleEvaluator\.ts$/,
  /^src\/domain\/security\/index\.ts$/,
];

/**
 * devDependencies that directly compile, bundle, transform, or generate assets
 * shipped to users (CSS, JSX, SW precache). Type-check/lint/test-only
 * devDependencies (typescript with noEmit: true, eslint, vitest, playwright,
 * jsdom, @types/*) do not alter dist/ output and are excluded.
 */
export const BUILD_TOOLCHAIN_DEV_DEPS = new Set([
  'vite',
  'vite-plugin-pwa',
  '@vitejs/plugin-react',
  'tailwindcss',
  '@tailwindcss/vite',
]);

function isTypesOnlyPackageName(depName) {
  return typeof depName === 'string' && depName.startsWith('@types/');
}

function isTypesOnlyPackagePath(pkgPath) {
  return /(?:^|\/)node_modules\/@types\//.test(pkgPath);
}

export function normalizeRepoPath(filePath) {
  return String(filePath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function parseSemver(rawVersion) {
  if (typeof rawVersion !== 'string') return null;
  const trimmed = rawVersion.trim();
  if (trimmed !== rawVersion) return null;
  const match = SEMVER_PATTERN.exec(trimmed);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
    raw: trimmed,
  };
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (!pa || !pb) {
    throw new Error(`Invalid SemVer comparison: "${String(a)}" vs "${String(b)}"`);
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aHasPre = pa.prerelease.length > 0;
  const bHasPre = pb.prerelease.length > 0;
  if (!aHasPre && !bHasPre) return 0;
  if (!aHasPre && bHasPre) return 1;
  if (aHasPre && !bHasPre) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNum = NUMERIC_IDENT_PATTERN.test(ai);
    const bNum = NUMERIC_IDENT_PATTERN.test(bi);
    if (aNum && bNum) {
      const an = Number(ai);
      const bn = Number(bi);
      return an < bn ? -1 : 1;
    }
    if (aNum && !bNum) return -1;
    if (!aNum && bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

export function bumpSemver(baseVersion, level) {
  const parsed = parseSemver(baseVersion);
  if (!parsed) {
    throw new Error(`Cannot bump invalid SemVer version "${String(baseVersion)}"`);
  }
  const hasPre = parsed.prerelease.length > 0;
  if (level === 'major') {
    if (hasPre && parsed.minor === 0 && parsed.patch === 0) {
      return `${parsed.major}.0.0`;
    }
    return `${parsed.major + 1}.0.0`;
  }
  if (level === 'minor') {
    if (hasPre && parsed.patch === 0) {
      return `${parsed.major}.${parsed.minor}.0`;
    }
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  if (level === 'patch') {
    if (hasPre) {
      return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
    }
    return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  }
  throw new Error(`Unsupported SemVer bump level "${String(level)}"`);
}

export function isDirectShippedPath(filePath) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized) return false;
  if (!SHIPPED_PATH_PATTERNS.some((re) => re.test(normalized))) {
    return false;
  }
  if (normalized.startsWith('src/') && NON_SHIPPED_SRC_PATTERNS.some((re) => re.test(normalized))) {
    return false;
  }
  return true;
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = canonicalizeValue(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

function extractShippedPkgFields(pkg) {
  if (!pkg || typeof pkg !== 'object') return null;
  const buildToolchainDevDependencies = {};
  if (pkg.devDependencies && typeof pkg.devDependencies === 'object') {
    for (const depName of Object.keys(pkg.devDependencies).sort()) {
      if (BUILD_TOOLCHAIN_DEV_DEPS.has(depName)) {
        buildToolchainDevDependencies[depName] = pkg.devDependencies[depName];
      }
    }
  }
  const buildScript =
    pkg.scripts && typeof pkg.scripts === 'object' && typeof pkg.scripts.build === 'string'
      ? pkg.scripts.build
      : null;
  return {
    buildScript,
    dependencies: canonicalizeValue(pkg.dependencies ?? {}),
    optionalDependencies: canonicalizeValue(pkg.optionalDependencies ?? {}),
    peerDependencies: canonicalizeValue(pkg.peerDependencies ?? {}),
    overrides: canonicalizeValue(pkg.overrides ?? {}),
    buildToolchainDevDependencies,
  };
}

export function hasShippedPackageJsonChange(basePkg, headPkg) {
  const baseSnapshot = extractShippedPkgFields(basePkg);
  const headSnapshot = extractShippedPkgFields(headPkg);
  if (!baseSnapshot || !headSnapshot) return true;
  return JSON.stringify(baseSnapshot) !== JSON.stringify(headSnapshot);
}

function resolveDepLockPath(packages, parentPath, depName) {
  let cursor = parentPath;
  while (true) {
    const candidate = cursor ? `${cursor}/node_modules/${depName}` : `node_modules/${depName}`;
    if (Object.prototype.hasOwnProperty.call(packages, candidate)) {
      return candidate;
    }
    if (!cursor) return null;
    const prevIdx = cursor.lastIndexOf('/node_modules/');
    cursor = prevIdx === -1 ? '' : cursor.slice(0, prevIdx);
  }
}

function extractShippedLockSnapshot(lock) {
  if (!lock || typeof lock !== 'object' || !lock.packages || typeof lock.packages !== 'object') {
    return null;
  }
  const packages = lock.packages;
  const packageKeys = Object.keys(packages);
  const rootEntry = packages[''] && typeof packages[''] === 'object' ? packages[''] : {};

  // Single reachability graph from root runtime deps + build-toolchain devDeps,
  // skipping @types/* so type-only transitive packages (e.g. @types/node -> undici-types,
  // unreachable devOptional @types/react -> csstype) never cause false shipped-bundle
  // classifications while real runtime, toolchain, installed optional peer, and inBundle deps do.
  const reachableShippedPaths = new Set();
  const queue = [];
  const enqueue = (pkgPath) => {
    if (!pkgPath || isTypesOnlyPackagePath(pkgPath) || reachableShippedPaths.has(pkgPath)) {
      return;
    }
    reachableShippedPaths.add(pkgPath);
    queue.push(pkgPath);
  };

  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = rootEntry[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const depName of Object.keys(deps)) {
      if (isTypesOnlyPackageName(depName)) continue;
      enqueue(resolveDepLockPath(packages, '', depName));
    }
  }
  for (const depName of BUILD_TOOLCHAIN_DEV_DEPS) {
    enqueue(resolveDepLockPath(packages, '', depName));
  }

  while (queue.length > 0) {
    const currentPath = queue.shift();
    const entry = packages[currentPath];
    if (!entry || typeof entry !== 'object') continue;
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      const deps = entry[field];
      if (!deps || typeof deps !== 'object') continue;
      for (const depName of Object.keys(deps)) {
        if (isTypesOnlyPackageName(depName)) continue;
        enqueue(resolveDepLockPath(packages, currentPath, depName));
      }
    }
    // Include bundled sub-packages shipped directly inside a reachable package
    const nestedPrefix = `${currentPath}/node_modules/`;
    for (const candidateKey of packageKeys) {
      if (candidateKey.startsWith(nestedPrefix) && packages[candidateKey]?.inBundle === true) {
        enqueue(candidateKey);
      }
    }
  }

  const shippedPackages = {};
  for (const pkgPath of [...reachableShippedPaths].sort()) {
    const entry = packages[pkgPath];
    if (!entry || typeof entry !== 'object') continue;
    shippedPackages[pkgPath] = canonicalizeValue(entry);
  }

  return {
    root: extractShippedPkgFields(rootEntry),
    packages: shippedPackages,
  };
}

export function hasShippedPackageLockChange(baseLock, headLock) {
  const baseSnapshot = extractShippedLockSnapshot(baseLock);
  const headSnapshot = extractShippedLockSnapshot(headLock);
  if (!baseSnapshot || !headSnapshot) return true;
  return JSON.stringify(baseSnapshot) !== JSON.stringify(headSnapshot);
}

export function classifyShippedChanges({
  changedFiles = [],
  basePkg = null,
  headPkg = null,
  baseLock = null,
  headLock = null,
} = {}) {
  const shippedFiles = [];
  const nonShippedFiles = [];
  const seen = new Set();

  for (const rawFile of changedFiles) {
    const file = normalizeRepoPath(rawFile);
    if (!file || seen.has(file)) continue;
    seen.add(file);

    if (file === 'package.json') {
      if (hasShippedPackageJsonChange(basePkg, headPkg)) {
        shippedFiles.push(file);
      } else {
        nonShippedFiles.push(file);
      }
      continue;
    }

    if (file === 'package-lock.json') {
      if (hasShippedPackageLockChange(baseLock, headLock)) {
        shippedFiles.push(file);
      } else {
        nonShippedFiles.push(file);
      }
      continue;
    }

    if (isDirectShippedPath(file)) {
      shippedFiles.push(file);
    } else {
      nonShippedFiles.push(file);
    }
  }

  return { shippedFiles, nonShippedFiles };
}

function parseVersionImpactLine(line, expectedKind) {
  const match = /^[ \t]*Version-Impact:[ \t]*(none|bump-only)[ \t]*\(([^\r\n]+)\)\.?[ \t]*$/i.exec(
    line,
  );
  if (!match || match[1].toLowerCase() !== expectedKind) return false;
  const inner = match[2];
  if (inner.trim().length < 3) return false;
  let depth = 1;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (depth <= 0) return false;
  }
  return depth === 1;
}

export function hasVersionImpactNoneDirective(commitMessages = '') {
  return String(commitMessages ?? '')
    .split(/\r?\n/)
    .some((line) => parseVersionImpactLine(line, 'none'));
}

export function hasVersionImpactBumpOnlyDirective(commitMessages = '') {
  return String(commitMessages ?? '')
    .split(/\r?\n/)
    .some((line) => parseVersionImpactLine(line, 'bump-only'));
}

export function findMalformedVersionImpactLines(commitMessages = '') {
  const malformed = [];
  for (const rawLine of String(commitMessages ?? '').split(/\r?\n/)) {
    if (!/^[ \t]*Version-Impact:/i.test(rawLine)) continue;
    if (!parseVersionImpactLine(rawLine, 'none') && !parseVersionImpactLine(rawLine, 'bump-only')) {
      malformed.push(rawLine.trim());
    }
  }
  return malformed;
}

export function tryGitRaw(rootDir, args) {
  try {
    return execFileSync('git', args, {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

export function tryGit(rootDir, args) {
  const raw = tryGitRaw(rootDir, args);
  return raw === null ? null : raw.trim();
}

export function isAuthenticRootCommit(rootDir) {
  if (tryGit(rootDir, ['rev-parse', '--is-shallow-repository']) !== 'false') {
    return false;
  }
  const parentsLine = tryGit(rootDir, ['rev-list', '--parents', '-n', '1', 'HEAD']);
  if (!parentsLine) return false;
  return parentsLine.split(/\s+/).length === 1;
}

export function splitLines(raw) {
  if (!raw) return [];
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function splitNul(raw) {
  if (!raw) return [];
  return raw.split('\0').filter(Boolean);
}

export function readJsonFromGit(rootDir, ref, relPath) {
  if (!ref) return null;
  const raw = tryGit(rootDir, ['show', `${ref}:${relPath}`]);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readJsonFromDisk(rootDir, relPath) {
  try {
    return JSON.parse(readFileSync(join(rootDir, relPath), 'utf8'));
  } catch {
    return null;
  }
}

export function resolveVersionComparisonContext(rootDir, { explicitBaseRef = '' } = {}) {
  const headSha = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD']);
  if (!headSha) {
    return { baseRef: null, range: null, mainTipRef: null, isOnMain: false };
  }

  const trimmedExplicit = explicitBaseRef.trim();
  if (trimmedExplicit && !ZERO_SHA_PATTERN.test(trimmedExplicit)) {
    const verifiedExplicit = tryGit(rootDir, ['rev-parse', '--verify', trimmedExplicit]);
    if (verifiedExplicit) {
      const mergeBase =
        tryGit(rootDir, ['merge-base', verifiedExplicit, 'HEAD']) || verifiedExplicit;
      return {
        baseRef: mergeBase,
        range: `${mergeBase}..HEAD`,
        mainTipRef: verifiedExplicit,
        isOnMain: false,
      };
    }
  }

  const currentBranch = tryGit(rootDir, ['symbolic-ref', '--short', 'HEAD']);

  // Feature branch or PR merge ref: compare against merge-base with origin/main (fallback main)
  for (const candidate of ['origin/main', 'main']) {
    const candidateSha = tryGit(rootDir, ['rev-parse', '--verify', candidate]);
    if (!candidateSha) continue;
    if (candidateSha !== headSha) {
      const mergeBase = tryGit(rootDir, ['merge-base', candidate, 'HEAD']);
      if (mergeBase && mergeBase !== headSha) {
        return {
          baseRef: mergeBase,
          range: `${mergeBase}..HEAD`,
          mainTipRef: candidate,
          isOnMain: false,
        };
      }
      if (mergeBase === headSha && currentBranch && currentBranch !== 'main') {
        // Feature branch at a stale ancestor of main with 0 commits yet: compare working tree
        // against HEAD while keeping candidate as mainTipRef for bump floor and collision checks.
        return {
          baseRef: headSha,
          range: null,
          mainTipRef: candidate,
          isOnMain: false,
        };
      }
    } else if (currentBranch && currentBranch !== 'main') {
      // Newly cut feature branch with 0 commits ahead of main: compare working tree against HEAD
      return {
        baseRef: headSha,
        range: null,
        mainTipRef: candidate,
        isOnMain: false,
      };
    }
  }

  // Directly on main (e.g., push to main or local main checkout):
  // If the working tree has uncommitted edits, compare against HEAD itself.
  const hasDirtyWorkingTree = Boolean(
    tryGit(rootDir, ['status', '--porcelain']),
  );
  if (hasDirtyWorkingTree) {
    return {
      baseRef: headSha,
      range: null,
      mainTipRef: headSha,
      isOnMain: true,
    };
  }

  const secondParent = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD^2']);
  if (secondParent) {
    const firstParent = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD^1']);
    return {
      baseRef: firstParent,
      range: firstParent ? `${firstParent}..HEAD` : null,
      mainTipRef: firstParent,
      isOnMain: true,
    };
  }

  const prevCommit = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD~1']);
  return {
    baseRef: prevCommit,
    range: prevCommit ? `${prevCommit}..HEAD` : null,
    mainTipRef: prevCommit,
    isOnMain: true,
  };
}

export function collectChangedFilesAgainstBase(rootDir, baseRef) {
  const changedFiles = new Set();
  if (baseRef) {
    // Use NUL-delimited -z output so filenames containing quotes, tabs, or non-ASCII bytes are never C-quoted
    const diffOutput = tryGitRaw(rootDir, ['diff', '--name-only', '--no-renames', '-z', baseRef]);
    if (diffOutput === null) {
      throw new Error(`Failed to inspect changed files via git diff against "${baseRef}".`);
    }
    for (const file of splitNul(diffOutput)) {
      changedFiles.add(file);
    }
  }
  const untrackedOutput = tryGitRaw(rootDir, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);
  if (untrackedOutput === null) {
    throw new Error('Failed to inspect untracked files via git ls-files.');
  }
  for (const file of splitNul(untrackedOutput)) {
    changedFiles.add(file);
  }
  return [...changedFiles].sort();
}
