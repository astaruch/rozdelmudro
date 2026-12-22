/**
 * src/domain/payments/validators.ts
 *
 * Pure, dependency-free validators and ASCII transliteration helpers for
 * non-custodial post-trip payment profiles (IBAN, BIC, Revolut revtag, Swiss TWINT).
 */

export interface IbanValidationResult {
  ok: boolean;
  iban: string;
  countryCode: string;
  error?: string;
}

export interface BicValidationResult {
  ok: boolean;
  bic: string;
  countryCode: string;
  error?: string;
}

export interface RevtagValidationResult {
  ok: boolean;
  revtag: string;
  error?: string;
}

export interface TwintPhoneValidationResult {
  ok: boolean;
  phone: string;
  error?: string;
}

/**
 * Explicit multi-char and non-NFD Latin transliteration table covering
 * Slovak, Czech, German, Polish, Hungarian, Nordic, and Balkan characters.
 */
const EXPLICIT_ASCII_MAP: Readonly<Record<string, string>> = {
  ß: 'ss',
  ẞ: 'SS',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ø: 'o',
  Ø: 'O',
  ł: 'l',
  Ł: 'L',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  þ: 'th',
  Þ: 'TH',
  '\u00A0': ' ',
  '–': '-',
  '—': '-',
};

/**
 * ISO 13616 country-specific IBAN format regular expressions (length + BBAN structure).
 */
const IBAN_COUNTRY_FORMATS: Readonly<Record<string, RegExp>> = {
  AD: /^AD\d{10}[A-Z0-9]{12}$/,
  AE: /^AE\d{21}$/,
  AL: /^AL\d{10}[A-Z0-9]{16}$/,
  AT: /^AT\d{18}$/,
  AZ: /^AZ\d{2}[A-Z0-9]{4}\d{20}$/,
  BA: /^BA\d{18}$/,
  BE: /^BE\d{14}$/,
  BG: /^BG\d{2}[A-Z]{4}\d{6}[A-Z0-9]{8}$/,
  BH: /^BH\d{2}[A-Z]{4}[A-Z0-9]{14}$/,
  BR: /^BR\d{25}[A-Z][A-Z0-9]$/,
  BY: /^BY\d{2}[A-Z0-9]{4}\d{20}$/,
  CH: /^CH\d{7}[A-Z0-9]{12}$/,
  CR: /^CR\d{20}$/,
  CY: /^CY\d{10}[A-Z0-9]{16}$/,
  CZ: /^CZ\d{22}$/,
  DE: /^DE\d{20}$/,
  DK: /^DK\d{16}$/,
  DO: /^DO\d{2}[A-Z]{4}\d{20}$/,
  EE: /^EE\d{18}$/,
  EG: /^EG\d{27}$/,
  ES: /^ES\d{22}$/,
  FI: /^FI\d{16}$/,
  FO: /^FO\d{16}$/,
  FR: /^FR\d{12}[A-Z0-9]{11}\d{2}$/,
  GB: /^GB\d{2}[A-Z]{4}\d{14}$/,
  GE: /^GE\d{2}[A-Z0-9]{2}\d{16}$/,
  GI: /^GI\d{2}[A-Z]{4}[A-Z0-9]{15}$/,
  GL: /^GL\d{16}$/,
  GR: /^GR\d{9}[A-Z0-9]{16}$/,
  GT: /^GT\d{2}[A-Z0-9]{24}$/,
  HR: /^HR\d{19}$/,
  HU: /^HU\d{26}$/,
  IE: /^IE\d{2}[A-Z]{4}\d{14}$/,
  IL: /^IL\d{21}$/,
  IQ: /^IQ\d{2}[A-Z]{4}\d{15}$/,
  IS: /^IS\d{24}$/,
  IT: /^IT\d{2}[A-Z]\d{10}[A-Z0-9]{12}$/,
  JO: /^JO\d{2}[A-Z]{4}\d{22}$/,
  KW: /^KW\d{2}[A-Z]{4}[A-Z0-9]{22}$/,
  KZ: /^KZ\d{5}[A-Z0-9]{13}$/,
  LB: /^LB\d{6}[A-Z0-9]{20}$/,
  LC: /^LC\d{2}[A-Z]{4}[A-Z0-9]{24}$/,
  LI: /^LI\d{7}[A-Z0-9]{12}$/,
  LT: /^LT\d{18}$/,
  LU: /^LU\d{5}[A-Z0-9]{13}$/,
  LV: /^LV\d{2}[A-Z]{4}[A-Z0-9]{13}$/,
  MC: /^MC\d{12}[A-Z0-9]{11}\d{2}$/,
  MD: /^MD\d{2}[A-Z0-9]{20}$/,
  ME: /^ME\d{20}$/,
  MK: /^MK\d{5}[A-Z0-9]{10}\d{2}$/,
  MR: /^MR\d{25}$/,
  MT: /^MT\d{2}[A-Z]{4}\d{5}[A-Z0-9]{18}$/,
  MU: /^MU\d{2}[A-Z]{4}\d{19}[A-Z]{3}$/,
  NL: /^NL\d{2}[A-Z]{4}\d{10}$/,
  NO: /^NO\d{13}$/,
  PK: /^PK\d{2}[A-Z0-9]{4}\d{16}$/,
  PL: /^PL\d{26}$/,
  PS: /^PS\d{2}[A-Z]{4}[A-Z0-9]{21}$/,
  PT: /^PT\d{23}$/,
  QA: /^QA\d{2}[A-Z]{4}[A-Z0-9]{21}$/,
  RO: /^RO\d{2}[A-Z]{4}[A-Z0-9]{16}$/,
  RS: /^RS\d{20}$/,
  SA: /^SA\d{4}[A-Z0-9]{18}$/,
  SC: /^SC\d{2}[A-Z]{4}\d{20}[A-Z]{3}$/,
  SD: /^SD\d{2}[A-Z0-9]{14}$/,
  SE: /^SE\d{22}$/,
  SI: /^SI\d{17}$/,
  SK: /^SK\d{22}$/,
  SM: /^SM\d{2}[A-Z]\d{10}[A-Z0-9]{12}$/,
  ST: /^ST\d{23}$/,
  SV: /^SV\d{2}[A-Z0-9]{4}\d{20}$/,
  TL: /^TL\d{21}$/,
  TN: /^TN\d{22}$/,
  TR: /^TR\d{7}[A-Z0-9]{17}$/,
  UA: /^UA\d{8}[A-Z0-9]{19}$/,
  VA: /^VA\d{20}$/,
  VG: /^VG\d{2}[A-Z]{4}\d{16}$/,
  XK: /^XK\d{18}$/,
};

const REVTAG_REGEX = /^[a-zA-Z0-9._-]{1,32}$/;
const REVTAG_HAS_ALNUM_REGEX = /[a-zA-Z0-9]/;
const TWINT_PHONE_REGEX = /^\+41[0-9]{9}$/;
const BIC_REGEX = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/**
 * Transliterates Slovak, Czech, German, and European diacritics to printable ASCII
 * (`č -> c`, `ľ -> l`, `ô -> o`, `ä -> a`, `ß -> ss`, etc.) and strips all control
 * characters and non-printable/non-ASCII symbols.
 */
export function transliterateToAscii(input: string): string {
  if (!input) return '';

  let mapped = '';
  for (const ch of input) {
    const replacement = EXPLICIT_ASCII_MAP[ch];
    mapped += replacement !== undefined ? replacement : ch;
  }

  return (
    mapped
      .normalize('NFD')
      // Strip Unicode combining diacritical marks
      .replace(/[\u0300-\u036f]/g, '')
      // Strip C0/C1 control characters (including \u0000-\u001F and \u007F-\u009F)
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
      // Guarantee strict printable ASCII [0x20..0x7E]
      .replace(/[^\x20-\x7E]/g, '')
  );
}

/**
 * Computes ISO 7064 Mod 97-10 remainder on an uppercase alphanumeric IBAN.
 * Valid IBANs strictly satisfy `computeIbanMod97(iban) === 1`.
 */
function computeIbanMod97(normalizedIban: string): number {
  const rearranged = normalizedIban.slice(4) + normalizedIban.slice(0, 4);
  let remainder = 0;

  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      // '0'..'9' -> 0..9
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      // 'A'..'Z' -> 10..35 (two decimal digits)
      remainder = (remainder * 100 + (code - 55)) % 97;
    } else {
      return -1;
    }
  }

  return remainder;
}

/**
 * Strips spaces/hyphens, validates ISO 13616 country length & BBAN structure,
 * and enforces ISO 7064 Mod-97 (`=== 1`) checksum integrity.
 */
export function validateAndNormalizeIban(raw: string): IbanValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, iban: '', countryCode: '', error: 'IBAN must be a string' };
  }

  const normalized = raw.replace(/[\s-]+/g, '').toUpperCase();
  const maybeCountry = /^[A-Z]{2}/.test(normalized) ? normalized.slice(0, 2) : '';

  if (normalized.length < 15 || normalized.length > 34) {
    return {
      ok: false,
      iban: '',
      countryCode: maybeCountry,
      error: 'IBAN length must be between 15 and 34 characters',
    };
  }

  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(normalized)) {
    return {
      ok: false,
      iban: '',
      countryCode: maybeCountry,
      error: 'IBAN contains invalid characters or malformed header',
    };
  }

  const countryPattern = IBAN_COUNTRY_FORMATS[maybeCountry];
  if (!countryPattern) {
    return {
      ok: false,
      iban: '',
      countryCode: maybeCountry,
      error: `Unsupported IBAN country code "${maybeCountry}"`,
    };
  }

  if (!countryPattern.test(normalized)) {
    return {
      ok: false,
      iban: '',
      countryCode: maybeCountry,
      error: `Invalid IBAN length or structure for country "${maybeCountry}"`,
    };
  }

  const checkDigits = Number(normalized.slice(2, 4));
  if (checkDigits < 2 || checkDigits > 98 || computeIbanMod97(normalized) !== 1) {
    return {
      ok: false,
      iban: '',
      countryCode: maybeCountry,
      error: 'IBAN failed ISO 7064 Mod-97 checksum verification',
    };
  }

  return {
    ok: true,
    iban: normalized,
    countryCode: maybeCountry,
  };
}

/**
 * Validates and normalizes an ISO 9362 BIC / SWIFT code (8 or 11 characters).
 */
export function validateAndNormalizeBic(raw: string): BicValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, bic: '', countryCode: '', error: 'BIC must be a string' };
  }

  const normalized = raw.replace(/\s+/g, '').toUpperCase();
  if (!BIC_REGEX.test(normalized)) {
    return {
      ok: false,
      bic: '',
      countryCode: '',
      error: 'BIC must match ISO 9362 format (8 or 11 alphanumeric characters)',
    };
  }

  const countryCode = normalized.slice(4, 6);
  if (!(countryCode in IBAN_COUNTRY_FORMATS) && !/^[A-Z]{2}$/.test(countryCode)) {
    return {
      ok: false,
      bic: '',
      countryCode: '',
      error: 'Invalid BIC country code',
    };
  }

  return {
    ok: true,
    bic: normalized,
    countryCode,
  };
}

/**
 * Strips an optional single leading `@` and enforces `^[a-zA-Z0-9._-]{1,32}$`
 * while blocking dot-segments (`.`, `..`) and `/ ? # % \` URL path-injection vectors.
 */
export function validateRevtag(raw: string): RevtagValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, revtag: '', error: 'Revolut tag must be a string' };
  }

  const trimmed = raw.trim();
  const candidate = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;

  if (
    !REVTAG_REGEX.test(candidate) ||
    !REVTAG_HAS_ALNUM_REGEX.test(candidate) ||
    candidate === '.' ||
    candidate === '..'
  ) {
    return {
      ok: false,
      revtag: '',
      error: 'Invalid Revolut tag: expected 1-32 characters matching [a-zA-Z0-9._-]',
    };
  }

  return {
    ok: true,
    revtag: candidate,
  };
}

/**
 * Normalizes whitespace and enforces strict Swiss E.164 mobile format `^\+41[0-9]{9}$`.
 */
export function validateTwintPhone(raw: string): TwintPhoneValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, phone: '', error: 'TWINT phone number must be a string' };
  }

  const normalized = raw.replace(/[\s\u00A0]+/g, '');
  if (!TWINT_PHONE_REGEX.test(normalized)) {
    return {
      ok: false,
      phone: '',
      error: 'TWINT phone must match strict Swiss +41XXXXXXXXX format',
    };
  }

  return {
    ok: true,
    phone: normalized,
  };
}
