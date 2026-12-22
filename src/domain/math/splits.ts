/**
 * src/domain/math/splits.ts
 *
 * Solo-expense detection, deterministic FNV-1a 32-bit hashing, and exact BigInt
 * Largest Remainder (Hamilton) split apportionment across `equal`, `exact`,
 * `shares`, and `percentage` modes.
 */

import type { Expense, SplitMode } from '../types';
import { isForbiddenObjectKey, MathEngineError, MAX_MINOR_AMOUNT, type MathErrorCode } from './currency';

const DECIMAL_SCALE_DIGITS = 12;
const DECIMAL_SCALE = 1_000_000_000_000n; // 10^12
const HUNDRED_PERCENT_SCALED = 100n * DECIMAL_SCALE;
const PERCENT_TOLERANCE_SCALED = DECIMAL_SCALE / 100n; // 0.01%

const utf8Encoder = new TextEncoder();

export interface SoloCheckInput {
  readonly type: Expense['type'];
  readonly payerMemberId: string;
  readonly splitMode?: SplitMode;
  readonly splitInputs?: Readonly<Record<string, number>>;
  readonly splitsBaseMinorUnits?: Readonly<Record<string, number>>;
  readonly participantIds?: readonly string[];
}

export interface ApportionSplitsParams {
  readonly expenseId: string;
  readonly baseAmountMinor: number;
  readonly originalAmountMinor?: number;
  readonly splitMode: SplitMode;
  readonly participantIds: readonly string[];
  readonly splitInputs?: Readonly<Record<string, number>>;
}

export type ApportionSplitsResult =
  | { readonly ok: true; readonly splitsBaseMinorUnits: Record<string, number> }
  | { readonly ok: false; readonly code: MathErrorCode; readonly error: string };

/**
 * Computes standard FNV-1a 32-bit unsigned integer hash over the UTF-8 bytes of `input`.
 */
export function fnv1a32(input: string): number {
  const bytes = utf8Encoder.encode(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Strictly checks whether an expense is a personal Solo ("Len ja" / "Just me") expense:
 *   `expense.type === 'expense' && recipientIds.length === 1 && recipientIds[0] === expense.payerMemberId`
 *
 * Canonical participant resolution:
 * - In `equal` split mode, every checked participant key in `splitsBaseMinorUnits` (or positive key
 *   in `splitInputs`) is an active recipient — even if Hamilton rounding of a 1-minor-unit total
 *   assigns `0` to the second participant (`{ m1: 1, m2: 0 }`). Thus a 2-person equal split of
 *   `0.01 EUR` or `1 HUF` is NEVER misclassified as Solo.
 * - In `exact`, `shares`, or `percentage` modes (or when `splitMode` is omitted), recipients are
 *   keys of `splitsBaseMinorUnits` with share `> 0`.
 * - When `splitsBaseMinorUnits` is not yet populated (e.g. draft form), falls back to `participantIds`.
 */
export function isSoloExpense(expense: SoloCheckInput): boolean {
  if (!expense || expense.type !== 'expense') {
    return false;
  }
  if (
    typeof expense.payerMemberId !== 'string' ||
    expense.payerMemberId.length === 0 ||
    isForbiddenObjectKey(expense.payerMemberId)
  ) {
    return false;
  }

  let recipientIds: string[];

  if (expense.splitsBaseMinorUnits && Object.keys(expense.splitsBaseMinorUnits).length > 0) {
    const entries = Object.entries(expense.splitsBaseMinorUnits);
    for (const [key, val] of entries) {
      if (isForbiddenObjectKey(key) || typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return false;
      }
    }

    if (expense.splitMode === 'equal') {
      if (expense.splitInputs && Object.keys(expense.splitInputs).length > 0) {
        const inputEntries = Object.entries(expense.splitInputs);
        for (const [key, val] of inputEntries) {
          if (
            isForbiddenObjectKey(key) ||
            typeof val !== 'number' ||
            !Number.isFinite(val) ||
            val < 0
          ) {
            return false;
          }
        }
        const positiveInputIds = inputEntries.filter(([, val]) => val > 0).map(([key]) => key);
        recipientIds = positiveInputIds.length > 0 ? positiveInputIds : entries.map(([key]) => key);
      } else {
        recipientIds = entries.map(([key]) => key);
      }
    } else {
      recipientIds = entries.filter(([, val]) => val > 0).map(([key]) => key);
    }
  } else if (Array.isArray(expense.participantIds)) {
    const seen = new Set<string>();
    for (const id of expense.participantIds) {
      if (typeof id !== 'string' || id.length === 0 || isForbiddenObjectKey(id)) {
        return false;
      }
      seen.add(id);
    }
    recipientIds = Array.from(seen);
  } else {
    return false;
  }

  return recipientIds.length === 1 && recipientIds[0] === expense.payerMemberId;
}

function compareLexicographic(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Converts a validated non-negative finite number (`0 <= weight <= 1_000_000_000`)
 * to an exact `10^12`-scaled `BigInt` without IEEE-754 `toFixed` mantissa noise.
 */
function scaleDecimalWeightToBigInt(weight: number): bigint {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || Number.isNaN(weight)) {
    throw new MathEngineError('INVALID_SPLIT_INPUT', 'Split input weight must be a finite number.');
  }
  if (weight < 0) {
    throw new MathEngineError('NEGATIVE_SPLIT_INPUT', 'Negative split inputs are strictly forbidden.');
  }
  if (weight === 0) {
    return 0n;
  }
  if (weight > MAX_MINOR_AMOUNT) {
    throw new MathEngineError(
      'INVALID_SPLIT_INPUT',
      `Split input weight exceeds maximum bound (${MAX_MINOR_AMOUNT}).`,
    );
  }

  const decimalStr = weight >= 1e-6 ? weight.toString() : weight.toFixed(DECIMAL_SCALE_DIGITS);
  const [intPartRaw, fracPartRaw = ''] = decimalStr.split('.');
  const intPart = intPartRaw || '0';

  let scaled: bigint;
  if (fracPartRaw.length <= DECIMAL_SCALE_DIGITS) {
    const paddedFrac = fracPartRaw.padEnd(DECIMAL_SCALE_DIGITS, '0');
    scaled = BigInt(intPart + paddedFrac);
  } else {
    const keptFrac = fracPartRaw.slice(0, DECIMAL_SCALE_DIGITS);
    const nextDigit = fracPartRaw[DECIMAL_SCALE_DIGITS]!;
    scaled = BigInt(intPart + keptFrac) + (nextDigit >= '5' ? 1n : 0n);
  }

  if (scaled <= 0n) {
    throw new MathEngineError(
      'INVALID_SPLIT_INPUT',
      'Positive split weight is smaller than minimum supported precision (1e-12).',
    );
  }

  return scaled;
}

function validateAllSplitInputsNonNegative(splitInputs?: Readonly<Record<string, number>>): void {
  if (!splitInputs) return;
  for (const [key, val] of Object.entries(splitInputs)) {
    if (isForbiddenObjectKey(key)) {
      throw new MathEngineError('INVALID_MEMBER_ID', `Invalid member key "${key}" in splitInputs.`);
    }
    if (typeof val !== 'number' || !Number.isFinite(val) || Number.isNaN(val)) {
      throw new MathEngineError(
        'INVALID_SPLIT_INPUT',
        `Split input for "${key}" must be a finite number.`,
      );
    }
    if (val < 0) {
      throw new MathEngineError(
        'NEGATIVE_SPLIT_INPUT',
        `Negative split input (${val}) for "${key}" is strictly forbidden.`,
      );
    }
  }
}

/**
 * Apportions `baseAmountMinor` across `participantIds` using the Largest Remainder (Hamilton)
 * method with exact BigInt rational remainders and deterministic FNV-1a 32-bit tie-breaking
 * on `${expenseId}:${memberId}` (breaking hash ties lexicographically by `memberId`).
 *
 * Post-conditions enforced:
 * - Every resulting share is a safe integer `>= 0`
 * - `sum(shares) === baseAmountMinor`
 */
export function apportionSplitsMinorUnits(params: ApportionSplitsParams): Record<string, number> {
  const { expenseId, baseAmountMinor, originalAmountMinor, splitMode, participantIds, splitInputs } =
    params;

  if (typeof expenseId !== 'string') {
    throw new MathEngineError('INVALID_EXPENSE', 'expenseId must be a string.');
  }

  if (
    typeof baseAmountMinor !== 'number' ||
    !Number.isSafeInteger(baseAmountMinor) ||
    baseAmountMinor <= 0 ||
    baseAmountMinor > MAX_MINOR_AMOUNT
  ) {
    throw new MathEngineError(
      'INVALID_MINOR_UNITS',
      `baseAmountMinor must be a safe integer within 1..${MAX_MINOR_AMOUNT}.`,
    );
  }

  if (!Array.isArray(participantIds) || participantIds.length === 0) {
    throw new MathEngineError('NO_PARTICIPANTS', 'At least one participant is required to split an expense.');
  }

  const seenParticipants = new Set<string>();
  for (const id of participantIds) {
    if (typeof id !== 'string' || id.trim().length === 0 || isForbiddenObjectKey(id)) {
      throw new MathEngineError('INVALID_MEMBER_ID', `Invalid participant memberId: "${String(id)}".`);
    }
    if (seenParticipants.has(id)) {
      throw new MathEngineError(
        'DUPLICATE_PARTICIPANT',
        `Duplicate participant memberId "${id}" is not allowed.`,
      );
    }
    seenParticipants.add(id);
  }

  validateAllSplitInputsNonNegative(splitInputs);

  const weights: bigint[] = [];
  let totalWeight = 0n;

  switch (splitMode) {
    case 'equal': {
      for (let i = 0; i < participantIds.length; i += 1) {
        weights.push(1n);
      }
      totalWeight = BigInt(participantIds.length);
      break;
    }

    case 'exact': {
      const targetOriginalMinor = originalAmountMinor ?? baseAmountMinor;
      if (
        typeof targetOriginalMinor !== 'number' ||
        !Number.isSafeInteger(targetOriginalMinor) ||
        targetOriginalMinor <= 0
      ) {
        throw new MathEngineError(
          'INVALID_MINOR_UNITS',
          'originalAmountMinor must be a positive safe integer for exact splits.',
        );
      }
      if (!splitInputs) {
        throw new MathEngineError('INVALID_SPLIT_INPUT', 'splitInputs are required for exact split mode.');
      }

      let exactSum = 0;
      for (const memberId of participantIds) {
        const rawVal = Object.prototype.hasOwnProperty.call(splitInputs, memberId)
          ? splitInputs[memberId]!
          : 0;
        if (!Number.isSafeInteger(rawVal) || rawVal < 0) {
          throw new MathEngineError(
            rawVal < 0 ? 'NEGATIVE_SPLIT_INPUT' : 'INVALID_SPLIT_INPUT',
            'Exact split input must be a non-negative safe integer in originalCurrency minor units.',
          );
        }
        exactSum += rawVal;
        const w = BigInt(rawVal);
        weights.push(w);
        totalWeight += w;
      }

      if (!Number.isSafeInteger(exactSum) || exactSum !== targetOriginalMinor) {
        throw new MathEngineError(
          'EXACT_SUM_MISMATCH',
          `Exact split inputs sum to ${exactSum}, expected ${targetOriginalMinor}.`,
        );
      }
      break;
    }

    case 'shares': {
      if (!splitInputs) {
        throw new MathEngineError('INVALID_SPLIT_INPUT', 'splitInputs are required for shares split mode.');
      }
      for (const memberId of participantIds) {
        const rawWeight = Object.prototype.hasOwnProperty.call(splitInputs, memberId)
          ? splitInputs[memberId]!
          : 0;
        const w = scaleDecimalWeightToBigInt(rawWeight);
        weights.push(w);
        totalWeight += w;
      }
      if (totalWeight <= 0n) {
        throw new MathEngineError(
          'ZERO_TOTAL_SHARES',
          'At least one participant must have a positive share weight (> 0).',
        );
      }
      break;
    }

    case 'percentage': {
      if (!splitInputs) {
        throw new MathEngineError(
          'INVALID_SPLIT_INPUT',
          'splitInputs are required for percentage split mode.',
        );
      }
      for (const memberId of participantIds) {
        const rawPct = Object.prototype.hasOwnProperty.call(splitInputs, memberId)
          ? splitInputs[memberId]!
          : 0;
        const w = scaleDecimalWeightToBigInt(rawPct);
        weights.push(w);
        totalWeight += w;
      }
      const diff =
        totalWeight >= HUNDRED_PERCENT_SCALED
          ? totalWeight - HUNDRED_PERCENT_SCALED
          : HUNDRED_PERCENT_SCALED - totalWeight;

      if (diff > PERCENT_TOLERANCE_SCALED || totalWeight <= 0n) {
        const approxPct = Number(totalWeight) / Number(DECIMAL_SCALE);
        throw new MathEngineError(
          'PERCENTAGE_SUM_MISMATCH',
          `Percentages sum to ${approxPct.toFixed(4)}%, which is outside 100% ± 0.01%.`,
        );
      }
      break;
    }

    default: {
      const exhaustiveCheck: never = splitMode;
      throw new MathEngineError('INVALID_SPLIT_MODE', `Unsupported split mode: ${String(exhaustiveCheck)}.`);
    }
  }

  // Largest Remainder (Hamilton) apportionment using exact BigInt division
  const baseBig = BigInt(baseAmountMinor);
  interface Candidate {
    memberId: string;
    floorShare: number;
    remainderNumerator: bigint;
    tieHash: number;
  }

  const candidates: Candidate[] = [];
  let floorSum = 0;

  for (let i = 0; i < participantIds.length; i += 1) {
    const memberId = participantIds[i]!;
    const weight = weights[i]!;
    const numerator = baseBig * weight;
    const floorBig = numerator / totalWeight;
    const remBig = numerator % totalWeight;
    const floorNum = Number(floorBig);

    floorSum += floorNum;
    candidates.push({
      memberId,
      floorShare: floorNum,
      remainderNumerator: remBig,
      tieHash: fnv1a32(`${expenseId}:${memberId}`),
    });
  }

  const remainderUnitsToDistribute = baseAmountMinor - floorSum;
  if (remainderUnitsToDistribute < 0 || remainderUnitsToDistribute >= participantIds.length) {
    throw new MathEngineError(
      'SPLIT_INVARIANT_VIOLATION',
      'Hamilton remainder count fell outside mathematical bounds.',
    );
  }

  if (remainderUnitsToDistribute > 0) {
    candidates.sort((a, b) => {
      if (a.remainderNumerator !== b.remainderNumerator) {
        return a.remainderNumerator > b.remainderNumerator ? -1 : 1; // Largest remainder first
      }
      if (a.tieHash !== b.tieHash) {
        return a.tieHash < b.tieHash ? -1 : 1; // Deterministic FNV-1a 32-bit tie-breaker
      }
      return compareLexicographic(a.memberId, b.memberId);
    });

    for (let i = 0; i < remainderUnitsToDistribute; i += 1) {
      candidates[i]!.floorShare += 1;
    }
  }

  // Assemble map in original participantIds order and verify strict post-conditions
  const shareByMember = new Map<string, number>();
  for (const c of candidates) {
    shareByMember.set(c.memberId, c.floorShare);
  }

  const result: Record<string, number> = {};
  let verifiedSum = 0;
  for (const memberId of participantIds) {
    const share = shareByMember.get(memberId);
    if (share === undefined || !Number.isSafeInteger(share) || share < 0) {
      throw new MathEngineError(
        'SPLIT_INVARIANT_VIOLATION',
        `Computed share for "${memberId}" violated non-negative integer invariant.`,
      );
    }
    result[memberId] = share === 0 ? 0 : share;
    verifiedSum += share;
  }

  if (verifiedSum !== baseAmountMinor) {
    throw new MathEngineError(
      'SPLIT_INVARIANT_VIOLATION',
      `Computed shares sum (${verifiedSum}) did not match baseAmountMinor (${baseAmountMinor}).`,
    );
  }

  return result;
}

/**
 * Non-throwing structured wrapper around `apportionSplitsMinorUnits` for live form validation.
 */
export function tryApportionSplitsMinorUnits(params: ApportionSplitsParams): ApportionSplitsResult {
  try {
    const splitsBaseMinorUnits = apportionSplitsMinorUnits(params);
    return { ok: true, splitsBaseMinorUnits };
  } catch (err) {
    if (err instanceof MathEngineError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'SPLIT_INVARIANT_VIOLATION', error: 'Failed to apportion splits.' };
  }
}
