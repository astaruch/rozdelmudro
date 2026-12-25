import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { collectVisibleReactComponents, writeScenarioCoverageRaw } from './coverageProbe';
import {
  collectQualityMetrics,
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

const activeScenarios = resolveActiveScenarios({
  scenarios: VISUAL_SCENARIOS,
  flows: VISUAL_FLOWS,
  scenarioIdsRaw: process.env.VISUAL_SCENARIO_IDS,
  flowIdsRaw: process.env.VISUAL_FLOW_IDS,
});

test.describe('Visual Scenarios (iPhone 15 · Light)', () => {
  for (const [index, scenario] of activeScenarios.entries()) {
    test(`${scenario.id} — ${scenario.title}`, async ({ page }) => {
      if (visualMode === 'coverage') {
        const baseUrl = process.env.VISUAL_BASE_URL || 'http://127.0.0.1:4181/rozdelmudro/';
        let visibleComponentNames: string[] = [];
        let failed = false;
        await page.coverage.startJSCoverage({
          resetOnNavigation: false,
          reportAnonymousScripts: false,
        });
        try {
          await installDeterministicEnvironment(page);
          await scenario.run(page);
          await waitForVisualReady(page);
          if (scenario.captureMode === 'fullPage') {
            await page.evaluate(() => {
              window.scrollTo({ top: 0, behavior: 'instant' });
            });
            await waitForVisualReady(page);
          }
          visibleComponentNames = await collectVisibleReactComponents(page);
        } catch (err) {
          failed = true;
          throw err;
        } finally {
          const rawEntries = await page.coverage.stopJSCoverage().catch(() => []);
          writeScenarioCoverageRaw(
            {
              id: scenario.id,
              flow: scenario.flow,
              flowTitle: scenario.flowTitle,
              title: scenario.title,
              componentFile: scenario.componentFile,
            },
            visibleComponentNames,
            rawEntries,
            baseUrl,
            failed,
          );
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
        const frozenNow = await page.evaluate(() => Date.now());
        await page.clock.pauseAt(frozenNow);
        try {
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
      const frozenNow = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(frozenNow);
      try {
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
    });
  }
});
