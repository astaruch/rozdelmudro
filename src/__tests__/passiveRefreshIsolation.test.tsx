import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseFormView } from '../components/ExpenseFormView';
import { SyncStatusBar } from '../components/home/SyncStatusBar';
import type { Expense } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  SyncEngineError,
  SyncProvider,
  useSync,
  type TripRepository,
  type TripWorkspace,
} from '../sync';
import { resetOwnCommitTrackingForTests } from '../sync/outboxDrainer';
import type {
  ForegroundRefreshCoordinatorDeps,
  PassiveRefreshOutcome,
} from '../sync/foregroundRefreshCoordinator';

const coordinatorCapture = vi.hoisted(() => ({
  lastDeps: null as ForegroundRefreshCoordinatorDeps | null,
}));

vi.mock('../sync/foregroundRefreshCoordinator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sync/foregroundRefreshCoordinator')>();
  class WrappedForegroundRefreshCoordinator extends actual.ForegroundRefreshCoordinator {
    constructor(deps: ForegroundRefreshCoordinatorDeps) {
      super(deps);
      coordinatorCapture.lastDeps = deps;
    }
  }
  return {
    ...actual,
    ForegroundRefreshCoordinator: WrappedForegroundRefreshCoordinator,
  };
});

function makeExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_passive_1';
  const baseAmountMinor = rest.baseAmountMinor ?? 2500;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Pôvodný obed',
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
    expenseDate: '2026-06-20',
    createdAtIso: '2026-06-20T12:00:00.000Z',
    updatedAtIso: '2026-06-20T12:00:00.000Z',
    createdByMemberId: payerMemberId,
    updatedByMemberId: payerMemberId,
    createdByUid: 'uid_owner',
    updatedByUid: 'uid_owner',
    revision: 1,
    ...rest,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Commit 9: passive refresh isolation, shared generation ordering, and calm D5-A SyncStatusBar', () => {
  beforeEach(async () => {
    coordinatorCapture.lastDeps = null;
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
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('isolates isPassiveRefreshing from isSyncing/canReloadSafelyNow, keeps idle timestamps outside aria-live, announces changed refreshes calmly, and auto-clears after 2.5s', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Nízke Tatry',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    const initialWs = await base.getTripWorkspace(created.trip.id, { includeActivity: true });
    let pendingDeferred: ReturnType<typeof createDeferred<TripWorkspace>> | null = null;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        if (pendingDeferred) {
          const d = pendingDeferred;
          pendingDeferred = null;
          return d.promise;
        }
        return base.getTripWorkspace(tripId, options);
      },
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      syncApi = sync;
      return (
        <SyncStatusBar
          conflictsCount={sync.conflicts.length}
          isOnline={sync.isOnline}
          isSyncing={sync.isSyncing}
          queuedCount={sync.queuedCount}
          lastSyncLabel={sync.lastSyncLabel}
          manualSyncFeedback={sync.manualSyncFeedback}
          passiveUpdateAnnouncementActive={sync.passiveUpdateAnnouncementActive}
          hasAccountUid={sync.account.uid !== ''}
          onOpenConflictModal={() => sync.setConflictModalOpen(true)}
          onSyncNow={sync.syncNow}
          onManualSyncNow={sync.manualSyncNow}
        />
      );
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

    // D5-A: visible idle timestamp sits strictly outside aria-live, and sr-only live region starts empty
    const visibleOnlineLabel = screen.getByTestId('status-bar-online-label');
    expect(visibleOnlineLabel).not.toHaveAttribute('aria-live');
    expect(visibleOnlineLabel).not.toHaveAttribute('role');
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent('');

    // 1. Unchanged passive refresh stays 100% invisible and isolated from isSyncing/canReloadSafelyNow
    const unchangedDeferred = createDeferred<TripWorkspace>();
    pendingDeferred = unchangedDeferred;
    let unchangedResult = true;
    act(() => {
      void syncApi!.passiveRefreshActiveTrip().then((res) => {
        unchangedResult = res;
      });
    });
    await waitFor(() => {
      expect(syncApi!.isPassiveRefreshing).toBe(true);
    });
    expect(syncApi!.isSyncing).toBe(false);
    expect(syncApi!.isAsyncBusy).toBe(false);
    expect(syncApi!.canReloadSafelyNow()).toBe(true);

    await act(async () => {
      unchangedDeferred.resolve({ ...initialWs, activityLoaded: false, activity: [] });
      await unchangedDeferred.promise;
    });
    await waitFor(() => {
      expect(syncApi!.isPassiveRefreshing).toBe(false);
    });
    expect(unchangedResult).toBe(false);
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent('');

    // 2. Changed passive refresh commits remote update and emits single calm sr-only cue
    const remoteExp = makeExpense({
      id: 'exp_remote_added',
      tripId: created.trip.id,
      payerMemberId: created.myMemberId,
      description: 'Remote večera',
      updatedAtIso: '2026-06-21T18:00:00.000Z',
    });
    const changedWs: TripWorkspace = {
      ...initialWs,
      trip: {
        ...initialWs.trip,
        updatedAtIso: '2026-06-21T18:00:00.000Z',
      },
      expenses: [remoteExp],
      activity: [],
      activityLoaded: false,
    };
    const changedDeferred = createDeferred<TripWorkspace>();
    pendingDeferred = changedDeferred;

    let changedResult = false;
    await act(async () => {
      const p = syncApi!.passiveRefreshActiveTrip();
      changedDeferred.resolve(changedWs);
      changedResult = await p;
    });

    expect(changedResult).toBe(true);
    expect(syncApi!.activeWorkspace?.expenses.some((e) => e.id === 'exp_remote_added')).toBe(true);
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent(
      'Výlet bol aktualizovaný',
    );

    // Auto-clears the sr-only passive cue after 2.5s
    await waitFor(
      () => {
        expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent('');
      },
      { timeout: 3_500 },
    );
  });

  it('discards a passive fetch resolving after an active save via shared monotonic generation ordering', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Pieniny',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    let passiveDeferred: ReturnType<typeof createDeferred<TripWorkspace>> | null = null;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        if (options?.includeActivity === false && passiveDeferred) {
          const d = passiveDeferred;
          passiveDeferred = null;
          return d.promise;
        }
        return base.getTripWorkspace(tripId, options);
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

    const staleSnapshotBeforeSave = await base.getTripWorkspace(created.trip.id, {
      includeActivity: false,
    });

    // Start slow passive refresh BEFORE the active save
    const slowPassive = createDeferred<TripWorkspace>();
    passiveDeferred = slowPassive;
    let passiveCommitted = true;
    const passivePromise = (async () => {
      passiveCommitted = await syncApi!.passiveRefreshActiveTrip({ includeActivity: false });
    })();

    await waitFor(() => {
      expect(syncApi!.isPassiveRefreshing).toBe(true);
    });

    // Execute an active save while the passive fetch is still in flight
    const newExp = makeExpense({
      id: 'exp_active_wins',
      tripId: created.trip.id,
      payerMemberId: created.myMemberId,
      description: 'Môj čerstvý výdavok',
    });
    await act(async () => {
      await syncApi!.submitExpenseMutation({
        tripId: created.trip.id,
        expenseId: newExp.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: newExp,
      });
    });

    expect(syncApi!.activeWorkspace?.expenses.some((e) => e.id === 'exp_active_wins')).toBe(true);

    // Now resolve the older passive fetch with a stale (different) snapshot
    await act(async () => {
      slowPassive.resolve({
        ...staleSnapshotBeforeSave,
        trip: {
          ...staleSnapshotBeforeSave.trip,
          name: 'STALE_OVERWRITE_ATTEMPT',
          updatedAtIso: '2025-01-01T00:00:00.000Z',
        },
        expenses: [],
      });
      await passivePromise;
    });

    expect(passiveCommitted).toBe(false);
    expect(syncApi!.activeWorkspace?.trip.name).toBe('Pieniny');
    expect(syncApi!.activeWorkspace?.expenses.some((e) => e.id === 'exp_active_wins')).toBe(true);
  });

  it('keeps dirty ExpenseFormView mounted when passiveRefreshActiveTrip hits PERMISSION_DENIED', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Fatra',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    let failPassiveWithPermissionDenied = false;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        if (failPassiveWithPermissionDenied && options?.includeActivity === false) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Membership revoked passively');
        }
        return base.getTripWorkspace(tripId, options);
      },
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      syncApi = sync;
      if (!sync.activeWorkspace) {
        return <div data-testid="workspace-missing">missing</div>;
      }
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
      expect(screen.getByTestId('expense-description-input')).toBeInTheDocument();
    });

    const descInput = screen.getByTestId('expense-description-input') as HTMLInputElement;
    fireEvent.change(descInput, { target: { value: 'Rozpracovaný drahý výdavok' } });
    expect(descInput.value).toBe('Rozpracovaný drahý výdavok');

    failPassiveWithPermissionDenied = true;
    let committed = true;
    await act(async () => {
      committed = await syncApi!.passiveRefreshActiveTrip({ includeActivity: false });
    });

    expect(committed).toBe(false);
    expect(syncApi!.activeWorkspace?.trip.id).toBe(created.trip.id);
    expect(syncApi!.workspaceError).toBeNull();
    expect(screen.queryByTestId('workspace-missing')).not.toBeInTheDocument();
    expect((screen.getByTestId('expense-description-input') as HTMLInputElement).value).toBe(
      'Rozpracovaný drahý výdavok',
    );
  });

  it('R3-6: isolates rethrowOnError per caller when concurrent passiveRefreshActiveTrip calls deduplicate', async () => {
    const baseRepo = createLocalRepository();
    const created = await baseRepo.createTrip({
      name: 'Dedup Isolation Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
    });

    let deferredFetch: ReturnType<typeof createDeferred<TripWorkspace>> | null = null;
    let passiveFetchCalls = 0;

    const repo: TripRepository = {
      ...baseRepo,
      getTripWorkspace: async (tripId, opts) => {
        if (tripId === created.trip.id && opts?.includeActivity === false && deferredFetch) {
          passiveFetchCalls += 1;
          return deferredFetch.promise;
        }
        return baseRepo.getTripWorkspace(tripId, opts);
      },
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      syncApi = sync;
      return <div data-testid="dedup-harness">{sync.activeWorkspace?.trip.id ?? 'none'}</div>;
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

    const callPassive = syncApi!.passiveRefreshActiveTrip as (options?: {
      includeActivity?: boolean;
      bypassLedgerCache?: boolean;
      rethrowOnError?: boolean;
    }) => Promise<boolean>;

    // Direction 1: Non-rethrow owner + rethrow joiner share 1 fetch and honor independent error policies
    deferredFetch = createDeferred<TripWorkspace>();
    const nonRethrowOwner = callPassive({
      includeActivity: false,
      rethrowOnError: false,
    });
    const rethrowJoiner = callPassive({
      includeActivity: false,
      rethrowOnError: true,
    });
    expect(passiveFetchCalls).toBe(1);

    const err1 = new SyncEngineError('NETWORK_ERROR', 'Simulated passive failure 1');
    const settled1 = Promise.allSettled([nonRethrowOwner, rethrowJoiner]);
    await act(async () => {
      deferredFetch!.reject(err1);
      await settled1;
    });
    const [ownerRes1, joinerRes1] = await settled1;
    expect(ownerRes1).toEqual({ status: 'fulfilled', value: false });
    expect(joinerRes1.status).toBe('rejected');
    expect((joinerRes1 as PromiseRejectedResult).reason).toBe(err1);
    expect(syncApi!.workspaceError).toBeNull();

    // Direction 2: Rethrow owner + non-rethrow joiner share 1 fetch and honor independent error policies
    deferredFetch = createDeferred<TripWorkspace>();
    const rethrowOwner = callPassive({
      includeActivity: false,
      rethrowOnError: true,
    });
    const nonRethrowJoiner = callPassive({
      includeActivity: false,
      rethrowOnError: false,
    });
    expect(passiveFetchCalls).toBe(2);

    const err2 = new SyncEngineError('NETWORK_ERROR', 'Simulated passive failure 2');
    const settled2 = Promise.allSettled([rethrowOwner, nonRethrowJoiner]);
    await act(async () => {
      deferredFetch!.reject(err2);
      await settled2;
    });
    const [ownerRes2, joinerRes2] = await settled2;
    expect(ownerRes2.status).toBe('rejected');
    expect((ownerRes2 as PromiseRejectedResult).reason).toBe(err2);
    expect(joinerRes2).toEqual({ status: 'fulfilled', value: false });
    expect(syncApi!.workspaceError).toBeNull();
  });

  it('R5-4: reports PassiveRefreshOutcome.completedFreshRead accurately for fresh commit, joiner, no-change, fromCache, and aborted epoch', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Outcome Contract Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });
    const baseWs = await base.getTripWorkspace(created.trip.id, { includeActivity: true });
    let pendingWs: ReturnType<typeof createDeferred<TripWorkspace>> | null = null;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        if (pendingWs) {
          const d = pendingWs;
          pendingWs = null;
          return d.promise;
        }
        return base.getTripWorkspace(tripId, options);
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
      expect(coordinatorCapture.lastDeps).not.toBeNull();
      expect(syncApi?.activeWorkspace?.trip.id).toBe(created.trip.id);
    });

    const invokeDetailed = () =>
      coordinatorCapture.lastDeps!.passiveRefreshActiveTrip({
        includeActivity: false,
      }) as Promise<PassiveRefreshOutcome>;

    // 1) Fresh commit owner -> { committed: true, completedFreshRead: true }; concurrent joiner -> completedFreshRead: false
    const d1 = createDeferred<TripWorkspace>();
    pendingWs = d1;
    const updatedWs1: TripWorkspace = {
      ...baseWs,
      trip: { ...baseWs.trip, updatedAtIso: '2026-06-24T10:05:00.000Z' },
      expenses: [
        makeExpense({
          id: 'exp_r5_4_1',
          tripId: created.trip.id,
          payerMemberId: baseWs.members[0]!.id,
        }),
      ],
      activityLoaded: false,
    };
    const owner1 = invokeDetailed();
    const joiner1 = invokeDetailed();
    let ownerOutcome1!: PassiveRefreshOutcome;
    let joinerOutcome1!: PassiveRefreshOutcome;
    await act(async () => {
      d1.resolve(updatedWs1);
      [ownerOutcome1, joinerOutcome1] = await Promise.all([owner1, joiner1]);
    });
    expect(ownerOutcome1).toEqual({ committed: true, completedFreshRead: true });
    expect(joinerOutcome1).toEqual({ committed: true, completedFreshRead: false });

    // 2) No-change server read -> { committed: false, completedFreshRead: true }
    const d2 = createDeferred<TripWorkspace>();
    pendingWs = d2;
    const noChangePromise = invokeDetailed();
    let noChangeOutcome!: PassiveRefreshOutcome;
    await act(async () => {
      d2.resolve(updatedWs1);
      noChangeOutcome = await noChangePromise;
    });
    expect(noChangeOutcome).toEqual({ committed: false, completedFreshRead: true });

    // 3) fromCache: true workspace -> { committed: false, completedFreshRead: false } and does NOT commit stale data
    const d3 = createDeferred<TripWorkspace>();
    pendingWs = d3;
    const cachedWs: TripWorkspace = {
      ...updatedWs1,
      fromCache: true,
      trip: { ...updatedWs1.trip, updatedAtIso: '2026-06-24T10:10:00.000Z' },
      expenses: [
        makeExpense({
          id: 'exp_r5_4_torn_cache',
          tripId: created.trip.id,
          payerMemberId: baseWs.members[0]!.id,
        }),
      ],
    };
    const cachePromise = invokeDetailed();
    let cacheOutcome!: PassiveRefreshOutcome;
    await act(async () => {
      d3.resolve(cachedWs);
      cacheOutcome = await cachePromise;
    });
    expect(cacheOutcome).toEqual({ committed: false, completedFreshRead: false });
    expect(syncApi!.activeWorkspace?.expenses.map((e) => e.id)).toEqual(['exp_r5_4_1']);

    // 4) Aborted/superseded epoch (switch trip to null mid-flight) -> { committed: false, completedFreshRead: false }
    const d4 = createDeferred<TripWorkspace>();
    pendingWs = d4;
    const abortedPromise = invokeDetailed();
    await act(async () => {
      await syncApi!.selectTrip(null);
    });
    let abortedOutcome!: PassiveRefreshOutcome;
    await act(async () => {
      d4.resolve({
        ...updatedWs1,
        trip: { ...updatedWs1.trip, updatedAtIso: '2026-06-24T10:15:00.000Z' },
      });
      abortedOutcome = await abortedPromise;
    });
    expect(abortedOutcome).toEqual({ committed: false, completedFreshRead: false });
  });

  it('R6-3b: bypasses in-flight passive refresh dedup after route/refresh epoch bump (kills M2b)', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Epoch Dedup Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });
    const baseWs = await base.getTripWorkspace(created.trip.id, { includeActivity: true });
    let pendingWsQueue: Array<ReturnType<typeof createDeferred<TripWorkspace>>> = [];
    let fetchCount = 0;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        fetchCount += 1;
        const nextDeferred = pendingWsQueue.shift();
        if (nextDeferred) {
          return nextDeferred.promise;
        }
        return base.getTripWorkspace(tripId, options);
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
      expect(coordinatorCapture.lastDeps).not.toBeNull();
      expect(syncApi?.activeWorkspace?.trip.id).toBe(created.trip.id);
    });

    const invokeDetailed = () =>
      coordinatorCapture.lastDeps!.passiveRefreshActiveTrip({
        includeActivity: false,
      }) as Promise<PassiveRefreshOutcome>;

    // 1) Start pre-epoch owner passive refresh (left pending)
    const dOldOwner = createDeferred<TripWorkspace>();
    pendingWsQueue = [dOldOwner];
    const fetchesBeforeOwner = fetchCount;
    const oldOwnerPromise = invokeDetailed();
    expect(fetchCount).toBe(fetchesBeforeOwner + 1);

    // 2) Bump routeSeq + refreshSeq on the SAME tripId via selectTrip while dOldOwner is still pending
    await act(async () => {
      await syncApi!.selectTrip(created.trip.id);
    });

    // 3) New caller after epoch bump MUST NOT join dOldOwner — must start a fresh read and get completedFreshRead: true
    const dNewOwner = createDeferred<TripWorkspace>();
    pendingWsQueue = [dNewOwner];
    const fetchesBeforeNew = fetchCount;
    const newOwnerPromise = invokeDetailed();
    expect(fetchCount).toBe(fetchesBeforeNew + 1);

    const updatedWs: TripWorkspace = {
      ...baseWs,
      trip: { ...baseWs.trip, updatedAtIso: '2026-06-24T12:00:00.000Z' },
      expenses: [
        makeExpense({
          id: 'exp_r6_3b_fresh',
          tripId: created.trip.id,
          payerMemberId: baseWs.members[0]!.id,
        }),
      ],
      activityLoaded: false,
    };

    let newOutcome!: PassiveRefreshOutcome;
    let oldOutcome!: PassiveRefreshOutcome;
    await act(async () => {
      dNewOwner.resolve(updatedWs);
      newOutcome = await newOwnerPromise;
      dOldOwner.resolve(baseWs);
      oldOutcome = await oldOwnerPromise;
    });

    expect(newOutcome).toEqual({ committed: true, completedFreshRead: true });
    expect(oldOutcome).toEqual({ committed: false, completedFreshRead: false });
    expect(syncApi!.activeWorkspace?.expenses.map((e) => e.id)).toEqual(['exp_r6_3b_fresh']);
  });
});
