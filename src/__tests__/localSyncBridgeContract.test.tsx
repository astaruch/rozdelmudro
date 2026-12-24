import 'fake-indexeddb/auto';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Expense } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { closeAndDeleteInboxDb, wipeAllLocalData } from '../storage';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import {
  SyncProvider,
  useSync,
  type LocalSyncTestBridge,
  type SyncContextValue,
} from '../sync/SyncContext';

const CONTRACT_METHODS: ReadonlyArray<keyof LocalSyncTestBridge> = [
  'getActiveMemberId',
  'seedServerExpenseForSync',
  'enqueueOutboxMutation',
  'simulateEmailVerificationClick',
  'seedSimulatedCloudAccount',
  'pushInboxPointerForTest',
  'syncNow',
  'refreshAll',
];

function SyncCapture({ onReady }: { onReady: (ctx: SyncContextValue) => void }) {
  const ctx = useSync();
  useEffect(() => {
    onReady(ctx);
  }, [ctx, onReady]);
  return null;
}

describe('window.__RM_LOCAL_SYNC_BRIDGE__ contract (visual harness seam)', () => {
  let originalWebdriverDescriptor: PropertyDescriptor | undefined;

  beforeEach(async () => {
    originalWebdriverDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'webdriver');
    Object.defineProperty(window.navigator, 'webdriver', {
      configurable: true,
      value: true,
    });
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = '#/';
    await closeAndDeleteInboxDb();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  afterEach(async () => {
    cleanup();
    delete window.__RM_LOCAL_SYNC_BRIDGE__;
    if (originalWebdriverDescriptor) {
      Object.defineProperty(window.navigator, 'webdriver', originalWebdriverDescriptor);
    } else {
      Reflect.deleteProperty(window.navigator, 'webdriver');
    }
    await closeAndDeleteInboxDb();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('exposes all 8 contract methods, seeds conflicts/inbox/auth cleanly, and removes itself on unmount', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_bridge_contract' });
    let latestCtx: SyncContextValue | null = null;

    const { unmount } = render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <SyncCapture
            onReady={(ctx) => {
              latestCtx = ctx;
            }}
          />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(window.__RM_LOCAL_SYNC_BRIDGE__).toBeDefined();
    });

    const bridge = window.__RM_LOCAL_SYNC_BRIDGE__!;
    for (const method of CONTRACT_METHODS) {
      expect(typeof bridge[method], `Expected bridge.${method} to be a function`).toBe('function');
    }

    // 1. Create a local trip so activeMemberId is populated
    let createdTripId = '';
    await act(async () => {
      const created = await latestCtx!.createTrip({
        name: 'Bridge Contract Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      createdTripId = created.trip.id;
    });

    await waitFor(() => {
      expect(bridge.getActiveMemberId()).toBeTruthy();
    });
    const activeMemberId = bridge.getActiveMemberId()!;

    // 2. seedServerExpenseForSync + enqueueOutboxMutation + syncNow produces a deterministic conflict
    const serverExpense: Expense = {
      id: 'exp_bridge_conflict',
      tripId: createdTripId,
      type: 'expense',
      description: 'Server v2',
      payerMemberId: activeMemberId,
      originalAmountMinor: 9000,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 9000,
      splitMode: 'equal',
      splitInputs: { [activeMemberId]: 1 },
      splitsBaseMinorUnits: { [activeMemberId]: 9000 },
      expenseDate: '2026-11-29',
      revision: 2,
      createdAtIso: '2026-11-29T10:00:00.000Z',
      updatedAtIso: '2026-11-29T10:05:00.000Z',
      createdByMemberId: activeMemberId,
      createdByUid: 'uid_bridge_peer',
      updatedByMemberId: activeMemberId,
      updatedByUid: 'uid_bridge_peer',
      isDeleted: false,
    };

    await act(async () => {
      await bridge.seedServerExpenseForSync(serverExpense);
      await bridge.enqueueOutboxMutation({
        opId: 'op_bridge_conflict',
        tripId: createdTripId,
        expenseId: serverExpense.id,
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: { ...serverExpense, revision: 1 },
        proposedExpense: {
          ...serverExpense,
          description: 'Offline Edit',
          baseAmountMinor: 8400,
          originalAmountMinor: 8400,
          splitsBaseMinorUnits: { [activeMemberId]: 8400 },
        },
      });
      await bridge.syncNow();
    });

    await waitFor(() => {
      expect(latestCtx!.totalConflicts.length).toBeGreaterThanOrEqual(1);
    });

    // 3. pushInboxPointerForTest persists and surfaces an unread inbox item
    await act(async () => {
      await bridge.pushInboxPointerForTest!({
        kind: 'trip_approved',
        tripId: createdTripId,
        deepLink: `#/t/${createdTripId}`,
        scope: 'push',
      });
    });

    await waitFor(() => {
      expect(latestCtx!.unreadInboxCount).toBeGreaterThanOrEqual(1);
    });

    // 4. seedSimulatedCloudAccount + simulateEmailVerificationClick execute cleanly
    expect(() =>
      bridge.seedSimulatedCloudAccount!({
        uid: 'uid_bridge_cloud',
        email: 'cloud@example.com',
        password: 'velmi-bezpecne-heslo-14',
        emailVerified: true,
        displayName: 'Martin',
      }),
    ).not.toThrow();

    await act(async () => {
      await bridge.simulateEmailVerificationClick!();
    });

    // 5. Unmounting SyncProvider removes the global bridge cleanly
    unmount();
    expect(window.__RM_LOCAL_SYNC_BRIDGE__).toBeUndefined();
  });
});
