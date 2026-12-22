import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { DEMO_TRIP_ID } from '../domain/demoTrip';
import { I18nProvider } from '../i18n/I18nContext';
import { enforceTopLevelWindow } from '../security/frameBuster';
import { consumeAccountHashStripEcho } from '../sync/hashRouter';
import { ThemeProvider } from '../theme/ThemeContext';

describe('Phase 0 App Shell, i18n, Theme & Security Frame-Buster', () => {
  it('renders in Slovak by default and switches cleanly to Czech and English', () => {
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <App />
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(screen.getByText('Aktívne skupiny a výlety')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('header-account-btn'));
    expect(screen.getByTestId('account-settings-view')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('locale-btn-cs'));
    expect(screen.getByText('Vzhled a jazyk')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('locale-btn-en'));
    expect(screen.getByText('Appearance & Language')).toBeInTheDocument();

    const v2Link = screen.getByRole('link', { name: 'RozdelMúdro v2 (GitHub)' });
    expect(v2Link).toHaveAttribute('href', 'https://github.com/m-krajcovic/RozdelMudro');
    expect(v2Link).toHaveAttribute('rel', 'noopener noreferrer');

    const v3Link = screen.getByRole('link', { name: 'RozdelMúdro v3 Source Code (GitHub)' });
    expect(v3Link).toHaveAttribute('href', 'https://github.com/astaruch/rozdelmudro');
    expect(v3Link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('toggles Light and Dark data-theme attributes on the root documentElement', () => {
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <App />
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(document.documentElement.dataset.theme).toBe('light');

    fireEvent.click(screen.getByTestId('header-account-btn'));
    fireEvent.click(screen.getByTestId('theme-btn-dark'));

    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('removes documentElement when framed inside an untrusted parent window', () => {
    let removed = false;
    const fakeDoc = {
      documentElement: {
        remove: () => {
          removed = true;
        },
      },
    } as unknown as Document;

    const fakeFramedWin = {
      self: {},
      top: {},
    } as unknown as Window;

    expect(enforceTopLevelWindow(fakeFramedWin, fakeDoc)).toBe(false);
    expect(removed).toBe(true);
  });

  it('syncs Home and active trip views cleanly when browser history hashchange toggles #/t/<id> <-> #/', async () => {
    window.history.replaceState(null, '', '/#/');
    try {
      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <App />
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(await screen.findByText('Active Groups & Trips')).toBeInTheDocument();

      // Navigate via hashchange into the Demo Trip (simulating browser Back to #/t/<id>)
      await act(async () => {
        window.history.replaceState(null, '', `/#/t/${DEMO_TRIP_ID}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      await waitFor(() => {
        expect(screen.getByTestId('trip-tab-group')).toBeInTheDocument();
      });

      // Navigate via hashchange back to #/ (simulating browser Forward to Home)
      await act(async () => {
        window.history.replaceState(null, '', '/#/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      await waitFor(() => {
        expect(screen.queryByTestId('trip-tab-group')).not.toBeInTheDocument();
        expect(screen.getByText('Active Groups & Trips')).toBeInTheDocument();
      });
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('supports Browser Back to a consumed cold #/account entry without getting stuck on a pushed trip route', async () => {
    window.history.replaceState({ originEntry: true }, '', '/#/account');
    try {
      render(
        <ThemeProvider initialTheme="light">
          <I18nProvider initialLocale="en">
            <App />
          </I18nProvider>
        </ThemeProvider>,
      );

      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
      // Consuming #/account must not pollute Entry #1 history.state with permanent flags
      expect(window.location.hash).toBe('');
      expect(window.history.state).toEqual({ originEntry: true });

      // Push Entry #2 for Demo Trip (preserving Entry #1 underneath in history)
      await act(async () => {
        window.history.pushState(null, '', `/#/t/${DEMO_TRIP_ID}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      await waitFor(() => {
        expect(screen.getByTestId('trip-tab-group')).toBeInTheDocument();
      });

      // Navigate Back to Entry #1 (empty hash + original Entry #1 state) -> must return cleanly to Home
      await act(async () => {
        window.history.replaceState({ originEntry: true }, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      await waitFor(() => {
        expect(screen.queryByTestId('trip-tab-group')).not.toBeInTheDocument();
        expect(screen.getByText('Active Groups & Trips')).toBeInTheDocument();
      });

      // Subsequent trip deep link must auto-enter trip workspace again
      await act(async () => {
        window.history.pushState(null, '', `/#/t/${DEMO_TRIP_ID}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });

      await waitFor(() => {
        expect(screen.getByTestId('trip-tab-group')).toBeInTheDocument();
      });

      // Navigating to #/account from an active trip strips #/account, and closing Account restores #/t/<tripId>
      await act(async () => {
        window.history.replaceState(null, '', '/#/account');
        window.dispatchEvent(
          new HashChangeEvent('hashchange', {
            newURL: `${window.location.origin}/#/account`,
          }),
        );
      });
      expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();
      expect(window.location.hash).toBe('');

      // Even if no empty-hash echo fired, the guard auto-disarms after the fallback timer
      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(consumeAccountHashStripEcho()).toBe(false);

      fireEvent.click(screen.getByTestId('account-back-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('trip-tab-group')).toBeInTheDocument();
        expect(window.location.hash).toBe(`#/t/${DEMO_TRIP_ID}`);
      });
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});
