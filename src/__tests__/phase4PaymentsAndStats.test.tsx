import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { decode as bysquareDecode } from 'bysquare';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as paymentsDomain from '../domain/payments';
import { BalancesView } from '../components/BalancesView';
import { PaymentModal } from '../components/PaymentModal';
import { StatsView } from '../components/StatsView';
import { TripSettingsPanel } from '../components/TripSettingsPanel';
import { computeTripStats } from '../domain/stats/tripStats';
import type { Expense, Locale, TripMember } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { cacheFxRate, wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  SyncEngineError,
  SyncProvider,
  type TripRepository,
} from '../sync';
import { ThemeProvider } from '../theme/ThemeContext';

const SK_IBAN = 'SK3112000000198742637541';
const SK_IBAN_BAD_MOD97 = 'SK8911000000002612345678';
const CZ_IBAN = 'CZ6508000000192000145399';
const CH_IBAN = 'CH9300762011623852957';
const DE_IBAN = 'DE89370400440532013000';
const TWINT_PHONE = '+41791234567';

function renderWithProviders(
  repo: TripRepository,
  element: ReturnType<typeof createElement>,
  locale: Locale = 'en',
) {
  return render(
    createElement(ThemeProvider, {
      initialTheme: 'light',
      children: createElement(I18nProvider, {
        initialLocale: locale,
        children: createElement(SyncProvider, {
          repository: repo,
          children: element,
        }),
      }),
    }),
  );
}

function buildExpense(
  overrides: Partial<Expense> & { tripId: string; payerMemberId: string },
): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_p4_default';
  const baseAmountMinor = rest.baseAmountMinor ?? 6000;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Mountain Hut Dinner',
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

describe('Phase 4 — Payment Profiles, PaymentModal & Expert Statistics (StatsView)', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. localRepository: savePaymentProfile, getSavedPaymentTemplate, deletePaymentProfile
  // =========================================================================
  describe('localRepository payment profile persistence & access control', () => {
    it('validates Mod-97 IBAN, BIC, revtag, and TWINT phone formats with VALIDATION_ERROR', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_owner' });
      const created = await repo.createTrip({
        name: 'Validation Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;

      // Invalid Mod-97 IBAN (allowlisted synthetic bad-checksum IBAN)
      await expect(
        repo.savePaymentProfile(created.trip.id, adam.id, { iban: SK_IBAN_BAD_MOD97 }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // Invalid BIC
      await expect(
        repo.savePaymentProfile(created.trip.id, adam.id, { bic: '1234' }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // Invalid Revolut revtag (invalid chars / too short)
      await expect(
        repo.savePaymentProfile(created.trip.id, adam.id, { revtag: '@a!' }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );

      // Invalid TWINT phone (non-Swiss / too short)
      await expect(
        repo.savePaymentProfile(created.trip.id, adam.id, { twintPhone: '+4912345' }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'VALIDATION_ERROR',
      );
    });

    it('persists claimed-owner payment profile + reusable saved template, allows unclaimed-admin prefill, rejects admin overwrite of claimed member with PERMISSION_DENIED, and deletes cleanly', async () => {
      const adminRepo = createLocalRepository({ uidOverride: 'uid_admin' });
      const created = await adminRepo.createTrip({
        name: 'Access Control Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin', 'Michal'],
      });
      const ws1 = await adminRepo.getTripWorkspace(created.trip.id);
      const adam = ws1.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws1.members.find((m) => m.nickname === 'Martin')!;
      const michal = ws1.members.find((m) => m.nickname === 'Michal')!;

      // 1) Claimed owner saves their own payment profile -> persists template
      const savedOwner = await adminRepo.savePaymentProfile(created.trip.id, adam.id, {
        iban: 'sk31 1200 0000 1987 4263 7541',
        holderName: 'Adam Kovac',
        bic: 'tatrskbx',
        revtag: '@adam_ski',
        twintPhone: TWINT_PHONE,
      });
      expect(savedOwner).not.toBeNull();
      expect(savedOwner?.configuredByOwner).toBe(true);
      expect(savedOwner?.iban).toBe(SK_IBAN);
      expect(savedOwner?.bic).toBe('TATRSKBX');
      expect(savedOwner?.revtag).toBe('adam_ski');
      expect(savedOwner?.twintPhone).toBe(TWINT_PHONE);

      const template = await adminRepo.getSavedPaymentTemplate();
      expect(template).toEqual({
        iban: SK_IBAN,
        holderName: 'Adam Kovac',
        bic: 'TATRSKBX',
        revtag: 'adam_ski',
        twintPhone: TWINT_PHONE,
      });

      // 2) Admin CANNOT pre-fill an UNCLAIMED member (Martin) -> strictly PERMISSION_DENIED (owner-only!)
      await expect(
        adminRepo.savePaymentProfile(created.trip.id, martin.id, {
          iban: CZ_IBAN,
          holderName: 'Martin Novak',
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED',
      );
      expect((await adminRepo.getSavedPaymentTemplate()).iban).toBe(SK_IBAN);

      // 3) Another user joins and claims Michal
      const michalRepo = createLocalRepository({ uidOverride: 'uid_michal' });
      await michalRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: michal.id,
      });
      await michalRepo.savePaymentProfile(created.trip.id, michal.id, {
        iban: DE_IBAN,
        holderName: 'Michal Real',
      });

      // 4) Admin tries to overwrite or delete Michal's (now claimed) payment profile -> PERMISSION_DENIED
      await expect(
        adminRepo.savePaymentProfile(created.trip.id, michal.id, {
          iban: SK_IBAN,
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED',
      );
      await expect(
        adminRepo.deletePaymentProfile(created.trip.id, michal.id),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED',
      );

      // 5) Owner deletes their own payment profile -> removed from workspace
      await adminRepo.deletePaymentProfile(created.trip.id, adam.id);
      const wsAfterDelete = await adminRepo.getTripWorkspace(created.trip.id);
      expect(wsAfterDelete.paymentProfiles[adam.id]).toBeUndefined();
      // Michal's profile remains intact
      expect(wsAfterDelete.paymentProfiles[michal.id]?.iban).toBe(DE_IBAN);

      // 6) Claimed owner saving all-empty fields deletes their own profile and returns null
      const clearedMichal = await michalRepo.savePaymentProfile(created.trip.id, michal.id, {
        iban: '   ',
      });
      expect(clearedMichal).toBeNull();
      const wsAfterClear = await adminRepo.getTripWorkspace(created.trip.id);
      expect(wsAfterClear.paymentProfiles[michal.id]).toBeUndefined();
    });

    it('rejects path-traversal memberId in savePaymentProfile and deletePaymentProfile (#58 MEDIUM-3)', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_owner' });
      const created = await repo.createTrip({
        name: 'Path Traversal Guard Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });

      await expect(
        repo.savePaymentProfile(created.trip.id, 'x/../../subgroups/sg_1', {
          iban: SK_IBAN,
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'INVALID_INPUT',
      );

      await expect(
        repo.deletePaymentProfile(created.trip.id, 'x/../../subgroups/sg_1'),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'INVALID_INPUT',
      );
    });

    it('clears admin-prefilled !configuredByOwner profile on joinTrip and guards mergeMembers against IBAN hijack (#58 HIGH-1 & HIGH-2)', async () => {
      const adminRepo = createLocalRepository({ uidOverride: 'uid_admin' });
      const created = await adminRepo.createTrip({
        name: 'Hijack Defense Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Tomas', 'UnclaimedTarget', 'UnclaimedDup', 'ClaimedA', 'ClaimedB'],
      });
      const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
      const tomas = ws0.members.find((m) => m.nickname === 'Tomas')!;
      const unclaimedTarget = ws0.members.find((m) => m.nickname === 'UnclaimedTarget')!;
      const unclaimedDup = ws0.members.find((m) => m.nickname === 'UnclaimedDup')!;
      const claimedA = ws0.members.find((m) => m.nickname === 'ClaimedA')!;
      const claimedB = ws0.members.find((m) => m.nickname === 'ClaimedB')!;

      // HIGH-2: Admin is strictly blocked from pre-filling unclaimed Tomas or UnclaimedTarget
      await expect(
        adminRepo.savePaymentProfile(created.trip.id, tomas.id, {
          iban: SK_IBAN,
          holderName: 'Admin Prefill',
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED',
      );

      const tomasRepo = createLocalRepository({ uidOverride: 'uid_tomas' });
      await tomasRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: tomas.id,
      });
      expect(
        (await adminRepo.getTripWorkspace(created.trip.id)).paymentProfiles[tomas.id],
      ).toBeUndefined();

      // HIGH-1 Case A: Merging claimed Tomas into UnclaimedTarget leaves no spoofed target profile
      await adminRepo.mergeMembers(created.trip.id, tomas.id, unclaimedTarget.id);
      expect(
        (await adminRepo.getTripWorkspace(created.trip.id)).paymentProfiles[unclaimedTarget.id],
      ).toBeUndefined();

      // HIGH-1 Case B: Merging an unclaimed duplicate into a claimed owner preserves configuredByOwner: true
      const claimedARepo = createLocalRepository({ uidOverride: 'uid_claimed_a' });
      await claimedARepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: claimedA.id,
      });
      await claimedARepo.savePaymentProfile(created.trip.id, claimedA.id, {
        iban: DE_IBAN,
        holderName: 'Owner A',
      });
      await adminRepo.mergeMembers(created.trip.id, unclaimedDup.id, claimedA.id);
      expect(
        (await adminRepo.getTripWorkspace(created.trip.id)).paymentProfiles[claimedA.id],
      ).toMatchObject({
        iban: DE_IBAN,
        configuredByOwner: true,
      });

      // P0 Fix (F-005): Merging a differently claimed member (ClaimedB) into ClaimedA is rejected to prevent cross-owner IBAN hijack
      const claimedBRepo = createLocalRepository({ uidOverride: 'uid_claimed_b' });
      await claimedBRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: claimedB.id,
      });
      await expect(
        adminRepo.mergeMembers(created.trip.id, claimedB.id, claimedA.id),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(
        (await adminRepo.getTripWorkspace(created.trip.id)).paymentProfiles[claimedA.id],
      ).toMatchObject({
        iban: DE_IBAN,
        configuredByOwner: true,
      });
    });
  });

  // =========================================================================
  // 2. TripSettingsPanel: save, anonymous sync nudge, prefill, clear
  // =========================================================================
  describe('TripSettingsPanel payment setup UX', () => {
    it('saves payment profile, shows anonymous sync nudge, prefills from saved template, and clears details', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Settings Payment Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      window.location.hash = `#/t/${created.trip.id}`;

      renderWithProviders(repo, createElement(TripSettingsPanel), 'en');

      const ibanInput = (await screen.findByTestId('payment-iban-input')) as HTMLInputElement;
      const holderInput = screen.getByTestId('payment-holder-input');
      const bicInput = screen.getByTestId('payment-bic-input');
      const revtagInput = screen.getByTestId('payment-revtag-input');
      const twintInput = screen.getByTestId('payment-twint-input');

      // Revtag input prevents mobile auto-capitalization/autocorrect and allows pasting full revolut.me URLs
      expect(revtagInput).toHaveAttribute('autocapitalize', 'none');
      expect(revtagInput).toHaveAttribute('autocorrect', 'off');
      expect(revtagInput).toHaveAttribute('maxlength', '120');

      // Wait for initial workspace sync effects to settle (first-time inline payment form is visible immediately)
      await waitFor(() => {
        expect(screen.getByTestId('save-also-global-checkbox')).toBeInTheDocument();
      });

      // Enter invalid Mod-97 IBAN first to verify error notice
      fireEvent.change(ibanInput, { target: { value: SK_IBAN_BAD_MOD97 } });
      await waitFor(() => {
        expect(ibanInput.value).toBe(SK_IBAN_BAD_MOD97);
      });
      fireEvent.click(screen.getByTestId('save-payment-profile-btn'));
      expect(await screen.findByTestId('payment-profile-error')).toBeInTheDocument();

      // Enter valid payment details (including a pasted full revolut.me URL) and save (save-also-global-checkbox is checked by default)
      fireEvent.change(ibanInput, { target: { value: SK_IBAN } });
      fireEvent.change(holderInput, { target: { value: 'Adam Kovac' } });
      fireEvent.change(bicInput, { target: { value: 'TATRSKBX' } });
      fireEvent.change(revtagInput, { target: { value: 'https://revolut.me/adam_trip/' } });
      fireEvent.change(twintInput, { target: { value: TWINT_PHONE } });
      fireEvent.click(screen.getByTestId('save-payment-profile-btn'));

      expect(await screen.findByTestId('payment-profile-notice')).toBeInTheDocument();
      // Synced with global template -> badge & owner "Test my Revolut link" action are shown
      expect(await screen.findByTestId('trip-global-payment-synced-badge')).toBeInTheDocument();
      const tripGlobalRevolutTestLink = screen.getByTestId(
        'trip-global-test-revolut-link',
      ) as HTMLAnchorElement;
      expect(tripGlobalRevolutTestLink.href).toBe('https://revolut.me/adam_trip');
      expect(tripGlobalRevolutTestLink.getAttribute('rel')).toBe('noopener noreferrer');
      expect(tripGlobalRevolutTestLink).toHaveAccessibleName(/opens in a new tab/i);

      // Clear payment profile for this trip (2-step InlineConfirm) -> saved global template remains available in Custom mode for prefill
      fireEvent.click(screen.getByTestId('clear-payment-profile-btn'));
      fireEvent.click(await screen.findByTestId('confirm-clear-payment-profile-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('apply-global-payment-to-trip-btn')).toBeInTheDocument();
        expect(screen.getByTestId('payment-profile-notice')).toHaveTextContent(
          'Payment details cleared.',
        );
        expect(screen.queryByTestId('trip-global-payment-synced-badge')).not.toBeInTheDocument();
      });

      // Switch to Custom details for this trip -> prefill from saved template restores saved values
      fireEvent.click(screen.getByTestId('payment-mode-custom'));
      const prefillBtn = await screen.findByTestId('prefill-payment-profile-btn');
      fireEvent.click(prefillBtn);
      await waitFor(() => {
        expect((screen.getByTestId('payment-iban-input') as HTMLInputElement).value).toBe(SK_IBAN);
        expect((screen.getByTestId('payment-revtag-input') as HTMLInputElement).value).toBe(
          'adam_trip',
        );
        expect((screen.getByTestId('payment-twint-input') as HTMLInputElement).value).toBe(
          TWINT_PHONE,
        );
      });

      // Live in-form "Test my Revolut link" tracks unsaved edits and hides when field is cleared
      const customRevtagInput = screen.getByTestId('payment-revtag-input');
      expect((screen.getByTestId('trip-test-revolut-link') as HTMLAnchorElement).href).toBe(
        'https://revolut.me/adam_trip',
      );
      fireEvent.change(customRevtagInput, { target: { value: '@adam_fixed' } });
      const liveTestLink = screen.getByTestId('trip-test-revolut-link') as HTMLAnchorElement;
      expect(liveTestLink.href).toBe('https://revolut.me/adam_fixed');
      expect(liveTestLink).toHaveAccessibleName(/opens in a new tab/i);
      fireEvent.change(customRevtagInput, { target: { value: '' } });
      expect(screen.queryByTestId('trip-test-revolut-link')).not.toBeInTheDocument();

      // Open Global Account layer -> 4B Apple-Wallet summary renders first (with owner Revolut test link) -> click Edit -> saving shows anonymous sync nudge
      fireEvent.click(screen.getByTestId('open-global-account-btn'));
      expect(await screen.findByTestId('wallet-payment-summary')).toBeInTheDocument();
      const walletRevolutTestLink = screen.getByTestId(
        'wallet-test-revolut-link',
      ) as HTMLAnchorElement;
      expect(walletRevolutTestLink.href).toBe('https://revolut.me/adam_trip');
      expect(walletRevolutTestLink.getAttribute('rel')).toBe('noopener noreferrer');
      expect(walletRevolutTestLink).toHaveAccessibleName(/opens in a new tab/i);
      fireEvent.click(screen.getByTestId('wallet-edit-payments-btn'));
      const saveGlobalBtn = await screen.findByTestId('save-global-payments-btn');
      fireEvent.click(saveGlobalBtn);
      expect(await screen.findByTestId('wallet-payment-summary')).toBeInTheDocument();
      expect(await screen.findByTestId('payment-sync-nudge')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('payment-sync-nudge-dismiss-btn'));
      expect(screen.queryByTestId('payment-sync-nudge')).not.toBeInTheDocument();
    });
  });

  // =========================================================================
  // 3. PaymentModal via BalancesView
  // =========================================================================
  describe('PaymentModal via BalancesView', () => {
    it('shows empty state when recipient has no saved payment details and triggers onOpenSettings', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Empty Pay Profile Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws.members.find((m) => m.nickname === 'Martin')!;

      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_empty_pay',
          tripId: created.trip.id,
          payerMemberId: martin.id,
          baseAmountMinor: 4000,
          originalAmountMinor: 4000,
          splitInputs: { [adam.id]: 1, [martin.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 2000, [martin.id]: 2000 },
        }),
      );
      window.location.hash = `#/t/${created.trip.id}`;

      const onOpenSettings = vi.fn();
      renderWithProviders(repo, createElement(BalancesView, { onOpenSettings }), 'en');

      const payBtn = await screen.findByTestId(`pay-transfer-${adam.id}-${martin.id}`);
      fireEvent.click(payBtn);

      expect(await screen.findByTestId('payment-modal')).toBeInTheDocument();
      expect(screen.getByTestId('payment-modal-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-modal-open-settings')).not.toBeInTheDocument();

      const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });
      try {
        const askBtn = screen.getByTestId('payment-modal-request-details');
        expect(askBtn).toHaveTextContent('Request payment details');
        fireEvent.click(askBtn);
        expect(await screen.findByTestId('payment-request-details-notice')).toBeInTheDocument();
        expect(writeTextSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (origClipboard) {
          Object.defineProperty(navigator, 'clipboard', origClipboard);
        } else {
          delete (navigator as unknown as { clipboard?: unknown }).clipboard;
        }
      }
    });

    it('renders Slovak PAY by square SVG QR, switches to SEPA EPC tab, shows Revolut deep link + TWINT cached CHF preview, and records 1-tap Mark as Paid', async () => {
      await cacheFxRate({
        fromCurrency: 'EUR',
        toCurrency: 'CHF',
        rate: 0.94,
        rateDate: '2026-11-28',
      });

      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Tatry Ski Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws.members.find((m) => m.nickname === 'Martin')!;

      const martinRepo = createLocalRepository({ uidOverride: 'uid_martin_sk' });
      await martinRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martin.id,
      });
      await martinRepo.savePaymentProfile(created.trip.id, martin.id, {
        iban: SK_IBAN,
        holderName: 'Martin Horak',
        bic: 'TATRSKBX',
        revtag: '@martin_sk',
        twintPhone: TWINT_PHONE,
      });

      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_sk_pay',
          tripId: created.trip.id,
          payerMemberId: martin.id,
          baseAmountMinor: 10000,
          originalAmountMinor: 10000,
          splitInputs: { [adam.id]: 1, [martin.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 5000, [martin.id]: 5000 },
        }),
      );
      window.location.hash = `#/t/${created.trip.id}`;

      renderWithProviders(repo, createElement(BalancesView), 'en');

      fireEvent.click(await screen.findByTestId(`pay-transfer-${adam.id}-${martin.id}`));
      expect(await screen.findByTestId('payment-modal')).toBeInTheDocument();

      // Slovak PAY by square SVG QR rendered by default
      const qrImg = await screen.findByTestId('payment-qr-img');
      expect(qrImg.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
      expect(qrImg.getAttribute('data-qr-mode')).toBe('domestic');
      expect(screen.getByTestId('qr-tab-domestic')).toHaveAttribute('aria-selected', 'true');

      // Switch to SEPA EPC QR tab
      fireEvent.click(screen.getByTestId('qr-tab-sepa'));
      await waitFor(() => {
        expect(screen.getByTestId('qr-tab-sepa')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTestId('payment-qr-img')).toHaveAttribute('data-qr-mode', 'sepa');
      });

      // Payment note includes brand first + payer before trip, and Copy Note copies it cleanly
      const expectedNote = 'RozdelMudro: Adam - Tatry Ski Trip';
      expect(screen.getByTestId('payment-note-display')).toHaveTextContent(expectedNote);

      // Verify distinct accessible names (srContext) on repeated Copy Note buttons across IBAN & TWINT before click
      expect(screen.getByTestId('payment-copy-note')).toHaveAccessibleName(
        /Copy Note.*Bank Transfer \/ QR Code/i,
      );
      expect(screen.getByTestId('payment-twint-copy-note')).toHaveAccessibleName(
        /Copy Note.*Swiss TWINT/i,
      );

      const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });
      try {
        fireEvent.click(screen.getByTestId('payment-copy-note'));
        await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith(expectedNote));

        // Revolut deep link with rel="noopener noreferrer", ISO minor-unit query params, and manual copy fallbacks
        const revolutLink = screen.getByTestId('payment-revolut-link') as HTMLAnchorElement;
        expect(revolutLink.href).toBe(
          'https://revolut.me/martin_sk?currency=EUR&amount=5000&note=RozdelMudro%3A%20Adam%20-%20Tatry%20Ski%20Trip',
        );
        expect(revolutLink.getAttribute('rel')).toBe('noopener noreferrer');
        expect(revolutLink.getAttribute('target')).toBe('_blank');
        expect(revolutLink).toHaveAccessibleName(/opens in a new tab/i);

        expect(screen.getByTestId('payment-revolut-tag-display')).toHaveTextContent('@martin_sk');
        expect(screen.getByTestId('payment-revolut-note-display')).toHaveTextContent(expectedNote);
        const revolutProfileLink = screen.getByTestId(
          'payment-revolut-profile-link',
        ) as HTMLAnchorElement;
        expect(revolutProfileLink.href).toBe('https://revolut.me/martin_sk');
        expect(revolutProfileLink.getAttribute('rel')).toBe('noopener noreferrer');
        expect(revolutProfileLink).toHaveAccessibleName(/opens in a new tab/i);
        expect(screen.getByTestId('payment-revolut-copy-note')).toHaveAccessibleName(
          /Copy Note.*Revolut/i,
        );
        writeTextSpy.mockClear();
        fireEvent.click(screen.getByTestId('payment-revolut-copy-revtag'));
        await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith('@martin_sk'));
        writeTextSpy.mockClear();
        fireEvent.click(screen.getByTestId('payment-revolut-copy-amount'));
        await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith('50.00'));

        // Swiss TWINT helper + cached ECB CHF conversion preview + payment note + Copy Note button
        expect(screen.getByTestId('payment-section-twint')).toBeInTheDocument();
        expect(screen.getByTestId('payment-twint-phone-display')).toHaveTextContent('+41 79 123 45 67');
        expect(screen.getByTestId('payment-twint-note-display')).toHaveTextContent(expectedNote);
        writeTextSpy.mockClear();
        fireEvent.click(screen.getByTestId('payment-twint-copy-note'));
        await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith(expectedNote));
        const chfPreview = await screen.findByTestId('payment-twint-chf-preview');
        expect(chfPreview).toHaveTextContent('47.00');
        expect(chfPreview).toHaveTextContent('2026-11-28');
      } finally {
        if (origClipboard) {
          Object.defineProperty(navigator, 'clipboard', origClipboard);
        } else {
          delete (navigator as unknown as { clipboard?: unknown }).clipboard;
        }
      }

      // After copying, accessible names retain section srContext alongside copied state
      expect(screen.getByTestId('payment-copy-note')).toHaveAccessibleName(
        /Note copied.*Bank Transfer \/ QR Code/i,
      );
      expect(screen.getByTestId('payment-twint-copy-note')).toHaveAccessibleName(
        /Note copied.*Swiss TWINT/i,
      );

      // 1-tap Mark as Paid records settlement, closes modal, shows 3s inline Undo row, then All Settled
      fireEvent.click(screen.getByTestId('payment-modal-mark-paid'));
      await waitFor(() => {
        expect(screen.queryByTestId('payment-modal')).not.toBeInTheDocument();
      });
      expect(await screen.findByTestId(`settled-row-${adam.id}-${martin.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId('balances-all-settled')).not.toBeInTheDocument();
      expect(
        await screen.findByTestId('balances-all-settled', {}, { timeout: 5000 }),
      ).toBeInTheDocument();
    }, 10_000);

    it('renders Czech SPAYD QR with non-CZK warning in an EUR trip', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Prague Weekend',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Petra'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const petra = ws.members.find((m) => m.nickname === 'Petra')!;

      const petraRepo = createLocalRepository({ uidOverride: 'uid_petra_cz' });
      await petraRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: petra.id,
      });
      await petraRepo.savePaymentProfile(created.trip.id, petra.id, {
        iban: CZ_IBAN,
        holderName: 'Petra Novakova',
      });
      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_cz_pay',
          tripId: created.trip.id,
          payerMemberId: petra.id,
          baseAmountMinor: 6000,
          originalAmountMinor: 6000,
          splitInputs: { [adam.id]: 1, [petra.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 3000, [petra.id]: 3000 },
        }),
      );
      window.location.hash = `#/t/${created.trip.id}`;

      renderWithProviders(repo, createElement(BalancesView), 'en');
      fireEvent.click(await screen.findByTestId(`pay-transfer-${adam.id}-${petra.id}`));

      const qrImg = await screen.findByTestId('payment-qr-img');
      expect(qrImg.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
      expect(screen.getByTestId('payment-cz-currency-warning')).toBeInTheDocument();
    });

    it('encodes exact SK PAY by square and CZ SPAYD smart-budgeted notes, freezes names at mount, handles emoji surrogates on SEPA QR, and omits missing payer fallback from notes', async () => {
      const renderQrSpy = vi.spyOn(paymentsDomain, 'renderQrSvgDataUrl');
      try {
        // 1. Slovak PAY by square decodes exact ASCII note; switching to SEPA EPC shows UTF-8 note
        const skRender = render(
          <I18nProvider initialLocale="sk">
            <PaymentModal
              transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 4250 }}
              fromMemberName="Ján Kováč"
              toMemberName="Petra"
              tripName="Lyžovačka Jasná 2026"
              baseCurrency="EUR"
              recipientProfile={{
                memberId: 'm2',
                iban: SK_IBAN,
                holderName: 'Petra Nováková',
                configuredByOwner: true,
                updatedAtIso: '2026-12-15T10:00:00.000Z',
              }}
              onClose={() => undefined}
              onMarkPaid={async () => undefined}
            />
          </I18nProvider>,
        );

        await screen.findByTestId('payment-qr-img');
        expect(screen.getByTestId('payment-note-display')).toHaveTextContent(
          'RozdelMudro: Jan Kovac - Lyzovacka Jasna 2026',
        );
        const skPayload = renderQrSpy.mock.calls.at(-1)?.[0];
        expect(typeof skPayload).toBe('string');
        const decodedSk = bysquareDecode(skPayload as string);
        expect(decodedSk.payments[0]?.paymentNote).toBe(
          'RozdelMudro: Jan Kovac - Lyzovacka Jasna 2026',
        );

        // Switching to SEPA EPC shows full UTF-8 note matching the BCD payload
        fireEvent.click(screen.getByTestId('qr-tab-sepa'));
        await waitFor(() => {
          expect(screen.getByTestId('payment-note-display')).toHaveTextContent(
            'RozdelMudro: Ján Kováč - Lyžovačka Jasná 2026',
          );
        });

        // Renaming payer, recipient, or trip live while modal stays open does NOT swap the frozen note/QR;
        // clicking Refresh QR (after a profile change) atomically updates the frozen names too.
        skRender.rerender(
          <I18nProvider initialLocale="sk">
            <PaymentModal
              transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 4250 }}
              fromMemberName="Iné Meno"
              toMemberName="Petra Premenovaná"
              tripName="Iný Výlet"
              baseCurrency="EUR"
              recipientProfile={{
                memberId: 'm2',
                iban: SK_IBAN,
                holderName: 'Petra Nováková',
                bic: 'TATRSKBX',
                configuredByOwner: true,
                updatedAtIso: '2026-12-15T10:05:00.000Z',
              }}
              onClose={() => undefined}
              onMarkPaid={async () => undefined}
            />
          </I18nProvider>,
        );
        expect(screen.getByTestId('payment-note-display')).toHaveTextContent(
          'RozdelMudro: Ján Kováč - Lyžovačka Jasná 2026',
        );
        expect(screen.getByTestId('payment-modal')).toHaveTextContent('Ján Kováč → Petra');

        // Refresh QR updates both frozen profile and frozen names together
        fireEvent.click(screen.getByTestId('payment-modal-refresh-qr-btn'));
        await waitFor(() => {
          expect(screen.getByTestId('payment-note-display')).toHaveTextContent(
            'RozdelMudro: Iné Meno - Iný Výlet',
          );
        });
        expect(screen.getByTestId('payment-modal')).toHaveTextContent(
          'Iné Meno → Petra Premenovaná',
        );
        skRender.unmount();

        // 2. Czech SPAYD encodes exact <= 60-char smart-budgeted note and displays it 1:1
        renderQrSpy.mockClear();
        const czRender = render(
          <I18nProvider initialLocale="cs">
            <PaymentModal
              transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 12000 }}
              fromMemberName="Martin K."
              toMemberName="Petra"
              tripName="Silvestrovská lyžovačka vo Vysokých Tatrách s celou partiou 2026"
              baseCurrency="CZK"
              recipientProfile={{
                memberId: 'm2',
                iban: CZ_IBAN,
                holderName: 'Petra Nováková',
                configuredByOwner: true,
                updatedAtIso: '2026-12-15T10:00:00.000Z',
              }}
              onClose={() => undefined}
              onMarkPaid={async () => undefined}
            />
          </I18nProvider>,
        );
        await screen.findByTestId('payment-qr-img');
        const expectedCzNote = 'RozdelMudro: Martin K. - Silvestrovska lyzovacka vo Vysokych';
        expect(screen.getByTestId('payment-note-display')).toHaveTextContent(expectedCzNote);
        const czPayload = renderQrSpy.mock.calls.at(-1)?.[0] as string;
        expect(czPayload).toContain(`*MSG:${expectedCzNote}*`);
        czRender.unmount();

        // 3. 40-code-point emoji payer on DE SEPA EUR IBAN renders QR cleanly (zero URIError crash)
        const emojiRender = render(
          <I18nProvider initialLocale="en">
            <PaymentModal
              transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
              fromMemberName={`a${'\u{1F3D4}'.repeat(39)}`}
              toMemberName="Hannah"
              tripName="Alps"
              baseCurrency="EUR"
              recipientProfile={{
                memberId: 'm2',
                iban: DE_IBAN,
                holderName: 'Hannah Weber',
                configuredByOwner: true,
                updatedAtIso: '2026-12-15T10:00:00.000Z',
              }}
              onClose={() => undefined}
              onMarkPaid={async () => undefined}
            />
          </I18nProvider>,
        );
        expect(await screen.findByTestId('payment-qr-img')).toBeInTheDocument();
        expect(screen.queryByTestId('payment-qr-error')).not.toBeInTheDocument();
        emojiRender.unmount();

        // 4. Bidi/whitespace-only payer omits default "Member" fallback from bank note
        const emptyPayerRender = render(
          <I18nProvider initialLocale="en">
            <PaymentModal
              transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
              fromMemberName={'\u202E   '}
              toMemberName="Hannah"
              tripName="Alps 2026"
              baseCurrency="EUR"
              recipientProfile={{
                memberId: 'm2',
                iban: DE_IBAN,
                holderName: 'Hannah Weber',
                configuredByOwner: true,
                updatedAtIso: '2026-12-15T10:00:00.000Z',
              }}
              onClose={() => undefined}
              onMarkPaid={async () => undefined}
            />
          </I18nProvider>,
        );
        await screen.findByTestId('payment-qr-img');
        expect(screen.getByTestId('payment-note-display')).toHaveTextContent(
          'RozdelMudro: Alps 2026',
        );
        emptyPayerRender.unmount();
      } finally {
        renderQrSpy.mockRestore();
      }
    });

    it('shows non-EEA SEPA missing-BIC note for CH IBAN without BIC, and non-EUR SEPA note for DE IBAN in CHF trip', async () => {
      // Case A: CH IBAN without BIC in EUR trip -> payment-sepa-bic-required-note
      const repoA = createLocalRepository({ uidOverride: 'uid_adam' });
      const tripA = await repoA.createTrip({
        name: 'Swiss EUR Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Lukas'],
      });
      const wsA = await repoA.getTripWorkspace(tripA.trip.id);
      const adamA = wsA.members.find((m) => m.nickname === 'Adam')!;
      const lukasA = wsA.members.find((m) => m.nickname === 'Lukas')!;

      const lukasRepo = createLocalRepository({ uidOverride: 'uid_lukas_ch' });
      await lukasRepo.joinTrip({
        tripId: tripA.trip.id,
        inviteSecret: tripA.inviteSecret,
        memberId: lukasA.id,
      });
      await lukasRepo.savePaymentProfile(tripA.trip.id, lukasA.id, {
        iban: CH_IBAN,
        holderName: 'Lukas Meier',
      });
      await repoA.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_ch_nobc',
          tripId: tripA.trip.id,
          payerMemberId: lukasA.id,
          baseAmountMinor: 8000,
          originalAmountMinor: 8000,
          splitInputs: { [adamA.id]: 1, [lukasA.id]: 1 },
          splitsBaseMinorUnits: { [adamA.id]: 4000, [lukasA.id]: 4000 },
        }),
      );
      window.location.hash = `#/t/${tripA.trip.id}`;

      const viewA = renderWithProviders(repoA, createElement(BalancesView), 'en');
      fireEvent.click(await screen.findByTestId(`pay-transfer-${adamA.id}-${lukasA.id}`));
      expect(await screen.findByTestId('payment-sepa-bic-required-note')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-qr-img')).not.toBeInTheDocument();
      viewA.unmount();

      // Case B: DE IBAN in CHF trip -> payment-sepa-eur-only-note
      await closeLocalRepositoryDb();
      await wipeAllLocalData();

      const repoB = createLocalRepository({ uidOverride: 'uid_adam' });
      const tripB = await repoB.createTrip({
        name: 'Zermatt CHF Trip',
        baseCurrency: 'CHF',
        creatorNickname: 'Adam',
        initialMemberNames: ['Hannah'],
      });
      const wsB = await repoB.getTripWorkspace(tripB.trip.id);
      const adamB = wsB.members.find((m) => m.nickname === 'Adam')!;
      const hannahB = wsB.members.find((m) => m.nickname === 'Hannah')!;

      const hannahRepo = createLocalRepository({ uidOverride: 'uid_hannah_de' });
      await hannahRepo.joinTrip({
        tripId: tripB.trip.id,
        inviteSecret: tripB.inviteSecret,
        memberId: hannahB.id,
      });
      await hannahRepo.savePaymentProfile(tripB.trip.id, hannahB.id, {
        iban: DE_IBAN,
        holderName: 'Hannah Weber',
      });
      await repoB.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_de_chf',
          tripId: tripB.trip.id,
          payerMemberId: hannahB.id,
          originalCurrency: 'CHF',
          baseAmountMinor: 10000,
          originalAmountMinor: 10000,
          splitInputs: { [adamB.id]: 1, [hannahB.id]: 1 },
          splitsBaseMinorUnits: { [adamB.id]: 5000, [hannahB.id]: 5000 },
        }),
      );
      window.location.hash = `#/t/${tripB.trip.id}`;

      renderWithProviders(repoB, createElement(BalancesView), 'en');
      fireEvent.click(await screen.findByTestId(`pay-transfer-${adamB.id}-${hannahB.id}`));
      expect(await screen.findByTestId('payment-sepa-eur-only-note')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-qr-img')).not.toBeInTheDocument();
    });

    it('renders payment-modal-empty when recipientIsClaimed=true and configuredByOwner=false (#58 HIGH-2)', () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      renderWithProviders(
        repo,
        createElement(PaymentModal, {
          transfer: { fromMemberId: 'm_a', toMemberId: 'm_b', amountMinor: 2500 },
          fromMemberName: 'Adam',
          toMemberName: 'Martin',
          tripName: 'Claimed Guard Trip',
          baseCurrency: 'EUR',
          recipientIsClaimed: true,
          recipientProfile: {
            memberId: 'm_b',
            iban: SK_IBAN,
            holderName: 'Admin Prefill',
            configuredByOwner: false,
            updatedAtIso: '2026-11-29T12:00:00.000Z',
          },
          onClose: vi.fn(),
          onMarkPaid: vi.fn(async () => {}),
        }),
        'en',
      );

      expect(screen.getByTestId('payment-modal-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-qr-img')).not.toBeInTheDocument();
    });

    it('strips bidi control chars, renders payment-invalid-amount-error on negative amountMinor, and renders payment-invalid-profile-error on tampered fields (#58 MEDIUM-4)', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });

      // 1) Bidi stripping + negative amountMinor (-50) does not crash and disables Mark as Paid
      const viewNeg = renderWithProviders(
        repo,
        createElement(PaymentModal, {
          transfer: { fromMemberId: 'm_a', toMemberId: 'm_b', amountMinor: -50 },
          fromMemberName: 'Adam\u202Eevil',
          toMemberName: 'Martin\u202Espoof',
          tripName: 'Trip\u202Ename',
          baseCurrency: 'EUR',
          recipientIsClaimed: true,
          recipientProfile: {
            memberId: 'm_b',
            iban: SK_IBAN,
            holderName: 'Holder\u202EOverride',
            configuredByOwner: true,
            updatedAtIso: '2026-11-29T12:00:00.000Z',
          },
          onClose: vi.fn(),
          onMarkPaid: vi.fn(async () => {}),
        }),
        'en',
      );

      const modalText = screen.getByTestId('payment-modal').textContent ?? '';
      expect(modalText).not.toContain('\u202E');
      expect(screen.getByTestId('payment-invalid-amount-error')).toBeInTheDocument();
      expect(screen.getByTestId('payment-modal-mark-paid')).toBeDisabled();
      viewNeg.unmount();

      // 2) Tampered payment profile fields fail validation -> payment-invalid-profile-error + empty fallback
      renderWithProviders(
        repo,
        createElement(PaymentModal, {
          transfer: { fromMemberId: 'm_a', toMemberId: 'm_b', amountMinor: 2500 },
          fromMemberName: 'Adam',
          toMemberName: 'Martin',
          tripName: 'Tampered Profile Trip',
          baseCurrency: 'EUR',
          recipientIsClaimed: true,
          recipientProfile: {
            memberId: 'm_b',
            iban: SK_IBAN_BAD_MOD97,
            revtag: 'bad tag?evil=1',
            twintPhone: 'not-a-phone',
            configuredByOwner: true,
            updatedAtIso: '2026-11-29T12:00:00.000Z',
          },
          onClose: vi.fn(),
          onMarkPaid: vi.fn(async () => {}),
        }),
        'en',
      );

      expect(await screen.findByTestId('payment-invalid-profile-error')).toBeInTheDocument();
      expect(screen.getByTestId('payment-modal-empty')).toBeInTheDocument();

      // 3) Invalid revtag alongside a valid IBAN surfaces payment-revolut-invalid-error instead of disappearing silently
      const viewPartial = renderWithProviders(
        repo,
        createElement(PaymentModal, {
          transfer: { fromMemberId: 'm_a', toMemberId: 'm_b', amountMinor: 2500 },
          fromMemberName: 'Adam',
          toMemberName: 'Martin',
          tripName: 'Partial Invalid Revolut Trip',
          baseCurrency: 'EUR',
          recipientIsClaimed: true,
          recipientProfile: {
            memberId: 'm_b',
            iban: SK_IBAN,
            holderName: 'Martin Horak',
            revtag: 'bad tag?evil=1',
            configuredByOwner: true,
            updatedAtIso: '2026-11-29T12:00:00.000Z',
          },
          onClose: vi.fn(),
          onMarkPaid: vi.fn(async () => {}),
        }),
        'en',
      );
      expect(await screen.findByTestId('payment-section-iban')).toBeInTheDocument();
      expect(screen.getByTestId('payment-revolut-invalid-error')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-section-revolut')).not.toBeInTheDocument();
      viewPartial.unmount();

      // 4) Invalid transfer amount alongside valid IBAN + valid Revtag shows amount error without falsely blaming recipient Revtag
      const viewBadAmountValidRevtag = renderWithProviders(
        repo,
        createElement(PaymentModal, {
          transfer: { fromMemberId: 'm_a', toMemberId: 'm_b', amountMinor: -500 },
          fromMemberName: 'Adam',
          toMemberName: 'Martin',
          tripName: 'Invalid Amount Valid Revolut Trip',
          baseCurrency: 'EUR',
          recipientIsClaimed: true,
          recipientProfile: {
            memberId: 'm_b',
            iban: SK_IBAN,
            holderName: 'Martin Horak',
            revtag: 'martin_sk',
            configuredByOwner: true,
            updatedAtIso: '2026-11-29T12:00:00.000Z',
          },
          onClose: vi.fn(),
          onMarkPaid: vi.fn(async () => {}),
        }),
        'en',
      );
      expect(await screen.findByTestId('payment-invalid-amount-error')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-revolut-invalid-error')).not.toBeInTheDocument();
      viewBadAmountValidRevtag.unmount();
    });
  });

  // =========================================================================
  // 4. computeTripStats (pure analytics engine) & StatsView (UI)
  // =========================================================================
  describe('computeTripStats & StatsView', () => {
    it('excludes settlements & soft-deleted items (PR #2), handles includeSolo toggle, ranks topPayer/highestConsumer/topExpenses/payerShares, and keeps archived members with history', () => {
      const members: TripMember[] = [
        {
          id: 'm_adam',
          nickname: 'Adam',
          claimedByUids: ['u1'],
          protectionMode: 'account',
          accountOwnerUid: 'u1',
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
        {
          id: 'm_martin',
          nickname: 'Martin',
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
        {
          id: 'm_archived_active',
          nickname: 'Elena',
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: true,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
        {
          id: 'm_archived_idle',
          nickname: 'Ghost',
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: true,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
      ];

      const expenses = [
        // Shared Day 1: Martin pays 120.00 split among Adam (40), Martin (40), Elena (40)
        buildExpense({
          id: 'exp_1',
          tripId: 't1',
          payerMemberId: 'm_martin',
          description: 'Chalet Deposit',
          baseAmountMinor: 12000,
          expenseDate: '2026-11-28',
          splitInputs: { m_adam: 1, m_martin: 1, m_archived_active: 1 },
          splitsBaseMinorUnits: { m_adam: 4000, m_martin: 4000, m_archived_active: 4000 },
        }),
        // Shared Day 2: Adam pays 60.00 split between Adam (30), Martin (30)
        buildExpense({
          id: 'exp_2',
          tripId: 't1',
          payerMemberId: 'm_adam',
          description: 'Lift Tickets',
          baseAmountMinor: 6000,
          expenseDate: '2026-11-29',
          splitInputs: { m_adam: 1, m_martin: 1 },
          splitsBaseMinorUnits: { m_adam: 3000, m_martin: 3000 },
        }),
        // Solo Day 2: Adam pays 90.00 solo ("Len ja")
        buildExpense({
          id: 'exp_solo',
          tripId: 't1',
          payerMemberId: 'm_adam',
          description: 'Private Ski Lesson',
          baseAmountMinor: 9000,
          expenseDate: '2026-11-29',
          splitsBaseMinorUnits: { m_adam: 9000 },
        }),
        // Settlement (MUST be excluded per PR #2)
        buildExpense({
          id: 'settle_1',
          tripId: 't1',
          type: 'settlement',
          payerMemberId: 'm_adam',
          description: 'Settlement: Adam -> Martin',
          baseAmountMinor: 50000,
          expenseDate: '2026-11-29',
          splitsBaseMinorUnits: { m_martin: 50000 },
        }),
        // Soft-deleted expense (MUST be excluded)
        buildExpense({
          id: 'exp_deleted',
          tripId: 't1',
          payerMemberId: 'm_martin',
          description: 'Accidental duplicate',
          baseAmountMinor: 99900,
          expenseDate: '2026-11-29',
          splitsBaseMinorUnits: { m_adam: 99900 },
          isDeleted: true,
        }),
      ];

      // A) includeSolo = true
      const withSolo = computeTripStats({
        expenses,
        members,
        perspectiveMemberId: 'm_adam',
        includeSolo: true,
      });

      expect(withSolo.totalExpenseCount).toBe(3);
      expect(withSolo.includedExpenseCount).toBe(3);
      expect(withSolo.soloExpenseCount).toBe(1);
      expect(withSolo.totalSharedGroupSpendMinor).toBe(18000);
      expect(withSolo.totalSoloSpendMinor).toBe(9000);
      expect(withSolo.totalIncludedSpendMinor).toBe(27000);
      expect(withSolo.mySharedCostMinor).toBe(7000);
      expect(withSolo.mySoloCostMinor).toBe(9000);
      expect(withSolo.myTotalCostMinor).toBe(16000);
      // With Solo included, Adam paid 60+90=150 > Martin 120
      expect(withSolo.topPayer?.memberId).toBe('m_adam');
      expect(withSolo.topPayer?.paidOutMinor).toBe(15000);
      // Highest consumer: Adam (160.00)
      expect(withSolo.highestConsumer?.memberId).toBe('m_adam');
      expect(withSolo.highestConsumer?.spentMinor).toBe(16000);
      // Archived member with history is included; idle archived member is omitted
      expect(withSolo.memberBars.map((b) => b.memberId)).toContain('m_archived_active');
      expect(withSolo.memberBars.map((b) => b.memberId)).not.toContain('m_archived_idle');
      expect(withSolo.dailyTimeline).toEqual([
        { date: '2026-11-28', groupSpendMinor: 12000, myShareMinor: 4000, expenseCount: 1 },
        { date: '2026-11-29', groupSpendMinor: 15000, myShareMinor: 12000, expenseCount: 2 },
      ]);
      expect(withSolo.topExpenses.map((e) => e.id)).toEqual(['exp_1', 'exp_solo', 'exp_2']);
      expect(withSolo.payerShares.map((p) => p.memberId)).toEqual(['m_adam', 'm_martin']);

      // B) includeSolo = false
      const sharedOnly = computeTripStats({
        expenses,
        members,
        perspectiveMemberId: 'm_adam',
        includeSolo: false,
      });

      expect(sharedOnly.includedExpenseCount).toBe(2);
      expect(sharedOnly.totalSharedGroupSpendMinor).toBe(18000);
      expect(sharedOnly.totalIncludedSpendMinor).toBe(18000);
      expect(sharedOnly.myTotalCostMinor).toBe(7000);
      // Without Solo, Martin (120) is Top Payer ahead of Adam (60)
      expect(sharedOnly.topPayer?.memberId).toBe('m_martin');
      expect(sharedOnly.topPayer?.paidOutMinor).toBe(12000);
      // Adam & Martin tie at 7000 spent -> deterministic memberId ASC ('m_adam' < 'm_martin')
      expect(sharedOnly.highestConsumer?.memberId).toBe('m_adam');
      expect(sharedOnly.highestConsumer?.spentMinor).toBe(7000);
      expect(sharedOnly.dailyTimeline).toEqual([
        { date: '2026-11-28', groupSpendMinor: 12000, myShareMinor: 4000, expenseCount: 1 },
        { date: '2026-11-29', groupSpendMinor: 6000, myShareMinor: 3000, expenseCount: 1 },
      ]);
      expect(sharedOnly.topExpenses.map((e) => e.id)).toEqual(['exp_1', 'exp_2']);
      expect(sharedOnly.payerShares.map((p) => p.memberId)).toEqual(['m_martin', 'm_adam']);
    });

    it('renders StatsView empty state when trip has zero valid expenses (only settlements)', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Empty Stats Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws.members.find((m) => m.nickname === 'Martin')!;

      // Seed only a settlement — PR #2 excludes settlements, so StatsView must still show empty state
      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'settle_only',
          tripId: created.trip.id,
          type: 'settlement',
          payerMemberId: adam.id,
          baseAmountMinor: 2500,
          splitsBaseMinorUnits: { [martin.id]: 2500 },
        }),
      );
      window.location.hash = `#/t/${created.trip.id}`;

      const onAddExpense = vi.fn();
      renderWithProviders(repo, createElement(StatsView, { onAddExpense }), 'en');

      expect(await screen.findByTestId('stats-empty-state')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('stats-empty-add-expense-btn'));
      expect(onAddExpense).toHaveBeenCalledTimes(1);
    });

    it('renders all 4 KPI cards, memberBars, dailyTimeline, topExpenses, payerShares, and toggles stats-include-solo-switch in StatsView', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Alps Analytics Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const adam = ws.members.find((m) => m.nickname === 'Adam')!;
      const martin = ws.members.find((m) => m.nickname === 'Martin')!;

      // Shared expense: Martin pays 100 EUR (50 each)
      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_shared_hut',
          tripId: created.trip.id,
          payerMemberId: martin.id,
          description: 'Alpine Hut',
          baseAmountMinor: 10000,
          originalAmountMinor: 10000,
          expenseDate: '2026-11-28',
          splitInputs: { [adam.id]: 1, [martin.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 5000, [martin.id]: 5000 },
        }),
      );
      // Solo expense: Adam pays 120 EUR solo
      await repo.seedServerExpenseForSync(
        buildExpense({
          id: 'exp_solo_gear',
          tripId: created.trip.id,
          payerMemberId: adam.id,
          description: 'Ski Helmet Solo',
          baseAmountMinor: 12000,
          originalAmountMinor: 12000,
          expenseDate: '2026-11-29',
          splitInputs: { [adam.id]: 1 },
          splitsBaseMinorUnits: { [adam.id]: 12000 },
        }),
      );
      window.location.hash = `#/t/${created.trip.id}`;

      renderWithProviders(repo, createElement(StatsView, { onAddExpense: vi.fn() }), 'en');

      // 4 KPI cards visible
      const groupSpendKpi = await screen.findByTestId('stats-kpi-group-spend');
      const myCostKpi = screen.getByTestId('stats-kpi-my-cost');
      const topPayerKpi = screen.getByTestId('stats-kpi-top-payer');
      const highestConsumerKpi = screen.getByTestId('stats-kpi-highest-consumer');

      expect(groupSpendKpi).toHaveTextContent('Total Shared Group Spend');
      expect(groupSpendKpi).toHaveTextContent('100.00');
      expect(myCostKpi).toHaveTextContent('My Total Cost');
      expect(myCostKpi).toHaveTextContent('170.00');
      expect(topPayerKpi).toHaveTextContent('Trip Banker');
      expect(topPayerKpi).toHaveTextContent('Adam');
      expect(highestConsumerKpi).toHaveTextContent('Highest Consumption');
      expect(highestConsumerKpi).toHaveTextContent('Adam');

      // Visual sections rendered
      expect(screen.getByTestId(`stats-member-bar-${adam.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`stats-member-bar-${martin.id}`)).toBeInTheDocument();
      expect(screen.getByTestId('stats-timeline-day-2026-11-28')).toBeInTheDocument();
      expect(screen.getByTestId('stats-timeline-day-2026-11-29')).toBeInTheDocument();
      expect(screen.getByTestId('stats-top-expense-exp_solo_gear')).toBeInTheDocument();
      expect(screen.getByTestId('stats-top-expense-exp_shared_hut')).toBeInTheDocument();
      expect(
        within(screen.getByTestId('stats-payer-shares-list')).getByTestId(
          `stats-payer-share-${adam.id}`,
        ),
      ).toBeInTheDocument();

      // Toggle stats-include-solo-switch -> false
      const soloSwitch = screen.getByTestId('stats-include-solo-switch');
      expect(soloSwitch).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(soloSwitch);

      expect(soloSwitch).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByTestId('stats-kpi-my-cost')).toHaveTextContent('50.00');
      expect(screen.getByTestId('stats-kpi-top-payer')).toHaveTextContent('Martin');
      expect(screen.queryByTestId('stats-top-expense-exp_solo_gear')).not.toBeInTheDocument();
      expect(screen.queryByTestId('stats-timeline-day-2026-11-29')).not.toBeInTheDocument();
    });

    it('does not let solo-only days dilute sharedActiveDaysCount or dailyAverageGroupMinor in computeTripStats (#57)', () => {
      const members: TripMember[] = [
        {
          id: 'm_adam',
          nickname: 'Adam',
          claimedByUids: ['u1'],
          protectionMode: 'account',
          accountOwnerUid: 'u1',
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
        {
          id: 'm_martin',
          nickname: 'Martin',
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-28T00:00:00.000Z',
        },
      ];

      const expenses = [
        // 1 shared day: 120.00 EUR on 2026-11-28
        buildExpense({
          id: 'exp_shared_day1',
          tripId: 't_solo_dilute',
          payerMemberId: 'm_martin',
          baseAmountMinor: 12000,
          expenseDate: '2026-11-28',
          splitInputs: { m_adam: 1, m_martin: 1 },
          splitsBaseMinorUnits: { m_adam: 6000, m_martin: 6000 },
        }),
        // 2 solo-only days: 2026-11-29 and 2026-11-30
        buildExpense({
          id: 'exp_solo_day2',
          tripId: 't_solo_dilute',
          payerMemberId: 'm_adam',
          baseAmountMinor: 3000,
          expenseDate: '2026-11-29',
          splitInputs: { m_adam: 1 },
          splitsBaseMinorUnits: { m_adam: 3000 },
        }),
        buildExpense({
          id: 'exp_solo_day3',
          tripId: 't_solo_dilute',
          payerMemberId: 'm_adam',
          baseAmountMinor: 6000,
          expenseDate: '2026-11-30',
          splitInputs: { m_adam: 1 },
          splitsBaseMinorUnits: { m_adam: 6000 },
        }),
      ];

      const reportWithSolo = computeTripStats({
        expenses,
        members,
        perspectiveMemberId: 'm_adam',
        includeSolo: true,
      });

      expect(reportWithSolo.activeDaysCount).toBe(3);
      expect(reportWithSolo.sharedActiveDaysCount).toBe(1);
      expect(reportWithSolo.dailyAverageGroupMinor).toBe(12000);
      expect(reportWithSolo.myDailyAverageMinor).toBe(5000); // (6000 + 3000 + 6000) / 3

      const reportWithoutSolo = computeTripStats({
        expenses,
        members,
        perspectiveMemberId: 'm_adam',
        includeSolo: false,
      });
      expect(reportWithoutSolo.activeDaysCount).toBe(1);
      expect(reportWithoutSolo.sharedActiveDaysCount).toBe(1);
      expect(reportWithoutSolo.dailyAverageGroupMinor).toBe(12000);
    });
  });
});
