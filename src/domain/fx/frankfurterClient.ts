/**
 * src/domain/fx/frankfurterClient.ts
 *
 * Historical & latest ECB reference FX resolver backed by Frankfurter API
 * (`api.frankfurter.dev` primary + `api.frankfurter.app` fallback) and IndexedDB cache.
 *
 * Security & privacy invariants (docs/SPEC.md §1, §3.2):
 * - Zero cookies / zero credentials (`credentials: 'omit'`)
 * - Zero URL/trip leak (`referrerPolicy: 'no-referrer'`)
 * - Bounded 5000ms AbortController timeout
 * - Bounded 16 KB response body read (`MAX_FX_RESPONSE_BYTES = 16_384`)
 * - Strict real UTC calendar date + 14-day ECB lookback anti-cache-pinning validation
 * - Strict `isSaneFxRate` (`0 < rate < 1_000_000`) validation on every network & cached rate
 * - Future `expenseDate` clamped to `today` (`YYYY-MM-DD`) so future receipts never HTTP 404
 */

import { cacheFxRate, getCachedFxRate, isSaneFxRate } from '../../storage/fxCache';
import { isSupportedCurrency } from '../math/currency';
import type { SupportedCurrency } from '../types';

export const FRANKFURTER_PRIMARY_BASE_URL = 'https://api.frankfurter.dev/v1';
export const FRANKFURTER_FALLBACK_BASE_URL = 'https://api.frankfurter.app';
export const DEFAULT_FX_TIMEOUT_MS = 5_000;
export const MAX_FX_RESPONSE_BYTES = 16_384;
export const MAX_ECB_LOOKBACK_DAYS = 14;

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_UTC_DAY = 86_400_000;

export type FxResolverErrorCode =
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_DATE'
  | 'INSANE_RATE'
  | 'NETWORK_OR_OFFLINE_UNCACHED';

export interface ResolveHistoricalFxRateParams {
  fromCurrency: SupportedCurrency;
  toCurrency: SupportedCurrency;
  expenseDate: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  todayDate?: string;
}

export type ResolveHistoricalFxRateSuccess =
  | {
      ok: true;
      rate: 1;
      rateDate: string;
      source: 'same-currency';
      fromCache: false;
      isApproximateOfflineFallback?: false;
    }
  | {
      ok: true;
      rate: number;
      rateDate: string;
      source: 'auto-ecb';
      fromCache: boolean;
      isApproximateOfflineFallback?: boolean;
    };

export interface ResolveHistoricalFxRateFailure {
  ok: false;
  code: FxResolverErrorCode;
  error: string;
}

export type ResolveHistoricalFxRateResult =
  | ResolveHistoricalFxRateSuccess
  | ResolveHistoricalFxRateFailure;

interface ParsedFrankfurterPayload {
  ok: true;
  rate: number;
  responseDate: string;
}

interface InvalidFrankfurterPayload {
  ok: false;
  code: 'INSANE_RATE' | 'MALFORMED_PAYLOAD';
  error: string;
}

type EndpointAttemptOutcome =
  | { kind: 'success'; rate: number; responseDate: string }
  | { kind: 'insane-rate'; error: string }
  | { kind: 'retryable-failure'; error: string }
  | { kind: 'non-retryable-http'; error: string };

/**
 * Parses a strict `YYYY-MM-DD` string into UTC midnight epoch ms, rejecting
 * non-strings, malformed formats, and non-existent calendar dates (e.g. `2026-02-31`).
 */
function parseUtcCalendarDateEpochMs(value: unknown): number | null {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) {
    return null;
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const utcDate = new Date(0);
  utcDate.setUTCFullYear(year, month - 1, day);
  utcDate.setUTCHours(0, 0, 0, 0);
  const epochMs = utcDate.getTime();
  if (!Number.isFinite(epochMs)) {
    return null;
  }
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }
  return epochMs;
}

export function isValidUtcCalendarDate(value: unknown): value is string {
  return parseUtcCalendarDateEpochMs(value) !== null;
}

function daysBetweenUtcDates(earlierIsoDate: string, laterIsoDate: string): number | null {
  const earlierMs = parseUtcCalendarDateEpochMs(earlierIsoDate);
  const laterMs = parseUtcCalendarDateEpochMs(laterIsoDate);
  if (earlierMs === null || laterMs === null) {
    return null;
  }
  return Math.round((laterMs - earlierMs) / MS_PER_UTC_DAY);
}

function getUtcTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function clampFutureExpenseDate(expenseDate: string, todayDate = getUtcTodayIsoDate()): string {
  return expenseDate > todayDate ? todayDate : expenseDate;
}

function parseFrankfurterJson(
  payload: unknown,
  toCurrency: SupportedCurrency,
  effectiveDate: string,
  resolvedToday: string,
): ParsedFrankfurterPayload | InvalidFrankfurterPayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: 'FX API returned a non-object JSON payload.',
    };
  }

  const record = payload as Record<string, unknown>;
  const ratesRaw = record['rates'];
  if (typeof ratesRaw !== 'object' || ratesRaw === null || Array.isArray(ratesRaw)) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: 'FX API payload is missing the rates map.',
    };
  }

  const rates = ratesRaw as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(rates, toCurrency)) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: `FX API payload did not include target currency ${toCurrency}.`,
    };
  }

  const rawRate = rates[toCurrency];
  if (typeof rawRate !== 'number' || !Number.isFinite(rawRate)) {
    return {
      ok: false,
      code: 'INSANE_RATE',
      error: `FX API returned a non-finite rate for ${toCurrency}.`,
    };
  }

  const rawAmount = record['amount'];
  let unitRate = rawRate;
  if (rawAmount !== undefined) {
    if (typeof rawAmount !== 'number' || !Number.isFinite(rawAmount) || rawAmount <= 0) {
      return {
        ok: false,
        code: 'INSANE_RATE',
        error: 'FX API returned an invalid base amount.',
      };
    }
    unitRate = rawRate / rawAmount;
  }

  if (!isSaneFxRate(unitRate)) {
    return {
      ok: false,
      code: 'INSANE_RATE',
      error: `FX rate (${String(unitRate)}) failed sanity bounds (0 < rate < 1,000,000).`,
    };
  }

  const rawDate = record['date'];
  if (typeof rawDate !== 'string' || !isValidUtcCalendarDate(rawDate)) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: 'FX API payload returned an invalid calendar date.',
    };
  }

  if (rawDate > effectiveDate || rawDate > resolvedToday) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: 'FX API payload returned a future date beyond the requested date.',
    };
  }

  const lookbackDays = daysBetweenUtcDates(rawDate, effectiveDate);
  if (lookbackDays === null || lookbackDays < 0 || lookbackDays > MAX_ECB_LOOKBACK_DAYS) {
    return {
      ok: false,
      code: 'MALFORMED_PAYLOAD',
      error: `FX API payload date (${rawDate}) fell outside the ${MAX_ECB_LOOKBACK_DAYS}-day ECB lookback window for ${effectiveDate}.`,
    };
  }

  return {
    ok: true,
    rate: unitRate,
    responseDate: rawDate,
  };
}

/**
 * Reads and parses a response body up to `MAX_FX_RESPONSE_BYTES` (`16_384` UTF-8 bytes),
 * checking `Content-Length` upfront and streaming via `response.body.getReader()` when
 * available (with clean bounded fallback to `response.text()` / `response.json()` for
 * lightweight test mocks). Aborts `controller` immediately on byte-cap overflow.
 */
async function readBoundedResponseJson(
  response: Response,
  controller: AbortController,
): Promise<{ ok: true; json: unknown } | InvalidFrankfurterPayload> {
  const contentLengthRaw =
    typeof response.headers?.get === 'function'
      ? response.headers.get('content-length')
      : null;
  if (contentLengthRaw !== null && contentLengthRaw.trim() !== '') {
    const declaredBytes = Number(contentLengthRaw);
    if (!Number.isFinite(declaredBytes) || declaredBytes < 0 || declaredBytes > MAX_FX_RESPONSE_BYTES) {
      controller.abort();
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: `FX endpoint Content-Length exceeded ${MAX_FX_RESPONSE_BYTES} bytes.`,
      };
    }
  }

  const encoder = new TextEncoder();

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined || value === null) continue;

        const chunkBytes =
          value instanceof Uint8Array
            ? value
            : typeof value === 'string'
              ? encoder.encode(value)
              : ArrayBuffer.isView(value)
                ? new Uint8Array(
                    (value as ArrayBufferView).buffer,
                    (value as ArrayBufferView).byteOffset,
                    (value as ArrayBufferView).byteLength,
                  )
                : new Uint8Array(value as ArrayBuffer);

        totalBytes += chunkBytes.byteLength;
        if (totalBytes > MAX_FX_RESPONSE_BYTES) {
          controller.abort();
          try {
            await reader.cancel();
          } catch {
            // Ignore stream cancellation error after abort
          }
          return {
            ok: false,
            code: 'MALFORMED_PAYLOAD',
            error: `FX endpoint response body exceeded ${MAX_FX_RESPONSE_BYTES} bytes.`,
          };
        }
        chunks.push(chunkBytes);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore reader lock release error
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder('utf-8', { fatal: false }).decode(merged);
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: 'FX endpoint returned malformed JSON.',
      };
    }
  }

  if (typeof response.text === 'function') {
    const text = await response.text();
    const byteLength = encoder.encode(text).byteLength;
    if (text.length > MAX_FX_RESPONSE_BYTES || byteLength > MAX_FX_RESPONSE_BYTES) {
      controller.abort();
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: `FX endpoint response body exceeded ${MAX_FX_RESPONSE_BYTES} bytes.`,
      };
    }
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: 'FX endpoint returned malformed JSON.',
      };
    }
  }

  if (typeof response.json === 'function') {
    let parsedJson: unknown;
    try {
      parsedJson = await response.json();
    } catch {
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: 'FX endpoint returned malformed JSON.',
      };
    }
    const serialized = JSON.stringify(parsedJson) ?? '';
    const byteLength = encoder.encode(serialized).byteLength;
    if (serialized.length > MAX_FX_RESPONSE_BYTES || byteLength > MAX_FX_RESPONSE_BYTES) {
      controller.abort();
      return {
        ok: false,
        code: 'MALFORMED_PAYLOAD',
        error: `FX endpoint response body exceeded ${MAX_FX_RESPONSE_BYTES} bytes.`,
      };
    }
    return { ok: true, json: parsedJson };
  }

  return {
    ok: false,
    code: 'MALFORMED_PAYLOAD',
    error: 'FX endpoint returned an unreadable response body.',
  };
}

async function fetchFromFrankfurterEndpoint(
  url: string,
  toCurrency: SupportedCurrency,
  effectiveDate: string,
  resolvedToday: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<EndpointAttemptOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetcher(url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status >= 500 || response.status === 429) {
        return {
          kind: 'retryable-failure',
          error: `FX endpoint returned HTTP ${response.status}.`,
        };
      }
      return {
        kind: 'non-retryable-http',
        error: `FX endpoint returned HTTP ${response.status}.`,
      };
    }

    const bodyResult = await readBoundedResponseJson(response, controller);
    if (!bodyResult.ok) {
      return {
        kind: 'retryable-failure',
        error: bodyResult.error,
      };
    }

    const parsed = parseFrankfurterJson(
      bodyResult.json,
      toCurrency,
      effectiveDate,
      resolvedToday,
    );
    if (!parsed.ok) {
      if (parsed.code === 'INSANE_RATE') {
        return {
          kind: 'insane-rate',
          error: parsed.error,
        };
      }
      return {
        kind: 'retryable-failure',
        error: parsed.error,
      };
    }

    return {
      kind: 'success',
      rate: parsed.rate,
      responseDate: parsed.responseDate,
    };
  } catch (err: unknown) {
    return {
      kind: 'retryable-failure',
      error: err instanceof Error && err.message ? err.message : 'FX network request failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function safeReadCachedFxRate(
  fromCurrency: SupportedCurrency,
  toCurrency: SupportedCurrency,
  rateDate?: string,
) {
  try {
    return await getCachedFxRate(fromCurrency, toCurrency, rateDate);
  } catch {
    return null;
  }
}

async function safeWriteCachedFxRate(
  fromCurrency: SupportedCurrency,
  toCurrency: SupportedCurrency,
  rateDate: string,
  rate: number,
): Promise<void> {
  try {
    await cacheFxRate({
      fromCurrency,
      toCurrency,
      rateDate,
      rate,
    });
  } catch {
    // Ignore IndexedDB quota/private-browsing write errors once rate is validated in memory
  }
}

/**
 * Resolves the historical ECB FX rate for `fromCurrency -> toCurrency` on `expenseDate`:
 *  1. Validates `expenseDate` as a real UTC calendar date (`YYYY-MM-DD`).
 *  2. Same-currency short-circuit (`rate: 1`, `source: 'same-currency'`).
 *  3. Clamps future `expenseDate` (`> today`) to `today`.
 *  4. Checks exact-date IndexedDB cache (`getCachedFxRate(from, to, effectiveDate)`) first.
 *  5. Queries `api.frankfurter.dev/v1/<date>` (falling back to `api.frankfurter.app/<date>`
 *     on network/timeout/5xx/malformed error) with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`,
 *     and a bounded 16 KB stream reader.
 *  6. Validates `isSaneFxRate(rate)` (`0 < rate < 1e6`) + 14-day ECB date bounds and caches write-through.
 *  7. On offline/network failure, falls back to the latest cached pair entry with
 *     `isApproximateOfflineFallback: true`, or returns `{ ok: false, error }` if uncached.
 */
export async function resolveHistoricalFxRate(
  params: ResolveHistoricalFxRateParams,
): Promise<ResolveHistoricalFxRateResult> {
  const {
    fromCurrency,
    toCurrency,
    expenseDate,
    fetchImpl,
    timeoutMs = DEFAULT_FX_TIMEOUT_MS,
    todayDate,
  } = params;

  if (!isSupportedCurrency(fromCurrency) || !isSupportedCurrency(toCurrency)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_CURRENCY',
      error: `Unsupported currency pair: ${String(fromCurrency)} -> ${String(toCurrency)}.`,
    };
  }

  if (typeof expenseDate !== 'string' || !ISO_DATE_REGEX.test(expenseDate) || !isValidUtcCalendarDate(expenseDate)) {
    return {
      ok: false,
      code: 'INVALID_DATE',
      error: 'Expense date must be a valid calendar date formatted as YYYY-MM-DD.',
    };
  }

  if (fromCurrency === toCurrency) {
    return {
      ok: true,
      rate: 1,
      rateDate: expenseDate,
      source: 'same-currency',
      fromCache: false,
    };
  }

  const resolvedToday =
    typeof todayDate === 'string' && ISO_DATE_REGEX.test(todayDate) && isValidUtcCalendarDate(todayDate)
      ? todayDate
      : getUtcTodayIsoDate();
  const effectiveDate = clampFutureExpenseDate(expenseDate, resolvedToday);

  // 1. Exact-date IndexedDB cache hit (instant zero-latency)
  const exactCached = await safeReadCachedFxRate(fromCurrency, toCurrency, effectiveDate);
  if (exactCached && isSaneFxRate(exactCached.rate)) {
    return {
      ok: true,
      rate: exactCached.rate,
      rateDate: exactCached.rateDate,
      source: 'auto-ecb',
      fromCache: true,
    };
  }

  // 2. Network fetch (primary `api.frankfurter.dev` -> fallback `api.frankfurter.app`)
  const fetcher: typeof fetch | null =
    fetchImpl ??
    (typeof globalThis.fetch === 'function'
      ? (input, init) => globalThis.fetch(input, init)
      : null);

  let lastNetworkError = 'Offline or FX service unavailable.';

  if (fetcher) {
    const encodedFrom = encodeURIComponent(fromCurrency);
    const encodedTo = encodeURIComponent(toCurrency);
    const primaryUrl = `${FRANKFURTER_PRIMARY_BASE_URL}/${effectiveDate}?base=${encodedFrom}&symbols=${encodedTo}`;
    const primaryOutcome = await fetchFromFrankfurterEndpoint(
      primaryUrl,
      toCurrency,
      effectiveDate,
      resolvedToday,
      fetcher,
      timeoutMs,
    );

    if (primaryOutcome.kind === 'success') {
      const resolvedRateDate = primaryOutcome.responseDate;
      await safeWriteCachedFxRate(fromCurrency, toCurrency, resolvedRateDate, primaryOutcome.rate);
      if (resolvedRateDate !== effectiveDate) {
        await safeWriteCachedFxRate(fromCurrency, toCurrency, effectiveDate, primaryOutcome.rate);
      }
      return {
        ok: true,
        rate: primaryOutcome.rate,
        rateDate: resolvedRateDate,
        source: 'auto-ecb',
        fromCache: false,
      };
    }

    if (primaryOutcome.kind === 'insane-rate') {
      return {
        ok: false,
        code: 'INSANE_RATE',
        error: primaryOutcome.error,
      };
    }

    lastNetworkError = primaryOutcome.error;

    if (primaryOutcome.kind === 'retryable-failure') {
      const fallbackUrl = `${FRANKFURTER_FALLBACK_BASE_URL}/${effectiveDate}?from=${encodedFrom}&to=${encodedTo}`;
      const fallbackOutcome = await fetchFromFrankfurterEndpoint(
        fallbackUrl,
        toCurrency,
        effectiveDate,
        resolvedToday,
        fetcher,
        timeoutMs,
      );

      if (fallbackOutcome.kind === 'success') {
        const resolvedRateDate = fallbackOutcome.responseDate;
        await safeWriteCachedFxRate(
          fromCurrency,
          toCurrency,
          resolvedRateDate,
          fallbackOutcome.rate,
        );
        if (resolvedRateDate !== effectiveDate) {
          await safeWriteCachedFxRate(
            fromCurrency,
            toCurrency,
            effectiveDate,
            fallbackOutcome.rate,
          );
        }
        return {
          ok: true,
          rate: fallbackOutcome.rate,
          rateDate: resolvedRateDate,
          source: 'auto-ecb',
          fromCache: false,
        };
      }

      if (fallbackOutcome.kind === 'insane-rate') {
        return {
          ok: false,
          code: 'INSANE_RATE',
          error: fallbackOutcome.error,
        };
      }

      lastNetworkError = fallbackOutcome.error;
    }
  }

  // 3. Offline / network error fallback: latest cached rate for this currency pair
  const latestPairCached = await safeReadCachedFxRate(fromCurrency, toCurrency);
  if (latestPairCached && isSaneFxRate(latestPairCached.rate)) {
    return {
      ok: true,
      rate: latestPairCached.rate,
      rateDate: latestPairCached.rateDate,
      source: 'auto-ecb',
      fromCache: true,
      isApproximateOfflineFallback: true,
    };
  }

  return {
    ok: false,
    code: 'NETWORK_OR_OFFLINE_UNCACHED',
    error: lastNetworkError,
  };
}
