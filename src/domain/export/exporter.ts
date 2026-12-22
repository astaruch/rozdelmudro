/**
 * src/domain/export/exporter.ts
 *
 * Formula-safe, zero-PII CSV (UTF-8 BOM + RFC-4180) and Google Sheets TSV exporter
 * for RozdelMúdro v3 trip Expense Ledgers and Member Balance Summaries.
 *
 * Delegates all Solo detection and balance calculations to `src/domain/math/` so
 * exported CSV/TSV summaries and UI balances share a single verified source of truth.
 */
import { CURRENCY_DECIMALS, type Expense, type SupportedCurrency } from '../types';
import { computeTripBalances, isForbiddenObjectKey, isSoloExpense } from '../math';
import { validateAndNormalizeIban } from '../payments/validators';

export { isSoloExpense };

/**
 * Compile-time guard preventing callers from passing PII-bearing payment or auth objects
 * into the spreadsheet exporter.
 */
export interface ForbiddenExportPiiFields {
  email?: never;
  iban?: never;
  bic?: never;
  revtag?: never;
  twintPhone?: never;
  phone?: never;
  paymentProfiles?: never;
  savedPayments?: never;
  fcmTokens?: never;
}

export interface ExportTripInfo extends ForbiddenExportPiiFields {
  id?: string;
  name: string;
  baseCurrency: SupportedCurrency;
}

export interface ExportMemberInfo extends ForbiddenExportPiiFields {
  id: string;
  nickname: string;
  isArchived?: boolean;
}

export interface TripExportInput extends ForbiddenExportPiiFields {
  trip: ExportTripInfo;
  members: readonly ExportMemberInfo[];
  expenses: readonly Expense[];
}

export interface ExportMemberBalanceRow {
  memberId: string;
  nickname: string;
  paidSharedMinor: number;
  spentSharedMinor: number;
  spentSoloMinor: number;
  totalMyCostMinor: number;
  settlementsSentMinor: number;
  settlementsReceivedMinor: number;
  netBalanceMinor: number;
}

// Neutralize ASCII & fullwidth formula operators even when preceded by whitespace,
// invisible format chars (\p{Cf}), control chars, or leading quotes ("=IMPORTDATA(...)").
// eslint-disable-next-line no-control-regex
const FORMULA_INJECTION_PREFIX_REGEX = /^[\s\p{Cf}\u0000-\u001F\u007F-\u009F"']*[=+\-@|%\uFF1D\uFF0B\uFF0D\uFF20]/u;

// Exempt plain negative decimal numbers (e.g. "-12.50") so numeric balances stay numeric in Excel/Sheets (P3-10)
const PLAIN_NEGATIVE_NUMBER_REGEX = /^-\d+(?:\.\d+)?$/;

// Non-overlapping linear-time O(N) email pattern (blocks quadratic ReDoS on repeated dots)
const EMAIL_SCRUB_REGEX =
  /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;

const IBAN_SCRUB_REGEX =
  /\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]{4}){3,7}(?:[ -]?[A-Za-z0-9]{1,4})?\b/g;

// Covers CH (+41), SK (+421), CZ (+420), AT (+43), PL (+48), HU (+36), DE (+49), UK (+44), HR (+385), SI (+386), IT (+39), FR (+33)
const PHONE_SCRUB_REGEX =
  /(?:(?:\+|00)(?:41|421|420|43|48|36|49|44|385|386|39|33))(?:\s*\(0\))?(?:[\s./\u00A0-]?\d){7,12}\b/g;

/**
 * Neutralizes spreadsheet formula injection (CSV/TSV/DDE) and cell/row smuggling
 * for Excel, Google Sheets, LibreOffice Calc, and Numbers:
 *  1. Normalizes all ASCII + Unicode line/cell breaks (`\t`, `\r`, `\n`, `\v`, `\f`, `\u0085`, `\u2028`, `\u2029`) to a single space.
 *  2. Strips C0/C1 control characters and Unicode format/bidi controls (`\p{Cf}`).
 *  3. Prepends `'` if the string matches `FORMULA_INJECTION_PREFIX_REGEX` (including quoted `"=IMPORTDATA(...)`).
 */
export function sanitizeSpreadsheetCell(
  val: string | number | boolean | null | undefined,
): string {
  if (val === null || val === undefined) {
    return '';
  }

  const raw = String(val);
  if (raw.length === 0) {
    return '';
  }

  const singleLine = raw
    .replace(/[\t\r\n\v\f\u0085\u2028\u2029]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '');

  if (
    !PLAIN_NEGATIVE_NUMBER_REGEX.test(singleLine) &&
    FORMULA_INJECTION_PREFIX_REGEX.test(singleLine)
  ) {
    return `'${singleLine}`;
  }

  return singleLine;
}

/**
 * Defense-in-depth PII scrubber applied to free-text fields (`trip.name`, `nickname`,
 * `expense.description`, `activity.summaryText`) so accidental emails, IBANs, or EU/+41 phones never leak.
 */
export function scrubAccidentalPii(text: string): string {
  if (!text) return '';

  return text
    .replace(EMAIL_SCRUB_REGEX, '[REDACTED]')
    .replace(IBAN_SCRUB_REGEX, (candidate) => {
      const check = validateAndNormalizeIban(candidate);
      if (
        check.ok ||
        /^[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}$/.test(candidate.replace(/[\s-]+/g, ''))
      ) {
        return '[REDACTED]';
      }
      return candidate;
    })
    .replace(PHONE_SCRUB_REGEX, '[REDACTED]');
}

function sanitizeFreeTextCell(text: string): string {
  return sanitizeSpreadsheetCell(scrubAccidentalPii(text));
}

function formatSignedMinorUnits(amountMinor: number, currency: SupportedCurrency): string {
  const decimals = CURRENCY_DECIMALS[currency];
  if (!Number.isFinite(amountMinor)) {
    return decimals === 0 ? '0' : '0.00';
  }
  if (decimals === 0) {
    return String(Math.trunc(amountMinor));
  }
  const sign = amountMinor < 0 ? '-' : '';
  const absMinor = Math.abs(Math.trunc(amountMinor));
  const whole = Math.trunc(absMinor / 100);
  const cents = String(absMinor % 100).padStart(2, '0');
  return `${sign}${whole}.${cents}`;
}

function getOwnFiniteNumber(
  record: Readonly<Record<string, number>> | undefined,
  key: string,
): number | undefined {
  if (!record || isForbiddenObjectKey(key) || !Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  const val = record[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

/**
 * Computes deterministic integer minor-unit summary metrics per member across active
 * (non-deleted) expenses and settlements by delegating directly to `computeTripBalances`
 * in `src/domain/math/` (guaranteeing 100% parity with UI balances and invariant checks).
 */
export function computeExportMemberBalances(
  members: readonly ExportMemberInfo[],
  expenses: readonly Expense[],
): ExportMemberBalanceRow[] {
  const orderedIds: string[] = [];
  const nicknameById = new Map<string, string>();

  for (const m of members) {
    const id = String(m.id);
    if (!nicknameById.has(id)) {
      orderedIds.push(id);
    }
    nicknameById.set(id, String(m.nickname));
  }

  const report = computeTripBalances(expenses, orderedIds);

  // Include any historical/archived member IDs referenced in expenses but absent from `members`
  for (const memberId of Object.keys(report.byMember)) {
    if (!nicknameById.has(memberId)) {
      orderedIds.push(memberId);
      nicknameById.set(memberId, memberId);
    }
  }

  return orderedIds.map((memberId) => {
    const summary = Object.prototype.hasOwnProperty.call(report.byMember, memberId)
      ? report.byMember[memberId]!
      : undefined;

    return {
      memberId,
      nickname: nicknameById.get(memberId) ?? memberId,
      paidSharedMinor: summary?.paidSharedMinor ?? 0,
      spentSharedMinor: summary?.spentSharedMinor ?? 0,
      spentSoloMinor: summary?.spentSoloMinor ?? 0,
      totalMyCostMinor: summary?.spentTotalMinor ?? 0,
      settlementsSentMinor: summary?.settlementsPaidMinor ?? 0,
      settlementsReceivedMinor: summary?.settlementsReceivedMinor ?? 0,
      netBalanceMinor: summary?.netBalanceMinor ?? 0,
    };
  });
}

/**
 * Builds the 2D grid of sanitized cells containing:
 *  1. Trip Metadata Banner
 *  2. Expense Ledger (with Solo indicator, included member list, and per-member share columns)
 *  3. Balances Summary (Paid Shared, Spent Shared, Spent Solo, Total My Cost, Net Balance)
 */
function buildExportMatrix(input: TripExportInput): string[][] {
  const baseCcy = input.trip.baseCurrency;

  // Extract strictly allowlisted member id + scrubbed nickname
  const safeMembers = input.members.map((m) => ({
    id: String(m.id),
    safeNickname: scrubAccidentalPii(String(m.nickname)),
  }));

  const nicknameById = new Map<string, string>();
  for (const m of safeMembers) {
    nicknameById.set(m.id, m.safeNickname);
  }

  const activeExpenses = input.expenses
    .filter((exp) => !exp.isDeleted)
    .slice()
    .sort((a, b) => {
      if (a.expenseDate !== b.expenseDate) {
        return a.expenseDate.localeCompare(b.expenseDate);
      }
      if (a.createdAtIso !== b.createdAtIso) {
        return a.createdAtIso.localeCompare(b.createdAtIso);
      }
      return a.id.localeCompare(b.id);
    });

  // Compute balances first so `computeTripBalances` enforces all split & memberId invariants
  const balanceRows = computeExportMemberBalances(input.members, activeExpenses);

  const rows: string[][] = [];

  // Section 0: Trip header
  rows.push([
    sanitizeSpreadsheetCell('Trip'),
    sanitizeFreeTextCell(input.trip.name),
    sanitizeSpreadsheetCell('Base Currency'),
    sanitizeSpreadsheetCell(baseCcy),
  ]);
  rows.push([]);

  // Section 1: Expense Ledger
  const ledgerHeaders = [
    'Date',
    'Type',
    'Description',
    'Paid By',
    'Original Amount',
    'Original Currency',
    'FX Rate',
    `Base Amount (${baseCcy})`,
    'Split Mode',
    'Solo',
    'Included Members',
    ...safeMembers.map((m) => `Share: ${m.safeNickname} (${baseCcy})`),
  ].map((h) => sanitizeSpreadsheetCell(h));

  rows.push(ledgerHeaders);

  for (const exp of activeExpenses) {
    const solo = isSoloExpense(exp);
    const payerName = nicknameById.get(exp.payerMemberId) ?? scrubAccidentalPii(exp.payerMemberId);

    const splitKeys = Object.keys(exp.splitsBaseMinorUnits).filter((id) => !isForbiddenObjectKey(id));
    let effectiveIncludedIds: string[];
    if (solo) {
      effectiveIncludedIds = [exp.payerMemberId];
    } else if (exp.splitMode === 'equal') {
      effectiveIncludedIds = splitKeys;
    } else {
      const positiveIds = splitKeys.filter(
        (id) => (getOwnFiniteNumber(exp.splitsBaseMinorUnits, id) ?? 0) > 0,
      );
      effectiveIncludedIds = positiveIds.length > 0 ? positiveIds : splitKeys;
    }

    const includedNames = effectiveIncludedIds
      .map((id) => nicknameById.get(id) ?? scrubAccidentalPii(id))
      .join(', ');

    const fxRateStr = Number.isFinite(exp.fxRateToBase)
      ? String(Number(exp.fxRateToBase.toFixed(6)))
      : '1';

    const perMemberShares = safeMembers.map((m) => {
      const shareMinor = getOwnFiniteNumber(exp.splitsBaseMinorUnits, m.id) ?? 0;
      return sanitizeSpreadsheetCell(formatSignedMinorUnits(shareMinor, baseCcy));
    });

    rows.push([
      sanitizeFreeTextCell(exp.expenseDate),
      sanitizeSpreadsheetCell(exp.type),
      sanitizeFreeTextCell(exp.description),
      sanitizeSpreadsheetCell(payerName),
      sanitizeSpreadsheetCell(formatSignedMinorUnits(exp.originalAmountMinor, exp.originalCurrency)),
      sanitizeSpreadsheetCell(exp.originalCurrency),
      sanitizeSpreadsheetCell(fxRateStr),
      sanitizeSpreadsheetCell(formatSignedMinorUnits(exp.baseAmountMinor, baseCcy)),
      sanitizeSpreadsheetCell(exp.splitMode),
      sanitizeSpreadsheetCell(solo ? 'Yes' : 'No'),
      sanitizeSpreadsheetCell(includedNames),
      ...perMemberShares,
    ]);
  }

  rows.push([]);

  // Section 2: Balances Summary
  rows.push([sanitizeSpreadsheetCell('Balances Summary')]);
  rows.push(
    [
      'Member',
      `Paid Shared (${baseCcy})`,
      `Spent Shared (${baseCcy})`,
      `Spent Solo (${baseCcy})`,
      `Total My Cost (${baseCcy})`,
      `Net Balance (${baseCcy})`,
    ].map((h) => sanitizeSpreadsheetCell(h)),
  );

  for (const b of balanceRows) {
    rows.push([
      sanitizeFreeTextCell(b.nickname),
      formatSignedMinorUnits(b.paidSharedMinor, baseCcy),
      formatSignedMinorUnits(b.spentSharedMinor, baseCcy),
      formatSignedMinorUnits(b.spentSoloMinor, baseCcy),
      formatSignedMinorUnits(b.totalMyCostMinor, baseCcy),
      formatSignedMinorUnits(b.netBalanceMinor, baseCcy),
    ]);
  }

  return rows;
}

/**
 * Escapes a single sanitized cell per RFC-4180 CSV rules.
 */
function quoteCsvCell(cell: string): string {
  if (cell.length === 0) {
    return '';
  }
  const needsQuotes = /[,"\r\n\u0085\u2028\u2029]/.test(cell) || /^\s|\s$/.test(cell);
  if (!needsQuotes) {
    return cell;
  }
  return `"${cell.replace(/"/g, '""')}"`;
}

/**
 * Escapes double quotes in TSV cells so Google Sheets / Excel clipboard paste cannot
 * strip leading quotes or swallow subsequent tab/newline delimiters via unbalanced `"`.
 */
function quoteTsvCell(cell: string): string {
  if (!cell.includes('"')) {
    return cell;
  }
  return `"${cell.replace(/"/g, '""')}"`;
}

/**
 * Exports a trip's Expense Ledger and Balances Summary to RFC-4180 CSV prefixed
 * with a UTF-8 BOM (`\uFEFF`) for lossless Slovak/Czech diacritics in Excel.
 */
export function exportTripToCsv(input: TripExportInput): string {
  const matrix = buildExportMatrix(input);
  const csvBody = matrix.map((row) => row.map(quoteCsvCell).join(',')).join('\r\n');
  return `\uFEFF${csvBody}`;
}

/**
 * Exports a trip's Expense Ledger and Balances Summary as tab-delimited text (TSV)
 * ready for 1-click clipboard paste directly into Google Sheets.
 */
export function exportTripToSheetsTsv(input: TripExportInput): string {
  const matrix = buildExportMatrix(input);
  return matrix.map((row) => row.map(quoteTsvCell).join('\t')).join('\n');
}
