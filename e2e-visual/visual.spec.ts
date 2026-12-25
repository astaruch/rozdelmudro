import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  collectVisibleReactComponents,
  writeCoverageRunMeta,
  writeScenarioCoverageRaw,
} from './coverageProbe';
import {
  collectQualityMetrics,
  installDeterministicEnvironment,
  waitForVisualReady,
} from './determinism';
import { VISUAL_FLOWS, VISUAL_SCENARIOS } from './scenarios';

const GALLERY_DIR = resolve(process.cwd(), 'visual-gallery');
const IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const META_DIR = resolve(GALLERY_DIR, '.meta');
const FLOWS_META_PATH = resolve(GALLERY_DIR, '.flows.json');
const EXPECTED_SCENARIOS_PATH = resolve(GALLERY_DIR, '.expected-scenarios.json');

const visualMode = (process.env.VISUAL_MODE || 'gallery') as
  | 'gallery'
  | 'baseline'
  | 'diff'
  | 'coverage';
const scenarioFilter = process.env.VISUAL_SCENARIO_IDS
  ? new Set(
      process.env.VISUAL_SCENARIO_IDS.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
  : null;

const activeScenarios = scenarioFilter
  ? VISUAL_SCENARIOS.filter((s) => scenarioFilter.has(s.id))
  : VISUAL_SCENARIOS;

test.describe('Visual Scenarios (iPhone 15 · Light)', () => {
  if (visualMode === 'coverage') {
    writeCoverageRunMeta(
      VISUAL_SCENARIOS.length,
      activeScenarios.map((s) => ({
        id: s.id,
        flow: s.flow,
        flowTitle: s.flowTitle,
        title: s.title,
        componentFile: s.componentFile,
      })),
    );
  } else if (visualMode === 'gallery' || visualMode === 'diff') {
    mkdirSync(GALLERY_DIR, { recursive: true });
    writeFileSync(FLOWS_META_PATH, JSON.stringify(VISUAL_FLOWS, null, 2), 'utf8');
    writeFileSync(
      EXPECTED_SCENARIOS_PATH,
      JSON.stringify(
        activeScenarios.map((s, order) => ({
          id: s.id,
          order,
          flow: s.flow,
          flowTitle: s.flowTitle,
          title: s.title,
          shortLabel: s.shortLabel || s.title,
          summary: s.summary || '',
          nodeKind: s.nodeKind || 'screen',
          next: s.next || [],
          phase: s.phase,
          smoke: Boolean(s.smoke),
          componentFile: s.componentFile,
          routeHint: s.routeHint,
          captureMode: s.captureMode,
          tallModal: Boolean(s.tallModal),
        })),
        null,
        2,
      ),
      'utf8',
    );
  }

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

      mkdirSync(IMAGES_DIR, { recursive: true });
      mkdirSync(META_DIR, { recursive: true });
      writeFileSync(FLOWS_META_PATH, JSON.stringify(VISUAL_FLOWS, null, 2), 'utf8');

      const consoleErrors = await installDeterministicEnvironment(page);
      await scenario.run(page);
      await waitForVisualReady(page);

      const metrics = await collectQualityMetrics(page, consoleErrors);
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
      const primaryImageAbs = resolve(IMAGES_DIR, primaryImageName);
      const tallImageName = scenario.tallModal ? `${scenario.id}--tall.png` : null;
      const tallImageAbs = tallImageName ? resolve(IMAGES_DIR, tallImageName) : null;

      // Always save current capture to visual-gallery/images/ before asserting
      // so the interactive review gallery remains complete even when a diff fails.
      await page.screenshot({
        path: primaryImageAbs,
        fullPage: primaryFullPage,
        animations: 'disabled',
      });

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

      if (visualMode === 'baseline' || visualMode === 'diff') {
        await expect.soft(page).toHaveScreenshot(primaryImageName, {
          fullPage: primaryFullPage,
          animations: 'disabled',
        });
      }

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

      if ((visualMode === 'baseline' || visualMode === 'diff') && tallImageName && scenario.tallModal) {
        await expect.soft(page).toHaveScreenshot(tallImageName, {
          fullPage: false,
          animations: 'disabled',
        });
      }
    });
  }
});
