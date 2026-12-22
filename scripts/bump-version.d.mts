import type { SemverBumpLevel } from './version-bump-lib.mjs';

export type BumpCliMode = 'auto' | SemverBumpLevel;

export interface CommitRecord {
  sha: string;
  subject: string;
  body: string;
  files: string[];
}

export function parseBumpCliArgs(argv?: string[]): {
  mode: BumpCliMode;
  dryRun: boolean;
  force: boolean;
};

export function parseGitCommitRecords(rawLog?: string): CommitRecord[];

export function inferBumpLevelFromCommits(
  commits?: CommitRecord[],
  options?: {
    baseVersion?: string;
    overallShippedFiles?: string[];
  },
): SemverBumpLevel;

export function planVersionBump(input?: {
  mode?: BumpCliMode;
  force?: boolean;
  changedFiles?: string[];
  basePkg?: Record<string, unknown> | null;
  headPkg?: Record<string, unknown> | null;
  baseLock?: Record<string, unknown> | null;
  headLock?: Record<string, unknown> | null;
  mainTipPkg?: Record<string, unknown> | null;
  commits?: CommitRecord[];
}): {
  action: 'skip-no-shipped' | 'noop-already-bumped' | 'bump';
  baseVersion: string;
  currentVersion: string;
  nextVersion: string;
  level: SemverBumpLevel | null;
  preservedHigherManualVersion: boolean;
  shippedFiles: string[];
  nonShippedFiles: string[];
};

export function applyVersionBumpToManifests(
  rootDir: string,
  nextVersion: string,
): {
  changed: boolean;
  updatedFiles: string[];
};
