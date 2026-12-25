import { expect } from '@playwright/test';
import {
  SYNTHETIC_CZ_PAYMENT,
  SYNTHETIC_PAYMENT,
  addSharedExpense,
  configureMyPaymentProfile,
  createOwnTrip,
  getOwnTripInviteUrl,
  goToMobileTab,
  gotoApp,
  joinAsMember,
  openDemoTrip,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_5_META: FlowMeta = {
  id: 5,
  slug: 'balances',
  title: 'Balances & Paying Friends',
  summary: 'Who owes whom, marking transfers paid, and QR / Revolut / TWINT payment options.',
  entryLabel: 'Opens Balances tab',
};

const FLOW_TITLE = FLOW_5_META.title;

export const FLOW_5_SCENARIOS: VisualScenario[] = [
  {
    id: 'B01',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Balances overview & transfer list',
    shortLabel: 'Balances overview',
    summary: 'Personal KPI cards, simplified suggested transfers, and every member balance.',
    nodeKind: 'start',
    next: [
      { to: 'B03', label: 'Mark paid', kind: 'branch' },
      { to: 'P01', label: 'Pay (with IBAN)', kind: 'primary' },
      { to: 'P03', label: 'Demo Pay', kind: 'branch' },
      { to: 'P04', label: 'Pay (no IBAN)', kind: 'error' },
    ],
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/BalancesView.tsx',
    routeHint: '#/t/demo (Balances)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await goToMobileTab(page, 'balances');
      await expect(page.getByTestId('balances-kpi-strip')).toBeVisible();
    },
  },
  {
    id: 'B03',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Marked paid (Undo bar)',
    shortLabel: 'Settled + Undo bar',
    summary: 'In-place confirmation row after tapping Mark Paid, showing the 3-second Undo action.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/BalancesView.tsx',
    routeHint: '#/t/<tripId> (settled undo)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vyrovnanie', creator: 'Adam', members: 'Martin' });
      await addSharedExpense(page, { description: 'Chata', amountExpr: '80' });
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="settle-transfer-"]').first().click();
      await expect(page.locator('[data-testid^="settled-row-"]').first()).toBeVisible();
      await expect(page.locator('[data-testid^="undo-settlement-"]').first()).toBeVisible();
    },
  },
  {
    id: 'B04',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'All settled (empty transfers)',
    shortLabel: 'All settled',
    summary: 'Clean zero-balance confirmation when nobody owes anything in the trip.',
    nodeKind: 'start',
    phase: 'P1',
    componentFile: 'src/components/BalancesView.tsx',
    routeHint: '#/t/<tripId> (all settled)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Čistý', creator: 'Adam', members: 'Martin' });
      await goToMobileTab(page, 'balances');
      await expect(page.getByTestId('balances-all-settled')).toBeVisible();
    },
  },
  {
    id: 'P01',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Pay sheet: Domestic QR, Revolut & TWINT',
    shortLabel: 'Domestic QR modal',
    summary: 'PAY by square QR code, payer payment note copy buttons, Revolut link, and TWINT.',
    nodeKind: 'modal',
    next: [{ to: 'P02', label: 'SEPA tab', kind: 'branch' }],
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/<tripId> (PaymentModal)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Platba', creator: 'Adam', members: 'Martin' });
      const inviteUrl = await configureMyPaymentProfile(page, SYNTHETIC_PAYMENT);
      await addSharedExpense(page, { description: 'Chata ubytovanie', amountExpr: '80' });
      await joinAsMember(page, inviteUrl, 'Martin', 'uid_visual_martin_payer');
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-"]').first().click();
      await expect(page.getByTestId('payment-modal')).toBeVisible();
      await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    },
  },
  {
    id: 'P02',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Pay sheet: SEPA EPC tab',
    shortLabel: 'SEPA QR modal',
    summary: 'Cross-border Eurozone SEPA EPC QR view with payer payment note and copy actions.',
    nodeKind: 'modal',
    phase: 'P1',
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/<tripId> (SEPA QR tab)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Platba', creator: 'Adam', members: 'Martin' });
      const inviteUrl = await configureMyPaymentProfile(page, SYNTHETIC_PAYMENT);
      await addSharedExpense(page, { description: 'Chata ubytovanie', amountExpr: '80' });
      await joinAsMember(page, inviteUrl, 'Martin', 'uid_visual_martin_sepa');
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-"]').first().click();
      await expect(page.getByTestId('payment-modal')).toBeVisible();
      await page.getByTestId('qr-tab-sepa').click();
      await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    },
  },
  {
    id: 'P03',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Pay sheet: Demo warning banner',
    shortLabel: 'Demo QR warning',
    summary: 'Warning banner in Demo trip clarifying that the preview QR uses synthetic data.',
    nodeKind: 'modal',
    phase: 'P1',
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/demo (demo QR warning)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-mem_demo_a-"]').first().click();
      await expect(page.getByTestId('payment-modal')).toBeVisible();
      await expect(page.getByTestId('payment-demo-qr-warning')).toBeVisible();
      await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    },
  },
  {
    id: 'P04',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Pay sheet: Recipient missing payment info',
    shortLabel: 'Missing IBAN fallback',
    summary: 'Fallback prompt when the friend has not entered any IBAN, Revolut, or TWINT details yet.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/<tripId> (empty profile)',
    captureMode: 'viewport',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Bez IBAN', creator: 'Adam', members: 'Martin' });
      const inviteUrl = await getOwnTripInviteUrl(page);
      await addSharedExpense(page, { description: 'Chata', amountExpr: '80' });
      await joinAsMember(page, inviteUrl, 'Martin', 'uid_visual_martin_noiban');
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-"]').first().click();
      await expect(page.getByTestId('payment-modal-empty')).toBeVisible();
    },
  },
  {
    id: 'B02',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Missing payment prompt & Remind action',
    shortLabel: 'Missing payment + Remind',
    summary: 'When owed money without saved banking details, shows setup prompt and Remind button.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/BalancesView.tsx',
    routeHint: '#/t/<tripId> (Balances owed, no IBAN)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Pripomienka', creator: 'Adam', members: 'Martin' });
      await addSharedExpense(page, { description: 'Chata', amountExpr: '60' });
      await goToMobileTab(page, 'balances');
      await expect(page.getByTestId('balances-missing-payment-card')).toBeVisible();
      await expect(page.getByTestId('balances-missing-payment-cta')).toBeVisible();
      await expect(page.locator('[data-testid^="remind-transfer-"]').first()).toBeVisible();
    },
  },
  {
    id: 'P05',
    flow: 5,
    flowTitle: FLOW_TITLE,
    title: 'Pay sheet: Czech QR Platba (SPAYD)',
    shortLabel: 'Czech SPAYD QR',
    summary: 'Czech IBAN in an EUR trip displays SPAYD QR Platba with non-CZK currency warning.',
    nodeKind: 'modal',
    phase: 'P2',
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/<tripId> (Czech SPAYD QR)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Praha Víkend', creator: 'Adam', members: 'Martin' });
      const inviteUrl = await configureMyPaymentProfile(page, SYNTHETIC_CZ_PAYMENT);
      await addSharedExpense(page, { description: 'Hotel', amountExpr: '80' });
      await joinAsMember(page, inviteUrl, 'Martin', 'uid_visual_cz_payer');
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-"]').first().click();
      await expect(page.getByTestId('payment-modal')).toBeVisible();
      await expect(page.getByTestId('qr-tab-domestic')).toBeVisible();
      await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    },
  },
];
