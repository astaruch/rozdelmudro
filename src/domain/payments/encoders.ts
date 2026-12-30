/**
 * src/domain/payments/encoders.ts
 *
 * Hardened offline payment payload encoders & deep-link builders:
 *  - Slovak SBA `PAY by square` (LZMA + CRC32 + base32hex via `bysquare`)
 *  - Czech ČBA `QR Platba` (`SPD*1.0*`)
 *  - European EPC SEPA Credit Transfer QR (`BCD` v002 — strictly EUR-only)
 *  - Revolut `revolut.me` deep link (`?currency=<ISO>&amount=<isoMinor>&note=<encoded>`, injection-hardened)
 *  - Swiss TWINT `+41` phone & CHF conversion helper
 *  - Offline SVG QR renderer (`qrcode`)
 */
import { encode as bysquareEncode, PaymentOptions } from 'bysquare';
import QRCode from 'qrcode';
import { CURRENCY_DECIMALS, type SupportedCurrency } from '../types';
import {
  sliceUtf16Safe,
  sliceUtf8ByteSafe,
  stripLoneSurrogates,
  transliterateToAscii,
  utf8ByteLength,
  validateAndNormalizeBic,
  validateAndNormalizeIban,
  validateRevtag,
  validateTwintPhone,
} from './validators';

/** EEA SEPA member countries where BIC is optional in EPC069-12 v002 */
const EEA_SEPA_COUNTRIES = new Set<string>([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI',
  'FR', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU',
  'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

/** Non-EEA SEPA countries/territories where EPC069-12 v002 mandates an explicit BIC */
const NON_EEA_SEPA_COUNTRIES_REQUIRING_BIC = new Set<string>([
  'AD', 'AL', 'CH', 'GB', 'GI', 'MC', 'MD', 'ME', 'MK', 'RS', 'SM', 'VA',
]);

const MAX_PAYMENT_MINOR_UNITS = 99_999_999_999; // 999,999,999.99 (EPC max)
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Revolut `revolut.me` `?amount=<minorUnits>` expects ISO 4217 minor units:
 * - `HUF` uses 2 decimals in ISO 4217 (empirically verified 2026-12-29: `currency=HUF&amount=1000`
 *   opens as `10 Ft` in the Revolut app), whereas RozdelMúdro stores `HUF` with 0 decimals
 *   (`1000` = `1 000 Ft`) -> multiply by 100.
 * - `JPY` uses 0 decimals in both RozdelMúdro and ISO 4217 (`amount=1000` -> `1 000 ¥`) -> multiply by 1.
 * - All other supported currencies (`EUR`, `CHF`, `CZK`, `PLN`, `GBP`, `USD`) use 2 decimals in both -> multiply by 1.
 */
const REVOLUT_ISO_MINOR_MULTIPLIER: Readonly<Record<SupportedCurrency, 1 | 100>> = {
  EUR: 1,
  CHF: 1,
  CZK: 1,
  PLN: 1,
  HUF: 100,
  GBP: 1,
  USD: 1,
  JPY: 1,
};

export interface SlovakPayBySquareInput {
  iban: string;
  bic?: string;
  amountMinor: number;
  currency: SupportedCurrency;
  holderName?: string;
  note?: string;
  variableSymbol?: string;
}

export type SlovakPayBySquareResult =
  | {
      ok: true;
      payload: string;
      iban: string;
      formattedAmount: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface CzechSpaydInput {
  iban: string;
  bic?: string;
  amountMinor: number;
  currency: SupportedCurrency;
  holderName?: string;
  note?: string;
}

export type CzechSpaydResult =
  | {
      ok: true;
      payload: string;
      iban: string;
      formattedAmount: string;
      nonCzkWarning: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export interface SepaEpcQrInput {
  iban: string;
  bic?: string;
  amountMinor: number;
  currency: SupportedCurrency;
  holderName: string;
  note?: string;
}

export type SepaEpcQrResult =
  | {
      ok: true;
      payload: string;
      iban: string;
      bic: string;
      formattedAmount: string;
      encodedNote: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface RevolutPayUrlInput {
  revtag: string;
  currency: SupportedCurrency;
  amountMinor: number;
  note?: string;
}

export type RevolutPayUrlResult =
  | {
      ok: true;
      url: string;
      profileUrl: string;
      revtag: string;
      currency: SupportedCurrency;
      revolutAmountMinor: number;
      formattedAmount: string;
      sanitizedNote: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface TwintPayHelperInput {
  twintPhone: string;
  tripCurrency: SupportedCurrency;
  amountMinor: number;
  cachedChfRate?: number;
  cachedRateDate?: string;
}

export type TwintPayHelperResult =
  | {
      ok: true;
      phone: string;
      formattedPhoneDisplay: string;
      tripCurrency: SupportedCurrency;
      formattedTripAmount: string;
      chfAmountMinor: number | null;
      formattedChfAmount: string | null;
      isApproximateRate: boolean;
      cachedRateDate?: string;
    }
  | {
      ok: false;
      error: string;
    };

function isSupportedCurrency(currency: string): currency is SupportedCurrency {
  return Object.prototype.hasOwnProperty.call(CURRENCY_DECIMALS, currency);
}

function validateMinorAmount(amountMinor: number): string | null {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return 'Amount must be a positive integer in minor units';
  }
  if (amountMinor > MAX_PAYMENT_MINOR_UNITS) {
    return 'Amount exceeds maximum supported payment limit';
  }
  return null;
}

/**
 * Exact string-based conversion from integer minor units to major decimal string
 * using `CURRENCY_DECIMALS` (zero floating-point division drift).
 */
export function formatMinorUnitsForPayment(
  amountMinor: number,
  currency: SupportedCurrency,
): string {
  const decimals = CURRENCY_DECIMALS[currency];
  if (decimals === 0) {
    return String(amountMinor);
  }
  const whole = Math.trunc(amountMinor / 100);
  const cents = String(Math.abs(amountMinor % 100)).padStart(2, '0');
  return `${whole}.${cents}`;
}

/**
 * Strips `\t`, `\r`, `\n`, control characters, and Unicode format/bidi controls (`\p{Cf}`),
 * collapses repeated whitespace, and trims surrounding spaces.
 */
function stripLineAndTabDelimiters(raw: string | undefined): string {
  if (!raw) return '';
  return (
    stripLoneSurrogates(raw)
      .replace(/[\t\r\n]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Renders any payment QR payload string into a crisp, self-contained SVG string offline.
 */
export async function renderQrSvg(payloadString: string): Promise<string> {
  if (typeof payloadString !== 'string' || payloadString.trim().length === 0) {
    throw new Error('Cannot render QR SVG for empty payload');
  }

  return QRCode.toString(payloadString, {
    type: 'svg',
    width: 256,
    errorCorrectionLevel: 'M',
    margin: 1,
  });
}

/**
 * Renders a payment QR payload into a safe `data:image/svg+xml;utf8,...` URI so UI components
 * can bind directly to `<img src={...} />` without `dangerouslySetInnerHTML`.
 */
export async function renderQrSvgDataUrl(payloadString: string): Promise<string> {
  const svg = await renderQrSvg(payloadString);
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Encodes a Slovak `PAY by square` v1.0.0 payload.
 * Validates Mod-97 IBAN, strips `\t\r\n` to prevent tab-delimiter injection in
 * `bysquare`'s tab-serialized frame, and clamps field lengths to SBA limits.
 */
export function encodeSlovakPayBySquare(input: SlovakPayBySquareInput): SlovakPayBySquareResult {
  if (!isSupportedCurrency(input.currency)) {
    return { ok: false, error: `Unsupported currency "${String(input.currency)}"` };
  }

  const amountErr = validateMinorAmount(input.amountMinor);
  if (amountErr) {
    return { ok: false, error: amountErr };
  }

  const ibanCheck = validateAndNormalizeIban(input.iban);
  if (!ibanCheck.ok) {
    return { ok: false, error: ibanCheck.error ?? 'Invalid IBAN' };
  }

  let normalizedBic: string | undefined;
  if (input.bic && input.bic.trim().length > 0) {
    const bicCheck = validateAndNormalizeBic(input.bic);
    if (!bicCheck.ok) {
      return { ok: false, error: bicCheck.error ?? 'Invalid BIC' };
    }
    normalizedBic = bicCheck.bic;
  }

  if (input.variableSymbol !== undefined && input.variableSymbol !== '') {
    if (!/^\d{1,10}$/.test(input.variableSymbol)) {
      return { ok: false, error: 'Variable symbol must be 1 to 10 digits' };
    }
  }

  const sanitizedHolder = transliterateToAscii(stripLineAndTabDelimiters(input.holderName)).slice(
    0,
    70,
  );
  const sanitizedNote = transliterateToAscii(stripLineAndTabDelimiters(input.note)).slice(0, 140);
  const formattedAmount = formatMinorUnitsForPayment(input.amountMinor, input.currency);
  const numericAmount = Number(formattedAmount);

  try {
    const payload = bysquareEncode(
      {
        payments: [
          {
            type: PaymentOptions.PaymentOrder,
            amount: numericAmount,
            currencyCode: input.currency,
            bankAccounts: [
              {
                iban: ibanCheck.iban,
                ...(normalizedBic ? { bic: normalizedBic } : {}),
              },
            ],
            ...(input.variableSymbol ? { variableSymbol: input.variableSymbol } : {}),
            ...(sanitizedNote ? { paymentNote: sanitizedNote } : {}),
            ...(sanitizedHolder ? { beneficiary: { name: sanitizedHolder } } : {}),
          },
        ],
      },
      { deburr: true, validate: true },
    );

    return {
      ok: true,
      payload,
      iban: ibanCheck.iban,
      formattedAmount,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to encode PAY by square payload',
    };
  }
}

/**
 * Encodes a Czech `QR Platba` (`SPD*1.0*`) payload.
 * Validates Mod-97 IBAN, ASCII-transliterates diacritics, strips `*` delimiters
 * and control characters, clamps `RN <= 35` & `MSG <= 60`, and flags `currency !== 'CZK'`.
 */
export function encodeCzechSpayd(input: CzechSpaydInput): CzechSpaydResult {
  if (!isSupportedCurrency(input.currency)) {
    return { ok: false, error: `Unsupported currency "${String(input.currency)}"` };
  }

  const amountErr = validateMinorAmount(input.amountMinor);
  if (amountErr) {
    return { ok: false, error: amountErr };
  }

  const ibanCheck = validateAndNormalizeIban(input.iban);
  if (!ibanCheck.ok) {
    return { ok: false, error: ibanCheck.error ?? 'Invalid IBAN' };
  }

  let accValue = ibanCheck.iban;
  if (input.bic && input.bic.trim().length > 0) {
    const bicCheck = validateAndNormalizeBic(input.bic);
    if (!bicCheck.ok) {
      return { ok: false, error: bicCheck.error ?? 'Invalid BIC' };
    }
    accValue = `${ibanCheck.iban}+${bicCheck.bic}`;
  }

  const formattedAmount = formatMinorUnitsForPayment(input.amountMinor, input.currency);

  const sanitizedHolder = transliterateToAscii(stripLineAndTabDelimiters(input.holderName))
    .replace(/[*%]/g, '')
    .trim()
    .slice(0, 35);

  const sanitizedNote = transliterateToAscii(stripLineAndTabDelimiters(input.note))
    .replace(/[*%]/g, '')
    .trim()
    .slice(0, 60);

  const attributes: string[] = [
    `ACC:${accValue}`,
    `AM:${formattedAmount}`,
    `CC:${input.currency}`,
  ];

  if (sanitizedNote.length > 0) {
    attributes.push(`MSG:${sanitizedNote}`);
  }
  if (sanitizedHolder.length > 0) {
    attributes.push(`RN:${sanitizedHolder}`);
  }

  // Include trailing '*' per SPAYD 1.0 attribute terminator convention
  const payload = `SPD*1.0*${attributes.join('*')}*`;

  return {
    ok: true,
    payload,
    iban: ibanCheck.iban,
    formattedAmount,
    nonCzkWarning: input.currency !== 'CZK',
  };
}

/**
 * Encodes a European EPC069-12 v002 (`BCD`) SEPA Credit Transfer QR payload.
 * Strictly EUR-only, requires `holderName` (1..70 chars), mandates a valid BIC
 * for non-EEA SEPA IBAN countries (`CH`, `GB`, `MC`, `SM`, etc.), strips `\r\n`
 * and lone surrogates, clamps unstructured remittance text to `<= 140` characters,
 * and enforces EPC069-12's `<= 331` UTF-8 byte payload cap (QR Version 13, ECC M).
 */
export function encodeSepaEpcQr(input: SepaEpcQrInput): SepaEpcQrResult {
  if (input.currency !== 'EUR') {
    return {
      ok: false,
      error: `EPC SEPA QR (BCD v002) strictly supports EUR only (received "${String(input.currency)}")`,
    };
  }

  const amountErr = validateMinorAmount(input.amountMinor);
  if (amountErr) {
    return { ok: false, error: amountErr };
  }

  const ibanCheck = validateAndNormalizeIban(input.iban);
  if (!ibanCheck.ok) {
    return { ok: false, error: ibanCheck.error ?? 'Invalid IBAN' };
  }

  const isEeaSepa = EEA_SEPA_COUNTRIES.has(ibanCheck.countryCode);
  const isNonEeaSepa = NON_EEA_SEPA_COUNTRIES_REQUIRING_BIC.has(ibanCheck.countryCode);

  if (!isEeaSepa && !isNonEeaSepa) {
    return {
      ok: false,
      error: `IBAN country "${ibanCheck.countryCode}" is outside the SEPA credit transfer zone`,
    };
  }

  let normalizedBic = '';
  if (input.bic && input.bic.trim().length > 0) {
    const bicCheck = validateAndNormalizeBic(input.bic);
    if (!bicCheck.ok) {
      return { ok: false, error: bicCheck.error ?? 'Invalid BIC' };
    }
    normalizedBic = bicCheck.bic;
  } else if (isNonEeaSepa) {
    return {
      ok: false,
      error: `BIC is strictly required for non-EEA SEPA country "${ibanCheck.countryCode}"`,
    };
  }

  const sanitizedHolder = sliceUtf16Safe(stripLineAndTabDelimiters(input.holderName), 70).trim();
  if (sanitizedHolder.length === 0) {
    return {
      ok: false,
      error: 'Beneficiary holderName (1..70 characters) is required for EPC SEPA QR',
    };
  }

  let sanitizedNote = sliceUtf16Safe(stripLineAndTabDelimiters(input.note), 140).trim();
  const formattedAmount = formatMinorUnitsForPayment(input.amountMinor, 'EUR');

  const lines: string[] = [
    'BCD',
    '002',
    '1',
    'SCT',
    normalizedBic,
    sanitizedHolder,
    ibanCheck.iban,
    `EUR${formattedAmount}`,
  ];

  // EPC069-12 v3.0 caps the entire BCD payload at 331 UTF-8 bytes (QR Version 13, ECC Level M).
  const EPC_MAX_UTF8_BYTES = 331;
  if (sanitizedNote.length > 0) {
    const headerPayload = lines.join('\n');
    const maxNoteBytes = EPC_MAX_UTF8_BYTES - utf8ByteLength(headerPayload) - 3; // 3 x '\n'
    if (maxNoteBytes <= 0) {
      sanitizedNote = '';
    } else if (utf8ByteLength(sanitizedNote) > maxNoteBytes) {
      let trimmed = sliceUtf8ByteSafe(sanitizedNote, maxNoteBytes);
      if (sanitizedNote[trimmed.length] !== ' ') {
        const lastSpace = trimmed.lastIndexOf(' ');
        if (lastSpace > 0 && lastSpace >= Math.floor(trimmed.length * 0.5)) {
          trimmed = trimmed.slice(0, lastSpace);
        }
      }
      // Strip trailing whitespace/separators so a backtrack never ends with a dangling " -"
      let end = trimmed.length;
      while (end > 0 && /[\s_\-:,.;/]/.test(trimmed[end - 1]!)) {
        end--;
      }
      sanitizedNote = trimmed.slice(0, end).trim();
    }
  }

  if (sanitizedNote.length > 0) {
    lines.push('', '', sanitizedNote);
  }

  return {
    ok: true,
    payload: lines.join('\n'),
    iban: ibanCheck.iban,
    bic: normalizedBic,
    formattedAmount,
    encodedNote: sanitizedNote,
  };
}

/**
 * Builds a hardened Revolut deep link
 * `https://revolut.me/<revtag>?currency=<ISO>&amount=<isoMinorUnits>[&note=<percentEncoded>]`.
 * Empirically verified on iOS Revolut app (2026-12-29): query params open directly into the
 * Send flow with recipient, currency, ISO 4217 minor-unit amount, and note prefilled (whereas
 * legacy `/<ccy><amount>/<note>` paths drop users on the Revolut home screen).
 * Uses `%20` percent-encoding (`encodeURIComponent`, never `+`), blocks path/query/fragment
 * injection on `revtag`, scales HUF (`×100`) to ISO 4217 minor units, and structurally verifies
 * the parsed URL origin, pathname, hash, and exact query parameter entries.
 */
export function buildRevolutPayUrl(input: RevolutPayUrlInput): RevolutPayUrlResult {
  if (!isSupportedCurrency(input.currency)) {
    return { ok: false, error: `Unsupported currency "${String(input.currency)}"` };
  }

  const amountErr = validateMinorAmount(input.amountMinor);
  if (amountErr) {
    return { ok: false, error: amountErr };
  }

  const revCheck = validateRevtag(input.revtag);
  if (!revCheck.ok) {
    return { ok: false, error: revCheck.error ?? 'Invalid Revolut tag' };
  }

  const revolutAmountMinor = input.amountMinor * REVOLUT_ISO_MINOR_MULTIPLIER[input.currency];
  if (!Number.isSafeInteger(revolutAmountMinor) || revolutAmountMinor <= 0) {
    return { ok: false, error: 'Amount exceeds maximum supported payment limit' };
  }

  const formattedAmount = formatMinorUnitsForPayment(input.amountMinor, input.currency);
  const sanitizedNote = transliterateToAscii(stripLineAndTabDelimiters(input.note))
    .slice(0, 40)
    .trim();

  const profileUrl = `https://revolut.me/${revCheck.revtag}`;
  const queryParts = [
    `currency=${encodeURIComponent(input.currency)}`,
    `amount=${encodeURIComponent(String(revolutAmountMinor))}`,
  ];
  if (sanitizedNote.length > 0) {
    queryParts.push(`note=${encodeURIComponent(sanitizedNote)}`);
  }
  const url = `${profileUrl}?${queryParts.join('&')}`;

  // Defense-in-depth structural URL verification
  const parsed = new URL(url);
  const expectedParamCount = sanitizedNote.length > 0 ? 3 : 2;
  const actualKeys = Array.from(parsed.searchParams.keys());
  if (
    parsed.origin !== 'https://revolut.me' ||
    parsed.pathname !== `/${revCheck.revtag}` ||
    parsed.hash !== '' ||
    actualKeys.length !== expectedParamCount ||
    parsed.searchParams.get('currency') !== input.currency ||
    parsed.searchParams.get('amount') !== String(revolutAmountMinor) ||
    (sanitizedNote.length > 0
      ? parsed.searchParams.get('note') !== sanitizedNote
      : parsed.searchParams.has('note'))
  ) {
    return { ok: false, error: 'Constructed Revolut URL failed safety verification' };
  }

  return {
    ok: true,
    url,
    profileUrl,
    revtag: revCheck.revtag,
    currency: input.currency,
    revolutAmountMinor,
    formattedAmount,
    sanitizedNote,
  };
}

/**
 * Validates a Swiss `+41` TWINT phone number and computes exact `CHF` (when `tripCurrency === 'CHF'`)
 * or approximate converted `CHF` using a sanity-checked cached ECB rate (`0 < rate < 1e6`).
 */
export function buildTwintPayHelper(input: TwintPayHelperInput): TwintPayHelperResult {
  if (!isSupportedCurrency(input.tripCurrency)) {
    return { ok: false, error: `Unsupported currency "${String(input.tripCurrency)}"` };
  }

  const amountErr = validateMinorAmount(input.amountMinor);
  if (amountErr) {
    return { ok: false, error: amountErr };
  }

  const phoneCheck = validateTwintPhone(input.twintPhone);
  if (!phoneCheck.ok) {
    return { ok: false, error: phoneCheck.error ?? 'Invalid TWINT phone number' };
  }

  const phone = phoneCheck.phone;
  // Format +41791234567 -> "+41 79 123 45 67"
  const formattedPhoneDisplay = `${phone.slice(0, 3)} ${phone.slice(3, 5)} ${phone.slice(5, 8)} ${phone.slice(8, 10)} ${phone.slice(10, 12)}`;
  const formattedTripAmount = formatMinorUnitsForPayment(input.amountMinor, input.tripCurrency);

  if (input.tripCurrency === 'CHF') {
    return {
      ok: true,
      phone,
      formattedPhoneDisplay,
      tripCurrency: 'CHF',
      formattedTripAmount,
      chfAmountMinor: input.amountMinor,
      formattedChfAmount: formattedTripAmount,
      isApproximateRate: false,
    };
  }

  if (input.cachedChfRate === undefined) {
    return {
      ok: true,
      phone,
      formattedPhoneDisplay,
      tripCurrency: input.tripCurrency,
      formattedTripAmount,
      chfAmountMinor: null,
      formattedChfAmount: null,
      isApproximateRate: false,
    };
  }

  if (
    !Number.isFinite(input.cachedChfRate) ||
    input.cachedChfRate <= 0 ||
    input.cachedChfRate >= 1_000_000
  ) {
    return {
      ok: false,
      error: 'Cached CHF FX rate must satisfy 0 < rate < 1e6',
    };
  }

  if (input.cachedRateDate !== undefined && !ISO_DATE_REGEX.test(input.cachedRateDate)) {
    return {
      ok: false,
      error: 'Cached FX rate date must match YYYY-MM-DD',
    };
  }

  const tripDecimals = CURRENCY_DECIMALS[input.tripCurrency];
  const rawChfMinor = input.amountMinor * Math.pow(10, 2 - tripDecimals) * input.cachedChfRate;
  if (!Number.isFinite(rawChfMinor)) {
    return {
      ok: false,
      error: 'Converted CHF amount overflowed bounds',
    };
  }

  const cleanedChfMinor =
    Math.abs(rawChfMinor) < 1e12 ? Number(rawChfMinor.toPrecision(15)) : rawChfMinor;
  const roundedChfMinor = Math.round(cleanedChfMinor);
  if (!Number.isSafeInteger(roundedChfMinor) || roundedChfMinor > MAX_PAYMENT_MINOR_UNITS) {
    return {
      ok: false,
      error: 'Converted CHF amount exceeds maximum supported payment limit',
    };
  }
  const convertedChfMinor = Math.max(1, roundedChfMinor);

  return {
    ok: true,
    phone,
    formattedPhoneDisplay,
    tripCurrency: input.tripCurrency,
    formattedTripAmount,
    chfAmountMinor: convertedChfMinor,
    formattedChfAmount: formatMinorUnitsForPayment(convertedChfMinor, 'CHF'),
    isApproximateRate: true,
    ...(input.cachedRateDate ? { cachedRateDate: input.cachedRateDate } : {}),
  };
}
