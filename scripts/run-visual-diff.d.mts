export interface VisualSummaryCounts {
  total?: number;
  same?: number;
  changed?: number;
  newNoBaseline?: number;
  baseFailed?: number;
  baseCrashed?: boolean;
  failed?: number;
}

export interface ComputeVisualExitCodeInput {
  mode: string;
  summary: VisualSummaryCounts | null;
  generatorExit: number;
  playwrightExit: number;
}

export interface BaseCommitResult {
  ref: string;
  sha: string;
}

export interface BaseStatusResult {
  baseExitCode: number;
  hasResults: boolean;
  failedIds: string[];
}

export interface PreflightRegistry {
  validScenarioIds: Set<string>;
  flowIdByToken: Map<string, number>;
  validFlowLabels: string[];
}

export interface DisplayLabelsResult {
  baseDisplayLabel: string;
  headDisplayLabel: string;
}

export function sanitizeDisplayLabel(raw: string): string;
export function parseArgs(argv: readonly string[]): {
  mode: string;
  base: string;
  baseLabel: string;
  headLabel: string;
  scenarios: string | undefined;
  flows: string | undefined;
  withCoverage: boolean;
  noHtml: boolean;
};
export function loadBaseScenarioIds(baseDir: string): string[];
export function formatDisplayLabels(input?: {
  mode?: string;
  baseRef?: string;
  headSha?: string;
  branchName?: string;
  baseLabelArg?: string;
  headLabelArg?: string;
}): DisplayLabelsResult;
export function computeVisualExitCode(input: ComputeVisualExitCodeInput): number;
export function shouldInstallBaseDependencies(baseDir: string, headDir: string): boolean;
export function acquireRunLock(rootDir: string, lockDir?: string): () => void;
export function resolveBaseCommit(requested?: string, cwd?: string): BaseCommitResult;
export function collectBaseStatus(baseExitCode: number, resultsJsonPath?: string): BaseStatusResult;
export function validateVisualWorkersEnv(raw?: string): void;
export function extractPreflightRegistry(flowsDir?: string): PreflightRegistry;
export function validateFiltersPreflight(
  scenariosRaw?: string,
  flowsRaw?: string,
  flowsDir?: string,
): void;
