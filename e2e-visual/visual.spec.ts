import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { collectVisibleReactComponents, writeScenarioCoverageRaw } from './coverageProbe';
import {
  collectQualityMetrics,
  freezeClock,
  installDeterministicEnvironment,
  waitForVisualReady,
} from './determinism';
import { resolveActiveScenarios } from './scenarioFilter';
import { VISUAL_FLOWS, VISUAL_SCENARIOS } from './scenarios';

const GALLERY_DIR = resolve(process.cwd(), 'visual-gallery');
const IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const META_DIR = resolve(GALLERY_DIR, '.meta');

const visualMode = (process.env.VISUAL_MODE || 'gallery') as
  | 'gallery'
  | 'baseline'
  | 'diff'
  | 'coverage';

const collectCoverage =
  visualMode === 'coverage' || process.env.VISUAL_COLLECT_COVERAGE === '1';

const activeScenarios = resolveActiveScenarios({
  scenarios: VISUAL_SCENARIOS,
  flows: VISUAL_FLOWS,
  scenarioIdsRaw: process.env.VISUAL_SCENARIO_IDS,
  flowIdsRaw: process.env.VISUAL_FLOW_IDS,
});

test.describe('Visual Scenarios (iPhone 15 · Light)', () => {
  for (const [index, scenario] of activeScenarios.entries()) {
    test(`${scenario.id} — ${scenario.title}`, async ({ page }) => {
      const baseUrl = process.env.VISUAL_BASE_URL || 'http://127.0.0.1:4181/rozdelmudro/';
      const covMeta = {
        id: scenario.id,
        flow: scenario.flow,
        flowTitle: scenario.flowTitle,
        title: scenario.title,
        componentFile: scenario.componentFile,
      };
      let visibleComponentNames: string[] = [];
      let rawCovEntries: Awaited<ReturnType<typeof page.coverage.stopJSCoverage>> | null = null;
      let covStarted = false;
      let covFailed = false;
      const nonFatalCoverage = visualMode !== 'coverage';

      if (collectCoverage) {
        try {
          await page.coverage.startJSCoverage({
            resetOnNavigation: false,
            reportAnonymousScripts: false,
          });
          covStarted = true;
        } catch (err) {
          covFailed = true;
          if (!nonFatalCoverage) throw err;
          console.warn(`[visual-coverage] non-fatal startJSCoverage error (${scenario.id}):`, err);
        }
      }

      // Symmetric capture window: collect React Fiber DOM + stop V8 JS coverage inside
      // freezeClock right before screenshots / AxeBuilder in every pass (baseline, diff,
      // gallery, coverage) so AxeBuilder retries and timed UI states cannot skew coverage.
      const finalizeCoverageSnapshot = async () => {
        if (!collectCoverage || !covStarted || rawCovEntries !== null) return;
        try {
          visibleComponentNames = await collectVisibleReactComponents(page);
          rawCovEntries = await page.coverage.stopJSCoverage();
        } catch (err) {
          covFailed = true;
          await page.coverage.stopJSCoverage().catch(() => {});
          rawCovEntries = [];
          if (!nonFatalCoverage) throw err;
          console.warn(`[visual-coverage] non-fatal snapshot error (${scenario.id}):`, err);
        }
      };

      let writeErrAfterFinally: unknown = null;
      const runScenario = async () => {
        if (visualMode === 'coverage') {
          await installDeterministicEnvironment(page);
          await scenario.run(page);
          await waitForVisualReady(page);
          if (scenario.captureMode === 'fullPage') {
            await page.evaluate(() => {
              window.scrollTo({ top: 0, behavior: 'instant' });
            });
            await waitForVisualReady(page);
          }
          try {
            await freezeClock(page);
            await finalizeCoverageSnapshot();
          } finally {
            await page.clock.resume();
          }
          return;
        }

        const consoleErrors = await installDeterministicEnvironment(page);
        await scenario.run(page);
        await waitForVisualReady(page);

        const primaryFullPage = scenario.captureMode === 'fullPage';
        if (primaryFullPage) {
          // Reset scroll to top before full-page capture so position: fixed elements
          // (floating + FAB) stitch at a deterministic viewport offset every run.
          await page.evaluate(() => {
            window.scrollTo({ top: 0, behavior: 'instant' });
          });
          await waitForVisualReady(page);
        }
        const primaryImageName = `${scenario.id}.png`;
        const tallImageName = scenario.tallModal ? `${scenario.id}--tall.png` : null;

        // Lean baseline pass: skip AxeBuilder, layout metrics, gallery PNGs, and metadata writes
        // because the HEAD pass overwrites them immediately afterward.
        if (visualMode === 'baseline') {
          try {
            await freezeClock(page);
            await finalizeCoverageSnapshot();
            await expect.soft(page).toHaveScreenshot(primaryImageName, {
              fullPage: primaryFullPage,
              animations: 'disabled',
            });
          } finally {
            await page.clock.resume();
          }
          if (tallImageName && scenario.tallModal) {
            await page.setViewportSize({ width: 393, height: 2400 });
            await waitForVisualReady(page);
            await expect.soft(page).toHaveScreenshot(tallImageName, {
              fullPage: false,
              animations: 'disabled',
            });
          }
          return;
        }

        const primaryImageAbs = resolve(IMAGES_DIR, primaryImageName);
        const tallImageAbs = tallImageName ? resolve(IMAGES_DIR, tallImageName) : null;

        // Freeze fake clock around the primary capture + comparison so timed UI states
        // (e.g., B03's 3s Undo row) cannot expire during a 10s toHaveScreenshot retry,
        // then resume before collectQualityMetrics so AxeBuilder async timers run normally.
        try {
          await freezeClock(page);
          await finalizeCoverageSnapshot();
          // Always save current capture to visual-gallery/images/ before asserting
          // so the interactive review gallery remains complete even when a diff fails.
          await page.screenshot({
            path: primaryImageAbs,
            fullPage: primaryFullPage,
            animations: 'disabled',
          });

          if (visualMode === 'diff') {
            await expect.soft(page).toHaveScreenshot(primaryImageName, {
              fullPage: primaryFullPage,
              animations: 'disabled',
            });
          }
        } finally {
          await page.clock.resume();
        }

        // Run axe + DOM metrics AFTER the primary comparison so baseline and HEAD reach
        // timed UI states (e.g., B03's 3-second Undo row) with matched timing.
        const metrics = await collectQualityMetrics(page, consoleErrors);

        let tallCaptureDone = false;
        const writeMetadata = () => {
          writeFileSync(
            resolve(META_DIR, `${scenario.id}.json`),
            JSON.stringify(
              {
                id: scenario.id,
                order: index,
                flow: scenario.flow,
                flowTitle: scenario.flowTitle,
                title: scenario.title,
                shortLabel: scenario.shortLabel || scenario.title,
                summary: scenario.summary || '',
                nodeKind: scenario.nodeKind || 'screen',
                next: scenario.next || [],
                phase: scenario.phase,
                smoke: Boolean(scenario.smoke),
                componentFile: scenario.componentFile,
                routeHint: scenario.routeHint,
                viewport: '393x852',
                theme: 'light',
                captureMode: scenario.captureMode,
                tallModal: Boolean(scenario.tallModal),
                imagePath: `images/${primaryImageName}`,
                tallImagePath: tallCaptureDone && tallImageName ? `images/${tallImageName}` : null,
                metrics,
                capturedAt: new Date().toISOString(),
              },
              null,
              2,
            ),
            'utf8',
          );
        };

        if (tallImageAbs && scenario.tallModal) {
          await page.setViewportSize({ width: 393, height: 2400 });
          await waitForVisualReady(page);
          await page.screenshot({
            path: tallImageAbs,
            fullPage: false,
            animations: 'disabled',
          });
          tallCaptureDone = true;
        }

        writeMetadata();

        if (visualMode === 'diff' && tallImageName && scenario.tallModal) {
          await expect.soft(page).toHaveScreenshot(tallImageName, {
            fullPage: false,
            animations: 'disabled',
          });
        }
      };

      try {
        await runScenario();
      } catch (err) {
        covFailed = true;
        throw err;
      } finally {
        if (collectCoverage && (covStarted || covFailed)) {
          const entries =
            rawCovEntries ??
            (covStarted ? await page.coverage.stopJSCoverage().catch(() => []) : []);
          try {
            writeScenarioCoverageRaw(covMeta, visibleComponentNames, entries, baseUrl, covFailed);
          } catch (writeErr) {
            if (!nonFatalCoverage && !covFailed) {
              writeErrAfterFinally = writeErr;
            } else {
              console.warn(
                `[visual-coverage] non-fatal raw write error (${scenario.id}):`,
                writeErr,
              );
            }
          }
        }
      }
      if (writeErrAfterFinally) {
        throw writeErrAfterFinally;
      }
    });
  }
});
