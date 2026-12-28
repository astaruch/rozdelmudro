import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AppHeader } from '../components/home/AppHeader';
import { DeviceSafetyCard } from '../components/account/DeviceSafetyCard';
import { GlobalPaymentCard } from '../components/account/GlobalPaymentCard';
import { ProfileIdentityCard } from '../components/account/ProfileIdentityCard';
import { PushAndInstallCard } from '../components/account/PushAndInstallCard';
import { WipeSessionConfirm } from '../components/account/WipeSessionConfirm';
import { FeatureFlagsProvider, writeSessionFlagOverrides } from '../flags';
import { makeRemoteFeatureFlagsConfig } from './helpers/featureFlagFixtures';
import type { Expense } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import {
  closeAndDeleteInboxDb,
  enqueueOutboxMutation,
  getAllOutboxMutations,
  listInboxPointers,
  markInboxPointerRead,
  markInboxPointersReadByDeepLink,
  markOutboxConflict,
  MAX_INBOX_ITEMS,
  upsertInboxPointers,
  wipeAllLocalData,
} from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  markLocalAuthSimEmailClicked,
  seedSimulatedCloudAuthAccount,
} from '../sync/localRepository';
import {
  MANUAL_SYNC_COOLDOWN_MS,
  MERGE_CONSENT_SAFE_WINDOW_MS,
  SyncProvider,
  useSync,
  type SyncContextValue,
} from '../sync/SyncContext';
import { SyncEngineError, type TripRepository } from '../sync/types';
import { handleServiceWorkerPush, type ServiceWorkerSelf, type SwPushEvent } from '../sw';
import { ThemeProvider } from '../theme/ThemeContext';

const SYNTHETIC_IBAN = 'SK3112000000198742637541';
const SYNTHETIC_TWINT = '+41791234567';

function renderApp(
  repo: ReturnType<typeof createLocalRepository>,
  locale: 'sk' | 'cs' | 'en' = 'sk',
) {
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
  overrides: Partial<Expense> & Pick<Expense, 'id' | 'tripId' | 'payerMemberId'>,
): Expense {
  const now = '2026-12-07T10:00:00.000Z';
  return {
    type: 'expense',
    description: 'Chata večera',
    originalAmountMinor: 4000,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor: 4000,
    splitMode: 'equal',
    splitInputs: { [overrides.payerMemberId]: 1 },
    splitsBaseMinorUnits: { [overrides.payerMemberId]: 4000 },
    expenseDate: '2026-12-07',
    revision: 1,
    createdAtIso: now,
    updatedAtIso: now,
    createdByMemberId: overrides.payerMemberId,
    createdByUid: 'uid_actor',
    updatedByMemberId: overrides.payerMemberId,
    updatedByUid: 'uid_actor',
    isDeleted: false,
    ...overrides,
  };
}

describe('Profile Pill, Split Auth, 5A Merge Consent, 4B Wallet Summary, Manual Sync & Zero-PII Inbox', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = '#/';
    await closeAndDeleteInboxDb();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await closeAndDeleteInboxDb();
    await closeLocalRepositoryDb();
  });

  it('splits Sign In vs Create Account cleanly, offers 1-tap switch on EMAIL_ALREADY_IN_USE, toggles password eye, and keeps email transient', async () => {
    seedSimulatedCloudAuthAccount({
      uid: 'uid_existing_cloud_user',
      email: 'user@example.com',
      password: 'legacy8chars',
      emailVerified: true,
      displayName: 'Martin',
    });

    window.localStorage.setItem('rm_device_uid', 'uid_fresh_guest_1');
    const repo = createLocalRepository({
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });

    renderApp(repo, 'sk');

    // Zero-trip guest lands directly on W1 Welcome Landing with inline Log in | Sign up tabs (Log in default)
    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('auth-tab-signin')).toHaveAttribute('aria-selected', 'true');

    // Switch to Sign up tab -> verify 14+ char progress cue + password visibility toggle
    fireEvent.click(screen.getByTestId('auth-tab-create'));
    const emailInput = screen.getByTestId('account-email-input') as HTMLInputElement;
    const passwordInput = screen.getByTestId('account-password-input') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.click(screen.getByTestId('auth-password-visibility-btn'));
    expect(passwordInput.type).toBe('text');

    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'short' } });
    expect(screen.getByTestId('auth-password-length-cue')).toHaveTextContent('5/14');

    // Attempt Sign up with existing email + 14-char password -> EMAIL_ALREADY_IN_USE + 1-tap switch preserving inputs
    fireEvent.change(passwordInput, { target: { value: 'wrong-fourteen-char-pwd' } });
    fireEvent.submit(emailInput.closest('form')!);

    expect(await screen.findByTestId('auth-switch-to-signin-callout')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auth-switch-to-signin-btn'));

    expect(screen.getByTestId('auth-tab-signin')).toHaveAttribute('aria-selected', 'true');
    expect((screen.getByTestId('account-email-input') as HTMLInputElement).value).toBe(
      'user@example.com',
    );
    expect((screen.getByTestId('account-password-input') as HTMLInputElement).value).toBe(
      'wrong-fourteen-char-pwd',
    );

    // Wrong password on Log in surfaces INVALID_CREDENTIALS without phantom account creation
    fireEvent.submit(emailInput.closest('form')!);
    expect(await screen.findByTestId('account-auth-error')).toBeInTheDocument();

    // Log in with valid existing password (< 14 chars allowed on Log in!) -> transitions cleanly to W2 Signed-In Empty
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'legacy8chars' },
    });
    fireEvent.submit(emailInput.closest('form')!);

    expect(await screen.findByTestId('signed-empty-view')).toBeInTheDocument();
    expect(screen.getByTestId('signed-empty-account-badge')).toHaveTextContent('user@example.com');

    // Open Profile from W2 non-tunneled header -> verify transient email is displayed in memory, zero email persisted in IndexedDB
    fireEvent.click(screen.getByTestId('header-account-btn'));
    expect(await screen.findByTestId('account-transient-email')).toHaveTextContent(
      'user@example.com',
    );
  });

  it('enforces 5A post-password Shared-PC Merge Consent (discard leaves guest claim untouched; merge transfers claim cleanly)', async () => {
    seedSimulatedCloudAuthAccount({
      uid: 'uid_returning_martin',
      email: 'martin@example.com',
      password: 'martin-secure-password-14',
      emailVerified: true,
      displayName: 'Martin',
    });

    // Seed two trips via Platform Admin so anonymous devices can join them under approval-gate mode
    const adminSeedRepo = createLocalRepository({
      uidOverride: 'uid_platform_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });
    const sharedPcSeedTrip = await adminSeedRepo.createTrip({
      name: 'Cudzí Výlet Na Zdieľanom PC',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['Peter'],
    });
    const sharedPcPreview = await adminSeedRepo.previewInvite(
      sharedPcSeedTrip.trip.id,
      sharedPcSeedTrip.inviteSecret,
    );
    const peterSlotId = sharedPcPreview.members.find((m) => m.nickname === 'Peter')!.id;

    // 1. Anonymous guest on a shared PC joins Peter's slot
    window.localStorage.setItem('rm_device_uid', 'uid_shared_pc_guest');
    const guestRepo = createLocalRepository({
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });
    await guestRepo.joinTrip({
      tripId: sharedPcSeedTrip.trip.id,
      inviteSecret: sharedPcSeedTrip.inviteSecret,
      memberId: peterSlotId,
    });

    // Path A: Returning user signs into `martin@example.com` and chooses DISCARD
    const discardRender = renderApp(guestRepo, 'sk');
    expect(await screen.findByText('Cudzí Výlet Na Zdieľanom PC')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('header-account-btn'));
    fireEvent.click(await screen.findByTestId('open-signin-form-btn'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'martin@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'martin-secure-password-14' },
    });
    fireEvent.submit(screen.getByTestId('account-email-input').closest('form')!);

    // 5A Merge Consent card appears AFTER password verification
    const consentCard = await screen.findByTestId('merge-consent-card');
    expect(consentCard).toHaveTextContent('Cudzí Výlet Na Zdieľanom PC');
    fireEvent.click(screen.getByTestId('merge-consent-discard-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('merge-consent-card')).not.toBeInTheDocument();
    });

    // Verify Peter's member slot was NOT polluted with Martin's UID
    const afterDiscardWs = await adminSeedRepo.getTripWorkspace(sharedPcSeedTrip.trip.id);
    const peterSlot = afterDiscardWs.members.find((m) => m.id === peterSlotId)!;
    expect(peterSlot.claimedByUids).toEqual(['uid_shared_pc_guest']);
    expect(peterSlot.claimedByUids).not.toContain('uid_returning_martin');

    discardRender.unmount();
    cleanup();

    // Path B: Personal anonymous phone joins `Martin Hosť` slot -> signs in -> ACCEPTS merge!
    const personalSeedTrip = await adminSeedRepo.createTrip({
      name: 'Môj Rozpracovaný Výlet',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['Martin Hosť'],
    });
    const personalPreview = await adminSeedRepo.previewInvite(
      personalSeedTrip.trip.id,
      personalSeedTrip.inviteSecret,
    );
    const martinHostSlotId = personalPreview.members.find((m) => m.nickname === 'Martin Hosť')!.id;

    window.localStorage.setItem('rm_device_uid', 'uid_personal_anon_phone');
    window.localStorage.removeItem('rm_local_auth_uid_returning_martin');
    seedSimulatedCloudAuthAccount({
      uid: 'uid_returning_martin',
      email: 'martin@example.com',
      password: 'martin-secure-password-14',
      emailVerified: true,
      displayName: 'Martin',
    });

    const personalGuestRepo = createLocalRepository({
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });
    await personalGuestRepo.joinTrip({
      tripId: personalSeedTrip.trip.id,
      inviteSecret: personalSeedTrip.inviteSecret,
      memberId: martinHostSlotId,
    });

    renderApp(personalGuestRepo, 'sk');
    expect(await screen.findByText('Môj Rozpracovaný Výlet')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('header-account-btn'));
    fireEvent.click(await screen.findByTestId('open-signin-form-btn'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'martin@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'martin-secure-password-14' },
    });
    fireEvent.submit(screen.getByTestId('account-email-input').closest('form')!);

    expect(await screen.findByTestId('merge-consent-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('merge-consent-accept-btn'));

    await waitFor(async () => {
      expect(screen.queryByTestId('merge-consent-card')).not.toBeInTheDocument();
      const mergedWs = await adminSeedRepo.getTripWorkspace(personalSeedTrip.trip.id);
      const mergedSlot = mergedWs.members.find((m) => m.id === martinHostSlotId)!;
      expect(mergedSlot.claimedByUids).toContain('uid_returning_martin');
      // Zero duplicate members created during merge
      expect(mergedWs.members).toHaveLength(2);
    });
  });

  it('renders 4B Apple-Wallet payment summary with 1-tap IBAN copy & 2-step clear, and guards 2-step wipe against dirty outbox on non-active trips', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_wallet_and_wipe' });
    const tripA = await repo.createTrip({
      name: 'Trip Alpha Background',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Barbora'],
    });
    const tripB = await repo.createTrip({
      name: 'Trip Beta Active',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Michal'],
    });
    const wsA = await repo.getTripWorkspace(tripA.trip.id);
    const adamA = wsA.myMemberId!;

    window.location.hash = `#/t/${tripB.trip.id}`;
    renderApp(repo, 'sk');
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();

    // Open Profile -> empty Wallet starts collapsed behind "+ Nastaviť platobné údaje" -> save -> collapses into 4B Wallet Summary
    fireEvent.click(screen.getByTestId('trip-header-account-btn'));
    fireEvent.click(await screen.findByTestId('wallet-setup-payments-btn'));
    const ibanInput = await screen.findByTestId('global-payment-iban-input');
    fireEvent.change(ibanInput, { target: { value: SYNTHETIC_IBAN } });
    fireEvent.change(screen.getByTestId('global-payment-holder-input'), {
      target: { value: 'Adam Test' },
    });
    fireEvent.change(screen.getByTestId('global-payment-twint-input'), {
      target: { value: SYNTHETIC_TWINT },
    });
    fireEvent.click(screen.getByTestId('save-global-payments-btn'));

    const walletSummary = await screen.findByTestId('wallet-payment-summary');
    expect(walletSummary).toBeInTheDocument();
    expect(screen.getByTestId('wallet-formatted-iban')).toHaveTextContent(
      'SK31 1200 0000 1987 4263 7541',
    );

    // 1-tap IBAN copy via CopyButton (with clipboard stub so feedback flips to copied)
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    try {
      fireEvent.click(screen.getByTestId('copy-saved-iban-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('copy-saved-iban-btn')).toHaveTextContent(/skopírovaný/i);
      });
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>)['clipboard'];
      }
    }

    // Edit -> 2-step InlineConfirm Clear -> Cancel -> Confirm Clear (re-collapses to empty Wallet CTA)
    fireEvent.click(screen.getByTestId('wallet-edit-payments-btn'));
    fireEvent.click(await screen.findByTestId('clear-global-payments-btn'));
    expect(await screen.findByTestId('confirm-clear-global-payments-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('save-global-payments-btn')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cancel-clear-global-payments-btn'));
    expect(screen.queryByTestId('confirm-clear-global-payments-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('clear-global-payments-btn'));
    fireEvent.click(await screen.findByTestId('confirm-clear-global-payments-btn'));
    expect(await screen.findByTestId('global-payment-notice')).toHaveTextContent('vymazané');
    expect(await screen.findByTestId('wallet-setup-payments-btn')).toBeInTheDocument();

    // Enqueue an unsent outbox mutation on background Trip A (while Trip B is active) and refresh state
    await act(async () => {
      await enqueueOutboxMutation({
        tripId: tripA.trip.id,
        expenseId: 'exp_unsent_bg_trip',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: buildExpense({
          id: 'exp_unsent_bg_trip',
          tripId: tripA.trip.id,
          payerMemberId: adamA,
          description: 'Unsent background expense',
        }),
      });
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });

    // Click Wipe Device -> full-IDB scan detects unsent mutation on background Trip A
    // AND still shows the guest identity-loss warning (invite link + PIN / admin release)!
    fireEvent.click(screen.getByTestId('wipe-device-cache'));
    const wipeConfirmBox = await screen.findByTestId('wipe-confirm-box');
    expect(wipeConfirmBox).toHaveTextContent('1 neodoslaná zmena');
    expect(screen.getByTestId('wipe-dirty-consequence-note')).toHaveTextContent(/PIN/i);
    expect(screen.getByTestId('wipe-sync-first-btn')).toBeInTheDocument();
  });

  it('enforces Zero-PII ID-only storage in rozdelmudro_inbox_v1, 50-item cap, Solo/self filtering, hideLockScreenAmounts, pinned Admin Queue, manual sync cooldown, and ExpenseFormView draft preservation', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_platform_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });

    const created = await repo.createTrip({
      name: 'Tatry Notifikácie',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adamId = ws.myMemberId!;
    const martinId = ws.members.find((m) => m.nickname === 'Martin')!.id;

    // Seed a pending trip request from Martin so Platform Admin also has a pinned Admin Queue item
    const martinRepo = createLocalRepository({
      uidOverride: 'uid_martin_req',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });
    await martinRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martinId,
    });
    await martinRepo.linkEmailAccount('martin@example.com', 'martin-secure-password-14');
    markLocalAuthSimEmailClicked('uid_martin_req');
    await martinRepo.refreshAccountVerification!();
    await martinRepo.submitTripCreation!({
      name: 'Orava Rafting',
      baseCurrency: 'EUR',
      creatorNickname: 'Martin',
      initialMemberNames: ['Adam'],
    });

    // 1. Verify Service Worker push handler writes strictly ID-only Zero-PII pointer when push subscription is active
    const showNotificationSpy = vi.fn().mockResolvedValue(undefined);
    const mockSwSelf = {
      registration: {
        scope: 'https://astaruch.github.io/rozdelmudro/',
        showNotification: showNotificationSpy,
        pushManager: {
          getSubscription: vi
            .fn()
            .mockResolvedValue({ endpoint: 'https://fcm.googleapis.com/fcm/send/fake' }),
        },
      },
      clients: {
        matchAll: vi.fn().mockResolvedValue([]),
      },
      location: {
        origin: 'https://astaruch.github.io',
      },
    } as unknown as ServiceWorkerSelf;

    const waitedPromises: Promise<unknown>[] = [];
    const pushEvent: SwPushEvent = {
      data: {
        json: () => ({
          notification: {
            title: 'RozdelMúdro · Tatry Notifikácie',
            body: 'Martin pridal(a) Tajná Večera · 99,50 €',
          },
          data: {
            tag: `rm-exp-${created.trip.id}-exp_martin_shared`,
            deepLink: `#/t/${created.trip.id}/e/exp_martin_shared`,
            tripId: created.trip.id,
            expenseId: 'exp_martin_shared',
          },
        }),
        text: () => '',
      },
      waitUntil: (promise) => {
        waitedPromises.push(promise);
      },
    };
    await handleServiceWorkerPush(mockSwSelf, pushEvent);
    await Promise.all(waitedPromises);

    const rawSwPointers = await listInboxPointers();
    expect(rawSwPointers).toHaveLength(1);
    const rawJson = JSON.stringify(rawSwPointers);
    expect(rawJson).not.toContain('Tajná Večera');
    expect(rawJson).not.toContain('99,50');
    expect(rawJson).not.toContain('Martin');
    expect(Object.keys(rawSwPointers[0]!).sort()).toEqual(
      ['deepLink', 'expenseId', 'id', 'kind', 'read', 'receivedAtIso', 'scope', 'tripId'].sort(),
    );

    // 2. Verify ring buffer caps strictly at MAX_INBOX_ITEMS (50)
    await upsertInboxPointers(
      Array.from({ length: 60 }, (_, i) => ({
        kind: 'expense' as const,
        tripId: created.trip.id,
        expenseId: `exp_bulk_${i}`,
        deepLink: `#/t/${created.trip.id}/e/exp_bulk_${i}`,
        receivedAtIso: new Date(Date.UTC(2026, 11, 7, 10, 0, i)).toISOString(),
        scope: 'push',
      })),
    );
    const cappedPointers = await listInboxPointers();
    expect(cappedPointers).toHaveLength(MAX_INBOX_ITEMS);
    await closeAndDeleteInboxDb();

    // Enable `allTripActivity: true` on Adam's preferences so even bystander expenses would appear, proving `isSoloExpense(exp)` specifically suppresses Martin's Solo expense!
    const initialPrefs = await repo.getNotificationPreferences();
    await repo.saveNotificationPreferences({
      ...initialPrefs,
      allTripActivity: true,
    });

    // 3. Mount App first so baseline per-trip cursor initializes naturally (badge = 1 pending Admin request)
    window.location.hash = `#/t/${created.trip.id}`;
    renderApp(repo, 'sk');
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('header-inbox-btn-badge')).toHaveTextContent('1');
    });

    // Now Martin records a shared expense involving Adam + a Solo expense (`isSoloExpense: true`)
    const futureSharedIso = new Date(Date.now() + 60_000).toISOString();
    const futureSoloIso = new Date(Date.now() + 65_000).toISOString();
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_martin_shared',
        tripId: created.trip.id,
        payerMemberId: martinId,
        createdByMemberId: martinId,
        createdByUid: 'uid_martin_req',
        updatedByMemberId: martinId,
        updatedByUid: 'uid_martin_req',
        description: 'Skipasy Jasná',
        originalAmountMinor: 8400,
        baseAmountMinor: 8400,
        splitInputs: { [adamId]: 1, [martinId]: 1 },
        splitsBaseMinorUnits: { [adamId]: 4200, [martinId]: 4200 },
        createdAtIso: futureSharedIso,
        updatedAtIso: futureSharedIso,
      }),
    );
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_martin_solo',
        tripId: created.trip.id,
        payerMemberId: martinId,
        createdByMemberId: martinId,
        createdByUid: 'uid_martin_req',
        updatedByMemberId: martinId,
        updatedByUid: 'uid_martin_req',
        description: 'Súkromná Káva Martin',
        originalAmountMinor: 450,
        baseAmountMinor: 450,
        splitInputs: { [martinId]: 1 },
        splitsBaseMinorUnits: { [martinId]: 450 },
        createdAtIso: futureSoloIso,
        updatedAtIso: futureSoloIso,
      }),
    );

    // 4. Click Manual Sync button -> pulls new expenses, synthesizes unread inbox pointer (badge = 2), and activates 10s cooldown!
    const listSpy = vi.spyOn(repo, 'listJoinedTrips');
    const manualSyncBtn = screen.getByTestId('manual-sync-btn');
    await act(async () => {
      fireEvent.click(manualSyncBtn);
    });
    const callsAfterFirstManualSync = listSpy.mock.calls.length;
    expect(callsAfterFirstManualSync).toBeGreaterThanOrEqual(1);

    await waitFor(() => {
      expect(screen.getByTestId('header-inbox-btn-badge')).toHaveTextContent('2');
    });

    // Immediate second click within MANUAL_SYNC_COOLDOWN_MS (10s) must short-circuit without calling listJoinedTrips
    expect(MANUAL_SYNC_COOLDOWN_MS).toBe(10_000);
    await act(async () => {
      fireEvent.click(manualSyncBtn);
    });
    expect(listSpy.mock.calls.length).toBe(callsAfterFirstManualSync);

    // 5. Open Add Expense -> type unsaved draft -> open [Bell] Inbox Modal AND [Profil] -> verify draft survives 100%!
    fireEvent.click(screen.getByTestId('header-add-expense-btn'));
    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;
    const amtInput = screen.getByTestId('expense-amount-input') as HTMLInputElement;
    fireEvent.change(descInput, { target: { value: 'Rozpísaný obed na svahu' } });
    fireEvent.change(amtInput, { target: { value: '18+14.50' } });

    // Open NotificationInboxModal while ExpenseFormView is mounted
    fireEvent.click(screen.getByTestId('header-inbox-btn'));
    const inboxModal = await screen.findByTestId('notification-inbox-modal');
    expect(inboxModal).toHaveTextContent('Skipasy Jasná');
    expect(inboxModal).not.toHaveTextContent('Súkromná Káva Martin');
    expect(screen.getByTestId('inbox-pinned-admin-section')).toBeInTheDocument();

    // Mark all read -> expense unread clears, but pinned Admin Queue remains visible!
    fireEvent.click(screen.getByTestId('inbox-mark-all-read-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('header-inbox-btn-badge')).toHaveTextContent('1');
    });
    expect(screen.getByTestId('inbox-pinned-admin-section')).toBeInTheDocument();

    // Close modal via Escape -> draft still intact
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('notification-inbox-modal')).not.toBeInTheDocument();
    });
    expect((screen.getByTestId('expense-description-input') as HTMLInputElement).value).toBe(
      'Rozpísaný obed na svahu',
    );
    expect((screen.getByTestId('expense-amount-input') as HTMLInputElement).value).toBe('18+14.50');

    // Open Profile from `route === 'add'`, enable hideLockScreenAmounts, and return via Back -> draft STILL intact!
    fireEvent.click(screen.getByTestId('trip-header-account-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pref-hide-lockscreen-switch'));
    fireEvent.click(screen.getByTestId('account-back-btn'));

    expect((screen.getByTestId('expense-description-input') as HTMLInputElement).value).toBe(
      'Rozpísaný obed na svahu',
    );
    expect((screen.getByTestId('expense-amount-input') as HTMLInputElement).value).toBe('18+14.50');

    // Reopen Inbox -> hideLockScreenAmounts now hides description & amount in live resolved items!
    fireEvent.click(screen.getByTestId('header-inbox-btn'));
    const privateInboxModal = await screen.findByTestId('notification-inbox-modal');
    expect(privateInboxModal).not.toHaveTextContent('Skipasy Jasná');
    expect(privateInboxModal).not.toHaveTextContent('84,00');

    // Wipe all local data -> deletes rozdelmudro_inbox_v1 completely
    const wipeRes = await wipeAllLocalData();
    expect(wipeRes.fullyCleared).toBe(true);
    expect(await listInboxPointers()).toEqual([]);
  });

  it('preserves NotificationInboxModal focus across parent re-renders, dismisses modal on Browser Back without popping active trip route, and opens cross-trip ConflictReviewModal from 2-step Wipe', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_modal_conflict',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_modal_conflict'],
    });

    const tripA = await repo.createTrip({
      name: 'Trip A Konflikt',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Eva'],
    });
    const tripB = await repo.createTrip({
      name: 'Trip B Aktívny',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Eva'],
    });
    const wsA = await repo.getTripWorkspace(tripA.trip.id);
    const adamA = wsA.myMemberId!;
    const evaA = wsA.members.find((m) => m.nickname === 'Eva')!.id;

    // Seed an inbox item on Trip B
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: tripB.trip.id,
        expenseId: 'exp_b_1',
        deepLink: `#/t/${tripB.trip.id}/e/exp_b_1`,
        receivedAtIso: new Date().toISOString(),
        scope: 'uid_modal_conflict',
      },
    ]);

    // Seed an outbox conflict on background Trip A while user is inside Trip B
    const serverExpA = buildExpense({
      id: 'exp_conflict_a',
      tripId: tripA.trip.id,
      payerMemberId: adamA,
      description: 'Server Večera A',
      baseAmountMinor: 5000,
      originalAmountMinor: 5000,
      splitInputs: { [adamA]: 1, [evaA]: 1 },
      splitsBaseMinorUnits: { [adamA]: 2500, [evaA]: 2500 },
      revision: 2,
    });
    await repo.seedServerExpenseForSync(serverExpA);
    const queuedMut = await enqueueOutboxMutation({
      tripId: tripA.trip.id,
      expenseId: 'exp_conflict_a',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverExpA, revision: 1 },
      proposedExpense: {
        ...serverExpA,
        description: 'Moja Lokálna Večera A',
        revision: 2,
      },
    });
    await markOutboxConflict(queuedMut!.opId, serverExpA);

    window.location.hash = `#/t/${tripB.trip.id}`;
    renderApp(repo, 'sk');
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
    expect(await screen.findByTestId('header-inbox-btn-badge')).toHaveTextContent('1');

    // 1. Open NotificationInboxModal -> verify transient `{ rmInboxModal: true }` pushed and focus stays stable on parent refresh!
    fireEvent.click(screen.getByTestId('header-inbox-btn'));
    expect(await screen.findByTestId('notification-inbox-modal')).toBeInTheDocument();
    expect(
      (window.history.state as { rmInboxModal?: unknown } | null)?.rmInboxModal,
    ).toBe(true);

    fireEvent.click(await screen.findByTestId('inbox-clear-history-btn'));
    const cancelClearBtn = await screen.findByTestId('inbox-cancel-clear-btn');
    cancelClearBtn.focus();
    expect(document.activeElement).toBe(cancelClearBtn);

    // Trigger a parent SyncContext refresh while modal stays open -> focus MUST NOT jump back to inbox-close-btn!
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    expect(document.activeElement).toBe(cancelClearBtn);

    // 2. Simulate Android/Browser Back (`popstate`) -> closes ONLY the modal while keeping `#/t/<tripB>` ExpensesView mounted!
    await act(async () => {
      window.history.back();
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('notification-inbox-modal')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('expenses-view')).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/t/${tripB.trip.id}`);

    // 3. Open Profile while active trip is Trip B -> click 2-step Wipe -> click Review Conflicts -> opens Trip A conflict modal!
    fireEvent.click(screen.getByTestId('trip-header-account-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wipe-device-cache'));
    const reviewConflictBtn = await screen.findByTestId('wipe-review-conflicts-btn');
    fireEvent.click(reviewConflictBtn);

    const conflictModal = await screen.findByTestId('conflict-review-modal');
    expect(conflictModal).toHaveTextContent('Moja Lokálna Večera A');
  });

  it('auto-enters already-joined trip on invite-join sign-in and keeps sync active + cleans push pointers when Shared-PC discard is completed from global banner', async () => {
    // Cloud Alice already has Trip Alice ("Alpy Alice")
    const aliceSeedRepo = createLocalRepository({
      uidOverride: 'uid_cloud_alice',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_alice'],
    });
    const aliceTrip = await aliceSeedRepo.createTrip({
      name: 'Alpy Alice',
      baseCurrency: 'EUR',
      creatorNickname: 'Alice',
      initialMemberNames: ['Bob'],
    });
    seedSimulatedCloudAuthAccount({
      uid: 'uid_cloud_alice',
      email: 'alice@example.com',
      password: 'alice-pass-14chars!',
      emailVerified: true,
      displayName: 'Alice',
    });

    // Part A: Clean browser -> Alice opens invite link to her ALREADY-JOINED trip, lands on Invite Step 1 (S1-B), switches to Log in, signs in -> immediately auto-enters `expenses-view`!
    let cleanBrowserUid = 'uid_clean_browser_guest';
    const cleanRepo = createLocalRepository({
      getUid: () => cleanBrowserUid,
      onSimulatedUidSwitch: (nextUid) => {
        cleanBrowserUid = nextUid;
      },
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_alice'],
    });
    window.location.hash = `#/t/${aliceTrip.trip.id}?k=${aliceTrip.inviteSecret}`;
    const firstRender = renderApp(cleanRepo, 'sk');
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auth-tab-signin'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'alice-pass-14chars!' },
    });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
    firstRender.unmount();

    // Part B: Shared browser with a guest trip + leftover SW `'push'` pointer & PushManager subscription
    const otherOwnerRepo = createLocalRepository({
      uidOverride: 'uid_other_trip_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_alice', 'uid_other_trip_owner'],
    });
    const guestTrip = await otherOwnerRepo.createTrip({
      name: 'Cudzí Hosťovský Výlet',
      baseCurrency: 'EUR',
      creatorNickname: 'Kamarát',
      initialMemberNames: ['Hosť'],
    });

    let activeSimUid = 'uid_guest_shared_browser';
    const repo = createLocalRepository({
      getUid: () => activeSimUid,
      onSimulatedUidSwitch: (nextUid) => {
        activeSimUid = nextUid;
      },
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_alice', 'uid_other_trip_owner'],
    });
    await repo.joinTrip({
      tripId: guestTrip.trip.id,
      inviteSecret: guestTrip.inviteSecret,
      newNickname: 'Hosťovský Profil',
    });
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: guestTrip.trip.id,
        expenseId: 'exp_guest_push',
        deepLink: `#/t/${guestTrip.trip.id}/e/exp_guest_push`,
        receivedAtIso: new Date().toISOString(),
        scope: 'push',
      },
    ]);

    const unsubscribeSpy = vi.fn().mockResolvedValue(true);
    const origSw = navigator.serviceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockResolvedValue([
          {
            pushManager: {
              getSubscription: vi.fn().mockResolvedValue({ unsubscribe: unsubscribeSpy }),
            },
          },
        ]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    try {
      window.location.hash = '#/';
      writeSessionFlagOverrides({ guestMode: true }, window.sessionStorage);
      renderApp(repo, 'sk');
      expect(await screen.findByText('Cudzí Hosťovský Výlet')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('header-account-btn'));
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('open-signin-form-btn'));

      fireEvent.change(screen.getByTestId('account-email-input'), {
        target: { value: 'alice@example.com' },
      });
      fireEvent.change(screen.getByTestId('account-password-input'), {
        target: { value: 'alice-pass-14chars!' },
      });
      fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

      // Shared-PC Merge Consent appears because `guestTrip` existed in this browser
      expect(await screen.findByTestId('merge-consent-card')).toBeInTheDocument();

      // Navigate away via Back BEFORE choosing Merge/Discard -> global banner renders AND manualSyncNow is NOT frozen!
      fireEvent.click(screen.getByTestId('account-back-btn'));
      expect(await screen.findByTestId('global-merge-consent-banner')).toBeInTheDocument();

      const listSpy = vi.spyOn(repo, 'listJoinedTrips');
      await act(async () => {
        fireEvent.click(screen.getByTestId('manual-sync-btn'));
      });
      expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

      // Click Discard on the global banner -> purges `'push'` pointer & unsubscribes PushManager!
      await act(async () => {
        fireEvent.click(screen.getByTestId('global-merge-consent-discard-btn'));
      });
      await waitFor(() => {
        expect(screen.queryByTestId('global-merge-consent-banner')).not.toBeInTheDocument();
      });
      expect(await listInboxPointers()).toEqual([]);
      expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: origSw,
      });
    }
  });

  it('keeps OS-push-acknowledged items read on follow-up synthesis(r+1), bypasses ledger cache on manualSyncNow, and prompts 2-step confirmation before discarding an unsaved ExpenseFormView draft', async () => {
    // 1. Verify `synthesis(r=1) -> read -> SW push -> markInboxPointersReadByDeepLink -> synthesis(r=2)` keeps `read: true`
    const deepLink = '#/t/trip_rev_race/e/exp_rev_1';
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: 'trip_rev_race',
        expenseId: 'exp_rev_1',
        actionHint: 'expense_created',
        deepLink,
        receivedAtIso: '2026-12-08T01:00:00.000Z',
        seenRevision: 1,
        scope: 'uid_rev_viewer',
      },
    ]);
    await markInboxPointerRead('exp:trip_rev_race:exp_rev_1');
    expect((await listInboxPointers())[0]?.read).toBe(true);

    // Co-traveler edits to revision 2 at 01:05:00Z; SW push arrives at 01:05:01Z (no seenRevision) -> flips unread
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: 'trip_rev_race',
        expenseId: 'exp_rev_1',
        deepLink,
        receivedAtIso: '2026-12-08T01:05:01.000Z',
        scope: 'push',
      },
    ]);
    expect((await listInboxPointers())[0]?.read).toBe(false);

    // User taps the OS push notification -> SW marks read by deep link (still at seenRevision: 1)
    await markInboxPointersReadByDeepLink(deepLink);
    expect((await listInboxPointers())[0]?.read).toBe(true);

    // App opens and synthesizes activity for revision 2 (createdAtIso 01:05:00Z <= push arrival 01:05:01Z) -> MUST STAY READ!
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: 'trip_rev_race',
        expenseId: 'exp_rev_1',
        actionHint: 'expense_updated',
        deepLink,
        receivedAtIso: '2026-12-08T01:05:00.000Z',
        seenRevision: 2,
        scope: 'uid_rev_viewer',
      },
    ]);
    const afterSameEditSynthesis = (await listInboxPointers())[0]!;
    expect(afterSameEditSynthesis.read).toBe(true);
    expect(afterSameEditSynthesis.seenRevision).toBe(2);

    // A genuinely newer revision 3 edit 10s later (01:05:15Z) DOES flip unread!
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: 'trip_rev_race',
        expenseId: 'exp_rev_1',
        actionHint: 'expense_updated',
        deepLink,
        receivedAtIso: '2026-12-08T01:05:15.000Z',
        seenRevision: 3,
        scope: 'uid_rev_viewer',
      },
    ]);
    expect((await listInboxPointers())[0]?.read).toBe(false);
    await closeAndDeleteInboxDb();

    // 2. Verify `manualSyncNow` passes `{ bypassLedgerCache: true }` AND `NotificationInboxModal` guards unsaved `ExpenseFormView` drafts with a 2-step prompt
    const repo = createLocalRepository({
      uidOverride: 'uid_draft_guard_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_draft_guard_owner'],
    });
    const trip = await repo.createTrip({
      name: 'Nízke Tatry Draft',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Eva'],
    });
    const ws = await repo.getTripWorkspace(trip.trip.id);
    const adamId = ws.myMemberId!;
    const evaId = ws.members.find((m) => m.nickname === 'Eva')!.id;
    await repo.seedServerExpenseForSync(
      buildExpense({
        id: 'exp_eva_target',
        tripId: trip.trip.id,
        payerMemberId: evaId,
        createdByMemberId: evaId,
        createdByUid: 'uid_eva',
        updatedByMemberId: evaId,
        updatedByUid: 'uid_eva',
        description: 'Lanovka Chopok',
        splitInputs: { [adamId]: 1, [evaId]: 1 },
        splitsBaseMinorUnits: { [adamId]: 2000, [evaId]: 2000 },
      }),
    );
    await upsertInboxPointers([
      {
        kind: 'expense',
        tripId: trip.trip.id,
        expenseId: 'exp_eva_target',
        deepLink: `#/t/${trip.trip.id}/e/exp_eva_target`,
        receivedAtIso: new Date().toISOString(),
        scope: 'uid_draft_guard_owner',
      },
    ]);

    window.location.hash = `#/t/${trip.trip.id}`;
    renderApp(repo, 'sk');
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
    expect(await screen.findByTestId('header-inbox-btn-badge')).toHaveTextContent('1');

    const listSpy = vi.spyOn(repo, 'listJoinedTrips');
    await act(async () => {
      fireEvent.click(screen.getByTestId('manual-sync-btn'));
    });
    expect(listSpy).toHaveBeenCalledWith({ bypassLedgerCache: true });

    // Start typing an unsaved expense draft, open Inbox, and click the row -> 2-step draft warning appears!
    fireEvent.click(screen.getByTestId('header-add-expense-btn'));
    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;
    fireEvent.change(descInput, { target: { value: 'Neuložená polievka' } });

    fireEvent.click(screen.getByTestId('header-inbox-btn'));
    const rowBtn = await screen.findByTestId(`inbox-item-exp:${trip.trip.id}:exp_eva_target`);
    await act(async () => {
      fireEvent.click(rowBtn);
    });
    expect(await screen.findByTestId('inbox-discard-draft-confirm')).toBeInTheDocument();

    // Cancel keeps modal open, preserves draft, and keeps the item unread (H-1)
    fireEvent.click(screen.getByTestId('inbox-cancel-discard-draft-btn'));
    expect(screen.queryByTestId('inbox-discard-draft-confirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('inbox-close-btn'));
    expect(screen.getByTestId('header-inbox-btn-badge')).toHaveTextContent('1');
    expect((screen.getByTestId('expense-description-input') as HTMLInputElement).value).toBe(
      'Neuložená polievka',
    );

    // Reopen Inbox and confirm discarding draft -> navigates to ExpensesView!
    fireEvent.click(screen.getByTestId('header-inbox-btn'));
    const reopenedRowBtn = await screen.findByTestId(
      `inbox-item-exp:${trip.trip.id}:exp_eva_target`,
    );
    fireEvent.click(reopenedRowBtn);
    const confirmDiscardBtn = await screen.findByTestId('inbox-confirm-discard-draft-btn');
    fireEvent.click(confirmDiscardBtn);
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
  });

  it('disables Merge CTA after 15-min prevIdToken window expires and preserves Zero-Secret reload outbox protection without leaking JWT to sessionStorage', async () => {
    const otherOwnerRepo = createLocalRepository({
      uidOverride: 'uid_expiry_trip_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_bob', 'uid_expiry_trip_owner'],
    });
    const guestTrip = await otherOwnerRepo.createTrip({
      name: 'Orava Hosťovský Výlet',
      baseCurrency: 'EUR',
      creatorNickname: 'Kamarát',
      initialMemberNames: ['Hosť'],
    });

    seedSimulatedCloudAuthAccount({
      uid: 'uid_cloud_bob',
      email: 'bob@example.com',
      password: 'bob-secure-password-14!',
      emailVerified: false,
      displayName: 'Bob',
    });

    let activeSimUid = 'uid_guest_expiry_test';
    const repo = createLocalRepository({
      getUid: () => activeSimUid,
      onSimulatedUidSwitch: (nextUid) => {
        activeSimUid = nextUid;
      },
      enforceApprovalGate: true,
      platformAdminUids: ['uid_cloud_bob', 'uid_expiry_trip_owner'],
    });
    const joinedGuest = await repo.joinTrip({
      tripId: guestTrip.trip.id,
      inviteSecret: guestTrip.inviteSecret,
      newNickname: 'Hosť Bob',
    });

    let fakeNowMs = Date.now();
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNowMs);

    try {
      window.location.hash = '#/';
      const firstMount = renderApp(repo, 'sk');
      expect(await screen.findByText('Orava Hosťovský Výlet')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('header-account-btn'));
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('open-signin-form-btn'));

      fireEvent.change(screen.getByTestId('account-email-input'), {
        target: { value: 'bob@example.com' },
      });
      fireEvent.change(screen.getByTestId('account-password-input'), {
        target: { value: 'bob-secure-password-14!' },
      });
      fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

      expect(await screen.findByTestId('merge-consent-card')).toBeInTheDocument();
      expect(screen.getByTestId('merge-consent-accept-btn')).not.toBeDisabled();

      // Verify Zero-Secret `rm_pending_guest_trips_v1` marker in sessionStorage NEVER contains `prevIdToken`!
      const rawMarker = window.sessionStorage.getItem('rm_pending_guest_trips_v1') ?? '';
      expect(rawMarker).toContain(guestTrip.trip.id);
      expect(rawMarker).not.toContain('prevIdToken');
      expect(rawMarker).not.toContain('sim-anon-token');

      // Advance clock past MERGE_CONSENT_SAFE_WINDOW_MS (> 13 minutes) and simulate reload!
      fakeNowMs += MERGE_CONSENT_SAFE_WINDOW_MS + 60_000;
      firstMount.unmount();

      // Enqueue an unsent guest outbox mutation to prove post-reload `syncNow()` does NOT evict it before Discard!
      await enqueueOutboxMutation({
        tripId: guestTrip.trip.id,
        expenseId: 'exp_guest_post_reload',
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: buildExpense({
          id: 'exp_guest_post_reload',
          tripId: guestTrip.trip.id,
          payerMemberId: joinedGuest.memberId,
          description: 'Chránený hosťovský výdavok',
        }),
      });

      window.location.hash = '#/';
      writeSessionFlagOverrides({ guestMode: true }, window.sessionStorage);
      renderApp(repo, 'sk');

      // Global Merge Consent banner recovers from Zero-Secret sessionStorage marker with Merge disabled & expired guidance!
      expect(await screen.findByTestId('global-merge-consent-banner')).toBeInTheDocument();
      expect(screen.getByTestId('global-merge-consent-expired-notice')).toBeInTheDocument();
      expect(screen.getByTestId('global-merge-consent-accept-btn')).toBeDisabled();

      // Running syncNow while pending recovery state exists preserves the guest outbox entry
      await act(async () => {
        await window.__RM_LOCAL_SYNC_BRIDGE__?.syncNow();
      });
      expect(
        (await getAllOutboxMutations()).some((m) => m.expenseId === 'exp_guest_post_reload'),
      ).toBe(true);

      // Clicking Discard cleans up the guest outbox entry and clears `rm_pending_guest_trips_v1`
      await act(async () => {
        fireEvent.click(screen.getByTestId('global-merge-consent-discard-btn'));
      });
      await waitFor(() => {
        expect(screen.queryByTestId('global-merge-consent-banner')).not.toBeInTheDocument();
      });
      expect(window.sessionStorage.getItem('rm_pending_guest_trips_v1')).toBeNull();
      expect(
        (await getAllOutboxMutations()).some((m) => m.expenseId === 'exp_guest_post_reload'),
      ).toBe(false);
    } finally {
      dateNowSpy.mockRestore();
    }
  });

  it('clears typed email/password inputs even when Shared-PC device wipe finishes partially (fullyCleared=false)', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_partial_wipe_guest',
      enforceApprovalGate: true,
    });
    const databasesSpy = vi
      .spyOn(indexedDB, 'databases')
      .mockResolvedValue([{ name: 'rozdelmudro_outbox_v1', version: 1 }]);

    try {
      window.location.hash = '#/';
      writeSessionFlagOverrides({ guestMode: true }, window.sessionStorage);
      renderApp(repo, 'sk');

      // Continue as guest from W1 -> W1b Guest Home exposes Profil pill
      fireEvent.click(await screen.findByTestId('continue-as-guest-btn'));
      fireEvent.click(await screen.findByTestId('header-account-btn'));
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();

      // Open Sign-In tab + type synthetic credentials into controlled inputs; anonymous cloud guest sees Account-required wallet gate
      fireEvent.click(await screen.findByTestId('open-signin-form-btn'));
      expect(screen.getByTestId('wallet-account-required-callout')).toBeInTheDocument();
      const emailInput = (await screen.findByTestId('account-email-input')) as HTMLInputElement;
      const passwordInput = (await screen.findByTestId(
        'account-password-input',
      )) as HTMLInputElement;

      fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
      fireEvent.change(passwordInput, { target: { value: 'synthetic-password-14' } });
      expect(emailInput.value).toBe('test@example.com');
      expect(passwordInput.value).toBe('synthetic-password-14');

      // Trigger 2-step Shared-PC wipe while another tab holds an IndexedDB lock (fullyCleared=false)
      fireEvent.click(screen.getByTestId('wipe-device-cache'));
      fireEvent.click(await screen.findByTestId('confirm-wipe-device-btn'));

      // Partial warning remains visible on Profile view with inline Retry, diagnostics list blocked DBs, and typed credentials are cleared
      expect(await screen.findByTestId('wipe-partial-warning')).toBeInTheDocument();
      expect(screen.getByTestId('wipe-partial-retry-btn')).toBeInTheDocument();
      expect(screen.getByTestId('wipe-remaining-dbs-row')).toHaveTextContent(
        'rozdelmudro_outbox_v1',
      );
      await waitFor(() => {
        expect(screen.getByTestId('account-email-input')).toHaveValue('');
        expect(screen.getByTestId('account-password-input')).toHaveValue('');
      });

      // Releasing the lock and clicking inline Retry completes the wipe cleanly
      databasesSpy.mockResolvedValue([]);
      fireEvent.click(screen.getByTestId('wipe-partial-retry-btn'));
      await waitFor(() => {
        expect(screen.queryByTestId('wipe-partial-warning')).not.toBeInTheDocument();
        expect(screen.queryByTestId('wipe-remaining-dbs-row')).not.toBeInTheDocument();
      });
    } finally {
      databasesSpy.mockRestore();
    }
  });

  it('R2 P1 / F-1 / F-3: signing in on Profile clears stale DeviceSafetyCard partial-wipe warning and hides 1-tap Retry', async () => {
    let signedInUser: 'a' | 'b' | null = 'a';
    const baseRepo = createLocalRepository({ uidOverride: 'uid_profile_f1_a' });
    let releaseRetryWipe: (() => void) | null = null;
    let wipeCalls = 0;

    const repo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      getCurrentUid: () =>
        signedInUser === 'a' ? 'uid_profile_f1_a' : signedInUser === 'b' ? 'uid_profile_f1_b' : '',
      getAccountStatus: async () => {
        if (signedInUser === 'b') {
          return {
            uid: 'uid_profile_f1_b',
            isAnonymous: false,
            linkedProvider: 'email',
            displayName: 'Bob',
            email: 'user@example.com',
            emailVerified: true,
          };
        }
        return {
          uid: 'uid_profile_f1_a',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Alice',
          email: 'test@example.com',
          emailVerified: true,
        };
      },
      signInEmailAccount: async () => {
        signedInUser = 'b';
        return {
          uid: 'uid_profile_f1_b',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Bob',
          email: 'user@example.com',
          emailVerified: true,
        };
      },
      listJoinedTrips: async () => [],
      listMyTripRequests: async () => [],
      wipeAndSignOut: async () => {
        wipeCalls += 1;
        signedInUser = null;
        if (wipeCalls === 2) {
          await new Promise<void>((resolve) => {
            releaseRetryWipe = resolve;
          });
        }
        return {
          fullyCleared: false,
          remainingDbNames: ['firestore/[DEFAULT]/demo-rozdelmudro/main'],
        };
      },
    };

    window.location.hash = '#/';
    renderApp(repo, 'en');

    fireEvent.click(await screen.findByTestId('header-account-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    expect(await screen.findByTestId('account-transient-email')).toHaveTextContent(
      'test@example.com',
    );
    // Signed-in users get dedicated Log out in ProfileIdentityCard (no redundant Device Safety card)
    expect(screen.queryByTestId('wipe-device-cache')).not.toBeInTheDocument();
    expect(screen.getByTestId('account-diagnostics-disclosure')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('profile-logout-btn'));
    expect(await screen.findByTestId('profile-logout-confirm-box')).toHaveTextContent(
      'Log out of test@example.com?',
    );
    fireEvent.click(screen.getByTestId('confirm-profile-logout-btn'));

    // Signed-in partial-wipe recovery surfaces cleanly on W1 with diagnostics + Retry
    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(await screen.findByTestId('landing-partial-teardown-warning')).toBeInTheDocument();
    expect(screen.getByTestId('landing-partial-teardown-retry-btn')).toBeInTheDocument();
    expect(screen.getByTestId('landing-partial-teardown-diagnostics')).toHaveTextContent(
      'firestore/[DEFAULT]/demo-rozdelmudro/main',
    );

    // Clicking Retry disables Continue as guest / auth submit while teardown retry is in flight
    fireEvent.click(screen.getByTestId('landing-partial-teardown-retry-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('continue-as-guest-btn')).toBeDisabled();
    });
    const finishRetry = releaseRetryWipe as (() => void) | null;
    finishRetry?.();
    await waitFor(() => {
      expect(screen.getByTestId('continue-as-guest-btn')).not.toBeDisabled();
    });

    // User B signs in right on W1 -> stale warning, Retry & diagnostics must clear
    const emailInput = screen.getByLabelText(/email/i, { selector: 'input' });
    const passwordInput = screen.getByLabelText(/password/i, { selector: 'input' });
    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'valid-passphrase-14' } });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('landing-partial-teardown-warning')).not.toBeInTheDocument();
      expect(screen.queryByTestId('landing-partial-teardown-retry-btn')).not.toBeInTheDocument();
    });
    expect(wipeCalls).toBe(2);
  });

  it('Profile Log out shows push-off note, warns on unsaved form drafts & offline, preserves UI prefs, and completes A->B switch cleanly', async () => {
    window.localStorage.setItem('rm_theme', 'dark');
    window.localStorage.setItem('rm_locale', 'en');
    window.localStorage.setItem('rm_christmas_snow', 'off');
    window.localStorage.setItem('rm_pwa_install_dismissed', '1');

    const baseRepo = createLocalRepository({ uidOverride: 'uid_partner_a' });
    let activeUser: 'a' | 'b' | null = 'a';
    const wipeModes: Array<string | undefined> = [];
    const repo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      getCurrentUid: () => (activeUser === 'a' ? 'uid_partner_a' : activeUser === 'b' ? 'uid_partner_b' : ''),
      getAccountStatus: async () => ({
        uid: activeUser === 'a' ? 'uid_partner_a' : 'uid_partner_b',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: activeUser === 'a' ? 'Partner A' : 'Partner B',
        email: activeUser === 'a' ? 'partner.a@example.com' : 'partner.b@example.com',
        emailVerified: true,
      }),
      getPushStatus: async () => ({ enabled: true, token: 'tok_synth', slotId: 'slot_1' }),
      signInEmailAccount: async () => {
        activeUser = 'b';
        return {
          uid: 'uid_partner_b',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Partner B',
          email: 'partner.b@example.com',
          emailVerified: true,
        };
      },
      listJoinedTrips: async () => [],
      listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
      listMyTripRequests: async () => [],
      listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
      wipeAndSignOut: async (opts) => {
        wipeModes.push(opts?.mode);
        activeUser = null;
        return wipeAllLocalData(opts?.mode ? { mode: opts.mode } : undefined);
      },
    };

    window.location.hash = '#/';
    renderApp(repo, 'en');

    fireEvent.click(await screen.findByTestId('header-account-btn'));
    expect(await screen.findByTestId('profile-logout-btn')).toBeInTheDocument();

    // Dirty display name triggers unsaved draft warning inside Log out confirm
    const displayNameInput = screen.getByTestId('global-display-name-input');
    fireEvent.change(displayNameInput, { target: { value: 'Unsaved Partner A Edit' } });
    fireEvent.click(screen.getByTestId('profile-logout-btn'));
    expect(await screen.findByTestId('wipe-unsaved-draft-note')).toHaveTextContent(
      /unsaved draft/i,
    );
    expect(screen.getByTestId('wipe-push-off-note')).toHaveTextContent(
      /notifications on this device will be turned off/i,
    );
    expect(screen.getByTestId('confirm-profile-logout-btn')).toHaveTextContent('Discard & log out');

    // Cancel restores focus to Log out trigger button
    fireEvent.click(screen.getByTestId('cancel-profile-logout-btn'));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('profile-logout-btn'));
    });

    // Reset display name -> clean neutral confirm -> Log out -> lands on W1 with prefs preserved
    fireEvent.change(displayNameInput, { target: { value: 'Partner A' } });
    fireEvent.click(screen.getByTestId('profile-logout-btn'));
    expect(screen.queryByTestId('wipe-unsaved-draft-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-profile-logout-btn')).toHaveTextContent('Log out');
    fireEvent.click(screen.getByTestId('confirm-profile-logout-btn'));

    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('landing-logged-out-notice')).toHaveTextContent('You’re logged out.');
    expect(wipeModes).toEqual(['logout']);
    expect(window.localStorage.getItem('rm_theme')).toBe('dark');
    expect(window.localStorage.getItem('rm_locale')).toBe('en');
    expect(window.localStorage.getItem('rm_christmas_snow')).toBe('off');
    expect(window.localStorage.getItem('rm_pwa_install_dismissed')).toBe('1');
  });

  it('does not show profile-logout-btn for anonymous guest or local-only users and keeps guest Data on this device card', async () => {
    const localRepo = createLocalRepository({ uidOverride: 'uid_guest_no_logout' });
    window.location.hash = '#/';
    renderApp(localRepo, 'en');

    fireEvent.click(await screen.findByTestId('header-account-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    expect(screen.queryByTestId('profile-logout-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('account-sync-safety-card')).toHaveTextContent('Data on this device');
    expect(screen.getByTestId('wipe-device-cache')).toHaveTextContent(
      'Clear local data on this device',
    );
  });

  it('enforces sessionMode="noSession" after Shared-PC wipe in Firebase mode, blocking all 4 incidental writes with zero storage mutations', async () => {
    const baseRepo = createLocalRepository({ uidOverride: 'uid_temp_wipe_base' });
    const setDisplayNameSpy = vi.fn();
    const savePaymentsSpy = vi.fn();
    const saveNotifPrefsSpy = vi.fn();
    const registerPushSpy = vi.fn();
    const syncLocaleSpy = vi.fn();

    const wipedFirebaseRepo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      getCurrentUid: () => '',
      getAccountStatus: async () => ({
        uid: '',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      }),
      listJoinedTrips: async () => [],
      setDisplayName: setDisplayNameSpy,
      saveSavedPaymentTemplate: savePaymentsSpy,
      saveNotificationPreferences: saveNotifPrefsSpy,
      registerPushToken: registerPushSpy,
      syncUserLocale: syncLocaleSpy,
    };

    let syncRef: SyncContextValue | null = null;
    function SyncProbe() {
      syncRef = useSync();
      return null;
    }

    window.location.hash = '#/';
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={wipedFirebaseRepo}>
            <FeatureFlagsProvider
              repository={wipedFirebaseRepo}
              initialRemoteConfig={makeRemoteFeatureFlagsConfig()}
            >
              <SyncProbe />
              <App />
            </FeatureFlagsProvider>
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(syncRef?.sessionMode).toBe('noSession');
    });

    // All 4 incidental Profile writes + locale sync must be blocked without touching repository or Web Storage
    const displayRes = await syncRef!.updateGlobalDisplayName('Test Name');
    expect(displayRes).toBe('deferred');
    expect(window.localStorage.getItem('rm_display_name')).toBeNull();

    await expect(
      syncRef!.saveSavedPaymentTemplate({ iban: SYNTHETIC_IBAN }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    await expect(
      syncRef!.saveNotificationPreferences({
        addedInvolvingMe: true,
        editedInvolvingMe: true,
        settledWithMe: true,
        allTripActivity: false,
        hideLockScreenAmounts: true,
        mutedTripIds: [],
      }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    await expect(syncRef!.enablePushNotifications()).rejects.toMatchObject({
      code: 'AUTH_ERROR',
    });

    await syncRef!.syncUserLocale('en');

    expect(setDisplayNameSpy).not.toHaveBeenCalled();
    expect(savePaymentsSpy).not.toHaveBeenCalled();
    expect(saveNotifPrefsSpy).not.toHaveBeenCalled();
    expect(registerPushSpy).not.toHaveBeenCalled();
    expect(syncLocaleSpy).not.toHaveBeenCalled();

    // UI lands on W1 (tunneled); entering W1b exposes Profil pill where incidental controls are disabled with explicit no-session hint
    fireEvent.click(await screen.findByTestId('continue-as-guest-btn'));
    fireEvent.click(await screen.findByTestId('header-account-btn'));
    expect(await screen.findByTestId('profile-no-session-hint')).toBeInTheDocument();
    expect(screen.getByTestId('save-global-display-name-btn')).toBeDisabled();
    expect(screen.getByTestId('wallet-setup-payments-btn')).toBeDisabled();
    expect(screen.getByTestId('toggle-push-btn')).toBeDisabled();
  });

  it('shows "Not logged in" / "Bez prihlásenia" on Profile for 0-trip ephemeral anon when guestMode is OFF', async () => {
    window.localStorage.setItem(
      'rm_local_feature_flags_v1:/',
      JSON.stringify({
        revision: 1,
        updatedAtIso: null,
        allowUrlOverrides: true,
        flags: { guestMode: false },
      }),
    );
    const repo = createLocalRepository({
      uidOverride: 'uid_ephemeral_off',
      enforceApprovalGate: true,
    });
    window.history.replaceState(null, '', '/#/account');
    renderApp(repo, 'en');

    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    expect(screen.getByTestId('profile-guest-badge')).toHaveTextContent('Not logged in');
  });

  it('surfaces localized error instead of false green save notice when saving default displayName fails offline', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_offline_name_save' });
    vi.spyOn(repo, 'setDisplayName').mockRejectedValue(
      new SyncEngineError('NETWORK_ERROR', 'Offline write failed'),
    );

    window.location.hash = '#/';
    renderApp(repo, 'sk');

    fireEvent.click(await screen.findByTestId('header-account-btn'));
    const nameInput = await screen.findByTestId('global-display-name-input');
    fireEvent.change(nameInput, { target: { value: 'Martin' } });
    fireEvent.click(screen.getByTestId('save-global-display-name-btn'));

    const errCallout = await screen.findByTestId('display-name-error');
    expect(errCallout).toBeInTheDocument();
    expect(screen.queryByText('Predvolené meno bolo uložené.')).not.toBeInTheDocument();
  });

  it('keeps wiped Firebase session in noSession when visiting Demo Trip and returning Home (zero getAccountStatus / signInAnonymously)', async () => {
    const baseRepo = createLocalRepository({ uidOverride: 'uid_pre_wipe_fb' });
    let activeUid = 'uid_pre_wipe_fb';
    const getAccountStatusSpy = vi.fn(async () => ({
      uid: activeUid,
      isAnonymous: true,
      linkedProvider: null as 'email' | null,
      displayName: activeUid ? 'Host' : '',
      email: null,
    }));

    const getTripWorkspaceSpy = vi.fn(baseRepo.getTripWorkspace.bind(baseRepo));
    const listAdminRequestsSpy = vi.fn(async () => ({
      isPlatformAdmin: false,
      requests: [],
    }));
    const signInEmailSpy = vi.fn(async () => {
      throw new SyncEngineError('INVALID_CREDENTIALS', 'Wrong password');
    });

    const fbRepo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      getCurrentUid: () => activeUid,
      getAccountStatus: getAccountStatusSpy,
      getTripWorkspace: getTripWorkspaceSpy,
      listAdminTripRequests: listAdminRequestsSpy,
      signInEmailAccount: signInEmailSpy,
      listJoinedTrips: async () => [],
      wipeAndSignOut: async () => {
        activeUid = '';
        return baseRepo.wipeAndSignOut();
      },
    };

    const syncHolder: { current: SyncContextValue | null } = { current: null };
    function SyncProbe() {
      syncHolder.current = useSync();
      return null;
    }

    window.location.hash = '#/';
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={fbRepo}>
            <SyncProbe />
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(syncHolder.current?.sessionMode).toBe('guest');
    });

    // Execute Shared-PC wipe -> enters noSession
    await act(async () => {
      await syncHolder.current!.wipeDeviceAndSignOut();
    });
    await waitFor(() => {
      expect(syncHolder.current?.sessionMode).toBe('noSession');
    });

    getAccountStatusSpy.mockClear();
    getTripWorkspaceSpy.mockClear();
    listAdminRequestsSpy.mockClear();

    // Open Demo Trip, return Home via selectTrip(null), try trip/expense/account routes, failed sign-in, and online event
    await act(async () => {
      await syncHolder.current!.selectTrip('demo-skitrip-tatry');
      await syncHolder.current!.selectTrip(null);
      await syncHolder.current!.selectTrip('trip_post_wipe_blocked');
      await syncHolder.current!.refreshAdminRequests();
      await syncHolder.current!.refreshAll();
    });

    // Hash Back-navigation to a prior trip/expense or #/account must also short-circuit with zero repo/storage calls
    await act(async () => {
      window.location.hash = '#/t/trip_post_wipe_blocked/e/exp_1';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      window.location.hash = '#/account';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      window.dispatchEvent(new Event('online'));
    });

    // Failed sign-in after wipe must keep wipedSessionRef armed (no silent signInAnonymously on next refresh)
    await expect(
      syncHolder.current!.signInEmailAccount('user@example.com', 'WrongPassword123!'),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await act(async () => {
      await syncHolder.current!.refreshAll();
    });

    expect(syncHolder.current?.sessionMode).toBe('noSession');
    expect(syncHolder.current?.tripHydration).toBe('ready');
    expect(getAccountStatusSpy).not.toHaveBeenCalled();
    expect(getTripWorkspaceSpy).not.toHaveBeenCalled();
    expect(listAdminRequestsSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('rm_last_sync_hhmm')).toBeNull();
  });

  it('Slice 7: renders GlobalPaymentCard account gate for anonymous cloud guests and per-trip push eligibility checklist in PushAndInstallCard', () => {
    const onOpenCreateAccount = vi.fn();
    const cardRef = { current: null };

    // 1. GlobalPaymentCard blocks anonymous cloud guest with calm Sign up callout
    const walletView = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <GlobalPaymentCard
            savedPaymentTemplate={{}}
            activeWorkspace={null}
            isAnonymous
            supportsAccountLinking
            wipeResetCount={0}
            onSaveSavedPaymentTemplate={async (tpl) => tpl}
            onSyncGlobalPaymentsToActiveTrips={async () => ({
              updatedCount: 0,
              preservedCustomCount: 0,
            })}
            onApplySavedPaymentsToActiveTrips={async () => 0}
            onOpenCreateAccount={onOpenCreateAccount}
          />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(screen.getByTestId('wallet-account-required-callout')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-setup-payments-btn')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wallet-account-required-signup-btn'));
    expect(onOpenCreateAccount).toHaveBeenCalledTimes(1);
    walletView.unmount();

    // 2. PushAndInstallCard renders per-trip eligibility checklist (Ready, Muted, Needs PIN or account) + all-open hint
    const makeTripOverview = (
      id: string,
      name: string,
      protectionMode: 'open' | 'pin' | 'account',
    ) => ({
      trip: {
        id,
        name,
        baseCurrency: 'EUR' as const,
        isSettled: false,
        adminUids: ['u_admin'],
        allowedUids: ['u_admin', 'u_me'],
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      },
      members: [
        {
          id: `m_${id}`,
          nickname: 'Me',
          claimedByUids: ['u_me'],
          protectionMode,
          accountOwnerUid: protectionMode === 'account' ? 'u_me' : null,
          isLocked: protectionMode === 'pin',
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        },
      ],
      expenses: [],
      myMemberId: `m_${id}`,
      isAdmin: false,
    });

    const pushView = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <PushAndInstallCard
            cardRef={cardRef}
            trips={[
              makeTripOverview('t_open', 'Weekend Open', 'open'),
              makeTripOverview('t_pin', 'Ski PIN', 'pin'),
              makeTripOverview('t_muted', 'Summer Muted', 'account'),
            ]}
            currentUid="u_me"
            isAnonymous
            supportsAccountLinking
            pushEnabled={false}
            notificationPrefs={{
              addedInvolvingMe: true,
              editedInvolvingMe: true,
              settledWithMe: true,
              allTripActivity: false,
              hideLockScreenAmounts: false,
              mutedTripIds: ['t_muted'],
            }}
            activeTripName="Ski PIN"
            installBrandName="RozdelMúdro"
            pwaStandalone={false}
            pwaInstalling={false}
            pwaCanInstallPrompt={false}
            pwaIosEligible={false}
            detailsOpen={false}
            wipeResetCount={0}
            onSetDetailsOpen={vi.fn()}
            onEnablePush={vi.fn(async () => ({ enabled: true }))}
            onDisablePush={vi.fn(async () => undefined)}
            onSaveNotificationPreferences={vi.fn(async () => undefined)}
            onTriggerPwaInstall={vi.fn(async () => undefined)}
            onOpenPwaGuide={vi.fn()}
            onOpenCreateAccount={onOpenCreateAccount}
          />
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(screen.getByTestId('push-eligibility-checklist')).toBeInTheDocument();
    expect(screen.getByTestId('push-eligibility-status-t_open')).toHaveTextContent(
      'Needs PIN or account',
    );
    expect(screen.getByTestId('push-eligibility-status-t_pin')).toHaveTextContent('Ready');
    expect(screen.getByTestId('push-eligibility-status-t_muted')).toHaveTextContent('Muted');
    expect(screen.queryByTestId('push-guest-protection-hint')).not.toBeInTheDocument();

    // When ALL joined trips are 'open', show push-guest-protection-hint callout
    pushView.rerender(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <PushAndInstallCard
            cardRef={cardRef}
            trips={[makeTripOverview('t_open', 'Weekend Open', 'open')]}
            currentUid="u_me"
            isAnonymous
            supportsAccountLinking
            pushEnabled={false}
            notificationPrefs={{
              addedInvolvingMe: true,
              editedInvolvingMe: true,
              settledWithMe: true,
              allTripActivity: false,
              hideLockScreenAmounts: false,
              mutedTripIds: [],
            }}
            activeTripName="Weekend Open"
            installBrandName="RozdelMúdro"
            pwaStandalone={false}
            pwaInstalling={false}
            pwaCanInstallPrompt={false}
            pwaIosEligible={false}
            detailsOpen={false}
            wipeResetCount={0}
            onSetDetailsOpen={vi.fn()}
            onEnablePush={vi.fn(async () => ({ enabled: true }))}
            onDisablePush={vi.fn(async () => undefined)}
            onSaveNotificationPreferences={vi.fn(async () => undefined)}
            onTriggerPwaInstall={vi.fn(async () => undefined)}
            onOpenPwaGuide={vi.fn()}
            onOpenCreateAccount={onOpenCreateAccount}
          />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(screen.getByTestId('push-guest-protection-hint')).toBeInTheDocument();
  });

  it('filters global wallet trip sync strictly to owned protected members in cloud mode (R1-06)', async () => {
    const { isTripEligibleForGlobalPaymentSync } = await import('../sync/SyncContext');
    const makeTr = (
      mode: 'open' | 'pin' | 'account' | 'account_pin',
      accountOwnerUid: string | null,
      claimedByUids: string[],
      isSettled = false,
    ) => ({
      trip: {
        id: `t_${mode}`,
        name: `Trip ${mode}`,
        baseCurrency: 'EUR' as const,
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        adminUids: ['u_owner'],
        allowedUids: ['u_owner', 'u_me'],
        isArchived: false,
        isSettled,
      },
      myMemberId: 'm_me',
      members: [
        {
          id: 'm_me',
          nickname: 'Me',
          claimedByUids,
          protectionMode: mode,
          accountOwnerUid,
          isLocked: mode === 'pin' || mode === 'account_pin',
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        },
      ],
    });

    // Cloud mode: owned account, owned account_pin, and claimed pin are eligible; open and temp PIN guest are skipped
    expect(isTripEligibleForGlobalPaymentSync(makeTr('account', 'u_me', ['u_me']), 'u_me', true)).toBe(true);
    expect(isTripEligibleForGlobalPaymentSync(makeTr('account_pin', 'u_me', ['u_me', 'u_temp']), 'u_me', true)).toBe(true);
    expect(isTripEligibleForGlobalPaymentSync(makeTr('pin', null, ['u_me']), 'u_me', true)).toBe(true);
    expect(isTripEligibleForGlobalPaymentSync(makeTr('open', null, ['u_me']), 'u_me', true)).toBe(false);
    expect(isTripEligibleForGlobalPaymentSync(makeTr('account_pin', 'u_other', ['u_other', 'u_me']), 'u_me', true)).toBe(false);
    expect(isTripEligibleForGlobalPaymentSync(makeTr('account', 'u_me', ['u_me'], true), 'u_me', true)).toBe(false);
    // Local mode still allows open trips
    expect(isTripEligibleForGlobalPaymentSync(makeTr('open', null, ['u_me']), 'u_me', false)).toBe(true);
  });

  it('refreshes trip state when lockMyMemberToAccount hits confirm-takeover-required or owned-by-other race (R2-01)', async () => {
    const repo = createLocalRepository();
    const trip = await repo.createTrip({
      name: 'Takeover Race Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Petra'],
    });
    const listJoinedSpy = vi.spyOn(repo, 'listJoinedTrips');
    const syncClaimsSpy = vi
      .spyOn(repo, 'syncAccountClaims')
      .mockResolvedValueOnce({
        results: [
          {
            tripId: trip.trip.id,
            memberId: trip.myMemberId!,
            status: 'skipped',
            protectionMode: 'open',
            reason: 'confirm-takeover-required',
          },
        ],
      })
      .mockResolvedValueOnce({
        results: [
          {
            tripId: trip.trip.id,
            memberId: trip.myMemberId!,
            status: 'skipped',
            protectionMode: 'account',
            reason: 'owned-by-other',
          },
        ],
      })
      .mockResolvedValueOnce({
        results: [
          {
            tripId: trip.trip.id,
            memberId: trip.myMemberId!,
            status: 'skipped',
            reason: 'not-joined',
          },
        ],
      });

    let ctxRef: SyncContextValue | null = null;
    function CaptureCtx() {
      ctxRef = useSync();
      return null;
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <SyncProvider repository={repo}>
            <CaptureCtx />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(ctxRef?.trips.length).toBeGreaterThan(0));
    const callsBefore = listJoinedSpy.mock.calls.length;

    await act(async () => {
      await ctxRef!.lockMyMemberToAccount(trip.trip.id, trip.myMemberId!);
    });
    expect(syncClaimsSpy).toHaveBeenCalledTimes(1);
    expect(listJoinedSpy.mock.calls.length).toBeGreaterThan(callsBefore);

    const callsAfterFirst = listJoinedSpy.mock.calls.length;
    await act(async () => {
      await ctxRef!.lockMyMemberToAccount(trip.trip.id, trip.myMemberId!);
    });
    expect(syncClaimsSpy).toHaveBeenCalledTimes(2);
    expect(listJoinedSpy.mock.calls.length).toBeGreaterThan(callsAfterFirst);

    const callsAfterSecond = listJoinedSpy.mock.calls.length;
    await act(async () => {
      await ctxRef!.lockMyMemberToAccount(trip.trip.id, trip.myMemberId!);
    });
    expect(syncClaimsSpy).toHaveBeenCalledTimes(3);
    expect(listJoinedSpy.mock.calls.length).toBeGreaterThan(callsAfterSecond);
  });

  it('surfaces skippedUnprotectedCount notice on global IBAN save and hides overwrite CTA for temp PIN guest workspace (R2-05)', async () => {
    const tempPinWorkspace = {
      trip: {
        id: 'trip_temp_pin',
        name: 'Shared Account PIN Trip',
        baseCurrency: 'EUR' as const,
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        adminUids: ['uid_owner'],
        allowedUids: ['uid_owner', 'uid_me'],
        isArchived: false,
        isSettled: false,
      },
      myMemberId: 'm_owner',
      members: [
        {
          id: 'm_owner',
          nickname: 'Owner',
          claimedByUids: ['uid_owner', 'uid_me'],
          protectionMode: 'account_pin' as const,
          accountOwnerUid: 'uid_owner',
          isLocked: true,
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        },
      ],
      expenses: [],
      settlements: [],
      activity: [],
      subgroups: [],
      isAdmin: false,
      paymentProfiles: {
        m_owner: {
          memberId: 'm_owner',
          iban: 'SK8911000000002612345678',
          configuredByOwner: true,
          updatedAtIso: '2026-12-01T10:00:00.000Z',
        },
      },
    };

    const syncSpy = vi.fn(async () => ({
      updatedCount: 0,
      preservedCustomCount: 0,
      skippedUnprotectedCount: 2,
    }));

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <GlobalPaymentCard
            autoExpandEmpty={true}
            savedPaymentTemplate={{ iban: SYNTHETIC_IBAN }}
            activeWorkspace={tempPinWorkspace}
            currentUid="uid_me"
            isAnonymous={false}
            supportsAccountLinking={true}
            wipeResetCount={0}
            onSaveSavedPaymentTemplate={vi.fn(async (tpl) => tpl)}
            onSyncGlobalPaymentsToActiveTrips={syncSpy}
            onApplySavedPaymentsToActiveTrips={vi.fn(async () => 0)}
            onOpenCreateAccount={vi.fn()}
          />
        </I18nProvider>
      </ThemeProvider>,
    );

    // Temp PIN guest on someone else's account_pin slot must NOT see the overwrite-custom-trips button (real testId!)
    expect(screen.queryByTestId('apply-global-payments-all-trips-btn')).not.toBeInTheDocument();

    // Saving global IBAN surfaces the skipped unprotected trips warning in a dedicated warning Callout
    fireEvent.click(screen.getByTestId('save-global-payments-btn'));
    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByTestId('global-payment-skipped-unprotected-warning'),
    ).toHaveTextContent(/2 trips without a locked name were skipped/i);
  });

  it('computes skippedUnprotectedCount > 0 in cloud SyncContext when an active trip has an open member slot (R3-04)', async () => {
    const baseRepo = createLocalRepository();
    await baseRepo.createTrip({
      name: 'Legacy Open Cloud Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Petra'],
    });
    const baseTrips = await baseRepo.listJoinedTrips();
    // Simulate a cloud-mode repository whose active trip has an unprotected 'open' member slot
    const cloudRepo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      listJoinedTrips: async () =>
        baseTrips.map((tr) => ({
          ...tr,
          members: tr.members.map((m) => ({
            ...m,
            protectionMode: 'open' as const,
            accountOwnerUid: null,
            isLocked: false,
          })),
        })),
    };

    let ctxRef: SyncContextValue | null = null;
    function CaptureCtx() {
      ctxRef = useSync();
      return null;
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <SyncProvider repository={cloudRepo}>
            <CaptureCtx />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(ctxRef?.trips.length).toBe(1));
    let syncRes: { updatedCount: number; preservedCustomCount: number; skippedUnprotectedCount: number } | undefined;
    await act(async () => {
      syncRes = await ctxRef!.syncGlobalPaymentsToActiveTrips({ iban: SYNTHETIC_IBAN }, {});
    });
    expect(syncRes).toEqual({
      updatedCount: 0,
      preservedCustomCount: 0,
      skippedUnprotectedCount: 1,
    });
  });

  it('mutually excludes Log out confirm and pending guest-trip merge/discard actions (A7)', async () => {
    let resolveMerge!: () => void;
    const mergeSpy = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMerge = resolve;
        }),
    );
    const logOutSpy = vi.fn(async () => ({ fullyCleared: true, remainingDbNames: [] }));

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <ProfileIdentityCard
            cardRef={{ current: null }}
            installBrandName="RozdelMúdro"
            isNewTripGateOrigin={false}
            account={{
              uid: 'uid_merge_race',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Partner A',
              email: 'partner.a@example.com',
              emailVerified: true,
            }}
            sessionMode="signedIn"
            supportsAccountLinking
            pendingAnonymousTransfer={{
              prevUid: 'uid_anon_prev',
              prevIdToken: 'tok_valid',
              capturedAtMs: Date.now(),
              isTokenExpired: false,
              guestTrips: [
                { tripId: 'trip_g1', tripName: 'Guest Trip 1', myNickname: 'A' },
              ],
            }}
            showEmailForm={false}
            authTab="signin"
            openedFromTripGate={false}
            wipeResetCount={0}
            onSetShowEmailForm={() => undefined}
            onSetAuthTab={() => undefined}
            onUpdateGlobalDisplayName={async () => 'saved'}
            onLinkEmailAccount={async () => ({
              uid: 'uid_merge_race',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Partner A',
              email: 'partner.a@example.com',
              emailVerified: true,
            })}
            onSignInEmailAccount={async () => ({
              account: {
                uid: 'uid_merge_race',
                isAnonymous: false,
                linkedProvider: 'email',
                displayName: 'Partner A',
                email: 'partner.a@example.com',
                emailVerified: true,
              },
              requiresMergeDecision: false,
            })}
            onCompleteAnonymousTransfer={mergeSpy}
            onSendEmailVerificationLink={async () => undefined}
            onRefreshAccountVerification={async () => ({
              uid: 'uid_merge_race',
              isAnonymous: false,
              linkedProvider: 'email',
              displayName: 'Partner A',
              email: 'partner.a@example.com',
              emailVerified: true,
            })}
            onSendPasswordReset={async () => undefined}
            onMaybeTriggerGoalAutoReturn={() => undefined}
            onLogOut={logOutSpy}
          />
        </I18nProvider>
      </ThemeProvider>,
    );

    // Open Log out confirm box while Merge Consent is visible
    fireEvent.click(screen.getByTestId('profile-logout-btn'));
    const confirmLogoutBtn = await screen.findByTestId('confirm-profile-logout-btn');
    expect(confirmLogoutBtn).not.toBeDisabled();

    // Start Merge -> confirm Logout button must disable and ignore clicks while Merge is in flight
    fireEvent.click(screen.getByTestId('merge-consent-accept-btn'));
    expect(confirmLogoutBtn).toBeDisabled();
    fireEvent.click(confirmLogoutBtn);
    expect(logOutSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveMerge();
    });
    expect(confirmLogoutBtn).not.toBeDisabled();
  });

  it('disables Account header back, inbox, admin, and profile switcher buttons while accountBackDisabled is true (B3)', () => {
    const baseProps = {
      route: 'account' as const,
      activeScreenKind: 'account' as const,
      showAdminNav: true,
      adminPendingCount: 2,
      accountBackDisabled: true,
      brandTitle: 'RozdelMúdro',
      hasPendingInvite: false,
      activeTrip: null,
      isReadOnlyDemo: false,
      isAsyncBusy: false,
      totalInboxBadgeCount: 1,
      inboxAriaLabel: 'Inbox',
      profileVisibleLabel: 'Profile',
      profileAriaLabel: 'Profile',
      isEmailUnverified: false,
      homeHeadingRef: { current: null },
      onCloseAccount: () => undefined,
      onNavigateHome: () => undefined,
      onOpenInboxModal: () => undefined,
      onOpenAccount: () => undefined,
      onOpenAdmin: () => undefined,
      onSelectTripTab: () => undefined,
      onStartAddExpense: () => undefined,
    };

    const { rerender } = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <AppHeader {...baseProps} accountSubView="profile" />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(screen.getByTestId('account-back-btn')).toBeDisabled();
    expect(screen.getByTestId('header-inbox-btn')).toBeDisabled();
    expect(screen.getByTestId('header-admin-btn')).toBeDisabled();

    rerender(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <AppHeader {...baseProps} accountSubView="admin" />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(screen.getByTestId('account-switch-to-profile-btn')).toBeDisabled();
  });

  it('hardens WipeSessionConfirm ARIA, offline dirty copy, focus recovery, and DeviceSafetyCard confirm-time draft check (B1/B2/B4/B5)', async () => {
    const baseConfirmProps = {
      tone: 'neutral' as const,
      cleanPrompt: 'Log out of user@example.com?',
      cleanBody: 'Your trips stay safely in your account.',
      dirtyConsequenceNote: 'Synced trips stay in your account, but unsent changes on this device will be lost.',
      cleanConfirmLabel: 'Log out',
      dirtyConfirmLabel: 'Discard & log out',
      showOfflineNoteWhenClean: true,
      isOnline: false,
      isSyncing: false,
      wipeBusy: false,
      totalQueuedCount: 2,
      totalConflictsCount: 0,
      hasUnsavedDraft: false,
      onSyncNow: async () => undefined,
      onOpenConflictModal: () => undefined,
      onConfirm: () => undefined,
      onCancel: () => undefined,
    };

    const { rerender } = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <WipeSessionConfirm {...baseConfirmProps} />
        </I18nProvider>
      </ThemeProvider>,
    );

    const box = screen.getByTestId('wipe-confirm-box');
    // B2: region uses aria-labelledby without redundant aria-label
    expect(box.getAttribute('aria-labelledby')).toBeTruthy();
    expect(box.getAttribute('aria-label')).toBeNull();
    // B2: Cancel aria-describedby includes both prompt and body IDs
    const cancelBtn = screen.getByTestId('cancel-wipe-device-btn');
    const describedIds = (cancelBtn.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    expect(describedIds).toHaveLength(2);
    // B4: dirty consequence note warns unsent changes will be lost
    expect(screen.getByTestId('wipe-dirty-consequence-note')).toHaveTextContent(
      'unsent changes on this device will be lost',
    );
    // B5: offline dirty logout shows logoutOfflineNote (never misleading auto-send suffix)
    const offlineHint = screen.getByTestId('wipe-offline-queued-hint');
    expect(offlineHint).toHaveTextContent('internet connection to log in again');
    expect(offlineHint.textContent).not.toMatch(/automatically/i);

    // B4: when queued edits finish draining (2 -> 0), focus returns to Cancel
    const confirmBtn = screen.getByTestId('confirm-wipe-device-btn');
    confirmBtn.focus();
    expect(document.activeElement).toBe(confirmBtn);
    rerender(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <WipeSessionConfirm {...baseConfirmProps} isOnline totalQueuedCount={0} />
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(document.activeElement).toBe(cancelBtn);

    // B1: DeviceSafetyCard re-checks checkHasUnsavedDraft at confirm time and shows action-neutral draft note
    cleanup();
    let dirtyDraft = false;
    const wipeSpy = vi.fn(async () => ({ fullyCleared: true, remainingDbNames: [] }));
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <DeviceSafetyCard
            uid="uid_guest_b1"
            isAnonymous
            supportsAccountLinking
            isOnline
            isSyncing={false}
            totalQueuedCount={0}
            totalConflictsCount={0}
            checkHasUnsavedDraft={() => dirtyDraft}
            onSyncNow={async () => undefined}
            onOpenConflictModal={() => undefined}
            onWipeDeviceAndSignOut={wipeSpy}
            onWipeAttempted={() => undefined}
            onWipeCompleted={() => undefined}
          />
        </I18nProvider>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByTestId('wipe-device-cache'));
    expect(screen.queryByTestId('wipe-unsaved-draft-note')).toBeNull();
    // User dirties a form while confirm box is open -> first Confirm upgrades box instead of wiping
    dirtyDraft = true;
    fireEvent.click(screen.getByTestId('confirm-wipe-device-btn'));
    expect(wipeSpy).not.toHaveBeenCalled();
    const draftNote = await screen.findByTestId('wipe-unsaved-draft-note');
    expect(draftNote).toHaveTextContent('You have an unsaved draft — continuing will discard it.');
    expect(draftNote.textContent).not.toMatch(/Logging out/i);
    // Focus moved safely back to Cancel on draft upgrade
    expect(document.activeElement).toBe(screen.getByTestId('cancel-wipe-device-btn'));
  });
});
