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

function parseArgs(argv) {
  const opts = {
    mode: 'gallery',
    baseRef: '',
    compareBase: '',
    headSha: '',
    baseBuildId: '',
    headBuildId: '',
    scenarios: '',
    flows: '',
    identicalBundle: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--base-ref=')) opts.baseRef = arg.slice('--base-ref='.length);
    else if (arg.startsWith('--compare-base=')) opts.compareBase = arg.slice('--compare-base='.length);
    else if (arg.startsWith('--head-sha=')) opts.headSha = arg.slice('--head-sha='.length);
    else if (arg.startsWith('--base-build-id=')) opts.baseBuildId = arg.slice('--base-build-id='.length);
    else if (arg.startsWith('--head-build-id=')) opts.headBuildId = arg.slice('--head-build-id='.length);
    else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else if (arg.startsWith('--flows=')) opts.flows = arg.slice('--flows='.length);
    else if (arg === '--identical-bundle=1') opts.identicalBundle = true;
  }
  return opts;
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

function loadVisualCoverage(headSha) {
  if (!existsSync(COVERAGE_SUMMARY_PATH)) return null;
  try {
    const cov = JSON.parse(readFileSync(COVERAGE_SUMMARY_PATH, 'utf8'));
    const isDirty = Boolean(headSha && headSha.endsWith('-dirty'));
    const shaMismatch = Boolean(headSha && cov.headSha && cov.headSha !== headSha);
    const stale = !cov.complete || shaMismatch || isDirty;
    return { ...cov, isDirty, shaMismatch, stale };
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

function buildHtml(manifest) {
  const serialized = escapeJsonForScript(manifest);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>RozdelMúdro Visual Review Workbench</title>
<style>
  :root {
    --bg: #f1f5f9;
    --surface: #ffffff;
    --subtle: #f8fafc;
    --panel-tint: #eef2f7;
    --border: #cbd5e1;
    --input-border: #64748b;
    --text: #0f172a;
    --muted: #475569;
    --accent: #15803d;
    --accent-hover: #166534;
    --accent-soft: #dcfce7;
    --accent-text: #14532d;
    --danger: #be123c;
    --danger-soft: #ffe4e6;
    --danger-hover: #fecdd3;
    --warn: #b45309;
    --warn-soft: #fef3c7;
    --info: #0369a1;
    --info-soft: #e0f2fe;
    --info-border: #0284c7;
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

  /* Compact 1-row top app bar */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    height: var(--topbar-h);
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand { min-width: 0; display: flex; align-items: baseline; gap: 10px; }
  .brand h1 { margin: 0; font-size: 15px; font-weight: 700; white-space: nowrap; }
  .brand-meta {
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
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

  .toast {
    font-size: 12px;
    font-weight: 600;
    color: var(--accent-text);
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    padding: 3px 9px;
    border-radius: 999px;
    display: none;
  }
  .toast.show { display: inline-flex; }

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
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--panel-tint);
    color: var(--muted);
    font-weight: 600;
  }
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
    border: 1px solid var(--input-border);
    border-radius: 9px;
    overflow: hidden;
    background: var(--surface);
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
  }
  .segmented button + button { border-left: 1px solid var(--border); }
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

  /* Grid Mode */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 20px;
    align-items: start;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 4px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    scroll-margin-top: calc(var(--topbar-h) + 18px);
    transition: box-shadow 180ms ease;
  }
  .card.state-ok { border-left-color: var(--accent); }
  .card.state-flag { border-left-color: var(--danger); background: #fffcfd; }
  .card.state-i18n { border-left-color: var(--info-border); background: #f8fcff; }
  .card.highlight { box-shadow: 0 0 0 3px var(--info-border); }
  .card-head {
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
  }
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
    border: 1px solid var(--border);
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
    border: 1px solid var(--border);
    background: var(--panel-tint);
    cursor: zoom-in;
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
    max-width: 340px;
    height: auto;
    display: block;
    border-radius: 6px;
    box-shadow: 0 3px 12px rgba(15, 23, 42, 0.14);
    background: #fff;
  }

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

  /* Focus Mode (Spotlight + Inspector) */
  .focus-shell {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(300px, 0.85fr);
    gap: 20px;
    align-items: start;
  }
  .spotlight-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .spotlight-toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
  .spotlight-canvas {
    background: var(--panel-tint);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    gap: 14px;
    flex-wrap: wrap;
  }
  .spotlight-frame { display: flex; flex-direction: column; align-items: center; gap: 6px; max-width: 100%; }
  .spotlight-frame-label { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .spotlight-frame img {
    width: 100%;
    max-width: 393px;
    height: auto;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.16);
    background: #fff;
    cursor: zoom-in;
  }
  .inspector {
    position: sticky;
    top: calc(var(--topbar-h) + 16px);
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 4px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .inspector.state-ok { border-left-color: var(--accent); }
  .inspector.state-flag { border-left-color: var(--danger); }
  .inspector.state-i18n { border-left-color: var(--info-border); }
  .crumb { font-size: 12px; color: var(--muted); font-weight: 600; }
  .inspector h3 { margin: 2px 0 4px; font-size: 18px; }
  .journey-links { display: flex; flex-direction: column; gap: 6px; }
  .journey-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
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

  /* Zoom Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.8);
    display: none;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    padding: 24px;
    z-index: 80;
  }
  .modal-backdrop.open { display: flex; }
  .modal-content { background: var(--surface); border-radius: 12px; padding: 12px; max-width: 96vw; }
  .modal-caption { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; font-size: 13px; font-weight: 700; }
  .modal-content img { display: block; max-width: 90vw; height: auto; cursor: zoom-out; border-radius: 6px; }

  /* Coverage View */
  .cov-banner { border: 1px solid #d97706; border-left: 4px solid #b45309; background: #fef3c7; color: #78350f; border-radius: 8px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }
  .cov-banner.info { border-color: #0284c7; border-left-color: #0369a1; background: #e0f2fe; color: #0c4a6e; }
  .cov-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .cov-kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
  .cov-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .cov-kpi-val { font-size: 22px; font-weight: 800; margin: 4px 0 2px; color: var(--text); }
  .cov-kpi-sub { font-size: 11px; color: var(--muted); }
  .cov-section-title { font-size: 14px; font-weight: 700; margin: 18px 0 8px; }
  .cov-table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-x: auto; margin-bottom: 16px; }
  .cov-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .cov-table th { text-align: left; padding: 8px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); background: #f8fafc; border-bottom: 1px solid var(--border); white-space: nowrap; }
  .cov-table td { padding: 7px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
  .cov-table tr:last-child td { border-bottom: none; }
  .cov-file { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; word-break: break-word; }
  .cov-file-cell { white-space: nowrap; }
  .cov-file-name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; font-weight: 600; color: var(--text); white-space: nowrap; }
  .cov-file-dir { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: var(--muted); margin-top: 1px; white-space: nowrap; }
  .cov-num-sub { font-size: 10px; color: var(--muted); }
  .cov-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; border: 1px solid transparent; }
  .cov-pill.primary { background: #dcfce7; color: #14532d; border-color: #15803d; }
  .cov-pill.visible-only { background: #e0f2fe; color: #0c4a6e; border-color: #0284c7; }
  .cov-pill.transit-only { background: #fef3c7; color: #78350f; border-color: #d97706; border-style: dashed; }
  .cov-pill.uncovered { background: #ffe4e6; color: #9f1239; border-color: #be123c; }
  .cov-pill.test-compat-shim { background: #e2e8f0; color: #334155; border-color: #64748b; }
  .cov-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .cov-chip { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 2px 6px; border-radius: 5px; border: 1px solid #64748b; background: #fff; color: var(--text); cursor: pointer; }
  .cov-chip:hover { background: #e0f2fe; border-color: #0284c7; }
  .cov-num { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }

  @media (max-width: 960px) {
    .shell { grid-template-columns: 1fr; }
    .rail { display: none; }
    .mobile-flow-bar { display: flex; }
    .brand-meta { display: none; }
    .search-input { width: 140px; }
    .focus-shell { grid-template-columns: 1fr; }
    .inspector { position: static; }
    .workspace { padding: 14px; }
    .grid { grid-template-columns: 1fr; }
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
    <span class="toast" id="toast" role="status" aria-live="polite"></span>
    <input type="search" class="search-input" id="search-input" placeholder="Search screen..." aria-label="Search screens" />
    <button type="button" class="btn primary" id="btn-copy-md">Copy Feedback (0)</button>
    <div class="menu-wrap">
      <button type="button" class="btn" id="btn-more" aria-expanded="false" aria-haspopup="menu" aria-label="More export options">⋯</button>
      <div class="menu-popover" id="more-menu" role="menu">
        <button type="button" class="btn" id="btn-copy-json" role="menuitem">Copy Feedback (JSON)</button>
        <button type="button" class="btn" id="btn-download" role="menuitem">Download review-flags.json</button>
        <div class="menu-sep"></div>
        <button type="button" class="btn danger-outline" id="btn-clear" role="menuitem">Clear all flags</button>
      </div>
    </div>
  </div>
</header>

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
  <div class="modal-content">
    <div class="modal-caption">
      <span id="zoom-title"></span>
      <button type="button" class="btn" id="zoom-close">Close (Esc)</button>
    </div>
    <img id="zoom-img" alt="Zoomed screenshot" />
  </div>
</div>

<script>
(() => {
  const MANIFEST = ${serialized};
  const STORAGE_KEY = 'rm_visual_review_flags_v1';
  const MAP_COLLAPSED_KEY = 'rm_visual_map_collapsed_v1';
  const TAGS = ['layout', 'spacing', 'clipping', 'contrast', 'copy', 'bug'];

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

  let activeScope = orderedFlowIds.length > 0 ? 'flow:' + orderedFlowIds[0] : 'smart:flagged';
  let localFilter = 'all'; // all | unreviewed | flagged | issues
  let viewMode = 'grid';   // grid | focus
  let focusedId = null;
  let searchQuery = '';
  let clearConfirmArmed = false;
  let lastZoomTrigger = null;
  let mapCollapsed = (() => {
    try { return localStorage.getItem(MAP_COLLAPSED_KEY) === '1'; } catch { return false; }
  })();

  const loadFlags = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };
  let flags = loadFlags();
  const saveFlags = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(flags)); } catch { /* ignore */ }
  };

  const cardViewState = {};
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
  const showToast = (msg) => {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => t.classList.remove('show'), 2200);
  };

  const getStatus = (id) => (flags[id] && flags[id].status) || 'unreviewed';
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

  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied ' + label);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('Copied ' + label);
    }
  };

  const buildFeedbackItems = () =>
    MANIFEST.scenarios
      .filter((s) => isFlagged(s.id) || (flags[s.id] && String(flags[s.id].note || '').trim().length > 0))
      .map((s) => {
        const f = flags[s.id] || {};
        return {
          id: s.id,
          flow: s.flow,
          flowTitle: s.flowTitle,
          title: s.title,
          status: f.status === 'i18n' ? 'i18n' : 'flag',
          tags: Array.isArray(f.tags) ? f.tags : [],
          note: typeof f.note === 'string' ? f.note : '',
          componentFile: s.componentFile,
          imagePath: s.imagePath,
          tallImagePath: s.tallImagePath,
          diffStatus: s.diffStatus,
          diffPixels: s.diffPixels,
        };
      });

  const buildMarkdown = () => {
    const items = buildFeedbackItems();
    if (items.length === 0) return 'No flagged visual review items.';
    const lines = [
      '# Visual Review Feedback (' + MANIFEST.viewport + ' · ' + MANIFEST.theme + ' · ' + MANIFEST.mode + ')',
      '',
    ];
    for (const it of items) {
      const label = it.status === 'i18n' ? 'COPY/i18n' : 'FLAG';
      const tags = it.tags.length ? ' [' + it.tags.join(', ') + ']' : '';
      lines.push('- **' + it.id + ' (' + label + ')' + tags + '** — ' + it.title + ' _(Flow ' + it.flow + ')_');
      lines.push('  - File: \`' + it.componentFile + '\` · Image: \`' + (it.imagePath ? 'visual-gallery/' + it.imagePath : '(capture failed)') + '\`');
      if (it.note) lines.push('  - Note: ' + it.note);
    }
    return lines.join('\\n');
  };

  // Top bar bindings
  const moreBtn = document.getElementById('btn-more');
  const moreMenu = document.getElementById('more-menu');
  const closeMoreMenu = () => {
    moreMenu.classList.remove('open');
    moreBtn.setAttribute('aria-expanded', 'false');
    clearConfirmArmed = false;
    document.getElementById('btn-clear').textContent = 'Clear all flags';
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
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded review-flags.json');
    closeMoreMenu();
  });
  document.getElementById('btn-clear').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    if (!clearConfirmArmed) {
      clearConfirmArmed = true;
      btn.textContent = 'Confirm: clear all flags';
      btn.className = 'btn danger-solid';
      return;
    }
    flags = {};
    saveFlags();
    closeMoreMenu();
    renderAll();
    showToast('Cleared all flags');
  });

  document.getElementById('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderWorkspace();
  });
  document.getElementById('mobile-flow-select').addEventListener('change', (e) => {
    activeScope = e.target.value;
    localFilter = 'all';
    focusedId = null;
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderAll();
  });

  // Zoom modal with focus restore
  const zoomModal = document.getElementById('zoom-modal');
  const zoomImg = document.getElementById('zoom-img');
  const zoomTitle = document.getElementById('zoom-title');
  const openZoom = (src, title, triggerEl) => {
    lastZoomTrigger = triggerEl || document.activeElement;
    zoomImg.src = src;
    zoomTitle.textContent = title;
    zoomModal.classList.add('open');
    document.getElementById('zoom-close').focus();
  };
  const closeZoom = () => {
    zoomModal.classList.remove('open');
    if (lastZoomTrigger && typeof lastZoomTrigger.focus === 'function') {
      lastZoomTrigger.focus();
    }
  };
  document.getElementById('zoom-close').addEventListener('click', closeZoom);
  zoomModal.addEventListener('click', (e) => {
    if (e.target === zoomModal || e.target === zoomImg) closeZoom();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (zoomModal.classList.contains('open')) { closeZoom(); return; }
      if (moreMenu.classList.contains('open')) { closeMoreMenu(); moreBtn.focus(); return; }
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (zoomModal.classList.contains('open')) return;
    if (activeScope === 'smart:coverage') return;
    if (viewMode !== 'focus' || !focusedId) return;
    const list = getVisibleScenarios();
    const idx = list.findIndex((s) => s.id === focusedId);
    if (idx < 0) return;
    if (e.key === 'ArrowRight' && idx < list.length - 1) {
      focusedId = list[idx + 1].id;
      renderWorkspace();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      focusedId = list[idx - 1].id;
      renderWorkspace();
    } else if (e.key === 'o' || e.key === 'O') {
      setVerdict(focusedId, 'ok');
    } else if (e.key === 'f' || e.key === 'F') {
      setVerdict(focusedId, 'flag');
    } else if (e.key === 'c' || e.key === 'C') {
      setVerdict(focusedId, 'i18n');
    }
  });

  const getScopeScenarios = () => {
    if (activeScope === 'smart:flagged') {
      return MANIFEST.scenarios.filter((s) => isFlagged(s.id));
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

    document.getElementById('brand-meta').textContent =
      MANIFEST.viewport + ' · ' + MANIFEST.theme + ' · ' + total + ' screens · ' + MANIFEST.mode;
    document.getElementById('btn-copy-md').textContent = 'Copy Feedback (' + flaggedCount + ')';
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
          onclick: () => {
            activeScope = key;
            localFilter = 'all';
            focusedId = null;
            window.scrollTo({ top: 0, behavior: 'instant' });
            renderAll();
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
    const covBadge = MANIFEST.coverage && MANIFEST.coverage.headline
      ? MANIFEST.coverage.headline.featureVisible + '/' + MANIFEST.coverage.headline.featureTotal
      : '—';
    addSmart('smart:coverage', '◎ Coverage', covBadge, '');

    const railFlows = document.getElementById('rail-flows');
    railFlows.replaceChildren();
    const mobileSel = document.getElementById('mobile-flow-select');
    mobileSel.replaceChildren();
    mobileSel.appendChild(el('option', { value: 'smart:flagged', text: '⚑ Flagged (' + flaggedCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:new', text: '✦ New (' + newCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:issues', text: '≠ Issues (' + issuesCount + ')' }));
    mobileSel.appendChild(el('option', { value: 'smart:coverage', text: '◎ Coverage (' + covBadge + ')' }));

    for (const fId of orderedFlowIds) {
      const fMeta = flowMap.get(fId);
      const title = fMeta ? fMeta.title : 'Flow ' + fId;
      const items = MANIFEST.scenarios.filter((s) => s.flow === fId);
      const done = items.filter((s) => getStatus(s.id) !== 'unreviewed').length;
      const flg = items.filter((s) => isFlagged(s.id)).length;
      const newInFlow = items.filter((s) => Boolean(s.isNew)).length;
      const key = 'flow:' + fId;
      railFlows.appendChild(
        el('button', {
          type: 'button',
          className: 'rail-item' + (activeScope === key ? ' active' : ''),
          onclick: () => {
            activeScope = key;
            localFilter = 'all';
            focusedId = null;
            window.scrollTo({ top: 0, behavior: 'instant' });
            renderAll();
          },
        }, [
          el('span', { className: 'rail-title', text: fId + '. ' + title }),
          el('span', { className: 'rail-badges' }, [
            newInFlow > 0 ? el('span', { className: 'count-pill info', text: '+' + newInFlow }) : null,
            flg > 0 ? el('span', { className: 'count-pill flag', text: '⚑ ' + flg }) : null,
            el('span', { className: 'count-pill', text: done + '/' + items.length }),
          ]),
        ]),
      );
      mobileSel.appendChild(el('option', {
        value: key,
        text: fId + '. ' + title + ' (' + done + '/' + items.length + (newInFlow > 0 ? ' · +' + newInFlow + ' new' : '') + ')',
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
    const node = document.querySelector('g.svg-node[data-node-id="' + id + '"]');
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
      role: 'img',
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
        const card = document.querySelector('article.card[data-scenario-id="' + s.id + '"]');
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.classList.add('highlight');
          window.setTimeout(() => card.classList.remove('highlight'), 1400);
        } else {
          // If hidden by a local filter, switch filter to all first
          localFilter = 'all';
          renderWorkspace();
          const c2 = document.querySelector('article.card[data-scenario-id="' + s.id + '"]');
          if (c2) {
            c2.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
    const cur = flags[id] || { tags: [], note: '' };
    const finalStatus = cur.status === nextStatus ? 'unreviewed' : nextStatus;
    flags[id] = { ...cur, status: finalStatus };
    if (finalStatus === 'flag' || finalStatus === 'i18n') noteOpenState[id] = true;
    saveFlags();
    updateMetaAndRail();
    updateSvgNodeStatus(id);

    // If active filter or smart view excludes the updated card, re-render workspace
    if (activeScope === 'smart:flagged' || localFilter === 'unreviewed' || localFilter === 'flagged') {
      renderWorkspace();
      return;
    }

    if (viewMode === 'focus') {
      renderWorkspace();
      return;
    }

    const oldCard = document.querySelector('article.card[data-scenario-id="' + id + '"]');
    const s = scenarioById.get(id);
    if (oldCard && s) {
      const idx = Number(oldCard.getAttribute('data-seq') || '1');
      oldCard.replaceWith(buildGridCard(s, idx));
    }
  };

  const buildChecksPills = (s) => {
    const pills = [];
    const checkPills = [];
    if (s.isNew) {
      pills.push(el('span', { className: 'pill info', text: '✦ New' }));
    }
    if (s.diffStatus === 'failed') {
      checkPills.push(el('span', { className: 'pill bad', text: '✕ HEAD capture failed' }));
    } else if (s.diffStatus === 'base-failed') {
      checkPills.push(el('span', { className: 'pill bad', text: '! Base failed (no baseline)' }));
    } else if (s.diffStatus === 'new-no-baseline') {
      checkPills.push(el('span', { className: 'pill info', text: '✦ New (no baseline)' }));
    } else if (s.diffStatus === 'changed') {
      checkPills.push(el('span', { className: 'pill bad', text: '≠ diff: ' + (s.diffPixels || 'changed') + ' px' }));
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
            : '✓ Visual match · checks passed'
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

  const buildTriageControls = (s, compact) => {
    const st = getStatus(s.id);
    const f = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
    const showDetails = st === 'flag' || st === 'i18n' || Boolean(noteOpenState[s.id]) || Boolean((f.note || '').trim());

    const wrap = el('div', { className: 'triage' });
    const row = el('div', { className: 'triage-row' }, [
      el('button', {
        type: 'button',
        className: 'btn' + (st === 'ok' ? ' ok-active' : ''),
        'aria-pressed': String(st === 'ok'),
        text: compact ? '✓ OK' : '✓ OK (O)',
        onclick: () => setVerdict(s.id, 'ok'),
      }),
      el('button', {
        type: 'button',
        className: 'btn' + (st === 'flag' ? ' flag-active' : ''),
        'aria-pressed': String(st === 'flag'),
        text: compact ? '⚑ Flag' : '⚑ Flag (F)',
        onclick: () => setVerdict(s.id, 'flag'),
      }),
      el('button', {
        type: 'button',
        className: 'btn' + (st === 'i18n' ? ' i18n-active' : ''),
        'aria-pressed': String(st === 'i18n'),
        text: compact ? '✎ Copy' : '✎ Copy (C)',
        onclick: () => setVerdict(s.id, 'i18n'),
      }),
      !showDetails
        ? el('button', {
            type: 'button',
            className: 'btn ghost',
            text: '+ Note',
            onclick: () => {
              noteOpenState[s.id] = true;
              const oldCard = document.querySelector('article.card[data-scenario-id="' + s.id + '"]');
              if (oldCard) {
                const idx = Number(oldCard.getAttribute('data-seq') || '1');
                oldCard.replaceWith(buildGridCard(s, idx));
                const nextInput = document.querySelector('article.card[data-scenario-id="' + s.id + '"] textarea');
                if (nextInput) nextInput.focus();
              } else {
                renderWorkspace();
              }
            },
          })
        : null,
    ]);
    wrap.appendChild(row);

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
              const cur = flags[s.id] || { status: st === 'unreviewed' ? 'flag' : st, tags: [], note: '' };
              const list = Array.isArray(cur.tags) ? [...cur.tags] : [];
              const idx = list.indexOf(tag);
              if (idx >= 0) list.splice(idx, 1);
              else list.push(tag);
              flags[s.id] = { ...cur, tags: list };
              saveFlags();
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
        const cur = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
        // Auto-flag unreviewed cards when a note is typed so notes are never silently dropped on export
        const nextStatus = cur.status === 'unreviewed' && val.trim().length > 0 ? 'flag' : cur.status;
        const statusChanged = nextStatus !== cur.status;
        flags[s.id] = { ...cur, status: nextStatus, note: val };
        saveFlags();
        updateMetaAndRail();
        if (statusChanged) {
          updateSvgNodeStatus(s.id);
          const card = document.querySelector('article.card[data-scenario-id="' + s.id + '"]');
          if (card) {
            card.classList.remove('state-ok', 'state-i18n');
            card.classList.add('state-flag');
          }
          const insp = document.querySelector('.inspector');
          if (insp) {
            insp.classList.remove('state-ok', 'state-i18n');
            insp.classList.add('state-flag');
          }
        }
      });
      wrap.appendChild(noteBox);
    }
    return wrap;
  };

  const resolveActiveSrc = (s, view) => {
    if (view === 'tall' && s.tallImagePath) return s.tallImagePath;
    if (view === 'base' && s.baseImagePath) return s.baseImagePath;
    if (view === 'diff' && s.diffImagePath) return s.diffImagePath;
    if (view === 'tall-base' && s.tallBaseImagePath) return s.tallBaseImagePath;
    if (view === 'tall-diff' && s.tallDiffImagePath) return s.tallDiffImagePath;
    return s.imagePath;
  };

  const buildGridCard = (s, seqNum) => {
    const st = getStatus(s.id);
    const view = cardViewState[s.id] || 'head';
    const activeSrc = resolveActiveSrc(s, view);

    const toggles = el('div', { className: 'card-toggles' });
    const addT = (k, lbl) => {
      toggles.appendChild(
        el('button', {
          type: 'button',
          className: 'btn' + (view === k ? ' active' : ''),
          'aria-pressed': String(view === k),
          text: lbl,
          onclick: () => {
            cardViewState[s.id] = k;
            const old = document.querySelector('article.card[data-scenario-id="' + s.id + '"]');
            if (old) old.replaceWith(buildGridCard(s, seqNum));
          },
        }),
      );
    };
    addT('head', s.tallImagePath ? '393×852' : 'Head');
    if (s.tallImagePath) addT('tall', 'Full modal');
    if (s.baseImagePath) addT('base', 'Base');
    if (s.diffImagePath) addT('diff', 'Diff');

    const mediaNode = activeSrc
      ? el('button', {
          type: 'button',
          className: 'phone-stage-btn',
          'aria-label': 'Inspect ' + s.title,
          onclick: () => {
            focusedId = s.id;
            viewMode = 'focus';
            renderWorkspace();
          },
        }, [
          el('img', { src: activeSrc, alt: s.title, loading: 'lazy' }),
        ])
      : el('div', { className: 'capture-failed-box', role: 'alert' }, [
          el('strong', { text: '✕ HEAD capture failed' }),
          el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
        ]);

    return el('article', {
      className: 'card' + (st === 'ok' ? ' state-ok' : st === 'flag' ? ' state-flag' : st === 'i18n' ? ' state-i18n' : ''),
      'data-scenario-id': s.id,
      'data-seq': String(seqNum),
    }, [
      el('div', { className: 'card-head' }, [
        el('div', { className: 'card-top' }, [
          el('h3', { className: 'card-title', text: seqNum + '. ' + s.title }),
          el('button', {
            type: 'button',
            className: 'id-chip',
            title: s.componentFile + ' · ' + s.routeHint + ' (click to copy ID)',
            text: s.id,
            onclick: () => { void copyText(s.id, s.id); },
          }),
        ]),
        s.summary ? el('p', { className: 'card-summary', text: s.summary }) : null,
        buildChecksPills(s),
      ]),
      toggles.childNodes.length > 1 ? toggles : null,
      mediaNode,
      buildTriageControls(s, true),
    ]);
  };

  const buildFocusView = (visible) => {
    if (!focusedId || !visible.some((s) => s.id === focusedId)) {
      focusedId = visible[0].id;
    }
    const idx = visible.findIndex((s) => s.id === focusedId);
    const s = visible[idx];
    const st = getStatus(s.id);
    const view = cardViewState[s.id] || 'head';
    const activeSrc = resolveActiveSrc(s, view);

    const toolbarBtns = el('div', { className: 'flow-controls' });
    const addVT = (k, lbl) => {
      toolbarBtns.appendChild(
        el('button', {
          type: 'button',
          className: 'btn' + (view === k ? ' active' : ''),
          'aria-pressed': String(view === k),
          text: lbl,
          onclick: () => { cardViewState[s.id] = k; renderWorkspace(); },
        }),
      );
    };
    addVT('head', s.tallImagePath ? '393×852' : 'Head');
    if (s.tallImagePath) addVT('tall', 'Full modal (393×2400)');
    if (s.baseImagePath) addVT('base', 'Base');
    if (s.diffImagePath) addVT('diff', 'Diff');
    if (s.baseImagePath && s.diffImagePath) addVT('sbs', 'Side-by-Side');

    const canvas = el('div', { className: 'spotlight-canvas' });
    if (view === 'sbs' && s.baseImagePath && s.diffImagePath && s.imagePath) {
      const addFrame = (label, src) => {
        canvas.appendChild(el('div', { className: 'spotlight-frame' }, [
          el('span', { className: 'spotlight-frame-label', text: label }),
          el('img', { src, alt: label + ' ' + s.title, onclick: (e) => openZoom(src, s.title + ' (' + label + ')', e.currentTarget) }),
        ]));
      };
      addFrame('Base', s.baseImagePath);
      addFrame('Head', s.imagePath);
      addFrame('Diff', s.diffImagePath);
    } else if (activeSrc) {
      canvas.appendChild(el('div', { className: 'spotlight-frame' }, [
        el('img', {
          src: activeSrc,
          alt: s.title,
          onclick: (e) => openZoom(activeSrc, s.title + ' (' + s.id + ')', e.currentTarget),
        }),
      ]));
    } else {
      canvas.appendChild(el('div', { className: 'capture-failed-box', role: 'alert' }, [
        el('strong', { text: '✕ HEAD capture failed' }),
        el('pre', { text: s.errorSummary || 'No screenshot was produced for this scenario.' }),
      ]));
    }

    const spotlight = el('div', { className: 'spotlight-card' }, [
      el('div', { className: 'spotlight-toolbar' }, [
        toolbarBtns,
        activeSrc
          ? el('button', {
              type: 'button',
              className: 'btn',
              text: 'Zoom',
              onclick: (e) => openZoom(activeSrc, s.title + ' (' + s.id + ')', e.currentTarget),
            })
          : null,
      ]),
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
          className: 'btn',
          style: 'min-height:28px;padding:2px 8px;font-size:12px;',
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
          className: 'btn',
          style: 'min-height:28px;padding:2px 8px;font-size:12px;',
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
          disabled: idx === 0,
          text: '← Prev',
          onclick: () => { if (idx > 0) { focusedId = visible[idx - 1].id; renderWorkspace(); } },
        }),
        el('button', {
          type: 'button',
          className: 'btn primary',
          disabled: !nextUnreviewed && idx >= visible.length - 1,
          text: nextUnreviewed ? 'Next unreviewed →' : 'Next →',
          onclick: () => {
            if (nextUnreviewed && nextUnreviewed.id !== s.id) focusedId = nextUnreviewed.id;
            else if (idx < visible.length - 1) focusedId = visible[idx + 1].id;
            renderWorkspace();
          },
        }),
      ]),
      el('div', { className: 'kbd-hint', text: 'Shortcuts: O = OK · F = Flag · C = Copy · ← / → = Prev / Next' }),
      details,
    ]);

    return el('div', { className: 'focus-shell' }, [spotlight, inspector]);
  };

  let covFilter = 'all';

  const formatCovCell = (m) => {
    if (!m || !m.total) {
      return el('td', { className: 'cov-num' }, [el('div', { text: '—' }), el('div', { className: 'cov-num-sub', text: '0/0' })]);
    }
    return el('td', { className: 'cov-num' }, [
      el('div', { style: 'font-weight:600;', text: m.pct.toFixed(1) + '%' }),
      el('div', { className: 'cov-num-sub', text: m.covered + '/' + m.total }),
    ]);
  };

  const formatCovMetric = (m) => {
    if (!m || !m.total) return '— (0/0)';
    return m.pct.toFixed(1) + '% (' + m.covered + '/' + m.total + ')';
  };

  const covStatusMeta = (status) => {
    if (status === 'primary') return { symbol: '✓', label: 'Primary' };
    if (status === 'visible-only') return { symbol: '◐', label: 'Visible only' };
    if (status === 'transit-only') return { symbol: '↦', label: 'Transit only' };
    if (status === 'test-compat-shim') return { symbol: '○', label: 'Test shim' };
    return { symbol: '✕', label: 'Uncovered' };
  };

  const buildFileCell = (fullPath) => {
    const slash = fullPath.lastIndexOf('/');
    const fileName = slash >= 0 ? fullPath.slice(slash + 1) : fullPath;
    const rawDir = slash >= 0 ? fullPath.slice(0, slash) : '';
    let dirLabel = rawDir ? rawDir + '/' : '';
    if (rawDir === 'src/components') dirLabel = 'components/';
    else if (rawDir.startsWith('src/components/')) dirLabel = rawDir.slice('src/components/'.length) + '/';
    return el('td', { className: 'cov-file-cell', title: fullPath }, [
      el('div', { className: 'cov-file-name', text: fileName }),
      dirLabel ? el('div', { className: 'cov-file-dir', text: dirLabel }) : null,
    ]);
  };

  const jumpToScenarioFocus = (scenarioRef) => {
    activeScope = 'flow:' + scenarioRef.flow;
    localFilter = 'all';
    viewMode = 'focus';
    focusedId = scenarioRef.id;
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderAll();
  };

  const renderCoverageWorkspace = (ws) => {
    const cov = MANIFEST.coverage;
    ws.appendChild(el('div', { className: 'flow-header' }, [
      el('div', {}, [
        el('h2', { text: 'Visual & JS Coverage' }),
        el('p', {
          className: 'flow-summary',
          text: 'Visible at Capture (React Fiber DOM) is tracked strictly separately from JS Executed (Playwright V8, incl. driver setup).',
        }),
      ]),
    ]));

    if (!cov) {
      ws.appendChild(el('div', {
        className: 'cov-banner info',
        text: 'No visual coverage report found yet. Run "npm run visual:coverage" and then "npm run visual:gallery" to populate this panel.',
      }));
      return;
    }

    if (cov.stale || !cov.complete || MANIFEST.filtered) {
      const reasons = [];
      if (MANIFEST.filtered) reasons.push('this gallery is a filtered run (--scenarios/--flows)');
      if (!cov.complete) reasons.push('coverage run was partial (' + cov.capturedCount + '/' + cov.totalScenarios + ' scenarios, failed=' + (cov.failedCount || 0) + ')');
      if (cov.shaMismatch) reasons.push('coverage SHA (' + cov.headSha + ') differs from gallery SHA (' + MANIFEST.headSha + ')');
      if (cov.isDirty) reasons.push('working tree had uncommitted changes (' + MANIFEST.headSha + ')');
      ws.appendChild(el('div', {
        className: 'cov-banner',
        text: '! Coverage may be stale or incomplete: ' + reasons.join('; ') + '. Run full "npm run visual:coverage".',
      }));
    }

    const totalArea = (cov.areas || []).find((a) => a.area === 'Total (visual scope)');
    const kpis = el('div', { className: 'cov-kpis' }, [
      el('div', { className: 'cov-kpi' }, [
        el('div', { className: 'cov-kpi-label', text: 'Visible at Capture (Features)' }),
        el('div', { className: 'cov-kpi-val', text: cov.headline.featureVisible + ' / ' + cov.headline.featureTotal }),
        el('div', { className: 'cov-kpi-sub', text: 'Live non-UI components (excl. test shim)' }),
      ]),
      el('div', { className: 'cov-kpi' }, [
        el('div', { className: 'cov-kpi-label', text: 'Primary Targeted' }),
        el('div', { className: 'cov-kpi-val', text: cov.headline.featurePrimary + ' / ' + cov.headline.featureTotal }),
        el('div', { className: 'cov-kpi-sub', text: 'Explicit scenario componentFile targets' }),
      ]),
      el('div', { className: 'cov-kpi' }, [
        el('div', { className: 'cov-kpi-label', text: 'UI Primitives Visible' }),
        el('div', { className: 'cov-kpi-val', text: cov.headline.uiVisible + ' / ' + cov.headline.uiTotal }),
        el('div', { className: 'cov-kpi-sub', text: 'src/components/ui/*.tsx' }),
      ]),
      el('div', { className: 'cov-kpi' }, [
        el('div', { className: 'cov-kpi-label', text: 'JS Executed Branches (incl. setup)' }),
        el('div', { className: 'cov-kpi-val', text: totalArea && totalArea.branches ? totalArea.branches.pct.toFixed(1) + '%' : '—' }),
        el('div', { className: 'cov-kpi-sub', text: totalArea && totalArea.branches ? totalArea.branches.covered + ' / ' + totalArea.branches.total + ' (separate from capture)' : '' }),
      ]),
    ]);
    ws.appendChild(kpis);

    // Filter pills
    const filterDefs = [
      ['all', 'All'],
      ['uncovered', 'Uncovered'],
      ['transit-only', 'Transit-Only'],
      ['visible-only', 'Visible Only'],
      ['primary', 'Primary'],
      ['ui', 'UI Primitives'],
      ['sync', 'Sync & App'],
    ];
    const filterGroup = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Filter coverage items' });
    for (const [key, label] of filterDefs) {
      filterGroup.appendChild(el('button', {
        type: 'button',
        className: covFilter === key ? 'active' : '',
        'aria-pressed': String(covFilter === key),
        text: label,
        onclick: () => { covFilter = key; renderWorkspace(); },
      }));
    }
    ws.appendChild(el('div', { style: 'margin-bottom:14px;' }, [filterGroup]));

    const q = searchQuery.trim().toLowerCase();

    if (covFilter !== 'sync') {
      const rows = (cov.components || []).filter((c) => {
        if (q && !c.file.toLowerCase().includes(q)) return false;
        if (covFilter === 'ui') return c.kind === 'ui';
        if (covFilter === 'uncovered') return c.status === 'uncovered';
        if (covFilter === 'transit-only') return c.status === 'transit-only';
        if (covFilter === 'visible-only') return c.status === 'visible-only';
        if (covFilter === 'primary') return c.status === 'primary';
        return true;
      });

      const table = el('table', { className: 'cov-table' });
      table.appendChild(el('thead', {}, [
        el('tr', {}, [
          el('th', { text: 'Component' }),
          el('th', { text: 'Status' }),
          el('th', { text: 'Scenarios' }),
          el('th', { text: 'Branches', className: 'cov-num' }),
          el('th', { text: 'Lines', className: 'cov-num' }),
        ]),
      ]));
      const tbody = el('tbody');
      if (rows.length === 0) {
        tbody.appendChild(el('tr', {}, [
          el('td', { colspan: '5', style: 'color:var(--muted);padding:14px;', text: 'No components match this filter or search.' }),
        ]));
      }
      for (const c of rows) {
        const meta = covStatusMeta(c.status);
        const chips = el('div', { className: 'cov-chips' });
        const list = c.primaryIn.length > 0 ? c.primaryIn : c.visibleIn;
        const shown = list.slice(0, 6);
        for (const ref of shown) {
          chips.appendChild(el('button', {
            type: 'button',
            className: 'cov-chip',
            title: 'Open ' + ref.id + ' in Focus mode: ' + ref.title,
            text: ref.id,
            onclick: () => jumpToScenarioFocus(ref),
          }));
        }
        if (list.length > 6) {
          chips.appendChild(el('span', { style: 'font-size:11px;color:var(--muted);align-self:center;', text: '+' + (list.length - 6) + ' more' }));
        }
        if (list.length === 0) {
          chips.appendChild(el('span', { style: 'font-size:11px;color:var(--muted);', text: '—' }));
        }

        tbody.appendChild(el('tr', {}, [
          buildFileCell(c.file),
          el('td', {}, [el('span', { className: 'cov-pill ' + c.status, text: meta.symbol + ' ' + meta.label })]),
          el('td', {}, [chips]),
          formatCovCell(c.executed && c.executed.branches),
          formatCovCell(c.executed && c.executed.lines),
        ]));
      }
      table.appendChild(tbody);
      ws.appendChild(el('div', { className: 'cov-table-wrap' }, [table]));
    }

    // Area & Monolith summary tables
    ws.appendChild(el('h3', { className: 'cov-section-title', text: 'JS Executed Summary by Area (V8, incl. driver setup)' }));
    const areaTable = el('table', { className: 'cov-table' });
    areaTable.appendChild(el('thead', {}, [
      el('tr', {}, [
        el('th', { text: 'Area' }),
        el('th', { text: 'Files', className: 'cov-num' }),
        el('th', { text: 'Lines', className: 'cov-num' }),
        el('th', { text: 'Functions', className: 'cov-num' }),
        el('th', { text: 'Branches', className: 'cov-num' }),
        el('th', { text: 'Uncovered', className: 'cov-num' }),
      ]),
    ]));
    const areaBody = el('tbody');
    for (const a of (cov.areas || [])) {
      areaBody.appendChild(el('tr', {}, [
        el('td', { className: 'cov-file', text: a.area }),
        el('td', { className: 'cov-num', text: String(a.files) }),
        el('td', { className: 'cov-num', text: formatCovMetric(a.lines) }),
        el('td', { className: 'cov-num', text: formatCovMetric(a.functions) }),
        el('td', { className: 'cov-num', text: formatCovMetric(a.branches) }),
        el('td', { className: 'cov-num', text: String(a.uncoveredBranches) }),
      ]));
    }
    areaTable.appendChild(areaBody);
    ws.appendChild(el('div', { className: 'cov-table-wrap' }, [areaTable]));

    ws.appendChild(el('h3', { className: 'cov-section-title', text: 'Core Monoliths (Sync & App)' }));
    const monoTable = el('table', { className: 'cov-table' });
    monoTable.appendChild(el('thead', {}, [
      el('tr', {}, [
        el('th', { text: 'File' }),
        el('th', { text: 'Lines', className: 'cov-num' }),
        el('th', { text: 'Functions', className: 'cov-num' }),
        el('th', { text: 'Branches', className: 'cov-num' }),
      ]),
    ]));
    const monoBody = el('tbody');
    for (const m of (cov.monoliths || []).filter((x) => !q || x.file.toLowerCase().includes(q))) {
      monoBody.appendChild(el('tr', {}, [
        buildFileCell(m.file),
        formatCovCell(m.executed && m.executed.lines),
        formatCovCell(m.executed && m.executed.functions),
        formatCovCell(m.executed && m.executed.branches),
      ]));
    }
    monoTable.appendChild(monoBody);
    ws.appendChild(el('div', { className: 'cov-table-wrap' }, [monoTable]));

    ws.appendChild(el('p', {
      className: 'flow-summary',
      text: 'Full HTML reports (never merged — different transforms): Visual V8 → coverage-visual/html/index.html · Vitest V8 → coverage/index.html',
    }));
  };

  const renderWorkspace = () => {
    const ws = document.getElementById('workspace');
    ws.replaceChildren();

    if (activeScope === 'smart:coverage') {
      renderCoverageWorkspace(ws);
      return;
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
          : 'Changed Screens & Warnings';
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
      text: 'Grid',
      onclick: () => { viewMode = 'grid'; renderWorkspace(); },
    }));
    modeGroup.appendChild(el('button', {
      type: 'button',
      className: viewMode === 'focus' ? 'active' : '',
      'aria-pressed': String(viewMode === 'focus'),
      text: 'Focus',
      onclick: () => { viewMode = 'focus'; renderWorkspace(); },
    }));

    ws.appendChild(el('div', { className: 'flow-header' }, [
      el('div', {}, [
        el('h2', { text: headerTitle }),
        headerSummary ? el('p', { className: 'flow-summary', text: headerSummary }) : null,
      ]),
      el('div', { className: 'flow-controls' }, [filterGroup, modeGroup]),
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
      ws.appendChild(el('div', {
        className: 'empty',
        text: activeScope === 'smart:flagged'
          ? 'Nothing flagged yet. Pick a flow on the left and mark any issue you spot.'
          : activeScope === 'smart:new'
            ? 'No newly added scenarios compared to ' + (MANIFEST.newBaseRef || 'main') + '.'
            : activeScope === 'smart:issues'
              ? 'All automated checks passed — zero pixel diffs, zero overflow, zero a11y issues.'
              : 'No screens match this filter or search.',
      }));
      return;
    }

    if (viewMode === 'focus') {
      ws.appendChild(buildFocusView(visible));
    } else {
      const grid = el('div', { className: 'grid' });
      visible.forEach((s, i) => grid.appendChild(buildGridCard(s, i + 1)));
      ws.appendChild(grid);
    }
  };

  const renderAll = () => {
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

      return {
        ...cleanMeta,
        isNew,
        diffStatus,
        diffPixels,
        baseImagePath,
        diffImagePath,
        tallBaseImagePath,
        tallDiffImagePath,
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

  const coverage = loadVisualCoverage(opts.headSha);

  const manifest = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    mode: opts.mode,
    filtered: isFiltered,
    identicalBundle: Boolean(opts.identicalBundle),
    baseRef: opts.baseRef,
    newBaseRef: baseScenarioInfo.baseRef,
    headSha: opts.headSha,
    baseBuildId: opts.baseBuildId,
    headBuildId: opts.headBuildId,
    viewport: '393x852',
    theme: 'light',
    summary,
    coverage,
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
