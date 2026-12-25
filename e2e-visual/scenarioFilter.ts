import type { FlowMeta, VisualScenario } from './types';

function splitTokens(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface ResolveActiveScenariosInput {
  scenarios: readonly VisualScenario[];
  flows: readonly FlowMeta[];
  scenarioIdsRaw?: string;
  flowIdsRaw?: string;
}

/**
 * Resolves `--scenarios=` and `--flows=` filters against the visual registry.
 * Fails closed on any unknown scenario ID, flow number, or flow slug so typos
 * never silently pass with a partial run.
 */
export function resolveActiveScenarios({
  scenarios,
  flows,
  scenarioIdsRaw,
  flowIdsRaw,
}: ResolveActiveScenariosInput): VisualScenario[] {
  const scenarioTokens = splitTokens(scenarioIdsRaw);
  const flowTokens = splitTokens(flowIdsRaw);

  if (scenarioTokens.length === 0 && flowTokens.length === 0) {
    return [...scenarios];
  }

  const validScenarioIds = new Set(scenarios.map((s) => s.id));
  const unknownScenarios = scenarioTokens.filter((id) => !validScenarioIds.has(id));
  if (unknownScenarios.length > 0) {
    throw new Error(
      `Unknown scenario ID(s): ${unknownScenarios.join(', ')}. Valid IDs: ${[...validScenarioIds].join(', ')}`,
    );
  }

  const flowIdByToken = new Map<string, number>();
  const validFlowLabels: string[] = [];
  for (const flow of flows) {
    flowIdByToken.set(String(flow.id), flow.id);
    flowIdByToken.set(flow.slug.toLowerCase(), flow.id);
    validFlowLabels.push(`${flow.id} (${flow.slug})`);
  }

  const unknownFlows = flowTokens.filter((tok) => !flowIdByToken.has(tok.toLowerCase()));
  if (unknownFlows.length > 0) {
    throw new Error(
      `Unknown flow filter(s): ${unknownFlows.join(', ')}. Valid flows: ${validFlowLabels.join(', ')}`,
    );
  }

  const selectedScenarioIds = new Set(scenarioTokens);
  const selectedFlowIds = new Set(flowTokens.map((tok) => flowIdByToken.get(tok.toLowerCase())!));

  return scenarios.filter((s) => selectedScenarioIds.has(s.id) || selectedFlowIds.has(s.flow));
}
