/**
 * src/sync/outboxDrainer.ts
 *
 * Drains queued offline Outbox mutations for a trip through `TripRepository.commitOutboxMutationTransaction`:
 *  - `server.revision === mutation.baseRevision` -> removes Outbox item cleanly.
 *  - `server.revision !== mutation.baseRevision` -> marks Outbox item `'conflict'` with `serverConflictSnapshot`
 *    so the Side-by-Side Conflict Review Modal opens immediately.
 *  - Transient network/transaction exception -> safely restores item back to `'queued'` without data loss.
 */
import type { Expense, OutboxMutation } from '../domain/types';
import { normalizeBaseScope } from '../pwa/appUpdateManager';
import {
  areExpenseContentsEqual,
  claimOutboxMutationForSync,
  completeCommittedOutboxMutation,
  getOutboxMutationsForTrip,
  markOutboxConflictIfAttemptMatches,
  recoverStaleSyncingMutations,
  removeOutboxMutationIfAttemptMatches,
  requeueOutboxMutationIfAttemptMatches,
} from '../storage';
import { SyncEngineError, type SyncErrorCode, type TripRepository } from './types';

export interface EvictedOutboxOp {
  opId: string;
  code: SyncErrorCode;
  message: string;
}

export interface DrainOutboxReport {
  tripId: string;
  committedCount: number;
  conflictCount: number;
  committedExpenses: Expense[];
  conflicts: OutboxMutation[];
  errors: string[];
  evictedOps: EvictedOutboxOp[];
  processedOpIds: string[];
}

export interface OwnCommitRecord {
  tripId: string;
  expenseId: string;
  revision: number;
  updatedAtIso: string;
  expense: Expense;
  opId: string;
  recordedAtMs: number;
}

const MAX_OWN_COMMIT_KEYS = 250;
const MAX_OWN_COMMITS_PER_EXPENSE = 5;
const MAX_LOCAL_ENQUEUED_OP_IDS = 500;
const OWN_COMMIT_TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const inFlightTripDrains = new Map<string, Promise<DrainOutboxReport>>();
const activelyExecutingTripDrains = new Set<string>();
const ownCommitRegistry = new Map<string, OwnCommitRecord[]>();
const ownCommitListeners = new Set<(record: OwnCommitRecord) => void>();
const localTabEnqueuedOpIds = new Set<string>();
let localTabOpIdsHydrated = false;
let ownCommitsChannel: BroadcastChannel | null = null;

export function getLocalTabEnqueuedOpIdsStorageKey(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm_local_tab_op_ids_v1:${scope}`;
}

function getSafeSessionStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && globalThis.sessionStorage
      ? globalThis.sessionStorage
      : null;
  } catch {
    return null;
  }
}

function hydrateLocalTabEnqueuedOpIds(): void {
  if (localTabOpIdsHydrated) return;
  localTabOpIdsHydrated = true;
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(getLocalTabEnqueuedOpIdsStorageKey());
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0) {
        localTabEnqueuedOpIds.add(item);
      }
    }
    while (localTabEnqueuedOpIds.size > MAX_LOCAL_ENQUEUED_OP_IDS) {
      const oldest = localTabEnqueuedOpIds.values().next().value;
      if (oldest === undefined) break;
      localTabEnqueuedOpIds.delete(oldest);
    }
  } catch {
    // Ignore storage access / JSON errors in restricted environments
  }
}

function persistLocalTabEnqueuedOpIds(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(
      getLocalTabEnqueuedOpIdsStorageKey(),
      JSON.stringify([...localTabEnqueuedOpIds]),
    );
  } catch {
    // Ignore storage quota / access errors
  }
}

export function hasLocalTabEnqueuedOpId(opId: string): boolean {
  if (!opId) return false;
  hydrateLocalTabEnqueuedOpIds();
  return localTabEnqueuedOpIds.has(opId);
}

/**
 * Records an outbox `opId` enqueued by THIS tab (backed by per-tab `sessionStorage` so it
 * survives reloads within the same tab and is wiped by `wipeAllLocalData()`). Both broadcast
 * receipt AND local drain storage check this set so independent sibling-tab edits stay remote
 * in either direction.
 */
export function registerLocalTabEnqueuedOpId(opId: string): void {
  if (!opId) return;
  hydrateLocalTabEnqueuedOpIds();
  localTabEnqueuedOpIds.delete(opId);
  localTabEnqueuedOpIds.add(opId);
  while (localTabEnqueuedOpIds.size > MAX_LOCAL_ENQUEUED_OP_IDS) {
    const oldest = localTabEnqueuedOpIds.values().next().value;
    if (oldest === undefined) break;
    localTabEnqueuedOpIds.delete(oldest);
  }
  persistLocalTabEnqueuedOpIds();
}

function buildOwnCommitKey(tripId: string, expenseId: string): string {
  return `${tripId}:${expenseId}`;
}

export function getOwnCommitsChannelName(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm-own-commits:${scope}`;
}

function cloneOwnExpense(expense: Expense): Expense {
  return {
    ...expense,
    splitInputs: { ...expense.splitInputs },
    splitsBaseMinorUnits: { ...expense.splitsBaseMinorUnits },
  };
}

function storeOwnCommitRecord(record: OwnCommitRecord): void {
  const key = buildOwnCommitKey(record.tripId, record.expenseId);
  const existing = ownCommitRegistry.get(key) ?? [];
  const filtered = existing.filter(
    (entry) =>
      !(entry.revision === record.revision && entry.updatedAtIso === record.updatedAtIso),
  );
  filtered.push(record);
  if (filtered.length > MAX_OWN_COMMITS_PER_EXPENSE) {
    filtered.splice(0, filtered.length - MAX_OWN_COMMITS_PER_EXPENSE);
  }
  // Refresh LRU/FIFO insertion order
  ownCommitRegistry.delete(key);
  ownCommitRegistry.set(key, filtered);
  while (ownCommitRegistry.size > MAX_OWN_COMMIT_KEYS) {
    const oldestKey = ownCommitRegistry.keys().next().value;
    if (oldestKey === undefined) break;
    ownCommitRegistry.delete(oldestKey);
  }

  for (const listener of ownCommitListeners) {
    try {
      listener(record);
    } catch {
      // Ignore subscriber exceptions
    }
  }
}

function isValidBroadcastOwnCommitRecord(raw: unknown): raw is OwnCommitRecord {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<OwnCommitRecord>;
  return (
    typeof candidate.tripId === 'string' &&
    candidate.tripId.length > 0 &&
    typeof candidate.expenseId === 'string' &&
    candidate.expenseId.length > 0 &&
    typeof candidate.revision === 'number' &&
    Number.isInteger(candidate.revision) &&
    candidate.revision >= 1 &&
    typeof candidate.updatedAtIso === 'string' &&
    candidate.updatedAtIso.length > 0 &&
    typeof candidate.opId === 'string' &&
    candidate.opId.length > 0 &&
    Boolean(candidate.expense) &&
    typeof candidate.expense === 'object' &&
    candidate.expense?.id === candidate.expenseId &&
    candidate.expense?.tripId === candidate.tripId
  );
}

function ensureOwnCommitsChannel(): BroadcastChannel | null {
  if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
    return null;
  }
  if (ownCommitsChannel) {
    return ownCommitsChannel;
  }
  try {
    const channel = new globalThis.BroadcastChannel(getOwnCommitsChannelName());
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        senderTabId?: unknown;
        record?: unknown;
      } | null;
      if (data?.type !== 'own-commit') {
        return;
      }
      if (typeof data.senderTabId === 'string' && data.senderTabId === OWN_COMMIT_TAB_ID) {
        return;
      }
      if (!isValidBroadcastOwnCommitRecord(data.record)) {
        return;
      }
      // R-03: Only accept a cross-tab own-commit broadcast when THIS tab enqueued that exact opId
      // (i.e. a sibling tab drained our offline mutation). Independent edits made in another tab
      // stay remote so stale editors still show the remote-update banner / ConflictReviewModal and
      // Trigger 3 does not suppress refreshing this tab.
      if (!hasLocalTabEnqueuedOpId(data.record.opId)) {
        return;
      }
      storeOwnCommitRecord({
        tripId: data.record.tripId,
        expenseId: data.record.expenseId,
        revision: data.record.revision,
        updatedAtIso: data.record.updatedAtIso,
        expense: cloneOwnExpense(data.record.expense),
        opId: data.record.opId,
        recordedAtMs:
          typeof data.record.recordedAtMs === 'number' && Number.isFinite(data.record.recordedAtMs)
            ? data.record.recordedAtMs
            : Date.now(),
      });
    };
    ownCommitsChannel = channel;
    return channel;
  } catch {
    return null;
  }
}

export function recordOwnCommittedExpense(
  expense: Expense,
  opId: string,
  options?: { broadcast?: boolean; requireLocalEnqueued?: boolean },
): OwnCommitRecord {
  const record: OwnCommitRecord = {
    tripId: expense.tripId,
    expenseId: expense.id,
    revision: expense.revision,
    updatedAtIso: expense.updatedAtIso,
    expense: cloneOwnExpense(expense),
    opId,
    recordedAtMs: Date.now(),
  };
  // R2-1: When draining shared IndexedDB outbox items, only store in THIS tab's local own-commit
  // registry if THIS tab actually enqueued `opId` (still always broadcast so the originating tab
  // recognizes its drained mutation). Prevents reverse-direction silent overwrites.
  if (!options?.requireLocalEnqueued || hasLocalTabEnqueuedOpId(opId)) {
    storeOwnCommitRecord(record);
  }

  if (options?.broadcast !== false) {
    const channel = ensureOwnCommitsChannel();
    if (channel) {
      try {
        channel.postMessage({
          type: 'own-commit',
          senderTabId: OWN_COMMIT_TAB_ID,
          record,
        });
      } catch {
        // Ignore BroadcastChannel postMessage failures in restricted contexts
      }
    }
  }

  return record;
}

export function getLatestOwnCommittedRecord(
  tripId: string,
  expenseId: string,
): OwnCommitRecord | null {
  const entries = ownCommitRegistry.get(buildOwnCommitKey(tripId, expenseId));
  if (!entries || entries.length === 0) {
    return null;
  }
  let latest = entries[0]!;
  for (let i = 1; i < entries.length; i += 1) {
    const candidate = entries[i]!;
    if (
      candidate.revision > latest.revision ||
      (candidate.revision === latest.revision && candidate.recordedAtMs >= latest.recordedAtMs)
    ) {
      latest = candidate;
    }
  }
  return latest;
}

export function isOwnCommittedExpense(
  tripId: string,
  expenseId: string,
  revision: number,
  updatedAtIso: string,
): boolean {
  const entries = ownCommitRegistry.get(buildOwnCommitKey(tripId, expenseId));
  if (!entries || entries.length === 0) {
    return false;
  }
  return entries.some(
    (entry) => entry.revision === revision && entry.updatedAtIso === updatedAtIso,
  );
}

export function subscribeOwnCommits(listener: (record: OwnCommitRecord) => void): () => void {
  ensureOwnCommitsChannel();
  ownCommitListeners.add(listener);
  return () => {
    ownCommitListeners.delete(listener);
    if (ownCommitListeners.size === 0 && ownCommitsChannel) {
      try {
        ownCommitsChannel.close();
      } catch {
        // Ignore close errors
      }
      ownCommitsChannel = null;
    }
  };
}

export function clearOwnCommittedRecords(): void {
  ownCommitRegistry.clear();
  localTabEnqueuedOpIds.clear();
  localTabOpIdsHydrated = false;
  const storage = getSafeSessionStorage();
  if (storage) {
    try {
      storage.removeItem(getLocalTabEnqueuedOpIdsStorageKey());
    } catch {
      // Ignore storage errors
    }
  }
}

export function resetOwnCommitTrackingForTests(options?: { keepSessionStorage?: boolean }): void {
  ownCommitRegistry.clear();
  ownCommitListeners.clear();
  localTabEnqueuedOpIds.clear();
  localTabOpIdsHydrated = false;
  if (!options?.keepSessionStorage) {
    const storage = getSafeSessionStorage();
    if (storage) {
      try {
        storage.removeItem(getLocalTabEnqueuedOpIdsStorageKey());
      } catch {
        // Ignore storage errors
      }
    }
  }
  if (ownCommitsChannel) {
    try {
      ownCommitsChannel.close();
    } catch {
      // Ignore close errors
    }
    ownCommitsChannel = null;
  }
}

export function hasInFlightTripDrain(tripId: string): boolean {
  return activelyExecutingTripDrains.has(tripId);
}

export async function waitForInFlightTripDrain(tripId: string): Promise<boolean> {
  const existing = inFlightTripDrains.get(tripId);
  if (!existing) {
    return false;
  }
  await existing.catch(() => undefined);
  return true;
}

export async function safeGetOutboxMutationsForTrip(tripId: string): Promise<OutboxMutation[]> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
    return [];
  }
  return getOutboxMutationsForTrip(tripId);
}

async function executeDrainTripOutbox(
  tripId: string,
  repo: TripRepository,
): Promise<DrainOutboxReport> {
  activelyExecutingTripDrains.add(tripId);
  try {
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function') {
      await recoverStaleSyncingMutations(tripId).catch(() => 0);
    }

    const report: DrainOutboxReport = {
      tripId,
      committedCount: 0,
      conflictCount: 0,
      committedExpenses: [],
      conflicts: [],
      errors: [],
      evictedOps: [],
      processedOpIds: [],
    };

    const attemptedOpIds = new Set<string>();

    // Loop until no newly enqueued `'queued'` mutations remain for this trip (unless a
    // trip-level/network error aborts the pass).
    while (true) {
      const allMutations = await safeGetOutboxMutationsForTrip(tripId);
      const queued = allMutations.filter(
        (m) => m.status === 'queued' && !attemptedOpIds.has(m.opId),
      );
      if (queued.length === 0) {
        break;
      }

      let abortedOnTripError = false;
      for (const mutation of queued) {
        attemptedOpIds.add(mutation.opId);
        // Never commit a queued edit authored by another UID under the active user's identity
        // (e.g., if both partners belong to the same trip and a partial wipe or revoked session
        // left Partner A's queued edit on disk when Partner B signs in).
        const preClaimActiveUid = repo.getCurrentUid();
        if (preClaimActiveUid && mutation.authorUid && mutation.authorUid !== preClaimActiveUid) {
          report.errors.push('Skipped outbox mutation authored by a different account.');
          continue;
        }
        // Atomically claim the latest IndexedDB snapshot; skip cleanly if concurrently cancelled
        const syncingRecord = await claimOutboxMutationForSync(mutation.opId);
        if (!syncingRecord) {
          continue;
        }
        const attemptToken = syncingRecord.syncingAttemptToken ?? '';
        const postClaimActiveUid = repo.getCurrentUid();
        if (
          postClaimActiveUid &&
          syncingRecord.authorUid &&
          syncingRecord.authorUid !== postClaimActiveUid
        ) {
          try {
            await requeueOutboxMutationIfAttemptMatches(
              syncingRecord.opId,
              attemptToken,
              'Skipped outbox mutation authored by a different account.',
            );
          } catch {
            // Ignore recovery errors if DB was concurrently wiped
          }
          report.errors.push('Skipped outbox mutation authored by a different account.');
          continue;
        }
        try {
          const outcome = await repo.commitOutboxMutationTransaction(syncingRecord);
          if (outcome.status === 'committed') {
            // If an idempotent `create` retry returned an older rev-1 server snapshot while a
            // newer local edit had already coalesced into the create, rebase & re-drain as update.
            const needsCreateRebase =
              syncingRecord.opType === 'create' &&
              !areExpenseContentsEqual(outcome.expense, syncingRecord.proposedExpense);
            const completion = await completeCommittedOutboxMutation(
              syncingRecord.opId,
              attemptToken,
              outcome.expense,
              { forceRebaseIfAttemptMatches: needsCreateRebase },
            );
            recordOwnCommittedExpense(outcome.expense, syncingRecord.opId, {
              requireLocalEnqueued: true,
            });
            report.committedCount += 1;
            report.committedExpenses.push(outcome.expense);
            if (completion === 'rebased') {
              // A newer edit coalesced into the same opId (or differed from rev-1 server snapshot);
              // re-allow this opId in the drain loop so the rebased edit drains immediately.
              attemptedOpIds.delete(syncingRecord.opId);
            } else {
              report.processedOpIds.push(syncingRecord.opId);
            }
          } else {
            const conflicted = await markOutboxConflictIfAttemptMatches(
              syncingRecord.opId,
              attemptToken,
              outcome.serverExpense,
            );
            if (conflicted) {
              report.conflictCount += 1;
              report.conflicts.push(conflicted);
              report.processedOpIds.push(syncingRecord.opId);
            } else {
              attemptedOpIds.delete(syncingRecord.opId);
            }
          }
        } catch (err: unknown) {
          const errorMessage = err instanceof Error ? err.message : 'Outbox transaction failed';
          const errCode = (err as { code?: string })?.code;
          const isPermissionDeniedError =
            (err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED') ||
            errCode === 'PERMISSION_DENIED' ||
            errCode === 'permission-denied' ||
            (typeof errCode === 'string' && errCode.endsWith('/permission-denied'));
          const isValidationEvictableError =
            err instanceof SyncEngineError &&
            (err.code === 'VALIDATION_ERROR' || err.code === 'INVALID_INPUT');
          const activeUid = repo.getCurrentUid();
          // Never delete queued edits on PERMISSION_DENIED when the session is missing or switched
          // away from the mutation's original author UID (e.g., revoked Firebase session).
          const isDifferentAuthorPermissionDenied =
            isPermissionDeniedError &&
            Boolean(activeUid && syncingRecord.authorUid && activeUid !== syncingRecord.authorUid);
          const isAuthorMismatchPermissionDenied =
            isPermissionDeniedError && (!activeUid || isDifferentAuthorPermissionDenied);
          const isTerminalEvictableError =
            isValidationEvictableError ||
            (isPermissionDeniedError && !isAuthorMismatchPermissionDenied);

          let attemptMatched = true;
          let evictedThisAttempt = false;
          try {
            if (isTerminalEvictableError) {
              // Evict terminal unauthorized/invalid mutations only if this attempt still owns the record
              attemptMatched = await removeOutboxMutationIfAttemptMatches(
                syncingRecord.opId,
                attemptToken,
              );
              evictedThisAttempt = attemptMatched;
            } else {
              // Safely restore transient network/transaction or session-mismatch failures back to 'queued'
              attemptMatched = await requeueOutboxMutationIfAttemptMatches(
                syncingRecord.opId,
                attemptToken,
                errorMessage,
              );
            }
          } catch {
            // Ignore recovery errors if DB was concurrently wiped
          }
          report.errors.push(errorMessage);
          if (evictedThisAttempt) {
            const evictedCode: SyncErrorCode =
              err instanceof SyncEngineError
                ? err.code
                : isPermissionDeniedError
                  ? 'PERMISSION_DENIED'
                  : 'VALIDATION_ERROR';
            report.evictedOps.push({
              opId: syncingRecord.opId,
              code: evictedCode,
              message: errorMessage,
            });
          }
          if (attemptMatched) {
            report.processedOpIds.push(syncingRecord.opId);
          } else {
            attemptedOpIds.delete(syncingRecord.opId);
          }

          const isItemScopedError =
            isTerminalEvictableError ||
            isDifferentAuthorPermissionDenied ||
            (err instanceof SyncEngineError && err.code === 'NOT_FOUND');

          if (isItemScopedError) {
            continue;
          }
          abortedOnTripError = true;
          break;
        }
      }

      if (abortedOnTripError) {
        break;
      }
    }

    return report;
  } finally {
    activelyExecutingTripDrains.delete(tripId);
  }
}

async function executeWithCrossTabLock(
  tripId: string,
  fn: () => Promise<DrainOutboxReport>,
): Promise<DrainOutboxReport> {
  const webLocks =
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;

  if (!webLocks) {
    return fn();
  }

  return webLocks.request(`rm-outbox-${tripId}`, () => fn());
}

/**
 * Atomically drains all `'queued'` Outbox mutations for `tripId` in FIFO order,
 * serialized both within the current tab and across open tabs via Web Locks (`navigator.locks`)
 * so overlapping online events, multi-tab sessions, and manual clicks never race.
 *
 * When `options.expectedOpId` is passed and an in-flight drain is already running, checks after
 * that drain settles whether `expectedOpId` was missed and triggers a single follow-up drain.
 */
export function drainTripOutbox(
  tripId: string,
  repo: TripRepository,
  options?: { expectedOpId?: string },
): Promise<DrainOutboxReport> {
  const existing = inFlightTripDrains.get(tripId);
  if (existing) {
    const expectedOpId = options?.expectedOpId;
    if (!expectedOpId) {
      return existing;
    }
    return existing.then(async (prevReport) => {
      // Check IndexedDB first before trusting `processedOpIds`: a coalesced/rebased edit may
      // still be `'queued'` under the same `opId` after an earlier in-flight attempt settled.
      const remaining = await safeGetOutboxMutationsForTrip(tripId).catch(() => []);
      const stillQueued = remaining.some(
        (m) => m.opId === expectedOpId && m.status === 'queued',
      );
      if (!stillQueued) {
        return prevReport;
      }
      if (prevReport.errors.length > 0 && prevReport.processedOpIds.includes(expectedOpId)) {
        return prevReport;
      }
      return drainTripOutbox(tripId, repo);
    });
  }

  const runPromise = executeWithCrossTabLock(tripId, () =>
    executeDrainTripOutbox(tripId, repo),
  ).finally(() => {
    inFlightTripDrains.delete(tripId);
  });
  inFlightTripDrains.set(tripId, runPromise);
  return runPromise;
}
