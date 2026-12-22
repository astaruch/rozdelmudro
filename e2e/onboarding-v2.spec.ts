import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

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
        undersizedControls.push(
          `${ctrl.tagName.toLowerCase()}(${Math.round(rect.width)}x${Math.round(rect.height)}):${(ctrl.textContent || '').trim().slice(0, 20)}`,
        );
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
  expect(axe.violations, `WCAG AA violations on ${label}`).toEqual([]);
}

test.describe('Onboarding v2 Classical Flow — W1 / W1b / W2 / 2-Step Invite (344px–4K, A11y & Daltonism)', () => {
  test('verifies W1 Welcome Landing, tunneled header Lang/Theme, Demo non-bait exit, W1b Guest Home, and W2 Signed-In Empty (onboarding v2 4K)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('rm_locale', 'sk');
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_onb_admin'] }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_onb_visitor');
    });

    await page.goto('./');

    // 0. Default ON (3-level Guest Mode): W1 exposes Continue as guest + (i) alongside Account form
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
    await expect(page.getByTestId('tunneled-landing-header')).toBeVisible();
    await expect(page.getByTestId('header-account-btn')).toHaveCount(0);
    await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    await expect(page.getByTestId('guest-info-toggle-btn')).toBeVisible();
    await expect(page.getByTestId('open-demo-trip-card')).toBeVisible();
    await expect(page.getByTestId('onboarding-recaptcha-notice')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W1 Default ON (Light)');
    await assertWcagAA(page, 'Onboarding v2 W1 Default ON (Light)');

    // 0b. Shareable Account-only override (?flag_guest=off): strips param, hides Guest CTA & (i) toggle
    await page.goto('./#/?flag_guest=off');
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
    expect(page.url()).not.toContain('flag_guest');
    await expect(page.getByTestId('continue-as-guest-btn')).toHaveCount(0);
    await expect(page.getByTestId('guest-info-toggle-btn')).toHaveCount(0);
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W1 Account-Only OFF (Light)');
    await assertWcagAA(page, 'Onboarding v2 W1 Account-Only OFF (Light)');

    // 1. Shareable variant override (?flag_guest=on): strips param from URL, reveals Continue as guest + (i)
    await page.goto('./#/?flag_guest=on');
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
    expect(page.url()).not.toContain('flag_guest');
    await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W1 Guest ON (Light)');
    await assertWcagAA(page, 'Onboarding v2 W1 Guest ON (Light)');

    // Toggle (i) guest info callout and switch language SK -> EN + theme Light -> Dark directly from tunneled header
    await page.getByTestId('guest-info-toggle-btn').click();
    await expect(page.getByTestId('guest-info-callout')).toBeVisible();
    await page.getByTestId('tunneled-lang-select').selectOption('en');
    await expect(page.getByTestId('continue-as-guest-btn')).toHaveText('Continue as guest');
    await page.getByTestId('tunneled-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W1 (EN Dark)');
    await assertWcagAA(page, 'Onboarding v2 W1 (EN Dark)');
    await page.getByTestId('tunneled-theme-toggle').click();
    await page.getByTestId('tunneled-lang-select').selectOption('sk');

    // 2. Demo Trip Card 2 -> non-bait Demo exit for 0-trip non-admins returns cleanly to W1
    await page.getByTestId('open-demo-trip-card').click();
    await expect(page.getByTestId('demo-readonly-banner')).toBeVisible();
    await expect(page.getByTestId('demo-exit-to-welcome-btn')).toBeVisible();
    await expect(page.getByTestId('demo-create-own-trip-btn')).toHaveCount(0);
    await page.getByTestId('demo-exit-to-welcome-btn').click();
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();

    // 3. Continue as guest -> W1b Guest Home (with Profil pill) -> Back to Login returns to W1
    await page.getByTestId('continue-as-guest-btn').click();
    await expect(page.getByTestId('guest-home-view')).toBeVisible();
    await expect(page.getByTestId('header-account-btn')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W1b Guest Home');
    await assertWcagAA(page, 'Onboarding v2 W1b Guest Home');
    await page.getByTestId('guest-home-back-to-login-btn').click();
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();

    // 4. Sign up on W1 with 0 trips -> W2 Signed-In Empty (non-tunneled header, Account badge, unverified callout, Paste CTA)
    await page.getByTestId('auth-tab-create').click();
    await page.getByTestId('account-email-input').fill('visitor@example.com');
    await page.getByTestId('account-password-input').fill('bezpecne-heslo-14!');
    await page.getByTestId('auth-email-submit-btn').click();

    await expect(page.getByTestId('signed-empty-view')).toBeVisible();
    await expect(page.getByTestId('header-account-btn')).toBeVisible();
    await expect(page.getByTestId('signed-empty-account-badge')).toContainText('visitor@example.com');
    await expect(page.getByTestId('w2-unverified-email-callout')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Onboarding v2 W2 Signed-In Empty');
    await assertWcagAA(page, 'Onboarding v2 W2 Signed-In Empty');
  });

  test('verifies standalone W1 paste-first promotion and 2-Step Invite with iOS 3-step guide, chat webview isolation, hardened C1 radio, and D2-A M2 Show all + PIN unlock', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });

    // Seed a trip with 8 members (6 claimed incl. 1 PIN-locked Adam -> >5 taken for D2-A Show all, plus 2 available)
    await page.addInitScript(() => {
      window.localStorage.setItem('rm_locale', 'sk');
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_inv_admin'] }),
      );
      if (!window.localStorage.getItem('rm_device_uid')) {
        window.localStorage.setItem('rm_device_uid', 'uid_e2e_inv_admin');
      }
    });

    await page.goto('./');
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Taliansko E2E');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Petra, Eva, Marek, Lucia, Jana, Filip, Peter');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Taliansko E2E' })).toBeVisible();

    // Lock Adam with PIN 1234 in Trip -> My Settings
    await page.getByTestId('mobile-trip-tab-group').click();
    await page.getByTestId('trip-pin-disclosure').locator('summary').click();
    await page.getByTestId('member-pin-input').fill('1234');
    await page.getByTestId('enable-pin-btn').click();
    await expect(page.getByTestId('disable-pin-btn')).toBeVisible();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();

    // Mark 5 additional members as claimed in local IndexedDB so M2 has 6 taken (>5) and 2 available
    const seededTakenCount = await page.evaluate(async () => {
      const claimTargets = new Set(['Petra', 'Eva', 'Marek', 'Lucia', 'Jana']);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = window.indexedDB.open('rozdelmudro_local_store');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise<number>((resolve, reject) => {
          const tx = db.transaction('members', 'readwrite');
          const store = tx.objectStore('members');
          const getAllReq = store.getAll();
          let updated = 0;
          getAllReq.onsuccess = () => {
            const rows = getAllReq.result as Array<{
              key: string;
              tripId: string;
              data: {
                nickname: string;
                claimedByUids: string[];
                protectionMode?: string;
                accountOwnerUid?: string | null;
              };
            }>;
            for (const row of rows) {
              if (claimTargets.has(row.data.nickname) && row.data.claimedByUids.length === 0) {
                const takenUid = `uid_e2e_taken_${updated + 1}`;
                row.data.claimedByUids = [takenUid];
                row.data.protectionMode = 'account';
                row.data.accountOwnerUid = takenUid;
                store.put(row);
                updated += 1;
              }
            }
          };
          tx.oncomplete = () => resolve(updated);
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });
    expect(seededTakenCount).toBe(5);

    // 1. Standalone W1 with 0 trips promotes expanded PasteInvitePanel to top
    const standaloneCtx = await page.context().browser()!.newContext({
      viewport: { width: 344, height: 882 },
    });
    const standalonePage = await standaloneCtx.newPage();
    await standalonePage.addInitScript(() => {
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_inv_admin'] }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_standalone_stranger');
      Object.defineProperty(window.navigator, 'standalone', {
        configurable: true,
        value: true,
      });
    });
    await standalonePage.goto('./');
    await expect(standalonePage.getByTestId('standalone-paste-invite-card')).toBeVisible();
    await expect(standalonePage.getByTestId('paste-invite-input')).toBeVisible();
    await assertNoOverflowAndTouchTargets(standalonePage, 'Standalone W1 Paste-First (344x882)');
    await assertWcagAA(standalonePage, 'Standalone W1 Paste-First (344x882)');
    await standaloneCtx.close();

    // 2a. Default OFF Invite Step 1 in chat webview -> clean Account-only card (D7: zero Guest CTA, zero webview callout)
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_inv_stranger');
      window.sessionStorage.clear();
      const w = window as unknown as {
        __RM_FORCE_IOS_INSTALL_GUIDE__?: boolean;
        __RM_FORCE_IN_APP_WEBVIEW__?: boolean;
      };
      w.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
      w.__RM_FORCE_IN_APP_WEBVIEW__ = true;
    });
    // 2a. Explicit Account-only override (&flag_guest=off): hides guest controls, webview box, and iOS wall
    await page.goto(`${inviteUrl}&flag_guest=off`);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    await expect(page.getByTestId('tunneled-invite-header')).toBeVisible();
    await expect(page.getByTestId('invite-header-account-btn')).toHaveCount(0);
    await expect(page.getByTestId('invite-continue-as-guest-btn')).toHaveCount(0);
    await expect(page.getByTestId('invite-webview-guest-callout')).toHaveCount(0);
    await expect(page.getByTestId('pwa-ios-guide')).toHaveCount(0);
    expect(page.url()).not.toContain('?k=');
    expect(page.url()).not.toContain('flag_guest');
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 1 Account-Only OFF (344x882)');
    await assertWcagAA(page, 'Invite Step 1 Account-Only OFF (344x882)');

    // 2b. Shareable &flag_guest=on in chat webview + iOS simultaneously -> strictly isolated single webview card (never stacks green iOS guide)
    const guestInviteUrl = `${inviteUrl}&flag_guest=on`;
    await page.goto(guestInviteUrl);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    expect(page.url()).not.toContain('?k=');
    expect(page.url()).not.toContain('flag_guest');

    await page.getByTestId('invite-continue-as-guest-btn').click();
    await expect(page.getByTestId('invite-webview-guest-callout')).toBeVisible();
    await expect(page.getByTestId('invite-ios-install-first-callout')).toHaveCount(0);
    const showLinkBtn = page.getByTestId('invite-webview-show-link-btn');
    await expect(showLinkBtn).toHaveAttribute('aria-expanded', 'false');
    await showLinkBtn.click();
    await expect(showLinkBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('invite-webview-raw-link-input')).toBeVisible();
    await expect(page.getByTestId('invite-webview-raw-link-input')).toHaveValue(/flag_guest=on/);
    expect(page.url()).not.toContain('?k=');
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 1 Chat Webview Guide (344x882)');
    await assertWcagAA(page, 'Invite Step 1 Chat Webview Guide (344x882)');

    // 3. Non-webview iOS Invite Step 1 (&flag_guest=on) -> 3-step `nainštalujete` guide -> Step 2 C1 radio + D2-A M2 Show all (6) + PIN unlock
    await page.getByTestId('invite-header-back-btn').click();
    await page.evaluate(() => {
      const w = window as unknown as { __RM_FORCE_IN_APP_WEBVIEW__?: boolean };
      w.__RM_FORCE_IN_APP_WEBVIEW__ = false;
    });
    await page.goto(guestInviteUrl);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    await page.getByTestId('invite-continue-as-guest-btn').click();
    await expect(page.getByTestId('invite-ios-install-first-callout')).toBeVisible();
    await expect(page.getByTestId('invite-webview-guest-callout')).toHaveCount(0);
    await expect(page.getByTestId('invite-ios-install-first-callout')).toContainText(/nainštalujete/i);
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 1 iOS 3-Step Guide (344x882)');
    await assertWcagAA(page, 'Invite Step 1 iOS 3-Step Guide (344x882)');

    // Proceed to Step 2 -> verify Krok 2 z 2, M1 social proof, C1 radio >= 44px touch target, and D2-A M2 top-5 -> Show all (6)
    await page.getByTestId('invite-ios-continue-browser-btn').click();
    await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
    await expect(page.getByTestId('invite-step2-eyebrow-tag')).toContainText('Krok 2 z 2');
    await expect(page.getByTestId('invite-social-proof')).toContainText('Adam');
    await expect(page.getByTestId('invite-taken-list').locator(':scope > li')).toHaveCount(5);
    const toggleAllBtn = page.getByTestId('invite-taken-toggle-all-btn');
    await expect(toggleAllBtn).toBeVisible();
    await expect(toggleAllBtn).toContainText('(6)');
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 2 C1/M2 Collapsed (344x882)');
    await assertWcagAA(page, 'Invite Step 2 C1/M2 Collapsed (344x882)');

    await toggleAllBtn.click();
    await expect(page.getByTestId('invite-taken-list').locator(':scope > li')).toHaveCount(6);
    await assertNoOverflowAndTouchTargets(page, 'Invite Step 2 C1/M2 Expanded (344x882)');

    // Unlock Adam via M2 inline PIN form
    await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Adam' }).click();
    await page.getByTestId('invite-pin-input').fill('1234');
    await page.getByTestId('invite-submit-pin').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();
  });

  test('Slice 8: verifies AccountCompareDialog, guest protection & IBAN gates, and Profile push eligibility checklist across 344px & 1920px Light/Dark WCAG 2.2 AA', async ({
    page,
  }) => {
    // 1. Seed a cloud-gated trip as verified creator, then open Welcome Landing + Invite as Guest
    await page.setViewportSize({ width: 344, height: 882 });
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_s8_admin'] }),
      );
      window.localStorage.setItem(
        'rm_local_auth_sim_v1',
        JSON.stringify({
          uid_e2e_s8_admin: {
            uid: 'uid_e2e_s8_admin',
            email: 'admin@example.com',
            emailVerified: true,
          },
        }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_s8_admin');
    });

    await page.goto('./#/?flag_guest=on');
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Slice 8 Guest UX');
    await page.locator('#trip-creator-input').fill('Admin');
    await page.locator('#trip-members-input').fill('Petra');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    await page.getByTestId('mobile-trip-tab-group').click();
    await expect(page.getByTestId('trip-group-view')).toBeVisible();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();
    expect(inviteUrl).toContain('?k=');

    // 2. Switch to anonymous guest on Welcome Landing -> test AccountCompareDialog across SK/CS/EN at 344px Light + Dark + 1920px Desktop
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_s8_guest');
      window.sessionStorage.clear();
    });
    await page.goto('./#/?flag_guest=on');
    await expect(page.getByTestId('welcome-landing-view')).toBeVisible();

    for (const loc of ['sk', 'cs', 'en'] as const) {
      await page.getByTestId('tunneled-lang-select').selectOption(loc);
      await page.getByTestId('welcome-compare-options-btn').click();
      await expect(page.getByTestId('account-compare-dialog')).toBeVisible();
      await expect(page.getByTestId('account-compare-table')).toBeVisible();
      const cellOverflows = await page.evaluate(() => {
        const table = document.querySelector('[data-testid="account-compare-table"] table');
        if (!table) return ['missing table'];
        const tableRect = table.getBoundingClientRect();
        const issues: string[] = [];
        for (const cell of table.querySelectorAll('th, td')) {
          const rect = cell.getBoundingClientRect();
          if (cell.scrollWidth > cell.clientWidth + 1) {
            issues.push(
              `scrollWidth ${cell.scrollWidth} > clientWidth ${cell.clientWidth} (${cell.textContent?.trim()})`,
            );
          }
          if (rect.right > tableRect.right + 1) {
            issues.push(
              `cell right ${rect.right.toFixed(1)} > table right ${tableRect.right.toFixed(1)} (${cell.textContent?.trim()})`,
            );
          }
        }
        return issues;
      });
      expect(cellOverflows, `Locale ${loc} table cell overflow at 344px`).toEqual([]);
      await assertNoOverflowAndTouchTargets(
        page,
        `AccountCompareDialog Mobile Light ${loc.toUpperCase()} (344x882)`,
      );
      if (loc === 'en') {
        await assertWcagAA(page, 'AccountCompareDialog Mobile Light (344x882)');
      } else {
        await page.getByTestId('account-compare-done-btn').click();
        await expect(page.getByTestId('account-compare-dialog')).toHaveCount(0);
      }
    }

    // Check Dark mode contrast on AccountCompareDialog
    await page.evaluate(() => {
      document.documentElement.classList.add('dark');
    });
    await assertWcagAA(page, 'AccountCompareDialog Mobile Dark (344x882)');

    // Desktop 1920x1080 renders comparison table
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(page.getByTestId('account-compare-table')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'AccountCompareDialog Desktop Dark (1920x1080)');
    await assertWcagAA(page, 'AccountCompareDialog Desktop Dark (1920x1080)');
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark');
    });
    await page.getByTestId('account-compare-done-btn').click();
    await expect(page.getByTestId('account-compare-dialog')).toHaveCount(0);

    // 3. Join invite as Open Guest (Petra) at 344px -> verify Trip Settings protection status + IBAN gate + Profile push eligibility + wallet gate
    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto(`${inviteUrl}&flag_guest=on`);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    await page.getByTestId('invite-continue-as-guest-btn').click();
    await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
    await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Petra' }).click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    await page.getByTestId('mobile-trip-tab-group').click();
    await expect(page.getByTestId('trip-protection-status-card')).toBeVisible();
    await expect(page.getByTestId('trip-iban-protection-gate')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Trip Settings Open Guest Gate (344x882)');
    await assertWcagAA(page, 'Trip Settings Open Guest Gate (344x882)');

    // Open Profile -> verify Push eligibility checklist & Wallet Account-required gate
    await page.getByTestId('mobile-trip-header-account-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await expect(page.getByTestId('wallet-account-required-callout')).toBeVisible();
    await expect(page.getByTestId('push-eligibility-checklist')).toBeVisible();
    await expect(page.getByTestId('push-guest-protection-hint')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Profile Guest Push & Wallet Gates (344x882)');
    await assertWcagAA(page, 'Profile Guest Push & Wallet Gates (344x882)');
  });
});
