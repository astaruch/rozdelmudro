import 'fake-indexeddb/auto';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseFormView } from '../components/ExpenseFormView';
import { getTodayLocalIsoDate } from '../components/expense/expenseFormHelpers';
import {
  clampFutureExpenseDate,
  FRANKFURTER_FALLBACK_BASE_URL,
  FRANKFURTER_PRIMARY_BASE_URL,
  resolveHistoricalFxRate,
} from '../domain/fx';
import type { Expense, Locale } from '../domain/types';
import { EXPENSE_FORM_STRINGS, getExpenseFormStrings } from '../i18n/expenseFormStrings';
import { I18nProvider } from '../i18n/I18nContext';
import {
  cacheFxRate,
  closeAndDeleteFxCacheDb,
  closeAndDeleteOutboxDb,
  enqueueOutboxMutation,
  getCachedFxRate,
  getOutboxMutationsForTrip,
  markOutboxConflict,
  wipeAllLocalData,
} from '../storage';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  SyncProvider,
  useSync,
  type TripRepository,
} from '../sync';
import { ThemeProvider } from '../theme/ThemeContext';

function ConflictModalProbe() {
  const { conflictModalOpen } = useSync();
  return <span data-testid="conflict-modal-open-probe">{String(conflictModalOpen)}</span>;
}

function renderExpenseForm(options: {
  repo: TripRepository;
  tripId: string;
  locale?: Locale;
  editingExpense?: Expense | null;
  strictMode?: boolean;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const {
    repo,
    tripId,
    locale = 'sk',
    editingExpense = null,
    strictMode = false,
    onSaved = () => {},
    onCancel = () => {},
  } = options;

  window.history.replaceState(null, '', `#/t/${tripId}`);

  const tree = (
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <SyncProvider repository={repo}>
          <ConflictModalProbe />
          <ExpenseFormView
            editingExpense={editingExpense}
            onSaved={onSaved}
            onCancel={onCancel}
          />
        </SyncProvider>
      </I18nProvider>
    </ThemeProvider>
  );

  return render(strictMode ? <StrictMode>{tree}</StrictMode> : tree);
}

describe('Phase 3 — Historical Frankfurter FX Client & Stacked ExpenseFormView', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await closeAndDeleteOutboxDb();
    await closeAndDeleteFxCacheDb();
    await wipeAllLocalData();
    window.history.replaceState(null, '', '#/');
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveHistoricalFxRate', () => {
    it('returns rate 1 immediately for same-currency pairs without touching network', async () => {
      const fetchSpy = vi.fn();
      const res = await resolveHistoricalFxRate({
        fromCurrency: 'EUR',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      });

      expect(res).toEqual({
        ok: true,
        rate: 1,
        rateDate: '2026-11-20',
        source: 'same-currency',
        fromCache: false,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('fetches historical ECB rate with credentials: omit & referrerPolicy: no-referrer and caches exact date', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          amount: 1,
          base: 'PLN',
          date: '2026-11-20',
          rates: { EUR: 0.2325 },
        }),
      });

      const first = await resolveHistoricalFxRate({
        fromCurrency: 'PLN',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(first).toEqual({
        ok: true,
        rate: 0.2325,
        rateDate: '2026-11-20',
        source: 'auto-ecb',
        fromCache: false,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toBe(`${FRANKFURTER_PRIMARY_BASE_URL}/2026-11-20?base=PLN&symbols=EUR`);
      expect(calledInit.method).toBe('GET');
      expect(calledInit.credentials).toBe('omit');
      expect(calledInit.referrerPolicy).toBe('no-referrer');
      expect(calledInit.signal).toBeInstanceOf(AbortSignal);

      // Subsequent lookup for exact date hits IndexedDB cache with zero network requests
      const second = await resolveHistoricalFxRate({
        fromCurrency: 'PLN',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(second).toEqual({
        ok: true,
        rate: 0.2325,
        rateDate: '2026-11-20',
        source: 'auto-ecb',
        fromCache: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('clamps future expenseDate (> today) to today and falls back to api.frankfurter.app on 5xx failure', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: async () => ({}),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            amount: 1,
            base: 'CHF',
            date: '2026-11-27',
            rates: { EUR: 1.068 },
          }),
        });

      const res = await resolveHistoricalFxRate({
        fromCurrency: 'CHF',
        toCurrency: 'EUR',
        expenseDate: '2099-03-15',
        todayDate: '2026-11-29',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(res).toEqual({
        ok: true,
        rate: 1.068,
        rateDate: '2026-11-27',
        source: 'auto-ecb',
        fromCache: false,
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
        `${FRANKFURTER_PRIMARY_BASE_URL}/2026-11-29?base=CHF&symbols=EUR`,
      );
      const [fallbackUrl, fallbackInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(fallbackUrl).toBe(`${FRANKFURTER_FALLBACK_BASE_URL}/2026-11-29?from=CHF&to=EUR`);
      expect(fallbackInit.credentials).toBe('omit');
      expect(fallbackInit.referrerPolicy).toBe('no-referrer');
    });

    it('falls back to latest cached pair rate with isApproximateOfflineFallback when offline, or returns ok:false if uncached', async () => {
      const failingFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      const uncachedOffline = await resolveHistoricalFxRate({
        fromCurrency: 'CZK',
        toCurrency: 'EUR',
        expenseDate: '2026-11-25',
        todayDate: '2026-11-29',
        fetchImpl: failingFetch as unknown as typeof fetch,
      });

      expect(uncachedOffline.ok).toBe(false);
      if (!uncachedOffline.ok) {
        expect(uncachedOffline.code).toBe('NETWORK_OR_OFFLINE_UNCACHED');
      }

      // Seed an earlier cached rate for CZK -> EUR and retry offline for a different date
      await cacheFxRate({
        fromCurrency: 'CZK',
        toCurrency: 'EUR',
        rateDate: '2026-11-10',
        rate: 0.0396,
      });

      const cachedFallback = await resolveHistoricalFxRate({
        fromCurrency: 'CZK',
        toCurrency: 'EUR',
        expenseDate: '2026-11-25',
        todayDate: '2026-11-29',
        fetchImpl: failingFetch as unknown as typeof fetch,
      });

      expect(cachedFallback).toEqual({
        ok: true,
        rate: 0.0396,
        rateDate: '2026-11-10',
        source: 'auto-ecb',
        fromCache: true,
        isApproximateOfflineFallback: true,
      });
    });

    it('strictly rejects insane FX rates (>= 1_000_000 or <= 0) without poisoning IndexedDB cache', async () => {
      const insaneFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          amount: 1,
          base: 'HUF',
          date: '2026-11-20',
          rates: { EUR: 1_000_000 },
        }),
      });

      const res = await resolveHistoricalFxRate({
        fromCurrency: 'HUF',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: insaneFetch as unknown as typeof fetch,
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('INSANE_RATE');
      }

      const cached = await getCachedFxRate('HUF', 'EUR', '2026-11-20');
      expect(cached).toBeNull();
    });

    it('rejects non-calendar expenseDate (2026-02-31) and non-string expenseDate with INVALID_DATE', async () => {
      const fetchSpy = vi.fn();

      const invalidCross = await resolveHistoricalFxRate({
        fromCurrency: 'PLN',
        toCurrency: 'EUR',
        expenseDate: '2026-02-31',
        todayDate: '2026-11-29',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      });
      expect(invalidCross).toEqual({
        ok: false,
        code: 'INVALID_DATE',
        error: expect.any(String),
      });

      const invalidSame = await resolveHistoricalFxRate({
        fromCurrency: 'EUR',
        toCurrency: 'EUR',
        expenseDate: '2026-02-31',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      });
      expect(invalidSame).toEqual({
        ok: false,
        code: 'INVALID_DATE',
        error: expect.any(String),
      });

      const nonStringSame = await resolveHistoricalFxRate({
        fromCurrency: 'EUR',
        toCurrency: 'EUR',
        expenseDate: undefined as unknown as string,
        fetchImpl: fetchSpy as unknown as typeof fetch,
      });
      expect(nonStringSame).toEqual({
        ok: false,
        code: 'INVALID_DATE',
        error: expect.any(String),
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects rogue responseDate ("2099-12-31", "9999-99-99", and ancient "1999-01-01" >14d prior) without pinning fxCache', async () => {
      // Seed a legitimate historical rate so we can verify rogue responses NEVER overwrite/pin above it
      await cacheFxRate({
        fromCurrency: 'PLN',
        toCurrency: 'EUR',
        rateDate: '2026-11-01',
        rate: 0.231,
      });

      for (const rogueDate of ['2099-12-31', '9999-99-99', '1999-01-01']) {
        const rogueFetch = vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              amount: 1,
              base: 'PLN',
              date: rogueDate,
              rates: { EUR: 0.9999 },
            }),
        });

        const res = await resolveHistoricalFxRate({
          fromCurrency: 'PLN',
          toCurrency: 'EUR',
          expenseDate: '2026-11-20',
          todayDate: '2026-11-29',
          fetchImpl: rogueFetch as unknown as typeof fetch,
        });

        // Rogue primary + fallback both rejected -> falls back to legitimate 2026-11-01 cached entry!
        expect(res).toEqual({
          ok: true,
          rate: 0.231,
          rateDate: '2026-11-01',
          source: 'auto-ecb',
          fromCache: true,
          isApproximateOfflineFallback: true,
        });

        // Latest cached pair entry MUST still be 2026-11-01 (never pinned by 2099-12-31 or polluted by 1999-01-01)
        const latestPair = await getCachedFxRate('PLN', 'EUR');
        expect(latestPair?.rateDate).toBe('2026-11-01');
        expect(latestPair?.rate).toBe(0.231);
        expect(await getCachedFxRate('PLN', 'EUR', '2026-11-20')).toBeNull();
      }
    });

    it('rejects responses exceeding 16_384 bytes via Content-Length, ReadableStream, or response.text() and aborts signal', async () => {
      // 1. Oversized Content-Length header
      let headerSignal: AbortSignal | undefined;
      const oversizedHeaderFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        headerSignal = init?.signal ?? undefined;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-length': '20000' }),
          text: async () => '{"amount":1,"base":"GBP","date":"2026-11-20","rates":{"EUR":1.18}}',
        };
      });

      const headerRes = await resolveHistoricalFxRate({
        fromCurrency: 'GBP',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: oversizedHeaderFetch as unknown as typeof fetch,
      });
      expect(headerRes.ok).toBe(false);
      if (!headerRes.ok) {
        expect(headerRes.code).toBe('NETWORK_OR_OFFLINE_UNCACHED');
      }
      expect(headerSignal?.aborted).toBe(true);

      // 2. Oversized streaming ReadableStream body (> 16_384 bytes)
      let streamSignal: AbortSignal | undefined;
      const oversizedStreamFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        streamSignal = init?.signal ?? undefined;
        const chunk = new Uint8Array(9_000).fill(0x20);
        let pulls = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            if (pulls <= 3) {
              controller.enqueue(chunk);
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream, { status: 200 });
      });

      const streamRes = await resolveHistoricalFxRate({
        fromCurrency: 'GBP',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: oversizedStreamFetch as unknown as typeof fetch,
      });
      expect(streamRes.ok).toBe(false);
      if (!streamRes.ok) {
        expect(streamRes.code).toBe('NETWORK_OR_OFFLINE_UNCACHED');
      }
      expect(streamSignal?.aborted).toBe(true);

      // 3. Oversized response.text() fallback (> 16_384 bytes)
      let textSignal: AbortSignal | undefined;
      const oversizedTextFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        textSignal = init?.signal ?? undefined;
        return {
          ok: true,
          status: 200,
          text: async () =>
            `{"amount":1,"base":"GBP","date":"2026-11-20","pad":"${'a'.repeat(17_000)}","rates":{"EUR":1.18}}`,
        };
      });

      const textRes = await resolveHistoricalFxRate({
        fromCurrency: 'GBP',
        toCurrency: 'EUR',
        expenseDate: '2026-11-20',
        todayDate: '2026-11-29',
        fetchImpl: oversizedTextFetch as unknown as typeof fetch,
      });
      expect(textRes.ok).toBe(false);
      expect(textSignal?.aborted).toBe(true);
      expect(await getCachedFxRate('GBP', 'EUR')).toBeNull();
    });
  });

  describe('Localization dictionary hygiene (sk, cs, en)', () => {
    it('contains zero decorative emojis and zero Pending / Martin Mode jargon across all 3 locales', () => {
      const emojiRegex = /\p{Extended_Pictographic}/u;
      for (const loc of ['sk', 'cs', 'en'] as const) {
        const dict = getExpenseFormStrings(loc);
        expect(dict).toBe(EXPENSE_FORM_STRINGS[loc]);

        const serialized = [
          dict.headingCreate,
          dict.headingEdit,
          dict.payerLabel,
          dict.descriptionLabel,
          dict.amountLabel,
          dict.currencyLabel,
          dict.dateLabel,
          dict.fxModeAutoEcb,
          dict.fxModeManualRate,
          dict.fxModeManualBase,
          dict.fxOfflineUncachedPrompt,
          dict.participantsLabel,
          dict.selectAllBtn,
          dict.clearAllBtn,
          dict.soloBtn,
          dict.addSubgroupToggleBtn,
          dict.soloIndicatorText,
          dict.splitModeEqual,
          dict.splitModeExact,
          dict.splitModeShares,
          dict.splitModePercentage,
          dict.saveCreateBtn,
          dict.saveEditBtn,
          dict.savingBtn,
          dict.cancelBtn,
          dict.offlineSaveHint,
          dict.conflictReadOnlyTitle,
          dict.conflictReadOnlyBody,
          dict.conflictOpenModalBtn,
          dict.errActorProfileRequired,
          dict.pinLockReadOnlyBody('Osoba A'),
          dict.splitPercentageTotal('100'),
        ].join(' | ');

        expect(emojiRegex.test(serialized)).toBe(false);
        expect(serialized).not.toMatch(/pending/i);
        expect(serialized).not.toMatch(/martin mode/i);
      }
    });
  });

  describe('ExpenseFormView — Preselected Participants, Solo Toggle, Inline Subgroup & Stacked Order', () => {
    it('preselects ALL active members by default, toggles 1 member, activates Len ja solo indicator, and creates Auto 2 subgroup inline', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_adam' });
      const created = await repo.createTrip({
        name: 'Skitrip Jasná',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin', 'Michal', 'Tomáš'],
      });

      const wsBefore = await repo.getTripWorkspace(created.trip.id);
      const [mAdam, mMartin, mMichal, mTomas] = wsBefore.members;
      expect(wsBefore.members).toHaveLength(4);

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'sk', onSaved });

      await waitFor(() => {
        expect(screen.getByTestId('expense-payer-select')).toBeInTheDocument();
      });

      // Verify strict top-to-bottom stacked DOM order (`docs/SPEC.md` §3.1)
      const payerEl = screen.getByTestId('expense-payer-select');
      const descEl = screen.getByTestId('expense-description-input');
      const amtEl = screen.getByTestId('expense-amount-input');
      const mathBarEl = screen.getByTestId('inline-math-bar');
      const dateEl = screen.getByTestId('expense-date-input');
      const firstMemberEl = screen.getByTestId(`member-check-${mAdam!.id}`);

      expect(payerEl.compareDocumentPosition(descEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(descEl.compareDocumentPosition(amtEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(amtEl.compareDocumentPosition(mathBarEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(mathBarEl.compareDocumentPosition(dateEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(dateEl.compareDocumentPosition(firstMemberEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // Verify ALL 4 active members are checked by default
      for (const m of wsBefore.members) {
        expect(screen.getByTestId(`member-check-${m.id}`)).toHaveAttribute('aria-checked', 'true');
      }

      // Uncheck 1 member (Tomáš) -> remaining 3 stay checked
      fireEvent.click(screen.getByTestId(`member-check-${mTomas!.id}`));
      expect(screen.getByTestId(`member-check-${mTomas!.id}`)).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.getByTestId(`member-check-${mAdam!.id}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );

      // Create inline subgroup "Auto 2" from the 3 currently checked members
      fireEvent.click(screen.getByTestId('inline-add-subgroup-toggle'));
      const sgNameInput = screen.getByTestId('inline-subgroup-name');
      fireEvent.change(sgNameInput, { target: { value: 'Auto 2' } });
      fireEvent.click(screen.getByTestId('inline-save-subgroup'));

      let createdSubgroupId = '';
      await waitFor(async () => {
        const updatedWs = await repo.getTripWorkspace(created.trip.id);
        expect(updatedWs.subgroups).toHaveLength(1);
        createdSubgroupId = updatedWs.subgroups[0]!.id;
        expect(screen.getByTestId(`subgroup-chip-${createdSubgroupId}`)).toHaveTextContent(
          'Auto 2 (3)',
        );
      });

      // Click `Len ja` solo button -> selects only current payer (Adam) & shows solo indicator
      fireEvent.click(screen.getByTestId('participants-solo'));
      expect(screen.getByTestId(`member-check-${mAdam!.id}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(screen.getByTestId(`member-check-${mMartin!.id}`)).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.getByTestId(`member-check-${mMichal!.id}`)).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.getByTestId('solo-expense-indicator')).toHaveTextContent(
        /Len ja — neovplyvní skupinovú bilanciu/,
      );

      // Click the saved `Auto 2 (3)` chip -> restores Adam, Martin, Michal!
      fireEvent.click(screen.getByTestId(`subgroup-chip-${createdSubgroupId}`));
      expect(screen.getByTestId(`member-check-${mAdam!.id}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(screen.getByTestId(`member-check-${mMartin!.id}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(screen.getByTestId(`member-check-${mMichal!.id}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(screen.getByTestId(`member-check-${mTomas!.id}`)).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(screen.queryByTestId('solo-expense-indicator')).not.toBeInTheDocument();
    });
  });

  describe('ExpenseFormView — Inline Math Bar in Main Amount & Exact Split Inputs', () => {
    it('evaluates 20 + 15,50 * 2 -> 51,00 € and inserts operators into both main amount and exact split inputs', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_math' });
      const created = await repo.createTrip({
        name: 'Chata Tatra',
        baseCurrency: 'EUR',
        creatorNickname: 'Osoba 1',
        initialMemberNames: ['Osoba 2'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [m1, m2] = ws.members;

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'sk', onSaved });

      await waitFor(() => {
        expect(screen.getByTestId('expense-amount-input')).toBeInTheDocument();
      });

      const amountInput = screen.getByTestId('expense-amount-input') as HTMLInputElement;
      const mathBar = screen.getByTestId('inline-math-bar');

      // Build `20+15,50×2` using input + inline math bar operator buttons
      act(() => {
        amountInput.focus();
      });
      fireEvent.change(amountInput, { target: { value: '20' } });
      fireEvent.click(within(mathBar).getByRole('button', { name: '+' }));
      expect(amountInput.value).toBe('20+');

      fireEvent.change(amountInput, { target: { value: '20 + 15,50' } });
      amountInput.setSelectionRange(amountInput.value.length, amountInput.value.length);
      fireEvent.click(within(mathBar).getByRole('button', { name: '×' }));
      fireEvent.change(amountInput, { target: { value: `${amountInput.value}2` } });

      // 20 + 15.50 * 2 = 51.00 €
      const preview = screen.getByTestId('amount-math-preview');
      expect(preview.textContent?.replace(/\s+/g, ' ')).toContain('51,00 €');

      // Switch to Exact (`Suma`) split mode and use inline math in m1's split input (`10 + 11`)
      fireEvent.click(screen.getByTestId('split-mode-exact'));

      const splitInputM1 = screen.getByTestId(`split-input-${m1!.id}`) as HTMLInputElement;
      const splitInputM2 = screen.getByTestId(`split-input-${m2!.id}`) as HTMLInputElement;

      act(() => {
        splitInputM1.focus();
      });
      fireEvent.change(splitInputM1, { target: { value: '10' } });
      fireEvent.click(within(mathBar).getByRole('button', { name: '+' }));
      expect(splitInputM1.value).toBe('10+');
      fireEvent.change(splitInputM1, { target: { value: '10+11' } });

      expect(
        screen.getByTestId(`split-math-preview-${m1!.id}`).textContent?.replace(/\s+/g, ' '),
      ).toContain('21,00 €');

      // Remaining counter shows 51,00 - 21,00 = 30,00 € left
      expect(
        screen.getByTestId('split-exact-remaining').textContent?.replace(/\s+/g, ' '),
      ).toContain('30,00 €');

      // Fill remaining 30,00 for m2 and save
      fireEvent.change(splitInputM2, { target: { value: '30' } });
      expect(
        screen.getByTestId('split-exact-remaining').textContent?.replace(/\s+/g, ' '),
      ).toContain('0,00 €');

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Nákup potravín' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const afterWs = await repo.getTripWorkspace(created.trip.id);
      expect(afterWs.expenses).toHaveLength(1);
      expect(afterWs.expenses[0]!.baseAmountMinor).toBe(5100);
      expect(afterWs.expenses[0]!.splitsBaseMinorUnits).toEqual({
        [m1!.id]: 2100,
        [m2!.id]: 3000,
      });
    });
  });

  describe('ExpenseFormView — Percentage, Shares & Multi-Currency Revolut Card Override', () => {
    it('auto-initializes Percentage mode evenly, validates live 100 % sum, rejects 90 %, and saves 34/33/33 %', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_pct' });
      const created = await repo.createTrip({
        name: 'Výlet Praha',
        baseCurrency: 'EUR',
        creatorNickname: 'Člen 1',
        initialMemberNames: ['Člen 2', 'Člen 3'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [m1, m2, m3] = ws.members;

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'sk', onSaved });

      await waitFor(() => {
        expect(screen.getByTestId('split-mode-percentage')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Ubytovanie apartmán' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '100' },
      });

      // Switch to Percentage % -> auto-initializes 33.34 / 33.33 / 33.33 -> Súčet: 100 % / 100 %
      fireEvent.click(screen.getByTestId('split-mode-percentage'));
      expect((screen.getByTestId(`split-input-${m1!.id}`) as HTMLInputElement).value).toBe('33.34');
      expect((screen.getByTestId(`split-input-${m2!.id}`) as HTMLInputElement).value).toBe('33.33');
      expect((screen.getByTestId(`split-input-${m3!.id}`) as HTMLInputElement).value).toBe('33.33');
      expect(screen.getByTestId('split-percentage-total')).toHaveTextContent(
        'Súčet: 100 % / 100 %',
      );

      // Set invalid 30 / 30 / 30 = 90 % -> blocked on submit!
      fireEvent.change(screen.getByTestId(`split-input-${m1!.id}`), { target: { value: '30' } });
      fireEvent.change(screen.getByTestId(`split-input-${m2!.id}`), { target: { value: '30' } });
      fireEvent.change(screen.getByTestId(`split-input-${m3!.id}`), { target: { value: '30' } });
      expect(screen.getByTestId('split-percentage-total')).toHaveTextContent('Súčet: 90 % / 100 %');

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      expect(screen.getByTestId('expense-form-error')).toHaveTextContent(/90 %/);
      expect(onSaved).not.toHaveBeenCalled();

      // Fix to 34 / 33 / 33 = 100 % -> submits cleanly!
      fireEvent.change(screen.getByTestId(`split-input-${m1!.id}`), { target: { value: '34' } });
      fireEvent.change(screen.getByTestId(`split-input-${m2!.id}`), { target: { value: '33' } });
      fireEvent.change(screen.getByTestId(`split-input-${m3!.id}`), { target: { value: '33' } });
      expect(screen.getByTestId('split-percentage-total')).toHaveTextContent(
        'Súčet: 100 % / 100 %',
      );

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const afterWs = await repo.getTripWorkspace(created.trip.id);
      expect(afterWs.expenses[0]!.splitMode).toBe('percentage');
      expect(afterWs.expenses[0]!.splitsBaseMinorUnits).toEqual({
        [m1!.id]: 3400,
        [m2!.id]: 3300,
        [m3!.id]: 3300,
      });
    });

    it('supports Shares mode and Multi-Currency (PLN -> EUR) manual Revolut card charge override', async () => {
      const todayIso = clampFutureExpenseDate(
        getTodayLocalIsoDate(),
        new Date().toISOString().slice(0, 10),
      );
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          amount: 1,
          base: 'PLN',
          date: todayIso,
          rates: { EUR: 0.2315 },
        }),
      } as Response);

      const repo = createLocalRepository({ uidOverride: 'uid_fx' });
      const created = await repo.createTrip({
        name: 'Zakopane Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Osoba A',
        initialMemberNames: ['Osoba B', 'Osoba C'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [mA, mB, mC] = ws.members;

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'en', onSaved });

      await waitFor(() => {
        expect(screen.getByTestId('expense-currency-select')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Dinner in Zakopane' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '200' },
      });
      fireEvent.change(screen.getByTestId('expense-currency-select'), {
        target: { value: 'PLN' },
      });

      // FX override panel appears & fetches ECB rate (200 * 0.2315 = €46.30)
      const fxPanel = await screen.findByTestId('fx-override-panel');
      await waitFor(() => {
        expect(fxPanel).toHaveTextContent(/0\.2315/);
        expect(screen.getByTestId('fx-converted-preview')).toHaveTextContent('€46.30');
      });

      // Override with exact Revolut card charge: €47.20
      fireEvent.click(screen.getByTestId('fx-mode-manual-base'));
      fireEvent.change(screen.getByTestId('expense-fx-base-amount-input'), {
        target: { value: '47.20' },
      });
      expect(screen.getByTestId('fx-converted-preview')).toHaveTextContent('€47.20');

      // Switch to Shares mode (`2 : 1 : 1` -> €23.60 / €11.80 / €11.80)
      fireEvent.click(screen.getByTestId('split-mode-shares'));
      fireEvent.change(screen.getByTestId(`split-input-${mA!.id}`), { target: { value: '2' } });
      fireEvent.change(screen.getByTestId(`split-input-${mB!.id}`), { target: { value: '1' } });
      fireEvent.change(screen.getByTestId(`split-input-${mC!.id}`), { target: { value: '1' } });

      expect(screen.getByTestId(`member-share-${mA!.id}`)).toHaveTextContent('€23.60');
      expect(screen.getByTestId(`member-share-${mB!.id}`)).toHaveTextContent('€11.80');
      expect(screen.getByTestId(`member-share-${mC!.id}`)).toHaveTextContent('€11.80');

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const savedWs = await repo.getTripWorkspace(created.trip.id);
      expect(savedWs.expenses).toHaveLength(1);
      const saved = savedWs.expenses[0]!;
      expect(saved.originalCurrency).toBe('PLN');
      expect(saved.originalAmountMinor).toBe(20000);
      expect(saved.baseAmountMinor).toBe(4720);
      expect(saved.fxRateSource).toBe('manual-base-amount');
      expect(saved.fxRateToBase).toBeCloseTo(0.236, 6);
      expect(saved.splitsBaseMinorUnits).toEqual({
        [mA!.id]: 2360,
        [mB!.id]: 1180,
        [mC!.id]: 1180,
      });
    });

    it('prompts for manual FX rate or card amount when uncached offline and converts 0-decimal HUF -> EUR cleanly', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline'));

      const repo = createLocalRepository({ uidOverride: 'uid_huf' });
      const created = await repo.createTrip({
        name: 'Budapest Weekend',
        baseCurrency: 'EUR',
        creatorNickname: 'Osoba 1',
        initialMemberNames: ['Osoba 2'],
      });

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'sk', onSaved });

      await waitFor(() => {
        expect(screen.getByTestId('expense-currency-select')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Kúpele Budapešť' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '10000' },
      });
      fireEvent.change(screen.getByTestId('expense-currency-select'), {
        target: { value: 'HUF' },
      });

      // Shows offline uncached prompt and blocks submission until user enters manual rate/base
      await waitFor(() => {
        expect(screen.getByTestId('fx-offline-uncached-alert')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      expect(screen.getByTestId('expense-form-error')).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();

      // Switch to `Vlastný kurz` (10000 HUF * 0.0025 = 25.00 EUR -> 2500 minor units)
      fireEvent.click(screen.getByTestId('fx-mode-manual-rate'));
      fireEvent.change(screen.getByTestId('expense-fx-rate-input'), {
        target: { value: '0,0025' },
      });

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const savedWs = await repo.getTripWorkspace(created.trip.id);
      const saved = savedWs.expenses[0]!;
      expect(saved.originalCurrency).toBe('HUF');
      expect(saved.originalAmountMinor).toBe(10000);
      expect(saved.baseAmountMinor).toBe(2500);
      expect(saved.fxRateSource).toBe('manual-rate');
    });
  });

  describe('ExpenseFormView — Offline Outbox Queueing, Czech Locale & PIN-Locked Creator Edit Guard', () => {
    it('queues expense into IndexedDB Outbox when offline (in Czech locale) and drains on reconnect', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_offline' });
      const created = await repo.createTrip({
        name: 'Krkonoše 2027',
        baseCurrency: 'CZK',
        creatorNickname: 'Honza',
        initialMemberNames: ['Klára'],
      });

      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: false,
      });

      const onSaved = vi.fn();
      renderExpenseForm({ repo, tripId: created.trip.id, locale: 'cs', onSaved });

      await waitFor(() => {
        expect(screen.getByText('Nový výdaj')).toBeInTheDocument();
      });

      act(() => {
        window.dispatchEvent(new Event('offline'));
      });

      expect(screen.getByTestId('expense-offline-save-hint')).toHaveTextContent(/offline/i);

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Oběd na boudě' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '450' },
      });

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      // Verify queued in IndexedDB Outbox while server backing store still has 0 committed expenses
      const queued = await getOutboxMutationsForTrip(created.trip.id);
      expect(queued).toHaveLength(1);
      expect(queued[0]!.opType).toBe('create');
      expect(queued[0]!.baseRevision).toBe(0);
      expect(queued[0]!.proposedExpense.baseAmountMinor).toBe(45000);

      const serverWsWhileOffline = await repo.getTripWorkspace(created.trip.id);
      expect(serverWsWhileOffline.expenses).toHaveLength(0);
    });

    it('blocks non-owner non-admin from editing a PIN-locked creator expense while allowing owner/admin edits', async () => {
      let activeUid = 'uid_admin_creator';
      const repo = createLocalRepository({ getUid: () => activeUid });

      const created = await repo.createTrip({
        name: 'PIN Lock Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Admin Osoba',
        initialMemberNames: ['Zamknutá Osoba', 'Bežná Osoba'],
      });

      const wsInitial = await repo.getTripWorkspace(created.trip.id);
      const lockedMember = wsInitial.members.find((m) => m.nickname === 'Zamknutá Osoba')!;
      const regularMember = wsInitial.members.find((m) => m.nickname === 'Bežná Osoba')!;

      // Join & enable PIN lock on `lockedMember` (`uid_locked_owner`)
      activeUid = 'uid_locked_owner';
      await repo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: lockedMember.id,
      });
      await repo.setOrVerifyMemberPin({
        tripId: created.trip.id,
        memberId: lockedMember.id,
        mode: 'set',
        pin: '2580',
      });

      // Join `regularMember` (`uid_regular_other`)
      activeUid = 'uid_regular_other';
      await repo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: regularMember.id,
      });

      const lockedExpense: Expense = {
        id: 'exp_locked_1',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Skipass zamknutý',
        payerMemberId: lockedMember.id,
        originalAmountMinor: 8000,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 8000,
        splitMode: 'equal',
        splitInputs: { [lockedMember.id]: 1, [regularMember.id]: 1 },
        splitsBaseMinorUnits: { [lockedMember.id]: 4000, [regularMember.id]: 4000 },
        expenseDate: '2026-11-29',
        revision: 1,
        createdAtIso: '2026-11-29T09:00:00.000Z',
        updatedAtIso: '2026-11-29T09:00:00.000Z',
        createdByMemberId: lockedMember.id,
        createdByUid: 'uid_locked_owner',
        updatedByMemberId: lockedMember.id,
        updatedByUid: 'uid_locked_owner',
        isDeleted: false,
      };
      await repo.seedServerExpenseForSync(lockedExpense);

      // 1. Regular non-owner (`uid_regular_other`) opens edit form -> read-only banner & disabled Save!
      const onSavedBlocked = vi.fn();
      const { unmount } = renderExpenseForm({
        repo,
        tripId: created.trip.id,
        editingExpense: lockedExpense,
        onSaved: onSavedBlocked,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-pin-lock-banner')).toBeInTheDocument();
      });
      const submitBtnBlocked = screen.getByTestId('submit-expense-btn');
      expect(submitBtnBlocked).toBeDisabled();
      fireEvent.click(submitBtnBlocked);
      expect(onSavedBlocked).not.toHaveBeenCalled();
      expect(await getOutboxMutationsForTrip(created.trip.id)).toHaveLength(0);

      unmount();

      // 2. Owner (`uid_locked_owner`) opens edit form -> no lock banner, can update to revision 2!
      activeUid = 'uid_locked_owner';
      const onSavedOwner = vi.fn();
      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        editingExpense: lockedExpense,
        onSaved: onSavedOwner,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-description-input')).toHaveValue('Skipass zamknutý');
      });
      expect(screen.queryByTestId('expense-pin-lock-banner')).not.toBeInTheDocument();
      expect(screen.getByTestId('submit-expense-btn')).not.toBeDisabled();

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Skipass upravený vlastníkom' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSavedOwner).toHaveBeenCalledTimes(1);
      });

      const wsAfterOwnerEdit = await repo.getTripWorkspace(created.trip.id);
      const updatedExp = wsAfterOwnerEdit.expenses.find((e) => e.id === 'exp_locked_1')!;
      expect(updatedExp.description).toBe('Skipass upravený vlastníkom');
      expect(updatedExp.revision).toBe(2);
    });
  });

  describe('Phase 3 Audit #3 Regressions — StrictMode FX, 0-Minor Percentage Re-Edit, Archived Members & Conflict Guard', () => {
    it('preserves seeded auto-ecb rate offline under <StrictMode> without double-mount overwrite AND fetches real ECB rate when switching manual-rate -> auto-ecb', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_strict_fx' });
      const created = await repo.createTrip({
        name: 'StrictMode FX Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [m1, m2] = ws.members;

      // 1. Offline re-edit of an `auto-ecb` historical expense under <StrictMode>
      const offlineFetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new TypeError('Offline'));

      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: false,
      });

      const seededAutoEcbExpense: Expense = {
        id: 'exp_auto_ecb_1',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Obed Krakov',
        payerMemberId: m1!.id,
        originalAmountMinor: 10000,
        originalCurrency: 'PLN',
        fxRateToBase: 0.2325,
        fxRateSource: 'auto-ecb',
        baseAmountMinor: 2325,
        splitMode: 'equal',
        splitInputs: { [m1!.id]: 1, [m2!.id]: 1 },
        splitsBaseMinorUnits: { [m1!.id]: 1163, [m2!.id]: 1162 },
        expenseDate: '2026-11-20',
        revision: 1,
        createdAtIso: '2026-11-20T12:00:00.000Z',
        updatedAtIso: '2026-11-20T12:00:00.000Z',
        createdByMemberId: m1!.id,
        createdByUid: 'uid_strict_fx',
        updatedByMemberId: m1!.id,
        updatedByUid: 'uid_strict_fx',
        isDeleted: false,
      };
      await repo.seedServerExpenseForSync(seededAutoEcbExpense);

      const onSavedAuto = vi.fn();
      const { unmount: unmountAuto } = renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'en',
        editingExpense: seededAutoEcbExpense,
        strictMode: true,
        onSaved: onSavedAuto,
      });

      await waitFor(() => {
        expect(screen.getByTestId('fx-override-panel')).toHaveTextContent(/0\.2325/);
      });
      expect(screen.queryByTestId('fx-offline-uncached-alert')).not.toBeInTheDocument();
      expect(offlineFetchSpy).not.toHaveBeenCalled();

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Obed Krakov (upravený názov)' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSavedAuto).toHaveBeenCalledTimes(1);
      });
      const queuedAuto = await getOutboxMutationsForTrip(created.trip.id);
      expect(queuedAuto).toHaveLength(1);
      expect(queuedAuto[0]!.proposedExpense.fxRateSource).toBe('auto-ecb');
      expect(queuedAuto[0]!.proposedExpense.fxRateToBase).toBe(0.2325);
      expect(queuedAuto[0]!.proposedExpense.baseAmountMinor).toBe(2325);

      unmountAuto();
      vi.restoreAllMocks();

      // 2. Re-editing a `manual-rate` expense under <StrictMode> and switching to `auto-ecb` fetches real ECB rate
      Object.defineProperty(window.navigator, 'onLine', {
        configurable: true,
        value: true,
      });

      const liveEcbFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            amount: 1,
            base: 'PLN',
            date: '2026-11-20',
            rates: { EUR: 0.2315 },
          }),
      } as Response);

      const manualRateExpense: Expense = {
        id: 'exp_manual_fx_1',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Taxi Zakopane',
        payerMemberId: m1!.id,
        originalAmountMinor: 10000,
        originalCurrency: 'PLN',
        fxRateToBase: 0.25,
        fxRateSource: 'manual-rate',
        baseAmountMinor: 2500,
        splitMode: 'equal',
        splitInputs: { [m1!.id]: 1, [m2!.id]: 1 },
        splitsBaseMinorUnits: { [m1!.id]: 1250, [m2!.id]: 1250 },
        expenseDate: '2026-11-20',
        revision: 1,
        createdAtIso: '2026-11-20T14:00:00.000Z',
        updatedAtIso: '2026-11-20T14:00:00.000Z',
        createdByMemberId: m1!.id,
        createdByUid: 'uid_strict_fx',
        updatedByMemberId: m1!.id,
        updatedByUid: 'uid_strict_fx',
        isDeleted: false,
      };
      await repo.seedServerExpenseForSync(manualRateExpense);

      const onSavedManualSwitch = vi.fn();
      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'en',
        editingExpense: manualRateExpense,
        strictMode: true,
        onSaved: onSavedManualSwitch,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-fx-rate-input')).toHaveValue('0.25');
      });
      // No background ECB fetch while staying in manual-rate mode
      expect(liveEcbFetch).not.toHaveBeenCalled();

      // Switch to `ECB automatic` -> MUST fetch real ECB rate (0.2315 -> €23.15), never mislabeling 0.25!
      fireEvent.click(screen.getByTestId('fx-mode-auto-ecb'));

      await waitFor(() => {
        expect(liveEcbFetch).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('fx-override-panel')).toHaveTextContent(/0\.2315/);
        expect(screen.getByTestId('fx-converted-preview')).toHaveTextContent('€23.15');
      });

      fireEvent.click(screen.getByTestId('submit-expense-btn'));
      await waitFor(() => {
        expect(onSavedManualSwitch).toHaveBeenCalledTimes(1);
      });

      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      const updatedManual = wsFinal.expenses.find((e) => e.id === 'exp_manual_fx_1')!;
      expect(updatedManual.fxRateSource).toBe('auto-ecb');
      expect(updatedManual.fxRateToBase).toBe(0.2315);
      expect(updatedManual.baseAmountMinor).toBe(2315);
    });

    it('keeps both participants checked (100% total) when re-editing a 90% / 10% 1 HUF expense with a 0-minor-unit share', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_tiny_huf' });
      const created = await repo.createTrip({
        name: 'Balaton HUF',
        baseCurrency: 'HUF',
        creatorNickname: 'Osoba 1',
        initialMemberNames: ['Osoba 2'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [m1, m2] = ws.members;

      const tinyHufExpense: Expense = {
        id: 'exp_1_huf_pct',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Zaokrúhlenie 1 HUF',
        payerMemberId: m1!.id,
        originalAmountMinor: 1,
        originalCurrency: 'HUF',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 1,
        splitMode: 'percentage',
        splitInputs: { [m1!.id]: 90, [m2!.id]: 10 },
        splitsBaseMinorUnits: { [m1!.id]: 1, [m2!.id]: 0 },
        expenseDate: '2026-11-25',
        revision: 1,
        createdAtIso: '2026-11-25T10:00:00.000Z',
        updatedAtIso: '2026-11-25T10:00:00.000Z',
        createdByMemberId: m1!.id,
        createdByUid: 'uid_tiny_huf',
        updatedByMemberId: m1!.id,
        updatedByUid: 'uid_tiny_huf',
        isDeleted: false,
      };
      await repo.seedServerExpenseForSync(tinyHufExpense);

      const onSaved = vi.fn();
      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'sk',
        editingExpense: tinyHufExpense,
        strictMode: true,
        onSaved,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`member-check-${m1!.id}`)).toHaveAttribute('aria-checked', 'true');
      });
      expect(screen.getByTestId(`member-check-${m2!.id}`)).toHaveAttribute('aria-checked', 'true');
      expect((screen.getByTestId(`split-input-${m1!.id}`) as HTMLInputElement).value).toBe('90');
      expect((screen.getByTestId(`split-input-${m2!.id}`) as HTMLInputElement).value).toBe('10');
      expect(screen.getByTestId('split-percentage-total')).toHaveTextContent(
        'Súčet: 100 % / 100 %',
      );

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Zaokrúhlenie 1 HUF upravené' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const wsAfter = await repo.getTripWorkspace(created.trip.id);
      const saved = wsAfter.expenses.find((e) => e.id === 'exp_1_huf_pct')!;
      expect(saved.splitInputs).toEqual({ [m1!.id]: 90, [m2!.id]: 10 });
      expect(saved.splitsBaseMinorUnits).toEqual({ [m1!.id]: 1, [m2!.id]: 0 });
    });

    it('preserves archived participants (via workspace.allMembers) when re-editing historical expenses and hides them on new expenses', async () => {
      const baseRepo = createLocalRepository({ uidOverride: 'uid_arch' });
      const created = await baseRepo.createTrip({
        name: 'Archív Výlet',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin', 'Bývalý Člen'],
      });
      const initialWs = await baseRepo.getTripWorkspace(created.trip.id);
      const mAdam = initialWs.members.find((m) => m.nickname === 'Adam')!;
      const mMartin = initialWs.members.find((m) => m.nickname === 'Martin')!;
      const mArchivedRaw = initialWs.members.find((m) => m.nickname === 'Bývalý Člen')!;

      // Archive `Bývalý Člen` in localRepository via mergeMembers so `tripMembers` stores `isArchived: true`
      await baseRepo.mergeMembers(created.trip.id, mArchivedRaw.id, mAdam.id);
      const archivedSnapshot = { ...mArchivedRaw, isArchived: true };

      // Ensure `allMembers` includes `archivedSnapshot` while `members` contains only active `!isArchived`
      const repoWithAllMembers: TripRepository = {
        ...baseRepo,
        mode: baseRepo.mode,
        async getTripWorkspace(tripId: string) {
          const ws = await baseRepo.getTripWorkspace(tripId);
          const allMembers = ws.allMembers?.some((m) => m.id === archivedSnapshot.id)
            ? ws.allMembers
            : [...ws.members, archivedSnapshot];
          return {
            ...ws,
            members: ws.members.filter((m) => !m.isArchived),
            allMembers,
          };
        },
      };

      const historicalWithArchived: Expense = {
        id: 'exp_with_archived',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Historická večera s bývalým členom',
        payerMemberId: mArchivedRaw.id,
        originalAmountMinor: 3000,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 3000,
        splitMode: 'equal',
        splitInputs: { [mAdam.id]: 1, [mMartin.id]: 1, [mArchivedRaw.id]: 1 },
        splitsBaseMinorUnits: {
          [mAdam.id]: 1000,
          [mMartin.id]: 1000,
          [mArchivedRaw.id]: 1000,
        },
        expenseDate: '2026-11-22',
        revision: 1,
        createdAtIso: '2026-11-22T18:00:00.000Z',
        updatedAtIso: '2026-11-22T18:00:00.000Z',
        createdByMemberId: mAdam.id,
        createdByUid: 'uid_arch',
        updatedByMemberId: mAdam.id,
        updatedByUid: 'uid_arch',
        isDeleted: false,
      };
      await repoWithAllMembers.seedServerExpenseForSync(historicalWithArchived);

      // 1. Re-editing historical expense preserves archived payer AND archived participant!
      const onSavedEdit = vi.fn();
      const { unmount } = renderExpenseForm({
        repo: repoWithAllMembers,
        tripId: created.trip.id,
        locale: 'sk',
        editingExpense: historicalWithArchived,
        strictMode: true,
        onSaved: onSavedEdit,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`member-check-${mArchivedRaw.id}`)).toHaveAttribute(
          'aria-checked',
          'true',
        );
      });
      expect(screen.getByTestId(`member-row-${mArchivedRaw.id}`)).toHaveTextContent('Bývalý Člen');
      expect((screen.getByTestId('expense-payer-select') as HTMLSelectElement).value).toBe(
        mArchivedRaw.id,
      );

      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Historická večera (upravená)' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSavedEdit).toHaveBeenCalledTimes(1);
      });

      const wsAfterReEdit = await repoWithAllMembers.getTripWorkspace(created.trip.id);
      const savedHist = wsAfterReEdit.expenses.find((e) => e.id === 'exp_with_archived')!;
      expect(savedHist.payerMemberId).toBe(mArchivedRaw.id);
      expect(savedHist.splitsBaseMinorUnits).toEqual({
        [mAdam.id]: 1000,
        [mMartin.id]: 1000,
        [mArchivedRaw.id]: 1000,
      });

      unmount();

      // 2. Creating a NEW expense hides the archived member!
      renderExpenseForm({
        repo: repoWithAllMembers,
        tripId: created.trip.id,
        locale: 'sk',
        editingExpense: null,
      });

      await waitFor(() => {
        expect(screen.getByTestId(`member-check-${mAdam.id}`)).toBeInTheDocument();
      });
      expect(screen.queryByTestId(`member-check-${mArchivedRaw.id}`)).not.toBeInTheDocument();
    });

    it('disables Save and renders localized conflict banner opening ConflictReviewModal when editingExpense has an unresolved conflict', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_conflict_guard' });
      const created = await repo.createTrip({
        name: 'Konflikt Výlet',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      const ws = await repo.getTripWorkspace(created.trip.id);
      const [m1, m2] = ws.members;

      const serverExp: Expense = {
        id: 'exp_conflicted_1',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Serverová verzia',
        payerMemberId: m1!.id,
        originalAmountMinor: 4000,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 4000,
        splitMode: 'equal',
        splitInputs: { [m1!.id]: 1, [m2!.id]: 1 },
        splitsBaseMinorUnits: { [m1!.id]: 2000, [m2!.id]: 2000 },
        expenseDate: '2026-11-28',
        revision: 2,
        createdAtIso: '2026-11-28T10:00:00.000Z',
        updatedAtIso: '2026-11-28T11:00:00.000Z',
        createdByMemberId: m1!.id,
        createdByUid: 'uid_conflict_guard',
        updatedByMemberId: m2!.id,
        updatedByUid: 'uid_other',
        isDeleted: false,
      };
      await repo.seedServerExpenseForSync(serverExp);

      const queued = await enqueueOutboxMutation({
        tripId: created.trip.id,
        expenseId: serverExp.id,
        opType: 'update',
        baseRevision: 1,
        baseSnapshot: { ...serverExp, revision: 1 },
        proposedExpense: { ...serverExp, description: 'Moja offline verzia', revision: 2 },
      });
      await markOutboxConflict(queued!.opId, serverExp);

      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'sk',
        editingExpense: serverExp,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-conflict-banner')).toBeInTheDocument();
      });
      expect(screen.getByTestId('submit-expense-btn')).toBeDisabled();

      fireEvent.click(screen.getByTestId('expense-open-conflict-modal-btn'));
      expect(screen.getByTestId('conflict-modal-open-probe')).toHaveTextContent('true');
    });

    it('fails closed on missing or archived PIN-locked creators for non-admin non-owners', async () => {
      let activeUid = 'uid_admin_host';
      const baseRepo = createLocalRepository({ getUid: () => activeUid });
      const created = await baseRepo.createTrip({
        name: 'Fail Closed PIN Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Admin Host',
        initialMemberNames: ['Bežný Člen'],
      });
      const wsInit = await baseRepo.getTripWorkspace(created.trip.id);
      const regular = wsInit.members.find((m) => m.nickname === 'Bežný Člen')!;

      activeUid = 'uid_regular_member';
      await baseRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: regular.id,
      });

      const unknownCreatorExpense: Expense = {
        id: 'exp_missing_creator',
        tripId: created.trip.id,
        type: 'expense',
        description: 'Výdavok neznámeho autora',
        payerMemberId: regular.id,
        originalAmountMinor: 1500,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 1500,
        splitMode: 'equal',
        splitInputs: { [regular.id]: 1 },
        splitsBaseMinorUnits: { [regular.id]: 1500 },
        expenseDate: '2026-11-28',
        revision: 1,
        createdAtIso: '2026-11-28T09:00:00.000Z',
        updatedAtIso: '2026-11-28T09:00:00.000Z',
        createdByMemberId: 'mem_nonexistent_archived_locked',
        createdByUid: 'uid_someone_else',
        updatedByMemberId: regular.id,
        updatedByUid: 'uid_someone_else',
        isDeleted: false,
      };

      renderExpenseForm({
        repo: baseRepo,
        tripId: created.trip.id,
        locale: 'sk',
        editingExpense: unknownCreatorExpense,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-pin-lock-banner')).toBeInTheDocument();
      });
      expect(screen.getByTestId('submit-expense-btn')).toBeDisabled();
    });

    it('supports Save + next batch entry (distinct expenseIds, preserved payer/date/participants, Done label, and 1-tap Reset)', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_batch_entry' });
      const created = await repo.createTrip({
        name: 'Batch Entry Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin', 'Jana'],
      });
      const ws0 = await repo.getTripWorkspace(created.trip.id);
      const martin = ws0.members.find((m) => m.nickname === 'Martin')!;
      const jana = ws0.members.find((m) => m.nickname === 'Jana')!;

      const onSaved = vi.fn();
      const onCancel = vi.fn();
      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'sk',
        onSaved,
        onCancel,
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-sticky-footer')).toBeInTheDocument();
      });
      expect(screen.getByTestId('cancel-expense-btn')).toHaveTextContent('Zrušiť');

      // Customize Payer -> Martin, Date -> 2026-11-22, uncheck Jana
      fireEvent.change(screen.getByTestId('expense-payer-select'), {
        target: { value: martin.id },
      });
      fireEvent.change(screen.getByTestId('expense-date-input'), {
        target: { value: '2026-11-22' },
      });
      fireEvent.click(screen.getByTestId(`member-check-${jana.id}`));

      // Receipt #1 via "Uložiť + ďalší"
      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Parkovanie Štrbské Pleso' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '12' },
      });
      fireEvent.click(screen.getByTestId('submit-and-next-expense-btn'));

      const banner = await screen.findByTestId('expense-batch-saved-banner');
      expect(banner).toHaveTextContent('Parkovanie Štrbské Pleso');
      expect(onSaved).not.toHaveBeenCalled();

      // Description & Amount cleared, while Payer, Date, and unchecked Jana stayed prefilled!
      expect(screen.getByTestId('expense-description-input')).toHaveValue('');
      expect(screen.getByTestId('expense-amount-input')).toHaveValue('');
      expect(screen.getByTestId('expense-payer-select')).toHaveValue(martin.id);
      expect(screen.getByTestId('expense-date-input')).toHaveValue('2026-11-22');
      expect(screen.getByTestId(`member-check-${jana.id}`)).toHaveAttribute(
        'aria-checked',
        'false',
      );
      // Top exit button shows "Hotovo" while blank so user knows previous save won't be lost
      expect(screen.getByTestId('cancel-expense-btn')).toHaveTextContent('Hotovo');

      // Receipt #2 via primary "Uložiť výdavok" -> saves with a distinct ID and closes!
      fireEvent.change(screen.getByTestId('expense-description-input'), {
        target: { value: 'Obed chata' },
      });
      fireEvent.change(screen.getByTestId('expense-amount-input'), {
        target: { value: '38' },
      });
      fireEvent.click(screen.getByTestId('submit-expense-btn'));

      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const wsFinal = await repo.getTripWorkspace(created.trip.id);
      expect(wsFinal.expenses).toHaveLength(2);
      expect(wsFinal.expenses[0]?.id).not.toBe(wsFinal.expenses[1]?.id);
      expect(wsFinal.expenses.map((e) => e.description).sort()).toEqual([
        'Obed chata',
        'Parkovanie Štrbské Pleso',
      ]);
    });

    it('renders FxOverridePanel SegmentedControl with wrapping min-content buttons and 44px touch target floor', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            amount: 1,
            base: 'CZK',
            date: '2026-11-29',
            rates: { EUR: 0.0398 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      const repo = createLocalRepository({ uidOverride: 'uid_fx_seg_test' });
      const created = await repo.createTrip({
        name: 'FX Grid Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });

      renderExpenseForm({
        repo,
        tripId: created.trip.id,
        locale: 'sk',
      });

      await waitFor(() => {
        expect(screen.getByTestId('expense-currency-select')).toBeInTheDocument();
      });

      fireEvent.change(screen.getByTestId('expense-currency-select'), {
        target: { value: 'CZK' },
      });

      const panel = await screen.findByTestId('fx-override-panel');
      const radiogroup = panel.querySelector('[role="radiogroup"]');
      expect(radiogroup).not.toBeNull();
      expect(radiogroup?.className).toContain('flex-wrap');

      const radios = panel.querySelectorAll('[role="radio"]');
      expect(radios).toHaveLength(3);
      for (const radio of radios) {
        expect(radio.className).toContain('basis-[min-content]');
        expect(radio.className).toContain('grow');
        expect(radio.className).toContain('shrink');
        expect(radio.className).toContain('min-w-[44px]');
        expect(radio.className).toContain('max-w-full');
        expect(radio.className).toContain('min-h-[44px]');
      }
    });
  });
});
