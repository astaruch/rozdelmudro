#!/usr/bin/env node
/**
 * scripts/check-docs-sync.mjs
 *
 * Enforces that changes to security rules, Cloud Functions, PWA/CSP config,
 * CI workflows, domain/sync contracts, added/removed view components, or
 * screenshot-captured UI surfaces keep documentation (`docs/`, `README.md`),
 * `FirestoreRuleSimulator`, and `docs/screenshots/*.webp` in sync.
 *
 * Pure internal refactors with zero behavior/documentation impact may include:
 *   Docs-Impact: none (<short reason>)
 * and non-visual edits to screenshot-captured UI files may include:
 *   Screenshots-Impact: none (<short reason>)
 * in the commit body (or set `DOCS_IMPACT_NONE=1` / `SCREENSHOTS_IMPACT_NONE=1` locally during WIP).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DOC_FILES = new Set([
  'README.md',
  'docs/SPEC.md',
  'docs/ARCHITECTURE.md',
  'docs/CLOUD_SETUP.md',
  'docs/LIMITS_AND_SCALING.md',
  'docs/IMPLEMENTATION_STATUS.md',
]);

const SECURITY_DOC_FILES = new Set([
  'docs/SPEC.md',
  'docs/ARCHITECTURE.md',
  'docs/CLOUD_SETUP.md',
  'docs/LIMITS_AND_SCALING.md',
]);

const SPEC_OR_STATUS_DOC_FILES = new Set([
  'docs/SPEC.md',
  'docs/ARCHITECTURE.md',
  'docs/LIMITS_AND_SCALING.md',
  'docs/IMPLEMENTATION_STATUS.md',
]);

const RULE_MIRROR_FILES = new Set([
  'src/domain/security/firestoreRuleEvaluator.ts',
  'src/__tests__/securityAndFunctions.test.ts',
]);

const BACKEND_OR_CONFIG_PATTERNS = [
  /^functions\/src\//,
  /^functions\/package\.json$/,
  /^tools\/firebase-cli\//,
  /^vite\.config\.ts$/,
  /^firebase\.json$/,
  /^firestore\.indexes\.json$/,
  /^src\/sw\.ts$/,
  /^\.github\/workflows\//,
];

const DOMAIN_OR_SYNC_PATTERNS = [/^src\/domain\//, /^src\/sync\//, /^src\/flags\//];

const COMPONENT_VIEW_PATTERN = /^src\/components\/(?:(?!ui\/)[^/]+\/)*[^/]+\.tsx$/;

const SCREENSHOT_ASSET_PATTERN = /^docs\/screenshots\/[^/]+\.webp$/;

export const SCREENSHOT_CAPTURED_PATTERNS = [
  /^scripts\/generate-readme-assets\.mjs$/,
  /^src\/styles\//,
  /^src\/components\/ui\//,
  /^src\/App\.tsx$/,
  /^src\/components\/ExpenseFormView\.tsx$/,
  /^src\/components\/expense\//,
  /^src\/components\/ExpensesView\.tsx$/,
  /^src\/components\/ActivityLogPanel\.tsx$/,
  /^src\/components\/trip\/TripInviteCard\.tsx$/,
  /^src\/components\/home\/AppHeader\.tsx$/,
  /^src\/components\/home\/SyncStatusBar\.tsx$/,
  /^src\/components\/BalancesView\.tsx$/,
  /^src\/components\/StatsView\.tsx$/,
  /^src\/components\/AccountSettingsView\.tsx$/,
  /^src\/components\/account\/GlobalPaymentCard\.tsx$/,
  /^src\/components\/account\/AppearanceCard\.tsx$/,
  /^src\/components\/account\/PushAndInstallCard\.tsx$/,
  /^src\/components\/PaymentModal\.tsx$/,
  /^src\/components\/InviteJoinView\.tsx$/,
  /^src\/components\/PwaInstallBanner\.tsx$/,
  /^src\/components\/PwaInstallGuideModal\.tsx$/,
];

export function hasDocsImpactNoneDirective(commitMessages = '') {
  return /^\s*Docs-Impact:\s*none\s*\([^)\r\n]{3,}\)/im.test(commitMessages);
}

export function hasScreenshotsImpactNoneDirective(commitMessages = '') {
  return /^\s*Screenshots-Impact:\s*none\s*\([^)\r\n]{3,}\)/im.test(commitMessages);
}

const DEPENDENCY_MANIFEST_FIELDS = new Set([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'overrides',
]);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (isPlainObject(value)) {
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

export function isDependencyOnlyPackageJsonDiff(basePkg, headPkg) {
  if (!isPlainObject(basePkg) || !isPlainObject(headPkg)) return false;
  const stripDeps = (pkg) => {
    const out = {};
    for (const key of Object.keys(pkg).sort()) {
      if (DEPENDENCY_MANIFEST_FIELDS.has(key) || pkg[key] === undefined) continue;
      out[key] = canonicalizeValue(pkg[key]);
    }
    return out;
  };
  return JSON.stringify(stripDeps(basePkg)) === JSON.stringify(stripDeps(headPkg));
}

export function isUsesOnlyWorkflowDiff(diffText = '') {
  if (typeof diffText !== 'string' || !diffText.trim()) return false;
  const usesShaLinePattern = /^[+-]\s*(?:-\s*)?uses:\s*([^\s@#]+)@[0-9a-f]{40}(?:\s+#.*)?$/;
  const removedActions = [];
  const addedActions = [];
  let inHunk = false;

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      continue;
    }
    if (line.startsWith('@@ ')) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (!line.startsWith('+') && !line.startsWith('-')) continue;
    const match = usesShaLinePattern.exec(line);
    if (!match) return false;
    if (line.startsWith('-')) {
      removedActions.push(match[1]);
    } else {
      addedActions.push(match[1]);
    }
  }

  if (removedActions.length === 0 || removedActions.length !== addedActions.length) {
    return false;
  }
  removedActions.sort();
  addedActions.sort();
  return removedActions.every((action, idx) => action === addedActions[idx]);
}

export function evaluateDocsSyncChanges({
  changedFiles = [],
  addedOrDeletedFiles = [],
  exemptBackendFiles = [],
  commitMessages = '',
  bypassDocs = false,
  bypassScreenshots = false,
} = {}) {
  const changedSet = new Set(changedFiles.map((f) => f.trim()).filter(Boolean));
  const addedOrDeletedSet = new Set(addedOrDeletedFiles.map((f) => f.trim()).filter(Boolean));
  const exemptBackendSet = new Set(exemptBackendFiles.map((f) => f.trim()).filter(Boolean));
  const skipDocsRequirement = Boolean(bypassDocs) || hasDocsImpactNoneDirective(commitMessages);
  const skipScreenshotsRequirement =
    Boolean(bypassScreenshots) || hasScreenshotsImpactNoneDirective(commitMessages);

  const errors = [];

  const hasAnyInSet = (targetSet) => {
    for (const file of changedSet) {
      if (targetSet.has(file)) return true;
    }
    return false;
  };

  // Rule 1: firestore.rules parity with rule simulator/tests + security docs
  if (changedSet.has('firestore.rules')) {
    if (!hasAnyInSet(RULE_MIRROR_FILES)) {
      errors.push(
        'firestore.rules changed without updating src/domain/security/firestoreRuleEvaluator.ts or src/__tests__/securityAndFunctions.test.ts.',
      );
    }
    if (!skipDocsRequirement && !hasAnyInSet(SECURITY_DOC_FILES)) {
      errors.push(
        'firestore.rules changed without updating security documentation (docs/SPEC.md, docs/ARCHITECTURE.md, or docs/CLOUD_SETUP.md).',
      );
    }
  }

  // Rule 2: Backend, PWA/CSP config, or CI workflow changes -> docs/ or README.md
  const touchedBackendOrConfig = [...changedSet].filter(
    (file) =>
      BACKEND_OR_CONFIG_PATTERNS.some((re) => re.test(file)) && !exemptBackendSet.has(file),
  );
  if (touchedBackendOrConfig.length > 0 && !skipDocsRequirement && !hasAnyInSet(DOC_FILES)) {
    errors.push(
      `Backend/config/CI files changed (${touchedBackendOrConfig.slice(0, 4).join(', ')}) without updating README.md or docs/ (SPEC.md, ARCHITECTURE.md, CLOUD_SETUP.md, IMPLEMENTATION_STATUS.md). Add "Docs-Impact: none (<reason>)" to commit message if purely internal.`,
    );
  }

  // Rule 3: Domain/Sync contracts or added/deleted view components -> SPEC / ARCHITECTURE / IMPLEMENTATION_STATUS
  const touchedDomainOrSync = [...changedSet].filter((file) =>
    DOMAIN_OR_SYNC_PATTERNS.some((re) => re.test(file)),
  );
  const addedOrDeletedViews = [...addedOrDeletedSet].filter((file) =>
    COMPONENT_VIEW_PATTERN.test(file),
  );
  const structuralTriggers = [...touchedDomainOrSync, ...addedOrDeletedViews];

  if (
    structuralTriggers.length > 0 &&
    !skipDocsRequirement &&
    !hasAnyInSet(SPEC_OR_STATUS_DOC_FILES)
  ) {
    errors.push(
      `Domain/sync contracts or structural view files changed (${structuralTriggers.slice(0, 4).join(', ')}) without updating docs/SPEC.md, docs/ARCHITECTURE.md, or docs/IMPLEMENTATION_STATUS.md. Add "Docs-Impact: none (<reason>)" to commit message if purely internal.`,
    );
  }

  // Rule 4: Screenshot-captured UI/style surfaces -> docs/screenshots/*.webp parity
  const touchedScreenshotSurfaces = [...changedSet].filter((file) =>
    SCREENSHOT_CAPTURED_PATTERNS.some((re) => re.test(file)),
  );
  const hasUpdatedScreenshotAsset = [...changedSet].some((file) =>
    SCREENSHOT_ASSET_PATTERN.test(file),
  );
  if (
    touchedScreenshotSurfaces.length > 0 &&
    !skipScreenshotsRequirement &&
    !hasUpdatedScreenshotAsset
  ) {
    errors.push(
      `Screenshot-captured UI/style files changed (${touchedScreenshotSurfaces.slice(0, 4).join(', ')}) without refreshing docs/screenshots/*.webp. Run "npm run screenshots" (and visually verify assets) or add "Screenshots-Impact: none (<reason>)" to the commit message if purely non-visual.`,
    );
  }

  return errors;
}

function tryGit(rootDir, args) {
  try {
    return execFileSync('git', args, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function splitLines(raw) {
  if (!raw) return [];
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function selectComparisonRange({
  explicitRange = null,
  branchRange = null,
  hasWorkingTreeChanges = false,
  headFallbackRange = null,
} = {}) {
  if (explicitRange) return explicitRange;
  if (branchRange) return branchRange;
  // When HEAD is identical to main/origin/main and the working tree is dirty, inspect ONLY
  // the uncommitted working-tree changes so trailers from the previous merged PR are never inherited.
  if (hasWorkingTreeChanges) return null;
  return headFallbackRange;
}

function resolveComparisonRange(rootDir, { hasWorkingTreeChanges = false } = {}) {
  const explicitBase = process.env.DOCS_SYNC_BASE_REF?.trim();
  let explicitRange = null;
  if (explicitBase && tryGit(rootDir, ['rev-parse', '--verify', explicitBase])) {
    const mergeBase = tryGit(rootDir, ['merge-base', explicitBase, 'HEAD']) || explicitBase;
    explicitRange = `${mergeBase}..HEAD`;
  }

  const headSha = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD']);
  if (!headSha) return explicitRange;

  let branchRange = null;
  for (const candidate of ['origin/main', 'main']) {
    const candidateSha = tryGit(rootDir, ['rev-parse', '--verify', candidate]);
    if (!candidateSha) continue;
    if (candidateSha === headSha) {
      // HEAD is already at the primary base ref; never fall through to a stale sibling ref.
      break;
    }
    const mergeBase = tryGit(rootDir, ['merge-base', candidate, 'HEAD']);
    if (mergeBase === headSha) {
      // Candidate already contains HEAD (e.g. origin/main moved ahead of an uncommitted branch).
      break;
    }
    if (mergeBase) {
      branchRange = `${mergeBase}..HEAD`;
      break;
    }
  }

  // On main itself (e.g., push to main after merge): inspect the latest merge/commit
  let headFallbackRange = null;
  const secondParent = tryGit(rootDir, ['rev-parse', '--verify', 'HEAD^2']);
  if (secondParent) {
    headFallbackRange = 'HEAD^1..HEAD';
  } else if (tryGit(rootDir, ['rev-parse', '--verify', 'HEAD~1'])) {
    headFallbackRange = 'HEAD~1..HEAD';
  }

  return selectComparisonRange({
    explicitRange,
    branchRange,
    hasWorkingTreeChanges,
    headFallbackRange,
  });
}

function runCli() {
  const rootDir = resolve(process.cwd());
  if (tryGit(rootDir, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    console.error(
      'Docs / Security Mirror Sync Check FAILED: git repository metadata is unavailable (fail-closed).',
    );
    process.exit(1);
  }

  // Collect staged, unstaged, and untracked working-tree changes before resolving HEAD fallback
  const workingTreeFiles = new Set();
  const workingTreeAddedOrDeleted = new Set();
  for (const f of splitLines(tryGit(rootDir, ['diff', '--name-only', 'HEAD']))) {
    workingTreeFiles.add(f);
  }
  for (const f of splitLines(tryGit(rootDir, ['diff', '--name-only', '--cached']))) {
    workingTreeFiles.add(f);
  }
  for (const f of splitLines(
    tryGit(rootDir, ['diff', '--name-only', '--diff-filter=AD', 'HEAD']),
  )) {
    workingTreeAddedOrDeleted.add(f);
  }
  for (const f of splitLines(
    tryGit(rootDir, ['ls-files', '--others', '--exclude-standard']),
  )) {
    workingTreeFiles.add(f);
    workingTreeAddedOrDeleted.add(f);
  }

  const hasWorkingTreeChanges = workingTreeFiles.size > 0;
  const range = resolveComparisonRange(rootDir, { hasWorkingTreeChanges });

  const changedFiles = new Set(workingTreeFiles);
  const addedOrDeletedFiles = new Set(workingTreeAddedOrDeleted);

  if (range) {
    for (const f of splitLines(tryGit(rootDir, ['diff', '--name-only', range]))) {
      changedFiles.add(f);
    }
    for (const f of splitLines(
      tryGit(rootDir, ['diff', '--name-only', '--diff-filter=AD', range]),
    )) {
      addedOrDeletedFiles.add(f);
    }
  }

  const commitMessages = range
    ? tryGit(rootDir, ['log', '--format=%B', range]) || ''
    : hasWorkingTreeChanges
      ? ''
      : tryGit(rootDir, ['log', '-1', '--format=%B']) || '';

  const baseRef = range ? range.split('..')[0] : 'HEAD';
  const exemptBackendFiles = [];
  for (const file of changedFiles) {
    if (addedOrDeletedFiles.has(file)) continue;
    const absPath = resolve(rootDir, file);
    if (!existsSync(absPath)) continue;
    if (file === 'tools/firebase-cli/package-lock.json') {
      if (tryGit(rootDir, ['cat-file', '-e', `${baseRef}:${file}`]) !== null) {
        exemptBackendFiles.push(file);
      }
      continue;
    }
    if (file === 'functions/package.json' || file === 'tools/firebase-cli/package.json') {
      const baseRaw = tryGit(rootDir, ['show', `${baseRef}:${file}`]);
      if (baseRaw !== null) {
        try {
          const basePkg = JSON.parse(baseRaw);
          const headPkg = JSON.parse(readFileSync(absPath, 'utf8'));
          if (isDependencyOnlyPackageJsonDiff(basePkg, headPkg)) {
            exemptBackendFiles.push(file);
          }
        } catch {
          // Malformed JSON fails closed (not exempted)
        }
      }
      continue;
    }
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) {
      if (tryGit(rootDir, ['cat-file', '-e', `${baseRef}:${file}`]) !== null) {
        const diffText = tryGit(rootDir, ['diff', '-U0', baseRef, '--', file]) || '';
        if (isUsesOnlyWorkflowDiff(diffText)) {
          exemptBackendFiles.push(file);
        }
      }
    }
  }

  const errors = evaluateDocsSyncChanges({
    changedFiles: [...changedFiles],
    addedOrDeletedFiles: [...addedOrDeletedFiles],
    exemptBackendFiles,
    commitMessages,
    bypassDocs: process.env.DOCS_IMPACT_NONE === '1',
    bypassScreenshots: process.env.SCREENSHOTS_IMPACT_NONE === '1',
  });

  if (errors.length > 0) {
    console.error('\nDocs / Security Mirror Sync Check FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `Docs / Security Mirror Sync Check passed (${changedFiles.size} changed file(s) inspected${range ? ` across ${range}` : ''}).`,
  );
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli();
}
