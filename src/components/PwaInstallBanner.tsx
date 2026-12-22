/**
 * src/components/PwaInstallBanner.tsx
 *
 * Utilitarian PWA Install Banner, Shared `beforeinstallprompt` Coordinator &
 * Illustrated Home Screen Guide Launcher:
 *  - Captures `beforeinstallprompt` globally across routes even if the top banner
 *    was previously dismissed (`rm_pwa_install_dismissed`), so 1-tap `Install App`
 *    remains available inside `AccountSettingsView` (`Profil`) and `PwaInstallGuideModal`.
 *  - Android / Desktop Chromium (`deferredPrompt` available): renders 1-tap `Install App`
 *    + `Step-by-step visual guide` (`data-testid="pwa-install-banner"`).
 *  - Non-standalone iOS / iPadOS browsers (or `window.__RM_FORCE_IOS_INSTALL_GUIDE__ === true`):
 *    renders dismissible 2-step `Share -> Add to Home Screen` guide + `Visual guide` popup
 *    trigger (`data-testid="pwa-ios-guide"`).
 *  - Android / embedded chat webviews where `beforeinstallprompt` has not fired:
 *    renders dismissible Android install guide + `Visual guide` trigger (`data-testid="pwa-android-guide"`).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { resolveBrandName } from '../i18n/brandName';
import { getOnboardingStrings } from '../i18n/onboardingStrings';
import { getPwaPushStrings } from '../i18n/pwaPushStrings';
import { PwaInstallGuideModal, type PwaGuidePlatform } from './PwaInstallGuideModal';
import { Button, Callout } from './ui';

export const PWA_INSTALL_DISMISSED_KEY = 'rm_pwa_install_dismissed';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
  prompt(): Promise<void>;
}

declare global {
  interface Window {
    __RM_FORCE_IOS_INSTALL_GUIDE__?: boolean;
    __RM_FORCE_IN_APP_WEBVIEW__?: boolean;
  }
}

export function isStandaloneDisplayMode(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win) return false;
  try {
    if (typeof win.matchMedia === 'function') {
      const mql = win.matchMedia('(display-mode: standalone)');
      if (mql && mql.matches) {
        return true;
      }
    }
  } catch {
    // Ignore matchMedia errors in synthetic test environments
  }
  const nav = win.navigator as (Navigator & { standalone?: unknown }) | undefined;
  return nav?.standalone === true;
}

export function isIosInstallGuideEligible(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win || isStandaloneDisplayMode(win)) {
    return false;
  }
  if (win.__RM_FORCE_IOS_INSTALL_GUIDE__ === true) {
    return true;
  }
  const nav = win.navigator;
  if (!nav) return false;
  const ua = nav.userAgent ?? '';
  const platform = nav.platform ?? '';
  const maxTouchPoints = nav.maxTouchPoints ?? 0;
  const hasMsStream = 'MSStream' in (win as unknown as Record<string, unknown>);

  if (!hasMsStream && /\b(iPad|iPhone|iPod)\b/i.test(ua)) {
    return true;
  }
  if ((platform === 'MacIntel' || /Macintosh/i.test(ua)) && maxTouchPoints > 1) {
    return true;
  }
  return false;
}

export function isInAppWebview(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win || isStandaloneDisplayMode(win)) {
    return false;
  }
  if (win.__RM_FORCE_IN_APP_WEBVIEW__ === true) {
    return true;
  }
  const nav = win.navigator;
  const ua = nav?.userAgent ?? '';
  if (!ua) return false;
  if (
    /\b(FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|WhatsApp|Viber|Line|Telegram|MicroMessenger|TikTok|Snapchat|LinkedInApp)\b/i.test(
      ua,
    ) ||
    /\bGSA\//i.test(ua)
  ) {
    return true;
  }
  if (/\bAndroid\b/i.test(ua) && /;\s*wv\)/i.test(ua)) {
    return true;
  }
  const platform = nav?.platform ?? '';
  const maxTouchPoints = nav?.maxTouchPoints ?? 0;
  const isIosOrIpadOs =
    /\b(iPad|iPhone|iPod)\b/i.test(ua) ||
    ((platform === 'MacIntel' || /Macintosh/i.test(ua)) && maxTouchPoints > 1);
  if (
    isIosOrIpadOs &&
    /AppleWebKit\//i.test(ua) &&
    !/(Safari\/|CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|Focus\/|Ddg\/|DuckDuckGo|Version\/)/i.test(ua)
  ) {
    return true;
  }
  return false;
}

export function isIosSafariBrowser(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win) return true;
  const ua = win.navigator?.userAgent ?? '';
  if (!ua) return true;
  return !/(CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|Focus\/|Ddg\/|DuckDuckGo)/i.test(ua);
}

export function isAndroidInstallGuideEligible(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win || isStandaloneDisplayMode(win) || isIosInstallGuideEligible(win)) {
    return false;
  }
  const ua = win.navigator?.userAgent ?? '';
  return /\bAndroid\b/i.test(ua) || isInAppWebview(win);
}

export function detectDefaultGuidePlatform(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): PwaGuidePlatform {
  if (!win) return 'ios';
  if (isIosInstallGuideEligible(win)) {
    return 'ios';
  }
  const ua = win.navigator?.userAgent ?? '';
  if (/\bAndroid\b/i.test(ua)) {
    return 'android';
  }
  if (/\b(Macintosh|Mac OS X|iPhone|iPad|iPod)\b/i.test(ua)) {
    return 'ios';
  }
  return 'ios';
}

function readInstallDismissed(): boolean {
  try {
    return window.localStorage?.getItem(PWA_INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeInstallDismissed(): void {
  try {
    window.localStorage?.setItem(PWA_INSTALL_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function resolveInstallBrandName(fallbackAppName: string): string {
  return resolveBrandName(fallbackAppName);
}

interface PwaInstallStoreSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  dismissed: boolean;
  standalone: boolean;
  installedInSession: boolean;
  installing: boolean;
  guideModalOpen: boolean;
  guideInitialPlatform: PwaGuidePlatform;
  bannerHostCount: number;
}

const listeners = new Set<() => void>();
let cleanupWindowListeners: (() => void) | null = null;
let storeSnapshot: PwaInstallStoreSnapshot = {
  deferredPrompt: null,
  dismissed: typeof window !== 'undefined' ? readInstallDismissed() : false,
  standalone: isStandaloneDisplayMode(),
  installedInSession: false,
  installing: false,
  guideModalOpen: false,
  guideInitialPlatform: detectDefaultGuidePlatform(),
  bannerHostCount: 0,
};

function emitStoreChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateStore(partial: Partial<PwaInstallStoreSnapshot>): void {
  storeSnapshot = { ...storeSnapshot, ...partial };
  emitStoreChange();
}

function attachGlobalPwaListeners(): void {
  if (typeof window === 'undefined' || cleanupWindowListeners) {
    return;
  }

  storeSnapshot = {
    deferredPrompt: null,
    dismissed: readInstallDismissed(),
    standalone: isStandaloneDisplayMode(window),
    installedInSession: false,
    installing: false,
    guideModalOpen: false,
    guideInitialPlatform: detectDefaultGuidePlatform(window),
    bannerHostCount: storeSnapshot.bannerHostCount,
  };

  const handleBeforeInstallPrompt = (rawEvent: Event) => {
    rawEvent.preventDefault();
    if (isStandaloneDisplayMode(window)) {
      return;
    }
    // Keep deferredPrompt available even when the top banner was dismissed so
    // AccountSettingsView and PwaInstallGuideModal still offer 1-tap installation.
    updateStore({
      deferredPrompt: rawEvent as BeforeInstallPromptEvent,
      installedInSession: false,
      dismissed: readInstallDismissed(),
    });
  };

  const handleAppInstalled = () => {
    updateStore({
      deferredPrompt: null,
      installedInSession: true,
      standalone: isStandaloneDisplayMode(window),
      guideModalOpen: false,
    });
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);

  let mql: MediaQueryList | null = null;
  const handleDisplayModeChange = (ev: MediaQueryListEvent) => {
    if (ev.matches) {
      updateStore({
        standalone: true,
        deferredPrompt: null,
        guideModalOpen: false,
      });
    }
  };
  try {
    if (typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(display-mode: standalone)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handleDisplayModeChange);
      }
    }
  } catch {
    mql = null;
  }

  cleanupWindowListeners = () => {
    window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.removeEventListener('appinstalled', handleAppInstalled);
    if (mql && typeof mql.removeEventListener === 'function') {
      mql.removeEventListener('change', handleDisplayModeChange);
    }
  };
}

if (typeof window !== 'undefined') {
  attachGlobalPwaListeners();
}

function subscribePwaStore(listener: () => void): () => void {
  if (listeners.size === 0) {
    attachGlobalPwaListeners();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && cleanupWindowListeners) {
      cleanupWindowListeners();
      cleanupWindowListeners = null;
      storeSnapshot = {
        deferredPrompt: null,
        dismissed: typeof window !== 'undefined' ? readInstallDismissed() : false,
        standalone: isStandaloneDisplayMode(),
        installedInSession: false,
        installing: false,
        guideModalOpen: false,
        guideInitialPlatform: detectDefaultGuidePlatform(),
        bannerHostCount: 0,
      };
    }
  };
}

function getPwaStoreSnapshot(): PwaInstallStoreSnapshot {
  return storeSnapshot;
}

export async function triggerPwaInstallPrompt(): Promise<void> {
  const promptEvent = storeSnapshot.deferredPrompt;
  if (!promptEvent || storeSnapshot.installing) {
    return;
  }
  updateStore({ installing: true });
  try {
    await promptEvent.prompt();
    const choice = promptEvent.userChoice ? await promptEvent.userChoice : undefined;
    if (choice?.outcome === 'accepted') {
      updateStore({
        deferredPrompt: null,
        installedInSession: true,
        standalone: isStandaloneDisplayMode(),
        guideModalOpen: false,
      });
    } else {
      // Per specification, BeforeInstallPromptEvent.prompt() can only be invoked once
      updateStore({ deferredPrompt: null });
    }
  } catch {
    updateStore({ deferredPrompt: null });
  } finally {
    updateStore({ installing: false });
  }
}

export function dismissPwaTopBanner(): void {
  writeInstallDismissed();
  // Intentionally preserve `deferredPrompt` so AccountSettingsView & PwaInstallGuideModal
  // can still trigger 1-tap installation later in the session.
  updateStore({ dismissed: true });
}

export function openPwaInstallGuideModal(platform?: PwaGuidePlatform): void {
  updateStore({
    guideInitialPlatform: platform ?? detectDefaultGuidePlatform(),
    guideModalOpen: true,
  });
}

export function closePwaInstallGuideModal(): void {
  updateStore({ guideModalOpen: false });
}

export function usePwaInstallState(options?: { isModalHost?: boolean }) {
  const isModalHost = Boolean(options?.isModalHost);
  const snap = useSyncExternalStore(subscribePwaStore, getPwaStoreSnapshot, getPwaStoreSnapshot);

  useEffect(() => {
    if (!isModalHost) return;
    updateStore({ bannerHostCount: storeSnapshot.bannerHostCount + 1 });
    return () => {
      updateStore({ bannerHostCount: Math.max(0, storeSnapshot.bannerHostCount - 1) });
    };
  }, [isModalHost]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const latestDismissed = readInstallDismissed();
    const latestStandalone = isStandaloneDisplayMode(window);
    if (latestDismissed !== snap.dismissed || latestStandalone !== snap.standalone) {
      updateStore({
        dismissed: latestDismissed,
        standalone: latestStandalone,
      });
    }
  }, [snap.dismissed, snap.standalone]);

  const suppressedAfterInstall = snap.standalone || snap.installedInSession;

  return {
    ...snap,
    hasModalHost: snap.bannerHostCount > 0,
    canInstallPrompt: Boolean(snap.deferredPrompt) && !suppressedAfterInstall,
    iosEligible: !suppressedAfterInstall && isIosInstallGuideEligible(),
    androidEligible: !suppressedAfterInstall && isAndroidInstallGuideEligible(),
    inAppWebview: isInAppWebview(),
    triggerInstallPrompt: triggerPwaInstallPrompt,
    dismissTopBanner: dismissPwaTopBanner,
    openInstallGuide: openPwaInstallGuideModal,
    closeInstallGuide: closePwaInstallGuideModal,
  };
}

export interface PwaInstallBannerProps {
  suppressBanner?: boolean;
  showIosGuestInstallGuard?: boolean;
}

export function shouldSuppressTopPwaBannerForInvite(
  pendingInvite: { preview?: { members: ReadonlyArray<{ isClaimedByMe: boolean }> } | null } | null,
): boolean {
  return Boolean(pendingInvite);
}

export function PwaInstallBanner({
  suppressBanner = false,
  showIosGuestInstallGuard = false,
}: PwaInstallBannerProps = {}) {
  const { locale, t } = useI18n();
  const obs = getOnboardingStrings(locale);
  const pws = getPwaPushStrings(locale);
  const {
    deferredPrompt,
    dismissed,
    standalone,
    installedInSession,
    installing,
    guideModalOpen,
    guideInitialPlatform,
    canInstallPrompt,
    iosEligible,
    androidEligible,
    inAppWebview,
    triggerInstallPrompt,
    dismissTopBanner,
    openInstallGuide,
    closeInstallGuide,
  } = usePwaInstallState({ isModalHost: true });

  const brandName = resolveInstallBrandName(t.appName);

  const modalNode = guideModalOpen ? (
    <PwaInstallGuideModal
      open={guideModalOpen}
      initialPlatform={guideInitialPlatform}
      brandName={brandName}
      inAppWebview={inAppWebview}
      canInstallPrompt={canInstallPrompt}
      installing={installing}
      showIosGuestInstallGuard={showIosGuestInstallGuard}
      onTriggerInstallPrompt={triggerInstallPrompt}
      onClose={closeInstallGuide}
    />
  ) : null;

  if (suppressBanner || standalone || installedInSession || dismissed) {
    return modalNode;
  }

  if (deferredPrompt) {
    return (
      <>
        <section
          aria-label={pws.installBannerAriaLabel}
          data-testid="pwa-install-banner"
          className="rm-safe-x py-2.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface)]"
        >
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0 sm:flex-1">
              <div className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {pws.installBannerTitle(brandName)}
              </div>
              <p className="text-xs text-[var(--rm-muted)] break-words">{pws.installBannerBody}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <Button
                variant="primary"
                size="xs"
                busy={installing}
                busyLabel={t.busyInstallingLabel}
                data-testid="pwa-install-btn"
                onClick={() => void triggerInstallPrompt()}
                className="sm:text-sm"
              >
                {pws.installAppBtn}
              </Button>
              <Button
                variant="secondary"
                size="xs"
                data-testid="pwa-open-guide-btn"
                onClick={() => openInstallGuide('android')}
                className="sm:text-sm"
              >
                {pws.openVisualGuideBtn}
              </Button>
              <Button
                variant="subtle"
                size="xs"
                data-testid="pwa-dismiss-btn"
                onClick={dismissTopBanner}
                className="sm:text-sm"
              >
                {pws.dismissInstallBtn}
              </Button>
            </div>
          </div>
        </section>
        {modalNode}
      </>
    );
  }

  if (iosEligible) {
    return (
      <>
        <section
          aria-label={pws.iosGuideAriaLabel}
          data-testid="pwa-ios-guide"
          className="rm-safe-x py-2.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface)]"
        >
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
            <div className="min-w-0 sm:flex-1 space-y-1">
              <div className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {pws.iosGuideTitle(brandName)}
              </div>
              <ol className="list-decimal list-inside space-y-0.5 text-xs text-[var(--rm-muted)] break-words">
                <li>{pws.iosGuideStep1}</li>
                <li>{pws.iosGuideStep2}</li>
              </ol>
              {showIosGuestInstallGuard && (
                <Callout
                  variant="warning"
                  size="xs"
                  title={obs.iosGuestPostJoinWarningTitle}
                  data-testid="pwa-ios-banner-guest-guard"
                  className="mt-1.5"
                >
                  {obs.iosGuestPostJoinWarningBody}
                </Callout>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="primary"
                size="xs"
                data-testid="pwa-open-guide-btn"
                onClick={() => openInstallGuide('ios')}
              >
                {pws.openVisualGuideBtn}
              </Button>
              <Button
                variant="subtle"
                size="xs"
                data-testid="pwa-dismiss-btn"
                onClick={dismissTopBanner}
              >
                {pws.dismissInstallBtn}
              </Button>
            </div>
          </div>
        </section>
        {modalNode}
      </>
    );
  }

  if (androidEligible) {
    return (
      <>
        <section
          aria-label={pws.androidGuideAriaLabel}
          data-testid="pwa-android-guide"
          className="rm-safe-x py-2.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface)]"
        >
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0 sm:flex-1">
              <div className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {pws.androidGuideTitle(brandName)}
              </div>
              <p className="text-xs text-[var(--rm-muted)] break-words">{pws.androidGuideBody}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <Button
                variant="primary"
                size="xs"
                data-testid="pwa-open-guide-btn"
                onClick={() => openInstallGuide('android')}
              >
                {pws.openVisualGuideBtn}
              </Button>
              <Button
                variant="subtle"
                size="xs"
                data-testid="pwa-dismiss-btn"
                onClick={dismissTopBanner}
              >
                {pws.dismissInstallBtn}
              </Button>
            </div>
          </div>
        </section>
        {modalNode}
      </>
    );
  }

  return modalNode;
}
