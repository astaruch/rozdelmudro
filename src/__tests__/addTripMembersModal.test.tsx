import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExpenseFormView } from '../components/ExpenseFormView';
import { AddTripMembersModal } from '../components/trip/AddTripMembersModal';
import type { TripMember } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { createLocalRepository } from '../sync/localRepository';
import { SyncProvider, useSync } from '../sync/SyncContext';
import { SyncEngineError, type AddTripMembersBatchResult } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

function makeMember(id: string, nickname: string, overrides?: Partial<TripMember>): TripMember {
  return {
    id,
    nickname,
    claimedByUids: [],
    protectionMode: 'open',
    accountOwnerUid: null,
    isLocked: false,
    isArchived: false,
    createdAtIso: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function renderWithI18n(ui: React.ReactElement, locale: 'sk' | 'cs' | 'en' = 'sk') {
  window.localStorage.setItem('rm_locale', locale);
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe('AddTripMembersModal', () => {
  it('collapses existing roster beyond 6 members, marks dirty draft conditionally, and shows preview chips', () => {
    const members = Array.from({ length: 8 }, (_, i) => makeMember(`m${i}`, `Člen ${i + 1}`));
    const onSubmitBatch = vi.fn<() => Promise<AddTripMembersBatchResult>>();
    const onSuccess = vi.fn();
    const onClose = vi.fn();

    renderWithI18n(
      <AddTripMembersModal
        tripId="trip_1"
        members={members}
        mode="trip-settings"
        isOnline={true}
        isCloudMode={true}
        onSubmitBatch={onSubmitBatch}
        onSuccess={onSuccess}
        onClose={onClose}
      />,
    );

    // Empty modal must NOT mark an unsaved draft
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();
    // Roster collapsed at 6 with "+2 ďalší" toggle
    expect(screen.getByTestId('add-members-roster-toggle-btn')).toHaveTextContent('+2 ďalší');
    fireEvent.click(screen.getByTestId('add-members-roster-toggle-btn'));
    expect(screen.getByText('Člen 8')).toBeInTheDocument();

    // Typing names marks dirty draft and renders preview chips
    const textarea = screen.getByTestId('add-trip-members-textarea');
    fireEvent.change(textarea, { target: { value: 'Katka, Člen 1, katka' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();
    expect(screen.getByTestId('add-members-submit-btn')).toHaveTextContent('Pridať 1 člena');
  });

  it('supports zero-RPC local selection in expense-participants mode even when offline', () => {
    const members = [makeMember('m1', 'Andrej'), makeMember('m2', 'Katka')];
    const onSubmitBatch = vi.fn<() => Promise<AddTripMembersBatchResult>>();
    const onSuccess = vi.fn();

    renderWithI18n(
      <AddTripMembersModal
        tripId="trip_1"
        members={members}
        mode="expense-participants"
        isOnline={false}
        isCloudMode={true}
        onSubmitBatch={onSubmitBatch}
        onSuccess={onSuccess}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: 'katka' },
    });

    // No offline block because all names already exist locally
    expect(screen.queryByTestId('add-members-offline-callout')).toBeNull();
    const submitBtn = screen.getByTestId('add-members-submit-btn');
    expect(submitBtn).toHaveTextContent('Použiť vo výdavku');
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);
    expect(onSubmitBatch).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(
      {
        addedMembers: [],
        existingMatchedMembers: [members[1]],
        updatedAtIso: '',
      },
      {
        includeInExpense: true,
        wasLocalOnly: true,
      },
    );
  });

  it('shows clear offline Callout while keeping submit action verb and preserving typed names', () => {
    const members = [makeMember('m1', 'Andrej')];
    renderWithI18n(
      <AddTripMembersModal
        tripId="trip_1"
        members={members}
        mode="trip-settings"
        isOnline={false}
        isCloudMode={true}
        onSubmitBatch={vi.fn()}
        onSuccess={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Offline notice visible immediately in trip-settings
    expect(screen.getByTestId('add-members-offline-callout')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: 'Katka, Palo' },
    });
    const submitBtn = screen.getByTestId('add-members-submit-btn');
    expect(submitBtn).toHaveTextContent('Pridať 2 členov');
    expect(submitBtn).toBeDisabled();
    expect(screen.getByTestId('add-trip-members-textarea')).toHaveValue('Katka, Palo');
  });

  it('swaps footer for 2-step confirmation when adding > 10 new members and guards double-submit', async () => {
    const members = [makeMember('m1', 'Andrej')];
    let resolveRpc!: (val: AddTripMembersBatchResult) => void;
    const onSubmitBatch = vi.fn(
      () =>
        new Promise<AddTripMembersBatchResult>((resolve) => {
          resolveRpc = resolve;
        }),
    );
    const onSuccess = vi.fn();

    renderWithI18n(
      <AddTripMembersModal
        tripId="trip_1"
        members={members}
        mode="expense-participants"
        isOnline={true}
        isCloudMode={true}
        onSubmitBatch={onSubmitBatch}
        onSuccess={onSuccess}
        onClose={vi.fn()}
      />,
    );

    const elevenNames = Array.from({ length: 11 }, (_, i) => `Host ${i + 1}`).join(', ');
    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: elevenNames },
    });

    // First click reveals swapped confirmation footer (no duplicate Cancel button)
    fireEvent.click(screen.getByTestId('add-members-submit-btn'));
    expect(screen.getByTestId('add-members-large-batch-confirm')).toBeInTheDocument();
    expect(screen.queryByTestId('add-members-cancel-btn')).toBeNull();
    expect(onSubmitBatch).not.toHaveBeenCalled();

    // Stepping back to edit restores focus to the textarea
    fireEvent.click(screen.getByTestId('add-members-back-to-list-btn'));
    expect(screen.queryByTestId('add-members-large-batch-confirm')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('add-trip-members-textarea'));

    // Re-enter confirmation and confirm twice rapidly -> only 1 RPC call due to useAsyncAction ref lock
    fireEvent.click(screen.getByTestId('add-members-submit-btn'));
    const confirmBtn = screen.getByTestId('add-members-confirm-large-btn');
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(onSubmitBatch).toHaveBeenCalledTimes(1);

    resolveRpc({
      addedMembers: [makeMember('m_new', 'Host 1')],
      existingMatchedMembers: [],
      updatedAtIso: '2026-12-30T12:00:00.000Z',
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it('links too-long validation via aria-describedby, preserves chip suffix span, sets m-0 backdrop, and toggles aria-expanded on roster', () => {
    const nineMembers = Array.from({ length: 9 }, (_, i) => makeMember(`m${i}`, `Člen ${i + 1}`));
    renderWithI18n(
      <AddTripMembersModal
        tripId="t_a11y"
        members={nineMembers}
        totalMembersCount={nineMembers.length}
        mode="expense-participants"
        isOnline={true}
        isCloudMode={true}
        onSubmitBatch={vi.fn()}
        onSuccess={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('add-trip-members-backdrop').className).toContain('m-0');

    const toggleBtn = screen.getByTestId('add-members-roster-toggle-btn');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');

    const longName = 'VeľmiDlhéMenoČlenaKtoréPrekračujeŠtyridsaťZnakov';
    const textarea = screen.getByTestId('add-trip-members-textarea');
    fireEvent.change(textarea, { target: { value: longName } });

    const warning = screen.getByTestId('add-members-too-long-warning');
    expect(warning).toHaveTextContent('40');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea.getAttribute('aria-describedby')).toContain(warning.id);
    expect(screen.getByTestId('add-members-submit-btn')).toBeDisabled();
  });
});

describe('ExpenseFormView + AddTripMembersModal integration', () => {
  it('adds members mid-expense without submitting the expense form, preserves custom percentages, and sets payer from Platil trigger', async () => {
    window.localStorage.setItem('rm_locale', 'sk');
    const repo = createLocalRepository({ uidOverride: 'u_chalet_owner' });
    const created = await repo.createTrip({
      name: 'Silvester na chate',
      baseCurrency: 'EUR',
      creatorNickname: 'Andrej',
      initialMemberNames: ['Tomino'],
    });
    const onSaved = vi.fn();

    function ExpenseHarness() {
      const { activeWorkspace, selectTrip } = useSync();
      if (!activeWorkspace) {
        return (
          <button
            type="button"
            data-testid="select-chalet"
            onClick={() => void selectTrip(created.trip.id)}
          >
            Open
          </button>
        );
      }
      return <ExpenseFormView onSaved={onSaved} onCancel={vi.fn()} />;
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <ExpenseHarness />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    // Select trip if not auto-selected
    await waitFor(() => {
      if (screen.queryByTestId('select-chalet')) {
        fireEvent.click(screen.getByTestId('select-chalet'));
      }
      expect(screen.getByTestId('expense-form-view')).toBeInTheDocument();
    });

    // Type expense draft + switch to custom percentage split (60 / 40)
    fireEvent.change(screen.getByTestId('expense-description-input'), {
      target: { value: 'Nákup Lidl' },
    });
    fireEvent.change(screen.getByTestId('expense-amount-input'), {
      target: { value: '120' },
    });
    fireEvent.click(screen.getByTestId('split-mode-percentage'));

    const wsInitial = await repo.getTripWorkspace(created.trip.id);
    const mAndrej = wsInitial.members.find((m) => m.nickname === 'Andrej')!;
    const mTomino = wsInitial.members.find((m) => m.nickname === 'Tomino')!;
    fireEvent.change(screen.getByTestId(`split-input-${mAndrej.id}`), { target: { value: '60' } });
    fireEvent.change(screen.getByTestId(`split-input-${mTomino.id}`), { target: { value: '40' } });

    // Open modal from Pre koho and add Katka + Palo
    fireEvent.click(screen.getByTestId('expense-add-members-btn'));
    expect(screen.getByTestId('add-trip-members-modal')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: 'Katka, Palo' },
    });
    fireEvent.click(screen.getByTestId('add-members-submit-btn'));

    // Modal closes, expense form was NOT submitted, draft & custom 60/40 percentages preserved, Katka & Palo checked
    await waitFor(() => {
      expect(screen.queryByTestId('add-trip-members-modal')).not.toBeInTheDocument();
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByTestId('expense-description-input')).toHaveValue('Nákup Lidl');
    expect(screen.getByTestId('expense-amount-input')).toHaveValue('120');
    expect(screen.getByTestId(`split-input-${mAndrej.id}`)).toHaveValue('60');
    expect(screen.getByTestId(`split-input-${mTomino.id}`)).toHaveValue('40');

    const wsAfter = await repo.getTripWorkspace(created.trip.id);
    const mKatka = wsAfter.members.find((m) => m.nickname === 'Katka')!;
    const mPalo = wsAfter.members.find((m) => m.nickname === 'Palo')!;
    expect(screen.getByTestId(`member-check-${mKatka.id}`)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId(`member-check-${mPalo.id}`)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('expense-add-members-status')).toHaveTextContent('Katka, Palo');
    expect(screen.getByTestId('expense-add-members-status')).toHaveTextContent('nulovým podielom');

    // Newly added members are immediately selectable in the Platil dropdown without any top-bar add button
    expect(screen.queryByTestId('expense-payer-add-member-btn')).toBeNull();
    fireEvent.change(screen.getByTestId('expense-payer-select'), {
      target: { value: mKatka.id },
    });
    expect(screen.getByTestId('expense-payer-select')).toHaveValue(mKatka.id);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('blocks saving an expense with > 20 participants in shares mode before submitting', async () => {
    window.localStorage.setItem('rm_locale', 'sk');
    const repo = createLocalRepository({ uidOverride: 'u_cap_owner' });
    const created = await repo.createTrip({
      name: 'Big Chalet',
      baseCurrency: 'EUR',
      creatorNickname: 'Andrej',
      initialMemberNames: Array.from({ length: 22 }, (_, i) => `Člen ${i + 1}`),
    });
    const onSaved = vi.fn();

    function CapHarness() {
      const { activeWorkspace, selectTrip } = useSync();
      if (!activeWorkspace) {
        return (
          <button
            type="button"
            data-testid="select-big-chalet"
            onClick={() => void selectTrip(created.trip.id)}
          >
            Open
          </button>
        );
      }
      return <ExpenseFormView onSaved={onSaved} onCancel={vi.fn()} />;
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <CapHarness />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      if (screen.queryByTestId('select-big-chalet')) {
        fireEvent.click(screen.getByTestId('select-big-chalet'));
      }
      expect(screen.getByTestId('expense-form-view')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('expense-description-input'), {
      target: { value: 'Chata' },
    });
    fireEvent.change(screen.getByTestId('expense-amount-input'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByTestId('split-mode-shares'));
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    expect(await screen.findByTestId('expense-form-error')).toHaveTextContent('najviac 20 členov');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('does not misattribute non-PIN PERMISSION_DENIED edit errors to PIN-lock read-only', async () => {
    window.localStorage.setItem('rm_locale', 'sk');
    const repo = createLocalRepository({ uidOverride: 'u_edit_perm' });
    const created = await repo.createTrip({
      name: 'Edit Perm Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Andrej',
      initialMemberNames: ['Tomino'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const mAndrej = ws.members.find((m) => m.nickname === 'Andrej')!;
    const mTomino = ws.members.find((m) => m.nickname === 'Tomino')!;
    const savedExpense = {
      id: 'exp_edit_perm',
      tripId: created.trip.id,
      type: 'expense' as const,
      description: 'Obed',
      expenseDate: '2026-12-30',
      originalAmountMinor: 2000,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 2000,
      baseCurrency: 'EUR' as const,
      payerMemberId: mAndrej.id,
      splitMode: 'equal' as const,
      splitInputs: { [mAndrej.id]: 1000, [mTomino.id]: 1000 },
      splitsBaseMinorUnits: { [mAndrej.id]: 1000, [mTomino.id]: 1000 },
      isSoloExpense: false,
      revision: 1,
      createdAtIso: '2026-12-30T10:00:00.000Z',
      updatedAtIso: '2026-12-30T10:00:00.000Z',
      createdByMemberId: mAndrej.id,
      createdByUid: 'u_edit_perm',
      updatedByMemberId: mAndrej.id,
      updatedByUid: 'u_edit_perm',
      isDeleted: false,
    };
    const origCommit = repo.commitOutboxMutationTransaction.bind(repo);
    let rejectNext = false;
    repo.commitOutboxMutationTransaction = async (mutation) => {
      if (rejectNext) {
        throw new SyncEngineError('PERMISSION_DENIED', 'Membership revoked');
      }
      return origCommit(mutation);
    };
    await repo.commitOutboxMutationTransaction({
      opId: 'op_seed',
      tripId: created.trip.id,
      expenseId: savedExpense.id,
      opType: 'create',
      authorUid: 'u_edit_perm',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: savedExpense,
      queuedAtIso: '2026-12-30T10:00:00.000Z',
      retryCount: 0,
      status: 'queued',
    });
    rejectNext = true;

    function EditHarness() {
      const { activeWorkspace, selectTrip } = useSync();
      if (!activeWorkspace) {
        return (
          <button
            type="button"
            data-testid="select-edit-perm"
            onClick={() => void selectTrip(created.trip.id)}
          >
            Open
          </button>
        );
      }
      return (
        <ExpenseFormView
          editingExpense={savedExpense}
          onSaved={vi.fn()}
          onCancel={vi.fn()}
        />
      );
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <EditHarness />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      if (screen.queryByTestId('select-edit-perm')) {
        fireEvent.click(screen.getByTestId('select-edit-perm'));
      }
      expect(screen.getByTestId('expense-form-view')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('expense-description-input'), {
      target: { value: 'Obed upravený' },
    });
    fireEvent.click(screen.getByTestId('submit-expense-btn'));

    const errEl = await screen.findByTestId('expense-form-error');
    expect(errEl.textContent ?? '').not.toContain('PIN');
  });
});
