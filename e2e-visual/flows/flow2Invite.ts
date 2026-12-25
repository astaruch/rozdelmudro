import { expect } from '@playwright/test';
import { waitForVisualReady } from '../determinism';
import {
  createOwnTrip,
  enableApprovalGateAsAdmin,
  enablePinForCurrentMember,
  getOwnTripInviteUrl,
  gotoApp,
  markLocalMembersClaimedInIdb,
  switchToFreshVisitor,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_2_META: FlowMeta = {
  id: 2,
  slug: 'invite',
  title: 'Invite & Joining a Trip',
  summary: 'Opening a shared invite link, choosing guest or account, and claiming your name.',
  entryLabel: 'Opens invite link',
};

const FLOW_TITLE = FLOW_2_META.title;

export const FLOW_2_SCENARIOS: VisualScenario[] = [
  {
    id: 'I05',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Already a member (quick re-entry)',
    shortLabel: 'Already joined',
    summary: 'Returning trip member opens the invite link again and jumps straight back in.',
    nodeKind: 'start',
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (claimed)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-already-joined-card')).toBeVisible();
    },
  },
  {
    id: 'I06',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Step 1: Guest or Sign-in',
    shortLabel: 'Step 1: Guest / Sign-in',
    summary: 'New visitor chooses 1-tap guest entry, signs in with an account, or compares options.',
    nodeKind: 'start',
    next: [
      { to: 'I08', label: 'Continue as guest', kind: 'primary' },
      { to: 'I07', label: 'Sign in (merge)', kind: 'branch' },
      { to: 'M05', label: 'Compare options', kind: 'branch' },
    ],
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (Step 1)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page);
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_step1');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-step1-card')).toBeVisible();
      await expect(page.getByTestId('invite-continue-as-guest-btn')).toBeVisible();
    },
  },
  {
    id: 'M05',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Compare guest vs account sheet',
    shortLabel: 'Compare options',
    summary: '4-column comparison table contrasting Guest, Guest + PIN, and Signed-in Account.',
    nodeKind: 'modal',
    phase: 'P1',
    componentFile: 'src/components/AccountCompareDialog.tsx',
    routeHint: '#/t/<tripId>?k=... (Compare modal)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await enableApprovalGateAsAdmin(page);
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_compare');
      await page.goto(inviteUrl);
      await page.getByTestId('invite-compare-options-btn').click();
      await expect(page.getByTestId('account-compare-dialog')).toBeVisible();
      await expect(page.getByTestId('account-compare-table')).toBeVisible();
    },
  },
  {
    id: 'I08',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Step 2: Pick or add your name',
    shortLabel: 'Step 2: Pick name',
    summary: 'List of available trip members plus the option to add yourself as a new member.',
    nodeKind: 'screen',
    next: [
      { to: 'I09', label: 'Select member', kind: 'primary' },
      { to: 'I10', label: 'Type existing name', kind: 'branch' },
      { to: 'I11', label: 'Expand taken (>5)', kind: 'branch' },
      { to: 'I14', label: 'All taken', kind: 'branch' },
      { to: 'I12', label: 'Tap PIN-locked', kind: 'error' },
    ],
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (Step 2)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_step2');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
    },
  },
  {
    id: 'I09',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Member selected (sticky Join bar)',
    shortLabel: 'Selected + Join bar',
    summary: 'Member radio is selected and the sticky bottom Join button is ready to confirm.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (Step 2 selected)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_step2_sel');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
      await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Martin' }).click();
      await expect(page.getByTestId('invite-sticky-cta-bar')).toBeVisible();
    },
  },
  {
    id: 'I10',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Duplicate name warning',
    shortLabel: 'Duplicate warning',
    summary: 'Warned when typing a name that already exists as an unclaimed member in the trip.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (duplicate name)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_dup');
      await page.goto(inviteUrl);
      await page.getByTestId('invite-new-member-toggle').click();
      await page.getByTestId('invite-new-member-input').fill('Martin');
      await expect(page.getByTestId('invite-dup-available-warning')).toBeVisible();
    },
  },
  {
    id: 'I12',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'PIN unlock & wrong-PIN error',
    shortLabel: 'PIN unlock error',
    summary: 'Reclaiming a PIN-protected member slot after entering an incorrect 4-digit PIN.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (PIN error)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pozvánka', creator: 'Adam', members: 'Martin' });
      await enablePinForCurrentMember(page, '1234');
      const inviteUrl = await getOwnTripInviteUrl(page);
      await switchToFreshVisitor(page, 'uid_visual_guest_pin');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-taken-list')).toBeVisible();
      await page.getByTestId('invite-taken-list').locator('[data-testid^="invite-member-"]').filter({ hasText: 'Adam' }).click();
      await expect(page.getByTestId('invite-pin-form')).toBeVisible();
      await page.getByTestId('invite-pin-input').fill('0000');
      await page.getByTestId('invite-submit-pin').click();
      await expect(page.getByTestId('invite-pin-error')).toBeVisible();
    },
  },
  {
    id: 'I07',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Step 1b: Shared-PC merge consent',
    shortLabel: 'Step 1b: Merge',
    summary: 'Signing into an existing account while holding anonymous guest trips asks for merge consent.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (Step 1b merge)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Prvý', creator: 'Adam', members: 'Martin' });
      const inviteUrl1 = await getOwnTripInviteUrl(page);
      await page.goto('./');
      await createOwnTrip(page, { name: 'Alpy Druhý', creator: 'Adam', members: 'Lucia' });
      const inviteUrl2 = await getOwnTripInviteUrl(page);

      await page.evaluate(() => {
        const bridge = (
          window as Window & {
            __RM_LOCAL_SYNC_BRIDGE__?: {
              seedSimulatedCloudAccount?: (input: {
                uid: string;
                email: string;
                password: string;
                emailVerified?: boolean;
                displayName?: string;
              }) => void;
            };
          }
        ).__RM_LOCAL_SYNC_BRIDGE__;
        if (!bridge?.seedSimulatedCloudAccount) {
          throw new Error('Missing __RM_LOCAL_SYNC_BRIDGE__.seedSimulatedCloudAccount');
        }
        bridge.seedSimulatedCloudAccount({
          uid: 'uid_visual_cloud_user',
          email: 'cloud@example.com',
          password: 'velmi-bezpecne-heslo-14',
          emailVerified: true,
          displayName: 'Martin',
        });
      });

      await switchToFreshVisitor(page, 'uid_visual_guest_merge');
      await page.goto(`${inviteUrl1}&flag_guest=on`);
      await expect(page.getByTestId('invite-step1-card')).toBeVisible();
      await page.getByTestId('invite-continue-as-guest-btn').click();
      await expect(page.getByTestId('invite-step2-member-form')).toBeVisible();
      await page.locator('[data-testid^="invite-member-"]').filter({ hasText: 'Martin' }).click();
      await page.getByTestId('invite-step2-submit-btn').click();
      await expect(page.getByTestId('invite-join-view')).toHaveCount(0);
      await expect(page.getByTestId('mobile-trip-header-account-btn')).toBeVisible();
      await waitForVisualReady(page);

      await page.goto(`${inviteUrl2}&flag_guest=on`);
      await expect(page.getByTestId('invite-step1-card')).toBeVisible();
      await page.getByTestId('auth-tab-signin').click();
      await page.getByTestId('account-email-input').fill('cloud@example.com');
      await page.getByTestId('account-password-input').fill('velmi-bezpecne-heslo-14');
      await page.getByTestId('auth-email-submit-btn').click();
      await expect(page.getByTestId('invite-step1b-merge-card')).toBeVisible();
      await expect(page.getByTestId('invite-merge-summary-callout')).toBeVisible();
    },
  },
  {
    id: 'I11',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'Taken members (>5 expanded)',
    shortLabel: 'Taken list (>5)',
    summary: 'Step 2 with more than 5 claimed members expanded after clicking Show all.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (taken expanded)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, {
        name: 'Tatry Skupina',
        creator: 'Adam',
        members: 'Petra, Eva, Marek, Lucia, Jana, Filip, Peter',
      });
      const inviteUrl = await getOwnTripInviteUrl(page);
      const updated = await markLocalMembersClaimedInIdb(page, [
        'Petra',
        'Eva',
        'Marek',
        'Lucia',
        'Jana',
      ]);
      expect(updated).toBe(5);
      await switchToFreshVisitor(page, 'uid_visual_taken_list');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-taken-toggle-all-btn')).toBeVisible();
      await page.getByTestId('invite-taken-toggle-all-btn').click();
      await expect(page.getByTestId('invite-taken-list')).toBeVisible();
    },
  },
  {
    id: 'I14',
    flow: 2,
    flowTitle: FLOW_TITLE,
    title: 'All members claimed (new member only)',
    shortLabel: 'New member only',
    summary: 'Fallback Step 2 view when every existing slot is taken so visitors add a new name.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/InviteJoinView.tsx',
    routeHint: '#/t/<tripId>?k=... (all taken)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Plný', creator: 'Adam', members: 'Martin, Lucia' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      const updated = await markLocalMembersClaimedInIdb(page, ['Martin', 'Lucia']);
      expect(updated).toBe(2);
      await switchToFreshVisitor(page, 'uid_visual_all_taken');
      await page.goto(inviteUrl);
      await expect(page.getByTestId('invite-empty-available-new-member')).toBeVisible();
    },
  },
];
