import { expect } from '@playwright/test';
import {
  createOwnTrip,
  enableApprovalGateAsAdmin,
  enableIosInstallBanner,
  gotoApp,
  submitPendingTripRequestAsMartin,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_11_META: FlowMeta = {
  id: 11,
  slug: 'banners-pwa-inbox',
  title: 'Banners, PWA & Inbox',
  summary:
    'Christmas Snowfall overlay + notice, unsaved-draft navigation banner, iOS PWA install banner, illustrated install guide modal, and Notification Inbox.',
  entryLabel: 'Global chrome & modals',
};

const FLOW_TITLE = FLOW_11_META.title;

export const FLOW_11_SCENARIOS: VisualScenario[] = [
  {
    id: 'N01',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'Christmas snowfall overlay & notice',
    shortLabel: 'Snowfall notice',
    summary: 'Flag-enabled #/?flag_snow=on rendering behind-cards SVG snow and one-time notice.',
    nodeKind: 'start',
    phase: 'P2',
    componentFile: 'src/components/shared/SnowfallOverlay.tsx',
    routeHint: '#/?flag_snow=on',
    captureMode: 'fullPage',
    run: async (page) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('./#/?flag_snow=on');
      await expect(page.getByTestId('christmas-snowfall-overlay')).toBeVisible();
      await expect(page.getByTestId('christmas-snow-notice')).toBeVisible();
    },
  },
  {
    id: 'N02',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'Unsaved-draft navigation banner',
    shortLabel: 'Unsaved-draft warn',
    summary: 'Non-blocking D10 warning banner shown when leaving dirty Admin Flags for Profile.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/home/AppStatusBanners.tsx',
    routeHint: '#/admin (dirty leave)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await page.getByTestId('header-admin-btn').click();
      await expect(page.getByTestId('admin-feature-flags-panel')).toBeVisible();
      await page.getByTestId('admin-flag-guest-mode-switch').click();
      await page.getByTestId('account-switch-to-profile-btn').click();
      await expect(page.getByTestId('sw-deeplink-draft-banner')).toBeVisible();
    },
  },
  {
    id: 'N04',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'iOS PWA install banner',
    shortLabel: 'iOS install banner',
    summary: 'Dismissible 2-step Share → Add to Home Screen banner with visual guide trigger.',
    nodeKind: 'start',
    next: [{ to: 'N05', label: 'Open guide', kind: 'primary' }],
    phase: 'P2',
    componentFile: 'src/components/PwaInstallBanner.tsx',
    routeHint: '#/ (iOS non-standalone)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableIosInstallBanner(page);
      await gotoApp(page);
      await expect(page.getByTestId('pwa-ios-guide')).toBeVisible();
    },
  },
  {
    id: 'N05',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'PWA Install Guide modal (iOS tab)',
    shortLabel: 'Guide · iOS',
    summary: 'Illustrated 3-step Safari Add to Home Screen guide including chat webview tip.',
    nodeKind: 'modal',
    next: [{ to: 'N06', label: 'Android tab', kind: 'branch' }],
    phase: 'P2',
    componentFile: 'src/components/PwaInstallGuideModal.tsx',
    routeHint: '#/ (guide · iOS)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await enableIosInstallBanner(page);
      await gotoApp(page);
      await page.getByTestId('pwa-open-guide-btn').click();
      await expect(page.getByTestId('pwa-install-guide-modal')).toBeVisible();
    },
  },
  {
    id: 'N06',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'PWA Install Guide modal (Android tab)',
    shortLabel: 'Guide · Android',
    summary: 'Illustrated Android Chrome install guide tab inside PwaInstallGuideModal.',
    nodeKind: 'modal',
    phase: 'P2',
    componentFile: 'src/components/PwaInstallGuideModal.tsx',
    routeHint: '#/ (guide · Android)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await enableIosInstallBanner(page);
      await gotoApp(page);
      await page.getByTestId('pwa-open-guide-btn').click();
      await expect(page.getByTestId('pwa-install-guide-modal')).toBeVisible();
      await page.getByTestId('pwa-guide-tab-android').click();
      await expect(page.getByTestId('pwa-guide-panel-android')).toBeVisible();
    },
  },
  {
    id: 'M01',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'Notification Inbox (populated + admin)',
    shortLabel: 'Inbox · Populated',
    summary: 'Inbox modal showing unread push pointer alongside pinned Platform Admin Queue.',
    nodeKind: 'modal',
    next: [{ to: 'M02', label: 'Empty state', kind: 'branch' }],
    phase: 'P2',
    componentFile: 'src/components/NotificationInboxModal.tsx',
    routeHint: '#/ (inbox · populated)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      const { inviteUrl } = await submitPendingTripRequestAsMartin(page);
      const match = /#\/t\/([^/?]+)/.exec(inviteUrl);
      const tripId = match?.[1] ?? 'trip_visual_unknown';
      await page.evaluate(() => {
        window.localStorage.setItem('rm_device_uid', 'uid_visual_admin');
      });
      await page.reload();
      await expect(page.getByTestId('header-inbox-btn')).toBeVisible();
      await page.evaluate(async (tId) => {
        const bridge = (
          window as Window & {
            __RM_LOCAL_SYNC_BRIDGE__?: {
              pushInboxPointerForTest?: (p: Record<string, unknown>) => Promise<void>;
            };
          }
        ).__RM_LOCAL_SYNC_BRIDGE__;
        if (!bridge?.pushInboxPointerForTest) {
          throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__.pushInboxPointerForTest');
        }
        await bridge.pushInboxPointerForTest({
          kind: 'trip_approved',
          tripId: tId,
          deepLink: `#/t/${tId}`,
          scope: 'push',
        });
      }, tripId);
      await expect(page.getByTestId('header-inbox-btn-badge')).toHaveText('2');
      await page.getByTestId('header-inbox-btn').click();
      await expect(page.getByTestId('notification-inbox-modal')).toBeVisible();
      await expect(page.getByTestId('inbox-pinned-admin-section')).toBeVisible();
    },
  },
  {
    id: 'M02',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'Notification Inbox (empty state)',
    shortLabel: 'Inbox · Empty',
    summary: 'Empty Notification Inbox modal with push notification shortcut callout.',
    nodeKind: 'modal',
    phase: 'P2',
    componentFile: 'src/components/NotificationInboxModal.tsx',
    routeHint: '#/t/<tripId> (inbox · empty)',
    captureMode: 'viewport',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Notifikácie', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-trip-header-inbox-btn').click();
      await expect(page.getByTestId('notification-inbox-modal')).toBeVisible();
      await expect(page.getByTestId('inbox-empty-state')).toBeVisible();
    },
  },
  {
    id: 'M03',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'Notification Inbox · Unsaved-draft confirm',
    shortLabel: 'Inbox draft warn',
    summary: 'Tapping a notification while holding an unsaved expense draft prompts before discarding.',
    nodeKind: 'modal',
    phase: 'P2',
    componentFile: 'src/components/NotificationInboxModal.tsx',
    routeHint: '#/t/<tripId> (inbox discard confirm)',
    captureMode: 'viewport',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Draft', creator: 'Adam', members: 'Martin' });
      const hashMatch = /#\/t\/([^/?]+)/.exec(page.url());
      const tripId = hashMatch?.[1] ?? 'trip_visual_unknown';
      await page.evaluate(async (tId) => {
        const bridge = (
          window as Window & {
            __RM_LOCAL_SYNC_BRIDGE__?: {
              pushInboxPointerForTest?: (p: Record<string, unknown>) => Promise<void>;
            };
          }
        ).__RM_LOCAL_SYNC_BRIDGE__;
        if (!bridge?.pushInboxPointerForTest) {
          throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__.pushInboxPointerForTest');
        }
        await bridge.pushInboxPointerForTest({
          kind: 'trip_approved',
          tripId: tId,
          deepLink: `#/t/${tId}`,
          scope: 'push',
        });
      }, tripId);
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Rozpracovaná večera');
      await page.getByTestId('mobile-trip-header-inbox-btn').click();
      await expect(page.getByTestId('notification-inbox-modal')).toBeVisible();
      await page.locator('[data-testid^="inbox-item-"]').first().click();
      await expect(page.getByTestId('inbox-discard-draft-confirm')).toBeVisible();
    },
  },
  {
    id: 'N03',
    flow: 11,
    flowTitle: FLOW_TITLE,
    title: 'App Update available banner',
    shortLabel: 'App Update banner',
    summary: 'Calm non-blocking banner prompting reload when a newer build ID is detected.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/home/AppStatusBanners.tsx',
    routeHint: '#/ (app update probe)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await page.route('**/rozdelmudro/**', async (route) => {
        if (route.request().resourceType() === 'fetch') {
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><html><head><meta name="rm-build-id" content="visual-newer-build" /></head><body></body></html>',
          });
          return;
        }
        await route.fallback();
      });
      await page.clock.fastForward(6 * 60 * 1000);
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(page.getByTestId('app-update-banner')).toBeVisible();
    },
  },
];
