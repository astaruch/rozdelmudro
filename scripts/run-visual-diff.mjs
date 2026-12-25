#!/usr/bin/env node
/**
 * scripts/run-visual-diff.mjs
 *
 * Orchestrates deterministic, zero-Firebase-leak, zero-Git-bloat visual captures:
 *   --mode=gallery    Build HEAD -> capture gallery -> generate manifest.json + index.html
 *   --mode=self-test  Build HEAD -> baseline vs same HEAD -> assert 0 differing pixels
 *   --mode=diff       Build merge-base (in temp worktree) + HEAD -> diff -> generate gallery
 *   --mode=coverage   Build unminified+sourcemap HEAD -> Fiber visible-DOM + V8 JS coverage
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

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

function parseArgs(argv) {
  const opts = { mode: 'gallery', base: '', scenarios: '' };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--base=')) opts.base = arg.slice('--base='.length);
    else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else {
      throw new Error(`Unknown argument: ${arg}. Allowed: --mode=, --base=, --scenarios=`);
    }
  }
  if (!['gallery', 'self-test', 'diff', 'coverage'].includes(opts.mode)) {
    throw new Error(`Invalid --mode=${opts.mode}. Expected gallery, self-test, diff, or coverage.`);
  }
  return opts;
}

function runSync(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    cwd: opts.cwd || ROOT_DIR,
    env: { ...process.env, ...(opts.env || {}) },
  });
  return res.status ?? 1;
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

function buildBundle(sourceDir, outDir, extraArgs = []) {
  console.log(`[visual] Building ${sourceDir} -> ${outDir}`);
  rmSync(outDir, { recursive: true, force: true });
  const viteBin = resolve(ROOT_DIR, 'node_modules/vite/bin/vite.js');
  const status = runSync(
    process.execPath,
    [viteBin, 'build', '--outDir', outDir, '--emptyOutDir', ...extraArgs],
    { cwd: sourceDir, env: VISUAL_BUILD_ENV },
  );
  if (status !== 0) {
    throw new Error(`Vite build failed (exit ${status}) for ${sourceDir}`);
  }
  return readBuildId(outDir);
}

function startStaticServer(rootDir) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      if (!reqUrl.pathname.startsWith(BASE_PATH)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      const relRaw = decodeURIComponent(reqUrl.pathname.slice(BASE_PATH.length));
      const safeRel = normalize(relRaw).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = join(rootDir, safeRel);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(rootDir, 'index.html');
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
  return new Promise((resolvePromise) => server.close(() => resolvePromise()));
}

function runPlaywright(visualMode, scenarios, updateSnapshots = false) {
  const args = [
    'playwright',
    'test',
    '--config=playwright.visual.config.ts',
    updateSnapshots ? '--update-snapshots=all' : '--update-snapshots=none',
  ];
  const env = {
    ...process.env,
    VISUAL_BASE_URL: SERVER_URL,
    VISUAL_MODE: visualMode,
  };
  if (scenarios) env.VISUAL_SCENARIO_IDS = scenarios;

  return new Promise((resolvePromise) => {
    const child = spawn('npx', args, { stdio: 'inherit', cwd: ROOT_DIR, env });
    child.on('exit', (code) => resolvePromise(code ?? 1));
    child.on('error', () => resolvePromise(1));
  });
}

function resolveBaseCommit(requested) {
  const candidates = requested ? [requested] : ['origin/main', 'main'];
  for (const ref of candidates) {
    const mb = captureStdout('git', ['merge-base', 'HEAD', ref]);
    if (mb) return { ref, sha: mb };
  }
  throw new Error('Could not resolve git merge-base against origin/main or main.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const headSha = captureStdout('git', ['rev-parse', '--short', 'HEAD']) || 'head';
  let baseRef = '';
  let baseBuildId = '';
  let headBuildId = '';
  let server = null;
  let exitCode = 0;

  if (opts.mode === 'coverage') {
    rmSync(COVERAGE_VISUAL_DIR, { recursive: true, force: true });
    mkdirSync(COVERAGE_VISUAL_DIR, { recursive: true });
  } else {
    rmSync(GALLERY_DIR, { recursive: true, force: true });
    mkdirSync(GALLERY_DIR, { recursive: true });
  }

  try {
    if (opts.mode === 'coverage') {
      headBuildId = buildBundle(ROOT_DIR, DIST_COVERAGE, ['--sourcemap', '--minify', 'false']);
      server = await startStaticServer(DIST_COVERAGE);
      exitCode = await runPlaywright('coverage', opts.scenarios, false);
    } else if (opts.mode === 'gallery') {
      headBuildId = buildBundle(ROOT_DIR, DIST_HEAD);
      server = await startStaticServer(DIST_HEAD);
      exitCode = await runPlaywright('gallery', opts.scenarios, false);
    } else if (opts.mode === 'self-test') {
      headBuildId = buildBundle(ROOT_DIR, DIST_HEAD);
      baseBuildId = headBuildId;
      baseRef = `${headSha} (self-test)`;
      rmSync(BASELINES_DIR, { recursive: true, force: true });
      rmSync(RESULTS_DIR, { recursive: true, force: true });

      server = await startStaticServer(DIST_HEAD);
      console.log('[visual] Step 1/2: Capturing baselines from HEAD...');
      const baseCode = await runPlaywright('baseline', opts.scenarios, true);
      if (baseCode !== 0) {
        exitCode = baseCode;
      } else {
        console.log('[visual] Step 2/2: Comparing HEAD against itself (expect 0 diff pixels)...');
        exitCode = await runPlaywright('diff', opts.scenarios, false);
      }
    } else if (opts.mode === 'diff') {
      const { ref, sha } = resolveBaseCommit(opts.base);
      baseRef = `${ref} (${sha.slice(0, 7)})`;
      rmSync(BASELINES_DIR, { recursive: true, force: true });
      rmSync(RESULTS_DIR, { recursive: true, force: true });
      if (existsSync(BASE_WORKTREE)) {
        runSync('git', ['worktree', 'remove', '--force', BASE_WORKTREE]);
      }

      const addStatus = runSync('git', ['worktree', 'add', '--detach', BASE_WORKTREE, sha]);
      if (addStatus !== 0) throw new Error('Failed to create temporary base git worktree.');

      const baseNodeModules = resolve(BASE_WORKTREE, 'node_modules');
      if (!existsSync(baseNodeModules)) {
        symlinkSync(resolve(ROOT_DIR, 'node_modules'), baseNodeModules, 'dir');
      }

      baseBuildId = buildBundle(BASE_WORKTREE, DIST_BASE);
      headBuildId = buildBundle(ROOT_DIR, DIST_HEAD);
      if (baseBuildId && headBuildId && baseBuildId === headBuildId) {
        console.warn(`[visual] WARNING: base and head share identical rm-build-id (${headBuildId}).`);
      }

      server = await startStaticServer(DIST_BASE);
      console.log(`[visual] Step 1/2: Capturing baselines from ${baseRef}...`);
      const baseCode = await runPlaywright('baseline', opts.scenarios, true);
      await closeServer(server);
      server = null;

      if (baseCode !== 0) {
        exitCode = baseCode;
      } else {
        server = await startStaticServer(DIST_HEAD);
        console.log(`[visual] Step 2/2: Comparing HEAD (${headSha}) against ${baseRef}...`);
        exitCode = await runPlaywright('diff', opts.scenarios, false);
      }
    }
  } finally {
    await closeServer(server);
    if (existsSync(BASE_WORKTREE)) {
      runSync('git', ['worktree', 'remove', '--force', BASE_WORKTREE]);
    }
  }

  if (opts.mode === 'coverage') {
    const covStatus = runSync(process.execPath, [
      resolve(ROOT_DIR, 'scripts/build-visual-coverage.mjs'),
      `--head-sha=${headSha}`,
      `--scenarios=${opts.scenarios}`,
      `--playwright-exit=${exitCode}`,
    ]);
    if (exitCode === 0 && covStatus !== 0) {
      exitCode = covStatus;
    }
    console.log(`[visual] Coverage HTML:    file://${resolve(COVERAGE_VISUAL_DIR, 'html/index.html')}`);
    console.log(`[visual] Coverage summary: file://${resolve(COVERAGE_VISUAL_DIR, 'summary.json')}`);
    process.exit(exitCode);
  }

  const genArgs = [
    resolve(ROOT_DIR, 'scripts/generate-visual-gallery.mjs'),
    `--mode=${opts.mode}`,
    `--base-ref=${baseRef}`,
    `--head-sha=${headSha}`,
    `--base-build-id=${baseBuildId}`,
    `--head-build-id=${headBuildId}`,
    `--scenarios=${opts.scenarios}`,
  ];
  if (opts.base) {
    genArgs.push(`--compare-base=${opts.base}`);
  }
  const genStatus = runSync(process.execPath, genArgs);
  if (exitCode === 0 && genStatus !== 0) {
    exitCode = genStatus;
  }

  console.log(`[visual] Review gallery: file://${resolve(GALLERY_DIR, 'index.html')}`);
  console.log(`[visual] Manifest JSON:  file://${resolve(GALLERY_DIR, 'manifest.json')}`);
  process.exit(exitCode);
}

main().catch((err) => {
  console.error('[visual] Fatal error:', err.message);
  process.exit(1);
});
