import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const TARGET_VIEWPORTS = [
  { name: 'Galaxy Z Fold Cover (344x882)', width: 344, height: 882 },
  { name: 'iPhone 15 Pro (393x852)', width: 393, height: 852 },
  { name: 'iPad Mini (744x1133)', width: 744, height: 1133 },
  { name: 'Galaxy Z Fold Unfolded (884x1104)', width: 884, height: 1104 },
  { name: 'FullHD Notebook (1920x1080)', width: 1920, height: 1080 },
  { name: '4K UHD Monitor (3840x2160)', width: 3840, height: 2160 },
];

async function assertNoOverflowAndTouchTargets(page: Page, label: string) {
  const layoutAudit = await page.evaluate(() => {
    const winW = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - winW;
    let maxRightOverflow = 0;
    for (const el of document.querySelectorAll('header, nav, main, section, form, button, input, select')) {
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
        undersizedControls.push(`${ctrl.tagName.toLowerCase()}(${Math.round(rect.width)}x${Math.round(rect.height)}):${(ctrl.textContent || '').trim().slice(0, 20)}`);
      }
    }
    return { docOverflow, maxRightOverflow, undersizedControls };
  });

  expect(layoutAudit.docOverflow, `scrollWidth overflow on ${label}`).toBeLessThanOrEqual(0);
  expect(layoutAudit.maxRightOverflow, `element right-edge overflow on ${label}`).toBeLessThanOrEqual(1);
  expect(layoutAudit.undersizedControls, `touch targets < 44x44px on ${label}`).toEqual([]);
}

async function assertWcagAA(page: Page, label: string) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test.describe('Phase 0 — Subpath CSP/Security, 6-Viewport Geometry, Touch Targets & WCAG 2.2 AA', () => {
  test('enforces strict production CSP (exact script-src self, base-uri none), strict-origin referrer, and PNG PWA icons', async ({
    page,
  }) => {
    await page.goto('./');

    const referrer = await page.locator('meta[name="referrer"]').getAttribute('content');
    expect(referrer).toBe('strict-origin');

    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toBeTruthy();
    expect(csp).toMatch(/(?:^|;\s*)script-src 'self'(?:;|$)/);
    expect(csp).toMatch(/(?:^|;\s*)base-uri 'none'(?:;|$)/);
    expect(csp).toMatch(/(?:^|;\s*)object-src 'none'(?:;|$)/);

    const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(appleIcon).toContain('apple-touch-icon.png');
  });

  test('passes zero overflow, >=44px touch targets, and WCAG 2.2 AA across Home, Settings & Trip views in Light & Dark modes', async ({
    page,
    browserName,
  }, testInfo) => {
    const viewportsToCheck =
      testInfo.project.name === 'tier-a-chromium'
        ? TARGET_VIEWPORTS
        : [
            {
              name: `${testInfo.project.name}-${browserName}`,
              width: page.viewportSize()?.width ?? 1280,
              height: page.viewportSize()?.height ?? 720,
            },
          ];

    await page.goto('./');

    // Open Create Trip form & verify >= 16px input font-size, <select> vertical padding >= 6px, + WCAG on Home + Form
    await page.getByTestId('toggle-create-trip').click();
    const tripInput = page.locator('#trip-name-input');
    const fontSizePx = await tripInput.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSizePx).toBeGreaterThanOrEqual(16);

    const selectPadding = await page.locator('#trip-currency-select').evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        paddingTop: parseFloat(s.paddingTop),
        paddingBottom: parseFloat(s.paddingBottom),
      };
    });
    expect(selectPadding.paddingTop).toBeGreaterThanOrEqual(6);
    expect(selectPadding.paddingBottom).toBeGreaterThanOrEqual(6);

    await assertWcagAA(page, 'Home + Create Trip Form (initial)');

    await tripInput.fill('Skitrip Test 2027');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Osoba A, Osoba B, Osoba C');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Skitrip Test 2027' })).toBeVisible();

    for (const vp of viewportsToCheck) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // Navigate to Výlet (Group) tab first, then open Účet (Account)
      if (vp.width >= 680) {
        await page.getByTestId('trip-tab-group').click();
        await expect(page.getByTestId('trip-group-view')).toBeVisible();
        await page.getByTestId('trip-header-account-btn').click();
      } else {
        await page.getByTestId('mobile-trip-tab-group').click();
        await expect(page.getByTestId('trip-group-view')).toBeVisible();
        await page.getByTestId('mobile-trip-header-account-btn').click();
      }
      await expect(page.getByTestId('account-settings-view')).toBeVisible();

      // Toggle Light theme via real Account UI (verifying Account screen WCAG & touch targets too)
      await page.getByTestId('theme-btn-light').click();
      await assertNoOverflowAndTouchTargets(page, `${vp.name} [Account Light]`);
      await assertWcagAA(page, `${vp.name} [Account Light]`);

      // Switch to Dark theme via real Account UI
      await page.getByTestId('theme-btn-dark').click();
      await assertNoOverflowAndTouchTargets(page, `${vp.name} [Account Dark]`);
      await assertWcagAA(page, `${vp.name} [Account Dark]`);

      // Navigate back from Account -> Výlet (Group) via context-aware Back button
      await page.getByTestId('account-back-btn').click();
      await expect(page.getByTestId('trip-group-view')).toBeVisible();
      await assertNoOverflowAndTouchTargets(page, `${vp.name} [Group Dark]`);
      await assertWcagAA(page, `${vp.name} [Group Dark]`);

      // Navigate back to Expenses tab in Dark mode & verify Trip view + breakpoint header
      if (vp.width >= 680) {
        await page.getByTestId('trip-tab-expenses').click();
      } else {
        await page.getByTestId('mobile-trip-tab-expenses').click();
      }
      await assertNoOverflowAndTouchTargets(page, `${vp.name} [Trip Dark]`);
      await assertWcagAA(page, `${vp.name} [Trip Dark]`);

      // Verify iPad Mini (744px) and larger get the inline header, while < 680px gets mobile segmented bar
      if (vp.width >= 680) {
        await expect(page.getByTestId('trip-tab-expenses')).toBeVisible();
      } else {
        await expect(page.getByTestId('mobile-trip-tab-expenses')).toBeVisible();
      }
    }
  });

  test('verifies Trip Admin promotion (Make Admin) and Account <-> Group back navigation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./');

    // 1. Admin creates trip with Adam + Martin
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Admin Promotion E2E');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Admin Promotion E2E' })).toBeVisible();

    // 2. Open Group tab, grab invite URL & current admin device UID
    await page.getByTestId('trip-tab-group').click();
    await expect(page.getByTestId('trip-group-view')).toBeVisible();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();
    const tripHash = new URL(inviteUrl).hash.split('?')[0] ?? '#/';
    const adminUid = await page.evaluate(() => window.localStorage.getItem('rm_device_uid') || '');
    expect(adminUid).toBeTruthy();

    // 3. Simulate Martin joining on the same origin with a distinct device UID
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_martin_friend');
    });
    await page.goto(inviteUrl);
    await expect(page.getByTestId('invite-join-view')).toBeVisible();
    const martinBtn = page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Martin' });
    await martinBtn.click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await expect(page.getByTestId('invite-join-view')).toHaveCount(0);

    // 4. Switch back to Admin UID, reload workspace, open Group tab, promote Martin to Admin
    await page.evaluate((uid) => {
      window.localStorage.setItem('rm_device_uid', uid);
    }, adminUid);
    await page.goto(`./${tripHash}`);
    await page.reload();
    await page.getByTestId('trip-tab-group').click();
    await expect(page.getByTestId('trip-group-view')).toBeVisible();

    const makeAdminBtn = page.locator('[data-testid^="make-admin-"]').first();
    await expect(makeAdminBtn).toBeVisible();
    await makeAdminBtn.click();
    await expect(page.getByTestId('trip-current-admins-list')).toContainText('Martin');

    // 5. Navigate Group -> Account -> Back to Group
    await page.getByTestId('trip-header-account-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await page.getByTestId('account-back-btn').click();
    await expect(page.getByTestId('trip-group-view')).toBeVisible();
  });

  test('opens read-only 10-member (A–J) Demo Trip with zero overflow, QR preview, and WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // Creator input is never prefilled for a fresh visitor
    await page.getByTestId('toggle-create-trip').click();
    await expect(page.locator('#trip-creator-input')).toHaveValue('');

    // Open read-only Demo Trip from Home card
    await page.getByTestId('open-demo-trip-card').click();
    await expect(page.getByTestId('demo-readonly-banner')).toBeVisible();
    await expect(page.getByTestId('mobile-fab-add-expense')).toHaveCount(0);
    await assertNoOverflowAndTouchTargets(page, 'Demo Trip Expenses (344x882 Light)');
    await assertWcagAA(page, 'Demo Trip Expenses (344x882 Light)');

    // Open Balances -> Pay QR preview (synthetic IBAN warning, no Mark as Paid button)
    await page.getByTestId('mobile-trip-tab-balances').click();
    const demoPayBtn = page.locator('[data-testid^="pay-transfer-mem_demo_a-"]').first();
    await expect(demoPayBtn).toBeVisible();
    await demoPayBtn.click();
    await expect(page.getByTestId('payment-modal')).toBeVisible();
    await expect(page.getByTestId('payment-demo-qr-warning')).toBeVisible();
    await expect(page.getByTestId('payment-modal-mark-paid')).toHaveCount(0);
    await assertNoOverflowAndTouchTargets(page, 'Demo PaymentModal QR (344x882 Light)');
    await assertWcagAA(page, 'Demo PaymentModal QR (344x882 Light)');
    await page.getByTestId('payment-modal-close').click();

    // Open Group tab -> verify 10 A–J members on 1920x1080 Desktop
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.getByTestId('trip-tab-group').click();
    await expect(page.getByTestId('demo-group-readonly-note')).toBeVisible();
    await expect(page.getByTestId('group-member-row-mem_demo_a')).toContainText('Adam');
    await expect(page.getByTestId('group-member-row-mem_demo_j')).toContainText('Jakub');
    await assertNoOverflowAndTouchTargets(page, 'Demo Group View (1920x1080 Light)');
    await assertWcagAA(page, 'Demo Group View (1920x1080 Light)');

    // Exit Demo Trip via "+ Create your own trip" CTA
    await page.getByTestId('demo-create-own-trip-btn').click();
    await expect(page.locator('#trip-name-input')).toBeVisible();
  });

  test('displays WCAG-compliant offline banner with last-sync timestamp when browser goes offline', async ({
    page,
    context,
  }) => {
    await page.goto('./');
    const visibleStatus = page.getByTestId('status-bar-visible-label');
    const liveStatus = page.getByTestId('status-bar-live-region');
    await expect(visibleStatus).toContainText(/Synchronizované|Synced|Synchronizováno/);
    await expect(liveStatus).toHaveText('');

    await context.setOffline(true);
    await expect(visibleStatus).toContainText(/offline/i);
    await expect(visibleStatus).toContainText(/automaticky|automatically/);
    await expect(liveStatus).toContainText(/offline/i);
    await assertWcagAA(page, 'Offline Banner');

    await context.setOffline(false);
    await expect(visibleStatus).toContainText(/Synchronizované|Synced|Synchronizováno/);
    await expect(liveStatus).toHaveText('');
  });

  test('enforces 4-stage Invite-Only + Verified Email + Platform Admin Approval workflow with zero overflow and WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // Configure local approval gate simulation with uid_e2e_platform_admin as Platform Admin
    await page.evaluate(() => {
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_platform_admin'] }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_platform_admin');
    });
    await page.reload();

    // 1. Platform Admin creates seed trip immediately & copies invite URL
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Tatry Seed');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Tatry Seed' })).toBeVisible();

    await page.getByTestId('mobile-trip-tab-group').click();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();

    // 2. Switch to zero-trip stranger on 344x882 -> default Guest-enabled W1, ?flag_guest=off -> Account-only W1, then ?flag_guest=on -> W1b Guest Home
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_martin_member');
      window.sessionStorage.clear();
    });
    await page.goto('./');
    await page.reload();

    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
    await expect(page.getByTestId('landing-invite-only-note')).toBeVisible();
    await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    await expect(page.getByTestId('open-demo-trip-card')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Welcome Landing W1 Default ON (344x882 Light)');
    await assertWcagAA(page, 'Welcome Landing W1 Default ON (344x882 Light)');

    await page.goto('./#/?flag_guest=off');
    await expect(page.getByTestId('continue-as-guest-btn')).toHaveCount(0);

    await page.goto('./#/?flag_guest=on');
    await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    await page.getByTestId('continue-as-guest-btn').click();
    await expect(page.getByTestId('guest-home-view')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Guest Home W1b (344x882 Light)');
    await assertWcagAA(page, 'Guest Home W1b (344x882 Light)');

    // 3. Join "Tatry Seed" via invite link with &flag_guest=on (Step 1 S1-B -> Guest -> Step 2 C1/M2) -> navigate Home -> Stage 2a (Link Email)
    await page.goto(`${inviteUrl}&flag_guest=on`);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 1 S1-B (344x882 Light)');
    await assertWcagAA(page, 'Invite Step 1 S1-B (344x882 Light)');
    await page.getByTestId('invite-continue-as-guest-btn').click();
    await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 2 C1/M2 (344x882 Light)');
    await assertWcagAA(page, 'Invite Step 2 C1/M2 (344x882 Light)');
    await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Martin' }).click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await expect(page.getByTestId('invite-join-view')).toHaveCount(0);

    await page.goto('./');
    await page.getByTestId('toggle-create-trip').click();
    await expect(page.getByTestId('create-trip-stage-link-email')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Stage 2a Link Email (344x882 Light)');
    await assertWcagAA(page, 'Stage 2a Link Email (344x882 Light)');

    // 4. Link email in Account -> verify unverified Account box + inline Continue CTA -> Stage 2b (Verify Email)
    await page.getByTestId('stage-link-email-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await page.locator('#account-email-input').fill('martin@example.com');
    await page.locator('#account-password-input').fill('velmi-bezpecne-heslo-14');
    await page.locator('#account-password-input').press('Enter');
    await expect(page.getByTestId('account-email-unverified-box')).toBeVisible();
    await expect(page.getByTestId('account-continue-to-trip-request-btn')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Account Unverified Box (344x882 Light)');
    await assertWcagAA(page, 'Account Unverified Box (344x882 Light)');

    await page.getByTestId('account-continue-to-trip-request-btn').click();
    await expect(page.getByTestId('create-trip-stage-verify-email')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Stage 2b Verify Email (344x882 Light)');
    await assertWcagAA(page, 'Stage 2b Verify Email (344x882 Light)');

    // 5. Simulate inbox verification click -> Check verification -> Stage 3 Request Form
    await page.evaluate(async () => {
      const win = window as unknown as {
        __RM_LOCAL_SYNC_BRIDGE__?: { simulateEmailVerificationClick?: () => Promise<void> };
      };
      await win.__RM_LOCAL_SYNC_BRIDGE__?.simulateEmailVerificationClick?.();
    });
    await page.getByTestId('stage-check-email-verified-btn').click();
    await expect(page.getByTestId('request-trip-admin-note')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Stage 3 Request Form (344x882 Light)');
    await assertWcagAA(page, 'Stage 3 Request Form (344x882 Light)');

    await page.locator('#trip-name-input').fill('Chata Orava E2E');
    await page.locator('#trip-creator-input').fill('Martin');
    await page.locator('#trip-members-input').fill('Eva, Filip');
    await page.getByTestId('submit-create-trip').click();

    await expect(page.getByTestId('trip-request-submitted-notice')).toBeVisible();
    await expect(page.getByTestId('my-pending-trip-requests')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Home Pending Requests (344x882 Light)');
    await assertWcagAA(page, 'Home Pending Requests (344x882 Light)');

    // 6. Switch to Platform Admin -> Top-Bar Shield Admin + Bell badges across 344..1024px (SK) + Admin Console in Dark mode!
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_platform_admin');
    });
    await page.reload();

    const headerInboxBtn = page.getByTestId('header-inbox-btn');
    const headerAdminBtn = page.getByTestId('header-admin-btn');
    await expect(headerInboxBtn).toBeVisible();
    await expect(headerAdminBtn).toBeVisible();
    await expect(page.getByTestId('header-admin-btn-pending-badge')).toHaveText('!');
    await expect(page.getByTestId('header-inbox-btn-badge')).toHaveText('1');

    // Verify Top-Bar [Admin] + [Bell] + [Profile] header across 344px, 393px, 744px, and 1024px in SK
    for (const vp of [
      { width: 344, height: 882, label: '344x882' },
      { width: 393, height: 852, label: '393x852' },
      { width: 744, height: 1133, label: '744x1133' },
      { width: 1024, height: 768, label: '1024x768' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await assertNoOverflowAndTouchTargets(page, `Admin Home Header SK (${vp.label} Light)`);
    }
    await page.setViewportSize({ width: 344, height: 882 });
    await assertWcagAA(page, 'Admin Home Header Badge (344x882 Light)');

    await headerInboxBtn.click();
    await expect(page.getByTestId('inbox-pinned-admin-section')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Notification Inbox Modal with Pinned Admin Queue (344x882 Light)');
    await assertWcagAA(page, 'Notification Inbox Modal with Pinned Admin Queue (344x882 Light)');
    await page.getByTestId('inbox-open-admin-queue-btn').click();
    await expect(page.getByTestId('admin-console-view')).toBeVisible();
    await expect(page.getByTestId('platform-admin-requests-card')).toBeVisible();
    await expect(page.getByTestId('platform-admin-requests-card')).toContainText(
      'martin@example.com',
    );

    // D6: Appearance lives strictly in pure personal Profile -> switch via Profile pill, enable Dark mode, return to Admin Console
    await page.getByTestId('account-switch-to-profile-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await expect(page.getByTestId('platform-admin-requests-card')).toHaveCount(0);
    await page.getByTestId('theme-btn-dark').click();
    await page.getByTestId('header-admin-btn').click();
    await expect(page.getByTestId('admin-console-view')).toBeVisible();
    await expect(page.getByTestId('platform-admin-requests-card')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Platform Admin Panel (344x882 Dark)');
    await assertWcagAA(page, 'Platform Admin Panel (344x882 Dark)');

    // Open 2-step reject confirm box -> check 344px overflow & WCAG AA -> cancel -> approve!
    await page.locator('[data-testid^="admin-reject-request-"]').first().click();
    await expect(page.locator('[data-testid^="admin-confirm-reject-box-"]').first()).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Platform Admin Reject Confirm (344x882 Dark)');
    await assertWcagAA(page, 'Platform Admin Reject Confirm (344x882 Dark)');
    await page.locator('[data-testid^="admin-cancel-reject-btn-"]').first().click();

    await page.locator('[data-testid^="admin-approve-request-"]').first().click();
    await expect(page.getByTestId('admin-review-notice')).toBeVisible();

    // 7. Switch back to approved requester -> open approved trip -> Empty Invite Callout -> 1-tap generate invite link!
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_martin_member');
    });
    await page.goto('./');
    await page.reload();

    await page.getByRole('button', { name: /Chata Orava E2E/ }).click();
    await expect(page.getByTestId('empty-trip-invite-callout')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Empty Approved Trip Invite Callout (344x882 Dark)');
    await assertWcagAA(page, 'Empty Approved Trip Invite Callout (344x882 Dark)');

    await page.getByTestId('empty-state-invite-friends-btn').click();
    const genBtn = page.getByTestId('generate-initial-invite-link');
    await expect(genBtn).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Approved Trip Generate Invite (344x882 Dark)');
    await assertWcagAA(page, 'Approved Trip Generate Invite (344x882 Dark)');

    await genBtn.click();
    // Wait for element mount before expect() polling to avoid Playwright 1.65.1 / Firefox 159 Juggler SIGSEGV
    await page.getByTestId('settings-invite-url').waitFor({ state: 'visible' });
    await expect(page.getByTestId('settings-invite-url')).toHaveValue(/#\/t\/.+\?k=/);
  });
});
