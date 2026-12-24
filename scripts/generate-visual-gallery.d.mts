export interface BaseScenarioIdsResult {
  baseRef: string;
  ids: Set<string> | null;
}

export function extractScenarioIdsFromSource(source: string): Set<string>;
export function computeScenarioIsNew(scenarioId: string, baseIds: Set<string> | null): boolean;
export function loadBaseScenarioIds(compareBase?: string, rootDir?: string): BaseScenarioIdsResult;
