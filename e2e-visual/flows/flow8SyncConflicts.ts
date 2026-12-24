import { expect } from '@playwright/test';
import { setSimulatedOffline } from '../determinism';
import {
  addSharedExpense,
  createOwnTrip,
  gotoApp,
  seedExpenseConflictViaBridge,
} from '../driver';
import type { FlowMeta, VisualScenario } from '../types';

export const FLOW_8_META: FlowMeta = {
  id: 8,
  slug: 'sync',
  title: 'Offline Sync & Conflicts',
  summary: 'Saving edits offline, spotting concurrent-edit conflicts, and resolving them side by side.',
  entryLabel: 'Edits offline',
};

const FLOW_TITLE = FLOW_8_META.title;

export const FLOW_8_SCENARIOS: VisualScenario[] = [
  {
    id: 'Y01',
    flow: 8,
    flowTitle: FLOW_TITLE,
    title: 'Offline banner with queued edit',
    shortLabel: 'Offline + queued',
    summary: 'Yellow offline status bar confirming a new expense is safely queued on the device.',
    nodeKind: 'start',
    next: [{ to: 'Y02', label: 'Remote edit collides', kind: 'error' }],
    phase: 'P1',
    componentFile: 'src/components/home/SyncStatusBar.tsx',
    routeHint: '#/t/<tripId> (offline queued)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Offline', creator: 'Adam', members: 'Martin' });
      await setSimulatedOffline(page, true);
      await addSharedExpense(page, { description: 'Benzín', amountExpr: '45' });
      await expect(page.getByTestId('status-bar-visible-label')).toBeVisible();
    },
  },
  {
    id: 'Y02',
    flow: 8,
    flowTitle: FLOW_TITLE,
    title: 'Sync conflict banner',
    shortLabel: 'Conflict banner',
    summary: 'Alert strip notifying that two people edited the same expense simultaneously.',
    nodeKind: 'error',
    next: [{ to: 'Y03', label: 'Review conflict', kind: 'primary' }],
    phase: 'P1',
    componentFile: 'src/components/home/SyncStatusBar.tsx',
    routeHint: '#/t/<tripId> (conflict banner)',
    captureMode: 'fullPage',
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Konflikt', creator: 'Adam', members: 'Martin' });
      await seedExpenseConflictViaBridge(page);
      await expect(page.getByTestId('open-conflict-review')).toBeVisible();
    },
  },
  {
    id: 'Y03',
    flow: 8,
    flowTitle: FLOW_TITLE,
    title: 'Conflict comparison sheet',
    shortLabel: 'Compare versions',
    summary: 'Side-by-side My Change vs Server Version diff highlighted in Ocean Blue.',
    nodeKind: 'modal',
    next: [{ to: 'Y04', label: 'Edit merged', kind: 'branch' }],
    phase: 'P1',
    componentFile: 'src/components/ConflictReviewModal.tsx',
    routeHint: '#/t/<tripId> (ConflictReviewModal)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Konflikt', creator: 'Adam', members: 'Martin' });
      await seedExpenseConflictViaBridge(page);
      await page.getByTestId('open-conflict-review').click();
      await expect(page.getByTestId('conflict-review-modal')).toBeVisible();
      await expect(page.getByTestId('conflict-card-mine')).toBeVisible();
      await expect(page.getByTestId('conflict-card-server')).toBeVisible();
    },
  },
  {
    id: 'Y04',
    flow: 8,
    flowTitle: FLOW_TITLE,
    title: 'Manual merge form',
    shortLabel: 'Manual merge',
    summary: 'Expanded merge editor allowing a custom combined description and amount.',
    nodeKind: 'modal',
    phase: 'P1',
    componentFile: 'src/components/ConflictReviewModal.tsx',
    routeHint: '#/t/<tripId> (Conflict merge form)',
    captureMode: 'viewport',
    tallModal: true,
    run: async (page) => {
      await gotoApp(page);
      await createOwnTrip(page, { name: 'Tatry Konflikt', creator: 'Adam', members: 'Martin' });
      await seedExpenseConflictViaBridge(page);
      await page.getByTestId('open-conflict-review').click();
      await page.getByTestId('conflict-merge').click();
      await expect(page.locator('#conflict-merge-form')).toBeVisible();
      await expect(page.getByTestId('conflict-merge-submit')).toBeVisible();
    },
  },
];
