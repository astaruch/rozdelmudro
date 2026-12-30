import 'fake-indexeddb/auto';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import {
  clearAllOutboxMutations,
  clearMatchingWebStorage,
  enqueueOutboxMutation,
  getOutboxMutationsForTrip,
  LOCAL_TAB_ID,
  markOutboxConflict,
  markOutboxSyncing,
  resolveOutboxConflict,
  WIPE_BROADCAST_CHANNEL_NAME,
  wipeAllLocalData,
} from '../storage';
import { drainTripOutbox } from '../sync/outboxDrainer';
import {
  readPendingExpenseDeepLink,
  readPendingInviteSession,
  savePendingExpenseDeepLink,
  savePendingInviteSession,
} from '../sync/hashRouter';
import { createLocalRepository, DEFAULT_NOTIFICATION_PREFERENCES } from '../sync/localRepository';
import {
  AUTH_TRANSITION_REFRESH_TIMEOUT_MS,
  BOOT_TIMEOUT_MS,
  getManualSyncStorageKey,
  GUEST_HOME_ENTERED_SESSION_KEY,
  INVITE_ACCOUNT_TIMEOUT_MS,
  SyncProvider,
  useSync,
  type SyncContextValue,
} from '../sync/SyncContext';
import {
  SyncEngineError,
  type JoinedTripOverview,
  type PreviewInviteResult,
  type SyncAccountStatus,
  type TripRepository,
} from '../sync/types';

function makeOverview(tripId: string, name: string, uid = 'uid_1'): JoinedTripOverview {
  const nowIso = '2026-06-01T10:00:00.000Z';
  return {
    trip: {
      id: tripId,
      name,
      baseCurrency: 'EUR',
      adminUids: [uid],
      allowedUids: [uid],
      isSettled: false,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    members: [
      {
        id: 'm_1',
        nickname: 'Adam',
        claimedByUids: [uid],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: nowIso,
      },
    ],
    expenses: [],
    myMemberId: 'm_1',
    isAdmin: true,
  };
}

function makePreview(tripId: string, claimedByMe = false): PreviewInviteResult {
  return {
    tripId,
    tripName: 'Taliansko 2026',
    baseCurrency: 'EUR',
    isSettled: false,
    members: [
      {
        id: 'm_1',
        nickname: 'Adam',
        isClaimed: true,
        isLocked: false,
        isClaimedByMe: claimedByMe,
        protectionMode: 'open',
        isInUse: true,
      },
      {
        id: 'm_2',
        nickname: 'Petra',
        isClaimed: false,
        isLocked: false,
        isClaimedByMe: false,
        protectionMode: 'open',
        isInUse: false,
      },
    ],
  };
}

function createFirebaseMockRepo(overrides: Partial<TripRepository> = {}): TripRepository {
  const base = createLocalRepository({ uidOverride: 'uid_fb_base' });
  return {
    ...base,
    mode: 'firebase',
    isApprovalGateActive: true,
    getCurrentUid: () => 'uid_fb_1',
    getAccountStatus: async () => ({
      uid: 'uid_fb_1',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Adam',
      email: 'adam@example.com',
      emailVerified: true,
    }),
    listJoinedTrips: async () => [],
    listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
    listMyTripRequests: async () => [],
    listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
    getSavedPaymentTemplate: async () => ({}),
    getNotificationPreferences: async () => ({
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    }),
    getPushStatus: async () => ({ enabled: false }),
    previewInvite: async (tripId) => makePreview(tripId, false),
    signInEmailAccount: async (email) => ({
      uid: 'uid_signed_in',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Signed User',
      email,
      emailVerified: true,
    }),
    captureAnonymousIdTokenForTransfer: async () => 'synthetic_anon_transfer_token_1234567890',
    transferAnonymousSessionClaims: async (_token, ids) => ids,
    wipeAndSignOut: async () => wipeAllLocalData(),
    ...overrides,
  };
}

function renderSyncProbe(repo: TripRepository) {
  const holder: { current: SyncContextValue | null } = { current: null };
  function Probe() {
    holder.current = useSync();
    return null;
  }
  const rendered = render(
    <I18nProvider initialLocale="sk">
      <SyncProvider repository={repo}>
        <Probe />
      </SyncProvider>
    </I18nProvider>,
  );
  return { holder, ...rendered };
}

describe('Branch 2 Slice 2B-1 — Sync & Auth Safety Layer (Firebase Mode)', () => {
  beforeEach(async () => {
    clearMatchingWebStorage(window.localStorage);
    clearMatchingWebStorage(window.sessionStorage);
    await clearAllOutboxMutations().catch(() => undefined);
    window.history.replaceState(null, '', '/#/');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('decouples fast boot from slow/failing adminCheckStatus (never triggers Degraded Home or clears adminPendingRequests)', async () => {
    let resolveAdmin!: (val: { isPlatformAdmin: boolean; requests: [] }) => void;
    let adminCallCount = 0;
    const listAdminSpy = vi.fn(() => {
      adminCallCount += 1;
      if (adminCallCount === 1) {
        return new Promise<{ isPlatformAdmin: boolean; requests: [] }>((resolve) => {
          resolveAdmin = resolve;
        });
      }
      return Promise.reject(new SyncEngineError('NETWORK_ERROR', 'Admin function cold fail'));
    });

    const repo = createFirebaseMockRepo({
      listAdminTripRequests: listAdminSpy,
    });

    const { holder } = renderSyncProbe(repo);

    // Fast core settles into bootPhase='ready' immediately while adminCheckStatus stays 'pending'
    await waitFor(() => {
      expect(holder.current?.bootPhase).toBe('ready');
      expect(holder.current?.accountStatus).toBe('resolved');
    });
    expect(holder.current?.supportsAccountLinking).toBe(true);
    expect(holder.current?.adminCheckStatus).toBe('pending');
    expect(holder.current?.account.isPlatformAdmin).toBeUndefined();

    // Resolve initial admin check as admin
    await act(async () => {
      resolveAdmin({ isPlatformAdmin: true, requests: [] });
    });
    await waitFor(() => {
      expect(holder.current?.adminCheckStatus).toBe('resolved');
      expect(holder.current?.account.isPlatformAdmin).toBe(true);
    });

    // Subsequent admin refresh failure marks adminCheckStatus='failed' without flipping bootPhase to degraded
    await act(async () => {
      await holder.current!.refreshAdminRequests();
    });
    expect(holder.current?.adminCheckStatus).toBe('failed');
    expect(holder.current?.bootPhase).toBe('ready');
    expect(holder.current?.account.isPlatformAdmin).toBe(true);
  });

  it('handles Row 5 booting -> Row 8 degraded (cache-only empty, timeout, coalescing retryBoot, and online/resume recovery)', async () => {
    let mode: 'cache-empty' | 'server-ok' = 'cache-empty';
    const tripsSpy = vi.fn(async () =>
      mode === 'cache-empty'
        ? { trips: [], source: 'cache' as const }
        : { trips: [makeOverview('trip_1', 'Alpy', 'uid_fb_1')], source: 'server' as const },
    );
    const adminSpy = vi.fn(async () => ({ isPlatformAdmin: false, requests: [] }));

    const repo = createFirebaseMockRepo({
      listJoinedTripsWithMeta: tripsSpy,
      listAdminTripRequests: adminSpy,
    });

    const { holder } = renderSyncProbe(repo);

    // Cache-only empty trips -> Row 8 Degraded Home (never silent W2 empty screen)
    await waitFor(() => {
      expect(holder.current?.bootPhase).toBe('degraded');
      expect(holder.current?.signedInTripsConfirmed).toBe(false);
    });

    // Recover network -> online event auto-retries boot and forces admin check
    mode = 'server-ok';
    adminSpy.mockClear();
    tripsSpy.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(holder.current?.bootPhase).toBe('ready');
      expect(holder.current?.signedInTripsConfirmed).toBe(true);
      expect(holder.current?.trips).toHaveLength(1);
    });
    expect(adminSpy).toHaveBeenCalledWith({ force: true });

    // Ensure any online-triggered retryBoot() tail (inbox/outbox IndexedDB reads) has cleared
    // inFlightRetryBootRef before testing two fresh concurrent retryBoot() calls.
    await act(async () => {
      await holder.current!.retryBoot();
    });

    // Coalescing retryBoot(): two concurrent calls execute only one refresh
    tripsSpy.mockClear();
    let releaseRetry: (() => void) | undefined;
    tripsSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRetry = () =>
            resolve({ trips: [makeOverview('trip_1', 'Alpy', 'uid_fb_1')], source: 'server' });
        }),
    );

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = holder.current!.retryBoot();
      p2 = holder.current!.retryBoot();
    });
    await waitFor(() => {
      expect(tripsSpy).toHaveBeenCalledTimes(1);
      expect(releaseRetry).toBeDefined();
    });
    await act(async () => {
      releaseRetry?.();
      await Promise.all([p1, p2]);
    });
    expect(tripsSpy).toHaveBeenCalledTimes(1);
  });

  it('transitions hung cold boot from booting to degraded after BOOT_TIMEOUT_MS', async () => {
    // All cloud timeout budgets must exceed Firestore SDK's 10_000 ms ONLINE_STATE_TIMEOUT_MS
    expect(BOOT_TIMEOUT_MS).toBeGreaterThan(10_000);
    expect(INVITE_ACCOUNT_TIMEOUT_MS).toBeGreaterThan(10_000);
    expect(AUTH_TRANSITION_REFRESH_TIMEOUT_MS).toBeGreaterThan(10_000);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => '',
      getAccountStatus: () => new Promise<SyncAccountStatus>(() => {}),
      listJoinedTripsWithMeta: () => new Promise(() => {}),
    });

    const { holder } = renderSyncProbe(repo);
    expect(holder.current?.bootPhase).toBe('booting');
    expect(holder.current?.accountStatus).toBe('unresolved');

    await act(async () => {
      vi.advanceTimersByTime(BOOT_TIMEOUT_MS + 50);
    });
    expect(holder.current?.bootPhase).toBe('degraded');
    expect(holder.current?.accountStatus).toBe('failed');
  });

  it('distinguishes first-visit AUTH_ERROR (Degraded) from prior-session revocation (Row 4 isNoSession suppressing retries)', async () => {
    // 1. First visit with zero prior session -> Degraded (NOT authRevokedNoSession)
    const firstVisitRepo = createFirebaseMockRepo({
      getCurrentUid: () => '',
      getAccountStatus: async () => {
        throw new SyncEngineError('AUTH_ERROR', 'Offline anon sign-in failed');
      },
    });
    const first = renderSyncProbe(firstVisitRepo);
    await waitFor(() => {
      expect(first.holder.current?.bootPhase).toBe('degraded');
    });
    expect(first.holder.current?.authRevokedNoSession).toBe(false);
    expect(first.holder.current?.isNoSession).toBe(false);
    first.unmount();

    // 2. Prior active session subsequently revoked -> Row 4 authRevokedNoSession=true, clears trips, blocks online retries
    let currentUid = 'uid_prev_active';
    let revoked = false;
    const getAccountSpy = vi.fn(async (): Promise<SyncAccountStatus> => {
      if (revoked) {
        currentUid = '';
        throw new SyncEngineError('ACCOUNT_DISABLED', 'User disabled');
      }
      return {
        uid: currentUid,
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'adam@example.com',
        emailVerified: true,
      };
    });
    const priorRepo = createFirebaseMockRepo({
      getCurrentUid: () => currentUid,
      getAccountStatus: getAccountSpy,
      listJoinedTripsWithMeta: async () => ({
        trips: [makeOverview('trip_stale', 'Stale Trip', 'uid_prev_active')],
        source: 'server',
      }),
      signInEmailAccount: async (email) => {
        revoked = false;
        currentUid = 'uid_relogged_in';
        return {
          uid: currentUid,
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Adam',
          email,
          emailVerified: true,
        };
      },
    });

    const second = renderSyncProbe(priorRepo);
    await waitFor(() => {
      expect(second.holder.current?.trips).toHaveLength(1);
    });

    revoked = true;
    await act(async () => {
      await second.holder.current!.refreshAll();
    });
    expect(second.holder.current?.authRevokedNoSession).toBe(true);
    expect(second.holder.current?.isNoSession).toBe(true);
    expect(second.holder.current?.trips).toEqual([]);

    // Online & visibilitychange retries must be completely silenced while revoked
    getAccountSpy.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(getAccountSpy).not.toHaveBeenCalled();

    // Logging in from revoked state bypasses guest-trip pre-read and succeeds cleanly
    await act(async () => {
      const outcome = await second.holder.current!.signInEmailAccount(
        'adam@example.com',
        'ValidPassword14!',
      );
      expect(outcome.requiresMergeDecision).toBe(false);
    });
    expect(second.holder.current?.authRevokedNoSession).toBe(false);
    expect(second.holder.current?.isNoSession).toBe(false);
  });

  it('fails closed on active anonymous guest signInEmailAccount when trips are unverified or token unavailable, and tracks authTransition', async () => {
    let activeUid = 'uid_anon_1';
    let tripsMode: 'cache' | 'server' = 'cache';
    let tokenValue: string | null = null;
    const signInSpy = vi.fn(async (email: string): Promise<SyncAccountStatus> => {
      activeUid = 'uid_email_2';
      return {
        uid: activeUid,
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Petra',
        email,
        emailVerified: true,
      };
    });

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_anon_1'
          ? {
              uid: 'uid_anon_1',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_email_2',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Petra',
              email: 'petra@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () =>
        tripsMode === 'cache'
          ? { trips: [makeOverview('trip_guest', 'Guest Trip', 'uid_anon_1')], source: 'cache' }
          : {
              trips:
                activeUid === 'uid_anon_1'
                  ? [makeOverview('trip_guest', 'Guest Trip', 'uid_anon_1')]
                  : [],
              source: 'server',
            },
      captureAnonymousIdTokenForTransfer: async () => tokenValue,
      signInEmailAccount: signInSpy,
    });

    const { holder } = renderSyncProbe(repo);
    await waitFor(() => {
      expect(holder.current?.account.uid).toBe('uid_anon_1');
    });

    // 1. Cache-only guest trips -> fail closed with GUEST_TRIPS_UNVERIFIED (repository.signInEmailAccount never called!)
    await expect(
      holder.current!.signInEmailAccount('petra@example.com', 'ValidPassword14!'),
    ).rejects.toMatchObject({ code: 'GUEST_TRIPS_UNVERIFIED' });
    expect(signInSpy).not.toHaveBeenCalled();
    expect(holder.current?.authTransition).toBe(false);

    // 2. Server-confirmed guest trips but null transfer token -> fail closed with GUEST_TRANSFER_TOKEN_UNAVAILABLE
    tripsMode = 'server';
    tokenValue = null;
    await expect(
      holder.current!.signInEmailAccount('petra@example.com', 'ValidPassword14!'),
    ).rejects.toMatchObject({ code: 'GUEST_TRANSFER_TOKEN_UNAVAILABLE' });
    expect(signInSpy).not.toHaveBeenCalled();

    // 3. Valid transfer token -> enters pendingAnonymousTransfer and blocks acceptInvite with TRANSFER_CONSENT_REQUIRED
    tokenValue = 'valid_anon_id_token_1234567890abcdef';
    await act(async () => {
      const res = await holder.current!.signInEmailAccount('petra@example.com', 'ValidPassword14!');
      expect(res.requiresMergeDecision).toBe(true);
    });
    expect(holder.current?.pendingAnonymousTransfer).not.toBeNull();
    expect(holder.current?.authTransition).toBe(false);
    expect(holder.current?.canReloadSafelyNow()).toBe(false);

    await expect(holder.current!.acceptInvite({ memberId: 'm_2' })).rejects.toMatchObject({
      code: 'TRANSFER_CONSENT_REQUIRED',
    });
  });

  it('preserves active invite & #/t/<tripId> on Step 1b Discard ({ preserveActiveInvite: true }) and refreshes preview on sibling resolved broadcast', async () => {
    // Echoing BroadcastChannel mock to test cross-tab resolved broadcasts
    const channelsByName = new Map<string, Set<MockChannel>>();
    class MockChannel {
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        let set = channelsByName.get(name);
        if (!set) {
          set = new Set();
          channelsByName.set(name, set);
        }
        set.add(this);
      }
      postMessage(data: unknown) {
        for (const ch of channelsByName.get(this.name) ?? []) {
          ch.onmessage?.({ data } as MessageEvent);
        }
      }
      close() {
        channelsByName.get(this.name)?.delete(this);
      }
    }
    vi.stubGlobal('BroadcastChannel', MockChannel);

    let activeUid = 'uid_anon_inv';
    const previewSpy = vi.fn(async (tripId: string) => makePreview(tripId, activeUid !== 'uid_anon_inv'));
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_anon_inv'
          ? {
              uid: 'uid_anon_inv',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_real_user',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Adam',
              email: 'adam@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips:
          activeUid === 'uid_anon_inv'
            ? [makeOverview('trip_inv_1', 'Taliansko 2026', 'uid_anon_inv')]
            : [],
        source: 'server',
      }),
      previewInvite: previewSpy,
      signInEmailAccount: async (email) => {
        activeUid = 'uid_real_user';
        return {
          uid: 'uid_real_user',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Adam',
          email,
          emailVerified: true,
        };
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_inv_1?k=secret_invite_abc123');
    const { holder } = renderSyncProbe(repo);

    await waitFor(() => {
      expect(holder.current?.pendingInvite?.preview?.tripId).toBe('trip_inv_1');
      expect(holder.current?.accountStatus).toBe('resolved');
    });

    // Sign in while anonymous guest has trip_inv_1 -> pendingAnonymousTransfer appears
    await act(async () => {
      const outcome = await holder.current!.signInEmailAccount(
        'adam@example.com',
        'ValidPassword14!',
      );
      expect(outcome.requiresMergeDecision).toBe(true);
    });

    // Step 1b Discard with preserveActiveInvite: true keeps invite + hash + refreshes preview!
    previewSpy.mockClear();
    await act(async () => {
      await holder.current!.completeAnonymousTransfer('discard', { preserveActiveInvite: true });
    });

    expect(holder.current?.pendingAnonymousTransfer).toBeNull();
    expect(holder.current?.pendingInvite?.tripId).toBe('trip_inv_1');
    expect(readPendingInviteSession('trip_inv_1')?.inviteSecret).toBe('secret_invite_abc123');
    expect(window.location.hash).toBe('#/t/trip_inv_1');
    expect(previewSpy).toHaveBeenCalledTimes(1);

    // Sibling-tab 'resolved' broadcast also refreshes pending invite preview
    previewSpy.mockClear();
    await act(async () => {
      const sibling = new MockChannel('rm-auth-transfer');
      sibling.postMessage({ type: 'resolved', targetUid: 'uid_real_user' });
      sibling.close();
    });
    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('implements D6-A wipeDeviceAndSignOut({ preserveActiveInvite: true }) ignoring BroadcastChannel self-echo with zero orphan anon sign-in', async () => {
    const channelsByName = new Map<string, Set<EchoChannel>>();
    class EchoChannel {
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        let set = channelsByName.get(name);
        if (!set) {
          set = new Set();
          channelsByName.set(name, set);
        }
        set.add(this);
      }
      postMessage(data: unknown) {
        for (const ch of channelsByName.get(this.name) ?? []) {
          ch.onmessage?.({ data } as MessageEvent);
        }
      }
      close() {
        channelsByName.get(this.name)?.delete(this);
      }
    }
    vi.stubGlobal('BroadcastChannel', EchoChannel);

    let activeUid = 'uid_account_a';
    const getAccountSpy = vi.fn(async (): Promise<SyncAccountStatus> => ({
      uid: activeUid,
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Account A',
      email: 'a@example.com',
      emailVerified: true,
    }));
    const subscribeAuthSpy = vi.fn(() => () => {});
    const wipeRepoSpy = vi.fn(async () => {
      activeUid = '';
      // Simulate real wipeAllLocalData broadcasting with LOCAL_TAB_ID (which echoes back to this tab!)
      const res = await wipeAllLocalData();
      return { ...res, fullyCleared: false, remainingDbNames: ['firestore/blocked'] };
    });

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: getAccountSpy,
      subscribeToAuthChanges: subscribeAuthSpy,
      previewInvite: async (tripId) => makePreview(tripId, true),
      wipeAndSignOut: wipeRepoSpy,
    });

    savePendingExpenseDeepLink('trip_d6a', 'exp_focus_7');
    window.history.replaceState(null, '', '/#/t/trip_d6a?k=secret_d6a_999999');
    const { holder } = renderSyncProbe(repo);

    await waitFor(() => {
      expect(holder.current?.pendingInvite?.preview?.members[0]?.isClaimedByMe).toBe(true);
    });

    getAccountSpy.mockClear();
    const initialSubCalls = subscribeAuthSpy.mock.calls.length;
    const initialWipeCount = holder.current!.wipeEventCount;

    await act(async () => {
      await holder.current!.wipeDeviceAndSignOut({ preserveActiveInvite: true });
    });

    // Self-echo ignored -> invite preserved, sanitized (isClaimedByMe=false), zero orphan getAccountStatus
    expect(holder.current?.isWipedSession).toBe(true);
    expect(holder.current?.sessionMode).toBe('noSession');
    expect(holder.current?.wipeEventCount).toBe(initialWipeCount + 1);
    expect(getAccountSpy).not.toHaveBeenCalled();
    expect(subscribeAuthSpy.mock.calls.length).toBeGreaterThan(initialSubCalls);
    expect(holder.current?.pendingInvite?.tripId).toBe('trip_d6a');
    expect(holder.current?.pendingInvite?.preview?.members[0]?.isClaimedByMe).toBe(false);
    expect(holder.current?.pendingInvite?.accountSwitchPartialWipe).toBe(true);
    expect(readPendingInviteSession('trip_d6a')?.inviteSecret).toBe('secret_d6a_999999');
    expect(readPendingExpenseDeepLink('trip_d6a')?.expenseId).toBe('exp_focus_7');
    expect(window.location.hash).toBe('#/t/trip_d6a');

    act(() => {
      holder.current!.clearPendingInviteSwitchError();
    });
    expect(holder.current?.pendingInvite?.accountSwitchPartialWipe).toBe(false);

    // True sibling-tab wipe broadcast (different senderTabId) DOES clear the invite & increments wipeEventCount
    const beforeSiblingCount = holder.current!.wipeEventCount;
    await act(async () => {
      const sibling = new EchoChannel(WIPE_BROADCAST_CHANNEL_NAME);
      sibling.postMessage({
        type: 'wipe-requested',
        atMs: Date.now(),
        senderTabId: `${LOCAL_TAB_ID}_other_tab`,
      });
      sibling.close();
    });
    expect(holder.current?.pendingInvite).toBeNull();
    expect(holder.current?.wipeEventCount).toBe(beforeSiblingCount + 1);
    expect(readPendingInviteSession()).toBeNull();

    // Normal wipeDeviceAndSignOut() without preserveActiveInvite also clears rm_pending_invite_v1
    savePendingInviteSession('trip_d6a', 'secret_d6a_999999');
    await act(async () => {
      await holder.current!.wipeDeviceAndSignOut();
    });
    expect(readPendingInviteSession()).toBeNull();
  });

  it('tracks guestHomeEntered persistence, cold invite parallel errors, previewRefreshError, and all 4 cold denied-link branches + post-login auto-open', async () => {
    window.sessionStorage.setItem(GUEST_HOME_ENTERED_SESSION_KEY, '1');
    let activeUid = 'uid_guest_denied';
    let allowTrip = false;
    const overview = makeOverview('trip_secret_9', 'Secret Alps', 'uid_member_ok');

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_guest_denied'
          ? {
              uid: 'uid_guest_denied',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_member_ok',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Member',
              email: 'member@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips: allowTrip ? [overview] : [],
        source: 'server',
      }),
      getTripWorkspace: async (_tripId) => {
        if (!allowTrip) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Not a member');
        }
        return {
          trip: overview.trip,
          members: overview.members,
          allMembers: overview.members,
          subgroups: [],
          paymentProfiles: {},
          expenses: [],
          activity: [],
          myMemberId: 'm_1',
          isAdmin: true,
        };
      },
      signInEmailAccount: async (email) => {
        activeUid = 'uid_member_ok';
        allowTrip = true;
        return {
          uid: 'uid_member_ok',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Member',
          email,
          emailVerified: true,
        };
      },
      wipeAndSignOut: async () => {
        activeUid = '';
        allowTrip = false;
        return wipeAllLocalData();
      },
    });

    // Branch 1: Cold expense permalink denied -> clears hash, stores deniedDeepLink, preserves guestHomeEntered
    window.history.replaceState(null, '', '/#/t/trip_secret_9/e/exp_42');
    const { holder } = renderSyncProbe(repo);

    await waitFor(() => {
      expect(holder.current?.deniedDeepLink).toEqual({
        tripId: 'trip_secret_9',
        expenseId: 'exp_42',
      });
    });
    expect(window.location.hash).toBe('#/');
    expect(holder.current?.guestHomeEntered).toBe(true);

    // Logging into authorized account auto-opens trip_secret_9 / exp_42 and clears deniedDeepLink & guestHomeEntered
    await act(async () => {
      await holder.current!.signInEmailAccount('member@example.com', 'ValidPassword14!');
    });
    await waitFor(() => {
      expect(holder.current?.activeTripId).toBe('trip_secret_9');
      expect(holder.current?.focusedExpenseId).toBe('exp_42');
    });
    expect(holder.current?.deniedDeepLink).toBeNull();
    expect(holder.current?.guestHomeEntered).toBe(false);

    // Branch 2: Post-wipe trip & expense links record deniedDeepLink cleanly with zero repo reads
    await act(async () => {
      await holder.current!.wipeDeviceAndSignOut();
    });
    expect(holder.current?.isWipedSession).toBe(true);

    await act(async () => {
      window.location.hash = '#/t/trip_wiped_1';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => {
      expect(holder.current?.deniedDeepLink).toEqual({ tripId: 'trip_wiped_1' });
    });
    expect(window.location.hash).toBe('#/');

    await act(async () => {
      window.location.hash = '#/t/trip_wiped_2/e/exp_99';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => {
      expect(holder.current?.deniedDeepLink).toEqual({
        tripId: 'trip_wiped_2',
        expenseId: 'exp_99',
      });
    });
    expect(window.location.hash).toBe('#/');
  });

  it('runs cold-invite previewInvite & account resolution in parallel, surfaces previewRefreshError, and gates local initial isPlatformAdmin', async () => {
    // 1. Cold invite invalid-invite error is NEVER blocked by hung getAccountStatus
    const hungAccountRepo = createFirebaseMockRepo({
      getCurrentUid: () => '',
      getAccountStatus: () => new Promise<SyncAccountStatus>(() => {}),
      previewInvite: async () => {
        throw new SyncEngineError('INVALID_INVITE', 'Expired invite');
      },
    });
    window.history.replaceState(null, '', '/#/t/trip_bad_inv?k=bad_secret_123456');
    const bad = renderSyncProbe(hungAccountRepo);
    await waitFor(() => {
      expect(bad.holder.current?.pendingInvite?.loading).toBe(false);
      expect(bad.holder.current?.pendingInvite?.error).toBeInstanceOf(SyncEngineError);
    });
    bad.unmount();

    // 2. Account resolution failure sets accountResolveError and recovers via retryPendingInviteAccountResolution;
    //    previewRefreshError surfaces non-destructively and clears on retryPendingInvitePreviewRefresh
    let failAccount = true;
    let failPreviewRefresh = false;
    let previewCalls = 0;
    const retryRepo = createFirebaseMockRepo({
      getCurrentUid: () => '',
      getAccountStatus: async () => {
        if (failAccount) {
          throw new SyncEngineError('NETWORK_ERROR', 'Account offline');
        }
        return {
          uid: 'uid_recovered_inv',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email: 'eva@example.com',
          emailVerified: true,
        };
      },
      previewInvite: async (tripId) => {
        previewCalls += 1;
        if (failPreviewRefresh) {
          throw new SyncEngineError('NETWORK_ERROR', 'Preview refresh failed');
        }
        return makePreview(tripId, previewCalls > 1);
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_inv_retry?k=secret_retry_123456');
    const r = renderSyncProbe(retryRepo);
    await waitFor(() => {
      expect(r.holder.current?.pendingInvite?.loading).toBe(false);
      expect(r.holder.current?.pendingInvite?.accountResolveError).toBeTruthy();
    });

    failAccount = false;
    await act(async () => {
      await r.holder.current!.retryPendingInviteAccountResolution();
    });
    expect(r.holder.current?.pendingInvite?.accountResolveError).toBeNull();
    expect(r.holder.current?.accountStatus).toBe('resolved');

    // Trigger non-destructive previewRefreshError then retry
    failPreviewRefresh = true;
    await act(async () => {
      const ok = await r.holder.current!.retryPendingInvitePreviewRefresh();
      expect(ok).toBe(false);
    });
    expect(r.holder.current?.pendingInvite?.previewRefreshError).toBeTruthy();
    expect(r.holder.current?.pendingInvite?.preview?.tripId).toBe('trip_inv_retry');

    failPreviewRefresh = false;
    await act(async () => {
      const ok = await r.holder.current!.retryPendingInvitePreviewRefresh();
      expect(ok).toBe(true);
    });
    expect(r.holder.current?.pendingInvite?.previewRefreshError).toBeNull();
    r.unmount();

    // 3. Plain local mode starts bootPhase='ready' with isPlatformAdmin=true; approval-gate local mode does not pre-seed true
    window.history.replaceState(null, '', '/#/');
    const plainLocal = renderSyncProbe(createLocalRepository({ uidOverride: 'uid_plain_local' }));
    expect(plainLocal.holder.current?.supportsAccountLinking).toBe(false);
    expect(plainLocal.holder.current?.bootPhase).toBe('ready');
    expect(plainLocal.holder.current?.account.isPlatformAdmin).toBe(true);
    plainLocal.unmount();

    const gatedLocal = renderSyncProbe(
      createLocalRepository({
        uidOverride: 'uid_gated_guest',
        enforceApprovalGate: true,
        platformAdminUids: ['uid_other_admin'],
      }),
    );
    expect(gatedLocal.holder.current?.supportsAccountLinking).toBe(true);
    await waitFor(() => {
      expect(gatedLocal.holder.current?.bootPhase).toBe('ready');
    });
    expect(gatedLocal.holder.current?.account.isPlatformAdmin).toBe(false);
    gatedLocal.unmount();
  });

  it('R-02: cold-boot revoked session uses hasPersistedSignedInSession to route to authRevokedNoSession and outboxDrainer preserves mismatched-author mutations on PERMISSION_DENIED', async () => {
    // 1. Cold-boot revocation: getCurrentUid() is '' before runtime init, but hasPersistedSignedInSession() is true
    const revokedRepo = createFirebaseMockRepo({
      getCurrentUid: () => '',
      hasPersistedSignedInSession: () => true,
      getAccountStatus: async () => {
        throw new SyncEngineError('AUTH_ERROR', 'Session revoked');
      },
      listJoinedTripsWithMeta: async () => {
        throw new SyncEngineError('AUTH_ERROR', 'Session revoked');
      },
    });
    const r = renderSyncProbe(revokedRepo);
    await waitFor(() => {
      expect(r.holder.current?.authRevokedNoSession).toBe(true);
    });
    expect(r.holder.current?.isNoSession).toBe(true);
    expect(r.holder.current?.bootPhase).toBe('ready');
    r.unmount();

    // 2. Outbox drainer defense-in-depth: PERMISSION_DENIED with mismatched authorUid must requeue, NEVER delete
    const exp = {
      id: 'exp_r02_preserved',
      tripId: 'trip_r02',
      type: 'expense' as const,
      description: 'Offline Dinner',
      originalAmountMinor: 2500,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 2500,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 2500 },
      expenseDate: '2026-06-01',
      revision: 1,
      createdAtIso: '2026-06-01T10:00:00.000Z',
      updatedAtIso: '2026-06-01T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: 'uid_original_owner',
      updatedByMemberId: 'm_1',
      updatedByUid: 'uid_original_owner',
      isDeleted: false,
    };
    await enqueueOutboxMutation({
      opId: 'op_r02_preserve',
      tripId: 'trip_r02',
      expenseId: exp.id,
      authorUid: 'uid_original_owner',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });
    const mismatchedRepo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_new_anon_session',
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Not in allowedUids');
      },
    });
    const drainReport = await drainTripOutbox('trip_r02', mismatchedRepo);
    expect(drainReport.errors).toHaveLength(1);
    const remaining = await getOutboxMutationsForTrip('trip_r02');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.status).toBe('queued');
    expect(remaining[0]?.opId).toBe('op_r02_preserve');
  });

  it('D2-02: author-mismatched PERMISSION_DENIED continues draining subsequent edits for the active user instead of head-of-line blocking', async () => {
    const makeExp = (id: string, uid: string) => ({
      id,
      tripId: 'trip_d202',
      type: 'expense' as const,
      description: `Expense ${id}`,
      originalAmountMinor: 1500,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 1500,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 1500 },
      expenseDate: '2026-06-02',
      revision: 1,
      createdAtIso: '2026-06-02T10:00:00.000Z',
      updatedAtIso: '2026-06-02T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: uid,
      updatedByMemberId: 'm_1',
      updatedByUid: uid,
      isDeleted: false,
    });

    await enqueueOutboxMutation({
      opId: 'op_d202_user_a',
      tripId: 'trip_d202',
      expenseId: 'exp_d202_a',
      authorUid: 'uid_user_a',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_d202_a', 'uid_user_a'),
    });
    await enqueueOutboxMutation({
      opId: 'op_d202_user_b',
      tripId: 'trip_d202',
      expenseId: 'exp_d202_b',
      authorUid: 'uid_user_b',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_d202_b', 'uid_user_b'),
    });

    const committedIds: string[] = [];
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_user_b',
      commitOutboxMutationTransaction: async (mutation) => {
        if (mutation.authorUid === 'uid_user_a') {
          throw new SyncEngineError('PERMISSION_DENIED', 'PIN-locked member edit denied');
        }
        committedIds.push(mutation.opId);
        return { status: 'committed', expense: mutation.proposedExpense };
      },
    });

    const report = await drainTripOutbox('trip_d202', repo);
    expect(report.committedCount).toBe(1);
    expect(report.errors).toHaveLength(1);
    expect(committedIds).toEqual(['op_d202_user_b']);

    // User A's edit remains safely queued while User B's edit committed and cleared
    const remaining = await getOutboxMutationsForTrip('trip_d202');
    expect(remaining.map((m) => m.opId)).toEqual(['op_d202_user_a']);
    expect(remaining[0]?.status).toBe('queued');
  });

  it('skips committing another authorUid edit before invoking commitOutboxMutationTransaction even when Partner B has write access', async () => {
    const makeExp = (id: string, uid: string) => ({
      id,
      tripId: 'trip_partner_shared',
      type: 'expense' as const,
      description: `Expense ${id}`,
      originalAmountMinor: 1800,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 1800,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 1800 },
      expenseDate: '2026-06-03',
      revision: 1,
      createdAtIso: '2026-06-03T10:00:00.000Z',
      updatedAtIso: '2026-06-03T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: uid,
      updatedByMemberId: 'm_1',
      updatedByUid: uid,
      isDeleted: false,
    });

    await enqueueOutboxMutation({
      opId: 'op_partner_a',
      tripId: 'trip_partner_shared',
      expenseId: 'exp_partner_a',
      authorUid: 'uid_partner_a',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_partner_a', 'uid_partner_a'),
    });
    await enqueueOutboxMutation({
      opId: 'op_partner_b',
      tripId: 'trip_partner_shared',
      expenseId: 'exp_partner_b',
      authorUid: 'uid_partner_b',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_partner_b', 'uid_partner_b'),
    });

    const commitSpy = vi.fn<TripRepository['commitOutboxMutationTransaction']>(async (mutation) => ({
      status: 'committed',
      expense: mutation.proposedExpense,
    }));
    const sharedTripRepo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_partner_b',
      commitOutboxMutationTransaction: commitSpy,
    });

    const report = await drainTripOutbox('trip_partner_shared', sharedTripRepo);
    expect(report.committedCount).toBe(1);
    expect(report.errors).toHaveLength(1);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(commitSpy.mock.calls[0]?.[0]?.opId).toBe('op_partner_b');

    const remaining = await getOutboxMutationsForTrip('trip_partner_shared');
    expect(remaining.map((m) => m.opId)).toEqual(['op_partner_a']);
    expect(remaining[0]?.status).toBe('queued');
  });

  it('R-03: signInEmailAccount clears prior guest trips on post-login read error and marks bootPhase degraded on timeout', async () => {
    // 1. Prior guest trips must NOT leak onto Account B when post-login listJoinedTripsWithMeta fails
    let activeUid = 'uid_guest_r03';
    const failOnBRepo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_guest_r03'
          ? {
              uid: 'uid_guest_r03',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_account_b_r03',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'B',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => {
        if (activeUid === 'uid_guest_r03') {
          return {
            trips: [makeOverview('trip_guest_leak', 'Guest Only Trip', 'uid_guest_r03')],
            source: 'server',
          };
        }
        throw new SyncEngineError('NETWORK_ERROR', 'Transient drop after login');
      },
      signInEmailAccount: async (email) => {
        activeUid = 'uid_account_b_r03';
        return {
          uid: 'uid_account_b_r03',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'B',
          email,
          emailVerified: true,
        };
      },
    });

    const r1 = renderSyncProbe(failOnBRepo);
    await waitFor(() => {
      expect(r1.holder.current?.trips.map((t) => t.trip.id)).toEqual(['trip_guest_leak']);
    });

    await act(async () => {
      await r1.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });

    expect(r1.holder.current?.account.uid).toBe('uid_account_b_r03');
    expect(r1.holder.current?.trips).toEqual([]);
    expect(r1.holder.current?.bootPhase).toBe('degraded');
    expect(r1.holder.current?.signedInTripsConfirmed).toBe(false);
    r1.unmount();

    // 2. Post-login refresh timeout must transition 0-trip account to degraded (never false ready/W2)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      let uid2 = 'uid_guest_r03_to';
      const hungRepo = createFirebaseMockRepo({
        getCurrentUid: () => uid2,
        getAccountStatus: async () =>
          uid2 === 'uid_guest_r03_to'
            ? {
                uid: 'uid_guest_r03_to',
                isAnonymous: true,
                linkedProvider: null,
                displayName: '',
                email: null,
                emailVerified: false,
              }
            : {
                uid: 'uid_account_b_to',
                isAnonymous: false,
                linkedProvider: 'email',
                displayName: 'B',
                email: 'user@example.com',
                emailVerified: true,
              },
        listJoinedTripsWithMeta: async () => {
          if (uid2 === 'uid_guest_r03_to') {
            return { trips: [], source: 'server' };
          }
          return new Promise(() => {
            // Intentionally never settles
          });
        },
        signInEmailAccount: async (email) => {
          uid2 = 'uid_account_b_to';
          return {
            uid: 'uid_account_b_to',
            isAnonymous: false,
            linkedProvider: 'email',
            displayName: 'B',
            email,
            emailVerified: true,
          };
        },
      });

      const r2 = renderSyncProbe(hungRepo);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(r2.holder.current?.bootPhase).toBe('ready');

      let signInPromise!: Promise<unknown>;
      act(() => {
        signInPromise = r2.holder.current!.signInEmailAccount(
          'user@example.com',
          'ValidPassword14!',
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTH_TRANSITION_REFRESH_TIMEOUT_MS + 100);
        await signInPromise;
      });

      expect(r2.holder.current?.bootPhase).toBe('degraded');
      expect(r2.holder.current?.signedInTripsConfirmed).toBe(false);
      r2.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('R-04: timed-out post-auth invite preview refresh sets previewRefreshError and ignores late stale RPC resolutions', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      let activeUid = 'uid_guest_r04';
      let callCount = 0;
      let resolveHungPreview!: (preview: PreviewInviteResult) => void;
      let markHungPreviewStarted!: () => void;
      const hungPreviewStarted = new Promise<void>((res) => {
        markHungPreviewStarted = res;
      });
      const repo = createFirebaseMockRepo({
        getCurrentUid: () => activeUid,
        getAccountStatus: async () =>
          activeUid === 'uid_guest_r04'
            ? {
                uid: 'uid_guest_r04',
                isAnonymous: true,
                linkedProvider: null,
                displayName: '',
                email: null,
                emailVerified: false,
              }
            : {
                uid: 'uid_signed_r04',
                isAnonymous: false,
                linkedProvider: 'email',
                displayName: 'Adam',
                email: 'user@example.com',
                emailVerified: true,
              },
        listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
        previewInvite: async (tripId) => {
          callCount += 1;
          if (callCount === 1) {
            return makePreview(tripId, false);
          }
          if (callCount === 2) {
            markHungPreviewStarted();
            return new Promise<PreviewInviteResult>((resolve) => {
              resolveHungPreview = resolve;
            });
          }
          return makePreview(tripId, true);
        },
        signInEmailAccount: async (email) => {
          activeUid = 'uid_signed_r04';
          return {
            uid: 'uid_signed_r04',
            isAnonymous: false,
            linkedProvider: 'email',
            displayName: 'Adam',
            email,
            emailVerified: true,
          };
        },
      });

      window.history.replaceState(null, '', '/#/t/trip_r04?k=secret_r04_123456');
      const r = renderSyncProbe(repo);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(r.holder.current?.pendingInvite?.preview?.tripId).toBe('trip_r04');
      expect(r.holder.current?.pendingInvite?.previewRefreshError).toBeNull();

      let signInPromise!: Promise<unknown>;
      act(() => {
        signInPromise = r.holder.current!.signInEmailAccount(
          'user@example.com',
          'ValidPassword14!',
        );
      });
      await hungPreviewStarted;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTH_TRANSITION_REFRESH_TIMEOUT_MS + 100);
        await signInPromise;
      });

      // Timeout must surface previewRefreshError so Step 2 never renders stale pre-login preview
      expect(r.holder.current?.pendingInvite?.previewRefreshError).toBeTruthy();

      // Retry succeeds with claimedByMe=true
      await act(async () => {
        const ok = await r.holder.current!.retryPendingInvitePreviewRefresh();
        expect(ok).toBe(true);
      });
      expect(r.holder.current?.pendingInvite?.previewRefreshError).toBeNull();
      expect(r.holder.current?.pendingInvite?.preview?.members[0]?.isClaimedByMe).toBe(true);

      // Late resolution of the hung RPC (call #2) with stale claimedByMe=false must be ignored
      await act(async () => {
        resolveHungPreview(makePreview('trip_r04', false));
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(r.holder.current?.pendingInvite?.preview?.members[0]?.isClaimedByMe).toBe(true);
      r.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('R-06: reconnecting via online event while degraded drains queued offline edits after retryBoot recovers', async () => {
    let failTrips = true;
    const commitSpy = vi.fn(async (mutation: Parameters<TripRepository['commitOutboxMutationTransaction']>[0]) => ({
      status: 'committed' as const,
      expense: mutation.proposedExpense,
    }));
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_r06',
      getAccountStatus: async () => ({
        uid: 'uid_r06',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => {
        if (failTrips) {
          throw new SyncEngineError('NETWORK_ERROR', 'Offline during boot');
        }
        return {
          trips: [makeOverview('trip_r06', 'Degraded Outbox Trip', 'uid_r06')],
          source: 'server',
        };
      },
      commitOutboxMutationTransaction: commitSpy,
    });

    const exp = {
      id: 'exp_r06_queued',
      tripId: 'trip_r06',
      type: 'expense' as const,
      description: 'Offline Coffee',
      originalAmountMinor: 450,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 450,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 450 },
      expenseDate: '2026-06-01',
      revision: 1,
      createdAtIso: '2026-06-01T10:00:00.000Z',
      updatedAtIso: '2026-06-01T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: 'uid_r06',
      updatedByMemberId: 'm_1',
      updatedByUid: 'uid_r06',
      isDeleted: false,
    };
    await enqueueOutboxMutation({
      opId: 'op_r06_drain',
      tripId: 'trip_r06',
      expenseId: exp.id,
      authorUid: 'uid_r06',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.bootPhase).toBe('degraded');
    });

    failTrips = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(async () => {
      expect(r.holder.current?.bootPhase).toBe('ready');
      expect(commitSpy).toHaveBeenCalledTimes(1);
      expect(await getOutboxMutationsForTrip('trip_r06')).toHaveLength(0);
    });
    r.unmount();
  });

  it('R-07: focus retryBoot while degraded with cached trips refreshes in background without entering booting skeleton', async () => {
    let mode: 'ok' | 'fail' | 'hang' = 'ok';
    let releaseHung: (() => void) | undefined;
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_r07',
      getAccountStatus: async () => ({
        uid: 'uid_r07',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => {
        if (mode === 'ok') {
          return {
            trips: [makeOverview('trip_r07', 'Working Home Trip', 'uid_r07')],
            source: 'server',
          };
        }
        if (mode === 'fail') {
          throw new SyncEngineError('NETWORK_ERROR', 'Temporary blip');
        }
        return new Promise((resolve) => {
          releaseHung = () =>
            resolve({
              trips: [makeOverview('trip_r07', 'Working Home Trip', 'uid_r07')],
              source: 'server',
            });
        });
      },
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.trips).toHaveLength(1);
      expect(r.holder.current?.bootPhase).toBe('ready');
    });

    // Transient refresh failure marks bootPhase='degraded' while keeping cached trip on Home
    mode = 'fail';
    await act(async () => {
      await r.holder.current!.refreshAll();
    });
    expect(r.holder.current?.bootPhase).toBe('degraded');
    expect(r.holder.current?.trips).toHaveLength(1);

    // Focusing window triggers retryBoot in background — must NEVER flip to 'booting' skeleton!
    mode = 'hang';
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(r.holder.current?.bootPhase).not.toBe('booting');
    expect(r.holder.current?.trips).toHaveLength(1);

    await waitFor(() => {
      expect(releaseHung).toBeDefined();
    });
    await act(async () => {
      releaseHung?.();
    });
    await waitFor(() => {
      expect(r.holder.current?.bootPhase).toBe('ready');
    });
    r.unmount();
  });

  it('R-08: late pre-login guest refresh cannot overwrite newly signed-in account trips or signedInTripsConfirmed', async () => {
    let activeUid = 'uid_guest_r08';
    let releaseStaleGuestTrips!: () => void;
    let guestTripsCallCount = 0;

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_guest_r08'
          ? {
              uid: 'uid_guest_r08',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_account_b_r08',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Account B',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => {
        if (activeUid === 'uid_guest_r08') {
          guestTripsCallCount += 1;
          if (guestTripsCallCount === 1) {
            return { trips: [], source: 'server' };
          }
          // Second guest refresh hangs until AFTER login completes
          return new Promise((resolve) => {
            releaseStaleGuestTrips = () =>
              resolve({
                trips: [makeOverview('trip_stale_guest', 'GUEST TRIP', 'uid_guest_r08')],
                source: 'server',
              });
          });
        }
        return {
          trips: [makeOverview('trip_account_b', 'ACCOUNT TRIP', 'uid_account_b_r08')],
          source: 'server',
        };
      },
      signInEmailAccount: async (email) => {
        activeUid = 'uid_account_b_r08';
        return {
          uid: 'uid_account_b_r08',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Account B',
          email,
          emailVerified: true,
        };
      },
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.bootPhase).toBe('ready');
      expect(r.holder.current?.account.uid).toBe('uid_guest_r08');
    });

    // Trigger a slow guest refresh that starts BEFORE login
    let staleRefreshPromise!: Promise<void>;
    act(() => {
      staleRefreshPromise = r.holder.current!.refreshAll();
    });
    await waitFor(() => {
      expect(guestTripsCallCount).toBe(2);
    });

    // Sign in to Account B while the stale guest refresh is still in flight
    await act(async () => {
      await r.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });
    expect(r.holder.current?.account.uid).toBe('uid_account_b_r08');
    expect(r.holder.current?.trips.map((t) => t.trip.id)).toEqual(['trip_account_b']);
    expect(r.holder.current?.signedInTripsConfirmed).toBe(true);

    // Resolve the late pre-login guest refresh — must be ignored cleanly!
    await act(async () => {
      releaseStaleGuestTrips();
      await staleRefreshPromise;
    });

    expect(r.holder.current?.account.uid).toBe('uid_account_b_r08');
    expect(r.holder.current?.trips.map((t) => t.trip.id)).toEqual(['trip_account_b']);
    expect(r.holder.current?.signedInTripsConfirmed).toBe(true);
    r.unmount();
  });

  it('R-09: refreshStateForTripIds never prunes rm_pending_guest_trips_v1 against unjoined targetTripId', async () => {
    window.sessionStorage.setItem(
      'rm_pending_guest_trips_v1',
      JSON.stringify({
        targetUid: 'uid_b_r09',
        prevUid: 'uid_guest_r09',
        capturedAtMs: Date.now() - 10_000,
        guestTrips: [{ tripId: 'trip_guest_unjoined', tripName: 'Guest Only Trip' }],
      }),
    );

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_b_r09',
      getAccountStatus: async () => ({
        uid: 'uid_b_r09',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'B',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      getTripWorkspace: async () => {
        throw new SyncEngineError('NETWORK_ERROR', 'Transient workspace read error');
      },
    });

    // Reloading on an unjoined trip hash during transient workspace error leaves activeTripId='trip_guest_unjoined'
    window.history.replaceState(null, '', '/#/t/trip_guest_unjoined');
    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.activeTripId).toBe('trip_guest_unjoined');
    });

    // Reconnect / refresh runs refreshStateForTripIds with targetTripId='trip_guest_unjoined' and nextTrips=[]
    await act(async () => {
      await r.holder.current!.refreshAll();
    });

    expect(r.holder.current?.pendingAnonymousTransfer?.guestTrips.map((g) => g.tripId)).toEqual([
      'trip_guest_unjoined',
    ]);
    expect(window.sessionStorage.getItem('rm_pending_guest_trips_v1')).toBeTruthy();
    r.unmount();
  });

  it('R-10: transient listMyTripRequests error preserves already-loaded myTripRequests for the same UID', async () => {
    let failRequests = false;
    const req = {
      id: 'req_r10_1',
      requesterUid: 'uid_r10',
      requesterDisplayName: 'Adam',
      contextTripId: 'trip_ctx_1',
      contextTripName: 'Alpy',
      tripName: 'Chorvátsko 2026',
      baseCurrency: 'EUR' as const,
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
      status: 'pending' as const,
      createdAtIso: '2026-06-01T10:00:00.000Z',
      updatedAtIso: '2026-06-01T10:00:00.000Z',
    };
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_r10',
      getAccountStatus: async () => ({
        uid: 'uid_r10',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listMyTripRequests: async () => {
        if (failRequests) {
          throw new SyncEngineError('NETWORK_ERROR', 'Transient request read error');
        }
        return [req];
      },
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.myTripRequests.map((x) => x.id)).toEqual(['req_r10_1']);
    });

    failRequests = true;
    await act(async () => {
      await r.holder.current!.refreshAll();
    });

    // Transient failure must preserve existing myTripRequests rather than wiping to []
    expect(r.holder.current?.myTripRequests.map((x) => x.id)).toEqual(['req_r10_1']);
    r.unmount();
  });

  it('R-11: clears deniedDeepLink after joining via invite and resumes auto-open after merge consent resolves', async () => {
    // 1. Denied link -> paste invite -> join -> hydrateJoinedTrip clears deniedDeepLink
    let joined = false;
    const baseOverview = makeOverview('trip_r11_join', 'Denied Then Joined', 'uid_r11_a');
    const joinRepo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_r11_a',
      getAccountStatus: async () => ({
        uid: 'uid_r11_a',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({
        trips: joined ? [baseOverview] : [],
        source: 'server',
      }),
      getTripWorkspace: async (tripId) => {
        if (!joined) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Not a member');
        }
        return {
          trip: baseOverview.trip,
          members: baseOverview.members,
          allMembers: baseOverview.members,
          expenses: [],
          subgroups: [],
          paymentProfiles: {},
          activity: [],
          myMemberId: 'm_1',
          isAdmin: true,
          inviteSecret: 'secret_r11_123456',
          inviteUrl: `https://example.com/#/t/${tripId}?k=secret_r11_123456`,
        };
      },
      previewInvite: async (tripId) => makePreview(tripId, false),
      joinTrip: async (input) => {
        joined = true;
        return { tripId: input.tripId, memberId: 'm_1', tripName: 'Denied Then Joined' };
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_r11_join');
    const r1 = renderSyncProbe(joinRepo);
    await waitFor(() => {
      expect(r1.holder.current?.deniedDeepLink).toEqual({ tripId: 'trip_r11_join' });
    });

    await act(async () => {
      await r1.holder.current!.openInviteFromLink('https://example.com/#/t/trip_r11_join?k=secret_r11_123456');
    });
    await act(async () => {
      await r1.holder.current!.acceptInvite({ memberId: 'm_2' });
    });
    expect(r1.holder.current?.activeTripId).toBe('trip_r11_join');
    expect(r1.holder.current?.deniedDeepLink).toBeNull();
    r1.unmount();

    // 2. Guest with trip hits denied link -> logs into member account (merge consent pending) -> resolves merge -> auto-opens trip & clears deniedDeepLink
    let activeUid = 'uid_guest_r11';
    const memberOverview = makeOverview('trip_r11_member', 'Account Member Trip', 'uid_member_r11');
    const guestOverview = makeOverview('trip_r11_guest', 'Guest Trip', 'uid_guest_r11');
    const mergeRepo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_guest_r11'
          ? {
              uid: 'uid_guest_r11',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
              emailVerified: false,
            }
          : {
              uid: 'uid_member_r11',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Adam',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips:
          activeUid === 'uid_guest_r11' ? [guestOverview] : [memberOverview, guestOverview],
        source: 'server',
      }),
      getTripWorkspace: async (tripId) => {
        if (activeUid === 'uid_guest_r11' && tripId === 'trip_r11_member') {
          throw new SyncEngineError('PERMISSION_DENIED', 'Guest not a member');
        }
        return {
          trip: memberOverview.trip,
          members: memberOverview.members,
          allMembers: memberOverview.members,
          expenses: [],
          subgroups: [],
          paymentProfiles: {},
          activity: [],
          myMemberId: 'm_1',
          isAdmin: true,
          inviteSecret: 'secret_member_123456',
          inviteUrl: `https://example.com/#/t/${tripId}?k=secret_member_123456`,
        };
      },
      signInEmailAccount: async (email) => {
        activeUid = 'uid_member_r11';
        return {
          uid: 'uid_member_r11',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Adam',
          email,
          emailVerified: true,
        };
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_r11_member/e/exp_42');
    const r2 = renderSyncProbe(mergeRepo);
    await waitFor(() => {
      expect(r2.holder.current?.deniedDeepLink).toEqual({
        tripId: 'trip_r11_member',
        expenseId: 'exp_42',
      });
    });

    await act(async () => {
      const outcome = await r2.holder.current!.signInEmailAccount(
        'user@example.com',
        'ValidPassword14!',
      );
      expect(outcome.requiresMergeDecision).toBe(true);
    });
    // Auto-open waits while merge consent is pending
    expect(r2.holder.current?.pendingAnonymousTransfer).not.toBeNull();
    expect(r2.holder.current?.activeTripId).toBeNull();

    // Resolving merge dismisses deniedDeepLink and auto-opens trip_r11_member at exp_42!
    await act(async () => {
      await r2.holder.current!.completeAnonymousTransfer('merge');
    });
    expect(r2.holder.current?.deniedDeepLink).toBeNull();
    expect(r2.holder.current?.activeTripId).toBe('trip_r11_member');
    expect(r2.holder.current?.focusedExpenseId).toBe('exp_42');
    r2.unmount();
  });

  it('R-15: manualSyncNow is a zero-side-effect no-op while isNoSession is true', async () => {
    const getAccountSpy = vi.fn(async () => {
      throw new SyncEngineError('AUTH_ERROR', 'Session revoked');
    });
    const listTripsSpy = vi.fn(async () => ({ trips: [], source: 'server' as const }));
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_revoked_r15',
      hasPersistedSignedInSession: () => true,
      getAccountStatus: getAccountSpy,
      listJoinedTripsWithMeta: listTripsSpy,
    });
    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.isNoSession).toBe(true);
    });
    getAccountSpy.mockClear();
    listTripsSpy.mockClear();

    await act(async () => {
      await r.holder.current!.manualSyncNow();
    });

    expect(getAccountSpy).not.toHaveBeenCalled();
    expect(listTripsSpy).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(getManualSyncStorageKey())).toBeNull();
    expect(r.holder.current?.manualSyncFeedback).toBeNull();
    r.unmount();
  });

  it('R-19: skips restoring inviteSnap when cancelInvite runs mid-wipe during D6-A account switch', async () => {
    let resolveWipe!: (res: { fullyCleared: boolean; remainingDbNames: string[] }) => void;
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_switch_r19',
      getAccountStatus: async () => ({
        uid: 'uid_switch_r19',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Alice',
        email: 'user@example.com',
        emailVerified: true,
      }),
      previewInvite: async () => ({
        tripId: 'trip_r19_switch',
        tripName: 'Switch Cancel Trip',
        baseCurrency: 'EUR',
        isSettled: false,
        members: [
          {
            id: 'm1',
            nickname: 'Petra',
            isClaimed: false,
            isLocked: false,
            isClaimedByMe: false,
            protectionMode: 'open',
            isInUse: false,
          },
        ],
      }),
      wipeAndSignOut: () =>
        new Promise((resolve) => {
          resolveWipe = resolve;
        }),
    });

    window.history.replaceState(null, '', '/#/t/trip_r19_switch?k=secret_r19_1234567890');
    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.pendingInvite?.tripId).toBe('trip_r19_switch');
      expect(r.holder.current?.pendingInvite?.loading).toBe(false);
    });

    let wipePromise!: Promise<unknown>;
    await act(async () => {
      wipePromise = r.holder.current!.wipeDeviceAndSignOut({ preserveActiveInvite: true });
    });
    expect(r.holder.current?.pendingInvite?.phase).toBe('switching-account');

    // Cancel the invite mid-wipe (e.g. browser back) before wipeAndSignOut settles
    await act(async () => {
      r.holder.current!.cancelInvite();
    });
    expect(r.holder.current?.pendingInvite).toBeNull();

    await act(async () => {
      resolveWipe({ fullyCleared: true, remainingDbNames: [] });
      await wipePromise;
    });

    // Settling wipe must NOT resurrect the cancelled invite!
    expect(r.holder.current?.pendingInvite).toBeNull();
    expect(window.location.hash).not.toContain('trip_r19_switch');
    r.unmount();
  });

  it('R-20: clears pendingInvite.accountResolveError when signInEmailAccount resolves the account', async () => {
    let signedIn = false;
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => (signedIn ? 'uid_r20_signed' : ''),
      getAccountStatus: async () => {
        if (!signedIn) {
          throw new SyncEngineError('NETWORK_ERROR', 'Account check offline');
        }
        return {
          uid: 'uid_r20_signed',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email: 'user@example.com',
          emailVerified: true,
        };
      },
      signInEmailAccount: async (email) => {
        signedIn = true;
        return {
          uid: 'uid_r20_signed',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      },
      previewInvite: async () => ({
        tripId: 'trip_r20_err',
        tripName: 'Account Resolve Recovery Trip',
        baseCurrency: 'EUR',
        isSettled: false,
        members: [
          {
            id: 'm1',
            nickname: 'Eva',
            isClaimed: false,
            isLocked: false,
            isClaimedByMe: false,
            protectionMode: 'open',
            isInUse: false,
          },
        ],
      }),
    });

    window.history.replaceState(null, '', '/#/t/trip_r20_err?k=secret_r20_1234567890');
    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.pendingInvite?.accountResolveError).toBeTruthy();
    });

    await act(async () => {
      await r.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });

    expect(r.holder.current?.accountStatus).toBe('resolved');
    expect(r.holder.current?.pendingInvite?.accountResolveError).toBeNull();
    r.unmount();
  });

  it('D2-03: cold expense and trip deep links under a revoked session save deniedDeepLink, resolve revocation, and avoid tripHydration dead-end', async () => {
    const makeRevokedRepo = () =>
      createFirebaseMockRepo({
        getCurrentUid: () => '',
        hasPersistedSignedInSession: () => true,
        getTripWorkspace: async () => {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        },
        getAccountStatus: async () => {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        },
      });

    // 1. Cold expense deep link (#/t/<tripId>/e/<expenseId>)
    window.history.replaceState(null, '', '/#/t/trip_d203/e/exp_d203');
    const rExp = renderSyncProbe(makeRevokedRepo());
    await waitFor(() => {
      expect(rExp.holder.current?.authRevokedNoSession).toBe(true);
    });
    expect(rExp.holder.current?.accountStatus).toBe('resolved');
    expect(rExp.holder.current?.activeTripId).toBeNull();
    expect(rExp.holder.current?.tripHydration).toBe('ready');
    expect(rExp.holder.current?.deniedDeepLink).toEqual({
      tripId: 'trip_d203',
      expenseId: 'exp_d203',
    });
    expect(window.location.hash).toBe('#/');
    rExp.unmount();

    // 2. Cold trip deep link (#/t/<tripId>)
    window.history.replaceState(null, '', '/#/t/trip_d203_only');
    const rTrip = renderSyncProbe(makeRevokedRepo());
    await waitFor(() => {
      expect(rTrip.holder.current?.authRevokedNoSession).toBe(true);
    });
    expect(rTrip.holder.current?.accountStatus).toBe('resolved');
    expect(rTrip.holder.current?.activeTripId).toBeNull();
    expect(rTrip.holder.current?.tripHydration).toBe('ready');
    expect(rTrip.holder.current?.deniedDeepLink).toEqual({ tripId: 'trip_d203_only' });
    expect(window.location.hash).toBe('#/');
    rTrip.unmount();
  });

  it('D2-04: completeAnonymousTransfer discard deletes prevUid edits on overlapping trips (preserving signed-in edits) and merge re-stamps authorUid so post-merge terminal denials evict', async () => {
    const makeExp = (id: string, tripId: string, uid: string) => ({
      id,
      tripId,
      type: 'expense' as const,
      description: `Expense ${id}`,
      originalAmountMinor: 1200,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 1200,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 1200 },
      expenseDate: '2026-06-03',
      revision: 1,
      createdAtIso: '2026-06-03T10:00:00.000Z',
      updatedAtIso: '2026-06-03T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: uid,
      updatedByMemberId: 'm_1',
      updatedByUid: uid,
      isDeleted: false,
    });

    const overlapTrip = makeOverview('trip_overlap_d204', 'Overlap Trip', 'uid_anon_d204');

    // Part 1: Discard with overlapping trip shared by both guest and signed-in account
    await enqueueOutboxMutation({
      opId: 'op_d204_guest_overlap',
      tripId: 'trip_overlap_d204',
      expenseId: 'exp_guest_overlap',
      authorUid: 'uid_anon_d204',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_guest_overlap', 'trip_overlap_d204', 'uid_anon_d204'),
    });
    await enqueueOutboxMutation({
      opId: 'op_d204_signed_overlap',
      tripId: 'trip_overlap_d204',
      expenseId: 'exp_signed_overlap',
      authorUid: 'uid_signed_d204',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_signed_overlap', 'trip_overlap_d204', 'uid_signed_d204'),
    });

    let activeUid = 'uid_anon_d204';
    const discardRepo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_anon_d204'
          ? {
              uid: 'uid_anon_d204',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            }
          : {
              uid: 'uid_signed_d204',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Eva',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips: [overlapTrip],
        source: 'server' as const,
      }),
      listJoinedTrips: async () => [overlapTrip],
      captureAnonymousIdTokenForTransfer: async () => 'tok_d204_discard',
      signInEmailAccount: async (email) => {
        activeUid = 'uid_signed_d204';
        return {
          uid: 'uid_signed_d204',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      },
    });

    const rDiscard = renderSyncProbe(discardRepo);
    await waitFor(() => {
      expect(rDiscard.holder.current?.trips).toHaveLength(1);
    });
    await act(async () => {
      await rDiscard.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });
    expect(rDiscard.holder.current?.pendingAnonymousTransfer).not.toBeNull();

    await act(async () => {
      await rDiscard.holder.current!.completeAnonymousTransfer('discard');
    });

    const afterDiscard = await getOutboxMutationsForTrip('trip_overlap_d204');
    expect(afterDiscard.map((m) => m.opId)).toEqual(['op_d204_signed_overlap']);
    rDiscard.unmount();

    // Part 2: Merge re-stamps prevUid mutations to signed-in UID so terminal PERMISSION_DENIED evicts cleanly
    await clearAllOutboxMutations();
    await enqueueOutboxMutation({
      opId: 'op_d204_merge_denied',
      tripId: 'trip_merge_d204',
      expenseId: 'exp_merge_denied',
      authorUid: 'uid_anon_merge',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_merge_denied', 'trip_merge_d204', 'uid_anon_merge'),
    });

    const mergeTrip = makeOverview('trip_merge_d204', 'Merge Trip', 'uid_anon_merge');
    let mergeUid = 'uid_anon_merge';
    const mergeRepo = createFirebaseMockRepo({
      getCurrentUid: () => mergeUid,
      getAccountStatus: async () =>
        mergeUid === 'uid_anon_merge'
          ? {
              uid: 'uid_anon_merge',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            }
          : {
              uid: 'uid_signed_merge',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Eva',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips: mergeUid === 'uid_anon_merge' ? [mergeTrip] : [],
        source: 'server' as const,
      }),
      listJoinedTrips: async () => (mergeUid === 'uid_anon_merge' ? [mergeTrip] : []),
      captureAnonymousIdTokenForTransfer: async () => 'tok_d204_merge',
      transferAnonymousSessionClaims: async () => ['trip_merge_d204'],
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Trip settled');
      },
      signInEmailAccount: async (email) => {
        mergeUid = 'uid_signed_merge';
        return {
          uid: 'uid_signed_merge',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      },
    });

    const rMerge = renderSyncProbe(mergeRepo);
    await waitFor(() => {
      expect(rMerge.holder.current?.trips).toHaveLength(1);
    });
    await act(async () => {
      await rMerge.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });
    await act(async () => {
      await rMerge.holder.current!.completeAnonymousTransfer('merge');
    });

    // Because authorUid was re-stamped to uid_signed_merge before drain, terminal denial evicted cleanly (no zombie)
    const afterMerge = await getOutboxMutationsForTrip('trip_merge_d204');
    expect(afterMerge).toHaveLength(0);
    rMerge.unmount();

    // Part 3 (R3-02/F-1): Partial server transfer only re-stamps and drains server-confirmed transferredTripIds;
    // untransferred trips retain prevUid so a later PERMISSION_DENIED cannot silently evict unsent guest edits.
    await clearAllOutboxMutations();
    await enqueueOutboxMutation({
      opId: 'op_r302_transferred',
      tripId: 'trip_r302_transferred',
      expenseId: 'exp_r302_transferred',
      authorUid: 'uid_anon_r302',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_r302_transferred', 'trip_r302_transferred', 'uid_anon_r302'),
    });
    await enqueueOutboxMutation({
      opId: 'op_r302_skipped',
      tripId: 'trip_r302_skipped',
      expenseId: 'exp_r302_skipped',
      authorUid: 'uid_anon_r302',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExp('exp_r302_skipped', 'trip_r302_skipped', 'uid_anon_r302'),
    });

    const partialTrips = [
      makeOverview('trip_r302_transferred', 'Transferred Trip', 'uid_anon_r302'),
      makeOverview('trip_r302_skipped', 'Skipped Trip', 'uid_anon_r302'),
    ];
    let partialUid = 'uid_anon_r302';
    const committedTripIds: string[] = [];
    const partialRepo = createFirebaseMockRepo({
      getCurrentUid: () => partialUid,
      getAccountStatus: async () =>
        partialUid === 'uid_anon_r302'
          ? {
              uid: 'uid_anon_r302',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            }
          : {
              uid: 'uid_signed_r302',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Eva',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips: partialUid === 'uid_anon_r302' ? partialTrips : [partialTrips[0]!],
        source: 'server' as const,
      }),
      listJoinedTrips: async () =>
        partialUid === 'uid_anon_r302' ? partialTrips : [partialTrips[0]!],
      captureAnonymousIdTokenForTransfer: async () => 'tok_r302_partial',
      transferAnonymousSessionClaims: async () => ['trip_r302_transferred'],
      commitOutboxMutationTransaction: async (mutation) => {
        if (partialUid === 'uid_anon_r302') {
          throw new SyncEngineError('NETWORK_ERROR', 'Offline before login');
        }
        committedTripIds.push(mutation.tripId);
        if (mutation.tripId === 'trip_r302_skipped') {
          throw new SyncEngineError('PERMISSION_DENIED', 'Not transferred');
        }
        return { status: 'committed' as const, expense: mutation.proposedExpense };
      },
      signInEmailAccount: async (email) => {
        partialUid = 'uid_signed_r302';
        return {
          uid: 'uid_signed_r302',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      },
    });

    const rPartial = renderSyncProbe(partialRepo);
    await waitFor(() => {
      expect(rPartial.holder.current?.trips).toHaveLength(2);
    });
    await act(async () => {
      await rPartial.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });
    await act(async () => {
      await rPartial.holder.current!.completeAnonymousTransfer('merge');
    });

    expect(committedTripIds).toEqual(['trip_r302_transferred']);
    expect(await getOutboxMutationsForTrip('trip_r302_transferred')).toHaveLength(0);
    const skippedAfterMerge = await getOutboxMutationsForTrip('trip_r302_skipped');
    expect(skippedAfterMerge).toHaveLength(1);
    expect(skippedAfterMerge[0]?.authorUid).toBe('uid_anon_r302');
    // Even if a subsequent drain attempts the untransferred trip under uid_signed_r302, authorUid protects it
    await drainTripOutbox('trip_r302_skipped', partialRepo);
    const skippedAfterLaterDrain = await getOutboxMutationsForTrip('trip_r302_skipped');
    expect(skippedAfterLaterDrain).toHaveLength(1);
    expect(skippedAfterLaterDrain[0]?.authorUid).toBe('uid_anon_r302');
    rPartial.unmount();
  });

  it('D2-07: overlapping refreshes during an external UID switch do not discard the newer refresh via premature authEpoch bump', async () => {
    let activeUid = 'uid_guest_d207';
    let accountCallIndex = 0;
    const resolvers: Array<(s: SyncAccountStatus) => void> = [];

    const accountTrip = makeOverview('trip_b_d207', 'Account B Trip', 'uid_b_d207');
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: () => {
        accountCallIndex += 1;
        if (accountCallIndex === 1) {
          return Promise.resolve({
            uid: 'uid_guest_d207',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          });
        }
        return new Promise<SyncAccountStatus>((resolve) => {
          resolvers.push(resolve);
        });
      },
      listJoinedTripsWithMeta: async () => ({
        trips: activeUid === 'uid_b_d207' ? [accountTrip] : [],
        source: 'server' as const,
      }),
      listJoinedTrips: async () => (activeUid === 'uid_b_d207' ? [accountTrip] : []),
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.account.uid).toBe('uid_guest_d207');
    });

    // External tab signs in as uid_b_d207; two refreshes overlap (refresh1 then refresh2)
    activeUid = 'uid_b_d207';
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = r.holder.current!.refreshAll();
      p2 = r.holder.current!.refreshAll();
    });
    expect(resolvers).toHaveLength(2);

    const userBAccount: SyncAccountStatus = {
      uid: 'uid_b_d207',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'User B',
      email: 'user@example.com',
      emailVerified: true,
    };

    // Older refresh (seq=1) settles FIRST, then newer refresh (seq=2) settles SECOND
    await act(async () => {
      resolvers[0]?.(userBAccount);
      await p1;
    });
    await act(async () => {
      resolvers[1]?.(userBAccount);
      await p2;
    });

    // Newer refresh must NOT have been discarded — account & trips must reflect uid_b_d207
    expect(r.holder.current?.account.uid).toBe('uid_b_d207');
    expect(r.holder.current?.trips.map((t) => t.trip.id)).toEqual(['trip_b_d207']);
    r.unmount();
  });

  it('D2-08: resolveOutboxConflict preserves authorUid so a rebased edit is protected from cross-UID PERMISSION_DENIED deletion', async () => {
    const baseExp = {
      id: 'exp_d208',
      tripId: 'trip_d208',
      type: 'expense' as const,
      description: 'Original',
      originalAmountMinor: 1000,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 1000,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 1000 },
      expenseDate: '2026-06-04',
      revision: 1,
      createdAtIso: '2026-06-04T10:00:00.000Z',
      updatedAtIso: '2026-06-04T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: 'uid_owner_d208',
      updatedByMemberId: 'm_1',
      updatedByUid: 'uid_owner_d208',
      isDeleted: false,
    };

    await enqueueOutboxMutation({
      opId: 'op_d208',
      tripId: 'trip_d208',
      expenseId: 'exp_d208',
      authorUid: 'uid_owner_d208',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: baseExp,
      proposedExpense: { ...baseExp, description: 'Mine', revision: 2 },
    });
    await markOutboxConflict('op_d208', { ...baseExp, description: 'Theirs', revision: 2 });

    // R3-07: empty/blank actorUid must fall back to existing.authorUid rather than dropping authorUid
    const rebasedWithEmptyActor = await resolveOutboxConflict('op_d208', 'keep-mine', undefined, {
      actorUid: '   ',
    });
    expect(rebasedWithEmptyActor?.authorUid).toBe('uid_owner_d208');

    // Re-mark conflict and verify omitted actorUid also preserves existing.authorUid
    await markOutboxConflict('op_d208', { ...baseExp, description: 'Theirs', revision: 2 });
    const rebased = await resolveOutboxConflict('op_d208', 'keep-mine');
    expect(rebased?.authorUid).toBe('uid_owner_d208');

    // Draining under a different UID hitting PERMISSION_DENIED must requeue, NEVER delete
    const otherRepo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_other_d208',
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Different user');
      },
    });
    await drainTripOutbox('trip_d208', otherRepo);
    const remaining = await getOutboxMutationsForTrip('trip_d208');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.authorUid).toBe('uid_owner_d208');
  });

  it('D2-10: manual retryBoot() drains queued offline outbox mutations when recovering from degraded', async () => {
    let healthy = false;
    const committedIds: string[] = [];
    const tripOverview = makeOverview('trip_d210', 'Manual Retry Trip', 'uid_d210');

    const exp = {
      id: 'exp_d210',
      tripId: 'trip_d210',
      type: 'expense' as const,
      description: 'Offline Coffee',
      originalAmountMinor: 450,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 450,
      payerMemberId: 'm_1',
      splitMode: 'equal' as const,
      splitInputs: { m_1: 1 },
      splitsBaseMinorUnits: { m_1: 450 },
      expenseDate: '2026-06-05',
      revision: 1,
      createdAtIso: '2026-06-05T10:00:00.000Z',
      updatedAtIso: '2026-06-05T10:00:00.000Z',
      createdByMemberId: 'm_1',
      createdByUid: 'uid_d210',
      updatedByMemberId: 'm_1',
      updatedByUid: 'uid_d210',
      isDeleted: false,
    };

    await enqueueOutboxMutation({
      opId: 'op_d210',
      tripId: 'trip_d210',
      expenseId: 'exp_d210',
      authorUid: 'uid_d210',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_d210',
      getAccountStatus: async () => ({
        uid: 'uid_d210',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Eva',
        email: 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => {
        if (!healthy) {
          throw new SyncEngineError('NETWORK_ERROR', 'Temporary offline');
        }
        return { trips: [tripOverview], source: 'server' as const };
      },
      listJoinedTrips: async () => (healthy ? [tripOverview] : []),
      commitOutboxMutationTransaction: async (mutation) => {
        committedIds.push(mutation.opId);
        return { status: 'committed', expense: mutation.proposedExpense };
      },
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.bootPhase).toBe('degraded');
    });

    healthy = true;
    await act(async () => {
      await r.holder.current!.retryBoot();
    });

    await waitFor(async () => {
      expect(r.holder.current?.bootPhase).toBe('ready');
      expect(committedIds).toEqual(['op_d210']);
      expect(await getOutboxMutationsForTrip('trip_d210')).toHaveLength(0);
    });
    r.unmount();

    // Part 2 (F-3): retryBoot() also recovers and drains stale 'syncing' mutations (> 30s) left by a prior crash
    await clearAllOutboxMutations();
    healthy = false;
    committedIds.length = 0;
    await enqueueOutboxMutation({
      opId: 'op_d210_stale_syncing',
      tripId: 'trip_d210',
      expenseId: 'exp_d210_stale',
      authorUid: 'uid_d210',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: { ...exp, id: 'exp_d210_stale', description: 'Stale Syncing Edit' },
    });
    await markOutboxSyncing('op_d210_stale_syncing', Date.now() - 120_000);

    const rStale = renderSyncProbe(repo);
    await waitFor(() => {
      expect(rStale.holder.current?.bootPhase).toBe('degraded');
    });

    healthy = true;
    await act(async () => {
      await rStale.holder.current!.retryBoot();
    });

    await waitFor(async () => {
      expect(rStale.holder.current?.bootPhase).toBe('ready');
      expect(committedIds).toEqual(['op_d210_stale_syncing']);
      expect(await getOutboxMutationsForTrip('trip_d210')).toHaveLength(0);
    });
    rStale.unmount();
  });

  it('D2-12: syncUserLocale skips Firestore writes when authRevokedNoSession is true even if Firebase Auth still caches a UID', async () => {
    const syncLocaleSpy = vi.fn(async () => undefined);
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_disabled_cached_d212',
      getAccountStatus: async () => {
        throw new SyncEngineError('ACCOUNT_DISABLED', 'User disabled');
      },
      syncUserLocale: syncLocaleSpy,
    });

    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.authRevokedNoSession).toBe(true);
    });

    await act(async () => {
      await r.holder.current!.syncUserLocale('en');
    });

    expect(syncLocaleSpy).not.toHaveBeenCalled();
    r.unmount();
  });

  it('D2-13: switching UID via signInEmailAccount immediately clears prior savedPaymentTemplate, pushEnabled, and non-invite trip hash even if secondary reads fail', async () => {
    let activeUid = 'uid_guest_d213';
    const guestTrip = makeOverview('trip_guest_d213', 'Guest Trip D213', 'uid_guest_d213');
    const guestWs = {
      trip: guestTrip.trip,
      members: guestTrip.members,
      allMembers: guestTrip.members,
      subgroups: [],
      paymentProfiles: {},
      expenses: [],
      activity: [],
      myMemberId: 'm_1',
      isAdmin: true,
    };

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => activeUid,
      getAccountStatus: async () =>
        activeUid === 'uid_guest_d213'
          ? {
              uid: 'uid_guest_d213',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            }
          : {
              uid: 'uid_signed_d213',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Eva',
              email: 'user@example.com',
              emailVerified: true,
            },
      listJoinedTripsWithMeta: async () => ({
        trips: activeUid === 'uid_guest_d213' ? [guestTrip] : [],
        source: 'server' as const,
      }),
      listJoinedTrips: async () => (activeUid === 'uid_guest_d213' ? [guestTrip] : []),
      getTripWorkspace: async () => guestWs,
      getSavedPaymentTemplate: async () => {
        if (activeUid === 'uid_guest_d213') {
          return { iban: 'SK8911000000002612345678', holderName: 'Guest Holder' };
        }
        throw new SyncEngineError('NETWORK_ERROR', 'Secondary profile read failed');
      },
      getPushStatus: async () => {
        if (activeUid === 'uid_guest_d213') {
          return { enabled: true, tokenId: 'tok_push_d213' };
        }
        throw new SyncEngineError('NETWORK_ERROR', 'Push status read failed');
      },
      captureAnonymousIdTokenForTransfer: async () => 'tok_d213',
      signInEmailAccount: async (email) => {
        activeUid = 'uid_signed_d213';
        return {
          uid: 'uid_signed_d213',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_guest_d213');
    const r = renderSyncProbe(repo);
    await waitFor(() => {
      expect(r.holder.current?.savedPaymentTemplate.iban).toBe('SK8911000000002612345678');
      expect(r.holder.current?.pushEnabled).toBe(true);
    });

    await act(async () => {
      await r.holder.current!.signInEmailAccount('user@example.com', 'ValidPassword14!');
    });

    // Prior guest IBAN, push flag, and non-invite trip hash must NOT leak onto the signed-in account
    expect(r.holder.current?.savedPaymentTemplate).toEqual({});
    expect(r.holder.current?.pushEnabled).toBe(false);
    expect(window.location.hash).not.toContain('trip_guest_d213');
    r.unmount();
  });

  it('R3-03: live revocation and sibling-tab UID switch clear savedPaymentTemplate (IBAN), notificationPrefs, pushEnabled, and non-invite trip hash', async () => {
    let authListener: (() => void) | null = null;
    let mode: 'userA' | 'revoked' | 'userB' = 'userA';
    const tripA = makeOverview('trip_a_r303', 'Account A Trip', 'uid_a_r303');
    const wsA = {
      trip: tripA.trip,
      members: tripA.members,
      allMembers: tripA.members,
      subgroups: [],
      paymentProfiles: {},
      expenses: [],
      activity: [],
      myMemberId: 'm_1',
      isAdmin: true,
    };

    const makeRepo = () =>
      createFirebaseMockRepo({
        getCurrentUid: () => (mode === 'userA' ? 'uid_a_r303' : mode === 'userB' ? 'uid_b_r303' : ''),
        subscribeToAuthChanges: (listener) => {
          authListener = listener;
          return () => {
            if (authListener === listener) authListener = null;
          };
        },
        getAccountStatus: async () => {
          if (mode === 'revoked') {
            throw new SyncEngineError('ACCOUNT_DISABLED', 'Session revoked');
          }
          if (mode === 'userA') {
            return {
              uid: 'uid_a_r303',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Account A',
              email: 'user@example.com',
              emailVerified: true,
            };
          }
          return {
            uid: 'uid_b_r303',
            isAnonymous: false,
            linkedProvider: 'email',
            displayName: 'Account B',
            email: 'test@example.com',
            emailVerified: true,
          };
        },
        listJoinedTripsWithMeta: async () => ({
          trips: mode === 'userA' ? [tripA] : [],
          source: 'server' as const,
        }),
        listJoinedTrips: async () => (mode === 'userA' ? [tripA] : []),
        getTripWorkspace: async () => {
          if (mode === 'userA') return wsA;
          throw new SyncEngineError('NETWORK_ERROR', 'Transient read failure');
        },
        getSavedPaymentTemplate: async () => {
          if (mode === 'userA') {
            return { iban: 'SK8911000000002612345678', holderName: 'Account A Holder' };
          }
          throw new SyncEngineError('NETWORK_ERROR', 'Secondary profile read failed');
        },
        getNotificationPreferences: async () => {
          if (mode === 'userA') {
            return {
              ...DEFAULT_NOTIFICATION_PREFERENCES,
              hideLockScreenAmounts: true,
              mutedTripIds: ['trip_a_r303'],
            };
          }
          throw new SyncEngineError('NETWORK_ERROR', 'Prefs read failed');
        },
        getPushStatus: async () => {
          if (mode === 'userA') {
            return { enabled: true, tokenId: 'tok_r303' };
          }
          throw new SyncEngineError('NETWORK_ERROR', 'Push read failed');
        },
      });

    // Case 1: Live session revocation clears Account A's IBAN, prefs, pushEnabled, and #/t/ hash
    window.history.replaceState(null, '', '/#/t/trip_a_r303');
    const rRevoked = renderSyncProbe(makeRepo());
    await waitFor(() => {
      expect(rRevoked.holder.current?.savedPaymentTemplate.iban).toBe('SK8911000000002612345678');
      expect(rRevoked.holder.current?.notificationPrefs.hideLockScreenAmounts).toBe(true);
      expect(rRevoked.holder.current?.pushEnabled).toBe(true);
    });

    mode = 'revoked';
    await act(async () => {
      authListener?.();
    });

    await waitFor(() => {
      expect(rRevoked.holder.current?.authRevokedNoSession).toBe(true);
    });
    expect(rRevoked.holder.current?.savedPaymentTemplate).toEqual({});
    expect(rRevoked.holder.current?.notificationPrefs.hideLockScreenAmounts).toBe(false);
    expect(rRevoked.holder.current?.notificationPrefs.mutedTripIds).toEqual([]);
    expect(rRevoked.holder.current?.pushEnabled).toBe(false);
    expect(window.location.hash).not.toContain('trip_a_r303');
    rRevoked.unmount();

    // Case 2: Sibling-tab UID switch clears Account A's IBAN, prefs, pushEnabled, activeTrip, and #/t/ hash
    mode = 'userA';
    window.history.replaceState(null, '', '/#/t/trip_a_r303');
    const rSibling = renderSyncProbe(makeRepo());
    await waitFor(() => {
      expect(rSibling.holder.current?.savedPaymentTemplate.iban).toBe('SK8911000000002612345678');
      expect(rSibling.holder.current?.notificationPrefs.hideLockScreenAmounts).toBe(true);
      expect(rSibling.holder.current?.pushEnabled).toBe(true);
    });

    mode = 'userB';
    await act(async () => {
      authListener?.();
    });

    await waitFor(() => {
      expect(rSibling.holder.current?.account.uid).toBe('uid_b_r303');
    });
    expect(rSibling.holder.current?.savedPaymentTemplate).toEqual({});
    expect(rSibling.holder.current?.notificationPrefs.hideLockScreenAmounts).toBe(false);
    expect(rSibling.holder.current?.notificationPrefs.mutedTripIds).toEqual([]);
    expect(rSibling.holder.current?.pushEnabled).toBe(false);
    expect(rSibling.holder.current?.activeTripId).toBeNull();
    expect(rSibling.holder.current?.activeWorkspace).toBeNull();
    expect(window.location.hash).not.toContain('trip_a_r303');
    rSibling.unmount();
  });

  it('plumbs mode: "logout", keeps fullResetEventCount unchanged, blocks cross-tab stale Retry, rejects mutations mid-wipe, and fails closed on teardown errors', async () => {
    const wipeCalls: Array<{ mode?: string } | undefined> = [];
    let persistedSignedIn = false;
    let shouldThrowOnWipe = false;
    let holdWipeResolve: (() => void) | null = null;
    const tripA = makeOverview('trip_logout_a', 'Tatry', 'uid_partner_a');

    const repo = createFirebaseMockRepo({
      getCurrentUid: () => 'uid_partner_a',
      hasPersistedSignedInSession: () => persistedSignedIn,
      getAccountStatus: async () => ({
        uid: 'uid_partner_a',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Partner A',
        email: 'partner.a@example.com',
        emailVerified: true,
      }),
      listJoinedTrips: async () => [tripA],
      listJoinedTripsWithMeta: async () => ({
        trips: [tripA],
        fromCache: false,
        source: 'server',
      }),
      wipeAndSignOut: async (opts) => {
        wipeCalls.push(opts);
        if (holdWipeResolve) {
          await new Promise<void>((resolve) => {
            const done = holdWipeResolve;
            holdWipeResolve = () => {
              done?.();
              resolve();
            };
          });
        }
        if (shouldThrowOnWipe) {
          throw new Error('Synthetic teardown crash');
        }
        return { fullyCleared: false, remainingDbNames: ['firestore/[DEFAULT]/demo/main'] };
      },
    });

    const probe = renderSyncProbe(repo);
    await waitFor(() => {
      expect(probe.holder.current?.account.uid).toBe('uid_partner_a');
      expect(probe.holder.current?.trips).toHaveLength(1);
    });

    // 1. Mid-wipe mutation must be rejected while isWipingRef is true
    let releaseWipe!: () => void;
    holdWipeResolve = () => undefined;
    const heldPromise = new Promise<void>((resolve) => {
      releaseWipe = resolve;
    });
    const origWipe = repo.wipeAndSignOut;
    repo.wipeAndSignOut = async (opts) => {
      wipeCalls.push(opts);
      await heldPromise;
      return { fullyCleared: false, remainingDbNames: ['firestore/[DEFAULT]/demo/main'] };
    };

    let logoutPromise!: Promise<unknown>;
    act(() => {
      logoutPromise = probe.holder.current!.wipeDeviceAndSignOut({ mode: 'logout' });
    });
    await expect(
      probe.holder.current!.renameTrip('trip_logout_a', 'Should Be Rejected'),
    ).rejects.toThrow(/teardown is in progress/i);

    releaseWipe();
    await act(async () => {
      await logoutPromise;
    });
    repo.wipeAndSignOut = origWipe;
    holdWipeResolve = null;

    expect(wipeCalls[0]).toEqual({ mode: 'logout' });
    expect(probe.holder.current?.wipeEventCount).toBe(1);
    expect(probe.holder.current?.fullResetEventCount).toBe(0);
    expect(probe.holder.current?.isWipedSession).toBe(true);
    expect(probe.holder.current?.lastTeardown).toMatchObject({
      mode: 'logout',
      fullyCleared: false,
      remainingDbNames: ['firestore/[DEFAULT]/demo/main'],
      source: 'local',
    });

    // 2. Cross-tab safety (F-02): if Partner B signed in on another tab (rm_had_signed_in_session_v1 = '1'),
    //    Retry from this no-session tab must abort WITHOUT calling repository.wipeAndSignOut()
    const callsBeforeRetry = wipeCalls.length;
    persistedSignedIn = true;
    await act(async () => {
      await probe.holder.current!.wipeDeviceAndSignOut({ mode: 'logout' });
    });
    expect(wipeCalls.length).toBe(callsBeforeRetry);
    expect(probe.holder.current?.lastTeardown).toBeNull();
    expect(probe.holder.current?.isWipedSession).toBe(false);

    // 3. Fail-closed state reset when repository.wipeAndSignOut() throws
    persistedSignedIn = false;
    shouldThrowOnWipe = true;
    await act(async () => {
      await expect(
        probe.holder.current!.wipeDeviceAndSignOut({ mode: 'device-reset' }),
      ).rejects.toThrow('Synthetic teardown crash');
    });
    expect(probe.holder.current?.isWipedSession).toBe(true);
    expect(probe.holder.current?.trips).toEqual([]);
    expect(probe.holder.current?.fullResetEventCount).toBe(1);
    expect(probe.holder.current?.lastTeardown?.fullyCleared).toBe(false);
    expect(probe.holder.current?.lastTeardown?.error).toBeInstanceOf(Error);
    probe.unmount();
  });

  it('does not snapshot a failed/preview-less invite on preserveActiveInvite wipe (prevents infinite checking spinner)', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_failed_invite_wipe' });
    repo.previewInvite = vi.fn(async () => {
      throw new Error('Invite expired');
    });

    const probe = renderSyncProbe(repo);
    await waitFor(() => expect(probe.holder.current?.bootPhase).toBe('ready'));

    await act(async () => {
      await probe.holder.current!.openInviteFromLink(
        'https://astaruch.github.io/rozdelmudro/#/t/trip_bad_inv?k=expiredsecret',
      );
    });
    await waitFor(() => {
      expect(probe.holder.current?.pendingInvite?.preview).toBeNull();
      expect(probe.holder.current?.pendingInvite?.error).toBeTruthy();
    });

    await act(async () => {
      await probe.holder.current!.wipeDeviceAndSignOut({
        mode: 'logout',
        preserveActiveInvite: true,
      });
    });

    expect(probe.holder.current?.pendingInvite).toBeNull();
    probe.unmount();
  });

  it('enforces cross-tab F-02 stale Retry guard on invite-preserving account switches without wiping the new session', async () => {
    const baseRepo = createLocalRepository({ uidOverride: 'uid_invite_f02_a' });
    const created = await baseRepo.createTrip({
      name: 'F-02 Invite Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Partner A',
      initialMemberNames: ['Partner B'],
    });
    let persistedSignedIn = false;
    const wipeCalls: Array<{ mode?: string }> = [];
    const firebaseRepo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      hasPersistedSignedInSession: () => persistedSignedIn,
      wipeAndSignOut: vi.fn(async (opts) => {
        wipeCalls.push({ mode: opts?.mode });
        return { fullyCleared: false, remainingDbNames: ['firestore/[DEFAULT]/demo/main'] };
      }),
    };

    const probe = renderSyncProbe(firebaseRepo);
    await waitFor(() => expect(probe.holder.current?.bootPhase).toBe('ready'));

    await act(async () => {
      await probe.holder.current!.openInviteFromLink(
        `https://astaruch.github.io/rozdelmudro/#/t/${created.trip.id}?k=${created.inviteSecret}`,
      );
    });
    await waitFor(() => {
      expect(probe.holder.current?.pendingInvite?.preview?.tripName).toBe('F-02 Invite Trip');
    });

    // First D6-A invite switch ends in partial wipe
    await act(async () => {
      await probe.holder.current!.wipeDeviceAndSignOut({
        mode: 'logout',
        preserveActiveInvite: true,
      });
    });
    expect(wipeCalls).toHaveLength(1);
    expect(probe.holder.current?.isWipedSession).toBe(true);
    expect(probe.holder.current?.pendingInvite?.accountSwitchPartialWipe).toBe(true);

    // Partner B signs in on another tab -> Retry in Tab 1 MUST abort without calling wipeAndSignOut()
    persistedSignedIn = true;
    await act(async () => {
      await probe.holder.current!.wipeDeviceAndSignOut({
        mode: 'logout',
        preserveActiveInvite: true,
      });
    });
    expect(wipeCalls).toHaveLength(1);
    expect(probe.holder.current?.isWipedSession).toBe(false);
    expect(probe.holder.current?.pendingInvite?.tripId).toBe(created.trip.id);
    expect(probe.holder.current?.pendingInvite?.accountSwitchPartialWipe).toBe(false);
    expect(probe.holder.current?.pendingInvite?.accountSwitchError).toBeNull();
    probe.unmount();
  });

  it('deduplicates overlapping wipeDeviceAndSignOut calls and fences mid-wipe mutations', async () => {
    const baseRepo = createLocalRepository({ uidOverride: 'uid_a9_fence' });
    let releaseWipe!: () => void;
    const wipePromiseGate = new Promise<void>((resolve) => {
      releaseWipe = resolve;
    });
    const wipeSpy = vi.fn(async () => {
      await wipePromiseGate;
      return { fullyCleared: true, remainingDbNames: [] };
    });
    const createSpy = vi.fn(baseRepo.createTrip.bind(baseRepo));
    const unregisterSpy = vi.fn(async () => undefined);
    const savePrefsSpy = vi.fn(async (p: Parameters<NonNullable<TripRepository['saveNotificationPreferences']>>[0]) => p);

    const repo: TripRepository = {
      ...baseRepo,
      wipeAndSignOut: wipeSpy,
      createTrip: createSpy,
      unregisterPushToken: unregisterSpy,
      saveNotificationPreferences: savePrefsSpy,
    };

    const probe = renderSyncProbe(repo);
    await waitFor(() => expect(probe.holder.current?.bootPhase).toBe('ready'));

    let firstWipe!: Promise<unknown>;
    let secondWipe!: Promise<unknown>;
    act(() => {
      firstWipe = probe.holder.current!.wipeDeviceAndSignOut({ mode: 'logout' });
      secondWipe = probe.holder.current!.wipeDeviceAndSignOut({ mode: 'device-reset' });
    });
    expect(firstWipe).toBe(secondWipe);
    expect(wipeSpy).toHaveBeenCalledTimes(1);

    await expect(
      probe.holder.current!.createTrip({
        name: 'Blocked Mid-Wipe Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'A',
        initialMemberNames: ['B'],
      }),
    ).rejects.toThrow(/teardown is in progress/i);
    await expect(probe.holder.current!.disablePushNotifications()).rejects.toThrow(
      /teardown is in progress/i,
    );
    await expect(
      probe.holder.current!.saveNotificationPreferences(probe.holder.current!.notificationPrefs),
    ).rejects.toThrow(/teardown is in progress/i);
    await expect(probe.holder.current!.applySavedPaymentsToActiveTrips({})).rejects.toThrow(
      /teardown is in progress/i,
    );
    await expect(probe.holder.current!.resolveConflict('op_blocked', 'keep-server')).rejects.toThrow(
      /teardown is in progress/i,
    );

    expect(createSpy).not.toHaveBeenCalled();
    expect(unregisterSpy).not.toHaveBeenCalled();
    expect(savePrefsSpy).not.toHaveBeenCalled();

    releaseWipe();
    await act(async () => {
      await firstWipe;
    });
    expect(wipeSpy).toHaveBeenCalledTimes(1);
    probe.unmount();
  });
});
