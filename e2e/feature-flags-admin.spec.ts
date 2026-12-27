import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function assertNoOverflowAndTouchTargets(page: Page, label: string) {
  const layoutAudit = await page.evaluate(() => {
    const winW = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth - winW;
    let maxRightOverflow = 0;
    for (const el of document.querySelectorAll(
      'header, nav, main, section, form, button, input, select',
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
          `${ctrl.tagName.toLowerCase()}(${Math.round(rect.width)}x${Math.round(rect.height)}):${(ctrl.textContent || '').trim().slice(0, 20)}`,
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
  expect(axe.violations, `WCAG AA violations on ${label}`).toEqual([]);
}

test.describe('Feature Flags, Shareable Variant Links & Top-Bar Admin Console (Spec v2.3)', () => {
  test('exercises 3-tab Admin Console (Flags save + Links generator) and fresh-context &flag_guest=on paste surviving reload (344px WCAG AA)', async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });

    await page.addInitScript(() => {
      window.localStorage.setItem('rm_locale', 'sk');
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_ff_admin'] }),
      );
      if (!window.localStorage.getItem('rm_device_uid')) {
        window.localStorage.setItem('rm_device_uid', 'uid_e2e_ff_admin');
      }
    });

    // 1. Seed a trip as Platform Admin and capture its base invite URL
    await page.goto('./');
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Flags E2E Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Martin');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'Flags E2E Trip' })).toBeVisible();

    await page.getByTestId('mobile-trip-tab-group').click();
    const inviteUrl = await page.getByTestId('settings-invite-url').inputValue();
    expect(inviteUrl).toContain('#/t/');
    expect(inviteUrl).toContain('?k=');

    // 2. Navigate Home -> open Top-Bar Admin Console -> defaults to Flags tab (0 pending approvals)
    await page.goto('./');
    await expect(page.getByTestId('header-admin-btn')).toBeVisible();
    await page.getByTestId('header-admin-btn').click();
    await expect(page.getByTestId('admin-console-view')).toBeVisible();
    await expect(page.getByTestId('admin-feature-flags-panel')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Admin Console Flags Tab (344x882 Light)');
    await assertWcagAA(page, 'Admin Console Flags Tab (344x882 Light)');

    // 3. Toggle guestMode OFF (from default ON) -> switching to Approvals shows dirty `!` cue on Flags tab & preserves draft -> save via diff-aware InlineConfirm
    await expect(page.getByTestId('admin-tab-flags-dirty-cue')).toHaveCount(0);
    await expect(page.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByTestId('admin-flag-guest-mode-switch').click();
    await expect(page.getByTestId('admin-flags-unsaved-badge')).toBeVisible();
    await page.getByTestId('admin-tab-approvals').click();
    await expect(page.getByTestId('admin-tab-flags-dirty-cue')).toBeVisible();
    await page.getByTestId('admin-tab-flags').click();
    await expect(page.getByTestId('admin-tab-flags-dirty-cue')).toHaveCount(0);
    await expect(page.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
      'aria-checked',
      'false',
    );

    await page.getByTestId('admin-flags-save-btn').click();
    await expect(page.getByTestId('admin-flags-confirm-save-btn')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'Admin Flags Diff Confirm (344x882 Light)');
    await assertWcagAA(page, 'Admin Flags Diff Confirm (344x882 Light)');

    await page.getByTestId('admin-flags-confirm-save-btn').click();
    await expect(page.getByTestId('admin-flags-unsaved-badge')).toHaveCount(0);
    await expect(page.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
      'aria-checked',
      'false',
    );

    // 4. Switch to Links tab -> verify all-Global default (#/) & multi-flag Site + Invite generator at 344x882
    await page.getByTestId('admin-tab-links').click();
    await expect(page.getByTestId('admin-share-links-panel')).toBeVisible();
    await expect(page.getByTestId('admin-links-generated-url')).toHaveText(/#\/$/);
    await assertNoOverflowAndTouchTargets(page, 'Admin Share Links Site Tab Default (344x882 Light)');
    await assertWcagAA(page, 'Admin Share Links Site Tab Default (344x882 Light)');

    await page.getByTestId('admin-links-flag-guestMode-on').click();
    await page.getByTestId('admin-links-flag-christmasSnow-on').click();
    await expect(page.getByTestId('admin-links-generated-url')).toHaveText(
      /#\/\?flag_guest=on&flag_snow=on$/,
    );
    await assertNoOverflowAndTouchTargets(page, 'Admin Share Links Multi-Flag Site Tab (344x882 Light)');
    await assertWcagAA(page, 'Admin Share Links Multi-Flag Site Tab (344x882 Light)');

    // Verify selected SegmentedControl opts out of Chromium/Firefox Canvas backplate under forced-colors (P1-B)
    if (browserName === 'chromium' || browserName === 'firefox') {
      await page.emulateMedia({ forcedColors: 'active' });
      const forcedAdjust = await page
        .getByTestId('admin-links-flag-guestMode-on')
        .evaluate((el) => getComputedStyle(el).forcedColorAdjust);
      expect(forcedAdjust).toBe('none');
      await page.emulateMedia({ forcedColors: 'none' });
    }

    await page.getByTestId('admin-links-kind-invite').click();
    await page.getByTestId('admin-links-invite-input').fill(inviteUrl);
    const generatedMultiFlagInviteUrl =
      (await page.getByTestId('admin-links-generated-url').textContent())?.trim() ?? '';
    expect(generatedMultiFlagInviteUrl).toContain('#/t/');
    expect(generatedMultiFlagInviteUrl).toContain('&flag_guest=on&flag_snow=on');
    await assertNoOverflowAndTouchTargets(page, 'Admin Share Links Invite Tab (344x882 Light)');

    // 5. Open generated &flag_guest=on&flag_snow=on invite URL in a fresh visitor state (global flags are OFF, link wins!)
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_ff_fresh_visitor');
      window.sessionStorage.clear();
    });
    await page.goto(generatedMultiFlagInviteUrl);
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    expect(page.url()).not.toContain('?k=');
    expect(page.url()).not.toContain('flag_guest');
    expect(page.url()).not.toContain('flag_snow');
    await expect(page.getByTestId('invite-continue-as-guest-btn')).toBeVisible();
    // Snowfall stays suppressed on tunneled Invite Step 1 (no Profile toggle), while both overrides persist in sessionStorage
    await expect(page.getByTestId('christmas-snowfall-overlay')).toHaveCount(0);
    const storedAfterOpen = await page.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem('rm_flag_url_overrides_v1:/rozdelmudro/') ?? '{}'),
    );
    expect(storedAfterOpen).toEqual({ guestMode: true, christmasSnow: true });

    // Reloading the page preserves both session-scoped overrides without ?k= or flag_* in URL
    await page.reload();
    await expect(page.getByTestId('invite-step1-card')).toBeVisible();
    await expect(page.getByTestId('invite-continue-as-guest-btn')).toBeVisible();
    const storedAfterReload = await page.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem('rm_flag_url_overrides_v1:/rozdelmudro/') ?? '{}'),
    );
    expect(storedAfterReload).toEqual({ guestMode: true, christmasSnow: true });
    await assertNoOverflowAndTouchTargets(
      page,
      'Fresh Visitor Invite Step 1 via &flag_guest=on&flag_snow=on (344x882)',
    );
    await assertWcagAA(page, 'Fresh Visitor Invite Step 1 via &flag_guest=on&flag_snow=on (344x882)');
  });

  test('enforces D10 Scope-Aware Option 2 unsaved-draft guard (dirty Admin Flags warns; hidden ExpenseFormView triggers zero false prompt)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.addInitScript(() => {
      window.localStorage.setItem('rm_locale', 'sk');
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_d10_admin'] }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_d10_admin');
    });

    await page.goto('./');
    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('D10 Guard Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Eva');
    await page.getByTestId('submit-create-trip').click();
    await expect(page.getByRole('heading', { name: 'D10 Guard Trip' })).toBeVisible();

    // 1. Open ExpenseFormView and type an unsaved draft description
    await page.getByTestId('header-add-expense-btn').click();
    const descInput = page.getByTestId('expense-description-input');
    await expect(descInput).toBeVisible();
    await descInput.fill('Večera D10 Draft');

    // 2. Open Desktop top-bar Admin Console (ExpenseFormView stays preserved in background)
    await expect(page.getByTestId('trip-header-admin-btn')).toBeVisible();
    await page.getByTestId('trip-header-admin-btn').click();
    await expect(page.getByTestId('admin-console-view')).toBeVisible();
    await expect(page.getByTestId('admin-feature-flags-panel')).toBeVisible();

    // 3. Clean Admin Console -> clicking <- Back must NOT show a false unsaved-draft prompt for hidden ExpenseFormView!
    await page.getByTestId('account-back-btn').click();
    await expect(page.getByTestId('sw-deeplink-draft-banner')).toHaveCount(0);
    await expect(descInput).toBeVisible();
    await expect(descInput).toHaveValue('Večera D10 Draft');

    // 4. Re-open Admin Console -> dirty the guestMode flag -> switching to Profile triggers D10 non-blocking banner
    await page.getByTestId('trip-header-admin-btn').click();
    await expect(page.getByTestId('admin-feature-flags-panel')).toBeVisible();
    await page.getByTestId('admin-flag-guest-mode-switch').click();
    await expect(page.getByTestId('admin-flags-unsaved-badge')).toBeVisible();

    await page.getByTestId('account-switch-to-profile-btn').click();
    await expect(page.getByTestId('sw-deeplink-draft-banner')).toBeVisible();
    await assertNoOverflowAndTouchTargets(page, 'D10 Unsaved Draft Banner (1280x800)');
    await assertWcagAA(page, 'D10 Unsaved Draft Banner (1280x800)');

    // Stay keeps dirty toggle intact
    await page.getByTestId('sw-deeplink-stay-btn').click();
    await expect(page.getByTestId('sw-deeplink-draft-banner')).toHaveCount(0);
    await expect(page.getByTestId('admin-flag-guest-mode-switch')).toHaveAttribute(
      'aria-checked',
      'false',
    );

    // Clicking <- Back while Flags is dirty warns; Proceed discards Flags draft and restores hidden ExpenseFormView draft!
    await page.getByTestId('account-back-btn').click();
    await expect(page.getByTestId('sw-deeplink-draft-banner')).toBeVisible();
    await page.getByTestId('sw-deeplink-proceed-btn').click();
    await expect(descInput).toBeVisible();
    await expect(descInput).toHaveValue('Večera D10 Draft');
  });

  test('verifies #/?flag_snow=on behind-cards snowfall, one-time notice Turn off persistence, Profile switch, and reduced-motion override across engines (344px WCAG AA)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 344, height: 882 });
    await page.addInitScript(() => {
      window.localStorage.setItem('rm_locale', 'en');
      // Dismiss PWA install guide so snow notice is deterministically visible across iOS WebKit & Chromium
      window.localStorage.setItem('rm_pwa_install_dismissed', '1');
    });

    await page.goto('./#/?flag_snow=on');
    await expect(page.getByTestId('christmas-snow-notice')).toBeVisible();
    await expect(page.getByTestId('christmas-snowfall-overlay')).toBeVisible();
    // flag_snow MUST be stripped from the address bar immediately
    await expect.poll(() => page.url()).not.toContain('flag_snow');
    await assertNoOverflowAndTouchTargets(page, 'Christmas Snow Notice + Overlay (344x882 Light)');
    await assertWcagAA(page, 'Christmas Snow Notice + Overlay (344x882 Light)');

    // Clicking Turn off snow stops snow immediately, hides notice, and beats #/?flag_snow=on on reload
    await page.getByTestId('snow-notice-turn-off-btn').click();
    await expect(page.getByTestId('christmas-snowfall-overlay')).toHaveCount(0);
    await expect(page.getByTestId('christmas-snow-notice')).toHaveCount(0);

    await page.goto('./#/?flag_snow=on');
    await expect(page.getByTestId('header-account-btn')).toBeVisible();
    await expect(page.getByTestId('christmas-snowfall-overlay')).toHaveCount(0);
    await expect(page.getByTestId('christmas-snow-notice')).toHaveCount(0);

    // Open Profile -> Appearance & Language -> toggle Snowfall ON -> live reduced-motion disables it truthfully
    await page.getByTestId('header-account-btn').click();
    const snowSwitch = page.getByTestId('appearance-christmas-snow-switch');
    await expect(snowSwitch).toBeVisible();
    await expect(snowSwitch).toHaveAttribute('aria-checked', 'false');

    await snowSwitch.click();
    await expect(snowSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('christmas-snowfall-overlay')).toBeVisible();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByTestId('christmas-snowfall-overlay')).toHaveCount(0);
    await expect(snowSwitch).toBeDisabled();
    await expect(snowSwitch).toHaveAttribute('aria-checked', 'false');
  });

  test('AdminConsoleView SegmentedControl prevents mid-word breaks under DejaVu Sans at 344px & 393px across SK/CS/EN', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_e2e_ff_admin_seg'] }),
      );
      window.localStorage.setItem('rm_device_uid', 'uid_e2e_ff_admin_seg');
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

    for (const locale of ['sk', 'cs', 'en'] as const) {
      await page.goto('./');
      await page.evaluate((loc) => {
        window.localStorage.setItem('rm_locale', loc);
      }, locale);
      await page.reload();
      await expect(page.getByTestId('header-admin-btn')).toBeVisible();
      await page.getByTestId('header-admin-btn').click();
      await expect(page.getByTestId('admin-console-view')).toBeVisible();

      for (const width of [344, 393]) {
        await page.setViewportSize({ width, height: 882 });
        const audit = await page.evaluate(() => {
          document.documentElement.style.fontSize = '';
          const tablist = document.querySelector('[data-testid="admin-console-view"] [role="tablist"]');
          if (!tablist) throw new Error('Missing AdminConsoleView tablist');
          const buttons = Array.from(tablist.querySelectorAll('button'));
          const brokenWords: string[] = [];
          const undersized: string[] = [];
          let checkedWords = 0;
          for (const btn of buttons) {
            const rect = btn.getBoundingClientRect();
            if (rect.width < 43.5 || rect.height < 43.5) {
              undersized.push(`${Math.round(rect.width)}x${Math.round(rect.height)}`);
            }
            const span = btn.querySelector('span.break-words');
            const textNode = span?.firstChild;
            if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
              throw new Error('Missing label text node inside AdminConsoleView tab');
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
          const groupOverflow = tablist.scrollWidth - tablist.clientWidth;
          const docOverflow = document.documentElement.scrollWidth - window.innerWidth;

          // Verify 150% and 200% text resize wrap cleanly without overflow
          document.documentElement.style.fontSize = '24px';
          const enlarged150GroupOverflow = tablist.scrollWidth - tablist.clientWidth;
          const enlarged150DocOverflow = document.documentElement.scrollWidth - window.innerWidth;
          document.documentElement.style.fontSize = '32px';
          const enlarged200GroupOverflow = tablist.scrollWidth - tablist.clientWidth;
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

        expect(audit.buttonCount, `Admin tab count (${locale} ${width}px)`).toBe(3);
        expect(audit.checkedWords, `words inspected (${locale} ${width}px)`).toBeGreaterThanOrEqual(3);
        expect(audit.docOverflow, `scrollWidth overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.groupOverflow, `tablist internal overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.enlarged150DocOverflow, `150% text page overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.enlarged150GroupOverflow, `150% text tablist overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.enlarged200DocOverflow, `200% text page overflow (${locale} ${width}px)`).toBeLessThanOrEqual(0);
        expect(audit.enlarged200GroupOverflow, `200% text tablist overflow (${locale} ${width}px)`).toBeLessThanOrEqual(1);
        expect(audit.undersized, `buttons < 44px (${locale} ${width}px)`).toEqual([]);
        expect(audit.brokenWords, `mid-word split (${locale} ${width}px)`).toEqual([]);
      }
    }
  });
});
