export interface BaseScenarioIdsResult {
  baseRef: string;
  ids: Set<string> | null;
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
  hasDiffAttachment?: boolean;
  identicalBundle?: boolean;
}

export function extractScenarioIdsFromSource(source: string): Set<string>;
export function computeScenarioIsNew(scenarioId: string, baseIds: Set<string> | null): boolean;
export function classifyScenarioDiffStatus(input: ClassifyDiffStatusInput): ScenarioDiffStatus;
export function loadBaseScenarioIds(compareBase?: string, rootDir?: string): BaseScenarioIdsResult;
