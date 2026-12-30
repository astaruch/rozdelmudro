import 'fake-indexeddb/auto';
import { createElement, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { GlobalPaymentCard } from '../components/account/GlobalPaymentCard';
import { ProfileIdentityCard } from '../components/account/ProfileIdentityCard';
import { CreateTripPanel } from '../components/home/CreateTripPanel';
import { PaymentModal } from '../components/PaymentModal';
import { TripAdminCard } from '../components/trip/TripAdminCard';
import { TripMembersCard } from '../components/trip/TripMembersCard';
import { TripMySettingsCard } from '../components/trip/TripMySettingsCard';
import { TripSubgroupsCard } from '../components/trip/TripSubgroupsCard';
import type {
  NotificationPreferences,
  PaymentProfile,
  SavedPaymentTemplate,
  TripMember,
  TripSummary,
} from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  DEFAULT_NOTIFICATION_PREFERENCES,
  SyncProvider,
} from '../sync';
import type { SyncAccountStatus } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

const BASE_PREFS: NotificationPreferences = {
  ...DEFAULT_NOTIFICATION_PREFERENCES,
  mutedTripIds: [],
};

const BASE_ACCOUNT: SyncAccountStatus = {
  uid: 'uid_user_1',
  isAnonymous: false,
  linkedProvider: 'email',
  displayName: 'Jano',
  email: 'user@example.com',
  emailVerified: true,
  isPlatformAdmin: true,
};

const BASE_TRIP: TripSummary = {
  id: 'trip_alpha',
  name: 'Tatry 2026',
  baseCurrency: 'EUR',
  createdAtIso: '2026-12-01T10:00:00.000Z',
  updatedAtIso: '2026-12-01T10:00:00.000Z',
  allowedUids: ['uid_user_1'],
  adminUids: ['uid_user_1'],
  isSettled: false,
};

const BASE_MEMBER: TripMember = {
  id: 'mem_jano',
  nickname: 'Jano',
  claimedByUids: ['uid_user_1'],
  protectionMode: 'account',
  accountOwnerUid: 'uid_user_1',
  isLocked: false,
  isArchived: false,
  createdAtIso: '2026-12-01T10:00:00.000Z',
};

function wrap(node: ReturnType<typeof createElement>) {
  return createElement(ThemeProvider, {
    initialTheme: 'light',
    children: createElement(I18nProvider, {
      initialLocale: 'en',
      children: node,
    }),
  });
}

describe('Branch 3 Commit 2 — Dirty Draft Survival, SW Deep-Link Guard & Frozen PaymentModal', () => {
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

  it('preserves dirty drafts across remote prop refreshes in GlobalPaymentCard, ProfileIdentityCard, TripAdminCard, and TripMySettingsCard, while resetting on scope/wipe', async () => {
    // 1. GlobalPaymentCard
    const initialTpl: SavedPaymentTemplate = {
      iban: 'SK8911000000002612345678',
      holderName: 'Jano Test',
    };
    const { rerender: rerenderGlobal, unmount: unmountGlobal } = render(
      wrap(
        createElement(GlobalPaymentCard, {
          savedPaymentTemplate: initialTpl,
          activeWorkspace: null,
          isAnonymous: false,
          sessionMode: 'signedIn',
          supportsAccountLinking: true,
          autoExpandEmpty: false,
          wipeResetCount: 0,
          onSaveSavedPaymentTemplate: async (t) => t,
          onSyncGlobalPaymentsToActiveTrips: async () => ({
            updatedCount: 0,
            preservedCustomCount: 0,
          }),
          onApplySavedPaymentsToActiveTrips: async () => 0,
          onOpenCreateAccount: () => undefined,
        }),
      ),
    );

    fireEvent.click(screen.getByTestId('wallet-edit-payments-btn'));
    const ibanInput = screen.getByTestId('global-payment-iban-input') as HTMLInputElement;
    fireEvent.change(ibanInput, { target: { value: 'SK3112000000198742637541' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    // Remote prop update arrives while dirty -> draft preserved & Load latest banner shown
    rerenderGlobal(
      wrap(
        createElement(GlobalPaymentCard, {
          savedPaymentTemplate: {
            iban: 'SK8911000000002612345678',
            holderName: 'Remote Updated Holder',
          },
          activeWorkspace: null,
          isAnonymous: false,
          sessionMode: 'signedIn',
          supportsAccountLinking: true,
          autoExpandEmpty: false,
          wipeResetCount: 0,
          onSaveSavedPaymentTemplate: async (t) => t,
          onSyncGlobalPaymentsToActiveTrips: async () => ({
            updatedCount: 0,
            preservedCustomCount: 0,
          }),
          onApplySavedPaymentsToActiveTrips: async () => 0,
          onOpenCreateAccount: () => undefined,
        }),
      ),
    );
    expect(ibanInput.value).toBe('SK3112000000198742637541');
    expect(screen.getByTestId('global-payment-remote-updated')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('global-payment-load-latest-btn'));
    expect(ibanInput.value).toBe('SK8911000000002612345678');
    expect(screen.queryByTestId('global-payment-remote-updated')).not.toBeInTheDocument();
    unmountGlobal();

    // 2. ProfileIdentityCard
    const { rerender: rerenderProfile, unmount: unmountProfile } = render(
      wrap(
        createElement(ProfileIdentityCard, {
          cardRef: { current: null },
          account: BASE_ACCOUNT,
          sessionMode: 'signedIn',
          supportsAccountLinking: true,
          installBrandName: 'RozdelMúdro',
          openedFromTripGate: false,
          pendingAnonymousTransfer: null,
          showEmailForm: false,
          authTab: 'create',
          wipeResetCount: 0,
          onSetShowEmailForm: () => undefined,
          onSetAuthTab: () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onLinkEmailAccount: async () => BASE_ACCOUNT,
          onSignInEmailAccount: async () => ({
            account: BASE_ACCOUNT,
            requiresMergeDecision: false,
          }),
          onCompleteAnonymousTransfer: async () => undefined,
          onSendEmailVerificationLink: async () => undefined,
          onRefreshAccountVerification: async () => BASE_ACCOUNT,
          onSendPasswordReset: async () => undefined,
          onMaybeTriggerGoalAutoReturn: () => undefined,
          onContinueToTripRequest: () => undefined,
          isNewTripGateOrigin: false,
        }),
      ),
    );
    const nameInput = screen.getByTestId('global-display-name-input') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Jano Draft' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    // Same UID remote change -> preserved + banner
    rerenderProfile(
      wrap(
        createElement(ProfileIdentityCard, {
          cardRef: { current: null },
          account: { ...BASE_ACCOUNT, displayName: 'Jano Remote' },
          sessionMode: 'signedIn',
          supportsAccountLinking: true,
          installBrandName: 'RozdelMúdro',
          openedFromTripGate: false,
          pendingAnonymousTransfer: null,
          showEmailForm: false,
          authTab: 'create',
          wipeResetCount: 0,
          onSetShowEmailForm: () => undefined,
          onSetAuthTab: () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onLinkEmailAccount: async () => BASE_ACCOUNT,
          onSignInEmailAccount: async () => ({
            account: BASE_ACCOUNT,
            requiresMergeDecision: false,
          }),
          onCompleteAnonymousTransfer: async () => undefined,
          onSendEmailVerificationLink: async () => undefined,
          onRefreshAccountVerification: async () => BASE_ACCOUNT,
          onSendPasswordReset: async () => undefined,
          onMaybeTriggerGoalAutoReturn: () => undefined,
          onContinueToTripRequest: () => undefined,
          isNewTripGateOrigin: false,
        }),
      ),
    );
    expect(nameInput.value).toBe('Jano Draft');
    expect(screen.getByTestId('profile-name-remote-updated')).toBeInTheDocument();

    // Switching UID resets immediately
    rerenderProfile(
      wrap(
        createElement(ProfileIdentityCard, {
          cardRef: { current: null },
          account: { ...BASE_ACCOUNT, uid: 'uid_user_2', displayName: 'Eva' },
          sessionMode: 'signedIn',
          supportsAccountLinking: true,
          installBrandName: 'RozdelMúdro',
          openedFromTripGate: false,
          pendingAnonymousTransfer: null,
          showEmailForm: false,
          authTab: 'create',
          wipeResetCount: 0,
          onSetShowEmailForm: () => undefined,
          onSetAuthTab: () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onLinkEmailAccount: async () => BASE_ACCOUNT,
          onSignInEmailAccount: async () => ({
            account: BASE_ACCOUNT,
            requiresMergeDecision: false,
          }),
          onCompleteAnonymousTransfer: async () => undefined,
          onSendEmailVerificationLink: async () => undefined,
          onRefreshAccountVerification: async () => BASE_ACCOUNT,
          onSendPasswordReset: async () => undefined,
          onMaybeTriggerGoalAutoReturn: () => undefined,
          onContinueToTripRequest: () => undefined,
          isNewTripGateOrigin: false,
        }),
      ),
    );
    expect(nameInput.value).toBe('Eva');
    unmountProfile();

    // 3. TripAdminCard
    const { rerender: rerenderAdmin, unmount: unmountAdmin } = render(
      wrap(
        createElement(TripAdminCard, {
          trip: BASE_TRIP,
          unsettledTransfersCount: 0,
          onRenameTrip: async () => undefined,
          onSetTripSettled: async () => undefined,
        }),
      ),
    );
    const renameInput = screen.getByTestId('rename-trip-input') as HTMLInputElement;
    fireEvent.change(renameInput, { target: { value: 'Tatry Draft' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    // Same tripId remote name change -> draft preserved + banner
    rerenderAdmin(
      wrap(
        createElement(TripAdminCard, {
          trip: { ...BASE_TRIP, name: 'Tatry Remote' },
          unsettledTransfersCount: 0,
          onRenameTrip: async () => undefined,
          onSetTripSettled: async () => undefined,
        }),
      ),
    );
    expect(renameInput.value).toBe('Tatry Draft');
    expect(screen.getByTestId('trip-rename-remote-updated')).toBeInTheDocument();

    // Different tripId -> resets cleanly
    rerenderAdmin(
      wrap(
        createElement(TripAdminCard, {
          trip: { ...BASE_TRIP, id: 'trip_beta', name: 'Alpy 2026' },
          unsettledTransfersCount: 0,
          onRenameTrip: async () => undefined,
          onSetTripSettled: async () => undefined,
        }),
      ),
    );
    expect(renameInput.value).toBe('Alpy 2026');
    unmountAdmin();

    // 4. TripMySettingsCard (nickname + payment fields)
    const paymentSectionRef = { current: null };
    const serverProfileA: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK8911000000002612345678',
      holderName: 'Jano',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:00:00.000Z',
    };
    const { rerender: rerenderMy, unmount: unmountMy } = render(
      wrap(
        createElement(TripMySettingsCard, {
          tripId: 'trip_alpha',
          myMember: BASE_MEMBER,
          accountDisplayName: 'Jano',
          myServerPaymentProfile: serverProfileA,
          savedPaymentTemplate: {},
          notificationPrefs: BASE_PREFS,
          paymentSectionRef,
          onRenameTripMember: async () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onSavePaymentProfile: async () => serverProfileA,
          onDeletePaymentProfile: async () => undefined,
          onSetOrVerifyMemberPin: async () => undefined,
          onSaveNotificationPreferences: async () => undefined,
        }),
      ),
    );
    const nickInput = screen.getByTestId('settings-profile-name-input') as HTMLInputElement;
    const tripIbanInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    fireEvent.change(nickInput, { target: { value: 'Jano Local' } });
    fireEvent.change(tripIbanInput, { target: { value: 'SK3112000000198742637541' } });
    expect(document.querySelectorAll('[data-rm-unsaved-draft="true"]').length).toBeGreaterThanOrEqual(
      2,
    );

    // Remote refresh on same tripId + myMember -> both drafts survive and show notices
    rerenderMy(
      wrap(
        createElement(TripMySettingsCard, {
          tripId: 'trip_alpha',
          myMember: { ...BASE_MEMBER, nickname: 'Jano Remote' },
          accountDisplayName: 'Jano',
          myServerPaymentProfile: {
            ...serverProfileA,
            holderName: 'Jano Remote Holder',
            updatedAtIso: '2026-12-10T11:00:00.000Z',
          },
          savedPaymentTemplate: {},
          notificationPrefs: BASE_PREFS,
          paymentSectionRef,
          onRenameTripMember: async () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onSavePaymentProfile: async () => serverProfileA,
          onDeletePaymentProfile: async () => undefined,
          onSetOrVerifyMemberPin: async () => undefined,
          onSaveNotificationPreferences: async () => undefined,
        }),
      ),
    );
    expect(nickInput.value).toBe('Jano Local');
    expect(tripIbanInput.value).toBe('SK3112000000198742637541');
    expect(screen.getByTestId('trip-nickname-remote-updated')).toBeInTheDocument();
    expect(screen.getByTestId('trip-payment-remote-updated')).toBeInTheDocument();

    // Switching tripId resets both cleanly
    rerenderMy(
      wrap(
        createElement(TripMySettingsCard, {
          tripId: 'trip_beta',
          myMember: { ...BASE_MEMBER, id: 'mem_beta', nickname: 'Beta Jano' },
          accountDisplayName: 'Jano',
          myServerPaymentProfile: undefined,
          savedPaymentTemplate: {},
          notificationPrefs: BASE_PREFS,
          paymentSectionRef,
          onRenameTripMember: async () => undefined,
          onUpdateGlobalDisplayName: async () => undefined,
          onSavePaymentProfile: async () => null,
          onDeletePaymentProfile: async () => undefined,
          onSetOrVerifyMemberPin: async () => undefined,
          onSaveNotificationPreferences: async () => undefined,
        }),
      ),
    );
    expect(nickInput.value).toBe('Beta Jano');
    expect((screen.getByTestId('payment-iban-input') as HTMLInputElement).value).toBe('');
    unmountMy();
  });

  it('marks data-rm-unsaved-draft="true" on TripMembersCard, TripSubgroupsCard, and CreateTripPanel when dirty', () => {
    function DraftCardsHarness() {
      const [tripName, setTripName] = useState('');
      return createElement(
        'div',
        null,
        createElement(TripMembersCard, {
          trip: BASE_TRIP,
          members: [BASE_MEMBER],
          myMemberId: BASE_MEMBER.id,
          currentUid: BASE_ACCOUNT.uid,
          isAdmin: true,
          isReadOnlyDemo: false,
          onAddTripMembersBatch: async () => ({
            addedMembers: [BASE_MEMBER],
            existingMatchedMembers: [],
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          }),
          onSetMemberAdmin: async () => undefined,
          onMergeMembers: async () => undefined,
          onAdminResetMemberPin: async () => undefined,
          onReleaseMemberClaim: async () => undefined,
        }),
        createElement(TripSubgroupsCard, {
          tripId: BASE_TRIP.id,
          members: [BASE_MEMBER],
          subgroups: [],
          isReadOnlyDemo: false,
          onSaveSubgroup: async () => undefined,
          onDeleteSubgroup: async () => undefined,
        }),
        createElement(CreateTripPanel, {
          brandTitle: 'RozdelMúdro',
          account: BASE_ACCOUNT,
          visibleTripsCount: 1,
          openPendingRequestsCount: 0,
          newTripName: tripName,
          newTripCurrency: 'EUR',
          newTripCreator: BASE_ACCOUNT.displayName,
          newTripMembers: '',
          createTripError: null,
          isCreatingTrip: false,
          stageVerifyBusy: false,
          stageVerifyNotice: null,
          stageVerifyError: null,
          onChangeTripName: setTripName,
          onChangeTripCurrency: () => undefined,
          onChangeTripCreator: () => undefined,
          onChangeTripMembers: () => undefined,
          onSubmitCreateTrip: async () => undefined,
          onCancelCreateTrip: () => undefined,
          onClosePanel: () => undefined,
          onOpenAccount: () => undefined,
          onSwitchToPasteInvite: () => undefined,
          onOpenDemoTrip: () => undefined,
          onStageCheckVerified: async () => undefined,
          onStageResendVerification: async () => undefined,
        }),
      );
    }

    render(wrap(createElement(DraftCardsHarness)));
    expect(document.querySelectorAll('[data-rm-unsaved-draft="true"]')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('open-add-trip-members-btn'));
    fireEvent.change(screen.getByTestId('add-trip-members-textarea'), {
      target: { value: 'Peter' },
    });
    // Closing modal via Escape preserves host draft on TripMembersCard so data-rm-unsaved-draft stays 1
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelectorAll('[data-rm-unsaved-draft="true"]')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('toggle-new-subgroup-btn'));
    expect(document.querySelectorAll('[data-rm-unsaved-draft="true"]')).toHaveLength(2);

    fireEvent.change(document.getElementById('trip-name-input')!, {
      target: { value: 'New Draft Trip' },
    });
    expect(document.querySelectorAll('[data-rm-unsaved-draft="true"]')).toHaveLength(3);
  });

  it('guards SW RM_NAVIGATE_DEEP_LINK with a non-blocking inline banner (zero window.confirm, zero listener churn, focus on Stay)', async () => {
    const swListeners = new Set<(event: MessageEvent) => void>();
    const addEventListenerSpy = vi.fn((type: string, cb: (event: MessageEvent) => void) => {
      if (type === 'message') swListeners.add(cb);
    });
    const removeEventListenerSpy = vi.fn((type: string, cb: (event: MessageEvent) => void) => {
      if (type === 'message') swListeners.delete(cb);
    });
    const fakeController = { scriptURL: `${window.location.origin}/sw.js` };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: fakeController,
        addEventListener: addEventListenerSpy,
        removeEventListener: removeEventListenerSpy,
      },
    });
    const confirmSpy = vi.spyOn(window, 'confirm');

    const repo = createLocalRepository({ uidOverride: 'uid_sw_guard' });
    await repo.createTrip({
      name: 'SW Guard Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Jano',
      initialMemberNames: ['Eva'],
    });

    render(
      wrap(
        createElement(SyncProvider, {
          repository: repo,
          children: createElement(App),
        }),
      ),
    );

    fireEvent.click(await screen.findByText('SW Guard Trip'));
    fireEvent.click(await screen.findByTestId('header-add-expense-btn'));
    const descInput = (await screen.findByTestId('expense-description-input')) as HTMLInputElement;

    const listenerCountBeforeTyping = addEventListenerSpy.mock.calls.filter(
      ([t]) => t === 'message',
    ).length;

    fireEvent.change(descInput, { target: { value: 'Unsaved mountain lunch' } });
    fireEvent.change(descInput, { target: { value: 'Unsaved mountain lunch 2' } });

    // Zero SW listener churn while typing into form draft!
    const listenerCountAfterTyping = addEventListenerSpy.mock.calls.filter(
      ([t]) => t === 'message',
    ).length;
    expect(listenerCountAfterTyping).toBe(listenerCountBeforeTyping);

    const dispatchSwDeepLink = (deepLink: string) => {
      const event = {
        origin: window.location.origin,
        source: fakeController,
        data: { type: 'RM_NAVIGATE_DEEP_LINK', deepLink },
      } as unknown as MessageEvent;
      for (const listener of swListeners) {
        listener(event);
      }
    };

    act(() => {
      dispatchSwDeepLink('#/account');
    });

    expect(confirmSpy).not.toHaveBeenCalled();
    const banner = await screen.findByTestId('sw-deeplink-draft-banner');
    expect(banner).toHaveTextContent('Profile');
    const stayBtn = screen.getByTestId('sw-deeplink-stay-btn');
    expect(document.activeElement).toBe(stayBtn);
    expect(descInput.value).toBe('Unsaved mountain lunch 2');

    // Click Stay -> stays on ExpenseFormView with draft intact
    fireEvent.click(stayBtn);
    expect(screen.queryByTestId('sw-deeplink-draft-banner')).not.toBeInTheDocument();
    expect(descInput.value).toBe('Unsaved mountain lunch 2');

    // Deliver again and click Discard & open -> navigates to Profile
    act(() => {
      dispatchSwDeepLink('#/account');
    });
    fireEvent.click(await screen.findByTestId('sw-deeplink-proceed-btn'));
    expect(await screen.findByTestId('profile-hero-card')).toBeInTheDocument();
  });

  it('freezes recipientProfile in PaymentModal on mount, ignores identical-field clones, and offers Refresh QR on real field changes', async () => {
    const profileV1: PaymentProfile = {
      memberId: 'mem_eva',
      iban: 'SK3112000000198742637541',
      holderName: 'Eva Test',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:00:00.000Z',
    };
    const transfer = {
      fromMemberId: 'mem_jano',
      toMemberId: 'mem_eva',
      amountMinor: 2500,
    };

    const { rerender } = render(
      wrap(
        createElement(PaymentModal, {
          transfer,
          fromMemberName: 'Jano',
          toMemberName: 'Eva',
          tripName: 'Tatry 2026',
          baseCurrency: 'EUR',
          recipientProfile: profileV1,
          recipientIsClaimed: true,
          onClose: () => undefined,
          onMarkPaid: async () => undefined,
        }),
      ),
    );

    await waitFor(() => {
      expect(screen.getByTestId('payment-modal')).toHaveTextContent('SK31 1200 0000 1987 4263 7541');
    });
    expect(screen.queryByTestId('payment-modal-profile-changed-banner')).not.toBeInTheDocument();
    // Persistent pre-mounted polite live region exists and is empty before any remote change
    expect(screen.getByTestId('payment-profile-changed-live-region')).toHaveTextContent('');

    // Clone with identical fields (different object reference + updatedAtIso) -> NO false banner!
    rerender(
      wrap(
        createElement(PaymentModal, {
          transfer,
          fromMemberName: 'Jano',
          toMemberName: 'Eva',
          tripName: 'Tatry 2026',
          baseCurrency: 'EUR',
          recipientProfile: {
            ...profileV1,
            updatedAtIso: '2026-12-10T10:05:00.000Z',
          },
          recipientIsClaimed: true,
          onClose: () => undefined,
          onMarkPaid: async () => undefined,
        }),
      ),
    );
    expect(screen.queryByTestId('payment-modal-profile-changed-banner')).not.toBeInTheDocument();

    // Real IBAN change -> QR stays frozen on V1 and banner offers Refresh QR!
    const profileV2: PaymentProfile = {
      ...profileV1,
      iban: 'DE89370400440532013000',
      updatedAtIso: '2026-12-10T10:10:00.000Z',
    };
    rerender(
      wrap(
        createElement(PaymentModal, {
          transfer,
          fromMemberName: 'Jano',
          toMemberName: 'Eva',
          tripName: 'Tatry 2026',
          baseCurrency: 'EUR',
          recipientProfile: profileV2,
          recipientIsClaimed: true,
          onClose: () => undefined,
          onMarkPaid: async () => undefined,
        }),
      ),
    );
    expect(screen.getByTestId('payment-modal-profile-changed-banner')).toBeInTheDocument();
    expect(screen.getByTestId('payment-profile-changed-live-region')).not.toHaveTextContent('');
    expect(screen.getByTestId('payment-modal')).toHaveTextContent('SK31 1200 0000 1987 4263 7541');

    // Click Refresh QR -> updates to V2 and hides banner
    fireEvent.click(screen.getByTestId('payment-modal-refresh-qr-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('payment-modal-profile-changed-banner')).not.toBeInTheDocument();
      expect(screen.getByTestId('payment-modal')).toHaveTextContent('DE89 3704 0044 0532 0130 00');
    });
  });

  it('preserves characters typed into TripMySettingsCard nickname and payment fields while a save is in flight', async () => {
    let resolveRename!: () => void;
    let resolvePayment!: (profile: PaymentProfile | null) => void;
    const myMember: TripMember = {
      id: 'mem_jano',
      nickname: 'Jano',
      claimedByUids: ['uid_jano'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jano',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-10T10:00:00.000Z',
    };

    render(
      wrap(
        createElement(TripMySettingsCard, {
          tripId: 'trip_inflight_save',
          myMember,
          accountDisplayName: 'Jano',
          myServerPaymentProfile: undefined,
          savedPaymentTemplate: {},
          notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] },
          paymentSectionRef: { current: null },
          onRenameTripMember: () =>
            new Promise<void>((res) => {
              resolveRename = res;
            }),
          onUpdateGlobalDisplayName: async () => undefined,
          onSavePaymentProfile: () =>
            new Promise<PaymentProfile | null>((res) => {
              resolvePayment = res;
            }),
          onDeletePaymentProfile: async () => undefined,
          onSetOrVerifyMemberPin: async () => undefined,
          onSaveNotificationPreferences: async () => undefined,
        }),
      ),
    );

    // 1. Nickname typed while rename is in flight survives completion and stays dirty
    const nickInput = screen.getByTestId('settings-profile-name-input') as HTMLInputElement;
    fireEvent.change(nickInput, { target: { value: 'Jano v1' } });
    fireEvent.click(screen.getByTestId('settings-save-profile-name'));
    fireEvent.change(nickInput, { target: { value: 'Jano v2 while saving' } });

    await act(async () => {
      resolveRename();
    });
    await waitFor(() => {
      expect(nickInput.value).toBe('Jano v2 while saving');
    });
    expect(nickInput.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    // 2. Payment IBAN typed while payment save is in flight survives completion and stays dirty
    const ibanInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    fireEvent.change(ibanInput, { target: { value: 'SK8911000000002612345678' } });
    fireEvent.click(screen.getByTestId('save-payment-profile-btn'));
    fireEvent.change(ibanInput, { target: { value: 'SK3112000000198742637541' } });

    await act(async () => {
      resolvePayment({
        memberId: 'mem_jano',
        iban: 'SK8911000000002612345678',
        configuredByOwner: true,
        updatedAtIso: '2026-12-10T10:15:00.000Z',
      });
    });
    await waitFor(() => {
      expect(ibanInput.value).toBe('SK3112000000198742637541');
    });
    expect(ibanInput.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();
  });

  it('keeps PaymentFieldsForm mounted during first-time saveAlsoGlobal mid-save edits and avoids false remote-update banner after mid-clear typing (R2-6)', async () => {
    let resolveSave!: (profile: PaymentProfile | null) => void;
    let resolveClear!: () => void;
    const myMember: TripMember = {
      id: 'mem_jano',
      nickname: 'Jano',
      claimedByUids: ['uid_jano'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jano',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-10T10:00:00.000Z',
    };

    const makeProps = (
      serverProfile: PaymentProfile | undefined,
      globalTemplate: Partial<PaymentProfile>,
    ) => ({
      tripId: 'trip_r2_6',
      myMember,
      accountDisplayName: 'Jano',
      myServerPaymentProfile: serverProfile,
      savedPaymentTemplate: globalTemplate,
      notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] },
      paymentSectionRef: { current: null },
      onRenameTripMember: async () => undefined,
      onUpdateGlobalDisplayName: async () => undefined,
      onSavePaymentProfile: () =>
        new Promise<PaymentProfile | null>((res) => {
          resolveSave = res;
        }),
      onDeletePaymentProfile: () =>
        new Promise<void>((res) => {
          resolveClear = res;
        }),
      onSetOrVerifyMemberPin: async () => undefined,
      onSaveNotificationPreferences: async () => undefined,
    });

    const { rerender } = render(wrap(createElement(TripMySettingsCard, makeProps(undefined, {}))));

    // 1. First-time inline save (saveAlsoGlobal defaults true) + mid-save edit -> form stays mounted!
    const ibanInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    fireEvent.change(ibanInput, { target: { value: 'SK8911000000002612345678' } });
    fireEvent.click(screen.getByTestId('save-payment-profile-btn'));
    fireEvent.change(ibanInput, { target: { value: 'SK3112000000198742637541' } });

    const savedProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK8911000000002612345678',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:20:00.000Z',
    };
    await act(async () => {
      resolveSave(savedProfile);
    });
    rerender(
      wrap(
        createElement(
          TripMySettingsCard,
          makeProps(savedProfile, { iban: 'SK8911000000002612345678' }),
        ),
      ),
    );
    expect((screen.getByTestId('payment-iban-input') as HTMLInputElement).value).toBe(
      'SK3112000000198742637541',
    );

    // 2. Clear payment profile + mid-clear typing -> preserves typed IBAN with ZERO false "Updated elsewhere" banner!
    fireEvent.click(screen.getByTestId('clear-payment-profile-btn'));
    fireEvent.click(await screen.findByTestId('confirm-clear-payment-profile-btn'));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'DE89370400440532013000' },
    });

    await act(async () => {
      resolveClear();
    });
    rerender(
      wrap(
        createElement(
          TripMySettingsCard,
          makeProps(undefined, { iban: 'SK8911000000002612345678' }),
        ),
      ),
    );
    expect((screen.getByTestId('payment-iban-input') as HTMLInputElement).value).toBe(
      'DE89370400440532013000',
    );
    expect(screen.queryByTestId('trip-payment-remote-updated')).not.toBeInTheDocument();
  });

  it('R3-5: retains custom PaymentFieldsForm when edited mid-clear or mid-save from freshly mounted derived-custom mode', async () => {
    let resolveClear!: () => void;
    let resolveSave!: (profile: PaymentProfile | null) => void;
    const myMember: TripMember = {
      id: 'mem_jano',
      nickname: 'Jano',
      claimedByUids: ['uid_jano'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jano',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-10T10:00:00.000Z',
    };
    const globalTemplate: Partial<PaymentProfile> = {
      iban: 'SK8911000000002612345678',
    };
    const customProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK3112000000198742637541',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:25:00.000Z',
    };

    const makeProps = (serverProfile: PaymentProfile | undefined) => ({
      tripId: 'trip_r3_5',
      myMember,
      accountDisplayName: 'Jano',
      myServerPaymentProfile: serverProfile,
      savedPaymentTemplate: globalTemplate,
      notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] },
      paymentSectionRef: { current: null },
      onRenameTripMember: async () => undefined,
      onUpdateGlobalDisplayName: async () => undefined,
      onSavePaymentProfile: () =>
        new Promise<PaymentProfile | null>((res) => {
          resolveSave = res;
        }),
      onDeletePaymentProfile: () =>
        new Promise<void>((res) => {
          resolveClear = res;
        }),
      onSetOrVerifyMemberPin: async () => undefined,
      onSaveNotificationPreferences: async () => undefined,
    });

    // Case 1: Fresh mount in derived-'custom' mode (userPickedPaymentMode === null).
    // Clear profile, type a replacement IBAN mid-clear, parent clears myServerPaymentProfile -> must stay in custom mode!
    const clearRender = render(wrap(createElement(TripMySettingsCard, makeProps(customProfile))));
    fireEvent.click(screen.getByTestId('clear-payment-profile-btn'));
    fireEvent.click(await screen.findByTestId('confirm-clear-payment-profile-btn'));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'DE89370400440532013000' },
    });

    // Even if parent props update BEFORE promise finishes (as SyncContext does), form remains in custom mode.
    clearRender.rerender(wrap(createElement(TripMySettingsCard, makeProps(undefined))));
    expect((screen.getByTestId('payment-iban-input') as HTMLInputElement).value).toBe(
      'DE89370400440532013000',
    );

    await act(async () => {
      resolveClear();
    });
    const postClearInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    expect(postClearInput.value).toBe('DE89370400440532013000');
    expect(postClearInput.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();
    expect(screen.queryByTestId('trip-payment-remote-updated')).not.toBeInTheDocument();
    clearRender.unmount();

    // Case 2: Fresh mount in derived-'custom' mode; save custom values matching globalTemplate
    // (updateGlobalTemplate === false) while typing further edits mid-save -> must stay in custom mode!
    const saveRender = render(wrap(createElement(TripMySettingsCard, makeProps(customProfile))));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'SK8911000000002612345678' },
    });
    fireEvent.click(screen.getByTestId('save-payment-profile-btn'));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'CH9300762011623852957' },
    });

    const syncedProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK8911000000002612345678',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:30:00.000Z',
    };
    saveRender.rerender(wrap(createElement(TripMySettingsCard, makeProps(syncedProfile))));
    await act(async () => {
      resolveSave(syncedProfile);
    });
    const postSaveInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    expect(postSaveInput.value).toBe('CH9300762011623852957');
    expect(postSaveInput.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();
  });

  it('R4-5: preserves derived custom form on remote passive refresh before Save/Clear and across apply-global mid-flight edits', async () => {
    let resolveApply!: (profile: PaymentProfile | null) => void;
    const myMember: TripMember = {
      id: 'mem_jano',
      nickname: 'Jano',
      claimedByUids: ['uid_jano'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jano',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-12-10T10:00:00.000Z',
    };
    const globalTemplate: Partial<PaymentProfile> = {
      iban: 'SK8911000000002612345678',
    };
    const customProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK3112000000198742637541',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:25:00.000Z',
    };
    const syncedGlobalProfile: PaymentProfile = {
      memberId: 'mem_jano',
      iban: 'SK8911000000002612345678',
      configuredByOwner: true,
      updatedAtIso: '2026-12-10T10:35:00.000Z',
    };

    const makeProps = (serverProfile: PaymentProfile | undefined) => ({
      tripId: 'trip_r4_5',
      myMember,
      accountDisplayName: 'Jano',
      myServerPaymentProfile: serverProfile,
      savedPaymentTemplate: globalTemplate,
      notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] },
      paymentSectionRef: { current: null },
      onRenameTripMember: async () => undefined,
      onUpdateGlobalDisplayName: async () => undefined,
      onSavePaymentProfile: () =>
        new Promise<PaymentProfile | null>((res) => {
          resolveApply = res;
        }),
      onDeletePaymentProfile: async () => undefined,
      onSetOrVerifyMemberPin: async () => undefined,
      onSaveNotificationPreferences: async () => undefined,
    });

    // Case 1: Fresh mount in derived-'custom' mode; user types unsaved draft (no Save/Clear clicked yet),
    // then remote passive refresh clears OR syncs `myServerPaymentProfile` -> form + draft marker MUST stay mounted!
    const passiveRender = render(wrap(createElement(TripMySettingsCard, makeProps(customProfile))));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'CH9300762011623852957' },
    });

    passiveRender.rerender(wrap(createElement(TripMySettingsCard, makeProps(undefined))));
    let input = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    expect(input.value).toBe('CH9300762011623852957');
    expect(input.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    passiveRender.rerender(wrap(createElement(TripMySettingsCard, makeProps(syncedGlobalProfile))));
    input = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    expect(input.value).toBe('CH9300762011623852957');
    expect(input.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();
    passiveRender.unmount();

    // Case 2: User starts in Global mode (no trip profile yet), clicks Apply Global, switches to Custom,
    // and types a draft while apply is in flight -> apply resolves -> stays in Custom mode with draft preserved!
    const applyRender = render(wrap(createElement(TripMySettingsCard, makeProps(undefined))));
    fireEvent.click(screen.getByTestId('apply-global-payment-to-trip-btn'));
    fireEvent.click(screen.getByTestId('payment-mode-custom'));
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'DE89370400440532013000' },
    });

    applyRender.rerender(wrap(createElement(TripMySettingsCard, makeProps(syncedGlobalProfile))));
    await act(async () => {
      resolveApply(syncedGlobalProfile);
    });
    const postApplyInput = screen.getByTestId('payment-iban-input') as HTMLInputElement;
    expect(postApplyInput.value).toBe('DE89370400440532013000');
    expect(postApplyInput.closest('[data-rm-unsaved-draft="true"]')).not.toBeNull();
  });
});
