export interface VisualCoverageMetric {
  covered: number;
  total: number;
  pct: number;
}

export interface VisualCoverageAreaRow {
  area: string;
  files: number;
  lines: VisualCoverageMetric;
  functions: VisualCoverageMetric;
  branches: VisualCoverageMetric;
  uncoveredBranches: number;
}

export type ComponentKind = 'feature' | 'ui' | 'shim';
export type FileKind = 'feature' | 'ui' | 'sync' | 'app' | 'helper' | 'shim';
export type ComponentVisualStatus =
  | 'primary'
  | 'visible-only'
  | 'transit-only'
  | 'uncovered'
  | 'test-compat-shim'
  | 'js-only';

export interface MetricPair {
  covered: number;
  total: number;
}

export interface SlimExecutedMetrics {
  lines: MetricPair;
  functions: MetricPair;
  branches: MetricPair;
}

export interface CoverageDeltaAreaRow {
  area: string;
  filesBefore: number | null;
  filesAfter: number;
  linesBefore: MetricPair | null;
  linesAfter: MetricPair;
  functionsBefore: MetricPair | null;
  functionsAfter: MetricPair;
  branchesBefore: MetricPair | null;
  branchesAfter: MetricPair;
  uncoveredBranchesBefore: number | null;
  uncoveredBranchesAfter: number;
}

export interface CoverageDeltaFileRow {
  file: string;
  kind: FileKind;
  isNewFile: boolean;
  isRemovedFile: boolean;
  changed: boolean;
  prevStatus: string | null;
  status: string;
  before: SlimExecutedMetrics | null;
  after: SlimExecutedMetrics | null;
}

export interface CoverageDeltaPayload {
  schemaVersion: number;
  status: 'ok' | 'partial' | 'unavailable';
  reason: string;
  identicalBundle: boolean;
  baseSha: string;
  headSha: string;
  baseScenarioCount: number;
  headScenarioCount: number;
  baseSelfCheckWarnings: number;
  removedScenarioIds: string[];
  headline: {
    before: Record<string, number> | null;
    after: Record<string, number> | null;
  };
  areas: CoverageDeltaAreaRow[];
  files: CoverageDeltaFileRow[];
  summaryCounts: {
    changedFiles: number;
    addedFiles: number;
    removedFiles: number;
    hasCoverageChange: boolean;
  };
}

export function buildComponentExportMap(rootDir?: string): {
  componentFiles: string[];
  nameToFile: Map<string, string>;
};

export function getComponentKind(relPath: string): ComponentKind;
export function getFileKind(relPath: string): FileKind;
export function computeCoverageDelta(
  baseSummary: Record<string, unknown> | null | undefined,
  headSummary: Record<string, unknown> | null | undefined,
  opts?: {
    baseSha?: string;
    headSha?: string;
    identicalBundle?: boolean;
    filtered?: boolean;
    filterReason?: string;
    reason?: string;
    removedScenarioIds?: readonly string[];
  },
): CoverageDeltaPayload;

export function mapVisibleNamesToFiles(
  visibleNames: readonly string[],
  nameToFile: ReadonlyMap<string, string>,
): Set<string>;

export function classifyComponentStatus(
  kind: ComponentKind,
  primaryInCount: number,
  visibleInCount: number,
  executedFunctionsCovered: number,
): ComponentVisualStatus;

export function buildAreaSummary(
  fileEntries: ReadonlyArray<
    readonly [
      string,
      {
        lines: { covered: number; total: number };
        functions: { covered: number; total: number };
        branches: { covered: number; total: number };
      },
    ]
  >,
): VisualCoverageAreaRow[];

export function chunkHasInScopeSource(
  sourceMap: { sources?: readonly string[]; sourceRoot?: string } | null | undefined,
  mapDir: string,
  rootDir: string,
): boolean;

export function normalizeMappedFilePath(rawPath: string, rootDir: string): string | null;

export function convertChunkCoverage(input: {
  code: string;
  sourceMap?: unknown;
  ast: unknown;
  jsPath: string;
  functions: readonly V8FunctionCoverage[];
}): Promise<Record<string, Record<string, unknown>>>;

export interface V8FunctionCoverage {
  functionName: string;
  ranges: Array<{ startOffset: number; endOffset: number; count: number }>;
  isBlockCoverage: boolean;
}

export function sanitizeV8ScriptFunctions(
  functions: readonly V8FunctionCoverage[] | null | undefined,
  codeLength?: number,
): {
  blockFunctions: V8FunctionCoverage[];
  nonBlockFunctionOnly: V8FunctionCoverage[] | null;
  sanitizedNonBlockCount: number;
};

export function stripStatementsAndBranches<
  T extends { s?: Record<string, number>; b?: Record<string, number[]>; f?: Record<string, number> },
>(fileCov: T): T;
