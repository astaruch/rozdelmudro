import { describe, expect, it } from 'vitest';
import {
  buildAreaSummary,
  buildComponentExportMap,
  chunkHasInScopeSource,
  classifyComponentStatus,
  getComponentKind,
  mapVisibleNamesToFiles,
} from '../../scripts/build-visual-coverage.mjs';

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
});
