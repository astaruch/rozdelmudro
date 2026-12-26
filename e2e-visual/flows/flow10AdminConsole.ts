import { expect } from '@playwright/test';
import {
  createOwnTrip,
  enableApprovalGateAsAdmin,
  getOwnTripInviteUrl,
  gotoApp,
  submitPendingTripRequestAsMartin,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_10_META: FlowMeta = {
  id: 10,
  slug: 'admin',
  title: 'Platform Admin Console',
  summary:
    'Platform Admin Approvals queue with reject confirm, Feature Flags diff confirm, and Shareable Variant Links generator.',
  entryLabel: 'Opens Admin',
};

const FLOW_TITLE = FLOW_10_META.title;

async function switchBackToAdminAndReload(page: Parameters<VisualScenario['run']>[0]) {
  await page.evaluate(() => {
    window.localStorage.setItem('rm_device_uid', 'uid_visual_admin');
  });
  await page.reload();
}

export const FLOW_10_SCENARIOS: VisualScenario[] = [
  {
    id: 'D01',
    flow: 10,
    flowTitle: FLOW_TITLE,
    title: 'Approvals queue (pending request)',
    shortLabel: 'Approvals queue',
    summary: 'Platform Admin sees pending trip request with requester email lookup and actions.',
    nodeKind: 'start',
    next: [
      { to: 'D02', label: 'Reject request', kind: 'error' },
      { to: 'D03', label: 'Flags tab', kind: 'branch' },
      { to: 'D04', label: 'Links tab', kind: 'branch' },
    ],
    phase: 'P2',
    componentFile: 'src/components/admin/AdminConsoleView.tsx',
    routeHint: '#/admin (Approvals tab)',
    captureMode: 'fullPage',
    run: async (page) => {
      await submitPendingTripRequestAsMartin(page);
      await switchBackToAdminAndReload(page);
      await expect(page.getByTestId('header-admin-btn-pending-badge')).toBeVisible();
      await page.getByTestId('header-admin-btn').click();
      await expect(page.getByTestId('admin-console-view')).toBeVisible();
      await expect(page.getByTestId('platform-admin-requests-card')).toContainText(
        'martin@example.com',
      );
    },
  },
  {
    id: 'D02',
    flow: 10,
    flowTitle: FLOW_TITLE,
    title: 'Approvals queue · Reject confirm',
    shortLabel: 'Reject confirm',
    summary: '2-step inline confirmation box before rejecting a pending trip creation request.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/account/AdminApprovalQueueCard.tsx',
    routeHint: '#/admin (reject confirm)',
    captureMode: 'fullPage',
    run: async (page) => {
      await submitPendingTripRequestAsMartin(page);
      await switchBackToAdminAndReload(page);
      await expect(page.getByTestId('header-admin-btn-pending-badge')).toBeVisible();
      await page.getByTestId('header-admin-btn').click();
      await expect(page.getByTestId('platform-admin-requests-card')).toBeVisible();
      await page.locator('[data-testid^="admin-reject-request-"]').click();
      await expect(page.locator('[data-testid^="admin-confirm-reject-box-"]')).toBeVisible();
    },
  },
  {
    id: 'D03',
    flow: 10,
    flowTitle: FLOW_TITLE,
    title: 'Feature Flags tab (diff confirm)',
    shortLabel: 'Feature Flags',
    summary: 'Toggled guestMode flag with unsaved badge and diff-aware save confirmation open.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/admin/AdminFeatureFlagsTab.tsx',
    routeHint: '#/admin (Flags tab)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await page.getByTestId('header-admin-btn').click();
      await expect(page.getByTestId('admin-feature-flags-panel')).toBeVisible();
      await page.getByTestId('admin-flag-guest-mode-switch').click();
      await expect(page.getByTestId('admin-flags-unsaved-badge')).toBeVisible();
      await page.getByTestId('admin-flags-save-btn').click();
      await expect(page.getByTestId('admin-flags-confirm-save-btn')).toBeVisible();
    },
  },
  {
    id: 'D04',
    flow: 10,
    flowTitle: FLOW_TITLE,
    title: 'Share Links tab (invite variant ON)',
    shortLabel: 'Share Links',
    summary: 'Admin invite-link generator appending &flag_guest=on to an existing trip invite URL.',
    nodeKind: 'screen',
    phase: 'P2',
    componentFile: 'src/components/admin/AdminShareLinksTab.tsx',
    routeHint: '#/admin (Links tab)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Odkaz', creator: 'Adam', members: 'Martin' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await page.goto('./');
      await page.getByTestId('header-admin-btn').click();
      await page.getByTestId('admin-tab-links').click();
      await page.getByTestId('admin-links-kind-invite').click();
      await page.getByTestId('admin-links-invite-input').fill(inviteUrl);
      await page.getByTestId('admin-links-flag-guestMode-on').click();
      await expect(page.getByTestId('admin-links-generated-url')).toBeVisible();
    },
  },
];
