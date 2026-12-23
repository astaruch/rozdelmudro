import { expect, type Page } from '@playwright/test';
import {
  SYNTHETIC_PAYMENT,
  addSharedExpense,
  configureMyPaymentProfile,
  createOwnTrip,
  goToMobileTab,
  gotoApp,
  joinAsMember,
  openDemoTrip,
} from './driver';

export interface VisualScenario {
  id: string;
  flow: number;
  flowTitle: string;
  title: string;
  phase: 'P1' | 'P2' | 'P3';
  smoke?: boolean;
  componentFile: string;
  routeHint: string;
  captureMode: 'fullPage' | 'viewport';
  tallModal?: boolean;
  run: (page: Page) => Promise<void>;
}

/**
 * PR 1 Smoke Subset (5 core scenarios covering Expenses, ExpenseForm,
 * Balances, PaymentModal with QR + tall pass, and Stats).
 * Flows 1-9 expand directly in this registry in PR 2 and PR 3.
 */
export const VISUAL_SCENARIOS: VisualScenario[] = [
  {
    id: 'X01',
    flow: 3,
    flowTitle: 'Trip Expenses & Expense Form',
    title: 'Demo Expenses feed (date-grouped)',
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (Expenses)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await expect(page.getByTestId('expenses-view')).toBeVisible();
    },
  },
  {
    id: 'F01',
    flow: 3,
    flowTitle: 'Trip Expenses & Expense Form',
    title: 'Expense Form + inline math preview',
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/ExpenseFormView.tsx',
    routeHint: '#/t/<tripId> (New Expense)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, {
        name: 'Tatry Vizuál',
        creator: 'Adam',
        members: 'Martin, Lucia',
      });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await expect(page.getByTestId('expense-form-view')).toBeVisible();
      await page.getByTestId('expense-description-input').fill('Chata a večera');
      await page.getByTestId('expense-amount-input').fill('24+18.50+12');
      await expect(page.getByTestId('amount-math-preview')).toBeVisible();
    },
  },
  {
    id: 'B01',
    flow: 4,
    flowTitle: 'Balances, Settlements & Payment Modal',
    title: 'Balances KPI + prioritized transfers + members',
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
    id: 'P01',
    flow: 4,
    flowTitle: 'Balances, Settlements & Payment Modal',
    title: 'Payment Modal: Domestic QR + Payer Note + Revolut + TWINT',
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/PaymentModal.tsx',
    routeHint: '#/t/<tripId> (Balances -> PaymentModal)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, {
        name: 'Tatry Platba',
        creator: 'Adam',
        members: 'Martin',
      });
      const inviteUrl = await configureMyPaymentProfile(page, SYNTHETIC_PAYMENT);
      await addSharedExpense(page, {
        description: 'Chata ubytovanie',
        amountExpr: '80',
      });
      await joinAsMember(page, inviteUrl, 'Martin', 'uid_visual_martin_payer');
      await goToMobileTab(page, 'balances');
      await page.locator('[data-testid^="pay-transfer-"]').first().click();
      await expect(page.getByTestId('payment-modal')).toBeVisible();
      await expect(page.getByTestId('payment-qr-img')).toBeVisible();
    },
  },
  {
    id: 'S01',
    flow: 5,
    flowTitle: 'Stats & Trip Group / Settings',
    title: 'Stats active, Solo ON (.rm-solo-hatch)',
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/StatsView.tsx',
    routeHint: '#/t/demo (Stats)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await goToMobileTab(page, 'stats');
      await expect(page.getByTestId('stats-kpi-grid')).toBeVisible();
    },
  },
];
