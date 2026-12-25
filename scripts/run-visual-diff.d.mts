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

export function computeVisualExitCode(input: ComputeVisualExitCodeInput): number;
export function shouldInstallBaseDependencies(baseDir: string, headDir: string): boolean;
export function acquireRunLock(rootDir: string, lockDir?: string): () => void;
export function resolveBaseCommit(requested?: string, cwd?: string): BaseCommitResult;
export function collectBaseStatus(baseExitCode: number, resultsJsonPath?: string): BaseStatusResult;
