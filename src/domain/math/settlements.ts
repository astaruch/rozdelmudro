/**
 * src/domain/math/settlements.ts
 *
 * Trip balance ledger computation (including Solo expense separation and PR #2
 * strict exclusion of settlements from `Spent` / `Paid Out-of-Pocket`) and
 * deterministic greedy Min-Cash-Flow settlement solver.
 */

import type { Expense, SettlementTransfer, SplitMode } from '../types';
import { isForbiddenObjectKey, MathEngineError, MAX_MINOR_AMOUNT } from './currency';
import { isSoloExpense } from './splits';

export type LedgerExpenseInput = Pick<
  Expense,
  | 'id'
  | 'type'
  | 'payerMemberId'
  | 'baseAmountMinor'
  | 'splitsBaseMinorUnits'
  | 'isDeleted'
> & {
  readonly splitMode?: SplitMode;
  readonly splitInputs?: Readonly<Record<string, number>>;
};

export interface MemberBalanceSummary {
  readonly memberId: string;
  /** Positive = owed money by group; Negative = owes money to group; 0 = settled */
  netBalanceMinor: number;
  /** Out-of-pocket non-settlement payments (alias of `paidTotalMinor`, excludes settlements) */
  paidOutMinor: number;
  /** Non-settlement group/shared expenses paid by this member */
  paidSharedMinor: number;
  /** Non-settlement solo (`Len ja`) expenses paid by this member */
  paidSoloMinor: number;
  /** Total non-settlement expenses paid (`paidSharedMinor + paidSoloMinor`) */
  paidTotalMinor: number;
  /** Personal share of shared group expenses (strictly excludes settlements per PR #2) */
  spentSharedMinor: number;
  /** Personal solo (`Len ja`) expenses (strictly excludes settlements per PR #2) */
  spentSoloMinor: number;
  /** Total personal trip cost (`spentSharedMinor + spentSoloMinor`, excludes settlements per PR #2) */
  spentTotalMinor: number;
  /** Total settlement transfers sent by this member */
  settlementsPaidMinor: number;
  /** Total settlement transfers received by this member */
  settlementsReceivedMinor: number;
}

export interface TripBalancesReport {
  readonly byMember: Record<string, MemberBalanceSummary>;
  readonly netBalancesMinor: Record<string, number>;
  readonly totalSharedSpentMinor: number;
  readonly totalSoloSpentMinor: number;
  readonly totalSpentMinor: number;
  readonly transfers: SettlementTransfer[];
}

function compareLexicographic(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function createEmptyMemberSummary(memberId: string): MemberBalanceSummary {
  return {
    memberId,
    netBalanceMinor: 0,
    paidOutMinor: 0,
    paidSharedMinor: 0,
    paidSoloMinor: 0,
    paidTotalMinor: 0,
    spentSharedMinor: 0,
    spentSoloMinor: 0,
    spentTotalMinor: 0,
    settlementsPaidMinor: 0,
    settlementsReceivedMinor: 0,
  };
}

function assertValidMemberId(memberId: string): void {
  if (typeof memberId !== 'string' || memberId.trim().length === 0 || isForbiddenObjectKey(memberId)) {
    throw new MathEngineError('INVALID_MEMBER_ID', `Invalid memberId: "${String(memberId)}".`);
  }
}

/**
 * Computes per-member net balances, paid out-of-pocket totals, and personal `Spent`
 * metrics across all active (`!isDeleted`) expenses and settlements.
 *
 * Key invariants:
 * - Ignores `isDeleted: true` items
 * - Validates `baseAmountMinor > 0`, every `share >= 0`, and `sum(shares) === baseAmountMinor`
 * - `type === 'settlement'` adjusts `netBalanceMinor` ONLY (never inflates `paid*` or `spent*`, per PR #2)
 * - Solo expenses (`isSoloExpense`) have zero net balance impact while adding to `spentSoloMinor` / `spentTotalMinor`
 */
export function computeTripBalances(
  expenses: readonly LedgerExpenseInput[],
  memberIds: readonly string[],
): TripBalancesReport {
  const byMember: Record<string, MemberBalanceSummary> = {};

  const ensureMember = (memberId: string): MemberBalanceSummary => {
    assertValidMemberId(memberId);
    let existing = Object.prototype.hasOwnProperty.call(byMember, memberId)
      ? byMember[memberId]
      : undefined;
    if (!existing) {
      existing = createEmptyMemberSummary(memberId);
      byMember[memberId] = existing;
    }
    return existing;
  };

  for (const memberId of memberIds) {
    ensureMember(memberId);
  }

  let totalSharedSpentMinor = 0;
  let totalSoloSpentMinor = 0;

  for (const exp of expenses) {
    if (exp.isDeleted) {
      continue;
    }

    if (exp.type !== 'expense' && exp.type !== 'settlement') {
      throw new MathEngineError(
        'INVALID_EXPENSE',
        `Invalid expense type "${String(exp.type)}" on "${exp.id}".`,
      );
    }

    if (
      typeof exp.baseAmountMinor !== 'number' ||
      !Number.isSafeInteger(exp.baseAmountMinor) ||
      exp.baseAmountMinor <= 0 ||
      exp.baseAmountMinor > MAX_MINOR_AMOUNT
    ) {
      throw new MathEngineError(
        'INVALID_EXPENSE',
        `Expense "${exp.id}" has invalid baseAmountMinor (${String(exp.baseAmountMinor)}).`,
      );
    }

    if (!exp.splitsBaseMinorUnits || typeof exp.splitsBaseMinorUnits !== 'object') {
      throw new MathEngineError(
        'INVALID_EXPENSE',
        `Expense "${exp.id}" is missing splitsBaseMinorUnits.`,
      );
    }

    const payer = ensureMember(exp.payerMemberId);
    const splitEntries = Object.entries(exp.splitsBaseMinorUnits);
    let splitSum = 0;

    for (const [participantId, share] of splitEntries) {
      assertValidMemberId(participantId);
      if (typeof share !== 'number' || !Number.isSafeInteger(share) || share < 0) {
        throw new MathEngineError(
          'SPLIT_INVARIANT_VIOLATION',
          `Expense "${exp.id}" has invalid split share (${String(share)}) for "${participantId}".`,
        );
      }
      splitSum += share;
    }

    if (!Number.isSafeInteger(splitSum) || splitSum !== exp.baseAmountMinor) {
      throw new MathEngineError(
        'SPLIT_INVARIANT_VIOLATION',
        `Expense "${exp.id}" split sum (${splitSum}) does not equal baseAmountMinor (${exp.baseAmountMinor}).`,
      );
    }

    // Credit payer and debit split recipients in netBalanceMinor
    payer.netBalanceMinor += exp.baseAmountMinor;
    for (const [participantId, share] of splitEntries) {
      if (share === 0) {
        ensureMember(participantId);
        continue;
      }
      const participant = ensureMember(participantId);
      participant.netBalanceMinor -= share;
    }

    if (exp.type === 'settlement') {
      // PR #2 invariant: settlements NEVER count toward Paid Out-of-Pocket or Spent!
      payer.settlementsPaidMinor += exp.baseAmountMinor;
      for (const [participantId, share] of splitEntries) {
        if (share > 0) {
          ensureMember(participantId).settlementsReceivedMinor += share;
        }
      }
      continue;
    }

    // Standard `type === 'expense'`
    const solo = isSoloExpense(exp);
    if (solo) {
      payer.paidSoloMinor += exp.baseAmountMinor;
      payer.paidTotalMinor += exp.baseAmountMinor;
      payer.paidOutMinor += exp.baseAmountMinor;

      payer.spentSoloMinor += exp.baseAmountMinor;
      payer.spentTotalMinor += exp.baseAmountMinor;
      totalSoloSpentMinor += exp.baseAmountMinor;
    } else {
      payer.paidSharedMinor += exp.baseAmountMinor;
      payer.paidTotalMinor += exp.baseAmountMinor;
      payer.paidOutMinor += exp.baseAmountMinor;

      for (const [participantId, share] of splitEntries) {
        if (share > 0) {
          const participant = ensureMember(participantId);
          participant.spentSharedMinor += share;
          participant.spentTotalMinor += share;
        }
      }
      totalSharedSpentMinor += exp.baseAmountMinor;
    }
  }

  const netBalancesMinor: Record<string, number> = {};
  for (const [memberId, summary] of Object.entries(byMember)) {
    summary.netBalanceMinor = summary.netBalanceMinor === 0 ? 0 : summary.netBalanceMinor;
    netBalancesMinor[memberId] = summary.netBalanceMinor;
  }

  const transfers = solveMinCashFlowSettlements(netBalancesMinor);

  return {
    byMember,
    netBalancesMinor,
    totalSharedSpentMinor,
    totalSoloSpentMinor,
    totalSpentMinor: totalSharedSpentMinor + totalSoloSpentMinor,
    transfers,
  };
}

/**
 * Deterministic greedy Min-Cash-Flow solver.
 *
 * Repeatedly pairs the largest remaining creditor (`balance > 0`) with the largest
 * remaining debtor (`balance < 0`), breaking magnitude ties by `memberId ASC`
 * (code-point order, locale-independent) so every device computes identical transfers.
 */
export function solveMinCashFlowSettlements(
  netBalancesMinor: Readonly<Record<string, number>>,
): SettlementTransfer[] {
  interface Party {
    memberId: string;
    remaining: number;
  }

  const creditors: Party[] = [];
  const debtors: Party[] = [];
  let netSum = 0;

  for (const [memberId, balance] of Object.entries(netBalancesMinor)) {
    assertValidMemberId(memberId);
    if (typeof balance !== 'number' || !Number.isSafeInteger(balance)) {
      throw new MathEngineError(
        'INVALID_MINOR_UNITS',
        `Net balance for "${memberId}" must be a safe integer.`,
      );
    }

    netSum += balance;
    if (!Number.isSafeInteger(netSum)) {
      throw new MathEngineError('OVERFLOW', 'Net balance sum exceeded safe integer bounds.');
    }

    if (balance > 0) {
      creditors.push({ memberId, remaining: balance });
    } else if (balance < 0) {
      debtors.push({ memberId, remaining: -balance });
    }
  }

  if (netSum !== 0) {
    throw new MathEngineError(
      'NON_ZERO_NET_BALANCE_SUM',
      `Net balances must sum to 0 in a closed ledger, got ${netSum}.`,
    );
  }

  const sortParties = (list: Party[]): void => {
    list.sort((a, b) => {
      if (a.remaining !== b.remaining) {
        return b.remaining - a.remaining; // DESC by remaining magnitude
      }
      return compareLexicographic(a.memberId, b.memberId); // ASC by memberId
    });
  };

  const transfers: SettlementTransfer[] = [];

  while (creditors.length > 0 && debtors.length > 0) {
    sortParties(creditors);
    sortParties(debtors);

    const topCreditor = creditors[0]!;
    const topDebtor = debtors[0]!;
    const transferAmount = Math.min(topCreditor.remaining, topDebtor.remaining);

    transfers.push({
      fromMemberId: topDebtor.memberId,
      toMemberId: topCreditor.memberId,
      amountMinor: transferAmount,
    });

    topCreditor.remaining -= transferAmount;
    topDebtor.remaining -= transferAmount;

    if (topCreditor.remaining === 0) {
      creditors.shift();
    }
    if (topDebtor.remaining === 0) {
      debtors.shift();
    }
  }

  return transfers;
}
