import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ADMIN_FLAG_PRESENTATION } from '../components/admin/adminFlagPresentation';
import { FEATURE_FLAG_NAMES, FEATURE_FLAG_REGISTRY } from '../flags';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { SyncProvider } from '../sync/SyncContext';
import { SyncEngineError, type TripRepository } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';
import { makeRemoteFeatureFlagsConfig } from './helpers/featureFlagFixtures';

function renderApp(repo: TripRepository, locale: 'sk' | 'cs' | 'en' = 'en') {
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

describe('Slice D — Top-Bar Admin Console, Feature Flags UI, Share Links & Scope-Aware Option 2 Guard', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('shows Top-Bar Admin button with pending ! badge for Platform Admin, keeps Profile pure, opens Approvals when pending > 0 and Flags when 0', async () => {
    const adminRepo = createLocalRepository({
      uidOverride: 'uid_admin_d1',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_admin_d1'],
    });
    await adminRepo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');
    await adminRepo.createTrip({
      name: 'Tatry Admin Base',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
    });

    renderApp(adminRepo, 'en');

    // Top-Bar Admin button visible on Home (0 pending -> no ! badge)
    const adminBtn = await screen.findByTestId('header-admin-btn');
    expect(adminBtn).toHaveAttribute('aria-label', 'Admin');
    expect(screen.queryByTestId('header-admin-btn-pending-badge')).not.toBeInTheDocument();

    // Opening Profile shows pure personal settings with ZERO AdminApprovalQueueCard
    fireEvent.click(screen.getByTestId('header-account-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-approval-queue-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-console-view')).not.toBeInTheDocument();

    // Symmetrical header switch Profile -> Admin opens 3-tab AdminConsoleView defaulting to Flags (0 pending)
    fireEvent.click(screen.getByTestId('header-admin-btn'));
    expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-flags')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('account-switch-to-profile-btn')).toBeInTheDocument();
  });

  it('supports Flags diff-aware confirmation, save, CAS conflict focus recovery, dirty tab cue, and Shareable Variant Links generator', async () => {
    const baseRepo = createLocalRepository({
      uidOverride: 'uid_admin_d2',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_admin_d2'],
    });
    await baseRepo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');
    const origSetFlags = baseRepo.setFeatureFlags!.bind(baseRepo);
    let forceConflictOnce = false;
    const setFlagsSpy = vi.fn(async (input: Parameters<typeof origSetFlags>[0]) => {
      if (forceConflictOnce) {
        forceConflictOnce = false;
        throw new SyncEngineError('FLAGS_REVISION_CONFLICT', 'feature_flags_revision_conflict');
      }
      return origSetFlags(input);
    });
    const repo: TripRepository = {
      ...baseRepo,
      setFeatureFlags: setFlagsSpy,
    };

    renderApp(repo, 'en');

    fireEvent.click(await screen.findByTestId('header-admin-btn'));
    expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
    expect(screen.getByTestId('admin-console-live-status-badge')).toHaveTextContent(
      'Live: Guest mode',
    );

    // Toggle Guest mode OFF -> marks dirty & shows diff-aware confirm
    const guestSwitch = screen.getByTestId('admin-flag-guest-mode-switch');
    fireEvent.click(guestSwitch);
    expect(screen.getByTestId('admin-feature-flags-panel')).toHaveAttribute(
      'data-rm-unsaved-draft',
      'true',
    );
    expect(screen.getByTestId('admin-flags-unsaved-badge')).toBeInTheDocument();

    // Browsing Links tab while Flags is dirty shows Daltonism-safe ! dirty cue on Flags tab
    fireEvent.click(screen.getByTestId('admin-tab-links'));
    expect(screen.getByTestId('admin-tab-flags-dirty-cue')).toHaveTextContent('!');

    // Links tab: starts all-Global (#/), toggles multi-flag overrides, and strips tracking noise on invite links
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(/#\/$/);
    fireEvent.click(screen.getByTestId('admin-links-flag-guestMode-off'));
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent('#/?flag_guest=off');
    fireEvent.click(screen.getByTestId('admin-links-flag-christmasSnow-on'));
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      '#/?flag_guest=off&flag_snow=on',
    );

    fireEvent.click(screen.getByTestId('admin-links-kind-invite'));
    const inviteInput = screen.getByTestId('admin-links-invite-input');
    // Typing partial invalid text does NOT immediately flash a red alert until blur/paste
    fireEvent.change(inviteInput, { target: { value: 'not-a-link' } });
    expect(screen.queryByTestId('admin-links-invalid-error')).not.toBeInTheDocument();
    fireEvent.blur(inviteInput);
    expect(screen.getByTestId('admin-links-invalid-error')).toBeInTheDocument();
    expect(inviteInput).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(inviteInput, {
      target: {
        value: 'https://astaruch.github.io/rozdelmudro/#/t/tatry-2026?k=ab9x7Q2m&fbclid=xyz',
      },
    });
    expect(screen.queryByTestId('admin-links-invalid-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      '#/t/tatry-2026?k=ab9x7Q2m&flag_guest=off&flag_snow=on',
    );

    // Back to Flags tab -> Save global change succeeds (rev 0 -> 1)
    fireEvent.click(screen.getByTestId('admin-tab-flags'));
    fireEvent.click(screen.getByTestId('admin-flags-save-btn'));
    fireEvent.click(await screen.findByTestId('admin-flags-confirm-save-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('admin-console-live-status-badge')).toHaveTextContent(
        'Live: Account-only',
      );
      expect(screen.getByTestId('admin-flags-status-meta')).toHaveTextContent('version 1');
      expect(document.activeElement).toBe(screen.getByTestId('admin-flag-guest-mode-switch'));
    });

    // Flags Reset button restores focus to the first flag switch instead of dropping to <body> (B1)
    fireEvent.click(screen.getByTestId('admin-flag-christmas-snow-switch'));
    fireEvent.click(screen.getByTestId('admin-flags-reset-btn'));
    expect(document.activeElement).toBe(screen.getByTestId('admin-flag-guest-mode-switch'));

    // Toggle allowUrlOverrides OFF -> trigger CAS conflict -> InlineConfirm closes & focuses Reload latest
    fireEvent.click(screen.getByTestId('admin-flag-allow-url-switch'));
    forceConflictOnce = true;
    fireEvent.click(screen.getByTestId('admin-flags-save-btn'));
    fireEvent.click(await screen.findByTestId('admin-flags-confirm-save-btn'));

    const reloadConflictBtn = await screen.findByTestId('admin-flags-reload-conflict-btn');
    expect(screen.getByTestId('admin-flags-cas-conflict-callout')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-flags-confirm-save-btn')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(reloadConflictBtn);
    });

    // Reload latest resolves conflict, resets draft cleanly, and restores focus to first flag switch (I2)
    fireEvent.click(reloadConflictBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('admin-flags-cas-conflict-callout')).not.toBeInTheDocument();
      expect(screen.getByTestId('admin-feature-flags-panel')).not.toHaveAttribute(
        'data-rm-unsaved-draft',
      );
      expect(document.activeElement).toBe(screen.getByTestId('admin-flag-guest-mode-switch'));
    });
  });

  it('enforces D10 Scope-Aware Option 2 guard on Back / Profile<->Admin / Bell, allows lossless Bell->Admin jump, and avoids false prompt on hidden ExpenseFormView', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_admin_d10',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_admin_d10'],
    });
    await repo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');
    const created = await repo.createTrip({
      name: 'Dolomites Guard Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['Eva'],
    });

    const listeners: Array<(ev: MessageEvent) => void> = [];
    const origSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: { scriptURL: `${window.location.origin}/sw.js` },
        addEventListener: (_type: string, fn: (ev: MessageEvent) => void) => listeners.push(fn),
        removeEventListener: vi.fn(),
      },
    });
    try {
      renderApp(repo, 'en');

      // Open Admin Console and dirty a Flag toggle
      fireEvent.click(await screen.findByTestId('header-admin-btn'));
      expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('admin-flag-guest-mode-switch'));

      // 1. Clicking <- Back warns with non-blocking banner instead of silently dropping draft
      fireEvent.click(screen.getByTestId('account-back-btn'));
      expect(await screen.findByTestId('sw-deeplink-draft-banner')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('sw-deeplink-stay-btn'));
      expect(screen.queryByTestId('sw-deeplink-draft-banner')).not.toBeInTheDocument();
      expect(screen.getByTestId('admin-console-view')).toBeInTheDocument();

      // 2. Clicking [Profile] switcher also warns, and Stay keeps the draft intact
      fireEvent.click(screen.getByTestId('account-switch-to-profile-btn'));
      expect(await screen.findByTestId('sw-deeplink-draft-banner')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('sw-deeplink-stay-btn'));
      expect(screen.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
        'aria-checked',
        'false',
      );

      // 3. Discarding via banner switches cleanly to Profile
      fireEvent.click(screen.getByTestId('account-switch-to-profile-btn'));
      fireEvent.click(await screen.findByTestId('sw-deeplink-proceed-btn'));
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();

      // 4. Dirty Profile display name -> clicking [Admin] warns!
      const nameInput = await screen.findByTestId('global-display-name-input');
      fireEvent.change(nameInput, { target: { value: 'Unsaved Name' } });
      fireEvent.click(screen.getByTestId('header-admin-btn'));
      expect(await screen.findByTestId('sw-deeplink-draft-banner')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('sw-deeplink-proceed-btn'));
      expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();

      // 5. Return home, open trip -> Add Expense (dirty draft) -> open Admin -> <- Back MUST NOT falsely prompt!
      fireEvent.click(screen.getByTestId('account-back-btn'));
      fireEvent.click(await screen.findByText(created.trip.name));
      fireEvent.click(await screen.findByTestId('header-add-expense-btn'));
      const descInput = await screen.findByTestId('expense-description-input');
      fireEvent.change(descInput, { target: { value: 'Hut lunch' } });

      fireEvent.click(screen.getByTestId('trip-header-admin-btn'));
      expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();

      // Returning via <- Back while Admin Console is clean returns directly to ExpenseFormView with ZERO discard banner!
      fireEvent.click(screen.getByTestId('account-back-btn'));
      expect(screen.queryByTestId('sw-deeplink-draft-banner')).not.toBeInTheDocument();
      expect(await screen.findByDisplayValue('Hut lunch')).toBeInTheDocument();

      // 6. Warm SW #/account message while already on AdminConsoleView with dirty Flags switches to Approvals IN PLACE (lossless!)
      fireEvent.click(screen.getByTestId('trip-header-admin-btn'));
      expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('admin-flag-guest-mode-switch'));
      expect(screen.getByTestId('admin-tab-flags')).toHaveAttribute('aria-selected', 'true');
      expect(listeners.length).toBeGreaterThan(0);

      await act(async () => {
        for (const fn of listeners) {
          fn(
            new MessageEvent('message', {
              data: { type: 'RM_NAVIGATE_DEEP_LINK', deepLink: '#/account' },
            }),
          );
        }
      });

      expect(screen.getByTestId('admin-tab-approvals')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('admin-tab-flags-dirty-cue')).toBeInTheDocument();
      expect(screen.queryByTestId('sw-deeplink-draft-banner')).not.toBeInTheDocument();

      // Switching back confirms dirty Flags draft survived 100% intact
      fireEvent.click(screen.getByTestId('admin-tab-flags'));
      expect(screen.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
        'aria-checked',
        'false',
      );
    } finally {
      if (origSw) {
        Object.defineProperty(navigator, 'serviceWorker', origSw);
      } else {
        delete (navigator as unknown as Record<string, unknown>)['serviceWorker'];
      }
    }
  });

  it('prevents a silent dead-end when initial getFeatureFlags resolves null without throwing and recovers on Retry (P2-3)', async () => {
    const baseRepo = createLocalRepository({
      uidOverride: 'uid_deadend_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_deadend_admin'],
    });
    await baseRepo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');
    let returnConfig = false;
    const getFlagsSpy = vi.fn<NonNullable<typeof baseRepo.getFeatureFlags>>(async () =>
      returnConfig
        ? {
            fromCache: false,
            config: makeRemoteFeatureFlagsConfig({
              revision: 2,
              updatedAtIso: '2026-12-20T12:00:00.000Z',
              flags: { guestMode: false },
            }),
          }
        : null,
    );
    const repo = { ...baseRepo, getFeatureFlags: getFlagsSpy };

    renderApp(repo);
    fireEvent.click(await screen.findByTestId('header-admin-btn'));
    expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();

    // Switches MUST stay disabled and Retry callout MUST appear when initial fetch settles as null
    expect(await screen.findByTestId('admin-flags-load-error')).toBeInTheDocument();
    expect(screen.getByTestId('admin-flag-guest-mode-switch')).toBeDisabled();
    expect(screen.getByTestId('admin-flags-save-btn')).toBeDisabled();

    // Clicking Retry recovers cleanly and enables toggles
    returnConfig = true;
    fireEvent.click(screen.getByTestId('admin-flags-retry-load-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('admin-flags-load-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('admin-flag-guest-mode-switch')).not.toBeDisabled();
    });
  });

  it('uses dual-brand title, truthful clipboard feedback on desktop Share fallback, and duck-typed AbortError cancel (P2-4)', async () => {
    window.history.replaceState(null, '', '/financesplit/');
    const adminRepo = createLocalRepository({
      uidOverride: 'uid_links_brand_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_links_brand_admin'],
    });
    await adminRepo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');

    const writeTextSpy = vi.fn(async () => undefined);
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const origShare = Object.getOwnPropertyDescriptor(navigator, 'share');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: undefined,
    });

    try {
      renderApp(adminRepo, 'en');
      fireEvent.click(await screen.findByTestId('header-admin-btn'));
      fireEvent.click(await screen.findByTestId('admin-tab-links'));
      expect(await screen.findByTestId('admin-share-links-panel')).toBeInTheDocument();

      // 1. Desktop fallback (no navigator.share) copies and shows "Copied!" (NOT "Share sheet opened!")
      fireEvent.click(screen.getByTestId('admin-links-share-btn'));
      await waitFor(() => {
        expect(writeTextSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('admin-links-share-btn')).toHaveTextContent('Copied!');
      });

      // 2. Native share on /financesplit/ passes title: 'FinanceSplit'; duck-typed AbortError cancels cleanly without clipboard write
      const abortErr = Object.assign(new Error('User cancelled'), { name: 'AbortError' });
      const shareSpy = vi
        .fn()
        .mockRejectedValueOnce(abortErr)
        .mockResolvedValueOnce(undefined);
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: shareSpy,
      });

      fireEvent.click(screen.getByTestId('admin-links-share-btn'));
      await waitFor(() => {
        expect(shareSpy).toHaveBeenCalledTimes(1);
      });
      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'FinanceSplit' }),
      );
      expect(writeTextSpy).toHaveBeenCalledTimes(1); // AbortError must NOT fall back to clipboard

      fireEvent.click(screen.getByTestId('admin-links-share-btn'));
      await waitFor(() => {
        expect(shareSpy).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('admin-links-share-btn')).toHaveTextContent(
          'Share sheet opened!',
        );
      });
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>)['clipboard'];
      }
      if (origShare) {
        Object.defineProperty(navigator, 'share', origShare);
      } else {
        delete (navigator as unknown as Record<string, unknown>)['share'];
      }
    }
  });

  it('never flashes admin-flags-load-error on a successful cold Flags load (R2 F1) and keeps Retry mounted with busy state on retry (INT-P3-1)', async () => {
    const baseRepo = createLocalRepository({
      uidOverride: 'uid_no_flash_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_no_flash_admin'],
    });
    await baseRepo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');

    let callCount = 0;
    const getFlagsSpy = vi.fn<NonNullable<typeof baseRepo.getFeatureFlags>>(async () => {
      callCount += 1;
      // Boot fetch returns null (no cached snapshot when Admin Console opens), then Flags mount fetch succeeds
      if (callCount === 1) return null;
      return {
        fromCache: false,
        config: makeRemoteFeatureFlagsConfig({
          revision: 3,
          updatedAtIso: '2026-12-20T12:00:00.000Z',
          flags: { guestMode: false },
        }),
      };
    });
    const repo = { ...baseRepo, getFeatureFlags: getFlagsSpy };

    let alertInsertions = 0;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof Element) {
            if (
              node.getAttribute('data-testid') === 'admin-flags-load-error' ||
              node.querySelector('[data-testid="admin-flags-load-error"]')
            ) {
              alertInsertions += 1;
            }
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    try {
      renderApp(repo, 'en');
      fireEvent.click(await screen.findByTestId('header-admin-btn'));
      expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('admin-flag-guest-mode-switch')).not.toBeDisabled();
      });
      expect(alertInsertions).toBe(0);
    } finally {
      observer.disconnect();
    }
  });

  it('shows snow-specific confirmation for snow-only toggle, bullet list for multi-flag changes, and renders the live Snow: ON header badge only when active', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_snow_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_snow_admin'],
    });
    await repo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByTestId('header-admin-btn'));
    expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();

    // Live Snow badge MUST NOT appear when christmasSnow is OFF
    expect(screen.queryByTestId('admin-console-live-snow-badge')).not.toBeInTheDocument();

    const snowSwitch = await screen.findByTestId('admin-flag-christmas-snow-switch');
    await waitFor(() => {
      expect(snowSwitch).not.toBeDisabled();
    });
    expect(snowSwitch).toHaveAttribute('aria-checked', 'false');

    // Toggle ONLY christmasSnow -> confirm prompt MUST ask about snowfall, NOT link overrides
    fireEvent.click(snowSwitch);
    expect(snowSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('admin-flags-save-btn'));
    expect(screen.getByText('Turn Christmas snowfall ON for all users?')).toBeInTheDocument();
    expect(
      screen.queryByText(/Enable link overrides|Disable link overrides/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('admin-flags-confirm-save-btn'));
    await waitFor(() => {
      const snowBadge = screen.getByTestId('admin-console-live-snow-badge');
      expect(snowBadge).toHaveTextContent('Snow: ON');
      // Badge icon MUST be a direct child of the inline-flex Badge wrapper (never nested inside the text <span>)
      expect(snowBadge.querySelector(':scope > svg')).not.toBeNull();
      expect(snowBadge.querySelector(':scope > span > svg')).toBeNull();
    });
    const guestBadge = screen.getByTestId('admin-flag-guest-mode-badge');
    expect(guestBadge.querySelector(':scope > svg')).not.toBeNull();
    expect(guestBadge.querySelector(':scope > span > svg')).toBeNull();

    // Toggle BOTH guestMode and christmasSnow -> combined multi-change bullet list
    fireEvent.click(screen.getByTestId('admin-flag-guest-mode-switch'));
    fireEvent.click(screen.getByTestId('admin-flag-christmas-snow-switch'));
    fireEvent.click(screen.getByTestId('admin-flags-save-btn'));
    expect(screen.getByText('Confirm these global changes?')).toBeInTheDocument();
    expect(screen.getByText(/Christmas snowfall:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('admin-flags-confirm-save-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('admin-console-live-snow-badge')).not.toBeInTheDocument();
    });
  });

  it('renders every registered flag in Flags and overridable flags in Links, handles smart paste, preserves /financesplit/ & /e/<expenseId>, manages focus, and handles null remoteConfig cleanly', async () => {
    const repo = createLocalRepository({
      uidOverride: 'uid_links_registry_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_links_registry_admin'],
    });
    await repo.linkEmailAccount('admin@example.com', 'admin-strong-pass-14');

    // First verify null remoteConfig shows "Live: Not loaded" (never false "Live: Account-only") + Retry callout on Links
    window.history.replaceState(null, '', '/rozdelmudro/');
    const getFlagsSpy = vi.spyOn(repo, 'getFeatureFlags').mockResolvedValue(null);

    renderApp(repo, 'en');
    fireEvent.click(await screen.findByTestId('header-admin-btn'));
    expect(await screen.findByTestId('admin-console-view')).toBeInTheDocument();
    expect(screen.getByTestId('admin-console-live-status-badge')).toHaveTextContent(
      'Live: Not loaded',
    );
    getFlagsSpy.mockRestore();

    // Every registered flag MUST render a switch in AdminFeatureFlagsTab
    for (const name of FEATURE_FLAG_NAMES) {
      expect(screen.getByTestId(ADMIN_FLAG_PRESENTATION[name].switchTestId)).toBeInTheDocument();
    }

    // Cross-tab jump from Flags -> Links focuses the Links tab button
    fireEvent.click(screen.getByTestId('admin-flags-open-links-btn'));
    expect(screen.getByTestId('admin-share-links-panel')).toBeVisible();
    expect(document.activeElement).toBe(screen.getByTestId('admin-tab-links'));

    // Every allowUrlOverride flag MUST render its 3-way control in AdminShareLinksTab
    for (const name of FEATURE_FLAG_NAMES) {
      const def = FEATURE_FLAG_REGISTRY[name];
      if (def.allowUrlOverride) {
        expect(screen.getByTestId(`admin-links-flag-${name}-global`)).toHaveAttribute(
          'aria-checked',
          'true',
        );
        expect(screen.getByTestId(`admin-links-flag-${name}-on`)).toBeInTheDocument();
        expect(screen.getByTestId(`admin-links-flag-${name}-off`)).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId(`admin-links-flag-${name}-control`)).not.toBeInTheDocument();
      }
    }

    // Null-remoteConfig Retry callout stays mounted & busy during fetch, then restores focus to first Global radio on success (D2)
    expect(screen.getByTestId('admin-links-not-loaded-callout')).toBeInTheDocument();
    let resolveRetryFlags: (() => void) | null = null;
    const realGetFlags = repo.getFeatureFlags!.bind(repo);
    const delayedRetrySpy = vi.spyOn(repo, 'getFeatureFlags').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetryFlags = () => void realGetFlags().then(resolve);
        }),
    );
    const retryBtn = screen.getByTestId('admin-links-retry-flags-btn');
    retryBtn.focus();
    fireEvent.click(retryBtn);
    expect(screen.getByTestId('admin-links-retry-flags-btn')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(document.activeElement).toBe(screen.getByTestId('admin-links-retry-flags-btn'));
    await act(async () => {
      resolveRetryFlags?.();
    });
    delayedRetrySpy.mockRestore();
    await waitFor(() => {
      expect(screen.queryByTestId('admin-links-not-loaded-callout')).not.toBeInTheDocument();
      expect(screen.getByTestId('admin-console-live-status-badge')).toHaveTextContent(
        'Live: Guest mode',
      );
      expect(document.activeElement).toBe(
        screen.getByTestId(`admin-links-flag-${FEATURE_FLAG_NAMES[0]}-global`),
      );
    });

    // Switch to Invite -> empty state shows helpful prompt once (inside output box only), Copy disabled, testing hint hidden at 0 overrides (D1)
    fireEvent.click(screen.getByTestId('admin-links-kind-invite'));
    expect(screen.getAllByText('Paste an invite link first.')).toHaveLength(1);
    expect(screen.getByTestId('admin-links-copy-btn')).toBeDisabled();
    expect(screen.queryByTestId('admin-links-testing-hint')).not.toBeInTheDocument();

    // Real onPaste event: multi-line chat paste collapses newlines (I1), auto-seeds flags, preserves /financesplit/ + /e/exp_42, and hides empty hint (D1)
    const inviteInput = screen.getByTestId('admin-links-invite-input');
    const flaggedFinanceSplitUrl =
      'Join us!\nhttps://astaruch.github.io/financesplit/#/t/alpy-2026/e/exp_42?k=secToken99&flag_guest=off&flag_snow=on\nSee you there';
    fireEvent.paste(inviteInput, {
      clipboardData: { getData: () => flaggedFinanceSplitUrl },
    });
    expect(screen.queryByText('Paste an invite link first.')).not.toBeInTheDocument();
    // Typing a trailing space after multi-line paste MUST NOT glue "See" onto the invite secret (I1)
    fireEvent.change(inviteInput, {
      target: { value: `${(inviteInput as HTMLInputElement).value} ` },
    });
    expect(screen.getByTestId('admin-links-flag-guestMode-off')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-flag-christmasSnow-on')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-pasted-overrides-notice')).toHaveTextContent(
      'Taken from the pasted link: flag_guest=off, flag_snow=on',
    );
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      '/financesplit/#/t/alpy-2026/e/exp_42?k=secToken99&flag_guest=off&flag_snow=on',
    );
    expect(screen.getByTestId('admin-links-testing-hint')).toHaveTextContent(
      'Snow appears only after joining the trip.',
    );

    // D4: clicking an already-selected radio MUST NOT mark pasted flags as manual before pasting a plain link
    fireEvent.click(screen.getByTestId('admin-links-flag-guestMode-off'));

    // P2-2 + D4: pasting a PLAIN trip B link after auto-seeded link A MUST clear pasted flags (zero leakage!)
    fireEvent.paste(inviteInput, {
      clipboardData: {
        getData: () => 'https://astaruch.github.io/rozdelmudro/#/t/plain-trip?k=secPlain77',
      },
    });
    expect(screen.getByTestId('admin-links-flag-guestMode-global')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-flag-christmasSnow-global')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      /\/rozdelmudro\/#\/t\/plain-trip\?k=secPlain77$/,
    );

    // Manual selection sets source='manual'; pasting a different flagged link keeps manual choices & offers Replace
    fireEvent.click(screen.getByTestId('admin-links-flag-guestMode-off'));
    fireEvent.click(screen.getByTestId('admin-links-flag-christmasSnow-on'));
    fireEvent.paste(inviteInput, {
      clipboardData: {
        getData: () =>
          'https://astaruch.github.io/rozdelmudro/#/t/tatry-2026?k=secToken88&flag_snow=off',
      },
    });
    expect(screen.getByTestId('admin-links-flag-guestMode-off')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-flag-christmasSnow-on')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-load-pasted-btn')).toBeInTheDocument();

    // Clicking "Replace with link's flags" replaces overrides & restores focus to the overridden radio (P2-3)
    fireEvent.click(screen.getByTestId('admin-links-load-pasted-btn'));
    expect(screen.getByTestId('admin-links-flag-guestMode-global')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByTestId('admin-links-flag-christmasSnow-off')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(document.activeElement).toBe(screen.getByTestId('admin-links-flag-christmasSnow-off'));
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      '/rozdelmudro/#/t/tatry-2026?k=secToken88&flag_snow=off',
    );

    // P2-1 + D3: Reset clears pasteNotice and focuses first Global radio; typing a space does NOT re-load flags, while explicit re-paste reloads them!
    fireEvent.click(screen.getByTestId('admin-links-reset-overrides-btn'));
    expect(screen.queryByTestId('admin-links-pasted-overrides-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('admin-links-generated-url')).toHaveTextContent(
      /\/rozdelmudro\/#\/t\/tatry-2026\?k=secToken88$/,
    );
    expect(document.activeElement).toBe(
      screen.getByTestId(`admin-links-flag-${FEATURE_FLAG_NAMES[0]}-global`),
    );

    fireEvent.change(inviteInput, {
      target: { value: `${(inviteInput as HTMLInputElement).value} ` },
    });
    expect(screen.getByTestId('admin-links-flag-christmasSnow-global')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    fireEvent.paste(inviteInput, {
      clipboardData: {
        getData: () =>
          'https://astaruch.github.io/rozdelmudro/#/t/tatry-2026?k=secToken88&flag_snow=off',
      },
    });
    expect(screen.getByTestId('admin-links-flag-christmasSnow-off')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Clear removes pasted overrides and focuses the invite input
    fireEvent.click(screen.getByTestId('admin-links-clear-btn'));
    expect(screen.getByTestId('admin-links-flag-christmasSnow-global')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(document.activeElement).toBe(inviteInput);

    // D5 + B3: Empty clipboard error surfaces even when an invalid-link error is currently showing
    fireEvent.change(inviteInput, { target: { value: 'invalid-text' } });
    fireEvent.blur(inviteInput);
    expect(screen.getByTestId('admin-links-invalid-error')).toBeInTheDocument();

    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: vi.fn(async () => '   ') },
    });
    try {
      fireEvent.click(screen.getByTestId('admin-links-paste-btn'));
      expect(await screen.findByTestId('admin-links-clipboard-error')).toHaveTextContent(
        'Clipboard is empty.',
      );
      expect(screen.queryByTestId('admin-links-invalid-error')).not.toBeInTheDocument();
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });
});
