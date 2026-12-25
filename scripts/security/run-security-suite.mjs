#!/usr/bin/env node
/**
 * scripts/security/run-security-suite.mjs
 *
 * Reproducible, offline-safe local security verification runner for RozdelMúdro v3.
 * Executes deterministic scanners sequentially so laptops with 16 GiB RAM stay comfortable
 * and never touches any live GCP/Firebase project.
 *
 * Modes:
 *   secrets  -> check:pii + Docker Gitleaks (full git history with .gitleaks.toml)
 *   sast     -> Docker Semgrep (--config auto --error, respecting .semgrepignore)
 *   deps     -> npm audit (root + functions) + Docker Trivy filesystem scan (HIGH/CRITICAL)
 *   rules    -> Dockerized Firebase Emulator adversarial Rules + Functions v2 suite
 *   dast     -> Local emulator-wired preview + sequential OWASP ZAP (AJAX Spider) -> Nuclei
 *   all      -> secrets + sast + deps + rules (pass `--with-dast` to append dast)
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const REPORTS_DIR = path.join(REPO_ROOT, '.security-reports');

// Supply-chain pinned container digests (update tag + @sha256 together when upgrading scanners).
const GITLEAKS_IMAGE =
  'zricethezav/gitleaks:v8.24.2@sha256:b5918eb91b8d2473cec722f066abb4352e4ffdc4ec9f4283ec143aba9ec9ebc4';
const SEMGREP_IMAGE =
  'semgrep/semgrep:1.116.0@sha256:1844697a3d8b80166e2eaadb93f189a9372e6c8dc025cb14d9400f06e7475261';
const TRIVY_IMAGE =
  'aquasec/trivy:0.58.2@sha256:665030f4d33a82c1e8d9d5e0453365842236723c1ee5cc3becca698268e66a56';
const ZAP_IMAGE =
  'ghcr.io/zaproxy/zaproxy:stable@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c';
const NUCLEI_IMAGE =
  'projectdiscovery/nuclei:latest@sha256:582d5546902e67052097cb2d07296c642d50a1afc5e44623cb038845df9a32eb';

function ensureReportsDir() {
  mkdirSync(REPORTS_DIR, { recursive: true });
}

function runSync(cmd, args, options = {}) {
  console.log(`\n==> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    ...options,
  });
}

function requireDocker() {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
  } catch {
    console.error(
      '\n[security] Docker daemon is not reachable. Start Docker (e.g. `sudo systemctl start docker`) and retry.',
    );
    process.exit(1);
  }
}

/**
 * When running inside a `git worktree`, `.git` is a file pointing to the main repo's
 * `.git/worktrees/<name>` directory. Mounting that git common dir read-only lets
 * containerized Gitleaks scan full Git history cleanly across both regular clones and worktrees.
 */
function resolveGitMountArgs() {
  const dotGitPath = path.join(REPO_ROOT, '.git');
  if (!existsSync(dotGitPath)) {
    return [];
  }
  try {
    const content = readFileSync(dotGitPath, 'utf8').trim();
    const match = /^gitdir:\s*(.+)$/.exec(content);
    if (!match) return [];
    const worktreeGitDir = path.resolve(REPO_ROOT, match[1].trim());
    const commonGitDir = path.resolve(worktreeGitDir, '..', '..');
    return ['-v', `${commonGitDir}:${commonGitDir}:ro`];
  } catch {
    // Regular `.git/` directory inside REPO_ROOT is already covered by `-v REPO_ROOT:/repo:ro`.
    return [];
  }
}

function runSecrets() {
  ensureReportsDir();
  runSync('npm', ['run', 'check:pii']);
  requireDocker();
  const gitMountArgs = resolveGitMountArgs();
  runSync('docker', [
    'run',
    '--rm',
    '-v',
    `${REPO_ROOT}:/repo:ro`,
    ...gitMountArgs,
    '-v',
    `${REPORTS_DIR}:/reports:rw`,
    GITLEAKS_IMAGE,
    'detect',
    '--source',
    '/repo',
    '--config',
    '/repo/.gitleaks.toml',
    '--redact',
    '--report-format',
    'json',
    '--report-path',
    '/reports/gitleaks.json',
  ]);
  // Also scan uncommitted working-tree files so pre-commit `security:secrets` catches
  // leaks or false positives before they land in Git history.
  runSync('docker', [
    'run',
    '--rm',
    '-v',
    `${REPO_ROOT}:/repo:ro`,
    '-v',
    `${REPORTS_DIR}:/reports:rw`,
    '-w',
    '/repo',
    GITLEAKS_IMAGE,
    'detect',
    '--no-git',
    '--source',
    '.',
    '--config',
    '/repo/.gitleaks.toml',
    '--redact',
    '--report-format',
    'json',
    '--report-path',
    '/reports/gitleaks-worktree.json',
  ]);
  console.log('[security:secrets] PASS — zero leaks found (git history + working tree).');
}

function runSast() {
  ensureReportsDir();
  requireDocker();
  const gitMountArgs = resolveGitMountArgs();
  runSync('docker', [
    'run',
    '--rm',
    '-v',
    `${REPO_ROOT}:/src:ro`,
    ...gitMountArgs,
    '-v',
    `${REPORTS_DIR}:/reports:rw`,
    '-w',
    '/src',
    SEMGREP_IMAGE,
    'semgrep',
    'scan',
    '--config',
    'p/typescript',
    '--config',
    'p/react',
    '--config',
    'p/javascript',
    '--config',
    'p/security-audit',
    '--config',
    'p/owasp-top-ten',
    '--config',
    'p/dockerfile',
    '--config',
    'p/github-actions',
    '--error',
    '--metrics=off',
    '--json-output',
    '/reports/semgrep.json',
  ]);
  console.log('[security:sast] PASS — zero Semgrep findings.');
}

function runDeps() {
  ensureReportsDir();
  runSync('npm', ['audit', '--audit-level=high']);
  runSync('npm', ['--prefix', 'functions', 'audit', '--omit=dev', '--audit-level=high']);
  runSync('npm', ['--prefix', 'tools/firebase-cli', 'audit', '--audit-level=high']);
  requireDocker();
  runSync('docker', [
    'run',
    '--rm',
    '-v',
    `${REPO_ROOT}:/repo:ro`,
    '-v',
    `${REPORTS_DIR}:/reports:rw`,
    TRIVY_IMAGE,
    'fs',
    '--scanners',
    'vuln,misconfig',
    '--severity',
    'HIGH,CRITICAL',
    '--exit-code',
    '1',
    '--format',
    'table',
    '--skip-dirs',
    'node_modules,functions/node_modules,tools/firebase-cli/node_modules,dist,dist-financesplit,dist-visual-base,dist-visual-head,dist-visual-coverage,visual-gallery,coverage-visual,.visual-baselines,test-results-visual,.visual-worktree-base,functions/lib,.security-reports',
    '/repo',
  ]);
  console.log('[security:deps] PASS — zero HIGH/CRITICAL dependency CVEs or IaC misconfigs.');
}

function runRules() {
  requireDocker();
  try {
    runSync('npm', ['run', 'emulator:up']);
    runSync('npm', ['run', 'test:emulator']);
    console.log('[security:rules] PASS — all real Firebase Emulator adversarial tests passed.');
  } finally {
    try {
      runSync('npm', ['run', 'emulator:down']);
    } catch {
      // Best-effort cleanup
    }
  }
}

async function waitForPreviewUrl(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
      const res = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for local preview server at ${url}`);
}

async function runDast() {
  ensureReportsDir();
  requireDocker();
  const previewPort = '4173';
  const hostPreviewUrl = `http://127.0.0.1:${previewPort}/rozdelmudro/`;
  const containerTargetUrl = `http://host.docker.internal:${previewPort}/rozdelmudro/`;
  let previewProc = null;

  try {
    // 1. Build emulator-wired production bundle & boot offline Docker Emulator
    runSync('npm', ['run', 'build'], {
      env: {
        ...process.env,
        VITE_BASE_PATH: '/rozdelmudro/',
        VITE_USE_FIREBASE_EMULATOR: 'true',
        VITE_FIREBASE_API_KEY: 'demo-emulator-api-key',
        VITE_FIREBASE_PROJECT_ID: 'demo-rozdelmudro',
      },
    });
    runSync('npm', ['run', 'emulator:up']);
    runSync('npm', ['run', 'emulator:seed']);

    // 2. Start local Vite preview reachable from isolated Docker scanner bridge via host.docker.internal
    // (avoids granting third-party scanner containers `--network host` access to all host loopback ports)
    console.log(`\n==> Starting local preview server at ${hostPreviewUrl} (container target: ${containerTargetUrl})`);
    previewProc = spawn(
      'npx',
      ['vite', 'preview', '--host', '0.0.0.0', '--port', previewPort, '--strictPort'],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          VITE_BASE_PATH: '/rozdelmudro/',
          VITE_ALLOW_DOCKER_HOST: 'true',
        },
        stdio: 'inherit',
      },
    );
    await waitForPreviewUrl(hostPreviewUrl);

    // 3. Sequential OWASP ZAP AJAX Spider baseline (capped at 2 GiB JVM RAM, bridge-isolated)
    runSync('docker', [
      'run',
      '--rm',
      '--add-host=host.docker.internal:host-gateway',
      '-e',
      '_JAVA_OPTIONS=-Xmx2g',
      '-v',
      `${REPORTS_DIR}:/zap/wrk:rw`,
      ZAP_IMAGE,
      'zap-baseline.py',
      '-t',
      containerTargetUrl,
      '-j',
      '-m',
      '3',
      '-J',
      'zap-report.json',
      '-I',
    ]);

    // 4. Sequential Nuclei scan after ZAP container has exited cleanly (bridge-isolated)
    runSync('docker', [
      'run',
      '--rm',
      '--add-host=host.docker.internal:host-gateway',
      '-v',
      `${REPORTS_DIR}:/wrk:rw`,
      NUCLEI_IMAGE,
      '-u',
      containerTargetUrl,
      '-tags',
      'misconfig,exposure,xss,cors,headers,token,js',
      '-severity',
      'low,medium,high,critical',
      '-jsonl',
      '-o',
      '/wrk/nuclei-report.jsonl',
      '-silent',
    ]);

    console.log(
      `\n[security:dast] DONE — inspect reports in ${path.relative(REPO_ROOT, REPORTS_DIR)}/zap-report.json and nuclei-report.jsonl.`,
    );
  } finally {
    if (previewProc && !previewProc.killed) {
      previewProc.kill('SIGTERM');
    }
    try {
      runSync('npm', ['run', 'emulator:down']);
    } catch {
      // Best-effort cleanup
    }
  }
}

async function main() {
  const mode = process.argv[2] ?? 'all';
  const withDast = process.argv.includes('--with-dast');

  switch (mode) {
    case 'secrets':
      runSecrets();
      break;
    case 'sast':
      runSast();
      break;
    case 'deps':
      runDeps();
      break;
    case 'rules':
      runRules();
      break;
    case 'dast':
      await runDast();
      break;
    case 'all':
      runSecrets();
      runSast();
      runDeps();
      runRules();
      if (withDast) {
        await runDast();
      }
      break;
    default:
      console.error(
        `Unknown mode "${mode}". Expected one of: secrets, sast, deps, rules, dast, all [--with-dast].`,
      );
      process.exit(2);
  }
}

await main();
