import 'fake-indexeddb/auto';
import { createElement, useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ExpenseFormView } from '../components/ExpenseFormView';
import type { Expense, Locale } from '../domain/types';
import { formatLocalizedError } from '../i18n/errorMessages';
import { I18nProvider } from '../i18n/I18nContext';
import {
  enqueueOutboxMutation,
  getOutboxMutationsForTrip,
  markOutboxSyncing,
  removeOutboxMutation,
  wipeAllLocalData,
} from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  drainTripOutbox,
  SyncEngineError,
  SyncProvider,
  useSync,
  type TripRepository,
} from '../sync';
import {
  clearOwnCommittedRecords,
  getOwnCommitsChannelName,
  hasLocalTabEnqueuedOpId,
  registerLocalTabEnqueuedOpId,
  resetOwnCommitTrackingForTests,
} from '../sync/outboxDrainer';
import { ThemeProvider } from '../theme/ThemeContext';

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

function makeExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_anchor_1';
  const baseAmountMinor = rest.baseAmountMinor ?? 5000;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Chata večer',
    payerMemberId,
    originalAmountMinor: baseAmountMinor,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor,
    splitMode: 'equal',
    splitInputs: { [payerMemberId]: 1 },
    splitsBaseMinorUnits: { [payerMemberId]: baseAmountMinor },
    expenseDate: '2026-12-10',
    revision: 1,
    createdAtIso: '2026-12-10T10:00:00.000Z',
    updatedAtIso: '2026-12-10T10:00:00.000Z',
    createdByMemberId: payerMemberId,
    createdByUid: 'uid_owner',
    updatedByMemberId: payerMemberId,
    updatedByUid: 'uid_owner',
    isDeleted: false,
    ...rest,
  };
}

function renderApp(repo: TripRepository, locale: Locale = 'sk') {
  return render(
    createElement(
      ThemeProvider,
      {
        initialTheme: 'light',
        children: createElement(I18nProvider, {
          initialLocale: locale,
          children: createElement(SyncProvider, {
            repository: repo,
            children: createElement(App),
          }),
        }),
      },
    ),
  );
}

describe('Branch 3 Commit 1 — Frozen Expense Anchor & Centralized Own-Commit Tracking', () => {
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  beforeEach(async () => {
    FakeBroadcastChannel.reset();
    resetOwnCommitTrackingForTests();
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    window.history.replaceState(null, '', '/');
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    resetOwnCommitTrackingForTests();
    FakeBroadcastChannel.reset();
    vi.stubGlobal('BroadcastChannel', originalBroadcastChannel);
    vi.restoreAllMocks();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('freezes edit anchor on mount so concurrent remote edits (even by same UID on another device) trigger ConflictReviewModal instead of silent overwrite, and Reload latest reseeds cleanly', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Anchor Safety Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members.find((m) => m.nickname === 'Jano')!.id;
    const evaId = ws0.members.find((m) => m.nickname === 'Eva')!.id;

    // Seed expense at rev 2 on server
    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Večera rev 1',
      baseAmountMinor: 4000,
      splitInputs: { [janoId]: 1, [evaId]: 1 },
      splitsBaseMinorUnits: { [janoId]: 2000, [evaId]: 2000 },
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_1',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });
    const rev2: Expense = {
      ...rev1,
      description: 'Večera rev 2',
      originalAmountMinor: 6000,
      baseAmountMinor: 6000,
      splitsBaseMinorUnits: { [janoId]: 3000, [evaId]: 3000 },
      revision: 2,
      updatedAtIso: '2026-12-10T11:00:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_2',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: rev2,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev2.updatedAtIso,
    });

    renderApp(repo, 'en');

    // Open trip, expand expense card, and click Edit on rev 2
    fireEvent.click(await screen.findByText('Anchor Safety Trip'));
    expect(await screen.findByText('Večera rev 2')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    expect(await screen.findByTestId('expense-form-view')).toBeInTheDocument();

    const descInput = screen.getByTestId('expense-description-input') as HTMLInputElement;
    expect(descInput.value).toBe('Večera rev 2');
    fireEvent.change(descInput, { target: { value: 'My unsaved edit on rev 2' } });

    // Second device with the SAME UID (`uid_owner`) commits rev 3 directly on server
    const rev3Remote: Expense = {
      ...rev2,
      description: 'Second device edit rev 3',
      originalAmountMinor: 9000,
      baseAmountMinor: 9000,
      splitsBaseMinorUnits: { [janoId]: 4500, [evaId]: 4500 },
      revision: 3,
      updatedAtIso: '2026-12-10T12:00:00.000Z',
      updatedByUid: 'uid_owner',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_remote_same_uid',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 2,
      baseSnapshot: rev2,
      proposedExpense: rev3Remote,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev3Remote.updatedAtIso,
    });

    // Background workspace refresh brings rev 3 into workspace while edit form stays mounted
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });

    // Calm Ocean Blue remote-update banner appears; user's unsaved input stays preserved!
    expect(await screen.findByTestId('expense-remote-updated-banner')).toBeInTheDocument();
    expect(descInput.value).toBe('My unsaved edit on rev 2');

    // Saving without reloading MUST detect conflict against rev 3 (never silently overwrite!)
    fireEvent.click(screen.getByTestId('submit-expense-btn'));
    const openConflictBtn = await screen.findByTestId('open-conflict-review');
    fireEvent.click(openConflictBtn);
    expect(await screen.findByTestId('conflict-keep-server')).toBeInTheDocument();

    // Server MUST still be at rev 3 (not overwritten to rev 4)
    const wsAfterConflict = await repo.getTripWorkspace(created.trip.id);
    const serverExp = wsAfterConflict.expenses.find((e) => e.id === rev1.id)!;
    expect(serverExp.revision).toBe(3);
    expect(serverExp.description).toBe('Second device edit rev 3');

    // Resolve conflict keeping server, re-open edit form, simulate rev 4 remote edit,
    // click "Reload latest" and verify form reseeds & saves cleanly as rev 5.
    fireEvent.click(screen.getByTestId('conflict-keep-server'));
    await waitFor(() => {
      expect(screen.queryByTestId('conflict-keep-server')).not.toBeInTheDocument();
    });

    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInput2 = (await screen.findByTestId(
      'expense-description-input',
    )) as HTMLInputElement;
    expect(descInput2.value).toBe('Second device edit rev 3');

    const rev4Remote: Expense = {
      ...rev3Remote,
      description: 'Remote rev 4 fresh',
      originalAmountMinor: 10000,
      baseAmountMinor: 10000,
      splitsBaseMinorUnits: { [janoId]: 5000, [evaId]: 5000 },
      revision: 4,
      updatedAtIso: '2026-12-10T12:30:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_remote_rev4',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 3,
      baseSnapshot: rev3Remote,
      proposedExpense: rev4Remote,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev4Remote.updatedAtIso,
    });

    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    expect(await screen.findByTestId('expense-remote-updated-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('expense-reload-latest-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('expense-remote-updated-banner')).not.toBeInTheDocument();
    });
    expect(descInput2.value).toBe('Remote rev 4 fresh');

    fireEvent.change(descInput2, { target: { value: 'Clean edit on rev 4' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    await waitFor(async () => {
      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      const finalExp = wsFinal.expenses.find((e) => e.id === rev1.id)!;
      expect(finalExp.revision).toBe(5);
      expect(finalExp.description).toBe('Clean edit on rev 4');
    });
  });

  it('auto-reseeds a mounted ExpenseFormView when hasUnresolvedConflict transitions true -> false', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Conflict Auto-Reseed Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members.find((m) => m.nickname === 'Jano')!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Original rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });
    const rev2: Expense = {
      ...rev1,
      description: 'Resolved server rev 2',
      originalAmountMinor: 7500,
      baseAmountMinor: 7500,
      splitsBaseMinorUnits: { [janoId]: 7500 },
      revision: 2,
      updatedAtIso: '2026-12-10T11:15:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_remote_2',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: rev2,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev2.updatedAtIso,
    });

    // Queue stale rev-1 edit and drain it so it enters `'conflict'` state
    await enqueueOutboxMutation({
      opId: 'op_stale_conflict',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: { ...rev1, description: 'Stale local draft', revision: 2 },
    });
    await drainTripOutbox(created.trip.id, repo);

    function Harness() {
      const { activeWorkspace, selectTrip, resolveConflict } = useSync();
      const [selected, setSelected] = useState(false);

      useEffect(() => {
        if (!selected) {
          setSelected(true);
          void selectTrip(created.trip.id);
        }
      }, [selectTrip, selected]);

      if (!activeWorkspace) return null;
      return createElement(
        'div',
        null,
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'resolve-keep-server-btn',
            onClick: () => void resolveConflict('op_stale_conflict', 'keep-server'),
          },
          'Resolve',
        ),
        createElement(ExpenseFormView, {
          editingExpense: { ...rev1, description: 'Stale local draft', revision: 2 },
          onSaved: () => undefined,
          onCancel: () => undefined,
        }),
      );
    }

    render(
      createElement(ThemeProvider, {
        initialTheme: 'light',
        children: createElement(I18nProvider, {
          initialLocale: 'en',
          children: createElement(SyncProvider, {
            repository: repo,
            children: createElement(Harness),
          }),
        }),
      }),
    );

    // Initially mounted with unresolved conflict -> read-only conflict banner visible
    expect(await screen.findByTestId('expense-conflict-banner')).toBeInTheDocument();
    const descInput = screen.getByTestId('expense-description-input') as HTMLInputElement;
    expect(descInput.disabled).toBe(true);
    expect(descInput.value).toBe('Stale local draft');

    // Resolve conflict while ExpenseFormView remains mounted -> auto-reseeds from server rev 2!
    fireEvent.click(screen.getByTestId('resolve-keep-server-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('expense-conflict-banner')).not.toBeInTheDocument();
      expect(descInput.disabled).toBe(false);
      expect(descInput.value).toBe('Resolved server rev 2');
    });
  });

  it('freezes serverExpense (not overlay) on offline re-open and re-anchors cleanly after own online drain without false conflict', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Offline Reopen Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members.find((m) => m.nickname === 'Jano')!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Ski bus rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByText('Offline Reopen Trip'));
    expect(await screen.findByText('Ski bus rev 1')).toBeInTheDocument();

    // Go offline, edit expense (queues rev 1 -> proposed rev 2)
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    fireEvent(window, new Event('offline'));

    fireEvent.click(screen.getByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const desc1 = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;
    fireEvent.change(desc1, { target: { value: 'Ski bus offline edit 1' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));
    expect(await screen.findByText('Ski bus offline edit 1')).toBeInTheDocument();

    // Re-open edit form while STILL offline (editingExpense is overlay rev 2, serverExpense is rev 1)
    fireEvent.click(screen.getByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const desc2 = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;
    expect(desc2.value).toBe('Ski bus offline edit 1');

    // Go back online and drain the queued edit -> commits rev 2 as OWN commit!
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    await act(async () => {
      fireEvent(window, new Event('online'));
    });
    await waitFor(async () => {
      const wsDrained = await repo.getTripWorkspace(created.trip.id);
      expect(wsDrained.expenses.find((e) => e.id === rev1.id)?.revision).toBe(2);
    });
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });

    // Must NOT show a false remote-update banner for our own drained commit
    expect(screen.queryByTestId('expense-remote-updated-banner')).not.toBeInTheDocument();

    // Save a second edit from the still-open form -> re-anchors strictly to own rev 2 and commits rev 3!
    fireEvent.change(desc2, { target: { value: 'Ski bus follow-up edit' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    await waitFor(async () => {
      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      const finalExp = wsFinal.expenses.find((e) => e.id === rev1.id)!;
      expect(finalExp.revision).toBe(3);
      expect(finalExp.description).toBe('Ski bus follow-up edit');
    });
    expect(screen.queryByTestId('open-conflict-review')).not.toBeInTheDocument();
  });

  it('treats independent sibling-tab commits as remote edits (shows banner and triggers ConflictReviewModal instead of silent overwrite)', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Independent Sibling Tab Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: [],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Tab A rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByText('Independent Sibling Tab Trip'));
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;

    // Sibling tab independently edits rev 1 -> rev 2 with its own opId (never enqueued by Tab A)
    const rev2Sibling: Expense = {
      ...rev1,
      description: 'Sibling independent edit rev 2',
      revision: 2,
      updatedAtIso: '2026-12-10T13:00:00.000Z',
    };
    const siblingOutcome = await repo.commitOutboxMutationTransaction({
      opId: 'op_sibling_independent',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: rev2Sibling,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev2Sibling.updatedAtIso,
    });
    expect(siblingOutcome.status).toBe('committed');
    const committedSibling =
      siblingOutcome.status === 'committed' ? siblingOutcome.expense : rev2Sibling;
    const siblingChannel = new FakeBroadcastChannel(getOwnCommitsChannelName());
    await act(async () => {
      siblingChannel.postMessage({
        type: 'own-commit',
        senderTabId: 'sibling_tab_id',
        record: {
          tripId: created.trip.id,
          expenseId: rev1.id,
          revision: committedSibling.revision,
          updatedAtIso: committedSibling.updatedAtIso,
          expense: committedSibling,
          opId: 'op_sibling_independent',
          recordedAtMs: Date.now(),
        },
      });
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    siblingChannel.close();

    // Banner IS shown because rev 2 came from an independent edit in another tab
    expect(await screen.findByTestId('expense-remote-updated-banner')).toBeInTheDocument();

    // Saving Tab A's stale draft triggers ConflictReviewModal instead of silently overwriting Tab B
    fireEvent.change(descInput, { target: { value: 'Tab A stale overwrite attempt' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));
    expect(await screen.findByTestId('open-conflict-review')).toBeInTheDocument();
    const wsAfter = await repo.getTripWorkspace(created.trip.id);
    const serverAfter = wsAfter.expenses.find((e) => e.id === rev1.id)!;
    expect(serverAfter.revision).toBe(2);
    expect(serverAfter.description).toBe('Sibling independent edit rev 2');
  });

  it('recognizes sibling-tab own-commit BroadcastChannel messages when the sibling drained an opId locally enqueued by this tab', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Sibling Drain Own Op Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: [],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Tab A rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_drain',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByText('Sibling Drain Own Op Trip'));

    // Go offline and edit in Tab A -> enqueues a local-tab opId
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInputOffline = (await screen.findByTestId(
      'expense-description-input',
    )) as HTMLInputElement;
    fireEvent.change(descInputOffline, { target: { value: 'Tab A offline queued rev 2' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    // Wait for outbox mutation to be queued and capture its locally enqueued opId
    let localQueuedOpId = '';
    await waitFor(async () => {
      const queuedList = await getOutboxMutationsForTrip(created.trip.id);
      expect(queuedList.length).toBe(1);
      localQueuedOpId = queuedList[0]!.opId;
    });

    // Re-open the editor on the queued expense while still offline
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInputReopen = (await screen.findByTestId(
      'expense-description-input',
    )) as HTMLInputElement;

    // Sibling tab drains Tab A's exact queued mutation and broadcasts its opId on BroadcastChannel
    const queuedMutations = await getOutboxMutationsForTrip(created.trip.id);
    const localMutation = queuedMutations[0]!;
    const siblingDrainOutcome = await repo.commitOutboxMutationTransaction(localMutation);
    expect(siblingDrainOutcome.status).toBe('committed');
    const committedBySibling =
      siblingDrainOutcome.status === 'committed'
        ? siblingDrainOutcome.expense
        : localMutation.proposedExpense;
    await removeOutboxMutation(localQueuedOpId);

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    const siblingChannel = new FakeBroadcastChannel(getOwnCommitsChannelName());
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      siblingChannel.postMessage({
        type: 'own-commit',
        senderTabId: 'sibling_drainer_tab',
        record: {
          tripId: created.trip.id,
          expenseId: rev1.id,
          revision: committedBySibling.revision,
          updatedAtIso: committedBySibling.updatedAtIso,
          expense: committedBySibling,
          opId: localQueuedOpId,
          recordedAtMs: Date.now(),
        },
      });
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    siblingChannel.close();

    // Banner suppressed because the sibling drained Tab A's own locally enqueued opId
    expect(screen.queryByTestId('expense-remote-updated-banner')).not.toBeInTheDocument();

    // Saving Tab A's follow-up edit safely re-anchors to rev 2 -> commits cleanly as rev 3
    fireEvent.change(descInputReopen, { target: { value: 'Tab A follow-up rev 3' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));
    await waitFor(async () => {
      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      const finalExp = wsFinal.expenses.find((e) => e.id === rev1.id)!;
      expect(finalExp.revision).toBe(3);
      expect(finalExp.description).toBe('Tab A follow-up rev 3');
    });
  });

  it('allows immediate undo after soft-delete even when post-delete refresh fails transiently, while still catching remote edits', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Delete Undo Refresh Glitch Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: [],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Snack',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    let ctxApi: ReturnType<typeof useSync> | null = null;
    function Probe() {
      const sync = useSync();
      ctxApi = sync;
      useEffect(() => {
        void sync.selectTrip(created.trip.id);
      }, [sync.selectTrip]);
      return null;
    }

    render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(SyncProvider, {
          repository: repo,
          children: createElement(Probe),
        }),
      }),
    );

    await waitFor(() => {
      expect(ctxApi?.activeWorkspace?.expenses.some((e) => e.id === rev1.id)).toBe(true);
    });

    // Fail the workspace refresh immediately after soft-delete commits rev 2 on server
    const origGetWorkspace = repo.getTripWorkspace.bind(repo);
    let failNextWorkspaceRead = true;
    vi.spyOn(repo, 'getTripWorkspace').mockImplementation(async (tripId: string) => {
      if (failNextWorkspaceRead) {
        failNextWorkspaceRead = false;
        throw new SyncEngineError('NETWORK_ERROR', 'Transient post-delete refresh glitch');
      }
      return origGetWorkspace(tripId);
    });

    await act(async () => {
      await ctxApi!.softDeleteExpense(rev1);
    });

    // Committed soft-delete rev 2 is spliced locally even when post-delete refresh threw transiently,
    // and immediate undo succeeds cleanly as rev 3!
    expect(ctxApi!.activeWorkspace?.expenses.find((e) => e.id === rev1.id)?.revision).toBe(2);
    expect(ctxApi!.activeWorkspace?.expenses.find((e) => e.id === rev1.id)?.isDeleted).toBe(true);
    await act(async () => {
      await ctxApi!.restoreExpense(rev1);
    });

    const wsAfterUndo = await origGetWorkspace(created.trip.id);
    const restored = wsAfterUndo.expenses.find((e) => e.id === rev1.id)!;
    expect(restored.revision).toBe(3);
    expect(restored.isDeleted).toBe(false);

    // If a remote user advances rev 3 -> rev 4 after our own commit, stale rev 3 edit STILL conflicts!
    const rev4Remote: Expense = {
      ...restored,
      description: 'Remote rev 4',
      revision: 4,
      updatedAtIso: '2026-12-10T14:00:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_remote_after_undo',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 3,
      baseSnapshot: restored,
      proposedExpense: rev4Remote,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev4Remote.updatedAtIso,
    });
    await act(async () => {
      await ctxApi!.submitExpenseMutation({
        tripId: created.trip.id,
        expenseId: rev1.id,
        opType: 'update',
        baseRevision: 3,
        baseSnapshot: restored,
        proposedExpense: { ...restored, description: 'Stale rev 3 edit', revision: 4 },
      });
    });
    const outboxAfterRemote = await getOutboxMutationsForTrip(created.trip.id);
    expect(outboxAfterRemote.some((m) => m.status === 'conflict')).toBe(true);
  });

  it('re-drains newly enqueued opId when deduped onto an in-flight drain and handles syncing race with retry + localized OUTBOX_SYNCING error', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Dedup & Syncing Race Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: [],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const exp1 = makeExpense({
      id: 'exp_dedup_1',
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'First',
    });
    const exp2 = makeExpense({
      id: 'exp_dedup_2',
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Second',
    });

    const origCommit = repo.commitOutboxMutationTransaction.bind(repo);
    let releaseFirst: (() => void) | null = null;
    vi.spyOn(repo, 'commitOutboxMutationTransaction').mockImplementation(async (mutation) => {
      if (mutation.opId === 'op_first') {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return origCommit(mutation);
    });

    await enqueueOutboxMutation({
      opId: 'op_first',
      tripId: created.trip.id,
      expenseId: exp1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp1,
    });

    // Start drain #1 (pauses inside commit for op_first)
    const drain1 = drainTripOutbox(created.trip.id, repo);
    await waitFor(() => {
      expect(releaseFirst).not.toBeNull();
    });

    // Enqueue op_second while drain #1 is mid-flight, then request drain with expectedOpId
    await enqueueOutboxMutation({
      opId: 'op_second',
      tripId: created.trip.id,
      expenseId: exp2.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp2,
    });
    const drain2 = drainTripOutbox(created.trip.id, repo, { expectedOpId: 'op_second' });

    releaseFirst!();
    await Promise.all([drain1, drain2]);

    const remaining = await getOutboxMutationsForTrip(created.trip.id);
    expect(remaining).toHaveLength(0);
    const wsAfter = await repo.getTripWorkspace(created.trip.id);
    expect(wsAfter.expenses.map((e) => e.id).sort()).toEqual(['exp_dedup_1', 'exp_dedup_2']);

    // Verify syncing race retry -> localized OUTBOX_SYNCING error when sibling holds fresh `'syncing'`
    vi.restoreAllMocks();
    await enqueueOutboxMutation({
      opId: 'op_stuck_syncing',
      tripId: created.trip.id,
      expenseId: exp1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: exp1,
      proposedExpense: { ...exp1, description: 'In flight', revision: 2 },
    });
    await markOutboxSyncing('op_stuck_syncing');

    let ctxApi: ReturnType<typeof useSync> | null = null;
    function SyncProbe() {
      const sync = useSync();
      ctxApi = sync;
      useEffect(() => {
        void sync.selectTrip(created.trip.id);
      }, [sync.selectTrip]);
      return null;
    }

    render(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(SyncProvider, {
          repository: repo,
          children: createElement(SyncProbe),
        }),
      }),
    );

    await waitFor(() => {
      expect(ctxApi?.activeWorkspace?.trip.id).toBe(created.trip.id);
    });

    let caught: unknown = null;
    await act(async () => {
      try {
        await ctxApi!.submitExpenseMutation({
          tripId: created.trip.id,
          expenseId: exp1.id,
          opType: 'update',
          baseRevision: 1,
          baseSnapshot: exp1,
          proposedExpense: { ...exp1, description: 'Concurrent tap', revision: 2 },
        });
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).toBeInstanceOf(SyncEngineError);
    expect((caught as SyncEngineError).code).toBe('OUTBOX_SYNCING');
    expect(formatLocalizedError(caught, 'sk', 'FALLBACK')).toContain('synchronizuje');
    expect(formatLocalizedError(caught, 'cs', 'FALLBACK')).toContain('synchronizuje');
    expect(formatLocalizedError(caught, 'en', 'FALLBACK')).toContain('currently syncing');
  });

  it('reseeds mounted ExpenseFormView with the rebased Keep-Mine proposal (not stale server values) when conflict resolves offline', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Offline Conflict Reseed Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Original rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_reseed',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByText('Offline Conflict Reseed Trip'));

    // 1. Go offline and queue an edit so ExpenseFormView can be re-opened while queued
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInputOffline = (await screen.findByTestId(
      'expense-description-input',
    )) as HTMLInputElement;
    fireEvent.change(descInputOffline, { target: { value: 'My kept offline proposal' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    await waitFor(async () => {
      const queued = await getOutboxMutationsForTrip(created.trip.id);
      expect(queued.length).toBe(1);
    });

    // 2. Re-open ExpenseFormView while queued, then remote rev 2 arrives and sync turns it into a conflict behind the open form
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    expect(await screen.findByTestId('expense-description-input')).toBeInTheDocument();

    const rev2Remote: Expense = {
      ...rev1,
      description: 'Rejected remote rev 2',
      revision: 2,
      updatedAtIso: '2026-12-10T14:00:00.000Z',
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_remote_rev2',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: rev2Remote,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev2Remote.updatedAtIso,
    });

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByTestId('expense-conflict-banner')).toBeInTheDocument();

    // 3. Go offline again before resolving via Keep Mine -> outbox flips conflict -> queued without server commit
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });

    fireEvent.click(screen.getByTestId('expense-open-conflict-modal-btn'));
    fireEvent.click(await screen.findByTestId('conflict-keep-mine'));

    // Mounted ExpenseFormView must keep 'My kept offline proposal' (NOT overwrite with 'Rejected remote rev 2')
    await waitFor(() => {
      expect(screen.queryByTestId('conflict-keep-mine')).not.toBeInTheDocument();
      const inputAfter = screen.getByTestId('expense-description-input') as HTMLInputElement;
      expect(inputAfter.value).toBe('My kept offline proposal');
    });

    // Coming back online and draining commits rev 3 cleanly without a false conflict
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(async () => {
      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      const finalExp = wsFinal.expenses.find((e) => e.id === rev1.id)!;
      expect(finalExp.revision).toBe(3);
      expect(finalExp.description).toBe('My kept offline proposal');
    });
  });

  it('does not record sibling-originated outbox opIds as own commits when THIS tab drains them, and persists local opIds across reload in sessionStorage', async () => {
    // 1. Verify sessionStorage persistence survives in-memory reload reset within the same tab
    registerLocalTabEnqueuedOpId('op_survives_reload');
    resetOwnCommitTrackingForTests({ keepSessionStorage: true });
    expect(hasLocalTabEnqueuedOpId('op_survives_reload')).toBe(true);
    resetOwnCommitTrackingForTests();
    expect(hasLocalTabEnqueuedOpId('op_survives_reload')).toBe(false);

    // 2. Reverse-direction R2-1: Tab B has rev 1 open; Tab A queued an offline op in IndexedDB;
    //    Tab B drains Tab A's op on reconnect -> Tab B must still show remote-update banner & ConflictReviewModal!
    const repo = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await repo.createTrip({
      name: 'Reverse Sibling Drain Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: [],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const janoId = ws0.members[0]!.id;

    const rev1 = makeExpense({
      tripId: created.trip.id,
      payerMemberId: janoId,
      description: 'Shared rev 1',
      revision: 1,
    });
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed_rev_drain',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: rev1.createdAtIso,
    });

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByText('Reverse Sibling Drain Trip'));
    fireEvent.click(await screen.findByTestId(`toggle-expense-row-${rev1.id}`));
    fireEvent.click(await screen.findByTestId(`edit-expense-${rev1.id}`));
    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;

    // Sibling Tab A enqueues an offline edit directly into shared IndexedDB (NOT registered in Tab B's localTabEnqueuedOpIds)
    const siblingRev2: Expense = {
      ...rev1,
      description: 'Tab A offline edit rev 2',
      revision: 2,
      updatedAtIso: '2026-12-10T15:00:00.000Z',
    };
    await enqueueOutboxMutation({
      opId: 'op_enqueued_by_tab_a',
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: siblingRev2,
    });

    // Tab B drains Tab A's op on online reconnect -> broadcasts to Tab A, does NOT store locally in Tab B!
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    expect(await screen.findByTestId('expense-remote-updated-banner')).toBeInTheDocument();

    // Saving Tab B's stale rev 1 draft triggers ConflictReviewModal instead of silently overwriting Tab A
    fireEvent.change(descInput, { target: { value: 'Tab B stale overwrite attempt' } });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));
    expect(await screen.findByTestId('open-conflict-review')).toBeInTheDocument();
    const wsAfter = await repo.getTripWorkspace(created.trip.id);
    const serverAfter = wsAfter.expenses.find((e) => e.id === rev1.id)!;
    expect(serverAfter.revision).toBe(2);
    expect(serverAfter.description).toBe('Tab A offline edit rev 2');
  });

  it('R3-2: degrades gracefully when the window.sessionStorage getter itself throws SecurityError', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });
    try {
      expect(() => resetOwnCommitTrackingForTests()).not.toThrow();
      expect(() => registerLocalTabEnqueuedOpId('op_blocked_storage')).not.toThrow();
      expect(hasLocalTabEnqueuedOpId('op_blocked_storage')).toBe(true);
      expect(() => clearOwnCommittedRecords()).not.toThrow();
      expect(hasLocalTabEnqueuedOpId('op_blocked_storage')).toBe(false);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'sessionStorage', originalDescriptor);
      } else {
        delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
      }
    }
  });
});
