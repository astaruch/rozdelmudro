import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyScenarioDiffStatus,
  computeScenarioIsNew,
  extractScenarioIdsFromSource,
  loadBaseScenarioIds,
} from '../../scripts/generate-visual-gallery.mjs';
import {
  acquireRunLock,
  collectBaseStatus,
  computeVisualExitCode,
  extractPreflightRegistry,
  resolveBaseCommit,
  shouldInstallBaseDependencies,
  validateFiltersPreflight,
  validateVisualWorkersEnv,
} from '../../scripts/run-visual-diff.mjs';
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
    expect(code).not.toMatch(/\bwrite\b|\bsecrets\b|continue-on-error|^\s*ref\s*:/m);
    expect(code).toMatch(/^\s*persist-credentials: false$/m);
    expect(code).toMatch(/^\s*fetch-depth: 2$/m);
    expect(code).toMatch(/^\s*node scripts\/run-visual-diff\.mjs --mode=diff --base=HEAD\^1$/m);
    expect(rawYml.split('${{')).toHaveLength(4);
    expect(Array.from(rawYml.matchAll(/\$\{\{\s*(.+?)\s*\}\}/g)).map((m) => m[1])).toEqual([
      'github.event.pull_request.number',
      'steps.visual_diff.outputs.exit_code',
      'github.event.pull_request.head.sha',
    ]);
    expect(code).toContain(
      '(s.axeTotal > 0 || s.overflowTotal > 0 || s.consoleErrorTotal > 0 || s.baseCrashed === true) ? "true" : "false"',
    );
    expect(code).toMatch(/^ {8}if: '!cancelled\(\)'$/m);
    expect(code).toMatch(/^ {8}if: "!cancelled\(\) && steps\.visual_diff\.outputs\.exit_code != ''/m);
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
});
