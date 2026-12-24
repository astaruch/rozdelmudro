import { expect } from '@playwright/test';
import {
  addSharedExpense,
  createOwnTrip,
  enableApprovalGateAsAdmin,
  goToMobileTab,
  gotoApp,
  linkEmailInAccount,
  seedMemberJoinedUnderApprovalGate,
  submitPendingTripRequestAsMartin,
  verifyCurrentEmailViaBridge,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_1_META: FlowMeta = {
  id: 1,
  slug: 'entry-home',
  title: 'Entry, Home & New Trip',
  summary:
    'Landing states (guest ON/OFF, guest home, signed-in empty, denied link), Home trip cards, paste invite, and 4-stage trip approval gate.',
  entryLabel: 'Opens app',
};

const FLOW_TITLE = FLOW_1_META.title;

async function prepareFreshApprovalVisitor(page: Parameters<VisualScenario['run']>[0]) {
  await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('rm_device_uid', 'uid_visual_visitor');
    } catch {
      // Ignore storage errors
    }
  });
}

export const FLOW_1_SCENARIOS: VisualScenario[] = [
  {
    id: 'E03',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Landing (guest mode ON)',
    shortLabel: 'Landing · Guest ON',
    summary: 'Default zero-trip welcome screen with 1-tap guest entry, compare modal, and demo trip.',
    nodeKind: 'start',
    next: [
      { to: 'E04', label: 'flag_guest=off', kind: 'branch' },
      { to: 'E06', label: 'Continue as guest', kind: 'primary' },
      { to: 'E05', label: 'Create account', kind: 'branch' },
    ],
    phase: 'P2',
    componentFile: 'src/components/home/WelcomeLandingView.tsx',
    routeHint: '#/ (0 trips, guest ON)',
    captureMode: 'fullPage',
    run: async (page) => {
      await prepareFreshApprovalVisitor(page);
      await page.goto('./');
      await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
      await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    },
  },
  {
    id: 'E04',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Landing (account-only mode)',
    shortLabel: 'Landing · Account only',
    summary: 'Welcome screen with ?flag_guest=off hiding guest entry and compare options.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/home/WelcomeLandingView.tsx',
    routeHint: '#/?flag_guest=off',
    captureMode: 'fullPage',
    run: async (page) => {
      await prepareFreshApprovalVisitor(page);
      await page.goto('./#/?flag_guest=off');
      await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
      await expect(page.getByTestId('continue-as-guest-btn')).toHaveCount(0);
    },
  },
  {
    id: 'E06',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Guest home (zero trips)',
    shortLabel: 'Guest home',
    summary: 'Post-1-tap guest home showing invite paste, demo trip, and back-to-login exit.',
    nodeKind: 'screen',
    phase: 'P2',
    componentFile: 'src/components/home/WelcomeLandingView.tsx',
    routeHint: '#/ (W1b guest home)',
    captureMode: 'fullPage',
    run: async (page) => {
      await prepareFreshApprovalVisitor(page);
      await page.goto('./');
      await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
      await page.getByTestId('continue-as-guest-btn').click();
      await expect(page.getByTestId('guest-home-view')).toBeVisible();
    },
  },
  {
    id: 'E05',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Signed-in empty (unverified email)',
    shortLabel: 'Signed-in empty',
    summary: 'Zero-trip signed-in view showing account badge and unverified email callout.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/home/WelcomeLandingView.tsx',
    routeHint: '#/ (W2 unverified)',
    captureMode: 'fullPage',
    run: async (page) => {
      await prepareFreshApprovalVisitor(page);
      await page.goto('./');
      await expect(page.getByTestId('welcome-landing-view')).toBeVisible();
      await page.getByTestId('auth-tab-create').click();
      await page.getByTestId('account-email-input').fill('visitor@example.com');
      await page.getByTestId('account-password-input').fill('bezpecne-heslo-14!');
      await page.getByTestId('auth-email-submit-btn').click();
      await expect(page.getByTestId('signed-empty-view')).toBeVisible();
      await expect(page.getByTestId('w2-unverified-email-callout')).toBeVisible();
    },
  },
  {
    id: 'E07',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Denied deep-link callout',
    shortLabel: 'Denied deep link',
    summary: 'Landing warning shown when opening a trip link the current visitor cannot access.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/home/WelcomeLandingView.tsx',
    routeHint: '#/t/<unknown>',
    captureMode: 'fullPage',
    run: async (page) => {
      await prepareFreshApprovalVisitor(page);
      await page.goto('./#/t/nonexistent_visual_trip');
      await expect(page.getByTestId('denied-deep-link-callout')).toBeVisible();
    },
  },
  {
    id: 'H01',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Home (active, archived & demo trips)',
    shortLabel: 'Home dashboard',
    summary: 'Trips dashboard with active SelectableRow card, archived trip, and demo card.',
    nodeKind: 'start',
    next: [
      { to: 'H02', label: 'Paste invite', kind: 'branch' },
      { to: 'H03', label: 'New trip (gate)', kind: 'primary' },
    ],
    phase: 'P2',
    componentFile: 'src/components/home/HomeView.tsx',
    routeHint: '#/ (populated)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Zima', creator: 'Adam', members: 'Martin, Lucia' });
      await addSharedExpense(page, { description: 'Chata', amountExpr: '48' });
      await page.goto('./');
      await createOwnTrip(page, { name: 'Leto Chorvátsko', creator: 'Adam', members: 'Eva' });
      await goToMobileTab(page, 'group');
      await page.getByTestId('toggle-trip-settled').click();
      await expect(page.getByTestId('trip-admin-notice')).toBeVisible();
      await page.goto('./');
      await expect(page.getByTestId('active-trips-list')).toBeVisible();
      await expect(page.getByTestId('settled-trips-list')).toBeVisible();
      await expect(page.getByTestId('demo-trip-home-section')).toBeVisible();
    },
  },
  {
    id: 'H02',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Paste invite panel (invalid URL)',
    shortLabel: 'Paste invite error',
    summary: 'Expanded Paste Invite panel validating a non-invite URL with inline error callout.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/home/PasteInvitePanel.tsx',
    routeHint: '#/ (paste invite)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await page.getByTestId('toggle-paste-invite').click();
      await page.getByTestId('paste-invite-input').fill('https://example.com/not-an-invite');
      await page.getByTestId('submit-paste-invite').click();
      await expect(page.getByTestId('paste-invite-error')).toBeVisible();
    },
  },
  {
    id: 'H03',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Approval gate · Stage 2a: Link email',
    shortLabel: 'Gate: Link email',
    summary: 'Guest who joined one trip is prompted to link an email account before requesting a trip.',
    nodeKind: 'state',
    next: [{ to: 'H04', label: 'Link email', kind: 'primary' }],
    phase: 'P2',
    componentFile: 'src/components/home/CreateTripPanel.tsx',
    routeHint: '#/ (create gate 2a)',
    captureMode: 'fullPage',
    run: async (page) => {
      await seedMemberJoinedUnderApprovalGate(page);
      await page.goto('./');
      await page.getByTestId('toggle-create-trip').click();
      await expect(page.getByTestId('create-trip-stage-link-email')).toBeVisible();
    },
  },
  {
    id: 'H04',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Approval gate · Stage 2b: Verify email',
    shortLabel: 'Gate: Verify email',
    summary: 'Linked unverified user sees verification reminder, resend, and refresh actions.',
    nodeKind: 'state',
    next: [{ to: 'H05', label: 'Verify email', kind: 'primary' }],
    phase: 'P2',
    componentFile: 'src/components/home/CreateTripPanel.tsx',
    routeHint: '#/ (create gate 2b)',
    captureMode: 'fullPage',
    run: async (page) => {
      await seedMemberJoinedUnderApprovalGate(page);
      await page.goto('./');
      await page.getByTestId('toggle-create-trip').click();
      await expect(page.getByTestId('create-trip-stage-link-email')).toBeVisible();
      await page.getByTestId('stage-link-email-btn').click();
      await linkEmailInAccount(page, {
        email: 'martin@example.com',
        password: 'velmi-bezpecne-heslo-14',
      });
      await page.getByTestId('account-continue-to-trip-request-btn').click();
      await expect(page.getByTestId('create-trip-stage-verify-email')).toBeVisible();
    },
  },
  {
    id: 'H05',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Approval gate · Stage 3: Request form',
    shortLabel: 'Gate: Request form',
    summary: 'Verified user sees the trip request form with Platform Admin transparency note.',
    nodeKind: 'screen',
    next: [{ to: 'H06', label: 'Submit request', kind: 'primary' }],
    phase: 'P2',
    componentFile: 'src/components/home/CreateTripPanel.tsx',
    routeHint: '#/ (create gate 3)',
    captureMode: 'fullPage',
    run: async (page) => {
      await seedMemberJoinedUnderApprovalGate(page);
      await page.goto('./');
      await page.getByTestId('toggle-create-trip').click();
      await expect(page.getByTestId('create-trip-stage-link-email')).toBeVisible();
      await page.getByTestId('stage-link-email-btn').click();
      await linkEmailInAccount(page, {
        email: 'martin@example.com',
        password: 'velmi-bezpecne-heslo-14',
      });
      await page.getByTestId('account-continue-to-trip-request-btn').click();
      await expect(page.getByTestId('create-trip-stage-verify-email')).toBeVisible();
      await verifyCurrentEmailViaBridge(page);
      await page.getByTestId('stage-check-email-verified-btn').click();
      await expect(page.getByTestId('request-trip-admin-note')).toBeVisible();
    },
  },
  {
    id: 'H06',
    flow: 1,
    flowTitle: FLOW_TITLE,
    title: 'Pending trip request (cancel confirm)',
    shortLabel: 'Pending request',
    summary: 'Submitted trip request queue on Home with inline cancel confirmation open.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/home/HomeView.tsx',
    routeHint: '#/ (pending request)',
    captureMode: 'fullPage',
    run: async (page) => {
      await submitPendingTripRequestAsMartin(page);
      await page.locator('[data-testid^="cancel-my-trip-request-"]').click();
      await expect(page.locator('[data-testid^="confirm-cancel-my-trip-request-"]')).toBeVisible();
    },
  },
];
