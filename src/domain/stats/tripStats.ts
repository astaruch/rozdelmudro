/**
 * src/domain/stats/tripStats.ts
 *
 * Pure deterministic analytics engine for Phase 4 "Štatistiky pre fajnšmekrov" / Expert Statistics.
 *
 * Key invariants:
 * - Strictly excludes soft-deleted (`isDeleted: true`) and settlement (`type === 'settlement'`) records
 *   from all spending and payment statistics (matching PR #2).
 * - Uses canonical `isSoloExpense(exp)` from `src/domain/math` to classify personal "Len ja" (Solo) items.
 * - Supports toggling `includeSolo` (`true` by default) to include or exclude Solo expenses across
 *   personal totals, top payer, highest consumer, largest expense, member bars, daily timeline,
 *   and top expenses / payer shares.
 * - Protects all dynamic lookups with `Map` instances and `isForbiddenObjectKey` guards.
 * - Uses deterministic code-point tie-breakers (`memberId` ASC, `id` ASC) across all rankings.
 */

import { isForbiddenObjectKey, isSoloExpense, MAX_MINOR_AMOUNT } from '../math';
import type { Expense, SplitMode, TripMember } from '../types';

export type StatsExpenseInput = Pick<
  Expense,
  | 'id'
  | 'type'
  | 'description'
  | 'payerMemberId'
  | 'baseAmountMinor'
  | 'splitsBaseMinorUnits'
  | 'expenseDate'
  | 'isDeleted'
> & {
  readonly splitMode?: SplitMode;
  readonly splitInputs?: Readonly<Record<string, number>>;
};

export type StatsMemberInput = Pick<TripMember, 'id' | 'nickname' | 'isArchived'>;

export interface ComputeTripStatsInput {
  readonly expenses: readonly StatsExpenseInput[];
  readonly members: readonly StatsMemberInput[];
  readonly perspectiveMemberId?: string | null;
  readonly includeSolo?: boolean;
}

export interface TopPayerStat {
  readonly memberId: string;
  readonly nickname: string;
  readonly paidOutMinor: number;
  /** Exact percentage in range 0..100 (rounded to at most 2 decimal places, e.g. 42.5) */
  readonly sharePercent: number;
}

export interface HighestConsumerStat {
  readonly memberId: string;
  readonly nickname: string;
  readonly spentMinor: number;
  readonly sharedSpentMinor: number;
  readonly soloSpentMinor: number;
}

export interface TopExpenseStat {
  readonly id: string;
  readonly description: string;
  readonly expenseDate: string;
  readonly payerMemberId: string;
  readonly payerNickname: string;
  readonly baseAmountMinor: number;
  /** Percentage of `totalIncludedSpendMinor` in range 0..100 */
  readonly shareOfTotalPercent: number;
  readonly isSolo: boolean;
}

export interface MemberBarStat {
  readonly memberId: string;
  readonly nickname: string;
  readonly isArchived: boolean;
  readonly paidMinor: number;
  readonly spentMinor: number;
  readonly sharedSpentMinor: number;
  readonly soloSpentMinor: number;
}

export interface DailyTimelineStat {
  readonly date: string;
  readonly groupSpendMinor: number;
  readonly myShareMinor: number;
  readonly expenseCount: number;
}

export interface PayerShareStat {
  readonly memberId: string;
  readonly nickname: string;
  readonly paidMinor: number;
  readonly sharePercent: number;
}

export interface TripStatsReport {
  readonly includeSolo: boolean;
  readonly perspectiveMemberId: string | null;
  readonly totalExpenseCount: number;
  readonly includedExpenseCount: number;
  readonly soloExpenseCount: number;
  readonly totalSharedGroupSpendMinor: number;
  readonly totalSoloSpendMinor: number;
  readonly totalIncludedSpendMinor: number;
  readonly activeDaysCount: number;
  readonly sharedActiveDaysCount: number;
  readonly dailyAverageGroupMinor: number;
  readonly mySharedCostMinor: number;
  readonly mySoloCostMinor: number;
  readonly myTotalCostMinor: number;
  readonly myPaidOutMinor: number;
  readonly myDailyAverageMinor: number;
  readonly topPayer: TopPayerStat | null;
  readonly highestConsumer: HighestConsumerStat | null;
  readonly largestExpense: TopExpenseStat | null;
  readonly memberBars: MemberBarStat[];
  readonly dailyTimeline: DailyTimelineStat[];
  readonly topExpenses: TopExpenseStat[];
  readonly payerShares: PayerShareStat[];
}

interface InternalMemberAccumulator {
  readonly memberId: string;
  nickname: string;
  isArchived: boolean;
  paidSharedMinor: number;
  paidSoloMinor: number;
  sharedSpentMinor: number;
  soloSpentMinor: number;
}

interface ValidatedSpendingExpense {
  readonly exp: StatsExpenseInput;
  readonly isSolo: boolean;
  readonly normalizedDate: string;
}

function compareLexicographic(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isValidMemberId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0 && !isForbiddenObjectKey(id);
}

/**
 * Computes an exact 0..100 percentage rounded to at most 2 decimal places
 * without IEEE-754 floating-point drift (e.g. 1700 / 4000 -> 42.5, 1400 / 10000 -> 14).
 */
export function computeSharePercent(partMinor: number, totalMinor: number): number {
  if (
    totalMinor <= 0 ||
    partMinor <= 0 ||
    !Number.isFinite(partMinor) ||
    !Number.isFinite(totalMinor)
  ) {
    return 0;
  }
  if (partMinor >= totalMinor) {
    return 100;
  }
  const rawPct = (partMinor * 100) / totalMinor;
  const cleaned = Number(rawPct.toPrecision(12));
  const rounded = Math.round(cleaned * 100) / 100;
  return Math.min(100, Math.max(0, rounded));
}

function validateSpendingExpense(exp: StatsExpenseInput): ValidatedSpendingExpense | null {
  if (!exp || typeof exp !== 'object') return null;
  // Strictly exclude soft-deleted items and all settlement transfers (PR #2 invariant)
  if (exp.isDeleted === true || exp.type !== 'expense') {
    return null;
  }
  if (!isValidMemberId(exp.payerMemberId)) {
    return null;
  }
  if (
    typeof exp.baseAmountMinor !== 'number' ||
    !Number.isSafeInteger(exp.baseAmountMinor) ||
    exp.baseAmountMinor <= 0 ||
    exp.baseAmountMinor > MAX_MINOR_AMOUNT
  ) {
    return null;
  }
  if (
    !exp.splitsBaseMinorUnits ||
    typeof exp.splitsBaseMinorUnits !== 'object' ||
    Array.isArray(exp.splitsBaseMinorUnits)
  ) {
    return null;
  }

  const entries = Object.entries(exp.splitsBaseMinorUnits);
  if (entries.length === 0) return null;

  let splitSum = 0;
  for (const [participantId, share] of entries) {
    if (
      !isValidMemberId(participantId) ||
      typeof share !== 'number' ||
      !Number.isSafeInteger(share) ||
      share < 0
    ) {
      return null;
    }
    splitSum += share;
  }

  if (!Number.isSafeInteger(splitSum) || splitSum !== exp.baseAmountMinor) {
    return null;
  }

  const normalizedDate =
    typeof exp.expenseDate === 'string' && exp.expenseDate.trim().length > 0
      ? exp.expenseDate.trim()
      : '1970-01-01';

  return {
    exp,
    isSolo: isSoloExpense(exp),
    normalizedDate,
  };
}

/**
 * Computes full deterministic trip statistics for `StatsView` and unit tests.
 */
export function computeTripStats(input: ComputeTripStatsInput): TripStatsReport {
  const includeSolo = input.includeSolo !== false;
  const resolvedPerspectiveId = isValidMemberId(input.perspectiveMemberId)
    ? input.perspectiveMemberId
    : null;

  const memberMap = new Map<string, InternalMemberAccumulator>();

  const ensureMember = (
    memberId: string,
    nicknameFallback?: string,
    isArchivedFallback = true,
  ): InternalMemberAccumulator => {
    let acc = memberMap.get(memberId);
    if (!acc) {
      acc = {
        memberId,
        nickname: nicknameFallback ?? memberId,
        isArchived: isArchivedFallback,
        paidSharedMinor: 0,
        paidSoloMinor: 0,
        sharedSpentMinor: 0,
        soloSpentMinor: 0,
      };
      memberMap.set(memberId, acc);
    }
    return acc;
  };

  for (const member of input.members) {
    if (!member || !isValidMemberId(member.id)) continue;
    const trimmedNickname =
      typeof member.nickname === 'string' && member.nickname.trim().length > 0
        ? member.nickname.trim()
        : member.id;
    const existing = memberMap.get(member.id);
    if (existing) {
      existing.nickname = trimmedNickname;
      existing.isArchived = Boolean(member.isArchived);
    } else {
      ensureMember(member.id, trimmedNickname, Boolean(member.isArchived));
    }
  }

  const allValidExpenses: ValidatedSpendingExpense[] = [];
  for (const rawExp of input.expenses) {
    const validated = validateSpendingExpense(rawExp);
    if (validated) {
      allValidExpenses.push(validated);
    }
  }

  let totalSharedGroupSpendMinor = 0;
  let totalSoloSpendMinor = 0;
  let soloExpenseCount = 0;
  const sharedActiveDates = new Set<string>();

  for (const { exp, isSolo, normalizedDate } of allValidExpenses) {
    const payerAcc = ensureMember(exp.payerMemberId);

    if (isSolo) {
      soloExpenseCount += 1;
      totalSoloSpendMinor += exp.baseAmountMinor;
      payerAcc.paidSoloMinor += exp.baseAmountMinor;
      payerAcc.soloSpentMinor += exp.baseAmountMinor;
    } else {
      sharedActiveDates.add(normalizedDate);
      totalSharedGroupSpendMinor += exp.baseAmountMinor;
      payerAcc.paidSharedMinor += exp.baseAmountMinor;

      for (const [participantId, share] of Object.entries(exp.splitsBaseMinorUnits)) {
        if (!isValidMemberId(participantId)) continue;
        const participantAcc = ensureMember(participantId);
        if (share > 0) {
          participantAcc.sharedSpentMinor += share;
        }
      }
    }
  }

  const includedExpenses = includeSolo
    ? allValidExpenses
    : allValidExpenses.filter((item) => !item.isSolo);

  const totalIncludedSpendMinor =
    totalSharedGroupSpendMinor + (includeSolo ? totalSoloSpendMinor : 0);

  // Build chronological daily timeline and count distinct active dates
  const dailyMap = new Map<
    string,
    { groupSpendMinor: number; myShareMinor: number; expenseCount: number }
  >();

  for (const { exp, isSolo, normalizedDate } of includedExpenses) {
    let bucket = dailyMap.get(normalizedDate);
    if (!bucket) {
      bucket = { groupSpendMinor: 0, myShareMinor: 0, expenseCount: 0 };
      dailyMap.set(normalizedDate, bucket);
    }
    bucket.groupSpendMinor += exp.baseAmountMinor;
    bucket.expenseCount += 1;

    if (resolvedPerspectiveId) {
      if (isSolo) {
        if (exp.payerMemberId === resolvedPerspectiveId) {
          bucket.myShareMinor += exp.baseAmountMinor;
        }
      } else if (
        Object.prototype.hasOwnProperty.call(exp.splitsBaseMinorUnits, resolvedPerspectiveId)
      ) {
        bucket.myShareMinor += exp.splitsBaseMinorUnits[resolvedPerspectiveId] ?? 0;
      }
    }
  }

  const dailyTimeline: DailyTimelineStat[] = Array.from(dailyMap.entries())
    .sort(([dateA], [dateB]) => compareLexicographic(dateA, dateB))
    .map(([date, data]) => ({
      date,
      groupSpendMinor: data.groupSpendMinor,
      myShareMinor: data.myShareMinor,
      expenseCount: data.expenseCount,
    }));

  const activeDaysCount = includedExpenses.length > 0 ? Math.max(1, dailyTimeline.length) : 0;
  const sharedActiveDaysCount = sharedActiveDates.size;
  const dailyAverageGroupMinor =
    sharedActiveDaysCount > 0 ? Math.round(totalSharedGroupSpendMinor / sharedActiveDaysCount) : 0;

  const perspectiveAcc = resolvedPerspectiveId ? memberMap.get(resolvedPerspectiveId) : undefined;
  const mySharedCostMinor = perspectiveAcc?.sharedSpentMinor ?? 0;
  const mySoloCostMinor = perspectiveAcc?.soloSpentMinor ?? 0;
  const myTotalCostMinor = mySharedCostMinor + (includeSolo ? mySoloCostMinor : 0);
  const myPaidOutMinor =
    (perspectiveAcc?.paidSharedMinor ?? 0) +
    (includeSolo ? (perspectiveAcc?.paidSoloMinor ?? 0) : 0);
  const myDailyAverageMinor =
    activeDaysCount > 0 ? Math.round(myTotalCostMinor / activeDaysCount) : 0;

  // Compute Top Payer ("Bankár výletu"), Highest Consumer, Member Bars, and Payer Shares
  let topPayer: TopPayerStat | null = null;
  let highestConsumer: HighestConsumerStat | null = null;
  const memberBars: MemberBarStat[] = [];
  const payerShares: PayerShareStat[] = [];

  for (const acc of memberMap.values()) {
    const paidMinor = acc.paidSharedMinor + (includeSolo ? acc.paidSoloMinor : 0);
    const sharedSpentMinor = acc.sharedSpentMinor;
    const soloSpentMinor = includeSolo ? acc.soloSpentMinor : 0;
    const spentMinor = sharedSpentMinor + soloSpentMinor;

    if (!acc.isArchived || paidMinor > 0 || spentMinor > 0) {
      memberBars.push({
        memberId: acc.memberId,
        nickname: acc.nickname,
        isArchived: acc.isArchived,
        paidMinor,
        spentMinor,
        sharedSpentMinor,
        soloSpentMinor,
      });
    }

    if (paidMinor > 0 && totalIncludedSpendMinor > 0) {
      const sharePercent = computeSharePercent(paidMinor, totalIncludedSpendMinor);
      payerShares.push({
        memberId: acc.memberId,
        nickname: acc.nickname,
        paidMinor,
        sharePercent,
      });

      if (
        !topPayer ||
        paidMinor > topPayer.paidOutMinor ||
        (paidMinor === topPayer.paidOutMinor &&
          compareLexicographic(acc.memberId, topPayer.memberId) < 0)
      ) {
        topPayer = {
          memberId: acc.memberId,
          nickname: acc.nickname,
          paidOutMinor: paidMinor,
          sharePercent,
        };
      }
    }

    if (spentMinor > 0) {
      if (
        !highestConsumer ||
        spentMinor > highestConsumer.spentMinor ||
        (spentMinor === highestConsumer.spentMinor &&
          compareLexicographic(acc.memberId, highestConsumer.memberId) < 0)
      ) {
        highestConsumer = {
          memberId: acc.memberId,
          nickname: acc.nickname,
          spentMinor,
          sharedSpentMinor,
          soloSpentMinor,
        };
      }
    }
  }

  // Sort memberBars: Math.max(paidMinor, spentMinor) DESC, then nickname ASC, then memberId ASC
  memberBars.sort((a, b) => {
    const maxA = Math.max(a.paidMinor, a.spentMinor);
    const maxB = Math.max(b.paidMinor, b.spentMinor);
    if (maxB !== maxA) {
      return maxB - maxA;
    }
    const nameCmp = a.nickname.localeCompare(b.nickname, 'sk', { sensitivity: 'base' });
    if (nameCmp !== 0) {
      return nameCmp;
    }
    const exactNameCmp = compareLexicographic(a.nickname, b.nickname);
    if (exactNameCmp !== 0) {
      return exactNameCmp;
    }
    return compareLexicographic(a.memberId, b.memberId);
  });

  // Sort payerShares: paidMinor DESC, then memberId ASC (matches topPayer tie-breaker)
  payerShares.sort((a, b) => {
    if (b.paidMinor !== a.paidMinor) {
      return b.paidMinor - a.paidMinor;
    }
    return compareLexicographic(a.memberId, b.memberId);
  });

  // Sort included expenses for largestExpense & topExpenses (top 5)
  const sortedByAmountDesc = includedExpenses.slice().sort((a, b) => {
    if (b.exp.baseAmountMinor !== a.exp.baseAmountMinor) {
      return b.exp.baseAmountMinor - a.exp.baseAmountMinor;
    }
    if (b.normalizedDate !== a.normalizedDate) {
      return compareLexicographic(b.normalizedDate, a.normalizedDate);
    }
    return compareLexicographic(a.exp.id, b.exp.id);
  });

  const toTopExpenseStat = ({ exp, isSolo, normalizedDate }: ValidatedSpendingExpense): TopExpenseStat => ({
    id: exp.id,
    description: exp.description,
    expenseDate: normalizedDate,
    payerMemberId: exp.payerMemberId,
    payerNickname: memberMap.get(exp.payerMemberId)?.nickname ?? exp.payerMemberId,
    baseAmountMinor: exp.baseAmountMinor,
    shareOfTotalPercent: computeSharePercent(exp.baseAmountMinor, totalIncludedSpendMinor),
    isSolo,
  });

  const topExpenses = sortedByAmountDesc.slice(0, 5).map(toTopExpenseStat);
  const largestExpense = topExpenses[0] ?? null;

  return {
    includeSolo,
    perspectiveMemberId: resolvedPerspectiveId,
    totalExpenseCount: allValidExpenses.length,
    includedExpenseCount: includedExpenses.length,
    soloExpenseCount,
    totalSharedGroupSpendMinor,
    totalSoloSpendMinor,
    totalIncludedSpendMinor,
    activeDaysCount,
    sharedActiveDaysCount,
    dailyAverageGroupMinor,
    mySharedCostMinor,
    mySoloCostMinor,
    myTotalCostMinor,
    myPaidOutMinor,
    myDailyAverageMinor,
    topPayer,
    highestConsumer,
    largestExpense,
    memberBars,
    dailyTimeline,
    topExpenses,
    payerShares,
  };
}
