/**
 * src/sync/foregroundRefreshCoordinator.ts
 *
 * Quota-safe, cross-tab coordinated foreground refresh engine for RozdelMúdro v3:
 *  - Trigger 1 (App Resume): `visibilitychange` / `focus` with 30s active-trip probe cooldown
 *    (2-read `probeTripVersion` -> scoped passive refresh only on `updatedAtIso !==`) and
 *    60s Home cooldown (`listJoinedTripsWithMeta` + pending `listMyTripRequests` only).
 *  - `online` reconnect: tracked `syncNow()` ONLY when queued outbox mutations exist;
 *    otherwise strictly read-only passive probe (never blocking `canReloadSafelyNow()`).
 *  - Trigger 2 (Push Hint): `1.5s` burst coalescing + `12s` per-trip cooldown, marking
 *    hidden/non-active trips dirty only and isolating `refreshAdmin` strictly to admin pushes.
 *  - `BASE_URL`-scoped, `rm_`-prefixed `localStorage` + `BroadcastChannel` + `try/catch`
 *    Web Locks (`ifAvailable: true`) so multi-tab winners broadcast observed versions after
 *    completing their own refresh, allowing lagging siblings to catch up without re-probing.
 *  - Strictly event-driven (zero unconditional `setInterval` loops) and injectable for fake-timer tests.
 */
import { normalizeBaseScope } from '../pwa/appUpdateManager';
import type {
  SyncEngineError,
  TripVersionProbeResult,
  TripVersionSnapshotEvent,
} from './types';

export const ACTIVE_TRIP_PROBE_COOLDOWN_MS = 30_000;
export const HOME_REFRESH_COOLDOWN_MS = 60_000;
export const STALE_FULL_RECONCILE_MS = 30 * 60_000;
export const PUSH_HINT_COALESCE_MS = 1_500;
export const PUSH_HINT_TRIP_COOLDOWN_MS = 12_000;
export const OWN_TRIP_BUMP_TTL_MS = 60_000;
export const LIVE_SNAPSHOT_DEBOUNCE_MS = 2_500;
export const LIVE_SNAPSHOT_MAX_WAIT_MS = 10_000;
export const LIVE_REFRESH_MIN_SPACING_MS = 5_000;
export const LIVE_REFRESH_BUDGET_MAX_PER_WINDOW = 6;
export const LIVE_REFRESH_BUDGET_WINDOW_MS = 5 * 60_000;
export const LIVE_LISTENER_IDLE_DETACH_MS = 15 * 60_000;
export const LIVE_ACTIVITY_THROTTLE_MS = 30_000;
export const LIVE_TRANSIENT_BACKOFF_INITIAL_MS = 2_000;
export const LIVE_TRANSIENT_BACKOFF_MAX_MS = 60_000;

const MAX_STORED_TRIP_COOLDOWN_ENTRIES = 40;

interface StoredTripCooldownEntry {
  checkedAtMs: number;
  observedUpdatedAtIso: string | null;
}

interface StoredForegroundRefreshState {
  trips: Record<string, StoredTripCooldownEntry>;
  homeCheckedAtMs: number;
}

type CoordinatorBroadcastMessage =
  | {
      type: 'probe-result';
      senderTabId: string;
      tripId: string;
      observedUpdatedAtIso: string | null;
      checkedAtMs: number;
    }
  | {
      type: 'home-checked';
      senderTabId: string;
      checkedAtMs: number;
    };

export interface PushRefreshHint {
  tripId?: string | null;
  refreshAdmin?: boolean;
}

export interface PassiveRefreshOutcome {
  committed: boolean;
  /**
   * True strictly when this call initiated a non-joined, non-aborted server read
   * (no backing snapshot served from local persistence cache) and reached completion
   * without being superseded by a newer epoch/generation.
   */
  completedFreshRead: boolean;
}

function didCompleteFreshRead(result: boolean | PassiveRefreshOutcome): boolean {
  return typeof result === 'object' && result !== null && result.completedFreshRead === true;
}

function isExplicitNonFresh(result: boolean | PassiveRefreshOutcome): boolean {
  return typeof result === 'object' && result !== null && result.completedFreshRead === false;
}

export interface ForegroundRefreshCoordinatorDeps {
  basePath?: string;
  now?: () => number;
  isOnline: () => boolean;
  isVisible: () => boolean;
  isDegradedBoot: () => boolean;
  canRunSession: () => boolean;
  isCommitDeferred: () => boolean;
  getActiveTripId: () => string | null;
  isDemoTrip: (tripId: string | null) => boolean;
  getActiveTripUpdatedAtIso: (tripId: string) => string | null;
  hasQueuedOutbox: () => Promise<boolean>;
  retryBoot: () => Promise<void>;
  syncNow: () => Promise<void>;
  probeTripVersion: (tripId: string) => Promise<TripVersionProbeResult | null>;
  subscribeTripVersion?: (
    tripId: string,
    onVersion: (event: TripVersionSnapshotEvent) => void,
    onError?: (err: SyncEngineError) => void,
  ) => () => void;
  passiveRefreshActiveTrip: (options?: {
    includeActivity?: boolean;
    bypassLedgerCache?: boolean;
  }) => Promise<boolean | PassiveRefreshOutcome>;
  passiveRefreshHomeTrips: () => Promise<boolean>;
  refreshAdminQueue?: () => Promise<void>;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  createBroadcastChannel?: ((name: string) => BroadcastChannel | null) | null;
  requestLock?: (
    name: string,
    fn: () => Promise<void>,
  ) => Promise<{ acquired: boolean }>;
  scheduleTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancelTimeout?: (id: ReturnType<typeof setTimeout>) => void;
}

export function getForegroundRefreshStorageKey(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm_fg_refresh_state_v1:${scope}`;
}

export function getForegroundRefreshChannelName(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm-fg-refresh:${scope}`;
}

export function getForegroundRefreshLockName(bucket: string, basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm-fg-refresh-lock:${scope}:${bucket}`;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultCreateBroadcastChannel(name: string): BroadcastChannel | null {
  if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
    return null;
  }
  try {
    return new globalThis.BroadcastChannel(name);
  } catch {
    return null;
  }
}

export async function defaultRequestLock(
  name: string,
  fn: () => Promise<void>,
): Promise<{ acquired: boolean }> {
  const locks =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          locks?: {
            request: <T>(
              lockName: string,
              options: { ifAvailable?: boolean },
              callback: (lock: unknown | null) => Promise<T>,
            ) => Promise<T>;
          };
        }).locks
      : undefined;

  if (!locks || typeof locks.request !== 'function') {
    await fn();
    return { acquired: true };
  }

  let callbackEntered = false;
  try {
    return await locks.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        return { acquired: false };
      }
      callbackEntered = true;
      await fn();
      return { acquired: true };
    });
  } catch (err: unknown) {
    if (callbackEntered) {
      throw err;
    }
    // Restricted browsers / sandboxed iframes can throw SecurityError on navigator.locks;
    // fall back safely to localStorage cooldown checks only when locks.request itself failed.
    await fn();
    return { acquired: true };
  }
}

function createEmptyStoredState(): StoredForegroundRefreshState {
  return { trips: {}, homeCheckedAtMs: 0 };
}

/**
 * Strict canonical ISO-8601 instant check (e.g. `2026-06-24T10:05:00.000Z`).
 * Rejects arbitrary 10-40 char strings that pass Firestore's length-only `isValidIsoTimestamp` rule
 * so a buggy or malicious trip member cannot spam random strings to trigger Trigger 3 refreshes.
 */
export function isCanonicalIsoTimestamp(value: string): boolean {
  if (value.length < 20 || value.length > 35) return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString() === value;
}

export class ForegroundRefreshCoordinator {
  private readonly deps: ForegroundRefreshCoordinatorDeps;
  private readonly now: () => number;
  private readonly storageKey: string;
  private readonly channelName: string;
  private readonly tabId: string;
  private readonly scheduleTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancelTimeout: (id: ReturnType<typeof setTimeout>) => void;

  private channel: BroadcastChannel | null = null;
  private disposed = false;
  private resetEpoch = 0;
  private lastHiddenAtMs = 0;
  private lastFreshSyncMs = 0;
  private localTripCheckedAtMs = new Map<string, number>();
  private localHomeCheckedAtMs = 0;
  private dirtyTripIds = new Set<string>();
  private dirtyTripGen = new Map<string, number>();
  private dirtyHome = false;
  private dirtyHomeGen = 0;
  private inFlightTripProbes = new Map<string, Promise<void>>();
  private inFlightHomeRefresh: Promise<void> | null = null;

  // Trigger 2 (Push Hint) coalescing & per-trip cooldown state
  private pushCoalesceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastPushRefreshByTripMs = new Map<string, number>();
  private homePushCoalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPushHomeRefreshMs = 0;

  // Trigger 3 (D1-A Visible-Only Live Trip Listener) state
  private ownTripBumpIsoMap = new Map<string, number>();
  private liveUnsubscribe: (() => void) | null = null;
  private liveTripId: string | null = null;
  private liveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private livePendingIso: string | null = null;
  private liveBurstFirstQueuedAtMs = 0;
  private liveBudgetCatchUpTimer: ReturnType<typeof setTimeout> | null = null;
  private liveBackoffTimer: ReturnType<typeof setTimeout> | null = null;
  private liveBackoffAttempts = 0;
  private lastLiveRefreshAtMs = 0;
  private liveRefreshTimestampsByTrip = new Map<string, number[]>();
  private hardStoppedTripId: string | null = null;
  private isUserIdle = false;
  private lastActivityResetMs = 0;
  private idleDetachTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: ForegroundRefreshCoordinatorDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.storageKey = getForegroundRefreshStorageKey(deps.basePath);
    this.channelName = getForegroundRefreshChannelName(deps.basePath);
    this.tabId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `fg_${this.now()}_${Math.random().toString(36).slice(2, 10)}`;
    this.scheduleTimeout =
      deps.scheduleTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.cancelTimeout = deps.cancelTimeout ?? ((id) => globalThis.clearTimeout(id));
    this.lastFreshSyncMs = this.now();

    const channelFactory =
      deps.createBroadcastChannel === undefined
        ? defaultCreateBroadcastChannel
        : deps.createBroadcastChannel;
    if (channelFactory) {
      this.channel = channelFactory(this.channelName);
      if (this.channel) {
        this.channel.onmessage = (event: MessageEvent) => {
          this.handleBroadcastMessage(event.data as CoordinatorBroadcastMessage | null);
        };
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.detachLiveListener();
    for (const timer of this.pushCoalesceTimers.values()) {
      this.cancelTimeout(timer);
    }
    this.pushCoalesceTimers.clear();
    if (this.homePushCoalesceTimer !== null) {
      this.cancelTimeout(this.homePushCoalesceTimer);
      this.homePushCoalesceTimer = null;
    }
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // Ignore close errors
      }
      this.channel = null;
    }
  }

  public reset(): void {
    this.resetEpoch += 1;
    this.detachLiveListener();
    this.hardStoppedTripId = null;
    this.isUserIdle = false;
    this.lastActivityResetMs = 0;
    this.liveBackoffAttempts = 0;
    this.lastLiveRefreshAtMs = 0;
    this.liveBurstFirstQueuedAtMs = 0;
    this.liveRefreshTimestampsByTrip.clear();
    this.ownTripBumpIsoMap.clear();
    this.lastHiddenAtMs = 0;
    this.lastFreshSyncMs = this.now();
    this.localTripCheckedAtMs.clear();
    this.localHomeCheckedAtMs = 0;
    // Keep dirtyTripGen and dirtyHomeGen monotonic across reset() so pre-reset
    // in-flight refreshes can never match a post-reset generation (ABA-safe).
    this.dirtyTripIds.clear();
    this.dirtyHome = false;
    // Clear in-flight deduplication handles so post-reset callers never coalesce
    // onto pre-reset runs that will bail out on epoch mismatch.
    this.inFlightTripProbes.clear();
    this.inFlightHomeRefresh = null;
    this.lastPushRefreshByTripMs.clear();
    this.lastPushHomeRefreshMs = 0;
    for (const timer of this.pushCoalesceTimers.values()) {
      this.cancelTimeout(timer);
    }
    this.pushCoalesceTimers.clear();
    if (this.homePushCoalesceTimer !== null) {
      this.cancelTimeout(this.homePushCoalesceTimer);
      this.homePushCoalesceTimer = null;
    }
  }

  public recordOwnTripBump(tripId: string, updatedAtIso: string): void {
    if (!tripId || !updatedAtIso) return;
    const nowMs = this.now();
    this.pruneExpiredOwnTripBumps(nowMs);
    this.ownTripBumpIsoMap.set(`${tripId}::${updatedAtIso}`, nowMs + OWN_TRIP_BUMP_TTL_MS);
  }

  public isOwnTripBump(tripId: string, updatedAtIso: string): boolean {
    if (!tripId || !updatedAtIso) return false;
    const nowMs = this.now();
    this.pruneExpiredOwnTripBumps(nowMs);
    const expiresAt = this.ownTripBumpIsoMap.get(`${tripId}::${updatedAtIso}`);
    return expiresAt !== undefined && expiresAt > nowMs;
  }

  public isLiveListenerAttached(): boolean {
    return this.liveUnsubscribe !== null;
  }

  public markActiveRefreshReset(): void {
    this.hardStoppedTripId = null;
    this.liveBackoffAttempts = 0;
    this.syncLiveListener();
  }

  public onOffline(): void {
    if (this.disposed) return;
    this.detachLiveListener();
  }

  public onUserActivity(): void {
    if (this.disposed) return;
    const nowMs = this.now();
    if (this.isUserIdle) {
      this.isUserIdle = false;
      this.lastActivityResetMs = nowMs;
      this.syncLiveListener();
      return;
    }
    if (this.liveUnsubscribe === null) {
      return;
    }
    if (this.lastActivityResetMs > 0 && nowMs - this.lastActivityResetMs < LIVE_ACTIVITY_THROTTLE_MS) {
      return;
    }
    this.lastActivityResetMs = nowMs;
    this.resetIdleTimer();
  }

  public detachLiveListener(): void {
    if (this.liveDebounceTimer !== null) {
      this.cancelTimeout(this.liveDebounceTimer);
      this.liveDebounceTimer = null;
    }
    this.livePendingIso = null;
    this.liveBurstFirstQueuedAtMs = 0;
    if (this.liveBudgetCatchUpTimer !== null) {
      this.cancelTimeout(this.liveBudgetCatchUpTimer);
      this.liveBudgetCatchUpTimer = null;
    }
    if (this.liveBackoffTimer !== null) {
      this.cancelTimeout(this.liveBackoffTimer);
      this.liveBackoffTimer = null;
    }
    if (this.idleDetachTimer !== null) {
      this.cancelTimeout(this.idleDetachTimer);
      this.idleDetachTimer = null;
    }
    if (this.liveUnsubscribe) {
      const fn = this.liveUnsubscribe;
      this.liveUnsubscribe = null;
      this.liveTripId = null;
      try {
        fn();
      } catch {
        // Ignore unsubscribe errors
      }
    } else {
      this.liveTripId = null;
    }
  }

  public syncLiveListener(): void {
    if (
      this.disposed ||
      typeof this.deps.subscribeTripVersion !== 'function' ||
      !this.deps.isVisible() ||
      !this.deps.isOnline() ||
      !this.deps.canRunSession() ||
      this.isUserIdle
    ) {
      this.detachLiveListener();
      return;
    }

    const activeTripId = this.deps.getActiveTripId();
    if (
      !activeTripId ||
      this.deps.isDemoTrip(activeTripId) ||
      this.hardStoppedTripId === activeTripId
    ) {
      this.detachLiveListener();
      return;
    }

    if (this.liveTripId === activeTripId && this.liveUnsubscribe !== null) {
      return;
    }

    this.detachLiveListener();
    const targetTripId = activeTripId;
    this.liveTripId = targetTripId;
    this.lastActivityResetMs = this.now();
    this.resetIdleTimer();

    try {
      const unsub = this.deps.subscribeTripVersion(
        targetTripId,
        (event) => {
          this.handleLiveSnapshot(targetTripId, event);
        },
        (err) => {
          this.handleLiveListenerError(targetTripId, err);
        },
      );
      // If an immediate synchronous error already detached this listener, keep it detached.
      if (this.disposed || this.liveTripId !== targetTripId) {
        try {
          unsub();
        } catch {
          // Ignore teardown errors
        }
        return;
      }
      this.liveUnsubscribe = unsub;
    } catch {
      this.detachLiveListener();
    }
  }

  public markFreshSync(): void {
    this.lastFreshSyncMs = this.now();
  }

  private markTripDirty(tripId: string): void {
    this.dirtyTripIds.add(tripId);
    this.dirtyTripGen.set(tripId, (this.dirtyTripGen.get(tripId) ?? 0) + 1);
  }

  private clearTripDirtyIfUnchanged(tripId: string, genAtStart: number): void {
    if ((this.dirtyTripGen.get(tripId) ?? 0) === genAtStart) {
      this.dirtyTripIds.delete(tripId);
    }
  }

  private markHomeDirty(): void {
    this.dirtyHome = true;
    this.dirtyHomeGen += 1;
  }

  private clearHomeDirtyIfUnchanged(genAtStart: number): void {
    if (this.dirtyHomeGen === genAtStart) {
      this.dirtyHome = false;
    }
  }

  public hasPendingDeferredWork(): boolean {
    return this.dirtyHome || this.dirtyTripIds.size > 0;
  }

  public async flushDeferred(): Promise<void> {
    if (this.disposed || this.deps.isCommitDeferred() || !this.deps.isVisible()) {
      return;
    }
    if (!this.deps.isOnline() || !this.deps.canRunSession()) {
      return;
    }
    const activeTripId = this.deps.getActiveTripId();
    if (activeTripId && !this.deps.isDemoTrip(activeTripId) && this.dirtyTripIds.has(activeTripId)) {
      await this.runActiveTripProbeOrReconcile(activeTripId, {
        forceBypassCooldown: true,
        staleFullReconcile: false,
      });
      return;
    }
    if (!activeTripId && this.dirtyHome) {
      await this.runHomePassiveRefresh({ forceBypassCooldown: true });
    }
  }

  public async onVisibilityChange(): Promise<void> {
    if (this.disposed) return;
    if (!this.deps.isVisible()) {
      this.lastHiddenAtMs = this.now();
      this.detachLiveListener();
      for (const [pendingTripId, timer] of this.pushCoalesceTimers.entries()) {
        this.markTripDirty(pendingTripId);
        this.cancelTimeout(timer);
      }
      this.pushCoalesceTimers.clear();
      if (this.homePushCoalesceTimer !== null) {
        this.markHomeDirty();
        this.cancelTimeout(this.homePushCoalesceTimer);
        this.homePushCoalesceTimer = null;
      }
      return;
    }
    const hiddenDurationMs = this.lastHiddenAtMs > 0 ? Math.max(0, this.now() - this.lastHiddenAtMs) : 0;
    this.lastHiddenAtMs = 0;
    this.isUserIdle = false;
    this.syncLiveListener();
    await this.handleForegroundResume({ hiddenDurationMs });
  }

  public async onFocus(): Promise<void> {
    if (this.disposed || !this.deps.isVisible()) return;
    await this.handleForegroundResume({ hiddenDurationMs: 0 });
  }

  public async onOnline(): Promise<void> {
    if (this.disposed || !this.deps.isOnline()) return;
    if (!this.deps.canRunSession()) {
      return;
    }
    if (this.deps.isDegradedBoot()) {
      await this.deps.retryBoot();
      return;
    }
    const epochAtStart = this.resetEpoch;
    const hasOutbox = await this.deps.hasQueuedOutbox().catch(() => false);
    if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
      return;
    }
    if (hasOutbox) {
      // Tracked active drain keeps isSyncing=true and canReloadSafelyNow()===false until complete.
      await this.deps.syncNow();
      return;
    }
    if (!this.deps.isVisible()) {
      const activeTripId = this.deps.getActiveTripId();
      if (activeTripId && !this.deps.isDemoTrip(activeTripId)) {
        this.markTripDirty(activeTripId);
      } else {
        this.markHomeDirty();
      }
      return;
    }
    this.syncLiveListener();
    await this.handleForegroundResume({ hiddenDurationMs: 0 });
  }

  public onPushHint(hint: PushRefreshHint): void {
    if (this.disposed) return;
    if (!this.deps.canRunSession()) {
      return;
    }

    if (hint.refreshAdmin && this.deps.refreshAdminQueue && !hint.tripId) {
      if (this.deps.isVisible() && this.deps.isOnline()) {
        void this.deps.refreshAdminQueue().catch(() => undefined);
      }
      return;
    }

    const tripId = typeof hint.tripId === 'string' && hint.tripId.length > 0 ? hint.tripId : null;
    if (!tripId || this.deps.isDemoTrip(tripId)) {
      if (hint.refreshAdmin && this.deps.refreshAdminQueue && this.deps.isVisible() && this.deps.isOnline()) {
        void this.deps.refreshAdminQueue().catch(() => undefined);
      }
      return;
    }

    const activeTripId = this.deps.getActiveTripId();
    // On Home (activeTripId === null), a tripId push (e.g. trip_approved) marks Home dirty
    // and schedules a coalesced Home passive refresh when visible, online, and not deferred.
    if (activeTripId === null) {
      this.markTripDirty(tripId);
      this.markHomeDirty();
      if (!this.deps.isVisible() || !this.deps.isOnline() || this.deps.isCommitDeferred()) {
        return;
      }
      if (this.homePushCoalesceTimer !== null) {
        this.cancelTimeout(this.homePushCoalesceTimer);
      }
      this.homePushCoalesceTimer = this.scheduleTimeout(() => {
        this.homePushCoalesceTimer = null;
        if (
          this.disposed ||
          !this.deps.isVisible() ||
          !this.deps.isOnline() ||
          !this.deps.canRunSession() ||
          this.deps.getActiveTripId() !== null ||
          this.deps.isCommitDeferred()
        ) {
          this.markHomeDirty();
          return;
        }
        const nowMs = this.now();
        if (
          this.lastPushHomeRefreshMs > 0 &&
          nowMs - this.lastPushHomeRefreshMs < PUSH_HINT_TRIP_COOLDOWN_MS
        ) {
          this.markHomeDirty();
          return;
        }
        this.lastPushHomeRefreshMs = nowMs;
        void this.runHomePassiveRefresh({ forceBypassCooldown: true });
      }, PUSH_HINT_COALESCE_MS);
      return;
    }

    // Non-active or hidden tabs mark dirty only — zero background probes!
    if (!this.deps.isVisible() || !this.deps.isOnline() || activeTripId !== tripId) {
      this.markTripDirty(tripId);
      return;
    }
    if (this.deps.isCommitDeferred()) {
      this.markTripDirty(tripId);
      return;
    }

    const existingTimer = this.pushCoalesceTimers.get(tripId);
    if (existingTimer !== undefined) {
      this.cancelTimeout(existingTimer);
    }
    const timer = this.scheduleTimeout(() => {
      this.pushCoalesceTimers.delete(tripId);
      if (
        this.disposed ||
        !this.deps.isVisible() ||
        !this.deps.isOnline() ||
        !this.deps.canRunSession()
      ) {
        this.markTripDirty(tripId);
        return;
      }
      if (this.deps.getActiveTripId() !== tripId || this.deps.isCommitDeferred()) {
        this.markTripDirty(tripId);
        return;
      }
      const nowMs = this.now();
      const lastPushMs = this.lastPushRefreshByTripMs.get(tripId) ?? 0;
      if (lastPushMs > 0 && nowMs - lastPushMs < PUSH_HINT_TRIP_COOLDOWN_MS) {
        this.markTripDirty(tripId);
        return;
      }
      this.lastPushRefreshByTripMs.set(tripId, nowMs);
      void this.runActiveTripProbeOrReconcile(tripId, {
        forceBypassCooldown: true,
        staleFullReconcile: false,
      });
    }, PUSH_HINT_COALESCE_MS);
    this.pushCoalesceTimers.set(tripId, timer);
  }

  private async handleForegroundResume(options: { hiddenDurationMs: number }): Promise<void> {
    if (this.disposed || !this.deps.isVisible() || !this.deps.isOnline()) {
      return;
    }
    if (!this.deps.canRunSession()) {
      return;
    }
    if (this.deps.isDegradedBoot()) {
      await this.deps.retryBoot();
      return;
    }

    const nowMs = this.now();
    const staleFullReconcile =
      options.hiddenDurationMs >= STALE_FULL_RECONCILE_MS ||
      (this.lastFreshSyncMs > 0 && nowMs - this.lastFreshSyncMs >= STALE_FULL_RECONCILE_MS);

    const activeTripId = this.deps.getActiveTripId();
    if (activeTripId && !this.deps.isDemoTrip(activeTripId)) {
      if (this.deps.isCommitDeferred()) {
        this.markTripDirty(activeTripId);
        return;
      }
      const isDirty = this.dirtyTripIds.has(activeTripId);
      await this.runActiveTripProbeOrReconcile(activeTripId, {
        forceBypassCooldown: isDirty || staleFullReconcile,
        staleFullReconcile,
      });
      return;
    }

    if (!activeTripId) {
      if (this.deps.isCommitDeferred()) {
        this.markHomeDirty();
        return;
      }
      await this.runHomePassiveRefresh({
        forceBypassCooldown: this.dirtyHome || staleFullReconcile,
      });
    }
  }

  private async runActiveTripProbeOrReconcile(
    tripId: string,
    options: { forceBypassCooldown: boolean; staleFullReconcile: boolean },
  ): Promise<void> {
    const existing = this.inFlightTripProbes.get(tripId);
    if (existing) {
      await existing;
      return;
    }

    const epochAtStart = this.resetEpoch;
    const run = (async () => {
      if (!this.deps.canRunSession() || !this.deps.isOnline() || !this.deps.isVisible()) {
        return;
      }
      if (!options.forceBypassCooldown && this.isTripWithinCooldown(tripId, ACTIVE_TRIP_PROBE_COOLDOWN_MS)) {
        return;
      }

      const lockFn = this.deps.requestLock ?? defaultRequestLock;
      const lockName = getForegroundRefreshLockName(`trip:${tripId}`, this.deps.basePath);
      const { acquired } = await lockFn(lockName, async () => {
        if (
          this.disposed ||
          this.resetEpoch !== epochAtStart ||
          !this.deps.canRunSession() ||
          !this.deps.isOnline() ||
          !this.deps.isVisible() ||
          this.deps.getActiveTripId() !== tripId
        ) {
          return;
        }
        if (this.deps.isCommitDeferred()) {
          this.markTripDirty(tripId);
          return;
        }
        if (!options.forceBypassCooldown && this.isTripWithinCooldown(tripId, ACTIVE_TRIP_PROBE_COOLDOWN_MS)) {
          return;
        }

        const checkedAtMs = this.now();
        const tripDirtyGenAtStart = this.dirtyTripGen.get(tripId) ?? 0;

        if (options.staleFullReconcile) {
          const homeDirtyGenAtStart = this.dirtyHomeGen;
          try {
            await this.deps.passiveRefreshHomeTrips();
          } catch {
            if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
              return;
            }
            this.markHomeDirty();
            this.markTripDirty(tripId);
            return;
          }
          if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
            return;
          }
          this.clearHomeDirtyIfUnchanged(homeDirtyGenAtStart);
          this.recordHomeChecked(checkedAtMs);
          if (this.deps.getActiveTripId() !== tripId || this.deps.isCommitDeferred()) {
            this.markTripDirty(tripId);
            return;
          }
          const pendingIsoAtStart = this.liveTripId === tripId ? this.livePendingIso : null;
          if (this.liveTripId === tripId) {
            this.lastLiveRefreshAtMs = this.now();
          }
          let staleRefreshResult: boolean | PassiveRefreshOutcome;
          try {
            staleRefreshResult = await this.deps.passiveRefreshActiveTrip({ includeActivity: false });
          } catch {
            if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
              return;
            }
            this.markTripDirty(tripId);
            return;
          }
          if (
            this.disposed ||
            this.resetEpoch !== epochAtStart ||
            !this.deps.canRunSession() ||
            this.deps.getActiveTripId() !== tripId
          ) {
            return;
          }
          if (isExplicitNonFresh(staleRefreshResult)) {
            const nonFreshAtMs = this.now();
            this.markTripDirty(tripId);
            // Home leg already succeeded; advance stale clock so the next resume runs a cheap forced probe.
            this.lastFreshSyncMs = nonFreshAtMs;
            this.scheduleLiveBudgetCatchUpIfExhausted(tripId, nonFreshAtMs);
            return;
          }
          this.clearTripDirtyIfUnchanged(tripId, tripDirtyGenAtStart);
          const completedAtMs = this.now();
          const updatedAtIso = this.deps.getActiveTripUpdatedAtIso(tripId);
          this.syncLiveStateAfterTripRefresh(tripId, completedAtMs, {
            afterIso: updatedAtIso,
            pendingIsoAtStart,
            completedFreshRead: didCompleteFreshRead(staleRefreshResult),
          });
          this.recordTripChecked(tripId, checkedAtMs, updatedAtIso);
          this.lastFreshSyncMs = completedAtMs;
          this.broadcast({
            type: 'probe-result',
            senderTabId: this.tabId,
            tripId,
            observedUpdatedAtIso: updatedAtIso,
            checkedAtMs,
          });
          return;
        }

        let probe: TripVersionProbeResult | null;
        try {
          probe = await this.deps.probeTripVersion(tripId);
        } catch {
          // Probe errors are silently absorbed so dirty drafts stay intact; keep dirty state.
          return;
        }
        if (
          this.disposed ||
          this.resetEpoch !== epochAtStart ||
          !probe ||
          probe.fromCache ||
          !this.deps.canRunSession() ||
          this.deps.getActiveTripId() !== tripId
        ) {
          return;
        }

        const localUpdatedAtIso = this.deps.getActiveTripUpdatedAtIso(tripId);
        const needsRefresh =
          probe.exists &&
          probe.updatedAtIso !== null &&
          (localUpdatedAtIso === null || probe.updatedAtIso !== localUpdatedAtIso);

        let probePendingIsoAtStart: string | null = null;
        let probeRefreshResult: boolean | PassiveRefreshOutcome = false;
        let probeAfterIso: string | null = null;
        if (needsRefresh) {
          if (this.deps.isCommitDeferred()) {
            this.markTripDirty(tripId);
            return;
          }
          probePendingIsoAtStart = this.liveTripId === tripId ? this.livePendingIso : null;
          if (this.liveTripId === tripId) {
            this.lastLiveRefreshAtMs = this.now();
          }
          try {
            probeRefreshResult = await this.deps.passiveRefreshActiveTrip({ includeActivity: false });
          } catch {
            if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
              return;
            }
            // Preserve dirty flag and skip cooldown stamp on transient refresh failure.
            this.markTripDirty(tripId);
            return;
          }
          if (
            this.disposed ||
            this.resetEpoch !== epochAtStart ||
            !this.deps.canRunSession() ||
            this.deps.getActiveTripId() !== tripId
          ) {
            return;
          }
          probeAfterIso = this.deps.getActiveTripUpdatedAtIso(tripId);
          if (
            isExplicitNonFresh(probeRefreshResult) &&
            probeAfterIso !== probe.updatedAtIso
          ) {
            this.markTripDirty(tripId);
            this.scheduleLiveBudgetCatchUpIfExhausted(tripId, this.now());
            return;
          }
        }

        this.clearTripDirtyIfUnchanged(tripId, tripDirtyGenAtStart);
        const probeCompletedAtMs = this.now();
        if (needsRefresh) {
          this.syncLiveStateAfterTripRefresh(tripId, probeCompletedAtMs, {
            afterIso: probeAfterIso,
            pendingIsoAtStart: probePendingIsoAtStart,
            completedFreshRead: didCompleteFreshRead(probeRefreshResult),
          });
        }
        this.recordTripChecked(tripId, checkedAtMs, probe.updatedAtIso);
        this.lastFreshSyncMs = probeCompletedAtMs;
        // Broadcast AFTER this tab's own refresh completes so sibling tabs don't race concurrently.
        this.broadcast({
          type: 'probe-result',
          senderTabId: this.tabId,
          tripId,
          observedUpdatedAtIso: probe.updatedAtIso,
          checkedAtMs,
        });
      });
      if (
        !acquired &&
        !this.disposed &&
        this.resetEpoch === epochAtStart &&
        options.forceBypassCooldown
      ) {
        this.markTripDirty(tripId);
      }
      if (acquired && this.resetEpoch !== epochAtStart && !this.disposed && this.hasPendingDeferredWork()) {
        void this.flushDeferred();
      }
    })();

    this.inFlightTripProbes.set(tripId, run);
    try {
      await run;
    } finally {
      if (this.inFlightTripProbes.get(tripId) === run) {
        this.inFlightTripProbes.delete(tripId);
      }
    }
  }

  private async runHomePassiveRefresh(options: { forceBypassCooldown: boolean }): Promise<void> {
    if (this.inFlightHomeRefresh) {
      await this.inFlightHomeRefresh;
      return;
    }

    const epochAtStart = this.resetEpoch;
    const run = (async () => {
      if (!this.deps.canRunSession() || !this.deps.isOnline() || !this.deps.isVisible()) {
        return;
      }
      if (!options.forceBypassCooldown && this.isHomeWithinCooldown(HOME_REFRESH_COOLDOWN_MS)) {
        return;
      }

      const lockFn = this.deps.requestLock ?? defaultRequestLock;
      const lockName = getForegroundRefreshLockName('home', this.deps.basePath);
      const { acquired } = await lockFn(lockName, async () => {
        if (
          this.disposed ||
          this.resetEpoch !== epochAtStart ||
          !this.deps.canRunSession() ||
          !this.deps.isOnline() ||
          !this.deps.isVisible() ||
          this.deps.getActiveTripId() !== null
        ) {
          return;
        }
        if (this.deps.isCommitDeferred()) {
          this.markHomeDirty();
          return;
        }
        if (!options.forceBypassCooldown && this.isHomeWithinCooldown(HOME_REFRESH_COOLDOWN_MS)) {
          return;
        }

        const checkedAtMs = this.now();
        const homeDirtyGenAtStart = this.dirtyHomeGen;
        try {
          await this.deps.passiveRefreshHomeTrips();
        } catch {
          if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
            return;
          }
          // Preserve dirtyHome and skip cooldown stamp on transient refresh failure.
          this.markHomeDirty();
          return;
        }
        if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
          return;
        }
        this.clearHomeDirtyIfUnchanged(homeDirtyGenAtStart);
        this.recordHomeChecked(checkedAtMs);
        this.lastFreshSyncMs = this.now();
        this.broadcast({
          type: 'home-checked',
          senderTabId: this.tabId,
          checkedAtMs,
        });
      });
      if (
        !acquired &&
        !this.disposed &&
        this.resetEpoch === epochAtStart &&
        options.forceBypassCooldown
      ) {
        this.markHomeDirty();
      }
      if (acquired && this.resetEpoch !== epochAtStart && !this.disposed && this.hasPendingDeferredWork()) {
        void this.flushDeferred();
      }
    })();

    this.inFlightHomeRefresh = run;
    try {
      await run;
    } finally {
      if (this.inFlightHomeRefresh === run) {
        this.inFlightHomeRefresh = null;
      }
    }
  }

  private handleBroadcastMessage(data: CoordinatorBroadcastMessage | null): void {
    if (this.disposed || !data || typeof data !== 'object' || data.senderTabId === this.tabId) {
      return;
    }
    if (data.type === 'home-checked' && typeof data.checkedAtMs === 'number') {
      this.localHomeCheckedAtMs = Math.max(this.localHomeCheckedAtMs, data.checkedAtMs);
      return;
    }
    if (
      data.type === 'probe-result' &&
      typeof data.tripId === 'string' &&
      typeof data.checkedAtMs === 'number'
    ) {
      const prev = this.localTripCheckedAtMs.get(data.tripId) ?? 0;
      this.localTripCheckedAtMs.set(data.tripId, Math.max(prev, data.checkedAtMs));

      const activeTripId = this.deps.getActiveTripId();
      if (activeTripId !== data.tripId || this.deps.isDemoTrip(activeTripId)) {
        return;
      }
      if (data.observedUpdatedAtIso === null) {
        return;
      }
      const localUpdatedAtIso = this.deps.getActiveTripUpdatedAtIso(data.tripId);
      if (localUpdatedAtIso !== null && localUpdatedAtIso === data.observedUpdatedAtIso) {
        return;
      }
      // Sibling tab observed a newer server version; refresh this tab's React state
      // without re-probing (or mark dirty if hidden/deferred).
      if (
        !this.deps.isVisible() ||
        !this.deps.isOnline() ||
        this.deps.isCommitDeferred() ||
        !this.deps.canRunSession()
      ) {
        this.markTripDirty(data.tripId);
        return;
      }
      const epochAtStart = this.resetEpoch;
      const expectedIso = data.observedUpdatedAtIso;
      const tripDirtyGenAtStart = this.dirtyTripGen.get(data.tripId) ?? 0;
      const pendingIsoAtStart = this.liveTripId === data.tripId ? this.livePendingIso : null;
      // P3-3: Space any concurrent Trigger 3 debounce without cancelling pending debounces or catch-up timers.
      if (this.liveTripId === data.tripId) {
        this.lastLiveRefreshAtMs = this.now();
      }
      void this.deps
        .passiveRefreshActiveTrip({ includeActivity: false })
        .then((result) => {
          if (
            this.disposed ||
            this.resetEpoch !== epochAtStart ||
            !this.deps.canRunSession() ||
            this.deps.getActiveTripId() !== data.tripId
          ) {
            return;
          }
          const completedAtMs = this.now();
          const afterIso = this.deps.getActiveTripUpdatedAtIso(data.tripId);
          const freshRead = didCompleteFreshRead(result);
          const caughtUp = freshRead || afterIso === null || afterIso === expectedIso;
          if (!caughtUp) {
            // Joined an older in-flight refresh that committed an earlier version; keep dirty so we catch up.
            this.markTripDirty(data.tripId);
            this.scheduleLiveBudgetCatchUpIfExhausted(data.tripId, completedAtMs);
          } else {
            this.clearTripDirtyIfUnchanged(data.tripId, tripDirtyGenAtStart);
            this.syncLiveStateAfterTripRefresh(data.tripId, completedAtMs, {
              afterIso,
              pendingIsoAtStart,
              completedFreshRead: freshRead,
            });
          }
        })
        .catch(() => {
          if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
            return;
          }
          this.markTripDirty(data.tripId);
          this.scheduleLiveBudgetCatchUpIfExhausted(data.tripId, this.now());
        });
    }
  }

  private getStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
    return this.deps.storage === undefined ? defaultStorage() : this.deps.storage;
  }

  private readStoredState(): StoredForegroundRefreshState {
    const storage = this.getStorage();
    if (!storage) {
      return createEmptyStoredState();
    }
    try {
      const raw = storage.getItem(this.storageKey);
      if (!raw) return createEmptyStoredState();
      const parsed = JSON.parse(raw) as Partial<StoredForegroundRefreshState> | null;
      const trips: Record<string, StoredTripCooldownEntry> = {};
      if (parsed && parsed.trips && typeof parsed.trips === 'object') {
        for (const [key, val] of Object.entries(parsed.trips)) {
          if (
            val &&
            typeof val === 'object' &&
            typeof val.checkedAtMs === 'number' &&
            Number.isFinite(val.checkedAtMs)
          ) {
            trips[key] = {
              checkedAtMs: val.checkedAtMs,
              observedUpdatedAtIso:
                typeof val.observedUpdatedAtIso === 'string' ? val.observedUpdatedAtIso : null,
            };
          }
        }
      }
      const homeCheckedAtMs =
        parsed && typeof parsed.homeCheckedAtMs === 'number' && Number.isFinite(parsed.homeCheckedAtMs)
          ? parsed.homeCheckedAtMs
          : 0;
      return { trips, homeCheckedAtMs };
    } catch {
      return createEmptyStoredState();
    }
  }

  private writeStoredState(state: StoredForegroundRefreshState): void {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      const entries = Object.entries(state.trips);
      if (entries.length > MAX_STORED_TRIP_COOLDOWN_ENTRIES) {
        entries.sort((a, b) => b[1].checkedAtMs - a[1].checkedAtMs);
        state.trips = Object.fromEntries(entries.slice(0, MAX_STORED_TRIP_COOLDOWN_ENTRIES));
      }
      storage.setItem(this.storageKey, JSON.stringify(state));
    } catch {
      // Ignore storage quota/access errors
    }
  }

  private isTripWithinCooldown(tripId: string, cooldownMs: number): boolean {
    const nowMs = this.now();
    const localMs = this.localTripCheckedAtMs.get(tripId) ?? 0;
    const storedMs = this.readStoredState().trips[tripId]?.checkedAtMs ?? 0;
    const latestMs = Math.max(localMs, storedMs);
    return latestMs > 0 && nowMs - latestMs < cooldownMs;
  }

  private isHomeWithinCooldown(cooldownMs: number): boolean {
    const nowMs = this.now();
    const storedMs = this.readStoredState().homeCheckedAtMs;
    const latestMs = Math.max(this.localHomeCheckedAtMs, storedMs);
    return latestMs > 0 && nowMs - latestMs < cooldownMs;
  }

  private recordTripChecked(
    tripId: string,
    checkedAtMs: number,
    observedUpdatedAtIso: string | null,
  ): void {
    const prev = this.localTripCheckedAtMs.get(tripId) ?? 0;
    this.localTripCheckedAtMs.set(tripId, Math.max(prev, checkedAtMs));
    const state = this.readStoredState();
    const prevStored = state.trips[tripId]?.checkedAtMs ?? 0;
    state.trips[tripId] = {
      checkedAtMs: Math.max(prevStored, checkedAtMs),
      observedUpdatedAtIso,
    };
    this.writeStoredState(state);
  }

  private recordHomeChecked(checkedAtMs: number): void {
    this.localHomeCheckedAtMs = Math.max(this.localHomeCheckedAtMs, checkedAtMs);
    const state = this.readStoredState();
    state.homeCheckedAtMs = Math.max(state.homeCheckedAtMs, checkedAtMs);
    this.writeStoredState(state);
  }

  private pruneExpiredOwnTripBumps(nowMs: number): void {
    for (const [key, expiresAt] of this.ownTripBumpIsoMap.entries()) {
      if (expiresAt <= nowMs) {
        this.ownTripBumpIsoMap.delete(key);
      }
    }
  }

  private resetIdleTimer(): void {
    if (this.idleDetachTimer !== null) {
      this.cancelTimeout(this.idleDetachTimer);
      this.idleDetachTimer = null;
    }
    this.idleDetachTimer = this.scheduleTimeout(() => {
      this.idleDetachTimer = null;
      if (this.disposed) return;
      this.isUserIdle = true;
      this.detachLiveListener();
    }, LIVE_LISTENER_IDLE_DETACH_MS);
  }

  private syncLiveStateAfterTripRefresh(
    tripId: string,
    nowMs: number,
    options?: {
      afterIso?: string | null;
      pendingIsoAtStart?: string | null;
      completedFreshRead?: boolean;
    },
  ): void {
    if (this.liveTripId !== tripId) return;
    // R4-2: Never wipe a newer snapshot (`livePendingIso`) that arrived while this refresh was in flight.
    const canClearPendingDebounce =
      this.livePendingIso === null ||
      (options?.afterIso !== undefined &&
        options.afterIso !== null &&
        this.livePendingIso === options.afterIso) ||
      (options?.completedFreshRead === true &&
        options.pendingIsoAtStart !== undefined &&
        options.pendingIsoAtStart !== null &&
        this.livePendingIso === options.pendingIsoAtStart);
    if (canClearPendingDebounce) {
      if (this.liveDebounceTimer !== null) {
        this.cancelTimeout(this.liveDebounceTimer);
        this.liveDebounceTimer = null;
      }
      this.livePendingIso = null;
      this.liveBurstFirstQueuedAtMs = 0;
    }
    // Preserve an armed catch-up probe if a concurrent snapshot kept this trip dirty.
    if (!this.dirtyTripIds.has(tripId) && this.liveBudgetCatchUpTimer !== null) {
      this.cancelTimeout(this.liveBudgetCatchUpTimer);
      this.liveBudgetCatchUpTimer = null;
    }
    this.lastLiveRefreshAtMs = nowMs;
  }

  private scheduleLiveBudgetCatchUpIfExhausted(tripId: string, nowMs: number): void {
    if (
      this.liveTripId === tripId &&
      this.deps.isVisible() &&
      this.deps.isOnline() &&
      this.deps.canRunSession() &&
      this.isLiveRefreshBudgetExhausted(tripId, nowMs)
    ) {
      this.scheduleLiveBudgetCatchUpProbe(tripId, nowMs);
    }
  }

  private scheduleLiveBudgetCatchUpProbe(tripId: string, nowMs: number): void {
    if (this.disposed || this.liveBudgetCatchUpTimer !== null) {
      return;
    }
    const recent = this.liveRefreshTimestampsByTrip.get(tripId) ?? [];
    const oldestTs = recent[0] ?? nowMs;
    const rawWaitMs = oldestTs + LIVE_REFRESH_BUDGET_WINDOW_MS - nowMs + 50;
    const waitMs = Math.min(LIVE_REFRESH_BUDGET_WINDOW_MS + 50, Math.max(1_000, rawWaitMs));
    this.liveBudgetCatchUpTimer = this.scheduleTimeout(() => {
      this.liveBudgetCatchUpTimer = null;
      if (
        this.disposed ||
        !this.deps.isVisible() ||
        !this.deps.isOnline() ||
        !this.deps.canRunSession() ||
        this.deps.getActiveTripId() !== tripId ||
        !this.dirtyTripIds.has(tripId) ||
        this.deps.isCommitDeferred()
      ) {
        return;
      }
      void this.runActiveTripProbeOrReconcile(tripId, {
        forceBypassCooldown: true,
        staleFullReconcile: false,
      });
    }, waitMs);
  }

  private isLiveRefreshBudgetExhausted(tripId: string, nowMs: number): boolean {
    const windowStart = nowMs - LIVE_REFRESH_BUDGET_WINDOW_MS;
    const recent = (this.liveRefreshTimestampsByTrip.get(tripId) ?? []).filter(
      (ts) => ts > windowStart,
    );
    if (recent.length === 0) {
      this.liveRefreshTimestampsByTrip.delete(tripId);
      return false;
    }
    this.liveRefreshTimestampsByTrip.set(tripId, recent);
    return recent.length >= LIVE_REFRESH_BUDGET_MAX_PER_WINDOW;
  }

  private recordLiveRefreshBudgetHit(tripId: string, nowMs: number): void {
    const windowStart = nowMs - LIVE_REFRESH_BUDGET_WINDOW_MS;
    const recent = (this.liveRefreshTimestampsByTrip.get(tripId) ?? []).filter(
      (ts) => ts > windowStart,
    );
    recent.push(nowMs);
    this.liveRefreshTimestampsByTrip.set(tripId, recent);
  }

  private handleLiveSnapshot(tripId: string, event: TripVersionSnapshotEvent): void {
    if (
      this.disposed ||
      this.liveTripId !== tripId ||
      !this.deps.isVisible() ||
      !this.deps.isOnline() ||
      !this.deps.canRunSession()
    ) {
      return;
    }
    this.liveBackoffAttempts = 0;
    if (!event.exists || event.updatedAtIso === null) {
      return;
    }
    if (!isCanonicalIsoTimestamp(event.updatedAtIso)) {
      return;
    }
    // Value-compare on every snapshot (cache or server)
    const localUpdatedAtIso = this.deps.getActiveTripUpdatedAtIso(tripId);
    if (localUpdatedAtIso !== null && event.updatedAtIso === localUpdatedAtIso) {
      return;
    }
    // Suppress own-write transactional echoes at arrival
    if (this.isOwnTripBump(tripId, event.updatedAtIso)) {
      return;
    }
    if (this.deps.isCommitDeferred()) {
      this.markTripDirty(tripId);
      return;
    }
    const nowMs = this.now();
    if (this.isLiveRefreshBudgetExhausted(tripId, nowMs)) {
      this.markTripDirty(tripId);
      this.scheduleLiveBudgetCatchUpProbe(tripId, nowMs);
      return;
    }

    if (this.liveBurstFirstQueuedAtMs === 0) {
      this.liveBurstFirstQueuedAtMs = nowMs;
    }
    const remainingMaxWait = Math.max(
      0,
      this.liveBurstFirstQueuedAtMs + LIVE_SNAPSHOT_MAX_WAIT_MS - nowMs,
    );
    const delayMs = Math.min(LIVE_SNAPSHOT_DEBOUNCE_MS, remainingMaxWait);
    this.livePendingIso = event.updatedAtIso;
    this.scheduleLivePassiveRefresh(tripId, delayMs);
  }

  private scheduleLivePassiveRefresh(
    tripId: string,
    delayMs: number,
    allowPostJoinRetry = true,
  ): void {
    if (this.liveDebounceTimer !== null) {
      this.cancelTimeout(this.liveDebounceTimer);
      this.liveDebounceTimer = null;
    }
    this.liveDebounceTimer = this.scheduleTimeout(() => {
      this.liveDebounceTimer = null;
      if (
        this.disposed ||
        this.liveTripId !== tripId ||
        !this.deps.isVisible() ||
        !this.deps.isOnline() ||
        !this.deps.canRunSession() ||
        this.deps.getActiveTripId() !== tripId
      ) {
        this.livePendingIso = null;
        this.liveBurstFirstQueuedAtMs = 0;
        return;
      }
      if (this.deps.isCommitDeferred()) {
        this.livePendingIso = null;
        this.liveBurstFirstQueuedAtMs = 0;
        this.markTripDirty(tripId);
        return;
      }
      const pendingIso = this.livePendingIso;
      if (!pendingIso) {
        this.liveBurstFirstQueuedAtMs = 0;
        return;
      }
      const localUpdatedAtIso = this.deps.getActiveTripUpdatedAtIso(tripId);
      if (localUpdatedAtIso !== null && pendingIso === localUpdatedAtIso) {
        this.livePendingIso = null;
        this.liveBurstFirstQueuedAtMs = 0;
        return;
      }
      // Second own-write echo suppression check right before executing the debounced callback
      if (this.isOwnTripBump(tripId, pendingIso)) {
        this.livePendingIso = null;
        this.liveBurstFirstQueuedAtMs = 0;
        return;
      }

      const nowMs = this.now();
      if (this.isLiveRefreshBudgetExhausted(tripId, nowMs)) {
        this.livePendingIso = null;
        this.liveBurstFirstQueuedAtMs = 0;
        this.markTripDirty(tripId);
        this.scheduleLiveBudgetCatchUpProbe(tripId, nowMs);
        return;
      }
      const elapsed =
        this.lastLiveRefreshAtMs > 0
          ? nowMs - this.lastLiveRefreshAtMs
          : LIVE_REFRESH_MIN_SPACING_MS;
      if (elapsed >= 0 && elapsed < LIVE_REFRESH_MIN_SPACING_MS) {
        this.scheduleLivePassiveRefresh(
          tripId,
          LIVE_REFRESH_MIN_SPACING_MS - elapsed,
          allowPostJoinRetry,
        );
        return;
      }

      const epochAtStart = this.resetEpoch;
      const tripDirtyGenAtStart = this.dirtyTripGen.get(tripId) ?? 0;
      this.livePendingIso = null;
      this.liveBurstFirstQueuedAtMs = 0;
      this.lastLiveRefreshAtMs = nowMs;
      this.recordLiveRefreshBudgetHit(tripId, nowMs);
      void this.deps
        .passiveRefreshActiveTrip({ includeActivity: false })
        .then((result) => {
          if (
            this.disposed ||
            this.resetEpoch !== epochAtStart ||
            !this.deps.canRunSession() ||
            this.deps.getActiveTripId() !== tripId
          ) {
            return;
          }
          const completedAtMs = this.now();
          const afterIso = this.deps.getActiveTripUpdatedAtIso(tripId);
          // R4-1: A fresh, non-aborted Firestore read started after the snapshot arrived is
          // linearizably caught up regardless of client-clock ordering; only joined/aborted runs
          // require exact equality and fall back to at most 1 capped follow-up retry.
          const caughtUp =
            didCompleteFreshRead(result) || afterIso === null || afterIso === pendingIso;
          if (!caughtUp) {
            if (
              allowPostJoinRetry &&
              this.liveTripId === tripId &&
              this.deps.isVisible() &&
              this.deps.isOnline() &&
              this.deps.canRunSession() &&
              !this.deps.isCommitDeferred() &&
              !this.isLiveRefreshBudgetExhausted(tripId, completedAtMs)
            ) {
              // R4-3: If a newer snapshot arrived while this refresh ran, leave its debounce timer
              // and fresh `allowPostJoinRetry = true` allowance intact rather than overwriting it.
              if (!this.livePendingIso) {
                this.livePendingIso = pendingIso;
                this.scheduleLivePassiveRefresh(tripId, LIVE_REFRESH_MIN_SPACING_MS, false);
              }
            } else {
              this.markTripDirty(tripId);
              this.scheduleLiveBudgetCatchUpIfExhausted(tripId, completedAtMs);
            }
            return;
          }
          // R2-5: Stamp cross-tab localStorage cooldown & fresh-sync clock only after refresh resolves cleanly.
          this.clearTripDirtyIfUnchanged(tripId, tripDirtyGenAtStart);
          this.recordTripChecked(tripId, completedAtMs, afterIso ?? pendingIso);
          this.lastFreshSyncMs = completedAtMs;
        })
        .catch(() => {
          if (this.disposed || this.resetEpoch !== epochAtStart || !this.deps.canRunSession()) {
            return;
          }
          this.markTripDirty(tripId);
          this.scheduleLiveBudgetCatchUpIfExhausted(tripId, this.now());
        });
    }, delayMs);
  }

  private handleLiveListenerError(tripId: string, err: SyncEngineError): void {
    if (this.disposed || this.liveTripId !== tripId) {
      return;
    }
    if (
      err.code === 'PERMISSION_DENIED' ||
      err.code === 'AUTH_ERROR' ||
      err.code === 'NOT_FOUND'
    ) {
      // R2-05 hard-stop: never retry permission/auth/not-found until next active refresh;
      // never blank activeWorkspace so dirty drafts stay intact.
      this.hardStoppedTripId = tripId;
      this.detachLiveListener();
      return;
    }

    // Transient error -> detach and retry with exponential backoff while eligible.
    this.detachLiveListener();
    this.liveBackoffAttempts += 1;
    const backoffMs = Math.min(
      LIVE_TRANSIENT_BACKOFF_MAX_MS,
      LIVE_TRANSIENT_BACKOFF_INITIAL_MS * Math.pow(2, this.liveBackoffAttempts - 1),
    );
    this.liveBackoffTimer = this.scheduleTimeout(() => {
      this.liveBackoffTimer = null;
      if (this.disposed) return;
      this.syncLiveListener();
    }, backoffMs);
  }

  private broadcast(message: CoordinatorBroadcastMessage): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(message);
    } catch {
      // Ignore BroadcastChannel send errors
    }
  }
}
