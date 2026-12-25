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
export type ComponentVisualStatus =
  | 'primary'
  | 'visible-only'
  | 'transit-only'
  | 'uncovered'
  | 'test-compat-shim';

export function buildComponentExportMap(rootDir?: string): {
  componentFiles: string[];
  nameToFile: Map<string, string>;
};

export function getComponentKind(relPath: string): ComponentKind;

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
