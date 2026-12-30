import 'fake-indexeddb/auto';
import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DegradedHomeView } from '../components/home/WelcomeLandingView';
import { SyncStatusBar } from '../components/home/SyncStatusBar';
import { TripHydrationCard } from '../components/home/TripHydrationCard';
import type { Expense, TripMember, TripSummary } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { getOutboxMutationsForTrip, wipeAllLocalData } from '../storage';
import * as storage from '../storage';
import { SyncProvider, useSync, type SyncContextValue } from '../sync/SyncContext';
import {
  clearSyncStageDiagnostics,
  formatSyncDiagnosticsSummary,
  getSyncDiagnosticLines,
  getSyncStageDiagnostics,
  markSyncStagePending,
  recordSyncStage,
} from '../sync/syncDiagnostics';
import { SyncEngineError, type TripRepository, type TripWorkspace } from '../sync/types';

function makeTripFixture(tripId = 'trip_resilience'): {
  trip: TripSummary;
  members: TripMember[];
  workspace: TripWorkspace;
} {
  const trip: TripSummary = {
    id: tripId,
    name: 'Tatry Test',
    baseCurrency: 'EUR',
    isSettled: false,
    adminUids: ['uid_guest'],
    allowedUids: ['uid_guest'],
    createdAtIso: '2026-12-01T10:00:00.000Z',
    updatedAtIso: '2026-12-01T10:00:00.000Z',
  };
  const members: TripMember[] = [
    {
      id: 'm_guest',
      nickname: 'Guest',
      claimedByUids: ['uid_guest'],
      protectionMode: 'open',
      accountOwnerUid: null,
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-01T10:00:00.000Z',
    },
  ];
  return {
    trip,
    members,
    workspace: {
      trip,
      members,
      allMembers: members,
      subgroups: [],
      paymentProfiles: {},
      expenses: [],
      activity: [],
      myMemberId: 'm_guest',
      isAdmin: true,
    },
  };
}

function makeExpense(tripId: string, expenseId: string, description: string): Expense {
  return {
    id: expenseId,
    tripId,
    type: 'expense',
    description,
    payerMemberId: 'm_guest',
    originalAmountMinor: 1000,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor: 1000,
    splitMode: 'equal',
    splitInputs: { m_guest: 1 },
    splitsBaseMinorUnits: { m_guest: 1000 },
    expenseDate: '2026-12-23',
    revision: 1,
    createdAtIso: '2026-12-23T10:00:00.000Z',
    updatedAtIso: '2026-12-23T10:00:00.000Z',
    createdByMemberId: 'm_guest',
    createdByUid: 'uid_guest',
    updatedByMemberId: 'm_guest',
    updatedByUid: 'uid_guest',
    isDeleted: false,
  };
}

function createBaseMockRepo(
  workspace: TripWorkspace,
  overrides: Partial<TripRepository> = {},
): TripRepository {
  const base: TripRepository = {
    mode: 'firebase',
    isApprovalGateActive: true,
    getCurrentUid: () => 'uid_guest',
    hasPersistedSignedInSession: () => false,
    getAccountStatus: async () => ({
      uid: 'uid_guest',
      isAnonymous: true,
      linkedProvider: null,
      displayName: '',
      email: null,
      emailVerified: false,
    }),
    getDisplayName: async () => '',
    setDisplayName: async () => undefined,
    linkEmailAccount: async (email) => ({
      uid: 'uid_guest',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Guest',
      email,
      emailVerified: false,
    }),
    listJoinedTrips: async () => [
      {
        trip: workspace.trip,
        members: workspace.members,
        allMembers: workspace.allMembers,
        expenses: workspace.expenses,
        myMemberId: workspace.myMemberId,
        isAdmin: workspace.isAdmin,
      },
    ],
    listJoinedTripsWithMeta: async () => ({
      trips: [
        {
          trip: workspace.trip,
          members: workspace.members,
          allMembers: workspace.allMembers,
          expenses: workspace.expenses,
          myMemberId: workspace.myMemberId,
          isAdmin: workspace.isAdmin,
        },
      ],
      source: 'server',
    }),
    getTripWorkspace: async () => workspace,
    createTrip: async () => ({
      trip: workspace.trip,
      members: workspace.members,
      myMemberId: 'm_guest',
      inviteSecret: 'sec',
      inviteUrl: 'https://example.com',
    }),
    previewInvite: async () => ({
      tripId: workspace.trip.id,
      tripName: workspace.trip.name,
      baseCurrency: workspace.trip.baseCurrency,
      isSettled: false,
      members: [],
    }),
    joinTrip: async () => ({
      tripId: workspace.trip.id,
      memberId: 'm_guest',
      tripName: workspace.trip.name,
    }),
    renameMember: async (_t, _m, nick) => ({ ...workspace.members[0]!, nickname: nick }),
    addTripMember: async (_t, nick) => ({ ...workspace.members[0]!, id: 'm_new', nickname: nick }),
    addTripMembersBatch: async (_t, nicks) => ({
      addedMembers: nicks.map((nick, i) => ({
        ...workspace.members[0]!,
        id: `m_new_${i}`,
        nickname: nick,
        claimedByUids: [],
      })),
      existingMatchedMembers: [],
      updatedAtIso: '2026-12-23T10:00:00.000Z',
    }),
    renameTrip: async (_t, name) => ({ ...workspace.trip, name }),
    setMemberAdmin: async () => workspace.trip,
    saveSubgroup: async (_t, input) => ({
      id: input.id ?? 'sg_1',
      name: input.name,
      memberIds: input.memberIds,
      createdAtIso: '2026-12-23T10:00:00.000Z',
      updatedAtIso: '2026-12-23T10:00:00.000Z',
    }),
    deleteSubgroup: async () => undefined,
    getSavedPaymentTemplate: async () => ({}),
    saveSavedPaymentTemplate: async (tpl) => tpl,
    savePaymentProfile: async () => null,
    deletePaymentProfile: async () => undefined,
    getNotificationPreferences: async () => ({
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    }),
    saveNotificationPreferences: async (prefs) => prefs,
    registerPushToken: async () => ({ enabled: false, permission: 'default', slotsCount: 0 }),
    unregisterPushToken: async () => undefined,
    setOrVerifyMemberPin: async () => ({
      ok: true,
      isLocked: true,
      protectionMode: 'pin',
      paymentProfileCleared: false,
    }),
    rotateInviteSecret: async () => ({ inviteSecret: 'sec', inviteUrl: 'https://example.com' }),
    mergeMembers: async (_t, sourceMemberId, targetMemberId) => ({
      tripId: workspace.trip.id,
      sourceMemberId,
      targetMemberId,
      updatedExpenseCount: 0,
    }),
    setTripSettled: async (_t, isSettled) => ({ ...workspace.trip, isSettled }),
    commitOutboxMutationTransaction: async (mut) => ({
      status: 'committed',
      expense: mut.proposedExpense,
    }),
    seedServerExpenseForSync: async () => undefined,
    wipeAndSignOut: async () => wipeAllLocalData(),
  };
  return { ...base, ...overrides };
}

function CaptureSync({ onSync }: { onSync: (ctx: SyncContextValue) => void }) {
  const ctx = useSync();
  useEffect(() => {
    onSync(ctx);
  });
  return null;
}

describe('iOS async resilience (Group A)', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    await wipeAllLocalData();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await wipeAllLocalData();
  });

  it('releases mutationChainRef before post-save refresh so Expense B reaches outbox while Expense A refresh hangs', async () => {
    const { trip, workspace } = makeTripFixture('trip_chain_unblock');
    let getWorkspaceCalls = 0;
    const commitCalls: string[] = [];

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => {
        getWorkspaceCalls += 1;
        // First load resolves immediately; subsequent post-save refreshes hang forever
        if (getWorkspaceCalls <= 1) {
          return workspace;
        }
        return new Promise<TripWorkspace>(() => undefined);
      },
      commitOutboxMutationTransaction: async (mut) => {
        commitCalls.push(mut.expenseId);
        // Simulate offline/transient failure on Expense B so it stays durably queued in outbox
        if (mut.expenseId === 'exp_b') {
          throw new Error('network down');
        }
        return { status: 'committed', expense: mut.proposedExpense };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    // Fire Expense A (server commits, then post-save refresh hangs)
    let saveAPromise!: Promise<unknown>;
    await act(async () => {
      saveAPromise = syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_a',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_a', 'Coffee A'),
      });
    });

    await waitFor(() => expect(commitCalls).toContain('exp_a'));

    // Immediately fire Expense B while Expense A's post-save refresh is STILL hung!
    let saveBPromise!: Promise<unknown>;
    await act(async () => {
      saveBPromise = syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_b',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_b', 'Coffee B'),
      });
    });

    // Expense B must reach IndexedDB outbox promptly without waiting for Expense A's hung refresh
    await waitFor(
      async () => {
        const queued = await getOutboxMutationsForTrip(trip.id);
        expect(queued.some((m) => m.expenseId === 'exp_b')).toBe(true);
      },
      { timeout: 3000 },
    );

    // Keep references used without hanging the test
    void saveAPromise.catch(() => undefined);
    void saveBPromise.catch(() => undefined);
  });

  it('patches authoritative PIN state locally and resolves cleanly even when post-RPC refresh hangs', async () => {
    const { trip, workspace } = makeTripFixture('trip_pin_patch');
    let getWorkspaceCalls = 0;
    const pinCalls: Array<{ mode: string }> = [];

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => {
        getWorkspaceCalls += 1;
        if (getWorkspaceCalls <= 1) {
          return workspace;
        }
        return new Promise<TripWorkspace>(() => undefined);
      },
      setOrVerifyMemberPin: async (input) => {
        pinCalls.push({ mode: input.mode });
        return {
          ok: true,
          isLocked: true,
          protectionMode: 'pin',
          paymentProfileCleared: false,
        };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    let pinResult: unknown;
    let pinError: unknown = null;
    await act(async () => {
      try {
        pinResult = await syncCtx.setOrVerifyMemberPin({
          tripId: trip.id,
          memberId: 'm_guest',
          mode: 'set',
          pin: '4829',
        });
      } catch (err: unknown) {
        pinError = err;
      }
    });

    expect(pinError).toBeNull();
    expect(pinResult).toMatchObject({ ok: true, isLocked: true, protectionMode: 'pin' });
    expect(pinCalls).toEqual([{ mode: 'set' }]);
    const patchedMember = syncCtx.activeWorkspace?.members.find((m) => m.id === 'm_guest');
    expect(patchedMember?.isLocked).toBe(true);
    expect(patchedMember?.protectionMode).toBe('pin');
  });

  it('does not block guest join hydration when optional setDisplayName auto-seed hangs', async () => {
    const { trip, workspace } = makeTripFixture('trip_seed_hang');
    const setDisplayNameSpy = vi.fn(() => new Promise<void>(() => undefined));
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listJoinedTrips: async () => [],
      setDisplayName: setDisplayNameSpy,
      previewInvite: async () => ({
        tripId: trip.id,
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        isSettled: false,
        members: [],
      }),
      joinTrip: async () => ({
        tripId: trip.id,
        memberId: 'm_guest',
        tripName: trip.name,
      }),
      getTripWorkspace: async () => workspace,
    });

    let syncCtx!: SyncContextValue;
    window.history.replaceState(null, '', `/#/t/${trip.id}?k=secret123`);
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.pendingInvite?.preview?.tripId).toBe(trip.id));

    let joined: Awaited<ReturnType<SyncContextValue['acceptInvite']>> | undefined;
    await act(async () => {
      joined = await syncCtx.acceptInvite({ newNickname: 'Lukáš' });
    });

    expect(setDisplayNameSpy).toHaveBeenCalledWith('Lukáš', { onlyIfBlank: true });
    expect(joined?.hydrated).toBe(true);
    expect(syncCtx.activeWorkspace?.trip.id).toBe(trip.id);
    expect(syncCtx.pendingInvite).toBeNull();
  });

  it('times out hung invite hydration into hydrate-failed and drops late resolutions', async () => {
    const { trip, workspace } = makeTripFixture('trip_hydrate_timeout');
    let resolveLateWs!: (ws: TripWorkspace) => void;
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listJoinedTrips: async () => [],
      previewInvite: async () => ({
        tripId: trip.id,
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        isSettled: false,
        members: [],
      }),
      joinTrip: async () => ({
        tripId: trip.id,
        memberId: 'm_guest',
        tripName: trip.name,
      }),
      getTripWorkspace: () =>
        new Promise<TripWorkspace>((resolve) => {
          resolveLateWs = resolve;
        }),
    });

    let syncCtx!: SyncContextValue;
    window.history.replaceState(null, '', `/#/t/${trip.id}?k=secret123`);
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.pendingInvite?.preview?.tripId).toBe(trip.id));

    vi.useFakeTimers();
    let joined: Awaited<ReturnType<SyncContextValue['acceptInvite']>> | undefined;
    const acceptPromise = syncCtx.acceptInvite({ newNickname: 'Jana' }).then((res) => {
      joined = res;
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await acceptPromise;
    });
    vi.useRealTimers();

    expect(joined?.hydrated).toBe(false);
    expect(syncCtx.pendingInvite?.phase).toBe('hydrate-failed');

    // Late resolution must NOT hijack UI out of hydrate-failed
    await act(async () => {
      resolveLateWs(workspace);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(syncCtx.pendingInvite?.phase).toBe('hydrate-failed');
    expect(syncCtx.activeWorkspace).toBeNull();
  });

  it('rejects empty fromCache workspace during invite hydration into hydrate-failed', async () => {
    const { trip, workspace } = makeTripFixture('trip_empty_cache');
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listJoinedTrips: async () => [],
      previewInvite: async () => ({
        tripId: trip.id,
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        isSettled: false,
        members: [],
      }),
      joinTrip: async () => ({
        tripId: trip.id,
        memberId: 'm_guest',
        tripName: trip.name,
      }),
      getTripWorkspace: async () => ({
        ...workspace,
        members: [],
        allMembers: [],
        fromCache: true,
      }),
    });

    let syncCtx!: SyncContextValue;
    window.history.replaceState(null, '', `/#/t/${trip.id}?k=secret123`);
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.pendingInvite?.preview?.tripId).toBe(trip.id));

    let joined: Awaited<ReturnType<SyncContextValue['acceptInvite']>> | undefined;
    await act(async () => {
      joined = await syncCtx.acceptInvite({ newNickname: 'Peter' });
    });

    expect(joined?.hydrated).toBe(false);
    expect(syncCtx.pendingInvite?.phase).toBe('hydrate-failed');
    expect(syncCtx.activeWorkspace).toBeNull();
  });

  it('invokes repository.recoverConnection before retryBoot and retryInviteHydration', async () => {
    const { trip, workspace } = makeTripFixture('trip_recover_retry');
    const recoverSpy = vi.fn(async () => true);
    let hydrateCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      recoverConnection: recoverSpy,
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listJoinedTrips: async () => [],
      previewInvite: async () => ({
        tripId: trip.id,
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        isSettled: false,
        members: [],
      }),
      joinTrip: async () => ({
        tripId: trip.id,
        memberId: 'm_guest',
        tripName: trip.name,
      }),
      getTripWorkspace: async () => {
        hydrateCalls += 1;
        if (hydrateCalls === 1) {
          throw new Error('temporary stall');
        }
        return workspace;
      },
    });

    let syncCtx!: SyncContextValue;
    window.history.replaceState(null, '', `/#/t/${trip.id}?k=secret123`);
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.pendingInvite?.preview?.tripId).toBe(trip.id));
    await act(async () => {
      await syncCtx.acceptInvite({ newNickname: 'Marek' });
    });
    expect(syncCtx.pendingInvite?.phase).toBe('hydrate-failed');

    await act(async () => {
      await syncCtx.retryInviteHydration();
    });
    expect(recoverSpy).toHaveBeenCalledTimes(1);
    expect(syncCtx.activeWorkspace?.trip.id).toBe(trip.id);

    await act(async () => {
      await syncCtx.retryBoot();
    });
    expect(recoverSpy).toHaveBeenCalledTimes(2);
  });

  it('does not fabricate lastSyncLabel or write rm_last_sync_hhmm when initial online boot fails', async () => {
    const { workspace } = makeTripFixture('trip_no_fake_sync_label');
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        throw new Error('offline or stalled');
      },
      listJoinedTrips: async () => {
        throw new Error('offline or stalled');
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.bootPhase).toBe('degraded'));
    expect(syncCtx.lastSyncLabel).toBe('—');
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();
  });

  it('bounds zero-PII stage diagnostics ring buffer, rejects free-text/email errorCodes, clears on wipe, and renders in DegradedHomeView', () => {
    clearSyncStageDiagnostics();
    for (let i = 0; i < 15; i += 1) {
      recordSyncStage('trips_read', 'ok', i * 10);
    }
    const entries = getSyncStageDiagnostics();
    expect(entries).toHaveLength(12);
    expect(entries[0]?.durationMs).toBe(30);
    expect(entries[11]?.durationMs).toBe(140);

    // Zero-PII sanitization: emails, spaces, and free-text messages must be dropped
    recordSyncStage('account_status', 'error', 25, 'user@example.com');
    recordSyncStage('workspace_hydrate', 'timeout', 12000, 'NETWORK_ERROR');
    recordSyncStage('pin_rpc', 'error', 500, 'secret message with spaces');
    const latest = getSyncStageDiagnostics();
    expect(latest[latest.length - 3]?.errorCode).toBeUndefined();
    expect(latest[latest.length - 2]?.errorCode).toBe('NETWORK_ERROR');
    expect(latest[latest.length - 1]?.errorCode).toBeUndefined();

    const summary = formatSyncDiagnosticsSummary();
    expect(summary).toContain('workspace_hydrate:timeout(12000ms,NETWORK_ERROR)');
    expect(summary).not.toContain('user@example.com');
    expect(summary).not.toContain('secret message');

    render(
      <I18nProvider initialLocale="sk">
        <DegradedHomeView
          headingRef={{ current: null }}
          pasteInviteOpen={false}
          pasteInviteValue=""
          pasteInviteError={null}
          isOpeningPastedInvite={false}
          pasteInviteInputRef={{ current: null }}
          pasteInviteToggleRef={{ current: null }}
          onTogglePasteInvite={() => undefined}
          onChangePasteInviteValue={() => undefined}
          onSubmitPasteInvite={async (e) => {
            e.preventDefault();
          }}
          onPasteInviteFromClipboard={async () => undefined}
          onCancelPasteInvite={() => undefined}
          onClearPasteInvite={() => undefined}
          onRetryBoot={async () => undefined}
          onOpenDemoTrip={() => undefined}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('degraded-home-diagnostic-details')).toBeInTheDocument();
    expect(screen.getByTestId('degraded-home-stage-diagnostics')).toHaveTextContent(
      'workspace_hydrate:timeout(12000ms,NETWORK_ERROR)',
    );

    clearSyncStageDiagnostics();
    expect(getSyncStageDiagnostics()).toHaveLength(0);
  });

  it('keeps committed online expense visible when post-save getTripWorkspace times out or returns stale fromCache', async () => {
    const { trip, workspace } = makeTripFixture('trip_expense_splice');
    let wsMode: 'initial' | 'timeout' | 'stale-cache' = 'initial';

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => {
        if (wsMode === 'initial') {
          return workspace;
        }
        if (wsMode === 'timeout') {
          return new Promise<TripWorkspace>(() => undefined);
        }
        return { ...workspace, expenses: [], fromCache: true };
      },
      commitOutboxMutationTransaction: async (mut) => ({
        status: 'committed',
        expense: mut.proposedExpense,
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    // Scenario A: post-save refresh times out at 12s
    wsMode = 'timeout';
    vi.useFakeTimers();
    const saveAPromise = syncCtx.submitExpenseMutation({
      tripId: trip.id,
      expenseId: 'exp_timeout',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: makeExpense(trip.id, 'exp_timeout', 'Lunch Timeout'),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await saveAPromise;
    });
    vi.useRealTimers();

    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_timeout')).toBe(true);
    expect(syncCtx.queuedCount).toBe(0);

    // Scenario B: post-save refresh immediately returns stale fromCache snapshot
    wsMode = 'stale-cache';
    await act(async () => {
      await syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_cached',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_cached', 'Dinner Cached'),
      });
    });

    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_timeout')).toBe(true);
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_cached')).toBe(true);
  });

  it('does not let stale fromCache post-PIN refresh overwrite patched PIN state', async () => {
    const { trip, workspace } = makeTripFixture('trip_pin_stale_cache');
    const wsWithPayment: TripWorkspace = {
      ...workspace,
      paymentProfiles: {
        m_guest: {
          memberId: 'm_guest',
          iban: 'SK8911000000002612345678',
          holderName: 'Guest',
          configuredByOwner: true,
          updatedAtIso: '2026-12-23T10:00:00.000Z',
        },
      },
    };
    let getWorkspaceCalls = 0;

    const repo = createBaseMockRepo(wsWithPayment, {
      getTripWorkspace: async () => {
        getWorkspaceCalls += 1;
        if (getWorkspaceCalls <= 1) {
          return wsWithPayment;
        }
        return {
          ...wsWithPayment,
          members: wsWithPayment.members.map((m) => ({
            ...m,
            isLocked: false,
            protectionMode: 'open' as const,
          })),
          allMembers: wsWithPayment.members.map((m) => ({
            ...m,
            isLocked: false,
            protectionMode: 'open' as const,
          })),
          fromCache: true,
        };
      },
      setOrVerifyMemberPin: async () => ({
        ok: true,
        isLocked: true,
        protectionMode: 'pin',
        paymentProfileCleared: true,
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    await act(async () => {
      await syncCtx.setOrVerifyMemberPin({
        tripId: trip.id,
        memberId: 'm_guest',
        mode: 'set',
        pin: '4829',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(getWorkspaceCalls).toBeGreaterThanOrEqual(2));
    const member = syncCtx.activeWorkspace?.members.find((m) => m.id === 'm_guest');
    expect(member?.isLocked).toBe(true);
    expect(member?.protectionMode).toBe('pin');
    expect(syncCtx.activeWorkspace?.paymentProfiles.m_guest).toBeUndefined();
  });

  it('does not erase Expense B queued offline when Expense A slow post-save refresh resolves later', async () => {
    const { trip, workspace } = makeTripFixture('trip_outbox_race');
    let getWorkspaceCalls = 0;
    let resolveSlowRefresh!: (ws: TripWorkspace) => void;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: () => {
        getWorkspaceCalls += 1;
        if (getWorkspaceCalls <= 1) {
          return Promise.resolve(workspace);
        }
        return new Promise<TripWorkspace>((resolve) => {
          resolveSlowRefresh = resolve;
        });
      },
      commitOutboxMutationTransaction: async (mut) => {
        if (mut.expenseId === 'exp_b') {
          throw new Error('offline');
        }
        return { status: 'committed', expense: mut.proposedExpense };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    let saveAPromise!: Promise<unknown>;
    await act(async () => {
      saveAPromise = syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_a',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_a', 'Coffee A'),
      });
    });

    await waitFor(() => expect(typeof resolveSlowRefresh).toBe('function'));

    await act(async () => {
      await syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_b',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_b', 'Coffee B'),
      });
    });

    await waitFor(() => expect(syncCtx.queuedCount).toBe(1));
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_b')).toBe(true);

    // Resolve Expense A's slow refresh after Expense B is already queued
    await act(async () => {
      resolveSlowRefresh({ ...workspace, expenses: [makeExpense(trip.id, 'exp_a', 'Coffee A')] });
      await saveAPromise;
    });

    expect(syncCtx.queuedCount).toBe(1);
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_b')).toBe(true);
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_a')).toBe(true);
  });

  it('preserves existing outbox state when outbox IndexedDB read times out', async () => {
    const { trip, workspace } = makeTripFixture('trip_outbox_timeout');
    const repo = createBaseMockRepo(workspace, {
      commitOutboxMutationTransaction: async () => {
        throw new Error('offline');
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    await act(async () => {
      await syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_keep',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_keep', 'Keep Me'),
      });
    });

    await waitFor(() => expect(syncCtx.queuedCount).toBe(1));

    const outboxSpy = vi
      .spyOn(storage, 'getOutboxMutationsForTrip')
      .mockImplementation(() => new Promise(() => undefined));

    try {
      vi.useFakeTimers();
      const renamePromise = syncCtx.renameTrip(trip.id, 'Renamed Trip');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_500);
        await renamePromise;
      });
      vi.useRealTimers();
    } finally {
      outboxSpy.mockRestore();
    }

    expect(syncCtx.queuedCount).toBe(1);
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_keep')).toBe(true);
  });

  it('does not strand trip Y loading when a mutation on trip X finishes after switching trips', async () => {
    const tripX = makeTripFixture('trip_x_switch');
    const tripY = makeTripFixture('trip_y_switch');
    let resolveTripY!: (ws: TripWorkspace) => void;
    let resolveRenameX!: (trip: TripSummary) => void;

    const repo = createBaseMockRepo(tripX.workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: tripX.trip,
            members: tripX.members,
            allMembers: tripX.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
          {
            trip: tripY.trip,
            members: tripY.members,
            allMembers: tripY.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: 'server',
      }),
      getTripWorkspace: (tripId) => {
        if (tripId === tripY.trip.id) {
          return new Promise<TripWorkspace>((resolve) => {
            resolveTripY = resolve;
          });
        }
        return Promise.resolve({ ...tripX.workspace, trip: { ...tripX.trip, name: 'Trip X Renamed' } });
      },
      renameTrip: () =>
        new Promise<TripSummary>((resolve) => {
          resolveRenameX = resolve;
        }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(2));
    await act(async () => {
      await syncCtx.selectTrip(tripX.trip.id);
    });

    let renamePromise!: Promise<unknown>;
    await act(async () => {
      renamePromise = syncCtx.renameTrip(tripX.trip.id, 'Trip X Renamed');
    });
    await waitFor(() => expect(typeof resolveRenameX).toBe('function'));

    let selectYPromise!: Promise<void>;
    await act(async () => {
      selectYPromise = syncCtx.selectTrip(tripY.trip.id);
    });
    await waitFor(() => expect(typeof resolveTripY).toBe('function'));

    // Finish trip X rename while trip Y is still loading
    await act(async () => {
      resolveRenameX({ ...tripX.trip, name: 'Trip X Renamed' });
      await renamePromise;
    });

    // Finish trip Y load -> must commit trip Y cleanly instead of being superseded by trip X
    await act(async () => {
      resolveTripY(tripY.workspace);
      await selectYPromise;
    });

    expect(syncCtx.activeTripId).toBe(tripY.trip.id);
    expect(syncCtx.activeWorkspace?.trip.id).toBe(tripY.trip.id);
  });

  it('refreshes UI and clears queued count when a timed-out drain finishes after 12s', async () => {
    const { trip, workspace } = makeTripFixture('trip_late_drain');
    let resolveDrain!: (res: { status: 'committed'; expense: Expense }) => void;
    let committedOnServer = false;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () =>
        committedOnServer
          ? { ...workspace, expenses: [makeExpense(trip.id, 'exp_late', 'Late Drain Coffee')] }
          : workspace,
      commitOutboxMutationTransaction: () =>
        new Promise((resolve) => {
          resolveDrain = (res) => {
            committedOnServer = true;
            resolve(res);
          };
        }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    vi.useFakeTimers();
    const expLate = makeExpense(trip.id, 'exp_late', 'Late Drain Coffee');
    const savePromise = syncCtx.submitExpenseMutation({
      tripId: trip.id,
      expenseId: 'exp_late',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: expLate,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await savePromise;
    });
    vi.useRealTimers();

    expect(syncCtx.queuedCount).toBe(1);

    // Late drain completes at ~13s
    await act(async () => {
      resolveDrain({ status: 'committed', expense: expLate });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(syncCtx.queuedCount).toBe(0));
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_late')).toBe(true);
  });

  it('bounds waitForInFlightTripDrain so re-editing during a hung drain throws OUTBOX_SYNCING without deadlocking', async () => {
    const { trip, workspace } = makeTripFixture('trip_drain_wait_bound');
    let commitCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      commitOutboxMutationTransaction: async (mut) => {
        commitCalls += 1;
        if (mut.expenseId === 'exp_hung') {
          return new Promise(() => undefined);
        }
        return { status: 'committed', expense: mut.proposedExpense };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    vi.useFakeTimers();
    const exp1 = makeExpense(trip.id, 'exp_hung', 'Hung 1');
    const save1 = syncCtx.submitExpenseMutation({
      tripId: trip.id,
      expenseId: 'exp_hung',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp1,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await save1;
    });
    expect(commitCalls).toBe(1);

    let reeditErr: unknown = null;
    const reedit = syncCtx
      .submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_hung',
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: exp1,
        proposedExpense: { ...exp1, description: 'Hung 2' },
      })
      .catch((err: unknown) => {
        reeditErr = err;
      });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await reedit;
    });

    // Next save for a different expense must NOT be deadlocked behind the hung drain wait
    let saveOtherErr: unknown = null;
    const saveOther = syncCtx
      .submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_other',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: makeExpense(trip.id, 'exp_other', 'Other Expense'),
      })
      .catch((err: unknown) => {
        saveOtherErr = err;
      });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
      await saveOther;
    });
    vi.useRealTimers();

    expect((reeditErr as { code?: string } | null)?.code).toBe('OUTBOX_SYNCING');
    expect(saveOtherErr).toBeNull();
    const queued = await getOutboxMutationsForTrip(trip.id);
    expect(queued.some((m) => m.expenseId === 'exp_other')).toBe(true);
  });

  it('bounds retryBoot so a second retry resets the network again instead of joining a hung promise', async () => {
    const { workspace } = makeTripFixture('trip_retry_twice');
    const recoverSpy = vi.fn(async () => true);

    const repo = createBaseMockRepo(workspace, {
      recoverConnection: recoverSpy,
      listJoinedTripsWithMeta: () => new Promise(() => undefined),
      listJoinedTrips: () => new Promise(() => undefined),
    });

    let syncCtx!: SyncContextValue;
    vi.useFakeTimers();
    try {
      render(
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
          </SyncProvider>
        </I18nProvider>,
      );

      // Initial boot times out into degraded
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
      });
      expect(syncCtx.bootPhase).toBe('degraded');

      // First retry runs recoverConnection then times out back to degraded
      const retry1 = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retry1;
      });
      expect(recoverSpy).toHaveBeenCalledTimes(1);
      expect(syncCtx.bootPhase).toBe('degraded');

      // Second retry must NOT join the hung first retry; it resets network again and settles
      const retry2 = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retry2;
      });
      expect(recoverSpy).toHaveBeenCalledTimes(2);
      expect(syncCtx.bootPhase).toBe('degraded');
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips recoverConnection during retryBoot while an active write/sync is running', async () => {
    const { trip, workspace } = makeTripFixture('trip_retry_skip_write');
    const recoverSpy = vi.fn(async () => true);
    let releaseCreate!: (res: Awaited<ReturnType<TripRepository['createTrip']>>) => void;

    const repo = createBaseMockRepo(workspace, {
      recoverConnection: recoverSpy,
      createTrip: () =>
        new Promise((resolve) => {
          releaseCreate = resolve;
        }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    const createPromise = syncCtx.createTrip({
      name: 'Slow Create',
      baseCurrency: 'EUR',
      creatorNickname: 'Guest',
    });
    await waitFor(() => expect(typeof releaseCreate).toBe('function'));

    await act(async () => {
      await syncCtx.retryBoot();
    });
    expect(recoverSpy).not.toHaveBeenCalled();

    await act(async () => {
      releaseCreate({
        trip: workspace.trip,
        myMemberId: 'm_guest',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      });
      await createPromise;
    });
  });

  it('resets the boot timeout after slow recoverConnection so an 8s read settles ready without flashing degraded', async () => {
    const { workspace } = makeTripFixture('trip_retry_timer_reset');
    let listCalls = 0;
    let sawDegradedDuringRetry = false;

    const repo = createBaseMockRepo(workspace, {
      recoverConnection: () =>
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(true), 4_500);
        }),
      listJoinedTripsWithMeta: () => {
        listCalls += 1;
        if (listCalls === 1) {
          return Promise.reject(new Error('initial fail'));
        }
        return new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                trips: [
                  {
                    trip: workspace.trip,
                    members: workspace.members,
                    allMembers: workspace.members,
                    expenses: [],
                    myMemberId: 'm_guest',
                    isAdmin: true,
                  },
                ],
                source: 'server',
              }),
            8_000,
          );
        });
      },
    });

    let syncCtx!: SyncContextValue;
    let tracking = false;
    function BootProbe() {
      const ctx = useSync();
      useEffect(() => {
        syncCtx = ctx;
        if (tracking && ctx.bootPhase === 'degraded') {
          sawDegradedDuringRetry = true;
        }
      });
      return null;
    }

    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <BootProbe />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.bootPhase).toBe('degraded'));

    vi.useFakeTimers();
    try {
      const retryPromise = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      tracking = true;
      // 4.5s recovery + 8s read = 12.5s total; must NOT flash degraded at 12s!
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_800);
        await retryPromise;
      });
    } finally {
      vi.useRealTimers();
    }

    expect(sawDegradedDuringRetry).toBe(false);
    expect(syncCtx.bootPhase).toBe('ready');
    expect(syncCtx.trips.length).toBe(1);
  });

  it('reports failed manualSyncNow without green Updated feedback or cooldown when refresh serves cache', async () => {
    const { workspace } = makeTripFixture('trip_manual_sync_cache');
    let serveCache = false;
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: workspace.trip,
            members: workspace.members,
            allMembers: workspace.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: serveCache ? 'cache' : 'server',
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    // Cache-only manual sync must report 'failed' and NOT start cooldown
    serveCache = true;
    await act(async () => {
      await syncCtx.manualSyncNow();
    });
    expect(syncCtx.manualSyncFeedback).toBe('failed');

    // Subsequent server-backed manual sync succeeds (not blocked by failed cooldown!)
    serveCache = false;
    await act(async () => {
      await syncCtx.manualSyncNow();
    });
    expect(syncCtx.manualSyncFeedback).toBe('updated');
  });

  it('resets lastSyncLabel to em-dash on wipeDeviceAndSignOut', async () => {
    const { workspace } = makeTripFixture('trip_wipe_resets_label');
    const repo = createBaseMockRepo(workspace);

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.lastSyncLabel).not.toBe('—'));

    await act(async () => {
      await syncCtx.wipeDeviceAndSignOut();
    });

    expect(syncCtx.lastSyncLabel).toBe('—');
  });

  it('renders honest SyncStatusBar states when unsynced, offline, queued, degraded, or refresh failed', () => {
    const baseProps = {
      conflictsCount: 0,
      isSyncing: false,
      hasAccountUid: true,
      onOpenConflictModal: () => undefined,
      onSyncNow: async () => undefined,
      onManualSyncNow: async () => undefined,
    };

    // Offline with no prior sync: no "— —" double dash
    const { rerender, container } = render(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={false}
          queuedCount={1}
          lastSyncLabel="—"
          manualSyncFeedback={null}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-visible-label').textContent).not.toContain('— —');
    expect(screen.getByTestId('status-bar-visible-label').textContent).toContain('Offline');

    // Online queued with no prior sync: must NOT say "Synced"
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          queuedCount={1}
          lastSyncLabel="—"
          manualSyncFeedback={null}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-visible-label').textContent).not.toContain('Synced');
    expect(screen.getByTestId('status-bar-visible-label').textContent).toContain('Not synced yet');

    // Degraded with old timestamp and no active manual feedback: neutral clock + "Last synced 08:12" (never green check or "Synced")
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          isDegraded={true}
          queuedCount={0}
          lastSyncLabel="08:12"
          manualSyncFeedback={null}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-online-label')).toHaveTextContent('Last synced 08:12');
    expect(container.querySelector('.text-\\[var\\(--rm-pos\\)\\]')).toBeNull();

    // Confirmed manual refresh feedback is never swallowed even if isDegraded was previously true
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          isDegraded={true}
          queuedCount={0}
          lastSyncLabel="08:12"
          manualSyncFeedback="updated"
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-online-label')).toHaveTextContent('Updated · 08:12');

    // Queued edits with failed Sync Now: warning icon + localized failed text in visible & live region
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          queuedCount={2}
          lastSyncLabel="08:12"
          manualSyncFeedback="failed"
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-visible-label')).toHaveTextContent('Could not refresh');
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent('Could not refresh');

    // Queued edits while syncing: announces syncing in live region before queued text
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          isSyncing={true}
          queuedCount={2}
          lastSyncLabel="08:12"
          manualSyncFeedback={null}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent('Syncing');

    // Failed manual refresh: warning icon + localized text, never green check
    rerender(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          {...baseProps}
          isOnline={true}
          queuedCount={0}
          lastSyncLabel="—"
          manualSyncFeedback="failed"
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-online-label')).toHaveTextContent('Could not refresh');
    expect(container.querySelector('.text-\\[var\\(--rm-pos\\)\\]')).toBeNull();
  });

  it('does not update lastSyncLabel when passiveRefreshHomeTrips reads only from cache', async () => {
    const { workspace } = makeTripFixture('trip_passive_cache_label');
    let tripUpdatedAt = workspace.trip.updatedAtIso;
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: { ...workspace.trip, updatedAtIso: tripUpdatedAt },
            members: workspace.members,
            allMembers: workspace.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: 'cache',
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    expect(syncCtx.lastSyncLabel).toBe('—');
    // Force tripsChanged === true while source remains 'cache'
    tripUpdatedAt = '2026-12-23T12:00:00.000Z';
    await act(async () => {
      await syncCtx.passiveRefreshHomeTrips();
    });
    expect(syncCtx.lastSyncLabel).toBe('—');
  });

  it('records accurate mutation_refresh:timeout, boot_timeout, pending stages, and renders InlineDisclosure + CopyButton', async () => {
    clearSyncStageDiagnostics();
    const { trip, workspace } = makeTripFixture('trip_diag_accuracy');
    let hangWorkspace = false;
    let hangTrips = false;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: () => {
        if (hangTrips) {
          return new Promise(() => undefined);
        }
        return Promise.resolve({
          trips: [
            {
              trip,
              members: workspace.members,
              allMembers: workspace.members,
              expenses: [],
              myMemberId: 'm_guest',
              isAdmin: true,
            },
          ],
          source: 'server' as const,
        });
      },
      getTripWorkspace: () =>
        hangWorkspace ? new Promise<TripWorkspace>(() => undefined) : Promise.resolve(workspace),
    });

    let syncCtx!: SyncContextValue;
    const { unmount: unmountFirst } = render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    // Timed-out post-mutation refresh must record 'timeout', NEVER 'ok'
    hangWorkspace = true;
    vi.useFakeTimers();
    try {
      const renamePromise = syncCtx.renameTrip(trip.id, 'Slow Rename');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await renamePromise;
      });
    } finally {
      vi.useRealTimers();
    }

    const stagesAfterRename = getSyncStageDiagnostics();
    const lastMutationRefresh = [...stagesAfterRename]
      .reverse()
      .find((s) => s.stage === 'mutation_refresh');
    expect(lastMutationRefresh?.outcome).toBe('timeout');

    // Empty DegradedHomeView must show localized empty fallback (zero 'no-stages')
    clearSyncStageDiagnostics();
    const { unmount } = render(
      <I18nProvider initialLocale="sk">
        <DegradedHomeView
          headingRef={{ current: null }}
          pasteInviteOpen={false}
          pasteInviteValue=""
          pasteInviteError={null}
          isOpeningPastedInvite={false}
          pasteInviteInputRef={{ current: null }}
          pasteInviteToggleRef={{ current: null }}
          onTogglePasteInvite={() => undefined}
          onChangePasteInviteValue={() => undefined}
          onSubmitPasteInvite={async (e) => {
            e.preventDefault();
          }}
          onPasteInviteFromClipboard={async () => undefined}
          onCancelPasteInvite={() => undefined}
          onClearPasteInvite={() => undefined}
          onRetryBoot={async () => undefined}
          onOpenDemoTrip={() => undefined}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('degraded-home-stage-diagnostics')).toHaveTextContent(
      'Zatiaľ bez zaznamenaných krokov',
    );
    expect(screen.getByTestId('degraded-home-stage-diagnostics').textContent).not.toContain(
      'no-stages',
    );
    unmount();

    // Hung cold boot records boot_timeout + pending stage, and opening disclosure refreshes CopyButton
    unmountFirst();
    window.history.replaceState(null, '', '/');
    hangWorkspace = false;
    clearSyncStageDiagnostics();
    hangTrips = true;
    let bootCtx!: SyncContextValue;
    vi.useFakeTimers();
    try {
      render(
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <CaptureSync onSync={(ctx) => (bootCtx = ctx)} />
          </SyncProvider>
        </I18nProvider>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(bootCtx.bootPhase).toBe('degraded');
    const summary = formatSyncDiagnosticsSummary();
    expect(summary).toContain('boot_timeout:timeout(12000ms)');
    expect(summary).toContain('trips_read:pending(');

    clearSyncStageDiagnostics();
    const { container: diagContainer } = render(
      <I18nProvider initialLocale="sk">
        <DegradedHomeView
          headingRef={{ current: null }}
          pasteInviteOpen={false}
          pasteInviteValue=""
          pasteInviteError={null}
          isOpeningPastedInvite={false}
          pasteInviteInputRef={{ current: null }}
          pasteInviteToggleRef={{ current: null }}
          onTogglePasteInvite={() => undefined}
          onChangePasteInviteValue={() => undefined}
          onSubmitPasteInvite={async (e) => {
            e.preventDefault();
          }}
          onPasteInviteFromClipboard={async () => undefined}
          onCancelPasteInvite={() => undefined}
          onClearPasteInvite={() => undefined}
          onRetryBoot={async () => undefined}
          onOpenDemoTrip={() => undefined}
        />
      </I18nProvider>,
    );
    // Record a stage after mount and toggle details open -> must refresh lines and render CopyButton
    recordSyncStage('boot_timeout', 'timeout', 12000);
    const details = diagContainer.querySelector(
      '[data-testid="degraded-home-diagnostic-details"]',
    ) as HTMLDetailsElement;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(screen.getAllByTestId('degraded-home-stage-diagnostics').at(-1)).toHaveTextContent(
      'boot_timeout:timeout(12000ms)',
    );
    expect(screen.getByTestId('copy-degraded-diagnostics-btn')).toBeInTheDocument();
  });

  it('bounds createTrip post-commit refresh and surfaces a retryable workspaceError when workspace read hangs', async () => {
    const { workspace } = makeTripFixture('trip_create_timeout');
    const createdTrip: TripSummary = {
      ...workspace.trip,
      id: 'trip_new_hung',
      name: 'New Hung Trip',
    };
    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: createdTrip,
            members: workspace.members,
            allMembers: workspace.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: 'server',
      }),
      createTrip: async () => ({
        trip: createdTrip,
        myMemberId: 'm_guest',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      }),
      getTripWorkspace: () => new Promise<TripWorkspace>(() => undefined),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    vi.useFakeTimers();
    try {
      const createPromise = syncCtx.createTrip({
        name: 'New Hung Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Guest',
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await createPromise;
      });
    } finally {
      vi.useRealTimers();
    }

    expect(syncCtx.activeTripId).toBe('trip_new_hung');
    expect(syncCtx.activeWorkspace).toBeNull();
    expect(syncCtx.workspaceError).not.toBeNull();
    expect((syncCtx.workspaceError as { code?: string } | null)?.code).toBe('NETWORK_ERROR');
  });

  it('prevents in-tab 20s re-edit across 30s stale threshold from overwriting a hung drain', async () => {
    const { trip, workspace } = makeTripFixture('trip_p1_20s');
    const serverExpenses: Expense[] = [];
    const sentDescriptions: string[] = [];
    let resolveFirstCommit!: (
      outcome: { status: 'committed'; expense: Expense },
    ) => void;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => ({
        ...workspace,
        expenses: [...serverExpenses],
      }),
      commitOutboxMutationTransaction: async (mut) => {
        sentDescriptions.push(mut.proposedExpense.description);
        if (sentDescriptions.length === 1) {
          return new Promise((resolve) => {
            resolveFirstCommit = resolve;
          });
        }
        return { status: 'committed', expense: mut.proposedExpense };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    const expV1 = makeExpense(trip.id, 'exp_p1_20s', 'V1 Initial');
    vi.useFakeTimers();
    try {
      const save1 = syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_p1_20s',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: expV1,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await save1;
      });

      // Advance to t=20s so the 12s bounded wait crosses STALE_OUTBOX_SYNCING_MS (30s)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_000);
      });

      let reeditErr: unknown = null;
      const save2 = syncCtx
        .submitExpenseMutation({
          tripId: trip.id,
          expenseId: 'exp_p1_20s',
          opType: 'update',
          baseRevision: 1,
          baseSnapshot: expV1,
          proposedExpense: { ...expV1, description: 'V2 Corrected' },
        })
        .catch((err: unknown) => {
          reeditErr = err;
        });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await save2;
      });

      expect(reeditErr).not.toBeNull();
      expect((reeditErr as { code?: string }).code).toBe('OUTBOX_SYNCING');
    } finally {
      vi.useRealTimers();
    }

    // Now original v1 settles cleanly without silently deleting a newer payload
    const committedV1: Expense = { ...expV1, revision: 1 };
    serverExpenses.push(committedV1);
    await act(async () => {
      resolveFirstCommit({ status: 'committed', expense: committedV1 });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(syncCtx.queuedCount).toBe(0));
    expect(sentDescriptions).toEqual(['V1 Initial']);
    expect(syncCtx.activeExpenses.find((e) => e.id === 'exp_p1_20s')?.description).toBe('V1 Initial');
  });

  it('rebases and drains a coalesced 31s re-edit when the original in-flight commit settles late', async () => {
    const { trip, workspace } = makeTripFixture('trip_p1_31s');
    const serverExpenses = new Map<string, Expense>();
    const sentPayloads: Array<{ opType: string; baseRevision: number; description: string }> = [];
    let resolveFirstCommit!: (
      outcome: { status: 'committed'; expense: Expense },
    ) => void;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => ({
        ...workspace,
        expenses: Array.from(serverExpenses.values()),
      }),
      commitOutboxMutationTransaction: async (mut) => {
        sentPayloads.push({
          opType: mut.opType,
          baseRevision: mut.baseRevision,
          description: mut.proposedExpense.description,
        });
        if (sentPayloads.length === 1) {
          return new Promise((resolve) => {
            resolveFirstCommit = resolve;
          });
        }
        const committed: Expense = {
          ...mut.proposedExpense,
          revision: mut.baseRevision + 1,
        };
        serverExpenses.set(committed.id, committed);
        return { status: 'committed', expense: committed };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    const startNow = Date.now();
    const expV1 = makeExpense(trip.id, 'exp_p1_31s', 'V1 Initial');
    vi.useFakeTimers();
    vi.setSystemTime(startNow);
    try {
      const save1 = syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: 'exp_p1_31s',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: expV1,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await save1;
      });
    } finally {
      vi.useRealTimers();
    }

    // Advance clock past STALE_OUTBOX_SYNCING_MS (30s) and simulate another tab stale-recovering
    // and coalescing V2 into the same opId while V1's Firestore transaction is still in flight.
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(startNow + 31_500);
    try {
      const expV2: Expense = {
        ...expV1,
        description: 'V2 Corrected',
        originalAmountMinor: 2500,
        baseAmountMinor: 2500,
        splitsBaseMinorUnits: { m_guest: 2500 },
      };
      const coalesced = await storage.enqueueOutboxMutation({
        tripId: trip.id,
        expenseId: 'exp_p1_31s',
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: expV1,
        proposedExpense: expV2,
      });
      expect(coalesced).not.toBeNull();
    } finally {
      dateNowSpy.mockRestore();
    }

    // Now V1 commits late on the server; drainer must NOT delete V2 — it must rebase V2 onto
    // V1's committed revision (1 -> 2) and immediately drain V2 to the server.
    const committedV1: Expense = { ...expV1, revision: 1 };
    serverExpenses.set(committedV1.id, committedV1);
    await act(async () => {
      resolveFirstCommit({ status: 'committed', expense: committedV1 });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(sentPayloads.length).toBe(2));
    expect(sentPayloads).toEqual([
      { opType: 'create', baseRevision: 0, description: 'V1 Initial' },
      { opType: 'update', baseRevision: 1, description: 'V2 Corrected' },
    ]);
    await waitFor(() => expect(syncCtx.queuedCount).toBe(0));
    expect(serverExpenses.get('exp_p1_31s')?.description).toBe('V2 Corrected');
    expect(serverExpenses.get('exp_p1_31s')?.revision).toBe(2);
    expect(await getOutboxMutationsForTrip(trip.id)).toEqual([]);
    expect(syncCtx.activeExpenses.find((e) => e.id === 'exp_p1_31s')?.description).toBe(
      'V2 Corrected',
    );
  });

  it('bounds hung manualSyncNow at 12s, clears isSyncing, shows failed, and still allows retryBoot recovery', async () => {
    const { workspace } = makeTripFixture('trip_sync_bound');
    let listCalls = 0;
    let recoverCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        listCalls += 1;
        if (listCalls === 1) {
          return {
            trips: [
              {
                trip: workspace.trip,
                members: workspace.members,
                allMembers: workspace.members,
                expenses: [],
                myMemberId: 'm_guest',
                isAdmin: true,
              },
            ],
            source: 'server',
          };
        }
        return new Promise(() => undefined);
      },
      recoverConnection: async () => {
        recoverCalls += 1;
        return true;
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    vi.useFakeTimers();
    try {
      const manualPromise = syncCtx.manualSyncNow();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await manualPromise;
      });
      expect(syncCtx.isSyncing).toBe(false);
      expect(syncCtx.manualSyncFeedback).toBe('failed');

      const retryPromise = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retryPromise;
      });
    } finally {
      vi.useRealTimers();
    }

    expect(recoverCalls).toBe(1);
  });

  it('allows retryBoot recoverConnection when only a read-only selectTrip is hung', async () => {
    const { trip, workspace } = makeTripFixture('trip_select_hung_recover');
    let recoverCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: () => new Promise<TripWorkspace>(() => undefined),
      recoverConnection: async () => {
        recoverCalls += 1;
        return true;
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    // Start hung read-only selectTrip (do not await)
    void syncCtx.selectTrip(trip.id);

    vi.useFakeTimers();
    try {
      const retryPromise = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retryPromise;
      });
    } finally {
      vi.useRealTimers();
    }

    expect(recoverCalls).toBe(1);
  });

  it('does not report manualSyncFeedback updated when active trip workspace read returns cache or fails', async () => {
    const { trip, workspace } = makeTripFixture('trip_ws_unconfirmed');
    let wsCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => {
        wsCalls += 1;
        if (wsCalls === 1) {
          return workspace;
        }
        return { ...workspace, fromCache: true };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    await act(async () => {
      await syncCtx.manualSyncNow();
    });

    expect(syncCtx.manualSyncFeedback).toBe('failed');
  });

  it('surfaces failed feedback when user-triggered syncNow fails with queued edits', async () => {
    const { trip, workspace } = makeTripFixture('trip_sync_now_fail');
    const exp = makeExpense(trip.id, 'exp_q_fail', 'Queued Lunch');

    const repo = createBaseMockRepo(workspace, {
      commitOutboxMutationTransaction: async () => {
        throw new Error('Network offline');
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: exp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });

    await act(async () => {
      await syncCtx.syncNow();
    });

    expect(syncCtx.manualSyncFeedback).toBe('failed');
  });

  it('bounds retryTripHydration with recoverConnection and restores workspaceError on hang', async () => {
    const { workspace } = makeTripFixture('trip_retry_hyd_bound');
    const createdTrip: TripSummary = {
      ...workspace.trip,
      id: 'trip_retry_hyd_new',
      name: 'Retry Bounded Trip',
    };
    let recoverCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      createTrip: async () => ({
        trip: createdTrip,
        myMemberId: 'm_guest',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      }),
      getTripWorkspace: () => new Promise<TripWorkspace>(() => undefined),
      recoverConnection: async () => {
        recoverCalls += 1;
        return true;
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    vi.useFakeTimers();
    try {
      const createPromise = syncCtx.createTrip({
        name: 'Retry Bounded Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Guest',
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await createPromise;
      });
      expect(syncCtx.workspaceError).not.toBeNull();

      let retryResult = true;
      const retryPromise = syncCtx.retryTripHydration().then((ok) => {
        retryResult = ok;
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retryPromise;
      });
      expect(retryResult).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    expect(recoverCalls).toBe(1);
    expect(syncCtx.workspaceError).not.toBeNull();
    expect((syncCtx.workspaceError as { code?: string } | null)?.code).toBe('NETWORK_ERROR');
  });

  it('does not strand Trip Y loading when Trip X expense drain finishes during navigation', async () => {
    const fxX = makeTripFixture('trip_x_nav');
    const fxY = makeTripFixture('trip_y_nav');
    let resolveDrainX!: (outcome: { status: 'committed'; expense: Expense }) => void;
    let resolveWsY!: (ws: TripWorkspace) => void;

    const repo = createBaseMockRepo(fxX.workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: fxX.trip,
            members: fxX.members,
            allMembers: fxX.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
          {
            trip: fxY.trip,
            members: fxY.members,
            allMembers: fxY.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: 'server',
      }),
      getTripWorkspace: async (tripId) => {
        if (tripId === fxX.trip.id) {
          return fxX.workspace;
        }
        return new Promise<TripWorkspace>((resolve) => {
          resolveWsY = resolve;
        });
      },
      commitOutboxMutationTransaction: async () =>
        new Promise((resolve) => {
          resolveDrainX = resolve;
        }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(2));
    await act(async () => {
      await syncCtx.selectTrip(fxX.trip.id);
    });
    expect(syncCtx.activeWorkspace?.trip.id).toBe(fxX.trip.id);

    const expX = makeExpense(fxX.trip.id, 'exp_x_nav', 'Trip X Coffee');
    vi.useFakeTimers();
    try {
      const saveX = syncCtx.submitExpenseMutation({
        tripId: fxX.trip.id,
        expenseId: expX.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: expX,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await saveX;
      });
    } finally {
      vi.useRealTimers();
    }

    // Start navigating to Trip Y while Trip Y workspace is still pending
    const navYPromise = syncCtx.selectTrip(fxY.trip.id);
    await waitFor(() => expect(syncCtx.activeTripId).toBe(fxY.trip.id));

    // Trip X's late drain completes BEFORE Trip Y's workspace arrives
    await act(async () => {
      resolveDrainX({ status: 'committed', expense: expX });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Now Trip Y's workspace arrives — it must NOT be discarded by Trip X's splice
    await act(async () => {
      resolveWsY(fxY.workspace);
      await navYPromise;
    });

    expect(syncCtx.activeTripId).toBe(fxY.trip.id);
    expect(syncCtx.activeWorkspace?.trip.id).toBe(fxY.trip.id);
    expect(syncCtx.tripHydration).toBe('ready');
  });

  it('does not advance trip.updatedAtIso in local splice and keeps spliced expense across cached full refresh', async () => {
    const { trip, workspace } = makeTripFixture('trip_splice_cache_guard');
    let cacheMode = false;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: workspace.trip,
            members: workspace.members,
            allMembers: workspace.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: cacheMode ? 'cache' : 'server',
      }),
      getTripWorkspace: async () =>
        cacheMode ? { ...workspace, expenses: [], fromCache: true } : workspace,
      commitOutboxMutationTransaction: async (mut) => ({
        status: 'committed',
        expense: {
          ...mut.proposedExpense,
          updatedAtIso: '2026-12-05T15:00:00.000Z',
        },
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    cacheMode = true;
    const expA = makeExpense(trip.id, 'exp_a_splice', 'Spliced Dinner');
    await act(async () => {
      await syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: expA.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: expA,
      });
    });

    // Local splice keeps expense visible WITHOUT advancing trip.updatedAtIso
    expect(syncCtx.activeExpenses.some((e) => e.id === expA.id)).toBe(true);
    expect(syncCtx.activeWorkspace?.trip.updatedAtIso).toBe('2026-12-01T10:00:00.000Z');

    // A full refresh returning stale fromCache must NOT erase the spliced expense
    await act(async () => {
      await syncCtx.refreshAll();
    });
    expect(syncCtx.activeExpenses.some((e) => e.id === expA.id)).toBe(true);

    // Passive Home refresh from cache must return false and not announce an update
    let passiveChanged = true;
    await act(async () => {
      passiveChanged = await syncCtx.passiveRefreshHomeTrips();
    });
    expect(passiveChanged).toBe(false);
    expect(syncCtx.passiveUpdateAnnouncementActive).toBe(false);
  });

  it('keeps resolved conflict expense visible when post-conflict read returns fromCache', async () => {
    const { trip, workspace } = makeTripFixture('trip_conflict_cache');
    const serverV2: Expense = {
      ...makeExpense(trip.id, 'exp_conf_1', 'Theirs Rev2'),
      revision: 2,
    };
    const mineV1: Expense = {
      ...makeExpense(trip.id, 'exp_conf_1', 'Mine Kept'),
      revision: 1,
    };
    const initialWs: TripWorkspace = { ...workspace, expenses: [serverV2] };

    const repo = createBaseMockRepo(initialWs, {
      getTripWorkspace: async () => ({ ...initialWs, fromCache: true }),
      commitOutboxMutationTransaction: async (mut) => ({
        status: 'committed',
        expense: { ...mut.proposedExpense, revision: mut.baseRevision + 1 },
      }),
    });

    const queued = await storage.enqueueOutboxMutation({
      opId: 'op_conf_cache',
      tripId: trip.id,
      expenseId: 'exp_conf_1',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: mineV1,
      proposedExpense: mineV1,
    });
    expect(queued).not.toBeNull();
    await storage.markOutboxConflict('op_conf_cache', serverV2);

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    await act(async () => {
      await syncCtx.resolveConflict('op_conf_cache', 'keep-mine');
    });

    const resolved = syncCtx.activeExpenses.find((e) => e.id === 'exp_conf_1');
    expect(resolved?.description).toBe('Mine Kept');
    expect(resolved?.revision).toBe(3);
  });

  it('does not erase a newly queued edit when an in-flight full refresh finishes after drain failure', async () => {
    const { trip, workspace } = makeTripFixture('trip_full_refresh_outbox_race');
    let wsCalls = 0;
    let resolveSlowWs!: (ws: TripWorkspace) => void;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => {
        wsCalls += 1;
        if (wsCalls === 1) {
          return workspace;
        }
        return new Promise<TripWorkspace>((resolve) => {
          resolveSlowWs = resolve;
        });
      },
      commitOutboxMutationTransaction: async () => {
        throw new Error('Transient network failure');
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    // Start a slow full refresh (getTripWorkspace stays pending)
    const slowRefreshPromise = syncCtx.refreshAll();
    await waitFor(() => expect(wsCalls).toBe(2));

    // User saves an expense while the slow full refresh is in flight; drain fails -> stays queued
    const queuedExp = makeExpense(trip.id, 'exp_race_queued', 'Queued During Full Refresh');
    await act(async () => {
      await syncCtx.submitExpenseMutation({
        tripId: trip.id,
        expenseId: queuedExp.id,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: queuedExp,
      });
    });
    expect(syncCtx.queuedCount).toBe(1);

    // Slow full refresh finishes; it must read outbox AFTER workspace settles and preserve the queued edit
    await act(async () => {
      resolveSlowWs(workspace);
      await slowRefreshPromise;
    });

    expect(syncCtx.queuedCount).toBe(1);
    expect(syncCtx.activeExpenses.some((e) => e.id === queuedExp.id)).toBe(true);
  });

  it('does not write lastSyncLabel or rm_last_sync_hhmm when a synchronous drain settles after wipe', async () => {
    const { trip, workspace } = makeTripFixture('trip_sync_drain_post_wipe');
    let resolveCommit!: (outcome: { status: 'committed'; expense: Expense }) => void;

    const repo = createBaseMockRepo(workspace, {
      commitOutboxMutationTransaction: async () =>
        new Promise((resolve) => {
          resolveCommit = resolve;
        }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    const expWipe = makeExpense(trip.id, 'exp_wipe_race', 'Pre-Wipe Save');
    const savePromise = syncCtx.submitExpenseMutation({
      tripId: trip.id,
      expenseId: expWipe.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: expWipe,
    });
    await waitFor(() => expect(typeof resolveCommit).toBe('function'));

    // Wipe device while the synchronous drain transaction is still in flight
    await act(async () => {
      await syncCtx.wipeDeviceAndSignOut();
    });
    expect(syncCtx.lastSyncLabel).toBe('—');
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();

    // Now the pre-wipe drain resolves within the 12s window
    await act(async () => {
      resolveCommit({ status: 'committed', expense: expWipe });
      await savePromise.catch(() => undefined);
    });

    expect(syncCtx.lastSyncLabel).toBe('—');
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();
  });

  it('clears rm_last_sync_hhmm on revocation, resets synchronously on UID switch, and renders shared diagnostics on TripHydrationCard', async () => {
    const { workspace } = makeTripFixture('trip_uid_switch_sync');
    let currentUid = 'uid_user_a';
    let revokeAuth = false;

    const repo = createBaseMockRepo(workspace, {
      getCurrentUid: () => (revokeAuth ? '' : currentUid),
      getAccountStatus: async () => {
        if (revokeAuth) {
          throw new SyncEngineError('AUTH_ERROR', 'Session revoked');
        }
        return {
          uid: currentUid,
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: currentUid,
          email: `${currentUid}@example.com`,
          emailVerified: true,
        };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.lastSyncLabel).not.toBe('—'));
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).not.toBeNull();

    // Switching UID synchronously resets then writes the new account's fresh server timestamp
    currentUid = 'uid_user_b';
    await act(async () => {
      await syncCtx.refreshAll();
    });
    expect(syncCtx.account.uid).toBe('uid_user_b');
    expect(syncCtx.lastSyncLabel).not.toBe('—');

    // Session revocation must clear both in-memory label AND rm_last_sync_hhmm in localStorage
    revokeAuth = true;
    await act(async () => {
      await syncCtx.refreshAll();
    });
    expect(syncCtx.lastSyncLabel).toBe('—');
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();

    // TripHydrationCard uses shared SyncDiagnosticsDisclosure with CopyButton and English empty copy
    clearSyncStageDiagnostics();
    render(
      <I18nProvider initialLocale="en">
        <TripHydrationCard
          status="failed"
          error={new SyncEngineError('NETWORK_ERROR', 'Timed out')}
          tripName="Alps Trip"
          onRetry={async () => false}
          onBackHome={() => undefined}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('trip-hydrate-diagnostic-details')).toBeInTheDocument();
    expect(screen.getByTestId('trip-hydrate-stage-diagnostics')).toHaveTextContent(
      'No steps recorded yet',
    );
    expect(screen.getByTestId('copy-trip-hydrate-diagnostics-btn')).toBeInTheDocument();
  });

  it('records boot_timeout when retryBoot times out and preserves specific workspaceError on createTrip', async () => {
    const { workspace } = makeTripFixture('trip_retry_diag_perm');
    const createdTrip: TripSummary = {
      ...workspace.trip,
      id: 'trip_perm_denied',
      name: 'Denied Trip',
    };
    let mode: 'boot-hang' | 'ready' = 'ready';

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        if (mode === 'boot-hang') {
          return new Promise(() => undefined);
        }
        return {
          trips: [
            {
              trip: workspace.trip,
              members: workspace.members,
              allMembers: workspace.members,
              expenses: [],
              myMemberId: 'm_guest',
              isAdmin: true,
            },
          ],
          source: 'server',
        };
      },
      createTrip: async () => ({
        trip: createdTrip,
        myMemberId: 'm_guest',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      }),
      getTripWorkspace: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Not a member');
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    // createTrip whose workspace returns PERMISSION_DENIED must preserve PERMISSION_DENIED (never overwrite with NETWORK_ERROR)
    await act(async () => {
      await syncCtx.createTrip({
        name: 'Denied Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Guest',
      });
    });
    expect((syncCtx.workspaceError as { code?: string } | null)?.code).toBe('PERMISSION_DENIED');

    // retryBoot timeout must record boot_timeout in diagnostics
    clearSyncStageDiagnostics();
    mode = 'boot-hang';
    vi.useFakeTimers();
    try {
      const retryPromise = syncCtx.retryBoot();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await retryPromise;
      });
    } finally {
      vi.useRealTimers();
    }
    expect(getSyncStageDiagnostics().some((s) => s.stage === 'boot_timeout')).toBe(true);
  });

  it('ref-counts overlapping pending diagnostic stages so a fast finish never hides a hung sibling', () => {
    clearSyncStageDiagnostics();
    markSyncStagePending('trips_read');
    markSyncStagePending('trips_read');
    recordSyncStage('trips_read', 'ok', 25);
    // One overlapping trips_read is still pending
    expect(getSyncDiagnosticLines().some((l) => l.startsWith('trips_read:pending('))).toBe(true);
    recordSyncStage('trips_read', 'timeout', 12000);
    expect(getSyncDiagnosticLines().some((l) => l.startsWith('trips_read:pending('))).toBe(false);
  });

  it('splices newly created trip into trips immediately before bounded refresh and bounds refreshAccountVerification', async () => {
    const { workspace } = makeTripFixture('trip_bq4_base');
    const createdTrip: TripSummary = {
      ...workspace.trip,
      id: 'trip_bq4_created',
      name: 'Spliced New Trip',
      updatedAtIso: '2026-12-10T10:00:00.000Z',
    };
    let hangReads = false;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        if (hangReads) {
          return new Promise(() => undefined);
        }
        return {
          trips: [
            {
              trip: workspace.trip,
              members: workspace.members,
              allMembers: workspace.members,
              expenses: [],
              myMemberId: 'm_guest',
              isAdmin: true,
            },
          ],
          source: 'server',
        };
      },
      createTrip: async () => ({
        trip: createdTrip,
        myMemberId: 'm_creator',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      }),
      getTripWorkspace: () => new Promise<TripWorkspace>(() => undefined),
      refreshAccountVerification: async () => ({
        uid: 'uid_guest',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Guest',
        email: 'user@example.com',
        emailVerified: true,
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    hangReads = true;
    vi.useFakeTimers();
    try {
      const createPromise = syncCtx.createTrip({
        name: 'Spliced New Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Guest',
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await createPromise;
      });
      // Created trip is immediately present in trips list even though post-create refresh timed out
      expect(syncCtx.trips.some((t) => t.trip.id === 'trip_bq4_created')).toBe(true);

      // refreshAccountVerification must resolve within 12s even when post-verification refresh hangs
      const verifyPromise = syncCtx.refreshAccountVerification();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        const verified = await verifyPromise;
        expect(verified.emailVerified).toBe(true);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('commits fresh coalesced payload for queued op2 edited while op1 is draining, and skips cancelled creates without aborting', async () => {
    const { trip, workspace } = makeTripFixture('trip_p1_fresh_claim');
    const committedById = new Map<string, Expense>();
    let resolveOp1!: (outcome: { status: 'committed'; expense: Expense }) => void;

    const repo = createBaseMockRepo(workspace, {
      getTripWorkspace: async () => ({
        ...workspace,
        expenses: Array.from(committedById.values()),
      }),
      commitOutboxMutationTransaction: async (mut) => {
        if (mut.expenseId === 'exp_q1') {
          return new Promise((resolve) => {
            resolveOp1 = resolve;
          });
        }
        const committed: Expense = {
          ...mut.proposedExpense,
          revision: mut.baseRevision + 1,
        };
        committedById.set(committed.id, committed);
        return { status: 'committed', expense: committed };
      },
    });

    const exp1 = makeExpense(trip.id, 'exp_q1', 'First');
    const exp2Old = makeExpense(trip.id, 'exp_q2', 'Second Old');
    const expCancel = makeExpense(trip.id, 'exp_q_cancel', 'Will Cancel');
    const exp3 = makeExpense(trip.id, 'exp_q3', 'Third After Cancel');

    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: exp1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp1,
      queuedAtIso: '2026-12-01T10:00:01.000Z',
    });
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: exp2Old.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp2Old,
      queuedAtIso: '2026-12-01T10:00:02.000Z',
    });
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: expCancel.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: expCancel,
      queuedAtIso: '2026-12-01T10:00:03.000Z',
    });
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: exp3.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp3,
      queuedAtIso: '2026-12-01T10:00:04.000Z',
    });

    const { drainTripOutbox } = await import('../sync/outboxDrainer');
    const drainPromise = drainTripOutbox(trip.id, repo);

    await waitFor(() => expect(typeof resolveOp1).toBe('function'));

    // While exp_q1 is in flight: edit queued exp_q2 AND cancel queued exp_q_cancel
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: exp2Old.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: exp2Old,
      proposedExpense: {
        ...exp2Old,
        description: 'Second Updated 25 EUR',
        originalAmountMinor: 2500,
        baseAmountMinor: 2500,
        splitsBaseMinorUnits: { m_guest: 2500 },
      },
    });
    const cancelled = await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: expCancel.id,
      opType: 'soft-delete',
      baseRevision: 1,
      baseSnapshot: expCancel,
      proposedExpense: { ...expCancel, isDeleted: true },
    });
    expect(cancelled).toBeNull();

    // Release exp_q1; drain must commit updated exp_q2 (25 EUR), skip cancelled exp_q_cancel, and commit exp_q3
    committedById.set(exp1.id, { ...exp1, revision: 1 });
    resolveOp1({ status: 'committed', expense: { ...exp1, revision: 1 } });
    const report = await drainPromise;

    expect(report.errors).toEqual([]);
    expect(committedById.get('exp_q2')?.description).toBe('Second Updated 25 EUR');
    expect(committedById.get('exp_q2')?.baseAmountMinor).toBe(2500);
    expect(committedById.has('exp_q_cancel')).toBe(false);
    expect(committedById.get('exp_q3')?.description).toBe('Third After Cancel');
    expect(await getOutboxMutationsForTrip(trip.id)).toEqual([]);
  });

  it('rebases and updates a coalesced edit after an ambiguous rev-1 create retry returns older server content', async () => {
    const { trip, workspace } = makeTripFixture('trip_b2_create_rebase');
    const expOld = makeExpense(trip.id, 'exp_ambig_1', 'Old Create 10 EUR');
    const expNew: Expense = {
      ...expOld,
      description: 'New Edited 25 EUR',
      originalAmountMinor: 2500,
      baseAmountMinor: 2500,
      splitsBaseMinorUnits: { m_guest: 2500 },
    };
    const serverStore = new Map<string, Expense>([[expOld.id, { ...expOld, revision: 1 }]]);
    const calls: Array<{ opType: string; baseRevision: number; desc: string }> = [];

    const repo = createBaseMockRepo(workspace, {
      commitOutboxMutationTransaction: async (mut) => {
        calls.push({
          opType: mut.opType,
          baseRevision: mut.baseRevision,
          desc: mut.proposedExpense.description,
        });
        if (mut.opType === 'create') {
          const existing = serverStore.get(mut.expenseId);
          if (existing && existing.revision === 1) {
            // Simulate idempotent rev-1 shortcut returning the older server content
            return { status: 'committed', expense: existing };
          }
        }
        const next: Expense = { ...mut.proposedExpense, revision: mut.baseRevision + 1 };
        serverStore.set(next.id, next);
        return { status: 'committed', expense: next };
      },
    });

    // Simulate offline create + coalesced newer edit before retry
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: expOld.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: expOld,
    });
    await storage.enqueueOutboxMutation({
      tripId: trip.id,
      expenseId: expOld.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: expOld,
      proposedExpense: expNew,
    });

    const { drainTripOutbox } = await import('../sync/outboxDrainer');
    const report = await drainTripOutbox(trip.id, repo);

    expect(report.errors).toEqual([]);
    expect(calls).toEqual([
      { opType: 'create', baseRevision: 0, desc: 'New Edited 25 EUR' },
      { opType: 'update', baseRevision: 1, desc: 'New Edited 25 EUR' },
    ]);
    expect(serverStore.get(expOld.id)?.description).toBe('New Edited 25 EUR');
    expect(serverStore.get(expOld.id)?.revision).toBe(2);
    expect(await getOutboxMutationsForTrip(trip.id)).toEqual([]);
  });

  it('refreshes outbox, surfaces conflicts, keeps cross-trip Refresh working on partial drain errors, and splices offline syncNow commits', async () => {
    const fxX = makeTripFixture('trip_sync_partial_x');
    const fxY = makeTripFixture('trip_sync_partial_y');
    const remoteExpY = makeExpense(fxY.trip.id, 'exp_remote_y', 'Remote On Y');
    let cacheModeY = false;

    const repo = createBaseMockRepo(fxX.workspace, {
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: fxX.trip,
            members: fxX.members,
            allMembers: fxX.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
          {
            trip: fxY.trip,
            members: fxY.members,
            allMembers: fxY.members,
            expenses: [remoteExpY],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: 'server',
      }),
      getTripWorkspace: async (tripId) => {
        if (tripId === fxY.trip.id) {
          return cacheModeY
            ? { ...fxY.workspace, expenses: [remoteExpY], fromCache: true }
            : { ...fxY.workspace, expenses: [remoteExpY] };
        }
        return fxX.workspace;
      },
      commitOutboxMutationTransaction: async (mut) => {
        if (mut.expenseId === 'exp_x_not_found') {
          throw new SyncEngineError('NOT_FOUND', 'Deleted on server');
        }
        if (mut.expenseId === 'exp_x_conflict') {
          return {
            status: 'conflict',
            serverExpense: { ...mut.proposedExpense, description: 'Server Winner', revision: 2 },
          };
        }
        return {
          status: 'committed',
          expense: { ...mut.proposedExpense, revision: mut.baseRevision + 1 },
        };
      },
    });

    const expConflict = makeExpense(fxX.trip.id, 'exp_x_conflict', 'Mine Conflict');
    const expNotFound = makeExpense(fxX.trip.id, 'exp_x_not_found', 'Missing On Server');
    await storage.enqueueOutboxMutation({
      tripId: fxX.trip.id,
      expenseId: expConflict.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: expConflict,
      proposedExpense: expConflict,
      queuedAtIso: '2026-12-01T10:00:01.000Z',
    });
    await storage.enqueueOutboxMutation({
      tripId: fxX.trip.id,
      expenseId: expNotFound.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: expNotFound,
      proposedExpense: expNotFound,
      queuedAtIso: '2026-12-01T10:00:02.000Z',
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(2));
    await act(async () => {
      await syncCtx.selectTrip(fxX.trip.id);
    });

    // 1. syncNow on Trip X: 1 conflicts, 1 fails (NOT_FOUND) -> conflict MUST surface and queued count updates from 2 -> 1
    await act(async () => {
      await syncCtx.syncNow();
    });
    expect(syncCtx.conflicts.length).toBe(1);
    expect(syncCtx.queuedCount).toBe(1);
    expect(syncCtx.manualSyncFeedback).toBe('failed');

    // 2. Navigate to healthy Trip Y and tap Refresh: unrelated Trip X's NOT_FOUND must NOT block Refresh on Trip Y
    await act(async () => {
      await syncCtx.selectTrip(fxY.trip.id);
    });
    await act(async () => {
      await syncCtx.manualSyncNow();
    });
    expect(syncCtx.manualSyncFeedback).toBe('updated');
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_remote_y')).toBe(true);

    // 3. Offline expense on Trip Y synced via syncNow while follow-up workspace read returns fromCache -> must NOT vanish
    const expOfflineY = makeExpense(fxY.trip.id, 'exp_offline_y', 'Offline Coffee Y');
    await storage.enqueueOutboxMutation({
      tripId: fxY.trip.id,
      expenseId: expOfflineY.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: expOfflineY,
    });
    cacheModeY = true;
    await act(async () => {
      await syncCtx.syncNow();
    });
    expect(syncCtx.activeExpenses.some((e) => e.id === 'exp_offline_y')).toBe(true);
  });

  it('does not show manualSyncFeedback failed when manualSyncNow is superseded by opening a trip', async () => {
    const { trip, workspace } = makeTripFixture('trip_superseded_refresh');
    let listCalls = 0;
    let resolveSlowList!: () => void;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        listCalls += 1;
        if (listCalls === 2) {
          await new Promise<void>((resolve) => {
            resolveSlowList = resolve;
          });
        }
        return {
          trips: [
            {
              trip: workspace.trip,
              members: workspace.members,
              allMembers: workspace.members,
              expenses: [],
              myMemberId: 'm_guest',
              isAdmin: true,
            },
          ],
          source: 'server',
        };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    const manualPromise = syncCtx.manualSyncNow();
    await waitFor(() => expect(typeof resolveSlowList).toBe('function'));

    // User opens a trip while manualSyncNow's list call is still pending -> supersedes manual refresh
    await act(async () => {
      await syncCtx.selectTrip(trip.id);
    });

    await act(async () => {
      resolveSlowList();
      await manualPromise;
    });

    expect(syncCtx.activeWorkspace?.trip.id).toBe(trip.id);
    expect(syncCtx.manualSyncFeedback).not.toBe('failed');
  });

  it('bounds first-open selectTrip at 12s to surface retryable workspaceError, and handles createTrip account-failure without endless loading', async () => {
    const { trip, workspace } = makeTripFixture('trip_b1_first_open');
    const createdTrip: TripSummary = {
      ...workspace.trip,
      id: 'trip_p2_acct_fail',
      name: 'Account Fail Trip',
    };
    let failAccount = false;

    const repo = createBaseMockRepo(workspace, {
      getAccountStatus: async () => {
        if (failAccount) {
          throw new Error('Transient account lookup error');
        }
        return {
          uid: 'uid_guest',
          isAnonymous: true,
          linkedProvider: null,
          displayName: 'Guest',
          email: null,
        };
      },
      getTripWorkspace: () => new Promise<TripWorkspace>(() => undefined),
      createTrip: async () => ({
        trip: createdTrip,
        myMemberId: 'm_guest',
        inviteSecret: 'sec',
        inviteUrl: 'https://example.com',
      }),
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));

    // 1. First-open selectTrip with hung getTripWorkspace must time out at 12s into failed hydration
    vi.useFakeTimers();
    try {
      const openPromise = syncCtx.selectTrip(trip.id);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_100);
        await openPromise;
      });
    } finally {
      vi.useRealTimers();
    }
    expect(syncCtx.tripHydration).toBe('failed');
    expect(syncCtx.workspaceError).not.toBeNull();

    // 2. createTrip when post-create account lookup fails must NOT leave endless loading
    failAccount = true;
    await act(async () => {
      await syncCtx.createTrip({
        name: 'Account Fail Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Guest',
      });
    });
    expect(syncCtx.activeTripId).toBe('trip_p2_acct_fail');
    expect(syncCtx.tripHydration).toBe('failed');
    expect(syncCtx.workspaceError).not.toBeNull();
  });

  it('resets lastSyncLabel and rm_last_sync_hhmm on explicit signInEmailAccount UID switch and resolves offline conflicts without waiting on network', async () => {
    const { trip, workspace } = makeTripFixture('trip_p2_signin_reset');
    let currentUid = 'uid_anon_old';
    let cacheAfterSignIn = false;
    let wsCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      getCurrentUid: () => currentUid,
      getAccountStatus: async () => ({
        uid: currentUid,
        isAnonymous: currentUid === 'uid_anon_old',
        linkedProvider: currentUid === 'uid_anon_old' ? null : 'email',
        displayName: 'User',
        email: currentUid === 'uid_anon_old' ? null : 'user@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({
        trips: [
          {
            trip: workspace.trip,
            members: workspace.members,
            allMembers: workspace.members,
            expenses: [],
            myMemberId: 'm_guest',
            isAdmin: true,
          },
        ],
        source: cacheAfterSignIn ? 'cache' : 'server',
      }),
      getTripWorkspace: async () => {
        wsCalls += 1;
        return workspace;
      },
      signInEmailAccount: async () => {
        currentUid = 'uid_email_new';
        cacheAfterSignIn = true;
        return {
          uid: currentUid,
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Signed In',
          email: 'user@example.com',
          emailVerified: true,
        };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.lastSyncLabel).not.toBe('—'));
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).not.toBeNull();

    // Explicit sign-in switching UID when post-signin trips read is cached must NOT keep old account's timestamp
    await act(async () => {
      await syncCtx.signInEmailAccount('user@example.com', 'SecurePass123456!');
    });
    expect(syncCtx.account.uid).toBe('uid_email_new');
    expect(syncCtx.lastSyncLabel).toBe('—');
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();

    // Offline conflict resolution must update outbox immediately without calling getTripWorkspace
    const serverV2: Expense = {
      ...makeExpense(trip.id, 'exp_conf_off', 'Server Rev2'),
      revision: 2,
    };
    const mineV1: Expense = {
      ...makeExpense(trip.id, 'exp_conf_off', 'Mine Offline'),
      revision: 1,
    };
    await storage.enqueueOutboxMutation({
      opId: 'op_conf_offline',
      tripId: trip.id,
      expenseId: 'exp_conf_off',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: mineV1,
      proposedExpense: mineV1,
    });
    await storage.markOutboxConflict('op_conf_offline', serverV2);

    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const wsBeforeOfflineResolve = wsCalls;
    try {
      await act(async () => {
        await syncCtx.resolveConflict('op_conf_offline', 'keep-mine');
      });
    } finally {
      onLineSpy.mockRestore();
    }
    expect(wsCalls).toBe(wsBeforeOfflineResolve);
    expect(syncCtx.conflicts.length).toBe(0);
  });

  it('bypasses manualSyncNow cooldown when degraded, suppresses green cooldown on degraded SyncStatusBar, and clears cached-boot degraded state on unchanged server passive refresh', async () => {
    const { workspace } = makeTripFixture('trip_p2_cooldown_cache_clear');
    let sourceMode: 'cache' | 'server' | 'error' = 'cache';
    let listCalls = 0;

    const repo = createBaseMockRepo(workspace, {
      listJoinedTripsWithMeta: async () => {
        listCalls += 1;
        if (sourceMode === 'error') {
          throw new Error('Network error');
        }
        return {
          trips: [
            {
              trip: workspace.trip,
              members: workspace.members,
              allMembers: workspace.members,
              expenses: [],
              myMemberId: 'm_guest',
              isAdmin: true,
            },
          ],
          source: sourceMode,
        };
      },
    });

    let syncCtx!: SyncContextValue;
    render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={repo}>
          <CaptureSync onSync={(ctx) => (syncCtx = ctx)} />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => expect(syncCtx.trips.length).toBe(1));
    expect(syncCtx.isTripsDegradedOrCached).toBe(true);

    // Unchanged server passive refresh must clear cached-boot degraded state
    sourceMode = 'server';
    await act(async () => {
      await syncCtx.passiveRefreshHomeTrips();
    });
    expect(syncCtx.isTripsDegradedOrCached).toBe(false);
    expect(syncCtx.lastSyncLabel).not.toBe('—');

    // Run a successful manualSyncNow to arm the 10s cooldown
    await act(async () => {
      await syncCtx.manualSyncNow();
    });
    expect(syncCtx.manualSyncFeedback).toBe('updated');

    // Force an error trips read so state becomes degraded, then tap manualSyncNow within 10s -> must bypass cooldown and retry!
    sourceMode = 'error';
    await act(async () => {
      await syncCtx.refreshAll();
    });
    expect(syncCtx.isTripsDegradedOrCached).toBe(true);
    const callsBeforeRetry = listCalls;
    sourceMode = 'server';
    await act(async () => {
      await syncCtx.manualSyncNow();
    });
    expect(listCalls).toBeGreaterThan(callsBeforeRetry);
    expect(syncCtx.manualSyncFeedback).toBe('updated');

    // SyncStatusBar must NOT show green checkmark or "Just updated" when isDegraded && cooldown
    const { container: barContainer } = render(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          conflictsCount={0}
          isOnline={true}
          isSyncing={false}
          isDegraded={true}
          queuedCount={0}
          lastSyncLabel="09:41"
          manualSyncFeedback="cooldown"
          hasAccountUid={true}
          onOpenConflictModal={() => undefined}
          onSyncNow={async () => undefined}
          onManualSyncNow={async () => undefined}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('status-bar-online-label')).toHaveTextContent('Last synced 09:41');
    expect(barContainer.querySelector('.text-\\[var\\(--rm-pos\\)\\]')).toBeNull();
  });
});
