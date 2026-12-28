import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { parseAstAsync } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  buildAreaSummary,
  buildComponentExportMap,
  chunkHasInScopeSource,
  classifyComponentStatus,
  computeCoverageDelta,
  convertChunkCoverage,
  getComponentKind,
  getFileKind,
  mapVisibleNamesToFiles,
  normalizeMappedFilePath,
  sanitizeV8ScriptFunctions,
  stripStatementsAndBranches,
} from '../../scripts/build-visual-coverage.mjs';
import { loadBaseScenarioIds as loadDiffBaseScenarioIds, parseArgs as parseRunDiffArgs } from '../../scripts/run-visual-diff.mjs';

describe('build-visual-coverage helpers', () => {
  it('scans src/components/**/*.tsx cleanly and classifies live feature, UI, and compat shim counts', () => {
    const { componentFiles, nameToFile } = buildComponentExportMap(process.cwd());
    const feature = componentFiles.filter((f) => getComponentKind(f) === 'feature');
    const ui = componentFiles.filter((f) => getComponentKind(f) === 'ui');
    const shim = componentFiles.filter((f) => getComponentKind(f) === 'shim');

    expect(feature.length).toBeGreaterThanOrEqual(43);
    expect(ui.length).toBeGreaterThanOrEqual(12);
    expect(shim).toEqual(['src/components/TripSettingsPanel.tsx']);
    expect(nameToFile.get('ExpensesView')).toBe('src/components/ExpensesView.tsx');
    expect(nameToFile.get('AppHeader')).toBe('src/components/home/AppHeader.tsx');
    expect(nameToFile.get('SnowfallOverlay')).toBe('src/components/shared/SnowfallOverlay.tsx');
    expect(nameToFile.get('Button')).toBe('src/components/ui/Button.tsx');
  });

  it('maps visible React component names back to workspace-relative file paths', () => {
    const nameToFile = new Map([
      ['ExpensesView', 'src/components/ExpensesView.tsx'],
      ['Button', 'src/components/ui/Button.tsx'],
    ]);
    const mapped = mapVisibleNamesToFiles(
      ['ExpensesView', 'UnknownWrapper', 'Button', 'ExpensesView'],
      nameToFile,
    );
    expect([...mapped].sort()).toEqual([
      'src/components/ExpensesView.tsx',
      'src/components/ui/Button.tsx',
    ]);
  });

  it('classifies component visual coverage status accurately without conflating transit-only JS', () => {
    expect(classifyComponentStatus('shim', 0, 0, 0)).toBe('test-compat-shim');
    expect(classifyComponentStatus('feature', 2, 3, 10)).toBe('primary');
    expect(classifyComponentStatus('feature', 0, 5, 10)).toBe('visible-only');
    expect(classifyComponentStatus('feature', 0, 0, 4)).toBe('transit-only');
    expect(classifyComponentStatus('feature', 0, 0, 0)).toBe('uncovered');
  });

  it('aggregates visual V8 area summaries with uncovered branch counts', () => {
    const summary = buildAreaSummary([
      [
        'src/components/ExpensesView.tsx',
        {
          lines: { covered: 80, total: 100 },
          functions: { covered: 8, total: 10 },
          branches: { covered: 40, total: 60 },
        },
      ],
      [
        'src/components/ui/Button.tsx',
        {
          lines: { covered: 20, total: 20 },
          functions: { covered: 2, total: 2 },
          branches: { covered: 10, total: 12 },
        },
      ],
      [
        'src/sync/SyncContext.tsx',
        {
          lines: { covered: 200, total: 400 },
          functions: { covered: 30, total: 60 },
          branches: { covered: 100, total: 300 },
        },
      ],
      [
        'src/App.tsx',
        {
          lines: { covered: 50, total: 100 },
          functions: { covered: 5, total: 10 },
          branches: { covered: 20, total: 50 },
        },
      ],
      [
        'src/ignored/other.ts',
        {
          lines: { covered: 99, total: 99 },
          functions: { covered: 9, total: 9 },
          branches: { covered: 9, total: 9 },
        },
      ],
    ]);

    const byArea = new Map(summary.map((row) => [row.area, row]));
    expect(byArea.get('src/components')?.uncoveredBranches).toBe(20);
    expect(byArea.get('src/components/ui')?.uncoveredBranches).toBe(2);
    expect(byArea.get('src/sync')?.uncoveredBranches).toBe(200);
    expect(byArea.get('src/App.tsx')?.uncoveredBranches).toBe(30);
    expect(byArea.get('Total (visual scope)')?.files).toBe(4);
    expect(byArea.get('Total (visual scope)')?.uncoveredBranches).toBe(252);
  });

  it('detects whether a chunk sourcemap references any in-scope visual coverage source', () => {
    const rootDir = '/repo';
    const mapDir = '/repo/dist-visual-coverage/assets';

    expect(
      chunkHasInScopeSource(
        { sources: ['../../node_modules/react/index.js', '../../node_modules/firebase/app.js'] },
        mapDir,
        rootDir,
      ),
    ).toBe(false);

    expect(
      chunkHasInScopeSource(
        { sources: ['../../src/components/TripSettingsPanel.tsx'] },
        mapDir,
        rootDir,
      ),
    ).toBe(false);

    expect(
      chunkHasInScopeSource(
        { sources: ['../../node_modules/react/index.js', '../../src/components/ExpensesView.tsx'] },
        mapDir,
        rootDir,
      ),
    ).toBe(true);

    expect(
      chunkHasInScopeSource({ sources: ['../../src/sync/SyncContext.tsx'] }, mapDir, rootDir),
    ).toBe(true);

    expect(
      chunkHasInScopeSource({ sources: ['file:///repo/src/App.tsx?v=1'] }, mapDir, rootDir),
    ).toBe(true);

    expect(
      chunkHasInScopeSource(
        { sourceRoot: 'file:///repo/src', sources: ['components/ExpensesView.tsx'] },
        mapDir,
        rootDir,
      ),
    ).toBe(true);

    expect(
      chunkHasInScopeSource(
        { sources: ['..\\..\\src\\components\\ExpensesView.tsx'] },
        mapDir,
        rootDir,
      ),
    ).toBe(true);

    expect(
      chunkHasInScopeSource(
        { sources: ['\0vite/modulepreload-polyfill.js', null as unknown as string] },
        mapDir,
        rootDir,
      ),
    ).toBe(false);

    expect(chunkHasInScopeSource({ sources: [] }, mapDir, rootDir)).toBe(false);
    expect(chunkHasInScopeSource(null, mapDir, rootDir)).toBe(false);
  });

  it('sanitizes executed isBlockCoverage=false V8 records without inflating branches or lines', () => {
    const functions = [
      {
        functionName: '',
        isBlockCoverage: true,
        ranges: [{ startOffset: 0, endOffset: 500, count: 1 }],
      },
      {
        functionName: 'executedWithBlocks',
        isBlockCoverage: true,
        ranges: [
          { startOffset: 10, endOffset: 100, count: 2 },
          { startOffset: 50, endOffset: 80, count: 0 },
        ],
      },
      {
        functionName: 'executedWithoutBlocks',
        isBlockCoverage: false,
        ranges: [{ startOffset: 110, endOffset: 240, count: 1 }],
      },
      {
        functionName: 'unexecutedFn',
        isBlockCoverage: false,
        ranges: [{ startOffset: 250, endOffset: 300, count: 0 }],
      },
    ];

    const { blockFunctions, nonBlockFunctionOnly, sanitizedNonBlockCount } =
      sanitizeV8ScriptFunctions(functions, 500);

    expect(sanitizedNonBlockCount).toBe(1);
    // Executed block-covered function is preserved verbatim
    expect(blockFunctions[1]?.ranges).toEqual(functions[1]?.ranges);
    // Executed non-block function is clamped to 0 in blockFunctions so untaken branches stay 0
    expect(blockFunctions[2]?.ranges).toEqual([{ startOffset: 110, endOffset: 240, count: 0 }]);
    // Unexecuted function keeps count 0
    expect(blockFunctions[3]?.ranges).toEqual([{ startOffset: 250, endOffset: 300, count: 0 }]);

    // Companion fn-only list preserves positive count strictly for executed non-block functions
    expect(nonBlockFunctionOnly).not.toBeNull();
    expect(nonBlockFunctionOnly?.[0]?.ranges[0]?.count).toBe(0);
    expect(nonBlockFunctionOnly?.[1]?.ranges[0]?.count).toBe(0);
    expect(nonBlockFunctionOnly?.[2]?.ranges[0]?.count).toBe(1);
    expect(nonBlockFunctionOnly?.[3]?.ranges[0]?.count).toBe(0);

    // Whole-script wrapper with isBlockCoverage=false is neutralized without triggering fn-only pass
    const wholeScriptOnly = sanitizeV8ScriptFunctions(
      [
        {
          functionName: '',
          isBlockCoverage: false,
          ranges: [{ startOffset: 0, endOffset: 500, count: 1 }],
        },
      ],
      500,
    );
    expect(wholeScriptOnly.sanitizedNonBlockCount).toBe(1);
    expect(wholeScriptOnly.blockFunctions[0]?.ranges[0]?.count).toBe(0);
    expect(wholeScriptOnly.nonBlockFunctionOnly).toBeNull();
  });

  it('zeros statement and branch counts while preserving function hits in stripStatementsAndBranches', () => {
    const stripped = stripStatementsAndBranches({
      s: { '0': 3, '1': 1 },
      b: { '0': [2, 1], '1': [0, 4] },
      f: { '0': 1, '1': 0 },
    });
    expect(stripped.s).toEqual({ '0': 0, '1': 0 });
    expect(stripped.b).toEqual({ '0': [0, 0], '1': [0, 0] });
    expect(stripped.f).toEqual({ '0': 1, '1': 0 });
  });

  it('classifies unified visual-scope file kinds accurately', () => {
    expect(getFileKind('src/App.tsx')).toBe('app');
    expect(getFileKind('src/sync/SyncContext.tsx')).toBe('sync');
    expect(getFileKind('src/components/ui/Button.tsx')).toBe('ui');
    expect(getFileKind('src/components/ExpensesView.tsx')).toBe('feature');
    expect(getFileKind('src/components/admin/adminFlagPresentation.ts')).toBe('helper');
    expect(getFileKind('src/components/TripSettingsPanel.tsx')).toBe('shim');
  });

  it('computes compact Before-vs-After coverage deltas without duplicating primaryIn/visibleIn arrays', () => {
    const baseSummary = {
      headSha: 'aaa1111',
      complete: true,
      filtered: false,
      capturedCount: 91,
      totalScenarios: 91,
      failedCount: 0,
      selfCheckPassed: true,
      selfCheckFailures: [],
      headline: { featureVisible: 42, featurePrimary: 39, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
      areas: [
        {
          area: 'Total (visual scope)',
          files: 2,
          lines: { covered: 80, total: 100, pct: 80 },
          functions: { covered: 8, total: 10, pct: 80 },
          branches: { covered: 40, total: 60, pct: 66.7 },
          uncoveredBranches: 20,
        },
      ],
      files: [
        {
          file: 'src/components/ExpensesView.tsx',
          kind: 'feature',
          status: 'visible-only',
          primaryIn: [{ id: 'E01', flow: 3, flowTitle: 'Expenses', title: 'Feed' }],
          visibleIn: [{ id: 'E01', flow: 3, flowTitle: 'Expenses', title: 'Feed' }],
          executed: {
            lines: { covered: 50, total: 60, pct: 83.3 },
            functions: { covered: 5, total: 6, pct: 83.3 },
            branches: { covered: 20, total: 30, pct: 66.7 },
          },
        },
        {
          file: 'src/components/OldBanner.tsx',
          kind: 'feature',
          status: 'visible-only',
          primaryIn: [],
          visibleIn: [],
          executed: {
            lines: { covered: 30, total: 40, pct: 75 },
            functions: { covered: 3, total: 4, pct: 75 },
            branches: { covered: 20, total: 30, pct: 66.7 },
          },
        },
      ],
    };

    const headSummary = {
      headSha: 'bbb2222',
      complete: true,
      filtered: false,
      capturedCount: 92,
      totalScenarios: 92,
      failedCount: 0,
      selfCheckPassed: true,
      selfCheckFailures: [],
      headline: { featureVisible: 43, featurePrimary: 40, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
      areas: [
        {
          area: 'Total (visual scope)',
          files: 2,
          lines: { covered: 86, total: 100, pct: 86 },
          functions: { covered: 9, total: 10, pct: 90 },
          branches: { covered: 44, total: 60, pct: 73.3 },
          uncoveredBranches: 16,
        },
      ],
      files: [
        {
          file: 'src/components/ExpensesView.tsx',
          kind: 'feature',
          status: 'primary',
          primaryIn: [{ id: 'E01', flow: 3, flowTitle: 'Expenses', title: 'Feed' }],
          visibleIn: [{ id: 'E01', flow: 3, flowTitle: 'Expenses', title: 'Feed' }],
          executed: {
            lines: { covered: 56, total: 60, pct: 93.3 },
            functions: { covered: 6, total: 6, pct: 100 },
            branches: { covered: 24, total: 30, pct: 80 },
          },
        },
        {
          file: 'src/components/NewBanner.tsx',
          kind: 'feature',
          status: 'primary',
          primaryIn: [{ id: 'E03', flow: 3, flowTitle: 'Expenses', title: 'Banner' }],
          visibleIn: [],
          executed: {
            lines: { covered: 30, total: 40, pct: 75 },
            functions: { covered: 3, total: 4, pct: 75 },
            branches: { covered: 20, total: 30, pct: 66.7 },
          },
        },
      ],
    };

    const delta = computeCoverageDelta(baseSummary, headSummary, {
      baseSha: 'aaa1111',
      headSha: 'bbb2222',
    });

    expect(delta.status).toBe('ok');
    expect(delta.summaryCounts).toEqual({
      changedFiles: 3,
      addedFiles: 1,
      removedFiles: 1,
      hasCoverageChange: true,
    });
    const expRow = delta.files.find((f) => f.file === 'src/components/ExpensesView.tsx')!;
    expect(expRow.prevStatus).toBe('visible-only');
    expect(expRow.status).toBe('primary');
    expect(expRow.changed).toBe(true);
    // Compact payload: no primaryIn/visibleIn duplicated in delta rows
    expect('primaryIn' in expRow).toBe(false);
    expect('visibleIn' in expRow).toBe(false);

    const addedRow = delta.files.find((f) => f.file === 'src/components/NewBanner.tsx')!;
    expect(addedRow.isNewFile).toBe(true);
    expect(addedRow.before).toBeNull();

    const removedRow = delta.files.find((f) => f.file === 'src/components/OldBanner.tsx')!;
    expect(removedRow.isRemovedFile).toBe(true);
    expect(removedRow.after).toBeNull();

    // Filtered run returns partial status with null Before metrics (never fakes 0.0 pp)
    const partial = computeCoverageDelta(baseSummary, headSummary, {
      filtered: true,
      filterReason: 'filtered run (--scenarios=E03)',
    });
    expect(partial.status).toBe('partial');
    expect(partial.reason).toBe('filtered run (--scenarios=E03)');
    expect(partial.headline.before).toBeNull();
    expect(partial.areas[0]?.branchesBefore).toBeNull();
    expect(partial.summaryCounts.hasCoverageChange).toBe(false);

    // Identical summaries yield zero change
    const zero = computeCoverageDelta(baseSummary, baseSummary);
    expect(zero.status).toBe('ok');
    expect(zero.summaryCounts.hasCoverageChange).toBe(false);
    expect(zero.summaryCounts.changedFiles).toBe(0);
  });

  it('rejects --with-coverage on non-diff modes and loads base scenario IDs cleanly', () => {
    expect(parseRunDiffArgs(['--mode=diff', '--with-coverage', '--no-html'])).toMatchObject({
      mode: 'diff',
      withCoverage: true,
      noHtml: true,
    });
    expect(() => parseRunDiffArgs(['--mode=gallery', '--with-coverage'])).toThrow(/only supported with --mode=diff/);
    expect(() => parseRunDiffArgs(['--mode=coverage', '--with-coverage'])).toThrow(/only supported with --mode=diff/);
    expect(() => parseRunDiffArgs(['--mode=self-test', '--with-coverage'])).toThrow(/only supported with --mode=diff/);
    expect(() => parseRunDiffArgs(['--mode=gallery', '--no-html'])).toThrow(/requires --mode=coverage or --with-coverage/);

    const ids = loadDiffBaseScenarioIds(process.cwd());
    expect(ids.length).toBeGreaterThanOrEqual(90);
    expect(ids).toContain('E03');
  });

  it('preserves logical-expression && branch counts across repeated conversions of the same cached AST', async () => {
    const code = 'export function check(a, b) { return a && b; }\n';
    const ast = await parseAstAsync(code);
    const jsPath = '/repo/dist/assets/chunk.js';
    const bStart = code.indexOf('b;');
    const bEnd = bStart + 1;

    // Pass 1: a is falsy so RHS `b` is NOT executed (count: 0)
    const pass1 = await convertChunkCoverage({
      code,
      ast,
      jsPath,
      functions: [
        {
          functionName: 'check',
          isBlockCoverage: true,
          ranges: [
            { startOffset: 0, endOffset: code.length, count: 1 },
            { startOffset: bStart, endOffset: bEnd, count: 0 },
          ],
        },
      ],
    });

    // Pass 2: SAME cached `ast` object, a is truthy so BOTH `a` and `b` execute (count: 1)
    const pass2 = await convertChunkCoverage({
      code,
      ast,
      jsPath,
      functions: [
        {
          functionName: 'check',
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: code.length, count: 1 }],
        },
      ],
    });

    const merged = createCoverageMap({});
    for (const cov of [pass1, pass2]) {
      const fileCov = cov[jsPath] as Record<string, unknown>;
      expect(fileCov).toBeDefined();
      merged.merge({ [jsPath]: fileCov as never });
    }
    const summary = merged.fileCoverageFor(jsPath).toSummary();
    expect(summary.branches.total).toBe(2);
    expect(summary.branches.covered).toBe(2);
    // Without structuredClone(ast), pass2 skipped the LogicalExpression via ast-v8-to-istanbul's WeakSet!
    const rawBranches = merged.fileCoverageFor(jsPath).b['0'];
    expect(rawBranches).toEqual([2, 1]);
  });

  it('rejects /node_modules/ paths before lastIndexOf(/src/) fallback and surfaces HEAD/Base partial delta states', () => {
    expect(
      normalizeMappedFilePath('/other-root/node_modules/pkg/src/components/Widget.tsx', '/tmp/base'),
    ).toBeNull();
    expect(
      normalizeMappedFilePath('node_modules/pkg/src/sync/helper.ts', '/tmp/base'),
    ).toBeNull();
    expect(
      normalizeMappedFilePath('/other-root/src/components/ExpensesView.tsx?v=1', '/tmp/base'),
    ).toBe('src/components/ExpensesView.tsx');

    // HEAD self-check failure must mark delta partial (never ok)
    const headSelfCheckFail = computeCoverageDelta(
      { headSha: 'a1', complete: true, capturedCount: 91, totalScenarios: 91, failedCount: 0, areas: [{}], files: [], headline: {} },
      { headSha: 'b2', complete: false, selfCheckPassed: false, selfCheckFailures: [{ id: 'E03' }], capturedCount: 91, totalScenarios: 91, failedCount: 0, areas: [], files: [], headline: {} },
    );
    expect(headSelfCheckFail.status).toBe('partial');
    expect(headSelfCheckFail.reason).toBe('after self-check failed (1)');

    // Base failed scenario -> partial
    const baseFailed = computeCoverageDelta(
      { headSha: 'a1', complete: false, capturedCount: 91, totalScenarios: 91, failedCount: 2, areas: [{}], files: [], headline: {} },
      { headSha: 'b2', complete: true, selfCheckPassed: true, capturedCount: 91, totalScenarios: 91, failedCount: 0, areas: [], files: [], headline: {} },
    );
    expect(baseFailed.status).toBe('partial');
    expect(baseFailed.reason).toBe('before pass had 2 failed scenario(s)');

    // Base incomplete capture -> partial
    const baseIncomplete = computeCoverageDelta(
      { headSha: 'a1', complete: false, capturedCount: 89, totalScenarios: 91, failedCount: 0, areas: [{}], files: [], headline: {} },
      { headSha: 'b2', complete: true, selfCheckPassed: true, capturedCount: 91, totalScenarios: 91, failedCount: 0, areas: [], files: [], headline: {} },
    );
    expect(baseIncomplete.status).toBe('partial');
    expect(baseIncomplete.reason).toBe('before capture incomplete (89/91)');

    // Missing HEAD -> unavailable
    const missingHead = computeCoverageDelta(null, null, { reason: 'builder crashed' });
    expect(missingHead.status).toBe('unavailable');
    expect(missingHead.reason).toBe('builder crashed');
    expect(missingHead.removedScenarioIds).toEqual([]);

    // Base removed/renamed scenarios & base self-check warnings are preserved on delta
    const withBaseDiagnostics = computeCoverageDelta(
      {
        headSha: 'a1',
        complete: false,
        selfCheckPassed: false,
        selfCheckFailures: [{ id: 'E01' }, { id: 'E02' }],
        capturedCount: 90,
        totalScenarios: 90,
        failedCount: 0,
        areas: [
          {
            area: 'src/components',
            files: 1,
            lines: { covered: 10, total: 10 },
            functions: { covered: 1, total: 1 },
            branches: { covered: 2, total: 2 },
            uncoveredBranches: 0,
          },
        ],
        files: [],
        headline: {},
      },
      {
        headSha: 'b2',
        complete: true,
        selfCheckPassed: true,
        capturedCount: 90,
        totalScenarios: 90,
        failedCount: 0,
        areas: [
          {
            area: 'src/components',
            files: 1,
            lines: { covered: 10, total: 10 },
            functions: { covered: 1, total: 1 },
            branches: { covered: 2, total: 2 },
            uncoveredBranches: 0,
          },
        ],
        files: [],
        headline: {},
      },
      { removedScenarioIds: ['M09', 'E05'] },
    );
    expect(withBaseDiagnostics.status).toBe('ok');
    expect(withBaseDiagnostics.baseSelfCheckWarnings).toBe(2);
    expect(withBaseDiagnostics.removedScenarioIds).toEqual(['E05', 'M09']);
  });
});
