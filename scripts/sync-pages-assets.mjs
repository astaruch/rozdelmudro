#!/usr/bin/env node
/**
 * scripts/sync-pages-assets.mjs
 *
 * Zero-dependency GitHub Pages sync helper for `/rozdelmudro/` and `/financesplit/`.
 *
 * - Exact mirror (`--delete` semantics) for top-level / non-`assets/` files (`index.html`,
 *   `sw.js`, `manifest.webmanifest`, icons, `frame-buster.js`, etc.).
 * - Retention window for hashed `assets/**` chunks across the last `maxRetainedDeploys` (5)
 *   deploys AND at most `maxRetainedDays` (30) days, tracked in `.rm-asset-retention.json`
 *   inside each target subfolder so open tabs never hit 404s on lazy chunks after a deploy.
 * - Preserves `deploy-pages.yml`'s clean-tree no-op skip: when build files are byte-identical
 *   and no retained assets expired (and `purgeOldAssets` is false), zero files are modified.
 * - Fail-closed security checks: rejects symlinks, non-regular files, path traversal, and
 *   spoofed manifest files inside `sourceDir`.
 */

import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RETENTION_MANIFEST_FILENAME = '.rm-asset-retention.json';
export const DEFAULT_MAX_RETAINED_DEPLOYS = 5;
export const DEFAULT_MAX_RETAINED_DAYS = 30;
const MS_PER_DAY = 86_400_000;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertPathInside(rootDir, candidatePath, label) {
  const resolvedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidatePath);
  if (
    resolvedCandidate !== resolvedRoot &&
    !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)
  ) {
    throw new Error(`ABORT: Path escapes ${label} root: ${candidatePath}`);
  }
}

function toPosixRelPath(rootDir, fullPath) {
  const rel = relative(rootDir, fullPath);
  const posix = rel.split(sep).join('/');
  if (!posix || posix.startsWith('../') || posix === '..' || posix.includes('\0')) {
    throw new Error(`ABORT: Invalid relative path: ${posix}`);
  }
  return posix;
}

export function isRetainedAssetPath(posixRelPath) {
  return posixRelPath.startsWith('assets/') && posixRelPath.length > 'assets/'.length;
}

function collectRegularFiles(rootDir, label) {
  const resolvedRoot = resolve(rootDir);
  const files = new Map();
  if (!existsSync(resolvedRoot)) {
    return files;
  }

  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`ABORT: ${label} root is not a regular directory: ${resolvedRoot}`);
  }

  function walk(currentDir) {
    const entries = readdirSync(currentDir).sort();
    for (const entryName of entries) {
      const fullPath = join(currentDir, entryName);
      assertPathInside(resolvedRoot, fullPath, label);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`ABORT: Detected symlink inside ${label}: ${fullPath}`);
      }
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const relPath = toPosixRelPath(resolvedRoot, fullPath);
        files.set(relPath, fullPath);
      } else {
        throw new Error(`ABORT: Detected non-regular file inside ${label}: ${fullPath}`);
      }
    }
  }

  walk(resolvedRoot);
  return files;
}

function readRetentionManifest(manifestPath) {
  if (!existsSync(manifestPath)) {
    return { valid: false, deployCount: 0, assets: Object.create(null) };
  }
  const stat = lstatSync(manifestPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`ABORT: Retention manifest is not a regular file: ${manifestPath}`);
  }
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      parsed.schemaVersion !== 1 ||
      !Number.isInteger(parsed.deployCount) ||
      parsed.deployCount < 0 ||
      !parsed.assets ||
      typeof parsed.assets !== 'object' ||
      Array.isArray(parsed.assets)
    ) {
      return { valid: false, deployCount: 0, assets: Object.create(null) };
    }

    const cleanAssets = Object.create(null);
    for (const [assetPath, meta] of Object.entries(parsed.assets)) {
      if (
        FORBIDDEN_OBJECT_KEYS.has(assetPath) ||
        !isRetainedAssetPath(assetPath) ||
        !meta ||
        typeof meta !== 'object' ||
        Array.isArray(meta)
      ) {
        continue;
      }
      const lastActiveDeploy = meta.lastActiveDeploy;
      const lastSeenAt = meta.lastSeenAt;
      if (
        Number.isInteger(lastActiveDeploy) &&
        lastActiveDeploy >= 0 &&
        typeof lastSeenAt === 'string' &&
        Number.isFinite(Date.parse(lastSeenAt))
      ) {
        cleanAssets[assetPath] = { lastActiveDeploy, lastSeenAt };
      }
    }

    return { valid: true, deployCount: parsed.deployCount, assets: cleanAssets };
  } catch {
    return { valid: false, deployCount: 0, assets: Object.create(null) };
  }
}

function ensureDirWithMode(dirPath, rootDir) {
  assertPathInside(rootDir, dirPath, 'target');
  const resolvedRoot = resolve(rootDir);
  const resolvedDir = resolve(dirPath);
  if (resolvedDir === resolvedRoot) {
    if (!existsSync(resolvedRoot)) {
      mkdirSync(resolvedRoot, { recursive: true });
    }
    chmodSync(resolvedRoot, 0o755);
    return;
  }

  const relSegments = relative(resolvedRoot, resolvedDir).split(sep).filter(Boolean);
  let cursor = resolvedRoot;
  if (!existsSync(cursor)) {
    mkdirSync(cursor, { recursive: true });
  }
  chmodSync(cursor, 0o755);
  for (const segment of relSegments) {
    cursor = join(cursor, segment);
    assertPathInside(resolvedRoot, cursor, 'target');
    if (!existsSync(cursor)) {
      mkdirSync(cursor);
    }
    chmodSync(cursor, 0o755);
  }
}

function pruneEmptySubdirs(currentDir, rootDir) {
  const resolvedRoot = resolve(rootDir);
  const entries = readdirSync(currentDir);
  for (const entryName of entries) {
    const fullPath = join(currentDir, entryName);
    const stat = lstatSync(fullPath);
    if (stat.isDirectory()) {
      pruneEmptySubdirs(fullPath, resolvedRoot);
    }
  }
  if (resolve(currentDir) !== resolvedRoot && readdirSync(currentDir).length === 0) {
    rmdirSync(currentDir);
  }
}

function filesAreIdentical(fileA, fileB) {
  const bufA = readFileSync(fileA);
  const bufB = readFileSync(fileB);
  return Buffer.compare(bufA, bufB) === 0;
}

export function syncPagesTarget({
  sourceDir,
  targetDir,
  maxRetainedDeploys = DEFAULT_MAX_RETAINED_DEPLOYS,
  maxRetainedDays = DEFAULT_MAX_RETAINED_DAYS,
  purgeOldAssets = false,
  nowMs = Date.now(),
}) {
  if (!sourceDir || !targetDir) {
    throw new Error('ABORT: Both sourceDir and targetDir are required.');
  }
  if (!Number.isInteger(maxRetainedDeploys) || maxRetainedDeploys < 0) {
    throw new Error(`ABORT: Invalid maxRetainedDeploys: ${String(maxRetainedDeploys)}`);
  }
  if (!Number.isInteger(maxRetainedDays) || maxRetainedDays < 1) {
    throw new Error(`ABORT: Invalid maxRetainedDays: ${String(maxRetainedDays)}`);
  }
  if (!Number.isFinite(nowMs)) {
    throw new Error(`ABORT: Invalid nowMs: ${String(nowMs)}`);
  }

  const resolvedSource = resolve(sourceDir);
  const resolvedTarget = resolve(targetDir);
  if (!existsSync(resolvedSource)) {
    throw new Error(`ABORT: sourceDir does not exist: ${resolvedSource}`);
  }

  const sourceFiles = collectRegularFiles(resolvedSource, 'source');
  if (sourceFiles.has(RETENTION_MANIFEST_FILENAME)) {
    throw new Error(
      `ABORT: sourceDir must not contain reserved manifest file ${RETENTION_MANIFEST_FILENAME}.`,
    );
  }

  const targetFiles = collectRegularFiles(resolvedTarget, 'target');
  const manifestPath = join(resolvedTarget, RETENTION_MANIFEST_FILENAME);
  assertPathInside(resolvedTarget, manifestPath, 'target');
  const prevManifest = readRetentionManifest(manifestPath);

  const changedFilesToWrite = [];
  for (const [relPath, srcFullPath] of sourceFiles.entries()) {
    const existingTargetPath = targetFiles.get(relPath);
    if (!existingTargetPath || !filesAreIdentical(srcFullPath, existingTargetPath)) {
      changedFilesToWrite.push(relPath);
    }
  }

  const obsoleteNonAssetFiles = [];
  const unreferencedAssets = [];
  for (const relPath of targetFiles.keys()) {
    if (relPath === RETENTION_MANIFEST_FILENAME) {
      continue;
    }
    if (sourceFiles.has(relPath)) {
      continue;
    }
    if (isRetainedAssetPath(relPath)) {
      unreferencedAssets.push(relPath);
    } else {
      obsoleteNonAssetFiles.push(relPath);
    }
  }

  const hasBuildContentChanges =
    changedFilesToWrite.length > 0 || obsoleteNonAssetFiles.length > 0;
  const nowIso = new Date(nowMs).toISOString();
  const nextDeployCount = hasBuildContentChanges
    ? prevManifest.deployCount + 1
    : !prevManifest.valid
      ? Math.max(prevManifest.deployCount, 1)
      : prevManifest.deployCount;

  const retainedAssetMeta = Object.create(null);
  const prunedAssets = [];

  for (const relPath of unreferencedAssets) {
    const existingMeta = prevManifest.assets[relPath] ?? {
      lastActiveDeploy: prevManifest.deployCount,
      lastSeenAt: nowIso,
    };
    const parsedLastSeen = Date.parse(existingMeta.lastSeenAt);
    const ageMs = Number.isFinite(parsedLastSeen) ? nowMs - parsedLastSeen : Number.POSITIVE_INFINITY;
    const deploysSinceActive = nextDeployCount - existingMeta.lastActiveDeploy;

    if (
      purgeOldAssets ||
      deploysSinceActive > maxRetainedDeploys ||
      ageMs > maxRetainedDays * MS_PER_DAY
    ) {
      prunedAssets.push(relPath);
    } else {
      retainedAssetMeta[relPath] = existingMeta;
    }
  }

  const activeAssetPaths = Array.from(sourceFiles.keys()).filter(isRetainedAssetPath);
  const expectedManifestAssetKeys = new Set([
    ...activeAssetPaths,
    ...Object.keys(retainedAssetMeta),
  ]);
  const prevManifestKeys = Object.keys(prevManifest.assets);
  const hasManifestDrift =
    !prevManifest.valid ||
    prevManifestKeys.length !== expectedManifestAssetKeys.size ||
    prevManifestKeys.some((k) => !expectedManifestAssetKeys.has(k));

  if (!hasBuildContentChanges && prunedAssets.length === 0 && !hasManifestDrift) {
    return {
      changed: false,
      deployCount: nextDeployCount,
      writtenFiles: [],
      deletedNonAssetFiles: [],
      retainedAssets: Object.keys(retainedAssetMeta).sort(),
      prunedAssets: [],
    };
  }

  ensureDirWithMode(resolvedTarget, resolvedTarget);

  for (const relPath of changedFilesToWrite) {
    const srcFullPath = sourceFiles.get(relPath);
    const dstFullPath = join(resolvedTarget, ...relPath.split('/'));
    assertPathInside(resolvedTarget, dstFullPath, 'target');
    ensureDirWithMode(dirname(dstFullPath), resolvedTarget);
    copyFileSync(srcFullPath, dstFullPath);
    chmodSync(dstFullPath, 0o644);
  }

  for (const relPath of [...obsoleteNonAssetFiles, ...prunedAssets]) {
    const dstFullPath = join(resolvedTarget, ...relPath.split('/'));
    assertPathInside(resolvedTarget, dstFullPath, 'target');
    unlinkSync(dstFullPath);
  }

  const nextAssetsSorted = {};
  const allAssetKeys = Array.from(expectedManifestAssetKeys).sort();
  for (const relPath of allAssetKeys) {
    if (sourceFiles.has(relPath)) {
      const existingMeta = prevManifest.assets[relPath];
      if (!hasBuildContentChanges && prevManifest.valid && existingMeta) {
        nextAssetsSorted[relPath] = existingMeta;
      } else {
        nextAssetsSorted[relPath] = {
          lastActiveDeploy: nextDeployCount,
          lastSeenAt: nowIso,
        };
      }
    } else {
      nextAssetsSorted[relPath] = retainedAssetMeta[relPath];
    }
  }

  const nextManifestPayload = `${JSON.stringify(
    {
      schemaVersion: 1,
      deployCount: nextDeployCount,
      assets: nextAssetsSorted,
    },
    null,
    2,
  )}\n`;
  writeFileSync(manifestPath, nextManifestPayload, 'utf8');
  chmodSync(manifestPath, 0o644);

  pruneEmptySubdirs(resolvedTarget, resolvedTarget);

  return {
    changed: true,
    deployCount: nextDeployCount,
    writtenFiles: changedFilesToWrite.sort(),
    deletedNonAssetFiles: obsoleteNonAssetFiles.sort(),
    retainedAssets: Object.keys(retainedAssetMeta).sort(),
    prunedAssets: prunedAssets.sort(),
  };
}

export function parseCliArgs(argv) {
  let sourceDir = '';
  let targetDir = '';
  let maxRetainedDeploys = DEFAULT_MAX_RETAINED_DEPLOYS;
  let maxRetainedDays = DEFAULT_MAX_RETAINED_DAYS;
  let purgeOldAssets = process.env.PURGE_OLD_ASSETS === 'true';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source') {
      sourceDir = argv[++i] ?? '';
    } else if (arg === '--target') {
      targetDir = argv[++i] ?? '';
    } else if (arg === '--max-deploys') {
      maxRetainedDeploys = Number.parseInt(argv[++i] ?? '', 10);
    } else if (arg === '--max-days') {
      maxRetainedDays = Number.parseInt(argv[++i] ?? '', 10);
    } else if (arg === '--purge-old-assets') {
      purgeOldAssets = true;
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }

  return {
    sourceDir,
    targetDir,
    maxRetainedDeploys,
    maxRetainedDays,
    purgeOldAssets,
  };
}

function isExecutedDirectly() {
  const entryPath = process.argv[1];
  if (!entryPath) return false;
  return resolve(entryPath) === resolve(fileURLToPath(import.meta.url));
}

if (isExecutedDirectly()) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = syncPagesTarget(options);
  console.log(
    `[sync-pages-assets] target=${options.targetDir} changed=${String(result.changed)} deployCount=${String(result.deployCount)} written=${String(result.writtenFiles.length)} deletedNonAssets=${String(result.deletedNonAssetFiles.length)} retainedOldAssets=${String(result.retainedAssets.length)} prunedAssets=${String(result.prunedAssets.length)}`,
  );
}
