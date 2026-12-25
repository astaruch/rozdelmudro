export interface VisualSummaryCounts {
  changed?: number;
  newNoBaseline?: number;
  failed?: number;
}

export interface ComputeVisualExitCodeInput {
  mode: string;
  summary: VisualSummaryCounts | null;
  generatorExit: number;
  playwrightExit: number;
}

export function computeVisualExitCode(input: ComputeVisualExitCodeInput): number;
export function shouldInstallBaseDependencies(baseDir: string, headDir: string): boolean;
