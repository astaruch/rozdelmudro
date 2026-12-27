export const SCREENSHOT_CAPTURED_PATTERNS: readonly RegExp[];

export function hasDocsImpactNoneDirective(commitMessages?: string): boolean;

export function hasScreenshotsImpactNoneDirective(commitMessages?: string): boolean;

export function isDependencyOnlyPackageJsonDiff(
  basePkg: unknown,
  headPkg: unknown,
): boolean;

export function isUsesOnlyWorkflowDiff(diffText?: string): boolean;

export function selectComparisonRange(input?: {
  explicitRange?: string | null;
  branchRange?: string | null;
  hasWorkingTreeChanges?: boolean;
  headFallbackRange?: string | null;
}): string | null;

export function evaluateDocsSyncChanges(input?: {
  changedFiles?: string[];
  addedOrDeletedFiles?: string[];
  exemptBackendFiles?: string[];
  commitMessages?: string;
  bypassDocs?: boolean;
  bypassScreenshots?: boolean;
}): string[];
