import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Script } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildHtml,
  buildScenarioCaptures,
  classifyScenarioDiffStatus,
  computeScenarioIsNew,
  extractScenarioIdsFromSource,
  formatFeedbackRegionsLine,
  loadBaseScenarioIds,
  loadVisualCoverageDelta,
  validateSafeImageSrc,
} from '../../scripts/generate-visual-gallery.mjs';
import {
  buildVisualSummaryMarkdown,
  detectHasCoverageChange,
  safeScenarioId,
  safeSourcePath,
  safeTextLabel,
} from '../../scripts/write-visual-summary.mjs';
import {
  acquireRunLock,
  collectBaseStatus,
  computeVisualExitCode,
  extractPreflightRegistry,
  formatDisplayLabels,
  parseArgs,
  resolveBaseCommit,
  sanitizeDisplayLabel,
  shouldInstallBaseDependencies,
  validateFiltersPreflight,
  validateVisualWorkersEnv,
} from '../../scripts/run-visual-diff.mjs';
import {
  analyzeVisualDiffCapture,
  decodePngRgba,
  extractDiffRegionsFromBuffer,
  extractDiffRegionsFromRgba,
  extractShiftAwareRegions,
  mergeNestedRegions,
  readPngDimensionsFromBuffer,
} from '../../scripts/visual-diff-regions.mjs';
import { resolveActiveScenarios } from '../../e2e-visual/scenarioFilter';
import { VISUAL_FLOWS, VISUAL_SCENARIOS } from '../../e2e-visual/scenarios';
import type { FlowMeta, VisualScenario } from '../../e2e-visual/types';

describe('generate-visual-gallery scenario diff helpers', () => {
  it('extracts string VisualScenario IDs while ignoring numeric FlowMeta IDs', () => {
    const sample = `
export const FLOW_1_META: FlowMeta = {
  id: 1,
  slug: 'entry-home',
  title: 'Entry, Home & New Trip',
};

export const FLOW_1_SCENARIOS: VisualScenario[] = [
  {
    id: 'E03',
    flow: 1,
    title: 'Landing (guest mode ON)',
  },
  {
    id: "H01",
    flow: 1,
    title: 'Home dashboard',
  },
  {
    id: 'M05',
    flow: 2,
    title: 'Compare options',
  },
];
`;
    const ids = extractScenarioIdsFromSource(sample);
    expect([...ids].sort()).toEqual(['E03', 'H01', 'M05']);
  });

  it('marks scenarios missing from baseIds as new and fails safe when baseIds is null', () => {
    const baseIds = new Set(['I05', 'X01', 'B01']);
    expect(computeScenarioIsNew('E03', baseIds)).toBe(true);
    expect(computeScenarioIsNew('X01', baseIds)).toBe(false);
    expect(computeScenarioIsNew('E03', null)).toBe(false);
  });

  it('classifies diff outcomes across same, changed, new-no-baseline, failed, and gallery modes', () => {
    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'passed', errorSummary: '' },
        hasBaseline: true,
      }),
    ).toBe('same');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'failed', errorSummary: '240 pixels (ratio 0.01) are different.' },
        hasBaseline: true,
      }),
    ).toBe('changed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: {
          status: 'failed',
          errorSummary: "Error: A snapshot doesn't exist at .visual-baselines/iphone15-light/Z01.png",
        },
        baseFailed: true,
        isNew: true,
        hasBaseline: false,
      }),
    ).toBe('new-no-baseline');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: {
          status: 'failed',
          errorMessages: [
            "\u001b[31mError:\u001b[39m A snapshot doesn't exist at .visual-baselines/iphone15-light/H01.png",
          ],
        },
        baseFailed: true,
        isNew: false,
        hasBaseline: false,
      }),
    ).toBe('base-failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: {
          status: 'failed',
          errorMessages: [
            '240 pixels (ratio 0.01) are different.',
            'Error: Timeout waiting for locator',
          ],
        },
        hasBaseline: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: {
          status: 'failed',
          errorMessages: ['Failed to take two consecutive stable screenshots.'],
        },
        hasBaseline: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'timedOut', errorMessages: [] },
        hasBaseline: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'interrupted', errorMessages: [] },
        hasBaseline: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'passed' },
        identicalBundle: true,
      }),
    ).toBe('same');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'timedOut' },
        identicalBundle: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: undefined,
        identicalBundle: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: false,
        pwResult: { status: 'failed', errorSummary: 'Timeout waiting for locator' },
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: { status: 'failed', errorSummary: 'expect(locator).toBeVisible() failed' },
        hasBaseline: true,
      }),
    ).toBe('failed');

    expect(
      classifyScenarioDiffStatus({
        mode: 'gallery',
        hasMeta: true,
        pwResult: { status: 'passed' },
      }),
    ).toBe('captured');

    expect(
      classifyScenarioDiffStatus({
        mode: 'gallery',
        hasMeta: false,
        pwResult: { status: 'failed' },
      }),
    ).toBe('failed');
  });

  it('computes distinct exit codes for clean (0), reviewable diff (2), and hard failure (1)', () => {
    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 0, newNoBaseline: 0, failed: 0 },
        generatorExit: 0,
        playwrightExit: 0,
      }),
    ).toBe(0);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 3, newNoBaseline: 0, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(2);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 0, newNoBaseline: 1, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(2);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, same: 9, changed: 0, newNoBaseline: 0, baseFailed: 1, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(2);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 11, same: 0, changed: 0, newNoBaseline: 1, baseFailed: 10, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 11, same: 9, changed: 0, newNoBaseline: 1, baseFailed: 1, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(2);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 0, newNoBaseline: 0, baseFailed: 10, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 0, newNoBaseline: 0, baseCrashed: true, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: null,
        generatorExit: 0,
        playwrightExit: 0,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 0, changed: 0, newNoBaseline: 0, failed: 0 },
        generatorExit: 0,
        playwrightExit: 0,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 1, newNoBaseline: 0, failed: 1 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'self-test',
        summary: { total: 10, changed: 1, newNoBaseline: 0, failed: 0 },
        generatorExit: 0,
        playwrightExit: 1,
      }),
    ).toBe(1);

    expect(
      computeVisualExitCode({
        mode: 'gallery',
        summary: { total: 10, changed: 0, newNoBaseline: 0, failed: 0 },
        generatorExit: 0,
        playwrightExit: 0,
      }),
    ).toBe(0);

    expect(
      computeVisualExitCode({
        mode: 'diff',
        summary: { total: 10, changed: 0, newNoBaseline: 0, failed: 0 },
        generatorExit: 1,
        playwrightExit: 0,
      }),
    ).toBe(1);
  });

  it('detects whether base package-lock.json requires isolated npm ci (ignoring version-only bumps)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rm-lock-test-'));
    const baseDir = join(tmp, 'base');
    const headDir = join(tmp, 'head');
    try {
      const a = mkdtempSync(join(tmpdir(), 'rm-lock-a-'));
      const b = mkdtempSync(join(tmpdir(), 'rm-lock-b-'));
      try {
        writeFileSync(
          join(a, 'package-lock.json'),
          JSON.stringify({
            name: 'rozdel-mudro',
            version: '1.2.2',
            lockfileVersion: 3,
            packages: { '': { name: 'rozdel-mudro', version: '1.2.2' }, a: { version: '1.0.0' } },
          }),
        );
        writeFileSync(
          join(b, 'package-lock.json'),
          JSON.stringify({
            name: 'rozdel-mudro',
            version: '1.3.0',
            lockfileVersion: 3,
            packages: { '': { name: 'rozdel-mudro', version: '1.3.0' }, a: { version: '1.0.0' } },
          }),
        );
        expect(shouldInstallBaseDependencies(a, b)).toBe(false);

        writeFileSync(
          join(b, 'package-lock.json'),
          JSON.stringify({
            name: 'rozdel-mudro',
            version: '1.3.0',
            lockfileVersion: 3,
            packages: { '': { name: 'rozdel-mudro', version: '1.3.0' }, a: { version: '2.0.0' } },
          }),
        );
        expect(shouldInstallBaseDependencies(a, b)).toBe(true);

        expect(shouldInstallBaseDependencies(baseDir, headDir)).toBe(true);
      } finally {
        rmSync(a, { recursive: true, force: true });
        rmSync(b, { recursive: true, force: true });
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('pins strict threshold, maxDiffPixels, and updateSnapshots in playwright.visual.config.ts with zero per-call overrides', () => {
    const config = readFileSync(resolve(process.cwd(), 'playwright.visual.config.ts'), 'utf8');
    const spec = readFileSync(resolve(process.cwd(), 'e2e-visual/visual.spec.ts'), 'utf8');

    expect(config).toMatch(/updateSnapshots:\s*'none'/);
    expect(config).toMatch(/threshold:\s*0\.02\b/);
    expect(config).toMatch(/maxDiffPixels:\s*0\b/);
    expect(spec).not.toMatch(/\bmaxDiffPixels\s*:/);
    expect(spec).not.toMatch(/\bthreshold\s*:/);
  });

  it('classifies non-diff toHaveScreenshot errors and missing pwResult as failed (not changed)', () => {
    const cases = [
      'expect(page).toHaveScreenshot(expected) failed\nTimeout 10000ms exceeded.',
      'expect(page).toHaveScreenshot(expected) failed\nTarget page, context or browser has been closed',
      'expect(page).toHaveScreenshot(expected) failed\nTarget crashed',
      'expect(page).toHaveScreenshot(expected) failed\nInvalid PNG',
      'Error: Expect "soft toHaveScreenshot(crash.png)": Expect failed\nCall log:\n  - 324636 pixels (ratio 0.97 of all image pixels) are different.\n  - waiting 100ms before taking screenshot',
    ];
    for (const msg of cases) {
      expect(
        classifyScenarioDiffStatus({
          mode: 'diff',
          hasMeta: true,
          pwResult: { status: 'failed', errorMessages: [msg] },
          hasBaseline: true,
        }),
      ).toBe('failed');
    }

    expect(
      classifyScenarioDiffStatus({
        mode: 'diff',
        hasMeta: true,
        pwResult: undefined,
        hasBaseline: true,
      }),
    ).toBe('failed');
  });

  it('enforces atomic lock acquisition, live-PID rejection, stale recovery, and takeover guard', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rm-lock-test-'));
    const fakeRoot = join(tmp, 'repo');
    const lockDir = join(tmp, 'locks');
    mkdirSync(fakeRoot, { recursive: true });
    mkdirSync(lockDir, { recursive: true });
    try {
      const release1 = acquireRunLock(fakeRoot, lockDir);
      expect(() => acquireRunLock(fakeRoot, lockDir)).toThrow(/already active/);
      release1();

      // Dead PID stale lock can be recovered cleanly and released by token.
      const canonical = realpathSync(fakeRoot);
      const key = createHash('sha256').update(canonical).digest('hex').slice(0, 12);
      const lockPath = join(lockDir, `rm-visual-lock-${key}.pid`);
      const guardPath = `${lockPath}.takeover`;
      writeFileSync(
        lockPath,
        `${JSON.stringify({ pid: 999_999_999, token: 'dead', createdAt: 0 })}\n`,
        'utf8',
      );
      const release2 = acquireRunLock(fakeRoot, lockDir);
      expect(existsSync(guardPath)).toBe(false);
      expect(existsSync(lockPath)).toBe(true);
      release2();
      expect(existsSync(lockPath)).toBe(false);

      // Concurrent takeover guard rejects a second recoverer and hints when owner PID is dead.
      writeFileSync(
        lockPath,
        `${JSON.stringify({ pid: 999_999_999, token: 'dead2', createdAt: 0 })}\n`,
        'utf8',
      );
      writeFileSync(
        guardPath,
        `${JSON.stringify({ pid: 999_999_998, token: 'dead-guard', createdAt: 0 })}\n`,
        'utf8',
      );
      expect(() => acquireRunLock(fakeRoot, lockDir)).toThrow(/no longer running/);
      rmSync(guardPath, { force: true });
      rmSync(lockPath, { force: true });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('collects base status and rejects leading "-" refs in resolveBaseCommit / loadBaseScenarioIds', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rm-base-status-'));
    try {
      expect(collectBaseStatus(1, join(tmp, 'missing.json'))).toEqual({
        baseExitCode: 1,
        hasResults: false,
        failedIds: [],
      });

      const corrupt = join(tmp, 'corrupt.json');
      writeFileSync(corrupt, '{bad', 'utf8');
      expect(collectBaseStatus(1, corrupt)).toEqual({
        baseExitCode: 1,
        hasResults: false,
        failedIds: [],
      });

      const valid = join(tmp, 'results.json');
      writeFileSync(
        valid,
        JSON.stringify({
          suites: [
            {
              specs: [
                { title: 'E01 — Landing', tests: [{ results: [{ status: 'passed' }] }] },
                { title: 'H01 — Home', tests: [{ results: [{ status: 'failed' }] }] },
              ],
            },
          ],
        }),
        'utf8',
      );
      expect(collectBaseStatus(1, valid)).toEqual({
        baseExitCode: 1,
        hasResults: true,
        failedIds: ['H01'],
      });

      expect(() => resolveBaseCommit('--help', tmp)).toThrow(/leading "-"/);
      expect(() => loadBaseScenarioIds('--help', tmp)).toThrow(/leading "-"/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('filters scenarios strictly by scenario ID, numeric flow ID, or flow slug', () => {
    const flows: FlowMeta[] = [
      { id: 1, slug: 'entry-home', title: 'Entry', summary: '', entryLabel: '' },
      { id: 4, slug: 'expense-form', title: 'Expense Form', summary: '', entryLabel: '' },
    ];
    const mk = (id: string, flow: number): VisualScenario => ({
      id,
      flow,
      flowTitle: '',
      title: id,
      phase: 'P2',
      componentFile: 'src/App.tsx',
      routeHint: '#/',
      captureMode: 'viewport',
      run: async () => {},
    });
    const scenarios = [mk('E01', 1), mk('H01', 1), mk('F01', 4), mk('F02', 4)];

    expect(resolveActiveScenarios({ scenarios, flows }).map((s) => s.id)).toEqual([
      'E01',
      'H01',
      'F01',
      'F02',
    ]);
    expect(
      resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: 'H01, F02' }).map((s) => s.id),
    ).toEqual(['H01', 'F02']);
    expect(resolveActiveScenarios({ scenarios, flows, flowIdsRaw: '4' }).map((s) => s.id)).toEqual([
      'F01',
      'F02',
    ]);
    expect(
      resolveActiveScenarios({ scenarios, flows, flowIdsRaw: 'entry-home' }).map((s) => s.id),
    ).toEqual(['E01', 'H01']);
    expect(
      resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: 'E01', flowIdsRaw: '4' }).map(
        (s) => s.id,
      ),
    ).toEqual(['E01', 'F01', 'F02']);

    expect(() =>
      resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: 'H01,ZZ9' }),
    ).toThrow(/Unknown scenario ID\(s\): ZZ9.*Valid IDs: E01, H01, F01, F02/);
    expect(() => resolveActiveScenarios({ scenarios, flows, flowIdsRaw: '99' })).toThrow(
      /Unknown flow filter\(s\): 99.*Valid flows: 1 \(entry-home\), 4 \(expense-form\)/,
    );
    expect(() => resolveActiveScenarios({ scenarios, flows, flowIdsRaw: ' , ' })).toThrow(
      /Invalid empty --flows filter/,
    );
    expect(() => resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: ',,,' })).toThrow(
      /Invalid empty --scenarios filter/,
    );
    expect(
      resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: 'H01, H01, E01' }).map(
        (s) => s.id,
      ),
    ).toEqual(['E01', 'H01']);
    expect(
      resolveActiveScenarios({ scenarios, flows, flowIdsRaw: 'Expense-Form,4' }).map((s) => s.id),
    ).toEqual(['F01', 'F02']);
    expect(() => resolveActiveScenarios({ scenarios, flows, scenarioIdsRaw: 'h01' })).toThrow(
      /Unknown scenario ID\(s\): h01/,
    );
  });

  it('keeps preflight filter registry in exact parity with VISUAL_SCENARIOS & VISUAL_FLOWS and validates VISUAL_WORKERS', () => {
    const registry = extractPreflightRegistry();
    expect([...registry.validScenarioIds].sort()).toEqual(
      VISUAL_SCENARIOS.map((s) => s.id).sort(),
    );
    for (const flow of VISUAL_FLOWS) {
      expect(registry.flowIdByToken.get(String(flow.id))).toBe(flow.id);
      expect(registry.flowIdByToken.get(flow.slug.toLowerCase())).toBe(flow.id);
    }
    expect(registry.validFlowLabels).toHaveLength(VISUAL_FLOWS.length);

    expect(() => validateFiltersPreflight('', undefined)).toThrow(/Invalid empty --scenarios filter/);
    expect(() => validateFiltersPreflight(undefined, '')).toThrow(/Invalid empty --flows filter/);
    expect(() => validateFiltersPreflight(undefined, ' , ')).toThrow(/Invalid empty --flows filter/);
    expect(() => validateFiltersPreflight('H01', '4')).not.toThrow();

    expect(() => validateVisualWorkersEnv('0')).toThrow(/Invalid VISUAL_WORKERS/);
    expect(() => validateVisualWorkersEnv('abc')).toThrow(/Invalid VISUAL_WORKERS/);
    expect(() => validateVisualWorkersEnv('2')).not.toThrow();
    expect(() => validateVisualWorkersEnv(undefined)).not.toThrow();
    expect(() => validateVisualWorkersEnv('')).not.toThrow();
  });

  it('enforces fork-safe, least-privilege, SHA-pinned invariants in visual-review.yml', () => {
    const workflowPath = resolve(process.cwd(), '.github/workflows/visual-review.yml');
    const rawYml = readFileSync(workflowPath, 'utf8');
    const yml = rawYml
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*#.*$/, ''))
      .join('\n');

    // 1. Trigger must be pull_request only (no push / workflow_run / dispatch / schedule / pull_request_target).
    const onMatch = yml.match(/^on:\r?\n((?:[ \t]+.*\r?\n?)*)/m);
    expect(onMatch).toBeTruthy();
    const onBlock = onMatch?.[1] ?? '';
    const triggerKeys = Array.from(onBlock.matchAll(/^ {2}([a-z_]+):/gm)).map((m) => m[1]);
    expect(triggerKeys).toEqual(['pull_request']);
    expect(yml).not.toMatch(/\b(?:pull_request_target|workflow_run|workflow_dispatch|schedule)\b/);
    expect(onBlock).toContain("'package.json'");
    expect(onBlock).toContain("'tsconfig*.json'");

    // 2. Single read-only permissions block, zero write permissions, zero secrets references.
    const permissionsBlocks = Array.from(yml.matchAll(/^\s*permissions:/gm));
    expect(permissionsBlocks).toHaveLength(1);
    expect(yml).toContain('permissions:\n  contents: read');
    expect(yml).not.toMatch(/:\s*write\b/);
    expect(yml).not.toMatch(/\bsecrets\./);

    // 3. Exact fork guard checking head.repo != null.
    expect(yml).toMatch(
      /^ {4}if: github\.event\.pull_request\.head\.repo != null && github\.event\.pull_request\.head\.repo\.full_name == github\.repository$/m,
    );

    // 4. Hardened checkout, install, diff, and exit-code propagation.
    expect(yml).toContain('persist-credentials: false');
    expect(yml).toContain('fetch-depth: 2');
    expect(yml).toMatch(/^\s*run:\s*npm ci --ignore-scripts\s*$/m);
    expect(yml).toContain('--mode=diff --base=HEAD^1');
    expect(yml).toMatch(/^\s*exit "\$DIFF_EXIT"\s*$/m);
    expect(yml).toContain('retention-days: 5');
    expect(yml).not.toMatch(/\binclude-hidden-files\b/);

    // 5. Exact 3-line artifact upload path list (excluding .meta, .flows.json, playwright-results.json).
    const uploadIdx = yml.indexOf('- name: Upload visual review gallery artifact');
    expect(uploadIdx).toBeGreaterThan(-1);
    const uploadSlice = yml.slice(uploadIdx);
    const pathMatch = uploadSlice.match(/^\s*path:\s*\|\r?\n((?:[ \t]+[^\r\n]+\r?\n?)*)/m);
    expect(pathMatch).toBeTruthy();
    const uploadPaths = (pathMatch?.[1] ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    expect(uploadPaths).toEqual([
      'visual-gallery/index.html',
      'visual-gallery/manifest.json',
      'visual-gallery/images/**',
    ]);

    // 6. Fail-on-findings step must execute after artifact upload.
    const failIdx = yml.indexOf('- name: Fail on visual quality findings');
    expect(failIdx).toBeGreaterThan(uploadIdx);
    expect(yml.slice(failIdx)).toContain("if: steps.visual_diff.outputs.has_findings == 'true'");
    expect(yml.slice(failIdx)).toMatch(/^\s*exit 1\s*$/m);

    // 6b. Hardened structural invariants (strips inline comments and parses blank lines).
    const code = yml.replace(/\s+#.*$/gm, '');
    const topLevel = (key: string): string =>
      code.match(new RegExp(`^${key}:\\n((?:[ \\t]+.*\\n|[ \\t]*\\n)*)`, 'm'))?.[1] ?? '';
    const childKeys = (block: string): string[] =>
      Array.from(block.matchAll(/^ {2}(?! )(.+?)\s*:/gm)).map((m) => m[1] ?? '');
    expect(childKeys(topLevel('on'))).toEqual(['pull_request']);
    expect(childKeys(topLevel('jobs'))).toEqual(['visual']);
    expect(topLevel('permissions').trim()).toBe('contents: read');
    expect(code).not.toMatch(/:\s*["']?write\b|\bwrite-all\b|\bsecrets\b|continue-on-error|^\s*ref\s*:|["']permissions["']\s*:/m);
    expect(code).toMatch(/^\s*persist-credentials: false$/m);
    expect(code).toMatch(/^\s*fetch-depth: 2$/m);
    expect(code).toMatch(/^\s*timeout-minutes: 20$/m);
    expect(code).toMatch(/^\s*timeout-minutes: 14$/m);
    expect(code).toMatch(
      /^\s*node scripts\/run-visual-diff\.mjs --mode=diff --base=HEAD\^1 --base-label=main --head-label="\$HEAD_LABEL" --with-coverage --no-html$/m,
    );
    expect(code).toMatch(/^\s*run: node scripts\/write-visual-summary\.mjs$/m);
    expect(rawYml.split('${{')).toHaveLength(5);
    expect(Array.from(rawYml.matchAll(/\$\{\{\s*(.+?)\s*\}\}/g)).map((m) => m[1])).toEqual([
      'github.event.pull_request.number',
      'github.event.pull_request.head.sha',
      'steps.visual_diff.outputs.exit_code',
      'github.event.pull_request.head.sha',
    ]);
    // Every script spawned/imported by run-visual-diff.mjs, generate-visual-gallery.mjs, or visual-review.yml must be in paths: and pre-merge-gate routing table
    expect(onBlock).toContain("'scripts/run-visual-diff.mjs'");
    expect(onBlock).toContain("'scripts/generate-visual-gallery.mjs'");
    expect(onBlock).toContain("'scripts/visual-diff-regions.mjs'");
    expect(onBlock).toContain("'scripts/build-visual-coverage.mjs'");
    expect(onBlock).toContain("'scripts/write-visual-summary.mjs'");
    const preMergeSkill = readFileSync(resolve(process.cwd(), '.agents/skills/pre-merge-gate/SKILL.md'), 'utf8');
    expect(preMergeSkill).toContain('scripts/write-visual-summary.mjs');
    const runDiffSrc = readFileSync(resolve(process.cwd(), 'scripts/run-visual-diff.mjs'), 'utf8');
    const gallerySrc = readFileSync(resolve(process.cwd(), 'scripts/generate-visual-gallery.mjs'), 'utf8');
    for (const m of (runDiffSrc + '\n' + gallerySrc).matchAll(/['"]\.?\/?(?:scripts\/)?([a-z0-9-]+\.mjs)['"]/gi)) {
      const name = m[1];
      if (!name) continue;
      if (existsSync(resolve(process.cwd(), 'scripts', name))) {
        expect(onBlock, `scripts/${name} must be listed in visual-review.yml paths:`).toContain(
          `'scripts/${name}'`,
        );
        expect(preMergeSkill, `scripts/${name} must be listed in pre-merge-gate/SKILL.md routing table`).toContain(
          `scripts/${name}`,
        );
      }
    }
    expect(code).toContain(
      '(s.axeTotal > 0 || s.overflowTotal > 0 || s.consoleErrorTotal > 0 || s.baseCrashed === true) ? "true" : "false"',
    );
    expect(code).toMatch(
      /^ {8}if: "!cancelled\(\) && steps\.visual_diff\.outputs\.exit_code != '' && \(steps\.visual_diff\.outputs\.exit_code != '0' \|\| steps\.visual_diff\.outputs\.has_findings == 'true' \|\| steps\.visual_diff\.outputs\.has_coverage_change == 'true'\)"$/m,
    );
    expect(code).toMatch(/^ {8}if: '!cancelled\(\)'$/m);
    expect(code).toMatch(/\buses["']?\s*:/g);
    expect(code.match(/\buses["']?\s*:/g)).toHaveLength(3);

    // 7. No quoted "uses": bypasses and every uses: pinned to a 40-char commit SHA.
    expect(yml).not.toMatch(/["']uses["']\s*:/);
    const usesMatches = Array.from(yml.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/gm)).map(
      (m) => m[1] ?? '',
    );
    expect(usesMatches.length).toBeGreaterThanOrEqual(3);
    for (const ref of usesMatches) {
      expect(ref).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }
  });

  it('keeps every documented `npm run visual:diff -- ...` CLI flag in `.agents/skills/**` valid in parseArgs', () => {
    const collectMd = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) return collectMd(full);
        return entry.isFile() && entry.name.endsWith('.md') ? [full] : [];
      });

    // Quote-aware tokenizer that stops before unquoted shell comments or chaining operators.
    const tokenizeVisualDiffArgs = (raw: string): string[] => {
      const tokens: string[] = [];
      let current = '';
      let quote: '"' | "'" | null = null;
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i]!;
        if (quote) {
          if (ch === quote) quote = null;
          else current += ch;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          continue;
        }
        if (
          ch === '#' ||
          ch === ';' ||
          ch === '|' ||
          ch === '&' ||
          (ch === '>' && !current.includes('<'))
        ) {
          break;
        }
        if (/\s/.test(ch)) {
          if (current) {
            tokens.push(current);
            current = '';
          }
          continue;
        }
        current += ch;
      }
      if (current) tokens.push(current);
      return tokens;
    };

    const extractVisualDiffSnippets = (content: string): string[] => {
      const snippets: string[] = [];
      // 1. Inline backticked commands (works in both prose and fenced comments)
      for (const m of content.matchAll(/`npm run visual:diff -- ([^`\n]+)`/g)) {
        snippets.push(m[1]!.trim());
      }
      // 2. Standalone shell lines inside fenced code blocks
      let inFence = false;
      for (const line of content.split(/\r?\n/)) {
        if (/^\s*```/.test(line)) {
          inFence = !inFence;
          continue;
        }
        if (!inFence) continue;
        const m = line.match(/^\s*npm run visual:diff -- (.+)$/);
        if (m) snippets.push(m[1]!.trim());
      }
      return snippets;
    };

    const skillFiles = collectMd(resolve(process.cwd(), '.agents/skills'));
    let checkedCommands = 0;
    for (const filePath of skillFiles) {
      const content = readFileSync(filePath, 'utf8');
      for (const rawArgs of extractVisualDiffSnippets(content)) {
        const tokens = tokenizeVisualDiffArgs(rawArgs);
        expect(tokens.length, `empty flags in ${filePath}`).toBeGreaterThan(0);
        const parsed = parseArgs(['--mode=diff', ...tokens]);
        expect(
          parsed.mode,
          `${filePath} overrides visual:diff mode via "${rawArgs}"`,
        ).toBe('diff');
        checkedCommands += 1;
      }
    }
    expect(checkedCommands).toBeGreaterThanOrEqual(4);
  });
});

// Pure Node PNG encoder helper for deterministic in-memory PNG unit tests (supports filter types 0..4)
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodeTestPng(
  width: number,
  height: number,
  rgba: Uint8Array,
  { colorType = 6, filterType = 0 }: { colorType?: 2 | 6; filterType?: 0 | 1 | 2 | 3 | 4 } = {},
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  const prev = new Uint8Array(stride);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const cur = new Uint8Array(stride);
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = x * bpp;
      cur[di] = rgba[si]!;
      cur[di + 1] = rgba[si + 1]!;
      cur[di + 2] = rgba[si + 2]!;
      if (bpp === 4) cur[di + 3] = rgba[si + 3]!;
    }
    const rowOff = y * (stride + 1);
    raw[rowOff] = filterType;
    for (let i = 0; i < stride; i++) {
      const x = cur[i]!;
      const left = i >= bpp ? cur[i - bpp]! : 0;
      const up = prev[i]!;
      const upLeft = i >= bpp ? prev[i - bpp]! : 0;
      let encoded = x;
      if (filterType === 1) encoded = (x - left) & 0xff;
      else if (filterType === 2) encoded = (x - up) & 0xff;
      else if (filterType === 3) encoded = (x - ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) encoded = (x - paeth(left, up, upLeft)) & 0xff;
      raw[rowOff + 1 + i] = encoded;
    }
    prev.set(cur);
  }

  const idat = deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('visual-diff-regions zero-dep PNG decoder & region clustering', () => {
  it('decodes RGBA & RGB PNGs across all 5 PNG scanline filters (0..4) and reads 24-byte IHDR dimensions', () => {
    const w = 12;
    const h = 8;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = (x * 21 + y * 13) & 0xff;
        rgba[i + 1] = (x * 7 + y * 29) & 0xff;
        rgba[i + 2] = (x * 31 + y * 5) & 0xff;
        rgba[i + 3] = 255;
      }
    }

    for (const filterType of [0, 1, 2, 3, 4] as const) {
      for (const colorType of [6, 2] as const) {
        const png = encodeTestPng(w, h, rgba, { colorType, filterType });
        expect(readPngDimensionsFromBuffer(png.subarray(0, 24))).toEqual({ width: w, height: h });
        const decoded = decodePngRgba(png);
        expect(decoded.width).toBe(w);
        expect(decoded.height).toBe(h);
        expect(Array.from(decoded.rgba)).toEqual(Array.from(rgba));
      }
    }
  });

  it('extracts ONLY pure red rgb(255,0,0) pixels, skips yellow AA pixels, and keeps 1px diffs non-dilated (1x1)', () => {
    const w = 120;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    // Fill grayscale unchanged background
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 230;
      rgba[i * 4 + 1] = 230;
      rgba[i * 4 + 2] = 230;
      rgba[i * 4 + 3] = 255;
    }
    const setPx = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    };

    // Yellow AA pixels MUST be ignored completely
    for (let x = 5; x < 35; x++) setPx(x, 10, 255, 255, 0);

    // 1x1 tiny red pixel at (20, 20) -> must stay 1x1, isSmall=true, isLikelyAntialias=true
    setPx(20, 20, 255, 0, 0);

    // 16x16 icon flip at (60..75, 40..55) -> isSmall=true, isLikelyAntialias=false
    for (let y = 40; y < 56; y++) {
      for (let x = 60; x < 76; x++) setPx(x, y, 255, 0, 0);
    }

    // Large 40x28 banner change at (10..49, 85..112) -> isSmall=false, isLikelyAntialias=false
    for (let y = 85; y < 113; y++) {
      for (let x = 10; x < 50; x++) setPx(x, y, 255, 0, 0);
    }

    const png = encodeTestPng(w, h, rgba, { filterType: 4 });
    const res = extractDiffRegionsFromBuffer(png, {
      baseDims: { width: w, height: h },
      headDims: { width: w, height: h },
    });

    expect(res.changedPixels).toBe(1 + 16 * 16 + 40 * 28);
    expect(res.regions).toHaveLength(3);
    expect(res.omittedRegionCount).toBe(0);
    expect(res.regions[0]).toMatchObject({
      id: 1,
      x: 20,
      y: 20,
      w: 1,
      h: 1,
      pixels: 1,
      isSmall: true,
      isLikelyAntialias: true,
      kind: 'changed',
    });
    expect(res.regions[1]).toMatchObject({
      id: 2,
      x: 60,
      y: 40,
      w: 16,
      h: 16,
      pixels: 256,
      isSmall: true,
      isLikelyAntialias: false,
      kind: 'changed',
    });
    expect(res.regions[2]).toMatchObject({
      id: 3,
      x: 10,
      y: 85,
      w: 40,
      h: 28,
      pixels: 1120,
      isSmall: false,
      isLikelyAntialias: false,
      kind: 'changed',
    });
  });

  it('reserves slots for tiny diffs when capping maxRegions and detects height-mismatch strips & layout shifts', () => {
    const w = 100;
    const h = 400;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const paint = (x0: number, y0: number, rw: number, rh: number) => {
      for (let y = y0; y < y0 + rh; y++) {
        for (let x = x0; x < x0 + rw; x++) {
          const i = (y * w + x) * 4;
          rgba[i] = 255;
          rgba[i + 1] = 0;
          rgba[i + 2] = 0;
          rgba[i + 3] = 255;
        }
      }
    };

    // 5 large regions + 1 tiny 1px region, capped at maxRegions=4 -> tiny 1px MUST survive!
    paint(5, 10, 40, 25);
    paint(5, 65, 40, 25);
    paint(5, 120, 40, 25);
    paint(5, 175, 40, 25);
    paint(5, 230, 40, 25);
    paint(80, 290, 1, 1);

    const res = extractDiffRegionsFromRgba({
      width: w,
      height: h,
      rgba,
      baseDims: { width: w, height: 345 },
      headDims: { width: w, height: 400 },
      maxRegions: 4,
    });
    expect(res.regions).toHaveLength(4);
    expect(res.omittedRegionCount).toBe(3); // 5 large + 1 tiny + 1 explicit added strip = 7 -> 3 omitted
    expect(res.regions.some((r) => r.pixels === 1 && r.isSmall)).toBe(true);
    expect(res.layoutShift).toMatchObject({
      detected: true,
      heightDeltaPx: 55,
      startY: 10,
    });
  });

  it('merges strictly contained nested boxes (while preserving tiny diffs inside sparse hollow borders) and isolates inserted vertical bands including 1–5px shifts & subtle color edits', () => {
    // Dense enclosing parent absorbs large interior box, while sparse hollow parent (<15% fill) preserves tiny isSmall child
    const merged = mergeNestedRegions([
      { x: 10, y: 100, w: 300, h: 400, pixels: 40_000, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
      { x: 40, y: 150, w: 80, h: 20, pixels: 120, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
      { x: 40, y: 600, w: 50, h: 30, pixels: 200, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.pixels).toBe(40_120);

    const sparseMerged = mergeNestedRegions([
      { x: 10, y: 10, w: 200, h: 200, pixels: 800, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
      { x: 50, y: 50, w: 10, h: 10, pixels: 16, isSmall: true, isLikelyAntialias: false, kind: 'changed' },
    ]);
    expect(sparseMerged).toHaveLength(2);

    // Build synthetic 40x120 Before and 40x144 After (+24px banner inserted at y=40; rows below identical at +24px)
    const W = 40;
    const baseH = 120;
    const insH = 24;
    const headH = baseH + insH;
    const baseRgba = new Uint8Array(W * baseH * 4).fill(245);
    const headRgba = new Uint8Array(W * headH * 4).fill(245);
    const paintRow = (rgba: Uint8Array, y: number, r: number, g: number, b: number, x1 = 4, x2 = 35) => {
      for (let x = x1; x <= x2; x += 1) {
        const i = (y * W + x) * 4;
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
    };
    // Unique patterned rows above (y=0..38) and below (y=42..119) so anchors match uniquely
    for (let y = 0; y < 38; y += 1) {
      paintRow(baseRgba, y, (y * 5) % 200, (y * 7) % 200, (y * 11) % 200);
      paintRow(headRgba, y, (y * 5) % 200, (y * 7) % 200, (y * 11) % 200);
    }
    // Inserted blue banner inside head at y=42..62, x=6..33
    for (let y = 42; y < 62; y += 1) {
      paintRow(headRgba, y, 2, 132, 199, 6, 33);
    }
    for (let by = 42; by < baseH; by += 1) {
      paintRow(baseRgba, by, (by * 3 + 17) % 220, (by * 9 + 5) % 220, (by * 13 + 3) % 220);
      paintRow(headRgba, by + insH, (by * 3 + 17) % 220, (by * 9 + 5) % 220, (by * 13 + 3) % 220);
    }

    const res = extractShiftAwareRegions({
      base: { width: W, height: baseH, rgba: baseRgba },
      head: { width: W, height: headH, rgba: headRgba },
      changedPixels: 9999,
    });
    expect(res).not.toBeNull();
    expect(res?.regions).toHaveLength(1);
    expect(res?.regions[0]).toMatchObject({
      kind: 'inserted',
      x: 6,
      w: 28,
      h: 20,
      bandHeight: insH,
    });
    expect(res?.layoutShift?.summary).toContain('1 block inserted (+24 px');
    expect(res?.layoutShift?.summary).toContain('no other changes detected below');

    // Also verify small 3px vertical shift emits an inserted band (never drops to empty regions)
    const head3Rgba = new Uint8Array(W * (baseH + 3) * 4).fill(245);
    for (let y = 0; y < 38; y += 1) {
      paintRow(head3Rgba, y, (y * 5) % 200, (y * 7) % 200, (y * 11) % 200);
    }
    for (let by = 42; by < baseH; by += 1) {
      paintRow(head3Rgba, by + 3, (by * 3 + 17) % 220, (by * 9 + 5) % 220, (by * 13 + 3) % 220);
    }
    const resSmallShift = extractShiftAwareRegions({
      base: { width: W, height: baseH, rgba: baseRgba },
      head: { width: W, height: baseH + 3, rgba: head3Rgba },
      changedPixels: 120,
    });
    expect(resSmallShift?.regions.length).toBeGreaterThan(0);
    expect(resSmallShift?.regions[0]?.kind).toBe('inserted');
    expect(resSmallShift?.regions[0]?.bandHeight).toBe(3);

    // Subtle 10-unit color change inside shifted segment is caught (not ignored by tolerance)
    const subtleHead = new Uint8Array(headRgba);
    for (let y = 80 + insH; y < 84 + insH; y += 1) {
      for (let x = 10; x <= 14; x += 1) {
        const i = (y * W + x) * 4;
        subtleHead[i] = Math.min(255, (subtleHead[i] ?? 0) + 10);
      }
    }
    const resSubtle = extractShiftAwareRegions({
      base: { width: W, height: baseH, rgba: baseRgba },
      head: { width: W, height: headH, rgba: subtleHead },
      changedPixels: 9999,
    });
    expect(resSubtle?.regions.some((r) => r.kind === 'changed' && r.headY === 80 + insH)).toBe(true);
    expect(resSubtle?.layoutShift?.summary).toContain('modified region');
  });

  it('rejects malformed PNG buffers cleanly and gracefully degrades in analyzeVisualDiffCapture', () => {
    expect(readPngDimensionsFromBuffer(Buffer.from('not a png'))).toBeNull();
    expect(() => decodePngRgba(Buffer.from('not a png'))).toThrow(/Invalid PNG/);

    const dir = mkdtempSync(join(tmpdir(), 'rm-diff-regions-test-'));
    try {
      const basePath = join(dir, 'base.png');
      const headPath = join(dir, 'head.png');
      const badDiffPath = join(dir, 'diff.png');
      const rgba = new Uint8Array(4 * 4 * 4).fill(255);
      writeFileSync(basePath, encodeTestPng(4, 4, rgba));
      writeFileSync(headPath, encodeTestPng(4, 6, new Uint8Array(4 * 6 * 4).fill(255)));
      writeFileSync(badDiffPath, Buffer.from('corrupt-png-bytes'));

      const analysis = analyzeVisualDiffCapture({ basePath, headPath, diffPath: badDiffPath });
      expect(analysis.baseDims).toEqual({ width: 4, height: 4 });
      expect(analysis.headDims).toEqual({ width: 4, height: 6 });
      expect(analysis.regions).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Workstreams A/B/C workbench helpers, display labels & generated HTML invariants', () => {
  it('formats plain-English display labels without altering manifest.baseRef/headSha conventions', () => {
    expect(sanitizeDisplayLabel('  feat/foo\r\n\tbar  ')).toBe('feat/foo bar');
    expect(
      formatDisplayLabels({
        mode: 'diff',
        baseRef: 'HEAD^1 (5e9c765)',
        headSha: '94fc12e',
        baseLabelArg: 'main',
        headLabelArg: 'PR · 94fc12e',
      }),
    ).toEqual({
      baseDisplayLabel: 'main · 5e9c765',
      headDisplayLabel: 'PR · 94fc12e',
    });

    expect(
      formatDisplayLabels({
        mode: 'diff',
        baseRef: 'origin/main (5e9c765)',
        headSha: '94fc12e-dirty',
        branchName: 'feat/visual-gallery',
      }),
    ).toEqual({
      baseDisplayLabel: 'main · 5e9c765',
      headDisplayLabel: 'feat/visual-gallery · 94fc12e + uncommitted changes',
    });

    expect(
      formatDisplayLabels({
        mode: 'diff',
        baseRef: '5e9c765 (5e9c765)',
        headSha: '94fc12e-dirty',
        branchName: 'feat/visual-gallery-ux-and-diff-overlays',
      }),
    ).toEqual({
      baseDisplayLabel: '5e9c765',
      headDisplayLabel: 'feat/visual-gallery-ux-and-diff… · 94fc12e + uncommitted changes',
    });

    expect(
      formatDisplayLabels({
        mode: 'diff',
        baseRef: 'origin/main (5e9c765)',
        headSha: '94fc12e',
        branchName: 'HEAD',
      }),
    ).toEqual({
      baseDisplayLabel: 'main · 5e9c765',
      headDisplayLabel: '94fc12e',
    });
  });

  it('validates safe image paths, formats Copy Feedback region coordinates, and emits syntax-valid zero-innerHTML CSP-hardened HTML', () => {
    expect(validateSafeImageSrc('images/Y02.png')).toBe(true);
    expect(validateSafeImageSrc('images/Y04--tall--diff.png')).toBe(true);
    expect(validateSafeImageSrc('../secret.png')).toBe(false);
    expect(validateSafeImageSrc('javascript:alert(1)')).toBe(false);
    expect(validateSafeImageSrc('images/sub/evil.png')).toBe(false);

    const regionsLine = formatFeedbackRegionsLine(
      [
        { id: 1, x: 28, y: 546, headY: 620, w: 112, h: 42, pixels: 953, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
        { id: 2, x: 201, y: 412, w: 1, h: 1, pixels: 1, isSmall: true, isLikelyAntialias: true, kind: 'changed' },
      ],
      1,
    );
    expect(regionsLine).toBe(
      '  - Diff regions: #1* (953 px @ 28,620 112×42), #2 (1 px @ 201,412 1×1 · tiny)',
    );

    const dir = mkdtempSync(join(tmpdir(), 'rm-gallery-caps-'));
    try {
      mkdirSync(join(dir, 'images'), { recursive: true });
      const bg = new Uint8Array(10 * 10 * 4).fill(200);
      const diff = new Uint8Array(10 * 10 * 4).fill(200);
      diff[0] = 255;
      diff[1] = 0;
      diff[2] = 0;
      diff[3] = 255;
      writeFileSync(join(dir, 'images/Y02--base.png'), encodeTestPng(10, 10, bg));
      writeFileSync(join(dir, 'images/Y02.png'), encodeTestPng(10, 10, bg));
      writeFileSync(join(dir, 'images/Y02--diff.png'), encodeTestPng(10, 10, diff));

      const caps = buildScenarioCaptures({
        diffStatus: 'changed',
        imagePath: 'images/Y02.png',
        baseImagePath: 'images/Y02--base.png',
        diffImagePath: 'images/Y02--diff.png',
        tallImagePath: null,
        tallBaseImagePath: null,
        tallDiffImagePath: null,
        tallModal: false,
        primaryDiffPixels: 1,
        galleryDir: dir,
      });
      expect(caps).toHaveLength(1);
      expect(caps[0]?.baseDims).toEqual({ width: 10, height: 10 });
      expect(caps[0]?.headDims).toEqual({ width: 10, height: 10 });
      expect(caps[0]?.diffRegions).toHaveLength(1);
      expect(caps[0]?.diffRegions[0]).toMatchObject({ id: 1, x: 0, y: 0, w: 1, h: 1, pixels: 1, isSmall: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const html = buildHtml({
      schemaVersion: 2,
      mode: 'diff',
      filtered: false,
      identicalBundle: false,
      baseRef: 'origin/main (5e9c765)',
      baseDisplayLabel: 'main · 5e9c765',
      headSha: '94fc12e',
      headDisplayLabel: 'PR · 94fc12e',
      headBuildId: 'build_test_1',
      viewport: '393x852',
      theme: 'light',
      summary: { total: 0, same: 0, changed: 0 },
      flows: [],
      scenarios: [
        {
          id: 'X99',
          flow: 1,
          flowTitle: 'XSS</script><img src=x onerror=alert(1)>',
          title: 'Safe </script> Title',
          summary: '',
          componentFile: 'src/Test.tsx',
          routeHint: '#/',
          imagePath: 'images/X99.png',
          tallImagePath: null,
          diffStatus: 'same',
          diffPixels: 0,
          metrics: { overflowPx: 0, maxRightOverflowPx: 0, axeViolations: 0, undersizedTouchTargets: 0, consoleErrors: [] },
        },
      ],
    });

    // Strict offline CSP (incl. file: for Safari/WebKit), light color-scheme, hollow Red + Ocean Blue overlay tokens, sticky card clip, container queries, zero innerHTML
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'none'; img-src 'self' file: data:;");
    expect(html).toContain('color-scheme: light;');
    expect(html).toContain('--diff-stroke: #dc2626;');
    expect(html).toContain('--diff-badge-bg: #b91c1c;');
    expect(html).toContain('--diff-insert-stroke: #0369a1;');
    expect(html).toContain('min-height: 58px;');
    expect(html).toContain('height: 94dvh;');
    expect(html).toContain('overflow: clip;');
    expect(html).toContain('container-type: inline-size;');
    expect(html).toContain('max-width: 1640px;');
    expect(html).toContain('e.ctrlKey || e.metaKey || e.altKey');
    expect(html).not.toContain('innerHTML');
    expect(html).not.toContain('HEAD capture failed');
    expect(html).not.toContain('Base failed (no baseline)');
    // Embedded JSON must escape </script> so malicious strings cannot break out of the inline script tag
    expect(html.match(/<\/script>/gi)).toHaveLength(1);

    // Verify the inline <script> parses cleanly as valid JavaScript (catches template-literal escape bugs!)
    const scriptMatch = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(() => new Script(scriptMatch![1]!)).not.toThrow();
  });

  it('rejects oversized compressed IDAT zip-bomb payloads via inflateSync maxOutputLength', () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(1, 0); // 1x1 image (expectedInflated = 5 bytes)
    ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const makeChunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]);
    };
    const bombIdat = deflateSync(Buffer.alloc(10_000, 0));
    const bombPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', bombIdat),
      makeChunk('IEND', Buffer.alloc(0)),
    ]);
    expect(() => decodePngRgba(bombPng)).toThrow();
  });

  it('executes the generated workbench runtime in jsdom covering Side-by-Side toggles, stale/OK verdicts, tall Markdown, empty filters, Focus partial failures, and Zoom focus/Space behavior', async () => {
    const manifest = {
      schemaVersion: 2,
      mode: 'diff',
      filtered: false,
      identicalBundle: false,
      baseRef: 'origin/main (old0000)',
      baseDisplayLabel: 'main · old0000',
      headSha: 'cur1234',
      headDisplayLabel: 'feat/test · cur1234',
      headBuildId: 'build_cur',
      viewport: '393x852',
      theme: 'light',
      summary: { total: 4, same: 1, changed: 2, failed: 1, baseCrashed: false },
      flows: [{ id: 1, title: 'Core Flow', summary: 'Fixture flow' }],
      scenarios: [
        {
          id: 'S1',
          flow: 1,
          flowTitle: 'Core Flow',
          title: 'Primary Changed Screen',
          summary: 'Changed on primary',
          componentFile: 'src/S1.tsx',
          routeHint: '#/s1',
          imagePath: 'images/S1.png',
          baseImagePath: 'images/S1--base.png',
          diffImagePath: 'images/S1--diff.png',
          tallImagePath: null,
          diffStatus: 'changed',
          diffPixels: 120,
          captures: [
            {
              kind: 'primary',
              label: 'Screen',
              base: 'images/S1--base.png',
              head: 'images/S1.png',
              diff: 'images/S1--diff.png',
              baseDims: { width: 393, height: 852 },
              headDims: { width: 393, height: 852 },
              diffDims: { width: 393, height: 852 },
              diffPixels: 120,
              diffRegions: [
                { id: 1, x: 10, y: 20, w: 40, h: 20, pixels: 100, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
                { id: 2, x: 200, y: 300, w: 2, h: 2, pixels: 20, isSmall: true, isLikelyAntialias: false, kind: 'changed' },
              ],
              omittedRegionCount: 0,
              layoutShift: null,
            },
          ],
          metrics: { overflowPx: 0, maxRightOverflowPx: 0, axeViolations: 0, undersizedTouchTargets: 0, consoleErrors: [] },
        },
        {
          id: 'S2',
          flow: 1,
          flowTitle: 'Core Flow',
          title: 'Tall Modal Only Changed',
          summary: 'Changed on tall modal only',
          componentFile: 'src/S2.tsx',
          routeHint: '#/s2',
          imagePath: 'images/S2.png',
          tallImagePath: 'images/S2--tall.png',
          diffStatus: 'changed',
          diffPixels: 450,
          captures: [
            {
              kind: 'primary',
              label: 'Screen',
              base: null,
              head: 'images/S2.png',
              diff: null,
              baseDims: null,
              headDims: { width: 393, height: 852 },
              diffDims: null,
              diffPixels: 0,
              diffRegions: [],
              omittedRegionCount: 0,
              layoutShift: null,
            },
            {
              kind: 'tall',
              label: 'Full modal',
              base: 'images/S2--tall--base.png',
              head: 'images/S2--tall.png',
              diff: 'images/S2--tall--diff.png',
              baseDims: { width: 393, height: 1800 },
              headDims: { width: 393, height: 1840 },
              diffDims: { width: 393, height: 1840 },
              diffPixels: 450,
              diffRegions: [
                { id: 1, x: 16, y: 1200, w: 120, h: 40, pixels: 450, isSmall: false, isLikelyAntialias: false, kind: 'changed' },
              ],
              omittedRegionCount: 2,
              layoutShift: { detected: true, heightDeltaPx: 40, startY: 1200, summary: 'Page height grew by +40 px' },
            },
          ],
          metrics: { overflowPx: 0, maxRightOverflowPx: 0, axeViolations: 0, undersizedTouchTargets: 0, consoleErrors: [] },
        },
        {
          id: 'S3',
          flow: 1,
          flowTitle: 'Core Flow',
          title: 'Unchanged Screen',
          summary: 'Same pixels',
          componentFile: 'src/S3.tsx',
          routeHint: '#/s3',
          imagePath: 'images/S3.png',
          tallImagePath: null,
          diffStatus: 'same',
          diffPixels: 0,
          captures: [
            {
              kind: 'primary',
              label: 'Screen',
              base: null,
              head: 'images/S3.png',
              diff: null,
              baseDims: null,
              headDims: { width: 393, height: 852 },
              diffDims: null,
              diffPixels: 0,
              diffRegions: [],
              omittedRegionCount: 0,
              layoutShift: null,
            },
          ],
          metrics: { overflowPx: 0, maxRightOverflowPx: 0, axeViolations: 0, undersizedTouchTargets: 0, consoleErrors: [] },
        },
        {
          id: 'S4',
          flow: 1,
          flowTitle: 'Core Flow',
          title: 'Partial Failed Capture',
          summary: 'Head failed after base succeeded',
          componentFile: 'src/S4.tsx',
          routeHint: '#/s4',
          imagePath: null,
          baseImagePath: 'images/S4--base.png',
          diffImagePath: null,
          tallImagePath: null,
          diffStatus: 'failed',
          diffPixels: 0,
          errorSummary: 'Crash in collectQualityMetrics',
          captures: [
            {
              kind: 'primary',
              label: 'Screen',
              base: 'images/S4--base.png',
              head: null,
              diff: null,
              baseDims: { width: 393, height: 852 },
              headDims: null,
              diffDims: null,
              diffPixels: 0,
              diffRegions: [],
              omittedRegionCount: 0,
              layoutShift: null,
            },
          ],
          metrics: { overflowPx: 0, maxRightOverflowPx: 0, axeViolations: 0, undersizedTouchTargets: 0, consoleErrors: [] },
        },
      ],
    };

    const html = buildHtml(manifest);
    const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
    const scriptMatch = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
    expect(bodyMatch).toBeTruthy();
    expect(scriptMatch).toBeTruthy();

    const origScrollTo = window.scrollTo;
    const origElScrollTo = HTMLElement.prototype.scrollTo;
    const origClipboard = navigator.clipboard;
    let lastCopied = '';

    try {
      window.scrollTo = () => undefined;
      HTMLElement.prototype.scrollTo = () => undefined;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            lastCopied = text;
          },
        },
      });

      localStorage.clear();
      localStorage.setItem(
        'rm_visual_review_flags_v1',
        JSON.stringify({
          S1: { status: 'ok', tags: [], note: 'stale ok note', headSha: 'old9999', headBuildId: 'build_old' },
          S2: { status: 'flag', tags: ['layout'], note: 'stale flag note', headSha: 'old9999', headBuildId: 'build_old' },
          S3: { status: 'ok', tags: [], note: 'approved with note', headSha: 'cur1234', headBuildId: 'build_cur' },
        }),
      );
      localStorage.setItem('rm_visual_view_mode_v1', 'sbs');

      document.body.innerHTML = bodyMatch![1]!;
      new Script(scriptMatch![1]!).runInThisContext();

      // 0. PR-first landing opens smart:issues (Changed / Warnings) showing S1, S2, S4 (not unchanged S3)
      expect(document.querySelector('.flow-header h2')?.textContent).toBe('Changed / Warnings');
      expect(document.querySelector('article.card[data-scenario-id="S3"]')).toBeNull();

      // Switch to Flow 1 so all 4 fixture scenarios (incl. unchanged S3) are visible
      document.querySelector<HTMLButtonElement>('#rail-flows .rail-item')!.click();

      // 1. Neither stale flag S2 nor OK-with-note S3 is counted in active Copy Feedback
      expect(document.getElementById('btn-copy-md')?.textContent).toBe('Copy Feedback (0)');
      expect(document.getElementById('btn-clear-stale')?.textContent).toBe('Clear stale verdicts (2)');
      expect(document.getElementById('progress-text')?.textContent).toBe('1 / 4');

      // 2. Clearing the note on stale OK (S1) must NOT silently revalidate S1 into a current OK
      const s1Card = document.querySelector('article.card[data-scenario-id="S1"]')!;
      const s1Note = s1Card.querySelector('textarea.note-input') as HTMLTextAreaElement;
      expect(s1Note).toBeTruthy();
      s1Note.value = '';
      s1Note.dispatchEvent(new Event('input', { bubbles: true }));
      expect(document.getElementById('progress-text')?.textContent).toBe('1 / 4');
      expect(s1Card.querySelector('.stale-verdict-banner')?.textContent).toContain('OK on old9999');

      // Clicking a tag on stale S1 promotes it to current flag and updates Flag button + counts
      const s1BugTag = Array.from(s1Card.querySelectorAll<HTMLButtonElement>('.tag-btn')).find(
        (b) => b.textContent === 'bug',
      )!;
      s1BugTag.click();
      expect(document.getElementById('btn-copy-md')?.textContent).toBe('Copy Feedback (1)');
      expect(s1Card.querySelector('[data-verdict-btn="flag"]')?.getAttribute('aria-pressed')).toBe('true');

      // 3. Global Compare (sbs) card tabs use chronological order (Before | After | Side-by-Side | Pixel Diff)
      //    and per-card Pixel Diff toggle actually renders Diff image (not stuck in 2-col .sbs-pair)
      expect(s1Card.querySelectorAll('.sbs-pair img').length).toBe(2);
      const s1ToggleLabels = Array.from(s1Card.querySelectorAll<HTMLButtonElement>('.card-toggles button')).map(
        (b) => b.textContent,
      );
      expect(s1ToggleLabels).toEqual(['Before', 'After', 'Side-by-Side', 'Pixel Diff']);
      const s1DiffBtn = Array.from(s1Card.querySelectorAll<HTMLButtonElement>('.card-toggles button')).find(
        (b) => b.textContent === 'Pixel Diff',
      )!;
      s1DiffBtn.click();
      const s1AfterDiff = document.querySelector('article.card[data-scenario-id="S1"]')!;
      expect(s1AfterDiff.querySelector('.sbs-pair')).toBeNull();
      expect(s1AfterDiff.querySelector('img')?.getAttribute('src')).toBe('images/S1--diff.png');

      // Unchanged card S3 has no redundant dead After toggle button in Compare mode
      const s3Card = document.querySelector('article.card[data-scenario-id="S3"]')!;
      expect(s3Card.querySelector('.card-toggles')).toBeNull();

      // 4. Switching tall-only changed S2 from Full modal -> Screen clears active region & renders "Identical to Before"
      const s2Card = document.querySelector('article.card[data-scenario-id="S2"]')!;
      const s2ScreenBtn = Array.from(s2Card.querySelectorAll<HTMLButtonElement>('.card-toggles button')).find((b) =>
        b.textContent?.startsWith('Screen'),
      )!;
      s2ScreenBtn.click();
      const s2OnScreen = document.querySelector('article.card[data-scenario-id="S2"]')!;
      expect(s2OnScreen.querySelector('.sbs-same-banner')?.textContent).toContain('Identical to Before');
      expect(s2OnScreen.textContent).not.toContain('No Before image available');

      // Switch S2 back to Full modal, flag it, and verify Copy Feedback Markdown provenance + --tall.png + layout shift + (+2 more)
      const s2FullBtn = Array.from(s2OnScreen.querySelectorAll<HTMLButtonElement>('.card-toggles button')).find((b) =>
        b.textContent?.startsWith('Full modal'),
      )!;
      s2FullBtn.click();
      const s2OnFull = document.querySelector('article.card[data-scenario-id="S2"]')!;
      s2OnFull.querySelector<HTMLButtonElement>('[data-verdict-btn="flag"]')!.click();
      document.getElementById('btn-copy-md')!.click();
      await Promise.resolve();
      expect(lastCopied).toContain('Before: main · old0000 → After: feat/test · cur1234');
      expect(lastCopied).toContain('visual-gallery/images/S2--tall.png` (Full modal)');
      expect(lastCopied).toContain('Layout shift: Page height grew by +40 px');
      expect(lastCopied).toContain('(+2 more)');
      expect(lastCopied).not.toContain('S3 (FLAG)');

      // 5. P1 A1 regression test: marking a card OK under Unreviewed filter must NOT focus card #1's OK button
      document.querySelector<HTMLButtonElement>('[data-focus-key="view-mode-grid"]')!.click();
      // Unflag S1 and S2 so S1, S2, S4 are unreviewed; filter to Unreviewed
      document.querySelector<HTMLButtonElement>('article.card[data-scenario-id="S1"] [data-verdict-btn="flag"]')!.click();
      document.querySelector<HTMLButtonElement>('article.card[data-scenario-id="S2"] [data-verdict-btn="flag"]')!.click();
      document.querySelector<HTMLButtonElement>('[data-focus-key="filter-unreviewed"]')!.click();
      const s2OkBtn = document.querySelector<HTMLButtonElement>('article.card[data-scenario-id="S2"] [data-verdict-btn="ok"]')!;
      s2OkBtn.focus();
      s2OkBtn.click();
      expect(document.activeElement?.getAttribute('data-verdict-btn')).not.toBe('ok');
      expect(document.activeElement?.getAttribute('data-scenario-id')).toBe('S4');
      // Restore filter to All
      document.querySelector<HTMLButtonElement>('[data-focus-key="filter-all"]')!.click();

      // 6. Workspace focus restoration captures data-focus-key BEFORE ws.replaceChildren()
      const gridBtn = document.querySelector<HTMLButtonElement>('[data-focus-key="view-mode-grid"]')!;
      gridBtn.focus();
      gridBtn.click();
      expect(document.activeElement?.getAttribute('data-focus-key')).toBe('view-mode-grid');

      // 7. Searching with 0 matches in smart:issues shows Clear filters (never "All automated checks passed")
      const issuesRailBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('#rail-smart .rail-item')).find(
        (b) => b.textContent?.includes('Changed / Warnings'),
      )!;
      issuesRailBtn.click();
      const searchEl = document.getElementById('search-input') as HTMLInputElement;
      searchEl.value = 'zzzz-no-match';
      searchEl.dispatchEvent(new Event('input', { bubbles: true }));
      const emptyBox = document.querySelector('.empty')!;
      expect(emptyBox.textContent).toContain('No screens match this filter or search.');
      expect(emptyBox.textContent).not.toContain('All automated checks passed');
      const clearBtn = emptyBox.querySelector<HTMLButtonElement>('button')!;
      expect(clearBtn.textContent).toBe('Clear filters');
      clearBtn.click();

      // 8. Focus mode on partial failed capture S4 (head: null, base present) does NOT throw
      document.querySelector<HTMLButtonElement>('[data-focus-key="view-mode-focus"]')!.click();
      for (let step = 0; step < 4; step += 1) {
        if (document.querySelector('.inspector h3')?.textContent === 'Partial Failed Capture') break;
        document.querySelector<HTMLButtonElement>('[data-focus-key="focus-next"]')?.click();
      }
      expect(document.querySelector('.inspector h3')?.textContent).toBe('Partial Failed Capture');
      expect(document.querySelector('.capture-failed-box')?.textContent).toContain('After capture failed');

      // 9. Zoom modal opens with focus on #zoom-stage (Space flips Before/After on stage, does NOT hijack focused #zoom-close),
      //    Tab escape pulls focus back inside zoomDialog, and Escape unlocks body scroll
      document.querySelector<HTMLButtonElement>('[data-focus-key="view-mode-grid"]')!.click();
      const s1StageBtn = document.querySelector<HTMLButtonElement>('article.card[data-scenario-id="S1"] .phone-stage-btn')!;
      s1StageBtn.click(); // clicking screenshot in Grid opens Zoom directly
      expect(document.getElementById('zoom-modal')?.classList.contains('open')).toBe(true);
      expect(document.body.style.overflow).toBe('hidden');
      expect(document.activeElement?.id).toBe('zoom-stage');
      expect(document.getElementById('zoom-stage')?.getAttribute('tabindex')).toBe('0');

      const titleOnOpen = document.getElementById('zoom-title')?.textContent;
      document.getElementById('zoom-stage')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      expect(document.getElementById('zoom-title')?.textContent).not.toBe(titleOnOpen);

      const titleBeforeCloseSpace = document.getElementById('zoom-title')?.textContent;
      const closeBtn = document.getElementById('zoom-close') as HTMLButtonElement;
      closeBtn.focus();
      closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      expect(document.getElementById('zoom-title')?.textContent).toBe(titleBeforeCloseSpace);

      // Escaped focus on document.body is pulled back inside zoomDialog on Tab
      closeBtn.blur();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(document.getElementById('zoom-dialog-content')?.contains(document.activeElement)).toBe(true);

      // Escape closes Zoom and restores body scroll
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(document.getElementById('zoom-modal')?.classList.contains('open')).toBe(false);
      expect(document.body.style.overflow).toBe('');
    } finally {
      window.scrollTo = origScrollTo;
      HTMLElement.prototype.scrollTo = origElScrollTo;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: origClipboard });
      document.body.innerHTML = '';
      document.body.style.overflow = '';
      localStorage.clear();
    }
  });

  it('sanitizes CI step summary output, renders Critique-calm coverage deltas, and validates stale delta SHAs', () => {
    expect(safeScenarioId('E03<script>|`\n')).toBe('E03script');
    expect(safeSourcePath('src/components/Foo.tsx|`<img onerror=1>')).toBe('src/components/Foo.tsximgonerror1');
    expect(safeTextLabel('reason `with` | pipes [link](https://x) ![img](y) <tag>\nnext')).toBe(
      'reason with pipes link(https://x) img(y) tag next',
    );
    expect(buildVisualSummaryMarkdown(null, { diffExit: 1, prHeadSha: 'abcdef12' })).toContain(
      'No manifest generated (exit code: `1`).',
    );
    expect(buildVisualSummaryMarkdown(undefined, { diffExit: 2, prHeadSha: 'bad' })).toContain(
      'Manifest unreadable (exit code: `2`).',
    );

    const manifest = {
      identicalBundle: false,
      summary: { total: 91, same: 90, changed: 1, newNoBaseline: 0, baseFailed: 0, failed: 0, axeTotal: 0, overflowTotal: 0, consoleErrorTotal: 0 },
      scenarios: [{ id: 'E03', diffStatus: 'changed', metrics: { axeViolations: 0, overflowPx: 0, consoleErrors: [] } }],
      coverageDelta: {
        status: 'ok',
        baseSha: '1111111',
        headSha: '2222222',
        headline: {
          before: { featureVisible: 42, featurePrimary: 39, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
          after: { featureVisible: 43, featurePrimary: 40, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
        },
        areas: [
          {
            area: 'src/components',
            filesBefore: 46,
            filesAfter: 47,
            linesBefore: { covered: 2700, total: 4800 },
            linesAfter: { covered: 2780, total: 4850 },
            functionsBefore: { covered: 580, total: 1000 },
            functionsAfter: { covered: 580, total: 1000 },
            branchesBefore: { covered: 2200, total: 5700 },
            branchesAfter: { covered: 2260, total: 5700 },
            uncoveredBranchesBefore: 3500,
            uncoveredBranchesAfter: 3440,
          },
          {
            area: 'Total (visual scope)',
            filesBefore: 68,
            filesAfter: 69,
            linesBefore: { covered: 6200, total: 13900 },
            linesAfter: { covered: 6280, total: 13950 },
            functionsBefore: { covered: 1200, total: 2380 },
            functionsAfter: { covered: 1200, total: 2380 },
            branchesBefore: { covered: 4500, total: 14200 },
            branchesAfter: { covered: 4560, total: 14200 },
            uncoveredBranchesBefore: 9700,
            uncoveredBranchesAfter: 9640,
          },
        ],
        files: [
          { file: 'src/components/FxBanner.tsx', isNewFile: true, isRemovedFile: false, changed: true },
          { file: 'src/components/Unused.tsx', isNewFile: false, isRemovedFile: false, changed: false },
        ],
        summaryCounts: { changedFiles: 1, addedFiles: 1, removedFiles: 0, hasCoverageChange: true },
      },
    };

    expect(detectHasCoverageChange(manifest)).toBe(true);
    const md = buildVisualSummaryMarkdown(manifest, { diffExit: 2, prHeadSha: 'abcdef1234567890' });
    expect(md).toContain('### Visual Review (iPhone 15 · Light · `abcdef123456`)');
    expect(md).toContain('**Visible Features:** 43/44 (▲ +1)');
    expect(md).toContain('**UI Primitives:** 12/12');
    expect(md).toContain('✓ −60');
    expect(md).toContain('`src/components/FxBanner.tsx` (+added)');
    // Zero-delta silence: unchanged functions/UI emit zero "= 0.0" or "= 0" clutter
    expect(md).not.toContain('= 0.0');
    expect(md).not.toContain('= 0');

    // Partial delta renders explicit unavailable note without faking 0.0 pp
    const partialMd = buildVisualSummaryMarkdown(
      {
        ...manifest,
        coverageDelta: {
          status: 'partial',
          reason: 'filtered run (--scenarios=E03)',
          headline: { before: null, after: manifest.coverageDelta.headline.after },
          areas: [],
          files: [],
          summaryCounts: { changedFiles: 0, addedFiles: 0, removedFiles: 0, hasCoverageChange: false },
        },
      },
      { diffExit: 0, prHeadSha: 'abcdef12' },
    );
    expect(partialMd).toContain('Coverage comparison unavailable:');
    expect(partialMd).toContain('filtered run (--scenarios=E03)');

    // loadVisualCoverageDelta rejects stale cross-branch or empty SHA mismatches and clears stale payloads
    const tmp = mkdtempSync(join(tmpdir(), 'rm-cov-delta-'));
    try {
      const p = join(tmp, 'delta.json');
      writeFileSync(
        p,
        JSON.stringify({
          status: 'ok',
          baseSha: '1111111',
          headSha: '2222222',
          headline: { before: { featureVisible: 1 }, after: { featureVisible: 2 } },
          areas: [{ area: 'Total (visual scope)', filesAfter: 69 }],
          files: [{ file: 'src/App.tsx', changed: true }],
          summaryCounts: { changedFiles: 1, addedFiles: 0, removedFiles: 0, hasCoverageChange: true },
        }),
        'utf8',
      );
      const stale = loadVisualCoverageDelta(p, { baseSha: '9999999', headSha: '2222222' });
      expect(stale?.status).toBe('unavailable');
      expect(stale?.reason).toContain('SHA mismatch');
      expect(stale?.headline).toEqual({ before: null, after: null });
      expect(stale?.areas).toEqual([]);
      expect(stale?.files).toEqual([]);
      expect(stale?.baseSelfCheckWarnings).toBe(0);
      expect(stale?.removedScenarioIds).toEqual([]);
      const pEmpty = join(tmp, 'delta-empty-sha.json');
      writeFileSync(
        pEmpty,
        JSON.stringify({ status: 'ok', baseSha: '', headSha: '2222222', headline: { before: {}, after: {} }, areas: [], files: [] }),
        'utf8',
      );
      const emptyPayloadSha = loadVisualCoverageDelta(pEmpty, { baseSha: '1111111', headSha: '2222222' });
      expect(emptyPayloadSha?.status).toBe('unavailable');
      expect(emptyPayloadSha?.reason).toContain('SHA mismatch');
      const fresh = loadVisualCoverageDelta(p, { baseSha: '1111111', headSha: '2222222' });
      expect(fresh?.status).toBe('ok');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // Zero-denominator metrics never emit false -100.0 / +75.0 deltas; Base diagnostics are surfaced
    const diagMd = buildVisualSummaryMarkdown(
      {
        summary: { total: 1, same: 1, changed: 0, newNoBaseline: 0, baseFailed: 0, failed: 0, axeTotal: 0, overflowTotal: 0, consoleErrorTotal: 0 },
        captureBundle: 'unminified',
        scenarios: [],
        coverageDelta: {
          status: 'ok',
          identicalBundle: false,
          baseSha: '1111111',
          headSha: '2222222',
          baseSelfCheckWarnings: 2,
          removedScenarioIds: ['E05', 'M09'],
          headline: {
            before: { featureVisible: 10, featurePrimary: 10, featureTotal: 10, uiVisible: 5, uiTotal: 5 },
            after: { featureVisible: 10, featurePrimary: 10, featureTotal: 10, uiVisible: 5, uiTotal: 5 },
          },
          areas: [
            {
              area: 'src/components',
              filesBefore: 1,
              filesAfter: 1,
              linesBefore: { covered: 0, total: 0 },
              linesAfter: { covered: 3, total: 4 },
              functionsBefore: { covered: 2, total: 2 },
              functionsAfter: { covered: 0, total: 0 },
              branchesBefore: { covered: 1, total: 2 },
              branchesAfter: { covered: 1, total: 2 },
              uncoveredBranchesBefore: 1,
              uncoveredBranchesAfter: 1,
            },
          ],
          files: [],
          summaryCounts: { changedFiles: 0, addedFiles: 0, removedFiles: 0, hasCoverageChange: false },
        },
      },
      { diffExit: '0', prHeadSha: '2222222' },
    );
    expect(diagMd).toContain('Before scenarios excluded (2 removed/renamed in After):** `E05`, `M09`');
    expect(diagMd).toContain('Before self-check warnings:** 2');
    expect(diagMd).toContain('Capture bundle: unminified JS & CSS');
    expect(diagMd).not.toContain('+75.0');
    expect(diagMd).not.toContain('−100.0');
    expect(diagMd).toContain('| `src/components` | 1 | 75.0% | — | 50.0% | 1 |');
  });

  it('renders Critique-calm Coverage Delta workspace in jsdom with zero-delta silence, moved-up Area table, unified Files tabs, and partial fallback', () => {
    const manifest = {
      schemaVersion: 2,
      mode: 'diff',
      filtered: false,
      identicalBundle: false,
      baseRef: 'origin/main (1111111)',
      baseDisplayLabel: 'main · 1111111',
      newBaseRef: 'origin/main (1111111)',
      headSha: '2222222',
      headDisplayLabel: 'PR · 2222222',
      baseBuildId: 'base-build',
      headBuildId: 'head-build',
      viewport: '393x852',
      theme: 'light',
      summary: { total: 1, same: 1, changed: 0, newNoBaseline: 0, baseFailed: 0, baseCrashed: false, failed: 0, captured: 0, axeTotal: 0, overflowTotal: 0, consoleErrorTotal: 0 },
      coverage: {
        headSha: '2222222',
        complete: true,
        capturedCount: 91,
        totalScenarios: 91,
        headline: { featureVisible: 43, featurePrimary: 40, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
        areas: [],
        files: [
          {
            file: 'src/components/ExpensesView.tsx',
            kind: 'feature',
            status: 'primary',
            primaryIn: [
              { id: 'E03', flow: 1, flowTitle: 'Expenses', title: 'Feed' },
              { id: 'Z99', flow: 9, flowTitle: 'FilteredOut', title: 'Not in manifest' },
            ],
            visibleIn: [],
            executed: { lines: { covered: 60, total: 100, pct: 60 }, functions: { covered: 6, total: 10, pct: 60 }, branches: { covered: 30, total: 50, pct: 60 } },
          },
        ],
      },
      coverageDelta: {
        status: 'ok',
        reason: '',
        identicalBundle: false,
        baseSha: '1111111',
        headSha: '2222222',
        baseScenarioCount: 91,
        headScenarioCount: 92,
        headline: {
          before: { featureVisible: 42, featurePrimary: 39, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
          after: { featureVisible: 43, featurePrimary: 40, featureTotal: 44, uiVisible: 12, uiTotal: 12 },
        },
        areas: [
          {
            area: 'src/components',
            filesBefore: 46,
            filesAfter: 47,
            linesBefore: { covered: 2700, total: 4800 },
            linesAfter: { covered: 2780, total: 4850 },
            functionsBefore: { covered: 580, total: 1000 },
            functionsAfter: { covered: 580, total: 1000 },
            branchesBefore: { covered: 2200, total: 5700 },
            branchesAfter: { covered: 2260, total: 5700 },
            uncoveredBranchesBefore: 3500,
            uncoveredBranchesAfter: 3440,
          },
          {
            area: 'Total (visual scope)',
            filesBefore: 68,
            filesAfter: 69,
            linesBefore: { covered: 6200, total: 13900 },
            linesAfter: { covered: 6280, total: 13950 },
            functionsBefore: { covered: 1200, total: 2380 },
            functionsAfter: { covered: 1200, total: 2380 },
            branchesBefore: { covered: 4500, total: 14200 },
            branchesAfter: { covered: 4560, total: 14200 },
            uncoveredBranchesBefore: 9700,
            uncoveredBranchesAfter: 9640,
          },
        ],
        files: [
          {
            file: 'src/components/ExpensesView.tsx',
            kind: 'feature',
            isNewFile: false,
            isRemovedFile: false,
            changed: true,
            prevStatus: 'visible-only',
            status: 'primary',
            before: { lines: { covered: 50, total: 100 }, functions: { covered: 5, total: 10 }, branches: { covered: 25, total: 50 } },
            after: { lines: { covered: 60, total: 100 }, functions: { covered: 6, total: 10 }, branches: { covered: 30, total: 50 } },
          },
          {
            file: 'src/sync/SyncContext.tsx',
            kind: 'sync',
            isNewFile: false,
            isRemovedFile: false,
            changed: false,
            prevStatus: 'js-only',
            status: 'js-only',
            before: { lines: { covered: 100, total: 200 }, functions: { covered: 10, total: 20 }, branches: { covered: 50, total: 100 } },
            after: { lines: { covered: 100, total: 200 }, functions: { covered: 10, total: 20 }, branches: { covered: 50, total: 100 } },
          },
        ],
        summaryCounts: { changedFiles: 1, addedFiles: 0, removedFiles: 0, hasCoverageChange: true },
      },
      flows: [{ id: 1, slug: 'expenses', title: '1. Expenses', summary: 'Expenses flow' }],
      scenarios: [
        {
          id: 'E03',
          order: 0,
          flow: 1,
          flowTitle: '1. Expenses',
          title: 'Expenses Feed',
          shortLabel: 'Feed',
          summary: 'Feed screen',
          nodeKind: 'screen',
          next: [],
          diffStatus: 'same',
          diffPixels: 0,
          isNew: false,
          imagePath: 'images/E03.png',
          captures: [{ kind: 'primary', label: 'Screen', base: null, head: 'images/E03.png', diff: null, diffPixels: 0, diffRegions: [], omittedRegionCount: 0, layoutShift: null }],
          metrics: { axeViolations: 0, overflowPx: 0, maxRightOverflowPx: 0, consoleErrors: [] },
        },
      ],
    };

    const html = buildHtml(manifest);
    const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(bodyMatch && scriptMatch).toBeTruthy();

    const origScrollTo = window.scrollTo;
    window.scrollTo = () => {};
    localStorage.clear();
    document.body.innerHTML = bodyMatch![1]!;
    try {
      new Script(scriptMatch![1]!).runInThisContext();

      // Sidebar rail & mobile <select> mirror visible-feature delta
      const railButtons = [...document.querySelectorAll<HTMLButtonElement>('#rail-smart .rail-item')];
      const covRailBtn = railButtons.find((b) => b.textContent?.includes('◎ Coverage'))!;
      expect(covRailBtn.textContent).toContain('43/44');
      expect(covRailBtn.textContent).toContain('▲+1');
      const mobileOpt = [...document.querySelectorAll<HTMLOptionElement>('#mobile-flow-select option')].find(
        (o) => o.value === 'smart:coverage',
      )!;
      expect(mobileOpt.textContent).toContain('43/44 ▲ +1');

      // Open ◎ Coverage tab from focused rail button: focus stays on active rail button (A3)
      covRailBtn.focus();
      covRailBtn.click();
      expect(document.activeElement?.getAttribute('aria-current')).toBe('page');
      const ws = document.getElementById('workspace')!;
      const wsText = ws.textContent || '';

      // Forced-colors active focus-visible rule is present (A2) and renderDeltaSpan SR spans include leading space (A1)
      expect(html).toContain('.cov-tab.active:focus-visible');
      const srDeltaSpans = [...ws.querySelectorAll('.cov-stat-main .sr-only, .cov-val-line .sr-only')];
      expect(srDeltaSpans.length).toBeGreaterThan(0);
      expect(srDeltaSpans.every((s) => (s.textContent || '').startsWith(' '))).toBe(true);

      // Zero-delta silence: zero "= 0.0" or "= 0" clutter; no warning alert on valid comparison
      expect(wsText).not.toContain('= 0.0');
      expect(wsText).not.toContain('= 0');
      expect(ws.querySelector('.cov-alert')).toBeNull();

      // Area summary appears BEFORE Component & File Inventory
      const headings = [...ws.querySelectorAll('h3.cov-sec-title')].map((h) => h.textContent || '');
      expect(headings[0]).toContain('JS Executed Summary by Area');
      expect(headings[1]).toContain('Component & File Inventory');

      // CVD-safe non-color cues: ▲ on gain, ✓ −60 (no arrows) on Uncovered
      expect(wsText).toContain('✓ −60');
      expect(wsText).toContain('▲ +1');

      // Default filter is Changed (1) (using role="group" + aria-pressed, space before count)
      const tabsWrap = ws.querySelector('.cov-tabs')!;
      expect(tabsWrap.getAttribute('role')).toBe('group');
      const activeTab = ws.querySelector<HTMLButtonElement>('.cov-tab.active')!;
      expect(activeTab.getAttribute('aria-pressed')).toBe('true');
      expect(activeTab.textContent).toBe('Changed (1)');
      expect(ws.querySelectorAll('.cov-table')[1]!.textContent).toContain('ExpensesView.tsx');
      expect(ws.querySelectorAll('.cov-table')[1]!.textContent).not.toContain('SyncContext.tsx');
      // Search placeholder switches to file search inside Coverage; searching unchanged file on Changed tab offers "Show 1 match in All" (A4)
      const searchEl = document.getElementById('search-input') as HTMLInputElement;
      expect(searchEl.placeholder).toBe('Search files...');
      searchEl.value = 'SyncContext';
      searchEl.dispatchEvent(new Event('input'));
      const showInAllBtn = [...ws.querySelectorAll<HTMLButtonElement>('.cov-empty-row button')].find(
        (b) => b.textContent === 'Show 1 match in All',
      )!;
      expect(showInAllBtn).toBeTruthy();
      showInAllBtn.click();
      expect(searchEl.value).toBe('SyncContext');
      expect(document.activeElement?.getAttribute('data-focus-key')).toBe('cov-tab-all');
      expect(ws.querySelectorAll('.cov-table')[1]!.textContent).toContain('SyncContext.tsx');

      // Switch back to Changed (1), test unmatched search & Clear search focus return
      ws.querySelector<HTMLButtonElement>('[data-focus-key="cov-tab-changed"]')!.click();
      searchEl.value = 'NonExistentFile';
      searchEl.dispatchEvent(new Event('input'));
      expect(ws.textContent).toContain('No files match "NonExistentFile"');
      expect(ws.textContent).not.toContain('No coverage changes between Before and After.');
      const clearSearchBtn = ws.querySelector<HTMLButtonElement>('td button')!;
      expect(clearSearchBtn.textContent).toBe('Clear search');
      expect(clearSearchBtn.className).toBe('btn');
      clearSearchBtn.click();
      expect(document.activeElement).toBe(searchEl);
      searchEl.value = 'Expenses';
      searchEl.dispatchEvent(new Event('input'));
      const chip = ws.querySelector<HTMLButtonElement>('button.cov-chip')!;
      expect(chip.getAttribute('aria-label')).toContain('Open screen E03');
      // Absent scenario in filtered gallery renders as non-interactive span (A3)
      const missingChip = ws.querySelector<HTMLSpanElement>('span.cov-chip[aria-disabled="true"]')!;
      expect(missingChip.textContent).toBe('Z99');
      chip.click();
      expect(searchEl.value).toBe('');
      expect(document.querySelector('.inspector h3')?.textContent).toBe('Expenses Feed');
      // Chip jump moves focus into Focus inspector heading and announces via #sr-live (A3)
      expect(document.activeElement).toBe(document.querySelector('.inspector h3'));
      expect(document.getElementById('sr-live')?.textContent).toContain('Opened screen E03');

      // Leaving Coverage via rail also clears cross-domain searchQuery; table uses scope=col & scope=row
      covRailBtn.click();
      expect(ws.querySelectorAll('thead th[scope="col"]').length).toBe(12);
      expect(ws.querySelectorAll('tbody th[scope="row"]').length).toBeGreaterThanOrEqual(3);
      searchEl.value = 'Expenses';
      searchEl.dispatchEvent(new Event('input'));
      document.querySelector<HTMLButtonElement>('#rail-flows .rail-item')!.click();
      expect(searchEl.value).toBe('');

      // Return to Coverage, switch to All (2) and toggle Show raw counts
      covRailBtn.click();
      ws.querySelector<HTMLButtonElement>('[data-focus-key="cov-tab-all"]')!.click();
      expect(ws.querySelectorAll('.cov-table')[1]!.textContent).toContain('SyncContext.tsx');
      const rawCb = ws.querySelector<HTMLInputElement>('[data-focus-key="cov-raw-toggle"]')!;
      rawCb.checked = true;
      rawCb.dispatchEvent(new Event('change'));
      expect(ws.textContent).toContain('2,700/4,800 → 2,780/4,850');
      // Table scrollers are keyboard-focusable regions
      const tableWraps = [...ws.querySelectorAll('.cov-table-wrap')];
      expect(tableWraps.every((w) => w.getAttribute('tabindex') === '0' && w.getAttribute('role') === 'region')).toBe(true);
    } finally {
      window.scrollTo = origScrollTo;
      document.body.innerHTML = '';
      localStorage.clear();
    }
  });

  it('handles unavailable headlineAfter, Changed(0) Show all files CTA, zero-denominator guard, and Base diagnostics in jsdom', () => {
    const baseManifest = {
      schemaVersion: 2,
      mode: 'diff',
      filtered: false,
      identicalBundle: false,
      baseRef: 'origin/main (1111111)',
      baseDisplayLabel: 'main · 1111111',
      newBaseRef: 'origin/main (1111111)',
      headSha: '2222222',
      headDisplayLabel: 'PR · 2222222',
      baseBuildId: 'base-build',
      headBuildId: 'head-build',
      viewport: '393x852',
      theme: 'light',
      summary: { total: 1, same: 1, changed: 0, newNoBaseline: 0, baseFailed: 0, baseCrashed: false, failed: 0, captured: 0, axeTotal: 0, overflowTotal: 0, consoleErrorTotal: 0 },
      flows: [{ id: 1, slug: 'expenses', title: '1. Expenses', summary: 'Expenses flow' }],
      scenarios: [
        {
          id: 'E03',
          order: 0,
          flow: 1,
          flowTitle: '1. Expenses',
          title: 'Expenses Feed',
          shortLabel: 'Feed',
          summary: 'Feed screen',
          nodeKind: 'screen',
          next: [],
          diffStatus: 'same',
          diffPixels: 0,
          isNew: false,
          imagePath: 'images/E03.png',
          captures: [{ kind: 'primary', label: 'Screen', base: null, head: 'images/E03.png', diff: null, diffPixels: 0, diffRegions: [], omittedRegionCount: 0, layoutShift: null }],
          metrics: { axeViolations: 0, overflowPx: 0, maxRightOverflowPx: 0, consoleErrors: [] },
        },
      ],
    };

    const runInDom = (manifest: Record<string, unknown>, fn: (ws: HTMLElement) => void) => {
      const html = buildHtml(manifest);
      const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
      const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
      expect(styleMatch && bodyMatch && scriptMatch).toBeTruthy();
      const origScrollTo = window.scrollTo;
      window.scrollTo = () => {};
      localStorage.clear();
      const styleEl = document.createElement('style');
      styleEl.textContent = styleMatch![1]!;
      document.head.appendChild(styleEl);
      document.body.innerHTML = bodyMatch![1]!;
      try {
        new Script(scriptMatch![1]!).runInThisContext();
        const covBtn = [...document.querySelectorAll<HTMLButtonElement>('#rail-smart .rail-item')].find((b) =>
          b.textContent?.includes('◎ Coverage'),
        )!;
        covBtn.click();
        fn(document.getElementById('workspace')!);
      } finally {
        styleEl.remove();
        window.scrollTo = origScrollTo;
        document.body.innerHTML = '';
        localStorage.clear();
      }
    };

    // Case 1: unavailable delta + no cov => hides Show raw counts and never falsely claims After metrics are shown
    runInDom(
      {
        ...baseManifest,
        coverage: null,
        coverageDelta: {
          status: 'unavailable',
          reason: 'SHA mismatch',
          headline: { before: null, after: null },
          areas: [],
          files: [],
          summaryCounts: { changedFiles: 0, addedFiles: 0, removedFiles: 0, hasCoverageChange: false },
        },
      },
      (ws) => {
        expect(ws.querySelector('.cov-raw-toggle')).toBeNull();
        expect(ws.querySelector('.cov-context-line')?.textContent).toBe(
          'Coverage metrics unavailable for this run',
        );
      },
    );

    // Case 2: Changed(0) Show all files CTA, zero-denominator guard, dynamic coverageHtmlPath, and Base diagnostics note
    runInDom(
      {
        ...baseManifest,
        coverage: null,
        coverageHtmlPath: 'coverage-visual/diff/head-out/html/index.html',
        coverageDelta: {
          status: 'ok',
          reason: '',
          identicalBundle: false,
          baseSha: '1111111',
          headSha: '2222222',
          baseScenarioCount: 90,
          headScenarioCount: 90,
          baseSelfCheckWarnings: 1,
          removedScenarioIds: ['E05'],
          headline: {
            before: { featureVisible: 10, featurePrimary: 10, featureTotal: 10, uiVisible: 5, uiTotal: 5 },
            after: { featureVisible: 10, featurePrimary: 10, featureTotal: 10, uiVisible: 5, uiTotal: 5 },
          },
          areas: [
            {
              area: 'Total (visual scope)',
              filesBefore: 1,
              filesAfter: 1,
              linesBefore: { covered: 0, total: 0 },
              linesAfter: { covered: 3, total: 4 },
              functionsBefore: { covered: 1, total: 1 },
              functionsAfter: { covered: 0, total: 0 },
              branchesBefore: { covered: 1, total: 2 },
              branchesAfter: { covered: 1, total: 2 },
              uncoveredBranchesBefore: 1,
              uncoveredBranchesAfter: 1,
            },
          ],
          files: [
            {
              file: 'src/App.tsx',
              kind: 'app',
              isNewFile: false,
              isRemovedFile: false,
              changed: false,
              prevStatus: 'js-only',
              status: 'js-only',
              before: { lines: { covered: 0, total: 0 }, functions: { covered: 1, total: 1 }, branches: { covered: 1, total: 2 } },
              after: { lines: { covered: 3, total: 4 }, functions: { covered: 0, total: 0 }, branches: { covered: 1, total: 2 } },
            },
          ],
          summaryCounts: { changedFiles: 0, addedFiles: 0, removedFiles: 0, hasCoverageChange: false },
        },
      },
      (ws) => {
        expect(ws.textContent).toContain('1 Before scenario excluded (removed/renamed in After: E05)');
        expect(ws.textContent).toContain('Before coverage pass reported 1 self-check warning');
        expect(ws.textContent).toContain('Visual V8 → coverage-visual/diff/head-out/html/index.html');
        expect(ws.textContent).not.toContain('+75.0');
        expect(ws.textContent).not.toContain('−100.0');
        // Computed-CSS regression guards: numeric cells stay right-aligned and thead keeps its divider
        const numCell = ws.querySelector<HTMLElement>('.cov-table td.cov-num')!;
        expect(window.getComputedStyle(numCell).textAlign).toBe('right');
        const headTh = ws.querySelector<HTMLElement>('.cov-table thead th')!;
        expect(window.getComputedStyle(headTh).borderBottomStyle).not.toBe('none');
        ws.querySelector<HTMLButtonElement>('[data-focus-key="cov-tab-changed"]')!.click();
        const emptyCell = ws.querySelector<HTMLElement>('.cov-table td.cov-empty-cell')!;
        expect(window.getComputedStyle(emptyCell).paddingTop).toBe('14px');
        const showAllBtn = ws.querySelector<HTMLButtonElement>('.cov-empty-row button')!;
        expect(showAllBtn.textContent).toBe('Show all files');
        showAllBtn.click();
        expect(document.activeElement?.getAttribute('data-focus-key')).toBe('cov-tab-all');
        expect(ws.querySelectorAll('.cov-table')[1]!.textContent).toContain('App.tsx');
      },
    );

    // Case 3: coverageHtmlPath: null (--no-html) omits stale Visual V8 path from footer
    runInDom(
      {
        ...baseManifest,
        coverage: null,
        coverageHtmlPath: null,
        coverageDelta: {
          status: 'ok',
          reason: '',
          identicalBundle: true,
          baseSha: '1111111',
          headSha: '2222222',
          baseScenarioCount: 1,
          headScenarioCount: 1,
          headline: {
            before: { featureVisible: 1, featurePrimary: 1, featureTotal: 1, uiVisible: 1, uiTotal: 1 },
            after: { featureVisible: 1, featurePrimary: 1, featureTotal: 1, uiVisible: 1, uiTotal: 1 },
          },
          areas: [],
          files: [],
          summaryCounts: { changedFiles: 0, addedFiles: 0, removedFiles: 0, hasCoverageChange: false },
        },
      },
      (ws) => {
        expect(ws.textContent).toContain('Visual V8 HTML report omitted on this run');
        expect(ws.textContent).not.toContain('coverage-visual/html/index.html');
      },
    );
  });
});
