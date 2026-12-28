import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function assertNoOverflowAndTouchTargets(page: Page, label: string) {
  const layoutAudit = await page.evaluate(() => {
    const winW = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - winW;
    let maxRightOverflow = 0;
    for (const el of document.querySelectorAll(
      'header, nav, main, section, form, table, button, input, select, [role="dialog"]',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.right - winW > maxRightOverflow) {
        maxRightOverflow = Math.ceil(rect.right - winW);
      }
    }

    const undersizedControls: string[] = [];
    for (const ctrl of document.querySelectorAll('button, input, select, a[href]')) {
      const style = window.getComputedStyle(ctrl);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = ctrl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        undersizedControls.push(
          `${ctrl.tagName.toLowerCase()}(${Math.round(rect.width)}x${Math.round(rect.height)}):${(ctrl.textContent || '').trim().slice(0, 24)}`,
        );
      }
    }
    return { docOverflow, maxRightOverflow, undersizedControls };
  });

  expect(layoutAudit.docOverflow, `scrollWidth overflow on ${label}`).toBeLessThanOrEqual(0);
  expect(
    layoutAudit.maxRightOverflow,
    `element right-edge overflow on ${label}`,
  ).toBeLessThanOrEqual(1);
  expect(layoutAudit.undersizedControls, `touch targets < 44x44px on ${label}`).toEqual([]);
}

async function assertWcagAA(page: Page, label: string) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test.describe('Phase 5 — Push Notification Settings, PWA Install Banner & Zero-CDN Service Worker', () => {
  test('verifies push-settings-card toggles, lock-screen preview, beforeinstallprompt & iOS guide across 344px & 1920px Light/Dark WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        if (!window.localStorage.getItem('rm_locale')) {
          window.localStorage.setItem('rm_locale', 'sk');
        }
        Object.defineProperty(window, 'Notification', {
          configurable: true,
          writable: true,
          value: {
            permission: 'granted',
            requestPermission: async () => 'granted',
          },
        });
      } catch {
        // Ignore storage or Notification stub errors in restricted browsers
      }
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // 1. Create a trip on 344x882 Fold Cover so pref-mute-trip-switch is rendered
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Jasná Phase 5');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Michal');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Jasná Phase 5' })).toBeVisible();

    // 2. Dispatch synthetic beforeinstallprompt -> verify PwaInstallBanner at 344x882 Light
    await page.evaluate(() => {
      const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt?: () => Promise<void>;
        userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      };
      (window as unknown as { __rmInstallPromptCalled?: boolean }).__rmInstallPromptCalled = false;
      ev.prompt = async () => {
        (window as unknown as { __rmInstallPromptCalled?: boolean }).__rmInstallPromptCalled = true;
      };
      ev.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(ev);
    });

    await expect(page.getByTestId('pwa-install-banner')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'PwaInstallBanner beforeinstallprompt (344x882 Light)');
    await assertWcagAA(page, 'PwaInstallBanner beforeinstallprompt (344x882 Light)');

    await page.getByTestId('pwa-install-btn').click();
    await expect(page.getByTestId('pwa-install-banner')).toHaveCount(0);
    const promptCalled = await page.evaluate(
      () => (window as unknown as { __rmInstallPromptCalled?: boolean }).__rmInstallPromptCalled,
    );
    expect(promptCalled).toBe(true);

    // 3. Navigate to Výlet (Group) -> toggle per-trip mute switch, then open Účet (Account) -> verify push-settings-card at 344x882 Light
    await page.getByTestId('mobile-trip-tab-group').click();
    const muteSwitch = page.getByTestId('pref-mute-trip-switch');
    await expect(muteSwitch).toHaveAttribute('aria-checked', 'false');
    await muteSwitch.click();
    await expect(muteSwitch).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('mobile-trip-header-account-btn').click();
    const pushCard = page.getByTestId('push-settings-card');
    await expect(pushCard).toBeVisible();

    // Enable & verify push toggle (notice remains visible outside progressive disclosure)
    await page.getByTestId('toggle-push-btn').click();
    await expect(page.getByTestId('push-settings-notice')).toBeVisible();

    // Expand progressive-disclosure lock-screen preview & category switches
    await expect(page.getByTestId('lockscreen-push-preview')).toBeHidden();
    await page.getByTestId('push-advanced-summary').click();

    // Verify lock-screen preview defaults to detailed ('Skipass' + '240,00') then switches to private
    const preview = page.getByTestId('lockscreen-push-preview');
    await expect(preview).toContainText('Skipass');
    await expect(preview).toContainText('240,00');

    const hideSwitch = page.getByTestId('pref-hide-lockscreen-switch');
    await expect(hideSwitch).toHaveAttribute('aria-checked', 'false');
    await hideSwitch.click();
    await expect(hideSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(preview).not.toContainText('Skipass');
    await expect(preview).not.toContainText('240,00');

    // Toggle global category switches
    for (const [testId, initial] of [
      ['pref-added-switch', 'true'],
      ['pref-edited-switch', 'true'],
      ['pref-settled-switch', 'true'],
      ['pref-all-activity-switch', 'false'],
    ] as const) {
      const sw = page.getByTestId(testId);
      await expect(sw).toHaveAttribute('aria-checked', initial);
      await sw.click();
      await expect(sw).toHaveAttribute('aria-checked', initial === 'true' ? 'false' : 'true');
    }

    await assertNoOverflowAndTouchTargets(page, 'Push Settings Card (344x882 Light)');
    await assertWcagAA(page, 'Push Settings Card (344x882 Light)');

    // 4. Desktop 1920x1080 Light
    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'Push Settings Card (1920x1080 Light)');
    await assertWcagAA(page, 'Push Settings Card (1920x1080 Light)');

    // 5. Switch to Dark Theme -> audit 1920x1080 Dark & 344x882 Dark
    await page.getByTestId('theme-btn-dark').click();
    await assertNoOverflowAndTouchTargets(page, 'Push Settings Card (1920x1080 Dark)');
    await assertWcagAA(page, 'Push Settings Card (1920x1080 Dark)');

    await page.setViewportSize({ width: 344, height: 882 });
    await assertNoOverflowAndTouchTargets(page, 'Push Settings Card (344x882 Dark)');
    await assertWcagAA(page, 'Push Settings Card (344x882 Dark)');
  });

  test('verifies iOS Home Screen Install Guide via __RM_FORCE_IOS_INSTALL_GUIDE__ in Light/Dark at 344px & 1920px', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('rm_locale', 'sk');
        window.localStorage.removeItem('rm_pwa_install_dismissed');
        (window as unknown as { __RM_FORCE_IOS_INSTALL_GUIDE__?: boolean }).__RM_FORCE_IOS_INSTALL_GUIDE__ =
          true;
      } catch {
        // Ignore storage errors
      }
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    const iosGuide = page.getByTestId('pwa-ios-guide');
    await expect(iosGuide).toBeVisible();
    await expect(iosGuide).toContainText('Share');
    await expect(iosGuide).toContainText('Add to Home Screen');

    await assertNoOverflowAndTouchTargets(page, 'iOS Install Guide (344x882 Light)');
    await assertWcagAA(page, 'iOS Install Guide (344x882 Light)');

    // Verify Paste Invite Link form on Trips screen (344x882 Light)
    await page.getByTestId('toggle-paste-invite').click();
    await expect(page.getByTestId('paste-invite-form')).toBeVisible();
    await expect(page.getByTestId('paste-invite-clipboard-btn')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Paste Invite Form (344x882 Light)');
    await assertWcagAA(page, 'Paste Invite Form (344x882 Light)');
    await page.getByTestId('toggle-paste-invite').click();

    // Open Account (Účet) -> verify iOS Push standalone callout, Fair-Use summary, and illustrated PwaInstallGuideModal
    await page.getByTestId('header-account-btn').click();
    await expect(page.getByTestId('ios-push-standalone-callout')).toBeVisible();
    await expect(page.getByTestId('account-fair-use-disclosure')).toBeVisible();
    await page.getByTestId('account-fair-use-disclosure').locator('summary').click();
    await assertNoOverflowAndTouchTargets(page, 'Account iOS Callout & Fair-Use (344x882 Light)');
    await assertWcagAA(page, 'Account iOS Callout & Fair-Use (344x882 Light)');

    // On non-standalone iOS Safari, Push CTA is demoted to warning Callout and the single surviving visual guide CTA lives in the separate App Install card
    await expect(page.getByTestId('toggle-push-btn')).toHaveCount(0);
    await page.getByTestId('account-open-pwa-guide-btn').click();
    const modal = page.getByTestId('pwa-install-guide-modal');
    await expect(modal).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'PwaInstallGuideModal iOS tab (344x882 Light)');
    await assertWcagAA(page, 'PwaInstallGuideModal iOS tab (344x882 Light)');

    await page.getByTestId('pwa-guide-tab-android').click();
    await expect(page.getByTestId('pwa-guide-panel-android')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'PwaInstallGuideModal Android tab (344x882 Light)');
    await assertWcagAA(page, 'PwaInstallGuideModal Android tab (344x882 Light)');

    await page.getByTestId('pwa-guide-close-btn').click();
    await expect(modal).toHaveCount(0);

    // Top iOS banner is suppressed on Profile/Account route to prevent duplicating Account's install helper
    await expect(iosGuide).toHaveCount(0);

    // Switch to Dark theme in Profile (Profil), return to Home, and verify iOS guide + modal on 1920x1080 Dark
    await page.getByTestId('theme-btn-dark').click();
    await page.getByTestId('account-back-btn').click();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(iosGuide).toBeVisible();
    await page.getByTestId('pwa-open-guide-btn').click();
    await expect(modal).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'PwaInstallGuideModal iOS tab (1920x1080 Dark)');
    await assertWcagAA(page, 'PwaInstallGuideModal iOS tab (1920x1080 Dark)');
    await page.getByTestId('pwa-guide-close-btn').click();
    await expect(modal).toHaveCount(0);

    await assertNoOverflowAndTouchTargets(page, 'iOS Install Guide (1920x1080 Dark)');
    await assertWcagAA(page, 'iOS Install Guide (1920x1080 Dark)');

    // Dismiss hides the iOS guide while keeping Account helper accessible
    await page.getByTestId('pwa-dismiss-btn').click();
    await expect(iosGuide).toHaveCount(0);
    await page.getByTestId('header-account-btn').click();
    await expect(page.getByTestId('account-pwa-install-helper')).toBeVisible();
  });

  test('verifies NotificationInboxModal, manual-sync-btn, 4B Apple-Wallet payment summary, split auth tabs & 2-step wipe across 344px & 1920px Light/Dark WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem(
          'rm_local_approval_gate_v1',
          JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_wallet_owner'] }),
        );
        window.localStorage.setItem('rm_device_uid', 'uid_e2e_wallet_owner');
      } catch {
        // Ignore storage errors
      }
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // Create a trip and add an expense so we have a real ledger item for the inbox pointer
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Tatry Inbox & Wallet');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-description-input').fill('Chata pod Rysmi');
    await page.getByTestId('expense-amount-input').fill('48.00');
    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    // Verify manual-sync-btn touch target & Zero-CLS status bar at 344x882
    await expect(page.getByTestId('manual-sync-btn')).toBeVisible();
    await page.getByTestId('manual-sync-btn').click();
    await assertNoOverflowAndTouchTargets(page, 'Manual Sync Status Bar (344x882 Light)');
    await assertWcagAA(page, 'Manual Sync Status Bar (344x882 Light)');

    // Push an unread pointer via test bridge -> open NotificationInboxModal -> audit 344x882 Light & Dark WCAG 2.2 AA
    await page.evaluate(async () => {
      const hash = window.location.hash;
      const match = /^#\/t\/([^/?]+)/.exec(hash);
      const tripId = match?.[1] ?? 'trip_unknown';
      const bridge = (
        window as unknown as {
          __RM_LOCAL_SYNC_BRIDGE__?: {
            pushInboxPointerForTest?: (p: Record<string, unknown>) => Promise<void>;
          };
        }
      ).__RM_LOCAL_SYNC_BRIDGE__;
      await bridge?.pushInboxPointerForTest?.({
        kind: 'trip_approved',
        tripId,
        deepLink: `#/t/${tripId}`,
        scope: 'push',
      });
    });

    await expect(page.getByTestId('mobile-trip-header-inbox-btn-badge')).toHaveText('1');
    await page.getByTestId('mobile-trip-header-inbox-btn').click();
    await expect(page.getByTestId('notification-inbox-modal')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'NotificationInboxModal (344x882 Light)');
    await assertWcagAA(page, 'NotificationInboxModal (344x882 Light)');

    await page.getByTestId('inbox-mark-all-read-btn').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('notification-inbox-modal')).toHaveCount(0);

    // Open Profile -> verify 4B Apple-Wallet summary, split Sign-In/Create-Account tabs, and 2-step Wipe confirm box
    await page.getByTestId('mobile-trip-header-account-btn').click();
    await expect(page.getByTestId('profile-hero-card')).toBeVisible();

    await page.getByTestId('open-signin-form-btn').click();
    await expect(page.getByTestId('auth-tab-signin')).toBeVisible();
    await page.getByTestId('auth-tab-create').click();
    await expect(page.getByTestId('auth-password-length-cue')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Split Auth Tabs (344x882 Light)');
    await assertWcagAA(page, 'Split Auth Tabs (344x882 Light)');

    // Anonymous cloud guest sees Account-required wallet gate; signing up unlocks Global Wallet setup
    await expect(page.getByTestId('wallet-account-required-callout')).toBeVisible();
    await page.getByTestId('account-email-input').fill('wallet-e2e@example.com');
    await page.getByTestId('account-password-input').fill('bezpecne-heslo-14!');
    await page.getByTestId('auth-email-submit-btn').click();
    await expect(page.getByTestId('wallet-setup-payments-btn')).toBeVisible();

    await page.getByTestId('wallet-setup-payments-btn').click();
    await page.locator('#global-payment-iban-input').fill('SK31 1200 0000 1987 4263 7541');
    await page.getByTestId('global-payment-holder-input').fill('Adam Wallet');
    await page.getByTestId('save-global-payments-btn').click();
    await expect(page.getByTestId('wallet-payment-summary')).toBeVisible();
    await expect(page.getByTestId('copy-saved-iban-btn')).toBeVisible();

    await expect(page.getByTestId('wipe-device-cache')).toHaveCount(0);
    await page.getByTestId('profile-logout-btn').click();
    await expect(page.getByTestId('profile-logout-confirm-box')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Wallet Summary & 2-Step Log Out (344x882 Light)');
    await assertWcagAA(page, 'Wallet Summary & 2-Step Log Out (344x882 Light)');

    // Audit Dark mode across 344x882 and 1920x1080
    await page.getByTestId('theme-btn-dark').click();
    await assertNoOverflowAndTouchTargets(page, 'Wallet Summary & 2-Step Log Out (344x882 Dark)');
    await assertWcagAA(page, 'Wallet Summary & 2-Step Log Out (344x882 Dark)');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'Wallet Summary & 2-Step Log Out (1920x1080 Dark)');
    await assertWcagAA(page, 'Wallet Summary & 2-Step Log Out (1920x1080 Dark)');

    // Confirm Log out preserves dark theme & language on this device
    await page.getByTestId('confirm-profile-logout-btn').click();
    await expect(page.getByTestId('profile-logout-confirm-box')).toHaveCount(0);
    const savedTheme = await page.evaluate(() => window.localStorage.getItem('rm_theme'));
    expect(savedTheme).toBe('dark');
  });

  test('verifies bundled dist/sw.js contains zero external http:// or https:// importScripts', async () => {
    const swPath = resolve(process.cwd(), 'dist/sw.js');
    expect(existsSync(swPath), 'dist/sw.js must exist after production build').toBe(true);
    const swSource = readFileSync(swPath, 'utf8');
    expect(swSource).not.toMatch(/importScripts\s*\([^)]*https?:\/\//i);
    expect(swSource).not.toContain('cdn.jsdelivr.net');
    expect(swSource).not.toContain('storage.googleapis.com/workbox-cdn');
  });
});
