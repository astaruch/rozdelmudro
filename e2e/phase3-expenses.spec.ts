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

test.describe('Phase 3 — Expenses, Inline Math, Subgroups, Solo, FullHD/4K Table, PR #2 Balances & Permalink Restore', () => {
  test('exercises mobile cards (344px), FullHD (1920px) & 4K (3840px) mass-edit table, PR #2 Settle Up, and #/t/<tripId>/e/<id> restore with WCAG 2.2 AA', async ({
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

    // 1. Create trip on Galaxy Z Fold Cover (344x882)
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Skitrip Jasná 2027');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin, Michal, Tomáš');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Skitrip Jasná 2027' })).toBeVisible();

    await assertNoOverflowAndTouchTargets(page, 'Empty Expenses View w/ FAB (344x882)');
    await assertWcagAA(page, 'Empty Expenses View w/ FAB (344x882)');

    // 2. Open ExpenseFormView via mobile bottom-right + FAB (>= 48x48px)
    const fab = page.getByTestId('mobile-fab-add-expense');
    await expect(fab).toBeVisible();
    await fab.click();
    await expect(page.getByTestId('expense-form-view')).toBeVisible();

    await assertNoOverflowAndTouchTargets(page, 'Expense Form Initial (344x882)');
    await assertWcagAA(page, 'Expense Form Initial (344x882)');

    // Fill shared expense with inline math `20+10`, create Subgroup `Auto 2`, and Percentage split
    await page.getByTestId('expense-description-input').fill('Diaľničná a benzín');
    await page.getByTestId('expense-amount-input').fill('20');
    await page.getByTestId('math-op-add').click();
    await page.getByTestId('expense-amount-input').pressSequentially('10');
    await expect(page.getByTestId('amount-math-preview')).toContainText('30');

    // Uncheck Tomáš so 3 members (Adam, Martin, Michal) remain checked -> save inline Subgroup Auto 2
    await page
      .getByRole('checkbox', { name: /Tomáš/ })
      .click();
    await page.getByTestId('inline-add-subgroup-toggle').click();
    await page.getByTestId('inline-subgroup-name').fill('Auto 2');
    await page.getByTestId('inline-save-subgroup').click();
    await expect(page.getByRole('button', { name: /Auto 2 \(3\)/ })).toBeVisible();

    // Switch to Percentage split mode (auto-initialized to 100%)
    await page.getByTestId('split-mode-percentage').click();
    await expect(page.getByTestId('split-percentage-total')).toContainText('100');
    await assertNoOverflowAndTouchTargets(page, 'Expense Form Percentage Mode (344x882)');
    await assertWcagAA(page, 'Expense Form Percentage Mode (344x882)');

    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    // 3. Add a `Len ja` (Solo) expense
    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-description-input').fill('Ranná káva');
    await page.getByTestId('expense-amount-input').fill('4,50');
    await page.getByTestId('participants-solo').click();
    await expect(page.getByTestId('solo-expense-indicator')).toBeVisible();
    await page.getByTestId('submit-expense-btn').click();

    // 4. Verify Compact Splitwise Feed + Expanded Row Details on 344x882 Fold Cover
    const fuelRow = page
      .locator('[data-testid^="expense-item-"]')
      .filter({ hasText: 'Diaľničná a benzín' });
    const fuelTestId = (await fuelRow.getAttribute('data-testid')) ?? '';
    const fuelExpenseId = fuelTestId.replace('expense-item-', '');
    expect(fuelExpenseId).toBeTruthy();

    await expect(page.getByTestId('expenses-view')).toContainText('Auto 2 (3)');
    await expect(page.getByTestId('expenses-view')).toContainText('Len ja');
    await page.getByTestId(`toggle-expense-row-${fuelExpenseId}`).click();
    await expect(page.getByTestId(`expense-details-${fuelExpenseId}`)).toContainText(
      'Auto 2 (3): Adam, Martin, Michal',
    );
    await expect(page.locator('body')).not.toContainText('Pending');
    await assertNoOverflowAndTouchTargets(page, 'Expenses Feed Expanded (344x882 Light)');
    await assertWcagAA(page, 'Expenses Feed Expanded (344x882 Light)');

    // 5. Verify FullHD (1920x1080) & 4K (3840x2160) W3 Feed + Side-by-Side Activity Log in Light & Dark modes
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.getByTestId('toggle-expenses-more-btn').click();
    await page.getByTestId('toggle-activity-log-btn').click();
    await expect(page.getByTestId('activity-log-panel')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Expenses Feed + Activity Log (1920x1080 Light)');
    await assertWcagAA(page, 'Expenses Feed + Activity Log (1920x1080 Light)');

    await page.setViewportSize({ width: 3840, height: 2160 });
    await expect(page.getByTestId('activity-log-panel')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Expenses Feed + Activity Log (3840x2160 Light)');
    await assertWcagAA(page, 'Expenses Feed + Activity Log (3840x2160 Light)');

    // Toggle Dark Theme in Account (Účet) & return to Expenses -> verify 4K Dark WCAG AA
    await page.getByTestId('trip-header-account-btn').click();
    await expect(page.getByTestId('account-settings-view')).toBeVisible();
    await page.getByTestId('theme-btn-dark').click();
    await page.getByTestId('account-back-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Expenses Feed (3840x2160 Dark)');
    await assertWcagAA(page, 'Expenses Feed (3840x2160 Dark)');

    // 6. Verify Vyrovnanie / BalancesView (PR #2 Spent & Paid + 3s In-Place Settle Up) on 344px & 1920px
    await page.setViewportSize({ width: 344, height: 882 });
    await page.getByTestId('mobile-trip-tab-balances').click();
    await expect(page.getByTestId('balances-view')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Balances View w/ Transfers (344x882 Dark)');
    await assertWcagAA(page, 'Balances View w/ Transfers (344x882 Dark)');

    const initialSpentText = await page.getByTestId('kpi-my-spent').textContent();
    const initialPaidText = await page.getByTestId('kpi-my-paid').textContent();
    expect(initialPaidText).toContain('34,50');

    // Settle all transfers via 1-tap Settle Up (verifying 3s in-place Undo row + WCAG AA)
    const settleButtons = page.locator('[data-testid^="settle-transfer-"]');
    let remainingTransfers = await settleButtons.count();
    expect(remainingTransfers).toBeGreaterThan(0);
    while (remainingTransfers > 0) {
      await settleButtons.first().click();
      await expect(settleButtons).toHaveCount(remainingTransfers - 1);
      remainingTransfers -= 1;
    }
    await expect(page.locator('[data-testid^="settled-row-"]').first()).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Balances In-Place Undo Row (344x882 Dark)');
    await assertWcagAA(page, 'Balances In-Place Undo Row (344x882 Dark)');

    // Wait for the 3s in-place Undo row to finish mounting All Settled before expect() polling (Firefox 159 Juggler SIGSEGV workaround)
    await page.getByTestId('balances-all-settled').waitFor({ state: 'visible', timeout: 10000 });
    await expect(page.getByTestId('balances-all-settled')).toBeVisible();
    await expect(page.getByTestId('kpi-my-balance')).toContainText('0,00');
    // PR #2 invariant: Spent and Paid Out-of-Pocket MUST NOT change after settlements!
    expect(await page.getByTestId('kpi-my-spent').textContent()).toBe(initialSpentText);
    expect(await page.getByTestId('kpi-my-paid').textContent()).toBe(initialPaidText);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertNoOverflowAndTouchTargets(page, 'Balances Settled (1920x1080 Dark)');
    await assertWcagAA(page, 'Balances Settled (1920x1080 Dark)');

    // 7. Shareable Permalink `#/t/<tripId>/e/<expenseId>` (inline CopyButton without URL hijack) + Direct Permalink Soft-Delete & Restore Banner
    await page.getByTestId('trip-tab-expenses').click();
    if (!(await page.getByTestId(`expense-details-${fuelExpenseId}`).isVisible())) {
      await page.getByTestId(`toggle-expense-row-${fuelExpenseId}`).click();
    }

    const tripHashMatch = /#\/t\/([^/?]+)/.exec(page.url());
    const currentTripId = tripHashMatch?.[1] ?? '';
    expect(currentTripId).toBeTruthy();

    await page.getByTestId(`share-expense-${fuelExpenseId}`).click();
    // Share must NOT hijack the current URL or spawn focused-expense-banner
    expect(page.url()).not.toContain(`/e/${fuelExpenseId}`);
    expect(page.url()).not.toContain('?k=');
    await expect(page.getByTestId('focused-expense-banner')).toHaveCount(0);

    // Navigate directly to the permalink `#/t/<tripId>/e/<expenseId>` -> focuses the expense cleanly
    await page.goto(`./#/t/${currentTripId}/e/${fuelExpenseId}`);
    await expect(page.getByTestId('focused-expense-banner')).toContainText('Diaľničná a benzín');

    // Soft-delete -> Deleted Expense Restore Banner -> Restore!
    if (!(await page.getByTestId(`delete-expense-${fuelExpenseId}`).isVisible())) {
      await page.getByTestId(`toggle-expense-row-${fuelExpenseId}`).click();
    }
    await page.getByTestId(`delete-expense-${fuelExpenseId}`).click();
    await expect(page.getByTestId('deleted-expense-banner')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Deleted Expense Permalink Banner (1920x1080 Dark)');
    await assertWcagAA(page, 'Deleted Expense Permalink Banner (1920x1080 Dark)');

    await page.getByTestId('restore-deleted-expense-btn').click();
    await expect(page.getByTestId(`expense-item-${fuelExpenseId}`)).toContainText(
      'Diaľničná a benzín',
    );
  });

  test('FxOverridePanel SegmentedControl prevents mid-word breaks under DejaVu Sans at 344px & 393px across SK/CS/EN', async ({
    page,
  }) => {
    await page.route('**/api.frankfurter.**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          amount: 1,
          base: 'CZK',
          date: '2026-11-29',
          rates: { EUR: 0.0398 },
        }),
      }),
    );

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
    await page.locator('#trip-name-input').fill('FX Layout Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'FX Layout Trip' })).toBeVisible();

    for (const locale of ['sk', 'cs', 'en'] as const) {
      await page.evaluate((loc) => {
        window.localStorage.setItem('rm_locale', loc);
      }, locale);
      await page.reload();
      await page.getByTestId('mobile-fab-add-expense').click();
      await expect(page.getByTestId('expense-form-view')).toBeVisible();
      await page.getByTestId('expense-currency-select').selectOption('CZK');
      await expect(page.getByTestId('fx-override-panel')).toBeVisible();

      for (const width of [344, 393]) {
        await page.setViewportSize({ width, height: 882 });
        const audit = await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
          const group = document.querySelector('[data-testid="fx-override-panel"] [role="radiogroup"]');
          if (!group) throw new Error('Missing FxOverridePanel radiogroup');
          const buttons = Array.from(group.querySelectorAll('button'));
          const brokenWords: string[] = [];
          const undersized: string[] = [];
          let checkedWords = 0;
          for (const btn of buttons) {
            const rect = btn.getBoundingClientRect();
            if (rect.width < 43.5 || rect.height < 43.5) {
              undersized.push(`${Math.round(rect.width)}x${Math.round(rect.height)}`);
            }
            const span = btn.querySelector('span');
            const textNode = span?.firstChild;
            if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
              throw new Error('Missing label text node inside SegmentedControl button');
            }
            const text = textNode.textContent || '';
            const range = document.createRange();
            let cursor = 0;
            for (const word of text.split(/\s+/)) {
              const start = text.indexOf(word, cursor);
              if (start === -1) continue;
              const end = start + word.length;
              cursor = end;
              if (word.length <= 1) continue;
              checkedWords += 1;
              range.setStart(textNode, start);
              range.setEnd(textNode, end);
              const rects = Array.from(range.getClientRects()).filter(
                (r) => r.width > 0.5 && r.height > 0.5,
              );
              if (rects.length > 1) {
                const tops = rects.map((r) => r.top);
                if (Math.max(...tops) - Math.min(...tops) > 4) {
                  brokenWords.push(word);
                }
              }
            }
          }
          const groupOverflow = group.scrollWidth - group.clientWidth;
          const docOverflow = document.documentElement.scrollWidth - window.innerWidth;

          // Also verify WCAG text resize (150% and 200% root font size) wraps cleanly without horizontal overflow
          document.documentElement.style.fontSize = '24px';
          const enlarged150GroupOverflow = group.scrollWidth - group.clientWidth;
          const enlarged150DocOverflow = document.documentElement.scrollWidth - window.innerWidth;
          document.documentElement.style.fontSize = '32px';
          const enlarged200GroupOverflow = group.scrollWidth - group.clientWidth;
          const enlarged200DocOverflow = document.documentElement.scrollWidth - window.innerWidth;
          document.documentElement.style.fontSize = '';

          return {
            docOverflow,
            groupOverflow,
            enlarged150GroupOverflow,
            enlarged150DocOverflow,
            enlarged200GroupOverflow,
            enlarged200DocOverflow,
            buttonCount: buttons.length,
            checkedWords,
            brokenWords,
            undersized,
          };
        });

        expect(audit.buttonCount, `FX mode count (${locale} ${width}px)`).toBe(3);
        expect(audit.checkedWords, `words inspected (${locale} ${width}px)`).toBeGreaterThanOrEqual(5);
        expect(audit.docOverflow, `scrollWidth overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.groupOverflow, `control internal overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.enlarged150DocOverflow, `150% text page overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.enlarged150GroupOverflow, `150% text control overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.enlarged200DocOverflow, `200% text page overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.enlarged200GroupOverflow, `200% text control overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.undersized, `buttons < 44px (${locale} ${width}px)`).toEqual([]);
        expect(audit.brokenWords, `mid-word split (${locale} ${width}px)`).toEqual([]);
      }
    }
  });
});
