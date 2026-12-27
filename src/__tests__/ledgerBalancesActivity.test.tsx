import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { BalancesView } from '../components/BalancesView';
import { buildCsvDownloadFilename } from '../components/ExpensesView';
import { scrubAccidentalPii } from '../domain/export';
import type { Expense, Locale, SettlementTransfer, TripMember } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import {
  applyOutboxOverlay,
  enqueueOutboxMutation,
  getOutboxMutationsForTrip,
  wipeAllLocalData,
} from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  drainTripOutbox,
  setBrowserTripHash,
  SyncProvider,
  type TripRepository,
} from '../sync';
import { ThemeProvider } from '../theme/ThemeContext';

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

function buildExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_default';
  const baseAmountMinor = rest.baseAmountMinor ?? 6000;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Skipass Jasná',
    payerMemberId,
    originalAmountMinor: baseAmountMinor,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor,
    splitMode: 'equal',
    splitInputs: { [payerMemberId]: 1 },
    splitsBaseMinorUnits: { [payerMemberId]: baseAmountMinor },
    expenseDate: '2026-11-29',
    revision: 1,
    createdAtIso: '2026-11-29T10:00:00.000Z',
    updatedAtIso: '2026-11-29T10:00:00.000Z',
    createdByMemberId: payerMemberId,
    createdByUid: 'uid_adam',
    updatedByMemberId: payerMemberId,
    updatedByUid: 'uid_adam',
    isDeleted: false,
    ...rest,
  };
}

describe('Phase 3 — ExpensesView, BalancesView (PR #2 + Settle Up), ActivityLogPanel & Permalinks', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('1. formats Všetci, Subgroup Auto 1, Len ja (Solo), and Vyrovnanie in mobile cards & wide desktop table', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await repo.createTrip({
      name: 'Jasná Ledger Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Michal', 'Tomáš'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adam = ws.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws.members.find((m) => m.nickname === 'Martin')!;
    const michal = ws.members.find((m) => m.nickname === 'Michal')!;
    const tomas = ws.members.find((m) => m.nickname === 'Tomáš')!;

    await repo.saveSubgroup(created.trip.id, {
      name: 'Auto 1',
      memberIds: [adam.id, martin.id, michal.id],
    });

    // 1) Everyone (4)
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_all',
        tripId: created.trip.id,
        payerMemberId: martin.id,
        description: 'Skipass 4 dni',
        baseAmountMinor: 24000,
        originalAmountMinor: 24000,
        expenseDate: '2026-11-29',
        splitInputs: { [adam.id]: 1, [martin.id]: 1, [michal.id]: 1, [tomas.id]: 1 },
        splitsBaseMinorUnits: {
          [adam.id]: 6000,
          [martin.id]: 6000,
          [michal.id]: 6000,
          [tomas.id]: 6000,
        },
      }),
    );

    // 2) Subgroup Auto 1 (3)
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_auto1',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Diaľničná známka',
        baseAmountMinor: 3000,
        originalAmountMinor: 3000,
        expenseDate: '2026-11-28',
        splitInputs: { [adam.id]: 1, [martin.id]: 1, [michal.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 1000, [martin.id]: 1000, [michal.id]: 1000 },
      }),
    );

    // 3) Solo Len ja
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_solo',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Ranné espresso',
        baseAmountMinor: 350,
        originalAmountMinor: 350,
        expenseDate: '2026-11-27',
        splitInputs: { [adam.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 350 },
      }),
    );

    // 4) Settlement transfer
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_settle',
        tripId: created.trip.id,
        type: 'settlement',
        payerMemberId: tomas.id,
        description: 'Vyrovnanie Tomáš',
        baseAmountMinor: 6000,
        originalAmountMinor: 6000,
        expenseDate: '2026-11-30',
        splitMode: 'exact',
        splitInputs: { [martin.id]: 6000 },
        splitsBaseMinorUnits: { [martin.id]: 6000 },
      }),
    );

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    const { unmount } = renderApp(repo, 'sk');

    const cardAll = await screen.findByTestId('expense-item-exp_all');
    expect(cardAll).toHaveTextContent('váš podiel');
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_all'));
    expect(cardAll).toHaveTextContent('Zahrnutí: Všetci (4): Adam, Martin, Michal, Tomáš');

    const cardAuto1 = screen.getByTestId('expense-item-exp_auto1');
    expect(cardAuto1).toHaveTextContent('vrátia vám');
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_auto1'));
    expect(cardAuto1).toHaveTextContent('Zahrnutí: Auto 1 (3): Adam, Martin, Michal');

    const cardSolo = screen.getByTestId('expense-item-exp_solo');
    expect(cardSolo).toHaveTextContent('Len ja');
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_solo'));
    expect(cardSolo).toHaveTextContent('Len ja (Adam)');

    const cardSettle = screen.getByTestId('expense-item-exp_settle');
    expect(cardSettle).toHaveTextContent('Vyrovnanie: Tomáš → Martin');

    // Synced online items must show ZERO offline badge and ZERO "Pending" jargon anywhere
    expect(screen.queryByTestId('expense-offline-badge-exp_all')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bPending\b/i);

    // Collapsed Search & Member Filter toolbar
    fireEvent.click(screen.getByTestId('toggle-expenses-filter-btn'));
    fireEvent.change(screen.getByTestId('expenses-search-input'), {
      target: { value: 'espresso' },
    });
    expect(screen.getByTestId('expense-item-exp_solo')).toBeInTheDocument();
    expect(screen.queryByTestId('expense-item-exp_all')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('expenses-search-input'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('expenses-member-filter'), {
      target: { value: tomas.id },
    });
    expect(screen.getByTestId('expense-item-exp_all')).toBeInTheDocument();
    expect(screen.getByTestId('expense-item-exp_settle')).toBeInTheDocument();
    expect(screen.queryByTestId('expense-item-exp_auto1')).not.toBeInTheDocument();

    unmount();

    // Verify >= 960px Wide Desktop mounts the unified Splitwise-style compact feed (single testId match!)
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('960px'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'en');

    const compactFeed = await screen.findByTestId('expenses-view');
    expect(compactFeed).toBeInTheDocument();
    expect(screen.getByTestId('expense-date-group-2026-11-29')).toBeInTheDocument();
    expect(screen.getAllByTestId('expense-item-exp_all')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_all'));
    expect(within(compactFeed).getByTestId('expense-item-exp_all')).toHaveTextContent(
      'Included: Everyone (4): Adam, Martin, Michal, Tomáš',
    );
  });

  it('2. shows plain-language offline sync badge (zero "Pending"), cancels offline create+delete, and exports formula-safe CSV/TSV', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await repo.createTrip({
      name: 'Export & Offline Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adam = ws.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws.members.find((m) => m.nickname === 'Martin')!;

    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_synced',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: '=IMPORTDATA("https://evil.example")',
        baseAmountMinor: 2000,
        originalAmountMinor: 2000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 1000, [martin.id]: 1000 },
      }),
    );

    // Simulate offline device state and enqueue an unsynced expense
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: 'exp_offline_draft',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: buildExpense({
        id: 'exp_offline_draft',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Offline Večera',
        baseAmountMinor: 4000,
        originalAmountMinor: 4000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 2000, [martin.id]: 2000 },
      }),
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    const createObjUrlSpy = vi.fn().mockReturnValue('blob:rozdelmudro-csv');
    const revokeObjUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjUrlSpy });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    const offlineBadge = await screen.findByTestId('expense-offline-badge-exp_offline_draft');
    expect(offlineBadge).toHaveTextContent('Offline');
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_offline_draft'));
    expect(screen.getByTestId('expense-details-exp_offline_draft')).toHaveTextContent(
      'Uložené v zariadení — odošle sa po pripojení',
    );
    expect(screen.queryByTestId('expense-offline-badge-exp_synced')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bPending\b/i);

    // Open collapsed Export & History toolbar -> Export TSV neutralizes formula prefix with leading single quote
    fireEvent.click(screen.getByTestId('toggle-expenses-more-btn'));
    fireEvent.click(screen.getByTestId('export-tsv-btn'));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const exportedTsv = String(writeTextMock.mock.calls[0]?.[0] ?? '');
    expect(exportedTsv).toContain("'=IMPORTDATA");
    expect(await screen.findByTestId('expenses-action-notice')).toHaveTextContent(
      'Skopírované pre Google Sheets (TSV)',
    );

    // Export CSV -> generates UTF-8 BOM Blob download and defers URL.revokeObjectURL by 10s
    expect(buildCsvDownloadFilename('Skitrip Jasná 2027')).toBe('skitrip-jasna-2027-expenses.csv');
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId('export-csv-btn'));
      expect(createObjUrlSpy).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjUrlSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(10_000);
      expect(revokeObjUrlSpy).toHaveBeenCalledWith('blob:rozdelmudro-csv');
    } finally {
      vi.useRealTimers();
    }

    // Soft-deleting the never-synced offline draft cancels it cleanly from Outbox & ledger
    fireEvent.click(screen.getByTestId('delete-expense-exp_offline_draft'));
    await waitFor(() => {
      expect(screen.queryByTestId('expense-item-exp_offline_draft')).not.toBeInTheDocument();
    });
  });

  it('3. handles shareable #/t/<tripId>/e/<expenseId> permalinks (zero ?k=), soft-delete, deleted restore banner, and PIN-lock protection', async () => {
    const adminRepo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await adminRepo.createTrip({
      name: 'PIN & Permalink Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Michal'],
    });
    const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws0.members.find((m) => m.nickname === 'Martin')!;
    const michal = ws0.members.find((m) => m.nickname === 'Michal')!;

    // Martin joins and locks his profile with a 4-digit PIN
    const martinRepo = createLocalRepository({ uidOverride: 'uid_martin' });
    await martinRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martin.id,
    });
    await martinRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: martin.id,
      mode: 'set',
      pin: '1357',
    });

    // Michal joins as regular unlocked member
    const michalRepo = createLocalRepository({ uidOverride: 'uid_michal' });
    await michalRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: michal.id,
    });

    // Seed one expense created by locked Martin, and one created by unlocked Michal
    await adminRepo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_martin_locked',
        tripId: created.trip.id,
        payerMemberId: martin.id,
        createdByMemberId: martin.id,
        createdByUid: 'uid_martin',
        updatedByMemberId: martin.id,
        updatedByUid: 'uid_martin',
        description: 'Martinov Skipass',
        baseAmountMinor: 9000,
        originalAmountMinor: 9000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1, [michal.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 3000, [martin.id]: 3000, [michal.id]: 3000 },
      }),
    );

    await adminRepo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_michal_open',
        tripId: created.trip.id,
        payerMemberId: michal.id,
        createdByMemberId: michal.id,
        createdByUid: 'uid_michal',
        updatedByMemberId: michal.id,
        updatedByUid: 'uid_michal',
        description: 'Michalova Koliba',
        baseAmountMinor: 4500,
        originalAmountMinor: 4500,
        splitInputs: { [adam.id]: 1, [martin.id]: 1, [michal.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 1500, [martin.id]: 1500, [michal.id]: 1500 },
      }),
    );

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    // Render as Michal (non-admin): Martin's locked expense has disabled Edit & Delete!
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(michalRepo, 'sk');

    // Expand Martin's locked expense -> disabled Edit & Delete!
    fireEvent.click(await screen.findByTestId('toggle-expense-row-exp_martin_locked'));
    const lockedEditBtn = await screen.findByTestId('edit-expense-exp_martin_locked');
    const lockedDeleteBtn = screen.getByTestId('delete-expense-exp_martin_locked');
    expect(lockedEditBtn).toBeDisabled();
    expect(lockedDeleteBtn).toBeDisabled();

    // Expand Michal's own expense -> Share Link copies clean permalink WITHOUT ?k= and without hijacking URL/focus
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_michal_open'));
    fireEvent.click(screen.getByTestId('share-expense-exp_michal_open'));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const sharedUrl = String(writeTextMock.mock.calls[0]?.[0] ?? '');
    expect(sharedUrl).toContain(`#/t/${created.trip.id}/e/exp_michal_open`);
    expect(sharedUrl).not.toContain('?k=');
    expect(window.location.hash).toBe(`#/t/${created.trip.id}`);
    expect(screen.queryByTestId('focused-expense-banner')).not.toBeInTheDocument();

    // Navigating directly to the copied permalink focuses the expense cleanly
    window.location.hash = `#/t/${created.trip.id}/e/exp_michal_open`;
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByTestId('focused-expense-banner')).toHaveTextContent(
      'Michalova Koliba',
    );

    // Soft-delete Michal's focused expense -> immediately transitions to deleted-expense-banner with Restore CTA!
    fireEvent.click(screen.getByTestId('delete-expense-exp_michal_open'));
    const deletedBanner = await screen.findByTestId('deleted-expense-banner');
    expect(deletedBanner).toHaveTextContent('Tento výdavok bol vymazaný');
    expect(deletedBanner).toHaveTextContent('Michalova Koliba');
    expect(screen.queryByTestId('expense-item-exp_michal_open')).not.toBeInTheDocument();

    // Click Restore Expense -> brings expense back to active list and commits revision 3
    fireEvent.click(screen.getByTestId('restore-deleted-expense-btn'));
    expect(await screen.findByTestId('expense-item-exp_michal_open')).toBeInTheDocument();
    expect(screen.queryByTestId('deleted-expense-banner')).not.toBeInTheDocument();

    await waitFor(async () => {
      const wsAfterRestore = await michalRepo.getTripWorkspace(created.trip.id);
      const restoredExp = wsAfterRestore.expenses.find((e) => e.id === 'exp_michal_open');
      expect(restoredExp?.isDeleted).toBe(false);
      expect(restoredExp?.revision).toBe(3);
    });
  });

  it('4. computes BalancesView (Balance, Spent Shared+Solo, Paid excluding settlements per PR #2) and 1-tap Settle Up', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await repo.createTrip({
      name: 'PR2 Balances Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adam = ws.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws.members.find((m) => m.nickname === 'Martin')!;

    // Adam pays €60 shared 50/50 (+30 Adam, -30 Martin)
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_shared_60',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Ubytovanie',
        baseAmountMinor: 6000,
        originalAmountMinor: 6000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 3000, [martin.id]: 3000 },
      }),
    );

    // Adam pays €12 Solo (Len ja) -> 0 net balance impact, +12 Spent & +12 Paid for Adam
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_solo_12',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Suvenír Len ja',
        baseAmountMinor: 1200,
        originalAmountMinor: 1200,
        splitInputs: { [adam.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 1200 },
      }),
    );

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    await screen.findByTestId('expense-item-exp_shared_60');
    fireEvent.click(screen.getAllByRole('button', { name: 'Vyrovnanie' })[0]!);

    const kpiBalance = await screen.findByTestId('kpi-my-balance');
    const kpiSpent = screen.getByTestId('kpi-my-spent');
    const kpiPaid = screen.getByTestId('kpi-my-paid');

    expect(kpiBalance).toHaveTextContent('+30,00');
    expect(kpiSpent).toHaveTextContent('42,00');
    expect(kpiSpent).toHaveTextContent('30,00');
    expect(kpiSpent).toHaveTextContent('12,00');
    expect(kpiPaid).toHaveTextContent('72,00');

    // Receiver (Adam) does NOT see Pay button on incoming transfer; sees Remind / Share instead!
    expect(
      screen.queryByTestId(`pay-transfer-${martin.id}-${adam.id}`),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId(`remind-transfer-${martin.id}-${adam.id}`)).toBeInTheDocument();

    // Click 1-tap Settle Up ("Označiť uhradené") -> row stays in place as settled with inline Undo ("Späť"), while balances drop to 0,00 and Spent (42,00) & Paid (72,00) stay UNCHANGED!
    // All-Settled card stays gated until the 3s in-place Undo row dismisses (zero flash while Undo is active).
    fireEvent.click(screen.getByTestId(`settle-transfer-${martin.id}-${adam.id}`));

    const settledInPlaceRow = await screen.findByTestId(`settled-row-${martin.id}-${adam.id}`);
    expect(settledInPlaceRow).toHaveTextContent('Uhradené');
    expect(screen.queryByTestId('balances-all-settled')).not.toBeInTheDocument();
    expect(screen.queryByTestId('balances-notice')).not.toBeInTheDocument();

    const inlineUndoBtn = screen.getByTestId(`undo-settlement-${martin.id}-${adam.id}`);
    expect(inlineUndoBtn).toHaveTextContent('Späť');
    expect(screen.getByTestId('kpi-my-balance')).toHaveTextContent('0,00');
    expect(screen.getByTestId('kpi-my-spent')).toHaveTextContent('42,00');
    expect(screen.getByTestId('kpi-my-paid')).toHaveTextContent('72,00');

    const martinRow = screen.getByTestId(`member-balance-${martin.id}`);
    expect(martinRow).toHaveTextContent('0,00');
    expect(martinRow).toHaveTextContent('30,00');

    // Click inline Undo ("Späť") right in place -> active transfer row returns immediately!
    fireEvent.click(inlineUndoBtn);
    expect(
      await screen.findByTestId(`settle-transfer-${martin.id}-${adam.id}`),
    ).toBeInTheDocument();
    expect(screen.queryByTestId(`settled-row-${martin.id}-${adam.id}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('kpi-my-balance')).toHaveTextContent('+30,00');

    // Settle again -> once the 3s inline Undo countdown finishes, the All-Settled card appears
    fireEvent.click(screen.getByTestId(`settle-transfer-${martin.id}-${adam.id}`));
    expect(await screen.findByTestId(`settled-row-${martin.id}-${adam.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId('balances-all-settled')).not.toBeInTheDocument();
    expect(
      await screen.findByTestId('balances-all-settled', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  }, 10_000);

  it('5. forwards onSelectPayTransfer prop cleanly for Phase 4 Payment Modal integration', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await repo.createTrip({
      name: 'Pay Callback Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adam = ws.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws.members.find((m) => m.nickname === 'Martin')!;

    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_pay_cb',
        tripId: created.trip.id,
        payerMemberId: martin.id,
        baseAmountMinor: 2000,
        originalAmountMinor: 2000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 1000, [martin.id]: 1000 },
      }),
    );

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    const onSelectPay = vi.fn<(t: SettlementTransfer) => void>();

    render(
      createElement(
        ThemeProvider,
        {
          initialTheme: 'light',
          children: createElement(I18nProvider, {
            initialLocale: 'sk',
            children: createElement(SyncProvider, {
              repository: repo,
              children: createElement(BalancesView, { onSelectPayTransfer: onSelectPay }),
            }),
          }),
        },
      ),
    );

    const payBtn = await screen.findByTestId(`pay-transfer-${adam.id}-${martin.id}`);
    fireEvent.click(payBtn);
    expect(onSelectPay).toHaveBeenCalledWith({
      fromMemberId: adam.id,
      toMemberId: martin.id,
      amountMinor: 1000,
    });
  });

  it('6. executes immediate Undo when revision === afterRevision and requires confirmation when newer edits exist', async () => {
    let clockMs = Date.parse('2026-11-29T14:00:00.000Z');
    const repo = createLocalRepository({
      uidOverride: 'uid_adam',
      nowMs: () => {
        clockMs += 1000;
        return clockMs;
      },
    });
    const created = await repo.createTrip({
      name: 'Activity Undo Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws0.members.find((m) => m.nickname === 'Martin')!;

    // Revision 1: create expense via Outbox + drain so ActivityLogEntry is recorded
    const rev1Draft = buildExpense({
      id: 'exp_undo_target',
      tripId: created.trip.id,
      payerMemberId: adam.id,
      description: 'Koliba v1',
      baseAmountMinor: 4000,
      originalAmountMinor: 4000,
      splitInputs: { [adam.id]: 1, [martin.id]: 1 },
      splitsBaseMinorUnits: { [adam.id]: 2000, [martin.id]: 2000 },
    });
    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: rev1Draft.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: rev1Draft,
    });
    await drainTripOutbox(created.trip.id, repo);

    // Revision 2: update to Koliba v2 (€50)
    const rev1Server = (await repo.getTripWorkspace(created.trip.id)).expenses[0]!;
    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: rev1Draft.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1Server,
      proposedExpense: {
        ...rev1Server,
        description: 'Koliba v2',
        baseAmountMinor: 5000,
        originalAmountMinor: 5000,
        splitsBaseMinorUnits: { [adam.id]: 2500, [martin.id]: 2500 },
      },
    });
    await drainTripOutbox(created.trip.id, repo);

    const wsRev2 = await repo.getTripWorkspace(created.trip.id);
    const rev2Entry = wsRev2.activity.find((a) => a.afterRevision === 2)!;
    expect(rev2Entry).toBeDefined();

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    expect(await screen.findByTestId('expense-item-exp_undo_target')).toHaveTextContent('Koliba v2');

    // Open Export & History -> Activity Log -> click Undo on latest rev 2 entry -> immediate revert to Koliba v1 (rev 3)!
    fireEvent.click(screen.getByTestId('toggle-expenses-more-btn'));
    fireEvent.click(screen.getByTestId('toggle-activity-log-btn'));
    await screen.findByTestId('activity-log-panel');

    fireEvent.click(screen.getByTestId(`undo-activity-${rev2Entry.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('expense-item-exp_undo_target')).toHaveTextContent('Koliba v1');
      expect(screen.getByTestId(`undo-activity-${rev2Entry.id}`)).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    const wsRev3 = await repo.getTripWorkspace(created.trip.id);
    expect(wsRev3.expenses[0]?.revision).toBe(3);

    // Now current revision is 3 > rev2Entry.afterRevision (2)!
    // Clicking Undo on rev2Entry again MUST trigger the Revision Guard warning banner instead of immediate overwrite!
    fireEvent.click(screen.getByTestId(`undo-activity-${rev2Entry.id}`));
    const confirmBanner = await screen.findByTestId(`undo-confirm-banner-${rev2Entry.id}`);
    expect(confirmBanner).toHaveTextContent('Od tejto zmeny pribudli novšie úpravy');

    // Cancel keeps revision at 3
    fireEvent.click(screen.getByTestId(`cancel-undo-activity-${rev2Entry.id}`));
    expect(screen.queryByTestId(`undo-confirm-banner-${rev2Entry.id}`)).not.toBeInTheDocument();
    expect((await repo.getTripWorkspace(created.trip.id)).expenses[0]?.revision).toBe(3);

    // Trigger again and confirm -> reverts cleanly to revision 4!
    fireEvent.click(screen.getByTestId(`undo-activity-${rev2Entry.id}`));
    fireEvent.click(await screen.findByTestId(`confirm-undo-activity-${rev2Entry.id}`));

    await waitFor(async () => {
      expect((await repo.getTripWorkspace(created.trip.id)).expenses[0]?.revision).toBe(4);
    });

    // Also verify deep link hashchange from Balances tab jumps straight back to Expenses view!
    fireEvent.click(screen.getAllByRole('button', { name: 'Vyrovnanie' })[0]!);
    await screen.findByTestId('balances-view');

    await act(async () => {
      window.history.replaceState(null, '', `/#/t/${created.trip.id}/e/exp_undo_target`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByTestId('focused-expense-banner')).toHaveTextContent('Koliba v1');
  });

  it('7. preserves serverExpense.createdBy* on Undo after member merge and blocks Undo when creator is archived & PIN-locked', async () => {
    const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_7' });
    const created = await adminRepo.createTrip({
      name: 'Merge Undo Safety Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['DupSource', 'LockedTarget', 'RegularMichal'],
    });
    const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
    const dupSource = ws0.members.find((m) => m.nickname === 'DupSource')!;
    const lockedTarget = ws0.members.find((m) => m.nickname === 'LockedTarget')!;
    const michal = ws0.members.find((m) => m.nickname === 'RegularMichal')!;

    // Target claims profile and enables 4-digit PIN lock
    const targetRepo = createLocalRepository({ uidOverride: 'uid_locked_target' });
    await targetRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: lockedTarget.id,
    });
    await targetRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: lockedTarget.id,
      mode: 'set',
      pin: '2468',
    });

    // RegularMichal joins
    const michalRepo = createLocalRepository({ uidOverride: 'uid_michal_7' });
    await michalRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: michal.id,
    });

    // Admin creates & updates an expense originally attributed to DupSource so rev 2 ActivityLogEntry has beforeSnapshot.createdByMemberId = dupSource.id
    const rev1 = buildExpense({
      id: 'exp_pre_merge',
      tripId: created.trip.id,
      payerMemberId: dupSource.id,
      createdByMemberId: dupSource.id,
      createdByUid: 'uid_dup',
      updatedByMemberId: dupSource.id,
      updatedByUid: 'uid_dup',
      description: 'Pred zlúčením v1',
      baseAmountMinor: 3000,
      originalAmountMinor: 3000,
      splitInputs: { [dupSource.id]: 1, [michal.id]: 1 },
      splitsBaseMinorUnits: { [dupSource.id]: 1500, [michal.id]: 1500 },
    });
    await adminRepo.seedServerExpenseForSync(rev1);

    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: rev1.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1,
      proposedExpense: {
        ...rev1,
        description: 'Pred zlúčením v2',
        baseAmountMinor: 4000,
        originalAmountMinor: 4000,
        splitsBaseMinorUnits: { [dupSource.id]: 2000, [michal.id]: 2000 },
      },
    });
    await drainTripOutbox(created.trip.id, michalRepo);

    // Admin merges DupSource -> LockedTarget! Now serverExpense.createdByMemberId === lockedTarget.id (revision 3)
    await adminRepo.mergeMembers(created.trip.id, dupSource.id, lockedTarget.id);
    const wsAfterMerge = await adminRepo.getTripWorkspace(created.trip.id);
    const mergedServerExp = wsAfterMerge.expenses.find((e) => e.id === 'exp_pre_merge')!;
    expect(mergedServerExp.createdByMemberId).toBe(lockedTarget.id);
    const staleRev2Entry = wsAfterMerge.activity.find((a) => a.afterRevision === 2)!;
    expect(staleRev2Entry.beforeSnapshot?.createdByMemberId).toBe(dupSource.id);

    // 1) Non-owner Michal renders ActivityLogPanel -> Undo on merged expense is strictly disabled because LockedTarget is PIN-locked!
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    const { unmount: unmountMichal } = renderApp(michalRepo, 'sk');
    fireEvent.click(await screen.findByTestId('toggle-expenses-more-btn'));
    fireEvent.click(await screen.findByTestId('toggle-activity-log-btn'));
    const michalUndoBtn = await screen.findByTestId(`undo-activity-${staleRev2Entry.id}`);
    expect(michalUndoBtn).toBeDisabled();
    unmountMichal();

    // 2) LockedTarget (owner) performs Undo offline -> Outbox proposedExpense MUST preserve serverExpense.createdByMemberId (lockedTarget.id), NOT stale dupSource.id!
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    const { unmount: unmountOwner } = renderApp(targetRepo, 'sk');
    fireEvent.click(await screen.findByTestId('toggle-expenses-more-btn'));
    fireEvent.click(await screen.findByTestId('toggle-activity-log-btn'));
    fireEvent.click(await screen.findByTestId(`undo-activity-${staleRev2Entry.id}`));
    fireEvent.click(await screen.findByTestId(`confirm-undo-activity-${staleRev2Entry.id}`));

    await waitFor(async () => {
      const queued = await getOutboxMutationsForTrip(created.trip.id);
      expect(queued).toHaveLength(1);
      expect(queued[0]?.proposedExpense.createdByMemberId).toBe(lockedTarget.id);
      expect(queued[0]?.proposedExpense.createdByUid).toBe(mergedServerExp.createdByUid);
      expect(queued[0]?.proposedExpense.createdAtIso).toBe(mergedServerExp.createdAtIso);
    });
    unmountOwner();
    vi.restoreAllMocks();
    await wipeAllLocalData();
    await closeLocalRepositoryDb();

    // 3) Also verify archived & PIN-locked creator stays fail-closed (Undo disabled!) via workspace.allMembers
    const archivedLockedMember: TripMember = {
      id: 'm_archived_locked',
      nickname: 'Archivovaný Peter',
      claimedByUids: ['uid_peter'],
      protectionMode: 'pin',
      accountOwnerUid: null,
      isLocked: true,
      isArchived: true,
      createdAtIso: '2026-11-29T09:00:00.000Z',
    };
    const activeViewer: TripMember = {
      id: 'm_viewer',
      nickname: 'Marek',
      claimedByUids: ['uid_viewer'],
      protectionMode: 'open',
      accountOwnerUid: null,
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-11-29T09:01:00.000Z',
    };
    const archivedExp = buildExpense({
      id: 'exp_arch_locked',
      tripId: 'trip_arch',
      payerMemberId: archivedLockedMember.id,
      createdByMemberId: archivedLockedMember.id,
      createdByUid: 'uid_peter',
    });
    const syntheticRepo: TripRepository = {
      ...createLocalRepository({ uidOverride: 'uid_viewer' }),
      getCurrentUid: () => 'uid_viewer',
      getAccountStatus: async () => ({
        uid: 'uid_viewer',
        isAnonymous: true,
        linkedProvider: null,
        displayName: 'Marek',
      }),
      listJoinedTrips: async () => [
        {
          trip: {
            id: 'trip_arch',
            name: 'Archived PIN Trip',
            baseCurrency: 'EUR',
            adminUids: ['uid_peter'],
            allowedUids: ['uid_peter', 'uid_viewer'],
            isSettled: false,
            createdAtIso: '2026-11-29T09:00:00.000Z',
            updatedAtIso: '2026-11-29T09:00:00.000Z',
          },
          members: [activeViewer],
          allMembers: [archivedLockedMember, activeViewer],
          expenses: [archivedExp],
          myMemberId: activeViewer.id,
          isAdmin: false,
        },
      ],
      getTripWorkspace: async () => ({
        trip: {
          id: 'trip_arch',
          name: 'Archived PIN Trip',
          baseCurrency: 'EUR',
          adminUids: ['uid_peter'],
          allowedUids: ['uid_peter', 'uid_viewer'],
          isSettled: false,
          createdAtIso: '2026-11-29T09:00:00.000Z',
          updatedAtIso: '2026-11-29T09:00:00.000Z',
        },
        members: [activeViewer],
        allMembers: [archivedLockedMember, activeViewer],
        subgroups: [],
        paymentProfiles: {},
        expenses: [archivedExp],
        activity: [
          {
            id: 'act_arch_1',
            tripId: 'trip_arch',
            action: 'expense_created',
            actorMemberId: archivedLockedMember.id,
            actorUid: 'uid_peter',
            targetExpenseId: archivedExp.id,
            beforeSnapshot: null,
            afterSnapshot: archivedExp,
            afterRevision: 1,
            summaryText: 'Skipass Jasná',
            createdAtIso: '2026-11-29T10:00:00.000Z',
          },
        ],
        myMemberId: activeViewer.id,
        isAdmin: false,
      }),
    };

    window.history.replaceState(null, '', '/#/t/trip_arch');
    renderApp(syntheticRepo, 'sk');

    // Archived member's real nickname renders instead of raw ID, and Edit/Delete/Undo are all disabled!
    const archCard = await screen.findByTestId('expense-item-exp_arch_locked');
    expect(archCard).toHaveTextContent('Archivovaný Peter');
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_arch_locked'));
    expect(screen.getByTestId('edit-expense-exp_arch_locked')).toBeDisabled();
    expect(screen.getByTestId('delete-expense-exp_arch_locked')).toBeDisabled();

    fireEvent.click(screen.getByTestId('toggle-expenses-more-btn'));
    fireEvent.click(screen.getByTestId('toggle-activity-log-btn'));
    expect(await screen.findByTestId('undo-activity-act_arch_1')).toBeDisabled();
  });

  it('8. disables Edit/Delete/Undo on conflicted expenses, opens ConflictReviewModal cleanly, and evicts terminal PERMISSION_DENIED in outboxDrainer', async () => {
    const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_8' });
    const regRepo = createLocalRepository({ uidOverride: 'uid_reg_8' });
    const created = await adminRepo.createTrip({
      name: 'Conflict & Eviction Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws0.members.find((m) => m.nickname === 'Martin')!;
    await regRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martin.id,
    });

    // 1) Terminal PERMISSION_DENIED eviction: Adam locks his profile; Martin has an unauthorized create framing Adam in Outbox
    await adminRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: adam.id,
      mode: 'set',
      pin: '1122',
    });

    const framedExp = buildExpense({
      id: 'exp_framed_unauthorized',
      tripId: created.trip.id,
      payerMemberId: adam.id,
      createdByMemberId: adam.id,
      createdByUid: 'uid_admin_8',
      description: 'Unauthorized Framed Expense',
    });
    // Also test update on Adam's locked server expense -> PERMISSION_DENIED evicted from Outbox!
    await adminRepo.seedServerExpenseForSync(framedExp);
    await enqueueOutboxMutation({
      opId: 'op_unauth_edit',
      tripId: created.trip.id,
      expenseId: framedExp.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: framedExp,
      proposedExpense: { ...framedExp, description: 'Tampered Offline Overlay' },
    });

    const drainRes = await drainTripOutbox(created.trip.id, regRepo);
    expect(drainRes.errors).toHaveLength(1);
    const leftInOutbox = await getOutboxMutationsForTrip(created.trip.id);
    expect(leftInOutbox).toHaveLength(0);
    const overlaid = applyOutboxOverlay([framedExp], leftInOutbox);
    expect(overlaid[0]?.description).toBe('Unauthorized Framed Expense');

    // 2) Conflicted expense UI: Martin's own expense hits a revision conflict
    const martinServerRev2 = buildExpense({
      id: 'exp_martin_conflict',
      tripId: created.trip.id,
      payerMemberId: martin.id,
      createdByMemberId: martin.id,
      createdByUid: 'uid_reg_8',
      updatedByMemberId: martin.id,
      updatedByUid: 'uid_reg_8',
      description: 'Večera Server v2',
      revision: 2,
    });
    await adminRepo.seedServerExpenseForSync(martinServerRev2);
    await enqueueOutboxMutation({
      opId: 'op_martin_conflict',
      tripId: created.trip.id,
      expenseId: martinServerRev2.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...martinServerRev2, revision: 1 },
      proposedExpense: { ...martinServerRev2, description: 'Večera Moja Offline' },
    });
    await drainTripOutbox(created.trip.id, regRepo);

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(regRepo, 'sk');

    await screen.findByTestId('expense-item-exp_martin_conflict');
    // Compact conflict badge drops prohibited aria-label on <span> and exposes neutral Option B copy via title + sr-only
    const conflictBadge = screen.getByTestId('expense-conflict-badge-exp_martin_conflict');
    expect(conflictBadge).not.toHaveAttribute('aria-label');
    expect(conflictBadge).toHaveAttribute(
      'title',
      'Výdavok bol upravený na viacerých miestach naraz',
    );
    expect(conflictBadge).toHaveTextContent(
      '≠Konflikt: Výdavok bol upravený na viacerých miestach naraz',
    );

    // Conflicted row auto-expands on load and genuinely collapses/re-expands when toggled
    const toggleBtn = screen.getByTestId('toggle-expense-row-exp_martin_conflict');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('expense-details-exp_martin_conflict')).toBeInTheDocument();
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('expense-details-exp_martin_conflict')).not.toBeInTheDocument();
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('expense-details-exp_martin_conflict')).toBeInTheDocument();

    // Edit & Delete are disabled on the conflicted expense (no raw English resolveOutboxConflict errors!)
    expect(screen.getByTestId('edit-expense-exp_martin_conflict')).toBeDisabled();
    expect(screen.getByTestId('delete-expense-exp_martin_conflict')).toBeDisabled();

    // Localized "Vyriešiť konflikt" button carries sr-only expense context and opens ConflictReviewModal directly
    const resolveBtn = screen.getByTestId('resolve-conflict-expense-exp_martin_conflict');
    expect(resolveBtn).toHaveTextContent('Vyriešiť konflikt');
    expect(resolveBtn).toHaveTextContent('(Večera Server v2)');
    fireEvent.click(resolveBtn);
    expect(await screen.findByTestId('conflict-review-modal')).toBeInTheDocument();
  });

  it('8b. re-auto-expands a previously collapsed normal row when a deep link or live conflict subsequently targets it', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_reexpand_test' });
    const created = await repo.createTrip({
      name: 'Re-expand Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws0.members.find((m) => m.nickname === 'Martin')!;

    const serverExp: Expense = {
      id: 'exp_reexpand_1',
      tripId: created.trip.id,
      type: 'expense',
      description: 'Obed chata',
      payerMemberId: adam.id,
      originalAmountMinor: 4000,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 4000,
      splitMode: 'equal',
      splitInputs: { [adam.id]: 1, [martin.id]: 1 },
      splitsBaseMinorUnits: { [adam.id]: 2000, [martin.id]: 2000 },
      expenseDate: '2026-11-29',
      revision: 1,
      createdAtIso: '2026-11-29T10:00:00.000Z',
      updatedAtIso: '2026-11-29T10:00:00.000Z',
      createdByMemberId: adam.id,
      createdByUid: 'uid_reexpand_test',
      updatedByMemberId: adam.id,
      updatedByUid: 'uid_reexpand_test',
      isDeleted: false,
    };
    await repo.seedServerExpenseForSync(serverExp);

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    const toggleBtn = await screen.findByTestId('toggle-expense-row-exp_reexpand_1');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

    // 0) Manually expanded normal row stays expanded when deep link focuses it and is then dismissed
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    act(() => {
      window.location.hash = `#/t/${created.trip.id}/e/exp_reexpand_1`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('focused-expense-banner')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('dismiss-focused-expense-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('focused-expense-banner')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('toggle-expense-row-exp_reexpand_1')).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Collapse the normal row while ExpensesView stays mounted
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_reexpand_1'));
    expect(screen.getByTestId('toggle-expense-row-exp_reexpand_1')).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // 1) Deep link targets the previously collapsed row -> must auto-expand!
    act(() => {
      window.location.hash = `#/t/${created.trip.id}/e/exp_reexpand_1`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('toggle-expense-row-exp_reexpand_1')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });

    // User manually collapses it again while focused, then a live conflict arrives -> must auto-expand!
    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_reexpand_1'));
    expect(screen.getByTestId('toggle-expense-row-exp_reexpand_1')).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    const serverRev2: Expense = { ...serverExp, revision: 2, description: 'Obed chata v2' };
    await repo.seedServerExpenseForSync(serverRev2);
    await enqueueOutboxMutation({
      opId: 'op_reexpand_conflict',
      tripId: created.trip.id,
      expenseId: 'exp_reexpand_1',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: serverExp,
      proposedExpense: { ...serverExp, description: 'Obed offline edit' },
    });
    const bridge = (
      window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: { syncNow: () => Promise<void> } }
    ).__RM_LOCAL_SYNC_BRIDGE__;
    expect(bridge).toBeDefined();
    await act(async () => {
      await bridge!.syncNow();
    });

    await waitFor(() => {
      expect(screen.getByTestId('expense-conflict-badge-exp_reexpand_1')).toBeInTheDocument();
      expect(screen.getByTestId('toggle-expense-row-exp_reexpand_1')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  });

  it('9. formats 0 HUF settled state without decimals, adapts KPI titles when filtering by another member, and scrubs accidental PII in activity.summaryText', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam_9' });
    const created = await repo.createTrip({
      name: 'Budapest HUF Trip',
      baseCurrency: 'HUF',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Michal'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const martin = ws0.members.find((m) => m.nickname === 'Martin')!;
    const michal = ws0.members.find((m) => m.nickname === 'Michal')!;

    // Test scrubAccidentalPii directly and via commitOutboxMutationTransaction -> activity.summaryText
    expect(
      scrubAccidentalPii(
        'Kontakt test@example.com, IBAN SK8911000000002612345678, tel: +41791234567',
      ),
    ).toBe('Kontakt [REDACTED], IBAN [REDACTED], tel: [REDACTED]');

    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: 'exp_huf_pii',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: buildExpense({
        id: 'exp_huf_pii',
        tripId: created.trip.id,
        payerMemberId: adam.id,
        description: 'Lángos test@example.com, SK8911000000002612345678',
        originalCurrency: 'HUF',
        originalAmountMinor: 6000,
        baseAmountMinor: 6000,
        splitInputs: { [adam.id]: 1, [martin.id]: 1 },
        splitsBaseMinorUnits: { [adam.id]: 3000, [martin.id]: 3000 },
      }),
    });
    await drainTripOutbox(created.trip.id, repo);

    const wsAfterCommit = await repo.getTripWorkspace(created.trip.id);
    const createdAct = wsAfterCommit.activity.find((a) => a.targetExpenseId === 'exp_huf_pii')!;
    expect(createdAct.summaryText).toBe('Lángos [REDACTED], [REDACTED]');
    expect(createdAct.summaryText).not.toContain('test@example.com');
    expect(createdAct.summaryText).not.toContain('SK8911000000002612345678');

    // Verify setBrowserTripHash strips lingering query params and navigator.share omits private description
    window.history.replaceState(null, '', `/app?utm_source=leak#/t/${created.trip.id}`);
    setBrowserTripHash(created.trip.id, 'exp_huf_pii', window);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe(`#/t/${created.trip.id}/e/exp_huf_pii`);

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    await screen.findByTestId('expense-item-exp_huf_pii');
    fireEvent.click(screen.getAllByRole('button', { name: 'Vyrovnanie' })[0]!);

    // Filter by Martin -> KPI titles adapt to "Martin: Bilancia / Osobný náklad / Zaplatil" and third-person subtitle
    fireEvent.change(await screen.findByTestId('balances-person-filter'), {
      target: { value: martin.id },
    });
    expect(screen.getByTestId('kpi-my-balance')).toHaveTextContent('Martin: Bilancia');
    expect(screen.getByTestId('kpi-my-balance')).toHaveTextContent('Člen má doplatiť skupine');
    expect(screen.getByTestId('kpi-my-spent')).toHaveTextContent('Martin: Osobný náklad');
    expect(screen.getByTestId('kpi-my-paid')).toHaveTextContent('Martin: Zaplatené');

    // Filter by Michal (0 transfers while Adam & Martin are still unsettled) -> shows member-specific settled message without .00/,00!
    fireEvent.change(screen.getByTestId('balances-person-filter'), {
      target: { value: michal.id },
    });
    const michalSettled = await screen.findByTestId('balances-all-settled');
    expect(michalSettled.textContent).toContain('Michal:');
    expect(michalSettled.textContent).not.toMatch(/[.,]00/);

    // Settle Martin -> Adam transfer, switch back to All members -> whole-group settled banner formats 0 HUF without .00/,00!
    fireEvent.change(screen.getByTestId('balances-person-filter'), {
      target: { value: 'all' },
    });
    fireEvent.click(await screen.findByTestId(`settle-transfer-${martin.id}-${adam.id}`));

    const groupSettled = await screen.findByTestId('balances-all-settled', {}, { timeout: 5000 });
    expect(groupSettled).toHaveTextContent('Všetky bilancie skupiny sú vyrovnané');
    expect(groupSettled.textContent).not.toMatch(/[.,]00/);
  }, 10_000);
});
