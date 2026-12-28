#!/usr/bin/env node
/**
 * scripts/build-visual-coverage.mjs
 *
 * Merges per-scenario React Fiber visible-DOM snapshots + Chromium V8 JS coverage
 * from `coverage-visual/.raw/` into:
 *   - coverage-visual/html/index.html  (Istanbul AST-mapped V8 HTML report)
 *   - coverage-visual/summary.json     (inventory + area + monolith metrics)
 *
 * Uses `ast-v8-to-istanbul` + Vite's `parseAstAsync` so branch counts match Vitest 5
 * (no unexecuted-function drop bug like legacy `v8-to-istanbul`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { create as createReport, createContext } from '@vitest/istanbul-lib-report';
import astV8ToIstanbul from 'ast-v8-to-istanbul';
import { parseAstAsync } from 'vite';

const TEST_COMPAT_SHIM_FILES = new Set(['src/components/TripSettingsPanel.tsx']);
const MONOLITH_FILES = [
  'src/sync/SyncContext.tsx',
  'src/App.tsx',
  'src/sync/localRepository.ts',
  'src/sync/firebaseRepository.ts',
];

function toPosix(p) {
  return p.split('\\').join('/');
}

function walkTsxFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkTsxFiles(full, out);
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out.sort();
}

/**
 * Scans `src/components/**\/*.tsx` and maps every exported PascalCase component name
 * to its workspace-relative POSIX path (`src/components/...`).
 */
export function buildComponentExportMap(rootDir = process.cwd()) {
  const componentsDir = resolve(rootDir, 'src', 'components');
  const files = walkTsxFiles(componentsDir);
  const nameToFile = new Map();
  const componentFiles = [];

  for (const absPath of files) {
    const relPath = toPosix(relative(rootDir, absPath));
    componentFiles.push(relPath);
    const src = readFileSync(absPath, 'utf8');
    const regex = /export\s+(?:default\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)/g;
    let match;
    while ((match = regex.exec(src)) !== null) {
      const name = match[1];
      if (!nameToFile.has(name)) {
        nameToFile.set(name, relPath);
      }
    }
  }

  return { componentFiles, nameToFile };
}

export function getComponentKind(relPath) {
  if (TEST_COMPAT_SHIM_FILES.has(relPath)) return 'shim';
  if (relPath.startsWith('src/components/ui/')) return 'ui';
  return 'feature';
}

export function getFileKind(relPath) {
  if (relPath === 'src/App.tsx') return 'app';
  if (relPath.startsWith('src/sync/')) return 'sync';
  if (TEST_COMPAT_SHIM_FILES.has(relPath)) return 'shim';
  if (relPath.startsWith('src/components/ui/') && relPath.endsWith('.tsx')) return 'ui';
  if (relPath.startsWith('src/components/') && relPath.endsWith('.tsx')) return 'feature';
  return 'helper';
}

export function mapVisibleNamesToFiles(visibleNames, nameToFile) {
  const files = new Set();
  for (const name of visibleNames || []) {
    const file = nameToFile.get(name);
    if (file) files.add(file);
  }
  return files;
}

export function classifyComponentStatus(kind, primaryInCount, visibleInCount, executedFunctionsCovered) {
  if (kind === 'shim') return 'test-compat-shim';
  if (primaryInCount > 0) return 'primary';
  if (visibleInCount > 0) return 'visible-only';
  if (executedFunctionsCovered > 0) return 'transit-only';
  return 'uncovered';
}

function emptyTotals() {
  return {
    lines: { covered: 0, total: 0, pct: 0 },
    functions: { covered: 0, total: 0, pct: 0 },
    branches: { covered: 0, total: 0, pct: 0 },
  };
}

function finalizeMetric(m) {
  return {
    covered: m.covered,
    total: m.total,
    pct: m.total === 0 ? 0 : Number(((m.covered / m.total) * 100).toFixed(1)),
  };
}

function normalizeExecuted(summary) {
  if (!summary) return emptyTotals();
  return {
    lines: finalizeMetric({ covered: summary.lines.covered, total: summary.lines.total }),
    functions: finalizeMetric({ covered: summary.functions.covered, total: summary.functions.total }),
    branches: finalizeMetric({ covered: summary.branches.covered, total: summary.branches.total }),
  };
}

function isWholeScriptRange(fn, codeLength) {
  if (!fn || fn.functionName !== '' || !Array.isArray(fn.ranges) || fn.ranges.length === 0) {
    return false;
  }
  const outer = fn.ranges[0];
  return outer && outer.startOffset === 0 && outer.endOffset >= codeLength - 1;
}

/**
 * Sanitizes a V8 `ScriptCoverage.functions` array before `ast-v8-to-istanbul` conversion so
 * records with `isBlockCoverage === false` never inflate untaken branches/lines inside a function.
 * Returns `blockFunctions` (safe for statements/lines/functions/branches) and an optional
 * `nonBlockFunctionOnly` list (for merging function-entry hits `f` only, with `s` and `b` zeroed).
 */
export function sanitizeV8ScriptFunctions(functions, codeLength = Number.POSITIVE_INFINITY) {
  if (!Array.isArray(functions) || functions.length === 0) {
    return { blockFunctions: [], nonBlockFunctionOnly: null, sanitizedNonBlockCount: 0 };
  }

  let sanitizedNonBlockCount = 0;
  let hasNonBlockFnHit = false;
  const blockFunctions = functions.map((fn) => {
    if (!fn || fn.isBlockCoverage !== false || !Array.isArray(fn.ranges)) return fn;
    const hasPositive = fn.ranges.some((r) => r && r.count > 0);
    if (!hasPositive) return fn;
    sanitizedNonBlockCount += 1;
    if (!isWholeScriptRange(fn, codeLength)) {
      hasNonBlockFnHit = true;
    }
    return {
      ...fn,
      ranges: fn.ranges.map((r) => (r && r.count > 0 ? { ...r, count: 0 } : r)),
    };
  });

  if (!hasNonBlockFnHit) {
    return { blockFunctions, nonBlockFunctionOnly: null, sanitizedNonBlockCount };
  }

  const nonBlockFunctionOnly = functions.map((fn) => {
    if (!fn || !Array.isArray(fn.ranges)) return fn;
    const keepPositive =
      fn.isBlockCoverage === false &&
      !isWholeScriptRange(fn, codeLength) &&
      fn.ranges.some((r) => r && r.count > 0);
    if (keepPositive) return fn;
    return {
      ...fn,
      ranges: fn.ranges.map((r) => (r && r.count > 0 ? { ...r, count: 0 } : r)),
    };
  });

  return { blockFunctions, nonBlockFunctionOnly, sanitizedNonBlockCount };
}

/**
 * Returns a shallow clone of an Istanbul `FileCoverageData` object with all statement (`s`)
 * and branch (`b`) hit counts zeroed while preserving function hits (`f`).
 */
export function stripStatementsAndBranches(fileCov) {
  const zeroS = {};
  for (const key of Object.keys(fileCov.s || {})) {
    zeroS[key] = 0;
  }
  const zeroB = {};
  for (const [key, counts] of Object.entries(fileCov.b || {})) {
    zeroB[key] = Array.isArray(counts) ? counts.map(() => 0) : [];
  }
  return {
    ...fileCov,
    s: zeroS,
    b: zeroB,
  };
}

function classifyArea(relPath) {
  if (relPath === 'src/App.tsx') return 'src/App.tsx';
  if (relPath.startsWith('src/components/ui/')) return 'src/components/ui';
  if (relPath.startsWith('src/components/')) return 'src/components';
  if (relPath.startsWith('src/sync/')) return 'src/sync';
  return null;
}

export function buildAreaSummary(fileEntries) {
  const order = ['src/components', 'src/components/ui', 'src/sync', 'src/App.tsx'];
  const buckets = new Map(
    order.map((name) => [
      name,
      {
        area: name,
        files: 0,
        lines: { covered: 0, total: 0 },
        functions: { covered: 0, total: 0 },
        branches: { covered: 0, total: 0 },
      },
    ]),
  );
  const total = {
    area: 'Total (visual scope)',
    files: 0,
    lines: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
  };

  for (const [relPath, metrics] of fileEntries) {
    const area = classifyArea(relPath);
    if (!area) continue;
    const bucket = buckets.get(area);
    for (const target of [bucket, total]) {
      target.files += 1;
      target.lines.covered += metrics.lines.covered;
      target.lines.total += metrics.lines.total;
      target.functions.covered += metrics.functions.covered;
      target.functions.total += metrics.functions.total;
      target.branches.covered += metrics.branches.covered;
      target.branches.total += metrics.branches.total;
    }
  }

  return [...order.map((k) => buckets.get(k)), total].map((b) => ({
    area: b.area,
    files: b.files,
    lines: finalizeMetric(b.lines),
    functions: finalizeMetric(b.functions),
    branches: finalizeMetric(b.branches),
    uncoveredBranches: b.branches.total - b.branches.covered,
  }));
}

export function normalizeMappedFilePath(rawPath, rootDir) {
  let clean = rawPath;
  if (clean.startsWith('file://')) {
    clean = fileURLToPath(clean);
  }
  const qIdx = clean.indexOf('?');
  if (qIdx >= 0) {
    clean = clean.slice(0, qIdx);
  }
  const cleanPosix = toPosix(clean);
  if (cleanPosix.startsWith('node_modules/') || cleanPosix.includes('/node_modules/')) {
    return null;
  }
  const rel = toPosix(relative(rootDir, cleanPosix));
  if (!rel.startsWith('..') && !rel.startsWith('/')) {
    return rel;
  }
  const idx = cleanPosix.lastIndexOf('/src/');
  if (idx >= 0) return cleanPosix.slice(idx + 1);
  return null;
}

/**
 * Converts a single chunk's V8 `FunctionCoverage[]` into Istanbul coverage data.
 * Clones `ast` via `structuredClone` on every call because `ast-v8-to-istanbul` tracks
 * visited `LogicalExpression` nodes in a module-global `WeakSet` — reusing the same AST
 * reference skips every `&&`/`||`/`??` branch on calls 2..N.
 */
export async function convertChunkCoverage({ code, sourceMap, ast, jsPath, functions }) {
  return astV8ToIstanbul({
    code,
    sourceMap,
    coverage: {
      url: pathToFileURL(jsPath).href,
      functions,
    },
    ast: structuredClone(ast),
  });
}

function slimMetricPair(m) {
  if (!m) return { covered: 0, total: 0 };
  return { covered: Number(m.covered) || 0, total: Number(m.total) || 0 };
}

function slimExecuted(executed) {
  return {
    lines: slimMetricPair(executed?.lines),
    functions: slimMetricPair(executed?.functions),
    branches: slimMetricPair(executed?.branches),
  };
}

function metricPairDiffers(a, b) {
  if (!a && !b) return false;
  if (!a || !b) return true;
  return a.covered !== b.covered || a.total !== b.total;
}

function executedDiffers(a, b) {
  if (!a && !b) return false;
  if (!a || !b) return true;
  return (
    metricPairDiffers(a.lines, b.lines) ||
    metricPairDiffers(a.functions, b.functions) ||
    metricPairDiffers(a.branches, b.branches)
  );
}

function normalizeSummaryFiles(summary) {
  if (!summary) return [];
  if (Array.isArray(summary.files) && summary.files.length > 0) {
    return summary.files;
  }
  const map = new Map();
  for (const c of summary.components || []) {
    if (c.kind === 'shim' || TEST_COMPAT_SHIM_FILES.has(c.file)) continue;
    map.set(c.file, {
      file: c.file,
      kind: getFileKind(c.file),
      status: c.status,
      executed: c.executed || emptyTotals(),
    });
  }
  for (const m of summary.monoliths || []) {
    if (!map.has(m.file)) {
      map.set(m.file, {
        file: m.file,
        kind: getFileKind(m.file),
        status: 'js-only',
        executed: m.executed || emptyTotals(),
      });
    }
  }
  return [...map.values()].sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Computes a compact Before-vs-After visual coverage delta payload.
 * Strips duplicated `primaryIn`/`visibleIn` arrays (kept solely on HEAD summary)
 * and validates completeness so partial/filtered runs never emit fake `0.0 pp` deltas.
 */
export function computeCoverageDelta(baseSummary, headSummary, opts = {}) {
  const baseSha = opts.baseSha || baseSummary?.headSha || '';
  const headSha = opts.headSha || headSummary?.headSha || '';
  const identicalBundle = Boolean(opts.identicalBundle);
  const filtered = Boolean(opts.filtered || headSummary?.filtered || baseSummary?.filtered);
  const filterReason = opts.filterReason || 'filtered run (--scenarios/--flows)';
  const removedScenarioIds = Array.isArray(opts.removedScenarioIds)
    ? [...new Set(opts.removedScenarioIds.map((id) => String(id || '').trim()).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b),
      )
    : [];
  const baseSelfCheckWarnings = Array.isArray(baseSummary?.selfCheckFailures)
    ? baseSummary.selfCheckFailures.length
    : 0;

  if (!headSummary) {
    return {
      schemaVersion: 1,
      status: 'unavailable',
      reason: opts.reason || 'after coverage unavailable',
      identicalBundle,
      baseSha,
      headSha,
      baseScenarioCount: baseSummary?.capturedCount ?? 0,
      headScenarioCount: 0,
      baseSelfCheckWarnings,
      removedScenarioIds,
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

  let status = 'ok';
  let reason = opts.reason || '';
  if (filtered) {
    status = 'partial';
    reason = filterReason;
  } else if (!headSummary.complete) {
    status = 'partial';
    reason =
      headSummary.failedCount > 0
        ? `after pass had ${headSummary.failedCount} failed scenario(s)`
        : !headSummary.selfCheckPassed
          ? `after self-check failed (${headSummary.selfCheckFailures?.length ?? 0})`
          : `after capture incomplete (${headSummary.capturedCount}/${headSummary.totalScenarios})`;
  } else if (!baseSummary) {
    status = 'partial';
    reason = reason || 'before coverage unavailable';
  } else if (baseSummary.failedCount > 0) {
    status = 'partial';
    reason = `before pass had ${baseSummary.failedCount} failed scenario(s)`;
  } else if (
    !(baseSummary.capturedCount > 0) ||
    (baseSummary.totalScenarios > 0 && baseSummary.capturedCount !== baseSummary.totalScenarios)
  ) {
    status = 'partial';
    reason = `before capture incomplete (${baseSummary.capturedCount}/${baseSummary.totalScenarios})`;
  } else if (!Array.isArray(baseSummary.areas) || baseSummary.areas.length === 0) {
    status = 'partial';
    reason = 'before coverage had no mapped sources';
  }

  const comparable = status === 'ok';
  const baseAreaMap = new Map((baseSummary?.areas || []).map((a) => [a.area, a]));
  let areaChanged = false;
  const areas = (headSummary.areas || []).map((ha) => {
    const ba = comparable ? baseAreaMap.get(ha.area) || null : null;
    const linesAfter = slimMetricPair(ha.lines);
    const functionsAfter = slimMetricPair(ha.functions);
    const branchesAfter = slimMetricPair(ha.branches);
    const linesBefore = ba ? slimMetricPair(ba.lines) : null;
    const functionsBefore = ba ? slimMetricPair(ba.functions) : null;
    const branchesBefore = ba ? slimMetricPair(ba.branches) : null;
    const uncoveredBranchesAfter =
      typeof ha.uncoveredBranches === 'number'
        ? ha.uncoveredBranches
        : branchesAfter.total - branchesAfter.covered;
    const uncoveredBranchesBefore = ba
      ? typeof ba.uncoveredBranches === 'number'
        ? ba.uncoveredBranches
        : branchesBefore.total - branchesBefore.covered
      : null;

    if (
      comparable &&
      ba &&
      (ba.files !== ha.files ||
        metricPairDiffers(linesBefore, linesAfter) ||
        metricPairDiffers(functionsBefore, functionsAfter) ||
        metricPairDiffers(branchesBefore, branchesAfter))
    ) {
      areaChanged = true;
    }

    return {
      area: ha.area,
      filesBefore: ba ? ba.files : null,
      filesAfter: ha.files,
      linesBefore,
      linesAfter,
      functionsBefore,
      functionsAfter,
      branchesBefore,
      branchesAfter,
      uncoveredBranchesBefore,
      uncoveredBranchesAfter,
    };
  });

  const headFiles = normalizeSummaryFiles(headSummary);
  const baseFiles = comparable ? normalizeSummaryFiles(baseSummary) : [];
  const headFileMap = new Map(headFiles.map((f) => [f.file, f]));
  const baseFileMap = new Map(baseFiles.map((f) => [f.file, f]));
  const allFileKeys = [...new Set([...headFileMap.keys(), ...baseFileMap.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );

  let changedFiles = 0;
  let addedFiles = 0;
  let removedFiles = 0;
  const files = allFileKeys.map((fileKey) => {
    const bf = baseFileMap.get(fileKey) || null;
    const hf = headFileMap.get(fileKey) || null;
    const isNewFile = comparable && !bf && Boolean(hf);
    const isRemovedFile = comparable && Boolean(bf) && !hf;
    const before = bf ? slimExecuted(bf.executed) : null;
    const after = hf ? slimExecuted(hf.executed) : null;
    const prevStatus = bf ? bf.status : null;
    const curStatus = hf ? hf.status : bf ? bf.status : 'uncovered';
    const changed =
      comparable &&
      (isNewFile || isRemovedFile || prevStatus !== curStatus || executedDiffers(before, after));

    if (isNewFile) addedFiles += 1;
    if (isRemovedFile) removedFiles += 1;
    if (changed) changedFiles += 1;

    return {
      file: fileKey,
      kind: hf?.kind || bf?.kind || getFileKind(fileKey),
      isNewFile,
      isRemovedFile,
      changed,
      prevStatus,
      status: curStatus,
      before,
      after,
    };
  });

  const beforeHeadline = comparable && baseSummary?.headline ? { ...baseSummary.headline } : null;
  const afterHeadline = headSummary.headline ? { ...headSummary.headline } : null;
  const headlineChanged =
    comparable &&
    Boolean(beforeHeadline && afterHeadline) &&
    (beforeHeadline.featureVisible !== afterHeadline.featureVisible ||
      beforeHeadline.featurePrimary !== afterHeadline.featurePrimary ||
      beforeHeadline.featureTotal !== afterHeadline.featureTotal ||
      beforeHeadline.uiVisible !== afterHeadline.uiVisible ||
      beforeHeadline.uiTotal !== afterHeadline.uiTotal);

  return {
    schemaVersion: 1,
    status,
    reason,
    identicalBundle,
    baseSha,
    headSha,
    baseScenarioCount: baseSummary?.capturedCount ?? 0,
    headScenarioCount: headSummary.capturedCount ?? 0,
    baseSelfCheckWarnings,
    removedScenarioIds,
    headline: {
      before: beforeHeadline,
      after: afterHeadline,
    },
    areas,
    files,
    summaryCounts: {
      changedFiles,
      addedFiles,
      removedFiles,
      hasCoverageChange: comparable && (changedFiles > 0 || headlineChanged || areaChanged),
    },
  };
}

function isInVisualCoverageScope(relPath) {
  if (!relPath) return false;
  if (TEST_COMPAT_SHIM_FILES.has(relPath)) return false;
  return (
    relPath === 'src/App.tsx' ||
    relPath.startsWith('src/components/') ||
    relPath.startsWith('src/sync/')
  );
}

/**
 * Checks whether a Vite `.js.map` contains at least one source file in visual
 * coverage scope so vendor-only chunks skip expensive AST parsing & conversion.
 */
export function chunkHasInScopeSource(sourceMap, mapDir, rootDir) {
  const sources = sourceMap?.sources;
  if (!Array.isArray(sources) || sources.length === 0) return false;
  const rawSourceRoot = typeof sourceMap?.sourceRoot === 'string' ? sourceMap.sourceRoot : '';
  const sourceRoot = rawSourceRoot.startsWith('file://')
    ? fileURLToPath(rawSourceRoot)
    : rawSourceRoot;
  for (const src of sources) {
    if (typeof src !== 'string' || src.length === 0) continue;
    const normalizedSrc = src.startsWith('file://') ? src : toPosix(src);
    let resolved = normalizedSrc;
    if (!normalizedSrc.startsWith('file://') && !normalizedSrc.startsWith('/')) {
      resolved = sourceRoot
        ? resolve(mapDir, toPosix(sourceRoot), normalizedSrc)
        : resolve(mapDir, normalizedSrc);
    }
    const rel = normalizeMappedFilePath(resolved, rootDir);
    if (isInVisualCoverageScope(rel)) {
      return true;
    }
  }
  return false;
}

function hasFilterTokens(raw) {
  if (typeof raw !== 'string') return false;
  return raw.split(',').some((s) => s.trim().length > 0);
}

function parseArgs(argv) {
  const opts = {
    headSha: '',
    scenarios: '',
    flows: '',
    playwrightExit: 0,
    sourceRoot: '',
    distDir: '',
    rawDir: '',
    outDir: '',
    noHtml: false,
    allowSelfCheckFail: false,
    ignorePlaywrightExit: false,
    filterScenarioIds: '',
    expectedTotalScenarios: null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--head-sha=')) opts.headSha = arg.slice('--head-sha='.length);
    else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else if (arg.startsWith('--flows=')) opts.flows = arg.slice('--flows='.length);
    else if (arg.startsWith('--playwright-exit=')) {
      opts.playwrightExit = Number(arg.slice('--playwright-exit='.length)) || 0;
    } else if (arg.startsWith('--source-root=')) {
      opts.sourceRoot = arg.slice('--source-root='.length);
    } else if (arg.startsWith('--dist-dir=')) {
      opts.distDir = arg.slice('--dist-dir='.length);
    } else if (arg.startsWith('--raw-dir=')) {
      opts.rawDir = arg.slice('--raw-dir='.length);
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = arg.slice('--out-dir='.length);
    } else if (arg === '--no-html') {
      opts.noHtml = true;
    } else if (arg === '--allow-self-check-fail') {
      opts.allowSelfCheckFail = true;
    } else if (arg === '--ignore-playwright-exit') {
      opts.ignorePlaywrightExit = true;
    } else if (arg.startsWith('--filter-scenario-ids=')) {
      opts.filterScenarioIds = arg.slice('--filter-scenario-ids='.length);
    } else if (arg.startsWith('--expected-total-scenarios=')) {
      const n = Number(arg.slice('--expected-total-scenarios='.length));
      if (Number.isFinite(n) && n >= 0) opts.expectedTotalScenarios = n;
    } else {
      throw new Error(
        `Unknown argument: ${arg}. Allowed: --head-sha=, --scenarios=, --flows=, --playwright-exit=, --source-root=, --dist-dir=, --raw-dir=, --out-dir=, --no-html, --allow-self-check-fail, --ignore-playwright-exit, --filter-scenario-ids=, --expected-total-scenarios=`,
      );
    }
  }
  return opts;
}

function formatMetricCell(m) {
  if (!m || m.total === 0) return '— (0/0)';
  return `${m.pct.toFixed(1)}% (${m.covered}/${m.total})`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const rootDir = opts.sourceRoot ? resolve(cwd, opts.sourceRoot) : cwd;
  const distDir = opts.distDir ? resolve(cwd, opts.distDir) : resolve(cwd, 'dist-visual-coverage');
  const covDir = opts.outDir ? resolve(cwd, opts.outDir) : resolve(cwd, 'coverage-visual');
  const rawDir = opts.rawDir ? resolve(cwd, opts.rawDir) : resolve(covDir, '.raw');
  const htmlDir = resolve(covDir, 'html');

  if (!existsSync(rawDir)) {
    console.error(`[visual-coverage] Missing ${rawDir}. Run "npm run visual:coverage" first.`);
    process.exit(1);
  }

  const metaPath = resolve(rawDir, '_meta.json');
  const runMeta = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, 'utf8'))
    : { totalScenarios: 0, activeScenarios: 0, scenarios: [] };

  const filterSet = hasFilterTokens(opts.filterScenarioIds)
    ? new Set(opts.filterScenarioIds.split(',').map((s) => s.trim()).filter(Boolean))
    : null;

  const rawFiles = readdirSync(rawDir)
    .filter((f) => f.endsWith('.json') && f !== '_meta.json')
    .sort();
  const scenarioRecords = rawFiles
    .map((f) => JSON.parse(readFileSync(resolve(rawDir, f), 'utf8')))
    .filter((rec) => !filterSet || filterSet.has(rec.id));

  const { componentFiles, nameToFile } = buildComponentExportMap(rootDir);

  // Track primaryIn & visibleIn per component file + self-check
  const primaryInMap = new Map(componentFiles.map((f) => [f, []]));
  const visibleInMap = new Map(componentFiles.map((f) => [f, []]));
  const selfCheckFailures = [];

  for (const rec of scenarioRecords) {
    const ref = {
      id: rec.id,
      flow: rec.flow,
      flowTitle: rec.flowTitle,
      title: rec.title,
    };
    if (primaryInMap.has(rec.componentFile)) {
      primaryInMap.get(rec.componentFile).push(ref);
    }
    const visibleFiles = mapVisibleNamesToFiles(rec.visibleComponentNames, nameToFile);
    for (const vf of visibleFiles) {
      if (visibleInMap.has(vf)) {
        visibleInMap.get(vf).push(ref);
      }
    }
    if (!rec.failed && !visibleFiles.has(rec.componentFile)) {
      selfCheckFailures.push({
        id: rec.id,
        expected: rec.componentFile,
        detectedCount: visibleFiles.size,
      });
    }
  }

  // Load each unique /assets/*.js + .js.map and parse its AST once
  const chunkCache = new Map();
  let keptChunks = 0;
  let vendorSkippedChunks = 0;
  const missingMapFiles = [];
  const loadChunk = async (chunkUrl) => {
    const match = chunkUrl.match(/\/assets\/([^/?#]+\.js)(?:$|\?)/);
    if (!match) return null;
    const fileName = match[1];
    if (chunkCache.has(fileName)) return chunkCache.get(fileName);

    const jsPath = resolve(distDir, 'assets', fileName);
    const mapPath = `${jsPath}.map`;
    if (!existsSync(jsPath) || !existsSync(mapPath)) {
      missingMapFiles.push(fileName);
      chunkCache.set(fileName, null);
      return null;
    }

    const sourceMap = JSON.parse(readFileSync(mapPath, 'utf8'));
    if (!chunkHasInScopeSource(sourceMap, dirname(mapPath), rootDir)) {
      vendorSkippedChunks += 1;
      chunkCache.set(fileName, null);
      return null;
    }

    keptChunks += 1;
    const code = readFileSync(jsPath, 'utf8');
    const ast = await parseAstAsync(code);
    const entry = { jsPath, code, sourceMap, ast };
    chunkCache.set(fileName, entry);
    return entry;
  };

  // Convert V8 coverage per scenario and merge into one Istanbul CoverageMap
  const mergedMap = createCoverageMap({});
  let sanitizedNonBlockEntries = 0;
  for (const rec of scenarioRecords) {
    for (const script of rec.jsCoverage || []) {
      const chunk = await loadChunk(script.url);
      if (!chunk) continue;
      const { blockFunctions, nonBlockFunctionOnly, sanitizedNonBlockCount } =
        sanitizeV8ScriptFunctions(script.functions, chunk.code.length);
      sanitizedNonBlockEntries += sanitizedNonBlockCount;

      const converted = await convertChunkCoverage({
        code: chunk.code,
        sourceMap: chunk.sourceMap,
        ast: chunk.ast,
        jsPath: chunk.jsPath,
        functions: blockFunctions,
      });

      for (const [rawFile, fileCov] of Object.entries(converted)) {
        const rel = normalizeMappedFilePath(rawFile, rootDir);
        if (!isInVisualCoverageScope(rel)) continue;
        const abs = resolve(rootDir, rel);
        mergedMap.merge({
          [abs]: {
            ...fileCov,
            path: abs,
          },
        });
      }

      if (nonBlockFunctionOnly) {
        const fnOnlyConverted = await convertChunkCoverage({
          code: chunk.code,
          sourceMap: chunk.sourceMap,
          ast: chunk.ast,
          jsPath: chunk.jsPath,
          functions: nonBlockFunctionOnly,
        });
        for (const [rawFile, fileCov] of Object.entries(fnOnlyConverted)) {
          const rel = normalizeMappedFilePath(rawFile, rootDir);
          if (!isInVisualCoverageScope(rel)) continue;
          const abs = resolve(rootDir, rel);
          mergedMap.merge({
            [abs]: {
              ...stripStatementsAndBranches(fileCov),
              path: abs,
            },
          });
        }
      }
    }
  }

  // Write HTML report using @vitest/istanbul-lib-report (unless --no-html)
  mkdirSync(covDir, { recursive: true });
  if (!opts.noHtml) {
    mkdirSync(htmlDir, { recursive: true });
    const context = createContext({
      dir: htmlDir,
      defaultSummarizer: 'nested',
      coverageMap: mergedMap,
    });
    createReport('html').execute(context);
  }

  // Extract per-file summaries keyed by workspace-relative POSIX path
  const executedByFile = new Map();
  for (const absPath of mergedMap.files()) {
    const rel = toPosix(relative(rootDir, absPath));
    executedByFile.set(rel, normalizeExecuted(mergedMap.fileCoverageFor(absPath).toSummary()));
  }

  const components = componentFiles.map((file) => {
    const kind = getComponentKind(file);
    const primaryIn = primaryInMap.get(file) || [];
    const visibleIn = visibleInMap.get(file) || [];
    const executed = executedByFile.get(file) || emptyTotals();
    const status = classifyComponentStatus(
      kind,
      primaryIn.length,
      visibleIn.length,
      executed.functions.covered,
    );
    return {
      file,
      kind,
      status,
      primaryIn,
      visibleIn,
      executed,
    };
  });

  const componentByFile = new Map(components.map((c) => [c.file, c]));
  const allInScopeFiles = [
    ...new Set([
      ...componentFiles.filter((f) => !TEST_COMPAT_SHIM_FILES.has(f)),
      ...executedByFile.keys(),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const files = allInScopeFiles.map((file) => {
    const comp = componentByFile.get(file);
    if (comp) {
      return {
        file,
        kind: getFileKind(file),
        status: comp.status,
        primaryIn: comp.primaryIn,
        visibleIn: comp.visibleIn,
        executed: comp.executed,
      };
    }
    return {
      file,
      kind: getFileKind(file),
      status: 'js-only',
      primaryIn: [],
      visibleIn: [],
      executed: executedByFile.get(file) || emptyTotals(),
    };
  });

  const liveFeatures = components.filter((c) => c.kind === 'feature');
  const uiItems = components.filter((c) => c.kind === 'ui');
  const headline = {
    featureVisible: liveFeatures.filter((c) => c.visibleIn.length > 0).length,
    featurePrimary: liveFeatures.filter((c) => c.primaryIn.length > 0).length,
    featureTotal: liveFeatures.length,
    uiVisible: uiItems.filter((c) => c.visibleIn.length > 0).length,
    uiTotal: uiItems.length,
  };

  const areas = buildAreaSummary([...executedByFile.entries()]);
  const monoliths = MONOLITH_FILES.map((file) => ({
    file,
    executed: executedByFile.get(file) || emptyTotals(),
  }));

  const filtered = hasFilterTokens(opts.scenarios) || hasFilterTokens(opts.flows);
  const failedCount = scenarioRecords.filter((r) => r.failed).length;
  const selfCheckPassed = selfCheckFailures.length === 0;
  const hasMappedCoverage = executedByFile.size > 0;
  const expectedTotal =
    opts.expectedTotalScenarios !== null ? opts.expectedTotalScenarios : runMeta.totalScenarios;
  const playwrightOk = opts.ignorePlaywrightExit || opts.playwrightExit === 0;
  const complete =
    !filtered &&
    playwrightOk &&
    failedCount === 0 &&
    expectedTotal > 0 &&
    scenarioRecords.length === expectedTotal &&
    hasMappedCoverage &&
    selfCheckPassed;

  const summary = {
    schemaVersion: 1,
    headSha: opts.headSha,
    generatedAt: new Date().toISOString(),
    complete,
    filtered,
    capturedCount: scenarioRecords.length,
    totalScenarios: expectedTotal,
    failedCount,
    sanitizedNonBlockEntries,
    selfCheckPassed,
    selfCheckFailures,
    headline,
    areas,
    files,
    components,
    monoliths,
  };

  writeFileSync(resolve(covDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  console.log('\n### Visual Coverage Summary (React Fiber Visible DOM + V8 JS Executed)\n');
  console.log(
    `- Feature components visible at capture: **${headline.featureVisible} / ${headline.featureTotal}** (primary targeted: ${headline.featurePrimary} / ${headline.featureTotal})`,
  );
  console.log(`- UI primitives visible at capture: **${headline.uiVisible} / ${headline.uiTotal}**`);
  console.log(
    `- Run status: ${complete ? 'COMPLETE' : 'PARTIAL'} (${scenarioRecords.length}/${expectedTotal} scenarios, failed=${failedCount}, filtered=${filtered}, selfCheck=${selfCheckPassed ? 'PASS' : 'FAIL'})`,
  );

  console.log('\n| Area (JS Executed, incl. setup) | Files | Lines | Functions | Branches | Uncovered Branches |');
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: |');
  for (const a of areas) {
    console.log(
      `| \`${a.area}\` | ${a.files} | ${formatMetricCell(a.lines)} | ${formatMetricCell(a.functions)} | ${formatMetricCell(a.branches)} | ${a.uncoveredBranches} |`,
    );
  }

  const uncoveredFeatures = liveFeatures.filter((c) => c.visibleIn.length === 0);
  if (uncoveredFeatures.length > 0) {
    console.log(`\nNot visible at capture (${uncoveredFeatures.length} live feature components):`);
    for (const c of uncoveredFeatures) {
      const tag = c.status === 'transit-only' ? ' (transit-only JS)' : '';
      console.log(`  - ${c.file}${tag}`);
    }
  }
  const missingSuffix =
    missingMapFiles.length > 0 ? ` (${missingMapFiles.join(', ')})` : '';
  console.log(
    `[visual-coverage] Chunks: kept=${keptChunks}, vendorSkipped=${vendorSkippedChunks}, missingMap=${missingMapFiles.length}${missingSuffix}, sanitizedNonBlock=${sanitizedNonBlockEntries}`,
  );
  console.log('');

  if (scenarioRecords.length === 0) {
    console.error('[visual-coverage] ERROR — zero raw scenario coverage records found.');
    process.exit(1);
  }
  if (!hasMappedCoverage) {
    console.error(
      '[visual-coverage] ERROR — zero in-scope source files mapped from V8 coverage (check sourcemap format/paths).',
    );
    process.exit(1);
  }

  if (!selfCheckPassed) {
    if (opts.allowSelfCheckFail) {
      console.warn(
        `[visual-coverage] WARNING (non-fatal): ${selfCheckFailures.length} self-check failure(s) recorded.`,
      );
    } else {
      console.error('[visual-coverage] SELF-CHECK FAILED — scenario componentFile missing from visible DOM:');
      for (const f of selfCheckFailures) {
        console.error(`  - ${f.id}: expected ${f.expected} (detected ${f.detectedCount} files)`);
      }
      process.exit(1);
    }
  }
}

const isCli =
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  main().catch((err) => {
    console.error('[visual-coverage] Fatal error:', err);
    process.exit(1);
  });
}
