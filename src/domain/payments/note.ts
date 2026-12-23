/**
 * src/domain/payments/note.ts
 *
 * Pure, dependency-free builder for settlement payment notes across
 * bank QR standards (`PAY by square`, Czech `SPAYD 1.0`, SEPA `EPC`),
 * `revolut.me` deep links, Swiss `TWINT`, and manual transfer copy.
 *
 * Format: `<Brand>: <Payer> - <Trip>` (or compact `<Brand>:<Payer>-<Trip>` for Revolut),
 * using smart length budgeting that preserves the brand prefix and payer name first
 * and trims only the trip name (preferring clean word boundaries) when channel limits are tight.
 */

import { sliceUtf16Safe, stripLoneSurrogates, transliterateToAscii } from './validators';

export type PaymentNoteMode = 'standard' | 'payBySquare' | 'spayd' | 'revolut';

export const PAYMENT_NOTE_MAX_LENGTH: Readonly<Record<PaymentNoteMode, number>> = {
  standard: 140,
  payBySquare: 140,
  spayd: 60,
  revolut: 40,
};

/** Minimum characters required before appending a truncated trip fragment (short trips that fit verbatim always pass). */
const MIN_TRUNCATED_TRIP_CHARS = 4;

const TRAILING_SEPARATOR_CHARS = new Set([' ', '_', '-', ':', ',', '.', ';', '/']);

export interface BuildPaymentNoteInput {
  brandPrefix: string;
  payerName?: string;
  tripName?: string;
  mode?: PaymentNoteMode;
  maxLength?: number;
}

function stripTrailingSeparators(text: string): string {
  let end = text.length;
  while (end > 0) {
    const ch = text[end - 1]!;
    if (TRAILING_SEPARATOR_CHARS.has(ch) || /\s/.test(ch)) {
      end--;
    } else {
      break;
    }
  }
  return text.slice(0, end);
}

function sanitizeBaseText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return (
    stripLoneSurrogates(raw)
      .replace(/[\t\r\n]+/g, ' ')
      // Strip C0/C1 control characters and Unicode format/bidi control chars
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function normalizeSegment(raw: unknown, mode: PaymentNoteMode): string {
  const base = sanitizeBaseText(raw);
  if (!base) return '';

  if (mode === 'standard') {
    return base;
  }

  if (mode === 'payBySquare') {
    return transliterateToAscii(base).replace(/\s+/g, ' ').trim();
  }

  if (mode === 'spayd') {
    return transliterateToAscii(base)
      .replace(/[*%]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // `revolut` URL path segment: ASCII, no path/query/fragment delimiters, spaces -> '_'
  const normalized = transliterateToAscii(base)
    .replace(/[/\\?#%&]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!normalized || /^\.+$/.test(normalized)) {
    return '';
  }

  return normalized;
}

function trimSegmentToBudget(text: string, maxLen: number, wordBoundaryChar: string): string {
  if (maxLen <= 0 || !text) return '';
  if (text.length <= maxLen) return text;

  const sliced = sliceUtf16Safe(text, maxLen);
  if (!sliced) return '';
  let candidate = sliced;

  // Only backtrack to a word boundary when slicing actually split a word in half
  const nextChar = text[sliced.length];
  if (nextChar !== wordBoundaryChar) {
    const lastBoundary = sliced.lastIndexOf(wordBoundaryChar);
    if (lastBoundary > 0 && lastBoundary >= Math.floor(maxLen * 0.5)) {
      candidate = sliced.slice(0, lastBoundary);
    }
  }

  const cleaned = stripTrailingSeparators(candidate);
  if (cleaned.length > 0) {
    return cleaned;
  }

  return stripTrailingSeparators(sliced);
}

/**
 * Builds a clean, channel-safe settlement payment note with brand first and payer before trip:
 * - Standard / PAY by square / SEPA / TWINT: `RozdelMudro: <Payer> - <Trip>` (max 140)
 * - Czech SPAYD (`MSG:`): `RozdelMudro: <Payer> - <Trip>` (max 60, ASCII, `*`/`%` stripped)
 * - Revolut (`revolut.me` path): `RozdelMudro:<Payer>-<Trip>` (max 40, ASCII URL-safe)
 */
export function buildPaymentNote(input: BuildPaymentNoteInput): string {
  const mode: PaymentNoteMode = input.mode ?? 'standard';
  const rawMax = input.maxLength ?? PAYMENT_NOTE_MAX_LENGTH[mode];
  const maxLen = Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : 0;
  if (maxLen === 0) return '';

  const brand = normalizeSegment(input.brandPrefix, mode);
  const payer = normalizeSegment(input.payerName, mode);
  const trip = normalizeSegment(input.tripName, mode);

  const wordBoundary = mode === 'revolut' ? '_' : ' ';
  const brandSep = mode === 'revolut' ? ':' : ': ';
  const payerTripSep = mode === 'revolut' ? '-' : ' - ';

  let result: string;

  if (!payer && !trip) {
    result = trimSegmentToBudget(brand, maxLen, wordBoundary);
  } else {
    const prefix = brand ? `${brand}${brandSep}` : '';
    if (prefix.length >= maxLen) {
      result = trimSegmentToBudget(brand, maxLen, wordBoundary);
    } else {
      const bodyBudget = maxLen - prefix.length;

      if (payer && trip) {
        const full = `${prefix}${payer}${payerTripSep}${trip}`;
        if (full.length <= maxLen) {
          result = full;
        } else if (payer.length + payerTripSep.length < bodyBudget) {
          const tripBudget = bodyBudget - payer.length - payerTripSep.length;
          if (tripBudget >= MIN_TRUNCATED_TRIP_CHARS) {
            const fittedTrip = trimSegmentToBudget(trip, tripBudget, wordBoundary);
            result =
              fittedTrip.length >= MIN_TRUNCATED_TRIP_CHARS
                ? `${prefix}${payer}${payerTripSep}${fittedTrip}`
                : `${prefix}${payer}`;
          } else {
            result = `${prefix}${payer}`;
          }
        } else if (payer.length <= bodyBudget) {
          result = `${prefix}${payer}`;
        } else {
          const fittedPayer = trimSegmentToBudget(payer, bodyBudget, wordBoundary);
          result = fittedPayer
            ? `${prefix}${fittedPayer}`
            : trimSegmentToBudget(brand, maxLen, wordBoundary);
        }
      } else {
        const single = payer || trip;
        const fittedSingle = trimSegmentToBudget(single, bodyBudget, wordBoundary);
        result = fittedSingle
          ? `${prefix}${fittedSingle}`
          : trimSegmentToBudget(brand, maxLen, wordBoundary);
      }
    }
  }

  const safeResult = sliceUtf16Safe(result, maxLen);

  if (mode === 'revolut' && /^\.+$/.test(safeResult)) {
    return '';
  }

  return safeResult;
}
