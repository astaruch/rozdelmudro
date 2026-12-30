#!/usr/bin/env node
/**
 * scripts/run-visual-diff.mjs
 *
 * Orchestrates deterministic, zero-Firebase-leak, zero-Git-bloat visual captures:
 *   --mode=gallery    Build HEAD -> capture gallery -> generate manifest.json + index.html
 *   --mode=self-test  Build HEAD -> baseline vs same HEAD -> assert visual match
 *   --mode=diff       Build merge-base (in temp git archive) + HEAD -> diff -> generate gallery
 *   --mode=coverage   Build unminified+sourcemap HEAD -> Fiber visible-DOM + V8 JS coverage
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCoverageDelta } from './build-visual-coverage.mjs';
import { extractScenarioIdsFromSource } from './generate-visual-gallery.mjs';

const ROOT_DIR = process.cwd();
const BASE_PATH = '/rozdelmudro/';
const PORT = Number(process.env.VISUAL_PORT) || 4181;
const SERVER_URL = `http://127.0.0.1:${PORT}${BASE_PATH}`;

const DIST_HEAD = resolve(ROOT_DIR, 'dist-visual-head');
const DIST_BASE = resolve(ROOT_DIR, 'dist-visual-base');
const DIST_COVERAGE = resolve(ROOT_DIR, 'dist-visual-coverage');
const BASE_WORKTREE = resolve(ROOT_DIR, '.visual-worktree-base');
const BASELINES_DIR = resolve(ROOT_DIR, '.visual-baselines');
const RESULTS_DIR = resolve(ROOT_DIR, 'test-results-visual');
const GALLERY_DIR = resolve(ROOT_DIR, 'visual-gallery');
const COVERAGE_VISUAL_DIR = resolve(ROOT_DIR, 'coverage-visual');
const COVERAGE_DIFF_DIR = resolve(COVERAGE_VISUAL_DIR, 'diff');
const COVERAGE_DIFF_BASE_RAW = resolve(COVERAGE_DIFF_DIR, 'base');
const COVERAGE_DIFF_HEAD_RAW = resolve(COVERAGE_DIFF_DIR, 'head');
const COVERAGE_DIFF_BASE_OUT = resolve(COVERAGE_DIFF_DIR, 'base-out');
const COVERAGE_DIFF_HEAD_OUT = resolve(COVERAGE_DIFF_DIR, 'head-out');
const COVERAGE_DIFF_DELTA_JSON = resolve(COVERAGE_DIFF_DIR, 'delta.json');
const GALLERY_RESULTS_JSON = resolve(GALLERY_DIR, 'playwright-results.json');
const GALLERY_IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const GALLERY_META_DIR = resolve(GALLERY_DIR, '.meta');
const GALLERY_EXPECTED_JSON = resolve(GALLERY_DIR, '.expected-scenarios.json');
const GALLERY_BASE_STATUS_JSON = resolve(GALLERY_DIR, '.base-status.json');
const GALLERY_MANIFEST_JSON = resolve(GALLERY_DIR, 'manifest.json');

const VISUAL_BUILD_ENV = {
  VITE_BASE_PATH: BASE_PATH,
  VITE_DEFAULT_LOCALE: 'sk',
  VITE_ENABLE_E2E_BRIDGE: 'true',
  VITE_USE_FIREBASE_EMULATOR: '',
  VITE_FIREBASE_API_KEY: '',
  VITE_FIREBASE_AUTH_DOMAIN: '',
  VITE_FIREBASE_PROJECT_ID: '',
  VITE_FIREBASE_STORAGE_BUCKET: '',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '',
  VITE_FIREBASE_APP_ID: '',
  VITE_FIREBASE_MEASUREMENT_ID: '',
  VITE_FIREBASE_VAPID_KEY: '',
  VITE_FIREBASE_REGION: '',
  VITE_RECAPTCHA_SITE_KEY: '',
  VITE_RECAPTCHA_V3_SITE_KEY: '',
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

export function sanitizeDisplayLabel(raw) {
  if (typeof raw !== 'string') return '';
  return Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

export function formatDisplayLabels({
  mode = 'diff',
  baseRef = '',
  headSha = '',
  branchName = '',
  baseLabelArg = '',
  headLabelArg = '',
} = {}) {
  const shaInBase = String(baseRef || '').match(/\(([0-9a-fA-F]{7,40})\)$/)?.[1] || '';
  const refPart = String(baseRef || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/^origin\//, '')
    .trim();

  const cleanBaseArg = sanitizeDisplayLabel(baseLabelArg);
  let baseDisplayLabel = '';
  if (cleanBaseArg) {
    baseDisplayLabel =
      shaInBase && !cleanBaseArg.includes(shaInBase)
        ? `${cleanBaseArg} · ${shaInBase}`
        : cleanBaseArg;
  } else if (mode === 'self-test') {
    const cleanHead = String(headSha || '').replace(/-dirty$/, '');
    baseDisplayLabel = cleanHead ? `self-test · ${cleanHead}` : 'self-test';
  } else if (refPart || shaInBase) {
    baseDisplayLabel =
      refPart && shaInBase && refPart !== shaInBase && !refPart.startsWith(shaInBase)
        ? `${refPart} · ${shaInBase}`
        : refPart || shaInBase;
  }

  const cleanHeadArg = sanitizeDisplayLabel(headLabelArg);
  let headDisplayLabel;
  if (cleanHeadArg) {
    headDisplayLabel = cleanHeadArg;
  } else {
    const rawHead = String(headSha || '');
    const isDirty = rawHead.endsWith('-dirty');
    const cleanSha = isDirty ? rawHead.slice(0, -'-dirty'.length) : rawHead;
    const rawBranch =
      branchName && branchName !== 'HEAD' ? sanitizeDisplayLabel(branchName) : '';
    const shortBranch = rawBranch.length > 32 ? `${rawBranch.slice(0, 31)}…` : rawBranch;
    const prefix = shortBranch && cleanSha ? `${shortBranch} · ${cleanSha}` : shortBranch || cleanSha;
    headDisplayLabel = prefix
      ? `${prefix}${isDirty ? ' + uncommitted changes' : ''}`
      : isDirty
        ? 'uncommitted changes'
        : 'current';
  }

  return {
    baseDisplayLabel: sanitizeDisplayLabel(baseDisplayLabel),
    headDisplayLabel: sanitizeDisplayLabel(headDisplayLabel),
  };
}

export function parseArgs(argv) {
  const opts = {
    mode: 'gallery',
    base: '',
    baseLabel: '',
    headLabel: '',
    scenarios: undefined,
    flows: undefined,
    withCoverage: false,
    noHtml: false,
  };
  let hasBase = false;
  let hasBaseLabel = false;
  let hasHeadLabel = false;
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--base=')) {
      hasBase = true;
      opts.base = arg.slice('--base='.length);
    } else if (arg.startsWith('--base-label=')) {
      hasBaseLabel = true;
      opts.baseLabel = sanitizeDisplayLabel(arg.slice('--base-label='.length));
    } else if (arg.startsWith('--head-label=')) {
      hasHeadLabel = true;
      opts.headLabel = sanitizeDisplayLabel(arg.slice('--head-label='.length));
    } else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else if (arg.startsWith('--flows=')) opts.flows = arg.slice('--flows='.length);
    else if (arg === '--with-coverage') opts.withCoverage = true;
    else if (arg === '--no-html') opts.noHtml = true;
    else {
      throw new Error(
        `Unknown argument: ${arg}. Allowed: --mode=, --base=, --base-label=, --head-label=, --scenarios=, --flows=, --with-coverage, --no-html`,
      );
    }
  }
  if (!['gallery', 'self-test', 'diff', 'coverage'].includes(opts.mode)) {
    throw new Error(`Invalid --mode=${opts.mode}. Expected gallery, self-test, diff, or coverage.`);
  }
  if (opts.withCoverage && opts.mode !== 'diff') {
    throw new Error(
      `Invalid --with-coverage with --mode=${opts.mode}: --with-coverage is only supported with --mode=diff.`,
    );
  }
  if (opts.noHtml && opts.mode !== 'coverage' && !opts.withCoverage) {
    throw new Error(
      `Invalid --no-html with --mode=${opts.mode}: requires --mode=coverage or --with-coverage.`,
    );
  }
  if (hasBase && !opts.base.trim()) {
    throw new Error('Invalid empty --base value.');
  }
  if (hasBaseLabel && !opts.baseLabel) {
    throw new Error('Invalid empty --base-label value.');
  }
  if (hasHeadLabel && !opts.headLabel) {
    throw new Error('Invalid empty --head-label value.');
  }
  return opts;
}

function captureStdout(cmd, args, cwd = ROOT_DIR) {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) return '';
  return (res.stdout || '').trim();
}

function readBuildId(distDir) {
  const htmlPath = resolve(distDir, 'index.html');
  if (!existsSync(htmlPath)) return '';
  const html = readFileSync(htmlPath, 'utf8');
  const match = html.match(/<meta\b[^>]*\bname=["']rm-build-id["'][^>]*\bcontent=["']([^"']+)["']/i);
  return match ? match[1] : '';
}

let activeChild = null;
let activeChildExitPromise = null;
let lastChildPgid = null;
let shuttingDown = false;

function runChildProcess(cmd, args, opts = {}) {
  if (shuttingDown) {
    return new Promise(() => {});
  }
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, {
      stdio: 'inherit',
      cwd: opts.cwd || ROOT_DIR,
      env: { ...process.env, ...(opts.env || {}) },
      detached: true,
    });
    activeChild = child;
    if (child.pid) {
      lastChildPgid = child.pid;
    }
    const exitPromise = new Promise((resExit) => {
      let settled = false;
      const done = (code) => {
        if (settled) return;
        settled = true;
        if (activeChild === child) {
          activeChild = null;
          activeChildExitPromise = null;
        }
        resExit(code ?? 1);
      };
      child.once('exit', (code) => done(code));
      child.once('error', (err) => {
        console.error(`[visual] Failed to spawn ${cmd}:`, err?.message || err);
        done(1);
      });
    });
    activeChildExitPromise = exitPromise;
    exitPromise.then((code) => {
      if (!shuttingDown) resolvePromise(code);
    });
  });
}

function isProcessGroupAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

function signalProcessGroup(child, signal) {
  if (!child || !child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Child already exited
    }
  }
}

async function waitForProcessGroupExit(pid, exitPromise, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let leaderExited = false;
  exitPromise.then(() => {
    leaderExited = true;
  });
  while (Date.now() < deadline) {
    if (leaderExited && !isProcessGroupAlive(pid)) return true;
    await new Promise((res) => setTimeout(res, 50));
  }
  return leaderExited && !isProcessGroupAlive(pid);
}

async function waitForProcessGroupDead(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessGroupAlive(pid)) return true;
    await new Promise((res) => setTimeout(res, 50));
  }
  return !isProcessGroupAlive(pid);
}

async function terminateActiveChild(timeoutMs = 5_000) {
  const child = activeChild;
  const exitPromise = activeChildExitPromise;
  if (!child || !exitPromise) {
    if (lastChildPgid && isProcessGroupAlive(lastChildPgid)) {
      const pgid = lastChildPgid;
      try {
        process.kill(-pgid, 'SIGTERM');
      } catch {
        // Group already exited
      }
      const exited = await waitForProcessGroupDead(pgid, timeoutMs);
      if (!exited) {
        try {
          process.kill(-pgid, 'SIGKILL');
        } catch {
          // Group already exited
        }
        await waitForProcessGroupDead(pgid, 1_000);
      }
    }
    lastChildPgid = null;
    return;
  }
  const pid = child.pid;
  signalProcessGroup(child, 'SIGTERM');
  const exited = pid
    ? await waitForProcessGroupExit(pid, exitPromise, timeoutMs)
    : false;
  if (!exited) {
    signalProcessGroup(child, 'SIGKILL');
    if (pid) {
      await waitForProcessGroupExit(pid, exitPromise, 1_000);
    } else {
      await Promise.race([exitPromise, new Promise((res) => setTimeout(res, 1_000))]);
    }
  }
  if (!pid || !isProcessGroupAlive(pid)) {
    lastChildPgid = null;
  }
}

async function buildBundle(sourceDir, outDir, extraArgs = []) {
  console.log(`[visual] Building ${sourceDir} -> ${outDir}`);
  rmSync(outDir, { recursive: true, force: true });
  const localViteBin = resolve(sourceDir, 'node_modules/vite/bin/vite.js');
  const viteBin = existsSync(localViteBin)
    ? localViteBin
    : resolve(ROOT_DIR, 'node_modules/vite/bin/vite.js');
  const isUnminifiedCoverageBuild =
    extraArgs.includes('--minify') && extraArgs.includes('false');
  const viteArgs = isUnminifiedCoverageBuild
    ? [viteBin, 'build', '--mode', 'visual-coverage', '--outDir', outDir, '--emptyOutDir', ...extraArgs]
    : [viteBin, 'build', '--outDir', outDir, '--emptyOutDir', ...extraArgs];
  const status = await runChildProcess(
    process.execPath,
    viteArgs,
    { cwd: sourceDir, env: VISUAL_BUILD_ENV },
  );
  if (status !== 0) {
    throw new Error(`Vite build failed (exit ${status}) for ${sourceDir}`);
  }
  return readBuildId(outDir);
}

function hashFileSha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function canonicalizeLockfileJson(filePath) {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  if (parsed && typeof parsed === 'object') {
    delete parsed.version;
    if (parsed.packages && typeof parsed.packages === 'object' && parsed.packages['']) {
      delete parsed.packages[''].version;
    }
  }
  return JSON.stringify(parsed);
}

/**
 * Returns true when Base must run `npm ci --ignore-scripts` instead of symlinking HEAD's
 * node_modules. Ignores version-only `package-lock.json` bumps (`version` and
 * `packages[""].version`) so routine `npm run version:bump` branches avoid networked installs.
 */
export function shouldInstallBaseDependencies(baseDir, headDir) {
  const baseLock = resolve(baseDir, 'package-lock.json');
  const headLock = resolve(headDir, 'package-lock.json');
  if (!existsSync(baseLock) || !existsSync(headLock)) return true;
  try {
    return canonicalizeLockfileJson(baseLock) !== canonicalizeLockfileJson(headLock);
  } catch {
    return hashFileSha256(baseLock) !== hashFileSha256(headLock);
  }
}

function assertPortAvailable(port) {
  return new Promise((resolvePromise, reject) => {
    const probe = createNetServer();
    probe.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${port} is already in use. Stop the other process or set VISUAL_PORT.`));
      } else {
        reject(err);
      }
    });
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => resolvePromise());
    });
  });
}

function readLockRecord(lockPath) {
  try {
    const raw = readFileSync(lockPath, 'utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Number.isInteger(parsed.pid) && typeof parsed.token === 'string') {
      return parsed;
    }
    return null;
  } catch (err) {
    return err?.code === 'ENOENT' ? undefined : null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

export function acquireRunLock(rootDir, lockDir = tmpdir()) {
  let canonicalRoot = resolve(rootDir);
  try {
    canonicalRoot = realpathSync(rootDir);
  } catch {
    // Fallback to resolved path when rootDir does not exist yet
  }
  const key = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 12);
  const lockPath = join(lockDir, `rm-visual-lock-${key}.pid`);
  const guardPath = `${lockPath}.takeover`;
  const token = randomBytes(8).toString('hex');
  const tmpPath = `${lockPath}.${process.pid}.${token}`;
  const payload = JSON.stringify({ pid: process.pid, token, createdAt: Date.now() });
  let released = false;

  const assertStale = (cause) => {
    const existing = readLockRecord(lockPath);
    if (existing && isProcessAlive(existing.pid)) {
      throw new Error(
        `Another visual run (PID ${existing.pid}) is already active for ${rootDir}. Lock file: ${lockPath}`,
        { cause },
      );
    }
    return existing;
  };

  writeFileSync(tmpPath, `${payload}\n`, 'utf8');
  try {
    let acquired = false;
    for (let attempt = 0; attempt < 3 && !acquired; attempt += 1) {
      try {
        linkSync(tmpPath, lockPath);
        acquired = true;
      } catch (err) {
        if (!err || err.code !== 'EEXIST') throw err;
        const existing = assertStale(err);
        if (existing === undefined) {
          // Lock was released between linkSync and readLockRecord; retry atomic link.
          continue;
        }
        try {
          linkSync(tmpPath, guardPath);
        } catch (guardErr) {
          if (guardErr && guardErr.code === 'EEXIST') {
            const guard = readLockRecord(guardPath);
            const hint =
              guard && !isProcessAlive(guard.pid)
                ? ` Its owner (PID ${guard.pid}) is no longer running; delete the guard file and retry.`
                : '';
            throw new Error(
              `Another visual run is recovering the stale lock for ${rootDir}. Guard file: ${guardPath}.${hint}`,
              { cause: guardErr },
            );
          }
          throw guardErr;
        }
        try {
          if (assertStale(err) !== undefined) {
            rmSync(lockPath, { force: true });
          }
          try {
            linkSync(tmpPath, lockPath);
            acquired = true;
          } catch (claimErr) {
            if (claimErr && claimErr.code === 'EEXIST') {
              throw new Error(
                `Another visual run acquired the lock concurrently for ${rootDir}. Lock file: ${lockPath}`,
                { cause: claimErr },
              );
            }
            throw claimErr;
          }
        } finally {
          rmSync(guardPath, { force: true });
        }
      }
    }
    if (!acquired) {
      throw new Error(`Could not acquire visual run lock for ${rootDir}. Lock file: ${lockPath}`);
    }
  } finally {
    rmSync(tmpPath, { force: true });
  }

  return () => {
    if (released) return;
    released = true;
    const owner = readLockRecord(lockPath);
    if (owner && owner.token === token) {
      rmSync(lockPath, { force: true });
    }
  };
}

async function extractBaseArchive(sha, destDir) {
  const tarPath = join(destDir, '.base-archive.tar');
  const archiveStatus = await runChildProcess('git', ['archive', '--format=tar', '-o', tarPath, sha]);
  if (archiveStatus !== 0) {
    throw new Error(`Failed to archive base commit ${sha}.`);
  }
  try {
    const extractStatus = await runChildProcess('tar', ['-xf', tarPath, '-C', destDir]);
    if (extractStatus !== 0) {
      throw new Error(`Failed to extract base archive for ${sha}.`);
    }
  } finally {
    rmSync(tarPath, { force: true });
  }
}

function startStaticServer(rootDir) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      let filePath;
      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
        if (!reqUrl.pathname.startsWith(BASE_PATH)) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        const relRaw = decodeURIComponent(reqUrl.pathname.slice(BASE_PATH.length));
        const safeRel = normalize(relRaw).replace(/^(\.\.(\/|\\|$))+/, '');
        filePath = join(rootDir, safeRel);
        if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
          filePath = join(rootDir, 'index.html');
        }
      } catch {
        res.statusCode = 400;
        res.end('Bad request');
        return;
      }

      try {
        const data = readFileSync(filePath);
        const ext = extname(filePath).toLowerCase();
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.statusCode = 200;
        res.end(data);
      } catch {
        res.statusCode = 404;
        res.end('Not found');
      }
    });

    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolvePromise(server));
  });
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  server.closeAllConnections?.();
  return new Promise((resolvePromise) => server.close(() => resolvePromise()));
}

function runPlaywright(
  visualMode,
  scenarios,
  updateSnapshots = false,
  flows = '',
  covOpts = {},
) {
  const playwrightCli = resolve(ROOT_DIR, 'node_modules/@playwright/test/cli.js');
  const args = [
    playwrightCli,
    'test',
    '--config=playwright.visual.config.ts',
    updateSnapshots ? '--update-snapshots=all' : '--update-snapshots=none',
  ];
  const env = {
    VISUAL_BASE_URL: SERVER_URL,
    VISUAL_MODE: visualMode,
    VISUAL_SCENARIO_IDS: scenarios || '',
    VISUAL_FLOW_IDS: flows || '',
    VISUAL_COLLECT_COVERAGE: covOpts.collectCoverage ? '1' : '0',
    VISUAL_COVERAGE_RAW_DIR: covOpts.rawDir || '',
  };

  return runChildProcess(process.execPath, args, { cwd: ROOT_DIR, env });
}

export function loadBaseScenarioIds(baseDir) {
  const { validScenarioIds } = extractPreflightRegistry(resolve(baseDir, 'e2e-visual', 'flows'));
  return [...validScenarioIds].sort();
}

export function resolveBaseCommit(requested, cwd = ROOT_DIR) {
  if (requested && requested.startsWith('-')) {
    throw new Error(`Invalid --base ref "${requested}": leading "-" is not allowed.`);
  }
  const candidates = requested ? [requested] : ['origin/main', 'main'];
  for (const ref of candidates) {
    const mb = captureStdout('git', ['merge-base', 'HEAD', ref], cwd);
    if (mb) return { ref, sha: mb };
  }
  throw new Error(
    requested
      ? `Could not resolve git merge-base against requested ref "${requested}".`
      : 'Could not resolve git merge-base against origin/main or main.',
  );
}

export function collectBaseStatus(baseExitCode, resultsJsonPath = GALLERY_RESULTS_JSON) {
  if (!existsSync(resultsJsonPath)) {
    return { baseExitCode, hasResults: false, failedIds: [] };
  }
  const failedIds = new Set();
  let specCount = 0;
  try {
    const parsed = JSON.parse(readFileSync(resultsJsonPath, 'utf8'));
    const visit = (suite) => {
      for (const spec of suite.specs || []) {
        const match = String(spec.title || '').match(/^([A-Z]\d{2})\s+/);
        if (!match) continue;
        specCount += 1;
        const test = (spec.tests || [])[0];
        const results = test?.results || [];
        const last = results[results.length - 1];
        if (!last || last.status !== 'passed') {
          failedIds.add(match[1]);
        }
      }
      for (const child of suite.suites || []) visit(child);
    };
    for (const suite of parsed.suites || []) visit(suite);
  } catch {
    return { baseExitCode, hasResults: false, failedIds: [] };
  }
  return { baseExitCode, hasResults: specCount > 0, failedIds: [...failedIds].sort() };
}

function clearGalleryCaptureOutputs() {
  rmSync(GALLERY_IMAGES_DIR, { recursive: true, force: true });
  rmSync(GALLERY_META_DIR, { recursive: true, force: true });
  rmSync(GALLERY_RESULTS_JSON, { force: true });
  rmSync(GALLERY_EXPECTED_JSON, { force: true });
}

/**
 * Splits visual exit codes so CI and pre-merge gates can distinguish:
 *   0 = clean (zero failures, zero visual diffs)
 *   2 = visual diffs, new-no-baseline, or partial base-failed screens to review (diff mode only)
 *   1 = hard failure (crash, failed scenario, nothing compared, generator error, or self-test mismatch)
 */
export function computeVisualExitCode({ mode, summary, generatorExit, playwrightExit }) {
  if (generatorExit !== 0) return 1;
  if (!summary || (summary.total || 0) === 0) return 1;
  if ((summary.failed || 0) > 0) return 1;
  const changed = summary.changed || 0;
  const newNoBaseline = summary.newNoBaseline || 0;
  const baseFailed = summary.baseFailed || 0;
  if (mode === 'self-test') {
    return changed > 0 || newNoBaseline > 0 || baseFailed > 0 || playwrightExit !== 0 ? 1 : 0;
  }
  if (mode === 'diff') {
    const compared = (summary.same || 0) + changed;
    if (summary.baseCrashed || (baseFailed > 0 && compared === 0)) {
      return 1;
    }
    if (changed > 0 || newNoBaseline > 0 || baseFailed > 0) return 2;
    return playwrightExit !== 0 ? 1 : 0;
  }
  return playwrightExit !== 0 ? 1 : 0;
}

export function validateVisualWorkersEnv(raw = process.env.VISUAL_WORKERS) {
  if (raw === undefined || raw === null) return;
  const trimmed = String(raw).trim();
  if (!trimmed) return;
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new Error(`Invalid VISUAL_WORKERS="${raw}". Expected a positive integer (e.g., 1, 2, 3).`);
  }
}

export function extractPreflightRegistry(flowsDir = resolve(ROOT_DIR, 'e2e-visual', 'flows')) {
  const validScenarioIds = new Set();
  const flowIdByToken = new Map();
  const validFlowLabels = [];
  if (!existsSync(flowsDir)) {
    return { validScenarioIds, flowIdByToken, validFlowLabels };
  }
  for (const file of readdirSync(flowsDir).sort()) {
    if (!file.endsWith('.ts')) continue;
    const src = readFileSync(join(flowsDir, file), 'utf8');
    for (const id of extractScenarioIdsFromSource(src)) {
      validScenarioIds.add(id);
    }
    const metaMatch = src.match(/export const FLOW_\d+_META[^=]*=\s*\{([\s\S]*?)\}(?:\s*satisfies\s+FlowMeta)?;/);
    if (metaMatch) {
      const numMatch = metaMatch[1].match(/\bid:\s*(\d+)\s*,/);
      const slugMatch = metaMatch[1].match(/\bslug:\s*['"]([^'"]+)['"]\s*,/);
      if (numMatch && slugMatch) {
        flowIdByToken.set(numMatch[1], Number(numMatch[1]));
        flowIdByToken.set(slugMatch[1].toLowerCase(), Number(numMatch[1]));
        validFlowLabels.push(`${numMatch[1]} (${slugMatch[1]})`);
      }
    }
  }
  return { validScenarioIds, flowIdByToken, validFlowLabels };
}

export function validateFiltersPreflight(
  scenariosRaw,
  flowsRaw,
  flowsDir = resolve(ROOT_DIR, 'e2e-visual', 'flows'),
) {
  if (scenariosRaw === undefined && flowsRaw === undefined) return;
  if (!existsSync(flowsDir)) return;

  const { validScenarioIds, flowIdByToken, validFlowLabels } = extractPreflightRegistry(flowsDir);

  if (scenariosRaw !== undefined) {
    const tokens = scenariosRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`Invalid empty --scenarios filter "${scenariosRaw}".`);
    }
    const unknown = tokens.filter((id) => !validScenarioIds.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown scenario ID(s): ${unknown.join(', ')}. Valid IDs: ${[...validScenarioIds].join(', ')}`,
      );
    }
  }
  if (flowsRaw !== undefined) {
    const tokens = flowsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`Invalid empty --flows filter "${flowsRaw}".`);
    }
    const unknown = tokens.filter((tok) => !flowIdByToken.has(tok.toLowerCase()));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown flow filter(s): ${unknown.join(', ')}. Valid flows: ${validFlowLabels.join(', ')}`,
      );
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  validateVisualWorkersEnv();
  validateFiltersPreflight(opts.scenarios, opts.flows);
  const rawHeadSha = captureStdout('git', ['rev-parse', '--short', 'HEAD']) || 'head';
  const isDirty = Boolean(captureStdout('git', ['status', '--porcelain']));
  const headSha = isDirty && rawHeadSha !== 'head' ? `${rawHeadSha}-dirty` : rawHeadSha;
  let baseRef = '';
  let baseShaShort = '';
  let baseBuildId = '';
  let headBuildId = '';
  let identicalBundle = false;
  let server = null;
  let baseTmpDir = '';
  let exitCode = 0;
  let diffCoverageSummaryPath = '';
  let diffCoverageDeltaPath = '';
  let diffCoverageHtmlPath = '';

  // Acquire exclusive lock and verify port availability BEFORE wiping any outputs.
  const releaseLock = acquireRunLock(ROOT_DIR);
  let cleanupPromise = null;
  const runCleanup = async () => {
    try {
      await terminateActiveChild();
      await closeServer(server);
      server = null;
      if (baseTmpDir && existsSync(baseTmpDir)) {
        rmSync(baseTmpDir, { recursive: true, force: true });
        baseTmpDir = '';
      }
    } finally {
      releaseLock();
    }
  };
  const cleanupTempResources = () => {
    if (!cleanupPromise) cleanupPromise = runCleanup();
    return cleanupPromise;
  };

  const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
  const onSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const code = SIGNAL_EXIT_CODES[signal] || 143;
    console.warn(`\n[visual] Received ${signal}, cleaning up...`);
    cleanupTempResources()
      .catch(() => {})
      .finally(() => process.exit(code));
  };
  for (const sig of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
    process.on(sig, onSignal);
  }

  let finalExit;
  try {
    await assertPortAvailable(PORT);

    // Migrate away from legacy in-repo .visual-worktree-base/ if left behind by an older run.
    if (existsSync(BASE_WORKTREE)) {
      captureStdout('git', ['worktree', 'remove', '--force', BASE_WORKTREE]);
      rmSync(BASE_WORKTREE, { recursive: true, force: true });
      captureStdout('git', ['worktree', 'prune']);
    }

    if (opts.mode === 'coverage') {
      rmSync(COVERAGE_VISUAL_DIR, { recursive: true, force: true });
      mkdirSync(COVERAGE_VISUAL_DIR, { recursive: true });
    } else {
      rmSync(GALLERY_DIR, { recursive: true, force: true });
      mkdirSync(GALLERY_DIR, { recursive: true });
    }

    if (opts.mode === 'coverage') {
      headBuildId = await buildBundle(ROOT_DIR, DIST_COVERAGE, ['--sourcemap', '--minify', 'false']);
      server = await startStaticServer(DIST_COVERAGE);
      exitCode = await runPlaywright('coverage', opts.scenarios, false, opts.flows, {
        collectCoverage: true,
        rawDir: resolve(COVERAGE_VISUAL_DIR, '.raw'),
      });
    } else if (opts.mode === 'gallery') {
      headBuildId = await buildBundle(ROOT_DIR, DIST_HEAD);
      server = await startStaticServer(DIST_HEAD);
      exitCode = await runPlaywright('gallery', opts.scenarios, false, opts.flows);
    } else if (opts.mode === 'self-test') {
      headBuildId = await buildBundle(ROOT_DIR, DIST_HEAD);
      baseBuildId = headBuildId;
      baseRef = `${headSha} (self-test)`;
      rmSync(BASELINES_DIR, { recursive: true, force: true });
      rmSync(RESULTS_DIR, { recursive: true, force: true });

      server = await startStaticServer(DIST_HEAD);
      console.log('[visual] Step 1/2: Capturing baselines from HEAD...');
      const baseCode = await runPlaywright('baseline', opts.scenarios, true, opts.flows);
      const baseStatus = collectBaseStatus(baseCode);
      clearGalleryCaptureOutputs();
      mkdirSync(GALLERY_DIR, { recursive: true });
      writeFileSync(
        GALLERY_BASE_STATUS_JSON,
        JSON.stringify(baseStatus, null, 2),
        'utf8',
      );
      if (baseCode !== 0) {
        console.warn(`[visual] WARNING: self-test baseline exited ${baseCode} (${baseStatus.failedIds.length} failed); continuing HEAD diff capture to surface failures.`);
      }
      console.log('[visual] Step 2/2: Comparing HEAD against itself (expect visual match)...');
      const diffCode = await runPlaywright('diff', opts.scenarios, false, opts.flows);
      exitCode = baseCode !== 0 ? 1 : diffCode;
    } else if (opts.mode === 'diff') {
      const { ref, sha } = resolveBaseCommit(opts.base);
      baseShaShort = sha.slice(0, 7);
      baseRef = `${ref} (${baseShaShort})`;
      rmSync(BASELINES_DIR, { recursive: true, force: true });
      rmSync(RESULTS_DIR, { recursive: true, force: true });
      if (opts.withCoverage) {
        rmSync(COVERAGE_DIFF_DIR, { recursive: true, force: true });
        mkdirSync(COVERAGE_DIFF_DIR, { recursive: true });
      }

      baseTmpDir = mkdtempSync(join(tmpdir(), 'rm-visual-base-'));
      console.log(`[visual] Extracting base ${baseRef} -> ${baseTmpDir}`);
      await extractBaseArchive(sha, baseTmpDir);

      const installBaseDeps = shouldInstallBaseDependencies(baseTmpDir, ROOT_DIR);
      if (installBaseDeps) {
        console.log('[visual] Base package-lock.json differs from HEAD — running npm ci --ignore-scripts in temp base...');
        const ciStatus = await runChildProcess('npm', ['ci', '--ignore-scripts'], { cwd: baseTmpDir });
        if (ciStatus !== 0) {
          throw new Error(`npm ci --ignore-scripts failed (exit ${ciStatus}) for base ${baseRef}`);
        }
      } else {
        symlinkSync(resolve(ROOT_DIR, 'node_modules'), resolve(baseTmpDir, 'node_modules'), 'dir');
      }

      // Minified rm-build-id precheck (<2s each) before deciding whether unminified coverage builds are needed.
      baseBuildId = await buildBundle(baseTmpDir, DIST_BASE);
      headBuildId = await buildBundle(ROOT_DIR, DIST_HEAD);
      if (baseBuildId && headBuildId && baseBuildId === headBuildId) {
        identicalBundle = true;
        console.log(
          `[visual] Base and HEAD share identical rm-build-id (${headBuildId}) — running single HEAD pass (identical bundle).`,
        );
        if (opts.withCoverage) {
          await buildBundle(ROOT_DIR, DIST_HEAD, ['--sourcemap', '--minify', 'false']);
        }
        server = await startStaticServer(DIST_HEAD);
        exitCode = await runPlaywright(
          'gallery',
          opts.scenarios,
          false,
          opts.flows,
          opts.withCoverage
            ? { collectCoverage: true, rawDir: COVERAGE_DIFF_HEAD_RAW }
            : {},
        );
      } else {
        if (opts.withCoverage) {
          await buildBundle(baseTmpDir, DIST_BASE, ['--sourcemap', '--minify', 'false']);
          await buildBundle(ROOT_DIR, DIST_HEAD, ['--sourcemap', '--minify', 'false']);
        }
        server = await startStaticServer(DIST_BASE);
        console.log(`[visual] Step 1/2: Capturing baselines from ${baseRef}...`);
        const baseCode = await runPlaywright(
          'baseline',
          opts.scenarios,
          true,
          opts.flows,
          opts.withCoverage
            ? { collectCoverage: true, rawDir: COVERAGE_DIFF_BASE_RAW }
            : {},
        );
        const baseStatus = collectBaseStatus(baseCode);
        await closeServer(server);
        server = null;

        // Clear any Step 1 outputs before Step 2 so stale Base artifacts never appear as HEAD.
        clearGalleryCaptureOutputs();
        mkdirSync(GALLERY_DIR, { recursive: true });
        writeFileSync(
          GALLERY_BASE_STATUS_JSON,
          JSON.stringify(baseStatus, null, 2),
          'utf8',
        );
        if (baseCode !== 0) {
          console.warn(`[visual] WARNING: Base pass exited ${baseCode} (${baseStatus.failedIds.length} failed, hasResults=${baseStatus.hasResults}); continuing HEAD pass so new/changed screens are still captured.`);
        }

        server = await startStaticServer(DIST_HEAD);
        console.log(`[visual] Step 2/2: Comparing HEAD (${headSha}) against ${baseRef}...`);
        exitCode = await runPlaywright(
          'diff',
          opts.scenarios,
          false,
          opts.flows,
          opts.withCoverage
            ? { collectCoverage: true, rawDir: COVERAGE_DIFF_HEAD_RAW }
            : {},
        );
      }

      await closeServer(server);
      server = null;

      // Build Before & After coverage summaries inside try BEFORE cleanupTempResources deletes baseTmpDir.
      // Non-fatal: coverage errors must never alter run-visual-diff exit codes (0/1/2).
      if (opts.withCoverage) {
        try {
          const isFiltered = Boolean(opts.scenarios?.trim() || opts.flows?.trim());
          const filterParts = [];
          if (opts.scenarios?.trim()) filterParts.push(`--scenarios=${opts.scenarios.trim()}`);
          if (opts.flows?.trim()) filterParts.push(`--flows=${opts.flows.trim()}`);
          const filterReason = isFiltered ? `filtered run (${filterParts.join(', ')})` : '';

          const headCovArgs = [
            resolve(ROOT_DIR, 'scripts/build-visual-coverage.mjs'),
            `--head-sha=${headSha}`,
            `--source-root=${ROOT_DIR}`,
            `--dist-dir=${DIST_HEAD}`,
            `--raw-dir=${COVERAGE_DIFF_HEAD_RAW}`,
            `--out-dir=${COVERAGE_DIFF_HEAD_OUT}`,
            `--scenarios=${opts.scenarios ?? ''}`,
            `--flows=${opts.flows ?? ''}`,
            '--ignore-playwright-exit',
            '--allow-self-check-fail',
          ];
          if (opts.noHtml) headCovArgs.push('--no-html');
          const headCovExit = await runChildProcess(process.execPath, headCovArgs);
          const headSumFile = resolve(COVERAGE_DIFF_HEAD_OUT, 'summary.json');
          const headSummary =
            headCovExit === 0 && existsSync(headSumFile)
              ? JSON.parse(readFileSync(headSumFile, 'utf8'))
              : null;

          let baseSummary = null;
          let baseUnavailableReason = '';
          let removedBaseIds = [];
          if (!isFiltered && headSummary) {
            const baseScenarioIds = loadBaseScenarioIds(baseTmpDir);
            const headScenarioIdSet = new Set(loadBaseScenarioIds(ROOT_DIR));
            const commonBaseIds = baseScenarioIds.filter((id) => headScenarioIdSet.has(id));
            removedBaseIds = baseScenarioIds.filter((id) => !headScenarioIdSet.has(id));
            if (removedBaseIds.length > 0) {
              console.log(
                `[visual] Base scenario intersection: ${commonBaseIds.length}/${baseScenarioIds.length} shared (${removedBaseIds.length} removed/renamed on HEAD: ${removedBaseIds.join(', ')})`,
              );
            }
            if (baseScenarioIds.length === 0) {
              baseUnavailableReason = 'no visual scenarios found on before ref';
            } else if (commonBaseIds.length === 0) {
              baseUnavailableReason = 'no overlapping visual scenarios between before and after';
            } else {
              const baseRawDir = identicalBundle ? COVERAGE_DIFF_HEAD_RAW : COVERAGE_DIFF_BASE_RAW;
              const baseDistDir = identicalBundle ? DIST_HEAD : DIST_BASE;
              const baseCovArgs = [
                resolve(ROOT_DIR, 'scripts/build-visual-coverage.mjs'),
                `--head-sha=${baseShaShort}`,
                `--source-root=${baseTmpDir}`,
                `--dist-dir=${baseDistDir}`,
                `--raw-dir=${baseRawDir}`,
                `--out-dir=${COVERAGE_DIFF_BASE_OUT}`,
                `--filter-scenario-ids=${commonBaseIds.join(',')}`,
                `--expected-total-scenarios=${commonBaseIds.length}`,
                '--ignore-playwright-exit',
                '--allow-self-check-fail',
                '--no-html',
              ];
              const baseCovExit = await runChildProcess(process.execPath, baseCovArgs);
              const baseSumFile = resolve(COVERAGE_DIFF_BASE_OUT, 'summary.json');
              if (baseCovExit === 0 && existsSync(baseSumFile)) {
                baseSummary = JSON.parse(readFileSync(baseSumFile, 'utf8'));
              } else {
                baseUnavailableReason = `before coverage builder exited ${baseCovExit}`;
              }
            }
          }

          const delta = computeCoverageDelta(baseSummary, headSummary, {
            baseSha: baseShaShort,
            headSha,
            identicalBundle,
            filtered: isFiltered,
            filterReason,
            removedScenarioIds: removedBaseIds,
            reason: !headSummary
              ? `after coverage builder exited ${headCovExit}`
              : baseUnavailableReason,
          });
          writeFileSync(COVERAGE_DIFF_DELTA_JSON, `${JSON.stringify(delta, null, 2)}\n`, 'utf8');
          if (headSummary) diffCoverageSummaryPath = headSumFile;
          if (!opts.noHtml && headSummary && existsSync(resolve(COVERAGE_DIFF_HEAD_OUT, 'html', 'index.html'))) {
            diffCoverageHtmlPath = 'coverage-visual/diff/head-out/html/index.html';
          }
          diffCoverageDeltaPath = COVERAGE_DIFF_DELTA_JSON;
          console.log(
            `[visual] Coverage delta: status=${delta.status}, changedFiles=${delta.summaryCounts.changedFiles}, hasCoverageChange=${delta.summaryCounts.hasCoverageChange}`,
          );
        } catch (covErr) {
          const reason = covErr instanceof Error ? covErr.message : String(covErr);
          console.warn(`[visual] WARNING (non-fatal): coverage delta computation failed: ${reason}`);
          const fallbackDelta = computeCoverageDelta(null, null, {
            baseSha: baseShaShort,
            headSha,
            identicalBundle,
            reason: `coverage error: ${reason.slice(0, 120)}`,
          });
          try {
            mkdirSync(COVERAGE_DIFF_DIR, { recursive: true });
            writeFileSync(
              COVERAGE_DIFF_DELTA_JSON,
              `${JSON.stringify(fallbackDelta, null, 2)}\n`,
              'utf8',
            );
            diffCoverageDeltaPath = COVERAGE_DIFF_DELTA_JSON;
          } catch (fallbackWriteErr) {
            diffCoverageDeltaPath = '';
            console.warn(
              `[visual] WARNING (non-fatal): failed to write fallback coverage delta.json: ${fallbackWriteErr instanceof Error ? fallbackWriteErr.message : String(fallbackWriteErr)}`,
            );
          }
        }
      }
    }

    await closeServer(server);
    server = null;

    if (opts.mode === 'coverage') {
      const covArgs = [
        resolve(ROOT_DIR, 'scripts/build-visual-coverage.mjs'),
        `--head-sha=${headSha}`,
        `--scenarios=${opts.scenarios ?? ''}`,
        `--flows=${opts.flows ?? ''}`,
        `--playwright-exit=${exitCode}`,
      ];
      if (opts.noHtml) covArgs.push('--no-html');
      const covStatus = await runChildProcess(process.execPath, covArgs);
      if (exitCode === 0 && covStatus !== 0) {
        exitCode = covStatus;
      }
      if (!opts.noHtml) {
        console.log(`[visual] Coverage HTML:    file://${resolve(COVERAGE_VISUAL_DIR, 'html/index.html')}`);
      }
      console.log(`[visual] Coverage summary: file://${resolve(COVERAGE_VISUAL_DIR, 'summary.json')}`);
      finalExit = exitCode;
    } else {
      const currentBranch = captureStdout('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
      const { baseDisplayLabel, headDisplayLabel } = formatDisplayLabels({
        mode: opts.mode,
        baseRef,
        headSha,
        branchName: currentBranch,
        baseLabelArg: opts.baseLabel,
        headLabelArg: opts.headLabel,
      });
      const genArgs = [
        resolve(ROOT_DIR, 'scripts/generate-visual-gallery.mjs'),
        `--mode=${opts.mode}`,
        `--base-ref=${baseRef}`,
        `--head-sha=${headSha}`,
        `--base-label=${baseDisplayLabel}`,
        `--head-label=${headDisplayLabel}`,
        `--base-build-id=${baseBuildId}`,
        `--head-build-id=${headBuildId}`,
        `--scenarios=${opts.scenarios ?? ''}`,
        `--flows=${opts.flows ?? ''}`,
      ];
      if (identicalBundle) {
        genArgs.push('--identical-bundle=1');
      }
      if (opts.base) {
        genArgs.push(`--compare-base=${opts.base}`);
      }
      if (baseShaShort) {
        genArgs.push(`--base-sha=${baseShaShort}`);
      }
      if (diffCoverageSummaryPath) {
        genArgs.push(`--coverage-summary=${diffCoverageSummaryPath}`);
      }
      if (diffCoverageDeltaPath) {
        genArgs.push(`--coverage-delta=${diffCoverageDeltaPath}`);
      }
      genArgs.push(`--capture-bundle=${opts.withCoverage ? 'unminified' : 'minified'}`);
      if (opts.withCoverage) {
        genArgs.push(`--coverage-html-path=${diffCoverageHtmlPath || 'none'}`);
      }
      const genStatus = await runChildProcess(process.execPath, genArgs);
      let manifestSummary = null;
      if (existsSync(GALLERY_MANIFEST_JSON)) {
        try {
          manifestSummary = JSON.parse(readFileSync(GALLERY_MANIFEST_JSON, 'utf8')).summary ?? null;
        } catch {
          manifestSummary = null;
        }
      }
      finalExit = computeVisualExitCode({
        mode: opts.mode,
        summary: manifestSummary,
        generatorExit: genStatus,
        playwrightExit: exitCode,
      });

      if (finalExit === 2 && manifestSummary) {
        console.log(
          `[visual] Diff exit 2: ${manifestSummary.changed} changed, ${manifestSummary.newNoBaseline} new (no baseline), ${manifestSummary.baseFailed || 0} base-failed to review.`,
        );
      }
      console.log(`[visual] Review gallery: file://${resolve(GALLERY_DIR, 'index.html')}`);
      console.log(`[visual] Manifest JSON:  file://${GALLERY_MANIFEST_JSON}`);
      if (diffCoverageHtmlPath) {
        console.log(`[visual] Coverage HTML:  file://${resolve(ROOT_DIR, diffCoverageHtmlPath)}`);
      }
    }
  } finally {
    await cleanupTempResources();
    if (shuttingDown) {
      await new Promise(() => {});
    }
    for (const sig of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
      process.removeListener(sig, onSignal);
    }
  }
  process.exit(finalExit);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((err) => {
    if (shuttingDown) return;
    console.error('[visual] Fatal error:', err.message);
    process.exit(1);
  });
}
