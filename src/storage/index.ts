/**
 * src/storage/index.ts
 *
 * Public entrypoint for RozdelMúdro v3 client storage (Offline Outbox, FX Cache,
 * and shared-PC "Sign Out & Wipe Device Cache" cleanup).
 */
import { deleteDB } from 'idb';
import { closeAndDeleteFxCacheDb, FX_CACHE_DB_NAME } from './fxCache';
import { closeAndDeleteInboxDb, INBOX_DB_NAME } from './inboxStore';
import { closeAndDeleteOutboxDb, OUTBOX_DB_NAME } from './outbox';

export {
  buildInboxPointerId,
  clearAllInboxPointers,
  closeAndDeleteInboxDb,
  INBOX_DB_NAME,
  listInboxPointers,
  markAllInboxPointersRead,
  markInboxPointerRead,
  markInboxPointersReadByDeepLink,
  MAX_INBOX_ITEMS,
  purgeGuestAndPushInboxPointers,
  upsertInboxPointers,
  type InboxActivityAction,
  type InboxItemKind,
  type StoredInboxPointer,
  type UpsertInboxPointerInput,
} from './inboxStore';

export {
  applyOutboxOverlay,
  areExpenseContentsEqual,
  claimOutboxMutationForSync,
  clearAllOutboxMutations,
  closeAndDeleteOutboxDb,
  completeCommittedOutboxMutation,
  enqueueOutboxMutation,
  getAllOutboxMutations,
  getOutboxMutation,
  getOutboxMutationsForTrip,
  isOutboxSyncingRaceError,
  markOutboxConflict,
  markOutboxConflictIfAttemptMatches,
  markOutboxSyncing,
  OUTBOX_DB_NAME,
  reassignOutboxMutationAuthorForTrips,
  recoverStaleSyncingMutations,
  removeOutboxMutation,
  removeOutboxMutationIfAttemptMatches,
  requeueOutboxMutationAfterError,
  requeueOutboxMutationIfAttemptMatches,
  resolveOutboxConflict,
  STALE_OUTBOX_SYNCING_MS,
  type ConflictResolutionChoice,
  type EnqueueOutboxMutationInput,
  type EnqueueOutboxMutationOptions,
} from './outbox';

export {
  cacheFxRate,
  closeAndDeleteFxCacheDb,
  FX_CACHE_DB_NAME,
  getCachedFxRate,
  isSaneFxRate,
  type CachedFxRateEntry,
  type CacheFxRateInput,
} from './fxCache';

const FALLBACK_FIREBASE_INDEXEDDB_NAMES = [
  'rozdelmudro_local_store',
  INBOX_DB_NAME,
  'firebaseLocalStorageDb',
  'firebase-heartbeat-database',
  'firebase-installations-database',
  'firebase-app-check-database',
  'firebase-messaging-database',
  'fcm_token_details_db',
  'fcm_vapid_details_db',
] as const;

const DEFAULT_DB_DELETE_TIMEOUT_MS = 1_500;

export const WIPE_BROADCAST_CHANNEL_NAME = 'rm-wipe';

export const LOCAL_TAB_ID: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

export interface WipeAllLocalDataOptions {
  /** Maximum wait per IndexedDB deletion when blocked by open SDK handles (default: 1500ms) */
  dbDeleteTimeoutMs?: number;
  /** Optional Firebase projectId to target `firestore/[DEFAULT]/<projectId>/main` even when non-enumerable */
  firebaseProjectId?: string;
  /** Optional app base path (defaults to `import.meta.env.BASE_URL` or `'/'`) to scope SW cleanup away from sibling sites */
  basePath?: string;
  /** Per-tab sender ID stamped onto `BroadcastChannel('rm-wipe')` so the originating tab ignores self-echoes */
  senderTabId?: string;
}

export interface WipeAllLocalDataResult {
  fullyCleared: boolean;
  remainingDbNames: string[];
}

export function clearMatchingWebStorage(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (
        key &&
        (key.startsWith('rm_') ||
          key.startsWith('firebase:') ||
          key.startsWith('fcm') ||
          key === 'pendingExpenseId')
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function withBoundedTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      resolve();
    }, timeoutMs);

    promise
      .then(() => {
        clearTimeout(timer);
        resolve();
      })
      .catch(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

function deleteDbBounded(name: string, timeoutMs: number): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve();
  }
  return withBoundedTimeout(
    deleteDB(name, {
      blocked() {
        // Bounded timeout resolves if an external SDK connection refuses to close immediately
      },
    }),
    timeoutMs,
  );
}

function resolveAppScopeHref(explicitBasePath?: string): string | null {
  if (typeof globalThis === 'undefined' || !globalThis.location?.origin) {
    return null;
  }
  const rawBase =
    explicitBasePath ??
    (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/');
  try {
    return new URL(rawBase || '/', globalThis.location.origin).href;
  } catch {
    return null;
  }
}

function isRegistrationWithinAppScope(regScope: string | undefined, appScopeHref: string | null): boolean {
  if (!regScope || !appScopeHref) {
    return true;
  }
  // Exact match for the active app base path (prevents touching unrelated sibling apps on a shared origin)
  if (regScope === appScopeHref) {
    return true;
  }
  // When running in unit tests or root dev server ('/'), only touch non-sibling scopes
  try {
    const regUrl = new URL(regScope);
    const appUrl = new URL(appScopeHref);
    if (regUrl.origin !== appUrl.origin) {
      return false;
    }
    if (appUrl.pathname === '/') {
      return (
        regUrl.pathname === '/' ||
        regUrl.pathname === '/rozdelmudro/' ||
        regUrl.pathname === '/financesplit/'
      );
    }
    return regUrl.pathname === appUrl.pathname;
  } catch {
    return false;
  }
}

function notifySiblingTabsToReleaseHandles(senderTabId: string): void {
  if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
    return;
  }
  try {
    const channel = new globalThis.BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
    channel.postMessage({ type: 'wipe-requested', atMs: Date.now(), senderTabId });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

async function cleanupServiceWorkerPushAndNotificationsInner(basePath?: string): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !navigator.serviceWorker ||
    typeof navigator.serviceWorker.getRegistrations !== 'function'
  ) {
    return;
  }

  const appScopeHref = resolveAppScopeHref(basePath);
  const registrations = await navigator.serviceWorker.getRegistrations();
  const scopedRegistrations = registrations.filter((reg) =>
    isRegistrationWithinAppScope(reg.scope, appScopeHref),
  );
  await Promise.allSettled(
    scopedRegistrations.map(async (reg) => {
      const closeNotifications =
        typeof reg.getNotifications === 'function'
          ? reg
              .getNotifications()
              .then((list) => {
                list.forEach((n) => {
                  try {
                    n.close?.();
                  } catch {
                    // Ignore notification close errors
                  }
                });
              })
              .catch(() => undefined)
          : Promise.resolve();

      const unsubscribePush =
        reg.pushManager && typeof reg.pushManager.getSubscription === 'function'
          ? reg.pushManager
              .getSubscription()
              .then((sub) => sub?.unsubscribe?.())
              .catch(() => false)
          : Promise.resolve(false);

      await Promise.allSettled([closeNotifications, unsubscribePush]);
    }),
  );
}

/**
 * Shared-PC safety helper ("Sign Out & Wipe Device Cache"):
 *  1. Synchronously removes all `rm_*`, `firebase:*`, `fcm*`, and `pendingExpenseId` keys
 *     from `localStorage` and `sessionStorage` FIRST so blocked IndexedDB handles can never
 *     prevent token/preference cleanup, and notifies sibling app tabs via `BroadcastChannel`
 *     to release open Firestore/IndexedDB handles.
 *  2. Closes active notifications & unsubscribes push ONLY for this app's Service Worker scope
 *     (never touching sibling sites on the same origin), and closes/deletes Outbox + FX Cache DBs.
 *  3. Deletes known & enumerable Firebase / Firestore / FCM / RozdelMúdro IndexedDB databases
 *     with bounded per-DB timeouts and verifies whether any target databases remain blocked.
 */
export async function wipeAllLocalData(
  options: WipeAllLocalDataOptions = {},
): Promise<WipeAllLocalDataResult> {
  const timeoutMs = options.dbDeleteTimeoutMs ?? DEFAULT_DB_DELETE_TIMEOUT_MS;

  // Step 1: Synchronous Web Storage wipe FIRST + signal other tabs to close IndexedDB handles
  if (typeof globalThis !== 'undefined') {
    clearMatchingWebStorage(globalThis.localStorage);
    clearMatchingWebStorage(globalThis.sessionStorage);
  }
  notifySiblingTabsToReleaseHandles(options.senderTabId ?? LOCAL_TAB_ID);

  // Step 2: Unsubscribe W3C PushManager FIRST (so in-flight SW pushes stop writing pointers), then close/delete Outbox + FX Cache + Inbox IndexedDBs
  await withBoundedTimeout(
    cleanupServiceWorkerPushAndNotificationsInner(options.basePath),
    timeoutMs,
  );
  await Promise.all([
    withBoundedTimeout(closeAndDeleteOutboxDb(), timeoutMs),
    withBoundedTimeout(closeAndDeleteFxCacheDb(), timeoutMs),
    withBoundedTimeout(closeAndDeleteInboxDb(), timeoutMs),
  ]);

  // Step 3: Collect both explicit fallback Firebase/FCM DB names and any enumerable DBs
  const targetDbNames = new Set<string>(FALLBACK_FIREBASE_INDEXEDDB_NAMES);
  if (options.firebaseProjectId) {
    targetDbNames.add(`firestore/[DEFAULT]/${options.firebaseProjectId}/main`);
  }

  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases();
      for (const info of dbs) {
        const name = info.name;
        if (
          name &&
          name !== OUTBOX_DB_NAME &&
          name !== FX_CACHE_DB_NAME &&
          (name.startsWith('rozdelmudro_') ||
            name.startsWith('firestore/') ||
            name.startsWith('firebase') ||
            name.startsWith('fcm_'))
        ) {
          targetDbNames.add(name);
        }
      }
    } catch {
      // Fall back to explicit FALLBACK_FIREBASE_INDEXEDDB_NAMES when databases() is unsupported
    }
  }

  if (typeof indexedDB !== 'undefined' && targetDbNames.size > 0) {
    await Promise.allSettled(
      Array.from(targetDbNames, (dbName) => deleteDbBounded(dbName, timeoutMs)),
    );
  }

  // Step 4: Verify whether any targeted IndexedDB remained blocked by another open tab
  const remainingDbNames: string[] = [];
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const afterDbs = await indexedDB.databases();
      for (const info of afterDbs) {
        if (
          info.name &&
          (info.name === OUTBOX_DB_NAME ||
            info.name === FX_CACHE_DB_NAME ||
            targetDbNames.has(info.name))
        ) {
          remainingDbNames.push(info.name);
        }
      }
    } catch {
      // Ignore verification errors when databases() is unsupported
    }
  }

  return {
    fullyCleared: remainingDbNames.length === 0,
    remainingDbNames,
  };
}
