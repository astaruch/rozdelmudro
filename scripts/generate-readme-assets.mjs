#!/usr/bin/env node
/**
 * scripts/generate-readme-assets.mjs
 *
 * Deterministic Hardware-Framed Screenshot Studio for RozdelMúdro v3:
 *  - Boots a local `vite preview` server over `./dist` (`127.0.0.1:4179`) with blanked
 *    Firebase env vars so `.env.local` never leaks cloud mode into screenshots.
 *  - Uses Playwright (`chromium`) at HiDPI scale factors (`2x` / `3x`) to capture real,
 *    live application views with realistic OS scaling so UI typography stays crisp and
 *    readable inside GitHub's README column:
 *      1. Galaxy Z Fold (Folded Cover `344x882` @ 2x)  — Dark Mode · English
 *      2. Dell XPS FullHD Notebook (`1180x738` @ 2x)   — Dark Mode · English
 *      3. 4K UHD Monitor (`1280x720` @ 3x = `3840x2160`) — Light Mode · English
 *      4. iPad Mini (`744x1133` @ 2x)                  — Light Mode · Slovak
 *      5. iPhone 18 Pro (`402x874` @ 3x = `1206x2622`) — Light Mode · Slovak
 *      6. Illustrated iOS Safari & Android Chrome PWA Install Step Panels — Light Mode · English
 *  - Composes a zero-overlap 2-row 5-device hero (`00-hero-devices.webp`: desktops on Row 1,
 *    handhelds & tablet on Row 2) plus paired phone feature shots and tight PWA step cards,
 *    encoding optimized `.webp` images via Chromium's native Skia WebP encoder.
 *  - Uses strictly allowlisted synthetic test fixtures (`SK3112000000198742637541`,
 *    `+41791234567`) verified by `npm run check:pii`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const ROOT_DIR = resolve(process.cwd());
const OUT_DIR = resolve(ROOT_DIR, 'docs/screenshots');
const PREVIEW_PORT = 4179;
const BASE_PATH = '/rozdelmudro/';
const SERVER_URL = `http://127.0.0.1:${PREVIEW_PORT}${BASE_PATH}`;

async function waitForHttpReady(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until preview server binds
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function startPreviewServer() {
  return spawn(
    process.execPath,
    [
      resolve(ROOT_DIR, 'node_modules/vite/bin/vite.js'),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        VITE_BASE_PATH: BASE_PATH,
        VITE_FIREBASE_API_KEY: '',
        VITE_FIREBASE_PROJECT_ID: '',
        VITE_FIREBASE_APP_ID: '',
      },
    },
  );
}

function toDataUriPng(buf) {
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function pngBufferToWebpBuffer(compositorPage, pngBuf, quality = 0.92) {
  const dataUri = toDataUriPng(pngBuf);
  const webpBase64 = await compositorPage.evaluate(
    async ({ src, q }) => {
      const img = new Image();
      img.decoding = 'sync';
      await new Promise((res, rej) => {
        img.onload = () => res();
        img.onerror = (err) => rej(err);
        img.src = src;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const outUrl = canvas.toDataURL('image/webp', q);
      return outUrl.replace(/^data:image\/webp;base64,/, '');
    },
    { src: dataUri, q: quality },
  );
  return Buffer.from(webpBase64, 'base64');
}

/**
 * Installs deterministic clock (`09:41` local time matching device status bars) and
 * sandbox-safe `navigator.onLine` control before app boot.
 */
function buildDeterministicInitScript() {
  return ({ loc, thm, syncHhMm, iosGuide }) => {
    try {
      Date.prototype.getHours = () => 9;
      Date.prototype.getMinutes = () => 41;
      window.__rmForceOffline = false;
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        get: () => !window.__rmForceOffline,
      });
      window.localStorage.setItem('rm_locale', loc);
      window.localStorage.setItem('rm_theme', thm);
      window.localStorage.setItem('rm_last_sync_hhmm', syncHhMm);
      if (iosGuide) {
        window.localStorage.removeItem('rm_pwa_install_dismissed');
        window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
      } else {
        window.localStorage.setItem('rm_pwa_install_dismissed', '1');
      }
    } catch {
      // Ignore storage errors
    }
  };
}

/**
 * Captures all raw screens for the curated EN + SK Dark/Light showcase:
 *  - Fold (Dark EN): Math Entry + Offline Ski-Slope Outbox
 *  - Dell XPS (Dark EN): 2-Column Multi-Currency Expenses + Activity History
 *  - 4K Monitor (Light EN): 10-Member Group Balances & Settlements (`1280x720 @ 3x` = `3840x2160`)
 *  - iPad Mini (Light SK): Štatistiky (`744x1133 @ 2x`)
 *  - iPhone 18 Pro (Light SK): Global Payment Setup + PAY by square / Revolut / TWINT Modal (`402x874 @ 3x`)
 *  - PWA Guides (Light EN): Tight iOS Safari & Android Chrome step-by-step illustrated panels
 */
async function captureAllRawScreens(browser) {
  const raw = {};

  // ---------------------------------------------------------------------------
  // 1. Galaxy Z Fold (`344x882` @ 2x, Dark Mode, English): Math Form + Offline Outbox
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 344, height: 882 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'en',
      thm: 'dark',
      syncHhMm: '09:41',
      iosGuide: false,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });

    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('High Tatras Ski Trip');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Barbora, Michal, Diana');
    await page.getByTestId('submit-create-trip').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // Open Add Expense -> create `Car 1` subgroup + inline math `24+18.50+12`
    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-form-view').waitFor({ state: 'visible' });

    await page.getByRole('checkbox', { name: /Diana/ }).click();
    await page.getByTestId('inline-add-subgroup-toggle').click();
    await page.getByTestId('inline-subgroup-name').fill('Car 1');
    await page.getByTestId('inline-save-subgroup').click();

    await page.getByTestId('expense-description-input').fill('Mountain hut dinner + drinks');
    await page.getByTestId('expense-amount-input').fill('24+18.50+12');
    await page.getByTestId('amount-math-preview').waitFor({ state: 'visible' });

    // Subtle vertical tightening on the form only during capture so `Car 1 (3)` + `+ New group`
    // sit cleanly inside the 882px cover screen with comfortable clearance above the gesture bar
    const mathFormStyle = await page.addStyleTag({
      content: `
        main { padding-top: 0.25rem !important; }
        [data-testid="expense-form-view"] {
          padding-top: 0 !important;
          padding-bottom: 0.5rem !important;
        }
        [data-testid="expense-form-view"] form {
          padding: 0.4rem 0.7rem !important;
        }
        [data-testid="expense-form-view"] form label {
          margin-bottom: 0.08rem !important;
        }
        [data-testid="expense-form-view"] > :not([hidden]) ~ :not([hidden]),
        [data-testid="expense-form-view"] form > :not([hidden]) ~ :not([hidden]),
        [data-testid="expense-form-view"] .space-y-4 > :not([hidden]) ~ :not([hidden]),
        [data-testid="expense-form-view"] .space-y-3\\.5 > :not([hidden]) ~ :not([hidden]),
        [data-testid="expense-form-view"] .space-y-3 > :not([hidden]) ~ :not([hidden]),
        [data-testid="expense-form-view"] .space-y-2\\.5 > :not([hidden]) ~ :not([hidden]) {
          margin-top: 0.28rem !important;
        }
      `,
    });
    await page.evaluate(() => window.scrollTo(0, 0));

    raw.foldMathDarkEn = await page.screenshot({ type: 'png' });
    await mathFormStyle.evaluate((el) => el.remove());

    // Submit first expense online, then switch to Offline Ski-Slope mode (last synced at 09:38, now 9:41 offline)!
    await page.getByTestId('submit-expense-btn').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    await context.setOffline(true);
    await page.evaluate(() => {
      window.localStorage.setItem('rm_last_sync_hhmm', '09:38');
      window.__rmForceOffline = true;
      window.dispatchEvent(new Event('offline'));
    });

    for (const [desc, amt] of [
      ['Slope hut lunch (zero signal)', '68'],
      ['Afternoon strudel & tea', '19.60'],
    ]) {
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill(desc);
      await page.getByTestId('expense-amount-input').fill(amt);
      await page.getByTestId('submit-expense-btn').click();
      await page.getByTestId('expenses-view').waitFor({ state: 'visible' });
    }

    const dismissMissingPay = page.getByTestId('trip-missing-payment-dismiss');
    if ((await dismissMissingPay.count()) > 0) {
      await dismissMissingPay.click();
    }

    await page.locator('[data-testid^="toggle-expense-row-"]').first().click();
    await page.evaluate(() => window.scrollTo(0, 0));

    raw.foldOfflineDarkEn = await page.screenshot({ type: 'png' });
    await context.close();
  }

  // ---------------------------------------------------------------------------
  // 2. Dell XPS (`1180x738` @ 2x Dark EN) & 4K Monitor (`1280x720` @ 3x = `3840x2160` Light EN)
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'en',
      thm: 'light',
      syncHhMm: '09:41',
      iosGuide: false,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });
    await page.addStyleTag({
      content:
        '[data-testid="demo-readonly-banner"], [data-testid="payment-demo-qr-warning"] { display: none !important; }',
    });

    await page.getByTestId('open-demo-trip-card').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // 4K UHD Monitor (`1280x720` logical @ `3x` = exact `3840x2160` physical pixels, Light Mode, English)
    await page.getByTestId('trip-tab-balances').click();
    await page.getByTestId('balances-view').waitFor({ state: 'visible' });
    await page.evaluate(() => window.scrollTo(0, 0));
    raw.monitor4kLightEn = await page.screenshot({ type: 'png' });

    // Switch to Dark Mode for Dell XPS Notebook (`1180x738`, Dark Mode, English)
    await page.getByTestId('trip-header-account-btn').click();
    await page.getByTestId('theme-btn-dark').click();
    await page.getByTestId('account-back-btn').click();

    await page.setViewportSize({ width: 1180, height: 738 });
    await page.getByTestId('trip-tab-expenses').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });
    await page.getByTestId('toggle-expenses-more-btn').click();
    await page.getByTestId('toggle-activity-log-btn').click();
    await page.getByTestId('activity-log-panel').waitFor({ state: 'visible' });
    await page.locator('[data-testid^="toggle-expense-row-"]').nth(1).click();
    await page.evaluate(() => window.scrollTo(0, 0));

    raw.laptopDarkEn = await page.screenshot({ type: 'png' });
    await context.close();
  }

  // ---------------------------------------------------------------------------
  // 3. iPad Mini (`744x1133` @ 2x, Light Mode, Slovak): Štatistiky
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 744, height: 1133 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'sk',
      thm: 'light',
      syncHhMm: '09:41',
      iosGuide: false,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });
    await page.addStyleTag({
      content:
        '[data-testid="demo-readonly-banner"], [data-testid="payment-demo-qr-warning"] { display: none !important; }',
    });

    await page.getByTestId('open-demo-trip-card').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });
    await page.getByTestId('trip-tab-stats').click();
    await page.getByTestId('stats-view').waitFor({ state: 'visible' });
    await page.evaluate(() => window.scrollTo(0, 0));

    raw.ipadStatsLightSk = await page.screenshot({ type: 'png' });
    await context.close();
  }

  // ---------------------------------------------------------------------------
  // 4. iPhone 18 Pro (`402x874` @ 3x = `1206x2622`, Light Mode, Slovak): Payment Setup + PAY by square QR Modal
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 402, height: 874 },
      deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'sk',
      thm: 'light',
      syncHhMm: '09:41',
      iosGuide: false,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });

    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Skitrip Vysoké Tatry');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Barbora, Michal, Diana');
    await page.getByTestId('submit-create-trip').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // Add a shared expense so Michal owes Adam ~40 EUR
    await page.getByTestId('mobile-header-add-expense-btn').click();
    await page.getByTestId('expense-description-input').fill('Chata ubytovanie + skipasy');
    await page.getByTestId('expense-amount-input').fill('160.28');
    await page.getByTestId('submit-expense-btn').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // Open Profile (`Profil`) -> expand empty Wallet & save Global Default Payment Details (`IBAN`, `Revolut`, `TWINT`)
    await page.getByTestId('mobile-trip-header-account-btn').click();
    const setupPaymentsBtn = page.getByTestId('wallet-setup-payments-btn');
    if ((await setupPaymentsBtn.count()) > 0) {
      await setupPaymentsBtn.click();
    }
    const globalIbanInput = page.locator('#global-payment-iban-input');
    await globalIbanInput.waitFor({ state: 'visible' });

    await globalIbanInput.fill('SK31 1200 0000 1987 4263 7541');
    await page.getByTestId('global-payment-holder-input').fill('Adam Demo');
    await page.getByTestId('global-payment-revtag-input').fill('@adam_tatry');
    await page.getByTestId('global-payment-twint-input').fill('+41791234567');
    await page.getByTestId('save-global-payments-btn').click();
    await page.getByTestId('global-payment-notice').waitFor({ state: 'visible' });

    // Scroll cleanly so the 4B Apple-Wallet Global Payment Summary card fills the iPhone 18 Pro screen nicely
    await page.evaluate(() => {
      const card = document.querySelector('[data-testid="global-payment-settings-card"]');
      if (card) {
        const top = Math.max(0, card.getBoundingClientRect().top + window.scrollY - 2);
        window.scrollTo(0, top + 16);
      }
    });

    raw.iphone18PaySetupSk = await page.screenshot({ type: 'png' });

    // Switch to Michal via invite link -> open Adam's PAY by square + Revolut + TWINT modal
    await page.getByTestId('account-back-btn').click();
    await page.getByTestId('mobile-trip-tab-group').click();
    const inviteInput = page.getByTestId('settings-invite-url');
    await inviteInput.waitFor({ state: 'visible' });
    const inviteUrl = await inviteInput.inputValue();

    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_screenshot_michal_18pro');
    });
    await page.goto(inviteUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('invite-join-view').waitFor({ state: 'visible' });
    await page
      .locator('[data-testid^="invite-member-"]')
      .filter({ hasText: 'Michal' })
      .click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    await page.getByTestId('mobile-trip-tab-balances').click();
    await page.getByTestId('balances-view').waitFor({ state: 'visible' });
    await page.locator('[data-testid^="pay-transfer-"]').first().click();
    const paymentModal = page.getByTestId('payment-modal');
    await paymentModal.waitFor({ state: 'visible' });
    await page.getByTestId('payment-qr-img').waitFor({ state: 'visible' });

    // Gently compact modal vertical rhythm so PAY by square QR, Revolut, and TWINT details
    // (+41 number and payment note) sit cleanly visible above the sticky footer
    await page.addStyleTag({
      content: `
        [data-testid="payment-modal"] > div { padding: 0.45rem 0.7rem !important; }
        [data-testid="payment-modal"] .space-y-3\\.5 > :not(:last-child) { margin-bottom: 0.35rem !important; }
        [data-testid="payment-section-iban"], [data-testid="payment-section-revolut"], [data-testid="payment-section-twint"] {
          padding: 0.42rem 0.55rem !important;
        }
        [data-testid="payment-section-iban"] > :not(:last-child),
        [data-testid="payment-section-iban"] [role="tabpanel"] > :not(:last-child),
        [data-testid="payment-section-revolut"] > :not(:last-child),
        [data-testid="payment-section-twint"] > :not(:last-child) {
          margin-bottom: 0.25rem !important;
        }
        [data-testid="payment-section-iban"] dl,
        [data-testid="payment-section-twint"] dl {
          line-height: 1.25 !important;
        }
        [data-testid="payment-copy-iban"],
        [data-testid="payment-copy-amount"],
        [data-testid="payment-copy-note"],
        [data-testid="payment-twint-copy-phone"],
        [data-testid="payment-twint-copy-amount"],
        [data-testid="payment-twint-copy-note"],
        [data-testid="payment-revolut-link"] {
          padding-top: 0.25rem !important;
          padding-bottom: 0.25rem !important;
          padding-left: 0.5rem !important;
          padding-right: 0.5rem !important;
          min-height: 32px !important;
        }
        [data-testid="payment-qr-img"] { width: 84px !important; height: 84px !important; }
      `,
    });

    raw.iphone18QrModalSk = await page.screenshot({ type: 'png' });
    await context.close();
  }

  // ---------------------------------------------------------------------------
  // 4b. iPhone 18 Pro (`402x874` @ 3x, Light Mode, English): 2-Step Onboarding Invite Flow
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 402, height: 874 },
      deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'en',
      thm: 'light',
      syncHhMm: '09:41',
      iosGuide: false,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });

    await page.getByTestId('toggle-create-trip').click();
    await page.locator('#trip-name-input').fill('Skitrip High Tatras');
    await page.locator('#trip-creator-input').fill('Adam');
    await page.locator('#trip-members-input').fill('Barbora, Michal, Diana, Peter');
    await page.getByTestId('submit-create-trip').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // Lock Adam with a 4-digit Entry PIN and grab the invite link
    await page.getByTestId('mobile-trip-tab-group').click();
    await page.getByTestId('trip-pin-disclosure-summary').click();
    await page.getByTestId('member-pin-input').fill('1234');
    await page.getByTestId('enable-pin-btn').click();
    await page.getByTestId('disable-pin-btn').waitFor({ state: 'visible' });

    const inviteInput = page.getByTestId('settings-invite-url');
    await inviteInput.waitFor({ state: 'visible' });
    const inviteUrl = await inviteInput.inputValue();

    // Have Barbora claim her slot so Step 2 shows M1 social proof + both locked (Adam) and unlocked (Barbora) rows
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_screenshot_onboarding_barbora');
    });
    await page.goto(inviteUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('invite-join-view').waitFor({ state: 'visible' });
    await page
      .locator('[data-testid^="invite-member-"]')
      .filter({ hasText: 'Barbora' })
      .click();
    await page.getByTestId('invite-step2-submit-btn').click();
    await page.getByTestId('expenses-view').waitFor({ state: 'visible' });

    // Switch to a fresh visitor with cloud-auth onboarding enabled -> captures default ON 3-level Guest Mode Step 1 & Step 2 (C1/M1/M2)
    await page.evaluate(() => {
      window.localStorage.setItem('rm_device_uid', 'uid_screenshot_onboarding_visitor');
      window.localStorage.setItem(
        'rm_local_approval_gate_v1',
        JSON.stringify({ enabled: true, platformAdminUids: ['uid_screenshot_onboarding_admin'] }),
      );
      window.sessionStorage.clear();
    });
    await page.goto(inviteUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('invite-step1-card').waitFor({ state: 'visible' });
    await page.evaluate(() => window.scrollTo(0, 0));
    raw.iphone18InviteStep1En = await page.screenshot({ type: 'png' });

    // Create synthetic email account -> select Michal so Step 2 showcases selected card + sticky CTA + M1/M2
    await page.getByTestId('auth-tab-create').click();
    await page.getByTestId('account-email-input').fill('michal@example.com');
    await page.getByTestId('account-password-input').fill('SyntheticPass1234!');
    await page.getByTestId('auth-email-submit-btn').click();
    await page.getByTestId('invite-step2-member-form').waitFor({ state: 'visible' });
    await page
      .locator('[data-testid^="invite-member-"]')
      .filter({ hasText: 'Michal' })
      .click();
    await page.evaluate(() => window.scrollTo(0, 0));
    raw.iphone18InviteStep2En = await page.screenshot({ type: 'png' });
    await context.close();
  }

  // ---------------------------------------------------------------------------
  // 5. PWA Visual Install Step Panels (Light Mode, English — cropped to 3-step panel, no duplicate modal chrome)
  // ---------------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 820, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.addInitScript(buildDeterministicInitScript(), {
      loc: 'en',
      thm: 'light',
      syncHhMm: '09:41',
      iosGuide: true,
    });

    await page.goto(SERVER_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('pwa-open-guide-btn').click();
    const modal = page.getByTestId('pwa-install-guide-modal');
    await modal.waitFor({ state: 'visible' });

    // Frame the active tabpanel cleanly so the 3 illustrated SVG step cards render large and crisp on GitHub
    // without repeating the modal title, tabs, or close footer under README headings
    await page.addStyleTag({
      content: `
        header, main, [data-testid="pwa-ios-guide"] { visibility: hidden !important; }
        [data-testid="pwa-install-guide-backdrop"] { background: transparent !important; }
        [data-testid="pwa-install-guide-modal"] { border: none !important; box-shadow: none !important; background: transparent !important; max-height: none !important; }
        [data-testid="pwa-guide-panel-ios"], [data-testid="pwa-guide-panel-android"] {
          background: #ffffff !important;
          padding: 16px !important;
          border-radius: 12px !important;
          border: 1px solid #cbd5e1 !important;
        }
      `,
    });

    const iosPanel = page.getByTestId('pwa-guide-panel-ios');
    await iosPanel.waitFor({ state: 'visible' });
    raw.pwaGuideIosEn = await iosPanel.screenshot({ type: 'png', omitBackground: true });

    await page.getByTestId('pwa-guide-tab-android').click();
    const androidPanel = page.getByTestId('pwa-guide-panel-android');
    await androidPanel.waitFor({ state: 'visible' });
    raw.pwaGuideAndroidEn = await androidPanel.screenshot({ type: 'png', omitBackground: true });

    await context.close();
  }

  return raw;
}

/**
 * Samsung Galaxy Z Fold (Folded Cover · 344×882 · Dark Mode):
 *  - Asymmetrical foldable silhouette:
 *    - Left brushed-titanium vertical hinge spine + visible stacked back half seam
 *    - Squared inner-left corners + rounded outer-right corners
 *    - Right-edge Volume rocker + flat Side fingerprint/power button
 *    - Edge-to-edge 22.1:9 screen with matching `#14532d` Dark green status strip + tiny Infinity-O camera dot
 *    - Shows `5G ▮` when online or airplane icon + `—` when `offline: true`
 */
function renderGalaxyFoldHtml({ imgUri, screenWidthPx, offline = false }) {
  const scale = screenWidthPx / 344;
  const screenH = Math.round(882 * scale);
  const statusH = Math.max(18, Math.round(24 * scale));
  const totalScreenH = screenH + statusH;
  const bezelTopBottom = Math.max(6, Math.round(8 * scale));
  const bezelLeft = Math.max(5, Math.round(6 * scale));
  const bezelRight = Math.max(6, Math.round(8 * scale));
  const hingeW = Math.max(8, Math.round(10 * scale));
  const backPeekW = Math.max(4, Math.round(5 * scale));
  const outerRightR = Math.max(16, Math.round(22 * scale));
  const innerRightR = Math.max(12, Math.round(16 * scale));
  const holeD = Math.max(6, Math.round(8 * scale));
  const fontPx = Math.max(8.5, +(10.5 * scale).toFixed(1));
  const badgeFontPx = Math.max(7.5, +(fontPx * 0.9).toFixed(1));
  const planePx = Math.max(9, Math.round(11 * scale));
  const gestureW = Math.round(screenWidthPx * 0.34);

  const volTop = Math.round(totalScreenH * 0.2);
  const volH = Math.max(36, Math.round(56 * scale));
  const pwrTop = Math.round(totalScreenH * 0.34);
  const pwrH = Math.max(24, Math.round(36 * scale));

  const rightStatusHtml = offline
    ? `<span style="display:inline-flex;align-items:center;gap:3px;font-size:${badgeFontPx}px;opacity:0.92;">
        <svg viewBox="0 0 24 24" width="${planePx}" height="${planePx}" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z"/></svg>
        <span>—</span>
      </span>`
    : `<span style="display:inline-flex;align-items:center;gap:4px;font-size:${badgeFontPx}px;">5G ▮</span>`;

  return `
    <div style="position:relative;display:inline-flex;align-items:stretch;filter:drop-shadow(0 20px 34px rgba(2,6,23,0.34)) drop-shadow(0 4px 10px rgba(2,6,23,0.18));">
      <!-- Left metallic Z Fold hinge spine -->
      <div style="width:${hingeW}px;margin:2px 0;border-radius:5px 0 0 5px;background:linear-gradient(90deg,#475569 0%,#94a3b8 38%,#cbd5e1 58%,#334155 100%);border:1px solid #64748b;border-right:none;position:relative;">
        <div style="position:absolute;top:14%;bottom:14%;left:38%;width:1px;background:rgba(255,255,255,0.45);"></div>
      </div>

      <!-- Peeking folded back-half layer + seam -->
      <div style="width:${backPeekW}px;margin:1px 0;background:linear-gradient(90deg,#090d14 0%,#334155 65%,#020617 100%);border-top:1px solid #64748b;border-bottom:1px solid #64748b;"></div>

      <!-- Front cover half (asymmetrical: sharp left hinge edge, rounded right outer edge) -->
      <div style="position:relative;padding:${bezelTopBottom}px ${bezelRight}px ${bezelTopBottom}px ${bezelLeft}px;border-radius:3px ${outerRightR}px ${outerRightR}px 3px;background:linear-gradient(145deg,#1e293b 0%,#090d14 55%,#1e293b 100%);border:1.5px solid #94a3b8;border-left:1px solid #475569;">
        <!-- Right-edge Volume Rocker + Flat Fingerprint Power Button -->
        <div style="position:absolute;right:-3.5px;top:${volTop}px;width:3px;height:${volH}px;border-radius:0 2px 2px 0;background:linear-gradient(180deg,#cbd5e1,#64748b);border:0.5px solid #475569;border-left:none;"></div>
        <div style="position:absolute;right:-3px;top:${pwrTop}px;width:2.5px;height:${pwrH}px;border-radius:0 2px 2px 0;background:linear-gradient(180deg,#94a3b8,#475569);border:0.5px solid #334155;border-left:none;"></div>

        <!-- Edge-to-edge 22.1:9 OLED Cover Screen -->
        <div style="position:relative;width:${screenWidthPx}px;height:${totalScreenH}px;border-radius:2px ${innerRightR}px ${innerRightR}px 2px;overflow:hidden;background:#0f1310;display:flex;flex-direction:column;">
          <!-- Seamless OneUI status bar matching Dark header (#14532d) + Infinity-O camera punch-hole -->
          <div style="position:relative;height:${statusH}px;background:#14532d;color:#f0fdf4;display:flex;align-items:center;justify-content:space-between;padding:0 ${Math.round(10 * scale)}px;font-size:${fontPx}px;font-weight:600;letter-spacing:0.01em;flex-shrink:0;">
            <span>9:41</span>
            <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:${holeD}px;height:${holeD}px;border-radius:999px;background:#030712;box-shadow:inset 0 0 0 1.2px #1e293b,0 0 0 0.8px rgba(255,255,255,0.16);"></div>
            ${rightStatusHtml}
          </div>

          <!-- App viewport -->
          <img src="${imgUri}" style="display:block;width:${screenWidthPx}px;height:${screenH}px;object-fit:cover;object-position:top center;" />

          <!-- Android bottom gesture pill -->
          <div style="position:absolute;bottom:${Math.max(4, Math.round(5 * scale))}px;left:50%;transform:translateX(-50%);width:${gestureW}px;height:${Math.max(3, Math.round(3.5 * scale))}px;border-radius:999px;background:rgba(243,244,246,0.55);"></div>
        </div>
      </div>
    </div>
  `;
}

/**
 * iPhone 18 Pro (`402×874` · Light Mode):
 *  - Deeply rounded super-ellipse Natural Titanium outer rim + ultra-thin black OLED border
 *  - Left Action + Volume Up + Volume Down buttons; Right Power + lower Camera Control button
 *  - True edge-to-edge screen with compact iPhone 18 Pro Dynamic Island floating inside a
 *    matching status strip (`statusBg`) + bottom iOS Home Indicator pill
 */
function renderIphone18ProHtml({ imgUri, screenWidthPx, statusBg = '#ffffff', statusFg = '#0f172a' }) {
  const scale = screenWidthPx / 402;
  const screenH = Math.round(874 * scale);
  const statusH = Math.max(24, Math.round(32 * scale));
  const totalScreenH = screenH + statusH;
  const titaniumRim = Math.max(3, Math.round(3.5 * scale));
  const blackBezel = Math.max(4, Math.round(5.5 * scale));
  const outerR = Math.max(34, Math.round(50 * scale));
  const midR = outerR - titaniumRim;
  const innerR = Math.max(26, midR - blackBezel);

  // Compact iPhone 18 Pro Dynamic Island (~25% narrower than 15 Pro)
  const islandW = Math.max(54, Math.round(78 * scale));
  const islandH = Math.max(15, Math.round(21 * scale));
  const lensD = Math.max(5, Math.round(7 * scale));
  const fontPx = Math.max(9.5, +(12 * scale).toFixed(1));
  const homeBarW = Math.round(screenWidthPx * 0.36);

  const actionTop = Math.round(totalScreenH * 0.16);
  const vol1Top = Math.round(totalScreenH * 0.23);
  const vol2Top = Math.round(totalScreenH * 0.31);
  const pwrTop = Math.round(totalScreenH * 0.26);
  const camCtrlTop = Math.round(totalScreenH * 0.62);

  return `
    <div style="position:relative;display:inline-block;padding:${titaniumRim}px;border-radius:${outerR}px;background:linear-gradient(135deg,#d6d3d1 0%,#78716c 28%,#e7e5e4 52%,#57534e 78%,#a8a29e 100%);box-shadow:0 22px 42px rgba(2,6,23,0.30),0 4px 12px rgba(2,6,23,0.14),inset 0 0 0 0.8px rgba(255,255,255,0.65);">
      <!-- Left-side Action + Volume Up + Volume Down buttons -->
      <div style="position:absolute;left:-3px;top:${actionTop}px;width:3px;height:${Math.max(14, Math.round(20 * scale))}px;border-radius:2px 0 0 2px;background:linear-gradient(180deg,#d6d3d1,#78716c);"></div>
      <div style="position:absolute;left:-3.5px;top:${vol1Top}px;width:3.5px;height:${Math.max(26, Math.round(38 * scale))}px;border-radius:2px 0 0 2px;background:linear-gradient(180deg,#d6d3d1,#78716c);"></div>
      <div style="position:absolute;left:-3.5px;top:${vol2Top}px;width:3.5px;height:${Math.max(26, Math.round(38 * scale))}px;border-radius:2px 0 0 2px;background:linear-gradient(180deg,#d6d3d1,#78716c);"></div>

      <!-- Right-side Power button + lower-right recessed Camera Control button -->
      <div style="position:absolute;right:-3.5px;top:${pwrTop}px;width:3.5px;height:${Math.max(38, Math.round(56 * scale))}px;border-radius:0 2px 2px 0;background:linear-gradient(180deg,#d6d3d1,#78716c);"></div>
      <div style="position:absolute;right:-2px;top:${camCtrlTop}px;width:2px;height:${Math.max(28, Math.round(42 * scale))}px;border-radius:0 1.5px 1.5px 0;background:linear-gradient(180deg,#a8a29e,#57534e);"></div>

      <!-- Ultra-thin inner black glass border -->
      <div style="padding:${blackBezel}px;border-radius:${midR}px;background:#09090b;">
        <!-- Edge-to-edge Super Retina XDR Display -->
        <div style="position:relative;width:${screenWidthPx}px;height:${totalScreenH}px;border-radius:${innerR}px;overflow:hidden;background:${statusBg};display:flex;flex-direction:column;">
          <!-- Native iOS status strip with floating compact Dynamic Island -->
          <div style="position:relative;height:${statusH}px;background:${statusBg};color:${statusFg};display:flex;align-items:center;justify-content:space-between;padding:0 ${Math.round(20 * scale)}px;font-size:${fontPx}px;font-weight:700;letter-spacing:-0.02em;flex-shrink:0;">
            <span>9:41</span>
            <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:${islandW}px;height:${islandH}px;border-radius:999px;background:#050507;display:flex;align-items:center;justify-content:flex-end;padding-right:${Math.round(6 * scale)}px;box-shadow:inset 0 0 0 0.8px rgba(255,255,255,0.12);">
              <div style="width:${lensD}px;height:${lensD}px;border-radius:999px;background:radial-gradient(circle at 35% 35%,#1e3a8a 0%,#090d16 65%);"></div>
            </div>
            <span style="display:inline-flex;align-items:center;gap:${Math.max(3, Math.round(4 * scale))}px;font-size:${Math.max(8, +(fontPx * 0.82).toFixed(1))}px;">
              <span>▮▮▮</span>
              <span style="display:inline-block;width:${Math.max(13, Math.round(18 * scale))}px;height:${Math.max(7, Math.round(9 * scale))}px;border:1.3px solid currentColor;border-radius:2.5px;padding:1px;"><span style="display:block;width:100%;height:100%;background:currentColor;border-radius:1px;"></span></span>
            </span>
          </div>

          <!-- App viewport -->
          <img src="${imgUri}" style="display:block;width:${screenWidthPx}px;height:${screenH}px;object-fit:cover;object-position:top center;" />

          <!-- iOS Home Indicator pill -->
          <div style="position:absolute;bottom:${Math.max(5, Math.round(6 * scale))}px;left:50%;transform:translateX(-50%);width:${homeBarW}px;height:${Math.max(3.5, Math.round(4.5 * scale))}px;border-radius:999px;background:rgba(15,23,42,0.72);"></div>
        </div>
      </div>
    </div>
  `;
}

/**
 * iPad Mini (`744×1133` · Light Mode):
 *  - Characteristic ~3:2 compact tablet silhouette, uniform black rounded glass bezel + Space-Grey aluminum chamfer
 *  - Top-right volume/Touch-ID buttons + centered FaceTime camera lens + iPadOS Home bar
 */
function renderIpadMiniHtml({ imgUri, screenWidthPx }) {
  const scale = screenWidthPx / 744;
  const screenH = Math.round(1133 * scale);
  const aluRim = Math.max(2, Math.round(2.5 * scale));
  const bezel = Math.max(12, Math.round(18 * scale));
  const outerR = Math.max(22, Math.round(32 * scale));
  const midR = outerR - aluRim;
  const innerR = Math.max(12, midR - bezel);
  const camD = Math.max(4, Math.round(6 * scale));
  const homeW = Math.round(screenWidthPx * 0.28);

  return `
    <div style="position:relative;display:inline-block;padding:${aluRim}px;border-radius:${outerR}px;background:linear-gradient(140deg,#cbd5e1 0%,#64748b 45%,#94a3b8 100%);box-shadow:0 22px 44px rgba(2,6,23,0.28),0 4px 12px rgba(2,6,23,0.14);">
      <!-- Top-edge Touch ID + Volume buttons -->
      <div style="position:absolute;top:-2.5px;right:${Math.round(outerR * 1.15)}px;width:${Math.max(18, Math.round(26 * scale))}px;height:2.5px;border-radius:2px 2px 0 0;background:#94a3b8;"></div>
      <div style="position:absolute;right:-2.5px;top:${Math.round(outerR * 1.4)}px;width:2.5px;height:${Math.max(20, Math.round(28 * scale))}px;border-radius:0 2px 2px 0;background:#94a3b8;"></div>
      <div style="position:absolute;right:-2.5px;top:${Math.round(outerR * 1.4 + 34 * scale)}px;width:2.5px;height:${Math.max(20, Math.round(28 * scale))}px;border-radius:0 2px 2px 0;background:#94a3b8;"></div>

      <div style="position:relative;padding:${bezel}px;border-radius:${midR}px;background:#090d16;">
        <!-- Top centered FaceTime camera lens -->
        <div style="position:absolute;top:${Math.round((bezel - camD) / 2)}px;left:50%;transform:translateX(-50%);width:${camD}px;height:${camD}px;border-radius:999px;background:radial-gradient(circle at 35% 35%,#2563eb 0%,#0f172a 70%);box-shadow:0 0 0 1px rgba(255,255,255,0.12);"></div>

        <div style="position:relative;width:${screenWidthPx}px;height:${screenH}px;border-radius:${innerR}px;overflow:hidden;background:#eef2f6;">
          <img src="${imgUri}" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top center;" />
          <div style="position:absolute;bottom:${Math.max(4, Math.round(5 * scale))}px;left:50%;transform:translateX(-50%);width:${homeW}px;height:${Math.max(3, Math.round(4 * scale))}px;border-radius:999px;background:rgba(15,23,42,0.45);"></div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Dell XPS Notebook (`1180×738` 16:10 InfinityEdge · Dark Mode):
 *  - 4-sided ultra-thin InfinityEdge lid with machined CNC silver outer chamfer
 *  - Tapered machined aluminum base deck + thumb notch + dark bottom shadow lip
 */
function renderDellXpsHtml({ imgUri, screenWidthPx }) {
  const screenH = Math.round(screenWidthPx * (738 / 1180));
  const bezelSide = Math.max(6, Math.round(screenWidthPx * 0.0085));
  const bezelTop = Math.max(8, Math.round(screenWidthPx * 0.011));
  const bezelChin = Math.max(14, Math.round(screenWidthPx * 0.019));
  const baseW = Math.round(screenWidthPx * 1.13);
  const baseH = Math.max(13, Math.round(screenWidthPx * 0.017));
  const notchW = Math.round(baseW * 0.15);

  return `
    <div style="display:inline-flex;flex-direction:column;align-items:center;filter:drop-shadow(0 24px 42px rgba(2,6,23,0.32)) drop-shadow(0 4px 12px rgba(2,6,23,0.16));">
      <!-- CNC Silver outer lid rim + InfinityEdge black glass -->
      <div style="padding:1.5px;border-radius:15px 15px 3px 3px;background:linear-gradient(180deg,#e2e8f0 0%,#94a3b8 50%,#475569 100%);">
        <div style="position:relative;padding:${bezelTop}px ${bezelSide}px ${bezelChin}px ${bezelSide}px;border-radius:13.5px 13.5px 2px 2px;background:#090d16;">
          <!-- Micro webcam lens -->
          <div style="position:absolute;top:${Math.max(2, Math.round(bezelTop * 0.32))}px;left:50%;transform:translateX(-50%);width:4px;height:4px;border-radius:999px;background:#334155;"></div>

          <div style="width:${screenWidthPx}px;height:${screenH}px;border-radius:4px;overflow:hidden;background:#0f1310;">
            <img src="${imgUri}" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top center;" />
          </div>

          <!-- Subtle metallic XPS chin accent -->
          <div style="position:absolute;bottom:${Math.max(3, Math.round(bezelChin * 0.28))}px;left:50%;transform:translateX(-50%);width:22px;height:2px;border-radius:1px;background:rgba(148,163,184,0.45);"></div>
        </div>
      </div>

      <!-- Hinge shadow seam -->
      <div style="width:${Math.round(screenWidthPx * 0.86)}px;height:3px;background:#020617;"></div>

      <!-- Machined aluminum keyboard base wedge -->
      <div style="position:relative;width:${baseW}px;height:${baseH}px;border-radius:2px 2px 12px 12px;background:linear-gradient(90deg,#64748b 0%,#cbd5e1 14%,#f1f5f9 50%,#cbd5e1 86%,#64748b 100%);border:1px solid #64748b;border-top:1px solid #f8fafc;">
        <div style="position:absolute;top:0;left:50%;transform:translateX(-50%);width:${notchW}px;height:${Math.max(4, Math.round(baseH * 0.38))}px;border-radius:0 0 6px 6px;background:linear-gradient(180deg,#475569,#94a3b8);"></div>
      </div>
    </div>
  `;
}

/**
 * 4K UHD Monitor (`1280×720` @ 3x = `3840×2160` 16:9 · Light Mode):
 *  - 3-sided micro-bezel + brushed metallic bottom chin + tapered aluminum stand neck with cable oval + flat base plate
 */
function renderMonitor4kHtml({ imgUri, screenWidthPx }) {
  const screenH = Math.round(screenWidthPx * (720 / 1280));
  const bezel = Math.max(6, Math.round(screenWidthPx * 0.007));
  const chin = Math.max(15, Math.round(screenWidthPx * 0.017));
  const neckW = Math.max(58, Math.round(screenWidthPx * 0.082));
  const neckH = Math.max(48, Math.round(screenWidthPx * 0.064));
  const holeW = Math.round(neckW * 0.42);
  const holeH = Math.round(neckH * 0.44);
  const footW = Math.max(190, Math.round(screenWidthPx * 0.27));

  return `
    <div style="display:inline-flex;flex-direction:column;align-items:center;filter:drop-shadow(0 24px 44px rgba(2,6,23,0.26)) drop-shadow(0 4px 12px rgba(2,6,23,0.12));">
      <!-- Outer metallic frame -->
      <div style="padding:1.5px;border-radius:12px;background:linear-gradient(180deg,#cbd5e1 0%,#64748b 100%);">
        <div style="position:relative;padding:${bezel}px ${bezel}px ${chin}px ${bezel}px;border-radius:10.5px;background:#0f172a;">
          <div style="width:${screenWidthPx}px;height:${screenH}px;border-radius:3px;overflow:hidden;background:#eef2f6;">
            <img src="${imgUri}" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top center;" />
          </div>
          <!-- Brushed aluminum chin strip + power LED -->
          <div style="position:absolute;left:0;right:0;bottom:0;height:${chin - 2}px;border-radius:0 0 10px 10px;background:linear-gradient(90deg,#334155 0%,#475569 50%,#334155 100%);display:flex;align-items:center;justify-content:center;">
            <div style="width:18px;height:2px;border-radius:1px;background:#94a3b8;"></div>
            <div style="position:absolute;right:16px;width:4px;height:4px;border-radius:999px;background:#4ade80;opacity:0.85;"></div>
          </div>
        </div>
      </div>

      <!-- Anodized aluminum stand neck with cable cutout -->
      <div style="position:relative;width:${neckW}px;height:${neckH}px;background:linear-gradient(90deg,#94a3b8 0%,#e2e8f0 50%,#94a3b8 100%);border-left:1px solid #64748b;border-right:1px solid #64748b;display:flex;align-items:center;justify-content:center;">
        <div style="width:${holeW}px;height:${holeH}px;border-radius:999px;background:rgba(15,23,42,0.18);box-shadow:inset 0 1px 2px rgba(15,23,42,0.35);"></div>
      </div>

      <!-- Weighted aluminum foot -->
      <div style="width:${footW}px;height:10px;border-radius:6px 6px 2px 2px;background:linear-gradient(90deg,#64748b 0%,#cbd5e1 20%,#f1f5f9 50%,#cbd5e1 80%,#64748b 100%);border:1px solid #64748b;"></div>
    </div>
  `;
}

function transparentCanvasHtml({ width, height, innerHtml }) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${width}px;
      height: ${height}px;
      background: transparent;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
  </style>
</head>
<body>
  ${innerHtml}
</body>
</html>`;
}

async function renderSceneToWebp(compositorPage, { width, height, html, outPath, quality = 0.92 }) {
  await compositorPage.setViewportSize({ width, height });
  await compositorPage.setContent(html, { waitUntil: 'load' });
  await compositorPage.evaluate(async () => {
    const imgs = Array.from(document.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((res) => {
              img.onload = () => res();
              img.onerror = () => res();
            }),
      ),
    );
  });
  const pngBuf = await compositorPage.screenshot({ type: 'png', omitBackground: true });
  const webpBuf = await pngBufferToWebpBuffer(compositorPage, pngBuf, quality);
  writeFileSync(outPath, webpBuf);
  return webpBuf.length;
}

async function composeAllShowcaseAssets(browser, raw) {
  mkdirSync(OUT_DIR, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 2040, height: 1420 },
    deviceScaleFactor: 1.5,
  });
  const compositor = await context.newPage();

  const uris = {
    foldMathDarkEn: toDataUriPng(raw.foldMathDarkEn),
    foldOfflineDarkEn: toDataUriPng(raw.foldOfflineDarkEn),
    laptopDarkEn: toDataUriPng(raw.laptopDarkEn),
    monitor4kLightEn: toDataUriPng(raw.monitor4kLightEn),
    ipadStatsLightSk: toDataUriPng(raw.ipadStatsLightSk),
    iphone18PaySetupSk: toDataUriPng(raw.iphone18PaySetupSk),
    iphone18QrModalSk: toDataUriPng(raw.iphone18QrModalSk),
    iphone18InviteStep1En: toDataUriPng(raw.iphone18InviteStep1En),
    iphone18InviteStep2En: toDataUriPng(raw.iphone18InviteStep2En),
  };

  const sizes = {};

  // ---------------------------------------------------------------------------
  // 00. 2-Row 5-Device Hero Showcase (Zero overlapping screens, label-free)
  //   - Row 1 (Desktops): Dell XPS Notebook (Dark · EN) + 4K UHD Monitor (Light · EN)
  //   - Row 2 (Handhelds & Tablet): Galaxy Z Fold (Dark · EN) + iPad Mini (Light · SK) + iPhone 18 Pro (Light · SK)
  // ---------------------------------------------------------------------------
  sizes['00-hero-devices.webp'] = await renderSceneToWebp(compositor, {
    width: 2000,
    height: 1390,
    quality: 0.92,
    outPath: resolve(OUT_DIR, '00-hero-devices.webp'),
    html: transparentCanvasHtml({
      width: 2000,
      height: 1390,
      innerHtml: `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:46px;padding:18px 24px;">
          <!-- Row 1: Desktop & Notebook side-by-side (zero overlap) -->
          <div style="display:flex;align-items:flex-end;justify-content:center;gap:54px;">
            ${renderDellXpsHtml({ imgUri: uris.laptopDarkEn, screenWidthPx: 810 })}
            ${renderMonitor4kHtml({ imgUri: uris.monitor4kLightEn, screenWidthPx: 920 })}
          </div>

          <!-- Row 2: Folded Phone + Compact Tablet + Pro Phone side-by-side (zero overlap) -->
          <div style="display:flex;align-items:center;justify-content:center;gap:76px;">
            ${renderGalaxyFoldHtml({ imgUri: uris.foldOfflineDarkEn, screenWidthPx: 238, offline: true })}
            ${renderIpadMiniHtml({ imgUri: uris.ipadStatsLightSk, screenWidthPx: 416 })}
            ${renderIphone18ProHtml({
              imgUri: uris.iphone18QrModalSk,
              screenWidthPx: 282,
              statusBg: '#0a2e17',
              statusFg: '#f8fafc',
            })}
          </div>
        </div>
      `,
    }),
  });

  // ---------------------------------------------------------------------------
  // 01. Galaxy Z Fold (Folded · Dark Mode · English): Inline Math (5G) + Offline Ski-Slope Outbox (Airplane)
  // ---------------------------------------------------------------------------
  sizes['01-galaxy-fold-offline-math.webp'] = await renderSceneToWebp(compositor, {
    width: 820,
    height: 860,
    outPath: resolve(OUT_DIR, '01-galaxy-fold-offline-math.webp'),
    html: transparentCanvasHtml({
      width: 820,
      height: 860,
      innerHtml: `
        <div style="display:flex;align-items:center;justify-content:center;gap:46px;">
          ${renderGalaxyFoldHtml({ imgUri: uris.foldMathDarkEn, screenWidthPx: 292, offline: false })}
          ${renderGalaxyFoldHtml({ imgUri: uris.foldOfflineDarkEn, screenWidthPx: 292, offline: true })}
        </div>
      `,
    }),
  });

  // ---------------------------------------------------------------------------
  // 02. iPhone 18 Pro (Light Mode · English): 2-Step Onboarding Invite (Step 1 S1-B + Step 2 C1/M1/M2)
  // ---------------------------------------------------------------------------
  sizes['02-onboarding-invite.webp'] = await renderSceneToWebp(compositor, {
    width: 860,
    height: 820,
    outPath: resolve(OUT_DIR, '02-onboarding-invite.webp'),
    html: transparentCanvasHtml({
      width: 860,
      height: 820,
      innerHtml: `
        <div style="display:flex;align-items:center;justify-content:center;gap:44px;">
          ${renderIphone18ProHtml({
            imgUri: uris.iphone18InviteStep1En,
            screenWidthPx: 326,
            statusBg: '#15803d',
            statusFg: '#ffffff',
          })}
          ${renderIphone18ProHtml({
            imgUri: uris.iphone18InviteStep2En,
            screenWidthPx: 326,
            statusBg: '#15803d',
            statusFg: '#ffffff',
          })}
        </div>
      `,
    }),
  });

  // ---------------------------------------------------------------------------
  // 05. iPhone 18 Pro (Light Mode · Slovak): Payment Setup + PAY by square / Revolut / TWINT
  // ---------------------------------------------------------------------------
  sizes['05-iphone18pro-payments-qr.webp'] = await renderSceneToWebp(compositor, {
    width: 860,
    height: 820,
    outPath: resolve(OUT_DIR, '05-iphone18pro-payments-qr.webp'),
    html: transparentCanvasHtml({
      width: 860,
      height: 820,
      innerHtml: `
        <div style="display:flex;align-items:center;justify-content:center;gap:44px;">
          ${renderIphone18ProHtml({
            imgUri: uris.iphone18PaySetupSk,
            screenWidthPx: 326,
            statusBg: '#ffffff',
            statusFg: '#0f172a',
          })}
          ${renderIphone18ProHtml({
            imgUri: uris.iphone18QrModalSk,
            screenWidthPx: 326,
            statusBg: '#0a2e17',
            statusFg: '#f8fafc',
          })}
        </div>
      `,
    }),
  });

  // ---------------------------------------------------------------------------
  // 06a & 06b. PWA Visual Install Step Panels (Tight 3-step illustrated card WebP)
  // ---------------------------------------------------------------------------
  for (const [fileName, rawBuf] of [
    ['06a-pwa-ios-safari.webp', raw.pwaGuideIosEn],
    ['06b-pwa-android-chrome.webp', raw.pwaGuideAndroidEn],
  ]) {
    const webpBuf = await pngBufferToWebpBuffer(compositor, rawBuf, 0.92);
    writeFileSync(resolve(OUT_DIR, fileName), webpBuf);
    sizes[fileName] = webpBuf.length;
  }

  await context.close();
  return sizes;
}

async function main() {
  console.log('Generating label-free hardware-framed showcase assets...');
  const previewProc = startPreviewServer();
  let browser = null;

  try {
    await waitForHttpReady(SERVER_URL);
    browser = await chromium.launch({ headless: true });

    const t0 = Date.now();
    const raw = await captureAllRawScreens(browser);
    const sizes = await composeAllShowcaseAssets(browser, raw);
    const totalKb = Math.round(
      Object.values(sizes).reduce((acc, n) => acc + n, 0) / 1024,
    );
    console.log(
      `Generated ${Object.keys(sizes).length} WebP showcase assets (${totalKb} KB total) in ${(
        (Date.now() - t0) /
        1000
      ).toFixed(1)}s:`,
    );
    for (const [name, bytes] of Object.entries(sizes)) {
      console.log(`  - ${name}: ${Math.round(bytes / 1024)} KB`);
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    previewProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('Failed to generate README assets:', err);
  process.exit(1);
});
