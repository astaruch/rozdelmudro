/**
 * src/sync/syncDiagnostics.ts
 *
 * Strictly zero-PII in-memory ring buffer recording recent boot/join/mutation stage outcomes
 * and durations so iOS WebKit / PWA stalls can be diagnosed directly from collapsible
 * technical-details panels without ever capturing UIDs, tripIds, emails, or free-text messages.
 */

export type SyncDiagnosticStage =
  | 'auth_ready'
  | 'account_status'
  | 'trips_read'
  | 'workspace_hydrate'
  | 'pin_rpc'
  | 'join_rpc'
  | 'display_name_seed'
  | 'display_name_lookup'
  | 'network_recover'
  | 'outbox_drain'
  | 'mutation_refresh'
  | 'boot_timeout';

export type SyncDiagnosticOutcome = 'ok' | 'timeout' | 'error' | 'cache' | 'pending';

export interface SyncStageRecord {
  stage: SyncDiagnosticStage;
  outcome: SyncDiagnosticOutcome;
  durationMs: number;
  errorCode?: string;
}

const MAX_STAGE_ENTRIES = 12;
const SAFE_ERROR_CODE_REGEX = /^[A-Z0-9_/-]{1,40}$/i;

const stageBuffer: SyncStageRecord[] = [];
const pendingStages = new Map<
  SyncDiagnosticStage,
  { count: number; earliestStartedAtMs: number }
>();

export function markSyncStagePending(stage: SyncDiagnosticStage): void {
  const existing = pendingStages.get(stage);
  if (existing) {
    existing.count += 1;
    return;
  }
  pendingStages.set(stage, { count: 1, earliestStartedAtMs: Date.now() });
}

/**
 * Decrements the pending ref-count for `stage` without appending a completed record
 * (used when routine fast cache-hit calls should not crowd out diagnostic history).
 */
export function clearSyncStagePending(stage: SyncDiagnosticStage): void {
  const existing = pendingStages.get(stage);
  if (!existing) {
    return;
  }
  if (existing.count <= 1) {
    pendingStages.delete(stage);
  } else {
    existing.count -= 1;
  }
}

export function sanitizeDiagnosticErrorCode(rawCode: unknown): string | undefined {
  if (typeof rawCode !== 'string') {
    return undefined;
  }
  const trimmed = rawCode.trim();
  if (!trimmed || !SAFE_ERROR_CODE_REGEX.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function extractSafeDiagnosticErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const code = (err as { code?: unknown }).code;
  return sanitizeDiagnosticErrorCode(code);
}

export function classifyDiagnosticOutcome(err: unknown): 'timeout' | 'error' {
  if (err && typeof err === 'object') {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && /timed?\s*out/i.test(msg)) {
      return 'timeout';
    }
  }
  return 'error';
}

export function recordSyncStage(
  stage: SyncDiagnosticStage,
  outcome: SyncDiagnosticOutcome,
  durationMs: number,
  rawErrorCode?: unknown,
): void {
  clearSyncStagePending(stage);
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0;
  const errorCode = sanitizeDiagnosticErrorCode(rawErrorCode);
  const entry: SyncStageRecord = {
    stage,
    outcome,
    durationMs: safeDuration,
    ...(errorCode ? { errorCode } : {}),
  };
  if (stageBuffer.length >= MAX_STAGE_ENTRIES) {
    stageBuffer.shift();
  }
  stageBuffer.push(entry);
}

export function getSyncStageDiagnostics(): SyncStageRecord[] {
  return stageBuffer.map((entry) => ({ ...entry }));
}

export function getSyncDiagnosticLines(): string[] {
  const completed = stageBuffer.map((entry) =>
    entry.errorCode
      ? `${entry.stage}:${entry.outcome}(${entry.durationMs}ms,${entry.errorCode})`
      : `${entry.stage}:${entry.outcome}(${entry.durationMs}ms)`,
  );
  const now = Date.now();
  const inFlight: string[] = [];
  for (const [stage, entry] of pendingStages.entries()) {
    const elapsed = Math.max(0, Math.round(now - entry.earliestStartedAtMs));
    inFlight.push(`${stage}:pending(${elapsed}ms)`);
  }
  return [...completed, ...inFlight];
}

export function formatSyncDiagnosticsSummary(): string {
  return getSyncDiagnosticLines().join(' · ');
}

export function clearSyncStageDiagnostics(): void {
  stageBuffer.length = 0;
  pendingStages.clear();
}
