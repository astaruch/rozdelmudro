import 'fake-indexeddb/auto';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import {
  isTrustedServiceWorkerMessageEvent,
  parseServiceWorkerInboxUpdatedMessage,
} from '../pwa/swMessageGuard';
import { wipeAllLocalData } from '../storage';
import { handleServiceWorkerPush, type ServiceWorkerSelf, type SwPushEvent } from '../sw';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  ForegroundRefreshCoordinator,
  PUSH_HINT_COALESCE_MS,
  PUSH_HINT_TRIP_COOLDOWN_MS,
  SyncProvider,
  useSync,
  type TripRepository,
} from '../sync';
import { resetOwnCommitTrackingForTests } from '../sync/outboxDrainer';

function createFakeSwContainer() {
  const listeners = new Set<(event: MessageEvent) => void>();
  const controller = {
    scriptURL: `${window.location.origin}/sw.js`,
  } as unknown as ServiceWorker;
  return {
    controller,
    addEventListener(type: string, cb: (event: MessageEvent) => void) {
      if (type === 'message') listeners.add(cb);
    },
    removeEventListener(type: string, cb: (event: MessageEvent) => void) {
      if (type === 'message') listeners.delete(cb);
    },
    dispatchMessage(event: Partial<MessageEvent>) {
      for (const cb of listeners) {
        cb(event as MessageEvent);
      }
    },
  };
}

describe('Commit 11: Trigger 2 push refresh hints, validated tripId, and shared SW scope guard', () => {
  const originalSwDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

  beforeEach(async () => {
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalSwDescriptor) {
      Object.defineProperty(navigator, 'serviceWorker', originalSwDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
    resetOwnCommitTrackingForTests();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('validates origin, active controller, BASE_URL scriptURL scope, and safe tripId in swMessageGuard', () => {
    const fakeSw = createFakeSwContainer();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: fakeSw,
    });

    // Reject cross-origin
    expect(
      isTrustedServiceWorkerMessageEvent(
        { origin: 'https://evil.example', source: fakeSw.controller } as unknown as MessageEvent,
        { basePath: '/' },
      ),
    ).toBe(false);

    // Reject wrong controller source
    expect(
      isTrustedServiceWorkerMessageEvent(
        {
          origin: window.location.origin,
          source: { scriptURL: `${window.location.origin}/sw.js` },
        } as unknown as MessageEvent,
        { basePath: '/' },
      ),
    ).toBe(false);

    // Reject out-of-BASE_URL scriptURL
    expect(
      isTrustedServiceWorkerMessageEvent(
        {
          origin: window.location.origin,
          source: fakeSw.controller,
        } as unknown as MessageEvent,
        { basePath: '/rozdelmudro/' },
      ),
    ).toBe(false);

    // Accept matching origin + active controller + BASE_URL scope
    const scopedController = {
      scriptURL: `${window.location.origin}/rozdelmudro/sw.js`,
    } as unknown as ServiceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ...fakeSw, controller: scopedController },
    });
    expect(
      isTrustedServiceWorkerMessageEvent(
        {
          origin: window.location.origin,
          source: scopedController,
        } as unknown as MessageEvent,
        { basePath: '/rozdelmudro/' },
      ),
    ).toBe(true);

    // Parse & sanitize RM_INBOX_UPDATED payload
    expect(
      parseServiceWorkerInboxUpdatedMessage({
        type: 'RM_INBOX_UPDATED',
        tripId: 'trip_safe_123',
      }),
    ).toEqual({ tripId: 'trip_safe_123', refreshAdmin: false });

    expect(
      parseServiceWorkerInboxUpdatedMessage({
        type: 'RM_INBOX_UPDATED',
        tripId: 'trip_1?k=secret_token',
        refreshAdmin: false,
      }),
    ).toEqual({ tripId: null, refreshAdmin: false });

    expect(
      parseServiceWorkerInboxUpdatedMessage({
        type: 'RM_INBOX_UPDATED',
        tripId: '__proto__',
        refreshAdmin: true,
      }),
    ).toEqual({ tripId: null, refreshAdmin: true });

    // Match 128-char ceiling enforced in firestore.rules, src/sw.ts, and src/App.tsx
    const valid128 = 't'.repeat(128);
    expect(
      parseServiceWorkerInboxUpdatedMessage({
        type: 'RM_INBOX_UPDATED',
        tripId: valid128,
      }),
    ).toEqual({ tripId: valid128, refreshAdmin: false });
    expect(
      parseServiceWorkerInboxUpdatedMessage({
        type: 'RM_INBOX_UPDATED',
        tripId: 't'.repeat(129),
      }),
    ).toEqual({ tripId: null, refreshAdmin: false });
  });

  it('src/sw.ts emits safe tripId on trip push hints and keeps admin queue pushes tripId-less with refreshAdmin: true', async () => {
    const postedMessages: unknown[] = [];
    const inScopeClient = {
      url: 'https://astaruch.github.io/rozdelmudro/#/t/trip_push_1',
      focus: vi.fn(async () => inScopeClient),
      postMessage: (msg: unknown) => {
        postedMessages.push(msg);
      },
    };
    const otherScopeClient = {
      url: 'https://astaruch.github.io/other-app/',
      focus: vi.fn(async () => otherScopeClient),
      postMessage: (msg: unknown) => {
        postedMessages.push({ unexpectedOtherApp: msg });
      },
    };
    const mockSw: ServiceWorkerSelf = {
      skipWaiting: vi.fn(async () => undefined),
      addEventListener: vi.fn(),
      location: {
        origin: 'https://astaruch.github.io',
        href: 'https://astaruch.github.io/rozdelmudro/sw.js',
      },
      registration: {
        scope: 'https://astaruch.github.io/rozdelmudro/',
        showNotification: vi.fn(async () => undefined),
        pushManager: {
          getSubscription: vi.fn(async () => ({ endpoint: 'https://push.example/sub' })),
        },
      },
      clients: {
        claim: vi.fn(async () => undefined),
        matchAll: vi.fn(async () => [inScopeClient, otherScopeClient]),
        openWindow: vi.fn(async () => null),
      },
    };

    const expensePayload = {
      data: {
        title: 'Nový výdavok',
        body: 'Adam pridal výdavok',
        tripId: 'trip_push_1',
        expenseId: 'exp_push_1',
        deepLink: '#/t/trip_push_1/e/exp_push_1',
      },
    };
    const expensePush: SwPushEvent = {
      data: {
        json: () => expensePayload,
        text: () => JSON.stringify(expensePayload),
      },
      waitUntil: (p) => {
        void p;
      },
    };

    await handleServiceWorkerPush(mockSw, expensePush);
    expect(postedMessages).toEqual([{ type: 'RM_INBOX_UPDATED', tripId: 'trip_push_1' }]);

    postedMessages.length = 0;
    const adminPayload = {
      data: {
        title: 'Žiadosť o výlet',
        body: 'Nová žiadosť čaká na schválenie',
        deepLink: '#/account',
      },
    };
    const adminPush: SwPushEvent = {
      data: {
        json: () => adminPayload,
        text: () => JSON.stringify(adminPayload),
      },
      waitUntil: (p) => {
        void p;
      },
    };

    await handleServiceWorkerPush(mockSw, adminPush);
    expect(postedMessages).toEqual([{ type: 'RM_INBOX_UPDATED', refreshAdmin: true }]);
  });

  it('coalesces Trigger 2 push bursts over 1.5s, enforces 12s per-trip cooldown, marks hidden/non-active trips dirty only, and isolates refreshAdmin', async () => {
    vi.useFakeTimers();
    let clockMs = 10_000;
    let visible = true;
    let activeTripId: string | null = 'trip_active';

    const probeTripVersion = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-23T12:00:00.000Z',
      fromCache: false,
    }));
    const passiveRefreshActiveTrip = vi.fn(async () => true);
    const refreshAdminQueue = vi.fn(async () => undefined);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      now: () => clockMs,
      isOnline: () => true,
      isVisible: () => visible,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => activeTripId,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-23T11:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips: async () => false,
      refreshAdminQueue,
      storage: null,
      createBroadcastChannel: null,
    });

    // 1. Burst of 3 push hints for active trip -> coalesces into 1 probe after 1.5s
    coordinator.onPushHint({ tripId: 'trip_active' });
    vi.advanceTimersByTime(500);
    clockMs += 500;
    coordinator.onPushHint({ tripId: 'trip_active' });
    vi.advanceTimersByTime(500);
    clockMs += 500;
    coordinator.onPushHint({ tripId: 'trip_active' });

    expect(probeTripVersion).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(PUSH_HINT_COALESCE_MS);
    clockMs += PUSH_HINT_COALESCE_MS;
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(passiveRefreshActiveTrip).toHaveBeenCalledTimes(1);
    expect(refreshAdminQueue).not.toHaveBeenCalled();

    // 2. Hint within 12s cooldown -> marks dirty only (0 extra probes)
    clockMs += 4_000;
    coordinator.onPushHint({ tripId: 'trip_active' });
    await vi.advanceTimersByTimeAsync(PUSH_HINT_COALESCE_MS);
    clockMs += PUSH_HINT_COALESCE_MS;
    expect(probeTripVersion).toHaveBeenCalledTimes(1);
    expect(coordinator.hasPendingDeferredWork()).toBe(true);

    // 3. Hint after 12s cooldown -> probes again
    clockMs += PUSH_HINT_TRIP_COOLDOWN_MS;
    coordinator.onPushHint({ tripId: 'trip_active' });
    await vi.advanceTimersByTimeAsync(PUSH_HINT_COALESCE_MS);
    expect(probeTripVersion).toHaveBeenCalledTimes(2);

    // 4. Non-active trip or hidden tab -> marks dirty only, 0 probes
    coordinator.onPushHint({ tripId: 'trip_other' });
    visible = false;
    coordinator.onPushHint({ tripId: 'trip_active' });
    await vi.advanceTimersByTimeAsync(PUSH_HINT_COALESCE_MS);
    expect(probeTripVersion).toHaveBeenCalledTimes(2);

    // 5. Verified admin push triggers refreshAdminQueue only (zero trip probes)
    visible = true;
    activeTripId = null;
    coordinator.onPushHint({ refreshAdmin: true });
    expect(refreshAdminQueue).toHaveBeenCalledTimes(1);
    expect(probeTripVersion).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });

  it('SyncProvider rejects untrusted SW messages and routes trusted RM_INBOX_UPDATED hints to coordinator', async () => {
    const fakeSw = createFakeSwContainer();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: fakeSw,
    });

    const base = createLocalRepository({ uidOverride: 'uid_owner' });
    const created = await base.createTrip({
      name: 'Push Guard Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
    });

    const probeSpy = vi.fn(async () => ({
      exists: true,
      updatedAtIso: created.trip.updatedAtIso,
      fromCache: false,
    }));
    const listAdminSpy = vi.fn(async () => ({ isPlatformAdmin: true, requests: [] }));

    const repo: TripRepository = {
      ...base,
      probeTripVersion: probeSpy,
      listAdminTripRequests: listAdminSpy,
    };

    let syncApi: ReturnType<typeof useSync> | null = null;
    function Harness() {
      syncApi = useSync();
      return null;
    }

    render(
      <I18nProvider initialLocale="sk">
        <SyncProvider repository={repo}>
          <Harness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(syncApi?.bootPhase).toBe('ready');
    });
    await act(async () => {
      await syncApi!.selectTrip(created.trip.id);
    });
    await waitFor(() => {
      expect(syncApi?.activeWorkspace?.trip.id).toBe(created.trip.id);
    });

    probeSpy.mockClear();
    listAdminSpy.mockClear();

    // 1. Untrusted SW origin -> ignored completely
    act(() => {
      fakeSw.dispatchMessage({
        origin: 'https://untrusted.example',
        source: fakeSw.controller,
        data: { type: 'RM_INBOX_UPDATED', refreshAdmin: true },
      });
    });
    expect(listAdminSpy).not.toHaveBeenCalled();

    // 2. Trusted admin push -> calls listAdminTripRequests({ force: true }), 0 trip probes
    act(() => {
      fakeSw.dispatchMessage({
        origin: window.location.origin,
        source: fakeSw.controller,
        data: { type: 'RM_INBOX_UPDATED', refreshAdmin: true },
      });
    });
    await waitFor(() => {
      expect(listAdminSpy).toHaveBeenCalledTimes(1);
    });
    expect(probeSpy).not.toHaveBeenCalled();

    // 3. Trusted trip push -> coalesced passive probe on active trip, 0 admin calls
    listAdminSpy.mockClear();
    act(() => {
      fakeSw.dispatchMessage({
        origin: window.location.origin,
        source: fakeSw.controller,
        data: { type: 'RM_INBOX_UPDATED', tripId: created.trip.id },
      });
    });
    await waitFor(
      () => {
        expect(probeSpy).toHaveBeenCalledTimes(1);
      },
      { timeout: 3_000 },
    );
    expect(listAdminSpy).not.toHaveBeenCalled();
  });

  it('preserves pending push hints in dirtyTripIds on tab hide and triggers coalesced Home refresh on trip_approved push while on Home', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
    let visible = true;
    let activeTripId: string | null = 'trip_hide_1';
    const probeSpy = vi.fn(async () => ({
      exists: true,
      updatedAtIso: '2026-06-24T12:00:00.000Z',
      fromCache: false,
    }));
    const homeRefreshSpy = vi.fn(async () => true);

    const coordinator = new ForegroundRefreshCoordinator({
      basePath: '/rozdelmudro/',
      isOnline: () => true,
      isVisible: () => visible,
      isDegradedBoot: () => false,
      canRunSession: () => true,
      isCommitDeferred: () => false,
      getActiveTripId: () => activeTripId,
      isDemoTrip: () => false,
      getActiveTripUpdatedAtIso: () => '2026-06-24T11:00:00.000Z',
      hasQueuedOutbox: async () => false,
      retryBoot: async () => undefined,
      syncNow: async () => undefined,
      probeTripVersion: probeSpy,
      passiveRefreshActiveTrip: async () => true,
      passiveRefreshHomeTrips: homeRefreshSpy,
      storage: null,
      createBroadcastChannel: null,
      requestLock: async (_name, fn) => {
        await fn();
        return { acquired: true };
      },
    });

    // 1. Push hint arrives, tab hides during 1.5s coalesce window -> preserved as dirty
    coordinator.onPushHint({ tripId: 'trip_hide_1' });
    vi.advanceTimersByTime(500);
    visible = false;
    await coordinator.onVisibilityChange();
    expect(probeSpy).not.toHaveBeenCalled();
    expect(coordinator.hasPendingDeferredWork()).toBe(true);

    // Resuming immediately probes (bypasses cooldown because dirtyTripIds kept trip_hide_1)
    visible = true;
    await coordinator.onVisibilityChange();
    expect(probeSpy).toHaveBeenCalledTimes(1);

    // 2. While on Home (activeTripId === null), trip_approved push with tripId marks Home dirty & coalesces Home refresh
    activeTripId = null;
    coordinator.onPushHint({ tripId: 'trip_newly_approved' });
    expect(coordinator.hasPendingDeferredWork()).toBe(true);
    await vi.advanceTimersByTimeAsync(PUSH_HINT_COALESCE_MS + 100);
    expect(homeRefreshSpy).toHaveBeenCalledTimes(1);

    coordinator.dispose();
  });
});
