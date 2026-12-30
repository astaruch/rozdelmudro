import 'fake-indexeddb/auto';
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAGS_CACHE_TTL_MS,
  FeatureFlagsProvider,
  buildSiteVariantUrl,
  clearSessionFlagOverrides,
  extractFeatureFlagUrlOverrides,
  formatFlagOverridesQuery,
  getFeatureFlagsCacheKey,
  getFlagUrlOverridesKey,
  getLocalFeatureFlagsKey,
  isCachedFeatureFlagsStale,
  normalizeFeatureFlagRevision,
  normalizeRemoteFeatureFlagsConfig,
  readCachedFeatureFlags,
  readSessionFlagOverrides,
  resolveFeatureFlags,
  useFeatureFlags,
  writeCachedFeatureFlags,
  writeSessionFlagOverrides,
  type FeatureFlagsRepositoryAdapter,
  type FeatureFlagsSessionGuard,
  type RemoteFeatureFlagsConfig,
} from '../flags';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import {
  buildInviteUrl,
  clearConsumedAccountHashGuard,
  consumeAccountHashRoute,
  consumeLocationRoute,
  extractKnownBrandBasePath,
  parseHashAndSearch,
  parsePastedInviteInput,
  readPendingInviteSession,
  savePendingInviteSession,
} from '../sync/hashRouter';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { SyncProvider, useSync } from '../sync/SyncContext';
import { SyncEngineError, type TripRepository } from '../sync/types';
import { buildCleanProbeUrl } from '../pwa/appUpdateManager';
import { makeRemoteFeatureFlagsConfig } from './helpers/featureFlagFixtures';

function FlagProbe(): React.ReactElement {
  const ctx = useFeatureFlags();
  return (
    <div>
      <span data-testid="guest-mode">{String(ctx.flags.guestMode)}</span>
      <span data-testid="christmas-snow">{String(ctx.flags.christmasSnow)}</span>
      <span data-testid="allow-url">{String(ctx.allowUrlOverrides)}</span>
      <span data-testid="cold-pending">{String(ctx.isColdFlagsPending)}</span>
      <span data-testid="revision">{ctx.remoteConfig ? String(ctx.remoteConfig.revision) : 'none'}</span>
      <span data-testid="url-guest">{String(ctx.urlOverrides.guestMode ?? 'unset')}</span>
      <button
        type="button"
        data-testid="force-refresh"
        onClick={() => {
          void ctx.refreshFlags({ force: true });
        }}
      >
        refresh
      </button>
      <button
        type="button"
        data-testid="apply-saved"
        onClick={() => {
          ctx.applySavedRemoteConfig({
            revision: 5,
            updatedAtIso: '2026-12-20T10:00:00.000Z',
            allowUrlOverrides: false,
            flags: { guestMode: true, christmasSnow: false },
          });
        }}
      >
        apply
      </button>
    </div>
  );
}

describe('Feature Flags core registry, resolver & URL routing (Slice A)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearConsumedAccountHashGuard();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('enforces BASE_URL-scoped keys, compiled defaults, and strict boolean/revision normalization', () => {
    expect(DEFAULT_FEATURE_FLAGS.guestMode).toBe(true);
    expect(DEFAULT_FEATURE_FLAGS.christmasSnow).toBe(false);
    expect(getFeatureFlagsCacheKey('/rozdelmudro/')).toBe('rm_feature_flags_cache_v1:/rozdelmudro/');
    expect(getFlagUrlOverridesKey('/rozdelmudro')).toBe('rm_flag_url_overrides_v1:/rozdelmudro/');
    expect(getLocalFeatureFlagsKey('/')).toBe('rm_local_feature_flags_v1:/');

    expect(normalizeFeatureFlagRevision(3)).toBe(3);
    expect(normalizeFeatureFlagRevision(-1)).toBe(0);
    expect(normalizeFeatureFlagRevision(1.5)).toBe(0);
    expect(normalizeFeatureFlagRevision('3')).toBe(0);

    expect(
      normalizeRemoteFeatureFlagsConfig({
        revision: 4,
        updatedAtIso: '2026-12-20T10:00:00.000Z',
        allowUrlOverrides: 'true',
        flags: { guestMode: 'true', christmasSnow: '1' },
      }),
    ).toEqual({
      revision: 4,
      updatedAtIso: '2026-12-20T10:00:00.000Z',
      allowUrlOverrides: false,
      flags: { guestMode: false, christmasSnow: false },
    });

    // Existing legacy Firestore doc omitting christmasSnow normalizes cleanly to christmasSnow: false
    expect(
      normalizeRemoteFeatureFlagsConfig({
        revision: 2,
        flags: { guestMode: true },
      }),
    ).toEqual({
      revision: 2,
      updatedAtIso: null,
      allowUrlOverrides: true,
      flags: { guestMode: true, christmasSnow: false },
    });

    expect(
      normalizeRemoteFeatureFlagsConfig({
        revision: 3,
        flags: { guestMode: true, christmasSnow: true },
      }),
    ).toEqual({
      revision: 3,
      updatedAtIso: null,
      allowUrlOverrides: true,
      flags: { guestMode: true, christmasSnow: true },
    });
  });

  it('extracts flag_* overrides from hash and search (hash wins), ignores invalid values, and flags unknown flag_* for stripping', () => {
    expect(extractFeatureFlagUrlOverrides('#/?flag_guest=ON&flag_snow=on', '?flag_guest=off&flag_snow=off')).toEqual({
      overrides: { guestMode: true, christmasSnow: true },
      hadFlagParamsInUrl: true,
    });
    expect(extractFeatureFlagUrlOverrides('#/?flag_guest=0&flag_snow=0', '?flag_guest=1')).toEqual({
      overrides: { guestMode: false, christmasSnow: false },
      hadFlagParamsInUrl: true,
    });
    expect(extractFeatureFlagUrlOverrides('#/?flag_guest=maybe&flag_unknown=1')).toEqual({
      overrides: {},
      hadFlagParamsInUrl: true,
    });
    expect(formatFlagOverridesQuery({})).toBe('');
    expect(formatFlagOverridesQuery({ christmasSnow: true, guestMode: false })).toBe(
      'flag_guest=off&flag_snow=on',
    );
    expect(
      buildSiteVariantUrl({}, { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' }),
    ).toBe('https://astaruch.github.io/rozdelmudro/#/');
    expect(
      buildSiteVariantUrl(
        { christmasSnow: true, guestMode: true },
        { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' },
      ),
    ).toBe('https://astaruch.github.io/rozdelmudro/#/?flag_guest=on&flag_snow=on');
  });

  it('resolves URL overrides strictly when allowUrlOverrides is true and fails closed in isNoSession', () => {
    const remoteOffAllow: RemoteFeatureFlagsConfig = {
      revision: 1,
      updatedAtIso: null,
      allowUrlOverrides: true,
      flags: { guestMode: false, christmasSnow: false },
    };
    expect(
      resolveFeatureFlags({
        remoteConfig: remoteOffAllow,
        urlOverrides: { guestMode: true, christmasSnow: true },
      }).flags,
    ).toEqual({ guestMode: true, christmasSnow: true });

    const remoteDisallow: RemoteFeatureFlagsConfig = {
      revision: 2,
      updatedAtIso: null,
      allowUrlOverrides: false,
      flags: { guestMode: false, christmasSnow: false },
    };
    expect(
      resolveFeatureFlags({
        remoteConfig: remoteDisallow,
        urlOverrides: { guestMode: true, christmasSnow: true },
      }).flags,
    ).toEqual({ guestMode: false, christmasSnow: false });

    // Fail closed when remoteConfig is null and isNoSession fallback is false (ignores URL override)
    expect(
      resolveFeatureFlags({
        remoteConfig: null,
        urlOverrides: { guestMode: false, christmasSnow: true },
        allowUrlOverridesFallback: false,
      }),
    ).toMatchObject({
      allowUrlOverrides: false,
      flags: { guestMode: true, christmasSnow: false },
      appliedOverrides: {},
    });
  });

  it('enforces monotonic revision guard and TTL expiry on localStorage cache', () => {
    const rev3: RemoteFeatureFlagsConfig = {
      revision: 3,
      updatedAtIso: null,
      allowUrlOverrides: true,
      flags: { guestMode: true, christmasSnow: false },
    };
    const rev2: RemoteFeatureFlagsConfig = {
      revision: 2,
      updatedAtIso: null,
      allowUrlOverrides: false,
      flags: { guestMode: false, christmasSnow: true },
    };

    writeCachedFeatureFlags(rev3, 1_000_000, window.localStorage, '/');
    writeCachedFeatureFlags(rev2, 1_005_000, window.localStorage, '/');
    const cached = readCachedFeatureFlags(window.localStorage, '/');
    expect(cached?.config.revision).toBe(3);
    expect(cached?.config.flags.guestMode).toBe(true);

    expect(isCachedFeatureFlagsStale(cached, 1_000_000 + FEATURE_FLAGS_CACHE_TTL_MS - 1)).toBe(false);
    expect(isCachedFeatureFlagsStale(cached, 1_000_000 + FEATURE_FLAGS_CACHE_TTL_MS)).toBe(true);
    expect(isCachedFeatureFlagsStale(cached, 999_000)).toBe(true);
  });

  it('parses, persists first, and strips flag_* params in consumeLocationRoute (StrictMode-idempotent) while preserving lang', () => {
    window.history.replaceState(null, '', '/?lang=sk&flag_unknown=1#/?flag_guest=on');
    const route1 = consumeLocationRoute(window);
    expect(route1).toEqual({ kind: 'home' });
    expect(window.location.search).toBe('?lang=sk');
    expect(window.location.hash).toBe('');
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({ guestMode: true });

    // Second call (StrictMode double-run) preserves persisted sessionStorage override cleanly
    const route2 = consumeLocationRoute(window);
    expect(route2).toEqual({ kind: 'home' });
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({ guestMode: true });

    // Invite link with ?k= + flag_guest=off + flag_snow=on + lang=cs
    window.history.replaceState(
      null,
      '',
      '/#/t/tatry-2026?k=secretToken99&flag_guest=off&flag_snow=on&lang=cs',
    );
    const inviteRoute = consumeLocationRoute(window);
    expect(inviteRoute).toEqual({
      kind: 'invite',
      tripId: 'tatry-2026',
      inviteSecret: 'secretToken99',
    });
    expect(window.location.hash).toBe('#/t/tatry-2026?lang=cs');
    expect(readPendingInviteSession('tatry-2026', window.sessionStorage)).toEqual({
      tripId: 'tatry-2026',
      inviteSecret: 'secretToken99',
    });
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({
      guestMode: false,
      christmasSnow: true,
    });
  });

  it('tolerates and strips flag_* query params on #/account in consumeAccountHashRoute', () => {
    window.history.replaceState(null, '', '/?lang=sk&flag_guest=off#/account?flag_guest=on');
    expect(consumeAccountHashRoute(window)).toBe(true);
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?lang=sk');
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({ guestMode: true });
  });

  it('preserves multi-flag overrides across buildInviteUrl, parsePastedInviteInput, extractKnownBrandBasePath, and strips flag_* in buildCleanProbeUrl', () => {
    const builtMulti = buildInviteUrl(
      'trip_1',
      'sec_123456',
      { origin: 'https://astaruch.github.io', pathname: '/financesplit/' },
      {
        expenseId: 'exp_42',
        flagOverrides: { christmasSnow: true, guestMode: false },
      },
    );
    expect(builtMulti).toBe(
      'https://astaruch.github.io/financesplit/#/t/trip_1/e/exp_42?k=sec_123456&flag_guest=off&flag_snow=on',
    );

    const builtPlain = buildInviteUrl(
      'trip_1',
      'sec_123456',
      { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' },
      { flagOverrides: {} },
    );
    expect(builtPlain).toBe('https://astaruch.github.io/rozdelmudro/#/t/trip_1?k=sec_123456');

    expect(parsePastedInviteInput(`Ahoj, pridaj sa sem: ${builtMulti}.`)).toEqual({
      tripId: 'trip_1',
      inviteSecret: 'sec_123456',
      pendingExpenseId: 'exp_42',
      flagOverrides: { guestMode: false, christmasSnow: true },
    });
    expect(parsePastedInviteInput(`Plain: ${builtPlain}`)).toEqual({
      tripId: 'trip_1',
      inviteSecret: 'sec_123456',
    });
    expect(
      extractKnownBrandBasePath(
        `Check https://example.com/photos and ${builtMulti}`,
      ),
    ).toBe('/financesplit/');
    expect(extractKnownBrandBasePath(builtPlain)).toBe('/rozdelmudro/');
    expect(extractKnownBrandBasePath('#/t/trip_1?k=sec_123456')).toBeNull();
    // Multi-URL paste binds strictly to the first valid invite URL (never borrows a later invite's base path)
    expect(
      extractKnownBrandBasePath(
        `https://example.com/other/#/t/first?k=sec_111111 and ${builtMulti}`,
      ),
    ).toBeNull();

    savePendingInviteSession('trip_1', 'sec_123456', window.sessionStorage);
    expect(readPendingInviteSession('trip_1', window.sessionStorage)).toEqual({
      tripId: 'trip_1',
      inviteSecret: 'sec_123456',
    });

    // Legacy v1.3.0 sessionStorage payload with extra guestOverride field still parses cleanly
    window.sessionStorage.setItem(
      'rm_pending_invite_v1',
      JSON.stringify({ tripId: 'trip_1', inviteSecret: 'sec_123456', guestOverride: true }),
    );
    expect(readPendingInviteSession('trip_1', window.sessionStorage)).toEqual({
      tripId: 'trip_1',
      inviteSecret: 'sec_123456',
    });

    const parsedAccount = parseHashAndSearch('#/account?flag_guest=on&lang=en', '');
    expect(parsedAccount.hadFlagParamsInUrl).toBe(true);
    expect(parsedAccount.sanitizedHash).toBe('#/account?lang=en');

    expect(
      buildCleanProbeUrl({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '?k=secret123&flag_guest=on&FLAG_EXTRA=1&lang=sk',
      }),
    ).toBe('https://astaruch.github.io/rozdelmudro/?lang=sk');
  });

  it('holds cold boot up to coldHoldMs and resolves immediately once remote config arrives', async () => {
    vi.useFakeTimers();
    let resolveFetch!: (val: { config: RemoteFeatureFlagsConfig; fromCache: boolean } | null) => void;
    let emitUid!: (uid: string | null) => void;

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getFeatureFlags: vi.fn(
        () =>
          new Promise<{ config: RemoteFeatureFlagsConfig; fromCache: boolean } | null>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
      subscribeAuthUid: vi.fn((cb) => {
        emitUid = cb;
        return () => undefined;
      }),
    };

    render(
      <FeatureFlagsProvider repository={repo} coldHoldMs={1800}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByTestId('cold-pending').textContent).toBe('true');

    act(() => {
      emitUid('uid-1');
    });

    // Fail-open after 1800ms if fetch is still pending
    act(() => {
      vi.advanceTimersByTime(1800);
    });
    expect(screen.getByTestId('cold-pending').textContent).toBe('false');

    // Late authoritative response updates state and cache
    await act(async () => {
      resolveFetch({
        fromCache: false,
        config: {
          revision: 2,
          updatedAtIso: '2026-12-20T10:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      });
    });

    expect(screen.getByTestId('guest-mode').textContent).toBe('true');
    expect(screen.getByTestId('revision').textContent).toBe('2');
    expect(readCachedFeatureFlags(window.localStorage)?.config.revision).toBe(2);
  });

  it('ignores fromCache snapshots, aborts mid-flight wipe/epoch changes, and only re-subscribes on authSubEpoch', async () => {
    let guardState: FeatureFlagsSessionGuard = {
      isNoSessionNow: () => false,
      wipeSeq: 0,
      authEpoch: 0,
      authSubEpoch: 0,
    };
    const subscribeSpy = vi.fn((cb: (uid: string | null) => void) => {
      cb('uid-1');
      return () => undefined;
    });

    let resolveSecondFetch!: (val: { config: RemoteFeatureFlagsConfig; fromCache: boolean } | null) => void;
    const getFeatureFlagsSpy = vi
      .fn<() => Promise<{ config: RemoteFeatureFlagsConfig; fromCache: boolean } | null>>()
      .mockResolvedValueOnce({
        fromCache: true,
        config: {
          revision: 9,
          updatedAtIso: null,
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondFetch = resolve;
          }),
      );

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getFeatureFlags: getFeatureFlagsSpy,
      subscribeAuthUid: subscribeSpy,
    };

    const { rerender } = render(
      <FeatureFlagsProvider
        repository={repo}
        getSessionGuard={() => guardState}
        authSubEpoch={0}
        isNoSession={false}
      >
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('cold-pending').textContent).toBe('false');
    });
    // fromCache: true must NOT write localStorage or overwrite state
    expect(screen.getByTestId('revision').textContent).toBe('none');
    expect(readCachedFeatureFlags(window.localStorage)).toBeNull();
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    // Trigger manual refresh, then simulate mid-flight wipeSeq bump before response arrives
    act(() => {
      screen.getByTestId('force-refresh').click();
    });
    guardState = { ...guardState, wipeSeq: 1 };
    await act(async () => {
      resolveSecondFetch({
        fromCache: false,
        config: {
          revision: 3,
          updatedAtIso: null,
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      });
    });

    // Mid-flight wipeSeq bump aborts state & cache write completely
    expect(screen.getByTestId('revision').textContent).toBe('none');
    expect(readCachedFeatureFlags(window.localStorage)).toBeNull();

    // Toggling isNoSession alone MUST NOT re-subscribe subscribeAuthUid
    rerender(
      <FeatureFlagsProvider
        repository={repo}
        getSessionGuard={() => guardState}
        authSubEpoch={0}
        isNoSession={true}
      >
        <FlagProbe />
      </FeatureFlagsProvider>,
    );
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    // Changing authSubEpoch re-subscribes subscribeAuthUid
    guardState = { ...guardState, authSubEpoch: 1 };
    await act(async () => {
      rerender(
        <FeatureFlagsProvider
          repository={repo}
          getSessionGuard={() => guardState}
          authSubEpoch={1}
          isNoSession={false}
        >
          <FlagProbe />
        </FeatureFlagsProvider>,
      );
    });
    expect(subscribeSpy).toHaveBeenCalledTimes(2);
  });

  it('fails closed in isNoSession without confirmed snapshot, preserves confirmed snapshot during D6-A preserveActiveInvite, and syncs live session override changes', async () => {
    writeSessionFlagOverrides({ guestMode: false }, window.sessionStorage);

    const { rerender } = render(
      <FeatureFlagsProvider
        isNoSession={true}
        hasActivePendingInvite={false}
        getSessionGuard={() => ({
          isNoSessionNow: () => true,
          wipeSeq: 1,
          authEpoch: 1,
          authSubEpoch: 0,
        })}
      >
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByTestId('allow-url').textContent).toBe('false');
    expect(screen.getByTestId('guest-mode').textContent).toBe('true');

    // Now test confirmed snapshot preserved across D6-A preserveActiveInvite (zero localStorage writes)
    act(() => {
      clearSessionFlagOverrides(window.sessionStorage);
    });
    const confirmed: RemoteFeatureFlagsConfig = {
      revision: 4,
      updatedAtIso: null,
      allowUrlOverrides: true,
      flags: { guestMode: false, christmasSnow: false },
    };

    rerender(
      <FeatureFlagsProvider
        initialRemoteConfig={confirmed}
        isNoSession={false}
        hasActivePendingInvite={true}
        getSessionGuard={() => ({
          isNoSessionNow: () => false,
          wipeSeq: 1,
          authEpoch: 1,
          authSubEpoch: 0,
        })}
      >
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    // Apply saved config updates state & cache cleanly when active
    act(() => {
      screen.getByTestId('apply-saved').click();
    });
    expect(screen.getByTestId('revision').textContent).toBe('5');
    expect(screen.getByTestId('allow-url').textContent).toBe('false');

    // Live session override write notifies mounted provider synchronously
    act(() => {
      writeSessionFlagOverrides({ guestMode: false }, window.sessionStorage);
    });
    expect(screen.getByTestId('url-guest').textContent).toBe('false');
  });

  it('performs a single guarded online recovery when offline boot had empty cache', async () => {
    const getFeatureFlagsSpy = vi
      .fn<() => Promise<{ config: RemoteFeatureFlagsConfig; fromCache: boolean } | null>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        fromCache: false,
        config: {
          revision: 1,
          updatedAtIso: null,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        },
      });

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => 'uid-offline',
      getFeatureFlags: getFeatureFlagsSpy,
      subscribeAuthUid: (cb) => {
        cb('uid-offline');
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider repository={repo}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    await waitFor(() => {
      expect(getFeatureFlagsSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('guest-mode').textContent).toBe('true');

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(getFeatureFlagsSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
    });

    // Subsequent online event is a no-op once remote config is confirmed
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(getFeatureFlagsSpy).toHaveBeenCalledTimes(2);
  });

  it('retries once when authEpoch advances mid-fetch during email login instead of dropping remote flags (P1-1)', async () => {
    let authEpoch = 0;
    let firstResolve:
      | ((val: { config: RemoteFeatureFlagsConfig; fromCache: boolean } | null) => void)
      | null = null;
    const getFeatureFlagsSpy = vi
      .fn<() => Promise<{ config: RemoteFeatureFlagsConfig; fromCache: boolean } | null>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            firstResolve = resolve;
          }),
      )
      .mockResolvedValueOnce({
        fromCache: false,
        config: {
          revision: 4,
          updatedAtIso: '2026-12-20T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      });

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => 'uid-login',
      getFeatureFlags: getFeatureFlagsSpy,
      subscribeAuthUid: (cb) => {
        cb('uid-login');
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider
        repository={repo}
        getSessionGuard={() => ({
          isNoSessionNow: () => false,
          wipeSeq: 0,
          authEpoch,
          authSubEpoch: 0,
        })}
      >
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    await waitFor(() => {
      expect(getFeatureFlagsSpy).toHaveBeenCalledTimes(1);
    });

    // Simulate SyncContext advancing authEpoch right as signInEmailAccount resolves
    await act(async () => {
      authEpoch = 1;
      firstResolve?.({
        fromCache: false,
        config: {
          revision: 4,
          updatedAtIso: '2026-12-20T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      });
    });

    await waitFor(() => {
      expect(getFeatureFlagsSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
      expect(screen.getByTestId('revision').textContent).toBe('4');
    });
  });

  it('accepts an authoritative server revision reset (7 -> 0) and rejects out-of-order stale fetches (P2-1)', async () => {
    const rev7: RemoteFeatureFlagsConfig = {
      revision: 7,
      updatedAtIso: '2026-12-20T10:00:00.000Z',
      allowUrlOverrides: true,
      flags: { guestMode: true, christmasSnow: false },
    };
    writeCachedFeatureFlags(rev7, Date.now(), window.localStorage, '/');

    const getFeatureFlagsSpy = vi
      .fn<() => Promise<{ config: RemoteFeatureFlagsConfig; fromCache: boolean } | null>>()
      .mockResolvedValue({
        fromCache: false,
        config: {
          revision: 0,
          updatedAtIso: null,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        },
      });

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => 'uid-reset',
      getFeatureFlags: getFeatureFlagsSpy,
      subscribeAuthUid: (cb) => {
        cb('uid-reset');
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider repository={repo}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    expect(screen.getByTestId('revision').textContent).toBe('7');
    expect(screen.getByTestId('guest-mode').textContent).toBe('true');

    // Force refresh (e.g. Admin Console "Reload latest" after server doc deletion) adopts revision 0
    await act(async () => {
      screen.getByTestId('force-refresh').click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('revision').textContent).toBe('0');
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
    });
    expect(readCachedFeatureFlags(window.localStorage, '/')?.config.revision).toBe(0);
    expect(readCachedFeatureFlags(window.localStorage, '/')?.config.flags.guestMode).toBe(false);
  });

  it('preserves the 1800ms cold hold across initial onAuthStateChanged(null) on fresh boot until anonymous UID resolves (P2-2)', async () => {
    let emitUid: ((uid: string | null) => void) | null = null;
    let resolveFlags:
      | ((val: { config: RemoteFeatureFlagsConfig; fromCache: boolean } | null) => void)
      | null = null;

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => '',
      getFeatureFlags: () =>
        new Promise((resolve) => {
          resolveFlags = resolve;
        }),
      subscribeAuthUid: (cb) => {
        emitUid = cb;
        cb(null); // Real Firebase Auth initial emission before signInAnonymously() completes
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider repository={repo} coldHoldMs={1_800}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    // Cold hold MUST stay active after initial null emission when not in isNoSession
    expect(screen.getByTestId('cold-pending').textContent).toBe('true');

    await act(async () => {
      emitUid?.('uid-fresh-anon');
    });
    expect(screen.getByTestId('cold-pending').textContent).toBe('true');

    await act(async () => {
      resolveFlags?.({
        fromCache: false,
        config: {
          revision: 1,
          updatedAtIso: '2026-12-20T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('cold-pending').textContent).toBe('false');
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
    });
  });

  it('refreshes flags on visibilitychange strictly after cache TTL expires so long-lived PWAs pick up snow OFF', async () => {
    let nowMs = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    let fetchCount = 0;
    const getFeatureFlags = vi.fn(async () => {
      fetchCount += 1;
      return {
        fromCache: false,
        config: {
          revision: fetchCount,
          updatedAtIso: '2026-12-24T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: fetchCount === 1 },
        },
      };
    });

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => 'uid_vis_1',
      getFeatureFlags,
      subscribeAuthUid: (cb) => {
        cb('uid_vis_1');
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider repository={repo} cacheTtlMs={FEATURE_FLAGS_CACHE_TTL_MS}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(1);

    // Resuming within 60-minute TTL MUST NOT re-fetch from server
    nowMs += FEATURE_FLAGS_CACHE_TTL_MS - 1_000;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('christmas-snow').textContent).toBe('true');

    // Resuming after 60-minute TTL expires refreshes and picks up christmasSnow = false
    nowMs += 2_000;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(getFeatureFlags).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('christmas-snow').textContent).toBe('false');
      expect(screen.getByTestId('revision').textContent).toBe('2');
    });
  });

  it('rejects partial pre-upgrade cache entries missing newly registered flags (1.2.1 -> 1.3.0 upgrade safety)', () => {
    window.localStorage.setItem(
      getFeatureFlagsCacheKey('/'),
      JSON.stringify({
        config: {
          revision: 5,
          updatedAtIso: '2026-12-24T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true },
        },
        fetchedAtMs: Date.now(),
      }),
    );
    expect(readCachedFeatureFlags(window.localStorage, '/')).toBeNull();
  });

  it('skips visibilitychange refresh when offline, throttles failed retries for 60s, and reuses fresh sibling-tab localStorage cache', async () => {
    let nowMs = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

    let shouldFail = true;
    const getFeatureFlags = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('permission-denied');
      }
      return {
        fromCache: false,
        config: {
          revision: 2,
          updatedAtIso: '2026-12-24T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        },
      };
    });

    const repo: FeatureFlagsRepositoryAdapter = {
      mode: 'firebase',
      getCurrentUid: () => 'uid_vis_guard',
      getFeatureFlags,
      subscribeAuthUid: (cb) => {
        cb('uid_vis_guard');
        return () => undefined;
      },
    };

    render(
      <FeatureFlagsProvider repository={repo} cacheTtlMs={FEATURE_FLAGS_CACHE_TTL_MS}>
        <FlagProbe />
      </FeatureFlagsProvider>,
    );

    // Boot attempt fails (1 repo call)
    await waitFor(() => {
      expect(getFeatureFlags).toHaveBeenCalledTimes(1);
    });

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    // Offline tab return MUST NOT hit Firestore
    onLineSpy.mockReturnValue(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(1);

    // Online failed visibilitychange triggers 1 call, then 60s failure cooldown suppresses rapid tab switches
    onLineSpy.mockReturnValue(true);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      expect(getFeatureFlags).toHaveBeenCalledTimes(2);
    });

    nowMs += 15_000;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(2);

    // After 60s cooldown, if a sibling tab wrote a fresh cache entry, adopt it with ZERO extra Firestore reads
    nowMs += 50_000;
    shouldFail = false;
    writeCachedFeatureFlags(
      {
        revision: 9,
        updatedAtIso: '2026-12-24T13:00:00.000Z',
        allowUrlOverrides: true,
        flags: { guestMode: true, christmasSnow: true },
      },
      nowMs,
      window.localStorage,
      '/',
    );
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('revision').textContent).toBe('9');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(2);
  });

  it('propagates multi-flag overrides through pasted invites, preserves them across D6-A account switch, clears on plain wipe, and respects flag_guest=off on paste', async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();

    const repo = createLocalRepository({ uidOverride: 'uid_paste_test' });
    const created = await repo.createTrip({
      name: 'Alpy 2026',
      baseCurrency: 'EUR',
      creatorNickname: 'Michal',
      initialMemberNames: ['Zuzka'],
    });
    const inviteUrl = buildInviteUrl(
      created.trip.id,
      created.inviteSecret,
      { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' },
      { flagOverrides: { guestMode: false, christmasSnow: true } },
    );
    const previewSpy = vi.spyOn(repo, 'previewInvite');

    let latestSync: ReturnType<typeof useSync> | null = null;
    function SyncAndFlagsHarness(): React.ReactElement {
      const sync = useSync();
      latestSync = sync;
      return (
        <FeatureFlagsProvider
          repository={sync.repository}
          getSessionGuard={sync.getSessionGuard}
          authSubEpoch={sync.authSubEpoch}
          isNoSession={sync.isNoSession}
          hasActivePendingInvite={Boolean(sync.pendingInvite)}
        >
          <FlagProbe />
          <span data-testid="pending-trip">{sync.pendingInvite?.tripId ?? 'none'}</span>
        </FeatureFlagsProvider>
      );
    }

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={repo}>
          <SyncAndFlagsHarness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(latestSync?.bootPhase).toBe('ready');
    });

    // Enter Guest Home first, then paste a link with flag_guest=off&flag_snow=on (B3 check!)
    await act(async () => {
      latestSync!.enterGuestHome();
      const ok = await latestSync!.openInviteFromLink(inviteUrl, {
        guestModeEnabled: true,
        allowUrlOverrides: true,
      });
      expect(ok).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('pending-trip').textContent).toBe(created.trip.id);
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });

    // URL bar has zero ?k= or flag_* params, and previewInvite was NOT passed allowAnonymousCreationAfterRevocation
    expect(window.location.hash).toBe(`#/t/${created.trip.id}`);
    expect(window.location.search).toBe('');
    expect(previewSpy).toHaveBeenCalledWith(created.trip.id, created.inviteSecret);
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({
      guestMode: false,
      christmasSnow: true,
    });

    // D6-A account switch preserving active invite MUST preserve all overrides across storage & memory
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut({ preserveActiveInvite: true });
    });

    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({
      guestMode: false,
      christmasSnow: true,
    });
    expect(screen.getByTestId('guest-mode').textContent).toBe('false');
    expect(screen.getByTestId('christmas-snow').textContent).toBe('true');

    // Plain wipe clears all overrides from both sessionStorage and React memory
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut();
    });

    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({});
    await waitFor(() => {
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('false');
    });

    unmount();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('reconciles React memory overrides to empty on D6-A switch when preserved invite has no overrides and lets newer URL override beat stale session', async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();

    // Seed a legacy pending invite + initial override, then navigate with a newer conflicting override
    savePendingInviteSession('trip_override_check', 'secret_abc123', window.sessionStorage);
    writeSessionFlagOverrides({ guestMode: true }, window.sessionStorage);
    window.history.replaceState(null, '', '/#/t/trip_override_check?flag_guest=off');
    consumeLocationRoute(window);
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({ guestMode: false });

    const repo = createLocalRepository({ uidOverride: 'uid_d6a_empty_check' });
    const created = await repo.createTrip({
      name: 'Tatry 2026',
      baseCurrency: 'EUR',
      creatorNickname: 'Michal',
      initialMemberNames: ['Jana'],
    });
    clearSessionFlagOverrides(window.sessionStorage);

    let latestSync: ReturnType<typeof useSync> | null = null;
    function SyncAndFlagsHarness(): React.ReactElement {
      const sync = useSync();
      latestSync = sync;
      return (
        <FeatureFlagsProvider
          repository={sync.repository}
          getSessionGuard={sync.getSessionGuard}
          authSubEpoch={sync.authSubEpoch}
          isNoSession={sync.isNoSession}
          hasActivePendingInvite={Boolean(sync.pendingInvite)}
        >
          <FlagProbe />
        </FeatureFlagsProvider>
      );
    }

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={repo}>
          <SyncAndFlagsHarness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(latestSync?.bootPhase).toBe('ready');
    });

    const plainInvite = buildInviteUrl(created.trip.id, created.inviteSecret, {
      origin: 'https://astaruch.github.io',
      pathname: '/rozdelmudro/',
    });
    await act(async () => {
      await latestSync!.openInviteFromLink(plainInvite, {
        guestModeEnabled: true,
        allowUrlOverrides: true,
      });
    });

    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut({ preserveActiveInvite: true });
    });
    expect(readSessionFlagOverrides(window.sessionStorage)).toEqual({});
    expect(screen.getByTestId('christmas-snow').textContent).toBe('false');

    unmount();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('re-adopts sessionStorage flag_* overrides after Firebase-mode plain wipe (paste + hashchange) and auth revocation without reload', async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();

    const baseLocal = createLocalRepository({ uidOverride: 'uid_fb_wipe_test' });
    const created = await baseLocal.createTrip({
      name: 'Wipe Re-Adopt Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Michal',
      initialMemberNames: ['Eva'],
    });
    const previewSpy = vi.fn(async (tripId: string, secret: string) =>
      baseLocal.previewInvite(tripId, secret),
    );
    let failAccountOnce = false;
    const firebaseLikeRepo: TripRepository = {
      ...baseLocal,
      mode: 'firebase',
      getAccountStatus: vi.fn(async () => {
        if (failAccountOnce) {
          failAccountOnce = false;
          throw new SyncEngineError('AUTH_ERROR', 'Session revoked');
        }
        return baseLocal.getAccountStatus();
      }),
      getFeatureFlags: vi.fn(async () => ({
        fromCache: false,
        config: makeRemoteFeatureFlagsConfig({
          revision: 2,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        }),
      })),
      previewInvite: previewSpy,
      wipeAndSignOut: vi.fn(async () => {
        await wipeAllLocalData();
        return { fullyCleared: true, remainingDbNames: [] };
      }),
    };

    let latestSync: ReturnType<typeof useSync> | null = null;
    function FirebaseSyncHarness(): React.ReactElement {
      const sync = useSync();
      latestSync = sync;
      return (
        <FeatureFlagsProvider
          repository={sync.repository}
          getSessionGuard={sync.getSessionGuard}
          authSubEpoch={sync.authSubEpoch}
          isNoSession={sync.isNoSession}
          hasActivePendingInvite={Boolean(sync.pendingInvite)}
        >
          <FlagProbe />
          <span data-testid="fb-no-session">{String(sync.isNoSession)}</span>
        </FeatureFlagsProvider>
      );
    }

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={firebaseLikeRepo}>
          <FirebaseSyncHarness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(latestSync?.bootPhase).toBe('ready');
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
    });

    // 1. Plain wipe enters Firebase isNoSession === true
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut();
    });
    await waitFor(() => {
      expect(screen.getByTestId('fb-no-session').textContent).toBe('true');
    });

    // 2. Paste flagged invite (&flag_guest=on&flag_snow=on) after wipe -> React state MUST reflect both overrides immediately
    const flaggedOnUrl = buildInviteUrl(
      created.trip.id,
      created.inviteSecret,
      { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' },
      { flagOverrides: { guestMode: true, christmasSnow: true } },
    );
    await act(async () => {
      await latestSync!.openInviteFromLink(flaggedOnUrl, {
        guestModeEnabled: false,
        allowUrlOverrides: undefined,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('fb-no-session').textContent).toBe('false');
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });

    // 3. Plain wipe again -> hashchange navigation with &flag_guest=on&flag_snow=on -> React state MUST reflect both overrides immediately
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut();
    });
    await waitFor(() => {
      expect(screen.getByTestId('fb-no-session').textContent).toBe('true');
    });
    await act(async () => {
      window.history.replaceState(
        null,
        '',
        `/#/t/${created.trip.id}?k=${created.inviteSecret}&flag_guest=on&flag_snow=on`,
      );
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('fb-no-session').textContent).toBe('false');
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });

    // 4. Plain wipe -> enterGuestHome -> paste &flag_guest=off with allowUrlOverrides: undefined (remoteConfig === null) -> MUST NOT reuse guest home
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut();
    });
    await waitFor(() => {
      expect(screen.getByTestId('fb-no-session').textContent).toBe('true');
    });
    previewSpy.mockClear();
    const flaggedOffUrl = buildInviteUrl(
      created.trip.id,
      created.inviteSecret,
      { origin: 'https://astaruch.github.io', pathname: '/rozdelmudro/' },
      { flagOverrides: { guestMode: false, christmasSnow: true } },
    );
    await act(async () => {
      latestSync!.enterGuestHome();
      await latestSync!.openInviteFromLink(flaggedOffUrl, {
        guestModeEnabled: true,
        allowUrlOverrides: undefined,
      });
    });
    expect(previewSpy).toHaveBeenCalledWith(created.trip.id, created.inviteSecret);
    await waitFor(() => {
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });

    unmount();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });

  it('re-adopts sessionStorage overrides written by a child useEffect on cold #/account?flag_snow=on boot', async () => {
    window.history.replaceState(null, '', '/#/account?flag_snow=on');
    const repo: FeatureFlagsRepositoryAdapter = {
      getFeatureFlags: vi.fn(async () => ({
        fromCache: false,
        config: makeRemoteFeatureFlagsConfig({
          revision: 1,
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: false },
        }),
      })),
    };

    function ChildAccountConsumer(): React.ReactElement {
      React.useEffect(() => {
        consumeAccountHashRoute(window);
      }, []);
      return <FlagProbe />;
    }

    render(
      <FeatureFlagsProvider repository={repo}>
        <ChildAccountConsumer />
      </FeatureFlagsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('christmas-snow').textContent).toBe('true');
    });
    expect(window.location.hash).toBe('');
  });

  it('preserves zero-PII remoteConfig across mode=logout (mid-wipe auth null + clearLastTeardown) while clearing on mode=device-reset', async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();

    const baseLocal = createLocalRepository({ uidOverride: 'uid_logout_flags_test' });
    let authListener: ((uid: string | null) => void) | null = null;
    const firebaseLikeRepo: TripRepository = {
      ...baseLocal,
      mode: 'firebase',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_logout_flags_test',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Partner A',
        email: 'user@example.com',
      })),
      getFeatureFlags: vi.fn(async () => ({
        fromCache: false,
        config: makeRemoteFeatureFlagsConfig({
          revision: 5,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        }),
      })),
      subscribeAuthUid: vi.fn((cb: (uid: string | null) => void) => {
        authListener = cb;
        cb('uid_logout_flags_test');
        return () => {
          authListener = null;
        };
      }),
      wipeAndSignOut: vi.fn(async (options) => {
        // Simulate FirebaseRepository calling detachActiveAuthUidListener() mid-wipe
        authListener?.(null);
        await wipeAllLocalData(options);
        return { fullyCleared: true, remainingDbNames: [] };
      }),
    };

    let latestSync: ReturnType<typeof useSync> | null = null;
    function LogoutFlagsHarness(): React.ReactElement {
      const sync = useSync();
      latestSync = sync;
      return (
        <FeatureFlagsProvider
          repository={sync.repository}
          getSessionGuard={sync.getSessionGuard}
          authSubEpoch={sync.authSubEpoch}
          isNoSession={sync.isNoSession}
          hasActivePendingInvite={Boolean(sync.pendingInvite)}
          preserveRemoteConfigOnNoSession={sync.preserveRemoteConfigOnNoSession}
        >
          <FlagProbe />
        </FeatureFlagsProvider>
      );
    }

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <SyncProvider repository={firebaseLikeRepo}>
          <LogoutFlagsHarness />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(latestSync?.bootPhase).toBe('ready');
      expect(screen.getByTestId('guest-mode').textContent).toBe('false');
    });

    // 1. Explicit logout MUST preserve remoteConfig (Account-Only guestMode=false stays false)
    //    even though subscribeAuthUid(null) fires mid-wipe and isWiping toggles before lastTeardown.
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut({ mode: 'logout' });
    });
    expect(screen.getByTestId('guest-mode').textContent).toBe('false');

    // 2. Dismissing the W1 "You're logged out." banner via clearLastTeardown() MUST NOT drop remoteConfig.
    act(() => {
      latestSync!.clearLastTeardown();
    });
    expect(screen.getByTestId('guest-mode').textContent).toBe('false');

    // 3. Explicit device-reset MUST clear remoteConfig back to defaults (guestMode=true).
    await act(async () => {
      await latestSync!.wipeDeviceAndSignOut({ mode: 'device-reset' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('guest-mode').textContent).toBe('true');
    });

    unmount();
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
  });
});
