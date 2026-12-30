import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AccountSettingsView } from '../components/AccountSettingsView';
import { BalancesView } from '../components/BalancesView';
import { TripGroupView } from '../components/TripGroupView';
import { TripMembersCard } from '../components/trip/TripMembersCard';
import { TripMySettingsCard } from '../components/trip/TripMySettingsCard';
import { TripSubgroupsCard } from '../components/trip/TripSubgroupsCard';
import type { Expense, Locale } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { SyncProvider } from '../sync/SyncContext';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { wipeAllLocalData } from '../storage';
import { SyncEngineError, type TripRepository } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

const SK_IBAN = 'SK3112000000198742637541';
const CZ_IBAN = 'CZ6508000000192000145399';
const DE_IBAN = 'DE89370400440532013000';
const AT_IBAN = 'AT611904300234573201';
const TWINT_PHONE = '+41791234567';

function renderWithProviders(repo: TripRepository, child: ReactNode, locale: Locale = 'en') {
  return render(
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <SyncProvider repository={repo}>{child}</SyncProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

function renderApp(repo: TripRepository, locale: Locale = 'en') {
  return render(
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <SyncProvider repository={repo}>
          <App />
        </SyncProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

function buildExpense(
  overrides: Partial<Expense> & { id: string; tripId: string; payerMemberId: string },
): Expense {
  const { id, tripId, payerMemberId, ...rest } = overrides;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Dinner',
    payerMemberId,
    originalCurrency: 'EUR',
    originalAmountMinor: 4000,
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor: 4000,
    splitMode: 'equal',
    splitInputs: { [payerMemberId]: 1 },
    splitsBaseMinorUnits: { [payerMemberId]: 4000 },
    expenseDate: '2026-11-29',
    revision: 1,
    createdByMemberId: payerMemberId,
    createdByUid: 'uid_creator',
    updatedByMemberId: payerMemberId,
    updatedByUid: 'uid_creator',
    createdAtIso: '2026-11-29T10:00:00.000Z',
    updatedAtIso: '2026-11-29T10:00:00.000Z',
    isDeleted: false,
    ...rest,
  };
}

describe('Option A 2-Layer UX (Account / Group), Mandatory Creator Name & Trip Admin Controls', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.history.replaceState(null, '', '/');
  });

  // =========================================================================
  // 1. Mandatory Creator Name on Create Trip
  // =========================================================================
  describe('Mandatory Creator Name on Create Trip', () => {
    it('shows create-trip-error on blank creator submit, auto-fills from displayName, and resets draft on Cancel', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_creator_mandatory' });
      await repo.setDisplayName('Zuzana');

      renderApp(repo, 'en');

      // Open Create Trip form
      fireEvent.click(await screen.findByTestId('toggle-create-trip'));

      // Creator input is auto-filled from account.displayName
      const creatorInput = document.getElementById('trip-creator-input') as HTMLInputElement;
      const nameInput = document.getElementById('trip-name-input') as HTMLInputElement;
      const membersInput = document.getElementById('trip-members-input') as HTMLInputElement;

      await waitFor(() => {
        expect(creatorInput.value).toBe('Zuzana');
      });

      // Clear creator name, fill trip name, and submit -> inline create-trip-error shown
      fireEvent.change(nameInput, { target: { value: 'High Tatras' } });
      fireEvent.change(creatorInput, { target: { value: '   ' } });
      fireEvent.change(membersInput, { target: { value: 'Peter, Jana' } });

      const form = creatorInput.closest('form')!;
      fireEvent.submit(form);

      expect(await screen.findByTestId('create-trip-error')).toBeInTheDocument();
      expect(await repo.listJoinedTrips()).toHaveLength(0);

      // Click Cancel -> resets draft fields, clears error, and restores displayName on reopen
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByTestId('create-trip-error')).not.toBeInTheDocument();

      fireEvent.click(await screen.findByTestId('toggle-create-trip'));
      const reopenedName = document.getElementById('trip-name-input') as HTMLInputElement;
      const reopenedCreator = document.getElementById('trip-creator-input') as HTMLInputElement;
      const reopenedMembers = document.getElementById('trip-members-input') as HTMLInputElement;

      expect(reopenedName.value).toBe('');
      expect(reopenedMembers.value).toBe('');
      expect(reopenedCreator.value).toBe('Zuzana');
    });
  });

  // =========================================================================
  // 2. Trip Admin promotion/demotion (localRepository + TripGroupView UI)
  // =========================================================================
  describe('setMemberAdmin (repository invariants & TripGroupView UI)', () => {
    it('enforces unjoined rejection, sole-admin protection, promotion -> Admin badge, and 2-step self-demotion confirmation', async () => {
      const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_1' });
      const friendRepo = createLocalRepository({ uidOverride: 'uid_friend_2' });

      const created = await adminRepo.createTrip({
        name: 'Dolomites Crew',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin', 'UnjoinedGuest'],
      });

      const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
      const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws0.members.find((m) => m.nickname === 'Martin')!;
      const guest = ws0.members.find((m) => m.nickname === 'UnjoinedGuest')!;

      // Unjoined member cannot be promoted (VALIDATION_ERROR)
      await expect(
        adminRepo.setMemberAdmin(created.trip.id, guest.id, true),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // Sole admin cannot be demoted (VALIDATION_ERROR)
      await expect(
        adminRepo.setMemberAdmin(created.trip.id, adam.id, false),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // Martin joins the trip
      await friendRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martin.id,
      });

      window.location.hash = `#/t/${created.trip.id}`;
      renderWithProviders(adminRepo, createElement(TripGroupView), 'en');

      // Sole admin guard in UI: remove-admin button hidden while Adam is sole admin
      expect(await screen.findByTestId(`member-admin-badge-${adam.id}`)).toHaveTextContent(
        'Admin',
      );
      expect(screen.queryByTestId(`remove-admin-${adam.id}`)).not.toBeInTheDocument();
      // Unjoined guest shows hint instead of Make Admin button
      expect(screen.getByTestId(`unjoined-admin-hint-${guest.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`make-admin-${guest.id}`)).not.toBeInTheDocument();

      // Promote joined Martin -> Admin badge appears & Adam can now self-demote
      fireEvent.click(screen.getByTestId(`make-admin-${martin.id}`));
      expect(await screen.findByTestId(`member-admin-badge-${martin.id}`)).toHaveTextContent(
        'Admin',
      );

      // 2-step self-demotion confirmation for Adam
      const selfDemoteBtn = await screen.findByTestId(`remove-admin-${adam.id}`);
      fireEvent.click(selfDemoteBtn);

      // First click asks for confirmation without demoting yet
      const confirmBtn = await screen.findByTestId(`confirm-remove-admin-${adam.id}`);
      expect(confirmBtn).toBeInTheDocument();
      expect(
        (await adminRepo.getTripWorkspace(created.trip.id)).trip.adminUids,
      ).toContain('uid_admin_1');

      // Confirm self-demotion -> Adam is no longer admin, Martin remains admin
      fireEvent.click(confirmBtn);
      await waitFor(async () => {
        const wsAfter = await adminRepo.getTripWorkspace(created.trip.id);
        expect(wsAfter.trip.adminUids).toEqual(['uid_friend_2']);
      });
      expect(screen.queryByTestId(`member-admin-badge-${adam.id}`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`member-admin-badge-${martin.id}`)).toHaveTextContent('Admin');
    });
  });

  // =========================================================================
  // 3. addTripMember (<= 50 active-member cap) & renameTrip
  // =========================================================================
  describe('addTripMember active-member cap & renameTrip', () => {
    it('enforces <= 50 active members cap throwing VALIDATION_ERROR at 51 and renames trip cleanly', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_cap_admin' });
      const created = await repo.createTrip({
        name: 'Original Trip Name',
        baseCurrency: 'EUR',
        creatorNickname: 'Leader',
        initialMemberNames: Array.from({ length: 49 }, (_, idx) => `M${idx + 1}`),
      });

      const ws50 = await repo.getTripWorkspace(created.trip.id);
      expect(ws50.members).toHaveLength(50);

      // 51st active member must throw VALIDATION_ERROR
      await expect(repo.addTripMember(created.trip.id, 'Member51')).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // renameTrip updates workspace trip name
      await repo.renameTrip(created.trip.id, 'Renamed Alpine Trip');
      const wsRenamed = await repo.getTripWorkspace(created.trip.id);
      expect(wsRenamed.trip.name).toBe('Renamed Alpine Trip');

      // Verify renameTrip UI in TripGroupView
      window.location.hash = `#/t/${created.trip.id}`;
      renderWithProviders(repo, createElement(TripGroupView), 'en');
      const renameInput = (await screen.findByTestId('rename-trip-input')) as HTMLInputElement;
      await waitFor(() => {
        expect(renameInput.value).toBe('Renamed Alpine Trip');
      });

      fireEvent.change(renameInput, { target: { value: 'Zermatt 2027' } });
      fireEvent.click(screen.getByTestId('rename-trip-btn'));
      expect(await screen.findByTestId('trip-admin-notice')).toBeInTheDocument();
      expect((await repo.getTripWorkspace(created.trip.id)).trip.name).toBe('Zermatt 2027');
    });
  });

  // =========================================================================
  // 4. Zero-detour first-time IBAN, Non-clobbering Global Sync & Admin Pre-fill
  // =========================================================================
  describe('Zero-detour first-time IBAN, non-clobbering global sync & Admin Unclaimed Pre-fill', () => {
    it('saves first-time IBAN to both trip & global via checked-by-default checkbox, preserves custom-overridden trip on global update, and supports Admin Unclaimed Pre-fill', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_pay_owner' });

      // Trip A: synced with global
      const tripA = await repo.createTrip({
        name: 'Trip A Synced',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['UnclaimedJana'],
      });
      const wsA0 = await repo.getTripWorkspace(tripA.trip.id);
      const myMemberA = wsA0.myMemberId!;
      const unclaimedJana = wsA0.members.find((m) => m.nickname === 'UnclaimedJana')!;

      window.location.hash = `#/t/${tripA.trip.id}`;
      const viewA = renderWithProviders(repo, createElement(TripGroupView), 'en');

      // Wait for initial workspace sync to settle before filling payment form
      await waitFor(() => {
        expect(
          (screen.getByTestId('settings-profile-name-input') as HTMLInputElement).value,
        ).toBe('Adam');
      });

      // First-time inline IBAN setup: save-also-global-checkbox is checked by default
      const saveAlsoGlobalCheckbox = await screen.findByTestId('save-also-global-checkbox');
      expect(saveAlsoGlobalCheckbox).toHaveAttribute('aria-checked', 'true');

      const ibanInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
      fireEvent.change(ibanInput, { target: { value: SK_IBAN } });
      fireEvent.change(screen.getByTestId('payment-holder-input'), {
        target: { value: 'Adam Sync' },
      });
      fireEvent.change(screen.getByTestId('payment-twint-input'), {
        target: { value: TWINT_PHONE },
      });
      await waitFor(() => {
        expect(ibanInput.value).toBe(SK_IBAN);
      });
      fireEvent.click(screen.getByTestId('save-payment-profile-btn'));

      expect(await screen.findByTestId('trip-global-payment-synced-badge')).toBeInTheDocument();

      // Verify both Trip A paymentProfiles and global savedPayments were persisted
      const wsAAfter = await repo.getTripWorkspace(tripA.trip.id);
      expect(wsAAfter.paymentProfiles[myMemberA]?.iban).toBe(SK_IBAN);
      expect((await repo.getSavedPaymentTemplate()).iban).toBe(SK_IBAN);

      // Non-owners (including Trip Admin) CANNOT pre-fill unclaimed member payment details
      expect(
        screen.queryByTestId(`admin-prefill-open-${unclaimedJana.id}`),
      ).not.toBeInTheDocument();
      await expect(
        repo.savePaymentProfile(tripA.trip.id, unclaimedJana.id, {
          iban: CZ_IBAN,
          holderName: 'Jana Unclaimed',
        }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect((await repo.getSavedPaymentTemplate()).iban).toBe(SK_IBAN);
      viewA.unmount();

      // Trip B: custom override IBAN (AT_IBAN) that differs from global (SK_IBAN)
      const tripB = await repo.createTrip({
        name: 'Trip B Custom',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Peter'],
      });
      const wsB0 = await repo.getTripWorkspace(tripB.trip.id);
      const myMemberB = wsB0.myMemberId!;
      await repo.savePaymentProfile(
        tripB.trip.id,
        myMemberB,
        { iban: AT_IBAN, holderName: 'Adam Custom Trip B' },
        { updateGlobalTemplate: false },
      );

      // Open AccountSettingsView: saved template renders as 4B collapsed Apple-Wallet summary first
      window.location.hash = '#/';
      renderWithProviders(repo, createElement(AccountSettingsView), 'en');

      const walletFormattedIban = await screen.findByTestId('wallet-formatted-iban');
      await waitFor(() => {
        expect(walletFormattedIban.textContent?.replace(/\s+/g, '')).toBe(SK_IBAN);
      });
      fireEvent.click(screen.getByTestId('wallet-edit-payments-btn'));

      const globalIbanInput = (await screen.findByTestId(
        'global-payment-iban-input',
      )) as HTMLInputElement;
      await waitFor(() => {
        expect(globalIbanInput.value).toBe(SK_IBAN);
      });

      fireEvent.change(globalIbanInput, { target: { value: DE_IBAN } });
      fireEvent.click(screen.getByTestId('save-global-payments-btn'));

      // Notice confirms synced Trip A was updated while custom Trip B was preserved!
      expect(await screen.findByTestId('global-payment-notice')).toBeInTheDocument();
      await waitFor(async () => {
        const wsASynced = await repo.getTripWorkspace(tripA.trip.id);
        const wsBPreserved = await repo.getTripWorkspace(tripB.trip.id);
        expect(wsASynced.paymentProfiles[myMemberA]?.iban).toBe(DE_IBAN);
        expect(wsBPreserved.paymentProfiles[myMemberB]?.iban).toBe(AT_IBAN);
      });

      // Explicit 2-step InlineConfirm overwrite button applies DE_IBAN to custom Trip B as well
      const overwriteAllBtn = await screen.findByTestId('apply-global-payments-all-trips-btn');
      fireEvent.click(overwriteAllBtn);
      fireEvent.click(await screen.findByTestId('confirm-apply-global-payments-all-trips-btn'));
      await waitFor(async () => {
        const wsBOverwritten = await repo.getTripWorkspace(tripB.trip.id);
        expect(wsBOverwritten.paymentProfiles[myMemberB]?.iban).toBe(DE_IBAN);
      });
    });
  });

  // =========================================================================
  // 5. Smart PaymentModal CTA & InviteJoinView -> Account -> Back
  // =========================================================================
  describe('Smart PaymentModal CTA & InviteJoinView pendingInvite preservation', () => {
    it('shows CTA for self & admin+unclaimed, hides CTA when paying another claimed member', async () => {
      const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_cta' });
      const friendRepo = createLocalRepository({ uidOverride: 'uid_claimed_friend' });

      const created = await adminRepo.createTrip({
        name: 'Smart CTA Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['ClaimedMartin', 'UnclaimedJana'],
      });
      const ws = await adminRepo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws.members.find((m) => m.nickname === 'ClaimedMartin')!;
      const jana = ws.members.find((m) => m.nickname === 'UnclaimedJana')!;

      // Martin claims his seat (with no payment details)
      await friendRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martin.id,
      });

      // Expense 1: ClaimedMartin pays 40 EUR for Adam & ClaimedMartin -> Adam owes ClaimedMartin 20 EUR
      await adminRepo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_owe_claimed',
          tripId: created.trip.id,
          payerMemberId: martin.id,
          baseAmountMinor: 4000,
          originalAmountMinor: 4000,
          splitInputs: { [adam.id]: 1, [martin.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 2000, [martin.id]: 2000 },
        }),
      );
      // Expense 2: UnclaimedJana pays 60 EUR for Adam & UnclaimedJana -> Adam owes UnclaimedJana 30 EUR
      await adminRepo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_owe_unclaimed',
          tripId: created.trip.id,
          payerMemberId: jana.id,
          baseAmountMinor: 6000,
          originalAmountMinor: 6000,
          splitInputs: { [adam.id]: 1, [jana.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 3000, [jana.id]: 3000 },
        }),
      );

      window.location.hash = `#/t/${created.trip.id}`;
      const onOpenSettings = vi.fn();
      const adminView = renderWithProviders(
        adminRepo,
        createElement(BalancesView, { onOpenSettings }),
        'en',
      );

      // Case A: Admin pays ClaimedMartin (another claimed member) -> Ask recipient CTA shown, NO pre-fill settings CTA
      fireEvent.click(await screen.findByTestId(`pay-transfer-${adam.id}-${martin.id}`));
      expect(await screen.findByTestId('payment-modal-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-modal-open-settings')).not.toBeInTheDocument();
      expect(screen.getByTestId('payment-modal-request-details')).toHaveTextContent(
        'Request payment details',
      );
      fireEvent.click(screen.getByTestId('payment-modal-close'));

      // Case B: Admin pays UnclaimedJana -> ALSO shows Ask recipient CTA (never admin IBAN pre-fill!)
      const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });
      try {
        fireEvent.click(await screen.findByTestId(`pay-transfer-${adam.id}-${jana.id}`));
        expect(screen.queryByTestId('payment-modal-open-settings')).not.toBeInTheDocument();
        const requestCta = await screen.findByTestId('payment-modal-request-details');
        expect(requestCta).toHaveTextContent('Request payment details');
        fireEvent.click(requestCta);
        expect(await screen.findByTestId('payment-request-details-notice')).toBeInTheDocument();
        expect(writeTextSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (origClipboard) {
          Object.defineProperty(navigator, 'clipboard', origClipboard);
        } else {
          delete (navigator as unknown as { clipboard?: unknown }).clipboard;
        }
      }
      adminView.unmount();

      // Case C: ClaimedMartin views BalancesView where Adam owes him money & Martin has no IBAN ->
      //         NO Pay button for receiver, shows Remind / Share + missing-payment prompt card!
      const onOpenSelfSettings = vi.fn();
      renderWithProviders(
        friendRepo,
        createElement(BalancesView, { onOpenSettings: onOpenSelfSettings }),
        'en',
      );
      expect(await screen.findByTestId(`remind-transfer-${adam.id}-${martin.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`pay-transfer-${adam.id}-${martin.id}`)).not.toBeInTheDocument();
      const missingPaymentCta = await screen.findByTestId('balances-missing-payment-cta');
      fireEvent.click(missingPaymentCta);
      expect(onOpenSelfSettings).toHaveBeenCalledTimes(1);
    });

    it('preserves pendingInvite when navigating InviteJoinView -> Open Account -> Back to invite', async () => {
      const creatorRepo = createLocalRepository({ uidOverride: 'uid_inv_creator' });
      const created = await creatorRepo.createTrip({
        name: 'Pending Invite Ski Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Lucia'],
      });
      const ws = await creatorRepo.getTripWorkspace(created.trip.id);
      const lucia = ws.members.find((m) => m.nickname === 'Lucia')!;

      const inviteeRepo = createLocalRepository({ uidOverride: 'uid_inv_guest' });
      window.history.replaceState(
        null,
        '',
        `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
      );

      renderApp(inviteeRepo, 'en');

      // InviteJoinView loads with trip preview
      expect(await screen.findByTestId('invite-join-view')).toBeInTheDocument();
      expect(await screen.findByText(/Pending Invite Ski Trip/)).toBeInTheDocument();

      // Navigate to Account via #/account deep link while pendingInvite is active -> Back to Invite button preserves invite
      window.location.hash = '#/account';
      fireEvent(window, new HashChangeEvent('hashchange'));
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
      const backBtn = screen.getByTestId('account-back-btn');
      expect(backBtn).toHaveTextContent('Back to Invite');

      // Click Back -> returns straight to InviteJoinView with pendingInvite intact & C1 radio join works!
      fireEvent.click(backBtn);
      expect(await screen.findByTestId('invite-join-view')).toBeInTheDocument();
      fireEvent.click(await screen.findByTestId(`invite-member-${lucia.id}`));
      fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
      expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Pending Invite Ski Trip' }),
      ).toBeInTheDocument();
    });

    it('clears stale failedSubgroupId after delete failure so subsequent subgroup save errors remain visible', async () => {
      const onDeleteSubgroup = vi.fn().mockRejectedValueOnce(new Error('Delete blocked'));
      const onSaveSubgroup = vi.fn().mockRejectedValueOnce(new Error('Save blocked'));

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripSubgroupsCard
              tripId="trip_sg_err"
              isReadOnlyDemo={false}
              members={[
                {
                  id: 'm1',
                  nickname: 'Adam',
                  claimedByUids: ['uid_1'],
                  protectionMode: 'open',
                  accountOwnerUid: null,
                  isLocked: false,
                  isArchived: false,
                  createdAtIso: '2026-01-01T00:00:00.000Z',
                },
              ]}
              subgroups={[
                {
                  id: 'sg_1',
                  name: 'Car 1',
                  memberIds: ['m1'],
                  updatedAtIso: '2026-01-01T00:00:00.000Z',
                },
              ]}
              onSaveSubgroup={onSaveSubgroup}
              onDeleteSubgroup={onDeleteSubgroup}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      // 1. Trigger subgroup delete failure, assert error rendered inside confirm, then cancel
      fireEvent.click(screen.getByTestId('delete-subgroup-sg_1'));
      fireEvent.click(screen.getByTestId('confirm-delete-subgroup-sg_1'));
      await waitFor(() => {
        expect(onDeleteSubgroup).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent('Expense operation failed.');
      });
      fireEvent.click(screen.getByTestId('cancel-delete-subgroup-sg_1'));

      // 2. Open + New subgroup and submit -> save error MUST render inside the form
      fireEvent.click(screen.getByTestId('toggle-new-subgroup-btn'));
      fireEvent.change(screen.getByTestId('subgroup-name-input'), { target: { value: 'Car 2' } });
      fireEvent.click(screen.getByTestId('save-subgroup-btn'));

      expect(await screen.findByTestId('subgroup-error')).toBeInTheDocument();
      expect(onSaveSubgroup).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // 8. Slice 6: TripMySettingsCard protection/IBAN gates & TripMembersCard Account-only admin
  // =========================================================================
  describe('Slice 6 — Trip Settings protection & IBAN gates and Members Account-only admin', () => {
    const defaultNotifPrefs = {
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    };

    it('gates IBAN for Open Guest in cloud mode, requires evict confirmation for co-claimed open -> pin, protects account_pin from temp PIN guests, and allows account owner PIN disable without currentPin', async () => {
      const onPin = vi.fn(async () => ({ ok: true }));
      const onOpenAccount = vi.fn();
      const paymentRef = { current: null };

      // 1. Co-claimed Open Guest ('open' with 2 UIDs)
      const view = render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              tripId="trip_s6"
              myMember={{
                id: 'm_open',
                nickname: 'Jana',
                claimedByUids: ['u_1', 'u_2'],
                protectionMode: 'open',
                accountOwnerUid: null,
                isLocked: false,
                isArchived: false,
                createdAtIso: '2026-12-01T10:00:00.000Z',
              }}
              currentUid="u_1"
              isCloudMode
              isAnonymousAccount
              accountDisplayName="Jana"
              myServerPaymentProfile={undefined}
              savedPaymentTemplate={{}}
              notificationPrefs={defaultNotifPrefs}
              paymentSectionRef={paymentRef}
              onOpenAccount={onOpenAccount}
              onRenameTripMember={vi.fn(async () => undefined)}
              onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
              onSavePaymentProfile={vi.fn(async () => null)}
              onDeletePaymentProfile={vi.fn(async () => undefined)}
              onSetOrVerifyMemberPin={onPin}
              onSaveNotificationPreferences={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(screen.getByTestId('trip-protection-status-badge')).toHaveTextContent('Guest');
      expect(screen.getByTestId('trip-iban-protection-gate')).toBeInTheDocument();
      expect(screen.queryByTestId('save-payment-profile-btn')).not.toBeInTheDocument();

      // Clicking upgrade CTA invokes onOpenAccount
      fireEvent.click(screen.getByTestId('trip-iban-upgrade-account-btn'));
      expect(onOpenAccount).toHaveBeenCalledTimes(1);

      // Jump to PIN opens disclosure; setting PIN without evict checkbox shows error, then passes confirmEvictOtherDevices: true
      fireEvent.click(screen.getByTestId('trip-iban-jump-to-pin-btn'));
      fireEvent.change(screen.getByTestId('member-pin-input'), { target: { value: '4829' } });
      fireEvent.click(screen.getByTestId('enable-pin-btn'));
      expect(onPin).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('pin-confirm-evict-checkbox'));
      fireEvent.click(screen.getByTestId('enable-pin-btn'));
      await waitFor(() => {
        expect(onPin).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'set',
            pin: '4829',
            confirmEvictOtherDevices: true,
          }),
        );
      });

      // 2. Temporary PIN guest on 'account_pin' sees read-only notes for IBAN & PIN
      view.rerender(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              tripId="trip_s6"
              myMember={{
                id: 'm_acct_pin',
                nickname: 'Lukas',
                claimedByUids: ['u_owner', 'u_temp'],
                protectionMode: 'account_pin',
                accountOwnerUid: 'u_owner',
                isLocked: true,
                isArchived: false,
                createdAtIso: '2026-12-01T10:00:00.000Z',
              }}
              currentUid="u_temp"
              isCloudMode
              isAnonymousAccount
              accountDisplayName="Lukas"
              myServerPaymentProfile={undefined}
              savedPaymentTemplate={{}}
              notificationPrefs={defaultNotifPrefs}
              paymentSectionRef={paymentRef}
              onOpenAccount={onOpenAccount}
              onRenameTripMember={vi.fn(async () => undefined)}
              onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
              onSavePaymentProfile={vi.fn(async () => null)}
              onDeletePaymentProfile={vi.fn(async () => undefined)}
              onSetOrVerifyMemberPin={onPin}
              onSaveNotificationPreferences={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );
      expect(screen.getByTestId('trip-nickname-readonly-section')).toBeInTheDocument();
      expect(screen.queryByTestId('settings-profile-name-input')).not.toBeInTheDocument();
      expect(screen.getByTestId('trip-iban-owner-only-note')).toBeInTheDocument();
      expect(screen.getByTestId('pin-temp-guest-readonly-note')).toBeInTheDocument();
      expect(screen.queryByTestId('disable-pin-btn')).not.toBeInTheDocument();

      // 3. Account owner on 'account_pin' can disable PIN directly without entering currentPin
      onPin.mockClear();
      view.rerender(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              tripId="trip_s6"
              myMember={{
                id: 'm_acct_pin',
                nickname: 'Lukas',
                claimedByUids: ['u_owner', 'u_temp'],
                protectionMode: 'account_pin',
                accountOwnerUid: 'u_owner',
                isLocked: true,
                isArchived: false,
                createdAtIso: '2026-12-01T10:00:00.000Z',
              }}
              currentUid="u_owner"
              isCloudMode
              isAnonymousAccount={false}
              accountDisplayName="Lukas"
              myServerPaymentProfile={undefined}
              savedPaymentTemplate={{}}
              notificationPrefs={defaultNotifPrefs}
              paymentSectionRef={paymentRef}
              onOpenAccount={onOpenAccount}
              onRenameTripMember={vi.fn(async () => undefined)}
              onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
              onSavePaymentProfile={vi.fn(async () => null)}
              onDeletePaymentProfile={vi.fn(async () => undefined)}
              onSetOrVerifyMemberPin={onPin}
              onSaveNotificationPreferences={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );
      expect(screen.getByTestId('update-pin-btn')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('disable-pin-btn'));
      await waitFor(() => {
        expect(onPin).toHaveBeenCalledWith({
          tripId: 'trip_s6',
          memberId: 'm_acct_pin',
          mode: 'disable',
        });
      });
    });

    it('hides Make Admin for guest/PIN members in cloud mode, allows Account members, and uses IBAN-preserving admin-reset wording on account_pin', () => {
      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMembersCard
              trip={{
                id: 'trip_m_s6',
                name: 'Alps',
                baseCurrency: 'EUR',
                isSettled: false,
                adminUids: ['u_creator'],
                allowedUids: ['u_creator', 'u_open', 'u_pin', 'u_acct', 'u_acct_pin'],
                createdAtIso: '2026-12-01T10:00:00.000Z',
                updatedAtIso: '2026-12-01T10:00:00.000Z',
              }}
              members={[
                {
                  id: 'm_creator',
                  nickname: 'Creator',
                  claimedByUids: ['u_creator'],
                  protectionMode: 'account',
                  accountOwnerUid: 'u_creator',
                  isLocked: false,
                  isArchived: false,
                  createdAtIso: '2026-12-01T10:00:00.000Z',
                },
                {
                  id: 'm_open',
                  nickname: 'OpenGuest',
                  claimedByUids: ['u_open'],
                  protectionMode: 'open',
                  accountOwnerUid: null,
                  isLocked: false,
                  isArchived: false,
                  createdAtIso: '2026-12-01T10:00:00.000Z',
                },
                {
                  id: 'm_pin',
                  nickname: 'PinGuest',
                  claimedByUids: ['u_pin'],
                  protectionMode: 'pin',
                  accountOwnerUid: null,
                  isLocked: true,
                  isArchived: false,
                  createdAtIso: '2026-12-01T10:00:00.000Z',
                },
                {
                  id: 'm_acct',
                  nickname: 'AccountMember',
                  claimedByUids: ['u_acct'],
                  protectionMode: 'account',
                  accountOwnerUid: 'u_acct',
                  isLocked: false,
                  isArchived: false,
                  createdAtIso: '2026-12-01T10:00:00.000Z',
                },
                {
                  id: 'm_acct_pin',
                  nickname: 'AccountPinMember',
                  claimedByUids: ['u_acct_pin'],
                  protectionMode: 'account_pin',
                  accountOwnerUid: 'u_acct_pin',
                  isLocked: true,
                  isArchived: false,
                  createdAtIso: '2026-12-01T10:00:00.000Z',
                },
              ]}
              myMemberId="m_creator"
              currentUid="u_creator"
              isAdmin
              isCloudMode
              isReadOnlyDemo={false}
              onAddTripMembersBatch={vi.fn(async () => ({
                addedMembers: [
                  {
                    id: 'm_new',
                    nickname: 'New',
                    claimedByUids: [],
                    protectionMode: 'open' as const,
                    accountOwnerUid: null,
                    isLocked: false,
                    isArchived: false,
                    createdAtIso: '2026-12-01T10:00:00.000Z',
                  },
                ],
                existingMatchedMembers: [],
                updatedAtIso: '2026-12-01T10:00:00.000Z',
              }))}
              onSetMemberAdmin={vi.fn(async () => undefined)}
              onMergeMembers={vi.fn(async () => undefined)}
              onAdminResetMemberPin={vi.fn(async () => undefined)}
              onReleaseMemberClaim={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      // Guest & PIN members get guest-admin-hint, NOT Make Admin
      expect(screen.getByTestId('guest-admin-hint-m_open')).toBeInTheDocument();
      expect(screen.queryByTestId('make-admin-m_open')).not.toBeInTheDocument();
      expect(screen.getByTestId('guest-admin-hint-m_pin')).toBeInTheDocument();
      expect(screen.queryByTestId('make-admin-m_pin')).not.toBeInTheDocument();

      // Account & Account+PIN members DO get Make Admin
      expect(screen.getByTestId('make-admin-m_acct')).toBeInTheDocument();
      expect(screen.getByTestId('make-admin-m_acct_pin')).toBeInTheDocument();

      // Admin Reset PIN includes m_pin and m_acct_pin, excludes m_acct (no PIN)
      expect(screen.getByTestId('admin-reset-pin-m_pin')).toBeInTheDocument();
      expect(screen.getByTestId('admin-reset-pin-m_acct_pin')).toBeInTheDocument();
      expect(screen.queryByTestId('admin-reset-pin-m_acct')).not.toBeInTheDocument();

      // Confirming admin-reset on account_pin explains IBAN remains intact
      fireEvent.click(screen.getByTestId('admin-reset-pin-m_acct_pin'));
      expect(screen.getByText(/IBAN remain intact/i)).toBeInTheDocument();
    });

    it('replaces "Sign up in Profile" with confirmed "Lock this name to my account" CTA for signed-in users on a co-claimed open slot (R1-04)', async () => {
      const onLockSpy = vi.fn(async () => ({
        results: [{ tripId: 'trip_r104', memberId: 'm_shared_open', status: 'upgraded' as const }],
      }));
      render(
        <ThemeProvider>
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              tripId="trip_r104"
              myMember={{
                id: 'm_shared_open',
                nickname: 'Eva',
                claimedByUids: ['u_eva_account', 'u_eva_other_device'],
                protectionMode: 'open',
                accountOwnerUid: null,
                isLocked: false,
                isArchived: false,
                createdAtIso: '2026-12-01T10:00:00.000Z',
              }}
              currentUid="u_eva_account"
              isCloudMode
              isAnonymousAccount={false}
              accountDisplayName="Eva"
              myServerPaymentProfile={undefined}
              savedPaymentTemplate={{}}
              notificationPrefs={{
                addedInvolvingMe: true,
                editedInvolvingMe: true,
                settledWithMe: true,
                allTripActivity: false,
                hideLockScreenAmounts: false,
                mutedTripIds: [],
              }}
              paymentSectionRef={{ current: null }}
              onOpenAccount={vi.fn()}
              onRenameTripMember={vi.fn(async () => undefined)}
              onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
              onSavePaymentProfile={vi.fn(async () => null)}
              onDeletePaymentProfile={vi.fn(async () => undefined)}
              onSetOrVerifyMemberPin={vi.fn(async () => undefined)}
              onLockMyMemberToAccount={onLockSpy}
              onSaveNotificationPreferences={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      // Must NOT tell an already-signed-in user to "Sign up in Profile"
      expect(screen.queryByTestId('trip-protection-upgrade-account-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trip-iban-upgrade-account-btn')).not.toBeInTheDocument();
      expect(screen.getByTestId('trip-protection-lock-account-btn')).toBeInTheDocument();
      expect(screen.getByTestId('trip-iban-lock-account-btn')).toBeInTheDocument();

      // Clicking without checking confirmation shows alert and does not call RPC
      fireEvent.click(screen.getByTestId('trip-protection-lock-account-btn'));
      expect(screen.getByTestId('trip-lock-account-error')).toBeInTheDocument();
      expect(onLockSpy).not.toHaveBeenCalled();

      // Checking confirmation and clicking secondary IBAN CTA also invokes onLockMyMemberToAccount with confirmAccountTakeover: true (R3-04)
      fireEvent.click(screen.getByTestId('trip-lock-account-confirm-checkbox'));
      fireEvent.click(screen.getByTestId('trip-iban-lock-account-btn'));
      await waitFor(() => {
        expect(onLockSpy).toHaveBeenCalledWith('trip_r104', 'm_shared_open', {
          confirmAccountTakeover: true,
        });
      });
      expect(await screen.findByTestId('trip-lock-account-notice')).toBeInTheDocument();
    });

    it('surfaces dedicated localized guidance for shared-pin-not-originator and owned-by-other lock skip reasons (R2-02)', async () => {
      const onLockSpy = vi
        .fn()
        .mockResolvedValueOnce({
          results: [
            {
              tripId: 'trip_r202',
              memberId: 'm_shared_pin',
              status: 'skipped' as const,
              protectionMode: 'pin' as const,
              reason: 'shared-pin-not-originator' as const,
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              tripId: 'trip_r202',
              memberId: 'm_shared_pin',
              status: 'skipped' as const,
              protectionMode: 'account' as const,
              reason: 'owned-by-other' as const,
            },
          ],
        });

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              tripId="trip_r202"
              isCloudMode={true}
              myMember={{
                id: 'm_shared_pin',
                nickname: 'Eva',
                claimedByUids: ['uid_other', 'uid_signed_in'],
                protectionMode: 'pin',
                accountOwnerUid: null,
                isLocked: true,
                isArchived: false,
                createdAtIso: '2026-12-20T10:00:00.000Z',
              }}
              currentUid="uid_signed_in"
              isAnonymousAccount={false}
              accountDisplayName="Eva"
              myServerPaymentProfile={undefined}
              savedPaymentTemplate={{}}
              notificationPrefs={{
                addedInvolvingMe: true,
                editedInvolvingMe: true,
                settledWithMe: true,
                allTripActivity: false,
                hideLockScreenAmounts: false,
                mutedTripIds: [],
              }}
              paymentSectionRef={{ current: null }}
              onOpenAccount={vi.fn()}
              onRenameTripMember={vi.fn(async () => undefined)}
              onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
              onSavePaymentProfile={vi.fn(async () => null)}
              onDeletePaymentProfile={vi.fn(async () => undefined)}
              onSetOrVerifyMemberPin={vi.fn(async () => undefined)}
              onLockMyMemberToAccount={onLockSpy}
              onSaveNotificationPreferences={vi.fn(async () => undefined)}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      fireEvent.click(screen.getByTestId('trip-protection-lock-account-btn'));
      expect(await screen.findByTestId('trip-lock-account-error')).toHaveTextContent(
        /shared PIN set on another device/i,
      );

      fireEvent.click(screen.getByTestId('trip-protection-lock-account-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('trip-lock-account-error')).toHaveTextContent(
          /already locked to another account/i,
        );
      });
    });

    it('keeps lock-account success notice mounted after upgrading to account and shows busy state on IBAN lock CTA (R2-04)', async () => {
      let resolveLock: ((val: {
        results: Array<{
          tripId: string;
          memberId: string;
          status: 'upgraded';
          protectionMode: 'account';
        }>;
      }) => void) | null = null;
      const onLockSpy = vi.fn(
        () =>
          new Promise<{
            results: Array<{
              tripId: string;
              memberId: string;
              status: 'upgraded';
              protectionMode: 'account';
            }>;
          }>((resolve) => {
            resolveLock = resolve;
          }),
      );

      const baseProps = {
        tripId: 'trip_r204',
        isCloudMode: true,
        currentUid: 'uid_signed_in',
        isAnonymousAccount: false,
        accountDisplayName: 'Eva',
        myServerPaymentProfile: undefined,
        savedPaymentTemplate: {},
        notificationPrefs: {
          addedInvolvingMe: true,
          editedInvolvingMe: true,
          settledWithMe: true,
          allTripActivity: false,
          hideLockScreenAmounts: false,
          mutedTripIds: [],
        },
        paymentSectionRef: { current: null },
        onOpenAccount: vi.fn(),
        onRenameTripMember: vi.fn(async () => undefined),
        onUpdateGlobalDisplayName: vi.fn(async () => undefined),
        onSavePaymentProfile: vi.fn(async () => null),
        onDeletePaymentProfile: vi.fn(async () => undefined),
        onSetOrVerifyMemberPin: vi.fn(async () => undefined),
        onLockMyMemberToAccount: onLockSpy,
        onSaveNotificationPreferences: vi.fn(async () => undefined),
      };

      const openMember = {
        id: 'm_solo_open',
        nickname: 'Eva',
        claimedByUids: ['uid_signed_in'],
        protectionMode: 'open' as const,
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-12-20T10:00:00.000Z',
      };

      const { rerender } = render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard {...baseProps} myMember={openMember} />
          </I18nProvider>
        </ThemeProvider>,
      );

      // Clicking secondary IBAN CTA shows busy on IBAN button and disables sibling protection button
      const ibanBtn = screen.getByTestId('trip-iban-lock-account-btn');
      fireEvent.click(ibanBtn);
      expect(ibanBtn).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByTestId('trip-protection-lock-account-btn')).toBeDisabled();

      // Simulate refresh upgrading member to 'account' right as lock RPC resolves
      resolveLock!({
        results: [
          {
            tripId: 'trip_r204',
            memberId: 'm_solo_open',
            status: 'upgraded',
            protectionMode: 'account',
          },
        ],
      });
      rerender(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <TripMySettingsCard
              {...baseProps}
              myMember={{
                ...openMember,
                protectionMode: 'account',
                accountOwnerUid: 'uid_signed_in',
              }}
            />
          </I18nProvider>
        </ThemeProvider>,
      );

      // Even though the lock button unmounted after upgrading to 'account', the success notice MUST remain visible
      expect(screen.queryByTestId('trip-protection-lock-account-btn')).not.toBeInTheDocument();
      expect(await screen.findByTestId('trip-lock-account-notice')).toBeInTheDocument();
    });
  });
});
