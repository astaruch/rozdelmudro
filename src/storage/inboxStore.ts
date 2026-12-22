/**
 * src/storage/inboxStore.ts
 *
 * Zero-PII ID-only Notification Inbox ring buffer (`rozdelmudro_inbox_v1`, max 50 items).
 *
 * Security & Architecture Invariants:
 *  - Imports ONLY `idb` (zero Firebase/React/domain imports) so `src/sw.ts` stays ultra-light.
 *  - Persists strictly opaque entity IDs, action enum hints, validated hash deep links, timestamps,
 *    revision numbers, and read booleans — NEVER amounts, descriptions, nicknames, or emails.
 *  - Uses ephemeral open -> single transaction -> immediate `db.close()` on every operation so
 *    neither the Service Worker nor any browser tab ever holds a lingering IndexedDB lock during
 *    Shared-PC "Sign Out & Wipe Device Cache" (`wipeAllLocalData()`).
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';

export const INBOX_DB_NAME = 'rozdelmudro_inbox_v1';
const INBOX_DB_VERSION = 1;
const INBOX_STORE_NAME = 'items';
export const MAX_INBOX_ITEMS = 50;
const WIPE_BROADCAST_CHANNEL = 'rm-wipe';

const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const VALID_DEEP_LINK_REGEX =
  /^#\/account$|^#\/t\/([A-Za-z0-9_-]{1,128})(?:\/e\/([A-Za-z0-9_-]{1,128}))?$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type InboxItemKind = 'expense' | 'trip_approved';

export type InboxActivityAction =
  | 'expense_created'
  | 'expense_updated'
  | 'expense_deleted'
  | 'expense_restored'
  | 'settlement_recorded';

const VALID_ACTION_HINTS = new Set<InboxActivityAction>([
  'expense_created',
  'expense_updated',
  'expense_deleted',
  'expense_restored',
  'settlement_recorded',
]);

export interface StoredInboxPointer {
  id: string;
  kind: InboxItemKind;
  tripId?: string;
  expenseId?: string;
  requestId?: string;
  actionHint?: InboxActivityAction;
  deepLink: string;
  receivedAtIso: string;
  seenRevision?: number;
  /** Either `'push'` (written by Service Worker) or the active session `uid` */
  scope: string;
  read: boolean;
}

export interface UpsertInboxPointerInput {
  kind: InboxItemKind;
  tripId?: string;
  expenseId?: string;
  requestId?: string;
  actionHint?: InboxActivityAction;
  deepLink: string;
  receivedAtIso?: string;
  seenRevision?: number;
  scope: string;
}

interface InboxDbSchema extends DBSchema {
  items: {
    key: string;
    value: StoredInboxPointer;
  };
}

let memoryInboxFallback = new Map<string, StoredInboxPointer>();
let writeQueue: Promise<unknown> = Promise.resolve();
let wipeEpoch = 0;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function isSafeSegment(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isValidInboxDeepLink(value: unknown): value is string {
  if (typeof value !== 'string' || !VALID_DEEP_LINK_REGEX.test(value)) {
    return false;
  }
  const match = VALID_DEEP_LINK_REGEX.exec(value);
  if (!match) return false;
  if (match[1] !== undefined && FORBIDDEN_KEYS.has(match[1])) return false;
  if (match[2] !== undefined && FORBIDDEN_KEYS.has(match[2])) return false;
  return true;
}

function normalizeIsoTimestamp(candidate: unknown): string {
  if (
    typeof candidate === 'string' &&
    candidate.length >= 10 &&
    candidate.length <= 40 &&
    Number.isFinite(Date.parse(candidate))
  ) {
    return candidate;
  }
  return new Date().toISOString();
}

export function buildInboxPointerId(input: {
  kind: InboxItemKind;
  tripId?: string;
  expenseId?: string;
  requestId?: string;
}): string | null {
  if (input.kind === 'expense') {
    if (!isSafeSegment(input.tripId) || !isSafeSegment(input.expenseId)) {
      return null;
    }
    return `exp:${input.tripId}:${input.expenseId}`;
  }
  if (input.kind === 'trip_approved') {
    const keyPart = isSafeSegment(input.requestId)
      ? input.requestId
      : isSafeSegment(input.tripId)
        ? input.tripId
        : null;
    if (!keyPart) return null;
    return `treq-approved:${keyPart}`;
  }
  return null;
}

function sanitizeStoredPointer(raw: unknown): StoredInboxPointer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Partial<StoredInboxPointer>;
  if (rec.kind !== 'expense' && rec.kind !== 'trip_approved') {
    return null;
  }
  if (!isValidInboxDeepLink(rec.deepLink)) {
    return null;
  }
  const tripId = isSafeSegment(rec.tripId) ? rec.tripId : undefined;
  const expenseId = isSafeSegment(rec.expenseId) ? rec.expenseId : undefined;
  const requestId = isSafeSegment(rec.requestId) ? rec.requestId : undefined;
  const expectedId = buildInboxPointerId({
    kind: rec.kind,
    ...(tripId ? { tripId } : {}),
    ...(expenseId ? { expenseId } : {}),
    ...(requestId ? { requestId } : {}),
  });
  if (!expectedId) {
    return null;
  }
  const scope =
    rec.scope === 'push' || isSafeSegment(rec.scope) ? rec.scope : 'push';
  const actionHint =
    rec.actionHint && VALID_ACTION_HINTS.has(rec.actionHint) ? rec.actionHint : undefined;
  const seenRevision =
    typeof rec.seenRevision === 'number' &&
    Number.isSafeInteger(rec.seenRevision) &&
    rec.seenRevision >= 1
      ? rec.seenRevision
      : undefined;

  return {
    id: expectedId,
    kind: rec.kind,
    ...(tripId ? { tripId } : {}),
    ...(expenseId ? { expenseId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(actionHint ? { actionHint } : {}),
    deepLink: rec.deepLink,
    receivedAtIso: normalizeIsoTimestamp(rec.receivedAtIso),
    ...(seenRevision !== undefined ? { seenRevision } : {}),
    scope,
    read: Boolean(rec.read),
  };
}

function sortAndTrimRingBuffer(items: StoredInboxPointer[]): {
  kept: StoredInboxPointer[];
  evictedIds: string[];
} {
  const sorted = items
    .slice()
    .sort(
      (a, b) =>
        b.receivedAtIso.localeCompare(a.receivedAtIso) || a.id.localeCompare(b.id),
    );
  if (sorted.length <= MAX_INBOX_ITEMS) {
    return { kept: sorted, evictedIds: [] };
  }

  // Prefer keeping unread items up to MAX_INBOX_ITEMS, filling remaining slots with newest read items
  const unread = sorted.filter((item) => !item.read);
  const read = sorted.filter((item) => item.read);
  const keptSet = new Set<string>();
  const kept: StoredInboxPointer[] = [];

  for (const item of unread) {
    if (kept.length >= MAX_INBOX_ITEMS) break;
    kept.push(item);
    keptSet.add(item.id);
  }
  for (const item of read) {
    if (kept.length >= MAX_INBOX_ITEMS) break;
    kept.push(item);
    keptSet.add(item.id);
  }

  kept.sort(
    (a, b) => b.receivedAtIso.localeCompare(a.receivedAtIso) || a.id.localeCompare(b.id),
  );
  const evictedIds = sorted.filter((item) => !keptSet.has(item.id)).map((item) => item.id);
  return { kept, evictedIds };
}

async function withEphemeralInboxDb<T>(
  run: (db: IDBPDatabase<InboxDbSchema>) => Promise<T>,
): Promise<T> {
  let activeDb: IDBPDatabase<InboxDbSchema> | null = null;
  const db = await openDB<InboxDbSchema>(INBOX_DB_NAME, INBOX_DB_VERSION, {
    upgrade(upgradeDb) {
      if (!upgradeDb.objectStoreNames.contains(INBOX_STORE_NAME)) {
        upgradeDb.createObjectStore(INBOX_STORE_NAME, { keyPath: 'id' });
      }
    },
    blocking() {
      activeDb?.close();
    },
  });
  activeDb = db;
  try {
    return await run(db);
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
  }
}

function enqueueInboxWrite<T>(op: () => Promise<T>, onSkippedByWipe: () => T): Promise<T> {
  const epochAtEnqueue = wipeEpoch;
  const guardedOp = async (): Promise<T> => {
    if (epochAtEnqueue !== wipeEpoch) {
      return onSkippedByWipe();
    }
    return op();
  };
  const next = writeQueue.then(guardedOp, guardedOp);
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

if (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
  try {
    const channel = new globalThis.BroadcastChannel(WIPE_BROADCAST_CHANNEL);
    channel.onmessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === 'wipe-requested') {
        wipeEpoch += 1;
        memoryInboxFallback.clear();
      }
    };
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

function mergeIncomingPointer(
  existing: StoredInboxPointer | undefined,
  incoming: StoredInboxPointer,
): StoredInboxPointer {
  if (!existing) {
    return incoming;
  }

  // Incoming from Service Worker Web Push (no client revision attached): always mark unread
  if (incoming.seenRevision === undefined) {
    return {
      ...existing,
      ...incoming,
      ...(existing.actionHint && !incoming.actionHint ? { actionHint: existing.actionHint } : {}),
      ...(existing.seenRevision !== undefined ? { seenRevision: existing.seenRevision } : {}),
      read: false,
    };
  }

  // Incoming from live ledger/activity synthesis with explicit revision
  if (existing.seenRevision !== undefined) {
    if (incoming.seenRevision > existing.seenRevision) {
      if (existing.read) {
        // If user already tapped an OS push notification for this edit (SW stamped push arrival time
        // and marked `read: true` while `seenRevision` was still at the prior revision), attach the
        // new revision without flipping the item back to unread unless a newer follow-up edit arrived.
        const incomingMs = Date.parse(incoming.receivedAtIso);
        const existingMs = Date.parse(existing.receivedAtIso);
        const alreadyAcknowledgedViaPush =
          Number.isFinite(incomingMs) &&
          Number.isFinite(existingMs) &&
          incomingMs <= existingMs + 2_000;
        if (alreadyAcknowledgedViaPush) {
          return {
            ...existing,
            ...(incoming.actionHint ? { actionHint: incoming.actionHint } : {}),
            seenRevision: incoming.seenRevision,
            scope: existing.scope === 'push' ? incoming.scope : existing.scope,
            read: true,
          };
        }
      }
      return {
        ...existing,
        ...incoming,
        read: false,
      };
    }
    return {
      ...existing,
      ...(incoming.actionHint ? { actionHint: incoming.actionHint } : {}),
      scope: existing.scope === 'push' ? incoming.scope : existing.scope,
    };
  }

  // Existing came from SW Push (`seenRevision === undefined`): attach revision without re-unreading same event
  const incomingMs = Date.parse(incoming.receivedAtIso);
  const existingMs = Date.parse(existing.receivedAtIso);
  const isNewerFollowUpEdit =
    incoming.seenRevision > 1 &&
    Number.isFinite(incomingMs) &&
    Number.isFinite(existingMs) &&
    incomingMs > existingMs + 2_000;

  return {
    ...existing,
    ...(incoming.actionHint ? { actionHint: incoming.actionHint } : {}),
    seenRevision: incoming.seenRevision,
    scope: incoming.scope,
    ...(isNewerFollowUpEdit
      ? { receivedAtIso: incoming.receivedAtIso, read: false }
      : {}),
  };
}

export async function listInboxPointers(): Promise<StoredInboxPointer[]> {
  if (!hasIndexedDb()) {
    return sortAndTrimRingBuffer(Array.from(memoryInboxFallback.values())).kept;
  }
  try {
    const rawRows = await withEphemeralInboxDb((db) => db.getAll(INBOX_STORE_NAME));
    const valid: StoredInboxPointer[] = [];
    for (const row of rawRows) {
      const clean = sanitizeStoredPointer(row);
      if (clean) {
        valid.push(clean);
      }
    }
    return sortAndTrimRingBuffer(valid).kept;
  } catch {
    return [];
  }
}

export function upsertInboxPointers(
  inputs: readonly UpsertInboxPointerInput[],
): Promise<StoredInboxPointer[]> {
  return enqueueInboxWrite(
    async () => {
      const sanitizedIncoming: StoredInboxPointer[] = [];
    for (const item of inputs) {
      const id = buildInboxPointerId(item);
      if (!id) continue;
      const clean = sanitizeStoredPointer({
        ...item,
        id,
        receivedAtIso: normalizeIsoTimestamp(item.receivedAtIso),
        read: false,
      });
      if (clean) {
        sanitizedIncoming.push(clean);
      }
    }

    if (sanitizedIncoming.length === 0) {
      return listInboxPointers();
    }

    if (!hasIndexedDb()) {
      for (const inc of sanitizedIncoming) {
        const merged = mergeIncomingPointer(memoryInboxFallback.get(inc.id), inc);
        memoryInboxFallback.set(inc.id, merged);
      }
      const { kept, evictedIds } = sortAndTrimRingBuffer(Array.from(memoryInboxFallback.values()));
      for (const evId of evictedIds) {
        memoryInboxFallback.delete(evId);
      }
      return kept;
    }

    return withEphemeralInboxDb(async (db) => {
      const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
      const existingRows = await tx.store.getAll();
      const map = new Map<string, StoredInboxPointer>();
      for (const row of existingRows) {
        const clean = sanitizeStoredPointer(row);
        if (clean) {
          map.set(clean.id, clean);
        }
      }
      for (const inc of sanitizedIncoming) {
        const merged = mergeIncomingPointer(map.get(inc.id), inc);
        map.set(inc.id, merged);
      }
      const { kept, evictedIds } = sortAndTrimRingBuffer(Array.from(map.values()));
      for (const item of kept) {
        await tx.store.put(item);
      }
      for (const evId of evictedIds) {
        await tx.store.delete(evId);
      }
      await tx.done;
      return kept;
    });
    },
    () => [],
  );
}

export function markInboxPointerRead(id: string): Promise<void> {
  return enqueueInboxWrite(
    async () => {
      if (!id || FORBIDDEN_KEYS.has(id)) return;
      if (!hasIndexedDb()) {
        const existing = memoryInboxFallback.get(id);
        if (existing && !existing.read) {
          memoryInboxFallback.set(id, { ...existing, read: true });
        }
        return;
      }
      await withEphemeralInboxDb(async (db) => {
        const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
        const existing = sanitizeStoredPointer(await tx.store.get(id));
        if (existing && !existing.read) {
          await tx.store.put({ ...existing, read: true });
        }
        await tx.done;
      });
    },
    () => undefined,
  );
}

export function markInboxPointersReadByDeepLink(deepLink: string): Promise<void> {
  return enqueueInboxWrite(
    async () => {
      if (!isValidInboxDeepLink(deepLink)) return;
      if (!hasIndexedDb()) {
        for (const [id, item] of memoryInboxFallback.entries()) {
          if (item.deepLink === deepLink && !item.read) {
            memoryInboxFallback.set(id, { ...item, read: true });
          }
        }
        return;
      }
      await withEphemeralInboxDb(async (db) => {
        const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
        const rows = await tx.store.getAll();
        for (const row of rows) {
          const clean = sanitizeStoredPointer(row);
          if (clean && clean.deepLink === deepLink && !clean.read) {
            await tx.store.put({ ...clean, read: true });
          }
        }
        await tx.done;
      });
    },
    () => undefined,
  );
}

export function markAllInboxPointersRead(scopeUid?: string): Promise<void> {
  return enqueueInboxWrite(
    async () => {
      const matchesScope = (item: StoredInboxPointer): boolean =>
        !scopeUid || item.scope === 'push' || item.scope === scopeUid;

      if (!hasIndexedDb()) {
        for (const [id, item] of memoryInboxFallback.entries()) {
          if (!item.read && matchesScope(item)) {
            memoryInboxFallback.set(id, { ...item, read: true });
          }
        }
        return;
      }
      await withEphemeralInboxDb(async (db) => {
        const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
        const rows = await tx.store.getAll();
        for (const row of rows) {
          const clean = sanitizeStoredPointer(row);
          if (clean && !clean.read && matchesScope(clean)) {
            await tx.store.put({ ...clean, read: true });
          }
        }
        await tx.done;
      });
    },
    () => undefined,
  );
}

export function purgeGuestAndPushInboxPointers(params: {
  retainedScopeUid: string;
  retainedTripIds?: ReadonlySet<string>;
}): Promise<StoredInboxPointer[]> {
  return enqueueInboxWrite(
    async () => {
      const shouldKeep = (item: StoredInboxPointer): boolean => {
        if (!params.retainedScopeUid || item.scope !== params.retainedScopeUid) {
          return false;
        }
        if (params.retainedTripIds && item.tripId && !params.retainedTripIds.has(item.tripId)) {
          return false;
        }
        return true;
      };

      if (!hasIndexedDb()) {
        for (const [id, item] of Array.from(memoryInboxFallback.entries())) {
          if (!shouldKeep(item)) {
            memoryInboxFallback.delete(id);
          }
        }
        return sortAndTrimRingBuffer(Array.from(memoryInboxFallback.values())).kept;
      }

      return withEphemeralInboxDb(async (db) => {
        const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
        const rows = await tx.store.getAll();
        const kept: StoredInboxPointer[] = [];
        for (const row of rows) {
          const clean = sanitizeStoredPointer(row);
          if (clean && shouldKeep(clean)) {
            kept.push(clean);
          } else if (
            row &&
            typeof row === 'object' &&
            typeof (row as { id?: unknown }).id === 'string'
          ) {
            await tx.store.delete((row as { id: string }).id);
          }
        }
        await tx.done;
        return sortAndTrimRingBuffer(kept).kept;
      });
    },
    () => [],
  );
}

export function clearAllInboxPointers(): Promise<void> {
  return enqueueInboxWrite(
    async () => {
      memoryInboxFallback.clear();
      if (!hasIndexedDb()) {
        return;
      }
      await withEphemeralInboxDb(async (db) => {
        const tx = db.transaction(INBOX_STORE_NAME, 'readwrite');
        await tx.store.clear();
        await tx.done;
      });
    },
    () => undefined,
  );
}

export async function closeAndDeleteInboxDb(): Promise<void> {
  wipeEpoch += 1;
  memoryInboxFallback = new Map();
  await writeQueue.catch(() => undefined);
  if (!hasIndexedDb()) {
    return;
  }
  try {
    await deleteDB(INBOX_DB_NAME);
  } catch {
    // Ignore deletion errors in restricted environments
  }
}
