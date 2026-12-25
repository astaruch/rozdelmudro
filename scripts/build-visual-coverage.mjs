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

function normalizeMappedFilePath(rawPath, rootDir) {
  let clean = rawPath;
  if (clean.startsWith('file://')) {
    clean = fileURLToPath(clean);
  }
  const qIdx = clean.indexOf('?');
  if (qIdx >= 0) {
    clean = clean.slice(0, qIdx);
  }
  const cleanPosix = toPosix(clean);
  const rel = toPosix(relative(rootDir, cleanPosix));
  if (!rel.startsWith('..') && !rel.startsWith('/')) {
    return rel;
  }
  const idx = cleanPosix.indexOf('/src/');
  if (idx >= 0) return cleanPosix.slice(idx + 1);
  return null;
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
  const opts = { headSha: '', scenarios: '', flows: '', playwrightExit: 0 };
  for (const arg of argv) {
    if (arg.startsWith('--head-sha=')) opts.headSha = arg.slice('--head-sha='.length);
    else if (arg.startsWith('--scenarios=')) opts.scenarios = arg.slice('--scenarios='.length);
    else if (arg.startsWith('--flows=')) opts.flows = arg.slice('--flows='.length);
    else if (arg.startsWith('--playwright-exit=')) {
      opts.playwrightExit = Number(arg.slice('--playwright-exit='.length)) || 0;
    } else {
      throw new Error(
        `Unknown argument: ${arg}. Allowed: --head-sha=, --scenarios=, --flows=, --playwright-exit=`,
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
  const rootDir = process.cwd();
  const distDir = resolve(rootDir, 'dist-visual-coverage');
  const covDir = resolve(rootDir, 'coverage-visual');
  const rawDir = resolve(covDir, '.raw');
  const htmlDir = resolve(covDir, 'html');

  if (!existsSync(rawDir)) {
    console.error(`[visual-coverage] Missing ${rawDir}. Run "npm run visual:coverage" first.`);
    process.exit(1);
  }

  const metaPath = resolve(rawDir, '_meta.json');
  const runMeta = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, 'utf8'))
    : { totalScenarios: 0, activeScenarios: 0, scenarios: [] };

  const rawFiles = readdirSync(rawDir)
    .filter((f) => f.endsWith('.json') && f !== '_meta.json')
    .sort();
  const scenarioRecords = rawFiles.map((f) => JSON.parse(readFileSync(resolve(rawDir, f), 'utf8')));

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
  for (const rec of scenarioRecords) {
    for (const script of rec.jsCoverage || []) {
      const chunk = await loadChunk(script.url);
      if (!chunk) continue;
      const converted = await astV8ToIstanbul({
        code: chunk.code,
        sourceMap: chunk.sourceMap,
        coverage: {
          url: pathToFileURL(chunk.jsPath).href,
          functions: script.functions,
        },
        ast: chunk.ast,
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
    }
  }

  // Write HTML report using @vitest/istanbul-lib-report
  mkdirSync(htmlDir, { recursive: true });
  const context = createContext({
    dir: htmlDir,
    defaultSummarizer: 'nested',
    coverageMap: mergedMap,
  });
  createReport('html').execute(context);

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
  const complete =
    !filtered &&
    opts.playwrightExit === 0 &&
    failedCount === 0 &&
    runMeta.totalScenarios > 0 &&
    scenarioRecords.length === runMeta.totalScenarios &&
    hasMappedCoverage &&
    selfCheckPassed;

  const summary = {
    schemaVersion: 1,
    headSha: opts.headSha,
    generatedAt: new Date().toISOString(),
    complete,
    filtered,
    capturedCount: scenarioRecords.length,
    totalScenarios: runMeta.totalScenarios,
    failedCount,
    selfCheckPassed,
    selfCheckFailures,
    headline,
    areas,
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
    `- Run status: ${complete ? 'COMPLETE' : 'PARTIAL'} (${scenarioRecords.length}/${runMeta.totalScenarios} scenarios, failed=${failedCount}, filtered=${filtered}, selfCheck=${selfCheckPassed ? 'PASS' : 'FAIL'})`,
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
    `[visual-coverage] Chunks: kept=${keptChunks}, vendorSkipped=${vendorSkippedChunks}, missingMap=${missingMapFiles.length}${missingSuffix}`,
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
    console.error('[visual-coverage] SELF-CHECK FAILED — scenario componentFile missing from visible DOM:');
    for (const f of selfCheckFailures) {
      console.error(`  - ${f.id}: expected ${f.expected} (detected ${f.detectedCount} files)`);
    }
    process.exit(1);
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
