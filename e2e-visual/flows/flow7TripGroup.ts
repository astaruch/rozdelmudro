import { expect } from '@playwright/test';
import { setSimulatedOffline } from '../determinism';
import {
  SYNTHETIC_PAYMENT,
  addSharedExpense,
  configureMyPaymentProfile,
  createOwnTrip,
  enablePinForCurrentMember,
  goToMobileTab,
  gotoApp,
  seedMemberJoinedUnderApprovalGate,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_7_META: FlowMeta = {
  id: 7,
  slug: 'trip-group',
  title: 'Trip Settings & Group',
  summary: 'Invite link & QR, managing members and subgroups, payment/PIN setup, and archiving.',
  entryLabel: 'Opens Group tab',
};

const FLOW_TITLE = FLOW_7_META.title;

export const FLOW_7_SCENARIOS: VisualScenario[] = [
  {
    id: 'G02',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Invite link & QR code',
    shortLabel: 'Invite & QR',
    summary: 'Shareable trip invite link with the scannable QR code expanded.',
    nodeKind: 'start',
    next: [
      { to: 'G03', label: 'Add member', kind: 'branch' },
      { to: 'G09', label: 'Add >10 modal', kind: 'branch' },
      { to: 'G10', label: 'Add offline', kind: 'error' },
      { to: 'G05', label: 'New subgroup', kind: 'branch' },
      { to: 'G06', label: 'My payment & PIN', kind: 'branch' },
      { to: 'G08', label: 'Archive unsettled', kind: 'error' },
    ],
    phase: 'P1',
    componentFile: 'src/components/trip/TripInviteCard.tsx',
    routeHint: '#/t/<tripId> (Group QR)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Skupina', creator: 'Adam', members: 'Martin, Lucia' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('toggle-invite-qr').click();
      await expect(page.getByTestId('invite-qr-img')).toBeVisible();
    },
  },
  {
    id: 'G03',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Member added notice',
    shortLabel: 'Add member',
    summary: 'Members list confirming a newly added participant before they join via invite.',
    nodeKind: 'screen',
    phase: 'P1',
    componentFile: 'src/components/trip/TripMembersCard.tsx',
    routeHint: '#/t/<tripId> (Members)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Skupina', creator: 'Adam', members: 'Martin, Lucia' });
      await goToMobileTab(page, 'group');
      const modalTrigger = page.getByTestId('open-add-trip-members-btn');
      if ((await modalTrigger.count()) > 0) {
        await modalTrigger.click();
        await page.getByTestId('add-trip-members-textarea').fill('Petra');
        await page.getByTestId('add-members-submit-btn').click();
        await expect(page.getByTestId('trip-members-add-status')).toContainText('Petra');
      } else {
        // Fallback for base origin/main before AddTripMembersModal replaced the inline input
        await page.getByTestId('add-trip-member-input').fill('Petra');
        await page.getByTestId('add-trip-member-btn').click();
        await expect(page.getByTestId('member-mgmt-notice')).toBeVisible();
      }
    },
  },
  {
    id: 'G05',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Create subgroup form',
    shortLabel: 'New subgroup',
    summary: 'Inline form for saving reusable groups (like Car 1) for faster expense splitting.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/trip/TripSubgroupsCard.tsx',
    routeHint: '#/t/<tripId> (Subgroups)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Skupina', creator: 'Adam', members: 'Martin, Lucia' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('toggle-new-subgroup-btn').click();
      await page.getByTestId('subgroup-name-input').fill('Auto 1');
      await expect(page.getByTestId('save-subgroup-btn')).toBeVisible();
    },
  },
  {
    id: 'G06',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: My payment & PIN setup',
    shortLabel: 'My payment & PIN',
    summary: 'Synced global payment details plus the expanded 4-digit PIN protection form.',
    nodeKind: 'screen',
    phase: 'P1',
    componentFile: 'src/components/trip/TripMySettingsCard.tsx',
    routeHint: '#/t/<tripId> (My Settings)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Skupina', creator: 'Adam', members: 'Martin' });
      await configureMyPaymentProfile(page, SYNTHETIC_PAYMENT);
      await page.getByTestId('trip-pin-disclosure-summary').click();
      await expect(page.getByTestId('trip-global-payment-synced-badge')).toBeVisible();
      await expect(page.getByTestId('member-pin-input')).toBeVisible();
    },
  },
  {
    id: 'G08',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Archive unsettled trip confirm',
    shortLabel: 'Archive confirm',
    summary: 'Inline 2-step warning shown before archiving a trip with unpaid balances.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/trip/TripAdminCard.tsx',
    routeHint: '#/t/<tripId> (Admin settle confirm)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Skupina', creator: 'Adam', members: 'Martin' });
      await addSharedExpense(page, { description: 'Chata', amountExpr: '80' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('toggle-trip-settled').click();
      await expect(page.getByTestId('confirm-settle-warning')).toBeVisible();
      await expect(page.getByTestId('confirm-settle-trip-btn')).toBeVisible();
    },
  },
  {
    id: 'G04',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Admin member tools open',
    shortLabel: 'Admin tools',
    summary: 'Expanded Trip Admin disclosure for merging duplicate members and managing claims.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/trip/TripMembersCard.tsx',
    routeHint: '#/t/<tripId> (Admin tools)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Správa', creator: 'Adam', members: 'Martin, Lucia' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('toggle-admin-tools-btn').click();
      await expect(page.getByTestId('admin-merge-source-select')).toBeVisible();
      await expect(page.getByTestId('admin-merge-target-select')).toBeVisible();
    },
  },
  {
    id: 'G07',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Active PIN protection controls',
    shortLabel: 'PIN enabled',
    summary: 'My Settings PIN disclosure after enabling a 4-digit PIN (Update & Remove buttons).',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/trip/TripMySettingsCard.tsx',
    routeHint: '#/t/<tripId> (PIN enabled)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry PIN', creator: 'Adam', members: 'Martin' });
      await enablePinForCurrentMember(page, '1234');
      await expect(page.getByTestId('update-pin-btn')).toBeVisible();
      await expect(page.getByTestId('disable-pin-btn')).toBeVisible();
    },
  },
  {
    id: 'G09',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Add members modal (>10 confirm)',
    shortLabel: 'Add >10 modal',
    summary:
      'Shared AddTripMembersModal opened from Trip Menu showing the 2-step confirmation footer for adding >10 members at once.',
    nodeKind: 'modal',
    phase: 'P2',
    componentFile: 'src/components/trip/AddTripMembersModal.tsx',
    routeHint: '#/t/<tripId> (Add members >10)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Chata', creator: 'Adam', members: 'Martin, Lucia' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('open-add-trip-members-btn').click();
      await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
      const elevenNames = Array.from({ length: 11 }, (_, i) => `Hosť ${i + 1}`).join(', ');
      await page.getByTestId('add-trip-members-textarea').fill(elevenNames);
      await page.getByTestId('add-members-submit-btn').click();
      await expect(page.getByTestId('add-members-large-batch-confirm')).toBeVisible();
    },
  },
  {
    id: 'G10',
    flow: 7,
    flowTitle: FLOW_TITLE,
    title: 'Group tab: Add members modal (offline)',
    shortLabel: 'Add offline',
    summary:
      'Shared AddTripMembersModal opened from Trip Menu while offline in cloud mode showing Wi-Fi-off callout and disabled submit.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/trip/AddTripMembersModal.tsx',
    routeHint: '#/t/<tripId> (Add members offline)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await seedMemberJoinedUnderApprovalGate(page, { tripName: 'Tatry Skupina Offline' });
      await goToMobileTab(page, 'group');
      await setSimulatedOffline(page, true);
      await page.getByTestId('open-add-trip-members-btn').click();
      await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
      await page.getByTestId('add-trip-members-textarea').fill('Katka');
      await expect(page.getByTestId('add-members-offline-callout')).toBeVisible();
      await expect(page.getByTestId('add-members-submit-btn')).toBeDisabled();
    },
  },
];
