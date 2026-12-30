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

test.describe('Phase 4 — Payment Setup, PaymentModal (QR/Revolut/TWINT) & StatsView', () => {
  test('configures payment profile, verifies PaymentModal at 344px & 1920px, marks paid, and audits StatsView Light/Dark WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        if (!window.localStorage.getItem('rm_locale')) {
          window.localStorage.setItem('rm_locale', 'sk');
        }
      } catch {
        // Ignore storage errors
      }
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // 1. Create a trip on 344x882 Fold Cover (Adam + Martin)
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Tatry Phase 4');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Tatry Phase 4' })).toBeVisible();

    // 2. Configure Adam's owner-only payment details (SK IBAN, Revolut tag, Swiss TWINT) in Výlet (Group) tab
    await page.getByTestId('mobile-trip-tab-group').click();
    await expect(page.getByTestId('payment-settings-card')).toBeVisible();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();
    const tripHash = new URL(inviteUrl).hash.split('?')[0] ?? '#/';
    const adamUid = await page.evaluate(() => window.localStorage.getItem('rm_device_uid') || '');

    await page.getByTestId('payment-iban-input').fill('SK31 1200 0000 1987 4263 7541');
    await page.getByTestId('payment-holder-input').fill('Adam Novák');
    await page.getByTestId('payment-revtag-input').fill('@adam_tatry');
    await page.getByTestId('payment-twint-input').fill('+41791234567');
    await page.getByTestId('save-payment-profile-btn').click();

    // Wait for async notice mount before expect() polling (Playwright 1.65.1 / Firefox 159 Juggler SIGSEGV workaround)
    await page.getByTestId('payment-profile-notice').waitFor({ state: 'visible' });
    await expect(page.getByTestId('payment-profile-notice')).toBeVisible();
    await expect(page.getByTestId('trip-global-payment-synced-badge')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Group Payment Card (344x882 Light)');
    await assertWcagAA(page, 'Group Payment Card (344x882 Light)');

    // 3. Add a shared expense (Adam pays 80 EUR split with Martin -> Martin owes Adam 40 EUR)
    await page.getByTestId('mobile-trip-tab-expenses').click();
    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-description-input').fill('Chata ubytovanie');
    await page.getByTestId('expense-amount-input').fill('80');
    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    // 4. Add a Solo ("Len ja") expense (Adam pays 15 EUR solo)
    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-description-input').fill('Osobný skipas');
    await page.getByTestId('expense-amount-input').fill('15');
    await page.getByTestId('participants-solo').click();
    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    // 5. Join as Martin (debtor) so Martin sees Zaplatiť (Pay) -> opens PaymentModal with Adam's QR/Revolut/TWINT
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_martin_payer');
    });
    await page.goto(inviteUrl);
    await expect(page.getByTestId('invite-join-view')).toBeVisible();
    await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Martin' }).click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await expect(page.getByTestId('invite-join-view')).toHaveCount(0);

    await page.getByTestId('mobile-trip-tab-balances').click();
    await expect(page.getByTestId('balances-view')).toBeVisible();

    const payButton = page.locator('[data-testid^="pay-transfer-"]').first();
    await expect(payButton).toBeVisible();
    await payButton.click();

    await expect(page.getByTestId('payment-modal')).toBeVisible();
    await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    await expect(page.getByTestId('payment-revolut-link')).toBeVisible();
    await expect(page.getByTestId('payment-revolut-copy-revtag')).toBeVisible();
    await expect(page.getByTestId('payment-revolut-profile-link')).toBeVisible();
    await expect(page.getByTestId('payment-twint-phone-display')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'PaymentModal Domestic QR (344x882 Light)');
    await assertWcagAA(page, 'PaymentModal Domestic QR (344x882 Light)');

    // Switch Domestic -> SEPA tab & verify on 1920x1080 Desktop
    await page.getByTestId('qr-tab-sepa').click();
    await expect(page.getByTestId('qr-tab-sepa')).toHaveAttribute('aria-selected', 'true');
    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'PaymentModal SEPA QR (1920x1080 Light)');
    await assertWcagAA(page, 'PaymentModal SEPA QR (1920x1080 Light)');

    // Mark as Paid directly from PaymentModal (3s in-place Undo row -> All Settled)
    await page.getByTestId('payment-modal-mark-paid').click();
    await expect(page.getByTestId('payment-modal')).toHaveCount(0);
    await expect(page.getByTestId('balances-all-settled')).toBeVisible({ timeout: 10000 });

    // Switch back to Adam's UID so StatsView "Môj náklad" reflects Adam's 40 + 15 = 55,00 €!
    await page.evaluate((uid) => {
      window.localStorage.setItem('rm_device_uid', uid);
    }, adamUid);
    await page.goto(`./${tripHash}`);
    await page.reload();

    // 6. Navigate to StatsView -> verify KPIs, Solo toggle, and Light & Dark WCAG 2.2 AA at 1920px & 344px
    await page.getByTestId('trip-tab-stats').click();
    await expect(page.getByTestId('stats-view')).toBeVisible();
    await expect(page.getByTestId('stats-kpi-group-spend')).toContainText('80,00');
    await expect(page.getByTestId('stats-kpi-my-cost')).toContainText('55,00');

    await assertNoOverflowAndTouchTargets(page, 'StatsView Solo ON (1920x1080 Light)');
    await assertWcagAA(page, 'StatsView Solo ON (1920x1080 Light)');

    // Toggle stats-include-solo-switch OFF
    const soloSwitch = page.getByTestId('stats-include-solo-switch');
    await expect(soloSwitch).toHaveAttribute('aria-checked', 'true');
    await soloSwitch.click();
    await expect(soloSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('stats-kpi-my-cost')).toContainText('40,00');

    // Verify 344x882 Light
    await page.setViewportSize({ width: 344, height: 882 });
    await assertNoOverflowAndTouchTargets(page, 'StatsView Solo OFF (344x882 Light)');
    await assertWcagAA(page, 'StatsView Solo OFF (344x882 Light)');

    // Toggle Dark Theme in Account (Účet) -> verify StatsView Dark WCAG 2.2 AA at 344px & 1920px
    await page.getByTestId('mobile-trip-header-account-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await page.getByTestId('theme-btn-dark').click();
    await page.getByTestId('account-back-btn').click();
    await expect(page.getByTestId('stats-view')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'StatsView (344x882 Dark)');
    await assertWcagAA(page, 'StatsView (344x882 Dark)');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'StatsView (1920x1080 Dark)');
    await assertWcagAA(page, 'StatsView (1920x1080 Dark)');
  });
});
