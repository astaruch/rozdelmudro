import type { DiffRegion, LayoutShiftInfo, PngDims } from './visual-diff-regions.mjs';

export interface BaseScenarioIdsResult {
  baseRef: string;
  ids: Set<string> | null;
}

export interface ScenarioCapture {
  kind: 'primary' | 'tall';
  label: string;
  base: string | null;
  head: string | null;
  diff: string | null;
  baseDims: PngDims | null;
  headDims: PngDims | null;
  diffDims: PngDims | null;
  diffPixels: number;
  diffRegions: DiffRegion[];
  omittedRegionCount: number;
  layoutShift: LayoutShiftInfo | null;
}

export type ScenarioDiffStatus =
  | 'captured'
  | 'same'
  | 'changed'
  | 'new-no-baseline'
  | 'base-failed'
  | 'failed';

export interface ClassifyDiffStatusInput {
  mode: string;
  hasMeta: boolean;
  pwResult?: { status?: string; errorSummary?: string; errorMessages?: string[] } | null;
  baseFailed?: boolean;
  isNew?: boolean;
  hasBaseline?: boolean;
  identicalBundle?: boolean;
}

export function extractScenarioIdsFromSource(source: string): Set<string>;
export function computeScenarioIsNew(scenarioId: string, baseIds: Set<string> | null): boolean;
export function classifyScenarioDiffStatus(input: ClassifyDiffStatusInput): ScenarioDiffStatus;
export function loadBaseScenarioIds(compareBase?: string, rootDir?: string): BaseScenarioIdsResult;
export function loadVisualCoverageDelta(
  explicitDeltaPath: string,
  opts?: { baseSha?: string; headSha?: string },
): Record<string, unknown> | null;
export function validateSafeImageSrc(src: unknown): boolean;
export function formatFeedbackRegionsLine(
  regions: ReadonlyArray<DiffRegion>,
  activeRegionId?: number | null,
  omittedCount?: number,
): string;
export function buildHtml(manifest: Record<string, unknown>): string;
export function buildScenarioCaptures(input: {
  diffStatus: ScenarioDiffStatus;
  imagePath: string | null;
  baseImagePath: string | null;
  diffImagePath: string | null;
  tallImagePath: string | null;
  tallBaseImagePath: string | null;
  tallDiffImagePath: string | null;
  tallModal?: boolean;
  primaryDiffPixels?: number;
  galleryDir?: string;
}): ScenarioCapture[];
