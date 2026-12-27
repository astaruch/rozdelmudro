export function safeScenarioId(id: unknown): string;
export function safeSourcePath(pathStr: unknown): string;
export function safeTextLabel(raw: unknown, maxLen?: number): string;
export function safeFiniteNumber(value: unknown, fallback?: number): number;
export function detectHasCoverageChange(manifest: unknown): boolean;
export function buildVisualSummaryMarkdown(
  manifest: Record<string, unknown> | null | undefined,
  opts?: {
    diffExit?: string | number;
    prHeadSha?: string;
  },
): string;
