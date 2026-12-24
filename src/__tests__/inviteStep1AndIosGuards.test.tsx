import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { FeatureFlagsProvider } from '../flags';
import { AccountSettingsView } from '../components/AccountSettingsView';
import { isInAppWebview } from '../components/PwaInstallBanner';
import type { Locale } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  INVITE_GUEST_STEP1_SESSION_KEY,
  readInviteGuestStep1TripId,
} from '../sync/hashRouter';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  seedSimulatedCloudAuthAccount,
} from '../sync/localRepository';
import {
  GUEST_HOME_ENTERED_SESSION_KEY,
  SyncProvider,
} from '../sync/SyncContext';
import {
  SyncEngineError,
  type PreviewInviteMember,
  type TripRepository,
} from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

function makeFirebaseMockRepo(
  overrides: Partial<TripRepository> = {},
): TripRepository {
  const base = createLocalRepository({ uidOverride: 'uid_step1_mock' });
  return {
    ...base,
    mode: 'firebase',
    ...overrides,
  };
}

function renderWithApp(repo: TripRepository, locale: Locale = 'sk') {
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

function makeSyntheticWindow(opts: {
  ua: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModeStandalone?: boolean;
}): Window {
  return {
    navigator: {
      userAgent: opts.ua,
      platform: opts.platform ?? '',
      maxTouchPoints: opts.maxTouchPoints ?? 0,
      standalone: opts.standalone ?? false,
    },
    matchMedia: (query: string) => ({
      matches: Boolean(opts.displayModeStandalone && query === '(display-mode: standalone)'),
    }),
  } as unknown as Window;
}

describe('Branch 2 Slice 2E-2 — Invite Step 1 (S1-B), Step 1b, Tunneled Header, Hardened Webview & iOS-1+ Guards', () => {
  afterEach(async () => {
    delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
    delete window.__RM_FORCE_IN_APP_WEBVIEW__;
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('hardens isInAppWebview() with standalone early-return, FB_IAB/FBIOS/Viber, silent iOS/iPadOS WKWebView, and real-browser exclusions', () => {
    // 1. Standalone iOS PWA omits Safari/ from UA -> MUST return false (standalone early-return first!)
    expect(
      isInAppWebview(
        makeSyntheticWindow({
          ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
          standalone: true,
        }),
      ),
    ).toBe(false);
    expect(
      isInAppWebview(
        makeSyntheticWindow({
          ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
          displayModeStandalone: true,
        }),
      ),
    ).toBe(false);

    // 2. Explicit chat-app webview tokens (FB_IAB, FBIOS, Viber, WhatsApp, Telegram, Android ; wv))
    for (const ua of [
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) FB_IAB/FB4A',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 [FBIOS/490.0]',
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Viber/23.0',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36',
    ]) {
      expect(isInAppWebview(makeSyntheticWindow({ ua }))).toBe(true);
    }

    // 3. Silent iPhone & iPadOS WKWebView (AppleWebKit/ present, no real browser token)
    expect(
      isInAppWebview(
        makeSyntheticWindow({
          ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
          platform: 'iPhone',
          maxTouchPoints: 5,
        }),
      ),
    ).toBe(true);
    expect(
      isInAppWebview(
        makeSyntheticWindow({
          ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
          platform: 'MacIntel',
          maxTouchPoints: 5,
        }),
      ),
    ).toBe(true);

    // 4. Real iOS & iPadOS browsers must NEVER be misclassified as webviews
    for (const ua of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0 Mobile/15E148 Safari/605.1.15',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/16.0.14 Mobile/15E148 Safari/9537.53',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPT/4.3.0 Mobile/15E148',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Focus/133.0 Mobile/15E148',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Ddg/7.145 Mobile/15E148',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) DuckDuckGo/7 Mobile/15E148',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
    ]) {
      expect(
        isInAppWebview(makeSyntheticWindow({ ua, platform: 'MacIntel', maxTouchPoints: 5 })),
      ).toBe(false);
    }
  });

  it('uses tunneled Invite header on normal Steps 1/2, gates SyncStatusBar, separates rm_invite_guest_step1_v1 from W1b, and renders Krok 2 z 2 only when Step 1 was visited', async () => {
    const members: PreviewInviteMember[] = [
      { id: 'm1', nickname: 'Adam', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: true },
      { id: 'm2', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
    ];
    // Pre-set W1b guestHomeEntered in sessionStorage: MUST NOT skip Invite Step 1!
    window.sessionStorage.setItem(GUEST_HOME_ENTERED_SESSION_KEY, '1');

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_step1',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_step1_iso',
        tripName: 'Taliansko 2026',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members,
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_step1_iso?k=secret_step1_1234567890&flag_guest=on');
    renderWithApp(repo, 'sk');

    // Lands on Step 1 (S1-B) with tunneled Invite header & Sign up default tab, zero SyncStatusBar when online/clean
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(screen.getByTestId('tunneled-invite-header')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-header-account-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sync-status-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('auth-tab-create')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('onboarding-recaptcha-notice')).toBeInTheDocument();

    // Redundant (i) toggle is removed; Compare options opens compact 4-column comparison dialog directly
    expect(screen.queryByTestId('invite-guest-info-toggle-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('invite-guest-info-callout')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invite-compare-options-btn'));
    expect(await screen.findByTestId('account-compare-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('account-compare-done-btn'));

    // Continue as guest advances to Step 2, writes per-trip rm_invite_guest_step1_v1, and shows Krok 2 z 2
    fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(readInviteGuestStep1TripId()).toBe('trip_step1_iso');
    expect(screen.getByTestId('invite-step2-eyebrow-tag')).toHaveTextContent('Krok 2 z 2');
    expect(screen.queryByTestId('invite-open-settings')).not.toBeInTheDocument();

    // Back to Step 1 button returns cleanly and clears rm_invite_guest_step1_v1
    fireEvent.click(screen.getByTestId('invite-step2-back-to-step1-btn'));
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(INVITE_GUEST_STEP1_SESSION_KEY)).toBeNull();
  });

  it('auto-skips Step 1 (and hides Krok 2 z 2) for already signed-in users', async () => {
    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_signed_in_auto',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Eva',
        email: 'eva@example.com',
        emailVerified: true,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_auto_skip',
        tripName: 'Grécko 2026',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Eva', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_auto_skip?k=secret_autoskip_123456');
    renderWithApp(repo, 'sk');

    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-step1-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('invite-step2-eyebrow-tag')).not.toBeInTheDocument();
  });

  it('blocks Step 1 behind Retry + Back + Profil header on cold-invite accountResolveError, and never blocks previewInvite errors', async () => {
    let accountAttempts = 0;
    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => {
        accountAttempts += 1;
        if (accountAttempts === 1) {
          throw new SyncEngineError('NETWORK_ERROR', 'Account status timeout');
        }
        return {
          uid: 'uid_recovered_guest',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
        };
      }),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_acct_err',
        tripName: 'Chorvátsko 2026',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_acct_err?k=secret_acct_err_123456');
    renderWithApp(repo, 'sk');

    expect(await screen.findByTestId('invite-account-resolve-error')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-step1-card')).not.toBeInTheDocument();
    // Error card retains Profil pill in AppHeader
    expect(screen.getByTestId('invite-header-account-btn')).toBeInTheDocument();

    // Retry succeeds -> advances cleanly into Step 1 with tunneled header
    fireEvent.click(screen.getByTestId('invite-retry-account-resolve-btn'));
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(screen.getByTestId('tunneled-invite-header')).toBeInTheDocument();
  });

  it('advances Continue as guest to Step 2 in 1 tap on iOS chat webviews and non-webview iOS browsers with zero pre-join walls or Safari 7-day notes', async () => {
    // Part A: iOS + Webview simultaneously -> 1-tap straight to Step 2 (zero webview/iOS walls, ?k= stripped)
    window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
    window.__RM_FORCE_IN_APP_WEBVIEW__ = true;

    const repoA = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_webview_guest',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_wv_1',
        tripName: 'Webview Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_wv_1?k=secret_wv_1234567890&flag_guest=on');
    const viewA = renderWithApp(repoA, 'sk');
    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));

    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-webview-guest-callout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('invite-ios-install-first-callout')).not.toBeInTheDocument();
    expect(window.location.href).not.toContain('secret_wv_1234567890');
    viewA.unmount();

    // Part B: Non-webview iOS Safari/Chrome -> AccountCompareDialog omits Safari 7-day note and Continue as guest jumps straight to Step 2 in 1 tap
    delete window.__RM_FORCE_IN_APP_WEBVIEW__;
    window.sessionStorage.clear();
    const origUa = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
    });
    try {
      window.history.replaceState(null, '', '/#/t/trip_wv_1?k=secret_wv_1234567890&flag_guest=on');
      const viewB = renderWithApp(repoA, 'sk');
      expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();

      // Compare dialog stays compact 4-column modal without Safari 7-day note
      fireEvent.click(screen.getByTestId('invite-compare-options-btn'));
      const dialog = await screen.findByTestId('account-compare-dialog');
      expect(dialog).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(/Safari/i);
      fireEvent.click(screen.getByTestId('account-compare-done-btn'));

      fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
      expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
      expect(screen.queryByTestId('invite-ios-install-first-callout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('invite-webview-guest-callout')).not.toBeInTheDocument();
      viewB.unmount();
    } finally {
      if (origUa) {
        Object.defineProperty(navigator, 'userAgent', origUa);
      } else {
        delete (navigator as unknown as Record<string, unknown>)['userAgent'];
      }
    }
  });

  it('renders reload-safe Step 1b Merge Consent suppressing global banner, gates Merge/Discard until signedInTripsConfirmed, and preserves active invite on Discard', async () => {
    const ownerRepo = createLocalRepository({
      uidOverride: 'uid_step1b_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_step1b_owner', 'uid_step1b_signed'],
    });
    const guestOldTrip = await ownerRepo.createTrip({
      name: 'Donovaly Guest Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Kamarát',
      initialMemberNames: ['Petra'],
    });
    const invitedTrip = await ownerRepo.createTrip({
      name: 'Taliansko 2026',
      baseCurrency: 'EUR',
      creatorNickname: 'Kamarát',
      initialMemberNames: ['Eva'],
    });

    seedSimulatedCloudAuthAccount({
      uid: 'uid_step1b_signed',
      email: 'eva@example.com',
      password: 'eva-strong-pass-14!',
      emailVerified: true,
      displayName: 'Eva',
    });

    let activeUid = 'uid_step1b_guest';
    const baseRepo = createLocalRepository({
      getUid: () => activeUid,
      onSimulatedUidSwitch: (nextUid) => {
        activeUid = nextUid;
      },
      enforceApprovalGate: true,
      platformAdminUids: ['uid_step1b_owner', 'uid_step1b_signed'],
    });
    await baseRepo.joinTrip({
      tripId: guestOldTrip.trip.id,
      inviteSecret: guestOldTrip.inviteSecret,
      newNickname: 'Petra Hosť',
    });

    // Wrap baseRepo as Firebase mode to exercise `!signedInTripsConfirmed` gate -> inline Retry -> Discard preserving invite!
    let signedInTripsReadAttempts = 0;
    const repo: TripRepository = {
      ...baseRepo,
      mode: 'firebase',
      listJoinedTripsWithMeta: vi.fn(async () => {
        if (activeUid === 'uid_step1b_signed') {
          signedInTripsReadAttempts += 1;
          if (signedInTripsReadAttempts === 1) {
            return { trips: [], source: 'cache' as const };
          }
        }
        const trips = await baseRepo.listJoinedTrips();
        return { trips, source: 'server' as const };
      }),
    };

    window.history.replaceState(
      null,
      '',
      `/#/t/${invitedTrip.trip.id}?k=${encodeURIComponent(invitedTrip.inviteSecret)}`,
    );
    renderWithApp(repo, 'sk');

    // Step 1: log into eva@example.com -> guest has Donovaly Guest Trip -> opens Step 1b!
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auth-tab-signin'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'eva@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'eva-strong-pass-14!' },
    });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

    // Step 1b renders inline, moves focus to Step 1b heading, AND suppresses duplicate global-merge-consent-banner
    const step1bCard = await screen.findByTestId('invite-step1b-merge-card');
    expect(step1bCard).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(step1bCard.querySelector('h2'));
    });
    expect(screen.queryByTestId('global-merge-consent-banner')).not.toBeInTheDocument();

    // First post-login trips read returned cache-only -> BOTH Merge and Discard are disabled behind inline Retry
    expect(await screen.findByTestId('invite-merge-trips-confirm-error')).toBeInTheDocument();
    expect(screen.getByTestId('invite-merge-accept-btn')).toBeDisabled();
    expect(screen.getByTestId('invite-merge-discard-btn')).toBeDisabled();

    // Retry confirms signed-in trips from server -> Merge & Discard unlock!
    fireEvent.click(screen.getByTestId('invite-merge-retry-trips-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('invite-merge-accept-btn')).not.toBeDisabled();
      expect(screen.getByTestId('invite-merge-discard-btn')).not.toBeDisabled();
    });

    // Discard via InlineConfirm passes { preserveActiveInvite: true } -> keeps invite alive & lands on Step 2!
    fireEvent.click(screen.getByTestId('invite-merge-discard-btn'));
    fireEvent.click(await screen.findByTestId('invite-merge-discard-confirm-btn'));
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/t/${invitedTrip.trip.id}`);
  });

  it('keeps optional iOS visual install guide and Apple in-app webview tip intact while omitting post-join iOS guest storage scare banners everywhere', async () => {
    window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;

    const ownerRepo = createLocalRepository({
      uidOverride: 'uid_ios_guard_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_ios_guard_owner'],
    });
    const trip = await ownerRepo.createTrip({
      name: 'Tatry iOS Guard',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
    });

    const guestRepo = createLocalRepository({
      uidOverride: 'uid_ios_guard_guest',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_ios_guard_owner'],
    });
    await guestRepo.joinTrip({
      tripId: trip.trip.id,
      inviteSecret: trip.inviteSecret,
      newNickname: 'Petra',
    });

    // 1. Inside full App (PwaInstallBanner modal host + AccountSettingsView PushAndInstallCard): zero guest storage scare banners
    const appView = renderWithApp(guestRepo, 'sk');
    expect(await screen.findByTestId('pwa-ios-guide')).toBeInTheDocument();
    expect(screen.queryByTestId('pwa-ios-banner-guest-guard')).not.toBeInTheDocument();

    // Open PwaInstallGuideModal via PwaInstallBanner host -> visual steps stay intact with zero guest storage warning
    fireEvent.click(screen.getByTestId('pwa-open-guide-btn'));
    expect(await screen.findByTestId('pwa-guide-steps-ios')).toBeInTheDocument();
    expect(screen.queryByTestId('pwa-guide-ios-guest-guard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pwa-guide-close-btn'));

    // Open Profile -> PushAndInstallCard keeps install helper with zero post-join iOS guest storage warning
    fireEvent.click(screen.getByTestId('header-account-btn'));
    expect(await screen.findByTestId('account-pwa-install-helper')).toBeInTheDocument();
    expect(screen.queryByTestId('account-ios-guest-install-guard')).not.toBeInTheDocument();
    appView.unmount();

    // 2. Standalone AccountSettingsView fallback modal host (without PwaInstallBanner mounted)
    const standaloneView = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={guestRepo}>
            <AccountSettingsView />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(await screen.findByTestId('account-pwa-install-helper')).toBeInTheDocument();
    expect(screen.queryByTestId('account-ios-guest-install-guard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('account-open-pwa-guide-btn'));
    expect(await screen.findByTestId('pwa-guide-steps-ios')).toBeInTheDocument();
    expect(screen.queryByTestId('pwa-guide-ios-guest-guard')).not.toBeInTheDocument();
    standaloneView.unmount();

    // 3. In-app webview tip inside PwaInstallGuideModal stays intact (Apple Add to Home Screen limitation)
    window.__RM_FORCE_IN_APP_WEBVIEW__ = true;
    const webviewView = renderWithApp(guestRepo, 'sk');
    expect(await screen.findByTestId('pwa-ios-guide')).toBeInTheDocument();
    expect(screen.queryByTestId('pwa-ios-banner-guest-guard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pwa-open-guide-btn'));
    expect(await screen.findByTestId('pwa-guide-webview-warning')).toBeInTheDocument();
    expect(screen.queryByTestId('pwa-guide-ios-guest-guard')).not.toBeInTheDocument();
    webviewView.unmount();
  });

  it('recovers reload-safe Step 1b Merge Consent as isTokenExpired from rm_pending_guest_trips_v1, disables Merge, and lets Discard keep active invite', async () => {
    const ownerRepo = createLocalRepository({
      uidOverride: 'uid_expired_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_expired_owner', 'uid_expired_signed'],
    });
    const guestOldTrip = await ownerRepo.createTrip({
      name: 'Expired Guest Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Owner',
      initialMemberNames: ['Petra'],
    });
    const invitedTrip = await ownerRepo.createTrip({
      name: 'Reload Invite Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Owner',
      initialMemberNames: ['Eva'],
    });

    // Simulate a reloaded tab where rm_pending_guest_trips_v1 exists for the signed-in user (no in-memory prevIdToken!)
    window.sessionStorage.setItem(
      'rm_pending_guest_trips_v1',
      JSON.stringify({
        targetUid: 'uid_expired_signed',
        prevUid: 'uid_expired_guest',
        capturedAtMs: Date.now() - 20 * 60 * 1000,
        guestTrips: [{ tripId: guestOldTrip.trip.id, tripName: 'Expired Guest Trip', myNickname: 'Petra' }],
      }),
    );

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => 'uid_expired_signed',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_expired_signed',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Eva',
        email: 'eva@example.com',
        emailVerified: true,
      })),
      listJoinedTripsWithMeta: vi.fn(async () => ({ trips: [], source: 'server' as const })),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: invitedTrip.trip.id,
        tripName: 'Reload Invite Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Eva', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(
      null,
      '',
      `/#/t/${invitedTrip.trip.id}?k=${encodeURIComponent(invitedTrip.inviteSecret)}`,
    );
    renderWithApp(repo, 'sk');

    // Reloaded Step 1b renders expired danger notice WITH guest trip chips visible, disables Merge, suppresses global banner
    expect(await screen.findByTestId('invite-step1b-merge-card')).toBeInTheDocument();
    const expiredNotice = screen.getByTestId('invite-merge-expired-notice');
    expect(expiredNotice).toBeInTheDocument();
    expect(screen.getByTestId('invite-merge-guest-trips-list')).toHaveTextContent(
      'Expired Guest Trip (Petra)',
    );
    expect(screen.getByTestId('invite-merge-accept-btn')).toBeDisabled();
    expect(screen.queryByTestId('global-merge-consent-banner')).not.toBeInTheDocument();

    // Opening Discard confirmation shows dedicated discard-consequence copy (not mergeConsentBody)
    fireEvent.click(screen.getByTestId('invite-merge-discard-btn'));
    const confirmDiscardBtn = await screen.findByTestId('invite-merge-discard-confirm-btn');
    const step1bCard = screen.getByTestId('invite-step1b-merge-card');
    expect(step1bCard).toHaveTextContent(/4-miestny PIN/i);
    expect(step1bCard).toHaveTextContent(/správca výletu/i);
    expect(step1bCard).not.toHaveTextContent(/zdieľanom zariadení/i);

    // Confirming Discard unlocks Step 2 and keeps the invite active
    fireEvent.click(confirmDiscardBtn);
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(window.location.hash).toBe(`#/t/${invitedTrip.trip.id}`);
  });

  it('renders Step 1b merge/discard error once (not duplicated inside Discard InlineConfirm)', async () => {
    window.sessionStorage.setItem(
      'rm_pending_guest_trips_v1',
      JSON.stringify({
        targetUid: 'uid_err_signed',
        prevUid: 'uid_err_guest',
        capturedAtMs: Date.now() - 20 * 60 * 1000,
        guestTrips: [{ tripId: 'trip_guest_err', tripName: 'Guest Error Trip', myNickname: 'Adam' }],
      }),
    );

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => 'uid_err_signed',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_err_signed',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Eva',
        email: 'eva@example.com',
        emailVerified: true,
      })),
      listJoinedTripsWithMeta: vi.fn(async () => ({ trips: [], source: 'server' as const })),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_target_err',
        tripName: 'Target Error Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Eva', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_target_err?k=secret_err_1234567890');
    const { InviteJoinView } = await import('../components/InviteJoinView');
    const { ThemeProvider } = await import('../theme/ThemeContext');
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <InviteJoinView
              mergeError="Nepodarilo sa zahodiť dáta z režimu hosťa."
              onResolveMergeDecision={vi.fn(async () => false)}
              onJoined={vi.fn()}
            />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('invite-step1b-merge-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invite-merge-discard-btn'));
    expect(await screen.findByTestId('invite-merge-discard-confirm-btn')).toBeInTheDocument();
    expect(screen.getAllByText('Nepodarilo sa zahodiť dáta z režimu hosťa.')).toHaveLength(1);
  });

  it('R-17: locks submitting buttons while post-Step-1 auto-enter acceptInvite is in flight and unlocks on failure', async () => {
    let signedIn = false;
    let rejectJoin!: (err: unknown) => void;
    const joinSpy = vi.fn(
      () =>
        new Promise<never>((_, reject) => {
          rejectJoin = reject;
        }),
    );
    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => (signedIn ? 'uid_auto_enter_r17' : ''),
      getAccountStatus: vi.fn(async () =>
        signedIn
          ? {
              uid: 'uid_auto_enter_r17',
              isAnonymous: false,
              linkedProvider: 'email' as const,
              displayName: 'Eva',
              email: 'eva@example.com',
              emailVerified: true,
            }
          : {
              uid: '',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            },
      ),
      signInEmailAccount: vi.fn(async (email: string) => {
        signedIn = true;
        return {
          uid: 'uid_auto_enter_r17',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      }),
      listJoinedTripsWithMeta: vi.fn(async () => ({ trips: [], source: 'server' as const })),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_r17_auto',
        tripName: 'Auto Enter Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_eva',
            nickname: 'Eva',
            isClaimed: true,
            isLocked: false,
            isClaimedByMe: signedIn,
            protectionMode: 'open' as const,
            isInUse: true,
          },
        ],
      })),
      joinTrip: joinSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_r17_auto?k=secret_r17_1234567890');
    renderWithApp(repo, 'sk');

    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auth-tab-signin'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'eva@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'ValidPassword14!' },
    });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

    // Auto-enter acceptInvite starts immediately and locks Open Trip (aria-disabled busy) & Switch Account (disabled) while in flight
    await waitFor(() => {
      expect(joinSpy).toHaveBeenCalledTimes(1);
    });
    const openTripBtn = screen.getByTestId('invite-open-trip-btn');
    expect(openTripBtn).toHaveAttribute('aria-busy', 'true');
    expect(openTripBtn).toHaveAttribute('aria-disabled', 'true');
    expect(openTripBtn).not.toBeDisabled();
    expect(screen.getByTestId('invite-switch-account-btn')).toBeDisabled();

    // Failing acceptInvite releases submitting lock cleanly and surfaces error
    await act(async () => {
      rejectJoin(new SyncEngineError('NETWORK_ERROR', 'Temporary join failure'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('invite-open-trip-btn')).not.toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('invite-open-trip-btn')).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.getByTestId('invite-open-trip-btn')).not.toBeDisabled();
      expect(screen.getByTestId('invite-switch-account-btn')).not.toBeDisabled();
    });
  });

  it('D2-01: revoked session cold invite renders session-revoked recovery card (not invalid invite) and supports explicit guest opt-in ordered before getAccountStatus', async () => {
    let revoked = true;
    let authChangeCb: (() => void) | null = null;
    const callOrder: string[] = [];
    const previewSpy = vi.fn(
      async (
        _tripId: string,
        _secret: string,
        opts?: { allowAnonymousCreationAfterRevocation?: boolean },
      ) => {
        callOrder.push(
          opts?.allowAnonymousCreationAfterRevocation
            ? 'previewInvite:allowGuest'
            : 'previewInvite:default',
        );
        if (revoked && !opts?.allowAnonymousCreationAfterRevocation) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        revoked = false;
        // R3-04: real Firebase signInAnonymously emits onAuthStateChanged mid-previewInvite;
        // refreshPendingInvitePreviewIfAny must skip while loading: true so no duplicate RPC races.
        authChangeCb?.();
        return {
          tripId: 'trip_d201_ui',
          tripName: 'Tatry 2027',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          members: [
            {
              id: 'm_free',
              nickname: 'Peter',
              isClaimed: false,
              isLocked: false,
              isClaimedByMe: false,
              protectionMode: 'open' as const,
              isInUse: false,
            },
          ],
        };
      },
    );
    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => (revoked ? '' : 'uid_guest_after_revoke'),
      hasPersistedSignedInSession: () => revoked,
      subscribeToAuthChanges: (cb: () => void) => {
        authChangeCb = cb;
        return () => {
          if (authChangeCb === cb) authChangeCb = null;
        };
      },
      getAccountStatus: vi.fn(async () => {
        callOrder.push('getAccountStatus');
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          uid: 'uid_guest_after_revoke',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
        };
      }),
      previewInvite: previewSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_d201_ui?k=secret_d201_ui_123456&flag_guest=on');
    renderWithApp(repo, 'en');

    // Shows session-revoked recovery card — never misreports a valid invite as invalid/expired
    expect(await screen.findByTestId('invite-session-revoked-card')).toBeInTheDocument();
    const revokedNotice = screen.getByTestId('invite-session-revoked-notice');
    expect(revokedNotice).toHaveTextContent(/session ended/i);
    // R3-01: Callout variant="warning" already supplies a single default AlertTriangleIcon (no double icon)
    expect(revokedNotice.querySelectorAll('svg')).toHaveLength(1);
    expect(screen.queryByText(/invalid or has expired/i)).not.toBeInTheDocument();

    callOrder.length = 0;
    previewSpy.mockClear();
    fireEvent.click(screen.getByTestId('invite-revoked-guest-btn'));

    // Explicitly opting into Guest calls previewInvite(allowGuest) ONCE (no racing auth-listener duplicate)
    // BEFORE getAccountStatus and lands cleanly on Step 2
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe('previewInvite:allowGuest');
    expect(callOrder.includes('getAccountStatus')).toBe(true);
  });

  it('D2-01: live revocation while viewing Invite Step 2 skips preview refresh without UID, strips isClaimedByMe, and drops cleanly to Step 1 with revoked notice', async () => {
    let currentUid = 'uid_live_d201';
    let revoked = false;
    let authChangeCb: (() => void) | null = null;
    const previewSpy = vi.fn(async () => {
      if (revoked) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Your previous session expired or was revoked. Please log in again.',
        );
      }
      return {
        tripId: 'trip_d201_live',
        tripName: 'Alpy 2027',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_owner',
            nickname: 'Jana',
            isClaimed: true,
            isLocked: false,
            isClaimedByMe: true,
            protectionMode: 'open' as const,
            isInUse: true,
          },
        ],
      };
    });

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => currentUid,
      hasPersistedSignedInSession: () => true,
      subscribeToAuthChanges: (cb: () => void) => {
        authChangeCb = cb;
        return () => {
          authChangeCb = null;
        };
      },
      getAccountStatus: vi.fn(async () => {
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          uid: currentUid,
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Jana',
          email: 'user@example.com',
          emailVerified: true,
        };
      }),
      previewInvite: previewSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_d201_live?k=secret_d201_live_123&flag_guest=on');
    renderWithApp(repo, 'en');

    // Starts on claimed card because signed-in user already owns Jana
    expect(await screen.findByTestId('invite-already-joined-card')).toBeInTheDocument();
    const callsBeforeRevoke = previewSpy.mock.calls.length;

    // Simulate live Firebase session revocation (currentUser -> null)
    currentUid = '';
    revoked = true;
    await act(async () => {
      authChangeCb?.();
    });

    // Drops cleanly onto Step 1 with warning callout (never looping previewRefreshError) and did not re-call previewInvite
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    const step1RevokedNotice = screen.getByTestId('invite-step1-revoked-notice');
    expect(step1RevokedNotice).toBeInTheDocument();
    expect(step1RevokedNotice.querySelectorAll('svg')).toHaveLength(1);
    expect(screen.queryByTestId('invite-preview-refresh-error')).not.toBeInTheDocument();
    expect(previewSpy.mock.calls.length).toBe(callsBeforeRevoke);

    // R3-01: Explicitly opting into Guest from Step 1 advances to Step 2 without carrying a stale revoked-login banner
    fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-step1-revoked-notice')).not.toBeInTheDocument();
  });

  it('D2-01: immediate Continue as guest click right after live-revocation DOM commit (before passive effects flush) advances cleanly to Step 2', async () => {
    let currentUid = 'uid_live_d201_immediate';
    let revoked = false;
    let authChangeCb: (() => void) | null = null;
    const previewSpy = vi.fn(async () => {
      if (revoked) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Your previous session expired or was revoked. Please log in again.',
        );
      }
      return {
        tripId: 'trip_d201_immediate',
        tripName: 'Alpy 2027 Immediate',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_owner',
            nickname: 'Jana',
            isClaimed: true,
            isLocked: false,
            isClaimedByMe: true,
            protectionMode: 'open' as const,
            isInUse: true,
          },
        ],
      };
    });

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => currentUid,
      hasPersistedSignedInSession: () => true,
      subscribeToAuthChanges: (cb: () => void) => {
        authChangeCb = cb;
        return () => {
          authChangeCb = null;
        };
      },
      getAccountStatus: vi.fn(async () => {
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          uid: currentUid,
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Jana',
          email: 'user@example.com',
          emailVerified: true,
        };
      }),
      previewInvite: previewSpy,
    });

    window.history.replaceState(
      null,
      '',
      '/#/t/trip_d201_immediate?k=secret_d201_imm_123&flag_guest=on',
    );
    const { container } = renderWithApp(repo, 'en');

    expect(await screen.findByTestId('invite-already-joined-card')).toBeInTheDocument();

    // Click Continue as guest in the MutationObserver microtask right after Step 1 commits
    // to the DOM, before React's scheduled passive useEffect flush can run.
    let clickedImmediately = false;
    const observer = new MutationObserver(() => {
      if (clickedImmediately) return;
      const step1Card = container.querySelector('[data-testid="invite-step1-card"]');
      const guestBtn = container.querySelector('[data-testid="invite-continue-as-guest-btn"]');
      if (step1Card && guestBtn) {
        clickedImmediately = true;
        observer.disconnect();
        fireEvent.click(guestBtn);
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    try {
      currentUid = '';
      revoked = true;
      // Deliberately not wrapped in act(): act flushes passive effects synchronously and hides the race.
      authChangeCb!();

      expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
      await act(async () => {});
      expect(screen.getByTestId('invite-step2-member-form')).toBeInTheDocument();
      expect(clickedImmediately).toBe(true);
      expect(readInviteGuestStep1TripId()).toBe('trip_d201_immediate');
      expect(screen.queryByTestId('invite-step1-revoked-notice')).not.toBeInTheDocument();
      await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'));
    } finally {
      observer.disconnect();
    }
  });

  it('F-1: revoked-card Continue as guest landing directly on already-claimed card focuses heading', async () => {
    let previewCalls = 0;
    const previewSpy = vi.fn(async () => {
      previewCalls += 1;
      if (previewCalls === 1) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Your previous session expired or was revoked. Please log in again.',
        );
      }
      return {
        tripId: 'trip_f1_focus',
        tripName: 'F1 Focus Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_owner',
            nickname: 'Jana',
            isClaimed: true,
            isLocked: false,
            isClaimedByMe: true,
            protectionMode: 'open' as const,
            isInUse: true,
          },
        ],
      };
    });

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => 'uid_f1_live',
      hasPersistedSignedInSession: () => true,
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_f1_live',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Jana',
        email: 'user@example.com',
        emailVerified: true,
      })),
      previewInvite: previewSpy,
    });

    window.history.replaceState(
      null,
      '',
      '/#/t/trip_f1_focus?k=secret_f1_focus_123&flag_guest=on',
    );
    renderWithApp(repo, 'en');

    const guestBtn = await screen.findByTestId('invite-revoked-guest-btn');
    fireEvent.click(guestBtn);

    const claimedCard = await screen.findByTestId('invite-already-joined-card');
    await waitFor(() => {
      expect(document.activeElement).toBe(claimedCard.querySelector('h2'));
    });
  });

  it('F-5: immediate Open trip click right after Step 1 sign-in commits does not issue duplicate joinTrip calls', async () => {
    let signedIn = false;
    const joinSpy = vi.fn(async () => ({
      tripId: 'trip_f5_lock',
      tripName: 'F5 Lock Trip',
      baseCurrency: 'EUR' as const,
      memberId: 'm_owner',
      hydrated: false,
    }));

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => (signedIn ? 'uid_f5_signed' : 'uid_f5_anon'),
      hasPersistedSignedInSession: () => signedIn,
      getAccountStatus: vi.fn(async () =>
        signedIn
          ? {
              uid: 'uid_f5_signed',
              isAnonymous: false,
              linkedProvider: 'email' as const,
              displayName: 'Jana',
              email: 'user@example.com',
              emailVerified: true,
            }
          : {
              uid: 'uid_f5_anon',
              isAnonymous: true,
              linkedProvider: null,
              displayName: '',
              email: null,
            },
      ),
      signInEmailAccount: vi.fn(async () => {
        signedIn = true;
        return {
          uid: 'uid_f5_signed',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Jana',
          email: 'user@example.com',
          emailVerified: true,
        };
      }),
      listJoinedTrips: vi.fn(async () => []),
      listJoinedTripsWithMeta: vi.fn(async () => ({ trips: [], source: 'server' as const })),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_f5_lock',
        tripName: 'F5 Lock Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_owner',
            nickname: 'Jana',
            isClaimed: true,
            isLocked: false,
            isClaimedByMe: signedIn,
            protectionMode: 'open' as const,
            isInUse: true,
          },
        ],
      })),
      joinTrip: joinSpy,
    });

    window.history.replaceState(
      null,
      '',
      '/#/t/trip_f5_lock?k=secret_f5_lock_123&flag_guest=on',
    );
    const { container } = renderWithApp(repo, 'en');

    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();

    let clickedOpenTrip = false;
    const observer = new MutationObserver(() => {
      if (clickedOpenTrip) return;
      const openBtn = container.querySelector('[data-testid="invite-open-trip-btn"]');
      if (openBtn) {
        clickedOpenTrip = true;
        observer.disconnect();
        fireEvent.click(openBtn);
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    try {
      fireEvent.click(screen.getByTestId('auth-tab-signin'));
      fireEvent.change(screen.getByTestId('account-email-input'), {
        target: { value: 'user@example.com' },
      });
      fireEvent.change(screen.getByTestId('account-password-input'), {
        target: { value: 'StrongPassword123!' },
      });
      fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

      await waitFor(() => {
        expect(clickedOpenTrip).toBe(true);
        expect(joinSpy).toHaveBeenCalledTimes(1);
      });
      await act(async () => {});
      expect(joinSpy).toHaveBeenCalledTimes(1);
    } finally {
      observer.disconnect();
    }
  });

  it('D2-01: revoked W1 -> Continue as guest (W1b) -> pasting valid invite passes allowAnonymousCreationAfterRevocation and opens invite', async () => {
    let revoked = true;
    const previewSpy = vi.fn(async (_tripId: string, _secret: string, opts?: { allowAnonymousCreationAfterRevocation?: boolean }) => {
      if (revoked && !opts?.allowAnonymousCreationAfterRevocation) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Your previous session expired or was revoked. Please log in again.',
        );
      }
      revoked = false;
      return {
        tripId: 'trip_d201_w1b',
        tripName: 'W1b Pasted Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm1',
            nickname: 'Lukas',
            isClaimed: false,
            isLocked: false,
            isClaimedByMe: false,
            protectionMode: 'open' as const,
            isInUse: false,
          },
        ],
      };
    });

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => (revoked ? '' : 'uid_guest_w1b'),
      hasPersistedSignedInSession: () => revoked,
      getAccountStatus: vi.fn(async () => {
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          uid: 'uid_guest_w1b',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
        };
      }),
      previewInvite: previewSpy,
    });

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <SyncProvider repository={repo}>
            <FeatureFlagsProvider
              repository={repo}
              initialRemoteConfig={{
                revision: 1,
                updatedAtIso: null,
                allowUrlOverrides: true,
                flags: { guestMode: true, christmasSnow: false },
              }}
            >
              <App />
            </FeatureFlagsProvider>
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    // Starts on W1 with session-revoked notice
    expect(await screen.findByTestId('auth-revoked-notice')).toBeInTheDocument();

    // User explicitly clicks Continue as guest -> enters W1b
    fireEvent.click(screen.getByTestId('continue-as-guest-btn'));
    expect(await screen.findByTestId('guest-home-view')).toBeInTheDocument();

    // Pastes valid invite link on W1b -> previewInvite runs with allowAnonymousCreationAfterRevocation: true
    fireEvent.click(screen.getByTestId('toggle-paste-invite'));
    fireEvent.change(screen.getByTestId('paste-invite-input'), {
      target: { value: 'https://astaruch.github.io/rozdelmudro/#/t/trip_d201_w1b?k=secret_w1b_123456' },
    });
    fireEvent.click(screen.getByTestId('submit-paste-invite'));

    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(screen.getByText('W1b Pasted Trip')).toBeInTheDocument();
    expect(previewSpy).toHaveBeenCalledWith('trip_d201_w1b', 'secret_w1b_123456', {
      allowAnonymousCreationAfterRevocation: true,
    });
  });

  it('D2-06: resolving Step 1b via Merge or Discard moves focus to Step 2 heading (never drops to BODY)', async () => {
    const setupStep1b = async (tripId: string, uidSuffix: string) => {
      let signedIn = false;
      const guestTrip = {
        trip: {
          id: `trip_guest_${uidSuffix}`,
          name: `Guest Trip ${uidSuffix}`,
          baseCurrency: 'EUR' as const,
          allowedUids: [`uid_guest_${uidSuffix}`],
          adminUids: [`uid_guest_${uidSuffix}`],
          isSettled: false,
          createdAtIso: '2026-06-01T10:00:00.000Z',
          updatedAtIso: '2026-06-01T10:00:00.000Z',
          revision: 1,
        },
        members: [
          {
            id: 'm_g',
            nickname: 'Adam',
            claimedByUids: [`uid_guest_${uidSuffix}`],
            protectionMode: 'open' as const,
            accountOwnerUid: null,
            isLocked: false,
            isArchived: false,
            createdAtIso: '2026-06-01T10:00:00.000Z',
          },
        ],
        expenses: [],
        activity: [],
        myMemberId: 'm_g',
        isAdmin: true,
      };
      const repo = makeFirebaseMockRepo({
        getCurrentUid: () => (signedIn ? `uid_signed_${uidSuffix}` : `uid_guest_${uidSuffix}`),
        getAccountStatus: vi.fn(async () =>
          signedIn
            ? {
                uid: `uid_signed_${uidSuffix}`,
                isAnonymous: false,
                linkedProvider: 'email' as const,
                displayName: 'Eva',
                email: 'user@example.com',
                emailVerified: true,
              }
            : {
                uid: `uid_guest_${uidSuffix}`,
                isAnonymous: true,
                linkedProvider: null,
                displayName: '',
                email: null,
              },
        ),
        listJoinedTripsWithMeta: vi.fn(async () => ({
          trips: signedIn ? [] : [guestTrip],
          source: 'server' as const,
        })),
        listJoinedTrips: vi.fn(async () => (signedIn ? [] : [guestTrip])),
        captureAnonymousIdTokenForTransfer: vi.fn(async () => `tok_${uidSuffix}`),
        transferAnonymousSessionClaims: vi.fn(async () => [`trip_guest_${uidSuffix}`]),
        signInEmailAccount: vi.fn(async (email) => {
          signedIn = true;
          return {
            uid: `uid_signed_${uidSuffix}`,
            isAnonymous: false,
            linkedProvider: 'email' as const,
            displayName: 'Eva',
            email,
            emailVerified: true,
          };
        }),
        previewInvite: vi.fn(async () => ({
          tripId,
          tripName: `Target Trip ${uidSuffix}`,
          baseCurrency: 'EUR' as const,
          isSettled: false,
          members: [
            { id: 'm1', nickname: 'Eva', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
          ],
        })),
      });

      window.history.replaceState(null, '', `/#/t/${tripId}?k=secret_${uidSuffix}_123456`);
      const view = renderWithApp(repo, 'en');
      expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('auth-tab-signin'));
      fireEvent.change(screen.getByTestId('account-email-input'), {
        target: { value: 'user@example.com' },
      });
      fireEvent.change(screen.getByTestId('account-password-input'), {
        target: { value: 'ValidPassword14!' },
      });
      fireEvent.click(screen.getByTestId('auth-email-submit-btn'));
      expect(await screen.findByTestId('invite-step1b-merge-card')).toBeInTheDocument();
      return view;
    };

    // 1. Merge path focuses Step 2 heading
    const vMerge = await setupStep1b('trip_d206_merge', 'd206m');
    fireEvent.click(screen.getByTestId('invite-merge-accept-btn'));
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('H2');
      expect(document.activeElement).not.toBe(document.body);
    });
    vMerge.unmount();

    // 2. Discard path focuses Step 2 heading
    window.localStorage.clear();
    window.sessionStorage.clear();
    const vDiscard = await setupStep1b('trip_d206_discard', 'd206d');
    fireEvent.click(screen.getByTestId('invite-merge-discard-btn'));
    fireEvent.click(await screen.findByTestId('invite-merge-discard-confirm-btn'));
    expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('H2');
      expect(document.activeElement).not.toBe(document.body);
    });
    vDiscard.unmount();
  });

  it('R3-05: signing in from session-revoked card never flashes Step 1 mid-authTransition and focuses Step 2 heading', async () => {
    let revoked = true;
    let sawStep1DuringTransition = false;
    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => (revoked ? '' : 'uid_signed_r305'),
      hasPersistedSignedInSession: () => revoked,
      getAccountStatus: vi.fn(async () => {
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          uid: 'uid_signed_r305',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Eva',
          email: 'user@example.com',
          emailVerified: true,
        };
      }),
      listJoinedTripsWithMeta: vi.fn(async () => ({ trips: [], source: 'server' as const })),
      listJoinedTrips: vi.fn(async () => []),
      signInEmailAccount: vi.fn(async (email) => {
        revoked = false;
        return {
          uid: 'uid_signed_r305',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Eva',
          email,
          emailVerified: true,
        };
      }),
      previewInvite: vi.fn(async () => {
        if (revoked) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Your previous session expired or was revoked. Please log in again.',
          );
        }
        return {
          tripId: 'trip_r305_login',
          tripName: 'R305 Trip',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          members: [
            { id: 'm1', nickname: 'Eva', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
          ],
        };
      }),
    });

    window.history.replaceState(null, '', '/#/t/trip_r305_login?k=secret_r305_123456');
    const view = renderWithApp(repo, 'en');
    expect(await screen.findByTestId('invite-session-revoked-card')).toBeInTheDocument();

    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="invite-step1-card"]')) {
        sawStep1DuringTransition = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    try {
      fireEvent.change(screen.getByTestId('account-email-input'), {
        target: { value: 'user@example.com' },
      });
      fireEvent.change(screen.getByTestId('account-password-input'), {
        target: { value: 'ValidPassword14!' },
      });
      fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

      expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
      expect(sawStep1DuringTransition).toBe(false);
      await waitFor(() => {
        expect(document.activeElement?.tagName).toBe('H2');
        expect(document.activeElement).not.toBe(document.body);
      });
    } finally {
      observer.disconnect();
      view.unmount();
    }
  });

  it('R3-06 & F-2: session-revoked card renders (i) guest info toggle + external RecaptchaNotice, and focuses Step 1 heading on iOS & webview guest opt-in', async () => {
    const runEnvCase = async (mode: 'ios' | 'webview', tripId: string) => {
      window.localStorage.clear();
      window.sessionStorage.clear();
      window.__RM_FORCE_IOS_INSTALL_GUIDE__ = mode === 'ios';
      window.__RM_FORCE_IN_APP_WEBVIEW__ = mode === 'webview';

      let revoked = true;
      const repo = makeFirebaseMockRepo({
        getCurrentUid: () => (revoked ? '' : `uid_guest_${mode}`),
        hasPersistedSignedInSession: () => revoked,
        getAccountStatus: vi.fn(async () => {
          if (revoked) {
            throw new SyncEngineError(
              'AUTH_ERROR',
              'Your previous session expired or was revoked. Please log in again.',
            );
          }
          return {
            uid: `uid_guest_${mode}`,
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
        }),
        previewInvite: vi.fn(async (_t, _s, opts) => {
          if (revoked && !opts?.allowAnonymousCreationAfterRevocation) {
            throw new SyncEngineError(
              'AUTH_ERROR',
              'Your previous session expired or was revoked. Please log in again.',
            );
          }
          revoked = false;
          return {
            tripId,
            tripName: `Revoked ${mode} Trip`,
            baseCurrency: 'EUR' as const,
            isSettled: false,
            members: [
              { id: 'm1', nickname: 'Peter', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
            ],
          };
        }),
      });

      window.history.replaceState(null, '', `/#/t/${tripId}?k=secret_${mode}_123456&flag_guest=on`);
      const view = renderWithApp(repo, 'en');
      try {
        const card = await screen.findByTestId('invite-session-revoked-card');
        // R3-06: RecaptchaNotice sits below </Card> (sibling in section, matching W1 & Step 1)
        expect(card.querySelector('[data-testid="onboarding-recaptcha-notice"]')).toBeNull();
        expect(screen.getByTestId('onboarding-recaptcha-notice')).toBeInTheDocument();

        // R3-06: redundant (i) toggle is removed; Compare options opens compact 4-column modal without Safari 7-day note
        expect(screen.queryByTestId('invite-revoked-guest-info-toggle-btn')).not.toBeInTheDocument();
        expect(screen.queryByTestId('invite-revoked-guest-info-callout')).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('invite-revoked-compare-options-btn'));
        const compareDialog = await screen.findByTestId('account-compare-dialog');
        expect(compareDialog).toBeInTheDocument();
        expect(compareDialog).not.toHaveTextContent(/Safari/i);
        fireEvent.click(screen.getByTestId('account-compare-done-btn'));

        // Opting into Guest on iOS or webview goes straight to Step 2 in 1 tap AND moves focus to Step 2 H2 (never BODY)
        fireEvent.click(screen.getByTestId('invite-revoked-guest-btn'));
        expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
        expect(screen.queryByTestId('invite-ios-install-first-callout')).not.toBeInTheDocument();
        expect(screen.queryByTestId('invite-webview-guest-callout')).not.toBeInTheDocument();
        await waitFor(() => {
          expect(document.activeElement?.tagName).toBe('H2');
          expect(document.activeElement).not.toBe(document.body);
        });
      } finally {
        delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
        delete window.__RM_FORCE_IN_APP_WEBVIEW__;
        view.unmount();
      }
    };

    await runEnvCase('ios', 'trip_r306_ios');
    await runEnvCase('webview', 'trip_r306_wv');
  });

  it('defaults Invite Step 1 to Account-only single-card view when guestMode is OFF (hiding guest controls, webview box, and 3-step iOS wall)', async () => {
    window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
    window.__RM_FORCE_IN_APP_WEBVIEW__ = true;
    try {
      const repoOff = makeFirebaseMockRepo({
        getFeatureFlags: vi.fn(async () => ({
          config: {
            revision: 1,
            updatedAtIso: null,
            allowUrlOverrides: true,
            flags: { guestMode: false, christmasSnow: false },
          },
          fromCache: false,
        })),
        getAccountStatus: vi.fn(async () => ({
          uid: 'uid_invite_off',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
        })),
        listJoinedTrips: vi.fn(async () => []),
        listMyTripRequests: vi.fn(async () => []),
        previewInvite: vi.fn(async () => ({
          tripId: 'trip_off_1',
          tripName: 'Tatry Account Only',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          members: [
            { id: 'm1', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
          ],
        })),
      });

      window.history.replaceState(null, '', '/#/t/trip_off_1?k=secret_off_123456');
      const viewOff = renderWithApp(repoOff, 'en');
      expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
      expect(screen.getByText('Log in or sign up to join')).toBeInTheDocument();
      expect(screen.queryByTestId('invite-continue-as-guest-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('invite-guest-info-toggle-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('invite-webview-guest-callout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('invite-ios-install-first-callout')).not.toBeInTheDocument();
      viewOff.unmount();
    } finally {
      delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
      delete window.__RM_FORCE_IN_APP_WEBVIEW__;
    }
  });

  it('P2-5 Option A: established anonymous guest with joined trips opening a new invite under guestMode = OFF sees Account-only Step 1 (no Guest CTA)', async () => {
    const repo = makeFirebaseMockRepo({
      getFeatureFlags: vi.fn(async () => ({
        config: {
          revision: 1,
          updatedAtIso: null,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        },
        fromCache: false,
      })),
      getCurrentUid: () => 'uid_existing_guest_p25',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_existing_guest_p25',
        isAnonymous: true,
        linkedProvider: null,
        displayName: 'Existing Guest',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => [
        {
          trip: {
            id: 'trip_already_joined',
            name: 'Already Joined Trip',
            baseCurrency: 'EUR' as const,
            createdAtIso: '2026-12-01T10:00:00.000Z',
            updatedAtIso: '2026-12-01T10:00:00.000Z',
            adminUids: ['uid_other'],
            allowedUids: ['uid_other', 'uid_existing_guest_p25'],
            isArchived: false,
            isSettled: false,
          },
          memberCount: 2,
          myMemberId: 'm_guest',
          members: [],
          expenses: [],
          isAdmin: false,
          myCostMinor: 0,
          myNetBalanceMinor: 0,
        },
      ]),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_new_invite_p25',
        tripName: 'New Trip Invite',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Nina', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_new_invite_p25?k=secret_p25_123456');
    renderWithApp(repo, 'en');

    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(screen.getByText('Log in or sign up to join')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-continue-as-guest-btn')).not.toBeInTheDocument();
  });
});
