import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearMatchingWebStorage,
  DEVICE_UI_PREFERENCE_KEYS,
  WIPE_BROADCAST_CHANNEL_NAME,
  wipeAllLocalData,
} from '../storage';

async function openRawDbWithStore(dbName: string, storeName: string, entries: Array<[string, unknown]>) {
  const db = await openDB(dbName, 1, {
    upgrade(upgradeDb) {
      if (!upgradeDb.objectStoreNames.contains(storeName)) {
        upgradeDb.createObjectStore(storeName);
      }
    },
  });
  const tx = db.transaction(storeName, 'readwrite');
  for (const [key, value] of entries) {
    await tx.objectStore(storeName).put(value, key);
  }
  await tx.done;
  return db;
}

describe('wipeAllLocalData cooperative Firebase SDK IndexedDB safety', () => {
  const openHandles: Array<{ close: () => void }> = [];

  afterEach(async () => {
    while (openHandles.length > 0) {
      try {
        openHandles.pop()?.close();
      } catch {
        // ignore
      }
    }
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    await wipeAllLocalData({ dbDeleteTimeoutMs: 200 });
  });

  it('1. cooperatively clears all 4 uncloseable Firebase SDK singleton DBs while handles stay open in the same tab (no deleteDatabase self-block)', async () => {
    const authDb = await openRawDbWithStore('firebaseLocalStorageDb', 'firebaseLocalStorage', [
      ['firebase:authUser:demo', { uid: 'uid_user_a', stsTokenManager: { refreshToken: 'tok_a' } }],
    ]);
    const instDb = await openRawDbWithStore(
      'firebase-installations-database',
      'firebase-installations-store',
      [['app_key', { fid: 'fid_synthetic_1', authToken: { token: 'inst_tok' } }]],
    );
    const hbDb = await openRawDbWithStore('firebase-heartbeat-database', 'firebase-heartbeat-store', [
      ['hb_key', { heartbeats: [{ agent: 'sdk', date: '2026-12-24' }] }],
    ]);
    const appCheckDb = await openRawDbWithStore(
      'firebase-app-check-database',
      'firebase-app-check-store',
      [['ac_key', { token: 'ac_tok', expireTimeMillis: Date.now() + 60_000 }]],
    );
    // Keep all 4 handles intentionally open with NO onversionchange handler (matching real Firebase SDKs)
    openHandles.push(authDb, instDb, hbDb, appCheckDb);

    const deleteSpy = vi.spyOn(indexedDB, 'deleteDatabase');

    const res = await wipeAllLocalData({
      firebaseProjectId: 'demo-rozdelmudro',
      dbDeleteTimeoutMs: 300,
    });

    expect(res.fullyCleared).toBe(true);
    expect(res.remainingDbNames).toEqual([]);

    // Never issue deleteDatabase() on the 4 uncloseable Firebase SDK singleton DBs
    const deletedNames = deleteSpy.mock.calls.map((call) => call[0]);
    expect(deletedNames).not.toContain('firebaseLocalStorageDb');
    expect(deletedNames).not.toContain('firebase-installations-database');
    expect(deletedNames).not.toContain('firebase-heartbeat-database');
    expect(deletedNames).not.toContain('firebase-app-check-database');

    // All 4 stores were cooperatively cleared despite open handles
    expect(await authDb.count('firebaseLocalStorage')).toBe(0);
    expect(await instDb.count('firebase-installations-store')).toBe(0);
    expect(await hbDb.count('firebase-heartbeat-store')).toBe(0);
    expect(await appCheckDb.count('firebase-app-check-store')).toBe(0);
  });

  it('2. aborts oldVersion === 0 creation so missing Firebase SDK DBs are never created as broken 0-store v1 zombies (F-05)', async () => {
    // Ensure target DBs are completely deleted before starting
    for (const name of [
      'firebaseLocalStorageDb',
      'firebase-installations-database',
      'firebase-heartbeat-database',
      'firebase-app-check-database',
    ]) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    }

    // Simulate browsers where indexedDB.databases() is unavailable
    const originalDatabases = indexedDB.databases;
    Object.defineProperty(indexedDB, 'databases', {
      configurable: true,
      value: undefined,
    });

    try {
      const res = await wipeAllLocalData({ dbDeleteTimeoutMs: 300 });
      expect(res.fullyCleared).toBe(true);
      expect(res.remainingDbNames).toEqual([]);
    } finally {
      Object.defineProperty(indexedDB, 'databases', {
        configurable: true,
        value: originalDatabases,
      });
    }

    const existingNames = (await indexedDB.databases()).map((d) => d.name);
    expect(existingNames).not.toContain('firebaseLocalStorageDb');
    expect(existingNames).not.toContain('firebase-installations-database');
    expect(existingNames).not.toContain('firebase-heartbeat-database');
    expect(existingNames).not.toContain('firebase-app-check-database');

    // Verify Installations SDK can subsequently open v1 and run its upgrade cleanly
    let upgradeCalled = false;
    const reopened = await openDB('firebase-installations-database', 1, {
      upgrade(db, oldVersion) {
        upgradeCalled = oldVersion === 0;
        db.createObjectStore('firebase-installations-store');
      },
    });
    openHandles.push(reopened);
    expect(upgradeCalled).toBe(true);
    expect(reopened.objectStoreNames.contains('firebase-installations-store')).toBe(true);
  });

  it('3. still detects genuine cross-tab blocks on closeable Firestore / RozdelMúdro DBs and fails closed when databases() is missing (F-10)', async () => {
    const firestoreDbName = 'firestore/[DEFAULT]/demo-rozdelmudro/main';
    const heldFirestoreDb = await openRawDbWithStore(firestoreDbName, 'remote_documents', [
      ['doc_1', { tripName: 'Synthetic Trip' }],
    ]);
    openHandles.push(heldFirestoreDb);

    const resWithDatabases = await wipeAllLocalData({
      firebaseProjectId: 'demo-rozdelmudro',
      dbDeleteTimeoutMs: 120,
    });
    expect(resWithDatabases.fullyCleared).toBe(false);
    expect(resWithDatabases.remainingDbNames).toContain(firestoreDbName);

    // Now hide indexedDB.databases() and verify we STILL fail closed instead of falsely claiming fullyCleared
    const originalDatabases = indexedDB.databases;
    Object.defineProperty(indexedDB, 'databases', {
      configurable: true,
      value: undefined,
    });
    try {
      const resWithoutDatabases = await wipeAllLocalData({
        firebaseProjectId: 'demo-rozdelmudro',
        dbDeleteTimeoutMs: 120,
      });
      expect(resWithoutDatabases.fullyCleared).toBe(false);
      expect(resWithoutDatabases.remainingDbNames).toContain(firestoreDbName);
    } finally {
      Object.defineProperty(indexedDB, 'databases', {
        configurable: true,
        value: originalDatabases,
      });
    }
  });

  it('4. fails closed if clearing firebaseLocalStorageDb times out and closes any late-opening connection (F-06)', async () => {
    const originalOpen = indexedDB.open.bind(indexedDB);
    const lateCloseSpy = vi.fn();
    let triggerLateSuccess: (() => void) | null = null;

    vi.spyOn(indexedDB, 'open').mockImplementation(((name: string, version?: number) => {
      if (name === 'firebaseLocalStorageDb') {
        const fakeReq = {} as IDBOpenDBRequest;
        triggerLateSuccess = () => {
          (fakeReq as unknown as { result: unknown }).result = { close: lateCloseSpy };
          fakeReq.onsuccess?.call(fakeReq, new Event('success'));
        };
        return fakeReq;
      }
      return version !== undefined ? originalOpen(name, version) : originalOpen(name);
    }) as typeof indexedDB.open);

    const res = await wipeAllLocalData({ dbDeleteTimeoutMs: 60 });
    expect(res.fullyCleared).toBe(false);
    expect(res.remainingDbNames).toContain('firebaseLocalStorageDb');

    // Simulate a late open completing after timeout -> connection must be closed immediately
    expect(triggerLateSuccess).not.toBeNull();
    triggerLateSuccess!();
    expect(lateCloseSpy).toHaveBeenCalledTimes(1);
  });

  it('5. clears project-scoped firestore_* Web Storage keys without touching sibling projects (F-13)', () => {
    window.localStorage.setItem(
      'firestore_mutations_firestore/[DEFAULT]/demo-rozdelmudro/main_1_uid_alpha',
      '{"batch":1}',
    );
    window.localStorage.setItem(
      'firestore_online_state_firestore/[DEFAULT]/demo-rozdelmudro/main',
      'Online',
    );
    window.localStorage.setItem(
      'firestore_sequence_number_firestore/[DEFAULT]/demo-rozdelmudro/main',
      '42',
    );
    window.localStorage.setItem(
      'firestore_zombie_firestore/[DEFAULT]/demo-rozdelmudro/main_tab1',
      '1',
    );
    window.localStorage.setItem(
      'firestore_mutations_firestore/[DEFAULT]/other-sibling-project/main_1_uid_beta',
      '{"batch":2}',
    );
    window.localStorage.setItem('unrelated_app_key', 'keep');

    clearMatchingWebStorage(window.localStorage, { firebaseProjectId: 'demo-rozdelmudro' });

    expect(
      window.localStorage.getItem(
        'firestore_mutations_firestore/[DEFAULT]/demo-rozdelmudro/main_1_uid_alpha',
      ),
    ).toBeNull();
    expect(
      window.localStorage.getItem(
        'firestore_online_state_firestore/[DEFAULT]/demo-rozdelmudro/main',
      ),
    ).toBeNull();
    expect(
      window.localStorage.getItem(
        'firestore_sequence_number_firestore/[DEFAULT]/demo-rozdelmudro/main',
      ),
    ).toBeNull();
    expect(
      window.localStorage.getItem(
        'firestore_zombie_firestore/[DEFAULT]/demo-rozdelmudro/main_tab1',
      ),
    ).toBeNull();
    expect(
      window.localStorage.getItem(
        'firestore_mutations_firestore/[DEFAULT]/other-sibling-project/main_1_uid_beta',
      ),
    ).toBe('{"batch":2}');
    expect(window.localStorage.getItem('unrelated_app_key')).toBe('keep');
  });

  it('6. still deletes closeable firebase-messaging-database via deleteDB when its blocking handler closes it', async () => {
    const msgDb = await openDB('firebase-messaging-database', 1, {
      upgrade(db) {
        db.createObjectStore('firebase-messaging-store');
      },
      blocking(_cur, _blocked, ev) {
        (ev.target as IDBDatabase | null)?.close?.();
      },
    });
    openHandles.push(msgDb);
    await msgDb.put('firebase-messaging-store', { token: 'fcm_tok_1' }, 'key_1');

    const res = await wipeAllLocalData({ dbDeleteTimeoutMs: 300 });
    expect(res.fullyCleared).toBe(true);
    expect(res.remainingDbNames).toEqual([]);

    const namesAfter = (await indexedDB.databases()).map((d) => d.name);
    expect(namesAfter).not.toContain('firebase-messaging-database');
  });

  it('7. scopes enumerated firestore/* IndexedDB deletion to firebaseProjectId without touching sibling projects', async () => {
    const siblingDbName = 'firestore/[DEFAULT]/other-sibling-project/main';
    const siblingDb = await openRawDbWithStore(siblingDbName, 'remote_documents', [
      ['doc_sibling', { keep: true }],
    ]);
    siblingDb.close();

    const deleteSpy = vi.spyOn(indexedDB, 'deleteDatabase');
    const res = await wipeAllLocalData({
      firebaseProjectId: 'demo-rozdelmudro',
      dbDeleteTimeoutMs: 300,
    });
    expect(res.fullyCleared).toBe(true);
    expect(deleteSpy.mock.calls.map((c) => c[0])).not.toContain(siblingDbName);

    const namesAfter = (await indexedDB.databases()).map((d) => d.name);
    expect(namesAfter).toContain(siblingDbName);

    // Clean up synthetic sibling DB after test
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(siblingDbName);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
  });

  it('8. mode: "logout" preserves exact valid DEVICE_UI_PREFERENCE_KEYS across both sweeps while clearing all account keys & sessionStorage', async () => {
    window.localStorage.setItem('rm_theme', 'dark');
    window.localStorage.setItem('rm_locale', 'cs');
    window.localStorage.setItem('rm_christmas_snow', 'off');
    window.localStorage.setItem('rm_pwa_install_dismissed', '1');
    // Account / secret / prefix-collision keys must ALL be cleared
    window.localStorage.setItem('rm_display_name', 'Partner A');
    window.localStorage.setItem('rm_invite_trip_1', 'secret_invite_k');
    window.localStorage.setItem('rm_local_auth_sim_uid1', '{"signedIn":true}');
    window.localStorage.setItem('rm_had_signed_in_session_v1', '1');
    window.localStorage.setItem('rm_inbox_seen_v1', '{"u::t":1}');
    // Even allowlisted key names stored in sessionStorage must be cleared
    window.sessionStorage.setItem('rm_theme', 'dark');
    window.sessionStorage.setItem('rm_pending_invite_v1', '{"tripId":"t1"}');

    const receivedMessages: Array<Record<string, unknown>> = [];
    const listener =
      typeof BroadcastChannel === 'function'
        ? new BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME)
        : null;
    if (listener) {
      listener.onmessage = (ev) => {
        if (ev.data && typeof ev.data === 'object') {
          receivedMessages.push(ev.data as Record<string, unknown>);
        }
      };
    }

    try {
      const res = await wipeAllLocalData({
        mode: 'logout',
        firebaseProjectId: 'demo-rozdelmudro',
        dbDeleteTimeoutMs: 300,
      });
      expect(res.fullyCleared).toBe(true);

      // All 4 valid UI preferences survive both Step 1 and Step 5 sweeps
      expect(DEVICE_UI_PREFERENCE_KEYS).toEqual([
        'rm_theme',
        'rm_locale',
        'rm_christmas_snow',
        'rm_pwa_install_dismissed',
      ]);
      expect(window.localStorage.getItem('rm_theme')).toBe('dark');
      expect(window.localStorage.getItem('rm_locale')).toBe('cs');
      expect(window.localStorage.getItem('rm_christmas_snow')).toBe('off');
      expect(window.localStorage.getItem('rm_pwa_install_dismissed')).toBe('1');

      // All account / secret / prefix-collision keys and sessionStorage are cleared
      expect(window.localStorage.getItem('rm_display_name')).toBeNull();
      expect(window.localStorage.getItem('rm_invite_trip_1')).toBeNull();
      expect(window.localStorage.getItem('rm_local_auth_sim_uid1')).toBeNull();
      expect(window.localStorage.getItem('rm_had_signed_in_session_v1')).toBeNull();
      expect(window.localStorage.getItem('rm_inbox_seen_v1')).toBeNull();
      expect(window.sessionStorage.getItem('rm_theme')).toBeNull();
      expect(window.sessionStorage.getItem('rm_pending_invite_v1')).toBeNull();

      if (listener) {
        await new Promise((r) => setTimeout(r, 20));
        expect(receivedMessages.some((m) => m.type === 'wipe-requested' && m.mode === 'logout')).toBe(
          true,
        );
      }
    } finally {
      listener?.close();
    }
  });

  it('9. mode: "logout" drops invalid/corrupted preference values and default mode ("device-reset") still clears all preferences', async () => {
    window.localStorage.setItem('rm_theme', 'corrupt-value');
    window.localStorage.setItem('rm_locale', 'sk');
    window.localStorage.setItem('rm_christmas_snow', 'off');
    window.localStorage.setItem('rm_pwa_install_dismissed', '1');

    await wipeAllLocalData({ mode: 'logout', dbDeleteTimeoutMs: 300 });
    expect(window.localStorage.getItem('rm_theme')).toBeNull();
    expect(window.localStorage.getItem('rm_locale')).toBe('sk');

    // Default (no mode) MUST behave as full device-reset
    await wipeAllLocalData({ dbDeleteTimeoutMs: 300 });
    expect(window.localStorage.getItem('rm_locale')).toBeNull();
    expect(window.localStorage.getItem('rm_christmas_snow')).toBeNull();
    expect(window.localStorage.getItem('rm_pwa_install_dismissed')).toBeNull();
  });

  it('10. skipSiblingBroadcast suppresses duplicate BroadcastChannel("rm-wipe") emission', async () => {
    const receivedMessages: Array<Record<string, unknown>> = [];
    const listener =
      typeof BroadcastChannel === 'function'
        ? new BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME)
        : null;
    if (listener) {
      listener.onmessage = (ev) => {
        if (ev.data && typeof ev.data === 'object') {
          receivedMessages.push(ev.data as Record<string, unknown>);
        }
      };
    }

    try {
      await wipeAllLocalData({
        mode: 'logout',
        skipSiblingBroadcast: true,
        dbDeleteTimeoutMs: 300,
      });
      if (listener) {
        await new Promise((r) => setTimeout(r, 20));
        expect(receivedMessages).toHaveLength(0);
      }
    } finally {
      listener?.close();
    }
  });
});
