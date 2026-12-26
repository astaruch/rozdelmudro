import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatLocalizedError } from '../i18n/errorMessages';
import { makeFeatureFlags } from './helpers/featureFlagFixtures';

const firebaseMocks = vi.hoisted(() => {
  const authState: { currentUser: Record<string, unknown> | null } = {
    currentUser: null,
  };
  const authMock = {
    get currentUser() {
      return authState.currentUser;
    },
    authStateReady: vi.fn(async () => undefined),
  };
  const appMock = { name: 'test-firebase-app' };
  const dbMock = { type: 'firestore' };
  const functionsMock = { type: 'functions' };

  return {
    authState,
    authMock,
    appMock,
    dbMock,
    functionsMock,
    initializeApp: vi.fn(() => appMock),
    getApps: vi.fn(() => []),
    deleteApp: vi.fn(async () => undefined),
    getAuth: vi.fn(() => authMock),
    initializeAuth: vi.fn(() => authMock),
    indexedDBLocalPersistence: { type: 'LOCAL_IDB' },
    browserLocalPersistence: { type: 'LOCAL' },
    browserSessionPersistence: { type: 'SESSION' },
    onAuthStateChanged: vi.fn(() => vi.fn()),
    signInAnonymously: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    createUserWithEmailAndPassword: vi.fn(),
    linkWithCredential: vi.fn(),
    sendEmailVerification: vi.fn(async () => undefined),
    signOut: vi.fn(async () => {
      authState.currentUser = null;
    }),
    getFirestore: vi.fn(() => dbMock),
    initializeFirestore: vi.fn(() => dbMock),
    clearIndexedDbPersistence: vi.fn(async () => undefined),
    disableNetwork: vi.fn(async () => undefined),
    enableNetwork: vi.fn(async () => undefined),
    terminate: vi.fn(async () => undefined),
    initializeAppCheck: vi.fn(),
    ReCaptchaEnterpriseProvider: vi.fn(),
    doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    getDoc: vi.fn(),
    getDocFromServer: vi.fn(),
    getDocs: vi.fn(),
    onSnapshot: vi.fn(() => vi.fn()),
    query: vi.fn((ref: { path: string }) => ref),
    setDoc: vi.fn(async () => undefined),
    getFunctions: vi.fn(() => functionsMock),
    httpsCallable: vi.fn(() => vi.fn(async () => ({ data: {} }))),
    EmailAuthProvider: {
      credential: vi.fn((email: string, password: string) => ({
        providerId: 'password',
        email,
        password,
      })),
    },
  };
});

vi.mock('firebase/app', () => ({
  initializeApp: firebaseMocks.initializeApp,
  getApps: firebaseMocks.getApps,
  deleteApp: firebaseMocks.deleteApp,
}));

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: firebaseMocks.initializeAppCheck,
  ReCaptchaEnterpriseProvider: firebaseMocks.ReCaptchaEnterpriseProvider,
}));

vi.mock('firebase/auth', () => ({
  browserLocalPersistence: firebaseMocks.browserLocalPersistence,
  browserSessionPersistence: firebaseMocks.browserSessionPersistence,
  connectAuthEmulator: vi.fn(),
  createUserWithEmailAndPassword: firebaseMocks.createUserWithEmailAndPassword,
  EmailAuthProvider: firebaseMocks.EmailAuthProvider,
  getAuth: firebaseMocks.getAuth,
  indexedDBLocalPersistence: firebaseMocks.indexedDBLocalPersistence,
  initializeAuth: firebaseMocks.initializeAuth,
  linkWithCredential: firebaseMocks.linkWithCredential,
  onAuthStateChanged: firebaseMocks.onAuthStateChanged,
  reload: vi.fn(async () => undefined),
  sendEmailVerification: firebaseMocks.sendEmailVerification,
  sendPasswordResetEmail: vi.fn(async () => undefined),
  signInAnonymously: firebaseMocks.signInAnonymously,
  signInWithEmailAndPassword: firebaseMocks.signInWithEmailAndPassword,
  signOut: firebaseMocks.signOut,
}));

vi.mock('firebase/firestore', () => ({
  clearIndexedDbPersistence: firebaseMocks.clearIndexedDbPersistence,
  collection: firebaseMocks.collection,
  connectFirestoreEmulator: vi.fn(),
  deleteDoc: vi.fn(async () => undefined),
  disableNetwork: firebaseMocks.disableNetwork,
  doc: firebaseMocks.doc,
  documentId: vi.fn(),
  enableNetwork: firebaseMocks.enableNetwork,
  getDoc: firebaseMocks.getDoc,
  getDocFromServer: firebaseMocks.getDocFromServer,
  getDocs: firebaseMocks.getDocs,
  getFirestore: firebaseMocks.getFirestore,
  initializeFirestore: firebaseMocks.initializeFirestore,
  limit: vi.fn(),
  onSnapshot: firebaseMocks.onSnapshot,
  orderBy: vi.fn(),
  persistentLocalCache: vi.fn(() => ({})),
  persistentMultipleTabManager: vi.fn(() => ({})),
  query: firebaseMocks.query,
  runTransaction: vi.fn(),
  setDoc: firebaseMocks.setDoc,
  startAfter: vi.fn(),
  terminate: firebaseMocks.terminate,
  updateDoc: vi.fn(async () => undefined),
  where: vi.fn(),
  writeBatch: vi.fn(),
}));

vi.mock('firebase/functions', () => ({
  connectFunctionsEmulator: vi.fn(),
  getFunctions: firebaseMocks.getFunctions,
  httpsCallable: firebaseMocks.httpsCallable,
}));

import { WIPE_BROADCAST_CHANNEL_NAME } from '../storage';
import {
  createFirebaseRepository,
  mapFirebaseCallableError,
  resolveEffectiveSavedPaymentsForProfileWrite,
} from '../sync/firebaseRepository';

const TEST_FIREBASE_CONFIG = {
  apiKey: 'synthetic-firebase-api-key',
  authDomain: 'example.firebaseapp.com',
  projectId: 'demo-rozdelmudro',
  appId: '1:000000000000:web:0000000000000000000000',
  region: 'europe-west6',
  useEmulator: false,
};

function makeFirebaseUser(overrides: {
  uid: string;
  isAnonymous: boolean;
  email?: string | null;
  emailVerified?: boolean;
}) {
  return {
    uid: overrides.uid,
    isAnonymous: overrides.isAnonymous,
    email: overrides.email ?? null,
    emailVerified: overrides.emailVerified ?? false,
    providerData: overrides.isAnonymous
      ? []
      : [{ providerId: 'password', email: overrides.email ?? null }],
    getIdToken: vi.fn(async () => 'synthetic-id-token-0123456789abcdef'),
  };
}

describe('firebaseRepository auth resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    firebaseMocks.authState.currentUser = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(async () => {
    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.wipeAndSignOut().catch(() => undefined);
    firebaseMocks.authState.currentUser = null;
  });

  it('R-01: signInEmailAccount preserves authoritative Auth identity when post-login profile read fails', async () => {
    firebaseMocks.authState.currentUser = makeFirebaseUser({
      uid: 'uid_guest_r01',
      isAnonymous: true,
    });
    const signedInUser = makeFirebaseUser({
      uid: 'uid_signed_r01',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    firebaseMocks.signInWithEmailAndPassword.mockImplementation(async () => {
      firebaseMocks.authState.currentUser = signedInUser;
      return { user: signedInUser };
    });
    firebaseMocks.getDoc.mockRejectedValue(
      Object.assign(new Error('Failed to get document because the client is offline.'), {
        code: 'unavailable',
      }),
    );

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    const status = await repo.signInEmailAccount!('user@example.com', 'valid-passphrase-14');

    expect(status).toEqual({
      uid: 'uid_signed_r01',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: '',
      email: 'user@example.com',
      emailVerified: true,
    });
  });

  it('R-01: linkEmailAccount preserves authoritative Auth identity and fallback displayName when post-link profile read fails', async () => {
    const anonUser = makeFirebaseUser({
      uid: 'uid_anon_link_r01',
      isAnonymous: true,
    });
    firebaseMocks.authState.currentUser = anonUser;
    const linkedUser = makeFirebaseUser({
      uid: 'uid_anon_link_r01',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: false,
    });
    firebaseMocks.getDoc
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          uid: 'uid_anon_link_r01',
          displayName: 'Petra',
          joinedTripIds: [],
          mutedTripIds: [],
          fcmTokens: {},
          createdAtIso: '2026-06-01T10:00:00.000Z',
          updatedAtIso: '2026-06-01T10:00:00.000Z',
        }),
      })
      .mockRejectedValue(
        Object.assign(new Error('Client is offline'), { code: 'unavailable' }),
      );
    firebaseMocks.linkWithCredential.mockImplementation(async () => {
      firebaseMocks.authState.currentUser = linkedUser;
      return { user: linkedUser };
    });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    const status = await repo.linkEmailAccount('user@example.com', 'valid-passphrase-14', {
      strictCreateOnly: true,
    });

    expect(status).toEqual({
      uid: 'uid_anon_link_r01',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Petra',
      email: 'user@example.com',
      emailVerified: false,
    });
  });

  it('R-05: linkEmailAccount from noSession uses createUserWithEmailAndPassword directly without creating an orphan anonymous user on failure', async () => {
    firebaseMocks.authState.currentUser = null;
    firebaseMocks.createUserWithEmailAndPassword.mockRejectedValue(
      Object.assign(new Error('Email already in use'), { code: 'auth/email-already-in-use' }),
    );

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await expect(
      repo.linkEmailAccount('user@example.com', 'valid-passphrase-14', { strictCreateOnly: true }),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_IN_USE' });

    expect(firebaseMocks.createUserWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.signInAnonymously).not.toHaveBeenCalled();
    expect(firebaseMocks.linkWithCredential).not.toHaveBeenCalled();
    expect(firebaseMocks.setDoc).not.toHaveBeenCalled();
    expect(firebaseMocks.authState.currentUser).toBeNull();
  });

  it('R-05: linkEmailAccount from noSession creates email account directly and sends verification email', async () => {
    firebaseMocks.authState.currentUser = null;
    const createdUser = makeFirebaseUser({
      uid: 'uid_direct_signup_r05',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: false,
    });
    firebaseMocks.createUserWithEmailAndPassword.mockImplementation(async () => {
      firebaseMocks.authState.currentUser = createdUser;
      return { user: createdUser };
    });
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    const status = await repo.linkEmailAccount('user@example.com', 'valid-passphrase-14', {
      strictCreateOnly: true,
    });

    expect(firebaseMocks.createUserWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.signInAnonymously).not.toHaveBeenCalled();
    expect(firebaseMocks.sendEmailVerification).toHaveBeenCalledWith(createdUser);
    expect(status).toEqual({
      uid: 'uid_direct_signup_r05',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: '',
      email: 'user@example.com',
      emailVerified: false,
    });
  });

  it('R-02: revoked signed-in session throws AUTH_ERROR without calling signInAnonymously and persists across cold boot until wipe', async () => {
    const signedInUser = makeFirebaseUser({
      uid: 'uid_revoked_r02',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    firebaseMocks.signInWithEmailAndPassword.mockImplementation(async () => {
      firebaseMocks.authState.currentUser = signedInUser;
      return { user: signedInUser };
    });
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.signInEmailAccount!('user@example.com', 'valid-passphrase-14');
    expect(repo.hasPersistedSignedInSession?.()).toBe(true);

    // Simulate Firebase Auth SDK _logoutIfInvalidated clearing currentUser to null
    firebaseMocks.authState.currentUser = null;

    // Cold-boot fresh repository instance should detect persisted signed-in session
    const coldRepo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    expect(coldRepo.hasPersistedSignedInSession?.()).toBe(true);
    await expect(coldRepo.getAccountStatus()).rejects.toMatchObject({ code: 'AUTH_ERROR' });
    expect(firebaseMocks.signInAnonymously).not.toHaveBeenCalled();

    // Intentional wipe clears the persisted flag so future fresh sessions are not misclassified
    await coldRepo.wipeAndSignOut();
    expect(coldRepo.hasPersistedSignedInSession?.()).toBe(false);
  });

  it('R-18: closes runtime BroadcastChannel wipe listener inside wipeAndSignOut', async () => {
    const closeSpy = vi.fn();
    const createdChannels: string[] = [];
    const origBroadcastChannel = globalThis.BroadcastChannel;

    class MockBroadcastChannel {
      name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        createdChannels.push(name);
      }
      postMessage() {
        // no-op
      }
      close() {
        closeSpy(this.name);
      }
    }

    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: MockBroadcastChannel,
    });

    try {
      const signedInUser = makeFirebaseUser({
        uid: 'uid_bc_r18',
        isAnonymous: false,
        email: 'user@example.com',
        emailVerified: true,
      });
      firebaseMocks.authState.currentUser = signedInUser;
      firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

      const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
      await repo.getAccountStatus();
      expect(createdChannels).toContain(WIPE_BROADCAST_CHANNEL_NAME);

      await repo.wipeAndSignOut();
      expect(closeSpy).toHaveBeenCalledWith(WIPE_BROADCAST_CHANNEL_NAME);
    } finally {
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: origBroadcastChannel,
      });
    }
  });

  it('D2-01: previewInvite blocks silent anon creation on revocation, formats as session-revoked (never invalid invite), and clears persisted flag only after explicit guest sign-in succeeds', async () => {
    const signedInUser = makeFirebaseUser({
      uid: 'uid_revoked_d201',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    firebaseMocks.signInWithEmailAndPassword.mockImplementation(async () => {
      firebaseMocks.authState.currentUser = signedInUser;
      return { user: signedInUser };
    });
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const previewRpc = vi.fn(async () => ({
      data: {
        tripId: 'trip_d201',
        tripName: 'Revoked Recovery Trip',
        baseCurrency: 'EUR',
        isSettled: false,
        members: [{ id: 'm1', nickname: 'Adam', isClaimed: false, isLocked: false }],
      },
    }));
    firebaseMocks.httpsCallable.mockReturnValue(previewRpc);

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.signInEmailAccount!('user@example.com', 'valid-passphrase-14');
    firebaseMocks.authState.currentUser = null;

    // 1. Default previewInvite (no guest opt-in) rejects with AUTH_ERROR and 0 signInAnonymously / RPC calls
    let capturedErr: unknown = null;
    try {
      await repo.previewInvite('trip_d201', 'secret_d201_123456');
    } catch (err) {
      capturedErr = err;
    }
    expect(capturedErr).toMatchObject({ code: 'AUTH_ERROR' });
    expect(firebaseMocks.signInAnonymously).not.toHaveBeenCalled();
    expect(previewRpc).not.toHaveBeenCalled();

    // 2. formatLocalizedError maps revocation AUTH_ERROR to sessionRevoked across SK/CS/EN (never inviteInvalid)
    expect(formatLocalizedError(capturedErr, 'en', 'fallback')).toMatch(/session expired|revoked/i);
    expect(formatLocalizedError(capturedErr, 'en', 'fallback')).not.toMatch(/invite link/i);
    expect(formatLocalizedError(capturedErr, 'sk', 'fallback')).toMatch(/relácia vypršala|zrušená/i);
    expect(formatLocalizedError(capturedErr, 'sk', 'fallback')).not.toMatch(/Pozvánka je neplatná/i);
    expect(formatLocalizedError(capturedErr, 'cs', 'fallback')).toMatch(/relace vypršela|ukončena/i);
    expect(formatLocalizedError(capturedErr, 'cs', 'fallback')).not.toMatch(/Pozvánka je neplatná/i);

    // 3. Explicit guest opt-in preserves rm_had_signed_in_session_v1 if signInAnonymously fails transiently
    firebaseMocks.signInAnonymously.mockRejectedValueOnce(new Error('auth/network-request-failed'));
    await expect(
      repo.previewInvite('trip_d201', 'secret_d201_123456', {
        allowAnonymousCreationAfterRevocation: true,
      }),
    ).rejects.toThrow();
    expect(repo.hasPersistedSignedInSession?.()).toBe(true);

    // 4. Once signInAnonymously succeeds with explicit guest opt-in, persisted flag clears and preview loads
    const anonUser = makeFirebaseUser({ uid: 'uid_guest_d201', isAnonymous: true });
    firebaseMocks.signInAnonymously.mockImplementationOnce(async () => {
      firebaseMocks.authState.currentUser = anonUser;
      return { user: anonUser };
    });
    const preview = await repo.previewInvite('trip_d201', 'secret_d201_123456', {
      allowAnonymousCreationAfterRevocation: true,
    });
    expect(preview.tripName).toBe('Revoked Recovery Trip');
    expect(repo.hasPersistedSignedInSession?.()).toBe(false);
    expect(previewRpc).toHaveBeenCalledTimes(1);
  });

  it('D2-05: sibling-tab BroadcastChannel wipe and localStorage clear reset hadSignedInSessionInMemory so tab is not poisoned as revoked', async () => {
    const origBroadcastChannel = globalThis.BroadcastChannel;
    const channels: Array<{ name: string; onmessage: ((event: MessageEvent) => void) | null }> = [];

    class MockBroadcastChannel {
      name: string;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        channels.push(this);
      }
      postMessage() {
        // no-op
      }
      close() {
        // no-op
      }
    }

    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: MockBroadcastChannel,
    });

    try {
      const signedInUser = makeFirebaseUser({
        uid: 'uid_sibling_d205',
        isAnonymous: false,
        email: 'user@example.com',
        emailVerified: true,
      });
      firebaseMocks.signInWithEmailAndPassword.mockImplementation(async () => {
        firebaseMocks.authState.currentUser = signedInUser;
        return { user: signedInUser };
      });
      firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

      const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
      await repo.signInEmailAccount!('user@example.com', 'valid-passphrase-14');
      expect(repo.hasPersistedSignedInSession?.()).toBe(true);

      // 1. Sibling tab sends BroadcastChannel wipe-requested and clears localStorage
      firebaseMocks.authState.currentUser = null;
      window.localStorage.clear();
      const wipeCh = channels.find((c) => c.name === WIPE_BROADCAST_CHANNEL_NAME);
      expect(wipeCh).toBeDefined();
      wipeCh?.onmessage?.({
        data: { type: 'wipe-requested', senderTabId: 'other-tab-id-d205', atMs: Date.now() },
      } as MessageEvent);

      expect(repo.hasPersistedSignedInSession?.()).toBe(false);

      // Wait for async sibling teardown (`signOut -> terminate -> deleteApp`) fence to clear
      await vi.waitFor(() => {
        expect(firebaseMocks.deleteApp).toHaveBeenCalled();
      });
      await Promise.resolve();

      // Subsequent getAccountStatus creates fresh guest session cleanly instead of throwing AUTH_ERROR
      const freshGuest = makeFirebaseUser({ uid: 'uid_fresh_guest_d205', isAnonymous: true });
      firebaseMocks.signInAnonymously.mockImplementationOnce(async () => {
        firebaseMocks.authState.currentUser = freshGuest;
        return { user: freshGuest };
      });
      const status = await repo.getAccountStatus();
      expect(status.uid).toBe('uid_fresh_guest_d205');
      expect(status.isAnonymous).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: origBroadcastChannel,
      });
    }
  });

  it('D2-09: linkEmailAccount awaits any in-flight signInAnonymously before inspecting currentUser so a late anonymous sign-in cannot overwrite the new account', async () => {
    let resolveAnon!: (res: { user: Record<string, unknown> }) => void;
    firebaseMocks.signInAnonymously.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAnon = resolve;
        }),
    );
    const anonUser = makeFirebaseUser({ uid: 'uid_anon_race_d209', isAnonymous: true });
    const linkedUser = makeFirebaseUser({
      uid: 'uid_anon_race_d209',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: false,
    });
    firebaseMocks.linkWithCredential.mockImplementationOnce(async () => {
      firebaseMocks.authState.currentUser = linkedUser;
      return { user: linkedUser };
    });
    firebaseMocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ displayName: '' }),
    });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    // Start an anonymous boot read that leaves rt.inFlightAuthPromise pending
    const bootPromise = repo.getAccountStatus();

    // Start email sign-up while signInAnonymously is still in flight
    const signUpPromise = repo.linkEmailAccount!('user@example.com', 'valid-passphrase-14', {
      strictCreateOnly: true,
    });

    // Neither createUserWithEmailAndPassword nor linkWithCredential should run before inFlightAuthPromise settles
    await Promise.resolve();
    await Promise.resolve();
    expect(firebaseMocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(firebaseMocks.linkWithCredential).not.toHaveBeenCalled();

    // Resolve the in-flight anonymous sign-in; linkEmailAccount then upgrades that user cleanly
    firebaseMocks.authState.currentUser = anonUser;
    resolveAnon({ user: anonUser });

    const [bootStatus, signUpStatus] = await Promise.all([bootPromise, signUpPromise]);
    expect(bootStatus.uid).toBe('uid_anon_race_d209');
    expect(signUpStatus.uid).toBe('uid_anon_race_d209');
    expect(signUpStatus.isAnonymous).toBe(false);
    expect(firebaseMocks.linkWithCredential).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it('R5-1: getTripWorkspace flags fromCache across backing snapshots and skips tripLedgerCache writes on cached reads', async () => {
    const uid = 'uid_r5_cache_guard';
    const tripId = 'trip_r5_cache_guard';
    firebaseMocks.authState.currentUser = makeFirebaseUser({ uid, isAnonymous: false });
    const makeSnap = (docs: Array<{ id: string; data: () => Record<string, unknown> }>, fromCache: boolean) => ({
      docs,
      empty: docs.length === 0,
      metadata: { fromCache },
    });

    let expensesFromCache = true;
    const expenseCalls: number[] = [];

    firebaseMocks.getDoc.mockResolvedValue({
      id: tripId,
      exists: () => true,
      metadata: { fromCache: false },
      data: () => ({
        name: 'Torn Read Trip',
        baseCurrency: 'EUR',
        isSettled: false,
        adminUids: [uid],
        allowedUids: [uid],
        createdAtIso: '2026-06-24T10:00:00.000Z',
        updatedAtIso: '2026-06-24T10:05:00.000Z',
      }),
    });

    firebaseMocks.getDocs.mockImplementation(async (ref: { path?: string }) => {
      const path = ref?.path ?? '';
      if (path.endsWith('/members')) {
        return makeSnap(
          [
            {
              id: 'm1',
              data: () => ({
                nickname: 'Alex',
                claimedByUids: [uid],
                isLocked: false,
                isArchived: false,
                createdAtIso: '2026-06-24T10:00:00.000Z',
              }),
            },
          ],
          false,
        );
      }
      if (path.endsWith('/expenses')) {
        expenseCalls.push(expensesFromCache ? 1 : 0);
        return makeSnap(
          [
            {
              id: expensesFromCache ? 'exp_stale_v1' : 'exp_fresh_v2',
              data: () => ({
                description: expensesFromCache ? 'Stale V1' : 'Fresh V2',
                baseAmountMinor: 1000,
              }),
            },
          ],
          expensesFromCache,
        );
      }
      return makeSnap([], false);
    });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);

    // 1) Trip doc is from server (V2), expenses fell back to cache (V1) -> torn read
    const cachedWs = await repo.getTripWorkspace(tripId, { includeActivity: false });
    expect(cachedWs.fromCache).toBe(true);
    expect(cachedWs.expenses[0]?.id).toBe('exp_stale_v1');

    // 2) Next call at the SAME updatedAtIso MUST re-fetch expenses (not reuse poisoned cache)
    expensesFromCache = false;
    const serverWs = await repo.getTripWorkspace(tripId, { includeActivity: false });
    expect(serverWs.fromCache).toBeUndefined();
    expect(serverWs.expenses[0]?.id).toBe('exp_fresh_v2');
    expect(expenseCalls).toEqual([1, 0]);

    // 3) Third call at the SAME updatedAtIso hits the now-verified server cache (no extra expense read)
    const reusedWs = await repo.getTripWorkspace(tripId, { includeActivity: false });
    expect(reusedWs.fromCache).toBeUndefined();
    expect(reusedWs.expenses[0]?.id).toBe('exp_fresh_v2');
    expect(expenseCalls).toEqual([1, 0]);
  });

  it('R5-1: listJoinedTrips skips tripLedgerCache writes when any backing snapshot is fromCache', async () => {
    const uid = 'uid_r5_list_cache';
    const tripId = 'trip_r5_list_cache';
    firebaseMocks.authState.currentUser = makeFirebaseUser({ uid, isAnonymous: false });
    const makeSnap = (docs: Array<{ id: string; data: () => Record<string, unknown> }>, fromCache: boolean) => ({
      docs,
      empty: docs.length === 0,
      metadata: { fromCache },
    });

    let expensesFromCache = true;
    let expenseFetchCount = 0;
    firebaseMocks.getDocs.mockImplementation(async (ref: { path?: string }) => {
      const path = ref?.path ?? '';
      if (path === 'trips') {
        return makeSnap(
          [
            {
              id: tripId,
              data: () => ({
                name: 'List Cache Trip',
                baseCurrency: 'EUR',
                isSettled: false,
                adminUids: [uid],
                allowedUids: [uid],
                createdAtIso: '2026-06-24T10:00:00.000Z',
                updatedAtIso: '2026-06-24T10:05:00.000Z',
              }),
            },
          ],
          false,
        );
      }
      if (path.endsWith('/members')) {
        return makeSnap([], false);
      }
      if (path.endsWith('/expenses')) {
        expenseFetchCount += 1;
        return makeSnap(
          [
            {
              id: expensesFromCache ? 'exp_cached' : 'exp_server',
              data: () => ({ description: 'Item', baseAmountMinor: 500 }),
            },
          ],
          expensesFromCache,
        );
      }
      return makeSnap([], false);
    });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.listJoinedTrips();
    expensesFromCache = false;
    const second = await repo.listJoinedTrips();
    expect(second[0]?.expenses[0]?.id).toBe('exp_server');
    expect(expenseFetchCount).toBe(2);
  });

  it('keeps subscribeAuthUid and getFeatureFlags strictly zero-init / wipe-safe and treats fromCache as non-authoritative', async () => {
    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);

    // Zero-init: neither subscribeAuthUid nor getFeatureFlags calls initializeApp when no runtime exists
    const receivedUids: Array<string | null> = [];
    const unsub = repo.subscribeAuthUid!((uid) => receivedUids.push(uid));
    expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();
    expect(await repo.getFeatureFlags!()).toBeNull();
    expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();

    // Once runtime initializes via normal auth flow, getFeatureFlags uses getDocFromServer cleanly
    firebaseMocks.authState.currentUser = {
      uid: 'uid_flags_1',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
      providerData: [{ providerId: 'password' }],
    };
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
    await repo.getAccountStatus();
    expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);

    firebaseMocks.getDocFromServer.mockResolvedValueOnce({
      exists: () => true,
      metadata: { fromCache: true },
      data: () => ({ revision: 7, allowUrlOverrides: true, flags: { guestMode: true } }),
    });
    const cachedSnap = await repo.getFeatureFlags!();
    expect(cachedSnap?.fromCache).toBe(true);

    firebaseMocks.getDocFromServer.mockResolvedValueOnce({
      exists: () => true,
      metadata: { fromCache: false },
      data: () => ({
        revision: 3,
        updatedAtIso: '2026-12-20T10:00:00.000Z',
        allowUrlOverrides: false,
        flags: { guestMode: true },
      }),
    });
    const serverSnap = await repo.getFeatureFlags!();
    expect(serverSnap).toEqual({
      fromCache: false,
      config: {
        revision: 3,
        updatedAtIso: '2026-12-20T10:00:00.000Z',
        allowUrlOverrides: false,
        flags: makeFeatureFlags(),
      },
    });

    // After wipeAndSignOut, subscribeAuthUid receives null and getFeatureFlags/setFeatureFlags fail closed without re-init
    await repo.wipeAndSignOut();
    expect(receivedUids[receivedUids.length - 1]).toBeNull();
    expect(await repo.getFeatureFlags!()).toBeNull();
    await expect(
      repo.setFeatureFlags!({
        expectedRevision: 3,
        allowUrlOverrides: true,
        flags: makeFeatureFlags({ guestMode: false }),
      }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
    expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.signInAnonymously).not.toHaveBeenCalled();
    unsub();
  });

  it('maps feature_flags_revision_conflict and orders resource-exhausted billing/rate-limit checks before member caps', () => {
    expect(
      mapFirebaseCallableError({
        code: 'functions/failed-precondition',
        message: 'feature_flags_revision_conflict',
      }).code,
    ).toBe('FLAGS_REVISION_CONFLICT');

    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'Service temporarily paused by automated billing protection.',
      }).code,
    ).toBe('NETWORK_ERROR');

    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'Too many requests in a short window. Please wait a minute and try again.',
      }).code,
    ).toBe('AUTH_RATE_LIMITED');

    // "50,000 daily read cap" must NOT misclassify as MAX_TRIP_MEMBERS_REACHED
    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'Exceeded 50,000 daily read cap.',
      }).code,
    ).not.toBe('MAX_TRIP_MEMBERS_REACHED');

    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'Trip has reached the maximum of 50 active members.',
      }).code,
    ).toBe('MAX_TRIP_MEMBERS_REACHED');
  });

  it('preserves legacy anonymous savedPayments on unrelated profile writes while allowing explicit clear and blocking new non-empty create (R1-05)', () => {
    const legacyIban = { iban: 'SK8911000000002612345678', holderName: 'Adam Demo' };
    expect(
      resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller: true,
        docExists: true,
        currentSavedPayments: legacyIban,
        nextSavedPayments: legacyIban,
      }),
    ).toEqual(legacyIban);
    expect(
      resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller: true,
        docExists: true,
        currentSavedPayments: legacyIban,
        nextSavedPayments: {},
      }),
    ).toEqual({});
    expect(
      resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller: true,
        docExists: false,
        currentSavedPayments: {},
        nextSavedPayments: legacyIban,
      }),
    ).toEqual({});
    expect(
      resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller: true,
        docExists: true,
        currentSavedPayments: legacyIban,
        nextSavedPayments: { ...legacyIban, holderName: 'Mutated' },
      }),
    ).toEqual(legacyIban);
    expect(
      resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller: false,
        docExists: true,
        currentSavedPayments: {},
        nextSavedPayments: legacyIban,
      }),
    ).toEqual(legacyIban);
  });

  it('initializes Auth via initializeAuth without popupRedirectResolver and falls back to getAuth on duplicate init', async () => {
    firebaseMocks.authState.currentUser = {
      uid: 'uid_init_auth',
      isAnonymous: true,
      providerData: [],
      email: null,
    };
    firebaseMocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ uid: 'uid_init_auth', displayName: 'Guest' }),
    });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.getAccountStatus();

    expect(firebaseMocks.initializeAuth).toHaveBeenCalledTimes(1);
    const [appArg, optionsArg] = firebaseMocks.initializeAuth.mock.calls[0] as unknown as [
      unknown,
      Record<string, unknown>,
    ];
    expect(appArg).toBe(firebaseMocks.appMock);
    expect(optionsArg).toEqual({
      persistence: [
        firebaseMocks.indexedDBLocalPersistence,
        firebaseMocks.browserLocalPersistence,
        firebaseMocks.browserSessionPersistence,
      ],
    });
    expect('popupRedirectResolver' in optionsArg).toBe(false);

    // Wipe runtime to force re-init and verify duplicate-init error falls back to getAuth
    await repo.wipeAndSignOut();
    firebaseMocks.getApps.mockReturnValueOnce([]);
    firebaseMocks.initializeAuth.mockImplementationOnce(() => {
      throw new Error('auth/already-initialized');
    });
    firebaseMocks.authState.currentUser = {
      uid: 'uid_init_auth_2',
      isAnonymous: true,
      providerData: [],
      email: null,
    };
    const repo2 = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo2.getAccountStatus();
    expect(firebaseMocks.getAuth).toHaveBeenCalled();
  });

  it('bounds getAccountStatus profile lookup timeout and resets stalled reads in recoverConnection', async () => {
    vi.useFakeTimers();
    try {
      firebaseMocks.authState.currentUser = {
        uid: 'uid_hung_profile',
        isAnonymous: true,
        providerData: [],
        email: null,
      };
      firebaseMocks.getDoc.mockImplementationOnce(() => new Promise(() => undefined));

      const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
      const statusPromise = repo.getAccountStatus();
      await vi.advanceTimersByTimeAsync(3_600);
      const status = await statusPromise;

      expect(status.uid).toBe('uid_hung_profile');
      expect(status.displayName).toBe('');

      // recoverConnection resets network and resolves true on healthy disable/enable in order
      const callOrder: string[] = [];
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      firebaseMocks.disableNetwork.mockImplementationOnce(async () => {
        callOrder.push('disable');
      });
      firebaseMocks.enableNetwork.mockImplementationOnce(async () => {
        callOrder.push('enable');
      });
      const recovered = await repo.recoverConnection?.();
      expect(recovered).toBe(true);
      expect(callOrder).toEqual(['disable', 'enable']);
      expect(firebaseMocks.disableNetwork).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(1);

      // recoverConnection still calls enableNetwork when disableNetwork rejects
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      firebaseMocks.disableNetwork.mockRejectedValueOnce(new Error('disable failed'));
      expect(await repo.recoverConnection?.()).toBe(true);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(1);

      // recoverConnection issues best-effort enableNetwork if enableNetwork rejects
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockRejectedValueOnce(new Error('enable failed'));
      expect(await repo.recoverConnection?.()).toBe(false);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(2);

      // concurrent recoverConnection calls coalesce to one reset
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      let releaseDisable!: () => void;
      firebaseMocks.disableNetwork.mockImplementationOnce(
        () =>
          new Promise<undefined>((resolve) => {
            releaseDisable = () => resolve(undefined);
          }),
      );
      const c1 = repo.recoverConnection?.();
      const c2 = repo.recoverConnection?.();
      await Promise.resolve();
      await Promise.resolve();
      releaseDisable();
      expect(await Promise.all([c1, c2])).toEqual([true, true]);
      expect(firebaseMocks.disableNetwork).toHaveBeenCalledTimes(1);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(1);

      // synchronous throw in disableNetwork never wedges inFlightRecoverPromise for later retries
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      firebaseMocks.disableNetwork.mockImplementationOnce(() => {
        throw new Error('sync disable throw');
      });
      expect(await repo.recoverConnection?.()).toBe(true);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(1);
      // Subsequent call starts fresh rather than reusing a stuck settled promise
      expect(await repo.recoverConnection?.()).toBe(true);
      expect(firebaseMocks.disableNetwork).toHaveBeenCalledTimes(2);

      // recoverConnection returns false if disableNetwork itself hangs past 5s
      firebaseMocks.disableNetwork.mockClear();
      firebaseMocks.enableNetwork.mockClear();
      firebaseMocks.disableNetwork.mockImplementationOnce(() => new Promise(() => undefined));
      const hungRecoverPromise = repo.recoverConnection?.();
      await vi.advanceTimersByTimeAsync(5_100);
      expect(await hungRecoverPromise).toBe(false);
      expect(firebaseMocks.enableNetwork).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('F-01/F-02: removes stale [id^="fire_app_check_"] DOM containers during wipeAndSignOut and before re-initializing App Check', async () => {
    const prodConfig = {
      ...TEST_FIREBASE_CONFIG,
      useEmulator: false,
      appId: '1:000000000000:web:synthetic0001',
      recaptchaSiteKey: 'synthetic-recaptcha-site-key-test',
    };

    // Simulate `@firebase/app-check` appending `<div id="fire_app_check_[DEFAULT]">` and
    // Google reCAPTCHA throwing if a duplicate container with the same ID already exists.
    const renderedElements = new Set<Element>();
    firebaseMocks.initializeAppCheck.mockImplementation((app: { name: string }) => {
      const divId = `fire_app_check_${app.name}`;
      const div = document.createElement('div');
      div.id = divId;
      document.body.appendChild(div);
      const target = document.getElementById(divId);
      if (!target || renderedElements.has(target)) {
        throw new Error('reCAPTCHA has already been rendered in this element');
      }
      renderedElements.add(target);
    });

    const userA = makeFirebaseUser({ uid: 'uid_appcheck_a', isAnonymous: true });
    firebaseMocks.authState.currentUser = userA;
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(prodConfig);
    await repo.getAccountStatus();
    expect(document.querySelectorAll('[id^="fire_app_check_"]').length).toBe(1);

    await repo.wipeAndSignOut();
    expect(document.querySelectorAll('[id^="fire_app_check_"]').length).toBe(0);
    expect(firebaseMocks.terminate).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.clearIndexedDbPersistence).toHaveBeenCalledTimes(1);
    expect(firebaseMocks.deleteApp).toHaveBeenCalledTimes(1);

    // Re-init in the same tab must render into a brand-new element without throwing
    firebaseMocks.authState.currentUser = makeFirebaseUser({
      uid: 'uid_appcheck_b',
      isAnonymous: true,
    });
    await expect(repo.getAccountStatus()).resolves.toMatchObject({ uid: 'uid_appcheck_b' });
    expect(document.querySelectorAll('[id^="fire_app_check_"]').length).toBe(1);
  });

  it('F-04: sibling-tab wipe-requested broadcast signs out auth BEFORE terminate/deleteApp and removes App Check container', async () => {
    const callOrder: string[] = [];
    firebaseMocks.signOut.mockImplementationOnce(async () => {
      callOrder.push('signOut');
      firebaseMocks.authState.currentUser = null;
    });
    firebaseMocks.terminate.mockImplementationOnce(async () => {
      callOrder.push('terminate');
    });
    firebaseMocks.deleteApp.mockImplementationOnce(async () => {
      callOrder.push('deleteApp');
    });

    const origBroadcastChannel = globalThis.BroadcastChannel;
    const channels: Array<{ onmessage: ((ev: MessageEvent) => void) | null }> = [];
    class CaptureBroadcastChannel {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor() {
        channels.push(this);
      }
      postMessage() {}
      close() {}
    }
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: CaptureBroadcastChannel,
    });

    const staleDiv = document.createElement('div');
    staleDiv.id = 'fire_app_check_sibling';
    document.body.appendChild(staleDiv);

    try {
      firebaseMocks.authState.currentUser = makeFirebaseUser({
        uid: 'uid_sibling_a',
        isAnonymous: false,
        email: 'user@example.com',
      });
      firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

      const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
      await repo.getAccountStatus();
      expect(channels.length).toBeGreaterThan(0);

      // Simulate another tab broadcasting a fresh wipe-requested (< 1s old)
      channels[0]!.onmessage?.({
        data: { type: 'wipe-requested', senderTabId: 'different_tab_id', atMs: Date.now() },
      } as MessageEvent);

      await vi.waitFor(() => {
        expect(callOrder).toEqual(['signOut', 'terminate', 'deleteApp']);
      });
      expect(document.getElementById('fire_app_check_sibling')).toBeNull();
    } finally {
      staleDiv.remove();
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: origBroadcastChannel,
      });
    }
  });

  it('F-07: blocks overlapping getOrInitRuntime() calls while wipeAndSignOut() is still tearing down', async () => {
    firebaseMocks.authState.currentUser = makeFirebaseUser({ uid: 'uid_f07', isAnonymous: true });
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    await repo.getAccountStatus();

    let releaseDeleteApp!: () => void;
    firebaseMocks.deleteApp.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          releaseDeleteApp = () => resolve(undefined);
        }),
    );

    const wipePromise = repo.wipeAndSignOut();
    await vi.waitFor(() => {
      expect(firebaseMocks.deleteApp).toHaveBeenCalledTimes(1);
    });

    // While wipeAndSignOut is mid-teardown, getAccountStatus must reject instead of picking up a dying app
    await expect(repo.getAccountStatus()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    releaseDeleteApp();
    await wipePromise;
  });

  it('Internal-P1: subscribeToAuthChanges obeys zero-init invariant before boot and after wipeAndSignOut', async () => {
    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    const listener = vi.fn();

    // Cold subscription before any runtime exists must NOT initialize FirebaseApp
    const unsub1 = repo.subscribeToAuthChanges!(listener);
    expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();

    // Starting a runtime attaches onAuthStateChanged once; initial snapshot does not fire listener
    let capturedAuthCb: ((user: Record<string, unknown> | null) => void) | null = null;
    firebaseMocks.onAuthStateChanged.mockImplementation(((
      _auth: unknown,
      cb: (user: Record<string, unknown> | null) => void,
    ) => {
      capturedAuthCb = cb;
      return vi.fn();
    }) as never);

    const user1 = makeFirebaseUser({ uid: 'uid_sub_1', isAnonymous: true });
    firebaseMocks.authState.currentUser = user1;
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });
    await repo.getAccountStatus();
    expect(firebaseMocks.initializeApp).toHaveBeenCalledTimes(1);

    capturedAuthCb!(user1);
    expect(listener).not.toHaveBeenCalled();

    // Subsequent transition to a different user notifies the subscriber
    const user2 = makeFirebaseUser({
      uid: 'uid_sub_2',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    capturedAuthCb!(user2);
    expect(listener).toHaveBeenCalledTimes(1);

    // After wipeAndSignOut, re-subscribing must NOT resurrect FirebaseApp
    await repo.wipeAndSignOut();
    unsub1();
    firebaseMocks.initializeApp.mockClear();

    const unsub2 = repo.subscribeToAuthChanges!(listener);
    expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();
    unsub2();
  });

  it('F-12: revokeBrowserPushSubscription skips messaging import when no push state/subscription exists and binds scoped SW registration when present', async () => {
    const { revokeBrowserPushSubscription } = await import('../sync/firebaseRepository');
    const importSpy = vi.fn();
    const originalSw = navigator.serviceWorker;

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn(async () => undefined),
      },
    });

    try {
      const fakeApp = {} as Parameters<typeof revokeBrowserPushSubscription>[0];
      const skipped = await revokeBrowserPushSubscription(fakeApp, importSpy);
      expect(skipped).toEqual({ sdkRevoked: false, w3cUnsubscribed: false });
      expect(importSpy).not.toHaveBeenCalled();

      // When a scoped SW registration + active subscription exists, attach swRegistration before deleteToken
      const expectedScope = new URL('/', window.location.origin).href;
      const unsubscribeSpy = vi.fn(async () => true);
      const fakeReg = {
        scope: expectedScope,
        pushManager: {
          getSubscription: vi.fn(async () => ({ unsubscribe: unsubscribeSpy })),
        },
      };
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: vi.fn(async () => fakeReg),
        },
      });

      const messagingInstance: { swRegistration?: unknown } = {};
      const deleteTokenSpy = vi.fn(async (inst: { swRegistration?: unknown }) => {
        expect(inst.swRegistration).toBe(fakeReg);
        return true;
      });
      const active = await revokeBrowserPushSubscription(
        fakeApp,
        async () =>
          ({
            isSupported: async () => true,
            getMessaging: () => messagingInstance,
            deleteToken: deleteTokenSpy,
          }) as unknown as typeof import('firebase/messaging'),
      );
      expect(active).toEqual({ sdkRevoked: true, w3cUnsubscribed: true });
      expect(deleteTokenSpy).toHaveBeenCalledTimes(1);
      expect(unsubscribeSpy).toHaveBeenCalledTimes(1);

      // P2-3: Without a scoped SW registration, deleteToken must NOT run even when hasStoredPushState=true
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: vi.fn(async () => undefined),
        },
      });
      const importWithoutSwSpy = vi.fn();
      const withoutSw = await revokeBrowserPushSubscription(fakeApp, importWithoutSwSpy, {
        hasStoredPushState: true,
      });
      expect(withoutSw).toEqual({ sdkRevoked: false, w3cUnsubscribed: false });
      expect(importWithoutSwSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: originalSw,
      });
    }
  });

  it('R2 P1-1 / P3-1: stale sibling wipe broadcast (>1s old) skips signOut while fencing teardown and running terminate/deleteApp', async () => {
    const callOrder: string[] = [];
    firebaseMocks.signOut.mockImplementation(async () => {
      callOrder.push('signOut');
    });
    firebaseMocks.terminate.mockImplementationOnce(async () => {
      callOrder.push('terminate');
    });
    let releaseDeleteApp!: () => void;
    firebaseMocks.deleteApp.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          callOrder.push('deleteApp');
          releaseDeleteApp = () => resolve(undefined);
        }),
    );

    const origBroadcastChannel = globalThis.BroadcastChannel;
    const channels: Array<{ onmessage: ((ev: MessageEvent) => void) | null }> = [];
    class CaptureBroadcastChannel {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor() {
        channels.push(this);
      }
      postMessage() {}
      close() {}
    }
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: CaptureBroadcastChannel,
    });

    try {
      firebaseMocks.authState.currentUser = makeFirebaseUser({
        uid: 'uid_stale_sibling',
        isAnonymous: false,
        email: 'user@example.com',
      });
      firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

      const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
      await repo.getAccountStatus();

      // Deliver a 9-second-old wipe broadcast (simulating a suspended background tab waking after User B signed in)
      channels[0]!.onmessage?.({
        data: {
          type: 'wipe-requested',
          senderTabId: 'different_tab_id',
          atMs: Date.now() - 9_000,
        },
      } as MessageEvent);

      await vi.waitFor(() => {
        expect(callOrder).toEqual(['terminate', 'deleteApp']);
      });
      // Overlapping call while sibling teardown is in flight must be fenced
      await expect(repo.getAccountStatus()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

      releaseDeleteApp();
      await vi.waitFor(async () => {
        await expect(repo.getAccountStatus()).resolves.toMatchObject({ uid: 'uid_stale_sibling' });
      });
      expect(callOrder).not.toContain('signOut');
    } finally {
      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: origBroadcastChannel,
      });
    }
  });

  it('R2 P2-1: cold-boot-then-subscribe before authStateReady does not fire a spurious auth-change refresh on restored user', async () => {
    let capturedAuthCb: ((user: Record<string, unknown> | null) => void) | null = null;
    firebaseMocks.onAuthStateChanged.mockImplementation(((
      _auth: unknown,
      cb: (user: Record<string, unknown> | null) => void,
    ) => {
      capturedAuthCb = cb;
      return vi.fn();
    }) as never);

    let resolveAuthReady!: () => void;
    firebaseMocks.authMock.authStateReady.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          resolveAuthReady = () => resolve(undefined);
        }),
    );
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);

    // 1. Boot starts runtime while currentUser is still null (production order!)
    const bootPromise = repo.getAccountStatus();
    // 2. React effect subscribes to auth changes before authStateReady resolves
    const listener = vi.fn();
    const unsub = repo.subscribeToAuthChanges!(listener);

    // 3. Auth SDK restores User A via initial onAuthStateChanged snapshot
    const restoredUser = makeFirebaseUser({
      uid: 'uid_cold_boot_a',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    firebaseMocks.authState.currentUser = restoredUser;
    capturedAuthCb!(restoredUser);
    resolveAuthReady();
    await bootPromise;

    // Initial restored user snapshot must be treated as baseline -> 0 spurious refreshes
    expect(listener).not.toHaveBeenCalled();

    // Subsequent real user transition DOES notify
    const nextUser = makeFirebaseUser({
      uid: 'uid_cold_boot_b',
      isAnonymous: false,
      email: 'test@example.com',
      emailVerified: true,
    });
    capturedAuthCb!(nextUser);
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('R2 P2-2(b): late joinTrip response arriving after wipeAndSignOut aborts without writing invite secret or recreating app', async () => {
    let resolveRpc!: (val: { data: Record<string, unknown> }) => void;
    firebaseMocks.httpsCallable.mockImplementationOnce(
      () =>
        vi.fn(
          () =>
            new Promise<{ data: Record<string, unknown> }>((resolve) => {
              resolveRpc = resolve;
            }),
        ) as never,
    );

    const userA = makeFirebaseUser({
      uid: 'uid_late_join_a',
      isAnonymous: false,
      email: 'user@example.com',
      emailVerified: true,
    });
    firebaseMocks.authState.currentUser = userA;
    firebaseMocks.getDoc.mockResolvedValue({ exists: () => false });

    const repo = createFirebaseRepository(TEST_FIREBASE_CONFIG);
    const joinPromise = repo.joinTrip({
      tripId: 'trip_late_wipe',
      inviteSecret: 'test-invite-aaa',
      newNickname: 'Alice',
    });

    await vi.waitFor(() => {
      expect(typeof resolveRpc).toBe('function');
    });

    // User wipes the device while joinTrip RPC is still pending
    await repo.wipeAndSignOut();
    firebaseMocks.initializeApp.mockClear();

    // Late RPC response arrives after wipe -> must reject without writing localStorage or re-initializing app
    resolveRpc({
      data: {
        tripId: 'trip_late_wipe',
        memberId: 'mem_late_1',
        tripName: 'Late Wipe Trip',
        member: {
          id: 'mem_late_1',
          nickname: 'Alice',
          accountOwnerUid: 'uid_late_join_a',
        },
      },
    });

    await expect(joinPromise).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(window.localStorage.getItem('rm_invite_trip_late_wipe')).toBeNull();
    expect(firebaseMocks.initializeApp).not.toHaveBeenCalled();
  });
});
