/**
 * src/domain/math/currency.ts
 *
 * Currency-aware minor-unit conversion, formatting, and historical FX scaling
 * for RozdelMúdro v3 (supports 0-decimal HUF/JPY and 2-decimal EUR/CHF/CZK/PLN/GBP/USD).
 */

import { CURRENCY_DECIMALS, type Locale, type SupportedCurrency } from '../types';

export const MAX_MINOR_AMOUNT = 1_000_000_000;
export const MAX_FX_RATE = 1_000_000;

export type MathErrorCode =
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_NUMBER'
  | 'INVALID_MINOR_UNITS'
  | 'INVALID_FX_RATE'
  | 'FX_CONVERSION_OUT_OF_BOUNDS'
  | 'OVERFLOW'
  | 'NO_PARTICIPANTS'
  | 'DUPLICATE_PARTICIPANT'
  | 'INVALID_MEMBER_ID'
  | 'INVALID_SPLIT_MODE'
  | 'NEGATIVE_SPLIT_INPUT'
  | 'INVALID_SPLIT_INPUT'
  | 'EXACT_SUM_MISMATCH'
  | 'ZERO_TOTAL_SHARES'
  | 'PERCENTAGE_SUM_MISMATCH'
  | 'SPLIT_INVARIANT_VIOLATION'
  | 'INVALID_EXPENSE'
  | 'NON_ZERO_NET_BALANCE_SUM';

export class MathEngineError extends RangeError {
  public readonly code: MathErrorCode;

  constructor(code: MathErrorCode, message: string) {
    super(message);
    this.name = 'MathEngineError';
    this.code = code;
  }
}

const LOCALE_BCP47_MAP: Record<Locale, string> = {
  sk: 'sk-SK',
  cs: 'cs-CZ',
  en: 'en-US',
};

/**
 * Guards against prototype-pollution and Object.prototype method-shadowing keys
 * (`__proto__`, `constructor`, `prototype`, `toString`, `valueOf`, `hasOwnProperty`, etc.)
 * when building or indexing dynamic member maps.
 */
export function isForbiddenObjectKey(key: string): boolean {
  return key === '__proto__' || key === 'prototype' || key in Object.prototype;
}

/**
 * Runtime type guard verifying `currency` is an own key of `CURRENCY_DECIMALS`.
 */
export function isSupportedCurrency(currency: unknown): currency is SupportedCurrency {
  return typeof currency === 'string' && Object.prototype.hasOwnProperty.call(CURRENCY_DECIMALS, currency);
}

/**
 * Returns the number of minor-unit decimal places (`0` or `2`) for a supported currency.
 */
export function getCurrencyDecimals(currency: SupportedCurrency): 0 | 2 {
  if (!isSupportedCurrency(currency)) {
    throw new MathEngineError('UNSUPPORTED_CURRENCY', `Unsupported currency: ${String(currency)}`);
  }
  return CURRENCY_DECIMALS[currency];
}

/**
 * Converts a finite major-unit number (e.g. `12.5` EUR or `4500` HUF) into integer minor units.
 */
export function majorNumberToMinor(value: number, currency: SupportedCurrency): number {
  const decimals = getCurrencyDecimals(currency);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MathEngineError('INVALID_NUMBER', 'Major amount must be a finite number.');
  }

  const factor = Math.pow(10, decimals);
  const scaled = value * factor;
  if (!Number.isFinite(scaled) || Math.abs(scaled) > Number.MAX_SAFE_INTEGER) {
    throw new MathEngineError('OVERFLOW', 'Converted minor-unit value exceeds MAX_SAFE_INTEGER.');
  }

  // Eliminate IEEE-754 binary rounding artifacts such as 1.005 * 100 === 100.49999999999999
  const cleaned = Math.abs(scaled) < 1e12 ? Number(scaled.toPrecision(15)) : scaled;
  const rounded = Math.round(cleaned);
  if (!Number.isSafeInteger(rounded)) {
    throw new MathEngineError('OVERFLOW', 'Converted minor-unit value is not a safe integer.');
  }

  return rounded === 0 ? 0 : rounded;
}

/**
 * Converts safe integer minor units back into a major-unit number (`1250` EUR -> `12.5`, `4500` HUF -> `4500`).
 */
export function minorToMajorNumber(minor: number, currency: SupportedCurrency): number {
  const decimals = getCurrencyDecimals(currency);
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor)) {
    throw new MathEngineError('INVALID_MINOR_UNITS', 'Minor units must be a safe integer.');
  }

  if (decimals === 0) {
    return minor === 0 ? 0 : minor;
  }

  const major = minor / Math.pow(10, decimals);
  return major === 0 ? 0 : major;
}

/**
 * Formats safe integer minor units for UI display using `CURRENCY_DECIMALS` precision.
 */
export function formatMinorUnits(
  minor: number,
  currency: SupportedCurrency,
  locale: Locale | string = 'sk',
): string {
  const decimals = getCurrencyDecimals(currency);
  const major = minorToMajorNumber(minor, currency);

  const resolvedLocale = Object.prototype.hasOwnProperty.call(LOCALE_BCP47_MAP, locale)
    ? LOCALE_BCP47_MAP[locale as Locale]
    : locale;

  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat(resolvedLocale, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } catch {
    formatter = new Intl.NumberFormat('sk-SK', {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  return formatter.format(major);
}

/**
 * Converts positive integer minor units from `origCurrency` into `baseCurrency` minor units
 * using major-to-major `fxRateToBase`:
 *
 *   Math.round(origMinor * Math.pow(10, baseDec - origDec) * fxRateToBase)
 *
 * Enforces `origMinor > 0`, `0 < fxRateToBase < 1_000_000`, and `0 < result <= 1_000_000_000`.
 */
export function convertMinorUnitsWithFx(
  origMinor: number,
  origCurrency: SupportedCurrency,
  baseCurrency: SupportedCurrency,
  fxRateToBase: number,
): number {
  const origDec = getCurrencyDecimals(origCurrency);
  const baseDec = getCurrencyDecimals(baseCurrency);

  if (typeof origMinor !== 'number' || !Number.isSafeInteger(origMinor) || origMinor <= 0) {
    throw new MathEngineError(
      'INVALID_MINOR_UNITS',
      'Original minor-unit amount must be a positive safe integer.',
    );
  }

  if (
    typeof fxRateToBase !== 'number' ||
    !Number.isFinite(fxRateToBase) ||
    fxRateToBase <= 0 ||
    fxRateToBase >= MAX_FX_RATE
  ) {
    throw new MathEngineError(
      'INVALID_FX_RATE',
      `FX rate must be finite and strictly within (0, ${MAX_FX_RATE}).`,
    );
  }

  const decimalShift = Math.pow(10, baseDec - origDec);
  const rawConverted = origMinor * decimalShift * fxRateToBase;
  if (!Number.isFinite(rawConverted)) {
    throw new MathEngineError('FX_CONVERSION_OUT_OF_BOUNDS', 'FX conversion overflowed.');
  }

  // Eliminate IEEE-754 binary rounding artifacts such as 100 * 1.145 === 114.49999999999999
  const cleanedConverted =
    Math.abs(rawConverted) < 1e12 ? Number(rawConverted.toPrecision(15)) : rawConverted;
  const convertedMinor = Math.round(cleanedConverted);
  if (
    !Number.isSafeInteger(convertedMinor) ||
    convertedMinor <= 0 ||
    convertedMinor > MAX_MINOR_AMOUNT
  ) {
    throw new MathEngineError(
      'FX_CONVERSION_OUT_OF_BOUNDS',
      `Converted base amount (${convertedMinor}) must be within 1..${MAX_MINOR_AMOUNT} minor units.`,
    );
  }

  return convertedMinor;
}
