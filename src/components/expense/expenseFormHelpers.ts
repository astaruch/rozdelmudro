import {
  evaluateAmountExpressionToMinor,
  evaluateExpression,
  getCurrencyDecimals,
} from '../../domain/math';
import {
  cleanMemberNickname,
  normalizeMemberNicknameFolded,
} from '../../domain/memberBatch';
import {
  CURRENCY_DECIMALS,
  type Expense,
  type SupportedCurrency,
  type TripMember,
} from '../../domain/types';

export const SUPPORTED_CURRENCIES_LIST = Object.keys(CURRENCY_DECIMALS) as SupportedCurrency[];
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const MATH_OPERATORS: ReadonlyArray<{ id: string; symbol: string }> = [
  { id: 'add', symbol: '+' },
  { id: 'sub', symbol: '-' },
  { id: 'mul', symbol: '×' },
  { id: 'div', symbol: '÷' },
  { id: 'lparen', symbol: '(' },
  { id: 'rparen', symbol: ')' },
];

export type FxOverrideMode = 'auto-ecb' | 'manual-rate' | 'manual-base-amount';

export type AutoFxFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ready';
      rate: number;
      rateDate: string;
      fromCache: boolean;
      isApproximateOfflineFallback: boolean;
    }
  | { status: 'error'; error: string };

export type MathFocusTarget =
  | { kind: 'main' }
  | { kind: 'exact-split'; memberId: string }
  | { kind: 'fx-base' };

export type ExactSplitEval =
  | { ok: true; minor: number; hasOperator: boolean }
  | { ok: false; reason: 'negative' | 'invalid' };

export function getTodayLocalIsoDate(): string {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatMinorForInput(minor: number, currency: SupportedCurrency): string {
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) {
    return String(minor);
  }
  return (minor / Math.pow(10, decimals)).toFixed(decimals);
}

export function formatFxRateForDisplay(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  return Number(rate.toPrecision(6)).toString();
}

export function formatCleanPercentageSum(sum: number): string {
  if (!Number.isFinite(sum)) return '0';
  const rounded = Math.round(sum * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Distributes 100.00% (`10_000` basis points) evenly across `memberIds` so e.g.
 * 3 checked members initialize to `33.34 / 33.33 / 33.33` (exact 100.00% sum).
 */
export function buildEvenPercentageStrings(memberIds: readonly string[]): Record<string, string> {
  const count = memberIds.length;
  if (count === 0) return {};
  const totalBasisPoints = 10_000;
  const baseBps = Math.floor(totalBasisPoints / count);
  const remBps = totalBasisPoints % count;

  const out: Record<string, string> = {};
  for (let i = 0; i < count; i += 1) {
    const memberId = memberIds[i]!;
    const bps = baseBps + (i < remBps ? 1 : 0);
    out[memberId] = bps % 100 === 0 ? String(bps / 100) : (bps / 100).toFixed(2);
  }
  return out;
}

/**
 * Parses a decimal input string (`1`, `2`, `0.5`, `33,33`) allowing a single `.` or `,`.
 */
export function parseNonNegativeDecimalInput(
  raw: string,
): { ok: true; value: number } | { ok: false; reason: 'negative' | 'invalid' } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: 0 };
  }
  if (trimmed.startsWith('-') || trimmed.startsWith('\u2212')) {
    return { ok: false, reason: 'negative' };
  }
  const normalized = trimmed.replace(',', '.');
  if ((trimmed.match(/[.,]/g)?.length ?? 0) > 1) {
    return { ok: false, reason: 'invalid' };
  }
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) {
    return { ok: false, reason: 'invalid' };
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return { ok: false, reason: 'invalid' };
  }
  if (num < 0) {
    return { ok: false, reason: 'negative' };
  }
  return { ok: true, value: num };
}

/**
 * Evaluates a per-member `exact` split string (supporting `0` and inline math like `10 + 5,50`).
 */
export function evaluateExactSplitStringToMinor(
  raw: string,
  currency: SupportedCurrency,
): ExactSplitEval {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, minor: 0, hasOperator: false };
  }
  const hasOperator = /[+\-*×/÷()]/.test(trimmed);
  const exprRes = evaluateExpression(trimmed);
  if (!exprRes.ok) {
    return { ok: false, reason: 'invalid' };
  }
  if (exprRes.value < 0) {
    return { ok: false, reason: 'negative' };
  }
  if (exprRes.value === 0) {
    return { ok: true, minor: 0, hasOperator };
  }
  const minorRes = evaluateAmountExpressionToMinor(trimmed, currency);
  if (!minorRes.ok) {
    return {
      ok: false,
      reason: minorRes.code === 'NON_POSITIVE_AMOUNT' ? 'negative' : 'invalid',
    };
  }
  return { ok: true, minor: minorRes.amountMinor, hasOperator };
}

export function getDisplayedMembersForForm(
  members: readonly TripMember[],
  editingExpense?: Expense | null,
): TripMember[] {
  const referencedInEdit = new Set<string>();
  if (editingExpense) {
    referencedInEdit.add(editingExpense.payerMemberId);
    for (const key of Object.keys(editingExpense.splitsBaseMinorUnits)) {
      referencedInEdit.add(key);
    }
    for (const key of Object.keys(editingExpense.splitInputs)) {
      referencedInEdit.add(key);
    }
  }
  const filtered = members.filter((m) => !m.isArchived || referencedInEdit.has(m.id));
  return filtered.length > 0 ? filtered : [...members];
}

/**
 * Returns IDs of archived members in `displayedMembers` whose normalized nickname
 * collides with at least one active member, so Edit mode can disambiguate them.
 */
export function getArchivedDisambiguationIds(displayedMembers: readonly TripMember[]): Set<string> {
  const activeFolded = new Set<string>();
  for (const m of displayedMembers) {
    if (!m.isArchived) {
      activeFolded.add(normalizeMemberNicknameFolded(cleanMemberNickname(m.nickname)));
    }
  }
  const collisions = new Set<string>();
  for (const m of displayedMembers) {
    if (m.isArchived) {
      const folded = normalizeMemberNicknameFolded(cleanMemberNickname(m.nickname));
      if (activeFolded.has(folded)) {
        collisions.add(m.id);
      }
    }
  }
  return collisions;
}
