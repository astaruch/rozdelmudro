/**
 * src/domain/memberBatch.ts
 *
 * Browser/client bridge to pure `functions/src/memberBatchCore.ts`, plus the
 * interactive textarea parser used by `AddTripMembersModal`.
 */
import {
  cleanMemberNickname,
  formatMembersAddedSummary,
  getMaxExpenseParticipants,
  hasBaseMemberNicknameChar,
  LARGE_BATCH_CONFIRM_THRESHOLD,
  MAX_BATCH_MEMBER_NICKNAMES,
  MAX_EXPENSE_PARTICIPANTS_SIMPLE,
  MAX_EXPENSE_PARTICIPANTS_WEIGHTED,
  MAX_MEMBER_NICKNAME_LENGTH,
  MAX_RAW_MEMBER_NICKNAME_LENGTH,
  normalizeMemberNicknameFolded,
  selectBestMatchingActiveMember,
  type ExpenseSplitModeLike,
  type MatchableMemberRecord,
} from '../../functions/src/memberBatchCore';
import type { TripMember } from './types';

export {
  cleanMemberNickname,
  formatMembersAddedSummary,
  getMaxExpenseParticipants,
  hasBaseMemberNicknameChar,
  LARGE_BATCH_CONFIRM_THRESHOLD,
  MAX_BATCH_MEMBER_NICKNAMES,
  MAX_EXPENSE_PARTICIPANTS_SIMPLE,
  MAX_EXPENSE_PARTICIPANTS_WEIGHTED,
  MAX_MEMBER_NICKNAME_LENGTH,
  MAX_RAW_MEMBER_NICKNAME_LENGTH,
  normalizeMemberNicknameFolded,
  selectBestMatchingActiveMember,
  type ExpenseSplitModeLike,
  type MatchableMemberRecord,
};

export const MAX_ACTIVE_TRIP_MEMBERS_CLIENT = 50;
export const MAX_TOTAL_TRIP_MEMBERS_CLIENT = 100;

export type ParsedMemberBatchItemStatus = 'new' | 'existing' | 'duplicate-batch' | 'too-long';

export interface ParsedMemberBatchItem {
  name: string;
  status: ParsedMemberBatchItemStatus;
  matchedMember?: TripMember;
}

export interface ParsedMemberBatchResult {
  items: ParsedMemberBatchItem[];
  newNames: string[];
  existingMatches: TripMember[];
  tooLongCount: number;
  duplicateBatchCount: number;
  remainingSlots: number;
  exceedsCap: boolean;
  needsLargeBatchConfirm: boolean;
  /** Distinct resolved names (brand-new + matched existing active members) */
  uniqueResolvedCount: number;
}

export function parseMemberNamesBatch(
  rawInput: string,
  existingMembers: readonly TripMember[],
  totalMembersCount?: number,
): ParsedMemberBatchResult {
  const activeMembers = existingMembers.filter((m) => !m.isArchived);
  const effectiveTotal = Math.max(
    existingMembers.length,
    typeof totalMembersCount === 'number' && Number.isFinite(totalMembersCount)
      ? totalMembersCount
      : existingMembers.length,
  );
  const remainingSlots = Math.max(
    0,
    Math.min(
      MAX_ACTIVE_TRIP_MEMBERS_CLIENT - activeMembers.length,
      MAX_TOTAL_TRIP_MEMBERS_CLIENT - effectiveTotal,
    ),
  );

  const tokens = rawInput.split(/[\r\n,;]+/);
  const items: ParsedMemberBatchItem[] = [];
  const newNames: string[] = [];
  const existingMatches: TripMember[] = [];
  const seenNewFolded = new Set<string>();
  const seenExistingIds = new Set<string>();
  let tooLongCount = 0;
  let duplicateBatchCount = 0;

  for (const token of tokens) {
    const cleaned = cleanMemberNickname(token);
    if (cleaned.length === 0 || !hasBaseMemberNicknameChar(cleaned)) {
      continue;
    }

    if (cleaned.length > MAX_MEMBER_NICKNAME_LENGTH) {
      tooLongCount += 1;
      items.push({ name: cleaned, status: 'too-long' });
      continue;
    }

    const match = selectBestMatchingActiveMember(cleaned, activeMembers);
    if (match) {
      if (seenExistingIds.has(match.id)) {
        duplicateBatchCount += 1;
        items.push({ name: cleaned, status: 'duplicate-batch', matchedMember: match });
      } else {
        seenExistingIds.add(match.id);
        existingMatches.push(match);
        items.push({ name: match.nickname, status: 'existing', matchedMember: match });
      }
      continue;
    }

    const folded = normalizeMemberNicknameFolded(cleaned);
    if (seenNewFolded.has(folded)) {
      duplicateBatchCount += 1;
      items.push({ name: cleaned, status: 'duplicate-batch' });
      continue;
    }

    seenNewFolded.add(folded);
    newNames.push(cleaned);
    items.push({ name: cleaned, status: 'new' });
  }

  return {
    items,
    newNames,
    existingMatches,
    tooLongCount,
    duplicateBatchCount,
    remainingSlots,
    exceedsCap: newNames.length > remainingSlots,
    needsLargeBatchConfirm: newNames.length > LARGE_BATCH_CONFIRM_THRESHOLD,
    uniqueResolvedCount: newNames.length + existingMatches.length,
  };
}
