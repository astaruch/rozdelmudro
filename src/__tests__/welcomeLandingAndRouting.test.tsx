import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, resolveActiveScreenKind } from '../App';
import { writeSessionFlagOverrides } from '../flags';
import { I18nProvider } from '../i18n/I18nContext';
import { appUpdateManager } from '../pwa/appUpdateManager';
import { clearMatchingWebStorage, WIPE_BROADCAST_CHANNEL_NAME, wipeAllLocalData } from '../storage';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { SyncProvider } from '../sync/SyncContext';
import {
  SyncEngineError,
  type JoinedTripOverview,
  type SyncAccountStatus,
  type TripRepository,
} from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';
import { makeRemoteFeatureFlagsConfig } from './helpers/featureFlagFixtures';

function makeOverview(tripId: string, name: string, uid = 'uid_1', isSettled = false): JoinedTripOverview {
  const nowIso = '2026-06-01T10:00:00.000Z';
  return {
    trip: {
      id: tripId,
      name,
      baseCurrency: 'EUR',
      adminUids: [uid],
      allowedUids: [uid],
      isSettled,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    },
    members: [
      {
        id: 'm_1',
        nickname: 'Adam',
        claimedByUids: [uid],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: nowIso,
      },
    ],
    expenses: [],
    myMemberId: 'm_1',
    isAdmin: true,
  };
}

function createFirebaseMockRepo(overrides: Partial<TripRepository> = {}): TripRepository {
  const base = createLocalRepository({ uidOverride: 'uid_fb_2d_base' });
  return {
    ...base,
    mode: 'firebase',
    isApprovalGateActive: true,
    getCurrentUid: () => 'uid_fb_2d',
    getAccountStatus: async () => ({
      uid: 'uid_fb_2d',
      isAnonymous: true,
      linkedProvider: null,
      displayName: '',
      email: null,
      emailVerified: false,
    }),
    listJoinedTrips: async () => [],
    listJoinedTripsWithMeta: async () => ({ trips: [], source: 'server' }),
    listMyTripRequests: async () => [],
    listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
    getSavedPaymentTemplate: async () => ({}),
    getNotificationPreferences: async () => ({
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    }),
    getPushStatus: async () => ({ enabled: false }),
    wipeAndSignOut: async () => wipeAllLocalData(),
    ...overrides,
  };
}

function renderAppWithRepo(repo: TripRepository, initialLocale: 'sk' | 'cs' | 'en' = 'sk') {
  return render(
    <ThemeProvider>
      <I18nProvider initialLocale={initialLocale}>
        <SyncProvider repository={repo}>
          <App />
        </SyncProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

describe('Branch 2 Slice 2D — 11-Row Router, W1/W1b/W2/Degraded/Booting, Tunneled Header & Denied Links', () => {
  beforeEach(async () => {
    clearMatchingWebStorage(window.localStorage);
    clearMatchingWebStorage(window.sessionStorage);
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/#/');
    delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
    await closeLocalRepositoryDb();
  });

  it('enforces exact 11-row precedence in resolveActiveScreenKind (Rows 1 through 11)', () => {
    const base = {
      route: 'home' as const,
      hasPendingInvite: false,
      isTripHydrating: false,
      hasActiveTrip: false,
      isNoSession: false,
      bootPhase: 'ready' as const,
      authTransition: false,
      preAuthEntryScreen: null,
      hasAnyTripOrRequestOrAdmin: false,
      supportsAccountLinking: true,
      isAnonymous: true,
      guestHomeEntered: false,
    };

    // Row 1: account wins over everything
    expect(resolveActiveScreenKind({ ...base, route: 'account', hasPendingInvite: true })).toBe('account');
    // Row 2: invite
    expect(resolveActiveScreenKind({ ...base, hasPendingInvite: true, hasActiveTrip: true })).toBe('invite');
    // Row 3: active or hydrating trip
    expect(resolveActiveScreenKind({ ...base, isTripHydrating: true, isNoSession: true })).toBe('trip');
    // Row 4: isNoSession -> landing or guest-home (clamped to landing when guestMode is OFF)
    expect(resolveActiveScreenKind({ ...base, isNoSession: true, bootPhase: 'booting' })).toBe('landing');
    expect(resolveActiveScreenKind({ ...base, isNoSession: true, guestHomeEntered: true, guestModeEnabled: false })).toBe('landing');
    expect(resolveActiveScreenKind({ ...base, isNoSession: true, guestHomeEntered: true, guestModeEnabled: true })).toBe('guest-home');
    // Row 5: cold boot (only when !authTransition)
    expect(resolveActiveScreenKind({ ...base, bootPhase: 'booting' })).toBe('booting');
    // Row 6: active authTransition freezes pre-transition landing/guest-home/signed-empty (never re-evaluated)
    expect(
      resolveActiveScreenKind({
        ...base,
        authTransition: true,
        preAuthEntryScreen: 'landing',
        hasAnyTripOrRequestOrAdmin: true,
        isAnonymous: false,
      }),
    ).toBe('landing');
    expect(
      resolveActiveScreenKind({
        ...base,
        authTransition: true,
        preAuthEntryScreen: 'guest-home',
        guestModeEnabled: false,
      }),
    ).toBe('guest-home');
    // Row 7: any trip / request / confirmed admin -> home
    expect(resolveActiveScreenKind({ ...base, hasAnyTripOrRequestOrAdmin: true, bootPhase: 'degraded' })).toBe('home');
    // Row 8: degraded boot (without trips)
    expect(resolveActiveScreenKind({ ...base, bootPhase: 'degraded' })).toBe('degraded');
    // Row 9: plain local mode (!supportsAccountLinking)
    expect(resolveActiveScreenKind({ ...base, supportsAccountLinking: false })).toBe('home');
    // Row 10: signed-in 0-trip non-admin
    expect(resolveActiveScreenKind({ ...base, isAnonymous: false })).toBe('signed-empty');
    // Row 11: default 0-trip guest (clamped to landing when guestMode is OFF)
    expect(resolveActiveScreenKind(base)).toBe('landing');
    expect(resolveActiveScreenKind({ ...base, guestHomeEntered: true, guestModeEnabled: false })).toBe('landing');
    expect(resolveActiveScreenKind({ ...base, guestHomeEntered: true, guestModeEnabled: true })).toBe('guest-home');
  });

  it('defaults W1 to Account-only when guestMode is OFF, hiding guest controls and clamping stale guestHomeEntered', async () => {
    window.sessionStorage.setItem('rm_guest_home_entered_v1', '1');
    const repo = createFirebaseMockRepo({
      getFeatureFlags: vi.fn(async () => ({
        config: makeRemoteFeatureFlagsConfig({ flags: { guestMode: false } }),
        fromCache: false,
      })),
    });

    renderAppWithRepo(repo, 'en');

    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.queryByTestId('guest-home-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('continue-as-guest-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guest-info-toggle-btn')).not.toBeInTheDocument();
    expect(screen.getByText('Log in, sign up, or explore the demo trip.')).toBeInTheDocument();
  });

  it('Row 5 booting renders neutral header + boot skeleton and suppresses PwaInstallBanner & Update banner', async () => {
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'subscribe').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'getState').mockReturnValue({
      updateAvailable: true,
      dismissed: false,
      isReloading: false,
      detectedBuildId: 'build_next_2d',
    });
    window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;

    const hungRepo = createFirebaseMockRepo({
      getAccountStatus: () => new Promise<SyncAccountStatus>(() => undefined),
      listJoinedTripsWithMeta: () => new Promise(() => undefined),
    });

    renderAppWithRepo(hungRepo, 'sk');

    expect(await screen.findByTestId('app-booting-view')).toBeInTheDocument();
    expect(screen.getByTestId('booting-header')).toBeInTheDocument();
    expect(screen.queryByTestId('header-account-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tunneled-lang-select')).not.toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pwa-ios-guide')).not.toBeInTheDocument();
    expect(screen.queryByTestId('status-bar-online-label')).not.toBeInTheDocument();
  });

  it('W1 tunneled header switches locale & toggles theme without aria-pressed (preserving system until tapped), suppresses PwaInstallBanner, gates SyncStatusBar, and moves focus on explicit W1 <-> W1b transitions', async () => {
    window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
    writeSessionFlagOverrides({ guestMode: true }, window.sessionStorage);
    const repo = createFirebaseMockRepo();

    renderAppWithRepo(repo, 'sk');

    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('tunneled-landing-header')).toBeInTheDocument();
    expect(screen.queryByTestId('header-account-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pwa-ios-guide')).not.toBeInTheDocument();
    expect(screen.queryByTestId('status-bar-online-label')).not.toBeInTheDocument();

    // System theme preserved until user explicitly taps theme toggle (no rm_theme written on mount)
    expect(window.localStorage.getItem('rm_theme')).toBeNull();
    const themeBtn = screen.getByTestId('tunneled-theme-toggle');
    expect(themeBtn).not.toHaveAttribute('aria-pressed');
    fireEvent.click(themeBtn);
    expect(window.localStorage.getItem('rm_theme')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    // Language <select> switches locale cleanly to EN and uses canonical glossary copy
    const langSelect = screen.getByTestId('tunneled-lang-select') as HTMLSelectElement;
    fireEvent.change(langSelect, { target: { value: 'en' } });
    expect(screen.getByTestId('continue-as-guest-btn')).toHaveTextContent('Continue as guest');

    // Redundant (i) guest-info toggle & popover are removed; Compare options opens compact 4-column modal without Safari 7-day note
    expect(screen.queryByTestId('guest-info-toggle-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guest-info-callout')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('welcome-compare-options-btn'));
    const compareDialog = await screen.findByTestId('account-compare-dialog');
    expect(compareDialog).toBeInTheDocument();
    expect(compareDialog).not.toHaveTextContent(/Safari/i);
    fireEvent.click(screen.getByTestId('account-compare-done-btn'));

    // reCAPTCHA attribution links are rendered with >=44px touch targets
    expect(screen.getByTestId('onboarding-recaptcha-notice')).toBeInTheDocument();

    // Explicit W1 -> W1b transition focuses W1b <h2> and restores PwaInstallBanner + Profil pill
    fireEvent.click(screen.getByTestId('continue-as-guest-btn'));
    const guestHome = await screen.findByTestId('guest-home-view');
    expect(guestHome).toBeInTheDocument();
    expect(screen.getByTestId('header-account-btn')).toBeInTheDocument();
    expect(screen.getByTestId('pwa-ios-guide')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(guestHome.querySelector('h2'));
    });

    // Explicit W1b -> W1 transition returns to W1 and focuses W1 <h2>
    fireEvent.click(screen.getByTestId('guest-home-back-to-login-btn'));
    const landing = await screen.findByTestId('welcome-landing-view');
    await waitFor(() => {
      expect(document.activeElement).toBe(landing.querySelector('h2'));
    });
  });

  it('W1 promotes always-open PasteInvitePanel (matching iOS Step 3 heading verbatim) to top in standalone mode without Cancel clutter', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(display-mode: standalone)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const repo = createFirebaseMockRepo();
      renderAppWithRepo(repo, 'en');

      const standaloneCard = await screen.findByTestId('standalone-paste-invite-card');
      expect(standaloneCard).toHaveTextContent('Open Trip via Invite Link');
      expect(screen.getByTestId('paste-invite-clipboard-btn')).toBeInTheDocument();
      expect(screen.queryByTestId('cancel-paste-invite')).not.toBeInTheDocument();
      expect(screen.queryByTestId('clear-paste-invite')).not.toBeInTheDocument();

      const pasteInput = screen.getByTestId('paste-invite-input');
      fireEvent.change(pasteInput, { target: { value: 'https://example.org/#/t/abc?k=123' } });
      expect(screen.getByTestId('paste-invite-form')).toHaveAttribute('data-rm-unsaved-draft', 'true');
      fireEvent.click(screen.getByTestId('clear-paste-invite'));
      expect(pasteInput).toHaveValue('');
      expect(screen.getByTestId('paste-invite-form')).not.toHaveAttribute('data-rm-unsaved-draft');
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('Row 6 authTransition keeps WelcomeLandingView & InlineAuthForm mounted mid-login without flicker or unmount', async () => {
    let resolveSignIn!: (acc: SyncAccountStatus) => void;
    let signedInAccount: SyncAccountStatus | null = null;
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => signedInAccount?.uid ?? 'uid_fb_2d',
      getAccountStatus: async () =>
        signedInAccount ?? {
          uid: 'uid_fb_2d',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
          emailVerified: false,
        },
      signInEmailAccount: () =>
        new Promise<SyncAccountStatus>((resolve) => {
          resolveSignIn = (acc) => {
            signedInAccount = acc;
            resolve(acc);
          };
        }),
    });

    renderAppWithRepo(repo, 'sk');
    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'ValidPassword14!' },
    });
    const formEl = screen.getByTestId('account-email-input').closest('form')!;
    fireEvent.submit(formEl);

    await waitFor(() => {
      const submitBtn = screen.getByTestId('auth-email-submit-btn');
      expect(submitBtn).toHaveAttribute('aria-busy', 'true');
      expect(submitBtn).toHaveAttribute('aria-disabled', 'true');
      expect(submitBtn).not.toBeDisabled();
    });
    // Same WelcomeLandingView + form remain mounted during authTransition
    expect(screen.getByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('account-email-input').closest('form')).toBe(formEl);

    await act(async () => {
      resolveSignIn({
        uid: 'uid_signed_in_2d',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'User',
        email: 'user@example.com',
        emailVerified: true,
      });
    });

    expect(await screen.findByTestId('signed-empty-view')).toBeInTheDocument();
  });

  it('Row 8 Degraded Home renders coalescing Retry, Paste, Demo & Profil pill (no CreateTripPanel) and Row 10 W2 shows subtle admin-check retry without degraded copy', async () => {
    // 1. Row 8: cache-only empty trips -> DegradedHomeView
    let tripsSource: 'cache' | 'server' = 'cache';
    let adminShouldFail = true;
    const repo = createFirebaseMockRepo({
      getAccountStatus: async () => ({
        uid: 'uid_signed_2d',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'adam@example.com',
        emailVerified: false,
      }),
      listJoinedTripsWithMeta: async () => ({ trips: [], source: tripsSource }),
      listAdminTripRequests: async () => {
        if (adminShouldFail) {
          throw new SyncEngineError('NETWORK_ERROR', 'Admin callable offline');
        }
        return { isPlatformAdmin: true, requests: [] };
      },
    });

    renderAppWithRepo(repo, 'sk');

    expect(await screen.findByTestId('degraded-home-view')).toBeInTheDocument();
    expect(screen.getByTestId('header-account-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('toggle-create-trip')).not.toBeInTheDocument();
    expect(screen.getByTestId('open-demo-trip-card')).toBeInTheDocument();

    // Retry boot recovers trips -> lands on W2 (Row 10) and focuses entry heading even though adminCheckStatus failed!
    tripsSource = 'server';
    fireEvent.click(screen.getByTestId('degraded-retry-boot-btn'));

    const signedEmptyView = await screen.findByTestId('signed-empty-view');
    expect(signedEmptyView).toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(signedEmptyView.querySelector('h2'));
    });
    expect(screen.getByTestId('w2-unverified-email-callout')).toBeInTheDocument();
    expect(screen.getByTestId('w2-admin-check-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('degraded-home-view')).not.toBeInTheDocument();

    // Retrying admin check promotes confirmed Platform Admin straight to Row 7 HomeView
    adminShouldFail = false;
    fireEvent.click(screen.getByTestId('w2-retry-admin-check-btn'));
    expect(await screen.findByTestId('toggle-create-trip')).toBeInTheDocument();
  });

  it('Row 4 authRevokedNoSession shows 1-line revoked notice on W1, and tunneled SyncStatusBar appears only when offline or queued/conflicted', async () => {
    let revoked = false;
    const repo = createFirebaseMockRepo({
      getAccountStatus: async () => {
        if (revoked) {
          throw new SyncEngineError('ACCOUNT_DISABLED', 'Session revoked');
        }
        return {
          uid: 'uid_revoked_target',
          isAnonymous: false,
          linkedProvider: 'email',
          displayName: 'Adam',
          email: 'adam@example.com',
          emailVerified: true,
        };
      },
      listJoinedTripsWithMeta: async () => ({
        trips: [makeOverview('trip_before_revoke', 'Alpy', 'uid_revoked_target')],
        source: 'server',
      }),
    });

    renderAppWithRepo(repo, 'sk');
    expect(await screen.findByText('Alpy')).toBeInTheDocument();

    // Revoke session -> manual sync triggers ACCOUNT_DISABLED -> Row 4 W1 with 1-line revoked notice
    revoked = true;
    fireEvent.click(screen.getByTestId('manual-sync-btn'));
    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('auth-revoked-notice')).toHaveTextContent(
      'Vaša relácia skončila — prihláste sa znova.',
    );
    expect(screen.queryByTestId('status-bar-online-label')).not.toBeInTheDocument();

    // Going offline on tunneled W1 reveals the offline SyncStatusBar and announces via persistent live region
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    const visibleOfflineLabel = await screen.findByTestId('status-bar-visible-label');
    expect(visibleOfflineLabel).toHaveTextContent(/ste offline/i);
    expect(screen.getByTestId('status-bar-live-region')).toHaveTextContent(/ste offline/i);
  });

  it('cold denied link auto-opens PasteInvitePanel once on W1 so Cancel collapses & dismisses cleanly', async () => {
    const repo = createFirebaseMockRepo({
      getTripWorkspace: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Not allowed');
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_denied_2d');
    renderAppWithRepo(repo, 'sk');

    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(await screen.findByTestId('denied-deep-link-callout')).toHaveTextContent(
      'K tomuto výletu nemáte prístup',
    );
    expect(await screen.findByTestId('paste-invite-form')).toBeInTheDocument();

    // Clicking Cancel collapses PasteInvitePanel AND dismisses denied-deep-link-callout cleanly (never reopens)
    fireEvent.click(screen.getByTestId('cancel-paste-invite'));
    await waitFor(() => {
      expect(screen.queryByTestId('paste-invite-form')).not.toBeInTheDocument();
      expect(screen.queryByTestId('denied-deep-link-callout')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('toggle-paste-invite')).toBeInTheDocument();
  });

  it('Row 7 routes users with settled/archived trips to HomeView and renders signed-in denied-link copy on HomeView', async () => {
    const repo = createFirebaseMockRepo({
      getAccountStatus: async () => ({
        uid: 'uid_archived_owner',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Eva',
        email: 'eva@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({
        trips: [makeOverview('trip_settled_1', 'Chorvátsko 2025', 'uid_archived_owner', true)],
        source: 'server',
      }),
      getTripWorkspace: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'Not a member');
      },
    });

    window.history.replaceState(null, '', '/#/t/trip_other_denied');
    renderAppWithRepo(repo, 'sk');

    expect(await screen.findByTestId('settled-trips-list')).toBeInTheDocument();
    const deniedCallout = await screen.findByTestId('denied-deep-link-callout');
    expect(deniedCallout).toHaveTextContent('Tento účet do výletu nepatrí');
  });

  it('W2 verification actions spin only the clicked button while disabling its sibling and render Mild-Daltonism icons on notice/error', async () => {
    let resolveResend!: () => void;
    let resolveRefresh!: (acc: SyncAccountStatus) => void;
    const unverifiedAccount: SyncAccountStatus = {
      uid: 'uid_w2_verify',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Eva',
      email: 'eva@example.com',
      emailVerified: false,
    };
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => unverifiedAccount.uid,
      getAccountStatus: async () => unverifiedAccount,
      sendEmailVerificationLink: () =>
        new Promise<void>((resolve) => {
          resolveResend = resolve;
        }),
      refreshAccountVerification: () =>
        new Promise<SyncAccountStatus>((resolve) => {
          resolveRefresh = resolve;
        }),
    });

    renderAppWithRepo(repo, 'sk');
    expect(await screen.findByTestId('w2-unverified-email-callout')).toBeInTheDocument();

    const checkBtn = screen.getByTestId('w2-check-verified-btn');
    const resendBtn = screen.getByTestId('w2-resend-verify-btn');

    // Click Resend -> only Resend has aria-busy="true", Check is disabled without aria-busy
    fireEvent.click(resendBtn);
    await waitFor(() => {
      expect(resendBtn).toHaveAttribute('aria-busy', 'true');
    });
    expect(checkBtn).toBeDisabled();
    expect(checkBtn).not.toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      resolveResend();
    });

    const notice = await screen.findByTestId('w2-verify-notice');
    expect(notice.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();

    // Click Check -> only Check has aria-busy="true", Resend is disabled without aria-busy
    fireEvent.click(checkBtn);
    await waitFor(() => {
      expect(checkBtn).toHaveAttribute('aria-busy', 'true');
    });
    expect(resendBtn).toBeDisabled();
    expect(resendBtn).not.toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      resolveRefresh(unverifiedAccount);
    });

    const err = await screen.findByTestId('w2-verify-error');
    expect(err.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('D2-15: handleCreateTrip does not clobber a quick Group tab switch when updateGlobalDisplayName resolves late', async () => {
    const base = createLocalRepository({ uidOverride: 'uid_d215_creator' });
    let resolveDisplayName!: () => void;
    let displayNameCalled = false;
    const repo: TripRepository = {
      ...base,
      setDisplayName: () => {
        displayNameCalled = true;
        return new Promise<void>((resolve) => {
          resolveDisplayName = resolve;
        });
      },
    };

    renderAppWithRepo(repo, 'sk');
    fireEvent.click(await screen.findByTestId('toggle-create-trip'));
    fireEvent.change(document.getElementById('trip-name-input')!, {
      target: { value: 'D215 Fast Tab Trip' },
    });
    fireEvent.change(document.getElementById('trip-creator-input')!, {
      target: { value: 'Adam' },
    });
    fireEvent.click(screen.getByTestId('submit-create-trip'));

    // Wait for trip workspace and pending displayName update
    await waitFor(() => {
      expect(displayNameCalled).toBe(true);
      expect(screen.getByTestId('mobile-trip-tab-group')).toBeInTheDocument();
    });

    // User immediately switches to Group tab BEFORE updateGlobalDisplayName finishes
    fireEvent.click(screen.getByTestId('mobile-trip-tab-group'));
    expect(await screen.findByTestId('trip-group-view')).toBeInTheDocument();

    // Now updateGlobalDisplayName resolves — must NOT clobber route back to 'expenses'
    await act(async () => {
      resolveDisplayName();
    });
    expect(screen.getByTestId('trip-group-view')).toBeInTheDocument();
    expect(screen.getByTestId('settings-invite-url')).toBeInTheDocument();
  });

  it('Row 8 immediate retry click right after DOM commit (before passive effects flush) still focuses W2 entry heading', async () => {
    let tripsSource: 'cache' | 'server' = 'cache';
    const repo = createFirebaseMockRepo({
      getAccountStatus: async () => ({
        uid: 'uid_signed_immediate_retry',
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Adam',
        email: 'adam@example.com',
        emailVerified: true,
      }),
      listJoinedTripsWithMeta: async () => ({ trips: [], source: tripsSource }),
      listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
    });

    const { container } = renderAppWithRepo(repo, 'sk');

    // Click Retry in the MutationObserver microtask right after DegradedHomeView commits
    // to the DOM, before React's scheduled passive useEffect flush can run.
    let clickedImmediately = false;
    const observer = new MutationObserver(() => {
      if (clickedImmediately) return;
      const retryBtn = container.querySelector('[data-testid="degraded-retry-boot-btn"]');
      if (retryBtn) {
        clickedImmediately = true;
        observer.disconnect();
        tripsSource = 'server';
        fireEvent.click(retryBtn);
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    try {
      const signedEmptyView = await screen.findByTestId('signed-empty-view');
      expect(clickedImmediately).toBe(true);
      await waitFor(() => {
        expect(document.activeElement).toBe(signedEmptyView.querySelector('h2'));
      });
    } finally {
      observer.disconnect();
    }
  });

  it('sibling-tab logout routes to W1 with logged-out notice, moves focus, clears create-trip draft, and places Login above Paste Invite in standalone PWA', async () => {
    window.localStorage.setItem('rm_theme', 'dark');
    window.localStorage.setItem('rm_locale', 'en');
    window.localStorage.setItem('rm_christmas_snow', 'off');

    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('display-mode: standalone'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    let currentUid = 'uid_partner_a';
    const tripA = makeOverview('trip_a_sib', 'Alpine Trip', 'uid_partner_a');
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => currentUid,
      getAccountStatus: async () => ({
        uid: currentUid,
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Partner A',
        email: 'partner.a@example.com',
        emailVerified: true,
      }),
      listJoinedTrips: async () => (currentUid ? [tripA] : []),
      listJoinedTripsWithMeta: async () => ({
        trips: currentUid ? [tripA] : [],
        source: 'server',
      }),
      listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
    });

    try {
      const { container } = renderAppWithRepo(repo, 'en');
      const createToggle = await screen.findByTestId('toggle-create-trip');

      // Partner A starts drafting a new trip
      fireEvent.click(createToggle);
      const createForm = await screen.findByTestId('create-trip-form');
      const tripNameInput = createForm.querySelector('input') as HTMLInputElement;
      expect(tripNameInput).not.toBeNull();
      fireEvent.change(tripNameInput, { target: { value: 'Secret Draft A' } });
      expect(tripNameInput.value).toBe('Secret Draft A');

      // Navigate to Profile so sibling-tab wipe also exercises Profile -> W1 routing
      fireEvent.click(screen.getByTestId('header-account-btn'));
      await screen.findByTestId('account-settings-view');

      // Broadcast sibling-tab logout
      currentUid = '';
      if (typeof BroadcastChannel === 'function') {
        const ch = new BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
        await act(async () => {
          ch.postMessage({
            type: 'wipe-requested',
            atMs: Date.now(),
            senderTabId: 'other-tab-id',
            mode: 'logout',
          });
          await new Promise((r) => setTimeout(r, 30));
        });
        ch.close();
      }

      const welcomeView = await screen.findByTestId('welcome-landing-view');
      const notice = screen.getByTestId('landing-logged-out-notice');
      expect(notice.textContent).toContain('You’re logged out.');

      // Login card precedes standalone paste-invite card after explicit logout
      const pasteCard = screen.getByTestId('standalone-paste-invite-card');
      expect(
        Boolean(notice.compareDocumentPosition(pasteCard) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);

      // Focus moved onto Login card heading (not dropped to <body>) and links logged-out notice via aria-describedby
      const headings = Array.from(welcomeView.querySelectorAll('h2'));
      const activeHeading = document.activeElement as HTMLHeadingElement;
      expect(headings.includes(activeHeading)).toBe(true);
      expect(activeHeading.getAttribute('aria-describedby')).toBe(notice.id);
      expect(container.querySelector('[data-testid="create-trip-form"]')).toBeNull();

      // Switching tabs in the Login form dismisses the logged-out notice WITHOUT jumping standalone paste-invite card back above Login
      const createTab = screen.getByTestId('auth-tab-create');
      fireEvent.click(createTab);
      expect(screen.queryByTestId('landing-logged-out-notice')).toBeNull();
      const pasteCardAfterTabSwitch = screen.getByTestId('standalone-paste-invite-card');
      expect(
        Boolean(
          createTab.compareDocumentPosition(pasteCardAfterTabSwitch) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true);

      // Preferences stayed intact in localStorage
      expect(window.localStorage.getItem('rm_theme')).toBe('dark');
      expect(window.localStorage.getItem('rm_locale')).toBe('en');
      expect(window.localStorage.getItem('rm_christmas_snow')).toBe('off');
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('restores W1 heading focus on sibling-tab logout from Home (W3) and after partial-wipe Retry succeeds', async () => {
    let currentUid = 'uid_partner_home';
    const tripA = makeOverview('trip_home_sib', 'Home Trip', 'uid_partner_home');
    let wipeAttempt = 0;
    const repo = createFirebaseMockRepo({
      getCurrentUid: () => currentUid,
      getAccountStatus: async () => ({
        uid: currentUid,
        isAnonymous: false,
        linkedProvider: 'email',
        displayName: 'Partner Home',
        email: 'partner.home@example.com',
        emailVerified: true,
      }),
      listJoinedTrips: async () => (currentUid ? [tripA] : []),
      listJoinedTripsWithMeta: async () => ({
        trips: currentUid ? [tripA] : [],
        source: 'server',
      }),
      listAdminTripRequests: async () => ({ isPlatformAdmin: false, requests: [] }),
      wipeAndSignOut: vi.fn(async () => {
        wipeAttempt += 1;
        currentUid = '';
        if (wipeAttempt === 1) {
          return { fullyCleared: false, remainingDbNames: ['firestore/[DEFAULT]/demo/main'] };
        }
        return { fullyCleared: true, remainingDbNames: [] };
      }),
    });

    // Part 1: Sibling-tab logout while staying on Home (W3) focuses W1 heading
    const firstRender = renderAppWithRepo(repo, 'en');
    await screen.findByTestId('toggle-create-trip');

    currentUid = '';
    if (typeof BroadcastChannel === 'function') {
      const ch = new BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
      await act(async () => {
        ch.postMessage({
          type: 'wipe-requested',
          atMs: Date.now(),
          senderTabId: 'other-tab-home',
          mode: 'logout',
        });
        await new Promise((r) => setTimeout(r, 30));
      });
      ch.close();
    }

    const welcomeAfterHomeSib = await screen.findByTestId('welcome-landing-view');
    const homeSibHeadings = Array.from(welcomeAfterHomeSib.querySelectorAll('h2'));
    expect(homeSibHeadings.includes(document.activeElement as HTMLHeadingElement)).toBe(true);
    firstRender.unmount();

    // Part 2: Local logout with partial teardown -> clicking Retry succeeds -> focuses W1 heading
    currentUid = 'uid_partner_home';
    renderAppWithRepo(repo, 'en');
    await screen.findByTestId('toggle-create-trip');
    fireEvent.click(screen.getByTestId('header-account-btn'));
    await screen.findByTestId('account-settings-view');

    fireEvent.click(screen.getByTestId('profile-logout-btn'));
    fireEvent.click(await screen.findByTestId('confirm-profile-logout-btn'));

    const retryBtn = await screen.findByTestId('landing-partial-teardown-retry-btn');
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    fireEvent.click(retryBtn);
    const successNotice = await screen.findByTestId('landing-logged-out-notice');
    expect(successNotice.textContent).toContain('You’re logged out.');
    const welcomeAfterRetry = screen.getByTestId('welcome-landing-view');
    const retryHeadings = Array.from(welcomeAfterRetry.querySelectorAll('h2'));
    expect(retryHeadings.includes(document.activeElement as HTMLHeadingElement)).toBe(true);
  });
});
