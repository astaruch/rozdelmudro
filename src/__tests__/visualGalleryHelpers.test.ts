import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyScenarioDiffStatus,
  computeScenarioIsNew,
  extractScenarioIdsFromSource,
} from '../../scripts/generate-visual-gallery.mjs';
import {
  computeVisualExitCode,
  shouldInstallBaseDependencies,
} from '../../scripts/run-visual-diff.mjs';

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
        hasDiffAttachment: true,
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
        hasDiffAttachment: true,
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
        summary: { total: 10, changed: 0, newNoBaseline: 0, baseFailed: 1, failed: 0 },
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
});
