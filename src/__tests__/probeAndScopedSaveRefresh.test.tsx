import 'fake-indexeddb/auto';
import { useEffect } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityLogPanel } from '../components/ActivityLogPanel';
import { ConflictReviewModal } from '../components/ConflictReviewModal';
import type { Expense } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  SyncEngineError,
  SyncProvider,
  useSync,
  type GetTripWorkspaceOptions,
  type TripRepository,
} from '../sync';
import { resetOwnCommitTrackingForTests } from '../sync/outboxDrainer';

function makeExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_scoped_1';
  const baseAmountMinor = rest.baseAmountMinor ?? 4200;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Večera na chate',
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
    expenseDate: '2026-06-15',
    createdAtIso: '2026-06-15T12:00:00.000Z',
    updatedAtIso: '2026-06-15T12:00:00.000Z',
    createdByMemberId: payerMemberId,
    updatedByMemberId: payerMemberId,
    createdByUid: 'uid_owner',
    updatedByUid: 'uid_owner',
    revision: 1,
    ...rest,
  };
}

describe('Commit 8: probeTripVersion, includeActivity, and D3-A scoped save refresh', () => {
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
    vi.restoreAllMocks();
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('probeTripVersion reads only the trip version without invoking subcollection, account, or admin methods', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Tatry 2026',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    const getAccountStatusSpy = vi.fn(base.getAccountStatus.bind(base));
    const listJoinedTripsSpy = vi.fn(base.listJoinedTrips.bind(base));
    const getTripWorkspaceSpy = vi.fn(base.getTripWorkspace.bind(base));
    const listMyTripRequestsSpy = vi.fn(async () => []);
    const listAdminTripRequestsSpy = vi.fn(async () => ({ isPlatformAdmin: false, requests: [] }));
    const probeTripVersionSpy = vi.fn(base.probeTripVersion!.bind(base));

    const countingRepo: TripRepository = {
      ...base,
      getAccountStatus: getAccountStatusSpy,
      listJoinedTrips: listJoinedTripsSpy,
      getTripWorkspace: getTripWorkspaceSpy,
      listMyTripRequests: listMyTripRequestsSpy,
      listAdminTripRequests: listAdminTripRequestsSpy,
      probeTripVersion: probeTripVersionSpy,
    };

    const probe = await countingRepo.probeTripVersion!(created.trip.id);
    expect(probe).toEqual({
      exists: true,
      updatedAtIso: created.trip.updatedAtIso,
      fromCache: false,
    });
    expect(probeTripVersionSpy).toHaveBeenCalledTimes(1);
    expect(getAccountStatusSpy).not.toHaveBeenCalled();
    expect(listJoinedTripsSpy).not.toHaveBeenCalled();
    expect(getTripWorkspaceSpy).not.toHaveBeenCalled();
    expect(listMyTripRequestsSpy).not.toHaveBeenCalled();
    expect(listAdminTripRequestsSpy).not.toHaveBeenCalled();

    const missing = await countingRepo.probeTripVersion!('trip_does_not_exist');
    expect(missing).toEqual({ exists: false, updatedAtIso: null, fromCache: false });

    const outsider = createLocalRepository({ uidOverride: 'uid_outsider' });
    await expect(outsider.probeTripVersion!(created.trip.id)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    } satisfies Partial<SyncEngineError>);
  });

  it('getTripWorkspace({ includeActivity: false }) skips activity and ActivityLogPanel triggers on-demand loading', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Orava 2026',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    // Commit one expense so the trip has an activity log entry.
    await base.commitOutboxMutationTransaction({
      opId: 'op_seed_act',
      tripId: created.trip.id,
      expenseId: 'exp_act_1',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExpense({
        id: 'exp_act_1',
        tripId: created.trip.id,
        payerMemberId: created.myMemberId,
        description: 'Raňajky v kolibe',
      }),
      status: 'queued',
      retryCount: 0,
      queuedAtIso: '2026-06-15T08:00:00.000Z',
    });

    const skippedWs = await base.getTripWorkspace(created.trip.id, { includeActivity: false });
    expect(skippedWs.activityLoaded).toBe(false);
    expect(skippedWs.activity).toEqual([]);

    const workspaceCalls: Array<GetTripWorkspaceOptions | undefined> = [];
    let firstFetch = true;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId: string, options?: GetTripWorkspaceOptions) {
        workspaceCalls.push(options);
        if (firstFetch) {
          firstFetch = false;
          return base.getTripWorkspace(tripId, { includeActivity: false });
        }
        return base.getTripWorkspace(tripId, options);
      },
    };

    let captured: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      captured = sync;
      useEffect(() => {
        if (sync.bootPhase === 'ready' && !sync.activeTripId) {
          void sync.selectTrip(created.trip.id);
        }
      }, [sync]);
      return sync.activeWorkspace ? <ActivityLogPanel /> : null;
    }

    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <Harness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(captured?.activeWorkspace?.activityLoaded).toBe(true);
      expect(captured?.activeWorkspace?.activity.length).toBeGreaterThan(0);
    });

    expect(workspaceCalls.some((opt) => opt?.includeActivity === true)).toBe(true);
    expect(screen.getAllByText(/Raňajky v kolibe/).length).toBeGreaterThan(0);
  });

  it('D3-A online save uses scoped workspace refresh (zero account/trips/admin/requests calls) and surfaces ConflictReviewModal on conflict', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Malá Fatra',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    const calls = {
      getAccountStatus: 0,
      listJoinedTrips: 0,
      listJoinedTripsWithMeta: 0,
      listMyTripRequests: 0,
      listAdminTripRequests: 0,
      getTripWorkspace: 0,
      lastWorkspaceOptions: undefined as GetTripWorkspaceOptions | undefined,
    };

    const repo: TripRepository = {
      ...base,
      async getAccountStatus() {
        calls.getAccountStatus += 1;
        return base.getAccountStatus();
      },
      async listJoinedTrips(opts) {
        calls.listJoinedTrips += 1;
        return base.listJoinedTrips(opts);
      },
      async listJoinedTripsWithMeta(opts) {
        calls.listJoinedTripsWithMeta += 1;
        const trips = await base.listJoinedTrips(opts);
        return { trips, source: 'server' };
      },
      async listMyTripRequests() {
        calls.listMyTripRequests += 1;
        return [];
      },
      async listAdminTripRequests() {
        calls.listAdminTripRequests += 1;
        return { isPlatformAdmin: false, requests: [] };
      },
      async getTripWorkspace(tripId, options) {
        calls.getTripWorkspace += 1;
        calls.lastWorkspaceOptions = options;
        return base.getTripWorkspace(tripId, options);
      },
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      const sync = useSync();
      syncApi = sync;
      const firstConflict = sync.conflicts[0] ?? null;
      return sync.conflictModalOpen && firstConflict ? (
        <ConflictReviewModal
          mutation={firstConflict}
          baseCurrency={sync.activeWorkspace?.trip.baseCurrency ?? 'EUR'}
          members={sync.activeWorkspace?.allMembers ?? sync.activeWorkspace?.members ?? []}
          onResolve={async (opId, choice, merged) => {
            await sync.resolveConflict(opId, choice, merged);
          }}
          onClose={() => sync.setConflictModalOpen(false)}
        />
      ) : null;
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

    // Reset counters after initial boot + trip open
    calls.getAccountStatus = 0;
    calls.listJoinedTrips = 0;
    calls.listJoinedTripsWithMeta = 0;
    calls.listMyTripRequests = 0;
    calls.listAdminTripRequests = 0;
    calls.getTripWorkspace = 0;
    calls.lastWorkspaceOptions = undefined;

    const expRev1 = makeExpense({
      id: 'exp_d3a_1',
      tripId: created.trip.id,
      payerMemberId: created.myMemberId,
      description: 'Lístky na lanovku',
      baseAmountMinor: 3600,
    });

    await act(async () => {
      await syncApi!.submitExpenseMutation({
        tripId: created.trip.id,
        expenseId: expRev1.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: expRev1,
      });
    });

    // D3-A: strictly scoped workspace + outbox refresh — zero global account/trips/requests/admin fan-out!
    expect(calls.getTripWorkspace).toBe(1);
    expect(calls.lastWorkspaceOptions).toEqual({ includeActivity: true });
    expect(calls.getAccountStatus).toBe(0);
    expect(calls.listJoinedTrips).toBe(0);
    expect(calls.listJoinedTripsWithMeta).toBe(0);
    expect(calls.listMyTripRequests).toBe(0);
    expect(calls.listAdminTripRequests).toBe(0);

    // Both activeWorkspace (with activity) AND trips overview (HomeView) are updated immediately
    expect(syncApi!.activeWorkspace?.expenses.some((e) => e.id === 'exp_d3a_1')).toBe(true);
    expect(syncApi!.activeWorkspace?.activity.length).toBeGreaterThan(0);
    expect(
      syncApi!.trips
        .find((tr) => tr.trip.id === created.trip.id)
        ?.expenses.some((e) => e.id === 'exp_d3a_1'),
    ).toBe(true);

    // Now seed a remote rev 2 so an edit anchored to rev 1 triggers a conflict on online save
    await base.seedServerExpenseForSync({
      ...expRev1,
      description: 'Lanovka upravená na diaľku',
      baseAmountMinor: 4000,
      originalAmountMinor: 4000,
      splitsBaseMinorUnits: { [created.myMemberId]: 4000 },
      updatedByUid: 'uid_remote_peer',
      updatedAtIso: '2026-06-15T12:10:00.000Z',
      revision: 2,
    });

    await act(async () => {
      await syncApi!.submitExpenseMutation({
        tripId: created.trip.id,
        expenseId: expRev1.id,
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: expRev1,
        proposedExpense: {
          ...expRev1,
          description: 'Moja lokálna zmena',
          baseAmountMinor: 3900,
          originalAmountMinor: 3900,
          splitsBaseMinorUnits: { [created.myMemberId]: 3900 },
          revision: 2,
        },
      });
    });

    await waitFor(() => {
      expect(syncApi!.conflicts).toHaveLength(1);
    });

    act(() => {
      syncApi!.setConflictModalOpen(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('conflict-card-mine')).toBeInTheDocument();
      expect(screen.getByTestId('conflict-card-server')).toBeInTheDocument();
    });
  });

  it('D3-A offline save refreshes only outboxByTrip with zero repository reads and updates pending badge immediately', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Slovenský raj',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    let workspaceReads = 0;
    let commitCalls = 0;
    const repo: TripRepository = {
      ...base,
      async getTripWorkspace(tripId, options) {
        workspaceReads += 1;
        return base.getTripWorkspace(tripId, options);
      },
      async commitOutboxMutationTransaction(mutation) {
        commitCalls += 1;
        return base.commitOutboxMutationTransaction(mutation);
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

    // Switch offline and reset read/write counters
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    workspaceReads = 0;
    commitCalls = 0;

    const offlineExp = makeExpense({
      id: 'exp_offline_d3a',
      tripId: created.trip.id,
      payerMemberId: created.myMemberId,
      description: 'Parkovné offline',
      baseAmountMinor: 800,
    });

    await act(async () => {
      await syncApi!.submitExpenseMutation({
        tripId: created.trip.id,
        expenseId: offlineExp.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: offlineExp,
      });
    });

    expect(workspaceReads).toBe(0);
    expect(commitCalls).toBe(0);
    expect(syncApi!.queuedCount).toBe(1);
    expect(syncApi!.activeExpenses.some((e) => e.id === 'exp_offline_d3a')).toBe(true);
  });
});
