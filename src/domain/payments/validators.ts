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
 * Explicit multi-char, non-NFD Latin, and Cyrillic-to-Latin transliteration table covering
 * Slovak, Czech, German, Polish, Hungarian, Nordic, Balkan, Ukrainian, Russian, and Serbian scripts.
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
  // Cyrillic -> Latin (Ukrainian-style transliteration covering East & South Slavic Cyrillic)
  А: 'A', а: 'a',
  Б: 'B', б: 'b',
  В: 'V', в: 'v',
  Г: 'H', г: 'h',
  Ґ: 'G', ґ: 'g',
  Ѓ: 'Gj', ѓ: 'gj',
  Д: 'D', д: 'd',
  Ђ: 'Dj', ђ: 'dj',
  Е: 'E', е: 'e',
  Ѐ: 'E', ѐ: 'e',
  Ё: 'Yo', ё: 'yo',
  Є: 'Ye', є: 'ye',
  Ж: 'Zh', ж: 'zh',
  З: 'Z', з: 'z',
  Ѕ: 'Dz', ѕ: 'dz',
  И: 'Y', и: 'y',
  Ѝ: 'Y', ѝ: 'y',
  І: 'I', і: 'i',
  Ї: 'Yi', ї: 'yi',
  Й: 'Y', й: 'y',
  Ј: 'J', ј: 'j',
  К: 'K', к: 'k',
  Ќ: 'Kj', ќ: 'kj',
  Л: 'L', л: 'l',
  Љ: 'Lj', љ: 'lj',
  М: 'M', м: 'm',
  Н: 'N', н: 'n',
  Њ: 'Nj', њ: 'nj',
  О: 'O', о: 'o',
  П: 'P', п: 'p',
  Р: 'R', р: 'r',
  С: 'S', с: 's',
  Т: 'T', т: 't',
  Ћ: 'C', ћ: 'c',
  У: 'U', у: 'u',
  Ў: 'U', ў: 'u',
  Ф: 'F', ф: 'f',
  Х: 'Kh', х: 'kh',
  Ц: 'Ts', ц: 'ts',
  Ч: 'Ch', ч: 'ch',
  Џ: 'Dz', џ: 'dz',
  Ш: 'Sh', ш: 'sh',
  Щ: 'Shch', щ: 'shch',
  Ъ: '', ъ: '',
  Ы: 'Y', ы: 'y',
  Ь: '', ь: '',
  Э: 'E', э: 'e',
  Ю: 'Yu', ю: 'yu',
  Я: 'Ya', я: 'ya',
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
 * Strips unpaired UTF-16 surrogates (`\uD800–\uDFFF`) while keeping valid surrogate pairs intact.
 * Prevents `URIError: URI malformed` inside UTF-8/QR encoders (`encodeURIComponent`).
 */
export function stripLoneSurrogates(input: string): string {
  if (!input) return '';
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i]! + input[i + 1]!;
        i++;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Drop unpaired low surrogate
    } else {
      out += input[i]!;
    }
  }
  return out;
}

/**
 * Slices a string to at most `maxLength` UTF-16 code units without splitting surrogate pairs
 * and strips any pre-existing unpaired surrogates.
 */
export function sliceUtf16Safe(input: string, maxLength: number): string {
  const clean = stripLoneSurrogates(input);
  if (!clean || !Number.isFinite(maxLength) || maxLength <= 0) return '';
  const limit = Math.floor(maxLength);
  if (clean.length <= limit) return clean;
  let end = limit;
  const lastCode = clean.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return clean.slice(0, end);
}

/**
 * Returns the UTF-8 byte length of a surrogate-safe string.
 */
export function utf8ByteLength(input: string): number {
  const clean = stripLoneSurrogates(input);
  let bytes = 0;
  for (const ch of clean) {
    const cp = ch.codePointAt(0)!;
    bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return bytes;
}

/**
 * Slices a string so its UTF-8 encoding fits strictly within `maxBytes` bytes,
 * breaking only on whole Unicode code points (never splitting surrogate pairs).
 */
export function sliceUtf8ByteSafe(input: string, maxBytes: number): string {
  const clean = stripLoneSurrogates(input);
  if (!clean || !Number.isFinite(maxBytes) || maxBytes <= 0) return '';
  const limit = Math.floor(maxBytes);
  let bytes = 0;
  let end = 0;
  for (const ch of clean) {
    const cp = ch.codePointAt(0)!;
    const charBytes = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (bytes + charBytes > limit) break;
    bytes += charBytes;
    end += ch.length;
  }
  return clean.slice(0, end);
}

/**
 * Transliterates Slovak, Czech, German, European diacritics, and Cyrillic to printable ASCII
 * (`č -> c`, `ľ -> l`, `ô -> o`, `ä -> a`, `ß -> ss`, `Олена -> Olena`, etc.) and strips all control
 * characters and non-printable/non-ASCII symbols.
 */
export function transliterateToAscii(input: string): string {
  if (!input) return '';

  // Compose NFC first so macOS/iOS NFD Cyrillic (e.g., Ї/Ё/Й) hits EXPLICIT_ASCII_MAP cleanly
  const composed = input.normalize('NFC');
  let mapped = '';
  for (const ch of composed) {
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

const REVOLUT_ME_URL_REGEX = /^(?:https?:\/\/)?(?:www\.)?revolut\.me\/([^/?#]+)\/?$/i;
const REVOLUT_BARE_HOST_REGEX = /^(?:www\.)?revolut\.me$/i;

/**
 * Normalizes a Revolut `@revtag` or pasted `https://revolut.me/<tag>` link,
 * strips an optional single leading `@`, and enforces `^[a-zA-Z0-9._-]{1,32}$`
 * while blocking dot-segments (`.`, `..`), bare hostnames, and `/ ? # % \` injection vectors.
 */
export function validateRevtag(raw: string): RevtagValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, revtag: '', error: 'Revolut tag must be a string' };
  }

  let trimmed = raw.trim();
  const urlMatch = REVOLUT_ME_URL_REGEX.exec(trimmed);
  if (urlMatch?.[1]) {
    trimmed = urlMatch[1];
  }

  const candidate = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;

  if (
    !REVTAG_REGEX.test(candidate) ||
    !REVTAG_HAS_ALNUM_REGEX.test(candidate) ||
    candidate === '.' ||
    candidate === '..' ||
    REVOLUT_BARE_HOST_REGEX.test(candidate)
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
 * Builds the bare, validated `https://revolut.me/<revtag>` profile URL (zero extra path/query params).
 */
export function buildRevolutProfileUrl(raw: string): string | null {
  const check = validateRevtag(raw);
  if (!check.ok) return null;
  return `https://revolut.me/${check.revtag}`;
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
