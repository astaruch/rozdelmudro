import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function assertNoOverflowAndTouchTargets(page: Page, label: string) {
  const layoutAudit = await page.evaluate(() => {
    const winW = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - winW;
    let maxRightOverflow = 0;
    for (const el of document.querySelectorAll(
      'header, nav, main, section, form, table, button, input, textarea, select, [role="dialog"]',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.right - winW > maxRightOverflow) {
        maxRightOverflow = Math.ceil(rect.right - winW);
      }
    }

    const undersizedControls: string[] = [];
    for (const ctrl of document.querySelectorAll('button, input, textarea, select, a[href]')) {
      const style = window.getComputedStyle(ctrl);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (ctrl.tagName === 'INPUT' && (ctrl as HTMLInputElement).type === 'checkbox') {
        const labelParent = ctrl.closest('label');
        if (labelParent) {
          const lRect = labelParent.getBoundingClientRect();
          if (lRect.height >= 43.5 && lRect.width >= 43.5) continue;
        }
      }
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

test.describe('Shared Batched AddTripMembersModal — Expense Form & Trip Members', () => {
  test('batch-adds members mid-expense (preserving draft), sets payer from Platil, and adds via Výlet tab at 344px & 393px (Light/Dark + WCAG 2.2 AA)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('rm_locale', 'sk');
      } catch {
        // Ignore storage errors
      }
    });

    await page.setViewportSize({ width: 344, height: 882 });
    await page.goto('./');

    // 1. Create a 2-person trip (Andrej + Tomino)
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Silvester na chate');
    await page.locator('#trip-creator-input').fill('Andrej');
    await page.locator('#trip-members-input').fill('Tomino');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Silvester na chate' })).toBeVisible();

    // 2. Open Add Expense and type draft before adding missing friends
    await page.getByTestId('mobile-fab-add-expense').click();
    await expect(page.getByTestId('expense-form-view')).toBeVisible();
    await page.getByTestId('expense-description-input').fill('Nákup Lidl');
    await page.getByTestId('expense-amount-input').fill('120');

    await assertNoOverflowAndTouchTargets(page, 'Expense Form w/ Add Members triggers (344px Light)');
    await assertWcagAA(page, 'Expense Form w/ Add Members triggers (344px Light)');

    // 3. Open shared modal from Pre koho and batch-add 4 people (+1 duplicate Tomino)
    await page.getByTestId('expense-add-members-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
    await page.getByTestId('add-trip-members-textarea').fill('Katka, Palo, Mišo, Zuzka, tomino');
    await expect(page.getByTestId('add-members-submit-btn')).toContainText('Pridať 4 členov');

    await assertNoOverflowAndTouchTargets(page, 'AddTripMembersModal open (344px Light)');
    await assertWcagAA(page, 'AddTripMembersModal open (344px Light)');

    await page.getByTestId('add-members-submit-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).not.toBeVisible();

    // Draft preserved, all 6 participants checked, equal split updated to 20,00 € each
    await expect(page.getByTestId('expense-description-input')).toHaveValue('Nákup Lidl');
    await expect(page.getByTestId('expense-amount-input')).toHaveValue('120');
    await expect(page.getByTestId('expense-add-members-status')).toContainText(
      'Katka, Palo, Mišo, Zuzka',
    );
    await expect(page.getByRole('checkbox', { name: /Katka/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('checkbox', { name: /Zuzka/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // 4. Add a new payer from the Platil trigger at 393px Dark mode
    await page.setViewportSize({ width: 393, height: 852 });
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await page.getByTestId('expense-payer-add-member-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
    await page.getByTestId('add-trip-members-textarea').fill('Lukáš');
    await expect(page.getByTestId('add-members-set-payer-checkbox')).toBeChecked();
    await assertNoOverflowAndTouchTargets(page, 'AddTripMembersModal Payer (393px Dark)');
    await assertWcagAA(page, 'AddTripMembersModal Payer (393px Dark)');

    await page.getByTestId('add-members-submit-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).not.toBeVisible();
    await expect(page.getByTestId('expense-payer-add-status')).toContainText('Lukáš');

    // Save the expense cleanly
    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();
    await expect(page.getByText('Nákup Lidl')).toBeVisible();

    // 5. Switch to Výlet tab -> TripMembersCard shared modal
    await page.getByRole('navigation').getByRole('button', { name: 'Výlet', exact: true }).click();
    await expect(page.getByTestId('open-add-trip-members-btn')).toBeVisible();
    await page.getByTestId('open-add-trip-members-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
    await page.getByTestId('add-trip-members-textarea').fill('Ema, Jakub');
    await expect(page.getByTestId('add-members-submit-btn')).toContainText('Pridať 2 členov');
    await assertNoOverflowAndTouchTargets(page, 'TripMembersCard AddModal (393px Dark)');
    await assertWcagAA(page, 'TripMembersCard AddModal (393px Dark)');

    await page.getByTestId('add-members-submit-btn').click();
    await expect(page.getByTestId('add-trip-members-modal')).not.toBeVisible();
    await expect(page.getByTestId('trip-members-add-status')).toContainText('Ema, Jakub');
    await expect(
      page.locator('[data-testid^="group-member-row-"]').filter({ hasText: 'Ema' }),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid^="group-member-row-"]').filter({ hasText: 'Jakub' }),
    ).toBeVisible();
  });
});
