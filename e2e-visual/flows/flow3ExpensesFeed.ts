import { expect } from '@playwright/test';
import { createOwnTrip, gotoApp, openDemoTrip } from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_3_META: FlowMeta = {
  id: 3,
  slug: 'expenses-feed',
  title: 'Expenses Feed',
  summary: 'Browsing, searching, filtering, sorting, and reviewing trip expense history.',
  entryLabel: 'Opens Trip Expenses',
};

const FLOW_TITLE = FLOW_3_META.title;

export const FLOW_3_SCENARIOS: VisualScenario[] = [
  {
    id: 'X01',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Expenses feed (demo trip)',
    shortLabel: 'Expenses feed',
    summary: 'Date-grouped list of shared and personal expenses with daily totals.',
    nodeKind: 'start',
    next: [
      { to: 'X02', label: 'Expand row', kind: 'branch' },
      { to: 'X03', label: 'Filter & sort', kind: 'primary' },
      { to: 'X06', label: 'Activity log', kind: 'branch' },
    ],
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
    id: 'X02',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Expanded expense row',
    shortLabel: 'Expanded row',
    summary: 'Shows who paid, individual shares, and Edit / Duplicate / Share / Delete actions.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (expanded row)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.locator('[data-testid^="toggle-expense-row-"]').first().click();
      await expect(page.locator('[data-testid^="expense-details-"]').first()).toBeVisible();
    },
  },
  {
    id: 'X03',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Filter & sort panel',
    shortLabel: 'Filter panel',
    summary: 'Search input, member filter, and sort order controls expanded above the feed.',
    nodeKind: 'state',
    next: [
      { to: 'X09', label: 'Search "skipas"', kind: 'branch' },
      { to: 'X12', label: 'Search "2"', kind: 'branch' },
      { to: 'X04', label: 'Zero matches', kind: 'branch' },
      { to: 'X10', label: 'Filter member', kind: 'branch' },
      { to: 'X11', label: 'Sort: Amount', kind: 'branch' },
    ],
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (filters)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await expect(page.getByTestId('expenses-filter-panel')).toBeVisible();
    },
  },
  {
    id: 'X09',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Search expense ("skipas")',
    shortLabel: 'Search results',
    summary: 'Active text search (Hľadať výdavok) showing matched entries and Clear Filters button.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (search active)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await page.getByTestId('expenses-search-input').fill('skipas');
      await expect(page.getByTestId('expenses-active-filter-count')).toBeVisible();
      await expect(page.getByTestId('clear-expenses-filters-btn')).toBeVisible();
    },
  },
  {
    id: 'X12',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Search expense ("2")',
    shortLabel: 'Search "2"',
    summary: 'Numeric search query ("2") matching amounts, dates, or group labels in the feed.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (search "2")',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await page.getByTestId('expenses-search-input').fill('2');
      await expect(page.getByTestId('expenses-active-filter-count')).toBeVisible();
      await expect(page.getByTestId('clear-expenses-filters-btn')).toBeVisible();
      await expect(page.locator('[data-testid^="expense-item-"]').first()).toBeVisible();
    },
  },
  {
    id: 'X04',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Search with zero matches',
    shortLabel: 'No matches',
    summary: 'Empty state shown when active search/filter criteria match zero expenses.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (zero matches)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await page.getByTestId('expenses-search-input').fill('neexistujuci_vydavok');
      await expect(page.getByTestId('empty-clear-expenses-filters-btn')).toBeVisible();
    },
  },
  {
    id: 'X10',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Filter by member (Only mine)',
    shortLabel: 'Filter by member',
    summary: 'Filtered expense list (Filtrovať podľa člena) scoped strictly to the active member.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (member filter)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await page.getByTestId('expenses-member-filter').selectOption('mine');
      await expect(page.getByTestId('expenses-active-filter-count')).toBeVisible();
      await expect(page.getByTestId('clear-expenses-filters-btn')).toBeVisible();
    },
  },
  {
    id: 'X11',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Sort by highest amount',
    shortLabel: 'Sort: Amount',
    summary: 'Flat list ordered from largest to smallest amount (instead of default date grouping).',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/demo (sort by amount)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-filter-btn').click();
      await page.getByTestId('expenses-sort-select').selectOption('amount');
      await expect(page.locator('[data-testid^="expense-date-group-"]')).toHaveCount(0);
      await expect(page.locator('[data-testid^="expense-item-"]').first()).toBeVisible();
    },
  },
  {
    id: 'X05',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Empty trip (no expenses yet)',
    shortLabel: 'Empty trip',
    summary: 'Fresh trip empty state with invite-friends callout and first Add Expense button.',
    nodeKind: 'start',
    phase: 'P1',
    componentFile: 'src/components/ExpensesView.tsx',
    routeHint: '#/t/<tripId> (empty)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Prázdny', creator: 'Adam', members: 'Martin' });
      await expect(page.getByTestId('empty-state-add-expense-btn')).toBeVisible();
    },
  },
  {
    id: 'X06',
    flow: 3,
    flowTitle: FLOW_TITLE,
    title: 'Export toolbar & Activity Log',
    shortLabel: 'Activity log',
    summary: 'CSV/TSV export buttons plus chronological history of creates, edits, and settlements.',
    nodeKind: 'screen',
    phase: 'P1',
    componentFile: 'src/components/ActivityLogPanel.tsx',
    routeHint: '#/t/demo (activity log)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await page.getByTestId('toggle-expenses-more-btn').click();
      await page.getByTestId('toggle-activity-log-btn').click();
      await expect(page.getByTestId('activity-log-panel')).toBeVisible();
    },
  },
];
