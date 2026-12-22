import { expect, test } from '@playwright/test';

test.describe('Phase 5 Security Regressions — Bidi/XSS Stripping & Shared-PC Wipe Isolation', () => {
  test('strips Unicode bidi RLO (U+202E) and neutralizes HTML/XSS in expense descriptions, then verifies Shared-PC wipe clears localStorage & IndexedDB', async ({
    page,
  }) => {
    let dialogTriggered = false;
    page.on('dialog', async (dialog) => {
      dialogTriggered = true;
      await dialog.dismiss();
    });

    await page.addInitScript(() => {
      try {
        if (!window.localStorage.getItem('rm_locale')) {
          window.localStorage.setItem('rm_locale', 'sk');
        }
      } catch {
        // Ignore storage errors
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./');

    // 1. Create a local trip
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Security Audit Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin, Eva');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Security Audit Trip' })).toBeVisible();

    const tripHashMatch = page.url().match(/#\/t\/([A-Za-z0-9_-]+)/);
    expect(tripHashMatch, 'Expected active trip URL hash').not.toBeNull();
    const tripId = tripHashMatch![1];

    // 2. Add an expense containing both an HTML/XSS payload and Unicode RLO (`\u202E`)
    await page.getByTestId('header-add-expense-btn').click();
    await expect(page.getByTestId('expense-form-view')).toBeVisible();
    await page
      .getByTestId('expense-description-input')
      .fill('Večera <img src=x onerror=alert(1)> \u202Etest');
    await page.getByTestId('expense-amount-input').fill('24 + 18.50');
    await expect(page.getByTestId('amount-math-preview')).toContainText('42');
    await page.getByTestId('submit-expense-btn').click();
    await expect(page.getByTestId('expenses-view')).toBeVisible();

    const expenseRow = page.locator('[data-testid^="expense-item-"]').first();
    await expect(expenseRow).toBeVisible();
    const renderedText = (await expenseRow.textContent()) ?? '';

    expect(dialogTriggered, 'XSS dialog must never fire').toBe(false);
    expect(await expenseRow.locator('img').count(), 'HTML <img> must not be injected').toBe(0);
    expect(
      renderedText.includes('\u202E'),
      'Unicode bidi override U+202E must be stripped from stored & rendered expense descriptions',
    ).toBe(false);
    expect(renderedText).toContain('Večera <img src=x onerror=alert(1)> test');
    expect(renderedText).toContain('42,50');

    // 3. Trigger Shared-PC Wipe and verify localStorage + IndexedDB are scrubbed
    const preWipeUid = await page.evaluate(() => window.localStorage.getItem('rm_device_uid'));
    await page.getByTestId('trip-header-account-btn').click();
    await expect(page.getByTestId('wipe-device-cache')).toBeVisible();
    await page.getByTestId('wipe-device-cache').click();
    await expect(page.getByTestId('wipe-confirm-box')).toBeVisible();
    await page.getByTestId('confirm-wipe-device-btn').click();
    await expect(page.getByTestId('toggle-create-trip')).toBeVisible();

    const postWipeStorage = await page.evaluate(async (oldUid) => {
      const remainingSensitiveKeys = Object.keys(window.localStorage).filter(
        (k) =>
          k.startsWith('rm_invite_') ||
          k.startsWith('rm_saved_payments_') ||
          k.startsWith('rm_push_') ||
          k === 'rm_display_name',
      );
      const nextUid = window.localStorage.getItem('rm_device_uid');
      const reusedOldUid = Boolean(oldUid && nextUid === oldUid);

      let remainingTripCount = 0;
      let remainingFirebaseDbs: string[] = [];
      if (typeof indexedDB.databases === 'function') {
        const dbs = await indexedDB.databases();
        remainingFirebaseDbs = dbs
          .map((d) => d.name ?? '')
          .filter((name) => name.startsWith('firebase') || name.startsWith('fcm_'));
        if (dbs.some((d) => d.name === 'rozdelmudro_local_store')) {
          remainingTripCount = await new Promise<number>((resolve) => {
            const req = indexedDB.open('rozdelmudro_local_store');
            req.onerror = () => resolve(0);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('trips')) {
                db.close();
                resolve(0);
                return;
              }
              const tx = db.transaction('trips', 'readonly');
              const countReq = tx.objectStore('trips').count();
              countReq.onsuccess = () => {
                db.close();
                resolve(countReq.result);
              };
              countReq.onerror = () => {
                db.close();
                resolve(0);
              };
            };
          });
        }
      }
      return { remainingSensitiveKeys, reusedOldUid, remainingTripCount, remainingFirebaseDbs };
    }, preWipeUid);

    expect(postWipeStorage.remainingSensitiveKeys).toEqual([]);
    expect(postWipeStorage.reusedOldUid, 'Previous anonymous device UID must not survive wipe').toBe(
      false,
    );
    expect(postWipeStorage.remainingTripCount, 'Local IndexedDB trips store must be empty').toBe(0);
    expect(postWipeStorage.remainingFirebaseDbs).toEqual([]);

    // 4. Direct navigation to the previous trip ID without ?k= must leak zero trip data
    await page.goto(`./#/t/${tripId}`);
    await page.waitForTimeout(300);
    const bodyText = (await page.locator('body').textContent()) ?? '';
    expect(bodyText).not.toContain('Security Audit Trip');
    expect(bodyText).not.toContain('Večera');
    expect(bodyText).not.toContain('42,50');
  });
});
