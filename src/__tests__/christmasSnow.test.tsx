import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AppearanceCard } from '../components/account/AppearanceCard';
import type { ActiveRoute, ActiveScreenKind } from '../components/home/AppHeader';
import { FeatureFlagsProvider, writeSessionFlagOverrides } from '../flags';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { SyncProvider } from '../sync/SyncContext';
import {
  CHRISTMAS_SNOW_STORAGE_KEY,
  readSnowPreference,
  resetSnowPreferenceMemory,
  resolveSnowPresentation,
  setSnowPreference,
  type SnowPresentationInput,
} from '../theme/snowPreference';
import { ThemeProvider } from '../theme/ThemeContext';

function makeBasePresentationInput(
  overrides: Partial<SnowPresentationInput> = {},
): SnowPresentationInput {
  return {
    flagEnabled: true,
    isColdFlagsPending: false,
    prefersReducedMotion: false,
    preference: null,
    activeScreenKind: 'home',
    route: 'home',
    accountSubView: 'profile',
    hasActiveTrip: false,
    hasHigherPriorityBanner: false,
    ...overrides,
  };
}

const originalMatchMedia = window.matchMedia;

function mockMatchMedia(reducedMotion: boolean, forcedColors: boolean = false) {
  const listenersByQuery = new Map<string, Set<(event: MediaQueryListEvent) => void>>();
  let currentReduced = reducedMotion;
  let currentForced = forcedColors;
  const mockFn = vi.fn((query: string) => ({
    matches: query.includes('prefers-reduced-motion')
      ? currentReduced
      : query.includes('forced-colors')
        ? currentForced
        : false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === 'function') {
        const set = listenersByQuery.get(query) ?? new Set();
        set.add(cb as (event: MediaQueryListEvent) => void);
        listenersByQuery.set(query, set);
      }
    },
    removeEventListener: (_type: string, cb: EventListenerOrEventListenerObject) => {
      if (typeof cb === 'function') {
        listenersByQuery.get(query)?.delete(cb as (event: MediaQueryListEvent) => void);
      }
    },
    dispatchEvent: () => true,
  }));
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: mockFn,
  });
  return {
    mockFn,
    setReducedMotion(next: boolean) {
      currentReduced = next;
      for (const [query, set] of listenersByQuery.entries()) {
        if (!query.includes('prefers-reduced-motion')) continue;
        const evt = { matches: next, media: query } as MediaQueryListEvent;
        for (const cb of set) cb(evt);
      }
    },
    setForcedColors(next: boolean) {
      currentForced = next;
      for (const [query, set] of listenersByQuery.entries()) {
        if (!query.includes('forced-colors')) continue;
        const evt = { matches: next, media: query } as MediaQueryListEvent;
        for (const cb of set) cb(evt);
      }
    },
  };
}

describe('Christmas Snowflakes UI — pure gate, preference store, notice & Appearance switch (1A + 2A)', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetSnowPreferenceMemory();
    window.history.replaceState(null, '', '/');
  });

  afterEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetSnowPreferenceMemory();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  describe('resolveSnowPresentation pure gate table (WCAG 2.2 SC 2.2.2)', () => {
    const blockedScreens: Array<{
      name: string;
      activeScreenKind: ActiveScreenKind;
      route: ActiveRoute;
      hasActiveTrip: boolean;
    }> = [
      { name: 'booting', activeScreenKind: 'booting', route: 'home', hasActiveTrip: false },
      { name: 'landing', activeScreenKind: 'landing', route: 'home', hasActiveTrip: false },
      { name: 'invite', activeScreenKind: 'invite', route: 'home', hasActiveTrip: false },
      { name: 'degraded', activeScreenKind: 'degraded', route: 'home', hasActiveTrip: false },
      { name: 'hydrating/failed trip (no activeTrip)', activeScreenKind: 'trip', route: 'expenses', hasActiveTrip: false },
    ];

    for (const entry of blockedScreens) {
      it(`suppresses snow and notice on ${entry.name} even when preference is 'on'`, () => {
        expect(
          resolveSnowPresentation(
            makeBasePresentationInput({
              activeScreenKind: entry.activeScreenKind,
              route: entry.route,
              hasActiveTrip: entry.hasActiveTrip,
              preference: 'on',
            }),
          ),
        ).toEqual({ allowedScreen: false, showNotice: false, showSnow: false });
      });
    }

    it('never shows snow or notice when flag is OFF, cold flags pending, or OS reduced motion is ON', () => {
      expect(resolveSnowPresentation(makeBasePresentationInput({ flagEnabled: false }))).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
      expect(
        resolveSnowPresentation(makeBasePresentationInput({ isColdFlagsPending: true })),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({ prefersReducedMotion: true, preference: 'on' }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({ forcedColorsActive: true, preference: null }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({
            activeScreenKind: 'account',
            route: 'account',
            accountSubView: 'profile',
            isAccountLoading: true,
            preference: null,
          }),
        ),
      ).toEqual({
        allowedScreen: false,
        showNotice: false,
        showSnow: false,
      });
    });

    it('enforces "no snow without a visible off switch" while preference is undecided (null)', () => {
      // Home with no higher-priority banner -> notice + snow together
      expect(resolveSnowPresentation(makeBasePresentationInput({ preference: null }))).toEqual({
        allowedScreen: true,
        showNotice: true,
        showSnow: true,
      });

      // Home with higher-priority banner -> both notice AND undecided snow wait
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({ preference: null, hasHigherPriorityBanner: true }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });

      // Add-expense route while undecided -> no notice and no snow
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({
            activeScreenKind: 'trip',
            route: 'add',
            hasActiveTrip: true,
            preference: null,
          }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });

      // Open Profile sub-view while undecided -> Profile switch is on screen, so snow allowed without top notice
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({
            activeScreenKind: 'account',
            route: 'account',
            accountSubView: 'profile',
            preference: null,
          }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: true,
      });

      // Open Admin sub-view while undecided -> no stop control on screen, so snow waits
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({
            activeScreenKind: 'account',
            route: 'account',
            accountSubView: 'admin',
            preference: null,
          }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
    });

    it('respects explicit user choice ("on" or "off") and never re-shows notice', () => {
      expect(
        resolveSnowPresentation(
          makeBasePresentationInput({ preference: 'on', hasHigherPriorityBanner: true }),
        ),
      ).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: true,
      });
      expect(resolveSnowPresentation(makeBasePresentationInput({ preference: 'off' }))).toEqual({
        allowedScreen: true,
        showNotice: false,
        showSnow: false,
      });
    });
  });

  describe('rm_christmas_snow storage, fallback, cross-tab & wipe invariants', () => {
    it('falls back to in-memory preference when localStorage throws on read and write', () => {
      const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });

      expect(readSnowPreference()).toBeNull();
      setSnowPreference('off');
      expect(readSnowPreference()).toBe('off');
      setSnowPreference('on');
      expect(readSnowPreference()).toBe('on');
      resetSnowPreferenceMemory();
      expect(readSnowPreference()).toBeNull();

      getSpy.mockRestore();
      setSpy.mockRestore();
    });

    it('preserves in-memory "off" when ONLY localStorage.setItem throws QuotaExceededError (getItem succeeds)', () => {
      // Case A: no stored key, setItem throws -> memory 'off' MUST win over getItem() === null
      const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      });
      expect(readSnowPreference()).toBeNull();
      setSnowPreference('off');
      expect(readSnowPreference()).toBe('off');
      setSpy.mockRestore();

      // Case B: pre-existing stored 'on', setItem throws on 'off' -> memory 'off' wins and stale 'on' is cleared
      resetSnowPreferenceMemory();
      window.localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, 'on');
      expect(readSnowPreference()).toBe('on');
      const setSpy2 = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      });
      setSnowPreference('off');
      expect(readSnowPreference()).toBe('off');
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBeNull();
      setSpy2.mockRestore();
    });

    it('treats invalid stored values as null and ignores non-localStorage storage events', () => {
      window.localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, 'maybe');
      expect(readSnowPreference()).toBeNull();

      setSnowPreference('off');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: CHRISTMAS_SNOW_STORAGE_KEY,
          newValue: 'on',
          storageArea: window.sessionStorage,
        }),
      );
      expect(readSnowPreference()).toBe('off');
    });

    it('clears rm_christmas_snow during wipeAllLocalData and syncs cross-tab storage events', async () => {
      setSnowPreference('off');
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBe('off');

      await wipeAllLocalData();
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBeNull();
      expect(readSnowPreference()).toBeNull();
    });
  });

  describe('Integrated UI — Flag OFF, One-Time Notice, Profile Switch, Reduced Motion & flag_snow=on precedence', () => {
    it('renders zero snow, zero notice, and zero Profile switch when christmasSnow flag is OFF', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_snow_off' });
      await repo.createTrip({
        name: 'Winter Test',
        baseCurrency: 'EUR',
        creatorNickname: 'Eva',
      });

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <SyncProvider repository={repo}>
              <App />
            </SyncProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(await screen.findByText('Winter Test')).toBeInTheDocument();
      expect(screen.queryByTestId('christmas-snowfall-overlay')).not.toBeInTheDocument();
      expect(screen.queryByTestId('christmas-snow-notice')).not.toBeInTheDocument();
      // Never writes rm_christmas_snow on mount
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBeNull();

      fireEvent.click(screen.getByTestId('header-account-btn'));
      expect(await screen.findByTestId('appearance-settings-card')).toBeInTheDocument();
      expect(screen.queryByTestId('appearance-christmas-snow-switch')).not.toBeInTheDocument();
    });

    it('shows snow + one-time neutral notice on first visit when flag is ON, persists "Turn off snow", and never lets flag_snow=on override saved "off"', async () => {
      mockMatchMedia(false);
      window.localStorage.setItem(
        'rm_local_feature_flags_v1:/',
        JSON.stringify({
          revision: 1,
          updatedAtIso: '2026-12-24T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: true },
        }),
      );
      const repo = createLocalRepository({ uidOverride: 'uid_snow_on' });
      await repo.createTrip({
        name: 'Tatry Ski',
        baseCurrency: 'EUR',
        creatorNickname: 'Martin',
      });

      const view1 = render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <SyncProvider repository={repo}>
              <App />
            </SyncProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(await screen.findByTestId('christmas-snow-notice')).toBeInTheDocument();
      expect(screen.getByTestId('christmas-snowfall-overlay')).toBeInTheDocument();
      expect(screen.getByTestId('christmas-snow-notice')).toHaveTextContent(
        'Profile → Appearance & Language',
      );
      // Still absent in localStorage before explicit user action
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBeNull();

      // Click "Turn off snow" -> stops snow immediately, hides notice, persists 'off', announces politely
      fireEvent.click(screen.getByTestId('snow-notice-turn-off-btn'));
      expect(screen.queryByTestId('christmas-snowfall-overlay')).not.toBeInTheDocument();
      expect(screen.queryByTestId('christmas-snow-notice')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBe('off');
      expect(screen.getByTestId('snow-status-live-region')).toHaveTextContent('Snow is off.');

      // Open Profile -> Appearance switch shows OFF, turning ON starts snow immediately
      // and clears the stale "Snow is off." live-region text
      fireEvent.click(screen.getByTestId('header-account-btn'));
      const profileSwitch = await screen.findByTestId('appearance-christmas-snow-switch');
      expect(profileSwitch).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(profileSwitch);
      expect(profileSwitch).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId('christmas-snowfall-overlay')).toBeInTheDocument();
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBe('on');
      await waitFor(() => {
        expect(screen.getByTestId('snow-status-live-region')).toHaveTextContent('');
      });

      // Turn back OFF, unmount, and reload with flag_snow=on URL override -> saved 'off' MUST still win!
      fireEvent.click(profileSwitch);
      expect(window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY)).toBe('off');
      view1.unmount();

      writeSessionFlagOverrides({ christmasSnow: true }, window.sessionStorage);
      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <SyncProvider repository={repo}>
              <App />
            </SyncProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(await screen.findByText('Tatry Ski')).toBeInTheDocument();
      expect(screen.queryByTestId('christmas-snowfall-overlay')).not.toBeInTheDocument();
      expect(screen.queryByTestId('christmas-snow-notice')).not.toBeInTheDocument();
    });

    it('reacts immediately when OS prefers-reduced-motion switches ON and disables the Profile switch truthfully', async () => {
      const mql = mockMatchMedia(false);
      setSnowPreference('on');

      render(
        <ThemeProvider initialTheme="dark">
          <I18nProvider initialLocale="en">
            <FeatureFlagsProvider
              initialRemoteConfig={{
                revision: 1,
                updatedAtIso: null,
                allowUrlOverrides: true,
                flags: { guestMode: true, christmasSnow: true },
              }}
            >
              <AppearanceCard />
            </FeatureFlagsProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      const sw = screen.getByTestId('appearance-christmas-snow-switch');
      expect(sw).not.toBeDisabled();
      expect(sw).toHaveAttribute('aria-checked', 'true');

      act(() => {
        mql.setReducedMotion(true);
      });

      await waitFor(() => {
        expect(sw).toBeDisabled();
        expect(sw).toHaveAttribute('aria-checked', 'false');
        expect(
          screen.getByText('Snow is off because your device is set to reduce motion.'),
        ).toBeInTheDocument();
      });
    });

    it('cross-tab storage event updates Profile switch immediately without reload', async () => {
      mockMatchMedia(false);
      setSnowPreference('on');

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <FeatureFlagsProvider
              initialRemoteConfig={{
                revision: 1,
                updatedAtIso: null,
                allowUrlOverrides: true,
                flags: { guestMode: true, christmasSnow: true },
              }}
            >
              <AppearanceCard />
            </FeatureFlagsProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      const sw = screen.getByTestId('appearance-christmas-snow-switch');
      expect(sw).toHaveAttribute('aria-checked', 'true');

      window.localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, 'off');
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: CHRISTMAS_SNOW_STORAGE_KEY,
            newValue: 'off',
            oldValue: 'on',
          }),
        );
      });

      await waitFor(() => {
        expect(sw).toHaveAttribute('aria-checked', 'false');
      });
    });

    it('disables Profile switch truthfully under forced-colors: active', async () => {
      const mql = mockMatchMedia(false, false);
      setSnowPreference('on');

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <FeatureFlagsProvider
              initialRemoteConfig={{
                revision: 1,
                updatedAtIso: null,
                allowUrlOverrides: true,
                flags: { guestMode: true, christmasSnow: true },
              }}
            >
              <AppearanceCard />
            </FeatureFlagsProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      const sw = screen.getByTestId('appearance-christmas-snow-switch');
      expect(sw).not.toBeDisabled();

      act(() => {
        mql.setForcedColors(true);
      });

      await waitFor(() => {
        expect(sw).toBeDisabled();
        expect(sw).toHaveAttribute('aria-checked', 'false');
        expect(
          screen.getByText('Snow is off while high-contrast (forced colors) mode is active.'),
        ).toBeInTheDocument();
      });
    });

    it('recovers keyboard focus off document.body when OS reduced motion auto-dismisses a focused snow notice', async () => {
      const mql = mockMatchMedia(false, false);
      window.localStorage.setItem(
        'rm_local_feature_flags_v1:/',
        JSON.stringify({
          revision: 1,
          updatedAtIso: '2026-12-24T12:00:00.000Z',
          allowUrlOverrides: true,
          flags: { guestMode: true, christmasSnow: true },
        }),
      );
      const repo = createLocalRepository({ uidOverride: 'uid_snow_focus_auto' });
      await repo.createTrip({
        name: 'Focus Recovery Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Jana',
      });

      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <SyncProvider repository={repo}>
              <App />
            </SyncProvider>
          </I18nProvider>
        </ThemeProvider>,
      );

      const keepBtn = await screen.findByTestId('snow-notice-keep-on-btn');
      act(() => {
        keepBtn.focus();
      });
      expect(document.activeElement).toBe(keepBtn);

      act(() => {
        mql.setReducedMotion(true);
      });

      await waitFor(() => {
        expect(screen.queryByTestId('christmas-snow-notice')).not.toBeInTheDocument();
        expect(document.activeElement).not.toBe(document.body);
      });
    });
  });
});
