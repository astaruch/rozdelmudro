import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeCoverageRunMeta } from './coverageProbe';
import { resolveActiveScenarios } from './scenarioFilter';
import { VISUAL_FLOWS, VISUAL_SCENARIOS } from './scenarios';

const GALLERY_DIR = resolve(process.cwd(), 'visual-gallery');
const IMAGES_DIR = resolve(GALLERY_DIR, 'images');
const META_DIR = resolve(GALLERY_DIR, '.meta');
const FLOWS_META_PATH = resolve(GALLERY_DIR, '.flows.json');
const EXPECTED_SCENARIOS_PATH = resolve(GALLERY_DIR, '.expected-scenarios.json');

/**
 * Runs once in the Playwright coordinator before parallel workers spawn so shared
 * metadata files are written without worker contention and invalid filters fail fast.
 */
export default function globalSetup(): void {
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

  // Always validate flowchart edge integrity against the full registry, even on filtered runs.
  const allKnownIds = new Set(VISUAL_SCENARIOS.map((s) => s.id));
  const danglingEdges: string[] = [];
  for (const s of VISUAL_SCENARIOS) {
    for (const edge of s.next || []) {
      if (!allKnownIds.has(edge.to)) {
        danglingEdges.push(`${s.id} -> ${edge.to}`);
      }
    }
  }
  if (danglingEdges.length > 0) {
    console.warn(`[visual] WARNING: dangling flowchart edges: ${danglingEdges.join(', ')}`);
  }

  const collectCoverage =
    visualMode === 'coverage' || process.env.VISUAL_COLLECT_COVERAGE === '1';

  if (collectCoverage) {
    try {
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
    } catch (err) {
      if (visualMode === 'coverage') throw err;
      console.warn('[visual-coverage] non-fatal _meta.json write error:', err);
    }
  }

  if (visualMode === 'coverage' || visualMode === 'baseline') {
    // Coverage-only and lean baseline passes skip gallery metadata writes.
    return;
  }

  mkdirSync(IMAGES_DIR, { recursive: true });
  mkdirSync(META_DIR, { recursive: true });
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
