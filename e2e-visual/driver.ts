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

export const SYNTHETIC_CZ_PAYMENT = {
  iban: 'CZ6508000000192000145399',
  holder: 'Adam Novák',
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

interface E2eLocalSyncBridge {
  getActiveMemberId: () => string | null;
  seedServerExpenseForSync: (expense: Record<string, unknown>) => Promise<void>;
  enqueueOutboxMutation: (input: Record<string, unknown>) => Promise<unknown>;
  simulateEmailVerificationClick?: () => Promise<void>;
  seedSimulatedCloudAccount?: (input: {
    uid: string;
    email: string;
    password: string;
    emailVerified?: boolean;
    displayName?: string;
  }) => void;
  pushInboxPointerForTest?: (input: Record<string, unknown>) => Promise<void>;
  syncNow: () => Promise<void>;
}

/**
 * Enables the local onboarding approval gate (must be called before gotoApp)
 * so Invite Step 1 and pre-auth landing states are reachable in local mode.
 */
export async function enableApprovalGateAsAdmin(
  page: Page,
  adminUid = 'uid_visual_admin',
): Promise<void> {
  await page.addInitScript((uid) => {
    try {
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: [uid] }),
      );
      if (!window.localStorage.getItem('rm_device_uid')) {
        window.localStorage.setItem('rm_device_uid', uid);
      }
    } catch {
      // Ignore storage errors
    }
  }, adminUid);
}

export async function getOwnTripInviteUrl(page: Page): Promise<string> {
  await goToMobileTab(page, 'group');
  await expect(page.getByTestId('settings-invite-url')).toBeVisible();
  return page.getByTestId('settings-invite-url').inputValue();
}

export async function switchToFreshVisitor(
  page: Page,
  visitorUid = 'uid_visual_visitor',
): Promise<void> {
  await page.evaluate((uid) => {
    window.localStorage.setItem('rm_device_uid', uid);
    const navCounter = window.sessionStorage.getItem('__rm_visual_rng_nav__');
    window.sessionStorage.clear();
    if (navCounter !== null) {
      window.sessionStorage.setItem('__rm_visual_rng_nav__', navCounter);
    }
  }, visitorUid);
}

export async function enablePinForCurrentMember(page: Page, pin = '1234'): Promise<void> {
  await goToMobileTab(page, 'group');
  await page.getByTestId('trip-pin-disclosure-summary').click();
  await expect(page.getByTestId('member-pin-input')).toBeVisible();
  await page.getByTestId('member-pin-input').fill(pin);
  await page.getByTestId('enable-pin-btn').click();
  await expect(page.getByTestId('update-pin-btn')).toBeVisible();
  await waitForVisualReady(page);
}

export async function seedExpenseConflictViaBridge(
  page: Page,
  opts?: { openEditFirst?: boolean },
): Promise<void> {
  const hashMatch = /#\/t\/([^/?]+)/.exec(page.url());
  const tripId = hashMatch?.[1] ?? '';
  if (!tripId) {
    throw new Error(`Expected active trip URL when seeding conflict, got: ${page.url()}`);
  }

  await page.evaluate(async (tId) => {
    const bridge = (window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge })
      .__RM_LOCAL_SYNC_BRIDGE__;
    if (!bridge) throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__');
    const memberId = bridge.getActiveMemberId();
    if (!memberId) throw new Error('Missing active member ID');
    const baseExpense = {
      id: 'exp_visual_conflict',
      tripId: tId,
      type: 'expense' as const,
      description: 'Skipass Server v2',
      payerMemberId: memberId,
      originalAmountMinor: 9000,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 9000,
      splitMode: 'equal' as const,
      splitInputs: { [memberId]: 1 },
      splitsBaseMinorUnits: { [memberId]: 9000 },
      expenseDate: '2026-11-29',
      revision: 2,
      createdAtIso: '2026-11-29T10:00:00.000Z',
      updatedAtIso: '2026-11-29T10:05:00.000Z',
      createdByMemberId: memberId,
      createdByUid: 'uid_visual_peer',
      updatedByMemberId: memberId,
      updatedByUid: 'uid_visual_peer',
      isDeleted: false,
    };
    await bridge.seedServerExpenseForSync(baseExpense);
  }, tripId);

  if (opts?.openEditFirst) {
    await page.getByTestId('toggle-expense-row-exp_visual_conflict').click();
    await page.getByTestId('edit-expense-exp_visual_conflict').click();
    await expect(page.getByTestId('expense-form-view')).toBeVisible();
  }

  await page.evaluate(async (tId) => {
    const bridge = (window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge })
      .__RM_LOCAL_SYNC_BRIDGE__;
    if (!bridge) throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__');
    const memberId = bridge.getActiveMemberId();
    if (!memberId) throw new Error('Missing active member ID');
    const baseExpense = {
      id: 'exp_visual_conflict',
      tripId: tId,
      type: 'expense' as const,
      description: 'Skipass Server v2',
      payerMemberId: memberId,
      originalAmountMinor: 9000,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 9000,
      splitMode: 'equal' as const,
      splitInputs: { [memberId]: 1 },
      splitsBaseMinorUnits: { [memberId]: 9000 },
      expenseDate: '2026-11-29',
      revision: 2,
      createdAtIso: '2026-11-29T10:00:00.000Z',
      updatedAtIso: '2026-11-29T10:05:00.000Z',
      createdByMemberId: memberId,
      createdByUid: 'uid_visual_peer',
      updatedByMemberId: memberId,
      updatedByUid: 'uid_visual_peer',
      isDeleted: false,
    };
    await bridge.enqueueOutboxMutation({
      opId: 'op_visual_conflict',
      tripId: tId,
      expenseId: 'exp_visual_conflict',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...baseExpense, revision: 1 },
      proposedExpense: {
        ...baseExpense,
        description: 'Skipass Offline Edit',
        baseAmountMinor: 8400,
        originalAmountMinor: 8400,
        splitsBaseMinorUnits: { [memberId]: 8400 },
      },
    });
    await bridge.syncNow();
  }, tripId);

  if (!opts?.openEditFirst) {
    await expect(page.getByTestId('open-conflict-review')).toBeVisible();
  }
  await waitForVisualReady(page);
}

export async function seedMemberJoinedUnderApprovalGate(
  page: Page,
  opts?: {
    adminUid?: string;
    visitorUid?: string;
    tripName?: string;
    memberName?: string;
  },
): Promise<{ inviteUrl: string }> {
  const adminUid = opts?.adminUid ?? 'uid_visual_admin';
  const visitorUid = opts?.visitorUid ?? 'uid_visual_martin';
  const tripName = opts?.tripName ?? 'Tatry Brána';
  const memberName = opts?.memberName ?? 'Martin';

  await enableApprovalGateAsAdmin(page, adminUid);
  await gotoApp(page);
  await createOwnTrip(page, { name: tripName, creator: 'Adam', members: 'Martin, Lucia' });
  const inviteUrl = await getOwnTripInviteUrl(page);
  await switchToFreshVisitor(page, visitorUid);
  await page.goto(`${inviteUrl}&flag_guest=on`);
  await expect(page.getByTestId('invite-step1-card')).toBeVisible();
  await page.getByTestId('invite-continue-as-guest-btn').click();
  await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
  await page.locator('[data-testid^="invite-member-"]').filter({ hasText: memberName }).click();
  await page.getByTestId('invite-step2-submit-btn').click();
  await expect(page.getByTestId('invite-join-view')).toHaveCount(0);
  await waitForVisualReady(page);
  return { inviteUrl };
}

export async function linkEmailInAccount(
  page: Page,
  opts: { email: string; password: string },
): Promise<void> {
  await expect(page.getByTestId('account-settings-view')).toBeVisible();
  await page.locator('#account-email-input').fill(opts.email);
  await page.locator('#account-password-input').fill(opts.password);
  await page.getByTestId('auth-email-submit-btn').click();
  await expect(page.getByTestId('account-email-unverified-box')).toBeVisible();
  await waitForVisualReady(page);
}

export async function verifyCurrentEmailViaBridge(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const bridge = (window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge })
      .__RM_LOCAL_SYNC_BRIDGE__;
    if (!bridge?.simulateEmailVerificationClick) {
      throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__.simulateEmailVerificationClick');
    }
    await bridge.simulateEmailVerificationClick();
  });
}

export async function submitPendingTripRequestAsMartin(page: Page): Promise<{ inviteUrl: string }> {
  const { inviteUrl } = await seedMemberJoinedUnderApprovalGate(page);
  await page.goto('./');
  await page.getByTestId('toggle-create-trip').click();
  await expect(page.getByTestId('create-trip-stage-link-email')).toBeVisible();
  await page.getByTestId('stage-link-email-btn').click();
  await linkEmailInAccount(page, {
    email: 'martin@example.com',
    password: 'velmi-bezpecne-heslo-14',
  });
  await page.getByTestId('account-continue-to-trip-request-btn').click();
  await expect(page.getByTestId('create-trip-stage-verify-email')).toBeVisible();
  await verifyCurrentEmailViaBridge(page);
  await page.getByTestId('stage-check-email-verified-btn').click();
  await expect(page.getByTestId('request-trip-admin-note')).toBeVisible();
  await page.locator('#trip-name-input').fill('Chata Orava');
  await page.locator('#trip-creator-input').fill('Martin');
  await page.locator('#trip-members-input').fill('Eva, Filip');
  await page.getByTestId('submit-create-trip').click();
  await expect(page.getByTestId('my-pending-trip-requests')).toBeVisible();
  await waitForVisualReady(page);
  return { inviteUrl };
}

export async function normalizeBuildIdForVisual(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector('meta[name="rm-build-id"]')?.setAttribute('content', 'visual-fixed');
  });
}

export async function normalizeAppVersionRowForVisual(page: Page): Promise<void> {
  await page.evaluate(() => {
    const code = document.querySelector('[data-testid="app-version-row"] code');
    if (!code) {
      throw new Error('Missing [data-testid="app-version-row"] code element in A07.');
    }
    code.textContent = '0.0.0 (visual-fixed)';
  });
}

export async function enableIosInstallBanner(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      window.localStorage.removeItem('rm_pwa_install_dismissed');
      (window as Window & { __RM_FORCE_IOS_INSTALL_GUIDE__?: boolean }).__RM_FORCE_IOS_INSTALL_GUIDE__ =
        true;
    } catch {
      // Ignore storage errors
    }
  });
}

export async function markLocalMembersClaimedInIdb(
  page: Page,
  nicknames: string[],
): Promise<number> {
  return page.evaluate(async (targets) => {
    const claimTargets = new Set(targets);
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
              const takenUid = `uid_visual_taken_${updated + 1}`;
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
  }, nicknames);
}
