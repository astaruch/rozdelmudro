import { expect } from '@playwright/test';
import { setSimulatedOffline } from '../determinism';
import {
  createOwnTrip,
  gotoApp,
  seedExpenseConflictViaBridge,
  seedMemberJoinedUnderApprovalGate,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_4_META: FlowMeta = {
  id: 4,
  slug: 'expense-form',
  title: 'Add & Edit Expense',
  summary: 'Creating expenses with inline math, split modes, FX conversion, and edit conflict banners.',
  entryLabel: 'Opens Expense Form',
};

const FLOW_TITLE = FLOW_4_META.title;

export const FLOW_4_SCENARIOS: VisualScenario[] = [
  {
    id: 'F01',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'New expense with math preview',
    shortLabel: 'Add expense',
    summary: 'Default add-expense form evaluating all inline math operators: (24+18.50-2.50)×3÷2 = 60,00 €.',
    nodeKind: 'start',
    next: [
      { to: 'F10', label: 'Exact amounts', kind: 'branch' },
      { to: 'F11', label: 'Shares', kind: 'branch' },
      { to: 'F02', label: 'Percentage', kind: 'branch' },
      { to: 'F03', label: 'Solo only', kind: 'branch' },
      { to: 'F04', label: 'Pick CZK', kind: 'branch' },
      { to: 'F05', label: 'Clear all', kind: 'branch' },
      { to: 'F06', label: 'Submit invalid offline', kind: 'error' },
      { to: 'F15', label: 'Add members modal', kind: 'branch' },
    ],
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/ExpenseFormView.tsx',
    routeHint: '#/t/<tripId> (New Expense)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await expect(page.getByTestId('expense-form-view')).toBeVisible();
      await page.getByTestId('expense-description-input').fill('Chata a večera');
      const amountInput = page.getByTestId('expense-amount-input');
      await amountInput.click();
      await page.getByTestId('math-op-lparen').click();
      await amountInput.pressSequentially('24');
      await page.getByTestId('math-op-add').click();
      await amountInput.pressSequentially('18.50');
      await page.getByTestId('math-op-sub').click();
      await amountInput.pressSequentially('2.50');
      await page.getByTestId('math-op-rparen').click();
      await page.getByTestId('math-op-mul').click();
      await amountInput.pressSequentially('3');
      await page.getByTestId('math-op-div').click();
      await amountInput.pressSequentially('2');
      await expect(amountInput).toHaveValue('(24+18.50-2.50)×3÷2');
      await expect(page.getByTestId('amount-math-preview')).toContainText('60,00');
    },
  },
  {
    id: 'F10',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Split by exact amounts',
    shortLabel: 'Exact amounts',
    summary: 'Per-member exact amount inputs (Presné sumy) with live remaining balance check.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (exact split)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Večera');
      await page.getByTestId('expense-amount-input').fill('90');
      await page.getByTestId('split-mode-exact').click();
      await expect(page.getByTestId('split-exact-remaining')).toBeVisible();
    },
  },
  {
    id: 'F11',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Split by shares',
    shortLabel: 'Split by shares',
    summary: 'Proportional share weights (Podiely), e.g. 2 shares vs 1 share per member.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (shares split)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Večera');
      await page.getByTestId('expense-amount-input').fill('100');
      await page.getByTestId('split-mode-shares').click();
      const firstShareInput = page.locator('[data-testid^="split-input-"]').first();
      await expect(firstShareInput).toBeVisible();
      await firstShareInput.fill('2');
    },
  },
  {
    id: 'F02',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Split by percentage',
    shortLabel: 'Percentage split',
    summary: 'Percentage split controls showing live remaining total across selected members.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (percentage split)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Večera');
      await page.getByTestId('expense-amount-input').fill('90');
      await page.getByTestId('split-mode-percentage').click();
      await expect(page.getByTestId('split-percentage-total')).toBeVisible();
    },
  },
  {
    id: 'F03',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Personal (Solo) expense',
    shortLabel: 'Solo expense',
    summary: 'Expense assigned only to yourself, isolated from shared group averages.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (solo)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Osobný skipas');
      await page.getByTestId('expense-amount-input').fill('35');
      await page.getByTestId('participants-solo').click();
      await expect(page.getByTestId('solo-expense-indicator')).toBeVisible();
    },
  },
  {
    id: 'F04',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Foreign currency conversion (CZK → EUR)',
    shortLabel: 'Foreign currency FX',
    summary: 'Selecting CZK reveals the FX rate panel and live converted trip-currency total.',
    nodeKind: 'state',
    next: [
      { to: 'F12', label: 'Manual rate', kind: 'branch' },
      { to: 'F13', label: 'Card amount', kind: 'branch' },
      { to: 'F14', label: 'Offline FX', kind: 'error' },
    ],
    phase: 'P1',
    componentFile: 'src/components/expense/FxOverridePanel.tsx',
    routeHint: '#/t/<tripId> (FX panel)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Obed Praha');
      await page.getByTestId('expense-amount-input').fill('750');
      await page.getByTestId('expense-currency-select').selectOption('CZK');
      await expect(page.getByTestId('fx-override-panel')).toBeVisible();
      await expect(page.getByTestId('fx-converted-preview')).toBeVisible();
    },
  },
  {
    id: 'F12',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'FX: Manual exchange rate (Vlastný kurz)',
    shortLabel: 'Manual FX rate',
    summary: 'Overriding the automatic ECB rate with a custom bank exchange rate (Vlastný kurz).',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/FxOverridePanel.tsx',
    routeHint: '#/t/<tripId> (FX manual rate)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Obed Praha');
      await page.getByTestId('expense-amount-input').fill('750');
      await page.getByTestId('expense-currency-select').selectOption('CZK');
      await page.getByTestId('fx-mode-manual-rate').click();
      await page.getByTestId('expense-fx-rate-input').fill('0.0412');
      await expect(page.getByTestId('fx-converted-preview')).toBeVisible();
    },
  },
  {
    id: 'F13',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'FX: Charged card amount (Suma z karty)',
    shortLabel: 'Card EUR amount',
    summary: 'Entering the exact amount charged on a bank card (Suma stiahnutá z karty) with math preview.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/FxOverridePanel.tsx',
    routeHint: '#/t/<tripId> (FX card amount)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Obed Praha');
      await page.getByTestId('expense-amount-input').fill('750');
      await page.getByTestId('expense-currency-select').selectOption('CZK');
      await page.getByTestId('fx-mode-manual-base').click();
      await page.getByTestId('expense-fx-base-amount-input').fill('29.85+1.15');
      await expect(page.getByTestId('fx-base-math-preview')).toBeVisible();
      await expect(page.getByTestId('fx-converted-preview')).toBeVisible();
    },
  },
  {
    id: 'F05',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Selection cleared (0 participants)',
    shortLabel: 'Clear all (0)',
    summary: 'After tapping Clear Selection (Zrušiť výber), all member checkboxes are unchecked.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (0 selected)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Večera');
      await page.getByTestId('expense-amount-input').fill('90');
      await page.getByTestId('participants-clear-all').click();
      await expect(page.locator('[data-testid^="member-check-"]:checked')).toHaveCount(0);
    },
  },
  {
    id: 'F06',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Validation error & offline save hint',
    shortLabel: 'Validation + offline',
    summary: 'Submitting an incomplete form while offline shows both error and queued-save hint.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/ExpenseFormView.tsx',
    routeHint: '#/t/<tripId> (validation error)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Vizuál', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await setSimulatedOffline(page, true);
      await page.getByTestId('submit-expense-btn').click();
      await expect(page.getByTestId('expense-form-error')).toBeVisible();
      await expect(page.getByTestId('expense-offline-save-hint')).toBeVisible();
    },
  },
  {
    id: 'F07',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Edit screen with sync conflict banner',
    shortLabel: 'Edit conflict',
    summary: 'Editing an expense when a newer conflicting change arrives in the background.',
    nodeKind: 'error',
    phase: 'P1',
    componentFile: 'src/components/expense/ExpenseFormBanners.tsx',
    routeHint: '#/t/<tripId> (edit conflict)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Konflikt', creator: 'Adam', members: 'Martin' });
      await seedExpenseConflictViaBridge(page, { openEditFirst: true });
      await expect(page.getByTestId('expense-conflict-banner')).toBeVisible();
    },
  },
  {
    id: 'F08',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Inline subgroup creator',
    shortLabel: 'Inline subgroup',
    summary: 'Creating a new participant subgroup directly inside the Add Expense form.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/expense/ParticipantsSplitSection.tsx',
    routeHint: '#/t/<tripId> (inline subgroup)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Podskupina', creator: 'Adam', members: 'Martin, Lucia' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('inline-add-subgroup-toggle').click();
      await page.getByTestId('inline-subgroup-name').fill('Auto 1');
      await expect(page.getByTestId('inline-subgroup-creator')).toBeVisible();
    },
  },
  {
    id: 'F09',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Batch entry · Save + next banner',
    shortLabel: 'Batch saved banner',
    summary: 'Confirmation banner shown after Save + next keeps the form open for rapid entry.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/expense/ExpenseFormBanners.tsx',
    routeHint: '#/t/<tripId> (batch saved)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Dávka', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Obed');
      await page.getByTestId('expense-amount-input').fill('24');
      await page.getByTestId('submit-and-next-expense-btn').click();
      await expect(page.getByTestId('expense-batch-saved-banner')).toBeVisible();
    },
  },
  {
    id: 'F14',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'FX offline uncached alert',
    shortLabel: 'FX offline alert',
    summary: 'Warning shown when switching to a foreign currency offline with no cached ECB rate.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/expense/FxOverridePanel.tsx',
    routeHint: '#/t/<tripId> (FX offline)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Offline FX', creator: 'Adam', members: 'Martin' });
      await page.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.includes('api.frankfurter.dev') || url.includes('api.frankfurter.app')) {
          await route.abort();
          return;
        }
        await route.fallback();
      });
      await setSimulatedOffline(page, true);
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-currency-select').selectOption('CHF');
      await expect(page.getByTestId('fx-offline-uncached-alert')).toBeVisible();
    },
  },
  {
    id: 'F15',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Add members modal: preview chips & validation',
    shortLabel: 'Add members chips',
    summary:
      'Shared AddTripMembersModal opened from Pre koho showing new, existing, duplicate, and >40-char validation chips plus error callout.',
    nodeKind: 'modal',
    next: [
      { to: 'F16', label: 'Offline modal', kind: 'error' },
      { to: 'F17', label: 'Members added', kind: 'primary' },
    ],
    phase: 'P2',
    componentFile: 'src/components/trip/AddTripMembersModal.tsx',
    routeHint: '#/t/<tripId> (Add members modal)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, {
        name: 'Tatry Chata',
        creator: 'Adam',
        members: 'Martin, Lucia, Petra, Juraj, Zuzka, Marek, Ema',
      });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await expect(page.getByTestId('expense-form-view')).toBeVisible();
      await page.getByTestId('expense-add-members-btn').click();
      await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
      await page
        .getByTestId('add-trip-members-textarea')
        .fill('Katka, Martin, katka, VeľmiDlhéMenoČlenaKtoréPrekračujeŠtyridsaťZnakov');
      await expect(page.getByTestId('add-members-too-long-warning')).toBeVisible();
      await expect(page.getByTestId('add-members-roster-toggle-btn')).toBeVisible();
    },
  },
  {
    id: 'F16',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Add members modal: offline warning (Expense)',
    shortLabel: 'Add members offline',
    summary:
      'Shared AddTripMembersModal opened from Expense Form while offline in cloud mode showing Wi-Fi-off guidance with preserved draft.',
    nodeKind: 'error',
    phase: 'P2',
    componentFile: 'src/components/trip/AddTripMembersModal.tsx',
    routeHint: '#/t/<tripId> (Add members offline)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await seedMemberJoinedUnderApprovalGate(page, { tripName: 'Tatry Offline Členovia' });
      await setSimulatedOffline(page, true);
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await expect(page.getByTestId('expense-form-view')).toBeVisible();
      await page.getByTestId('expense-add-members-btn').click();
      await expect(page.getByTestId('add-trip-members-modal')).toBeVisible();
      await page.getByTestId('add-trip-members-textarea').fill('Katka');
      await expect(page.getByTestId('add-members-offline-callout')).toBeVisible();
      await expect(page.getByTestId('add-members-submit-btn')).toBeDisabled();
    },
  },
  {
    id: 'F17',
    flow: 4,
    flowTitle: FLOW_TITLE,
    title: 'Expense form after batch-adding members',
    shortLabel: 'Members added',
    summary:
      'Expense form after submitting AddTripMembersModal: draft preserved, newly added members auto-checked, and inline confirmation shown.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/ExpenseFormView.tsx',
    routeHint: '#/t/<tripId> (Members added)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Dávka Členov', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Nákup Lidl');
      await page.getByTestId('expense-amount-input').fill('80');
      await page.getByTestId('expense-add-members-btn').click();
      await page.getByTestId('add-trip-members-textarea').fill('Katka, Palo');
      await page.getByTestId('add-members-submit-btn').click();
      await expect(page.getByTestId('add-trip-members-modal')).toHaveCount(0);
      await expect(page.getByTestId('expense-add-members-status')).toContainText('Katka, Palo');
    },
  },
];
