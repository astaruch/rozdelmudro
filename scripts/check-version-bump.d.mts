export function evaluateVersionBump(input?: {
  changedFiles?: string[];
  basePkg?: Record<string, unknown> | null;
  headPkg?: Record<string, unknown> | null;
  baseLock?: Record<string, unknown> | null;
  headLock?: Record<string, unknown> | null;
  mainTipPkg?: Record<string, unknown> | null;
  mainTipLabel?: string;
  commitMessages?: string;
  bypassVersionGuard?: boolean;
}): {
  errors: string[];
  shippedFiles: string[];
  nonShippedFiles: string[];
  waivedBy: string | null;
};
