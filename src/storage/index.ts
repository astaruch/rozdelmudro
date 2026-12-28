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

/**
 * Firebase Web SDK IndexedDB databases whose module-level or persistence-level connections
 * remain open inside the current tab even after `signOut()`, `terminate()`, and `deleteApp()`
 * (no `versionchange` close handler). Calling `deleteDB()` on them from the same tab always
 * self-blocks and queues a pending delete that destroys the next user's session on page reload.
 *
 * Instead, `wipeAllLocalData()` opens each existing DB cooperatively (aborting `oldVersion === 0`
 * so missing DBs are never created as broken 0-store v1 DBs) and clears all object stores via a
 * `readwrite` transaction.
 *
 * - Required (fail-closed verified empty/absent): auth session & installation credentials.
 * - Best-effort (cleared, not fail-closed on rewrite): non-PII SDK heartbeats & browser App Check cache.
 */
export const COOPERATIVE_CLEAR_REQUIRED_FIREBASE_DB_NAMES = [
  'firebaseLocalStorageDb',
  'firebase-installations-database',
] as const;

export const COOPERATIVE_CLEAR_BEST_EFFORT_FIREBASE_DB_NAMES = [
  'firebase-heartbeat-database',
  'firebase-app-check-database',
] as const;

const COOPERATIVE_CLEAR_FIREBASE_DB_NAME_SET = new Set<string>([
  ...COOPERATIVE_CLEAR_REQUIRED_FIREBASE_DB_NAMES,
  ...COOPERATIVE_CLEAR_BEST_EFFORT_FIREBASE_DB_NAMES,
]);

const FALLBACK_DELETABLE_INDEXEDDB_NAMES = [
  'rozdelmudro_local_store',
  'firebase-messaging-database',
  'fcm_token_details_db',
  'fcm_vapid_details_db',
] as const;

const FIRESTORE_WEB_STORAGE_PREFIXES = [
  'firestore_clients_',
  'firestore_mutations_',
  'firestore_targets_',
  'firestore_online_state_',
  'firestore_sequence_number_',
  'firestore_zombie_',
  'firestore_bundle_loaded_v2_',
] as const;

const DEFAULT_DB_DELETE_TIMEOUT_MS = 1_500;

export const WIPE_BROADCAST_CHANNEL_NAME = 'rm-wipe';

export type SessionTeardownMode = 'logout' | 'device-reset';

/**
 * Exact `localStorage` device-level UI preference keys preserved during routine
 * `mode: 'logout'` (still cleared on `'device-reset'`, and never preserved in `sessionStorage`).
 */
export const DEVICE_UI_PREFERENCE_KEYS = Object.freeze([
  'rm_theme',
  'rm_locale',
  'rm_christmas_snow',
  'rm_pwa_install_dismissed',
] as const);

const DEVICE_UI_PREFERENCE_VALID_VALUES: Readonly<
  Record<(typeof DEVICE_UI_PREFERENCE_KEYS)[number], ReadonlySet<string>>
> = {
  rm_theme: new Set(['light', 'dark', 'system']),
  rm_locale: new Set(['sk', 'cs', 'en']),
  rm_christmas_snow: new Set(['on', 'off']),
  rm_pwa_install_dismissed: new Set(['1']),
};

function isPreservedDeviceUiPreference(key: string, value: string | null): boolean {
  if (value === null) return false;
  const allowed = (
    DEVICE_UI_PREFERENCE_VALID_VALUES as Readonly<Record<string, ReadonlySet<string> | undefined>>
  )[key];
  return Boolean(allowed?.has(value));
}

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
  /** Skip emitting `BroadcastChannel('rm-wipe')` when the caller already broadcast early before async teardown. */
  skipSiblingBroadcast?: boolean;
  /**
   * Teardown mode (default `'device-reset'`):
   * - `'device-reset'`: clears all app Web Storage keys including device UI preferences.
   * - `'logout'`: runs the exact same full account/IndexedDB/push/auth teardown while preserving
   *   valid `DEVICE_UI_PREFERENCE_KEYS` in `localStorage`.
   */
  mode?: SessionTeardownMode;
}

export interface WipeAllLocalDataResult {
  fullyCleared: boolean;
  remainingDbNames: string[];
}

export interface ClearMatchingWebStorageOptions {
  /** Optional Firebase projectId to scope `firestore_*` Web Storage cleanup away from sibling apps on shared origins */
  firebaseProjectId?: string;
  /** Optional exact-key allowlist to skip removing (only preserved when value passes optional validator) */
  preserveKeys?: ReadonlySet<string>;
  /** Optional value validator paired with `preserveKeys` */
  isPreservedValueValid?: (key: string, value: string | null) => boolean;
}

function isProjectScopedFirestoreStorageKey(key: string, firebaseProjectId?: string): boolean {
  if (!firebaseProjectId) {
    return false;
  }
  return (
    FIRESTORE_WEB_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
    key.includes(`/${firebaseProjectId}/`)
  );
}

export function clearMatchingWebStorage(
  storage: Storage | undefined,
  options?: ClearMatchingWebStorageOptions,
): void {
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
          key === 'pendingExpenseId' ||
          isProjectScopedFirestoreStorageKey(key, options?.firebaseProjectId))
      ) {
        if (options?.preserveKeys?.has(key)) {
          if (
            !options.isPreservedValueValid ||
            options.isPreservedValueValid(key, storage.getItem(key))
          ) {
            continue;
          }
        }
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

function withBoundedResult(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);

    promise
      .then(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(true);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      });
  });
}

function deleteDbBounded(name: string, timeoutMs: number): Promise<boolean> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(true);
  }
  return withBoundedResult(
    deleteDB(name, {
      blocked() {
        // Bounded timeout returns false if an external connection refuses to close immediately
      },
    }),
    timeoutMs,
  );
}

/**
 * Cooperatively clears all object stores of an existing IndexedDB database without calling
 * `deleteDatabase()`, and verifies every store is empty (`count() === 0`) within `timeoutMs`.
 *
 * Safety invariants:
 *  - Aborts `onupgradeneeded` when `oldVersion === 0` so a missing database is never created
 *    as an empty version-1 zombie (which would permanently break Firebase SDK `NotFoundError`).
 *  - Attaches `db.onversionchange = () => db.close()` and closes any connection that opens
 *    after `timeoutMs` has already elapsed.
 *  - Fails closed (`false`) on timeout, open/transaction error, or non-zero post-clear count.
 */
function clearAndVerifyDbStores(name: string, timeoutMs: number): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timedOut = false;
    let createdOnOpen = false;
    let openedDb: IDBDatabase | null = null;

    const closeOpenedDb = () => {
      if (!openedDb) return;
      const dbToClose = openedDb;
      openedDb = null;
      try {
        dbToClose.close();
      } catch {
        // Ignore close errors
      }
    };

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeOpenedDb();
      resolve(ok);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      finish(false);
    }, timeoutMs);

    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(name);
    } catch {
      finish(false);
      return;
    }

    req.onupgradeneeded = (ev) => {
      if (ev.oldVersion === 0) {
        createdOnOpen = true;
        try {
          req.transaction?.abort();
        } catch {
          // Ignore abort errors; browser rolls back DB creation
        }
      }
    };

    req.onblocked = () => {
      // Wait for timeoutMs; if still blocked when timer fires, finish(false) fails closed
    };

    req.onerror = () => {
      // Aborting `oldVersion === 0` creation fires AbortError -> DB did not exist, nothing to clear
      finish(createdOnOpen);
    };

    req.onsuccess = () => {
      const db = req.result;
      if (timedOut || settled) {
        try {
          db.close();
        } catch {
          // Ignore late-open close errors
        }
        return;
      }

      openedDb = db;
      db.onversionchange = () => {
        closeOpenedDb();
      };

      const storeNames = Array.from(db.objectStoreNames);
      if (storeNames.length === 0) {
        finish(true);
        return;
      }

      let clearTx: IDBTransaction;
      try {
        clearTx = db.transaction(storeNames, 'readwrite');
      } catch {
        finish(false);
        return;
      }

      clearTx.onerror = () => finish(false);
      clearTx.onabort = () => finish(false);

      for (const storeName of storeNames) {
        try {
          clearTx.objectStore(storeName).clear();
        } catch {
          finish(false);
          return;
        }
      }

      clearTx.oncomplete = () => {
        if (timedOut || settled) {
          closeOpenedDb();
          return;
        }

        let verifyTx: IDBTransaction;
        try {
          verifyTx = db.transaction(storeNames, 'readonly');
        } catch {
          finish(false);
          return;
        }

        let anyNonEmpty = false;
        let pendingCounts = storeNames.length;
        verifyTx.onerror = () => finish(false);
        verifyTx.onabort = () => finish(false);

        for (const storeName of storeNames) {
          try {
            const countReq = verifyTx.objectStore(storeName).count();
            countReq.onsuccess = () => {
              if (countReq.result !== 0) {
                anyNonEmpty = true;
              }
              pendingCounts -= 1;
            };
            countReq.onerror = () => {
              anyNonEmpty = true;
            };
          } catch {
            finish(false);
            return;
          }
        }

        verifyTx.oncomplete = () => {
          finish(!anyNonEmpty && pendingCounts === 0);
        };
      };
    };
  });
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

export function notifySiblingTabsToReleaseHandles(
  senderTabId: string = LOCAL_TAB_ID,
  mode: SessionTeardownMode = 'device-reset',
): void {
  if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
    return;
  }
  try {
    const channel = new globalThis.BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
    channel.postMessage({ type: 'wipe-requested', atMs: Date.now(), senderTabId, mode });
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
 *  1. Synchronously removes all `rm_*`, `firebase:*`, `fcm*`, `pendingExpenseId`, and
 *     project-scoped `firestore_*` keys from `localStorage` and `sessionStorage` FIRST so
 *     blocked IndexedDB handles can never prevent token/preference cleanup, and notifies
 *     sibling app tabs via `BroadcastChannel` to sign out and release open handles.
 *  2. Closes active notifications & unsubscribes push ONLY for this app's Service Worker scope
 *     (never touching sibling sites on the same origin), and closes/deletes Outbox + FX Cache + Inbox DBs.
 *  3. Deletes closeable RozdelMúdro / Firestore / Messaging / legacy FCM IndexedDB databases
 *     with bounded per-DB timeouts, and cooperatively clears (without `deleteDatabase()`) the
 *     4 uncloseable Firebase Web SDK singleton DBs (`firebaseLocalStorageDb`,
 *     `firebase-installations-database`, `firebase-heartbeat-database`, `firebase-app-check-database`).
 *  4. Verifies fail-closed that no deletable DB remains blocked and that required Firebase SDK
 *     credential stores (`firebaseLocalStorageDb`, `firebase-installations-database`) are empty or absent.
 */
export async function wipeAllLocalData(
  options: WipeAllLocalDataOptions = {},
): Promise<WipeAllLocalDataResult> {
  const timeoutMs = options.dbDeleteTimeoutMs ?? DEFAULT_DB_DELETE_TIMEOUT_MS;
  const mode: SessionTeardownMode = options.mode ?? 'device-reset';
  const sessionStorageOpts: ClearMatchingWebStorageOptions | undefined = options.firebaseProjectId
    ? { firebaseProjectId: options.firebaseProjectId }
    : undefined;
  const localStorageOpts: ClearMatchingWebStorageOptions | undefined =
    mode === 'logout'
      ? {
          ...(options.firebaseProjectId ? { firebaseProjectId: options.firebaseProjectId } : {}),
          preserveKeys: new Set<string>(DEVICE_UI_PREFERENCE_KEYS),
          isPreservedValueValid: isPreservedDeviceUiPreference,
        }
      : sessionStorageOpts;

  // Step 1: Synchronous Web Storage wipe FIRST + signal other tabs to sign out & release handles
  if (typeof globalThis !== 'undefined') {
    clearMatchingWebStorage(globalThis.localStorage, localStorageOpts);
    clearMatchingWebStorage(globalThis.sessionStorage, sessionStorageOpts);
  }
  if (!options.skipSiblingBroadcast) {
    notifySiblingTabsToReleaseHandles(options.senderTabId ?? LOCAL_TAB_ID, mode);
  }

  // Step 2: Unsubscribe W3C PushManager FIRST (so in-flight SW pushes stop writing pointers),
  // then close/delete Outbox + FX Cache + Inbox IndexedDBs
  await withBoundedTimeout(
    cleanupServiceWorkerPushAndNotificationsInner(options.basePath),
    timeoutMs,
  );
  const [outboxCleared, fxCleared, inboxCleared] = await Promise.all([
    withBoundedResult(closeAndDeleteOutboxDb(), timeoutMs),
    withBoundedResult(closeAndDeleteFxCacheDb(), timeoutMs),
    withBoundedResult(closeAndDeleteInboxDb(), timeoutMs),
  ]);

  const step2FailedDbNames = new Set<string>();
  if (!outboxCleared) step2FailedDbNames.add(OUTBOX_DB_NAME);
  if (!fxCleared) step2FailedDbNames.add(FX_CACHE_DB_NAME);
  if (!inboxCleared) step2FailedDbNames.add(INBOX_DB_NAME);

  // Step 3: Collect closeable DBs to delete (explicit fallbacks + any failed Step 2 retries + enumerable DBs),
  // strictly excluding the 4 uncloseable Firebase SDK singleton DBs
  const deletableDbNames = new Set<string>(FALLBACK_DELETABLE_INDEXEDDB_NAMES);
  for (const failedName of step2FailedDbNames) {
    deletableDbNames.add(failedName);
  }
  if (options.firebaseProjectId) {
    deletableDbNames.add(`firestore/[DEFAULT]/${options.firebaseProjectId}/main`);
  }

  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases();
      for (const info of dbs) {
        const name = info.name;
        const isMatchingFirestoreDb =
          Boolean(name) &&
          name!.startsWith('firestore/') &&
          (!options.firebaseProjectId || name!.includes(`/${options.firebaseProjectId}/`));
        if (
          name &&
          !COOPERATIVE_CLEAR_FIREBASE_DB_NAME_SET.has(name) &&
          (name.startsWith('rozdelmudro_') ||
            isMatchingFirestoreDb ||
            name.startsWith('firebase') ||
            name.startsWith('fcm_'))
        ) {
          deletableDbNames.add(name);
        }
      }
    } catch {
      // Fall back to explicit FALLBACK_DELETABLE_INDEXEDDB_NAMES when databases() is unsupported
    }
  }

  const failedDeleteDbNames = new Set<string>();
  const failedCooperativeDbNames = new Set<string>();

  if (typeof indexedDB !== 'undefined') {
    const deleteTasks = Array.from(deletableDbNames, async (dbName) => {
      const ok = await deleteDbBounded(dbName, timeoutMs);
      if (!ok) {
        failedDeleteDbNames.add(dbName);
      }
    });

    const requiredClearTasks = COOPERATIVE_CLEAR_REQUIRED_FIREBASE_DB_NAMES.map(async (dbName) => {
      const ok = await clearAndVerifyDbStores(dbName, timeoutMs);
      if (!ok) {
        failedCooperativeDbNames.add(dbName);
      }
    });

    const bestEffortClearTasks = COOPERATIVE_CLEAR_BEST_EFFORT_FIREBASE_DB_NAMES.map(
      async (dbName) => {
        await clearAndVerifyDbStores(dbName, timeoutMs);
      },
    );

    await Promise.allSettled([...deleteTasks, ...requiredClearTasks, ...bestEffortClearTasks]);
  }

  // Step 4: Verify fail-closed whether any deletable DB remained blocked OR any required
  // cooperative-clear Firebase SDK DB could not be confirmed empty/absent
  const remainingDbNameSet = new Set<string>(failedCooperativeDbNames);
  let verifiedViaDatabases = false;
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const afterDbs = await indexedDB.databases();
      verifiedViaDatabases = true;
      for (const info of afterDbs) {
        if (
          info.name &&
          !COOPERATIVE_CLEAR_FIREBASE_DB_NAME_SET.has(info.name) &&
          (info.name === OUTBOX_DB_NAME ||
            info.name === FX_CACHE_DB_NAME ||
            info.name === INBOX_DB_NAME ||
            deletableDbNames.has(info.name))
        ) {
          remainingDbNameSet.add(info.name);
        }
      }
    } catch {
      verifiedViaDatabases = false;
    }
  }

  // When `indexedDB.databases()` is unavailable or throws, fail closed on any timed-out/failed
  // deletion rather than falsely claiming `fullyCleared: true`
  if (!verifiedViaDatabases && typeof indexedDB !== 'undefined') {
    for (const dbName of failedDeleteDbNames) {
      remainingDbNameSet.add(dbName);
    }
  }

  // Step 5: Final Web Storage sweep to clear any `firestore_zombie_*` / `firestore_clients_*`
  // keys emitted by a shutting-down sibling tab while IndexedDBs were being cleared.
  if (typeof globalThis !== 'undefined') {
    clearMatchingWebStorage(globalThis.localStorage, localStorageOpts);
    clearMatchingWebStorage(globalThis.sessionStorage, sessionStorageOpts);
  }

  const remainingDbNames = Array.from(remainingDbNameSet);

  return {
    fullyCleared: remainingDbNames.length === 0,
    remainingDbNames,
  };
}
