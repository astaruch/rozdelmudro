import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddTripMembersModal } from '../components/trip/AddTripMembersModal';
import type { TripMember } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import type { AddTripMembersBatchResult } from '../sync/types';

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

  it('supports zero-RPC local selection in expense-payer mode even when offline', () => {
    const members = [makeMember('m1', 'Andrej'), makeMember('m2', 'Katka')];
    const onSubmitBatch = vi.fn<() => Promise<AddTripMembersBatchResult>>();
    const onSuccess = vi.fn();

    renderWithI18n(
      <AddTripMembersModal
        tripId="trip_1"
        members={members}
        mode="expense-payer"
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
    expect(screen.getByTestId('add-members-set-payer-checkbox')).toBeChecked();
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
        setAsPayer: true,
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

    // Confirm twice rapidly -> only 1 RPC call due to useAsyncAction ref lock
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
});
