export const SHIPPED_PATH_PATTERNS: readonly RegExp[];
export const NON_SHIPPED_SRC_PATTERNS: readonly RegExp[];
export const BUILD_TOOLCHAIN_DEV_DEPS: ReadonlySet<string>;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  raw: string;
}

export type SemverBumpLevel = 'patch' | 'minor' | 'major';

export function normalizeRepoPath(filePath?: string): string;
export function parseSemver(rawVersion: unknown): ParsedSemver | null;
export function compareSemver(a: string | ParsedSemver, b: string | ParsedSemver): -1 | 0 | 1;
export function bumpSemver(baseVersion: string, level: SemverBumpLevel): string;
export function isDirectShippedPath(filePath: string): boolean;
export function hasShippedPackageJsonChange(
  basePkg: Record<string, unknown> | null,
  headPkg: Record<string, unknown> | null,
): boolean;
export function hasShippedPackageLockChange(
  baseLock: Record<string, unknown> | null,
  headLock: Record<string, unknown> | null,
): boolean;
export function classifyShippedChanges(input?: {
  changedFiles?: string[];
  basePkg?: Record<string, unknown> | null;
  headPkg?: Record<string, unknown> | null;
  baseLock?: Record<string, unknown> | null;
  headLock?: Record<string, unknown> | null;
}): { shippedFiles: string[]; nonShippedFiles: string[] };
export function hasVersionImpactNoneDirective(commitMessages?: string): boolean;
export function hasVersionImpactBumpOnlyDirective(commitMessages?: string): boolean;
export function findMalformedVersionImpactLines(commitMessages?: string): string[];
export function tryGitRaw(rootDir: string, args: string[]): string | null;
export function tryGit(rootDir: string, args: string[]): string | null;
export function splitLines(raw: string | null): string[];
export function splitNul(raw: string | null): string[];
export function readJsonFromGit(
  rootDir: string,
  ref: string | null,
  relPath: string,
): Record<string, unknown> | null;
export function readJsonFromDisk(
  rootDir: string,
  relPath: string,
): Record<string, unknown> | null;
export function resolveVersionComparisonContext(
  rootDir: string,
  options?: { explicitBaseRef?: string },
): {
  baseRef: string | null;
  range: string | null;
  mainTipRef: string | null;
  isOnMain: boolean;
};
export function collectChangedFilesAgainstBase(rootDir: string, baseRef: string | null): string[];
