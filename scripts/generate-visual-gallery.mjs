#!/usr/bin/env node
/**
 * scripts/generate-visual-gallery.mjs
 *
 * Aggregates per-scenario metadata (visual-gallery/.meta/*.json), Playwright JSON
 * results, and optional Base/Diff PNG attachments into:
 *   - visual-gallery/manifest.json  (machine-readable)
 *   - visual-gallery/index.html     (self-contained interactive review & flagging app)
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT_DIR = process.cwd();
const GALLERY_DIR = resolve(ROOT_DIR, 'visual-gallery');
const IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const META_DIR = resolve(GALLERY_DIR, '.meta');
const TEST_RESULTS_DIR = resolve(ROOT_DIR, 'test-results-visual');
const RESULTS_JSON_PATH = resolve(GALLERY_DIR, 'playwright-results.json');

function parseArgs(argv) {
  const opts = {
    mode: 'gallery',
    baseRef: '',
    headSha: '',
    baseBuildId: '',
    headBuildId: '',
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--base-ref=')) opts.baseRef = arg.slice('--base-ref='.length);
    else if (arg.startsWith('--head-sha=')) opts.headSha = arg.slice('--head-sha='.length);
    else if (arg.startsWith('--base-build-id=')) opts.baseBuildId = arg.slice('--base-build-id='.length);
    else if (arg.startsWith('--head-build-id=')) opts.headBuildId = arg.slice('--head-build-id='.length);
  }
  return opts;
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
      const errorMessages = (result?.errors || []).map((e) => String(e.message || e.value || ''));
      const joinedErrors = errorMessages.join('\n');
      const pxMatch = joinedErrors.match(/(\d+)\s+pixels\s*\(/i);
      const attachments = (result?.attachments || []).map((a) => ({
        name: String(a.name || ''),
        path: a.path ? String(a.path) : '',
      }));
      byId.set(id, {
        status: String(result?.status || 'unknown'),
        diffPixels: pxMatch ? Number(pxMatch[1]) : 0,
        errorSummary: errorMessages.slice(0, 2).join(' | ').slice(0, 300),
        attachments,
      });
    }
    for (const child of suite.suites || []) {
      visitSuite(child);
    }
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
<title>RozdelMúdro Visual Review Gallery</title>
<style>
  :root {
    --bg: #f1f5f9;
    --surface: #ffffff;
    --subtle: #f8fafc;
    --border: #cbd5e1;
    --text: #0f172a;
    --muted: #475569;
    --accent: #15803d;
    --accent-soft: #dcfce7;
    --danger: #be123c;
    --danger-soft: #ffe4e6;
    --warn: #b45309;
    --warn-soft: #fef3c7;
    --info: #0369a1;
    --info-soft: #e0f2fe;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 20;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 12px 16px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  }
  .header-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }
  h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
  }
  .meta-line {
    font-size: 12px;
    color: var(--muted);
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  button, input[type="search"], input[type="text"] {
    font: inherit;
    font-size: 13px;
  }
  .btn {
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    border-radius: 8px;
    padding: 6px 10px;
    cursor: pointer;
    font-weight: 500;
  }
  .btn:hover { background: var(--subtle); }
  .btn.active {
    background: var(--text);
    color: var(--surface);
    border-color: var(--text);
  }
  .btn.primary {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .btn.primary:hover { filter: brightness(0.95); }
  .btn.ok-active {
    background: var(--accent-soft);
    color: #14532d;
    border-color: var(--accent);
  }
  .btn.flag-active {
    background: var(--danger-soft);
    color: var(--danger);
    border-color: var(--danger);
  }
  .btn.i18n-active {
    background: var(--info-soft);
    color: var(--info);
    border-color: var(--info);
  }
  .search {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 10px;
    min-width: 190px;
    background: var(--subtle);
    color: var(--text);
  }
  .flow-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
    font-size: 12px;
  }
  .flow-nav a {
    color: var(--info);
    text-decoration: none;
    background: var(--info-soft);
    padding: 2px 8px;
    border-radius: 999px;
  }
  main {
    max-width: 1400px;
    margin: 0 auto;
    padding: 16px;
  }
  .toast {
    display: none;
    margin-left: 8px;
    font-size: 12px;
    color: var(--accent);
    font-weight: 600;
  }
  .toast.show { display: inline; }
  section.flow { margin-bottom: 28px; }
  section.flow h2 {
    font-size: 15px;
    margin: 0 0 12px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 16px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .card.state-flag { border-color: var(--danger); box-shadow: 0 0 0 1px var(--danger); }
  .card.state-i18n { border-color: var(--info); box-shadow: 0 0 0 1px var(--info); }
  .card.state-ok { border-color: var(--accent); }
  .card-head {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--subtle);
  }
  .card-title-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .card-id { font-weight: 700; font-size: 14px; }
  .card-file {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: var(--muted);
    word-break: break-all;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 6px;
  }
  .pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid transparent;
  }
  .pill.good { background: var(--accent-soft); color: #14532d; }
  .pill.bad { background: var(--danger-soft); color: var(--danger); }
  .pill.warn { background: var(--warn-soft); color: var(--warn); }
  .pill.neutral { background: #e2e8f0; color: #334155; }
  .view-toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 8px 12px 0;
  }
  .view-toggles .btn { padding: 3px 8px; font-size: 11px; }
  .img-wrap {
    padding: 10px 12px;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    background: #e2e8f0;
    margin: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    max-height: 520px;
    overflow: auto;
  }
  .img-wrap img {
    width: 100%;
    max-width: 393px;
    height: auto;
    flex-shrink: 0;
    border-radius: 6px;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.14);
    cursor: zoom-in;
    display: block;
    background: #fff;
  }
  .triage {
    padding: 0 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .triage-row { display: flex; flex-wrap: wrap; gap: 6px; }
  .tags-row { display: flex; flex-wrap: wrap; gap: 4px; }
  .tag-btn {
    border: 1px solid var(--border);
    background: var(--subtle);
    color: var(--muted);
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .tag-btn.selected {
    background: var(--danger-soft);
    color: var(--danger);
    border-color: var(--danger);
    font-weight: 600;
  }
  .note-input {
    width: 100%;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 8px;
    background: var(--subtle);
    color: var(--text);
  }
  .empty {
    text-align: center;
    padding: 40px 16px;
    color: var(--muted);
    background: var(--surface);
    border: 1px dashed var(--border);
    border-radius: 12px;
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.78);
    display: none;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    padding: 24px;
    z-index: 50;
  }
  .modal-backdrop.open { display: flex; }
  .modal-content {
    background: var(--surface);
    border-radius: 12px;
    padding: 12px;
    max-width: 96vw;
  }
  .modal-content img {
    display: block;
    max-width: 90vw;
    height: auto;
    cursor: zoom-out;
  }
  .modal-caption {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
    font-size: 13px;
    font-weight: 600;
  }
</style>
</head>
<body>
<header>
  <div class="header-top">
    <div>
      <h1>RozdelMúdro Visual Review Gallery</h1>
      <div class="meta-line" id="meta-line"></div>
    </div>
    <div class="controls">
      <button type="button" class="btn primary" id="btn-copy-md">Copy Feedback (MD)</button>
      <button type="button" class="btn" id="btn-copy-json">Copy Feedback (JSON)</button>
      <button type="button" class="btn" id="btn-download">Download review-flags.json</button>
      <button type="button" class="btn" id="btn-clear">Clear Flags</button>
      <span class="toast" id="toast"></span>
    </div>
  </div>
  <div class="controls" id="filter-bar"></div>
  <div class="flow-nav" id="flow-nav"></div>
</header>
<main id="app"></main>
<div class="modal-backdrop" id="zoom-modal" role="dialog" aria-modal="true">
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
  const TAGS = ['layout', 'spacing', 'clipping', 'contrast', 'copy', 'bug'];
  let activeFilter = 'all';
  let searchQuery = '';
  let clearConfirmArmed = false;

  const loadFlags = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };
  let flags = loadFlags();
  const saveFlags = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(flags));
    } catch {
      // Ignore storage errors
    }
  };

  const cardViewState = {};
  const showToast = (msg) => {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    window.setTimeout(() => el.classList.remove('show'), 2200);
  };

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

  const getStatus = (id) => (flags[id] && flags[id].status) || 'unreviewed';
  const hasWarnings = (s) =>
    s.metrics.overflowPx > 0 ||
    s.metrics.maxRightOverflowPx > 1 ||
    s.metrics.axeViolations > 0 ||
    s.metrics.consoleErrors.length > 0 ||
    s.diffStatus === 'changed';

  const buildFeedbackItems = () =>
    MANIFEST.scenarios
      .filter((s) => {
        const st = getStatus(s.id);
        return st === 'flag' || st === 'i18n';
      })
      .map((s) => {
        const f = flags[s.id] || {};
        return {
          id: s.id,
          flow: s.flow,
          title: s.title,
          status: f.status,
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
      lines.push('- **' + it.id + ' (' + label + ')' + tags + '** — ' + it.title);
      lines.push('  - File: \`' + it.componentFile + '\` · Image: \`visual-gallery/' + it.imagePath + '\`');
      if (it.note) lines.push('  - Note: ' + it.note);
    }
    return lines.join('\\n');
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

  document.getElementById('btn-copy-md').addEventListener('click', () => {
    void copyText(buildMarkdown(), 'Markdown');
  });
  document.getElementById('btn-copy-json').addEventListener('click', () => {
    void copyText(JSON.stringify(buildFeedbackItems(), null, 2), 'JSON');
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
  });
  document.getElementById('btn-clear').addEventListener('click', (e) => {
    if (!clearConfirmArmed) {
      clearConfirmArmed = true;
      e.target.textContent = 'Confirm Clear';
      window.setTimeout(() => {
        clearConfirmArmed = false;
        e.target.textContent = 'Clear Flags';
      }, 3000);
      return;
    }
    flags = {};
    saveFlags();
    clearConfirmArmed = false;
    e.target.textContent = 'Clear Flags';
    render();
    showToast('Cleared flags');
  });

  const zoomModal = document.getElementById('zoom-modal');
  const zoomImg = document.getElementById('zoom-img');
  const zoomTitle = document.getElementById('zoom-title');
  const closeZoom = () => zoomModal.classList.remove('open');
  document.getElementById('zoom-close').addEventListener('click', closeZoom);
  zoomModal.addEventListener('click', (e) => {
    if (e.target === zoomModal || e.target === zoomImg) closeZoom();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeZoom();
  });

  const renderMeta = () => {
    const parts = [
      'Mode: ' + MANIFEST.mode,
      MANIFEST.viewport + ' · ' + MANIFEST.theme,
      MANIFEST.summary.total + ' screens',
      'Changed: ' + MANIFEST.summary.changed,
      'Axe: ' + MANIFEST.summary.axeTotal,
      'Overflow: ' + MANIFEST.summary.overflowTotal,
    ];
    if (MANIFEST.baseRef) parts.push('Base: ' + MANIFEST.baseRef);
    if (MANIFEST.headSha) parts.push('Head: ' + MANIFEST.headSha);
    if (MANIFEST.headBuildId) parts.push('Build: ' + MANIFEST.headBuildId);
    document.getElementById('meta-line').textContent = parts.join(' · ');
  };

  const render = () => {
    renderMeta();
    const counts = { all: 0, changed: 0, flagged: 0, unreviewed: 0, ok: 0, warn: 0 };
    for (const s of MANIFEST.scenarios) {
      counts.all += 1;
      const st = getStatus(s.id);
      if (s.diffStatus === 'changed') counts.changed += 1;
      if (st === 'flag' || st === 'i18n') counts.flagged += 1;
      if (st === 'unreviewed') counts.unreviewed += 1;
      if (st === 'ok') counts.ok += 1;
      if (hasWarnings(s)) counts.warn += 1;
    }

    const filterBar = document.getElementById('filter-bar');
    filterBar.replaceChildren();
    const defs = [
      ['all', 'All (' + counts.all + ')'],
      ['changed', 'Changed (' + counts.changed + ')'],
      ['flagged', 'Flagged (' + counts.flagged + ')'],
      ['unreviewed', 'Unreviewed (' + counts.unreviewed + ')'],
      ['ok', 'OK (' + counts.ok + ')'],
      ['warn', 'Warnings (' + counts.warn + ')'],
    ];
    for (const [key, label] of defs) {
      filterBar.appendChild(
        el('button', {
          type: 'button',
          className: 'btn' + (activeFilter === key ? ' active' : ''),
          text: label,
          onclick: () => {
            activeFilter = key;
            render();
          },
        }),
      );
    }
    const search = el('input', {
      type: 'search',
      className: 'search',
      placeholder: 'Search ID, screen, file...',
      value: searchQuery,
      oninput: (e) => {
        searchQuery = e.target.value;
        renderCards();
      },
    });
    filterBar.appendChild(search);
    renderCards();
  };

  const renderCards = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = MANIFEST.scenarios.filter((s) => {
      const st = getStatus(s.id);
      if (activeFilter === 'changed' && s.diffStatus !== 'changed') return false;
      if (activeFilter === 'flagged' && st !== 'flag' && st !== 'i18n') return false;
      if (activeFilter === 'unreviewed' && st !== 'unreviewed') return false;
      if (activeFilter === 'ok' && st !== 'ok') return false;
      if (activeFilter === 'warn' && !hasWarnings(s)) return false;
      if (q) {
        const hay = (s.id + ' ' + s.title + ' ' + s.flowTitle + ' ' + s.componentFile).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const groups = new Map();
    for (const s of filtered) {
      if (!groups.has(s.flow)) groups.set(s.flow, { title: s.flowTitle, items: [] });
      groups.get(s.flow).items.push(s);
    }

    const nav = document.getElementById('flow-nav');
    nav.replaceChildren();
    const app = document.getElementById('app');
    app.replaceChildren();

    if (filtered.length === 0) {
      app.appendChild(el('div', { className: 'empty', text: 'No screenshots match the current filter.' }));
      return;
    }

    for (const [flowNum, group] of Array.from(groups.entries()).sort((a, b) => a[0] - b[0])) {
      nav.appendChild(
        el('a', {
          href: '#flow-' + flowNum,
          text: 'Flow ' + flowNum + ': ' + group.title + ' (' + group.items.length + ')',
        }),
      );

      const grid = el('div', { className: 'grid' });
      for (const s of group.items) {
        const st = getStatus(s.id);
        const f = flags[s.id] || { status: 'unreviewed', tags: [], note: '' };
        const view = cardViewState[s.id] || 'head';

        const activeSrc =
          view === 'tall' && s.tallImagePath
            ? s.tallImagePath
            : view === 'base' && s.baseImagePath
              ? s.baseImagePath
              : view === 'diff' && s.diffImagePath
                ? s.diffImagePath
                : view === 'tall-base' && s.tallBaseImagePath
                  ? s.tallBaseImagePath
                  : view === 'tall-diff' && s.tallDiffImagePath
                    ? s.tallDiffImagePath
                    : s.imagePath;

        const diffPill =
          s.diffStatus === 'same'
            ? el('span', { className: 'pill good', text: 'diff: 0 px' })
            : s.diffStatus === 'changed'
              ? el('span', { className: 'pill bad', text: 'diff: ' + (s.diffPixels || 'changed') + ' px' })
              : el('span', { className: 'pill neutral', text: 'captured' });

        const pills = el('div', { className: 'pills' }, [
          diffPill,
          el('span', {
            className: 'pill ' + (s.metrics.overflowPx > 0 ? 'bad' : 'good'),
            text: 'overflow: ' + s.metrics.overflowPx + 'px',
          }),
          el('span', {
            className: 'pill ' + (s.metrics.axeViolations > 0 ? 'bad' : 'good'),
            text: 'axe: ' + s.metrics.axeViolations,
          }),
          s.metrics.consoleErrors.length > 0
            ? el('span', { className: 'pill bad', text: 'errors: ' + s.metrics.consoleErrors.length })
            : null,
          s.metrics.undersizedTouchTargets > 0
            ? el('span', { className: 'pill warn', text: 'touch<44: ' + s.metrics.undersizedTouchTargets })
            : null,
        ]);

        const viewToggles = el('div', { className: 'view-toggles' });
        const addToggle = (key, label) => {
          viewToggles.appendChild(
            el('button', {
              type: 'button',
              className: 'btn' + (view === key ? ' active' : ''),
              text: label,
              onclick: () => {
                cardViewState[s.id] = key;
                renderCards();
              },
            }),
          );
        };
        addToggle('head', s.tallImagePath ? '393×852' : 'Head');
        if (s.tallImagePath) addToggle('tall', '393×2400 Tall');
        if (s.baseImagePath) addToggle('base', 'Base');
        if (s.diffImagePath) addToggle('diff', 'Diff');
        if (s.tallBaseImagePath) addToggle('tall-base', 'Tall Base');
        if (s.tallDiffImagePath) addToggle('tall-diff', 'Tall Diff');

        const setStatus = (next) => {
          const cur = flags[s.id] || { tags: [], note: '' };
          flags[s.id] = {
            ...cur,
            status: cur.status === next ? 'unreviewed' : next,
          };
          saveFlags();
          render();
        };

        const tagsRow = el('div', { className: 'tags-row' });
        if (st === 'flag' || st === 'i18n') {
          for (const tag of TAGS) {
            const selected = Array.isArray(f.tags) && f.tags.includes(tag);
            tagsRow.appendChild(
              el('button', {
                type: 'button',
                className: 'tag-btn' + (selected ? ' selected' : ''),
                text: tag,
                onclick: () => {
                  const cur = flags[s.id] || { status: st, tags: [], note: '' };
                  const list = Array.isArray(cur.tags) ? [...cur.tags] : [];
                  const idx = list.indexOf(tag);
                  if (idx >= 0) list.splice(idx, 1);
                  else list.push(tag);
                  flags[s.id] = { ...cur, tags: list };
                  saveFlags();
                  renderCards();
                },
              }),
            );
          }
        }

        const noteInput = el('input', {
          type: 'text',
          className: 'note-input',
          placeholder: 'Optional note (saved automatically)...',
          value: f.note || '',
          oninput: (e) => {
            const cur = flags[s.id] || { status: st, tags: [], note: '' };
            flags[s.id] = { ...cur, note: e.target.value };
            saveFlags();
          },
        });

        const card = el(
          'article',
          {
            className: 'card' + (st === 'flag' ? ' state-flag' : st === 'i18n' ? ' state-i18n' : st === 'ok' ? ' state-ok' : ''),
          },
          [
            el('div', { className: 'card-head' }, [
              el('div', { className: 'card-title-row' }, [
                el('span', { className: 'card-id', text: s.id + ' · ' + s.title }),
              ]),
              el('div', { className: 'card-file', text: s.componentFile + ' · ' + s.routeHint }),
              pills,
            ]),
            viewToggles.childNodes.length > 1 ? viewToggles : null,
            el('div', { className: 'img-wrap' }, [
              el('img', {
                src: activeSrc,
                alt: s.id + ' ' + s.title,
                onclick: () => {
                  zoomImg.src = activeSrc;
                  zoomTitle.textContent = s.id + ' · ' + s.title + ' (' + view + ')';
                  zoomModal.classList.add('open');
                },
              }),
            ]),
            el('div', { className: 'triage' }, [
              el('div', { className: 'triage-row' }, [
                el('button', {
                  type: 'button',
                  className: 'btn' + (st === 'ok' ? ' ok-active' : ''),
                  text: '✓ OK',
                  onclick: () => setStatus('ok'),
                }),
                el('button', {
                  type: 'button',
                  className: 'btn' + (st === 'flag' ? ' flag-active' : ''),
                  text: '⚑ Flag issue',
                  onclick: () => setStatus('flag'),
                }),
                el('button', {
                  type: 'button',
                  className: 'btn' + (st === 'i18n' ? ' i18n-active' : ''),
                  text: '✎ Copy / i18n',
                  onclick: () => setStatus('i18n'),
                }),
              ]),
              tagsRow.childNodes.length > 0 ? tagsRow : null,
              noteInput,
            ]),
          ],
        );
        grid.appendChild(card);
      }

      app.appendChild(
        el('section', { className: 'flow', id: 'flow-' + flowNum }, [
          el('h2', { text: 'Flow ' + flowNum + ' — ' + group.title }),
          grid,
        ]),
      );
    }
  };

  render();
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

  const metaFiles = existsSync(META_DIR)
    ? readdirSync(META_DIR).filter((f) => f.endsWith('.json'))
    : [];

  const scenarios = metaFiles
    .map((f) => JSON.parse(readFileSync(join(META_DIR, f), 'utf8')))
    .sort((a, b) => (a.flow - b.flow) || a.id.localeCompare(b.id))
    .map((meta) => {
      const pw = pwResults.get(meta.id);
      const baseImagePath = copyDiffAttachment(resultFiles, meta.id, 'expected', `${meta.id}--base.png`);
      const diffImagePath = copyDiffAttachment(resultFiles, meta.id, 'diff', `${meta.id}--diff.png`);
      const tallBaseImagePath = meta.tallModal
        ? copyDiffAttachment(resultFiles, `${meta.id}--tall`, 'expected', `${meta.id}--tall--base.png`)
        : null;
      const tallDiffImagePath = meta.tallModal
        ? copyDiffAttachment(resultFiles, `${meta.id}--tall`, 'diff', `${meta.id}--tall--diff.png`)
        : null;

      let diffStatus = 'captured';
      let diffPixels = 0;
      if (opts.mode === 'diff' || opts.mode === 'self-test') {
        if (pw?.status === 'passed') {
          diffStatus = 'same';
          diffPixels = 0;
        } else if (diffImagePath || tallDiffImagePath || pw?.status === 'failed') {
          diffStatus = 'changed';
          diffPixels = pw?.diffPixels || 0;
        }
      }

      return {
        ...meta,
        diffStatus,
        diffPixels,
        baseImagePath,
        diffImagePath,
        tallBaseImagePath,
        tallDiffImagePath,
        errorSummary: pw?.errorSummary || '',
      };
    });

  const summary = {
    total: scenarios.length,
    same: scenarios.filter((s) => s.diffStatus === 'same').length,
    changed: scenarios.filter((s) => s.diffStatus === 'changed').length,
    captured: scenarios.filter((s) => s.diffStatus === 'captured').length,
    axeTotal: scenarios.reduce((acc, s) => acc + (s.metrics?.axeViolations || 0), 0),
    overflowTotal: scenarios.reduce((acc, s) => acc + ((s.metrics?.overflowPx || 0) > 0 ? 1 : 0), 0),
  };

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    mode: opts.mode,
    baseRef: opts.baseRef,
    headSha: opts.headSha,
    baseBuildId: opts.baseBuildId,
    headBuildId: opts.headBuildId,
    viewport: '393x852',
    theme: 'light',
    summary,
    scenarios,
  };

  const manifestPath = resolve(GALLERY_DIR, 'manifest.json');
  const htmlPath = resolve(GALLERY_DIR, 'index.html');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeFileSync(htmlPath, buildHtml(manifest), 'utf8');

  console.log(
    `[visual-gallery] Wrote ${summary.total} scenarios -> manifest.json & index.html (same=${summary.same}, changed=${summary.changed}, captured=${summary.captured}, axe=${summary.axeTotal}, overflow=${summary.overflowTotal})`,
  );
}

main();
