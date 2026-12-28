import { expect } from '@playwright/test';
import {
  SYNTHETIC_PAYMENT,
  createOwnTrip,
  enableApprovalGateAsAdmin,
  gotoApp,
  linkEmailInAccount,
  normalizeAppVersionRowForVisual,
  normalizeBuildIdForVisual,
  seedExpenseConflictViaBridge,
  seedMemberJoinedUnderApprovalGate,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_9_META: FlowMeta = {
  id: 9,
  slug: 'account',
  title: 'Account Settings (Účet)',
  summary:
    'Guest split auth, unverified email linking, global payment wallet, push lock-screen preview, appearance & Christmas Snow switch, wipe confirm, and diagnostics.',
  entryLabel: 'Opens Profile',
};

const FLOW_TITLE = FLOW_9_META.title;

export const FLOW_9_SCENARIOS: VisualScenario[] = [
  {
    id: 'A01',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Guest profile & split auth tabs',
    shortLabel: 'Guest + auth form',
    summary: 'Anonymous profile with Create Account tab expanded, 14+ char cue, and wallet gate.',
    nodeKind: 'start',
    next: [
      { to: 'A02', label: 'Link email', kind: 'primary' },
      { to: 'A04', label: 'Push settings', kind: 'branch' },
      { to: 'A05', label: 'Appearance', kind: 'branch' },
      { to: 'A06', label: 'Wipe device', kind: 'error' },
      { to: 'A07', label: 'Diagnostics', kind: 'branch' },
    ],
    phase: 'P2',
    componentFile: 'src/components/AccountSettingsView.tsx',
    routeHint: '#/account (guest + create tab)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await page.getByTestId('header-account-btn').click();
      await expect(page.getByTestId('account-settings-view')).toBeVisible();
      await expect(page.getByTestId('profile-hero-card')).toBeVisible();
      await page.getByTestId('open-signin-form-btn').click();
      await page.getByTestId('auth-tab-create').click();
      await expect(page.getByTestId('auth-password-length-cue')).toBeVisible();
      await expect(page.getByTestId('wallet-account-required-callout')).toBeVisible();
    },
  },
  {
    id: 'A02',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Unverified email & continue CTA',
    shortLabel: 'Unverified email',
    summary: 'Profile identity card after linking email from the New Trip gate before verification.',
    nodeKind: 'state',
    next: [{ to: 'A03', label: 'Setup wallet', kind: 'primary' }, { to: 'A08', label: 'Log out', kind: 'branch' }],
    phase: 'P2',
    componentFile: 'src/components/account/ProfileIdentityCard.tsx',
    routeHint: '#/account (unverified)',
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
      await expect(page.getByTestId('account-email-unverified-box')).toBeVisible();
      await expect(page.getByTestId('account-continue-to-trip-request-btn')).toBeVisible();
    },
  },
  {
    id: 'A03',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Global payment wallet summary',
    shortLabel: 'Payment wallet',
    summary: 'Saved default IBAN wallet summary card with 1-tap Copy IBAN action.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/account/GlobalPaymentCard.tsx',
    routeHint: '#/account (saved wallet)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await page.getByTestId('header-account-btn').click();
      await expect(page.getByTestId('account-settings-view')).toBeVisible();
      await page.getByTestId('open-signin-form-btn').click();
      await page.getByTestId('auth-tab-create').click();
      await page.getByTestId('account-email-input').fill('martin@example.com');
      await page.getByTestId('account-password-input').fill('velmi-bezpecne-heslo-14');
      await page.getByTestId('auth-email-submit-btn').click();
      await expect(page.getByTestId('wallet-setup-payments-btn')).toBeVisible();
      await page.getByTestId('wallet-setup-payments-btn').click();
      await page.locator('#global-payment-iban-input').fill(SYNTHETIC_PAYMENT.iban);
      await page.getByTestId('global-payment-holder-input').fill(SYNTHETIC_PAYMENT.holder);
      await page.getByTestId('save-global-payments-btn').click();
      await expect(page.getByTestId('wallet-payment-summary')).toBeVisible();
      await expect(page.getByTestId('copy-saved-iban-btn')).toBeVisible();
    },
  },
  {
    id: 'A04',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Push settings & lock-screen preview',
    shortLabel: 'Push & fair use',
    summary: 'Expanded Push & Install card with lock-screen preview and Fair-Use summary disclosure.',
    nodeKind: 'screen',
    phase: 'P2',
    componentFile: 'src/components/account/PushAndInstallCard.tsx',
    routeHint: '#/account (push expanded)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await page.getByTestId('header-account-btn').click();
      await expect(page.getByTestId('push-settings-card')).toBeVisible();
      await page.getByTestId('push-advanced-summary').click();
      await expect(page.getByTestId('lockscreen-push-preview')).toBeVisible();
      await page.getByTestId('account-fair-use-disclosure').locator('summary').click();
    },
  },
  {
    id: 'A05',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Appearance & Christmas Snow switch',
    shortLabel: 'Appearance + Snow',
    summary: 'Language/theme card with Christmas Snow flag enabled showing the snow toggle.',
    nodeKind: 'screen',
    phase: 'P2',
    componentFile: 'src/components/account/AppearanceCard.tsx',
    routeHint: '#/account (flag_snow=on)',
    captureMode: 'fullPage',
    run: async (page) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('./#/?flag_snow=on');
      await expect(page.getByTestId('header-account-btn')).toBeVisible();
      await page.getByTestId('header-account-btn').click();
      await expect(page.getByTestId('appearance-christmas-snow-switch')).toBeVisible();
      await expect(page.getByTestId('appearance-christmas-snow-switch')).toBeEnabled();
    },
  },
  {
    id: 'A06',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Wipe session confirm (dirty outbox)',
    shortLabel: 'Wipe confirm (dirty)',
    summary: '2-step Wipe confirmation box warning about unresolved offline conflicts before clearing.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/account/WipeSessionConfirm.tsx',
    routeHint: '#/account (wipe confirm)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Záloha', creator: 'Adam', members: 'Martin' });
      await seedExpenseConflictViaBridge(page);
      await page.getByTestId('mobile-trip-header-account-btn').click();
      await expect(page.getByTestId('wipe-device-cache')).toBeVisible();
      await page.getByTestId('wipe-device-cache').click();
      await expect(page.getByTestId('wipe-confirm-box')).toBeVisible();
    },
  },
  {
    id: 'A07',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'About & technical diagnostics',
    shortLabel: 'Diagnostics',
    summary: 'Expanded technical diagnostics inside About showing deterministic app version and account ID.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/AccountSettingsView.tsx',
    routeHint: '#/account (diagnostics)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await normalizeBuildIdForVisual(page);
      await page.getByTestId('header-account-btn').click();
      await page.getByTestId('account-diagnostics-disclosure').locator('summary').click();
      await expect(page.getByTestId('app-version-row')).toBeVisible();
      await normalizeAppVersionRowForVisual(page);
      await expect(page.getByTestId('account-uid-row')).toBeVisible();
    },
  },
  {
    id: 'A08',
    flow: 9,
    flowTitle: FLOW_TITLE,
    title: 'Signed-in Log out confirmation',
    shortLabel: 'Log out confirm',
    summary: 'Calm neutral 2-step Log out confirmation inside ProfileIdentityCard for a signed-in account.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/account/ProfileIdentityCard.tsx',
    routeHint: '#/account (log out confirm)',
    captureMode: 'fullPage',
    run: async (page) => {
      await enableApprovalGateAsAdmin(page, 'uid_visual_admin');
      await gotoApp(page);
      await page.getByTestId('header-account-btn').click();
      await expect(page.getByTestId('account-settings-view')).toBeVisible();
      await page.getByTestId('open-signin-form-btn').click();
      await page.getByTestId('auth-tab-create').click();
      await page.getByTestId('account-email-input').fill('martin@example.com');
      await page.getByTestId('account-password-input').fill('velmi-bezpecne-heslo-14');
      await page.getByTestId('auth-email-submit-btn').click();
      await expect(page.getByTestId('profile-logout-btn')).toBeVisible();
      await page.getByTestId('profile-logout-btn').click();
      await expect(page.getByTestId('profile-logout-confirm-box')).toBeVisible();
    },
  },
];
