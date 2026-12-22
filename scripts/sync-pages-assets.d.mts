export const RETENTION_MANIFEST_FILENAME: string;
export const DEFAULT_MAX_RETAINED_DEPLOYS: number;
export const DEFAULT_MAX_RETAINED_DAYS: number;

export interface SyncPagesTargetOptions {
  sourceDir: string;
  targetDir: string;
  maxRetainedDeploys?: number;
  maxRetainedDays?: number;
  purgeOldAssets?: boolean;
  nowMs?: number;
}

export interface SyncPagesTargetResult {
  changed: boolean;
  deployCount: number;
  writtenFiles: string[];
  deletedNonAssetFiles: string[];
  retainedAssets: string[];
  prunedAssets: string[];
}

export function isRetainedAssetPath(posixRelPath: string): boolean;

export function syncPagesTarget(options: SyncPagesTargetOptions): SyncPagesTargetResult;

export function parseCliArgs(argv: string[]): {
  sourceDir: string;
  targetDir: string;
  maxRetainedDeploys: number;
  maxRetainedDays: number;
  purgeOldAssets: boolean;
};
