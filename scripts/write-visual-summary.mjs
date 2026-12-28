#!/usr/bin/env node
/**
 * scripts/write-visual-summary.mjs
 *
 * Builds and appends a sanitized GitHub Actions `$GITHUB_STEP_SUMMARY` Markdown report
 * from `visual-gallery/manifest.json` (visual diff counts, quality findings, and
 * Critique-calm Before-vs-After visual coverage delta).
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function safeScenarioId(id) {
  return String(id ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'UNKNOWN';
}

export function safeSourcePath(pathStr) {
  return String(pathStr ?? '').replace(/[^A-Za-z0-9_./-]/g, '').slice(0, 160) || 'unknown';
}

export function safeTextLabel(raw, maxLen = 120) {
  return Array.from(String(raw ?? ''), (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  })
    .join('')
    .replace(/[`|<>[!\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function safeFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function formatPpDelta(before, after, suffix = '') {
  if (!before || !after) return '';
  const bCov = safeFiniteNumber(before.covered, 0);
  const bTot = safeFiniteNumber(before.total, 0);
  const aCov = safeFiniteNumber(after.covered, 0);
  const aTot = safeFiniteNumber(after.total, 0);
  if (bCov === aCov && bTot === aTot) return '';
  if (bTot <= 0 || aTot <= 0) return '';
  const bPct = (bCov / bTot) * 100;
  const aPct = (aCov / aTot) * 100;
  const diff = aPct - bPct;
  if (Math.abs(diff) < 0.05) {
    if (diff > 0) return ` ▲ <0.1${suffix}`;
    if (diff < 0) return ` ▼ <0.1${suffix}`;
    return '';
  }
  const arrow = diff > 0 ? '▲' : '▼';
  const sign = diff > 0 ? '+' : '\u2212';
  return ` ${arrow} ${sign}${Math.abs(diff).toFixed(1)}${suffix}`;
}

function formatMetricSummaryCell(before, after, comparable) {
  const aCov = safeFiniteNumber(after?.covered, 0);
  const aTot = safeFiniteNumber(after?.total, 0);
  if (aTot <= 0) return '—';
  const pct = `${((aCov / aTot) * 100).toFixed(1)}%`;
  if (!comparable || !before) return pct;
  return `${pct}${formatPpDelta(before, after)}`;
}

function formatCountDelta(before, after, beforeTot = null, afterTot = null) {
  if (before === null || before === undefined) return '';
  const d = safeFiniteNumber(after, 0) - safeFiniteNumber(before, 0);
  if (d > 0) return ` (▲ +${d})`;
  if (d < 0) return ` (▼ \u2212${Math.abs(d)})`;
  if (beforeTot !== null && beforeTot !== undefined && afterTot !== null && afterTot !== undefined) {
    const td = safeFiniteNumber(afterTot, 0) - safeFiniteNumber(beforeTot, 0);
    if (td !== 0) return ` (${td > 0 ? '+' : '\u2212'}${Math.abs(td)} total)`;
  }
  return '';
}

function formatNeutralDelta(before, after) {
  if (before === null || before === undefined) return '';
  const d = safeFiniteNumber(after, 0) - safeFiniteNumber(before, 0);
  if (d === 0) return '';
  return d > 0 ? ` (+${d})` : ` (\u2212${Math.abs(d)})`;
}

function formatUncoveredDelta(before, after) {
  if (before === null || before === undefined) return '';
  const d = safeFiniteNumber(after, 0) - safeFiniteNumber(before, 0);
  if (d === 0) return '';
  return d < 0 ? ` ✓ \u2212${Math.abs(d)}` : ` ! +${d}`;
}

export function detectHasCoverageChange(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return false;
  const delta = manifest.coverageDelta;
  if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return false;
  return delta.status === 'ok' && delta.summaryCounts?.hasCoverageChange === true;
}

export function buildVisualSummaryMarkdown(manifest, opts = {}) {
  const rawExit = String(opts.diffExit ?? '');
  const exitLabel = /^\d+$/.test(rawExit) ? rawExit : 'unknown';
  const rawSha = String(opts.prHeadSha ?? '');
  const shaLabel = /^[0-9a-fA-F]{7,40}$/.test(rawSha) ? rawSha.slice(0, 12) : 'unknown';
  const lines = [`### Visual Review (iPhone 15 · Light · \`${shaLabel}\`)`, ''];

  if (manifest === null) {
    lines.push(`No manifest generated (exit code: \`${exitLabel}\`).`);
    return `${lines.join('\n')}\n`;
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    lines.push(`Manifest unreadable (exit code: \`${exitLabel}\`).`);
    return `${lines.join('\n')}\n`;
  }

  const s = manifest.summary && typeof manifest.summary === 'object' ? manifest.summary : {};
  lines.push(
    '| Total | Same | Changed | New (no baseline) | Before failed | Failed | Axe | Overflow | Console errors |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${safeFiniteNumber(s.total)} | ${safeFiniteNumber(s.same)} | ${safeFiniteNumber(s.changed)} | ${safeFiniteNumber(s.newNoBaseline)} | ${safeFiniteNumber(s.baseFailed)} | ${safeFiniteNumber(s.failed)} | ${safeFiniteNumber(s.axeTotal)} | ${safeFiniteNumber(s.overflowTotal)} | ${safeFiniteNumber(s.consoleErrorTotal)} |`,
    '',
  );

  if (manifest.identicalBundle) {
    lines.push('Before and After share an identical `rm-build-id` (single After pass).');
  }
  if (manifest.captureBundle === 'unminified') {
    lines.push(
      '_Capture bundle: unminified JS & CSS (`--with-coverage` sourcemap mode); run plain `npm run visual:diff` when upgrading Vite/Tailwind/Lightning CSS or lockfile build tooling._',
    );
  }
  if (s.baseCrashed) {
    lines.push('- **Before pass crashed:** baseline comparison incomplete.');
  }

  const scenarios = Array.isArray(manifest.scenarios) ? manifest.scenarios : [];
  const listBy = (status, label) => {
    const ids = scenarios.filter((sc) => sc?.diffStatus === status).map((sc) => safeScenarioId(sc.id));
    if (ids.length > 0) lines.push(`- **${label}:** \`${ids.join('`, `')}\``);
  };
  listBy('changed', 'Changed');
  listBy('new-no-baseline', 'New (no baseline)');
  listBy('base-failed', 'Before failed');
  listBy('failed', 'Failed');

  const listMetric = (pred, label) => {
    const ids = scenarios.filter(pred).map((sc) => safeScenarioId(sc?.id));
    if (ids.length > 0) lines.push(`- **${label}:** \`${ids.join('`, `')}\``);
  };
  listMetric((sc) => safeFiniteNumber(sc?.metrics?.axeViolations) > 0, 'Axe findings');
  listMetric(
    (sc) =>
      safeFiniteNumber(sc?.metrics?.overflowPx) > 0 ||
      safeFiniteNumber(sc?.metrics?.maxRightOverflowPx) > 1,
    'Horizontal overflow',
  );
  listMetric(
    (sc) => Array.isArray(sc?.metrics?.consoleErrors) && sc.metrics.consoleErrors.length > 0,
    'Console errors',
  );

  // Coverage Delta section (Critique-calm: silence when unchanged)
  const delta = manifest.coverageDelta;
  if (delta && typeof delta === 'object' && !Array.isArray(delta)) {
    lines.push('', '#### Visual & JS Coverage');
    const comparable = delta.status === 'ok';
    const usableAfter = delta.status !== 'unavailable';
    if (!comparable) {
      const reason = safeTextLabel(delta.reason, 140) || 'comparison unavailable';
      lines.push(`- **Coverage comparison unavailable:** ${reason}`);
    }
    if (comparable) {
      const removedScens = Array.isArray(delta.removedScenarioIds)
        ? delta.removedScenarioIds
            .map((id) => String(id ?? '').trim())
            .filter(Boolean)
            .map((id) => safeScenarioId(id))
        : [];
      if (removedScens.length > 0) {
        const preview = removedScens
          .slice(0, 10)
          .map((id) => `\`${id}\``)
          .join(', ');
        const more = removedScens.length > 10 ? ` (+${removedScens.length - 10} more)` : '';
        lines.push(
          `- **Before scenarios excluded (${removedScens.length} removed/renamed in After):** ${preview}${more}`,
        );
      }
      const baseWarnCount = safeFiniteNumber(delta.baseSelfCheckWarnings, 0);
      if (baseWarnCount > 0) {
        lines.push(
          `- **Before self-check warnings:** ${baseWarnCount}`,
        );
      }
    }
    const hAfter = usableAfter ? delta.headline?.after : null;
    const hBefore = comparable ? delta.headline?.before : null;
    if (hAfter && typeof hAfter === 'object') {
      const fv = `${safeFiniteNumber(hAfter.featureVisible)}/${safeFiniteNumber(hAfter.featureTotal)}${formatCountDelta(hBefore?.featureVisible, hAfter.featureVisible, hBefore?.featureTotal, hAfter.featureTotal)}`;
      const fp = `${safeFiniteNumber(hAfter.featurePrimary)}/${safeFiniteNumber(hAfter.featureTotal)}${formatCountDelta(hBefore?.featurePrimary, hAfter.featurePrimary, hBefore?.featureTotal, hAfter.featureTotal)}`;
      const ui = `${safeFiniteNumber(hAfter.uiVisible)}/${safeFiniteNumber(hAfter.uiTotal)}${formatCountDelta(hBefore?.uiVisible, hAfter.uiVisible, hBefore?.uiTotal, hAfter.uiTotal)}`;
      lines.push(`- **Visible Features:** ${fv} · **Primary:** ${fp} · **UI Primitives:** ${ui}`);
    }

    const areas = usableAfter && Array.isArray(delta.areas) ? delta.areas : [];
    if (areas.length > 0) {
      lines.push(
        '',
        '| Area | Files | Lines | Functions | Branches | Uncovered |',
        '| :--- | ---: | ---: | ---: | ---: | ---: |',
      );
      for (const a of areas) {
        const isTotal = a?.area === 'Total (visual scope)';
        const label = isTotal ? '**Total**' : `\`${safeSourcePath(a?.area)}\``;
        const filesCol = `${safeFiniteNumber(a?.filesAfter)}${comparable ? formatNeutralDelta(a?.filesBefore, a?.filesAfter) : ''}`;
        const linesCol = formatMetricSummaryCell(a?.linesBefore, a?.linesAfter, comparable);
        const fnCol = formatMetricSummaryCell(a?.functionsBefore, a?.functionsAfter, comparable);
        const brCol = formatMetricSummaryCell(a?.branchesBefore, a?.branchesAfter, comparable);
        const uncovCol = `${safeFiniteNumber(a?.uncoveredBranchesAfter)}${comparable ? formatUncoveredDelta(a?.uncoveredBranchesBefore, a?.uncoveredBranchesAfter) : ''}`;
        lines.push(`| ${label} | ${filesCol} | ${linesCol} | ${fnCol} | ${brCol} | ${uncovCol} |`);
      }
    }

    if (comparable) {
      const files = Array.isArray(delta.files) ? delta.files : [];
      const changed = files.filter((f) => f && f.changed === true);
      if (changed.length > 0) {
        const preview = changed
          .slice(0, 15)
          .map((f) => {
            const p = safeSourcePath(f.file);
            if (f.isNewFile) return `\`${p}\` (+added)`;
            if (f.isRemovedFile) return `\`${p}\` (\u2212removed)`;
            return `\`${p}\``;
          })
          .join(', ');
        const more = changed.length > 15 ? ` (+${changed.length - 15} more)` : '';
        lines.push('', `- **Changed coverage files (${changed.length}):** ${preview}${more}`);
      } else {
        lines.push('', `- No coverage changes across ${files.length} in-scope files.`);
      }
    }
  }

  lines.push(
    '',
    '_Scope note: covers iPhone 15 Light mode only; does not replace 344px–4K, Dark mode, or README screenshots._',
  );
  return `${lines.join('\n')}\n`;
}

function main() {
  const manifestPath = resolve(process.cwd(), 'visual-gallery', 'manifest.json');
  const out = process.env.GITHUB_STEP_SUMMARY || '';
  const opts = {
    diffExit: process.env.DIFF_EXIT || '',
    prHeadSha: process.env.PR_HEAD_SHA || '',
  };

  if (!existsSync(manifestPath)) {
    const md = buildVisualSummaryMarkdown(null, opts);
    if (out) appendFileSync(out, md, 'utf8');
    else process.stdout.write(md);
    process.exit(0);
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error('invalid manifest');
    }
  } catch {
    const md = buildVisualSummaryMarkdown(undefined, opts);
    if (out) appendFileSync(out, md, 'utf8');
    else process.stdout.write(md);
    process.exit(1);
  }

  const md = buildVisualSummaryMarkdown(manifest, opts);
  if (out) appendFileSync(out, md, 'utf8');
  else process.stdout.write(md);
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
