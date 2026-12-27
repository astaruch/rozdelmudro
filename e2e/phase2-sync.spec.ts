import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

interface E2eLocalSyncBridge {
  getActiveMemberId: () => string | null;
  seedServerExpenseForSync: (expense: Record<string, unknown>) => Promise<void>;
  enqueueOutboxMutation: (input: Record<string, unknown>) => Promise<unknown>;
  syncNow: () => Promise<void>;
}

async function assertNoOverflowAndTouchTargets(page: Page, label: string) {
  const layoutAudit = await page.evaluate(() => {
    const winW = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - winW;
    let maxRightOverflow = 0;
    for (const el of document.querySelectorAll(
      'header, nav, main, section, form, button, input, select, [role="dialog"]',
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
  expect(layoutAudit.maxRightOverflow, `element right-edge overflow on ${label}`).toBeLessThanOrEqual(
    1,
  );
  expect(layoutAudit.undersizedControls, `touch targets < 44x44px on ${label}`).toEqual([]);
}

async function assertWcagAA(page: Page, label: string) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test.describe('Phase 2 — Invite Link Secret Stripping, Settings Subgroups/PIN/Rename & Side-by-Side Conflict Modal', () => {
  test('creates trip, strips ?k= on invite link open, saves subgroup Auto 2 & rename, and resolves Outbox conflict across Fold 344px & Desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // 1. Create a new trip on Galaxy Z Fold Cover (344x882)
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Skitrip Jasná 2027');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin, Michal, Tomáš');
    await assertNoOverflowAndTouchTargets(page, 'Create Trip Form (344px)');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Skitrip Jasná 2027' })).toBeVisible();

    // 2. Open Trip Group tab (Skupina), verify Invite Link + Offline SVG QR, rename member, and create Subgroup Auto 2
    await page.getByTestId('mobile-trip-tab-group').click();
    await expect(page.getByTestId('trip-group-view')).toBeVisible();

    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();
    expect(inviteUrl).toContain('#/t/');
    expect(inviteUrl).toContain('?k=');

    await page.getByTestId('toggle-invite-qr').click();
    const qrImg = page.getByTestId('invite-qr-img');
    // Wait for async QR SVG import + mount before expect() polling (Playwright 1.65.1 / Firefox 159 Juggler SIGSEGV workaround)
    await qrImg.waitFor({ state: 'visible' });
    await expect(qrImg).toBeVisible();
    const qrSrc = await qrImg.getAttribute('src');
    expect(qrSrc).toMatch(/^data:image\/svg\+xml/);

    await page.getByTestId('settings-profile-name-input').fill('Adam N.');
    await page.getByTestId('settings-save-profile-name').click();

    await page.getByTestId('toggle-new-subgroup-btn').click();
    await page.getByTestId('subgroup-name-input').fill('Auto 2');
    await page.getByTestId('save-subgroup-btn').click();
    // Wait for element mount before expect() polling to avoid Playwright 1.65.1 / Firefox 159 Juggler SIGSEGV
    await page.getByText('Auto 2 (4)').waitFor({ state: 'visible' });
    await expect(page.getByText('Auto 2 (4)')).toBeVisible();

    await assertNoOverflowAndTouchTargets(page, 'Trip Group w/ QR & Auto 2 (344px Light)');
    await assertWcagAA(page, 'Trip Group w/ QR & Auto 2 (344px Light)');

    // 3. Navigate to Invite Link as already-claimed Adam N.: verify immediate ?k= stripping & standalone 1-tap Open Trip card (hides C1/M2 lists)
    await page.goto(inviteUrl);
    await expect(page.getByTestId('invite-join-view')).toBeVisible();
    expect(page.url()).not.toContain('?k=');
    await expect(page.getByTestId('invite-already-joined-card')).toBeVisible();
    await expect(page.getByTestId('invite-already-joined-callout')).toContainText('Adam N.');
    await expect(page.getByTestId('invite-new-member-toggle')).toHaveCount(0);
    await expect(page.getByTestId('invite-roster-list')).toHaveCount(0);
    await assertNoOverflowAndTouchTargets(page, 'Invite Already-Joined Card (344px)');
    await assertWcagAA(page, 'Invite Already-Joined Card (344px)');

    // Re-enter cleanly in 1 tap via "Otvoriť výlet"
    await page.getByTestId('invite-open-trip-btn').click();
    await expect(page.getByTestId('invite-join-view')).toHaveCount(0);

    // 4. Trigger concurrent Outbox revision mismatch and resolve via ConflictReviewModal
    const hashMatch = /#\/t\/([^/?]+)/.exec(page.url());
    const tripId = hashMatch?.[1] ?? '';
    expect(tripId).toBeTruthy();

    await page.evaluate(async (tId) => {
      const bridge = (
        window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge }
      ).__RM_LOCAL_SYNC_BRIDGE__;
      if (!bridge) throw new Error('Missing local sync bridge');
      const memberId = bridge.getActiveMemberId();
      if (!memberId) throw new Error('Missing active trip member');
      const baseExpense = {
        id: 'exp_e2e_conflict',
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
        createdByUid: 'uid_demo',
        updatedByMemberId: memberId,
        updatedByUid: 'uid_demo',
        isDeleted: false,
      };
      await bridge.seedServerExpenseForSync(baseExpense);
      await bridge.enqueueOutboxMutation({
        opId: 'op_e2e_conflict',
        tripId: tId,
        expenseId: 'exp_e2e_conflict',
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

    const reviewBtn = page.getByTestId('open-conflict-review');
    await expect(reviewBtn).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Conflict Status Banner (344px)');
    await assertWcagAA(page, 'Conflict Status Banner (344px)');

    await reviewBtn.click();
    await expect(page.getByTestId('conflict-review-modal')).toBeVisible();

    // Verify ConflictReviewModal geometry & WCAG AA on 344x882 Fold Cover AND 1920x1080 Desktop
    await assertNoOverflowAndTouchTargets(page, 'Conflict Modal (344x882 Fold Cover)');
    await assertWcagAA(page, 'Conflict Modal (344x882 Fold Cover)');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'Conflict Modal (1920x1080 Desktop)');
    await assertWcagAA(page, 'Conflict Modal (1920x1080 Desktop)');

    // Resolve conflict by keeping our offline edit -> modal closes and synced expense appears
    await page.getByTestId('conflict-keep-mine').click();
    await expect(page.getByTestId('conflict-review-modal')).toHaveCount(0);
    await expect(page.getByTestId('expense-item-exp_e2e_conflict')).toContainText(
      'Skipass Offline Edit',
    );
  });

  test('ExpensesView conflict row avoids badge overlap under DejaVu Sans at 344px & 393px across SK/CS/EN and toggles chevron cleanly', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const injectFont = () => {
        if (document.getElementById('e2e-dejavu-font')) return;
        const style = document.createElement('style');
        style.id = 'e2e-dejavu-font';
        style.textContent = '* { font-family: "DejaVu Sans", sans-serif !important; }';
        (document.head || document.documentElement).appendChild(style);
      };
      if (document.head) injectFont();
      else document.addEventListener('DOMContentLoaded', injectFont, { once: true });
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Conflict Layout Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin, Jana');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Conflict Layout Trip' })).toBeVisible();

    const tripId = /#\/t\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    expect(tripId).toBeTruthy();

    await expect
      .poll(() =>
        page.evaluate(() => {
          const bridge = (
            window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge }
          ).__RM_LOCAL_SYNC_BRIDGE__;
          return bridge?.getActiveMemberId() ?? null;
        }),
      )
      .toBeTruthy();

    await page.evaluate(async (tId) => {
      const bridge = (
        window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: E2eLocalSyncBridge }
      ).__RM_LOCAL_SYNC_BRIDGE__;
      if (!bridge) throw new Error('Missing local sync bridge');
      const memberId = bridge.getActiveMemberId();
      if (!memberId) throw new Error('Missing active trip member');
      const baseExpense = {
        id: 'exp_e2e_overlap',
        tripId: tId,
        type: 'expense' as const,
        description: 'Večera pri lanovke',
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
        createdByUid: 'uid_demo',
        updatedByMemberId: memberId,
        updatedByUid: 'uid_demo',
        isDeleted: false,
      };
      await bridge.seedServerExpenseForSync(baseExpense);
      await bridge.enqueueOutboxMutation({
        opId: 'op_e2e_overlap',
        tripId: tId,
        expenseId: 'exp_e2e_overlap',
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: { ...baseExpense, revision: 1 },
        proposedExpense: {
          ...baseExpense,
          description: 'Večera pri lanovke v2',
          baseAmountMinor: 8400,
          originalAmountMinor: 8400,
          splitsBaseMinorUnits: { [memberId]: 8400 },
        },
      });
      await bridge.syncNow();
    }, tripId);

    const expectedByLocale = {
      sk: {
        compact: 'Konflikt',
        neutral: 'Výdavok bol upravený na viacerých miestach naraz',
      },
      cs: {
        compact: 'Konflikt',
        neutral: 'Výdaj byl upraven na více místech naráz',
      },
      en: {
        compact: 'Conflict',
        neutral: 'Expense edited in two places at once',
      },
    } as const;

    for (const locale of ['sk', 'cs', 'en'] as const) {
      await page.evaluate((loc) => {
        window.localStorage.setItem('rm_locale', loc);
      }, locale);
      await page.reload();

      const badge = page.getByTestId('expense-conflict-badge-exp_e2e_overlap');
      const toggleBtn = page.getByTestId('toggle-expense-row-exp_e2e_overlap');
      const details = page.getByTestId('expense-details-exp_e2e_overlap');

      await expect(badge).toBeVisible();
      expect(await badge.getAttribute('aria-label')).toBeNull();
      await expect(badge).toHaveAttribute('title', expectedByLocale[locale].neutral);
      await expect(badge).toContainText(expectedByLocale[locale].compact);

      const measureConflictRowGeometry = () =>
        page.evaluate(() => {
          const btn = document.querySelector('[data-testid="toggle-expense-row-exp_e2e_overlap"]');
          const badgeEl = document.querySelector(
            '[data-testid="expense-conflict-badge-exp_e2e_overlap"]',
          );
          if (!btn || !badgeEl) throw new Error('Missing conflict row or badge');
          const amountCol = btn.lastElementChild;
          if (!amountCol) throw new Error('Missing amount column');
          const bRect = badgeEl.getBoundingClientRect();
          const aRect = amountCol.getBoundingClientRect();
          return {
            badgeRight: bRect.right,
            amountLeft: aRect.left,
            docOverflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        });

      // Conflicted row auto-expands on load and toggles aria-expanded cleanly (true -> false -> true),
      // with zero badge-vs-amount overlap in BOTH collapsed and expanded states across 344px & 393px
      await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      await expect(details).toBeVisible();
      for (const width of [344, 393]) {
        await page.setViewportSize({ width, height: 882 });
        const expandedGeo = await measureConflictRowGeometry();
        expect(
          expandedGeo.badgeRight,
          `expanded conflict badge overlaps amount (${locale} ${width}px)`,
        ).toBeLessThanOrEqual(expandedGeo.amountLeft);
        expect(
          expandedGeo.docOverflow,
          `expanded scrollWidth overflow (${locale} ${width}px)`,
        ).toBeLessThanOrEqual(0);
      }

      await toggleBtn.click();
      await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(details).toHaveCount(0);
      for (const width of [344, 393]) {
        await page.setViewportSize({ width, height: 882 });
        const collapsedGeo = await measureConflictRowGeometry();
        expect(
          collapsedGeo.badgeRight,
          `collapsed conflict badge overlaps amount (${locale} ${width}px)`,
        ).toBeLessThanOrEqual(collapsedGeo.amountLeft);
        expect(
          collapsedGeo.docOverflow,
          `collapsed scrollWidth overflow (${locale} ${width}px)`,
        ).toBeLessThanOrEqual(0);
      }

      await toggleBtn.click();
      await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      await expect(details).toBeVisible();
    }
  });
});
