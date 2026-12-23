import { expect, type Page } from '@playwright/test';
import { assertLocalBridgePreflight, waitForVisualReady } from './determinism';

export type MobileTripTab = 'expenses' | 'balances' | 'stats' | 'group';

/** Allowlisted synthetic test fixtures only (zero real PII). */
export const SYNTHETIC_PAYMENT = {
  iban: 'SK31 1200 0000 1987 4263 7541',
  holder: 'Adam Novák',
  revtag: '@adam_tatry',
  twint: '+41791234567',
};

export async function gotoApp(page: Page): Promise<void> {
  await page.goto('./');
  await expect(page.getByTestId('open-demo-trip-card')).toBeVisible();
  await assertLocalBridgePreflight(page);
  await waitForVisualReady(page);
}

export async function openDemoTrip(page: Page): Promise<void> {
  await page.getByTestId('open-demo-trip-card').click();
  await expect(page.getByTestId('expenses-view')).toBeVisible();
  await waitForVisualReady(page);
}

export async function goToMobileTab(page: Page, tab: MobileTripTab): Promise<void> {
  await page.getByTestId(`mobile-trip-tab-${tab}`).click();
  const targetTestId =
    tab === 'expenses'
      ? 'expenses-view'
      : tab === 'balances'
        ? 'balances-view'
        : tab === 'stats'
          ? 'stats-view'
          : 'trip-group-view';
  await expect(page.getByTestId(targetTestId)).toBeVisible();
  await waitForVisualReady(page);
}

export async function createOwnTrip(
  page: Page,
  opts: { name: string; creator: string; members: string },
): Promise<void> {
  await page.getByTestId('toggle-create-trip').click();
  await page.locator('#trip-name-input').fill(opts.name);
  await page.locator('#trip-creator-input').fill(opts.creator);
  await page.locator('#trip-members-input').fill(opts.members);
  await page.getByTestId('submit-create-trip').click();
  await expect(page.getByTestId('expenses-view')).toBeVisible();
  await waitForVisualReady(page);
}

export async function configureMyPaymentProfile(
  page: Page,
  opts: { iban: string; holder: string; revtag?: string; twint?: string },
): Promise<string> {
  await goToMobileTab(page, 'group');
  await expect(page.getByTestId('payment-settings-card')).toBeVisible();
  const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();

  await page.getByTestId('payment-iban-input').fill(opts.iban);
  await page.getByTestId('payment-holder-input').fill(opts.holder);
  if (opts.revtag) {
    await page.getByTestId('payment-revtag-input').fill(opts.revtag);
  }
  if (opts.twint) {
    await page.getByTestId('payment-twint-input').fill(opts.twint);
  }
  await page.getByTestId('save-payment-profile-btn').click();
  await page.getByTestId('payment-profile-notice').waitFor({ state: 'visible' });
  await waitForVisualReady(page);
  return inviteUrl;
}

export async function addSharedExpense(
  page: Page,
  opts: { description: string; amountExpr: string },
): Promise<void> {
  await goToMobileTab(page, 'expenses');
  await page.getByTestId('mobile-header-add-expense-btn').click();
  await expect(page.getByTestId('expense-form-view')).toBeVisible();
  await page.getByTestId('expense-description-input').fill(opts.description);
  await page.getByTestId('expense-amount-input').fill(opts.amountExpr);
  await page.getByTestId('submit-expense-btn').click();
  await expect(page.getByTestId('expenses-view')).toBeVisible();
  await waitForVisualReady(page);
}

export async function joinAsMember(
  page: Page,
  inviteUrl: string,
  memberName: string,
  deviceUid: string,
): Promise<void> {
  await page.evaluate((uid) => {
    window.localStorage.setItem('rm_device_uid', uid);
  }, deviceUid);
  await page.goto(inviteUrl);
  await expect(page.getByTestId('invite-join-view')).toBeVisible();
  await page.locator('[data-testid^="invite-member-"]').filter({ hasText: memberName }).click();
  await page.getByTestId('invite-step2-submit-btn').click();
  await expect(page.getByTestId('invite-join-view')).toHaveCount(0);
  await waitForVisualReady(page);
}
