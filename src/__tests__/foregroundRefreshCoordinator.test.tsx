import 'fake-indexeddb/auto';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Expense } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { enqueueOutboxMutation, wipeAllLocalData } from '../storage';
import {
  ACTIVE_TRIP_PROBE_COOLDOWN_MS,
  closeLocalRepositoryDb,
  createLocalRepository,
  ForegroundRefreshCoordinator,
  getForegroundRefreshChannelName,
  getForegroundRefreshStorageKey,
  getManualSyncChannelName,
  getManualSyncStorageKey,
  HOME_REFRESH_COOLDOWN_MS,
  STALE_FULL_RECONCILE_MS,
  SyncProvider,
  useSync,
  type TripRepository,
} from '../sync';
import { defaultRequestLock } from '../sync/foregroundRefreshCoordinator';
import { resetOwnCommitTrackingForTests } from '../sync/outboxDrainer';

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  public readonly name: string;
  public onmessage: ((event: MessageEvent) => void) | null = null;
  private closed = false;

  constructor(name: string) {
    this.name = name;
    let set = FakeBroadcastChannel.channels.get(name);
    if (!set) {
      set = new Set();
      FakeBroadcastChannel.channels.set(name, set);
    }
    set.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) return;
    const peers = FakeBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer === this || peer.closed) continue;
      peer.onmessage?.({ data } as MessageEvent);
    }
  }

  close(): void {
    this.closed = true;
    FakeBroadcastChannel.channels.get(this.name)?.delete(this);
  }

  static reset(): void {
    for (const set of FakeBroadcastChannel.channels.values()) {
      for (const ch of set) {
        ch.closed = true;
      }
    }
    FakeBroadcastChannel.channels.clear();
  }
}

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_coord_1';
  const baseAmountMinor = rest.baseAmountMinor ?? 1800;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Káva na ceste',
    payerMemberId,
    originalAmountMinor: baseAmountMinor,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor,
    splitMode: 'equal',
    splitInputs: { [payerMemberId]: 1 },
    splitsBaseMinorUnits: { [payerMemberId]: baseAmountMinor },
    isDeleted: false,
    expenseDate: '2026-06-22',
    createdAtIso: '2026-06-22T09:00:00.000Z',
    updatedAtIso: '2026-06-22T09:00:00.000Z',
    createdByMemberId: payerMemberId,
    updatedByMemberId: payerMemberId,
    createdByUid: 'uid_owner',
    updatedByUid: 'uid_owner',
    revision: 1,
    ...rest,
  };
}

describe('Commit 10: ForegroundRefreshCoordinator, BASE_URL cross-tab sync, Trigger 1, online & auto-verify', () => {
  beforeEach(async () => {
    FakeBroadcastChannel.reset();
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(async () => {
    FakeBroadcastChannel.reset();
    vi.restoreAllMocks();
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('scopes storage keys and BroadcastChannel names by BASE_URL with rm_ storage prefixes', () => {
    expect(getForegroundRefreshStorageKey('/rozdelmudro/')).toBe(
      'rm_fg_refresh_state_v1:/rozdelmudro/',
    );
    expect(getForegroundRefreshStorageKey('/')).toBe('rm_fg_refresh_state_v1:/');
    expect(getForegroundRefreshChannelName('/rozdelmudro/')).toBe('rm-fg-refresh:/rozdelmudro/');
    expect(getManualSyncStorageKey('/rozdelmudro/')).toBe(
      'rm_manual_sync_cooldown_ms:/rozdelmudro/',
    );
    expect(getManualSyncChannelName('/rozdelmudro/')).toBe('rm-sync-cooldown:/rozdelmudro/');
  });

  it('makes 0 repo calls across all triggers when session is revoked/wiped', async () => {
    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-22T10:00:00.000Z',
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => true);
    const passiveRefreshHomeTrips = vi.fn(async () => true);
    const syncNow = vi.fn(async () => undefined);
    const retryBoot = vi.fn(async () => undefined);
    const refreshAdminQueue = vi.fn(async () => undefined);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => false,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_1',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-22T09:00:00.000Z',
      hasQueuedOutbox: async () => true,
      retryBoot,
      syncNow,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips,
      refreshAdminQueue,
      storage: createMemoryStorage(),
      createBroadcastChannel: (name) => new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
    });

    await coordinator.onFocus();
    await coordinator.onVisibilityChange();
    await coordinator.onOnline();
    coordinator.onPushHint({ tripId: 'trip_1' });
    coordinator.onPushHint({ refreshAdmin: true });
    coordinator.dispose();

    expect(probeTripVersion).not.toHaveBeenCalled();
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();
    expect(passiveRefreshHomeTrips).not.toHaveBeenCalled();
    expect(syncNow).not.toHaveBeenCalled();
    expect(retryBoot).not.toHaveBeenCalled();
    expect(refreshAdminQueue).not.toHaveBeenCalled();
  });

  it('enforces 30s active-trip probe cooldown, skips refresh on matching updatedAtIso, refreshes only on diff, and reconciles after >30m hidden', async () => {
    let clockMs = 1_000_000;
    let visible = true;
    let localUpdatedAtIso = '2026-06-22T09:00:00.000Z';
    let serverUpdatedAtIso = '2026-06-22T09:00:00.000Z';

    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: serverUpdatedAtIso,
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => {
      localUpdatedAtIso = serverUpdatedAtIso;
      return true;
    });
    const passiveRefreshHomeTrips = vi.fn(async () => false);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => visible,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_alpha',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localUpdatedAtIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips,
      storage: createMemoryStorage(),
      createBroadcastChannel: (name) => new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
    });

    // 1. First resume: probes once, matches localUpdatedAtIso -> 0 workspace refreshes
    await coordinator.onFocus();
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(0);

    // 2. Second resume 10s later (within 30s cooldown): 0 probes!
    clockMs += 10_000;
    await coordinator.onFocus();
    expect(probeTripVersion).toHaveBeenCalledTimes(1);

    // 3. Resume after 30s with remote updatedAtIso bump: 1 probe -> 1 scoped passive refresh
    clockMs += ACTIVE_TRIP_PROBE_COOLDOWN_MS;
    serverUpdatedAtIso = '2026-06-22T09:05:00.000Z';
    await coordinator.onFocus();
    expect(probeTripVersion).toHaveBeenCalledTimes(2);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenLastCalledWith({ includeActivity: false });

    // 4. Tab hidden for >30m -> triggers passive full reconcile (Home + active trip)
    visible = false;
    await coordinator.onVisibilityChange();
    clockMs += STALE_FULL_RECONCILE_MS + 1_000;
    visible = true;
    await coordinator.onVisibilityChange();
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });

  it('coordinates cross-tab winners via BroadcastChannel/localStorage so lagging sibling tabs catch up without re-probing, and enforces 60s Home cooldown without admin checks', async () => {
    const sharedStorage = createMemoryStorage();
    let clockMs = 5_000_000;
    let tab1Iso = '2026-06-22T09:00:00.000Z';
    let tab2Iso = '2026-06-22T09:00:00.000Z';

    const tab1Probe = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-22T09:15:00.000Z',
      fromCache: false,
    }));
    const tab1Passive = vi.fn(async () => {
      tab1Iso = '2026-06-22T09:15:00.000Z';
      return true;
    });
    const tab2Probe = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-22T09:15:00.000Z',
      fromCache: false,
    }));
    const tab2Passive = vi.fn(async () => {
      tab2Iso = '2026-06-22T09:15:00.000Z';
      return true;
    });

    const tab1 = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_shared',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => tab1Iso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: tab1Probe,
      passiveRefreshActiveTrip: tab1Passive,
      passiveRefreshHomeTrips: async () => false,
      storage: sharedStorage,
      createBroadcastChannel: (name) => new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
    });

    const tab2 = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_shared',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => tab2Iso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: tab2Probe,
      passiveRefreshActiveTrip: tab2Passive,
      passiveRefreshHomeTrips: async () => false,
      storage: sharedStorage,
      createBroadcastChannel: (name) => new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
    });

    // Tab 1 wins probe -> broadcasts newer updatedAtIso -> Tab 2 catches up via passive refresh with 0 probes!
    await tab1.onFocus();
    expect(tab1Probe).toHaveBeenCalledTimes(1);
    expect(tab1Passive).toHaveBeenCalledTimes(1);
    expect(tab2Probe).toHaveBeenCalledTimes(0);
    expect(tab2Passive).toHaveBeenCalledTimes(1);

    // Tab 2 focusing 5s later respects cross-tab 30s cooldown -> still 0 probes
    clockMs += 5_000;
    await tab2.onFocus();
    expect(tab2Probe).toHaveBeenCalledTimes(0);

    tab1.dispose();
    tab2.dispose();

    // Home 60s cooldown + zero admin checks
    const homePassive = vi.fn(async () => false);
    const adminQueue = vi.fn(async () => undefined);
    const homeCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => null,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => null,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      passiveRefreshActiveTrip: async () => false,
      passiveRefreshHomeTrips: homePassive,
      refreshAdminQueue: adminQueue,
      storage: createMemoryStorage(),
      createBroadcastChannel: (name) => new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
    });

    await homeCoord.onFocus();
    expect(homePassive).toHaveBeenCalledTimes(1);
    expect(adminQueue).not.toHaveBeenCalled();

    clockMs += HOME_REFRESH_COOLDOWN_MS - 5_000;
    await homeCoord.onFocus();
    expect(homePassive).toHaveBeenCalledTimes(1);

    clockMs += 6_000;
    await homeCoord.onFocus();
    expect(homePassive).toHaveBeenCalledTimes(2);
    expect(adminQueue).not.toHaveBeenCalled();

    homeCoord.dispose();
  });

  it('defers passive commits while PaymentModal/ConflictReviewModal is open and flushes on close', async () => {
    let deferred = true;
    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-22T12:00:00.000Z',
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => true);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => deferred,
      getActiveTripId: () => 'trip_modal',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-22T11:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      storage: createMemoryStorage(),
      createBroadcastChannel: null,
    });

    await coordinator.onFocus();
    expect(probeTripVersion).not.toHaveBeenCalled();
    expect(coordinator.hasPendingDeferredWork()).toBe(true);

    deferred = false;
    await coordinator.flushDeferred();
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(coordinator.hasPendingDeferredWork()).toBe(false);
    coordinator.dispose();
  });

  it('online reconnect drains queued outbox via tracked syncNow (blocking canReloadSafelyNow) and stays read-only passive when outbox is empty', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Online Reconnect Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    let resolveCommit!: () => void;
    let blockCommit = false;
    const probeSpy = vi.fn(base.probeTripVersion!.bind(base));
    const repo: TripRepository = {
      ...base,
      probeTripVersion: probeSpy,
      async commitOutboxMutationTransaction(mut) {
        if (blockCommit) {
          await new Promise<void>((resolve) => {
            resolveCommit = resolve;
          });
        }
        return base.commitOutboxMutationTransaction(mut);
      },
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      syncApi = useSync();
      return null;
    }

    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <Harness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(syncApi?.bootPhase).toBe('ready');
    });
    await act(async () => {
      await syncApi!.selectTrip(created.trip.id);
    });
    await waitFor(() => {
      expect(syncApi?.activeWorkspace?.trip.id).toBe(created.trip.id);
    });

    // 1. Outbox empty -> online triggers passive probe only (never blocks canReloadSafelyNow / isSyncing)
    probeSpy.mockClear();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(probeSpy).toHaveBeenCalledTimes(1);
    });
    expect(syncApi!.isSyncing).toBe(false);
    expect(syncApi!.canReloadSafelyNow()).toBe(true);

    // 2. Outbox non-empty -> online runs tracked syncNow(), keeping canReloadSafelyNow() === false during drain
    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: 'exp_online_drain_1',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExpense({
        id: 'exp_online_drain_1',
        tripId: created.trip.id,
        payerMemberId: created.myMemberId,
      }),
    });

    blockCommit = true;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(syncApi!.isSyncing).toBe(true);
    });
    expect(syncApi!.canReloadSafelyNow()).toBe(false);

    await act(async () => {
      resolveCommit();
    });
    await waitFor(() => {
      expect(syncApi!.isSyncing).toBe(false);
      expect(syncApi!.canReloadSafelyNow()).toBe(true);
    });
  });

  it('maybeAutoVerify performs 0 Firestore reads while still unverified and triggers forceAdminCheck refresh only on false -> true flip', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_unverified' });
    let isVerified = false;
    const checkFastSpy = vi.fn(async () => isVerified);
    const getAccountSpy = vi.fn(async () => ({
      uid: 'uid_unverified',
      isAnonymous: false,
      linkedProvider: 'email' as const,
      displayName: 'Eva',
      email: 'user@example.com',
      emailVerified: isVerified,
    }));
    const listTripsSpy = vi.fn(async () => ({ trips: [], source: 'server' as const }));
    const listAdminSpy = vi.fn(async () => ({ isPlatformAdmin: false, requests: [] }));

    const repo: TripRepository = {
      ...base,
      mode: 'firebase',
      getCurrentUid: () => 'uid_unverified',
      getAccountStatus: getAccountSpy,
      listJoinedTripsWithMeta: listTripsSpy,
      listAdminTripRequests: listAdminSpy,
      checkEmailVerifiedFast: checkFastSpy,
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      syncApi = useSync();
      return null;
    }

    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <Harness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(syncApi?.bootPhase).toBe('ready');
      expect(syncApi?.account.emailVerified).toBe(false);
    });

    // Clear initial boot counts + put home cooldown into storage so focus doesn't trigger home refresh
    getAccountSpy.mockClear();
    listTripsSpy.mockClear();
    listAdminSpy.mockClear();
    checkFastSpy.mockClear();
    window.localStorage.setItem(
      getForegroundRefreshStorageKey(),
      JSON.stringify({ trips: {}, homeCheckedAtMs: Date.now() }),
    );

    // Focus while still unverified -> checkEmailVerifiedFast runs, 0 Firestore reads!
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(checkFastSpy).toHaveBeenCalledTimes(1);
    });
    expect(getAccountSpy).not.toHaveBeenCalled();
    expect(listTripsSpy).not.toHaveBeenCalled();
    expect(listAdminSpy).not.toHaveBeenCalled();

    // Flip verified false -> true after 4s auto-verify throttle
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000);
    isVerified = true;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(checkFastSpy).toHaveBeenCalledTimes(2);
      expect(syncApi?.account.emailVerified).toBe(true);
    });
    expect(listAdminSpy).toHaveBeenCalledWith({ force: true });
    nowSpy.mockRestore();
  });

  it('defaultRequestLock propagates callback throws without re-running fn, while still falling back on locks.request SecurityError', async () => {
    const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
    try {
      const callbackFailure = new Error('boom inside lock');
      const failingFn = vi.fn(async () => {
        throw callbackFailure;
      });
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
          request: async (
            _name: string,
            _opts: { ifAvailable?: boolean },
            cb: (lock: unknown) => Promise<unknown>,
          ) => cb({ name: 'granted' }),
        },
      });

      await expect(defaultRequestLock('test-lock', failingFn)).rejects.toThrow('boom inside lock');
      expect(failingFn).toHaveBeenCalledTimes(1);

      const fallbackFn = vi.fn(async () => undefined);
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
          request: async () => {
            throw new DOMException('Blocked in sandbox', 'SecurityError');
          },
        },
      });

      await expect(defaultRequestLock('test-lock', fallbackFn)).resolves.toEqual({
        acquired: true,
      });
      expect(fallbackFn).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  it('preserves dirty flags & skips cooldown stamps on transient failure, and broadcasts probe-result only after Tab A refresh finishes', async () => {
    let clockMs = 5_000_000;
    const events: string[] = [];
    let shouldFailRefresh = true;
    let shouldFailHome = true;

    const tabA = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_order',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => ({
        exists: true,
        updatedAtIso: '2026-06-24T10:05:00.000Z',
        fromCache: false,
      }),
      passiveRefreshActiveTrip: async () => {
        events.push('tabA-refresh-start');
        if (shouldFailRefresh) {
          throw new Error('transient network failure');
        }
        events.push('tabA-refresh-end');
        return true;
      },
      passiveRefreshHomeTrips: async () => {
        if (shouldFailHome) {
          throw new Error('transient home failure');
        }
        return true;
      },
      createBroadcastChannel: (name) =>
        new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    const tabB = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_order',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      passiveRefreshActiveTrip: async () => {
        events.push('tabB-refresh');
        return true;
      },
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: (name) =>
        new FakeBroadcastChannel(name) as unknown as BroadcastChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    // 1. Transient failure in Tab A: keeps dirtyTripIds, does NOT stamp cooldown, does NOT broadcast
    await tabA.onFocus();
    expect(tabA.hasPendingDeferredWork()).toBe(true);
    expect(events).toEqual(['tabA-refresh-start']);

    // 2. Immediate retry succeeds (proving cooldown was NOT stamped!) and broadcasts AFTER Tab A finishes
    shouldFailRefresh = false;
    clockMs += 1_000;
    await tabA.onFocus();
    expect(tabA.hasPendingDeferredWork()).toBe(false);
    expect(events).toEqual([
      'tabA-refresh-start',
      'tabA-refresh-start',
      'tabA-refresh-end',
      'tabB-refresh',
    ]);

    // 3. Home transient failure keeps dirtyHome and skips 60s cooldown stamp
    const homeRefreshSpy = vi.fn(async () => {
      if (shouldFailHome) throw new Error('home down');
      return true;
    });
    const homeCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => null,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => null,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      passiveRefreshActiveTrip: async () => false,
      passiveRefreshHomeTrips: homeRefreshSpy,
      storage: null,
      createBroadcastChannel: null,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });
    await homeCoord.onFocus();
    expect(homeCoord.hasPendingDeferredWork()).toBe(true);
    shouldFailHome = false;
    clockMs += 1_000;
    await homeCoord.onFocus();
    expect(homeRefreshSpy).toHaveBeenCalledTimes(2);
    expect(homeCoord.hasPendingDeferredWork()).toBe(false);

    tabA.dispose();
    tabB.dispose();
    homeCoord.dispose();
  });

  it('preserves concurrent trip and Home dirty marks added while an in-flight refresh is still running (R2-2)', async () => {
    let clockMs = 8_000_000;
    let deferredCommit = false;
    let resolveTripRefresh!: (v: boolean) => void;
    let emitLive: ((event: { exists: boolean; updatedAtIso: string | null; fromCache: boolean }) => void) | null = null;

    const tripCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => deferredCommit,
      getActiveTripId: () => 'trip_conc_dirty',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => ({
        exists: true,
        updatedAtIso: '2026-06-24T10:05:00.000Z',
        fromCache: false,
      }),
      subscribeTripVersion: (_tripId, onVersion) => {
        emitLive = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip: () =>
        new Promise<boolean>((res) => {
          resolveTripRefresh = res;
        }),
      passiveRefreshHomeTrips: async () => false,
      storage: null,
      createBroadcastChannel: null,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    tripCoord.syncLiveListener();
    const inFlightFocus = tripCoord.onFocus();
    await Promise.resolve();
    await Promise.resolve();

    // User opens PaymentModal mid-refresh and a newer Trigger 3 snapshot marks the trip dirty
    deferredCommit = true;
    emitLive!({ exists: true, updatedAtIso: '2026-06-24T10:06:00.000Z', fromCache: false });

    // In-flight refresh finishes -> MUST NOT wipe the concurrent dirty mark!
    resolveTripRefresh(true);
    await inFlightFocus;
    expect(tripCoord.hasPendingDeferredWork()).toBe(true);

    // Same for Home: a push arriving mid-Home-refresh preserves dirtyHome
    // (asserted via flushDeferred triggering a 2nd passiveRefreshHomeTrips inside cooldown,
    // not just hasPendingDeferredWork which also checks dirtyTripIds).
    let resolveHomeRefresh!: (v: boolean) => void;
    let homeCallCount = 0;
    const passiveRefreshHomeTrips = vi.fn(() => {
      homeCallCount += 1;
      if (homeCallCount === 1) {
        return new Promise<boolean>((res) => {
          resolveHomeRefresh = res;
        });
      }
      return Promise.resolve(true);
    });
    const homeCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => null,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => null,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      passiveRefreshActiveTrip: async () => false,
      passiveRefreshHomeTrips,
      storage: null,
      createBroadcastChannel: null,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    const inFlightHome = homeCoord.onFocus();
    await Promise.resolve();
    homeCoord.onPushHint({ tripId: 'trip_approved_mid_refresh' });
    resolveHomeRefresh(true);
    await inFlightHome;
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(1);
    await homeCoord.flushDeferred();
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(2);

    clockMs += 1_000;
    tripCoord.dispose();
    homeCoord.dispose();
  });

  it('R3-4 / R4-4: prevents post-reset localStorage re-writes, preserves post-reset dirty marks (gen>=1 ABA setup), and lets post-reset callers run fresh instead of coalescing onto aborted pre-reset promises', async () => {
    window.localStorage.clear();
    let deferred = false;
    let resolveTripRefresh!: (v: boolean) => void;
    let resolveHomeRefresh!: (v: boolean) => void;
    let tripRefreshCalls = 0;
    let homeRefreshCalls = 0;
    const postMessage = vi.fn();
    const fakeChannel = {
      postMessage,
      onmessage: null,
      close: vi.fn(),
    } as unknown as BroadcastChannel;

    const passiveRefreshActiveTrip = vi.fn(() => {
      tripRefreshCalls += 1;
      if (tripRefreshCalls === 1) {
        return new Promise<boolean>((res) => {
          resolveTripRefresh = res;
        });
      }
      return Promise.resolve(true);
    });

    const passiveRefreshHomeTrips = vi.fn(() => {
      homeRefreshCalls += 1;
      if (homeRefreshCalls === 1) {
        return new Promise<boolean>((res) => {
          resolveHomeRefresh = res;
        });
      }
      return Promise.resolve(true);
    });

    const tripCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => deferred,
      getActiveTripId: () => 'trip_wipe_race',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => ({
        tripId: 'trip_wipe_race',
        updatedAtIso: '2026-06-24T10:05:00.000Z',
        exists: true,
        fromCache: false,
      }),
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: () => fakeChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    const homeCoord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => deferred,
      getActiveTripId: () => null,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => null,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      passiveRefreshActiveTrip: async () => false,
      passiveRefreshHomeTrips,
      createBroadcastChannel: () => fakeChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    // Establish pre-reset dirty generation >= 1 (true ABA setup), then start both refreshes.
    deferred = true;
    tripCoord.onPushHint({ tripId: 'trip_wipe_race' });
    homeCoord.onPushHint({ tripId: 'trip_home_pre_reset' });
    deferred = false;
    const inFlightTrip = tripCoord.flushDeferred();
    const inFlightHome = homeCoord.flushDeferred();
    await Promise.resolve();
    await Promise.resolve();
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(1);

    // Simulate shared-PC wipe / account switch (reset + clear localStorage) while both runs are in flight.
    tripCoord.reset();
    homeCoord.reset();
    window.localStorage.clear();
    deferred = true;
    tripCoord.onPushHint({ tripId: 'trip_wipe_race' });
    homeCoord.onPushHint({ tripId: 'trip_home_post_reset' });

    // R4-4: A post-reset caller while the pre-reset run is STILL pending must NOT coalesce onto it!
    deferred = false;
    await tripCoord.flushDeferred();
    await homeCoord.flushDeferred();
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(2);

    // Clear storage again, mark post-reset dirty, and NOW let the aborted pre-reset promises finish.
    window.localStorage.clear();
    postMessage.mockClear();
    deferred = true;
    tripCoord.onPushHint({ tripId: 'trip_wipe_race' });
    homeCoord.onPushHint({ tripId: 'trip_home_post_reset_2' });

    resolveTripRefresh(false);
    resolveHomeRefresh(false);
    await inFlightTrip;
    await inFlightHome;

    // Neither pre-reset completion may re-populate wiped localStorage, broadcast, or clear post-reset dirty state!
    expect(window.localStorage.length).toBe(0);
    expect(postMessage).not.toHaveBeenCalled();

    // Non-vacuous Home & Trip dirty-survival proof via flushDeferred() inside cooldown:
    deferred = false;
    await tripCoord.flushDeferred();
    await homeCoord.flushDeferred();
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(3);
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(3);

    tripCoord.dispose();
    homeCoord.dispose();
  });

  it('R5-2: runActiveTripProbeOrReconcile keeps trip dirty and skips cooldown/broadcast on explicit non-fresh outcome', async () => {
    const postMessage = vi.fn();
    const fakeChannel = {
      postMessage,
      close: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as BroadcastChannel;
    let nowMs = 1_780_000_000_000;
    const localIso = '2026-06-24T10:00:00.000Z';
    const remoteIso = '2026-06-24T10:05:00.000Z';
    const passiveRefreshActiveTrip = vi.fn(async () => ({
      committed: false,
      completedFreshRead: false,
    }));
    const passiveRefreshHomeTrips = vi.fn(async () => false);
    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: remoteIso,
      fromCache: false,
    }));

    const coord = new ForegroundRefreshCoordinator({
      now: () => nowMs,
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_r5_2',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips,
      createBroadcastChannel: () => fakeChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    // 1) Probe needsRefresh with completedFreshRead: false and unchanged older localIso
    await coord.onFocus();
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);

    // 2) Dirty flag survived: flushDeferred() re-probes immediately (cooldown was NOT stamped)
    nowMs += 1_000;
    await coord.flushDeferred();
    expect(probeTripVersion).toHaveBeenCalledTimes(2);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    expect(postMessage).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);

    // 3) Stale full reconcile (>30m) with completedFreshRead: false also keeps dirty & skips broadcast
    nowMs += 31 * 60_000;
    await coord.onFocus();
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(3);
    expect(postMessage).not.toHaveBeenCalled();
    // Trip cooldown was NOT stamped, so immediate flushDeferred() retries the probe;
    // Home leg already succeeded, so a follow-up onFocus() runs a forced probe without repeating Home reconcile.
    nowMs += 1_000;
    await coord.onFocus();
    expect(passiveRefreshHomeTrips).toHaveBeenCalledTimes(1);
    expect(probeTripVersion).toHaveBeenCalledTimes(3);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(4);
    expect(postMessage).not.toHaveBeenCalled();

    coord.dispose();
  });

  it('R5-3: exclusive Web Lock contention re-marks dirty on { acquired: false } and superseded lock holder kicks flushDeferred() on exit', async () => {
    const heldLocks = new Set<string>();
    const lockResults: boolean[] = [];
    const createMutexLock =
      () =>
      async (name: string, fn: () => Promise<void>): Promise<{ acquired: boolean }> => {
        if (heldLocks.has(name)) {
          lockResults.push(false);
          return { acquired: false };
        }
        heldLocks.add(name);
        lockResults.push(true);
        try {
          await fn();
          return { acquired: true };
        } finally {
          heldLocks.delete(name);
        }
      };

    const scheduledCallbacks: Array<() => void> = [];
    let resolvePreResetTrip!: (v: boolean) => void;
    let tripCalls = 0;
    const passiveRefreshActiveTrip = vi.fn(() => {
      tripCalls += 1;
      if (tripCalls === 1) {
        return new Promise<boolean>((res) => {
          resolvePreResetTrip = res;
        });
      }
      return Promise.resolve(true);
    });

    const coord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_mutex_r5_3',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => ({
        tripId: 'trip_mutex_r5_3',
        updatedAtIso: '2026-06-24T10:05:00.000Z',
        exists: true,
        fromCache: false,
      }),
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      requestLock: createMutexLock(),
      scheduleTimeout: (fn) => {
        scheduledCallbacks.push(fn);
        return scheduledCallbacks.length as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimeout: () => undefined,
    });

    // 1) Start pre-reset lock holder
    const preResetRun = coord.onFocus();
    await Promise.resolve();
    await Promise.resolve();
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);

    // 2) Reset while lock is held and fire a non-deferred push hint (forceBypassCooldown: true)
    //    WITHOUT pre-marking dirty — verifies { acquired: false } flips dirty false -> true (kills M0)
    coord.reset();
    scheduledCallbacks.length = 0;
    coord.onPushHint({ tripId: 'trip_mutex_r5_3' });
    expect(coord.hasPendingDeferredWork()).toBe(false);
    expect(scheduledCallbacks.length).toBeGreaterThanOrEqual(1);
    scheduledCallbacks.shift()!();
    await vi.waitFor(() => {
      expect(lockResults).toEqual([true, false]);
    });
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(coord.hasPendingDeferredWork()).toBe(true);

    // 3) Release pre-reset lock holder -> superseded holder kicks flushDeferred() automatically
    resolvePreResetTrip(false);
    await preResetRun;
    await vi.waitFor(() => {
      expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    });
    expect(lockResults).toEqual([true, false, true]);
    expect(coord.hasPendingDeferredWork()).toBe(false);

    coord.dispose();
  });

  it('R6-2: probe keeps unloaded trip (null updatedAtIso) dirty and skips cooldown/broadcast on explicit non-fresh outcome', async () => {
    const postMessage = vi.fn();
    const fakeChannel = {
      postMessage,
      close: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as BroadcastChannel;
    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-24T10:05:00.000Z',
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => ({
      committed: false,
      completedFreshRead: false,
    }));

    const coord = new ForegroundRefreshCoordinator({
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_r6_2_unloaded',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => null,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: () => fakeChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    await coord.onFocus();
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(coord.hasPendingDeferredWork()).toBe(true);
    expect(postMessage).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);

    await coord.flushDeferred();
    expect(probeTripVersion).toHaveBeenCalledTimes(2);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);

    coord.dispose();
  });
});
