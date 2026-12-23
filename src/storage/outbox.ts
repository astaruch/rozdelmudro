/**
 * src/storage/outbox.ts
 *
 * Revision-aware IndexedDB Offline Outbox engine for RozdelMúdro v3.
 * Preserves `baseRevision` and `baseSnapshot` across multiple offline edits to the
 * same expense, cancels never-synced `create` + `soft-delete` pairs, overlays local
 * queued mutations onto server state, and drives the Conflict Review state machine.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Expense, OutboxMutation } from '../domain/types';

export const OUTBOX_DB_NAME = 'rozdelmudro_outbox';
export const STALE_OUTBOX_SYNCING_MS = 30_000;
const OUTBOX_SYNCING_RACE_MARKER = 'sync transaction is in flight';

export function isOutboxSyncingRaceError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if ((err as { code?: unknown }).code === 'OUTBOX_SYNCING') {
    return true;
  }
  return (
    err instanceof Error &&
    err.message.toLowerCase().includes(OUTBOX_SYNCING_RACE_MARKER)
  );
}
const OUTBOX_DB_VERSION = 1;
const MUTATIONS_STORE = 'mutations';

interface OutboxDbSchema extends DBSchema {
  mutations: {
    key: string;
    value: OutboxMutation;
    indexes: {
      'by-trip': string;
    };
  };
}

export interface EnqueueOutboxMutationInput {
  opId?: string;
  tripId: string;
  expenseId: string;
  authorUid?: string;
  opType: OutboxMutation['opType'];
  baseRevision: number;
  baseSnapshot: Expense | null;
  proposedExpense: Expense;
  queuedAtIso?: string;
}

export interface EnqueueOutboxMutationOptions {
  /**
   * When true, never treat an existing `'syncing'` entry as crashed/stale during enqueue.
   * Callers with an active in-tab drain (`hasInFlightTripDrain(tripId)`) pass `true` so
   * slow network transactions past `STALE_OUTBOX_SYNCING_MS` are not overwritten in place.
   */
  skipStaleSyncingRecovery?: boolean;
}

export type ConflictResolutionChoice = 'keep-mine' | 'keep-server' | 'merge';

let outboxDbPromise: Promise<IDBPDatabase<OutboxDbSchema>> | null = null;
let attemptTokenCounter = 0;

function generateAttemptToken(): string {
  attemptTokenCounter += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `att_${attemptTokenCounter}_${crypto.randomUUID()}`;
  }
  return `att_${attemptTokenCounter}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function generateOpId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `op_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `op_${hex}`;
}

function cloneExpense(expense: Expense): Expense {
  return {
    ...expense,
    splitInputs: { ...expense.splitInputs },
    splitsBaseMinorUnits: { ...expense.splitsBaseMinorUnits },
  };
}

function sortMutationsFifo(mutations: OutboxMutation[]): OutboxMutation[] {
  return mutations.slice().sort((a, b) => {
    if (a.queuedAtIso !== b.queuedAtIso) {
      return a.queuedAtIso.localeCompare(b.queuedAtIso);
    }
    return a.opId.localeCompare(b.opId);
  });
}

function getOutboxDb(): Promise<IDBPDatabase<OutboxDbSchema>> {
  if (!outboxDbPromise) {
    let openedInstance: IDBPDatabase<OutboxDbSchema> | null = null;
    outboxDbPromise = openDB<OutboxDbSchema>(OUTBOX_DB_NAME, OUTBOX_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(MUTATIONS_STORE)) {
          const store = db.createObjectStore(MUTATIONS_STORE, { keyPath: 'opId' });
          store.createIndex('by-trip', 'tripId', { unique: false });
        }
      },
      blocking() {
        openedInstance?.close();
        outboxDbPromise = null;
      },
      terminated() {
        outboxDbPromise = null;
      },
    }).then(
      (db) => {
        openedInstance = db;
        return db;
      },
      (err: unknown) => {
        outboxDbPromise = null;
        throw err;
      },
    );
  }
  return outboxDbPromise;
}

/**
 * Enqueues or coalesces an offline expense mutation inside an atomic IndexedDB transaction.
 *
 * Key invariants:
 *  - `create` followed by `soft-delete` before first sync cancels out and returns `null`.
 *  - Multiple offline edits to the same `(tripId, expenseId)` coalesce into a single mutation,
 *    preserving the original `baseRevision`, `baseSnapshot`, and `opId`, and normalizing
 *    `proposedExpense.revision` to `baseRevision + 1`.
 */
export async function enqueueOutboxMutation(
  input: EnqueueOutboxMutationInput,
  options?: EnqueueOutboxMutationOptions,
): Promise<OutboxMutation | null> {
  if (!input.tripId || !input.expenseId) {
    throw new Error('Outbox mutation requires non-empty tripId and expenseId');
  }

  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existingForTrip = await tx.store.index('by-trip').getAll(input.tripId);

  const matchingAll = sortMutationsFifo(
    existingForTrip.filter((m) => m.expenseId === input.expenseId),
  );

  const unresolvedConflict = matchingAll.find((m) => m.status === 'conflict');
  if (unresolvedConflict) {
    await tx.done;
    throw new Error(
      `Cannot enqueue mutation for expense "${input.expenseId}" while an unresolved conflict exists; call resolveOutboxConflict first.`,
    );
  }

  const nowMs = Date.now();
  const inFlightSyncing = matchingAll.find((m) => m.status === 'syncing');
  if (inFlightSyncing) {
    const isStaleSyncing =
      !options?.skipStaleSyncingRecovery &&
      (typeof inFlightSyncing.syncingSinceMs !== 'number' ||
        nowMs - inFlightSyncing.syncingSinceMs >= STALE_OUTBOX_SYNCING_MS);
    if (!isStaleSyncing) {
      await tx.done;
      const syncingErr = new Error(
        `Cannot enqueue mutation for expense "${input.expenseId}" while a sync transaction is in flight.`,
      ) as Error & { code?: string };
      syncingErr.code = 'OUTBOX_SYNCING';
      throw syncingErr;
    }
    // Recover crashed/reloaded stale 'syncing' entry back to 'queued' so offline edits never lock out
    const recovered: OutboxMutation = {
      ...inFlightSyncing,
      status: 'queued',
    };
    delete recovered.syncingSinceMs;
    delete recovered.syncingAttemptToken;
    await tx.store.put(recovered);
    inFlightSyncing.status = 'queued';
    delete inFlightSyncing.syncingSinceMs;
    delete inFlightSyncing.syncingAttemptToken;
  }

  const existing = matchingAll.find((m) => m.status === 'queued');

  if (existing) {
    // Offline create + offline soft-delete before first server sync -> cancel completely!
    if (existing.opType === 'create' && input.opType === 'soft-delete') {
      await tx.store.delete(existing.opId);
      await tx.done;
      return null;
    }

    // Offline create + subsequent offline edits -> stays 'create' at revision 1, baseRevision 0
    if (existing.opType === 'create') {
      const coalescedCreate: OutboxMutation = {
        ...existing,
        ...(input.authorUid ? { authorUid: input.authorUid } : {}),
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: {
          ...cloneExpense(input.proposedExpense),
          id: existing.expenseId,
          tripId: existing.tripId,
          isDeleted: false,
          revision: 1,
        },
      };
      await tx.store.put(coalescedCreate);
      await tx.done;
      return coalescedCreate;
    }

    // Existing server-backed mutation ('update' | 'soft-delete' | 'restore')
    let coalescedOpType: OutboxMutation['opType'];
    let nextIsDeleted: boolean;

    if (input.opType === 'soft-delete') {
      coalescedOpType = 'soft-delete';
      nextIsDeleted = true;
    } else if (input.opType === 'restore') {
      coalescedOpType = existing.baseSnapshot?.isDeleted ? 'restore' : 'update';
      nextIsDeleted = false;
    } else {
      coalescedOpType = existing.opType === 'restore' && existing.baseSnapshot?.isDeleted
        ? 'restore'
        : 'update';
      nextIsDeleted = false;
    }

    const coalescedUpdate: OutboxMutation = {
      ...existing,
      ...(input.authorUid ? { authorUid: input.authorUid } : {}),
      opType: coalescedOpType,
      // Strictly preserve original server baseRevision & baseSnapshot!
      baseRevision: existing.baseRevision,
      baseSnapshot: existing.baseSnapshot ? cloneExpense(existing.baseSnapshot) : null,
      proposedExpense: {
        ...cloneExpense(input.proposedExpense),
        id: existing.expenseId,
        tripId: existing.tripId,
        isDeleted: nextIsDeleted,
        revision: existing.baseRevision + 1,
      },
    };

    await tx.store.put(coalescedUpdate);
    await tx.done;
    return coalescedUpdate;
  }

  // Brand-new Outbox entry for this (tripId, expenseId)
  const isCreate = input.opType === 'create';
  if (!isCreate && (!Number.isSafeInteger(input.baseRevision) || input.baseRevision < 1)) {
    await tx.done;
    throw new Error('Non-create Outbox mutation requires integer baseRevision >= 1');
  }

  const effectiveBaseRevision = isCreate ? 0 : input.baseRevision;
  const effectiveIsDeleted =
    input.opType === 'soft-delete'
      ? true
      : input.opType === 'create' || input.opType === 'restore'
        ? false
        : input.proposedExpense.isDeleted;

  const created: OutboxMutation = {
    opId: input.opId ?? generateOpId(),
    tripId: input.tripId,
    expenseId: input.expenseId,
    ...(input.authorUid ? { authorUid: input.authorUid } : {}),
    opType: input.opType,
    baseRevision: effectiveBaseRevision,
    baseSnapshot: isCreate || !input.baseSnapshot ? null : cloneExpense(input.baseSnapshot),
    proposedExpense: {
      ...cloneExpense(input.proposedExpense),
      id: input.expenseId,
      tripId: input.tripId,
      isDeleted: effectiveIsDeleted,
      revision: effectiveBaseRevision + 1,
    },
    status: 'queued',
    retryCount: 0,
    queuedAtIso: input.queuedAtIso ?? new Date().toISOString(),
  };

  await tx.store.put(created);
  await tx.done;
  return created;
}

/**
 * Returns all Outbox mutations across every trip in deterministic FIFO order.
 * Used by global Sign-Out / Wipe guards and pre-drain discovery so unsent offline
 * mutations in non-active trips are never overlooked.
 */
export async function getAllOutboxMutations(
  options?: { throwOnError?: boolean },
): Promise<OutboxMutation[]> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
    return [];
  }
  try {
    const db = await getOutboxDb();
    const list = await db.getAll(MUTATIONS_STORE);
    return sortMutationsFifo(list);
  } catch (err: unknown) {
    if (options?.throwOnError) {
      throw err;
    }
    return [];
  }
}

/**
 * Clears all queued/conflict Outbox mutations (used when explicitly discarding
 * anonymous shared-PC browser data upon signing into a separate account).
 */
export async function clearAllOutboxMutations(): Promise<void> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
    return;
  }
  try {
    const db = await getOutboxDb();
    await db.clear(MUTATIONS_STORE);
  } catch {
    // Ignore clear errors in restricted environments
  }
}

/**
 * Returns all Outbox mutations for a given `tripId` in deterministic FIFO order.
 */
export async function getOutboxMutationsForTrip(tripId: string): Promise<OutboxMutation[]> {
  const db = await getOutboxDb();
  const list = await db.getAllFromIndex(MUTATIONS_STORE, 'by-trip', tripId);
  return sortMutationsFifo(list);
}

/**
 * Returns a single Outbox mutation by `opId`, or `null` if not found.
 */
export async function getOutboxMutation(opId: string): Promise<OutboxMutation | null> {
  const db = await getOutboxDb();
  const found = await db.get(MUTATIONS_STORE, opId);
  return found ?? null;
}

/**
 * Overlays active (`queued` / `syncing`) Outbox mutations onto the latest `serverExpenses`
 * snapshot so offline creates, edits, soft-deletes, and restores appear immediately in UI.
 * Unresolved `conflict` items leave the authoritative server version visible in the main
 * ledger until the user chooses Keep Mine / Keep Server / Edit & Merge.
 */
export function applyOutboxOverlay(
  serverExpenses: readonly Expense[],
  mutations: readonly OutboxMutation[],
): Expense[] {
  const byId = new Map<string, Expense>();
  for (const exp of serverExpenses) {
    byId.set(exp.id, cloneExpense(exp));
  }

  const ordered = sortMutationsFifo([...mutations]);
  for (const mutation of ordered) {
    if (mutation.status === 'conflict') {
      if (mutation.serverConflictSnapshot) {
        const currentServer = byId.get(mutation.expenseId);
        if (!currentServer || mutation.serverConflictSnapshot.revision > currentServer.revision) {
          byId.set(mutation.expenseId, cloneExpense(mutation.serverConflictSnapshot));
        }
      }
      continue;
    }

    byId.set(mutation.expenseId, cloneExpense(mutation.proposedExpense));
  }

  return Array.from(byId.values());
}

function normalizeExpenseDescriptionForCompare(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.replace(/\p{Cc}|\p{Cf}/gu, '').trim().slice(0, 160);
}

function areNumberMapsEqual(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

/**
 * Compares user-authored expense fields (ignoring server timestamps/revisions) so an idempotent
 * `create` retry after a lost response can detect whether a newer edit was coalesced locally.
 */
export function areExpenseContentsEqual(a: Expense, b: Expense): boolean {
  return (
    a.type === b.type &&
    normalizeExpenseDescriptionForCompare(a.description) ===
      normalizeExpenseDescriptionForCompare(b.description) &&
    a.payerMemberId === b.payerMemberId &&
    a.originalAmountMinor === b.originalAmountMinor &&
    a.originalCurrency === b.originalCurrency &&
    a.fxRateToBase === b.fxRateToBase &&
    a.fxRateSource === b.fxRateSource &&
    a.baseAmountMinor === b.baseAmountMinor &&
    a.splitMode === b.splitMode &&
    a.expenseDate === b.expenseDate &&
    Boolean(a.isDeleted) === Boolean(b.isDeleted) &&
    areNumberMapsEqual(a.splitInputs, b.splitInputs) &&
    areNumberMapsEqual(a.splitsBaseMinorUnits, b.splitsBaseMinorUnits)
  );
}

/**
 * Marks an Outbox mutation as `'syncing'` before starting a Firestore `runTransaction` attempt.
 */
export async function markOutboxSyncing(opId: string, nowMs = Date.now()): Promise<OutboxMutation> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing) {
    await tx.done;
    throw new Error(`Outbox mutation "${opId}" not found`);
  }

  const updated: OutboxMutation = {
    ...existing,
    status: 'syncing',
    syncingSinceMs: nowMs,
    syncingAttemptToken: generateAttemptToken(),
  };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

/**
 * Atomically claims a `'queued'` Outbox mutation for syncing and returns the latest record.
 * Returns `null` if the entry was concurrently cancelled, removed, or is no longer `'queued'`.
 */
export async function claimOutboxMutationForSync(
  opId: string,
  nowMs = Date.now(),
): Promise<OutboxMutation | null> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing || existing.status !== 'queued') {
    await tx.done;
    return null;
  }

  const updated: OutboxMutation = {
    ...existing,
    status: 'syncing',
    syncingSinceMs: nowMs,
    syncingAttemptToken: generateAttemptToken(),
  };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

/**
 * Recovers `'syncing'` Outbox entries stranded by a killed/reloaded mobile PWA tab back to `'queued'`.
 */
export async function recoverStaleSyncingMutations(
  tripId: string,
  staleAfterMs = STALE_OUTBOX_SYNCING_MS,
  nowMs = Date.now(),
): Promise<number> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existingForTrip = await tx.store.index('by-trip').getAll(tripId);
  let recoveredCount = 0;

  for (const item of existingForTrip) {
    if (item.status !== 'syncing') {
      continue;
    }
    const isStale =
      typeof item.syncingSinceMs !== 'number' || nowMs - item.syncingSinceMs >= staleAfterMs;
    if (!isStale) {
      continue;
    }
    const recovered: OutboxMutation = {
      ...item,
      status: 'queued',
    };
    delete recovered.syncingSinceMs;
    delete recovered.syncingAttemptToken;
    await tx.store.put(recovered);
    recoveredCount += 1;
  }

  await tx.done;
  return recoveredCount;
}

/**
 * Transitions an in-flight `'syncing'` (or `'queued'`) Outbox mutation back to `'queued'`
 * after a transient network or transaction error, incrementing `retryCount` and recording
 * `lastError` while preserving the original `baseRevision` and `baseSnapshot`.
 */
export async function requeueOutboxMutationAfterError(
  opId: string,
  errorMessage = 'Outbox transaction failed',
): Promise<OutboxMutation> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing) {
    await tx.done;
    throw new Error(`Outbox mutation "${opId}" not found`);
  }

  const requeued: OutboxMutation = {
    ...existing,
    status: 'queued',
    retryCount: existing.retryCount + 1,
    lastError: errorMessage,
  };
  delete requeued.syncingSinceMs;
  delete requeued.syncingAttemptToken;
  await tx.store.put(requeued);
  await tx.done;
  return requeued;
}

/**
 * Transitions an in-flight `'syncing'` mutation back to `'queued'` after an error
 * ONLY if the stored record still matches `expectedAttemptToken`.
 * Returns `false` when the record was overwritten or removed while the attempt was in flight.
 */
export async function requeueOutboxMutationIfAttemptMatches(
  opId: string,
  expectedAttemptToken: string,
  errorMessage = 'Outbox transaction failed',
): Promise<boolean> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (
    !existing ||
    existing.status !== 'syncing' ||
    existing.syncingAttemptToken !== expectedAttemptToken
  ) {
    await tx.done;
    return false;
  }

  const requeued: OutboxMutation = {
    ...existing,
    status: 'queued',
    retryCount: existing.retryCount + 1,
    lastError: errorMessage,
  };
  delete requeued.syncingSinceMs;
  delete requeued.syncingAttemptToken;
  await tx.store.put(requeued);
  await tx.done;
  return true;
}

/**
 * Transitions an Outbox mutation to `'conflict'` when `server.revision !== baseRevision`,
 * storing `serverConflictSnapshot` so the Side-by-Side Conflict Review Modal can display both.
 */
export async function markOutboxConflict(
  opId: string,
  serverExpense: Expense,
  errorMessage = 'Server revision diverged from offline baseRevision',
): Promise<OutboxMutation> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing) {
    await tx.done;
    throw new Error(`Outbox mutation "${opId}" not found`);
  }

  const conflicted: OutboxMutation = {
    ...existing,
    status: 'conflict',
    serverConflictSnapshot: cloneExpense(serverExpense),
    retryCount: existing.retryCount + 1,
    lastError: errorMessage,
  };
  delete conflicted.syncingSinceMs;
  delete conflicted.syncingAttemptToken;

  await tx.store.put(conflicted);
  await tx.done;
  return conflicted;
}

/**
 * Transitions an in-flight `'syncing'` mutation to `'conflict'` ONLY if the stored record
 * still matches `expectedAttemptToken`. Returns `null` when a newer edit replaced the record.
 */
export async function markOutboxConflictIfAttemptMatches(
  opId: string,
  expectedAttemptToken: string,
  serverExpense: Expense,
  errorMessage = 'Server revision diverged from offline baseRevision',
): Promise<OutboxMutation | null> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (
    !existing ||
    existing.status !== 'syncing' ||
    existing.syncingAttemptToken !== expectedAttemptToken
  ) {
    await tx.done;
    return null;
  }

  const conflicted: OutboxMutation = {
    ...existing,
    status: 'conflict',
    serverConflictSnapshot: cloneExpense(serverExpense),
    retryCount: existing.retryCount + 1,
    lastError: errorMessage,
  };
  delete conflicted.syncingSinceMs;
  delete conflicted.syncingAttemptToken;

  await tx.store.put(conflicted);
  await tx.done;
  return conflicted;
}

/**
 * Atomically completes a committed Outbox mutation guarded by `expectedAttemptToken`.
 *  - If the stored record still matches this attempt -> deletes it (`'removed'`).
 *  - If the record was overwritten with a newer `'queued'` edit while the transaction was in flight ->
 *    rebases the newer edit onto `committedExpense` (`opType`, `baseRevision`, `baseSnapshot`, `status: 'queued'`)
 *    so the newer edit is preserved and immediately re-drainable (`'rebased'`).
 *  - If the record is missing -> `'missing'`; if in another state (`'conflict'` or another attempt) -> `'preserved'`.
 */
export async function completeCommittedOutboxMutation(
  opId: string,
  expectedAttemptToken: string,
  committedExpense: Expense,
  options?: { forceRebaseIfAttemptMatches?: boolean },
): Promise<'removed' | 'rebased' | 'preserved' | 'missing'> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing) {
    await tx.done;
    return 'missing';
  }

  const buildRebased = (record: OutboxMutation): OutboxMutation => {
    const rebasedOpType: OutboxMutation['opType'] = record.proposedExpense.isDeleted
      ? 'soft-delete'
      : committedExpense.isDeleted && !record.proposedExpense.isDeleted
        ? 'restore'
        : 'update';
    return {
      opId: record.opId,
      tripId: record.tripId,
      expenseId: record.expenseId,
      ...(record.authorUid ? { authorUid: record.authorUid } : {}),
      opType: rebasedOpType,
      baseRevision: committedExpense.revision,
      baseSnapshot: cloneExpense(committedExpense),
      proposedExpense: {
        ...cloneExpense(record.proposedExpense),
        id: record.expenseId,
        tripId: record.tripId,
        createdByMemberId: committedExpense.createdByMemberId,
        createdByUid: committedExpense.createdByUid,
        createdAtIso: committedExpense.createdAtIso,
        revision: committedExpense.revision + 1,
      },
      status: 'queued',
      retryCount: 0,
      queuedAtIso: record.queuedAtIso,
    };
  };

  if (existing.status === 'syncing' && existing.syncingAttemptToken === expectedAttemptToken) {
    if (options?.forceRebaseIfAttemptMatches && committedExpense.revision > existing.baseRevision) {
      await tx.store.put(buildRebased(existing));
      await tx.done;
      return 'rebased';
    }
    await tx.store.delete(opId);
    await tx.done;
    return 'removed';
  }

  if (existing.status === 'queued') {
    // Only advance baseRevision upward so an out-of-order lower-revision commit never downgrades it
    if (committedExpense.revision > existing.baseRevision) {
      await tx.store.put(buildRebased(existing));
    }
    await tx.done;
    return 'rebased';
  }

  await tx.done;
  return 'preserved';
}

/**
 * Resolves a conflicted Outbox mutation per the user's choice in the Conflict Review Modal:
 *  - `'keep-server'`: discards local mutation from Outbox and returns `null`.
 *  - `'keep-mine'`: re-bases `proposedExpense` onto `serverConflictSnapshot.revision` (`status: 'queued'`).
 *  - `'merge'`: re-bases caller-supplied `mergedExpense` onto `serverConflictSnapshot.revision` (`status: 'queued'`).
 */
export async function resolveOutboxConflict(
  opId: string,
  resolution: ConflictResolutionChoice,
  mergedExpense?: Expense,
  options?: { actorUid?: string; actorMemberId?: string },
): Promise<OutboxMutation | null> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (!existing) {
    await tx.done;
    throw new Error(`Outbox mutation "${opId}" not found`);
  }

  if (resolution === 'keep-server') {
    await tx.store.delete(opId);
    await tx.done;
    return null;
  }

  const serverSnap = existing.serverConflictSnapshot;
  if (!serverSnap) {
    await tx.done;
    throw new Error(`Outbox mutation "${opId}" has no serverConflictSnapshot to rebase onto`);
  }

  if (resolution === 'merge' && !mergedExpense) {
    await tx.done;
    throw new Error('Conflict resolution "merge" requires a mergedExpense payload');
  }

  const chosenExpense =
    resolution === 'merge' && mergedExpense ? mergedExpense : existing.proposedExpense;

  const rebasedOpType: OutboxMutation['opType'] = chosenExpense.isDeleted
    ? 'soft-delete'
    : serverSnap.isDeleted && !chosenExpense.isDeleted
      ? 'restore'
      : 'update';

  const trimmedActorUid = options?.actorUid?.trim();
  const effectiveAuthorUid = trimmedActorUid || existing.authorUid;
  const rebased: OutboxMutation = {
    opId: existing.opId,
    tripId: existing.tripId,
    expenseId: existing.expenseId,
    ...(effectiveAuthorUid ? { authorUid: effectiveAuthorUid } : {}),
    opType: rebasedOpType,
    baseRevision: serverSnap.revision,
    baseSnapshot: cloneExpense(serverSnap),
    proposedExpense: {
      ...cloneExpense(chosenExpense),
      id: existing.expenseId,
      tripId: existing.tripId,
      createdByMemberId: serverSnap.createdByMemberId,
      createdByUid: serverSnap.createdByUid,
      createdAtIso: serverSnap.createdAtIso,
      ...(trimmedActorUid ? { updatedByUid: trimmedActorUid } : {}),
      ...(options?.actorMemberId ? { updatedByMemberId: options.actorMemberId } : {}),
      revision: serverSnap.revision + 1,
    },
    status: 'queued',
    retryCount: 0,
    queuedAtIso: existing.queuedAtIso,
  };

  await tx.store.put(rebased);
  await tx.done;
  return rebased;
}

/**
 * Re-stamps `authorUid` on queued/conflicted outbox mutations owned by `fromAuthorUid`
 * inside `tripIds` to `toAuthorUid` (used when guest claims merge into a signed-in account
 * so legitimate post-merge `PERMISSION_DENIED` responses can be cleanly evicted).
 */
export async function reassignOutboxMutationAuthorForTrips(
  tripIds: readonly string[],
  fromAuthorUid: string,
  toAuthorUid: string,
): Promise<number> {
  if (!fromAuthorUid || !toAuthorUid || fromAuthorUid === toAuthorUid || tripIds.length === 0) {
    return 0;
  }
  const tripIdSet = new Set(tripIds);
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const all = await tx.store.getAll();
  let updated = 0;
  for (const mut of all) {
    if (tripIdSet.has(mut.tripId) && mut.authorUid === fromAuthorUid) {
      await tx.store.put({ ...mut, authorUid: toAuthorUid });
      updated += 1;
    }
  }
  await tx.done;
  return updated;
}

/**
 * Removes a synced or cancelled Outbox mutation by `opId`.
 */
export async function removeOutboxMutation(opId: string): Promise<void> {
  const db = await getOutboxDb();
  await db.delete(MUTATIONS_STORE, opId);
}

/**
 * Removes an Outbox mutation ONLY if the stored record still matches `expectedAttemptToken`.
 * Prevents a terminal error from an older in-flight attempt from evicting a newer coalesced edit.
 */
export async function removeOutboxMutationIfAttemptMatches(
  opId: string,
  expectedAttemptToken: string,
): Promise<boolean> {
  const db = await getOutboxDb();
  const tx = db.transaction(MUTATIONS_STORE, 'readwrite');
  const existing = await tx.store.get(opId);
  if (
    !existing ||
    existing.status !== 'syncing' ||
    existing.syncingAttemptToken !== expectedAttemptToken
  ) {
    await tx.done;
    return false;
  }
  await tx.store.delete(opId);
  await tx.done;
  return true;
}

/**
 * Closes any open Outbox IndexedDB connection and deletes the entire Outbox database.
 */
export async function closeAndDeleteOutboxDb(): Promise<void> {
  if (outboxDbPromise) {
    try {
      const db = await outboxDbPromise;
      db.close();
    } catch {
      // Ignore close errors if DB failed to open
    } finally {
      outboxDbPromise = null;
    }
  }
  await deleteDB(OUTBOX_DB_NAME);
}
