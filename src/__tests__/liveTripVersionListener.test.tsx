import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseFormView } from '../components/ExpenseFormView';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  ForegroundRefreshCoordinator,
  LIVE_ACTIVITY_THROTTLE_MS,
  LIVE_LISTENER_IDLE_DETACH_MS,
  LIVE_REFRESH_BUDGET_MAX_PER_WINDOW,
  LIVE_REFRESH_BUDGET_WINDOW_MS,
  LIVE_REFRESH_MIN_SPACING_MS,
  LIVE_SNAPSHOT_DEBOUNCE_MS,
  LIVE_SNAPSHOT_MAX_WAIT_MS,
  LIVE_TRANSIENT_BACKOFF_INITIAL_MS,
  OWN_TRIP_BUMP_TTL_MS,
  SyncEngineError,
  SyncProvider,
  useSync,
  type TripRepository,
  type TripVersionSnapshotEvent,
} from '../sync';
import { resetOwnCommitTrackingForTests } from '../sync/outboxDrainer';

describe('Commit 12: Trigger 3 visible-only single-doc trip listener, echo suppression, error policy & idle detach', () => {
  beforeEach(async () => {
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('value-compares snapshots, suppresses own-write echoes at arrival & pre-callback (60s TTL), debounces 2.5s, and spaces live refreshes >= 5s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    let localIso = '2026-06-24T10:00:00.000Z';

    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    const unsubscribeSpy = vi.fn();
    const subscribeTripVersion = vi.fn(
      (
        _tripId: string,
        onVersion: (event: TripVersionSnapshotEvent) => void,
      ) => {
        emitVersion = onVersion;
        return unsubscribeSpy;
      },
    );
    const passiveRefreshActiveTrip = vi.fn(async () => true);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_live_1',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      subscribeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      storage: null,
      createBroadcastChannel: null,
    });

    coordinator.syncLiveListener();
    expect(subscribeTripVersion).toHaveBeenCalledTimes(1);
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 1. Equal updatedAtIso (cache or server) -> no-op
    emitVersion!({ exists: true, updatedAtIso: localIso, fromCache: true });
    emitVersion!({ exists: true, updatedAtIso: localIso, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 500);
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();

    // 2. Own-write echo recorded before snapshot arrival -> suppressed immediately
    const ownIso1 = '2026-06-24T10:01:00.000Z';
    coordinator.recordOwnTripBump('trip_live_1', ownIso1);
    emitVersion!({ exists: true, updatedAtIso: ownIso1, fromCache: true });
    emitVersion!({ exists: true, updatedAtIso: ownIso1, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 500);
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();

    // 3. Own-write echo recorded AFTER arrival but BEFORE 2.5s debounce fires -> suppressed pre-callback!
    const ownIso2 = '2026-06-24T10:02:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: ownIso2, fromCache: false });
    vi.advanceTimersByTime(1_000);
    coordinator.recordOwnTripBump('trip_live_1', ownIso2);
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS);
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();

    // 4. Own-bump TTL expires after 60s
    vi.advanceTimersByTime(OWN_TRIP_BUMP_TTL_MS + 1);
    expect(coordinator.isOwnTripBump('trip_live_1', ownIso2)).toBe(false);

    // 5. Genuine remote update -> debounces 2.5s then triggers passive refresh
    const remoteIso1 = '2026-06-24T10:05:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: remoteIso1, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS - 100);
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    localIso = remoteIso1;

    // 6. Second remote update right away -> enforces >= 5s minimum live spacing
    const remoteIso2 = '2026-06-24T10:05:02.000Z';
    emitVersion!({ exists: true, updatedAtIso: remoteIso2, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS);
    // Only 2.5s elapsed since last live refresh -> must NOT have refreshed yet!
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS - LIVE_SNAPSHOT_DEBOUNCE_MS);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);

    coordinator.dispose();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it('hard-stops on permission-denied until next active refresh, backs off on transient errors, and detaches on 15m idle / hidden / offline / trip switch', async () => {
    vi.useFakeTimers();
    let clockMs = 2_000_000;
    let visible = true;
    let online = true;
    let activeTripId: string | null = 'trip_live_2';

    let emitError: ((err: SyncEngineError) => void) | null = null;
    const unsubs: Array<ReturnType<typeof vi.fn>> = [];
    const subscribeTripVersion = vi.fn(
      (
        _tripId: string,
        _onVersion: (event: TripVersionSnapshotEvent) => void,
        onError?: (err: SyncEngineError) => void,
      ) => {
        emitError = onError ?? null;
        const u = vi.fn();
        unsubs.push(u);
        return u;
      },
    );

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => online,
      isVisible: () => visible,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => activeTripId,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T10:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      subscribeTripVersion,
      passiveRefreshActiveTrip: async () => false,
      passiveRefreshHomeTrips: async () => false,
      storage: null,
      createBroadcastChannel: null,
    });

    // 1. Attach -> transient error triggers exponential backoff (2s)
    coordinator.syncLiveListener();
    expect(subscribeTripVersion).toHaveBeenCalledTimes(1);
    emitError!(new SyncEngineError('NETWORK_ERROR', 'temporary disconnect'));
    expect(coordinator.isLiveListenerAttached()).toBe(false);
    expect(unsubs[0]).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LIVE_TRANSIENT_BACKOFF_INITIAL_MS - 100);
    clockMs += LIVE_TRANSIENT_BACKOFF_INITIAL_MS - 100;
    expect(subscribeTripVersion).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    clockMs += 100;
    expect(subscribeTripVersion).toHaveBeenCalledTimes(2);
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 2. permission-denied -> hard-stop! Does NOT reconnect until markActiveRefreshReset()
    emitError!(new SyncEngineError('PERMISSION_DENIED', 'revoked'));
    expect(coordinator.isLiveListenerAttached()).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    clockMs += 120_000;
    coordinator.syncLiveListener();
    expect(subscribeTripVersion).toHaveBeenCalledTimes(2);

    // Active refresh resets hard-stop -> re-attaches
    coordinator.markActiveRefreshReset();
    expect(subscribeTripVersion).toHaveBeenCalledTimes(3);
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 3. 15-minute inactivity auto-detach + user activity re-attach
    // Activity after 5 min (past 30s throttle) extends timer
    vi.advanceTimersByTime(5 * 60_000);
    clockMs += 5 * 60_000;
    coordinator.onUserActivity();
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 14m59s later -> still attached
    vi.advanceTimersByTime(LIVE_LISTENER_IDLE_DETACH_MS - 1_000);
    clockMs += LIVE_LISTENER_IDLE_DETACH_MS - 1_000;
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 1s later (full 15m idle) -> auto-detached!
    vi.advanceTimersByTime(1_000);
    clockMs += 1_000;
    expect(coordinator.isLiveListenerAttached()).toBe(false);
    expect(unsubs[2]).toHaveBeenCalledTimes(1);

    // Next user interaction re-attaches immediately
    clockMs += LIVE_ACTIVITY_THROTTLE_MS;
    coordinator.onUserActivity();
    expect(subscribeTripVersion).toHaveBeenCalledTimes(4);
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    // 4. Synchronous detach on hidden, offline, and trip switch
    visible = false;
    await coordinator.onVisibilityChange();
    expect(coordinator.isLiveListenerAttached()).toBe(false);

    visible = true;
    await coordinator.onVisibilityChange();
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    online = false;
    coordinator.onOffline();
    expect(coordinator.isLiveListenerAttached()).toBe(false);

    online = true;
    coordinator.syncLiveListener();
    expect(coordinator.isLiveListenerAttached()).toBe(true);

    activeTripId = null;
    coordinator.syncLiveListener();
    expect(coordinator.isLiveListenerAttached()).toBe(false);

    coordinator.dispose();
  });

  it('SyncProvider detaches live listener on wipe and keeps dirty ExpenseFormView intact on permission-denied listener error', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Live Draft Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    let emitError: ((err: SyncEngineError) => void) | null = null;
    const unsubSpy = vi.fn();
    const subscribeSpy = vi.fn(
      (
        _tripId: string,
        _onVersion: (event: TripVersionSnapshotEvent) => void,
        onError?: (err: SyncEngineError) => void,
      ) => {
        emitError = onError ?? null;
        return unsubSpy;
      },
    );

    const repo: TripRepository = {
      ...base,
      subscribeTripVersion: subscribeSpy,
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      syncApi = sync;
      if (!sync.activeWorkspace) return null;
      return <ExpenseFormView onSaved={() => undefined} onCancel={() => undefined} />;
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
      expect(subscribeSpy).toHaveBeenCalledWith(
        created.trip.id,
        expect.any(Function),
        expect.any(Function),
      );
    });

    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;
    fireEvent.change(descInput, { target: { value: 'Rozpísaný výdavok počas listener erroru' } });

    act(() => {
      emitError?.(new SyncEngineError('PERMISSION_DENIED', 'revoked on live stream'));
    });

    // Listener detached, dirty form preserved, activeWorkspace NOT nulled!
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    expect(syncApi!.activeWorkspace?.trip.id).toBe(created.trip.id);
    expect(syncApi!.workspaceError).toBeNull();
    expect(descInput.value).toBe('Rozpísaný výdavok počas listener erroru');
  });

  it('rejects non-canonical updatedAtIso strings, flushes continuous bursts within 10s maxWait, and enforces 6/5min live refresh budget with automatic trailing catch-up probe', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    let localIso = '2026-06-24T12:00:00.000Z';
    let serverIso = localIso;
    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    const probeSpy = vi.fn(async () => ({
      exists: true,
      updatedAtIso: serverIso,
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => {
      localIso = serverIso;
      return true;
    });

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_budget_1',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: probeSpy,
      subscribeTripVersion: (_tripId, onVersion) => {
        emitVersion = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      storage: null,
      createBroadcastChannel: null,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    coordinator.syncLiveListener();

    // 1. Arbitrary 10-40 char strings that pass Firestore's length-only rule are ignored (0 refreshes)
    emitVersion!({ exists: true, updatedAtIso: 'random-abuse-string-1234', fromCache: false });
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24 12:01:00', fromCache: false });
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T12:01:00Z', fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 1_000);
    expect(passiveRefreshActiveTrip).not.toHaveBeenCalled();

    // 2. Continuous rapid burst (every 1.5s, < 2.5s debounce) flushes at <= 10s maxWait instead of starving
    for (let i = 1; i <= 8; i += 1) {
      const iso = new Date(Date.parse('2026-06-24T12:01:00.000Z') + i * 1_500).toISOString();
      serverIso = iso;
      emitVersion!({ exists: true, updatedAtIso: iso, fromCache: false });
      await vi.advanceTimersByTimeAsync(1_500);
    }
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(LIVE_SNAPSHOT_MAX_WAIT_MS).toBe(10_000);

    // Finish the trailing burst refresh after min spacing
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS);
    const countAfterBurst = passiveRefreshActiveTrip.mock.calls.length;
    expect(countAfterBurst).toBeGreaterThanOrEqual(1);

    // 3. Exhaust the remaining 6 refreshes within the 5-minute window
    for (let k = countAfterBurst; k < LIVE_REFRESH_BUDGET_MAX_PER_WINDOW; k += 1) {
      const nextIso = new Date(Date.parse('2026-06-24T12:05:00.000Z') + k * 10_000).toISOString();
      serverIso = nextIso;
      emitVersion!({ exists: true, updatedAtIso: nextIso, fromCache: false });
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS);
    }
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(LIVE_REFRESH_BUDGET_MAX_PER_WINDOW);

    // 7th live snapshot within 5 minutes is blocked by budget, marks trip dirty, and schedules trailing catch-up probe
    const seventhIso = '2026-06-24T12:09:00.000Z';
    serverIso = seventhIso;
    emitVersion!({ exists: true, updatedAtIso: seventhIso, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(LIVE_REFRESH_BUDGET_MAX_PER_WINDOW);
    expect(coordinator.hasPendingDeferredWork()).toBe(true);
    expect(probeSpy).not.toHaveBeenCalled();

    // Even WITHOUT an 8th snapshot, once the 5-minute window slides open, the trailing catch-up probe runs and catches up to seventhIso!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_BUDGET_WINDOW_MS + 1_000);
    expect(probeSpy).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(LIVE_REFRESH_BUDGET_MAX_PER_WINDOW + 1);
    expect(localIso).toBe(seventhIso);
    expect(coordinator.hasPendingDeferredWork()).toBe(false);

    // And subsequent live refreshes work again once user is active
    coordinator.onUserActivity();
    const eighthIso = '2026-06-24T12:15:00.000Z';
    serverIso = eighthIso;
    emitVersion!({ exists: true, updatedAtIso: eighthIso, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(LIVE_REFRESH_BUDGET_MAX_PER_WINDOW + 2);

    coordinator.dispose();
  });

  it('defers Trigger 3 localStorage cooldown stamp until resolution, resets burst anchor on deferral, and reschedules when joined refresh lagged (R2-3, R2-5, R2-8)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
    let localIso = '2026-06-24T14:00:00.000Z';
    let deferredCommit = false;
    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    let mode: 'fail' | 'lag-v2' | 'catch-v3' = 'fail';

    const passiveRefreshActiveTrip = vi.fn(async () => {
      if (mode === 'fail') {
        throw new Error('transient live refresh failure');
      }
      if (mode === 'lag-v2') {
        localIso = '2026-06-24T14:02:00.000Z';
        mode = 'catch-v3';
        return true;
      }
      localIso = '2026-06-24T14:03:00.000Z';
      return true;
    });

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => deferredCommit,
      getActiveTripId: () => 'trip_r2_live',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      subscribeTripVersion: (_tripId, onVersion) => {
        emitVersion = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: null,
    });

    coordinator.syncLiveListener();

    // 1. R2-5: Transient failure must NOT stamp cross-tab localStorage cooldown
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T14:01:00.000Z', fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(coordinator.hasPendingDeferredWork()).toBe(true);
    expect(window.localStorage.length).toBe(0);

    // 2. R2-8: Deferral exit clears burst anchor so a later snapshot after >10s still debounces 2.5s (not 0ms)
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T14:01:30.000Z', fromCache: false });
    vi.advanceTimersByTime(1_000);
    deferredCommit = true;
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);

    // Advance 15s (> 10s maxWait), lift deferral, and emit v3 -> must still wait full 2.5s debounce!
    vi.advanceTimersByTime(15_000);
    deferredCommit = false;
    mode = 'lag-v2';
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T14:03:00.000Z', fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS - 200);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);

    // 3. R2-3: First refresh returns lagged v2 -> detects localIso !== v3 -> reschedules after min spacing -> catches up to v3 & stamps cooldown!
    await vi.advanceTimersByTimeAsync(300);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    expect(localIso).toBe('2026-06-24T14:02:00.000Z');
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(3);
    expect(localIso).toBe('2026-06-24T14:03:00.000Z');
    expect(window.localStorage.length).toBe(1);

    coordinator.dispose();
  });

  it('R4-1 / R4-3: trusts linearizable completedFreshRead without client-clock heuristics, retries joined runs even on prior own/faster timestamps, caps retries to 1, and preserves newer snapshot retry allowance', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    window.localStorage.clear();
    let localIso = '2026-06-24T15:00:00.000Z';
    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    let mode:
      | 'fresh-ahead'
      | 'joined-prior-own'
      | 'joined-faster-skew'
      | 'stalled-aborted'
      | 'fresh-converge' = 'fresh-ahead';
    let nextConvergeIso = localIso;
    const fakeChannel: {
      postMessage: ReturnType<typeof vi.fn>;
      onmessage: ((ev: MessageEvent) => void) | null;
      close: ReturnType<typeof vi.fn>;
    } = {
      postMessage: vi.fn(),
      onmessage: null,
      close: vi.fn(),
    };

    const passiveRefreshActiveTrip = vi.fn(async () => {
      if (mode === 'fresh-ahead') {
        // Fresh linearizable read after snapshot arrived; local holds newer Z_own > pendingIso
        return { committed: true, completedFreshRead: true };
      }
      if (mode === 'joined-prior-own') {
        // Joined older in-flight run that committed prior own write V_own (missing newer remote V_R)
        localIso = '2026-06-24T15:05:00.000Z';
        mode = 'fresh-converge';
        return { committed: true, completedFreshRead: false };
      }
      if (mode === 'joined-faster-skew') {
        // Joined older in-flight run that committed faster-clock T_B > slower-clock remote T_C
        localIso = '2026-06-24T15:21:00.000Z';
        mode = 'fresh-converge';
        return { committed: true, completedFreshRead: false };
      }
      if (mode === 'fresh-converge') {
        localIso = nextConvergeIso;
        return { committed: true, completedFreshRead: true };
      }
      // Aborted / joined run that never catches up
      return { committed: false, completedFreshRead: false };
    });

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_r4_1',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      subscribeTripVersion: (_tripId, onVersion) => {
        emitVersion = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: () => fakeChannel as unknown as BroadcastChannel,
    });

    coordinator.syncLiveListener();

    // 1. Fresh linearizable read when local moved ahead via own Z_own > pendingIso -> 1 refresh, 0 retries!
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T15:01:00.000Z', fromCache: false });
    localIso = '2026-06-24T15:02:00.000Z';
    coordinator.recordOwnTripBump('trip_r4_1', localIso);
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS * 3);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(coordinator.hasPendingDeferredWork()).toBe(false);

    // 2. Joined older run committing prior own bump V_own while newer remote V_R arrived ->
    // MUST NOT suppress V_R via untimed own-bump heuristic; retries once and converges to V_R!
    coordinator.recordOwnTripBump('trip_r4_1', '2026-06-24T15:05:00.000Z');
    mode = 'joined-prior-own';
    nextConvergeIso = '2026-06-24T15:06:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: nextConvergeIso, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    expect(localIso).toBe('2026-06-24T15:05:00.000Z');
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(3);
    expect(localIso).toBe('2026-06-24T15:06:00.000Z');
    expect(coordinator.hasPendingDeferredWork()).toBe(false);

    // 3. Joined older run committing faster-clock T_B (15:21:00) while slower-clock remote T_C (15:20:59.5) arrived ->
    // MUST NOT suppress T_C via `>=` client-clock heuristic; retries once and converges to T_C!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_BUDGET_WINDOW_MS + 1_000);
    mode = 'joined-faster-skew';
    nextConvergeIso = '2026-06-24T15:20:59.500Z';
    emitVersion!({ exists: true, updatedAtIso: nextConvergeIso, fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(4);
    expect(localIso).toBe('2026-06-24T15:21:00.000Z');
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(5);
    expect(localIso).toBe('2026-06-24T15:20:59.500Z');
    expect(coordinator.hasPendingDeferredWork()).toBe(false);

    // 4. Permanently aborted/stalled refresh (`completedFreshRead: false`) caps at 1 retry (NOT 6/6 budget burn).
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS);
    mode = 'stalled-aborted';
    emitVersion!({ exists: true, updatedAtIso: '2026-06-24T15:30:00.000Z', fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + 100);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(7);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS * 4);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(7);
    expect(coordinator.hasPendingDeferredWork()).toBe(true);

    // 5. Broadcast fresh read clears dirty even when local holds a different canonical timestamp.
    mode = 'fresh-ahead';
    localIso = '2026-06-24T15:32:00.000Z';
    fakeChannel.onmessage!(
      new MessageEvent('message', {
        data: {
          type: 'probe-result',
          senderTabId: 'sibling_tab_1',
          tripId: 'trip_r4_1',
          observedUpdatedAtIso: '2026-06-24T15:31:00.000Z',
          checkedAtMs: Date.now(),
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(50);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(8);
    expect(coordinator.hasPendingDeferredWork()).toBe(false);

    coordinator.dispose();

    // 6. R4-3: Lagged refresh for V2 must NOT overwrite newer V3's debounce or downgrade V3's retry allowance!
    let v3LocalIso = '2026-06-24T16:00:00.000Z';
    let v3Emit: ((event: TripVersionSnapshotEvent) => void) | null = null;
    let resolveV2Run!: (res: { committed: boolean; completedFreshRead: boolean }) => void;
    let v3Calls = 0;
    const v3Refresh = vi.fn(() => {
      v3Calls += 1;
      if (v3Calls === 1) {
        return new Promise<{ committed: boolean; completedFreshRead: boolean }>((res) => {
          resolveV2Run = res;
        });
      }
      if (v3Calls === 2) {
        // V3's first attempt joins an older run returning V2 -> needs its own fresh retry allowance!
        v3LocalIso = '2026-06-24T16:02:00.000Z';
        return Promise.resolve({ committed: true, completedFreshRead: false });
      }
      v3LocalIso = '2026-06-24T16:03:00.000Z';
      return Promise.resolve({ committed: true, completedFreshRead: true });
    });

    const v3Coord = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_r4_3',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => v3LocalIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: async () => null,
      subscribeTripVersion: (_tripId, onVersion) => {
        v3Emit = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip: v3Refresh,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: null,
    });

    v3Coord.syncLiveListener();
    v3Emit!({ exists: true, updatedAtIso: '2026-06-24T16:02:00.000Z', fromCache: false });
    await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
    expect(v3Refresh).toHaveBeenCalledTimes(1);

    // Newer snapshot V3 arrives while V2's refresh is still in flight
    v3Emit!({ exists: true, updatedAtIso: '2026-06-24T16:03:00.000Z', fromCache: false });
    // V2's run resolves lagged (still at 16:00:00) -> must NOT downgrade V3's allowPostJoinRetry!
    resolveV2Run({ committed: false, completedFreshRead: false });
    await Promise.resolve();
    await Promise.resolve();

    // Advance past V3's debounce + min spacing -> V3 attempt 1 runs (joins older V2) -> V3 STILL retries and converges to V3!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS + 200);
    expect(v3Refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + 200);
    expect(v3Refresh).toHaveBeenCalledTimes(3);
    expect(v3LocalIso).toBe('2026-06-24T16:03:00.000Z');
    expect(v3Coord.hasPendingDeferredWork()).toBe(false);

    v3Coord.dispose();
  });

  it('R3-3: schedules trailing catch-up probe when 6th refresh lags or broadcast fails, and cancels timer on trip switch or dispose', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(6_000_000);
    window.localStorage.clear();
    let activeTripId: string | null = 'trip_r3_3';
    let localIso = '2026-06-24T16:00:00.000Z';
    let serverIso = localIso;
    let failNextRefresh = false;
    let lagSixthRefresh = false;
    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    const fakeChannel: {
      postMessage: ReturnType<typeof vi.fn>;
      onmessage: ((ev: MessageEvent) => void) | null;
      close: ReturnType<typeof vi.fn>;
    } = {
      postMessage: vi.fn(),
      onmessage: null,
      close: vi.fn(),
    };

    const probeTripVersion = vi.fn(async (tripId: string) => ({
      tripId,
      updatedAtIso: serverIso,
      exists: true,
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => {
      if (failNextRefresh) {
        failNextRefresh = false;
        throw new Error('transient broadcast refresh error');
      }
      if (lagSixthRefresh) {
        lagSixthRefresh = false;
        // Joined an older in-flight refresh that did not advance to `serverIso` yet
        return true;
      }
      localIso = serverIso;
      return true;
    });

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => activeTripId,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      subscribeTripVersion: (_tripId, onVersion) => {
        emitVersion = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: () => fakeChannel as unknown as BroadcastChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    coordinator.syncLiveListener();

    // Burn 5 normal live budget slots, then make the 6th refresh lag behind its snapshot (budget now 6/6).
    for (let i = 1; i <= LIVE_REFRESH_BUDGET_MAX_PER_WINDOW; i += 1) {
      const nextIso = `2026-06-24T16:0${i}:00.000Z`;
      serverIso = nextIso;
      if (i === LIVE_REFRESH_BUDGET_MAX_PER_WINDOW) {
        lagSixthRefresh = true;
      }
      emitVersion!({ exists: true, updatedAtIso: nextIso, fromCache: false });
      await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS);
    }
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(LIVE_REFRESH_BUDGET_MAX_PER_WINDOW);
    expect(localIso).toBe('2026-06-24T16:05:00.000Z');
    expect(coordinator.hasPendingDeferredWork()).toBe(true);

    // Sibling broadcast arrives and fails while budget is exhausted -> must NOT cancel the armed catch-up timer!
    failNextRefresh = true;
    fakeChannel.onmessage!(
      new MessageEvent('message', {
        data: {
          type: 'probe-result',
          senderTabId: 'sibling_tab_2',
          tripId: 'trip_r3_3',
          observedUpdatedAtIso: serverIso,
          checkedAtMs: Date.now(),
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(50);
    expect(probeTripVersion).not.toHaveBeenCalled();

    // Advance past the 5-minute budget window with ZERO 7th snapshot -> trailing catch-up probe fires and catches up!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_BUDGET_WINDOW_MS + 200);
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(localIso).toBe('2026-06-24T16:06:00.000Z');

    // Re-exhaust budget and switch active trip -> catch-up timer must be cancelled (0 probes for old trip).
    for (let i = 1; i <= LIVE_REFRESH_BUDGET_MAX_PER_WINDOW; i += 1) {
      const nextIso = `2026-06-24T16:1${i}:00.000Z`;
      serverIso = nextIso;
      emitVersion!({ exists: true, updatedAtIso: nextIso, fromCache: false });
      await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS);
    }
    serverIso = '2026-06-24T16:19:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: serverIso, fromCache: false });
    activeTripId = 'trip_other';
    coordinator.syncLiveListener();
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_BUDGET_WINDOW_MS + 200);
    expect(probeTripVersion).toHaveBeenCalledTimes(1);

    coordinator.dispose();
  });

  it('R4-2: syncLiveStateAfterTripRefresh preserves newer V3 debounce and armed catch-up timer arriving mid-broadcast or mid-probe refresh', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(7_000_000);
    window.localStorage.clear();
    let localIso = '2026-06-24T17:00:00.000Z';
    let serverIso = localIso;
    let emitVersion: ((event: TripVersionSnapshotEvent) => void) | null = null;
    let resolveDeferredRefresh: ((res: { committed: boolean; completedFreshRead: boolean }) => void) | null = null;
    let holdNextRefresh = false;

    const fakeChannel: {
      postMessage: ReturnType<typeof vi.fn>;
      onmessage: ((ev: MessageEvent) => void) | null;
      close: ReturnType<typeof vi.fn>;
    } = {
      postMessage: vi.fn(),
      onmessage: null,
      close: vi.fn(),
    };

    const probeTripVersion = vi.fn(async (tripId: string) => ({
      tripId,
      updatedAtIso: serverIso,
      exists: true,
      fromCache: false,
    }));

    const passiveRefreshActiveTrip = vi.fn(async () => {
      if (holdNextRefresh) {
        holdNextRefresh = false;
        return new Promise<{ committed: boolean; completedFreshRead: boolean }>((res) => {
          resolveDeferredRefresh = res;
        });
      }
      localIso = serverIso;
      return { committed: true, completedFreshRead: true };
    });

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => true,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => 'trip_r4_2',
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => localIso,
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      subscribeTripVersion: (_tripId, onVersion) => {
        emitVersion = onVersion;
        return () => undefined;
      },
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      createBroadcastChannel: () => fakeChannel as unknown as BroadcastChannel,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    coordinator.syncLiveListener();

    // Case A (non-exhausted budget): Broadcast for V2 starts refresh; V3 arrives mid-refresh.
    // Broadcast resolves at V2 -> must NOT wipe V3's pending debounce timer!
    holdNextRefresh = true;
    fakeChannel.onmessage!(
      new MessageEvent('message', {
        data: {
          type: 'probe-result',
          senderTabId: 'sibling_tab_a',
          tripId: 'trip_r4_2',
          observedUpdatedAtIso: '2026-06-24T17:02:00.000Z',
          checkedAtMs: Date.now(),
        },
      }),
    );
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);

    serverIso = '2026-06-24T17:03:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: serverIso, fromCache: false });

    localIso = '2026-06-24T17:02:00.000Z';
    resolveDeferredRefresh!({ committed: true, completedFreshRead: true });
    await Promise.resolve();
    await Promise.resolve();

    // Advance past debounce + min spacing -> V3's preserved timer fires and catches up to V3!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS + 200);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(2);
    expect(localIso).toBe('2026-06-24T17:03:00.000Z');

    // Case B (exhausted budget): Exhaust remaining 5 budget slots (total 6/6), then start broadcast for V10;
    // while V10 is in flight, V11 arrives (exhausted -> marks dirty & arms catch-up timer).
    // V10 resolves -> must NOT cancel the armed catch-up timer!
    for (let i = 4; i <= 8; i += 1) {
      serverIso = `2026-06-24T17:0${i}:00.000Z`;
      emitVersion!({ exists: true, updatedAtIso: serverIso, fromCache: false });
      await vi.advanceTimersByTimeAsync(LIVE_SNAPSHOT_DEBOUNCE_MS + 100);
      await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS);
    }
    const callsBeforeExhaustedBroadcast = passiveRefreshActiveTrip.mock.calls.length;

    holdNextRefresh = true;
    fakeChannel.onmessage!(
      new MessageEvent('message', {
        data: {
          type: 'probe-result',
          senderTabId: 'sibling_tab_b',
          tripId: 'trip_r4_2',
          observedUpdatedAtIso: '2026-06-24T17:10:00.000Z',
          checkedAtMs: Date.now(),
        },
      }),
    );
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(callsBeforeExhaustedBroadcast + 1);

    // Exhausted snapshot V11 arrives mid-broadcast -> bumps dirtyTripGen & arms catch-up timer
    serverIso = '2026-06-24T17:11:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: serverIso, fromCache: false });

    localIso = '2026-06-24T17:10:00.000Z';
    resolveDeferredRefresh!({ committed: true, completedFreshRead: true });
    await Promise.resolve();
    await Promise.resolve();

    // Advance past 5-min window -> preserved catch-up timer fires probe and catches up to V11!
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_BUDGET_WINDOW_MS + 200);
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(localIso).toBe('2026-06-24T17:11:00.000Z');

    // Case C (probe path): onFocus() probe starts refresh for V12; V13 arrives mid-refresh -> V13 survives!
    await vi.advanceTimersByTimeAsync(35_000);
    serverIso = '2026-06-24T17:12:00.000Z';
    holdNextRefresh = true;
    const focusPromise = coordinator.onFocus();
    await Promise.resolve();
    await Promise.resolve();

    serverIso = '2026-06-24T17:13:00.000Z';
    emitVersion!({ exists: true, updatedAtIso: serverIso, fromCache: false });

    localIso = '2026-06-24T17:12:00.000Z';
    resolveDeferredRefresh!({ committed: true, completedFreshRead: true });
    await focusPromise;

    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MIN_SPACING_MS + LIVE_SNAPSHOT_DEBOUNCE_MS + 200);
    expect(localIso).toBe('2026-06-24T17:13:00.000Z');

    coordinator.dispose();
  });
});
