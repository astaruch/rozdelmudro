import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

export const VISUAL_FIXED_NOW_ISO = '2026-12-01T09:41:00Z';

const STUBBED_RATES_FROM_EUR: Record<string, number> = {
  EUR: 1,
  CHF: 0.94,
  CZK: 25.1,
  USD: 1.08,
  GBP: 0.85,
  PLN: 4.3,
  HUF: 410,
  JPY: 162,
};

function buildStubbedFxResponse(parsedUrl: URL) {
  const from = (parsedUrl.searchParams.get('from') || 'EUR').toUpperCase();
  const toParam = parsedUrl.searchParams.get('to') || '';
  const targets = toParam
    ? toParam.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
    : Object.keys(STUBBED_RATES_FROM_EUR).filter((c) => c !== from);
  const fromRate = STUBBED_RATES_FROM_EUR[from] ?? 1;
  const rates: Record<string, number> = {};
  for (const target of targets) {
    const toRate = STUBBED_RATES_FROM_EUR[target] ?? 1;
    rates[target] = Number((toRate / fromRate).toFixed(6));
  }
  return {
    amount: 1,
    base: from,
    date: '2026-12-01',
    rates,
  };
}

export interface VisualQualityMetrics {
  overflowPx: number;
  maxRightOverflowPx: number;
  undersizedTouchTargets: number;
  undersizedSamples: string[];
  axeViolations: number;
  axeViolationIds: string[];
  consoleErrors: string[];
}

const simulatedOfflinePages = new WeakSet<Page>();
const EXPECTED_OFFLINE_CONSOLE_RE =
  /Failed to load resource: net::ERR_(?:FAILED|INTERNET_DISCONNECTED)/i;

export async function installDeterministicEnvironment(page: Page): Promise<string[]> {
  const consoleErrors: string[] = [];
  simulatedOfflinePages.delete(page);

  page.on('pageerror', (err) => {
    consoleErrors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (simulatedOfflinePages.has(page) && EXPECTED_OFFLINE_CONSOLE_RE.test(text)) {
        return;
      }
      consoleErrors.push(`console.error: ${text}`);
    }
  });

  await page.clock.install({ time: new Date(VISUAL_FIXED_NOW_ISO) });

  await page.addInitScript(() => {
    const NAV_COUNTER_KEY = '__rm_visual_rng_nav__';
    let navCounter: number;
    try {
      const prev = Number(window.sessionStorage.getItem(NAV_COUNTER_KEY) || '0');
      navCounter = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
      window.sessionStorage.setItem(NAV_COUNTER_KEY, String(navCounter));
    } catch {
      navCounter = 1;
    }

    // Deterministic mulberry32 PRNG seeded per navigation so reloads never collide IDs
    // while separate fresh runs produce byte-identical sequences.
    let state = (0x9e3779b9 ^ Math.imul(navCounter, 0x85ebca6b)) >>> 0;
    const nextByte = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 24) & 0xff;
    };

    const cryptoObj = window.crypto;
    if (cryptoObj) {
      const deterministicGetRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
        if (!array) return array;
        const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let i = 0; i < view.length; i += 1) {
          view[i] = nextByte();
        }
        return array;
      };

      const deterministicRandomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
        const bytes = new Uint8Array(16);
        deterministicGetRandomValues(bytes);
        bytes[6] = (bytes[6]! & 0x0f) | 0x40;
        bytes[8] = (bytes[8]! & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
      };

      try {
        Object.defineProperty(cryptoObj, 'getRandomValues', {
          configurable: true,
          value: deterministicGetRandomValues,
        });
      } catch {
        // Fallback if property is non-configurable in a future runtime
      }
      try {
        Object.defineProperty(cryptoObj, 'randomUUID', {
          configurable: true,
          value: deterministicRandomUUID,
        });
      } catch {
        // Fallback if property is non-configurable in a future runtime
      }
    }

    try {
      if (!window.localStorage.getItem('rm_locale')) {
        window.localStorage.setItem('rm_locale', 'sk');
      }
      if (!window.localStorage.getItem('rm_theme')) {
        window.localStorage.setItem('rm_theme', 'light');
      }
      if (!window.localStorage.getItem('rm_pwa_install_dismissed')) {
        window.localStorage.setItem('rm_pwa_install_dismissed', '1');
      }
    } catch {
      // Ignore storage errors
    }

    // Keep navigator.onLine deterministically true inside no-network sandboxes.
    // Offline scenarios call setSimulatedOffline(page, true) explicitly.
    const onlineDescriptor: PropertyDescriptor = {
      configurable: true,
      get: () =>
        (window as Window & { __RM_VISUAL_ONLINE__?: boolean }).__RM_VISUAL_ONLINE__ !== false,
    };
    try {
      Object.defineProperty(Navigator.prototype, 'onLine', onlineDescriptor);
    } catch {
      try {
        Object.defineProperty(window.navigator, 'onLine', onlineDescriptor);
      } catch {
        // Ignore if runtime forbids overriding navigator.onLine
      }
    }
  });

  await page.route('**/*', async (route) => {
    const rawUrl = route.request().url();
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
      await route.continue();
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      await route.abort();
      return;
    }

    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      await route.continue();
      return;
    }

    if (
      parsed.hostname === 'api.frankfurter.dev' ||
      parsed.hostname === 'api.frankfurter.app'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildStubbedFxResponse(parsed)),
      });
      return;
    }

    await route.abort();
  });

  return consoleErrors;
}

export async function assertLocalBridgePreflight(page: Page): Promise<void> {
  const hasBridge = await page.evaluate(() => {
    return Boolean((window as Window & { __RM_LOCAL_SYNC_BRIDGE__?: unknown }).__RM_LOCAL_SYNC_BRIDGE__);
  });
  if (!hasBridge) {
    throw new Error(
      'Visual preflight failed: window.__RM_LOCAL_SYNC_BRIDGE__ is missing. Ensure VITE_FIREBASE_* env vars are blanked and VITE_ENABLE_E2E_BRIDGE=true during visual builds.',
    );
  }
}

export async function waitForVisualReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const main = document.querySelector('main');
      if (main && main.getAttribute('aria-busy') === 'true') return false;
      const asyncBar = document.querySelector('[data-testid="header-async-progress"]');
      if (asyncBar) {
        const style = window.getComputedStyle(asyncBar);
        if (style.display !== 'none' && style.visibility !== 'hidden') return false;
      }
      const images = Array.from(document.querySelectorAll('img'));
      for (const img of images) {
        const style = window.getComputedStyle(img);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = img.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (!img.complete || img.naturalWidth === 0) return false;
      }
      return true;
    },
    null,
    { timeout: 10_000 },
  );

  await page.evaluate(async () => {
    if (document.fonts && 'ready' in document.fonts) {
      await document.fonts.ready;
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
}

export async function collectQualityMetrics(
  page: Page,
  consoleErrors: string[],
): Promise<VisualQualityMetrics> {
  const layout = await page.evaluate(() => {
    const winW = window.innerWidth;
    const overflowPx = Math.max(0, document.documentElement.scrollWidth - winW);
    let maxRightOverflowPx = 0;
    for (const el of document.querySelectorAll(
      'header, nav, main, section, form, table, button, input, select, [role="dialog"]',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.right - winW > maxRightOverflowPx) {
        maxRightOverflowPx = Math.ceil(rect.right - winW);
      }
    }

    const undersizedSamples: string[] = [];
    for (const ctrl of document.querySelectorAll('button, input, select, a[href]')) {
      const style = window.getComputedStyle(ctrl);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = ctrl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        const label = (ctrl.textContent || ctrl.getAttribute('aria-label') || '')
          .trim()
          .slice(0, 24);
        undersizedSamples.push(
          `${ctrl.tagName.toLowerCase()}(${Math.round(rect.width)}x${Math.round(rect.height)}):${label}`,
        );
      }
    }

    return {
      overflowPx,
      maxRightOverflowPx,
      undersizedTouchTargets: undersizedSamples.length,
      undersizedSamples: undersizedSamples.slice(0, 8),
    };
  });

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

  return {
    ...layout,
    axeViolations: axe.violations.length,
    axeViolationIds: axe.violations.map((v) => v.id),
    consoleErrors: [...consoleErrors],
  };
}

export async function setSimulatedOffline(page: Page, offline: boolean): Promise<void> {
  if (offline) {
    simulatedOfflinePages.add(page);
  } else {
    simulatedOfflinePages.delete(page);
  }
  await page.context().setOffline(offline);
  await page.evaluate((isOffline) => {
    (window as Window & { __RM_VISUAL_ONLINE__?: boolean }).__RM_VISUAL_ONLINE__ = !isOffline;
    window.dispatchEvent(new Event(isOffline ? 'offline' : 'online'));
  }, offline);
}

/**
 * Freezes Playwright's fake clock at the current page time, retrying if the
 * background real-time heartbeat advances between reading Date.now() and pauseAt().
 * Playwright halts the clock before throwing, so the retry sees a stationary clock.
 */
export async function freezeClock(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.clock.pauseAt(await page.evaluate(() => Date.now()));
      return;
    } catch (err) {
      if (attempt >= 2 || !/fast-forward to the past/.test(String(err))) {
        throw err;
      }
    }
  }
}
