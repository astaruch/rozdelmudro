#!/usr/bin/env node
/**
 * scripts/generate-visual-gallery.mjs
 *
 * Generates:
 *   - visual-gallery/manifest.json  (machine-readable flows + scenarios + metrics)
 *   - visual-gallery/index.html     (zero-dep Option A Flow-Scoped Workbench with
 *                                    auto-generated inline-SVG Flow Maps,
 *                                    Grid/Focus modes, and clickable triage)
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeVisualDiffCapture } from './visual-diff-regions.mjs';

const ROOT_DIR = process.cwd();
const GALLERY_DIR = resolve(ROOT_DIR, 'visual-gallery');
const IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const META_DIR = resolve(GALLERY_DIR, '.meta');
const FLOWS_META_PATH = resolve(GALLERY_DIR, '.flows.json');
const EXPECTED_SCENARIOS_PATH = resolve(GALLERY_DIR, '.expected-scenarios.json');
const BASE_STATUS_PATH = resolve(GALLERY_DIR, '.base-status.json');
const BASELINES_PROJECT_DIR = resolve(ROOT_DIR, '.visual-baselines', 'iphone15-light');
const TEST_RESULTS_DIR = resolve(ROOT_DIR, 'test-results-visual');
const RESULTS_JSON_PATH = resolve(GALLERY_DIR, 'playwright-results.json');
const COVERAGE_SUMMARY_PATH = resolve(ROOT_DIR, 'coverage-visual', 'summary.json');

function sanitizeLabel(raw) {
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

function parseArgs(argv) {
  const opts = {
    mode: 'gallery',
    baseRef: '',
    baseSha: '',
    compareBase: '',
    headSha: '',
    baseLabel: '',
    headLabel: '',
    baseBuildId: '',
    headBuildId: '',
    scenarios: '',
    flows: '',
    identicalBundle: false,
    captureBundle: '',
    coverageSummary: '',
    coverageDelta: '',
    coverageHtmlPath: '',
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--base-ref=')) opts.baseRef = arg.slice('--base-ref='.length);
    else if (arg.startsWith('--base-sha=')) opts.baseSha = arg.slice('--base-sha='.length);
    else if (arg.startsWith('--compare-base=')) opts.compareBase = arg.slice('--compare-base='.length);
    else if (arg.startsWith('--head-sha=')) opts.headSha = arg.slice('--head-sha='.length);
    else if (arg.startsWith('--base-label=')) opts.baseLabel = sanitizeLabel(arg.slice('--base-label='.length));
    else if (arg.startsWith('--head-label=')) opts.headLabel = sanitizeLabel(arg.slice('--head-label='.length));
    else if (arg.startsWith('--base-build-id=')) opts.baseBuildId = arg.slice('--base-build-id='.length);
    else if (arg.startsWith('--head-build-id=')) opts.headBuildId = arg.slice('--head-build-id='.length);
    else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else if (arg.startsWith('--flows=')) opts.flows = arg.slice('--flows='.length);
    else if (arg === '--identical-bundle=1') opts.identicalBundle = true;
    else if (arg.startsWith('--capture-bundle=')) {
      const raw = arg.slice('--capture-bundle='.length);
      opts.captureBundle = raw === 'unminified' ? 'unminified' : 'minified';
    } else if (arg.startsWith('--coverage-summary=')) {
      opts.coverageSummary = arg.slice('--coverage-summary='.length);
    } else if (arg.startsWith('--coverage-delta=')) {
      opts.coverageDelta = arg.slice('--coverage-delta='.length);
    } else if (arg.startsWith('--coverage-html-path=')) {
      opts.coverageHtmlPath = arg.slice('--coverage-html-path='.length);
    }
  }
  return opts;
}

export function validateSafeImageSrc(src) {
  return typeof src === 'string' && /^images\/[^/\\]+\.png$/.test(src);
}

export function formatFeedbackRegionsLine(regions, activeRegionId = null, omittedCount = 0) {
  if (!Array.isArray(regions) || regions.length === 0) return '';
  const parts = regions.map((r) => {
    const marker = activeRegionId === r.id ? '*' : '';
    const px = Number.isFinite(r.pixels) ? r.pixels : 0;
    const tinySuffix = r.isLikelyAntialias
      ? ' · tiny'
      : r.kind === 'inserted'
        ? ` · +${r.bandHeight || r.h} px inserted`
        : r.kind === 'added'
          ? ' · added'
          : r.kind === 'removed'
            ? ` · −${r.bandHeight || r.h} px removed`
            : '';
    const yCoord = typeof r.headY === 'number' ? r.headY : r.y;
    return `#${r.id}${marker} (${px} px @ ${r.x},${yCoord} ${r.w}×${r.h}${tinySuffix})`;
  });
  const extra = omittedCount && omittedCount > 0 ? ` (+${omittedCount} more)` : '';
  return `  - Diff regions: ${parts.join(', ')}${extra}`;
}

/**
 * Builds structured `captures[]` (`primary` + optional `tall`) with per-image PNG IHDR
 * dimensions and build-time diff-region overlays for changed captures.
 */
export function buildScenarioCaptures({
  diffStatus,
  imagePath,
  baseImagePath,
  diffImagePath,
  tallImagePath,
  tallBaseImagePath,
  tallDiffImagePath,
  tallModal = false,
  primaryDiffPixels = 0,
  galleryDir = GALLERY_DIR,
}) {
  const resolveRel = (rel) => (rel ? resolve(galleryDir, rel) : null);
  const analyzeOne = ({ kind, label, head, base, diff, fallbackPixels }) => {
    const shouldExtractRegions = diffStatus === 'changed' && Boolean(diff);
    const analysis = analyzeVisualDiffCapture({
      basePath: resolveRel(base),
      headPath: resolveRel(head),
      diffPath: shouldExtractRegions ? resolveRel(diff) : null,
    });
    const effectivePixels =
      analysis.changedPixels > 0
        ? analysis.changedPixels
        : diff
          ? fallbackPixels
          : 0;
    return {
      kind,
      label,
      base: base || null,
      head: head || null,
      diff: diff || null,
      baseDims: analysis.baseDims,
      headDims: analysis.headDims,
      diffDims: analysis.diffDims,
      diffPixels: effectivePixels,
      diffRegions: analysis.regions,
      omittedRegionCount: analysis.omittedRegionCount,
      layoutShift: analysis.layoutShift,
    };
  };

  const captures = [
    analyzeOne({
      kind: 'primary',
      label: 'Screen',
      head: imagePath,
      base: baseImagePath,
      diff: diffImagePath,
      fallbackPixels: primaryDiffPixels,
    }),
  ];

  if (tallModal || tallImagePath || tallBaseImagePath || tallDiffImagePath) {
    captures.push(
      analyzeOne({
        kind: 'tall',
        label: 'Full modal',
        head: tallImagePath,
        base: tallBaseImagePath,
        diff: tallDiffImagePath,
        fallbackPixels: diffImagePath ? 0 : primaryDiffPixels,
      }),
    );
  }

  return captures;
}

/**
 * Extracts string `VisualScenario.id` values from TypeScript scenario sources
 * while ignoring numeric `FlowMeta.id` declarations.
 */
export function extractScenarioIdsFromSource(source) {
  const ids = new Set();
  if (typeof source !== 'string' || source.length === 0) return ids;
  const regex = /^\s+id:\s*['"]([A-Za-z0-9_-]+)['"]\s*,/gm;
  let match;
  while ((match = regex.exec(source)) !== null) {
    ids.add(match[1]);
  }
  return ids;
}

export function computeScenarioIsNew(scenarioId, baseIds) {
  if (!baseIds) return false;
  return !baseIds.has(scenarioId);
}

const MISSING_SNAPSHOT_RE = /snapshot doesn't exist/i;
const SCREENSHOT_MISMATCH_RE = /Expected an image|pixels\s*\(ratio/i;
const UNSTABLE_SCREENSHOT_RE =
  /two consecutive stable screenshots|Timeout \d+ms exceeded|has been closed|page has closed|Target crashed/i;
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripAnsi(str) {
  return String(str || '').replace(ANSI_ESCAPE_RE, '');
}

/**
 * Classifies one scenario's diff result without letting Base failures hide HEAD
 * or letting missing/crashed/mixed-error HEAD captures masquerade as passing or diff-only.
 */
export function classifyScenarioDiffStatus({
  mode,
  hasMeta,
  pwResult,
  baseFailed = false,
  isNew = false,
  hasBaseline = false,
  identicalBundle = false,
}) {
  if (mode === 'gallery') {
    return hasMeta && pwResult?.status === 'passed' ? 'captured' : 'failed';
  }
  if (identicalBundle) {
    return hasMeta && pwResult?.status === 'passed' ? 'same' : 'failed';
  }
  if (!hasMeta) {
    return 'failed';
  }
  if (pwResult?.status === 'timedOut' || pwResult?.status === 'interrupted') {
    return 'failed';
  }
  if (pwResult?.status === 'passed') {
    return 'same';
  }

  const rawErrors =
    Array.isArray(pwResult?.errorMessages) && pwResult.errorMessages.length > 0
      ? pwResult.errorMessages.map(stripAnsi)
      : pwResult?.errorSummary
        ? [stripAnsi(pwResult.errorSummary)]
        : [];

  if (rawErrors.some((e) => UNSTABLE_SCREENSHOT_RE.test(e))) {
    return 'failed';
  }

  let hasMissing = false;
  let hasMismatch = false;
  for (const e of rawErrors) {
    const headline = e.split(/\n\s*Call log:/)[0];
    const isMissing = MISSING_SNAPSHOT_RE.test(headline);
    const isMismatch = SCREENSHOT_MISMATCH_RE.test(headline);
    if (isMissing) hasMissing = true;
    else if (isMismatch) hasMismatch = true;
    else return 'failed';
  }

  if (hasMismatch) {
    return 'changed';
  }
  if ((!hasBaseline || baseFailed) && hasMissing) {
    return isNew ? 'new-no-baseline' : 'base-failed';
  }
  return 'failed';
}

function runGitCapture(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) return '';
  return (res.stdout || '').trim();
}

/**
 * Reads scenario IDs from the branch merge-base (defaulting to origin/main -> main)
 * so the workbench can highlight newly added scenarios. Returns `{ baseRef: '', ids: null }`
 * cleanly when git is unavailable or HEAD matches the base commit.
 */
export function loadBaseScenarioIds(compareBase = '', rootDir = ROOT_DIR) {
  if (compareBase && compareBase.startsWith('-')) {
    throw new Error(`Invalid --compare-base ref "${compareBase}": leading "-" is not allowed.`);
  }
  const headSha = runGitCapture(['rev-parse', 'HEAD'], rootDir);
  if (!headSha) return { baseRef: '', ids: null };

  let baseSha = '';
  let baseLabel = '';
  if (compareBase) {
    baseLabel = compareBase;
    baseSha =
      runGitCapture(['merge-base', 'HEAD', compareBase], rootDir) ||
      runGitCapture(['rev-parse', compareBase], rootDir);
  } else {
    for (const candidate of ['origin/main', 'main']) {
      const mb = runGitCapture(['merge-base', 'HEAD', candidate], rootDir);
      if (mb) {
        baseSha = mb;
        baseLabel = candidate;
        break;
      }
    }
  }

  if (!baseSha || baseSha === headSha) {
    return { baseRef: '', ids: null };
  }

  const flowFilesRaw = runGitCapture(
    ['ls-tree', '-r', '--name-only', baseSha, '--', 'e2e-visual/flows'],
    rootDir,
  );
  const files = flowFilesRaw
    ? flowFilesRaw
        .split('\n')
        .map((f) => f.trim())
        .filter((f) => f.endsWith('.ts'))
    : [];
  const scenariosEntry = runGitCapture(
    ['ls-tree', '--name-only', baseSha, '--', 'e2e-visual/scenarios.ts'],
    rootDir,
  );
  if (scenariosEntry) files.push(scenariosEntry);

  const ids = new Set();
  for (const relPath of files) {
    const content = runGitCapture(['show', `${baseSha}:${relPath}`], rootDir);
    for (const id of extractScenarioIdsFromSource(content)) {
      ids.add(id);
    }
  }

  return {
    baseRef: `${baseLabel} (${baseSha.slice(0, 7)})`,
    ids,
  };
}

function loadVisualCoverage(headSha, explicitSummaryPath = '', disableDefaultFallback = false) {
  if (!explicitSummaryPath && disableDefaultFallback) return null;
  const summaryPath = explicitSummaryPath
    ? resolve(ROOT_DIR, explicitSummaryPath)
    : COVERAGE_SUMMARY_PATH;
  if (!existsSync(summaryPath)) return null;
  try {
    const cov = JSON.parse(readFileSync(summaryPath, 'utf8'));
    const isDirty = Boolean(headSha && headSha.endsWith('-dirty'));
    const shaMismatch = Boolean(headSha && cov.headSha && cov.headSha !== headSha);
    // Explicit summary paths come from the same --with-coverage run, so dirty working trees
    // with matching headSha are fresh (not stale).
    const stale = !cov.complete || shaMismatch || (!explicitSummaryPath && isDirty);
    return { ...cov, isDirty, shaMismatch, stale };
  } catch {
    return null;
  }
}

export function loadVisualCoverageDelta(explicitDeltaPath, { baseSha = '', headSha = '' } = {}) {
  if (!explicitDeltaPath) return null;
  const deltaPath = resolve(ROOT_DIR, explicitDeltaPath);
  if (!existsSync(deltaPath)) return null;
  try {
    const delta = JSON.parse(readFileSync(deltaPath, 'utf8'));
    if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return null;
    const baseMismatch = Boolean(baseSha && delta.baseSha !== baseSha);
    const headMismatch = Boolean(headSha && delta.headSha !== headSha);
    if (baseMismatch || headMismatch) {
      return {
        schemaVersion: delta.schemaVersion ?? 1,
        status: 'unavailable',
        reason: 'coverage delta SHA mismatch (stale)',
        identicalBundle: false,
        baseSha: String(delta.baseSha || ''),
        headSha: String(delta.headSha || ''),
        baseScenarioCount: 0,
        headScenarioCount: 0,
        baseSelfCheckWarnings: 0,
        removedScenarioIds: [],
        headline: { before: null, after: null },
        areas: [],
        files: [],
        summaryCounts: {
          changedFiles: 0,
          addedFiles: 0,
          removedFiles: 0,
          hasCoverageChange: false,
        },
      };
    }
    return delta;
  } catch {
    return null;
  }
}

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function loadPlaywrightResults() {
  if (!existsSync(RESULTS_JSON_PATH)) return new Map();
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(RESULTS_JSON_PATH, 'utf8'));
  } catch {
    return new Map();
  }

  const byId = new Map();
  const visitSuite = (suite) => {
    for (const spec of suite.specs || []) {
      const match = String(spec.title || '').match(/^([A-Z]\d{2})\s+/);
      if (!match) continue;
      const id = match[1];
      const test = (spec.tests || [])[0];
      const result = (test?.results || [])[test.results.length - 1];
      const errorMessages = (result?.errors || []).map((e) =>
        stripAnsi(String(e.message || e.value || '')),
      );
      const joinedErrors = errorMessages.join('\n');
      const pxMatch = joinedErrors.match(/(\d+)\s+pixels\s*\(/i);
      byId.set(id, {
        status: String(result?.status || 'unknown'),
        diffPixels: pxMatch ? Number(pxMatch[1]) : 0,
        errorMessages,
        errorSummary: errorMessages.slice(0, 2).join(' | ').slice(0, 300),
      });
    }
    for (const child of suite.suites || []) visitSuite(child);
  };

  for (const suite of parsed.suites || []) visitSuite(suite);
  return byId;
}

function copyDiffAttachment(allFiles, id, suffix, outName) {
  const exact = allFiles.find((f) => f.endsWith(`${id}-${suffix}.png`));
  if (!exact) return null;
  const dest = resolve(IMAGES_DIR, outName);
  copyFileSync(exact, dest);
  return `images/${outName}`;
}

function escapeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildHtml(manifest) {
  const serialized = escapeJsonForScript(manifest);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none';" />
<title>RozdelMúdro Visual Review Workbench</title>
<style>
  :root {
    color-scheme: light;
    --bg: #f1f5f9;
    --surface: #ffffff;
    --subtle: #f8fafc;
    --panel-tint: #eef2f7;
    --border: #cbd5e1;
    --row-border: #e2e8f0;
    --input-border: #64748b;
    --text: #0f172a;
    --text-secondary: #334155;
    --muted: #475569;
    --accent: #15803d;
    --accent-hover: #166534;
    --accent-soft: #dcfce7;
    --accent-text: #14532d;
    --pos-bar: #16a34a;
    --danger: #be123c;
    --danger-text: #9f1239;
    --danger-soft: #ffe4e6;
    --danger-hover: #fecdd3;
    --neg-bar: #e11d48;
    --warn: #92400e;
    --warn-border: #d97706;
    --warn-soft: #fef3c7;
    --warn-bg: #fffbeb;
    --info: #0369a1;
    --info-soft: #e0f2fe;
    --info-border: #0284c7;
    --info-text: #0c4a6e;
    --diff-stroke: #dc2626;
    --diff-badge-bg: #b91c1c;
    --diff-insert-stroke: #0369a1;
    --diff-insert-badge-bg: #0369a1;
    --diff-badge-fg: #ffffff;
    --diff-halo: #ffffff;
    --topbar-h: 58px;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
  }
  button, input, select, textarea { font: inherit; color: inherit; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 2px solid var(--info-border);
    outline-offset: 2px;
  }

  /* Compact top app bar (wraps cleanly on narrow viewports; static min-height avoids --topbar-h CSS ratchet) */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    min-height: 58px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 8px 16px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
  }
  .brand { min-width: 0; flex: 1 1 180px; display: flex; align-items: baseline; gap: 10px; }
  .brand h1 { margin: 0; font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .brand-meta {
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-shrink: 0; }
  .search-input {
    border: 1px solid var(--input-border);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 16px;
    width: 210px;
    height: 36px;
    background: var(--subtle);
  }
  .btn {
    border: 1px solid var(--input-border);
    background: var(--surface);
    color: var(--text);
    border-radius: 8px;
    padding: 6px 11px;
    min-height: 36px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }
  .btn:hover { background: var(--panel-tint); }
  .btn.primary { background: var(--accent); color: #ffffff; border-color: var(--accent); }
  .btn.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
  .btn.active { background: var(--text); color: var(--surface); border-color: var(--text); }
  .btn.active:hover { background: #1e293b; }
  .btn.ok-active { background: var(--accent-soft); color: var(--accent-text); border-color: var(--accent); }
  .btn.flag-active { background: var(--danger-soft); color: var(--danger); border-color: var(--danger); }
  .btn.i18n-active { background: var(--info-soft); color: var(--info); border-color: var(--info-border); }
  .btn.danger-outline { color: var(--danger); border-color: var(--danger); }
  .btn.danger-outline:hover { background: var(--danger-soft); }
  .btn.danger-solid { background: var(--danger); color: #fff; border-color: var(--danger); }
  .btn.danger-solid:hover { background: #9f1239; }
  .btn.ghost { border-color: transparent; background: transparent; color: var(--muted); font-weight: 500; padding: 4px 8px; min-height: 30px; }
  .btn.ghost:hover { background: var(--panel-tint); color: var(--text); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; pointer-events: none; }

  .toast {
    position: fixed;
    bottom: 18px;
    right: 18px;
    z-index: 95;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    padding: 6px 12px;
    border-radius: 999px;
    box-shadow: 0 6px 20px rgba(15, 23, 42, 0.16);
    display: none;
  }
  .toast.show { display: inline-flex; }
  .toast.error {
    color: var(--danger);
    background: var(--danger-soft);
    border-color: var(--danger);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* More menu popover */
  .menu-wrap { position: relative; }
  .menu-popover {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    min-width: 225px;
    background: var(--surface);
    border: 1px solid var(--input-border);
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
    padding: 6px;
    display: none;
    flex-direction: column;
    gap: 4px;
    z-index: 60;
  }
  .menu-popover.open { display: flex; }
  .menu-popover .btn { width: 100%; justify-content: flex-start; border-color: transparent; }
  .menu-popover .btn:hover { background: var(--panel-tint); }
  .menu-popover .btn.danger-outline { color: var(--danger); }
  .menu-popover .btn.danger-outline:hover { background: var(--danger-soft); }
  .menu-popover .btn.danger-solid { color: #fff; border-color: var(--danger); }
  .menu-sep { height: 1px; background: var(--border); margin: 4px 2px; }

  /* Shell: Left Flow Rail + Main Workspace */
  .shell {
    display: grid;
    grid-template-columns: 264px minmax(0, 1fr);
    min-height: calc(100vh - var(--topbar-h));
  }
  .rail {
    position: sticky;
    top: var(--topbar-h);
    height: calc(100vh - var(--topbar-h));
    overflow-y: auto;
    background: var(--surface);
    border-right: 1px solid var(--border);
    padding: 14px 12px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .rail-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
    padding: 0 8px 4px;
  }
  .rail-list { display: flex; flex-direction: column; gap: 3px; }
  .rail-item {
    width: 100%;
    text-align: left;
    border: 1px solid transparent;
    border-left: 3px solid transparent;
    background: transparent;
    border-radius: 8px;
    padding: 8px 10px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    color: var(--text);
  }
  .rail-item:hover { background: var(--panel-tint); }
  .rail-item.active {
    background: var(--info-soft);
    border-left-color: var(--info-border);
    font-weight: 700;
    color: #0c4a6e;
  }
  .rail-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-badges { display: flex; align-items: center; gap: 4px; flex-shrink: 0; font-size: 11px; }
  .count-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--panel-tint);
    color: var(--muted);
    font-weight: 600;
    border: 1px solid transparent;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .count-pill.cov-rail-pill {
    background: var(--surface);
    border-color: var(--border);
    color: var(--muted);
  }
  .rail-item.active .count-pill.cov-rail-pill {
    border-color: var(--info-border);
    color: var(--info-text);
  }
  .cov-rail-pos { color: var(--accent-text); font-weight: 700; }
  .cov-rail-neg { color: var(--danger); font-weight: 700; }
  .count-pill.flag { background: var(--danger-soft); color: var(--danger); }
  .count-pill.warn { background: var(--warn-soft); color: var(--warn); }
  .count-pill.info { background: var(--info-soft); color: var(--info); }
  .progress-box {
    margin-top: auto;
    padding: 10px;
    border-radius: 10px;
    background: var(--subtle);
    border: 1px solid var(--border);
  }
  .progress-label { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; margin-bottom: 6px; }
  .progress-track { height: 8px; border-radius: 999px; background: #cbd5e1; overflow: hidden; }
  .progress-fill { height: 100%; background: var(--accent); border-radius: 999px; transition: width 150ms ease; }

  .mobile-flow-bar {
    display: none;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 10px 14px;
    gap: 8px;
    align-items: center;
  }
  .mobile-flow-select {
    flex: 1;
    min-width: 0;
    max-width: 100%;
    font-size: 16px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--input-border);
    background: var(--subtle);
  }

  /* Main Workspace */
  .workspace {
    padding: 20px 24px 48px;
    max-width: 1280px;
    width: 100%;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 18px;
    container-type: inline-size;
    container-name: ws;
  }
  .workspace.wide-sbs {
    max-width: 1640px;
  }
  .flow-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  .flow-header h2 { margin: 0; font-size: 20px; font-weight: 700; }
  .flow-summary { margin: 3px 0 0; font-size: 13px; color: var(--muted); }
  .flow-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .segmented {
    display: inline-flex;
    flex-wrap: wrap;
    border: 1px solid var(--input-border);
    border-radius: 9px;
    background: var(--surface);
    max-width: 100%;
  }
  .segmented button {
    border: 0;
    background: transparent;
    padding: 6px 11px;
    min-height: 34px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    color: var(--muted);
    border-radius: 7px;
  }
  .segmented button:focus-visible {
    outline: 2px solid var(--info-border);
    outline-offset: -2px;
  }
  .segmented button + button { border-left: 1px solid var(--border); border-top-left-radius: 0; border-bottom-left-radius: 0; }
  .segmented button.active { background: var(--text); color: var(--surface); }

  /* Auto-generated Flow Map panel */
  .map-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .map-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    background: var(--subtle);
    border-bottom: 1px solid var(--border);
  }
  .map-panel.collapsed .map-head { border-bottom: 0; }
  .map-title { font-size: 12px; font-weight: 700; color: var(--text); display: flex; align-items: center; gap: 8px; }
  .map-hint { font-size: 12px; color: var(--muted); font-weight: 400; }
  .map-body {
    padding: 14px 16px;
    overflow-x: auto;
    background: var(--surface);
  }
  .map-panel.collapsed .map-body { display: none; }
  .map-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 11px;
    color: var(--muted);
    padding: 8px 14px;
    border-top: 1px solid var(--border);
    background: var(--subtle);
  }
  .map-panel.collapsed .map-legend { display: none; }
  .svg-node { cursor: pointer; }
  .svg-node:focus-visible .node-ring { stroke: var(--info-border); stroke-width: 3; }
  .svg-node:hover .node-box { stroke: var(--info-border); stroke-width: 2.2; }

  /* Grid & 1-Column Side-by-Side Mode */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 22px;
    align-items: start;
  }
  .grid.mode-sbs {
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 4px solid var(--border);
    border-radius: 12px;
    overflow: clip;
    display: flex;
    flex-direction: column;
    scroll-margin-top: calc(var(--topbar-h) + 18px);
    transition: box-shadow 180ms ease;
  }
  .card.expanded-sbs { grid-column: 1 / -1; }
  .card.state-ok { border-left-color: var(--accent); }
  .card.state-flag { border-left-color: var(--danger); background: #fffcfd; }
  .card.state-i18n { border-left-color: var(--info-border); background: #f8fcff; }
  .card.highlight { box-shadow: 0 0 0 3px var(--info-border); }
  .card-head {
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
  }
  .card-head.sticky-head {
    position: sticky;
    top: var(--topbar-h);
    z-index: 15;
    padding: 8px 14px;
    box-shadow: 0 1px 0 var(--border);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 10px;
  }
  .card-head-main {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    min-width: 0;
    flex: 1 1 220px;
  }
  .card-head.sticky-head .card-title { font-size: 14px; }
  .card-head.sticky-head .pills { margin-top: 0; }
  .card-head-quick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .card-head-quick .triage-row .btn { min-height: 30px; padding: 3px 9px; font-size: 11.5px; }
  .card-body-meta {
    padding: 8px 14px 0;
  }
  .card-body-meta .card-summary { margin: 0; }
  .card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .card-title { margin: 0; font-size: 15px; font-weight: 700; line-height: 1.3; }
  .card-summary { margin: 4px 0 0; font-size: 12.5px; color: var(--muted); }
  .id-chip {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    background: var(--panel-tint);
    border: 1px solid var(--input-border);
    border-radius: 6px;
    padding: 2px 6px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .id-chip:hover { border-color: var(--input-border); color: var(--text); }
  .pills { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .pill.good { background: var(--accent-soft); color: var(--accent-text); }
  .pill.bad { background: var(--danger-soft); color: var(--danger); }
  .pill.warn { background: var(--warn-soft); color: var(--warn); }
  .pill.info { background: var(--info-soft); color: var(--info); }

  .card-toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding: 10px 14px 0;
  }
  .card-toggles .btn { min-height: 28px; padding: 3px 9px; font-size: 11px; }

  .phone-stage-btn {
    display: flex;
    justify-content: center;
    align-items: flex-start;
    width: calc(100% - 28px);
    margin: 12px 14px;
    padding: 12px;
    border-radius: 10px;
    border: 1px solid var(--input-border);
    background: var(--panel-tint);
    cursor: pointer;
  }
  .phone-stage-btn:hover { border-color: var(--info-border); }
  .capture-failed-box {
    margin: 12px 14px;
    padding: 16px 14px;
    border-radius: 10px;
    border: 1px dashed var(--danger);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
    line-height: 1.45;
    word-break: break-word;
  }
  .capture-failed-box strong { display: block; margin-bottom: 6px; }
  .capture-failed-box pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: var(--text);
  }
  .phone-stage-btn img {
    width: 100%;
    max-width: 360px;
    height: auto;
    display: block;
    border-radius: 6px;
    box-shadow: 0 3px 12px rgba(15, 23, 42, 0.14);
    background: #fff;
  }

  /* Side-by-Side card stage & diff-region overlays */
  .sbs-stage {
    margin: 12px 14px;
    padding: 14px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-tint);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .sbs-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    align-items: start;
    justify-items: center;
  }
  .sbs-pair.cols-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .sbs-pair.single-col {
    grid-template-columns: minmax(0, 1fr);
  }
  .sbs-frame {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: 100%;
    max-width: 420px;
  }
  .sbs-frame-label {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 2px 10px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sbs-frame-btn {
    border: 0;
    background: transparent;
    padding: 0;
    cursor: zoom-in;
    display: block;
    width: 100%;
    max-width: 420px;
    border-radius: 8px;
  }
  .sbs-frame-btn:focus-visible { outline: 2px solid var(--info-border); outline-offset: 3px; }
  .sbs-missing-panel {
    width: 100%;
    max-width: 420px;
    min-height: 200px;
    padding: 20px 16px;
    border-radius: 10px;
    border: 1.5px dashed var(--input-border);
    background: var(--surface);
    color: var(--muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 6px;
    font-size: 13px;
  }
  .sbs-missing-panel strong { color: var(--text); font-size: 13.5px; }
  .sbs-same-banner {
    font-size: 12px;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    border-radius: 8px;
    padding: 6px 10px;
    text-align: center;
  }
  .img-overlay-wrap {
    position: relative;
    display: block;
    width: 100%;
    max-width: 420px;
    line-height: 0;
    border-radius: 8px;
    overflow: visible;
  }
  .img-overlay-wrap img {
    width: 100%;
    max-width: 420px;
    height: auto;
    display: block;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.16);
    background: #fff;
  }
  .diff-overlay-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    overflow: visible;
  }
  body.overlays-hidden .diff-overlay-svg,
  body.overlays-peek .diff-overlay-svg {
    opacity: 0;
  }
  .diff-region-halo {
    fill: none;
    stroke: var(--diff-halo);
    stroke-width: 6px;
    vector-effect: non-scaling-stroke;
  }
  .diff-region-stroke {
    fill: none;
    stroke: var(--diff-stroke);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }
  .diff-region.diff-kind-inserted .diff-region-stroke,
  .diff-region.diff-kind-removed .diff-region-stroke {
    stroke: var(--diff-insert-stroke);
    stroke-dasharray: 6 3;
  }
  .diff-region.region-active .diff-region-halo {
    stroke-width: 8px;
  }
  .diff-region.region-active .diff-region-stroke {
    stroke-width: 3.5px;
    fill: none;
  }
  .diff-seam-halo {
    stroke: var(--diff-halo);
    stroke-width: 5px;
    vector-effect: non-scaling-stroke;
  }
  .diff-seam-line {
    stroke: var(--diff-insert-stroke);
    stroke-width: 2px;
    stroke-dasharray: 6 3;
    vector-effect: non-scaling-stroke;
  }
  .diff-badge-rect {
    fill: var(--diff-badge-bg);
    stroke: var(--diff-halo);
  }
  .diff-badge-rect.kind-insert {
    fill: var(--diff-insert-badge-bg);
  }
  .diff-badge-text {
    fill: var(--diff-badge-fg);
    font-weight: 700;
    font-family: ui-sans-serif, system-ui, sans-serif;
  }
  @keyframes rm-region-pulse {
    0%, 100% { stroke-opacity: 1; }
    50% { stroke-opacity: 0.45; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .diff-region.region-active .diff-region-stroke {
      animation: rm-region-pulse 1.1s ease-in-out 2;
    }
  }
  .page-ends-marker {
    margin-top: 6px;
    width: 100%;
    border-top: 2px dashed var(--diff-insert-stroke);
    padding-top: 4px;
    text-align: center;
    font-size: 11px;
    font-weight: 700;
    color: var(--diff-insert-badge-bg);
    line-height: 1.3;
  }
  .region-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 14px 0;
  }
  .region-bar.in-spotlight { padding: 0; }
  .region-chip {
    border: 1px solid var(--input-border);
    background: var(--surface);
    color: var(--text);
    border-radius: 999px;
    padding: 3px 9px;
    min-height: 28px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .region-chip:hover { background: var(--panel-tint); }
  .region-chip.active {
    background: var(--text);
    color: var(--surface);
    border-color: var(--text);
  }
  .region-chip-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--diff-badge-bg);
    color: var(--diff-badge-fg);
    font-size: 10.5px;
    font-weight: 700;
    line-height: 1.45;
  }
  .region-chip-badge.kind-insert {
    background: var(--diff-insert-badge-bg);
  }
  .region-omitted {
    font-size: 11.5px;
    color: var(--muted);
    font-weight: 600;
  }
  .region-hint {
    margin: 8px 14px 0;
    font-size: 12px;
    color: var(--muted);
    font-weight: 600;
  }
  .region-hint.in-spotlight { margin: 0; }
  .ws-banner {
    padding: 10px 14px;
    border-radius: 10px;
    border: 1px solid var(--info-border);
    border-left: 4px solid var(--info-border);
    background: var(--info-soft);
    color: var(--info);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.45;
  }
  .ws-banner.error {
    border-color: var(--danger);
    border-left-color: var(--danger);
    background: var(--danger-soft);
    color: var(--danger);
  }
  .shift-banner {
    margin: 8px 14px 0;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--info-border);
    border-left: 4px solid var(--info-border);
    background: var(--info-soft);
    color: var(--info);
    font-size: 12px;
    font-weight: 600;
  }
  .shift-banner.in-spotlight { margin: 0; }
  .stale-verdict-banner {
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid #b45309;
    background: var(--warn-soft);
    color: var(--warn);
    font-size: 11.5px;
    font-weight: 700;
  }
  .menu-toggle-label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    border-radius: 8px;
  }
  .menu-toggle-label:hover { background: var(--panel-tint); }
  .menu-toggle-label input { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; }

  .triage {
    padding: 0 14px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .triage-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .triage-row .btn { min-height: 34px; font-size: 12px; padding: 5px 10px; }
  .tags-row { display: flex; flex-wrap: wrap; gap: 5px; }
  .tag-btn {
    border: 1px solid var(--input-border);
    background: var(--surface);
    color: var(--muted);
    border-radius: 999px;
    padding: 3px 9px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .tag-btn.selected {
    background: var(--danger-soft);
    color: var(--danger);
    border-color: var(--danger);
  }
  .note-input {
    width: 100%;
    border: 1px solid var(--input-border);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 16px;
    background: var(--surface);
    resize: vertical;
    min-height: 60px;
  }

  /* Focus Mode (Spotlight + Container-Query Responsive Inspector) */
  .focus-shell {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 320px;
    gap: 20px;
    align-items: start;
  }
  .focus-shell.three-col {
    grid-template-columns: minmax(0, 1fr);
  }
  .spotlight-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .spotlight-toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
  .spotlight-canvas {
    background: var(--panel-tint);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .spotlight-canvas .sbs-pair { width: 100%; }
  .spotlight-frame { display: flex; flex-direction: column; align-items: center; gap: 6px; width: 100%; max-width: 420px; }
  .spotlight-frame-label { font-size: 11.5px; font-weight: 700; color: var(--text); }
  .inspector {
    position: sticky;
    top: calc(var(--topbar-h) + 16px);
    max-height: calc(100vh - var(--topbar-h) - 32px);
    overflow-y: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 4px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .focus-shell.three-col .inspector {
    position: static;
    max-height: none;
    overflow-y: visible;
  }
  @container ws (min-width: 1580px) {
    .focus-shell.three-col {
      grid-template-columns: minmax(0, 1fr) 320px;
    }
    .focus-shell.three-col .inspector {
      position: sticky;
      top: calc(var(--topbar-h) + 16px);
      max-height: calc(100vh - var(--topbar-h) - 32px);
      overflow-y: auto;
    }
  }
  @container ws (max-width: 1160px) {
    .focus-shell {
      grid-template-columns: minmax(0, 1fr);
    }
    .inspector {
      position: static;
      max-height: none;
      overflow-y: visible;
    }
  }
  @container ws (max-width: 680px) {
    .sbs-pair {
      grid-template-columns: minmax(0, 1fr);
    }
    .sbs-pair.cols-3 {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .inspector.state-ok { border-left-color: var(--accent); }
  .inspector.state-flag { border-left-color: var(--danger); }
  .inspector.state-i18n { border-left-color: var(--info-border); }
  .crumb { font-size: 12px; color: var(--muted); font-weight: 600; }
  .inspector h3 { margin: 2px 0 4px; font-size: 18px; }
  .journey-links { display: flex; flex-direction: column; gap: 6px; }
  .journey-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
  .journey-btn { min-height: 28px; padding: 2px 8px; font-size: 12px; }
  .inspector-sep { height: 1px; background: var(--border); }
  .tech-details summary { font-size: 12px; font-weight: 600; color: var(--muted); cursor: pointer; padding: 4px 0; }
  .tech-grid { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; margin-top: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-all; }
  .kbd-hint { font-size: 11px; color: var(--muted); }
  .focus-nav { display: flex; justify-content: space-between; gap: 8px; }

  /* Empty state */
  .empty {
    text-align: center;
    padding: 40px 16px;
    color: var(--muted);
    background: var(--surface);
    border: 1px dashed var(--input-border);
    border-radius: 12px;
  }

  /* Zoom Modal (Before/After/Diff parity, 1x-8x scale, SVG diff overlay) */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.84);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 80;
  }
  .modal-backdrop.open { display: flex; }
  .modal-content {
    background: var(--surface);
    border-radius: 12px;
    padding: 12px;
    width: min(96vw, 1440px);
    height: 94dvh;
    max-height: 94dvh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .modal-caption {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 700;
  }
  .zoom-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .zoom-controls .btn { min-height: 32px; padding: 4px 9px; font-size: 12px; }
  .zoom-region-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .zoom-stage {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--panel-tint);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px;
    display: flex;
    justify-content: flex-start;
    align-items: flex-start;
  }
  .zoom-stage:focus-visible {
    outline: 2px solid var(--info-border);
    outline-offset: -2px;
  }
  .zoom-canvas {
    position: relative;
    display: inline-block;
    line-height: 0;
    flex-shrink: 0;
    margin: 0 auto;
  }
  .zoom-canvas img {
    display: block;
    border-radius: 6px;
    background: #fff;
    box-shadow: 0 4px 20px rgba(15, 23, 42, 0.2);
  }
  .zoom-canvas.pixelated img {
    image-rendering: pixelated;
  }

  /* Coverage View (Critique-inspired calm minimalism — silence = unchanged) */
  .cov-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 14px; }
  .cov-header-main { min-width: 0; flex: 1 1 260px; }
  .cov-header h2 { margin: 0; font-size: 18px; font-weight: 800; color: var(--text); }
  .cov-context-line { font-size: 12px; color: var(--muted); margin-top: 2px; overflow-wrap: anywhere; }
  .cov-alert { border: 1px solid var(--warn-border); border-left: 3px solid var(--warn); background: var(--warn-bg); color: var(--warn); border-radius: 8px; padding: 9px 13px; font-size: 12.5px; overflow-wrap: anywhere; }
  .cov-alert.info { border-color: var(--info-border); border-left-color: var(--info); background: var(--info-soft); color: var(--info-text); }
  .cov-summary-bar { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  @media (max-width: 820px) { .cov-summary-bar { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .cov-stat { padding: 11px 14px; border-right: 1px solid var(--row-border); border-bottom: 1px solid var(--row-border); margin-right: -1px; margin-bottom: -1px; min-width: 0; }
  .cov-stat-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); margin-bottom: 3px; }
  .cov-stat-main { position: relative; display: flex; align-items: baseline; flex-wrap: wrap; gap: 7px; }
  .cov-stat-main .cov-d-pos, .cov-stat-main .cov-d-neg, .cov-stat-main .cov-d-neutral { font-size: 13px; }
  .cov-stat-val { font-size: 20px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
  .cov-stat-sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .cov-d-pos { color: var(--accent-text); font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cov-d-neg { color: var(--danger); font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cov-d-neutral { color: var(--muted); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cov-section { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .cov-sec-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
  .cov-sec-title { margin: 0; font-size: 14px; font-weight: 700; color: var(--text); }
  .cov-sec-legend { font-size: 11.5px; color: var(--muted); }
  .cov-raw-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; user-select: none; flex-shrink: 0; }
  .cov-raw-toggle input { width: 15px; height: 15px; accent-color: var(--info); cursor: pointer; }
  .cov-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; border-bottom: 1px solid var(--border); }
  .cov-tab { background: transparent; border: none; border-bottom: 2px solid transparent; padding: 7px 11px; font-size: 12.5px; font-weight: 600; color: var(--muted); cursor: pointer; white-space: nowrap; margin-bottom: -1px; border-radius: 4px 4px 0 0; }
  .cov-tab:hover { color: var(--text); background: var(--panel-tint); }
  .cov-tab.active { color: var(--info); border-bottom-color: var(--info); font-weight: 700; }
  .cov-tab-count { font-size: 11.5px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .cov-table-wrap { position: relative; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-x: auto; }
  .cov-table-wrap:focus-visible { outline: 2px solid var(--info-border); outline-offset: 2px; }
  .cov-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .cov-table thead th { text-align: left; padding: 8px 11px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); background: var(--subtle); border-bottom: 1px solid var(--border); white-space: nowrap; }
  .cov-table td, .cov-table tbody th { padding: 7px 11px; border-bottom: 1px solid var(--row-border); vertical-align: middle; }
  .cov-table tbody th { text-align: left; font-weight: normal; }
  .cov-table tbody th.cov-file-name { font-weight: 600; }
  .cov-table .sr-only, .cov-stat-main .sr-only { user-select: none; }
  .cov-table tbody tr:hover td, .cov-table tbody tr:hover th { background: var(--subtle); }
  .cov-table tbody tr:last-child td, .cov-table tbody tr:last-child th { border-bottom: none; }
  .cov-table tr.cov-total-row td, .cov-table tr.cov-total-row th { background: var(--subtle); border-top: 1px solid var(--border); font-weight: 700; }
  .cov-total-label { font-weight: 700; color: var(--text); white-space: nowrap; }
  .cov-table tr.cov-row-added td:first-child, .cov-table tr.cov-row-added th:first-child { box-shadow: inset 3px 0 0 var(--pos-bar); }
  .cov-table tr.cov-row-removed td:first-child, .cov-table tr.cov-row-removed th:first-child { box-shadow: inset 3px 0 0 var(--neg-bar); }
  .cov-table tr.cov-row-removed .cov-file-name { text-decoration: line-through; color: var(--muted); }
  .cov-table td.cov-empty-cell { color: var(--muted); padding: 14px 12px; text-align: left; }
  .cov-empty-row { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .cov-file-cell { min-width: 180px; }
  .cov-file-row { display: inline-flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
  .cov-file-name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; font-weight: 600; color: var(--text); white-space: nowrap; }
  .cov-file-dir { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: var(--muted); margin-top: 1px; white-space: nowrap; }
  .cov-file-add { font-size: 11px; font-weight: 700; color: var(--accent-text); }
  .cov-file-rem { font-size: 11px; font-weight: 700; color: var(--danger); }
  .cov-file-note { font-size: 11px; font-weight: 600; color: var(--muted); }
  .cov-kind-text { font-size: 12px; color: var(--muted); white-space: nowrap; }
  .cov-st-inline { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
  .cov-st-primary { color: var(--accent-text); font-weight: 600; }
  .cov-st-visible-only { color: var(--info); font-weight: 600; }
  .cov-st-transit-only { color: var(--warn); font-weight: 600; }
  .cov-st-uncovered { color: var(--danger); font-weight: 600; }
  .cov-st-js-only, .cov-st-test-compat-shim { color: var(--muted); }
  .cov-st-from { font-size: 11.5px; color: var(--muted); text-decoration: line-through; }
  .cov-st-arrow { color: var(--muted); margin: 0 4px; }
  .cov-chips { display: flex; flex-wrap: nowrap; gap: 4px; }
  .cov-chip { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--input-border); background: var(--surface); color: var(--info); cursor: pointer; font-weight: 600; flex-shrink: 0; }
  .cov-chip:hover { background: var(--info-soft); border-color: var(--info-border); color: var(--info-text); }
  .cov-num, .cov-table td.cov-num, .cov-table thead th.cov-num { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
  .cov-val-line { position: relative; display: inline-flex; align-items: baseline; justify-content: flex-end; gap: 6px; }
  .cov-num-sub { display: block; font-size: 10.5px; color: var(--muted); font-variant-numeric: tabular-nums; margin-top: 1px; }

  @media (pointer: coarse), (max-width: 960px) {
    .btn,
    .btn.ghost,
    .segmented button,
    .region-chip,
    .triage-row .btn,
    .card-head-quick .triage-row .btn,
    .card-toggles .btn,
    .zoom-controls .btn,
    .journey-btn,
    .tag-btn,
    .id-chip,
    .cov-chip,
    .cov-tab,
    .cov-raw-toggle,
    .menu-toggle-label,
    .search-input {
      min-height: 44px;
    }
    .cov-raw-toggle { padding: 6px 0; }
    .cov-chip { min-width: 44px; display: inline-flex; align-items: center; justify-content: center; }
    #btn-more { min-width: 44px; justify-content: center; }
  }

  @media (max-width: 960px) {
    .shell { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
    .mobile-flow-bar { display: flex; }
    .brand-meta { display: none; }
    .search-input { width: 150px; }
    .focus-shell { grid-template-columns: 1fr; }
    .inspector { position: static; max-height: none; overflow-y: visible; }
    .workspace { padding: 14px; }
    .grid { grid-template-columns: 1fr; }
    .sbs-pair, .sbs-pair.cols-3 { grid-template-columns: 1fr; }
  }

  @media (max-width: 600px) {
    .topbar-actions { width: 100%; }
    .search-input { flex: 1 1 140px; width: auto; }
  }

  @media (forced-colors: active) {
    .segmented button.active,
    .btn.active,
    .btn.ok-active,
    .btn.flag-active,
    .btn.i18n-active,
    .rail-item.active,
    .cov-tab.active,
    .region-chip.active,
    .tag-btn.selected {
      outline: 2px solid Highlight;
      outline-offset: -2px;
      border-color: Highlight;
    }
    .segmented button.active:focus-visible,
    .btn.active:focus-visible,
    .rail-item.active:focus-visible,
    .cov-tab.active:focus-visible {
      outline: 3px solid CanvasText;
      outline-offset: 2px;
    }
    .progress-fill { background-color: Highlight; }
    .diff-overlay-svg { forced-color-adjust: none; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <h1>RozdelMúdro Visual Review</h1>
    <span class="brand-meta" id="brand-meta"></span>
  </div>
  <div class="topbar-actions">
    <input type="search" class="search-input" id="search-input" placeholder="Search screen..." aria-label="Search screens" />
    <button type="button" class="btn primary" id="btn-copy-md">Copy Feedback (0)</button>
    <div class="menu-wrap">
      <button type="button" class="btn" id="btn-more" aria-expanded="false" aria-controls="more-menu" aria-label="More options">⋯</button>
      <div class="menu-popover" id="more-menu">
        <button type="button" class="btn" id="btn-copy-json">Copy Feedback (JSON)</button>
        <button type="button" class="btn" id="btn-download">Download review-flags.json</button>
        <div class="menu-sep" aria-hidden="true"></div>
        <label class="menu-toggle-label">
          <input type="checkbox" id="toggle-shortcuts" checked />
          <span>Single-key shortcuts (O/F/C/H/V/B/A)</span>
        </label>
        <div class="menu-sep" aria-hidden="true"></div>
        <button type="button" class="btn" id="btn-clear-stale" style="display:none;">Clear stale verdicts (0)</button>
        <button type="button" class="btn danger-outline" id="btn-clear">Clear all verdicts &amp; notes</button>
      </div>
    </div>
  </div>
</header>
<div class="toast" id="toast" aria-hidden="true"></div>
<div class="sr-only" id="sr-live" role="status" aria-live="polite" aria-atomic="true"></div>

<div class="mobile-flow-bar">
  <label for="mobile-flow-select" style="font-size:12px;font-weight:700;color:var(--muted);">View</label>
  <select id="mobile-flow-select" class="mobile-flow-select"></select>
</div>

<div class="shell">
  <aside class="rail" aria-label="Flows navigation">
    <div>
      <div class="rail-label">Smart Views</div>
      <div class="rail-list" id="rail-smart"></div>
    </div>
    <div>
      <div class="rail-label">User Flows</div>
      <div class="rail-list" id="rail-flows"></div>
    </div>
    <div class="progress-box">
      <div class="progress-label">
        <span>Review progress</span>
        <span id="progress-text">0 / 0</span>
      </div>
      <div class="progress-track"><div class="progress-fill" id="progress-fill" style="width:0%"></div></div>
    </div>
  </aside>

  <main class="workspace" id="workspace"></main>
</div>

<div class="modal-backdrop" id="zoom-modal" role="dialog" aria-modal="true" aria-labelledby="zoom-title">
  <div class="modal-content" id="zoom-dialog-content">
    <div class="modal-caption">
      <span id="zoom-title"></span>
      <div class="zoom-controls" id="zoom-toolbar"></div>
      <button type="button" class="btn" id="zoom-close">Close (Esc)</button>
    </div>
    <div class="zoom-region-bar" id="zoom-regions"></div>
    <div class="zoom-stage" id="zoom-stage" tabindex="0" role="region" aria-label="Zoomed screenshot viewport">
      <div class="zoom-canvas" id="zoom-canvas">
        <img id="zoom-img" alt="Zoomed screenshot" />
      </div>
    </div>
  </div>
</div>

<script>
(() => {
  const MANIFEST = ${serialized};
  const STORAGE_KEY = 'rm_visual_review_flags_v1';
  const MAP_COLLAPSED_KEY = 'rm_visual_map_collapsed_v1';
  const VIEW_MODE_KEY = 'rm_visual_view_mode_v1';
  const SHORTCUTS_KEY = 'rm_visual_shortcuts_v1';
  const TAGS = ['layout', 'spacing', 'clipping', 'contrast', 'copy', 'bug'];
  const CAN_COMPARE = MANIFEST.mode !== 'gallery' && !MANIFEST.identicalBundle;
  const CURRENT_HEAD_SHA = String(MANIFEST.headSha || '');
  const CURRENT_HEAD_BUILD_ID = String(MANIFEST.headBuildId || '');

  const escSel = (id) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(String(id))
      : String(id).replace(/[^A-Za-z0-9_-]/g, '');

  const isSafeImgSrc = (src) =>
    typeof src === 'string' && /^images\\/[^/\\\\]+\\.png$/.test(src);

  const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const beforeFrameTitle = () =>
    MANIFEST.baseDisplayLabel ? 'Before (' + MANIFEST.baseDisplayLabel + ')' : 'Before';
  const afterFrameTitle = () =>
    MANIFEST.mode === 'gallery'
      ? 'Capture'
      : MANIFEST.headDisplayLabel
        ? 'After (' + MANIFEST.headDisplayLabel + ')'
        : 'After';

  const flowMap = new Map();
  for (const f of MANIFEST.flows || []) flowMap.set(f.id, f);
  const scenarioById = new Map();
  for (const s of MANIFEST.scenarios || []) scenarioById.set(s.id, s);
  const orderedFlowIds = Array.from(
    new Set((MANIFEST.scenarios || []).map((s) => s.flow)),
  ).sort((a, b) => a - b);

  // Build reverse incoming-edge lookup per flow for Focus inspector
  const incomingById = new Map();
  for (const s of MANIFEST.scenarios) {
    for (const edge of s.next || []) {
      if (!incomingById.has(edge.to)) incomingById.set(edge.to, []);
      incomingById.get(edge.to).push({ from: s.id, label: edge.label || '' });
    }
  }

  const hasInitialIssues =
    MANIFEST.mode === 'diff' &&
    (MANIFEST.scenarios || []).some(
      (s) =>
        s.diffStatus === 'changed' ||
        s.diffStatus === 'failed' ||
        s.diffStatus === 'new-no-baseline' ||
        s.diffStatus === 'base-failed' ||
        (s.metrics && (s.metrics.overflowPx > 0 || s.metrics.maxRightOverflowPx > 1 || s.metrics.axeViolations > 0 || (s.metrics.consoleErrors && s.metrics.consoleErrors.length > 0))),
    );
  let activeScope = hasInitialIssues
    ? 'smart:issues'
    : orderedFlowIds.length > 0
      ? 'flow:' + orderedFlowIds[0]
      : 'smart:flagged';
  let localFilter = 'all'; // all | unreviewed | flagged | issues
  let viewMode = (() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      if (saved === 'grid' || saved === 'focus') return saved;
      if (saved === 'sbs' && CAN_COMPARE) return 'sbs';
    } catch { /* ignore */ }
    return hasInitialIssues && CAN_COMPARE ? 'sbs' : 'grid';
  })();
  let focusCompareMode = CAN_COMPARE ? 'sbs' : 'after'; // before | after | sbs | diff
  let showOverlays = true;
  let showThirdDiffCol = false;
  let shortcutsEnabled = (() => {
    try {
      const raw = localStorage.getItem(SHORTCUTS_KEY);
      return raw === null ? true : raw === '1';
    } catch { return true; }
  })();
  let focusedId = null;
  let searchQuery = '';
  let clearConfirmArmed = false;
  let lastZoomTrigger = null;
  let mapCollapsed = (() => {
    try { return localStorage.getItem(MAP_COLLAPSED_KEY) === '1'; } catch { return false; }
  })();

  const saveViewMode = (mode) => {
    if (viewMode !== mode) {
      for (const k of Object.keys(cardViewState)) delete cardViewState[k];
      for (const k of Object.keys(expandedSbsCards)) delete expandedSbsCards[k];
    }
    viewMode = mode;
    try { localStorage.setItem(VIEW_MODE_KEY, mode); } catch { /* ignore */ }
  };

  const loadFlags = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  };
  let flags = loadFlags();
  const saveFlags = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(flags)); } catch { /* ignore */ }
  };

  const cardViewState = {};
  const expandedSbsCards = {};
  const captureKindByScenario = {};
  const activeRegionByScenario = {};
  const expandedRegionsByScenario = {};
  const narrowFlipByScenario = {};
  const noteOpenState = {};

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  };

  const svgEl = (tag, attrs = {}, children = []) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    for (const child of children) if (child) node.appendChild(child);
    return node;
  };

  let toastTimer = null;
  const showToast = (msg, isError) => {
    const t = document.getElementById('toast');
    const sr = document.getElementById('sr-live');
    if (t) {
      t.textContent = msg;
      t.classList.toggle('error', Boolean(isError));
      t.classList.add('show');
    }
    if (sr) {
      sr.textContent = '';
      sr.textContent = msg;
    }
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      if (t) t.classList.remove('show');
    }, 2400);
  };

  const getScenarioCaptures = (s) => {
    if (Array.isArray(s.captures) && s.captures.length > 0) return s.captures;
    const list = [
      {
        kind: 'primary',
        label: 'Screen',
        base: s.baseImagePath || null,
        head: s.imagePath || null,
        diff: s.diffImagePath || null,
        baseDims: null,
        headDims: null,
        diffDims: null,
        diffPixels: s.diffPixels || 0,
        diffRegions: [],
        omittedRegionCount: 0,
        layoutShift: null,
      },
    ];
    if (s.tallImagePath || s.tallBaseImagePath || s.tallDiffImagePath) {
      list.push({
        kind: 'tall',
        label: 'Full modal',
        base: s.tallBaseImagePath || null,
        head: s.tallImagePath || null,
        diff: s.tallDiffImagePath || null,
        baseDims: null,
        headDims: null,
        diffDims: null,
        diffPixels: 0,
        diffRegions: [],
        omittedRegionCount: 0,
        layoutShift: null,
      });
    }
    return list;
  };

  const getDefaultCaptureKind = (s) => {
    const caps = getScenarioCaptures(s);
    const primary = caps.find((c) => c.kind === 'primary') || caps[0];
    const tall = caps.find((c) => c.kind === 'tall');
    if (tall && !primary.diff && tall.diff) return 'tall';
    if (tall && (primary.diffPixels || 0) === 0 && (tall.diffPixels || 0) > 0) return 'tall';
    return 'primary';
  };

  const getActiveCapture = (s) => {
    const caps = getScenarioCaptures(s);
    const desired = captureKindByScenario[s.id] || getDefaultCaptureKind(s);
    return caps.find((c) => c.kind === desired) || caps[0];
  };

  const isStaleVerdict = (id) => {
    const f = flags[id];
    if (!f || !f.status || f.status === 'unreviewed') return false;
    if (CURRENT_HEAD_BUILD_ID && f.headBuildId) {
      return f.headBuildId !== CURRENT_HEAD_BUILD_ID;
    }
    if (CURRENT_HEAD_SHA && f.headSha) {
      return f.headSha !== CURRENT_HEAD_SHA;
    }
    // Legacy verdicts saved before headSha/headBuildId scoping are marked stale when current SHA is known
    return Boolean(CURRENT_HEAD_SHA && !f.headSha && !f.headBuildId);
  };

  const getRawStatus = (id) => (flags[id] && flags[id].status) || 'unreviewed';
  const getStatus = (id) => (isStaleVerdict(id) ? 'unreviewed' : getRawStatus(id));
  const getStaleVerdictLabel = (id) => {
    if (!isStaleVerdict(id)) return '';
    const f = flags[id];
    const stName = f.status === 'ok' ? 'OK' : f.status === 'i18n' ? 'Copy' : 'Flagged';
    const oldSha = f.headSha ? String(f.headSha).slice(0, 12) : 'previous run';
    return stName + ' on ' + oldSha + ' — review again';
  };

  const hasRealIssue = (s) =>
    s.diffStatus === 'changed' ||
    s.diffStatus === 'failed' ||
    s.diffStatus === 'new-no-baseline' ||
    s.diffStatus === 'base-failed' ||
    s.metrics.overflowPx > 0 ||
    s.metrics.maxRightOverflowPx > 1 ||
    s.metrics.axeViolations > 0 ||
    s.metrics.undersizedTouchTargets > 0 ||
    s.metrics.consoleErrors.length > 0;

  const isFlagged = (id) => {
    const st = getStatus(id);
    return st === 'flag' || st === 'i18n';
  };

  const hasActiveFeedbackNote = (id) => {
    if (isStaleVerdict(id)) return false;
    if (getStatus(id) === 'ok') return false;
    return Boolean(flags[id] && String(flags[id].note || '').trim().length > 0);
  };

  const copyText = async (text, label) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        showToast('Copied ' + label);
        return;
      }
    } catch {
      // Fall through to execCommand fallback below (e.g. file:// restrictions)
    }
    const prevFocus = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = Boolean(document.execCommand && document.execCommand('copy'));
    } catch {
      ok = false;
    }
    ta.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
    if (ok) showToast('Copied ' + label);
    else showToast('Copy blocked by browser — download JSON or copy manually', true);
  };

  const formatClientRegionsLine = (regions, activeId, omittedCount) => {
    if (!Array.isArray(regions) || regions.length === 0) return '';
    const parts = regions.map((r) => {
      const mark = activeId === r.id ? '*' : '';
      const px = Number.isFinite(r.pixels) ? r.pixels : 0;
      const suffix = r.isLikelyAntialias
        ? ' · tiny'
        : r.kind === 'inserted'
          ? ' · +' + (r.bandHeight || r.h) + ' px inserted'
          : r.kind === 'added'
            ? ' · added'
            : r.kind === 'removed'
              ? ' · −' + (r.bandHeight || r.h) + ' px removed'
              : '';
      const yCoord = typeof r.headY === 'number' ? r.headY : r.y;
      return '#' + r.id + mark + ' (' + px + ' px @ ' + r.x + ',' + yCoord + ' ' + r.w + '×' + r.h + suffix + ')';
    });
    const extra = omittedCount && omittedCount > 0 ? ' (+' + omittedCount + ' more)' : '';
    return '  - Diff regions: ' + parts.join(', ') + extra;
  };

  const buildFeedbackItems = () =>
    MANIFEST.scenarios
      .filter((s) => isFlagged(s.id) || hasActiveFeedbackNote(s.id))
      .map((s) => {
        const f = flags[s.id] || {};
        const st = getStatus(s.id);
        const cap = getActiveCapture(s);
        return {
          id: s.id,
          flow: s.flow,
          flowTitle: s.flowTitle,
          title: s.title,
          status: st === 'i18n' ? 'i18n' : 'flag',
          tags: Array.isArray(f.tags) ? f.tags : [],
          note: typeof f.note === 'string' ? f.note : '',
          componentFile: s.componentFile,
          imagePath: s.imagePath,
          tallImagePath: s.tallImagePath,
          activeCaptureKind: cap.kind,
          activeCaptureLabel: cap.label || (cap.kind === 'tall' ? 'Full modal' : 'Screen'),
          activeCaptureImagePath: cap.head || (cap.kind === 'tall' ? s.tallImagePath : s.imagePath) || s.imagePath,
          diffStatus: s.diffStatus,
          diffPixels: cap.diffPixels || s.diffPixels,
          activeRegionId: activeRegionByScenario[s.id] || null,
          diffRegions: Array.isArray(cap.diffRegions) ? cap.diffRegions : [],
          omittedRegionCount: Number(cap.omittedRegionCount || 0),
          layoutShiftSummary: cap.layoutShift && cap.layoutShift.detected ? cap.layoutShift.summary : '',
        };
      });

  const buildMarkdown = () => {
    const items = buildFeedbackItems();
    if (items.length === 0) return 'No flagged visual review items.';
    const lines = [
      '# Visual Review Feedback (' + MANIFEST.viewport + ' · ' + MANIFEST.theme + ' · ' + MANIFEST.mode + ')',
    ];
    if (MANIFEST.mode === 'diff' && (MANIFEST.baseDisplayLabel || MANIFEST.headDisplayLabel)) {
      lines.push(
        '_Before: ' +
          (MANIFEST.baseDisplayLabel || MANIFEST.baseRef || 'baseline') +
          ' → After: ' +
          (MANIFEST.headDisplayLabel || MANIFEST.headSha || 'current') +
          '_',
      );
    }
    lines.push('');
    for (const it of items) {
      const label = it.status === 'i18n' ? 'COPY/i18n' : 'FLAG';
      const tags = it.tags.length ? ' [' + it.tags.join(', ') + ']' : '';
      const imgPath = it.activeCaptureImagePath || it.imagePath;
      const capSuffix = it.activeCaptureKind === 'tall' ? ' (' + (it.activeCaptureLabel || 'Full modal') + ')' : '';
      lines.push('- **' + it.id + ' (' + label + ')' + tags + '** — ' + it.title + ' _(Flow ' + it.flow + ')_');
      lines.push('  - File: \`' + it.componentFile + '\` · Image: \`' + (imgPath ? 'visual-gallery/' + imgPath : '(capture failed)') + '\`' + capSuffix);
      if (it.layoutShiftSummary) lines.push('  - Layout shift: ' + it.layoutShiftSummary);
      const regionLine = formatClientRegionsLine(it.diffRegions, it.activeRegionId, it.omittedRegionCount);
      if (regionLine) lines.push(regionLine);
      if (it.note) lines.push('  - Note: ' + it.note);
    }
    return lines.join('\\n');
  };

  // Toggle diff overlays in-place via body class (zero DOM teardown / zero focus loss)
  const syncOverlayBodyClass = () => {
    document.body.classList.toggle('overlays-hidden', !showOverlays);
    for (const btn of document.querySelectorAll('[data-overlay-toggle="1"]')) {
      btn.setAttribute('aria-pressed', String(showOverlays));
      btn.classList.toggle('active', showOverlays);
    }
  };
  const toggleOverlaysInPlace = () => {
    showOverlays = !showOverlays;
    syncOverlayBodyClass();
  };
  const setPeekClean = (active) => {
    document.body.classList.toggle('overlays-peek', Boolean(active));
  };

  const syncRegionHighlightInDom = (scenarioId) => {
    const activeId = activeRegionByScenario[scenarioId] || null;
    const esc = escSel(scenarioId);
    for (const g of document.querySelectorAll('.diff-overlay-svg[data-scenario-id="' + esc + '"] .diff-region')) {
      const rid = Number(g.getAttribute('data-region-id'));
      g.classList.toggle('region-active', activeId !== null && rid === activeId);
    }
    for (const chip of document.querySelectorAll('.region-chip[data-scenario-id="' + esc + '"]')) {
      const rid = Number(chip.getAttribute('data-region-id'));
      const isAct = activeId !== null && rid === activeId;
      chip.classList.toggle('active', isAct);
      chip.setAttribute('aria-pressed', String(isAct));
    }
  };

  const selectRegionInPlace = (scenarioId, regionId, scrollContainer) => {
    const nextId = activeRegionByScenario[scenarioId] === regionId ? null : regionId;
    activeRegionByScenario[scenarioId] = nextId;
    syncRegionHighlightInDom(scenarioId);
    const esc = escSel(scenarioId);
    if (nextId !== null) {
      if (scrollContainer && zoomModal.classList.contains('open')) {
        centerZoomOnRegion(nextId);
      } else {
        const target = document.querySelector(
          '.diff-overlay-svg[data-scenario-id="' + esc + '"] .diff-region[data-region-id="' + nextId + '"]',
        );
        if (target && typeof target.scrollIntoView === 'function') {
          const rect = target.getBoundingClientRect();
          const isTallRegion = rect.height > window.innerHeight * 0.7;
          target.scrollIntoView({
            behavior: prefersReducedMotion() ? 'instant' : 'smooth',
            block: isTallRegion ? 'start' : 'center',
          });
        }
      }
    }
  };

  // Top bar bindings
  const moreBtn = document.getElementById('btn-more');
  const moreMenu = document.getElementById('more-menu');
  const shortcutsCheckbox = document.getElementById('toggle-shortcuts');
  shortcutsCheckbox.checked = shortcutsEnabled;
  shortcutsCheckbox.addEventListener('change', (e) => {
    shortcutsEnabled = Boolean(e.target.checked);
    try { localStorage.setItem(SHORTCUTS_KEY, shortcutsEnabled ? '1' : '0'); } catch { /* ignore */ }
    showToast(shortcutsEnabled ? 'Shortcuts enabled' : 'Shortcuts disabled');
  });

  const closeMoreMenu = () => {
    moreMenu.classList.remove('open');
    moreBtn.setAttribute('aria-expanded', 'false');
    clearConfirmArmed = false;
    document.getElementById('btn-clear').textContent = 'Clear all verdicts & notes';
    document.getElementById('btn-clear').className = 'btn danger-outline';
  };
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = !moreMenu.classList.contains('open');
    moreMenu.classList.toggle('open', open);
    moreBtn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!moreMenu.contains(e.target) && e.target !== moreBtn) closeMoreMenu();
  });

  document.getElementById('btn-copy-md').addEventListener('click', () => {
    void copyText(buildMarkdown(), 'Markdown');
  });
  document.getElementById('btn-copy-json').addEventListener('click', () => {
    void copyText(JSON.stringify(buildFeedbackItems(), null, 2), 'JSON');
    closeMoreMenu();
  });
  document.getElementById('btn-download').addEventListener('click', () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        mode: MANIFEST.mode,
        viewport: MANIFEST.viewport,
        theme: MANIFEST.theme,
        headSha: MANIFEST.headSha,
        items: buildFeedbackItems(),
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'review-flags.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Downloaded review-flags.json');
    closeMoreMenu();
  });
  document.getElementById('btn-clear-stale').addEventListener('click', (e) => {
    e.stopPropagation();
    let cleared = 0;
    for (const id of Object.keys(flags)) {
      if (isStaleVerdict(id)) {
        delete flags[id];
        cleared += 1;
      }
    }
    saveFlags();
    closeMoreMenu();
    renderAll();
    showToast('Cleared ' + cleared + ' stale verdict' + (cleared === 1 ? '' : 's'));
  });
  document.getElementById('btn-clear').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    if (!clearConfirmArmed) {
      clearConfirmArmed = true;
      btn.textContent = 'Confirm: clear all verdicts & notes';
      btn.className = 'btn danger-solid';
      return;
    }
    flags = {};
    saveFlags();
    closeMoreMenu();
    renderAll();
    showToast('Cleared all verdicts & notes');
  });

  let covSearchAnnounceTimer = null;
  let lastCovVisibleCount = null;
  const clearCovSearchAnnounceTimer = () => {
    if (covSearchAnnounceTimer) {
      window.clearTimeout(covSearchAnnounceTimer);
      covSearchAnnounceTimer = null;
    }
  };
  const announceSrLive = (msg) => {
    const sr = document.getElementById('sr-live');
    if (!sr) return;
    sr.textContent = '';
    sr.textContent = msg;
  };
  const setActiveScope = (nextScope) => {
    const activeEl = document.activeElement;
    const railSmartEl = document.getElementById('rail-smart');
    const railFlowsEl = document.getElementById('rail-flows');
    const wasInRail = Boolean(
      activeEl &&
      ((railSmartEl && railSmartEl.contains(activeEl)) || (railFlowsEl && railFlowsEl.contains(activeEl))),
    );
    const crossingCoverage =
      (activeScope === 'smart:coverage') !== (nextScope === 'smart:coverage');
    activeScope = nextScope;
    localFilter = 'all';
    focusedId = null;
    clearCovSearchAnnounceTimer();
    if (crossingCoverage && searchQuery) {
      searchQuery = '';
      const sEl = document.getElementById('search-input');
      if (sEl) sEl.value = '';
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderAll();
    if (wasInRail) {
      const currentRailBtn = document.querySelector('#rail-smart [aria-current="page"], #rail-flows [aria-current="page"]');
      if (currentRailBtn && typeof currentRailBtn.focus === 'function') currentRailBtn.focus();
    }
  };

  document.getElementById('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderWorkspace();
    clearCovSearchAnnounceTimer();
    if (activeScope === 'smart:coverage' && typeof lastCovVisibleCount === 'number') {
      covSearchAnnounceTimer = window.setTimeout(() => {
        covSearchAnnounceTimer = null;
        if (activeScope !== 'smart:coverage' || typeof lastCovVisibleCount !== 'number') return;
        const count = lastCovVisibleCount;
        const trimmed = searchQuery.trim();
        const msg = trimmed
          ? count === 0
            ? 'No matching coverage files'
            : count + ' matching coverage ' + (count === 1 ? 'file' : 'files')
          : 'Showing ' + count + ' coverage ' + (count === 1 ? 'file' : 'files');
        announceSrLive(msg);
      }, 250);
    }
  });
  document.getElementById('mobile-flow-select').addEventListener('change', (e) => {
    setActiveScope(e.target.value);
  });

  // Build per-image viewBox SVG overlay (hollow Red #dc2626 modified / dashed Ocean Blue #0369a1 inserted/removed)
  const buildDiffOverlaySvg = (scenarioId, capture, slot) => {
    if (!capture || !Array.isArray(capture.diffRegions) || capture.diffRegions.length === 0) return null;
    const dims = slot === 'base' ? capture.baseDims : slot === 'diff' ? capture.diffDims : capture.headDims;
    const fallbackDims = capture.diffDims || capture.headDims || capture.baseDims;
    const imgDims = dims || fallbackDims;
    if (!imgDims || !imgDims.width || !imgDims.height) return null;

    const W = imgDims.width;
    const H = imgDims.height;
    const dprScale = W / 393;
    const pad = Math.max(4, Math.round(4 * dprScale));
    const badgeH = Math.max(18, Math.round(18 * dprScale));
    const badgeFont = Math.max(11, Math.round(11 * dprScale));
    const activeId = activeRegionByScenario[scenarioId] || null;

    const svg = svgEl('svg', {
      class: 'diff-overlay-svg',
      'data-scenario-id': scenarioId,
      'data-slot': slot,
      viewBox: '0 0 ' + W + ' ' + H,
      'aria-hidden': 'true',
      focusable: 'false',
    });

    const placedBadges = [];
    const overlaps = (a, b) => !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);

    for (const r of capture.diffRegions) {
      const isInsertOrRemoved = r.kind === 'inserted' || r.kind === 'added' || r.kind === 'removed';
      // Inserted block on Before (base): draw dashed horizontal seam line instead of boxing untouched Before content
      if (r.kind === 'inserted' && slot === 'base') {
        const seamY = Math.max(2, Math.min(H - 2, typeof r.baseSeamY === 'number' ? r.baseSeamY : r.y));
        const x1 = Math.max(4, r.x);
        const x2 = Math.min(W - 4, r.x + r.w);
        const g = svgEl('g', {
          class: 'diff-region diff-kind-inserted' + (activeId === r.id ? ' region-active' : ''),
          'data-region-id': String(r.id),
        });
        g.appendChild(svgEl('line', { class: 'diff-seam-halo', x1, y1: seamY, x2, y2: seamY }));
        g.appendChild(svgEl('line', { class: 'diff-seam-line', x1, y1: seamY, x2, y2: seamY }));
        const lbl = '+#' + r.id + ' · +' + (r.bandHeight || r.h) + ' px';
        const bw = Math.round((lbl.length * 6.5 + 12) * dprScale);
        const bx = Math.max(2, Math.min(W - bw - 2, x1));
        const by = Math.max(2, seamY - badgeH - Math.round(3 * dprScale));
        g.appendChild(svgEl('rect', {
          class: 'diff-badge-rect kind-insert',
          x: bx, y: by, width: bw, height: badgeH, rx: Math.round(4 * dprScale),
          'stroke-width': Math.max(1.5, 1.5 * dprScale),
        }));
        const txt = svgEl('text', {
          class: 'diff-badge-text', x: bx + bw / 2, y: by + badgeH * 0.72,
          'text-anchor': 'middle', 'font-size': String(badgeFont),
        });
        txt.textContent = lbl;
        g.appendChild(txt);
        svg.appendChild(g);
        continue;
      }
      // Removed block on After (head): draw dashed horizontal seam line
      if (r.kind === 'removed' && slot === 'head') {
        const seamY = Math.max(2, Math.min(H - 2, typeof r.headSeamY === 'number' ? r.headSeamY : r.y));
        const x1 = Math.max(4, r.x);
        const x2 = Math.min(W - 4, r.x + r.w);
        const g = svgEl('g', {
          class: 'diff-region diff-kind-removed' + (activeId === r.id ? ' region-active' : ''),
          'data-region-id': String(r.id),
        });
        g.appendChild(svgEl('line', { class: 'diff-seam-halo', x1, y1: seamY, x2, y2: seamY }));
        g.appendChild(svgEl('line', { class: 'diff-seam-line', x1, y1: seamY, x2, y2: seamY }));
        const lbl = '−#' + r.id + ' · −' + (r.bandHeight || r.h) + ' px';
        const bw = Math.round((lbl.length * 6.5 + 12) * dprScale);
        const bx = Math.max(2, Math.min(W - bw - 2, x1));
        const by = Math.max(2, seamY - badgeH - Math.round(3 * dprScale));
        g.appendChild(svgEl('rect', {
          class: 'diff-badge-rect kind-insert',
          x: bx, y: by, width: bw, height: badgeH, rx: Math.round(4 * dprScale),
          'stroke-width': Math.max(1.5, 1.5 * dprScale),
        }));
        const txt = svgEl('text', {
          class: 'diff-badge-text', x: bx + bw / 2, y: by + badgeH * 0.72,
          'text-anchor': 'middle', 'font-size': String(badgeFont),
        });
        txt.textContent = lbl;
        g.appendChild(txt);
        svg.appendChild(g);
        continue;
      }
      if (r.kind === 'added' && slot === 'base') continue;

      const regionY = slot === 'head' && typeof r.headY === 'number' ? r.headY : r.y;
      // Clip region to this image's own dimensions (important when Before & After heights differ)
      if (r.x >= W || regionY >= H) continue;
      const rx1 = Math.max(0, r.x);
      const ry1 = Math.max(0, regionY);
      const rx2 = Math.min(W, r.x + r.w);
      const ry2 = Math.min(H, regionY + r.h);
      const cw = rx2 - rx1;
      const ch = ry2 - ry1;
      if (cw <= 0 || ch <= 0) continue;

      const kindClass = isInsertOrRemoved ? ' diff-kind-inserted' : '';
      const g = svgEl('g', {
        class: 'diff-region' + kindClass + (activeId === r.id ? ' region-active' : ''),
        'data-region-id': String(r.id),
      });

      let anchorX = rx1;
      let anchorY = ry1;
      let bottomAnchorY = ry2 + pad;
      if (r.isSmall) {
        const cx = rx1 + cw / 2;
        const cy = ry1 + ch / 2;
        const rad = Math.max(18, Math.round(18 * dprScale));
        g.appendChild(svgEl('circle', { class: 'diff-region-halo', cx, cy, r: rad }));
        g.appendChild(svgEl('circle', { class: 'diff-region-stroke', cx, cy, r: rad }));
        anchorX = Math.max(2, cx - rad);
        anchorY = Math.max(2, cy - rad);
        bottomAnchorY = cy + rad;
      } else {
        const bx = Math.max(1, rx1 - pad);
        const by = Math.max(1, ry1 - pad);
        const bw = Math.min(W - bx - 1, cw + pad * 2);
        const bh = Math.min(H - by - 1, ch + pad * 2);
        g.appendChild(svgEl('rect', { class: 'diff-region-halo', x: bx, y: by, width: bw, height: bh, rx: Math.round(4 * dprScale) }));
        g.appendChild(svgEl('rect', { class: 'diff-region-stroke', x: bx, y: by, width: bw, height: bh, rx: Math.round(4 * dprScale) }));
        anchorX = bx;
        anchorY = by;
      }

      const labelText = (r.kind === 'inserted' || r.kind === 'added' ? '+#' : r.kind === 'removed' ? '−#' : '#') + r.id;
      const badgeW = Math.max(Math.round(24 * dprScale), Math.round((labelText.length * 7 + 10) * dprScale));
      // Place badge outside top-left; flip below circle/box near edges and nudge if overlapping another badge
      let bx = Math.max(2, Math.min(W - badgeW - 2, anchorX));
      let by = anchorY - badgeH - Math.round(3 * dprScale);
      if (by < 2) {
        by = Math.min(H - badgeH - 2, bottomAnchorY + Math.round(3 * dprScale));
      }
      let box = { x: bx, y: by, w: badgeW, h: badgeH };
      for (let tries = 0; tries < 6; tries += 1) {
        if (!placedBadges.some((pb) => overlaps(box, pb))) break;
        bx = Math.min(W - badgeW - 2, bx + badgeW + Math.round(4 * dprScale));
        if (bx + badgeW >= W - 2) {
          bx = Math.max(2, anchorX);
          by = Math.min(H - badgeH - 2, by + badgeH + Math.round(3 * dprScale));
        }
        box = { x: bx, y: by, w: badgeW, h: badgeH };
      }
      placedBadges.push(box);

      g.appendChild(svgEl('rect', {
        class: 'diff-badge-rect' + (isInsertOrRemoved ? ' kind-insert' : ''),
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: Math.round(4 * dprScale),
        'stroke-width': Math.max(1.5, 1.5 * dprScale),
      }));
      const txt = svgEl('text', {
        class: 'diff-badge-text',
        x: box.x + box.w / 2,
        y: box.y + box.h * 0.72,
        'text-anchor': 'middle',
        'font-size': String(badgeFont),
      });
      txt.textContent = labelText;
      g.appendChild(txt);
      svg.appendChild(g);
    }

    return svg;
  };

  // Zoom modal with full Before/After/Diff parity, 1x-8x scale, SVG diff overlays & Tab focus trap
  const zoomModal = document.getElementById('zoom-modal');
  const zoomDialog = document.getElementById('zoom-dialog-content');
  const zoomImg = document.getElementById('zoom-img');
  const zoomTitle = document.getElementById('zoom-title');
  const zoomToolbar = document.getElementById('zoom-toolbar');
  const zoomRegions = document.getElementById('zoom-regions');
  const zoomStage = document.getElementById('zoom-stage');
  const zoomCanvas = document.getElementById('zoom-canvas');
  let zoomState = null;

  const getZoomDims = (cap, slot) => {
    if (!cap) return null;
    if (slot === 'base') return cap.baseDims || cap.diffDims || cap.headDims;
    if (slot === 'diff') return cap.diffDims || cap.headDims || cap.baseDims;
    return cap.headDims || cap.diffDims || cap.baseDims;
  };

  const getZoomSrc = (cap, slot) => {
    if (!cap) return null;
    if (slot === 'base') return cap.base;
    if (slot === 'diff') return cap.diff;
    return cap.head;
  };

  const centerZoomOnRegion = (regionId) => {
    if (!zoomState || !regionId) return;
    const cap = zoomState.capture;
    const r = (cap.diffRegions || []).find((x) => x.id === regionId);
    const dims = getZoomDims(cap, zoomState.slot);
    if (!r || !dims || !dims.width || !dims.height) return;
    const imgRect = zoomImg.getBoundingClientRect();
    const stageRect = zoomStage.getBoundingClientRect();
    if (!imgRect.width || !imgRect.height) return;
    const scaleX = imgRect.width / dims.width;
    const scaleY = imgRect.height / dims.height;
    const regionY =
      zoomState.slot === 'base' && r.kind === 'inserted' && typeof r.baseSeamY === 'number'
        ? r.baseSeamY
        : zoomState.slot === 'head' && r.kind === 'removed' && typeof r.headSeamY === 'number'
          ? r.headSeamY
          : zoomState.slot === 'head' && typeof r.headY === 'number'
            ? r.headY
            : r.y;
    const regionH = (r.kind === 'inserted' && zoomState.slot === 'base') || (r.kind === 'removed' && zoomState.slot === 'head') ? 4 : r.h;
    const imgOffsetLeft = imgRect.left - stageRect.left + zoomStage.scrollLeft;
    const imgOffsetTop = imgRect.top - stageRect.top + zoomStage.scrollTop;
    const cx = imgOffsetLeft + (r.x + r.w / 2) * scaleX;
    const renderedH = regionH * scaleY;
    const targetTop =
      renderedH > zoomStage.clientHeight * 0.7
        ? Math.max(0, imgOffsetTop + regionY * scaleY - 24)
        : Math.max(0, imgOffsetTop + (regionY + regionH / 2) * scaleY - zoomStage.clientHeight / 2);
    zoomStage.scrollTo({
      left: Math.max(0, cx - zoomStage.clientWidth / 2),
      top: targetTop,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  };

  let prevBodyOverflow = '';

  const renderZoomContents = (preserveScroll) => {
    if (!zoomState) return;
    const { scenario, capture, slot, scale } = zoomState;
    const prevLeft = preserveScroll ? zoomStage.scrollLeft : 0;
    const prevTop = preserveScroll ? zoomStage.scrollTop : 0;
    const hadFocusInControls =
      zoomToolbar.contains(document.activeElement) || zoomRegions.contains(document.activeElement);
    const prevZoomFocusKey =
      hadFocusInControls && document.activeElement && document.activeElement.getAttribute
        ? document.activeElement.getAttribute('data-zoom-focus-key')
        : null;
    const src = getZoomSrc(capture, slot);
    const dims = getZoomDims(capture, slot);
    const slotLabel = slot === 'base' ? beforeFrameTitle() : slot === 'diff' ? 'Diff' : afterFrameTitle();
    zoomTitle.textContent = scenario.title + ' · ' + capture.label + ' · ' + slotLabel;

    // Toolbar: Before / After / Diff + Highlight diffs + Hold to peek + Fit / 1x / 2x / 4x / 8x
    zoomToolbar.replaceChildren();
    const slotGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Comparison image' });
    const addSlotBtn = (k, lbl, available) => {
      if (!available) return;
      slotGroup.appendChild(el('button', {
        type: 'button',
        className: slot === k ? 'active' : '',
        'aria-pressed': String(slot === k),
        'data-zoom-focus-key': 'slot-' + k,
        text: lbl,
        onclick: () => {
          zoomState.slot = k;
          renderZoomContents(true);
        },
      }));
    };
    addSlotBtn('base', 'Before (B)', Boolean(capture.base));
    addSlotBtn('head', MANIFEST.mode === 'gallery' ? 'Capture' : 'After (A)', Boolean(capture.head));
    addSlotBtn('diff', 'Pixel Diff (D)', Boolean(capture.diff));
    if (slotGroup.childNodes.length > 1) zoomToolbar.appendChild(slotGroup);

    if (capture.diffRegions && capture.diffRegions.length > 0 && slot !== 'diff') {
      zoomToolbar.appendChild(el('button', {
        type: 'button',
        className: 'btn' + (showOverlays ? ' active' : ''),
        'data-overlay-toggle': '1',
        'data-zoom-focus-key': 'overlay-toggle',
        'aria-pressed': String(showOverlays),
        text: 'Highlight diffs (H)',
        onclick: toggleOverlaysInPlace,
      }));
      zoomToolbar.appendChild(el('button', {
        type: 'button',
        className: 'btn ghost',
        'data-zoom-focus-key': 'overlay-peek',
        title: 'Hold button or press & hold V to temporarily hide highlights',
        style: 'user-select:none;touch-action:none;',
        text: 'Hold to peek (V)',
        onpointerdown: () => setPeekClean(true),
        onpointerup: () => setPeekClean(false),
        onpointerleave: () => setPeekClean(false),
        onpointercancel: () => setPeekClean(false),
        onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); setPeekClean(true); } },
        onkeyup: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPeekClean(false); } },
        onblur: () => setPeekClean(false),
      }));
    }

    const scaleGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Zoom scale' });
    for (const sc of ['fit', 1, 2, 4, 8]) {
      const lbl = sc === 'fit' ? 'Fit' : sc + '×';
      scaleGroup.appendChild(el('button', {
        type: 'button',
        className: scale === sc ? 'active' : '',
        'aria-pressed': String(scale === sc),
        'data-zoom-focus-key': 'scale-' + sc,
        text: lbl,
        onclick: () => {
          zoomState.scale = sc;
          renderZoomContents(false);
          if (activeRegionByScenario[scenario.id]) {
            window.requestAnimationFrame(() => centerZoomOnRegion(activeRegionByScenario[scenario.id]));
          }
        },
      }));
    }
    zoomToolbar.appendChild(scaleGroup);

    // Region chips + layout shift + omitted count inside Zoom modal
    zoomRegions.replaceChildren();
    if (capture.layoutShift && capture.layoutShift.detected && capture.layoutShift.summary) {
      zoomRegions.appendChild(el('span', {
        className: 'shift-banner in-spotlight',
        text: '↕ ' + capture.layoutShift.summary,
      }));
    }
    if (capture.diffRegions && capture.diffRegions.length > 0) {
      const totalR = capture.diffRegions.length;
      for (const r of capture.diffRegions) {
        const isAct = activeRegionByScenario[scenario.id] === r.id;
        const isIns = r.kind === 'inserted' || r.kind === 'added' || r.kind === 'removed';
        const badgeLbl = (r.kind === 'inserted' || r.kind === 'added' ? '+#' : r.kind === 'removed' ? '−#' : '#') + r.id;
        const metaLbl =
          r.kind === 'inserted'
            ? '+' + (r.bandHeight || r.h) + ' px inserted'
            : r.kind === 'removed'
              ? '−' + (r.bandHeight || r.h) + ' px removed'
              : r.kind === 'added'
                ? '+' + r.h + ' px height'
                : Number(r.pixels || 0).toLocaleString('en-US') + ' px' + (r.isLikelyAntialias ? ' ≈ tiny' : '');
        const ariaLabel =
          'Region ' + r.id + ' of ' + totalR + ', ' + metaLbl +
          (r.isLikelyAntialias ? ', tiny change' : '');
        zoomRegions.appendChild(el('button', {
          type: 'button',
          className: 'region-chip' + (isAct ? ' active' : ''),
          'data-scenario-id': scenario.id,
          'data-region-id': String(r.id),
          'data-zoom-focus-key': 'region-' + r.id,
          'aria-pressed': String(isAct),
          'aria-label': ariaLabel,
          onclick: () => {
            const wasFit = zoomState.scale === 'fit';
            let needsRerender = false;
            if ((r.kind === 'added' || r.kind === 'inserted') && capture.head && zoomState.slot !== 'head') {
              zoomState.slot = 'head';
              needsRerender = true;
            } else if (r.kind === 'removed' && capture.base && zoomState.slot !== 'base') {
              zoomState.slot = 'base';
              needsRerender = true;
            }
            if (wasFit) {
              zoomState.scale = 2;
              needsRerender = true;
            }
            if (needsRerender) {
              activeRegionByScenario[scenario.id] = r.id;
              syncRegionHighlightInDom(scenario.id);
              renderZoomContents(false);
              window.requestAnimationFrame(() => centerZoomOnRegion(r.id));
            } else {
              selectRegionInPlace(scenario.id, r.id, zoomStage);
            }
          },
        }, [
          el('span', { className: 'region-chip-badge' + (isIns ? ' kind-insert' : ''), text: badgeLbl }),
          el('span', { text: metaLbl }),
        ]));
      }
      if (capture.omittedRegionCount && capture.omittedRegionCount > 0) {
        zoomRegions.appendChild(el('span', { className: 'region-omitted', text: '+' + capture.omittedRegionCount + ' more' }));
      }
    }

    // Image + SVG overlay inside zoomCanvas
    if (isSafeImgSrc(src)) {
      zoomImg.src = src;
    } else {
      zoomImg.removeAttribute('src');
    }
    zoomImg.alt = scenario.title + ' (' + slotLabel + ')';
    const naturalW = (dims && dims.width) || 393;
    const naturalH = (dims && dims.height) || 852;
    zoomImg.setAttribute('width', String(naturalW));
    zoomImg.setAttribute('height', String(naturalH));

    if (scale === 'fit') {
      // Reset prior inline width before measuring fixed-height zoomStage (avoids shrink ratchet on flips)
      zoomImg.style.width = '';
      zoomImg.style.height = 'auto';
      const availW = zoomStage.clientWidth > 40 ? zoomStage.clientWidth - 32 : 0;
      const availH = zoomStage.clientHeight > 40 ? zoomStage.clientHeight - 32 : 0;
      if (availW > 0 && availH > 0) {
        const fitScale = Math.min(1, availW / naturalW, availH / naturalH);
        const fittedW = Math.max(120, Math.round(naturalW * fitScale));
        zoomImg.style.maxWidth = 'none';
        zoomImg.style.width = fittedW + 'px';
        zoomImg.style.height = 'auto';
      } else {
        zoomImg.style.maxWidth = 'min(90vw, 480px)';
      }
    } else {
      // Base CSS display width is 393px (1x = 1:1 CSS phone width, 2x = 786px, etc.)
      const cssW = Math.round(393 * scale);
      zoomImg.style.maxWidth = 'none';
      zoomImg.style.width = cssW + 'px';
      zoomImg.style.height = 'auto';
    }
    zoomCanvas.classList.toggle('pixelated', typeof scale === 'number' && scale >= 2);

    for (const oldSvg of zoomCanvas.querySelectorAll('.diff-overlay-svg')) oldSvg.remove();
    if (slot !== 'diff') {
      const overlaySvg = buildDiffOverlaySvg(scenario.id, capture, slot);
      if (overlaySvg) zoomCanvas.appendChild(overlaySvg);
    }

    if (preserveScroll) {
      zoomStage.scrollLeft = prevLeft;
      zoomStage.scrollTop = prevTop;
    }

    if (hadFocusInControls) {
      const restored = prevZoomFocusKey
        ? zoomDialog.querySelector('[data-zoom-focus-key="' + escSel(prevZoomFocusKey) + '"]')
        : null;
      if (restored && typeof restored.focus === 'function') restored.focus();
      else document.getElementById('zoom-close').focus();
    }
  };

  const openZoom = ({ scenario, captureKind, slot, regionId, triggerEl }) => {
    const caps = getScenarioCaptures(scenario);
    const capture = caps.find((c) => c.kind === captureKind) || getActiveCapture(scenario);
    const resolvedSlot =
      slot === 'base' && capture.base
        ? 'base'
        : slot === 'diff' && capture.diff
          ? 'diff'
          : capture.head
            ? 'head'
            : capture.base
              ? 'base'
              : 'diff';
    const activeReg = regionId || activeRegionByScenario[scenario.id] || null;
    if (activeReg) activeRegionByScenario[scenario.id] = activeReg;

    lastZoomTrigger = triggerEl || document.activeElement;
    prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    zoomState = {
      scenario,
      capture,
      slot: resolvedSlot,
      scale: activeReg ? 2 : 'fit',
    };
    zoomModal.classList.add('open');
    renderZoomContents(false);
    // Focus the pannable stage on open so Space flips Before/After and Arrow/PageDown keys scroll immediately
    zoomStage.focus();
    if (activeReg) {
      window.requestAnimationFrame(() => centerZoomOnRegion(activeReg));
    }
  };

  const closeZoom = () => {
    setPeekClean(false);
    zoomModal.classList.remove('open');
    document.body.style.overflow = prevBodyOverflow;
    zoomState = null;
    if (lastZoomTrigger && typeof lastZoomTrigger.focus === 'function') {
      lastZoomTrigger.focus();
    }
  };

  document.getElementById('zoom-close').addEventListener('click', closeZoom);
  // Close only on backdrop click — never when clicking the zoomed image itself
  zoomModal.addEventListener('click', (e) => {
    if (e.target === zoomModal) closeZoom();
  });

  // Keyboard focus trap inside Zoom modal + modifier-safe shortcuts
  document.addEventListener('keydown', (e) => {
    if (zoomModal.classList.contains('open')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeZoom();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(
          zoomDialog.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        );
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (!zoomDialog.contains(document.activeElement)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!shortcutsEnabled || !zoomState) return;
      const cap = zoomState.capture;
      if (e.key === 'b' || e.key === 'B') {
        if (cap.base) { e.preventDefault(); zoomState.slot = 'base'; renderZoomContents(true); }
      } else if (e.key === 'a' || e.key === 'A') {
        if (cap.head) { e.preventDefault(); zoomState.slot = 'head'; renderZoomContents(true); }
      } else if (e.key === 'd' || e.key === 'D') {
        if (cap.diff) { e.preventDefault(); zoomState.slot = 'diff'; renderZoomContents(true); }
      } else if (e.key === ' ') {
        const isInteractiveTarget =
          e.target && e.target.closest && e.target.closest('button, [role="button"], input, textarea, select');
        if (!isInteractiveTarget && cap.base && cap.head) {
          e.preventDefault();
          zoomState.slot = zoomState.slot === 'base' ? 'head' : 'base';
          renderZoomContents(true);
        }
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        toggleOverlaysInPlace();
      } else if ((e.key === 'v' || e.key === 'V') && !e.repeat) {
        setPeekClean(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (moreMenu.classList.contains('open')) { closeMoreMenu(); moreBtn.focus(); return; }
    }

    // Never hijack Ctrl+C / Cmd+C / Ctrl+F / Alt+... browser shortcuts!
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (activeScope === 'smart:coverage') return;

    if (shortcutsEnabled && (e.key === 'h' || e.key === 'H')) {
      toggleOverlaysInPlace();
      return;
    }
    if (shortcutsEnabled && (e.key === 'v' || e.key === 'V') && !e.repeat) {
      setPeekClean(true);
      return;
    }

    if (viewMode !== 'focus' || !focusedId) return;
    const list = getVisibleScenarios();
    const idx = list.findIndex((s) => s.id === focusedId);
    if (idx < 0) return;
    const focusScenario = list[idx];
    const focusCap = getActiveCapture(focusScenario);
    if (e.key === 'ArrowRight' && idx < list.length - 1) {
      focusedId = list[idx + 1].id;
      renderWorkspace();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      focusedId = list[idx - 1].id;
      renderWorkspace();
    } else if (shortcutsEnabled && (e.key === 'o' || e.key === 'O')) {
      setVerdict(focusedId, 'ok');
    } else if (shortcutsEnabled && (e.key === 'f' || e.key === 'F')) {
      setVerdict(focusedId, 'flag');
    } else if (shortcutsEnabled && (e.key === 'c' || e.key === 'C')) {
      setVerdict(focusedId, 'i18n');
    } else if (shortcutsEnabled && (e.key === 'b' || e.key === 'B') && focusCap.base) {
      e.preventDefault();
      focusCompareMode = 'before';
      renderWorkspace();
    } else if (shortcutsEnabled && (e.key === 'a' || e.key === 'A') && focusCap.head) {
      e.preventDefault();
      focusCompareMode = 'after';
      renderWorkspace();
    } else if (shortcutsEnabled && (e.key === 'd' || e.key === 'D') && focusCap.diff) {
      e.preventDefault();
      focusCompareMode = 'diff';
      renderWorkspace();
    } else if (shortcutsEnabled && (e.key === 's' || e.key === 'S') && CAN_COMPARE && focusCap.base && focusCap.head) {
      e.preventDefault();
      focusCompareMode = 'sbs';
      renderWorkspace();
    } else if (shortcutsEnabled && e.key === ' ' && focusCap.base && focusCap.head) {
      const isInteractiveTarget =
        e.target && e.target.closest && e.target.closest('button, [role="button"], input, textarea, select, a, summary');
      if (!isInteractiveTarget) {
        e.preventDefault();
        focusCompareMode = focusCompareMode === 'before' ? 'after' : 'before';
        renderWorkspace();
      }
    } else if (shortcutsEnabled && (e.key === 'z' || e.key === 'Z')) {
      if (focusCap.head || focusCap.base || focusCap.diff) {
        e.preventDefault();
        const slot = focusCompareMode === 'before' && focusCap.base ? 'base' : focusCompareMode === 'diff' && focusCap.diff ? 'diff' : focusCap.head ? 'head' : 'base';
        openZoom({ scenario: focusScenario, captureKind: focusCap.kind, slot, regionId: activeRegionByScenario[focusScenario.id] || null, triggerEl: document.activeElement });
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'v' || e.key === 'V') setPeekClean(false);
  });
  window.addEventListener('blur', () => setPeekClean(false));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPeekClean(false);
  });

  const getScopeScenarios = () => {
    if (activeScope === 'smart:flagged') {
      return MANIFEST.scenarios.filter((s) => isFlagged(s.id) || hasActiveFeedbackNote(s.id));
    }
    if (activeScope === 'smart:new') {
      return MANIFEST.scenarios.filter((s) => Boolean(s.isNew));
    }
    if (activeScope === 'smart:issues') {
      return MANIFEST.scenarios.filter((s) => hasRealIssue(s));
    }
    if (activeScope.startsWith('flow:')) {
      const fId = Number(activeScope.slice(5));
      return MANIFEST.scenarios.filter((s) => s.flow === fId);
    }
    return MANIFEST.scenarios;
  };

  const getVisibleScenarios = () => {
    const base = getScopeScenarios();
    const q = searchQuery.trim().toLowerCase();
    return base.filter((s) => {
      if (localFilter === 'unreviewed' && getStatus(s.id) !== 'unreviewed') return false;
      if (localFilter === 'new' && !s.isNew) return false;
      if (localFilter === 'flagged' && !isFlagged(s.id)) return false;
      if (localFilter === 'issues' && !hasRealIssue(s)) return false;
      if (q) {
        const hay = (s.id + ' ' + s.title + ' ' + (s.summary || '') + ' ' + s.flowTitle + ' ' + s.componentFile).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  };

  const updateMetaAndRail = () => {
    const flaggedCount = buildFeedbackItems().length;
    const newCount = MANIFEST.scenarios.filter((s) => Boolean(s.isNew)).length;
    const issuesCount = MANIFEST.scenarios.filter(hasRealIssue).length;
    const reviewedCount = MANIFEST.scenarios.filter((s) => getStatus(s.id) !== 'unreviewed').length;
    const total = MANIFEST.scenarios.length;

    const compareMeta =
      MANIFEST.mode === 'diff' && MANIFEST.baseDisplayLabel && MANIFEST.headDisplayLabel
        ? 'Before: ' + MANIFEST.baseDisplayLabel + ' → After: ' + MANIFEST.headDisplayLabel
        : MANIFEST.mode === 'self-test'
          ? 'Self-test (' + (MANIFEST.headDisplayLabel || MANIFEST.headSha || 'current') + ')'
          : 'Gallery (' + (MANIFEST.headDisplayLabel || MANIFEST.headSha || 'current') + ')';
    document.getElementById('brand-meta').textContent =
      MANIFEST.viewport + ' · ' + MANIFEST.theme + ' · ' + total + ' screens · ' + compareMeta;
    document.getElementById('btn-copy-md').textContent = 'Copy Feedback (' + flaggedCount + ')';
    const staleCount = Object.keys(flags).filter((id) => isStaleVerdict(id)).length;
    const clearStaleBtn = document.getElementById('btn-clear-stale');
    if (clearStaleBtn) {
      clearStaleBtn.style.display = staleCount > 0 ? '' : 'none';
      clearStaleBtn.textContent = 'Clear stale verdicts (' + staleCount + ')';
    }
    document.getElementById('progress-text').textContent = reviewedCount + ' / ' + total;
    document.getElementById('progress-fill').style.width =
      (total > 0 ? Math.round((reviewedCount / total) * 100) : 0) + '%';

    const railSmart = document.getElementById('rail-smart');
    railSmart.replaceChildren();
    const addSmart = (key, label, count, pillClass) => {
      railSmart.appendChild(
        el('button', {
          type: 'button',
          className: 'rail-item' + (activeScope === key ? ' active' : ''),
          'aria-current': activeScope === key ? 'page' : false,
          onclick: () => {
            setActiveScope(key);
          },
        }, [
          el('span', { className: 'rail-title', text: label }),
          el('span', { className: 'rail-badges' }, [
            el('span', { className: 'count-pill' + (count > 0 && pillClass ? ' ' + pillClass : ''), text: String(count) }),
          ]),
        ]),
      );
    };
    addSmart('smart:flagged', '⚑ Flagged', flaggedCount, 'flag');
    addSmart('smart:new', '✦ New', newCount, 'info');
    addSmart('smart:issues', '≠ Changed / Warnings', issuesCount, 'warn');
    const searchInputEl = document.getElementById('search-input');
    if (searchInputEl) {
      if (activeScope === 'smart:coverage') {
        searchInputEl.placeholder = 'Search files...';
        searchInputEl.setAttribute('aria-label', 'Search coverage files');
      } else {
        searchInputEl.placeholder = 'Search screen...';
        searchInputEl.setAttribute('aria-label', 'Search screens');
      }
    }

    const deltaHasUsableAfter =
      MANIFEST.coverageDelta && MANIFEST.coverageDelta.status !== 'unavailable';
    const covHeadline =
      (deltaHasUsableAfter && MANIFEST.coverageDelta.headline && MANIFEST.coverageDelta.headline.after) ||
      (MANIFEST.coverage && MANIFEST.coverage.headline) ||
      null;
    const covBeforeHeadline =
      MANIFEST.coverageDelta && MANIFEST.coverageDelta.status === 'ok' && MANIFEST.coverageDelta.headline
        ? MANIFEST.coverageDelta.headline.before
        : null;
    const covBaseLabel = covHeadline
      ? covHeadline.featureVisible + '/' + covHeadline.featureTotal
      : '—';
    const covFeatDiff =
      covHeadline && covBeforeHeadline
        ? covHeadline.featureVisible - covBeforeHeadline.featureVisible
        : 0;
    const covTotalDiff =
      covHeadline && covBeforeHeadline
        ? covHeadline.featureTotal - covBeforeHeadline.featureTotal
        : 0;
    const covRailChildren = [el('span', { text: covBaseLabel })];
    let covMobileText = covBaseLabel;
    if (covFeatDiff > 0) {
      covRailChildren.push(
        el('span', { className: 'cov-rail-pos' }, [
          el('span', { 'aria-hidden': 'true', text: '▲+' + covFeatDiff }),
          el('span', { className: 'sr-only', text: ' up ' + covFeatDiff }),
        ]),
      );
      covMobileText = covBaseLabel + ' ▲ +' + covFeatDiff;
    } else if (covFeatDiff < 0) {
      covRailChildren.push(
        el('span', { className: 'cov-rail-neg' }, [
          el('span', { 'aria-hidden': 'true', text: '▼\u2212' + Math.abs(covFeatDiff) }),
          el('span', { className: 'sr-only', text: ' down ' + Math.abs(covFeatDiff) }),
        ]),
      );
      covMobileText = covBaseLabel + ' ▼ \u2212' + Math.abs(covFeatDiff);
    } else if (covTotalDiff !== 0) {
      const totStr = (covTotalDiff > 0 ? '+' : '\u2212') + Math.abs(covTotalDiff) + ' tot';
      covRailChildren.push(
        el('span', { className: 'cov-d-neutral' }, [
          el('span', { 'aria-hidden': 'true', text: totStr }),
          el('span', {
            className: 'sr-only',
            text: (covTotalDiff > 0 ? ' total up ' : ' total down ') + Math.abs(covTotalDiff),
          }),
        ]),
      );
      covMobileText = covBaseLabel + ' (' + totStr + ')';
    }
    railSmart.appendChild(
      el('button', {
        type: 'button',
        className: 'rail-item' + (activeScope === 'smart:coverage' ? ' active' : ''),
        'aria-current': activeScope === 'smart:coverage' ? 'page' : false,
        onclick: () => {
          setActiveScope('smart:coverage');
        },
      }, [
        el('span', { className: 'rail-title', text: '◎ Coverage' }),
        el('span', { className: 'rail-badges' }, [
          el('span', { className: 'count-pill cov-rail-pill', style: 'position:relative;' }, covRailChildren),
        ]),
      ]),
    );

    const railFlows = document.getElementById('rail-flows');
    railFlows.replaceChildren();
    const mobileSel = document.getElementById('mobile-flow-select');
    mobileSel.replaceChildren();
    mobileSel.appendChild(el('option', { value: 'smart:flagged', text: '⚑ Flagged (' + flaggedCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:new', text: '✦ New (' + newCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:issues', text: '≠ Changed / Warnings (' + issuesCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:coverage', text: '◎ Coverage (' + covMobileText + ')' }));

    for (const fId of orderedFlowIds) {
      const fMeta = flowMap.get(fId);
      const title = fMeta ? fMeta.title : 'Flow ' + fId;
      const items = MANIFEST.scenarios.filter((s) => s.flow === fId);
      const done = items.filter((s) => getStatus(s.id) !== 'unreviewed').length;
      const flg = items.filter((s) => isFlagged(s.id)).length;
      const changedInFlow = items.filter(hasRealIssue).length;
      const newInFlow = items.filter((s) => Boolean(s.isNew)).length;
      const key = 'flow:' + fId;
      railFlows.appendChild(
        el('button', {
          type: 'button',
          className: 'rail-item' + (activeScope === key ? ' active' : ''),
          'aria-current': activeScope === key ? 'page' : false,
          onclick: () => {
            setActiveScope(key);
          },
        }, [
          el('span', { className: 'rail-title', text: fId + '. ' + title }),
          el('span', { className: 'rail-badges' }, [
            changedInFlow > 0 ? el('span', { className: 'count-pill warn', text: '≠ ' + changedInFlow }) : null,
            newInFlow > 0 ? el('span', { className: 'count-pill info', text: '+' + newInFlow }) : null,
            flg > 0 ? el('span', { className: 'count-pill flag', text: '⚑ ' + flg }) : null,
            el('span', { className: 'count-pill', text: done + '/' + items.length }),
          ]),
        ]),
      );
      mobileSel.appendChild(el('option', {
        value: key,
        text: fId + '. ' + title + ' (' + done + '/' + items.length + (changedInFlow > 0 ? ' · ≠ ' + changedInFlow : '') + (newInFlow > 0 ? ' · +' + newInFlow + ' new' : '') + ')',
      }));
    }
    mobileSel.value = activeScope;
  };

  // Status badge styling helper shared by cards, inspector & SVG nodes
  const statusCue = (id) => {
    const st = getStatus(id);
    if (st === 'ok') return { symbol: '✓', label: 'OK', bg: '#dcfce7', fg: '#14532d', stroke: '#15803d' };
    if (st === 'flag') return { symbol: '⚑', label: 'Flagged', bg: '#ffe4e6', fg: '#be123c', stroke: '#be123c' };
    if (st === 'i18n') return { symbol: '✎', label: 'Copy', bg: '#e0f2fe', fg: '#0369a1', stroke: '#0284c7' };
    return { symbol: '○', label: 'Unreviewed', bg: '#e2e8f0', fg: '#334155', stroke: '#64748b' };
  };

  const updateSvgNodeStatus = (id) => {
    const node = document.querySelector('g.svg-node[data-node-id="' + escSel(id) + '"]');
    if (!node) return;
    const cue = statusCue(id);
    const badgeBg = node.querySelector('.node-status-bg');
    const badgeTxt = node.querySelector('.node-status-txt');
    if (badgeBg) badgeBg.setAttribute('fill', cue.bg);
    if (badgeTxt) {
      badgeTxt.setAttribute('fill', cue.fg);
      badgeTxt.textContent = cue.symbol;
    }
  };

  const buildFlowMapSvg = (flowId, flowScenarios) => {
    const fMeta = flowMap.get(flowId);
    const ids = new Set(flowScenarios.map((s) => s.id));
    const hasEdges = flowScenarios.some((s) => (s.next || []).some((e) => ids.has(e.to)));

    // Build effective adjacency list (fallback to sequential order if no edges declared)
    const adj = new Map();
    const inDeg = new Map();
    for (const s of flowScenarios) { adj.set(s.id, []); inDeg.set(s.id, 0); }
    if (hasEdges) {
      for (const s of flowScenarios) {
        for (const e of s.next || []) {
          if (ids.has(e.to) && e.to !== s.id) {
            adj.get(s.id).push(e);
            inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
          }
        }
      }
    } else {
      for (let i = 0; i < flowScenarios.length - 1; i += 1) {
        const cur = flowScenarios[i];
        const nxt = flowScenarios[i + 1];
        adj.get(cur.id).push({ to: nxt.id, label: '', kind: 'primary' });
        inDeg.set(nxt.id, 1);
      }
    }

    // Cycle-safe longest-path column assignment
    const col = new Map();
    const roots = flowScenarios.filter((s) => (inDeg.get(s.id) || 0) === 0).map((s) => s.id);
    if (roots.length === 0 && flowScenarios.length > 0) roots.push(flowScenarios[0].id);
    const useEntry = Boolean(fMeta && fMeta.entryLabel && roots.length > 0);

    for (const s of flowScenarios) col.set(s.id, useEntry ? 1 : 0);
    const queue = roots.map((r) => ({ id: r, depth: useEntry ? 1 : 0 }));
    let guard = 0;
    while (queue.length > 0 && guard < 200) {
      guard += 1;
      const cur = queue.shift();
      for (const edge of adj.get(cur.id) || []) {
        const nextDepth = cur.depth + 1;
        if (nextDepth > (col.get(edge.to) || 0) && nextDepth <= flowScenarios.length + 1) {
          col.set(edge.to, nextDepth);
          queue.push({ id: edge.to, depth: nextDepth });
        }
      }
    }

    // Group into columns keeping flow order
    const cols = new Map();
    for (const s of flowScenarios) {
      const c = col.get(s.id) || 0;
      if (!cols.has(c)) cols.set(c, []);
      cols.get(c).push(s.id);
    }

    const NODE_W = 166;
    const NODE_H = 54;
    const COL_GAP = 132;
    const ROW_GAP = 22;
    const PAD_X = 18;
    const PAD_Y = 18;
    const ENTRY_W = 132;
    const maxCol = Math.max(0, ...Array.from(cols.keys()));
    const maxRows = Math.max(1, ...Array.from(cols.values()).map((a) => a.length));

    const contentH = maxRows * NODE_H + (maxRows - 1) * ROW_GAP;
    const svgH = Math.max(108, contentH + PAD_Y * 2);
    const colX = (c) => {
      if (!useEntry) return PAD_X + c * (NODE_W + COL_GAP);
      if (c === 0) return PAD_X;
      return PAD_X + ENTRY_W + 52 + (c - 1) * (NODE_W + COL_GAP);
    };
    const svgW = colX(maxCol) + NODE_W + PAD_X;

    const pos = new Map();
    for (const [c, list] of cols.entries()) {
      const totalH = list.length * NODE_H + (list.length - 1) * ROW_GAP;
      const startY = (svgH - totalH) / 2;
      list.forEach((id, r) => {
        pos.set(id, { x: colX(c), y: startY + r * (NODE_H + ROW_GAP), w: NODE_W, h: NODE_H });
      });
    }

    const svg = svgEl('svg', {
      viewBox: '0 0 ' + svgW + ' ' + svgH,
      width: Math.min(svgW, 1140),
      height: svgH,
      role: 'group',
      'aria-label': (fMeta ? fMeta.title : 'Flow ' + flowId) + ' interactive flowchart',
      style: 'display:block;max-width:100%;height:auto;',
    });

    // Arrowhead markers
    const defs = svgEl('defs');
    const addMarker = (id, fill) => {
      defs.appendChild(
        svgEl('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' }, [
          svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill }),
        ]),
      );
    };
    addMarker('arr-primary', '#15803d');
    addMarker('arr-branch', '#64748b');
    addMarker('arr-error', '#be123c');
    svg.appendChild(defs);

    const edgesLayer = svgEl('g');
    const labelsLayer = svgEl('g');
    svg.appendChild(edgesLayer);

    const placedLabelBoxes = [];
    const nodeBoxes = Array.from(pos.values()).map((b) => ({
      x1: b.x - 4,
      y1: b.y - 4,
      x2: b.x + b.w + 4,
      y2: b.y + b.h + 4,
    }));
    const boxesOverlap = (a, b) => !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
    const cubicPt = (p0, c1, c2, p3, t) => {
      const mt = 1 - t;
      return {
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * p3.y,
      };
    };

    const drawEdge = (fromPt, toPt, label, kind) => {
      const color = kind === 'error' ? '#be123c' : kind === 'primary' ? '#15803d' : '#64748b';
      const marker = kind === 'error' ? 'url(#arr-error)' : kind === 'primary' ? 'url(#arr-primary)' : 'url(#arr-branch)';
      const dx = Math.max(24, (toPt.x - fromPt.x) * 0.45);
      const c1 = { x: fromPt.x + dx, y: fromPt.y };
      const c2 = { x: toPt.x - dx, y: toPt.y };
      const p3 = { x: toPt.x - 2, y: toPt.y };
      const d = 'M ' + fromPt.x + ' ' + fromPt.y + ' C ' + c1.x + ' ' + c1.y + ', ' + c2.x + ' ' + c2.y + ', ' + p3.x + ' ' + p3.y;
      edgesLayer.appendChild(svgEl('path', {
        d,
        fill: 'none',
        stroke: color,
        'stroke-width': kind === 'primary' ? '2' : '1.6',
        'stroke-dasharray': kind === 'primary' ? '' : kind === 'error' ? '5 3' : '4 3',
        'marker-end': marker,
      }));
      if (label) {
        const displayLabel = label.length > 20 ? label.slice(0, 19) + '…' : label;
        const pillW = Math.min(124, Math.max(46, displayLabel.length * 5.8 + 12));
        const pillH = 17;
        const tCandidates = [0.5, 0.34, 0.66, 0.25, 0.75];
        const yOffsets = [0, -18, 18];
        let best = null;
        for (const dy of yOffsets) {
          for (const t of tCandidates) {
            const pt = cubicPt(fromPt, c1, c2, p3, t);
            const box = {
              x1: pt.x - pillW / 2 - 2,
              y1: pt.y + dy - pillH / 2 - 2,
              x2: pt.x + pillW / 2 + 2,
              y2: pt.y + dy + pillH / 2 + 2,
              cx: pt.x,
              cy: pt.y + dy,
            };
            const hit =
              placedLabelBoxes.some((b) => boxesOverlap(box, b)) ||
              nodeBoxes.some((b) => boxesOverlap(box, b));
            if (!hit) { best = box; break; }
            if (!best) best = box;
          }
          if (
            best &&
            !placedLabelBoxes.some((b) => boxesOverlap(best, b)) &&
            !nodeBoxes.some((b) => boxesOverlap(best, b))
          ) {
            break;
          }
        }
        placedLabelBoxes.push(best);
        labelsLayer.appendChild(svgEl('rect', {
          x: best.cx - pillW / 2,
          y: best.cy - pillH / 2,
          width: pillW,
          height: pillH,
          rx: 8,
          fill: '#ffffff',
          stroke: kind === 'error' ? '#fda4af' : '#cbd5e1',
          'stroke-width': '1',
        }));
        const txt = svgEl('text', {
          x: best.cx,
          y: best.cy + 3.5,
          'text-anchor': 'middle',
          'font-size': '9.5',
          'font-weight': '600',
          fill: kind === 'error' ? '#be123c' : '#334155',
        });
        txt.textContent = displayLabel;
        labelsLayer.appendChild(txt);
      }
    };

    // Draw entry pill -> roots
    if (useEntry) {
      const ex = PAD_X;
      const ey = (svgH - 36) / 2;
      for (const rId of roots) {
        const target = pos.get(rId);
        if (target) drawEdge({ x: ex + ENTRY_W, y: ey + 18 }, { x: target.x, y: target.y + target.h / 2 }, '', 'branch');
      }
      svg.appendChild(svgEl('rect', {
        x: ex, y: ey, width: ENTRY_W, height: 36, rx: 18,
        fill: '#f0fdf4', stroke: '#15803d', 'stroke-width': '1.6',
      }));
      const etxt = svgEl('text', {
        x: ex + ENTRY_W / 2, y: ey + 22, 'text-anchor': 'middle',
        'font-size': '11', 'font-weight': '700', fill: '#14532d',
      });
      etxt.textContent = fMeta.entryLabel;
      svg.appendChild(etxt);
    }

    // Draw scenario edges
    for (const s of flowScenarios) {
      const fromPos = pos.get(s.id);
      if (!fromPos) continue;
      for (const e of adj.get(s.id) || []) {
        const toPos = pos.get(e.to);
        if (!toPos) continue;
        drawEdge(
          { x: fromPos.x + fromPos.w, y: fromPos.y + fromPos.h / 2 },
          { x: toPos.x, y: toPos.y + toPos.h / 2 },
          e.label || '',
          e.kind || 'primary',
        );
      }
    }
    svg.appendChild(labelsLayer);

    // Draw scenario nodes with non-color shape cues (nodeKind) + live status badge
    for (const s of flowScenarios) {
      const p = pos.get(s.id);
      if (!p) continue;
      const cue = statusCue(s.id);
      const isFocused = viewMode === 'focus' && focusedId === s.id;
      const kind = s.nodeKind || 'screen';
      const fill = kind === 'error' ? '#fff1f2' : kind === 'state' ? '#f8fafc' : '#ffffff';
      const stroke = kind === 'error' ? '#be123c' : kind === 'modal' ? '#0369a1' : '#475569';
      const rx = kind === 'start' ? 20 : 10;

      const g = svgEl('g', {
        class: 'svg-node',
        'data-node-id': s.id,
        role: 'button',
        tabindex: '0',
        'aria-label': s.title + ' (' + cue.label + ')',
      });
      if (isFocused) {
        g.appendChild(svgEl('rect', {
          class: 'node-ring',
          x: p.x - 4, y: p.y - 4, width: p.w + 8, height: p.h + 8, rx: rx + 3,
          fill: 'none', stroke: '#0284c7', 'stroke-width': '2.5',
        }));
      }
      g.appendChild(svgEl('rect', {
        class: 'node-box',
        x: p.x, y: p.y, width: p.w, height: p.h, rx,
        fill, stroke, 'stroke-width': kind === 'modal' ? '2.2' : '1.5',
        'stroke-dasharray': kind === 'error' ? '5 3' : '',
      }));
      if (kind === 'modal') {
        g.appendChild(svgEl('rect', {
          x: p.x + 3.5, y: p.y + 3.5, width: p.w - 7, height: p.h - 7, rx: Math.max(4, rx - 3),
          fill: 'none', stroke: '#0284c7', 'stroke-width': '0.9', 'stroke-dasharray': '2 2',
        }));
      }

      // Live status badge circle (top-right inside node)
      g.appendChild(svgEl('circle', {
        class: 'node-status-bg',
        cx: p.x + p.w - 15, cy: p.y + 16, r: 9.5,
        fill: cue.bg,
      }));
      const stTxt = svgEl('text', {
        class: 'node-status-txt',
        x: p.x + p.w - 15, y: p.y + 20, 'text-anchor': 'middle',
        'font-size': '10.5', 'font-weight': '700', fill: cue.fg,
      });
      stTxt.textContent = cue.symbol;
      g.appendChild(stTxt);

      // Human short label
      const prefix = kind === 'error' ? '! ' : '';
      const rawLabel = prefix + (s.shortLabel || s.title);
      const lbl = svgEl('text', {
        x: p.x + 12, y: p.y + 24,
        'font-size': '11.5', 'font-weight': '700', fill: '#0f172a',
      });
      lbl.textContent = rawLabel.length > 21 ? rawLabel.slice(0, 20) + '…' : rawLabel;
      g.appendChild(lbl);

      // Subtle kind + ID line
      const sub = svgEl('text', {
        x: p.x + 12, y: p.y + 41,
        'font-size': '9.5', fill: '#475569',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      });
      sub.textContent = s.id + ' · ' + (kind === 'modal' ? 'sheet' : kind);
      g.appendChild(sub);

      const activate = () => {
        if (viewMode === 'focus') {
          focusedId = s.id;
          renderWorkspace();
          return;
        }
        const sel = 'article.card[data-scenario-id="' + escSel(s.id) + '"]';
        const card = document.querySelector(sel);
        if (card) {
          card.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'center' });
          card.classList.add('highlight');
          window.setTimeout(() => card.classList.remove('highlight'), 1400);
        } else {
          // If hidden by a local filter, switch filter to all first
          localFilter = 'all';
          renderWorkspace();
          const c2 = document.querySelector(sel);
          if (c2) {
            c2.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'center' });
            c2.classList.add('highlight');
            window.setTimeout(() => c2.classList.remove('highlight'), 1400);
          }
        }
      };
      g.addEventListener('click', activate);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
      });

      svg.appendChild(g);
    }

    return svg;
  };

  // In-place verdict update (avoids tearing down images/DOM unless filtered out)
  const setVerdict = (id, nextStatus) => {
    const prevVisible = getVisibleScenarios();
    const prevIdx = prevVisible.findIndex((x) => x.id === id);
    const cur = flags[id] || { tags: [], note: '' };
    const effective = getStatus(id);
    const finalStatus = effective === nextStatus ? 'unreviewed' : nextStatus;
    flags[id] = {
      ...cur,
      status: finalStatus,
      headSha: CURRENT_HEAD_SHA,
      headBuildId: CURRENT_HEAD_BUILD_ID,
    };
    if (finalStatus === 'flag' || finalStatus === 'i18n') noteOpenState[id] = true;
    saveFlags();
    updateMetaAndRail();
    updateSvgNodeStatus(id);

    // If active filter or smart view excludes the updated card, re-render workspace cleanly
    // without jumping keyboard focus to card #1's OK button (P1 A1 guardrail)
    if (activeScope === 'smart:flagged' || localFilter === 'unreviewed' || localFilter === 'flagged') {
      const nextVisible = getVisibleScenarios();
      const targetIdx = prevIdx >= 0 ? Math.min(prevIdx, Math.max(0, nextVisible.length - 1)) : 0;
      if (viewMode === 'focus') {
        if (!nextVisible.some((x) => x.id === focusedId) && nextVisible[targetIdx]) {
          focusedId = nextVisible[targetIdx].id;
        }
        renderWorkspace();
      } else {
        renderWorkspace();
        const nextScenario = nextVisible[targetIdx];
        if (nextScenario) {
          const nextCard = document.querySelector('article.card[data-scenario-id="' + escSel(nextScenario.id) + '"]');
          if (nextCard) {
            nextCard.setAttribute('tabindex', '-1');
            nextCard.focus({ preventScroll: true });
          }
        } else {
          const emptyEl = document.querySelector('#workspace .empty button') || document.querySelector('#workspace .empty');
          if (emptyEl) {
            if (!emptyEl.hasAttribute('tabindex') && emptyEl.tagName !== 'BUTTON') emptyEl.setAttribute('tabindex', '-1');
            emptyEl.focus({ preventScroll: true });
          }
        }
      }
      return;
    }

    if (viewMode === 'focus') {
      renderWorkspace();
      return;
    }

    const oldCard = document.querySelector('article.card[data-scenario-id="' + escSel(id) + '"]');
    const s = scenarioById.get(id);
    if (oldCard && s) {
      const focusKey =
        oldCard.contains(document.activeElement) && document.activeElement && document.activeElement.getAttribute
          ? document.activeElement.getAttribute('data-card-focus-key')
          : null;
      const idx = Number(oldCard.getAttribute('data-seq') || '1');
      const nextCard = buildGridCard(s, idx);
      oldCard.replaceWith(nextCard);
      if (focusKey) {
        const restored = nextCard.querySelector('[data-card-focus-key="' + escSel(focusKey) + '"]');
        if (restored && typeof restored.focus === 'function') restored.focus();
      }
    }
  };

  const buildChecksPills = (s) => {
    const pills = [];
    const checkPills = [];
    if (s.isNew) {
      pills.push(el('span', { className: 'pill info', text: '✦ New' }));
    }
    if (s.diffStatus === 'failed') {
      checkPills.push(el('span', { className: 'pill bad', text: '✕ After capture failed' }));
    } else if (s.diffStatus === 'base-failed') {
      checkPills.push(el('span', { className: 'pill bad', text: '! Before failed (no baseline)' }));
    } else if (s.diffStatus === 'new-no-baseline') {
      checkPills.push(el('span', { className: 'pill info', text: '✦ New (no baseline)' }));
    } else if (s.diffStatus === 'changed') {
      const cap = getActiveCapture(s);
      const px = (cap && cap.diffPixels) || s.diffPixels || 0;
      const diffTxt = px > 0 ? '≠ diff: ' + Number(px).toLocaleString('en-US') + ' px' : '≠ changed';
      checkPills.push(el('span', { className: 'pill info', text: diffTxt }));
    }
    if (s.metrics.overflowPx > 0 || s.metrics.maxRightOverflowPx > 1) {
      checkPills.push(el('span', { className: 'pill bad', text: '! overflow: ' + Math.max(s.metrics.overflowPx, s.metrics.maxRightOverflowPx) + 'px' }));
    }
    if (s.metrics.axeViolations > 0) {
      checkPills.push(el('span', { className: 'pill bad', text: '✕ a11y: ' + s.metrics.axeViolations }));
    }
    if (s.metrics.consoleErrors.length > 0) {
      checkPills.push(el('span', { className: 'pill bad', text: '✕ errors: ' + s.metrics.consoleErrors.length }));
    }
    if (s.metrics.undersizedTouchTargets > 0) {
      checkPills.push(el('span', { className: 'pill warn', text: '! touch<44: ' + s.metrics.undersizedTouchTargets }));
    }
    if (checkPills.length === 0) {
      const okLabel =
        s.diffStatus === 'same'
          ? MANIFEST.identicalBundle
            ? '✓ Identical bundle · checks passed'
            : '✓ Identical to Before · checks passed'
          : '✓ Checks passed';
      pills.push(el('span', { className: 'pill good', text: okLabel }));
    } else {
      pills.push(...checkPills);
    }
    if (s.tallImagePath) {
      pills.push(el('span', { className: 'pill info', text: 'Scrollable sheet' }));
    }
    return el('div', { className: 'pills' }, pills);
  };

  const buildTriageControls = (s, compact, hideVerdictRow) => {
    const st = getStatus(s.id);
    const staleLabel = getStaleVerdictLabel(s.id);
    const f = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
    const showDetails =
      st === 'flag' ||
      st === 'i18n' ||
      isFlagged(s.id) ||
      Boolean(noteOpenState[s.id]) ||
      Boolean((f.note || '').trim());

    const wrap = el('div', { className: 'triage' });
    if (staleLabel) {
      wrap.appendChild(el('div', { className: 'stale-verdict-banner', text: '↺ ' + staleLabel }));
    }
    const addNoteBtn = !showDetails
      ? el('button', {
          type: 'button',
          className: 'btn ghost',
          'aria-label': 'Add review note for ' + s.id + ' ' + s.title,
          'data-card-focus-key': 'add-note',
          text: '+ Note',
          onclick: () => {
            noteOpenState[s.id] = true;
            const oldCard = document.querySelector('article.card[data-scenario-id="' + escSel(s.id) + '"]');
            if (oldCard) {
              const idx = Number(oldCard.getAttribute('data-seq') || '1');
              oldCard.replaceWith(buildGridCard(s, idx));
              const nextInput = document.querySelector('article.card[data-scenario-id="' + escSel(s.id) + '"] textarea');
              if (nextInput) nextInput.focus();
            } else {
              renderWorkspace();
              const focusNote = document.querySelector('.inspector textarea');
              if (focusNote) focusNote.focus();
            }
          },
        })
      : null;

    if (!hideVerdictRow) {
      const row = el('div', { className: 'triage-row' }, [
        el('button', {
          type: 'button',
          className: 'btn' + (st === 'ok' ? ' ok-active' : ''),
          'aria-pressed': String(st === 'ok'),
          'aria-label': 'Mark ' + s.id + ' ' + s.title + ' as OK',
          'data-verdict-btn': 'ok',
          'data-card-focus-key': 'verdict-ok',
          ...(!compact ? { 'data-focus-key': 'focus-verdict-ok' } : {}),
          text: compact ? '✓ OK' : '✓ OK (O)',
          onclick: () => setVerdict(s.id, 'ok'),
        }),
        el('button', {
          type: 'button',
          className: 'btn' + (st === 'flag' ? ' flag-active' : ''),
          'aria-pressed': String(st === 'flag'),
          'aria-label': 'Flag ' + s.id + ' ' + s.title,
          'data-verdict-btn': 'flag',
          'data-card-focus-key': 'verdict-flag',
          ...(!compact ? { 'data-focus-key': 'focus-verdict-flag' } : {}),
          text: compact ? '⚑ Flag' : '⚑ Flag (F)',
          onclick: () => setVerdict(s.id, 'flag'),
        }),
        el('button', {
          type: 'button',
          className: 'btn' + (st === 'i18n' ? ' i18n-active' : ''),
          'aria-pressed': String(st === 'i18n'),
          'aria-label': 'Flag copy issue on ' + s.id + ' ' + s.title,
          'data-verdict-btn': 'i18n',
          'data-card-focus-key': 'verdict-copy',
          ...(!compact ? { 'data-focus-key': 'focus-verdict-copy' } : {}),
          text: compact ? '✎ Copy' : '✎ Copy (C)',
          onclick: () => setVerdict(s.id, 'i18n'),
        }),
        addNoteBtn,
      ]);
      wrap.appendChild(row);
    } else if (addNoteBtn) {
      wrap.appendChild(el('div', { className: 'triage-row' }, [addNoteBtn]));
    }

    const syncFlagVisualInDom = (scenarioId) => {
      const containers = [];
      const card = document.querySelector('article.card[data-scenario-id="' + escSel(scenarioId) + '"]');
      if (card) containers.push(card);
      const insp = document.querySelector('.inspector');
      if (insp && focusedId === scenarioId) containers.push(insp);
      for (const box of containers) {
        box.classList.remove('state-ok', 'state-i18n');
        box.classList.add('state-flag');
        for (const b of box.querySelectorAll('[data-verdict-btn="ok"]')) {
          b.classList.remove('ok-active');
          b.setAttribute('aria-pressed', 'false');
        }
        for (const b of box.querySelectorAll('[data-verdict-btn="i18n"]')) {
          b.classList.remove('i18n-active');
          b.setAttribute('aria-pressed', 'false');
        }
        for (const b of box.querySelectorAll('[data-verdict-btn="flag"]')) {
          b.classList.add('flag-active');
          b.setAttribute('aria-pressed', 'true');
        }
        for (const banner of box.querySelectorAll('.stale-verdict-banner')) {
          banner.remove();
        }
      }
    };

    if (showDetails) {
      const tagsRow = el('div', { className: 'tags-row' });
      for (const tag of TAGS) {
        const selected = Array.isArray(f.tags) && f.tags.includes(tag);
        tagsRow.appendChild(
          el('button', {
            type: 'button',
            className: 'tag-btn' + (selected ? ' selected' : ''),
            'aria-pressed': String(selected),
            text: tag,
            onclick: (e) => {
              const wasStale = isStaleVerdict(s.id);
              const cur = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
              const list = Array.isArray(cur.tags) ? [...cur.tags] : [];
              const idx = list.indexOf(tag);
              const adding = idx < 0;
              if (idx >= 0) list.splice(idx, 1);
              else list.push(tag);
              const effectiveStatus = getStatus(s.id);
              if (adding && (effectiveStatus === 'unreviewed' || wasStale)) {
                flags[s.id] = {
                  ...cur,
                  status: 'flag',
                  tags: list,
                  headSha: CURRENT_HEAD_SHA,
                  headBuildId: CURRENT_HEAD_BUILD_ID,
                };
                saveFlags();
                updateMetaAndRail();
                updateSvgNodeStatus(s.id);
                syncFlagVisualInDom(s.id);
              } else {
                // Preserve existing status & build stamps so editing tags never revalidates a stale verdict
                flags[s.id] = {
                  ...cur,
                  tags: list,
                };
                saveFlags();
                updateMetaAndRail();
              }
              const nowSel = list.includes(tag);
              e.currentTarget.classList.toggle('selected', nowSel);
              e.currentTarget.setAttribute('aria-pressed', String(nowSel));
            },
          }),
        );
      }
      wrap.appendChild(tagsRow);

      const noteBox = el('textarea', {
        className: 'note-input',
        rows: '2',
        placeholder: 'Describe what to fix (auto-marks as Flagged)...',
        'aria-label': 'Review note for ' + s.title,
      });
      noteBox.value = f.note || '';
      noteBox.addEventListener('input', (e) => {
        const val = e.target.value;
        const wasStale = isStaleVerdict(s.id);
        const cur = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
        const effectiveStatus = getStatus(s.id);
        // Auto-flag unreviewed/stale cards when a non-empty note is typed, but never re-stamp a stale OK on clear
        if (effectiveStatus === 'unreviewed' && val.trim().length > 0) {
          flags[s.id] = {
            ...cur,
            status: 'flag',
            note: val,
            headSha: CURRENT_HEAD_SHA,
            headBuildId: CURRENT_HEAD_BUILD_ID,
          };
          saveFlags();
          updateMetaAndRail();
          updateSvgNodeStatus(s.id);
          syncFlagVisualInDom(s.id);
        } else {
          flags[s.id] = {
            ...cur,
            note: val,
            ...(wasStale ? {} : { headSha: cur.headSha || CURRENT_HEAD_SHA, headBuildId: cur.headBuildId || CURRENT_HEAD_BUILD_ID }),
          };
          saveFlags();
          updateMetaAndRail();
        }
      });
      wrap.appendChild(noteBox);
    }
    return wrap;
  };

  const buildImageFrame = ({ scenario, capture, slot, label, onOpen, includeOverlay }) => {
    const src = slot === 'base' ? capture.base : slot === 'diff' ? capture.diff : capture.head;
    if (!isSafeImgSrc(src)) return null;
    const dims = slot === 'base' ? capture.baseDims : slot === 'diff' ? capture.diffDims : capture.headDims;
    const imgAttrs = {
      src,
      alt: (label ? label + ' — ' : '') + scenario.title,
      loading: 'lazy',
    };
    if (dims && dims.width && dims.height) {
      imgAttrs.width = String(dims.width);
      imgAttrs.height = String(dims.height);
    }
    const overlay = includeOverlay && slot !== 'diff' ? buildDiffOverlaySvg(scenario.id, capture, slot) : null;
    const wrapChildren = [el('img', imgAttrs), overlay];

    // If Before & After heights differ, display "Page ends here (±N px)" marker on the shorter image
    let endMarker = null;
    if (capture.baseDims && capture.headDims && capture.baseDims.height !== capture.headDims.height) {
      const delta = capture.headDims.height - capture.baseDims.height;
      if (slot === 'base' && delta > 0) {
        endMarker = el('div', { className: 'page-ends-marker', text: 'Page ends here (After is +' + delta + ' px taller)' });
      } else if (slot === 'head' && delta < 0) {
        endMarker = el('div', { className: 'page-ends-marker', text: 'Page ends here (After is ' + Math.abs(delta) + ' px shorter)' });
      }
    }

    return el('div', { className: 'sbs-frame' }, [
      label ? el('span', { className: 'sbs-frame-label', title: label, text: label }) : null,
      el('button', {
        type: 'button',
        className: 'sbs-frame-btn',
        'aria-label': 'Inspect ' + (label || 'screenshot') + ' for ' + scenario.title,
        onclick: (e) => onOpen(e.currentTarget),
      }, [
        el('div', { className: 'img-overlay-wrap' }, wrapChildren),
      ]),
      endMarker,
    ]);
  };

  const buildRegionBar = (scenario, capture, inSpotlight, onExpandToggle) => {
    const regions = Array.isArray(capture.diffRegions) ? capture.diffRegions : [];
    const omitted = capture.omittedRegionCount || 0;
    const nodes = [];

    if (capture.layoutShift && capture.layoutShift.detected && capture.layoutShift.summary) {
      nodes.push(el('div', {
        className: 'shift-banner' + (inSpotlight ? ' in-spotlight' : ''),
        text: '↕ ' + capture.layoutShift.summary,
      }));
    }

    if (regions.length > 0) {
      const bar = el('div', {
        className: 'region-bar' + (inSpotlight ? ' in-spotlight' : ''),
        role: 'group',
        'aria-label': 'Diff regions for ' + scenario.title,
      });
      const totalR = regions.length;
      const expanded = Boolean(expandedRegionsByScenario[scenario.id]);
      const MAX_VISIBLE_CHIPS = 4;
      const shownRegions = !expanded && totalR > MAX_VISIBLE_CHIPS ? regions.slice(0, MAX_VISIBLE_CHIPS) : regions;
      for (const r of shownRegions) {
        const isAct = activeRegionByScenario[scenario.id] === r.id;
        const isIns = r.kind === 'inserted' || r.kind === 'added' || r.kind === 'removed';
        const badgeLbl = (r.kind === 'inserted' || r.kind === 'added' ? '+#' : r.kind === 'removed' ? '−#' : '#') + r.id;
        const metaLbl =
          r.kind === 'inserted'
            ? '+' + (r.bandHeight || r.h) + ' px inserted'
            : r.kind === 'removed'
              ? '−' + (r.bandHeight || r.h) + ' px removed'
              : r.kind === 'added'
                ? '+' + r.h + ' px height'
                : Number(r.pixels || 0).toLocaleString('en-US') + ' px' + (r.isLikelyAntialias ? ' ≈ tiny' : '');
        const ariaLabel =
          'Region ' + r.id + ' of ' + totalR + ', ' + metaLbl +
          (r.isLikelyAntialias ? ', tiny change' : '');
        bar.appendChild(el('button', {
          type: 'button',
          className: 'region-chip' + (isAct ? ' active' : ''),
          'data-scenario-id': scenario.id,
          'data-region-id': String(r.id),
          'aria-pressed': String(isAct),
          'aria-label': ariaLabel,
          onclick: () => selectRegionInPlace(scenario.id, r.id, null),
        }, [
          el('span', { className: 'region-chip-badge' + (isIns ? ' kind-insert' : ''), text: badgeLbl }),
          el('span', { text: metaLbl }),
        ]));
      }
      if (totalR > MAX_VISIBLE_CHIPS) {
        const hiddenCount = totalR - MAX_VISIBLE_CHIPS;
        bar.appendChild(el('button', {
          type: 'button',
          className: 'btn ghost',
          style: 'min-height:28px;padding:2px 8px;font-size:11.5px;',
          'aria-expanded': String(expanded),
          'data-card-focus-key': 'regions-expand',
          ...(inSpotlight ? { 'data-focus-key': 'focus-regions-expand' } : {}),
          text: expanded ? 'Show fewer ▴' : '+' + hiddenCount + ' more regions ▾',
          onclick: () => {
            expandedRegionsByScenario[scenario.id] = !expanded;
            if (typeof onExpandToggle === 'function') onExpandToggle();
            else renderWorkspace();
          },
        }));
      }
      if (omitted > 0) {
        bar.appendChild(el('span', { className: 'region-omitted', text: '+' + omitted + ' smaller (see Pixel Diff)' }));
      }
      nodes.push(bar);
    } else if (scenario.diffStatus === 'changed' && capture.diff) {
      nodes.push(el('div', {
        className: 'region-hint' + (inSpotlight ? ' in-spotlight' : ''),
        text: 'Highlights unavailable for this diff — open Pixel Diff to inspect pixel changes.',
      }));
    }

    return nodes;
  };

  const buildOverlayToggleButtons = () => [
    el('button', {
      type: 'button',
      className: 'btn' + (showOverlays ? ' active' : ''),
      'data-overlay-toggle': '1',
      'aria-pressed': String(showOverlays),
      text: 'Highlight diffs (H)',
      onclick: toggleOverlaysInPlace,
    }),
    el('button', {
      type: 'button',
      className: 'btn ghost',
      title: 'Hold button or press & hold V to temporarily hide highlights',
      style: 'user-select:none;touch-action:none;',
      text: 'Hold to peek (V)',
      onpointerdown: () => setPeekClean(true),
      onpointerup: () => setPeekClean(false),
      onpointerleave: () => setPeekClean(false),
      onpointercancel: () => setPeekClean(false),
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); setPeekClean(true); } },
      onkeyup: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPeekClean(false); } },
      onblur: () => setPeekClean(false),
    }),
  ];

  const buildMissingBeforePanel = (s) => {
    const title =
      s.diffStatus === 'new-no-baseline'
        ? 'New screen (no Before baseline)'
        : s.diffStatus === 'base-failed'
          ? 'Before capture failed'
          : 'No Before image available';
    const desc =
      s.diffStatus === 'new-no-baseline'
        ? 'This scenario did not exist on the Before commit, so only After is shown.'
        : s.diffStatus === 'base-failed'
          ? 'The Before pass failed to capture this screen; review the After capture directly.'
          : 'Run visual:diff against a baseline ref to compare Before vs After.';
    return el('div', { className: 'sbs-frame' }, [
      el('span', { className: 'sbs-frame-label', text: beforeFrameTitle() }),
      el('div', { className: 'sbs-missing-panel' }, [
        el('strong', { text: title }),
        el('span', { text: desc }),
      ]),
    ]);
  };

  const buildCaptureSelector = (s, caps, activeCap, onSwitch, inFocus) => {
    if (caps.length <= 1) return null;
    const grp = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Capture variant' });
    for (const c of caps) {
      const hasDiffBadge = (c.diffPixels || 0) > 0 || (c.diffRegions && c.diffRegions.length > 0);
      grp.appendChild(el('button', {
        type: 'button',
        className: activeCap.kind === c.kind ? 'active' : '',
        'aria-pressed': String(activeCap.kind === c.kind),
        'data-card-focus-key': 'cap-' + c.kind,
        ...(inFocus ? { 'data-focus-key': 'focus-cap-' + c.kind } : {}),
        text: c.label + (hasDiffBadge ? ' ≠' : ''),
        onclick: () => onSwitch(c.kind),
      }));
    }
    return grp;
  };

  const buildGridCard = (s, seqNum) => {
    const st = getStatus(s.id);
    const caps = getScenarioCaptures(s);
    const activeCap = getActiveCapture(s);
    const isGlobalSbs = viewMode === 'sbs' && CAN_COMPARE;
    const isCardSbs = isGlobalSbs || Boolean(expandedSbsCards[s.id]);
    const defaultView = isCardSbs ? 'sbs' : 'after';
    const view = cardViewState[s.id] || defaultView;
    const isTallCapture =
      (activeCap.headDims && activeCap.headDims.height > 1200) ||
      (activeCap.baseDims && activeCap.baseDims.height > 1200) ||
      activeCap.kind === 'tall';
    const useStickyHead = isGlobalSbs || Boolean(expandedSbsCards[s.id]) || isTallCapture;

    const rebuildThisCard = (preserveScroll) => {
      const yBefore = preserveScroll ? window.scrollY : null;
      const old = document.querySelector('article.card[data-scenario-id="' + escSel(s.id) + '"]');
      if (old) {
        const focusKey =
          old.contains(document.activeElement) && document.activeElement && document.activeElement.getAttribute
            ? document.activeElement.getAttribute('data-card-focus-key')
            : null;
        const nextCard = buildGridCard(s, seqNum);
        old.replaceWith(nextCard);
        if (yBefore !== null) window.scrollTo({ top: yBefore, behavior: 'instant' });
        if (focusKey) {
          const restored = nextCard.querySelector('[data-card-focus-key="' + escSel(focusKey) + '"]');
          if (restored && typeof restored.focus === 'function') restored.focus();
        }
      } else {
        renderWorkspace();
      }
    };

    const toggles = el('div', { className: 'card-toggles' });
    const capSelector = buildCaptureSelector(s, caps, activeCap, (kind) => {
      captureKindByScenario[s.id] = kind;
      delete activeRegionByScenario[s.id];
      delete cardViewState[s.id];
      rebuildThisCard(false);
    }, false);
    if (capSelector) toggles.appendChild(capSelector);

    const compareBtns = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Comparison mode' });
    const addT = (k, lbl) => {
      compareBtns.appendChild(
        el('button', {
          type: 'button',
          className: view === k ? 'active' : '',
          'aria-pressed': String(view === k),
          'aria-label': lbl + ' view for ' + s.id + ' ' + s.title,
          'data-card-focus-key': 'view-' + k,
          text: lbl,
          onclick: () => {
            if (k === 'sbs') {
              expandedSbsCards[s.id] = true;
              cardViewState[s.id] = 'sbs';
            } else {
              expandedSbsCards[s.id] = false;
              cardViewState[s.id] = k;
            }
            const ws = document.getElementById('workspace');
            if (ws) ws.classList.toggle('wide-sbs', viewMode === 'sbs' || Object.values(expandedSbsCards).some(Boolean));
            rebuildThisCard(true);
          },
        }),
      );
    };

    // Strict chronological order everywhere: Before | After | Side-by-Side | Pixel Diff
    if (CAN_COMPARE && (activeCap.base || activeCap.diff)) {
      if (activeCap.base) addT('before', 'Before');
      addT('after', 'After');
      if (activeCap.base && activeCap.head) addT('sbs', 'Side-by-Side');
      if (activeCap.diff) addT('diff', 'Pixel Diff');
    }
    if (compareBtns.childNodes.length > 0) toggles.appendChild(compareBtns);

    const openZoomFor = (slot, triggerEl) => {
      openZoom({
        scenario: s,
        captureKind: activeCap.kind,
        slot,
        regionId: activeRegionByScenario[s.id] || null,
        triggerEl,
      });
    };

    let mediaNode;
    if (s.diffStatus === 'failed' && !activeCap.head) {
      const failBox = el('div', { className: 'capture-failed-box', role: 'alert' }, [
        el('strong', { text: '✕ After capture failed' }),
        el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
      ]);
      if (isGlobalSbs && activeCap.base) {
        mediaNode = el('div', { className: 'sbs-stage' }, [
          el('div', { className: 'sbs-pair' }, [
            buildImageFrame({
              scenario: s,
              capture: activeCap,
              slot: 'base',
              label: beforeFrameTitle(),
              onOpen: (tr) => openZoomFor('base', tr),
              includeOverlay: false,
            }),
            el('div', { className: 'sbs-frame' }, [
              el('span', { className: 'sbs-frame-label', text: afterFrameTitle() }),
              failBox,
            ]),
          ]),
        ]);
      } else {
        mediaNode = failBox;
      }
    } else if (view === 'sbs' && (s.diffStatus === 'same' || (s.diffStatus === 'changed' && !activeCap.base && !activeCap.diff))) {
      // Clean state for unchanged screens/captures in Side-by-Side: compact single frame with 0px diff note
      mediaNode = el('div', { className: 'sbs-stage' }, [
        el('div', { className: 'sbs-same-banner', text: '✓ Identical to Before (0 px diff)' }),
        el('div', { className: 'sbs-pair single-col' }, [
          buildImageFrame({
            scenario: s,
            capture: activeCap,
            slot: 'head',
            label: afterFrameTitle(),
            onOpen: (tr) => openZoomFor('head', tr),
            includeOverlay: false,
          }),
        ]),
      ]);
    } else if (view === 'sbs') {
      const leftNode = activeCap.base
        ? buildImageFrame({
            scenario: s,
            capture: activeCap,
            slot: 'base',
            label: beforeFrameTitle(),
            onOpen: (tr) => openZoomFor('base', tr),
            includeOverlay: true,
          })
        : buildMissingBeforePanel(s);
      const rightNode = buildImageFrame({
        scenario: s,
        capture: activeCap,
        slot: 'head',
        label: afterFrameTitle(),
        onOpen: (tr) => openZoomFor('head', tr),
        includeOverlay: true,
      });
      mediaNode = el('div', { className: 'sbs-stage' }, [
        el('div', { className: 'sbs-pair' }, [leftNode, rightNode]),
      ]);
    } else {
      const slot = view === 'before' && activeCap.base ? 'base' : view === 'diff' && activeCap.diff ? 'diff' : 'head';
      const src = slot === 'base' ? activeCap.base : slot === 'diff' ? activeCap.diff : activeCap.head;
      const dims = slot === 'base' ? activeCap.baseDims : slot === 'diff' ? activeCap.diffDims : activeCap.headDims;
      if (isSafeImgSrc(src)) {
        const imgAttrs = { src, alt: s.title, loading: 'lazy' };
        if (dims && dims.width && dims.height) {
          imgAttrs.width = String(dims.width);
          imgAttrs.height = String(dims.height);
        }
        const overlay = slot !== 'diff' ? buildDiffOverlaySvg(s.id, activeCap, slot) : null;
        mediaNode = el('button', {
          type: 'button',
          className: 'phone-stage-btn',
          'aria-label': 'Inspect ' + s.title + ' in Zoom',
          onclick: (e) => openZoomFor(slot, e.currentTarget),
        }, [
          el('div', { className: 'img-overlay-wrap' }, [el('img', imgAttrs), overlay]),
        ]);
      } else {
        mediaNode = el('div', { className: 'capture-failed-box', role: 'alert' }, [
          el('strong', { text: '✕ After capture failed' }),
          el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
        ]);
      }
    }

    const enterFocusForCard = () => {
      focusedId = s.id;
      saveViewMode('focus');
      window.scrollTo({ top: 0, behavior: 'instant' });
      renderWorkspace();
    };

    const cardHeadNode = useStickyHead
      ? el('div', { className: 'card-head sticky-head' }, [
          el('div', { className: 'card-head-main' }, [
            el('h3', { className: 'card-title', text: seqNum + '. ' + s.title }),
            el('button', {
              type: 'button',
              className: 'id-chip',
              title: s.componentFile + ' · ' + s.routeHint + ' (click to copy ID)',
              text: s.id,
              onclick: () => { void copyText(s.id, s.id); },
            }),
            buildChecksPills(s),
          ]),
          el('div', { className: 'card-head-quick' }, [
            el('div', { className: 'triage-row' }, [
              el('button', {
                type: 'button',
                className: 'btn' + (st === 'ok' ? ' ok-active' : ''),
                'aria-pressed': String(st === 'ok'),
                'aria-label': 'Mark ' + s.id + ' ' + s.title + ' as OK',
                'data-verdict-btn': 'ok',
                'data-card-focus-key': 'head-verdict-ok',
                text: '✓ OK',
                onclick: () => setVerdict(s.id, 'ok'),
              }),
              el('button', {
                type: 'button',
                className: 'btn' + (st === 'flag' ? ' flag-active' : ''),
                'aria-pressed': String(st === 'flag'),
                'aria-label': 'Flag ' + s.id + ' ' + s.title,
                'data-verdict-btn': 'flag',
                'data-card-focus-key': 'head-verdict-flag',
                text: '⚑ Flag',
                onclick: () => setVerdict(s.id, 'flag'),
              }),
              el('button', {
                type: 'button',
                className: 'btn' + (st === 'i18n' ? ' i18n-active' : ''),
                'aria-pressed': String(st === 'i18n'),
                'aria-label': 'Flag copy issue on ' + s.id + ' ' + s.title,
                'data-verdict-btn': 'i18n',
                'data-card-focus-key': 'head-verdict-copy',
                text: '✎ Copy',
                onclick: () => setVerdict(s.id, 'i18n'),
              }),
              el('button', {
                type: 'button',
                className: 'btn ghost',
                'aria-label': 'Open ' + s.id + ' ' + s.title + ' in Focus mode',
                text: 'Focus →',
                onclick: enterFocusForCard,
              }),
            ]),
          ]),
        ])
      : el('div', { className: 'card-head' }, [
          el('div', { className: 'card-top' }, [
            el('h3', { className: 'card-title', text: seqNum + '. ' + s.title }),
            el('div', { style: 'display:flex;align-items:center;gap:4px;flex-shrink:0;' }, [
              el('button', {
                type: 'button',
                className: 'id-chip',
                title: s.componentFile + ' · ' + s.routeHint + ' (click to copy ID)',
                text: s.id,
                onclick: () => { void copyText(s.id, s.id); },
              }),
              el('button', {
                type: 'button',
                className: 'btn ghost',
                style: 'min-height:24px;padding:1px 6px;font-size:11px;',
                'aria-label': 'Open ' + s.id + ' ' + s.title + ' in Focus mode',
                text: 'Focus →',
                onclick: enterFocusForCard,
              }),
            ]),
          ]),
          s.summary ? el('p', { className: 'card-summary', text: s.summary }) : null,
          buildChecksPills(s),
        ]);

    return el('article', {
      className:
        'card' +
        (st === 'ok' ? ' state-ok' : st === 'flag' ? ' state-flag' : st === 'i18n' ? ' state-i18n' : '') +
        (expandedSbsCards[s.id] ? ' expanded-sbs' : ''),
      'data-scenario-id': s.id,
      'data-seq': String(seqNum),
    }, [
      cardHeadNode,
      useStickyHead && s.summary ? el('div', { className: 'card-body-meta' }, [el('p', { className: 'card-summary', text: s.summary })]) : null,
      toggles.childNodes.length > 0 ? toggles : null,
      ...buildRegionBar(s, activeCap, false, () => rebuildThisCard(true)),
      mediaNode,
      buildTriageControls(s, true, useStickyHead),
    ]);
  };

  const buildFocusView = (visible) => {
    if (!focusedId || !visible.some((s) => s.id === focusedId)) {
      focusedId = visible[0].id;
    }
    const idx = visible.findIndex((s) => s.id === focusedId);
    const s = visible[idx];
    const st = getStatus(s.id);
    const caps = getScenarioCaptures(s);
    const activeCap = getActiveCapture(s);

    // Unified comparison mode persists across Prev/Next stepping
    const fallbackCompare = activeCap.head ? 'after' : activeCap.base ? 'before' : activeCap.diff ? 'diff' : 'after';
    let activeCompare = focusCompareMode;
    if (activeCompare === 'sbs' && !(activeCap.base && activeCap.head)) {
      activeCompare = fallbackCompare;
    } else if (activeCompare === 'after' && !activeCap.head) {
      activeCompare = fallbackCompare;
    } else if (activeCompare === 'before' && !activeCap.base) {
      activeCompare = fallbackCompare;
    } else if (activeCompare === 'diff' && !activeCap.diff) {
      activeCompare = fallbackCompare;
    }

    const wsEl = document.getElementById('workspace');
    const isNarrow =
      wsEl && wsEl.clientWidth > 0 ? wsEl.clientWidth <= 680 : window.innerWidth < 700;

    const toolbarLeft = el('div', { className: 'flow-controls' });
    const capSelector = buildCaptureSelector(s, caps, activeCap, (kind) => {
      captureKindByScenario[s.id] = kind;
      delete activeRegionByScenario[s.id];
      renderWorkspace();
    }, true);
    if (capSelector) toolbarLeft.appendChild(capSelector);

    const compareGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Comparison mode' });
    const addVT = (k, lbl) => {
      compareGroup.appendChild(
        el('button', {
          type: 'button',
          className: activeCompare === k ? 'active' : '',
          'aria-pressed': String(activeCompare === k),
          'data-focus-key': 'focus-cmp-' + k,
          text: lbl,
          onclick: () => {
            focusCompareMode = k;
            renderWorkspace();
          },
        }),
      );
    };
    // Strict chronological order everywhere: Before | After | Side-by-Side | Pixel Diff
    if (activeCap.base) addVT('before', 'Before');
    if (activeCap.head) {
      addVT('after', MANIFEST.mode === 'gallery' ? 'Capture' : 'After');
    }
    if (CAN_COMPARE && activeCap.base && activeCap.head) {
      addVT('sbs', 'Side-by-Side');
    }
    if (activeCap.diff) addVT('diff', 'Pixel Diff');
    if (compareGroup.childNodes.length > 0) toolbarLeft.appendChild(compareGroup);

    if (activeCompare === 'sbs' && activeCap.diff && !isNarrow) {
      toolbarLeft.appendChild(el('button', {
        type: 'button',
        className: 'btn' + (showThirdDiffCol ? ' active' : ''),
        'aria-pressed': String(showThirdDiffCol),
        'data-focus-key': 'focus-third-diff',
        text: '+ Pixel Diff',
        onclick: () => {
          showThirdDiffCol = !showThirdDiffCol;
          renderWorkspace();
        },
      }));
    }

    const toolbarRight = el('div', { className: 'flow-controls' });
    const openFocusZoom = (slot, triggerEl) => {
      openZoom({
        scenario: s,
        captureKind: activeCap.kind,
        slot,
        regionId: activeRegionByScenario[s.id] || null,
        triggerEl,
      });
    };

    const primaryZoomSlot =
      activeCompare === 'before' && activeCap.base
        ? 'base'
        : activeCompare === 'diff' && activeCap.diff
          ? 'diff'
          : activeCap.head
            ? 'head'
            : activeCap.base
              ? 'base'
              : 'diff';
    if (activeCap.head || activeCap.base || activeCap.diff) {
      toolbarRight.appendChild(el('button', {
        type: 'button',
        className: 'btn',
        text: 'Zoom (Z)',
        onclick: (e) => openFocusZoom(primaryZoomSlot, e.currentTarget),
      }));
    }

    const canvas = el('div', { className: 'spotlight-canvas' });
    if (s.diffStatus === 'failed' && !activeCap.head) {
      const failBox = el('div', { className: 'capture-failed-box', role: 'alert' }, [
        el('strong', { text: '✕ After capture failed' }),
        el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
      ]);
      if (activeCap.base) {
        const baseFrame = buildImageFrame({
          scenario: s,
          capture: activeCap,
          slot: 'base',
          label: beforeFrameTitle(),
          onOpen: (tr) => openFocusZoom('base', tr),
          includeOverlay: false,
        });
        canvas.appendChild(el('div', { className: 'sbs-pair' }, [
          baseFrame,
          el('div', { className: 'sbs-frame' }, [
            el('span', { className: 'sbs-frame-label', text: afterFrameTitle() }),
            failBox,
          ]),
        ]));
      } else {
        canvas.appendChild(failBox);
      }
    } else if (activeCompare === 'sbs' && activeCap.base && activeCap.head) {
      if (isNarrow) {
        const flipSlot = narrowFlipByScenario[s.id] === 'base' ? 'base' : 'head';
        const flipGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Compare Before or After' }, [
          el('button', {
            type: 'button',
            className: flipSlot === 'base' ? 'active' : '',
            'aria-pressed': String(flipSlot === 'base'),
            'data-focus-key': 'focus-narrow-base',
            text: 'Before',
            onclick: () => { narrowFlipByScenario[s.id] = 'base'; renderWorkspace(); },
          }),
          el('button', {
            type: 'button',
            className: flipSlot === 'head' ? 'active' : '',
            'aria-pressed': String(flipSlot === 'head'),
            'data-focus-key': 'focus-narrow-head',
            text: 'After',
            onclick: () => { narrowFlipByScenario[s.id] = 'head'; renderWorkspace(); },
          }),
        ]);
        canvas.appendChild(flipGroup);
        const flipFrame = buildImageFrame({
          scenario: s,
          capture: activeCap,
          slot: flipSlot,
          label: flipSlot === 'base' ? beforeFrameTitle() : afterFrameTitle(),
          onOpen: (tr) => openFocusZoom(flipSlot, tr),
          includeOverlay: true,
        });
        if (flipFrame) canvas.appendChild(flipFrame);
      } else {
        const frames = [
          buildImageFrame({
            scenario: s,
            capture: activeCap,
            slot: 'base',
            label: beforeFrameTitle(),
            onOpen: (tr) => openFocusZoom('base', tr),
            includeOverlay: true,
          }),
          buildImageFrame({
            scenario: s,
            capture: activeCap,
            slot: 'head',
            label: afterFrameTitle(),
            onOpen: (tr) => openFocusZoom('head', tr),
            includeOverlay: true,
          }),
        ].filter(Boolean);
        if (showThirdDiffCol && activeCap.diff) {
          const diffFrame = buildImageFrame({
            scenario: s,
            capture: activeCap,
            slot: 'diff',
            label: 'Diff',
            onOpen: (tr) => openFocusZoom('diff', tr),
            includeOverlay: false,
          });
          if (diffFrame) frames.push(diffFrame);
        }
        canvas.appendChild(el('div', {
          className: 'sbs-pair' + (frames.length === 3 ? ' cols-3' : ''),
        }, frames));
      }
    } else if (activeCap.head || activeCap.base || activeCap.diff) {
      const slot = primaryZoomSlot;
      const lbl = slot === 'base' ? beforeFrameTitle() : slot === 'diff' ? 'Diff' : afterFrameTitle();
      const frame = buildImageFrame({
        scenario: s,
        capture: activeCap,
        slot,
        label: lbl,
        onOpen: (tr) => openFocusZoom(slot, tr),
        includeOverlay: slot !== 'diff',
      });
      if (frame) {
        canvas.appendChild(frame);
      } else {
        canvas.appendChild(el('div', { className: 'capture-failed-box', role: 'alert' }, [
          el('strong', { text: '✕ Screenshot unavailable' }),
          el('pre', { text: s.errorSummary || 'No screenshot was produced for this capture.' }),
        ]));
      }
    } else {
      canvas.appendChild(el('div', { className: 'capture-failed-box', role: 'alert' }, [
        el('strong', { text: '✕ After capture failed' }),
        el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
      ]));
    }

    const spotlight = el('div', { className: 'spotlight-card' }, [
      el('div', { className: 'spotlight-toolbar' }, [toolbarLeft, toolbarRight]),
      ...buildRegionBar(s, activeCap, true),
      canvas,
    ]);

    const incoming = incomingById.get(s.id) || [];
    const outgoing = (s.next || []).filter((e) => scenarioById.has(e.to));
    const journey = el('div', { className: 'journey-links' });
    if (incoming.length > 0) {
      const grp = el('div', { className: 'journey-group' }, [el('span', { text: '← From:' })]);
      for (const inc of incoming) {
        const target = scenarioById.get(inc.from);
        if (!target) continue;
        grp.appendChild(el('button', {
          type: 'button',
          className: 'btn journey-btn',
          text: target.shortLabel || target.title,
          onclick: () => { focusedId = target.id; renderWorkspace(); },
        }));
      }
      journey.appendChild(grp);
    }
    if (outgoing.length > 0) {
      const grp = el('div', { className: 'journey-group' }, [el('span', { text: '→ Next:' })]);
      for (const out of outgoing) {
        const target = scenarioById.get(out.to);
        if (!target) continue;
        grp.appendChild(el('button', {
          type: 'button',
          className: 'btn journey-btn',
          text: (out.label ? out.label + ' → ' : '') + (target.shortLabel || target.title),
          onclick: () => { focusedId = target.id; renderWorkspace(); },
        }));
      }
      journey.appendChild(grp);
    }

    const nextUnreviewed = visible.find((item, i) => i > idx && getStatus(item.id) === 'unreviewed')
      || visible.find((item) => getStatus(item.id) === 'unreviewed');

    const details = el('details', { className: 'tech-details' }, [
      el('summary', { text: 'Technical details (' + s.id + ')' }),
      el('div', { className: 'tech-grid' }, [
        el('div', { text: 'ID: ' + s.id }),
        el('div', { text: 'File: ' + s.componentFile }),
        el('div', { text: 'Route: ' + s.routeHint }),
        el('div', { text: 'Image: ' + (s.imagePath ? 'visual-gallery/' + s.imagePath : '(capture failed)') }),
        s.tallImagePath ? el('div', { text: 'Tall: visual-gallery/' + s.tallImagePath }) : null,
      ]),
    ]);

    const inspector = el('div', {
      className: 'inspector' + (st === 'ok' ? ' state-ok' : st === 'flag' ? ' state-flag' : st === 'i18n' ? ' state-i18n' : ''),
    }, [
      el('div', {}, [
        el('div', { className: 'crumb', text: 'Flow ' + s.flow + ' · ' + s.flowTitle + '  (' + (idx + 1) + ' of ' + visible.length + ')' }),
        el('h3', { text: s.title }),
        s.summary ? el('p', { className: 'card-summary', text: s.summary }) : null,
      ]),
      buildChecksPills(s),
      journey.childNodes.length > 0 ? journey : null,
      el('div', { className: 'inspector-sep' }),
      buildTriageControls(s, false),
      el('div', { className: 'focus-nav' }, [
        el('button', {
          type: 'button',
          className: 'btn',
          'data-focus-key': 'focus-prev',
          disabled: idx === 0,
          text: '← Prev',
          onclick: () => { if (idx > 0) { focusedId = visible[idx - 1].id; renderWorkspace(); } },
        }),
        el('button', {
          type: 'button',
          className: 'btn primary',
          'data-focus-key': 'focus-next',
          disabled: !nextUnreviewed && idx >= visible.length - 1,
          text: nextUnreviewed ? 'Next unreviewed →' : 'Next →',
          onclick: () => {
            if (nextUnreviewed && nextUnreviewed.id !== s.id) focusedId = nextUnreviewed.id;
            else if (idx < visible.length - 1) focusedId = visible[idx + 1].id;
            renderWorkspace();
          },
        }),
      ]),
      el('div', { className: 'kbd-hint', text: 'Shortcuts: O = OK · F = Flag · C = Copy · B/A/Space = Blink Before/After · D = Pixel Diff · S = Side-by-Side · Z = Zoom · H = Highlights · V = Peek · ← / → = Prev / Next' }),
      details,
    ]);

    const isThreeCol = activeCompare === 'sbs' && showThirdDiffCol && Boolean(activeCap.diff);
    return el('div', { className: 'focus-shell' + (isThreeCol ? ' three-col' : '') }, [spotlight, inspector]);
  };

  let covFilter = null;
  let covShowRawCounts = false;

  const fmtCovNum = (n) => Number(n || 0).toLocaleString('en-US');

  // Critique-calm pp delta computed strictly from raw counts; returns null when unchanged or zero-denominator.
  const calcCovMetricDelta = (before, after, suffix = '') => {
    if (!before || !after || !(Number(before.total) > 0) || !(Number(after.total) > 0)) return null;
    const beforePct = (before.covered / before.total) * 100;
    const afterPct = (after.covered / after.total) * 100;
    const rawDiffPp = afterPct - beforePct;
    const countsChanged = before.covered !== after.covered || before.total !== after.total;
    if (!countsChanged) return null;
    if (Math.abs(rawDiffPp) < 0.05) {
      if (rawDiffPp > 0) {
        return { cls: 'cov-d-pos', symbol: '▲', text: '<0.1' + suffix, sr: 'up less than 0.1 percentage points' };
      }
      if (rawDiffPp < 0) {
        return { cls: 'cov-d-neg', symbol: '▼', text: '<0.1' + suffix, sr: 'down less than 0.1 percentage points' };
      }
      return null;
    }
    const sign = rawDiffPp > 0 ? '+' : '\u2212';
    const arrow = rawDiffPp > 0 ? '▲' : '▼';
    const mag = Math.abs(rawDiffPp).toFixed(1);
    return {
      cls: rawDiffPp > 0 ? 'cov-d-pos' : 'cov-d-neg',
      symbol: arrow,
      text: sign + mag + suffix,
      sr: (rawDiffPp > 0 ? 'up ' : 'down ') + mag + ' percentage points',
    };
  };

  // Inverted Uncovered polarity: NO arrows — ✓ −N (fewer uncovered) / ! +N (more uncovered) / null when 0.
  const calcCovUncoveredDelta = (beforeVal, afterVal) => {
    if (beforeVal === null || beforeVal === undefined) return null;
    const d = afterVal - beforeVal;
    if (d === 0) return null;
    return d < 0
      ? { cls: 'cov-d-pos', symbol: '✓', text: '\u2212' + Math.abs(d), sr: 'uncovered down ' + Math.abs(d) }
      : { cls: 'cov-d-neg', symbol: '!', text: '+' + d, sr: 'uncovered up ' + d };
  };

  // Neutral file count delta: plain +N / −N (no green/red), null when 0.
  const calcCovNeutralDelta = (beforeVal, afterVal) => {
    if (beforeVal === null || beforeVal === undefined) return null;
    const d = afterVal - beforeVal;
    if (d === 0) return null;
    return {
      cls: 'cov-d-neutral',
      symbol: '',
      text: d > 0 ? '+' + d : '\u2212' + Math.abs(d),
      sr: (d > 0 ? 'plus ' : 'minus ') + Math.abs(d),
    };
  };

  // Higher-is-better KPI count delta: ▲ +N / ▼ −N, or neutral +N total / −N total when denominator changed.
  const calcCovHeadlineDelta = (beforeVal, afterVal, beforeTot, afterTot) => {
    if (beforeVal === null || beforeVal === undefined) return null;
    const d = afterVal - beforeVal;
    if (d > 0) return { cls: 'cov-d-pos', symbol: '▲', text: '+' + d, sr: 'up ' + d };
    if (d < 0) return { cls: 'cov-d-neg', symbol: '▼', text: '\u2212' + Math.abs(d), sr: 'down ' + Math.abs(d) };
    if (beforeTot !== null && beforeTot !== undefined && beforeTot !== afterTot) {
      const td = afterTot - beforeTot;
      return {
        cls: 'cov-d-neutral',
        symbol: '',
        text: (td > 0 ? '+' : '\u2212') + Math.abs(td) + ' total',
        sr: (td > 0 ? 'total up ' : 'total down ') + Math.abs(td),
      };
    }
    return null;
  };

  const renderDeltaSpan = (delta) => {
    if (!delta) return null;
    const children = [];
    if (delta.symbol) {
      children.push(el('span', { 'aria-hidden': 'true', text: delta.symbol + ' ' }));
    }
    children.push(el('span', { 'aria-hidden': delta.sr ? 'true' : false, text: delta.text }));
    if (delta.sr) {
      children.push(el('span', { className: 'sr-only', text: ' ' + delta.sr }));
    }
    return el('span', { className: delta.cls }, children);
  };

  const covStatusMeta = (status) => {
    if (status === 'primary') return { symbol: '✓', label: 'Primary', cls: 'cov-st-primary' };
    if (status === 'visible-only') return { symbol: '◐', label: 'Visible', cls: 'cov-st-visible-only' };
    if (status === 'transit-only') return { symbol: '◔', label: 'Transit', cls: 'cov-st-transit-only' };
    if (status === 'test-compat-shim') return { symbol: '○', label: 'Test shim', cls: 'cov-st-test-compat-shim' };
    if (status === 'js-only') return { symbol: '—', label: 'JS only', cls: 'cov-st-js-only' };
    return { symbol: '○', label: 'Uncovered', cls: 'cov-st-uncovered' };
  };

  const COV_KIND_LABELS = {
    feature: 'Feature',
    ui: 'UI',
    sync: 'Sync',
    app: 'App',
    helper: 'Helper',
    shim: 'Shim',
  };

  const buildCovMetricCell = (before, after, comparisonValid) => {
    if (!after) {
      const tip = before ? 'Removed (was ' + fmtCovNum(before.covered) + '/' + fmtCovNum(before.total) + ')' : 'Removed';
      return el('td', { className: 'cov-num', title: tip }, [
        el('div', { className: 'cov-val-line' }, [
          el('span', { className: 'cov-d-neutral', text: '—' }),
        ]),
        covShowRawCounts && before
          ? el('span', { className: 'cov-num-sub', text: 'was ' + fmtCovNum(before.covered) + '/' + fmtCovNum(before.total) })
          : null,
      ]);
    }
    const pct = after.total > 0 ? ((after.covered / after.total) * 100).toFixed(1) + '%' : '—';
    const delta = comparisonValid ? calcCovMetricDelta(before, after, '') : null;
    const countsChanged =
      comparisonValid &&
      before &&
      (before.covered !== after.covered || before.total !== after.total);
    let tooltip = fmtCovNum(after.covered) + ' / ' + fmtCovNum(after.total) + ' (' + pct + ')';
    if (countsChanged) {
      const bPct = before.total > 0 ? ((before.covered / before.total) * 100).toFixed(1) + '%' : '—';
      tooltip =
        'Before: ' +
        fmtCovNum(before.covered) + '/' + fmtCovNum(before.total) + ' (' + bPct + ')' +
        ' → After: ' +
        fmtCovNum(after.covered) + '/' + fmtCovNum(after.total) + ' (' + pct + ')';
    }
    const rawLine = covShowRawCounts
      ? countsChanged
        ? fmtCovNum(before.covered) + '/' + fmtCovNum(before.total) + ' → ' + fmtCovNum(after.covered) + '/' + fmtCovNum(after.total)
        : fmtCovNum(after.covered) + '/' + fmtCovNum(after.total)
      : null;

    return el('td', { className: 'cov-num', title: tooltip }, [
      el('div', { className: 'cov-val-line' }, [
        el('span', { text: pct }),
        renderDeltaSpan(delta),
      ]),
      rawLine ? el('span', { className: 'cov-num-sub', text: rawLine }) : null,
    ]);
  };

  const buildFileCell = (fullPath, isNewFile, isRemovedFile, extraNoteNode = null) => {
    const slash = fullPath.lastIndexOf('/');
    const fileName = slash >= 0 ? fullPath.slice(slash + 1) : fullPath;
    const rawDir = slash >= 0 ? fullPath.slice(0, slash) : '';
    const dirLabel = rawDir ? rawDir + '/' : '';
    return el('th', { scope: 'row', className: 'cov-file-cell', title: fullPath }, [
      el('div', { className: 'cov-file-row' }, [
        el('span', { className: 'cov-file-name', text: fileName }),
        isNewFile ? el('span', { className: 'cov-file-add', text: '+ Added' }) : null,
        isRemovedFile ? el('span', { className: 'cov-file-rem', text: '\u2212 Removed' }) : null,
        extraNoteNode,
      ]),
      dirLabel ? el('div', { className: 'cov-file-dir', text: dirLabel }) : null,
    ]);
  };

  const jumpToScenarioFocus = (scenarioRef) => {
    activeScope = 'flow:' + scenarioRef.flow;
    localFilter = 'all';
    clearCovSearchAnnounceTimer();
    searchQuery = '';
    const searchEl = document.getElementById('search-input');
    if (searchEl) searchEl.value = '';
    viewMode = 'focus';
    focusedId = scenarioRef.id;
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderAll();
    announceSrLive('Opened screen ' + scenarioRef.id + ': ' + scenarioRef.title);
    const focusHeading =
      document.querySelector('#workspace .inspector h3') ||
      document.querySelector('#workspace h2');
    if (focusHeading) {
      if (!focusHeading.hasAttribute('tabindex')) focusHeading.setAttribute('tabindex', '-1');
      if (typeof focusHeading.focus === 'function') focusHeading.focus();
    }
  };

  const renderCoverageWorkspace = (ws, activeFocusKey = null) => {
    ws.classList.remove('wide-sbs');
    const cov = MANIFEST.coverage;
    const delta = MANIFEST.coverageDelta || null;
    const deltaUsable = Boolean(delta && delta.status !== 'unavailable');
    const comparisonValid = Boolean(delta && delta.status === 'ok');
    const invalidReason =
      delta && delta.status !== 'ok'
        ? delta.reason || 'comparison unavailable'
        : null;
    const headlineAfter =
      (deltaUsable && delta.headline && delta.headline.after) || (cov && cov.headline) || null;

    // Quiet header with inline comparison context + page-wide Show raw counts toggle
    let contextLine = 'Visible at Capture (React Fiber DOM) is tracked separately from JS Executed (Playwright V8, incl. setup).';
    if (comparisonValid) {
      const baseLbl = MANIFEST.baseDisplayLabel || delta.baseSha || 'Before';
      const headLbl = MANIFEST.headDisplayLabel || delta.headSha || 'After';
      const changeNote =
        delta.summaryCounts && !delta.summaryCounts.hasCoverageChange
          ? ' · No coverage change'
          : '';
      if (delta.identicalBundle) {
        contextLine =
          'Identical app bundle · Comparing ' +
          baseLbl +
          ' (' +
          delta.baseScenarioCount +
          ' shared scenarios) → ' +
          headLbl +
          ' (' +
          delta.headScenarioCount +
          ' scenarios)' +
          changeNote;
      } else {
        contextLine =
          'Comparing ' +
          baseLbl +
          ' (' +
          delta.baseScenarioCount +
          ' scenarios) → ' +
          headLbl +
          ' (' +
          delta.headScenarioCount +
          ' scenarios)' +
          changeNote;
      }
    } else if (invalidReason) {
      contextLine = headlineAfter
        ? 'Showing captured After metrics only (no Before delta)'
        : 'Coverage metrics unavailable for this run';
    }

    const rawCb = el('input', {
      type: 'checkbox',
      'data-focus-key': 'cov-raw-toggle',
      ...(covShowRawCounts ? { checked: 'checked' } : {}),
      onchange: (e) => {
        covShowRawCounts = Boolean(e.target.checked);
        renderWorkspace();
      },
    });

    ws.appendChild(el('div', { className: 'cov-header' }, [
      el('div', { className: 'cov-header-main' }, [
        el('h2', { text: 'Visual & JS Coverage' }),
        el('div', { className: 'cov-context-line', text: contextLine }),
      ]),
      headlineAfter
        ? el('label', { className: 'cov-raw-toggle' }, [rawCb, 'Show raw counts'])
        : null,
    ]));

    if (!cov && !delta) {
      lastCovVisibleCount = null;
      ws.appendChild(el('div', {
        className: 'cov-alert info',
        role: 'note',
        text: 'No visual coverage report found yet. Run "npm run visual:diff -- --with-coverage" or "npm run visual:coverage" to populate this panel.',
      }));
      return;
    }

    const buildCovStaleReasons = () => {
      if (!cov || (!cov.stale && cov.complete && !MANIFEST.filtered)) return [];
      const reasons = [];
      if (MANIFEST.filtered) reasons.push('this gallery is a filtered run (--scenarios/--flows)');
      if (!cov.complete) reasons.push('coverage run was partial (' + cov.capturedCount + '/' + cov.totalScenarios + ' scenarios, failed=' + (cov.failedCount || 0) + ')');
      if (cov.shaMismatch) reasons.push('coverage SHA (' + cov.headSha + ') differs from gallery SHA (' + MANIFEST.headSha + ')');
      if (cov.isDirty) reasons.push('working tree had uncommitted changes (' + MANIFEST.headSha + ')');
      return reasons;
    };

    if (delta && delta.status !== 'ok') {
      const staleFallbackReasons = !deltaUsable ? buildCovStaleReasons() : [];
      const staleNote =
        staleFallbackReasons.length > 0
          ? ' Fallback After summary may also be stale: ' + staleFallbackReasons.join('; ') + '.'
          : '';
      ws.appendChild(el('div', {
        className: 'cov-alert',
        role: 'note',
        text: '! Comparison unavailable: ' + invalidReason + '. Run full "npm run visual:diff -- --with-coverage" to compute Before vs After deltas.' + staleNote,
      }));
    } else if (!delta) {
      const reasons = buildCovStaleReasons();
      if (reasons.length > 0) {
        ws.appendChild(el('div', {
          className: 'cov-alert',
          role: 'note',
          text: '! Coverage may be stale or incomplete: ' + reasons.join('; ') + '. Run full "npm run visual:coverage".',
        }));
      }
    }

    if (comparisonValid) {
      const diagNotes = [];
      const removedScens = Array.isArray(delta.removedScenarioIds) ? delta.removedScenarioIds : [];
      if (removedScens.length > 0) {
        const preview = removedScens.slice(0, 8).join(', ');
        const extra = removedScens.length > 8 ? ', +' + (removedScens.length - 8) + ' more' : '';
        diagNotes.push(
          removedScens.length +
            ' Before ' +
            (removedScens.length === 1 ? 'scenario' : 'scenarios') +
            ' excluded (removed/renamed in After: ' +
            preview +
            extra +
            ')',
        );
      }
      const baseWarnCount = Number(delta.baseSelfCheckWarnings || 0);
      if (baseWarnCount > 0) {
        diagNotes.push(
          'Before coverage pass reported ' +
            baseWarnCount +
            ' self-check ' +
            (baseWarnCount === 1 ? 'warning' : 'warnings'),
        );
      }
      if (diagNotes.length > 0) {
        ws.appendChild(el('div', {
          className: 'cov-alert info',
          role: 'note',
          text: 'Note: ' + diagNotes.join(' · ') + '.',
        }));
      }
    }

    if (!headlineAfter) {
      lastCovVisibleCount = null;
      return;
    }
    const headlineBefore = comparisonValid && delta.headline ? delta.headline.before : null;

    const areaRows =
      deltaUsable && Array.isArray(delta.areas) && delta.areas.length > 0
        ? delta.areas
        : ((cov && cov.areas) || []).map((a) => ({
            area: a.area,
            filesBefore: null,
            filesAfter: a.files,
            linesBefore: null,
            linesAfter: a.lines,
            functionsBefore: null,
            functionsAfter: a.functions,
            branchesBefore: null,
            branchesAfter: a.branches,
            uncoveredBranchesBefore: null,
            uncoveredBranchesAfter: a.uncoveredBranches,
          }));

    const totalArea = areaRows.find((a) => a.area === 'Total (visual scope)') || null;

    const buildStat = (label, valText, statDelta, subText) =>
      el('div', { className: 'cov-stat' }, [
        el('div', { className: 'cov-stat-label', text: label }),
        el('div', { className: 'cov-stat-main' }, [
          el('span', { className: 'cov-stat-val', text: valText }),
          renderDeltaSpan(statDelta),
        ]),
        subText ? el('div', { className: 'cov-stat-sub', text: subText }) : null,
      ]);

    const fvDelta = headlineBefore
      ? calcCovHeadlineDelta(
          headlineBefore.featureVisible,
          headlineAfter.featureVisible,
          headlineBefore.featureTotal,
          headlineAfter.featureTotal,
        )
      : null;
    const fpDelta = headlineBefore
      ? calcCovHeadlineDelta(
          headlineBefore.featurePrimary,
          headlineAfter.featurePrimary,
          headlineBefore.featureTotal,
          headlineAfter.featureTotal,
        )
      : null;
    const uiDelta = headlineBefore
      ? calcCovHeadlineDelta(
          headlineBefore.uiVisible,
          headlineAfter.uiVisible,
          headlineBefore.uiTotal,
          headlineAfter.uiTotal,
        )
      : null;
    const brAfter = totalArea ? totalArea.branchesAfter : null;
    const brBefore = comparisonValid && totalArea ? totalArea.branchesBefore : null;
    const brDelta = brBefore && brAfter ? calcCovMetricDelta(brBefore, brAfter, ' pp') : null;
    const brPct =
      brAfter && brAfter.total > 0
        ? ((brAfter.covered / brAfter.total) * 100).toFixed(1) + '%'
        : '—';
    const brSub =
      brBefore && brAfter && (brBefore.covered !== brAfter.covered || brBefore.total !== brAfter.total)
        ? fmtCovNum(brBefore.covered) + '/' + fmtCovNum(brBefore.total) + ' → ' + fmtCovNum(brAfter.covered) + '/' + fmtCovNum(brAfter.total)
        : brAfter
          ? fmtCovNum(brAfter.covered) + ' / ' + fmtCovNum(brAfter.total) + ' branches'
          : '';

    ws.appendChild(el('div', { className: 'cov-summary-bar' }, [
      buildStat(
        'Visible Features',
        headlineAfter.featureVisible + '/' + headlineAfter.featureTotal,
        fvDelta,
        fvDelta
          ? 'Before: ' + headlineBefore.featureVisible + '/' + headlineBefore.featureTotal
          : 'React Fiber DOM',
      ),
      buildStat(
        'Primary Targeted',
        headlineAfter.featurePrimary + '/' + headlineAfter.featureTotal,
        fpDelta,
        fpDelta
          ? 'Before: ' + headlineBefore.featurePrimary + '/' + headlineBefore.featureTotal
          : 'Explicit scenario targets',
      ),
      buildStat(
        'UI Primitives',
        headlineAfter.uiVisible + '/' + headlineAfter.uiTotal,
        uiDelta,
        uiDelta
          ? 'Before: ' + headlineBefore.uiVisible + '/' + headlineBefore.uiTotal
          : 'src/components/ui',
      ),
      buildStat('JS Branches (V8)', brPct, brDelta, brSub),
    ]));

    // 1. JS Executed Summary by Area (moved to top of tab!)
    const areaTable = el('table', { className: 'cov-table' });
    areaTable.appendChild(el('thead', {}, [
      el('tr', {}, [
        el('th', { scope: 'col', text: 'Area' }),
        el('th', { scope: 'col', text: 'Files', className: 'cov-num' }),
        el('th', { scope: 'col', text: 'Lines', className: 'cov-num' }),
        el('th', { scope: 'col', text: 'Functions', className: 'cov-num' }),
        el('th', { scope: 'col', text: 'Branches', className: 'cov-num' }),
        el('th', {
          scope: 'col',
          text: 'Uncovered',
          className: 'cov-num',
          title: 'Uncovered branches (fewer is better: ✓ fewer, ! more)',
        }),
      ]),
    ]));
    const areaBody = el('tbody');
    for (const a of areaRows) {
      const isTotal = a.area === 'Total (visual scope)';
      const filesDelta = comparisonValid ? calcCovNeutralDelta(a.filesBefore, a.filesAfter) : null;
      const uncovDelta = comparisonValid
        ? calcCovUncoveredDelta(a.uncoveredBranchesBefore, a.uncoveredBranchesAfter)
        : null;
      const uncovChanged =
        comparisonValid &&
        a.uncoveredBranchesBefore !== null &&
        a.uncoveredBranchesBefore !== undefined &&
        a.uncoveredBranchesBefore !== a.uncoveredBranchesAfter;
      const uncovTip = uncovChanged
        ? 'Uncovered branches: ' + fmtCovNum(a.uncoveredBranchesBefore) + ' → ' + fmtCovNum(a.uncoveredBranchesAfter)
        : fmtCovNum(a.uncoveredBranchesAfter) + ' uncovered branches';

      areaBody.appendChild(el('tr', { className: isTotal ? 'cov-total-row' : '' }, [
        el('th', { scope: 'row', className: isTotal ? 'cov-total-label' : 'cov-file-name', text: isTotal ? 'Total' : a.area }),
        el('td', { className: 'cov-num' }, [
          el('div', { className: 'cov-val-line' }, [
            el('span', { text: String(a.filesAfter) }),
            renderDeltaSpan(filesDelta),
          ]),
        ]),
        buildCovMetricCell(a.linesBefore, a.linesAfter, comparisonValid),
        buildCovMetricCell(a.functionsBefore, a.functionsAfter, comparisonValid),
        buildCovMetricCell(a.branchesBefore, a.branchesAfter, comparisonValid),
        el('td', { className: 'cov-num', title: uncovTip }, [
          el('div', { className: 'cov-val-line' }, [
            el('span', { text: fmtCovNum(a.uncoveredBranchesAfter) }),
            renderDeltaSpan(uncovDelta),
          ]),
          covShowRawCounts && uncovChanged
            ? el('span', { className: 'cov-num-sub', text: 'was ' + fmtCovNum(a.uncoveredBranchesBefore) })
            : null,
        ]),
      ]));
    }
    areaTable.appendChild(areaBody);

    ws.appendChild(el('section', { className: 'cov-section' }, [
      el('div', { className: 'cov-sec-head' }, [
        el('h3', { className: 'cov-sec-title', text: 'JS Executed Summary by Area (V8, incl. setup)' }),
        el('span', {
          className: 'cov-sec-legend',
          text: 'Deltas in percentage points (pp) · Uncovered: ✓ fewer, ! more · Unchanged omitted',
        }),
      ]),
      el('div', {
        className: 'cov-table-wrap',
        tabindex: '0',
        role: 'region',
        'aria-label': 'JS Executed Summary by Area',
      }, [areaTable]),
    ]));

    // 2. Unified File Inventory (all in-scope files in ONE table with Kind column)
    const headRefMap = new Map();
    for (const f of (cov && (cov.files || cov.components)) || []) {
      headRefMap.set(f.file, f);
    }
    const buildFallbackUnifiedFiles = () => {
      if (cov && Array.isArray(cov.files) && cov.files.length > 0) {
        return cov.files.map((f) => ({
          file: f.file,
          kind: f.kind || 'feature',
          isNewFile: false,
          isRemovedFile: false,
          changed: false,
          prevStatus: null,
          status: f.status,
          before: null,
          after: f.executed,
        }));
      }
      const list = [];
      const seen = new Set();
      for (const c of (cov && cov.components) || []) {
        if (c.kind === 'shim') continue;
        seen.add(c.file);
        list.push({
          file: c.file,
          kind: c.kind || 'feature',
          isNewFile: false,
          isRemovedFile: false,
          changed: false,
          prevStatus: null,
          status: c.status,
          before: null,
          after: c.executed,
        });
      }
      for (const m of (cov && cov.monoliths) || []) {
        if (seen.has(m.file)) continue;
        seen.add(m.file);
        list.push({
          file: m.file,
          kind: m.file === 'src/App.tsx' ? 'app' : 'sync',
          isNewFile: false,
          isRemovedFile: false,
          changed: false,
          prevStatus: null,
          status: 'js-only',
          before: null,
          after: m.executed,
        });
      }
      return list.sort((a, b) => a.file.localeCompare(b.file));
    };

    const inventoryRows =
      deltaUsable && Array.isArray(delta.files) && delta.files.length > 0
        ? delta.files
        : buildFallbackUnifiedFiles();

    const changedCount = inventoryRows.filter((r) => Boolean(r.changed)).length;
    if (covFilter === null) {
      covFilter = comparisonValid && changedCount > 0 ? 'changed' : 'all';
    }
    if (!comparisonValid && covFilter === 'changed') {
      covFilter = 'all';
    }

    const tabCounts = {
      changed: changedCount,
      all: inventoryRows.length,
      uncovered: inventoryRows.filter((r) => r.status === 'uncovered' && !r.isRemovedFile).length,
      features: inventoryRows.filter((r) => r.kind === 'feature').length,
      ui: inventoryRows.filter((r) => r.kind === 'ui').length,
      sync: inventoryRows.filter((r) => r.kind === 'sync' || r.kind === 'app' || r.kind === 'helper').length,
    };

    const tabDefs = [];
    if (comparisonValid) tabDefs.push(['changed', 'Changed', tabCounts.changed]);
    tabDefs.push(
      ['all', 'All', tabCounts.all],
      ['uncovered', 'Uncovered', tabCounts.uncovered],
      ['features', 'Features', tabCounts.features],
      ['ui', 'UI', tabCounts.ui],
      ['sync', 'Sync & App', tabCounts.sync],
    );
    const tabsEl = el('div', { className: 'cov-tabs', role: 'group', 'aria-label': 'Filter coverage files' });
    for (const [key, label, cnt] of tabDefs) {
      tabsEl.appendChild(el('button', {
        type: 'button',
        className: 'cov-tab' + (covFilter === key ? ' active' : ''),
        'aria-pressed': String(covFilter === key),
        'data-focus-key': 'cov-tab-' + key,
        onclick: () => {
          clearCovSearchAnnounceTimer();
          covFilter = key;
          renderWorkspace();
        },
      }, [
        el('span', { text: label }),
        el('span', { className: 'cov-tab-count', text: ' (' + cnt + ')' }),
      ]));
    }

    const q = searchQuery.trim().toLowerCase();
    const visibleRows = inventoryRows.filter((r) => {
      const kindLabel = COV_KIND_LABELS[r.kind] || r.kind || '';
      if (q && !r.file.toLowerCase().includes(q) && !kindLabel.toLowerCase().includes(q)) return false;
      if (covFilter === 'changed') return Boolean(r.changed);
      if (covFilter === 'uncovered') return r.status === 'uncovered' && !r.isRemovedFile;
      if (covFilter === 'features') return r.kind === 'feature';
      if (covFilter === 'ui') return r.kind === 'ui';
      if (covFilter === 'sync') return r.kind === 'sync' || r.kind === 'app' || r.kind === 'helper';
      return true;
    });

    lastCovVisibleCount = visibleRows.length;

    const invTable = el('table', { className: 'cov-table' });
    invTable.appendChild(el('thead', {}, [
      el('tr', {}, [
        el('th', { scope: 'col', text: 'File' }),
        el('th', { scope: 'col', text: 'Kind' }),
        el('th', { scope: 'col', text: 'Status' }),
        el('th', { scope: 'col', text: 'Scenarios' }),
        el('th', { scope: 'col', text: 'Branches', className: 'cov-num' }),
        el('th', { scope: 'col', text: 'Lines', className: 'cov-num' }),
      ]),
    ]));
    const invBody = el('tbody');
    if (visibleRows.length === 0) {
      const emptyMsg = q
        ? 'No files match "' + searchQuery.trim() + '" in this filter.'
        : covFilter === 'changed' && changedCount === 0
          ? 'No coverage changes between Before and After.'
          : 'No files match this filter.';
      const emptyCellChildren = [el('span', { text: emptyMsg })];
      if (q) {
        if (covFilter !== 'all') {
          const allMatches = inventoryRows.filter((r) => {
            const kindLabel = COV_KIND_LABELS[r.kind] || r.kind || '';
            return r.file.toLowerCase().includes(q) || kindLabel.toLowerCase().includes(q);
          }).length;
          if (allMatches > 0) {
            emptyCellChildren.push(
              el('button', {
                type: 'button',
                className: 'btn',
                text: 'Show ' + allMatches + ' ' + (allMatches === 1 ? 'match' : 'matches') + ' in All',
                onclick: () => {
                  clearCovSearchAnnounceTimer();
                  covFilter = 'all';
                  renderWorkspace();
                  const allTab = document.querySelector('[data-focus-key="cov-tab-all"]');
                  if (allTab && typeof allTab.focus === 'function') allTab.focus();
                },
              }),
            );
          }
        }
        emptyCellChildren.push(
          el('button', {
            type: 'button',
            className: 'btn',
            text: 'Clear search',
            onclick: () => {
              clearCovSearchAnnounceTimer();
              searchQuery = '';
              const sEl = document.getElementById('search-input');
              if (sEl) sEl.value = '';
              renderWorkspace();
              if (sEl && typeof sEl.focus === 'function') sEl.focus();
            },
          }),
        );
      } else if (covFilter === 'changed' && changedCount === 0 && inventoryRows.length > 0) {
        emptyCellChildren.push(
          el('button', {
            type: 'button',
            className: 'btn',
            text: 'Show all files',
            onclick: () => {
              clearCovSearchAnnounceTimer();
              covFilter = 'all';
              renderWorkspace();
              const allTab = document.querySelector('[data-focus-key="cov-tab-all"]');
              if (allTab && typeof allTab.focus === 'function') allTab.focus();
            },
          }),
        );
      }
      invBody.appendChild(el('tr', {}, [
        el('td', {
          colspan: '6',
          className: 'cov-empty-cell',
        }, [el('div', { className: 'cov-empty-row' }, emptyCellChildren)]),
      ]));
    }
    for (const r of visibleRows) {
      const headRef = headRefMap.get(r.file);
      const primaryIn = (headRef && headRef.primaryIn) || [];
      const visibleIn = (headRef && headRef.visibleIn) || [];
      const scenList = primaryIn.length > 0 ? primaryIn : visibleIn;

      const chips = el('div', { className: 'cov-chips' });
      const shown = scenList.slice(0, 5);
      for (const ref of shown) {
        if (scenarioById.has(ref.id)) {
          chips.appendChild(el('button', {
            type: 'button',
            className: 'cov-chip',
            title: 'Open ' + ref.id + ' in Focus mode: ' + ref.title,
            'aria-label': 'Open screen ' + ref.id + ': ' + ref.title,
            text: ref.id,
            onclick: () => jumpToScenarioFocus(ref),
          }));
        } else {
          chips.appendChild(el('span', {
            className: 'cov-chip',
            'aria-disabled': 'true',
            style: 'opacity:0.65;cursor:default;',
            title: ref.id + ' not included in this filtered gallery',
            text: ref.id,
          }));
        }
      }
      if (scenList.length > 5) {
        chips.appendChild(el('span', { style: 'font-size:11px;color:var(--muted);align-self:center;', text: '+' + (scenList.length - 5) }));
      }
      if (scenList.length === 0) {
        chips.appendChild(el('span', { style: 'font-size:12px;color:var(--muted);', text: '—' }));
      }

      const statusNodes = [];
      const statusChanged = Boolean(comparisonValid && r.prevStatus && r.prevStatus !== r.status && !r.isNewFile);
      if (r.isRemovedFile) {
        statusNodes.push(el('span', { className: 'cov-st-inline cov-st-uncovered', text: '\u2212 Removed' }));
      } else {
        const meta = covStatusMeta(r.status);
        if (statusChanged) {
          const prevMeta = covStatusMeta(r.prevStatus);
          statusNodes.push(el('span', { className: 'cov-st-from', text: prevMeta.label }));
          statusNodes.push(el('span', { className: 'cov-st-arrow', 'aria-hidden': 'true', text: '→' }));
          statusNodes.push(el('span', { className: 'sr-only', text: ' changed to ' }));
        }
        statusNodes.push(el('span', { className: 'cov-st-inline ' + meta.cls }, [
          el('span', { 'aria-hidden': 'true', text: meta.symbol }),
          el('span', { text: meta.label }),
        ]));
      }

      let extraFileNoteNode = null;
      if (comparisonValid && r.changed && !r.isNewFile && !r.isRemovedFile && !statusChanged) {
        const brD = calcCovMetricDelta(r.before && r.before.branches, r.after && r.after.branches, '');
        const lnD = calcCovMetricDelta(r.before && r.before.lines, r.after && r.after.lines, '');
        if (!brD && !lnD) {
          const fnD = calcCovMetricDelta(r.before && r.before.functions, r.after && r.after.functions, '');
          extraFileNoteNode = fnD
            ? el('span', { className: 'cov-file-note', style: 'position:relative;' }, [
                el('span', { 'aria-hidden': 'true', text: '(functions ' + fnD.symbol + ' ' + fnD.text + ' pp)' }),
                el('span', { className: 'sr-only', text: ' functions ' + fnD.sr }),
              ])
            : el('span', { className: 'cov-file-note', text: '(counts changed)' });
        }
      }

      invBody.appendChild(el('tr', {
        className: r.isNewFile ? 'cov-row-added' : r.isRemovedFile ? 'cov-row-removed' : '',
      }, [
        buildFileCell(r.file, r.isNewFile, r.isRemovedFile, extraFileNoteNode),
        el('td', {}, [el('span', { className: 'cov-kind-text', text: COV_KIND_LABELS[r.kind] || r.kind })]),
        el('td', {}, statusNodes),
        el('td', {}, [chips]),
        buildCovMetricCell(r.before && r.before.branches, r.after && r.after.branches, comparisonValid),
        buildCovMetricCell(r.before && r.before.lines, r.after && r.after.lines, comparisonValid),
      ]));
    }
    invTable.appendChild(invBody);

    const activeCount = inventoryRows.filter((r) => !r.isRemovedFile).length;
    const removedCount = inventoryRows.length - activeCount;
    const invHeading =
      removedCount > 0
        ? 'Component & File Inventory (' + activeCount + ' in-scope, ' + removedCount + ' removed)'
        : 'Component & File Inventory (' + inventoryRows.length + ' in-scope files)';

    ws.appendChild(el('section', { className: 'cov-section' }, [
      el('div', { className: 'cov-sec-head' }, [
        el('h3', { className: 'cov-sec-title', text: invHeading }),
      ]),
      tabsEl,
      el('div', {
        className: 'cov-table-wrap',
        tabindex: '0',
        role: 'region',
        'aria-label': 'Component and File Inventory',
      }, [invTable]),
    ]));

    const covFooterText =
      MANIFEST.coverageHtmlPath === null
        ? 'Vitest V8 HTML report: coverage/index.html (Visual V8 HTML report omitted on this run)'
        : 'Full HTML reports (never merged — different transforms): Visual V8 → ' +
          (MANIFEST.coverageHtmlPath || 'coverage-visual/html/index.html') +
          ' · Vitest V8 → coverage/index.html';
    ws.appendChild(el('p', {
      className: 'flow-summary',
      text: covFooterText,
    }));

    if (activeFocusKey) {
      const restored = ws.querySelector('[data-focus-key="' + escSel(activeFocusKey) + '"]');
      if (restored && !restored.disabled && typeof restored.focus === 'function') {
        restored.focus();
      }
    }
  };

  const renderWorkspace = () => {
    const ws = document.getElementById('workspace');
    // Capture focus key BEFORE ws.replaceChildren() detaches the focused workspace control
    const activeFocusKey =
      ws.contains(document.activeElement) && document.activeElement && document.activeElement.getAttribute
        ? document.activeElement.getAttribute('data-focus-key')
        : null;
    ws.replaceChildren();

    if (activeScope === 'smart:coverage') {
      renderCoverageWorkspace(ws, activeFocusKey);
      return;
    }

    if (MANIFEST.summary && MANIFEST.summary.baseCrashed) {
      ws.appendChild(el('div', {
        className: 'ws-banner error',
        role: 'alert',
        text: '✕ Before pass crashed before completing — baseline comparison is incomplete. Inspect the After captures directly or check the workflow log.',
      }));
    } else if (MANIFEST.identicalBundle) {
      ws.appendChild(el('div', {
        className: 'ws-banner',
        role: 'status',
        text: '✓ Before and After produced an identical app bundle (0 pixel diffs — single verification pass). Side-by-Side comparison is hidden because both sides are identical.',
      }));
    }

    const isFlowScope = activeScope.startsWith('flow:');
    const fId = isFlowScope ? Number(activeScope.slice(5)) : null;
    const fMeta = fId !== null ? flowMap.get(fId) : null;
    const scopeScenarios = getScopeScenarios();
    const visible = getVisibleScenarios();

    const headerTitle = isFlowScope
      ? (fMeta ? fMeta.title : 'Flow ' + fId)
      : activeScope === 'smart:flagged'
        ? 'Flagged for Follow-Up'
        : activeScope === 'smart:new'
          ? 'Newly Added Screens'
          : 'Changed / Warnings';
    const headerSummary = isFlowScope
      ? (fMeta ? fMeta.summary : '')
      : activeScope === 'smart:flagged'
        ? 'Every screen marked Flag, Copy / i18n, or carrying a review note across all flows.'
        : activeScope === 'smart:new'
          ? 'Scenarios added on this branch compared to ' + (MANIFEST.newBaseRef || 'main') + '.'
          : 'Screens with pixel diffs, layout overflow, accessibility findings, or console errors.';

    const filterGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Filter screens' });
    const fDefs = [
      ['all', 'All (' + scopeScenarios.length + ')'],
    ];
    const newInScope = scopeScenarios.filter((s) => Boolean(s.isNew)).length;
    if (activeScope !== 'smart:new' && newInScope > 0) {
      fDefs.push(['new', '✦ New (' + newInScope + ')']);
    }
    fDefs.push(
      ['unreviewed', 'Unreviewed'],
      ['flagged', 'Flagged'],
      ['issues', 'Issues'],
    );
    for (const [key, label] of fDefs) {
      filterGroup.appendChild(
        el('button', {
          type: 'button',
          className: localFilter === key ? 'active' : '',
          'aria-pressed': String(localFilter === key),
          'data-focus-key': 'filter-' + key,
          text: label,
          onclick: () => { localFilter = key; renderWorkspace(); },
        }),
      );
    }

    const modeGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'View mode' });
    modeGroup.appendChild(el('button', {
      type: 'button',
      className: viewMode === 'grid' ? 'active' : '',
      'aria-pressed': String(viewMode === 'grid'),
      'data-focus-key': 'view-mode-grid',
      text: 'Grid',
      onclick: () => { saveViewMode('grid'); renderWorkspace(); },
    }));
    if (CAN_COMPARE) {
      modeGroup.appendChild(el('button', {
        type: 'button',
        className: viewMode === 'sbs' ? 'active' : '',
        'aria-pressed': String(viewMode === 'sbs'),
        'data-focus-key': 'view-mode-sbs',
        text: 'Compare',
        onclick: () => { saveViewMode('sbs'); renderWorkspace(); },
      }));
    }
    modeGroup.appendChild(el('button', {
      type: 'button',
      className: viewMode === 'focus' ? 'active' : '',
      'aria-pressed': String(viewMode === 'focus'),
      'data-focus-key': 'view-mode-focus',
      text: 'Focus',
      onclick: () => { saveViewMode('focus'); renderWorkspace(); },
    }));

    const isWideSbs =
      viewMode === 'sbs' ||
      (viewMode === 'focus' && focusCompareMode === 'sbs' && CAN_COMPARE) ||
      Object.values(expandedSbsCards).some(Boolean);
    ws.classList.toggle('wide-sbs', isWideSbs);

    const hasAnyOverlay = visible.some((s) =>
      getScenarioCaptures(s).some((c) => Array.isArray(c.diffRegions) && c.diffRegions.length > 0),
    );
    const wsControlChildren = [filterGroup, modeGroup];
    if (CAN_COMPARE && hasAnyOverlay) {
      wsControlChildren.push(...buildOverlayToggleButtons());
    }

    ws.appendChild(el('div', { className: 'flow-header' }, [
      el('div', {}, [
        el('h2', { text: headerTitle }),
        headerSummary ? el('p', { className: 'flow-summary', text: headerSummary }) : null,
      ]),
      el('div', { className: 'flow-controls' }, wsControlChildren),
    ]));

    // Auto-generated inline SVG Flow Map (always shown at top of each Flow)
    if (isFlowScope && scopeScenarios.length > 0) {
      const mapPanel = el('section', { className: 'map-panel' + (mapCollapsed ? ' collapsed' : '') });
      mapPanel.appendChild(el('div', { className: 'map-head' }, [
        el('div', { className: 'map-title' }, [
          el('span', { text: 'Flow Map (auto-generated from tests)' }),
          el('span', { className: 'map-hint', text: 'Click any step to jump' }),
        ]),
        el('button', {
          type: 'button',
          className: 'btn ghost',
          'aria-expanded': String(!mapCollapsed),
          'data-focus-key': 'map-toggle',
          text: mapCollapsed ? 'Expand map' : 'Collapse',
          onclick: () => {
            mapCollapsed = !mapCollapsed;
            try { localStorage.setItem(MAP_COLLAPSED_KEY, mapCollapsed ? '1' : '0'); } catch { /* ignore */ }
            renderWorkspace();
          },
        }),
      ]));
      mapPanel.appendChild(el('div', { className: 'map-body' }, [buildFlowMapSvg(fId, scopeScenarios)]));
      mapPanel.appendChild(el('div', { className: 'map-legend' }, [
        el('span', { text: 'Shapes: Pill = entry · Solid = screen · Double border = sheet/modal · Dashed (!) = error state' }),
        el('span', { text: 'Status: ○ unreviewed · ✓ OK · ⚑ flagged · ✎ copy' }),
      ]));
      ws.appendChild(mapPanel);
    }

    if (visible.length === 0) {
      const hasActiveFilter = scopeScenarios.length > 0 && (searchQuery.trim().length > 0 || localFilter !== 'all');
      const emptyMsg = hasActiveFilter
        ? 'No screens match this filter or search.'
        : activeScope === 'smart:flagged'
          ? 'Nothing flagged yet. Open any flow to review and flag screens.'
          : activeScope === 'smart:new'
            ? 'No newly added scenarios compared to ' + (MANIFEST.newBaseRef || 'main') + '.'
            : activeScope === 'smart:issues'
              ? 'All automated checks passed — zero pixel diffs, zero overflow, zero a11y issues.'
              : 'No screens match this filter or search.';
      const emptyChildren = [el('p', { style: 'margin:0;', text: emptyMsg })];
      if (hasActiveFilter) {
        emptyChildren.push(el('button', {
          type: 'button',
          className: 'btn',
          style: 'margin-top:12px;',
          text: 'Clear filters',
          onclick: () => {
            searchQuery = '';
            localFilter = 'all';
            const searchEl = document.getElementById('search-input');
            if (searchEl) searchEl.value = '';
            renderWorkspace();
          },
        }));
      }
      ws.appendChild(el('div', { className: 'empty' }, emptyChildren));
      if (activeFocusKey) {
        const restored = ws.querySelector('[data-focus-key="' + escSel(activeFocusKey) + '"]');
        if (restored && typeof restored.focus === 'function') restored.focus();
      }
      return;
    }

    if (viewMode === 'focus') {
      ws.appendChild(buildFocusView(visible));
    } else {
      const grid = el('div', { className: 'grid' + (viewMode === 'sbs' && CAN_COMPARE ? ' mode-sbs' : '') });
      visible.forEach((s, i) => grid.appendChild(buildGridCard(s, i + 1)));
      ws.appendChild(grid);
    }

    if (activeFocusKey) {
      const restored = ws.querySelector('[data-focus-key="' + escSel(activeFocusKey) + '"]');
      if (restored && !restored.disabled && typeof restored.focus === 'function') {
        restored.focus();
      } else if (activeFocusKey === 'focus-prev') {
        const nextBtn = ws.querySelector('[data-focus-key="focus-next"]');
        if (nextBtn && !nextBtn.disabled && typeof nextBtn.focus === 'function') nextBtn.focus();
      } else if (activeFocusKey === 'focus-next') {
        const prevBtn = ws.querySelector('[data-focus-key="focus-prev"]');
        if (prevBtn && !prevBtn.disabled && typeof prevBtn.focus === 'function') prevBtn.focus();
      }
    }
  };

  // Sync dynamic --topbar-h so sticky card headers never slide under a wrapped 2-row topbar
  const syncTopbarHeight = () => {
    const header = document.querySelector('.topbar');
    if (header && header.offsetHeight > 0) {
      document.documentElement.style.setProperty('--topbar-h', header.offsetHeight + 'px');
    }
  };
  let lastFocusNarrow = null;
  const checkFocusNarrowResize = () => {
    syncTopbarHeight();
    if (viewMode !== 'focus') return;
    const ws = document.getElementById('workspace');
    const nowNarrow = ws && ws.clientWidth > 0 ? ws.clientWidth <= 680 : window.innerWidth < 700;
    if (lastFocusNarrow !== null && nowNarrow !== lastFocusNarrow) {
      lastFocusNarrow = nowNarrow;
      renderWorkspace();
    } else {
      lastFocusNarrow = nowNarrow;
    }
  };
  if (typeof ResizeObserver === 'function') {
    const wsEl = document.getElementById('workspace');
    if (wsEl) new ResizeObserver(checkFocusNarrowResize).observe(wsEl);
    const headerEl = document.querySelector('.topbar');
    if (headerEl) new ResizeObserver(syncTopbarHeight).observe(headerEl);
  }
  window.addEventListener('resize', checkFocusNarrowResize);
  syncTopbarHeight();

  const renderAll = () => {
    syncOverlayBodyClass();
    updateMetaAndRail();
    renderWorkspace();
  };

  renderAll();
})();
</script>
</body>
</html>
`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(IMAGES_DIR, { recursive: true });
  mkdirSync(META_DIR, { recursive: true });

  const pwResults = loadPlaywrightResults();
  const resultFiles = walkFiles(TEST_RESULTS_DIR);
  const baseScenarioInfo = loadBaseScenarioIds(opts.compareBase, ROOT_DIR);

  const flows = existsSync(FLOWS_META_PATH)
    ? JSON.parse(readFileSync(FLOWS_META_PATH, 'utf8'))
    : [];

  const expectedScenarios = existsSync(EXPECTED_SCENARIOS_PATH)
    ? JSON.parse(readFileSync(EXPECTED_SCENARIOS_PATH, 'utf8'))
    : [];

  let baseFailedIds = new Set();
  let baseExitCode = 0;
  let baseHasResults = true;
  if (existsSync(BASE_STATUS_PATH)) {
    try {
      const baseStatus = JSON.parse(readFileSync(BASE_STATUS_PATH, 'utf8'));
      baseFailedIds = new Set(Array.isArray(baseStatus?.failedIds) ? baseStatus.failedIds : []);
      baseExitCode = typeof baseStatus?.baseExitCode === 'number' ? baseStatus.baseExitCode : 0;
      baseHasResults =
        typeof baseStatus?.hasResults === 'boolean' ? baseStatus.hasResults : true;
    } catch {
      baseFailedIds = new Set();
      baseExitCode = 1;
      baseHasResults = false;
    }
  }
  const baseCrashed = baseExitCode !== 0 && !baseHasResults;

  const expectedIds = new Set(expectedScenarios.map((e) => e.id));
  const metaFiles = existsSync(META_DIR)
    ? readdirSync(META_DIR).filter((f) => f.endsWith('.json'))
    : [];

  const metaById = new Map();
  for (const f of metaFiles) {
    const parsed = JSON.parse(readFileSync(join(META_DIR, f), 'utf8'));
    // Ignore stale or orphan metadata files that were not part of this run's expected set.
    if (expectedIds.size > 0 && !expectedIds.has(parsed.id)) continue;
    metaById.set(parsed.id, { ...parsed, hasMeta: true });
  }

  const emptyMetrics = {
    overflowPx: 0,
    maxRightOverflowPx: 0,
    axeViolations: 0,
    undersizedTouchTargets: 0,
    consoleErrors: [],
  };

  for (const exp of expectedScenarios) {
    if (!metaById.has(exp.id)) {
      metaById.set(exp.id, {
        ...exp,
        hasMeta: false,
        viewport: '393x852',
        theme: 'light',
        imagePath: null,
        tallImagePath: null,
        metrics: emptyMetrics,
        capturedAt: '',
      });
    }
  }

  const scenarios = [...metaById.values()]
    .sort((a, b) => (a.flow - b.flow) || ((a.order ?? 9999) - (b.order ?? 9999)) || a.id.localeCompare(b.id))
    .map((meta) => {
      const { hasMeta, ...cleanMeta } = meta;
      const pw = pwResults.get(cleanMeta.id);
      const baseImagePath = copyDiffAttachment(resultFiles, cleanMeta.id, 'expected', `${cleanMeta.id}--base.png`);
      const diffImagePath = copyDiffAttachment(resultFiles, cleanMeta.id, 'diff', `${cleanMeta.id}--diff.png`);
      const tallBaseImagePath = cleanMeta.tallModal
        ? copyDiffAttachment(resultFiles, `${cleanMeta.id}--tall`, 'expected', `${cleanMeta.id}--tall--base.png`)
        : null;
      const tallDiffImagePath = cleanMeta.tallModal
        ? copyDiffAttachment(resultFiles, `${cleanMeta.id}--tall`, 'diff', `${cleanMeta.id}--tall--diff.png`)
        : null;

      const hasBaseline =
        existsSync(resolve(BASELINES_PROJECT_DIR, `${cleanMeta.id}.png`)) &&
        (!cleanMeta.tallModal ||
          existsSync(resolve(BASELINES_PROJECT_DIR, `${cleanMeta.id}--tall.png`)));
      const isNew = computeScenarioIsNew(cleanMeta.id, baseScenarioInfo.ids);
      const diffStatus = classifyScenarioDiffStatus({
        mode: opts.mode,
        hasMeta,
        pwResult: pw,
        baseFailed: baseFailedIds.has(cleanMeta.id) || baseCrashed,
        isNew,
        hasBaseline,
        identicalBundle: Boolean(opts.identicalBundle),
      });
      const diffPixels = diffStatus === 'changed' ? pw?.diffPixels || 0 : 0;
      const captures = buildScenarioCaptures({
        diffStatus,
        imagePath: cleanMeta.imagePath,
        baseImagePath,
        diffImagePath,
        tallImagePath: cleanMeta.tallImagePath,
        tallBaseImagePath,
        tallDiffImagePath,
        tallModal: Boolean(cleanMeta.tallModal),
        primaryDiffPixels: diffPixels,
        galleryDir: GALLERY_DIR,
      });

      return {
        ...cleanMeta,
        isNew,
        diffStatus,
        diffPixels,
        baseImagePath,
        diffImagePath,
        tallBaseImagePath,
        tallDiffImagePath,
        captures,
        errorSummary: pw?.errorSummary || '',
      };
    });

  const hasTokens = (raw) =>
    typeof raw === 'string' && raw.split(',').some((t) => t.trim().length > 0);
  const isFiltered = hasTokens(opts.scenarios) || hasTokens(opts.flows);

  // Validate graph edge integrity so stale/renamed targets never silently break flowcharts
  if (!isFiltered) {
    const knownIds = new Set(scenarios.map((s) => s.id));
    const dangling = [];
    for (const s of scenarios) {
      for (const edge of s.next || []) {
        if (!knownIds.has(edge.to)) dangling.push(`${s.id} -> ${edge.to}`);
      }
    }
    if (dangling.length > 0) {
      console.warn(`[visual-gallery] WARNING: dangling flowchart edges: ${dangling.join(', ')}`);
    }
  }

  const summary = {
    total: scenarios.length,
    newCount: scenarios.filter((s) => s.isNew).length,
    same: scenarios.filter((s) => s.diffStatus === 'same').length,
    changed: scenarios.filter((s) => s.diffStatus === 'changed').length,
    newNoBaseline: scenarios.filter((s) => s.diffStatus === 'new-no-baseline').length,
    baseFailed: scenarios.filter((s) => s.diffStatus === 'base-failed').length,
    baseCrashed,
    failed: scenarios.filter((s) => s.diffStatus === 'failed').length,
    captured: scenarios.filter((s) => s.diffStatus === 'captured').length,
    axeTotal: scenarios.reduce((acc, s) => acc + (s.metrics?.axeViolations || 0), 0),
    overflowTotal: scenarios.reduce(
      (acc, s) =>
        acc + ((s.metrics?.overflowPx || 0) > 0 || (s.metrics?.maxRightOverflowPx || 0) > 1 ? 1 : 0),
      0,
    ),
    consoleErrorTotal: scenarios.reduce((acc, s) => acc + (s.metrics?.consoleErrors?.length || 0), 0),
  };

  const coverage = loadVisualCoverage(
    opts.headSha,
    opts.coverageSummary,
    Boolean(opts.coverageDelta && !opts.coverageSummary),
  );
  const extractedBaseSha =
    opts.baseSha ||
    (opts.baseRef.match(/\(([0-9a-fA-F]{7,40})\)/)?.[1] || '');
  const coverageDelta = loadVisualCoverageDelta(opts.coverageDelta, {
    baseSha: extractedBaseSha,
    headSha: opts.headSha,
  });

  const fallbackBaseLabel = opts.baseRef
    ? sanitizeLabel(
        opts.baseRef
          .replace(/^origin\//, '')
          .replace(/\s*\(([0-9a-fA-F]{7,40})\)$/, ' · $1'),
      )
    : '';
  const fallbackHeadLabel = opts.headSha
    ? sanitizeLabel(
        opts.headSha.endsWith('-dirty')
          ? `${opts.headSha.slice(0, -'-dirty'.length)} + uncommitted changes`
          : opts.headSha,
      )
    : '';

  const resolvedCoverageHtmlPath =
    opts.coverageHtmlPath === 'none'
      ? null
      : opts.coverageHtmlPath
        ? opts.coverageHtmlPath
        : coverage
          ? 'coverage-visual/html/index.html'
          : null;

  const manifest = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    mode: opts.mode,
    filtered: isFiltered,
    identicalBundle: Boolean(opts.identicalBundle),
    captureBundle: opts.captureBundle || 'minified',
    coverageHtmlPath: resolvedCoverageHtmlPath,
    baseRef: opts.baseRef,
    baseDisplayLabel: opts.baseLabel || fallbackBaseLabel,
    newBaseRef: baseScenarioInfo.baseRef,
    headSha: opts.headSha,
    headDisplayLabel: opts.headLabel || fallbackHeadLabel,
    baseBuildId: opts.baseBuildId,
    headBuildId: opts.headBuildId,
    viewport: '393x852',
    theme: 'light',
    summary,
    coverage,
    coverageDelta,
    flows,
    scenarios,
  };

  writeFileSync(resolve(GALLERY_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeFileSync(resolve(GALLERY_DIR, 'index.html'), buildHtml(manifest), 'utf8');

  console.log(
    `[visual-gallery] Wrote ${flows.length} flows / ${summary.total} scenarios -> manifest.json & index.html (same=${summary.same}, changed=${summary.changed}, newNoBaseline=${summary.newNoBaseline}, baseFailed=${summary.baseFailed}, failed=${summary.failed}, captured=${summary.captured}, new=${summary.newCount}, axe=${summary.axeTotal}, overflow=${summary.overflowTotal}, consoleErrors=${summary.consoleErrorTotal})`,
  );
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
  main();
}
