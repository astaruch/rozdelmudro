import 'fake-indexeddb/auto';
import { createElement, useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BalancesView } from '../components/BalancesView';
import { ConflictReviewModal } from '../components/ConflictReviewModal';
import { ExpenseFormView } from '../components/ExpenseFormView';
import { TripMembersCard } from '../components/trip/TripMembersCard';
import { TripMySettingsCard } from '../components/trip/TripMySettingsCard';
import type { Expense, OutboxMutation, PaymentProfile, TripMember, TripSummary } from '../domain/types';
import { useAsyncAction, useKeyedAsyncAction } from '../hooks/useAsyncAction';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  DEFAULT_NOTIFICATION_PREFERENCES,
  SyncEngineError,
  SyncProvider,
  useSync,
} from '../sync';
import { ThemeProvider } from '../theme/ThemeContext';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function wrap(node: ReturnType<typeof createElement>) {
  return createElement(ThemeProvider, {
    initialTheme: 'light',
    children: createElement(I18nProvider, {
      initialLocale: 'en',
      children: node,
    }),
  });
}

describe('Branch 3 Commit 3 — useAsyncAction, Cross-Row Settlements, Enter Double-Submit & Clear-Payment Retention', () => {
  beforeEach(async () => {
    window.history.replaceState(null, '', '/');
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('enforces synchronous ref locks, per-key isolation, scopeKey staleness discard, and unmount safety in useAsyncAction / useKeyedAsyncAction', async () => {
    const singleDeferred = createDeferred<string>();
    const rowADeferred = createDeferred<void>();
    const rowBDeferred = createDeferred<void>();
    let singleExecs = 0;
    let staleObserved: boolean | null = null;
    let singleApi!: ReturnType<typeof useAsyncAction>;
    let keyedApi!: ReturnType<typeof useKeyedAsyncAction<string>>;

    function HookProbe({ scope }: { scope: string }) {
      singleApi = useAsyncAction({ scopeKey: scope });
      keyedApi = useKeyedAsyncAction<string>({ scopeKey: scope });
      return createElement(
        'div',
        null,
        createElement('span', { 'data-testid': 'single-busy' }, String(singleApi.isBusy)),
        createElement('span', { 'data-testid': 'key-a-busy' }, String(keyedApi.isBusy('rowA'))),
        createElement('span', { 'data-testid': 'key-b-busy' }, String(keyedApi.isBusy('rowB'))),
      );
    }

    const { rerender, unmount } = render(createElement(HookProbe, { scope: 'trip_1' }));

    // Same-tick double call -> only first runs!
    act(() => {
      void singleApi.run(async ({ isCurrent }) => {
        singleExecs += 1;
        const val = await singleDeferred.promise;
        staleObserved = isCurrent();
        return val;
      });
      void singleApi.run(async () => {
        singleExecs += 1;
        return 'duplicate';
      });
    });
    expect(singleExecs).toBe(1);
    expect(screen.getByTestId('single-busy')).toHaveTextContent('true');

    // Concurrent keyed rows stay independently locked
    let rowAExecs = 0;
    let rowBExecs = 0;
    act(() => {
      void keyedApi.run('rowA', async () => {
        rowAExecs += 1;
        await rowADeferred.promise;
      });
      void keyedApi.run('rowA', async () => {
        rowAExecs += 1;
      });
      void keyedApi.run('rowB', async () => {
        rowBExecs += 1;
        await rowBDeferred.promise;
      });
    });
    expect(rowAExecs).toBe(1);
    expect(rowBExecs).toBe(1);
    expect(screen.getByTestId('key-a-busy')).toHaveTextContent('true');
    expect(screen.getByTestId('key-b-busy')).toHaveTextContent('true');

    // Resolving rowA leaves rowB busy!
    await act(async () => {
      rowADeferred.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('key-a-busy')).toHaveTextContent('false');
    expect(screen.getByTestId('key-b-busy')).toHaveTextContent('true');

    // Changing scopeKey clears locks immediately and marks earlier in-flight call stale
    rerender(createElement(HookProbe, { scope: 'trip_2' }));
    expect(screen.getByTestId('single-busy')).toHaveTextContent('false');
    expect(screen.getByTestId('key-b-busy')).toHaveTextContent('false');

    await act(async () => {
      singleDeferred.resolve('late');
      rowBDeferred.resolve();
      await Promise.resolve();
    });
    expect(staleObserved).toBe(false);

    // Unmount while running reports isCurrent() === false cleanly
    const unmountDeferred = createDeferred<void>();
    let unmountCurrent: boolean | null = null;
    act(() => {
      void singleApi.run(async ({ isCurrent }) => {
        await unmountDeferred.promise;
        unmountCurrent = isCurrent();
      });
    });
    unmount();
    await act(async () => {
      unmountDeferred.resolve();
      await Promise.resolve();
    });
    expect(unmountCurrent).toBe(false);
  });

  it('prevents cross-row duplicate settlements in BalancesView and renders undo settlement as a busy Button', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_jano' });
    const created = await repo.createTrip({
      name: 'Balances Concurrency Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva', 'Peter'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members.find((m) => m.nickname === 'Jano')!.id;
    const evaId = ws0.members.find((m) => m.nickname === 'Eva')!.id;
    const peterId = ws0.members.find((m) => m.nickname === 'Peter')!.id;

    // Jano pays 90 EUR split 3 ways -> Eva owes Jano 30, Peter owes Jano 30
    const exp: Expense = {
      id: 'exp_3way',
      tripId: created.trip.id,
      type: 'expense',
      description: 'Chata',
      payerMemberId: janoId,
      originalAmountMinor: 9000,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 9000,
      splitMode: 'equal',
      splitInputs: { [janoId]: 1, [evaId]: 1, [peterId]: 1 },
      splitsBaseMinorUnits: { [janoId]: 3000, [evaId]: 3000, [peterId]: 3000 },
      expenseDate: '2026-12-10',
      revision: 1,
      createdAtIso: '2026-12-10T10:00:00.000Z',
      updatedAtIso: '2026-12-10T10:00:00.000Z',
      createdByMemberId: janoId,
      createdByUid: 'uid_jano',
      updatedByMemberId: janoId,
      updatedByUid: 'uid_jano',
      isDeleted: false,
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: exp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: exp.createdAtIso,
    });

    const origCommit = repo.commitOutboxMutationTransaction.bind(repo);
    const deferredByPayer = new Map<string, ReturnType<typeof createDeferred<void>>>();
    let settlementCommitCount = 0;

    vi.spyOn(repo, 'commitOutboxMutationTransaction').mockImplementation(async (mutation) => {
      if (mutation.proposedExpense.type === 'settlement' && mutation.opType === 'create') {
        settlementCommitCount += 1;
        const gate = deferredByPayer.get(mutation.proposedExpense.payerMemberId);
        if (gate) {
          await gate.promise;
        }
      }
      return origCommit(mutation);
    });

    const evaGate = createDeferred<void>();
    const peterGate = createDeferred<void>();
    deferredByPayer.set(evaId, evaGate);
    deferredByPayer.set(peterId, peterGate);

    function Harness() {
      const { activeWorkspace, selectTrip } = useSync();
      const [started, setStarted] = useState(false);
      useEffect(() => {
        if (!started) {
          setStarted(true);
          void selectTrip(created.trip.id);
        }
      }, [selectTrip, started]);
      if (!activeWorkspace) return null;
      return createElement(BalancesView);
    }

    render(
      wrap(
        createElement(SyncProvider, {
          repository: repo,
          children: createElement(Harness),
        }),
      ),
    );

    const evaBtn = await screen.findByTestId(`settle-transfer-${evaId}-${janoId}`);
    const peterBtn = await screen.findByTestId(`settle-transfer-${peterId}-${janoId}`);

    // Tap Eva twice rapidly + tap Peter while Eva is still in flight
    fireEvent.click(evaBtn);
    fireEvent.click(evaBtn);
    fireEvent.click(peterBtn);
    fireEvent.click(peterBtn);

    expect(evaBtn).toHaveAttribute('aria-busy', 'true');
    expect(evaBtn).toHaveTextContent(/Recording…/);
    expect(peterBtn).toHaveAttribute('aria-busy', 'true');

    // Finish Eva -> Peter MUST stay busy (old single-string settlingKey wiped Peter!)
    await act(async () => {
      evaGate.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId(`undo-settlement-${evaId}-${janoId}`)).toBeInTheDocument();
    });
    expect(peterBtn).toHaveAttribute('aria-busy', 'true');

    // Finish Peter -> total commits must be strictly 2 (zero duplicates!)
    await act(async () => {
      peterGate.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId(`undo-settlement-${peterId}-${janoId}`)).toBeInTheDocument();
    });
    expect(settlementCommitCount).toBe(2);

    // Undo button is a real Button primitive that sets aria-busy="true" during soft-delete
    const undoBtn = screen.getByTestId(`undo-settlement-${evaId}-${janoId}`);
    expect(undoBtn.tagName).toBe('BUTTON');
    expect(undoBtn).not.toHaveAttribute('aria-busy', 'true');

    const undoGate = createDeferred<void>();
    vi.spyOn(repo, 'commitOutboxMutationTransaction').mockImplementationOnce(async (mutation) => {
      await undoGate.promise;
      return origCommit(mutation);
    });
    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(undoBtn).toHaveAttribute('aria-busy', 'true');
    });
    await act(async () => {
      undoGate.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId(`undo-settlement-${evaId}-${janoId}`)).not.toBeInTheDocument();
    });
  });

  it('guards ExpenseFormView performSave, inline subgroup Enter submit, ConflictReviewModal, and TripMembersCard against rapid double-submit', async () => {
    // 1. ExpenseFormView performSave + inline subgroup Enter double-submit
    const repo = createLocalRepository({ uidOverride: 'uid_jano' });
    const created = await repo.createTrip({
      name: 'Double Submit Guard Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });

    const subgroupGate = createDeferred<void>();
    const origSaveSubgroup = repo.saveSubgroup.bind(repo);
    const saveSubgroupSpy = vi
      .spyOn(repo, 'saveSubgroup')
      .mockImplementation(async (tripId, payload) => {
        await subgroupGate.promise;
        return origSaveSubgroup(tripId, payload);
      });

    const saveExpenseGate = createDeferred<void>();
    const origCommit = repo.commitOutboxMutationTransaction.bind(repo);
    const commitSpy = vi
      .spyOn(repo, 'commitOutboxMutationTransaction')
      .mockImplementation(async (mutation) => {
        await saveExpenseGate.promise;
        return origCommit(mutation);
      });

    function FormHarness() {
      const { activeWorkspace, selectTrip } = useSync();
      const [started, setStarted] = useState(false);
      useEffect(() => {
        if (!started) {
          setStarted(true);
          void selectTrip(created.trip.id);
        }
      }, [selectTrip, started]);
      if (!activeWorkspace) return null;
      return createElement(ExpenseFormView, {
        onSaved: () => undefined,
        onCancel: () => undefined,
      });
    }

    const { unmount: unmountForm } = render(
      wrap(
        createElement(SyncProvider, {
          repository: repo,
          children: createElement(FormHarness),
        }),
      ),
    );

    // Inline subgroup double Enter
    fireEvent.click(await screen.findByTestId('inline-add-subgroup-toggle'));
    const sgInput = screen.getByTestId('inline-subgroup-name');
    fireEvent.change(sgInput, { target: { value: 'Auto 1' } });
    fireEvent.keyDown(sgInput, { key: 'Enter' });
    fireEvent.keyDown(sgInput, { key: 'Enter' });
    expect(screen.getByTestId('inline-save-subgroup')).toHaveAttribute('aria-busy', 'true');
    expect(saveSubgroupSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      subgroupGate.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('inline-subgroup-creator')).not.toBeInTheDocument();
    });

    // Main expense form double submit via form submit event (simulating rapid Enter)
    fireEvent.change(screen.getByTestId('expense-description-input'), {
      target: { value: 'Skipass' },
    });
    fireEvent.change(screen.getByTestId('expense-amount-input'), {
      target: { value: '50' },
    });
    const formEl = screen.getByTestId('expense-form-view').querySelector('form')!;
    fireEvent.submit(formEl);
    fireEvent.submit(formEl);
    await waitFor(() => {
      expect(commitSpy).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      saveExpenseGate.resolve();
    });
    unmountForm();

    // 2. ConflictReviewModal synchronous ref lock on keep-mine AND merge form submit
    const conflictGate = createDeferred<void>();
    const onResolveSpy = vi.fn(() => conflictGate.promise);
    const sampleExp: Expense = {
      id: 'exp_c1',
      tripId: created.trip.id,
      type: 'expense',
      description: 'Dinner',
      payerMemberId: 'm1',
      originalAmountMinor: 5000,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 5000,
      splitMode: 'equal',
      splitInputs: { m1: 1 },
      splitsBaseMinorUnits: { m1: 5000 },
      expenseDate: '2026-12-10',
      revision: 2,
      createdAtIso: '2026-12-10T10:00:00.000Z',
      updatedAtIso: '2026-12-10T10:00:00.000Z',
      createdByMemberId: 'm1',
      createdByUid: 'u1',
      updatedByMemberId: 'm1',
      updatedByUid: 'u1',
      isDeleted: false,
    };
    const conflictMutation: OutboxMutation = {
      opId: 'op_c1',
      tripId: created.trip.id,
      expenseId: sampleExp.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...sampleExp, revision: 1 },
      proposedExpense: sampleExp,
      serverConflictSnapshot: { ...sampleExp, description: 'Dinner server', revision: 2 },
      status: 'conflict',
      retryCount: 0,
      queuedAtIso: sampleExp.updatedAtIso,
    };
    const members: TripMember[] = [
      {
        id: 'm1',
        nickname: 'Jano',
        claimedByUids: ['u1'],
        protectionMode: 'account',
        accountOwnerUid: 'u1',
        isLocked: false,
        isArchived: false,
        createdAtIso: sampleExp.createdAtIso,
      },
      {
        id: 'm2',
        nickname: 'Eva',
        claimedByUids: [],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: sampleExp.createdAtIso,
      },
    ];

    const { unmount: unmountConflict } = render(
      wrap(
        createElement(ConflictReviewModal, {
          mutation: conflictMutation,
          members,
          baseCurrency: 'EUR',
          onResolve: onResolveSpy,
          onClose: () => undefined,
        }),
      ),
    );
    fireEvent.click(screen.getByTestId('conflict-merge'));
    const mergeForm = screen.getByTestId('conflict-merge-description').closest('form')!;
    fireEvent.submit(mergeForm);
    fireEvent.submit(mergeForm);
    expect(onResolveSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      conflictGate.resolve();
    });
    unmountConflict();

    // 3. TripMembersCard modal rapid double-submit on Add Members
    const addMemberGate = createDeferred<{
      addedMembers: TripMember[];
      existingMatchedMembers: TripMember[];
      updatedAtIso: string;
    }>();
    const onAddMembersBatchSpy = vi.fn(() => addMemberGate.promise);
    const sampleTrip: TripSummary = {
      id: 'trip_m1',
      name: 'Members Guard Trip',
      baseCurrency: 'EUR',
      createdAtIso: sampleExp.createdAtIso,
      updatedAtIso: sampleExp.createdAtIso,
      allowedUids: ['u1'],
      adminUids: ['u1'],
      isSettled: false,
    };
    const { unmount: unmountMembers } = render(
      wrap(
        createElement(TripMembersCard, {
          trip: sampleTrip,
          members,
          myMemberId: 'm1',
          currentUid: 'u1',
          isAdmin: true,
          isReadOnlyDemo: false,
          onAddTripMembersBatch: onAddMembersBatchSpy,
          onSetMemberAdmin: async () => undefined,
          onMergeMembers: async () => undefined,
          onAdminResetMemberPin: async () => undefined,
          onReleaseMemberClaim: async () => undefined,
        }),
      ),
    );
    fireEvent.click(screen.getByTestId('open-add-trip-members-btn'));
    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: 'Zuzka' },
    });
    const submitModalBtn = screen.getByTestId('add-members-submit-btn');
    fireEvent.click(submitModalBtn);
    fireEvent.click(submitModalBtn);
    expect(onAddMembersBatchSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      addMemberGate.resolve({
        addedMembers: [
          {
            id: 'm3',
            nickname: 'Zuzka',
            claimedByUids: [],
            protectionMode: 'open',
            accountOwnerUid: null,
            isLocked: false,
            isArchived: false,
            createdAtIso: sampleExp.createdAtIso,
          },
        ],
        existingMatchedMembers: [],
        updatedAtIso: sampleExp.createdAtIso,
      });
    });
    unmountMembers();
  });

  it('keeps InlineConfirm open in TripMySettingsCard when handleClearTripPayment fails', async () => {
    const serverProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK3112000000198742637541',
      holderName: 'Jano',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:00:00.000Z',
    };
    const member: TripMember = {
      id: 'mem_jano',
      nickname: 'Jano',
      claimedByUids: ['uid_jano'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jano',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-10T10:00:00.000Z',
    };
    const failingDelete = vi
      .fn()
      .mockRejectedValue(new SyncEngineError('NETWORK_ERROR', 'Simulated network failure'));

    render(
      wrap(
        createElement(TripMySettingsCard, {
          tripId: 'trip_clear_err',
          myMember: member,
          accountDisplayName: 'Jano',
          myServerPaymentProfile: serverProfile,
          savedPaymentTemplate: {},
          notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] },
          paymentSectionRef: { current: null },
          onRenameTripMember: async () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onSavePaymentProfile: async () => serverProfile,
          onDeletePaymentProfile: failingDelete,
          onSetOrVerifyMemberPin: async () => undefined,
          onSaveNotificationPreferences: async () => undefined,
        }),
      ),
    );

    fireEvent.click(screen.getByTestId('clear-payment-profile-btn'));
    const confirmBtn = await screen.findByTestId('confirm-clear-payment-profile-btn');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('payment-profile-error')).toBeInTheDocument();
    });
    // InlineConfirm MUST remain open because handleClearTripPayment rethrew the error!
    expect(screen.getByTestId('confirm-clear-payment-profile-btn')).toBeInTheDocument();
  });

  it('disables the adjacent Pay button in BalancesView while settling that transfer', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_debtor' });
    const created = await repo.createTrip({
      name: 'Pay Sibling Disable Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws.members.find((m) => m.nickname === 'Jano')!.id;
    const evaId = ws.members.find((m) => m.nickname === 'Eva')!.id;

    // Eva paid so Jano (caller) has an outgoing transfer with both Pay and Settle buttons
    const exp: Expense = {
      id: 'exp_eva_paid',
      tripId: created.trip.id,
      type: 'expense',
      description: 'Hotel',
      payerMemberId: evaId,
      originalCurrency: 'EUR',
      originalAmountMinor: 4000,
      fxRateToBase: 1,
      fxRateSource: 'auto-ecb',
      baseAmountMinor: 4000,
      splitMode: 'equal',
      splitInputs: { [janoId]: 1, [evaId]: 1 },
      splitsBaseMinorUnits: { [janoId]: 2000, [evaId]: 2000 },
      expenseDate: '2026-12-10',
      revision: 1,
      isDeleted: false,
      createdByUid: 'uid_debtor',
      createdByMemberId: janoId,
      updatedByUid: 'uid_debtor',
      updatedByMemberId: janoId,
      createdAtIso: '2026-12-10T10:00:00.000Z',
      updatedAtIso: '2026-12-10T10:00:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_eva_paid',
      tripId: created.trip.id,
      expenseId: exp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: exp.createdAtIso,
    });

    const settleGate = createDeferred<void>();
    const origCommit = repo.commitOutboxMutationTransaction.bind(repo);
    vi.spyOn(repo, 'commitOutboxMutationTransaction').mockImplementation(async (mutation) => {
      if (mutation.proposedExpense.type === 'settlement') {
        await settleGate.promise;
      }
      return origCommit(mutation);
    });

    function Harness() {
      const { activeWorkspace, selectTrip } = useSync();
      const [started, setStarted] = useState(false);
      useEffect(() => {
        if (!started) {
          setStarted(true);
          void selectTrip(created.trip.id);
        }
      }, [selectTrip, started]);
      if (!activeWorkspace) return null;
      return createElement(BalancesView);
    }

    render(
      wrap(
        createElement(SyncProvider, {
          repository: repo,
          children: createElement(Harness),
        }),
      ),
    );

    const payBtn = await screen.findByTestId(`pay-transfer-${janoId}-${evaId}`);
    const settleBtn = await screen.findByTestId(`settle-transfer-${janoId}-${evaId}`);
    expect(payBtn).not.toBeDisabled();

    fireEvent.click(settleBtn);
    expect(settleBtn).toHaveAttribute('aria-busy', 'true');
    expect(settleBtn).toHaveTextContent(/Recording…/);
    expect(payBtn).toBeDisabled();

    await act(async () => {
      settleGate.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId(`undo-settlement-${janoId}-${evaId}`)).toBeInTheDocument();
    });
  });
});
