import { expect } from '@playwright/test';
import { createOwnTrip, goToMobileTab, gotoApp, openDemoTrip } from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_6_META: FlowMeta = {
  id: 6,
  slug: 'stats',
  title: 'Stats',
  summary: 'Spending KPIs, daily charts, and toggling personal (Solo) expenses on or off.',
  entryLabel: 'Opens Stats tab',
};

const FLOW_TITLE = FLOW_6_META.title;

export const FLOW_6_SCENARIOS: VisualScenario[] = [
  {
    id: 'S01',
    flow: 6,
    flowTitle: FLOW_TITLE,
    title: 'Stats with personal expenses included',
    shortLabel: 'Stats (Solo ON)',
    summary: 'KPI summary, daily spending chart, and striped personal-expense bars.',
    nodeKind: 'start',
    next: [{ to: 'S02', label: 'Toggle Solo off', kind: 'branch' }],
    phase: 'P1',
    smoke: true,
    componentFile: 'src/components/StatsView.tsx',
    routeHint: '#/t/demo (Stats, solo ON)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await goToMobileTab(page, 'stats');
      await expect(page.getByTestId('stats-kpi-grid')).toBeVisible();
    },
  },
  {
    id: 'S02',
    flow: 6,
    flowTitle: FLOW_TITLE,
    title: 'Stats for shared expenses only',
    shortLabel: 'Stats (Solo OFF)',
    summary: 'Same chart after hiding personal expenses from group totals and daily averages.',
    nodeKind: 'state',
    phase: 'P1',
    componentFile: 'src/components/StatsView.tsx',
    routeHint: '#/t/demo (Stats, solo OFF)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await openDemoTrip(page);
      await goToMobileTab(page, 'stats');
      await page.getByTestId('stats-include-solo-switch').click();
      await expect(page.getByTestId('stats-kpi-grid')).toBeVisible();
    },
  },
  {
    id: 'S03',
    flow: 6,
    flowTitle: FLOW_TITLE,
    title: 'Empty stats (no expenses yet)',
    shortLabel: 'Stats empty',
    summary: 'Placeholder prompt when a newly created trip has zero recorded expenses.',
    nodeKind: 'start',
    phase: 'P1',
    componentFile: 'src/components/StatsView.tsx',
    routeHint: '#/t/<tripId> (Stats empty)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Prázdny', creator: 'Adam', members: 'Martin' });
      await goToMobileTab(page, 'stats');
      await expect(page.getByTestId('stats-empty-state')).toBeVisible();
    },
  },
  {
    id: 'S04',
    flow: 6,
    flowTitle: FLOW_TITLE,
    title: 'Solo-only expenses excluded notice',
    shortLabel: 'Solo-only notice',
    summary: 'Notice shown when all expenses are personal (Solo) and the Solo toggle is turned off.',
    nodeKind: 'state',
    phase: 'P2',
    componentFile: 'src/components/StatsView.tsx',
    routeHint: '#/t/<tripId> (Stats solo excluded)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Len Ja', creator: 'Adam', members: 'Martin' });
      await page.getByTestId('mobile-header-add-expense-btn').click();
      await page.getByTestId('expense-description-input').fill('Káva');
      await page.getByTestId('expense-amount-input').fill('6');
      await page.getByTestId('participants-solo').click();
      await page.getByTestId('submit-expense-btn').click();
      await expect(page.getByTestId('expenses-view')).toBeVisible();
      await goToMobileTab(page, 'stats');
      await page.getByTestId('stats-include-solo-switch').click();
      await expect(page.getByTestId('stats-only-solo-excluded-notice')).toBeVisible();
    },
  },
];
