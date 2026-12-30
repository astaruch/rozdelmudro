/**
 * functions/src/memberBatchCore.ts
 *
 * Pure, zero-import ES2022 shared member-batch matching, validation, and
 * Firestore split-cap helpers shared between Cloud Functions (`functions/src/`)
 * and the static PWA (`src/domain/memberBatch.ts`).
 */

export const MAX_MEMBER_NICKNAME_LENGTH = 40;
export const MAX_RAW_MEMBER_NICKNAME_LENGTH = 200;
export const MAX_BATCH_MEMBER_NICKNAMES = 50;
export const LARGE_BATCH_CONFIRM_THRESHOLD = 10;

/**
 * Matches `firestore.rules` CEL bounds:
 * - `equal` and same-currency `exact` (where `splitInputs == splitsBaseMinorUnits`) allow up to 30 participants.
 * - `shares`, `percentage`, and foreign-currency `exact` allow up to 20 participants.
 */
export const MAX_EXPENSE_PARTICIPANTS_SIMPLE = 30;
export const MAX_EXPENSE_PARTICIPANTS_WEIGHTED = 20;

export type ExpenseSplitModeLike = 'equal' | 'exact' | 'shares' | 'percentage';

export function getMaxExpenseParticipants(
  splitMode: ExpenseSplitModeLike,
  isSameCurrency: boolean,
): number {
  if (splitMode === 'equal' || (splitMode === 'exact' && isSameCurrency)) {
    return MAX_EXPENSE_PARTICIPANTS_SIMPLE;
  }
  return MAX_EXPENSE_PARTICIPANTS_WEIGHTED;
}

export function cleanMemberNickname(raw: string): string {
  return (
    raw
      .replace(/[\t\r\n]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Rejects strings made solely of Unicode combining marks (e.g. `"\u0301"`)
 * whose NFD-folded key would collapse to `""`.
 */
export function hasBaseMemberNicknameChar(cleaned: string): boolean {
  const stripped = cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  return stripped.length > 0;
}

export function normalizeMemberNicknameFolded(cleaned: string): string {
  const folded = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return folded.length > 0 ? folded : cleaned.toLowerCase();
}

export interface MatchableMemberRecord {
  id: string;
  nickname: string;
  claimedByUids: readonly string[];
  protectionMode?: string;
  isLocked?: boolean;
  isArchived?: boolean;
  createdAtIso: string;
}

function isProtectedLike(member: MatchableMemberRecord): boolean {
  if (member.protectionMode) {
    return member.protectionMode !== 'open';
  }
  return member.isLocked === true;
}

function compareMatchCandidates(a: MatchableMemberRecord, b: MatchableMemberRecord): number {
  const aClaimed = a.claimedByUids.length > 0 ? 1 : 0;
  const bClaimed = b.claimedByUids.length > 0 ? 1 : 0;
  if (aClaimed !== bClaimed) return bClaimed - aClaimed;

  const aProtected = isProtectedLike(a) ? 1 : 0;
  const bProtected = isProtectedLike(b) ? 1 : 0;
  if (aProtected !== bProtected) return bProtected - aProtected;

  if (a.createdAtIso !== b.createdAtIso) {
    return a.createdAtIso < b.createdAtIso ? -1 : 1;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Deterministic active-member lookup:
 *  1. Exact case-insensitive match wins over diacritic-folded match.
 *  2. Among multiple matching active members: claimed > protected > earliest createdAtIso > id.
 */
export function selectBestMatchingActiveMember<T extends MatchableMemberRecord>(
  cleanedNickname: string,
  members: readonly T[],
): T | null {
  const active = members.filter((m) => !m.isArchived);
  if (active.length === 0) return null;

  const exactKey = cleanedNickname.toLowerCase();
  const exactMatches: T[] = [];
  for (const member of active) {
    if (cleanMemberNickname(member.nickname).toLowerCase() === exactKey) {
      exactMatches.push(member);
    }
  }
  if (exactMatches.length > 0) {
    exactMatches.sort(compareMatchCandidates);
    return exactMatches[0] ?? null;
  }

  const foldedKey = normalizeMemberNicknameFolded(cleanedNickname);
  const foldedMatches: T[] = [];
  for (const member of active) {
    const memberCleaned = cleanMemberNickname(member.nickname);
    if (normalizeMemberNicknameFolded(memberCleaned) === foldedKey) {
      foldedMatches.push(member);
    }
  }
  if (foldedMatches.length > 0) {
    foldedMatches.sort(compareMatchCandidates);
    return foldedMatches[0] ?? null;
  }

  return null;
}

const BATCH_EMAIL_SCRUB_REGEX =
  /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;

const BATCH_IBAN_SCRUB_REGEX =
  /\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]{4}){3,7}(?:[ -]?[A-Za-z0-9]{1,4})?\b/g;

const BATCH_PHONE_SCRUB_REGEX =
  /(?:(?:\+|00)(?:41|421|420|43|48|36|49|44|385|386|39|33))(?:\s*\(0\))?(?:[\s./\u00A0-]?\d){7,12}\b/g;

const BATCH_INVITE_SECRET_REGEX = /[?&]k=[A-Za-z0-9_-]+/g;

/**
 * Scrubs accidental emails, IBANs, EU/+41 phone numbers, and `?k=` invite secrets
 * before writing immutable `members_added` activity summaries.
 */
export function scrubBatchActivityPii(text: string): string {
  if (!text) return '';
  return text
    .replace(BATCH_INVITE_SECRET_REGEX, '')
    .replace(BATCH_EMAIL_SCRUB_REGEX, '[REDACTED]')
    .replace(BATCH_IBAN_SCRUB_REGEX, (candidate) =>
      /^[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}$/.test(candidate.replace(/[\s-]+/g, ''))
        ? '[REDACTED]'
        : candidate,
    )
    .replace(BATCH_PHONE_SCRUB_REGEX, '[REDACTED]');
}

/**
 * Formats a bounded (`<= maxLen`) summary of added member nicknames with a `+N`
 * tail when truncated, scrubbing accidental PII and keeping activity log
 * documents within Firestore's 300-char rule.
 */
export function formatMembersAddedSummary(
  nicknames: readonly string[],
  maxLen = 300,
): string {
  const cleaned = nicknames
    .map((n) => cleanMemberNickname(scrubBatchActivityPii(n)))
    .filter((n) => n.length > 0);
  if (cleaned.length === 0) return '';

  const full = cleaned.join(', ');
  if (full.length <= maxLen) return full;

  const parts: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const remaining = cleaned.length - (i + 1);
    const suffix = remaining > 0 ? ` +${remaining}` : '';
    const candidate = parts.length === 0 ? `${cleaned[i]}${suffix}` : `${parts.join(', ')}, ${cleaned[i]}${suffix}`;
    if (candidate.length > maxLen) {
      if (parts.length === 0) {
        const tail = cleaned.length > 1 ? ` +${cleaned.length - 1}` : '';
        const sliceLen = Math.max(1, maxLen - tail.length - 1);
        return `${cleaned[0]!.slice(0, sliceLen)}…${tail}`;
      }
      const leftover = cleaned.length - parts.length;
      return `${parts.join(', ')} +${leftover}`;
    }
    parts.push(cleaned[i]!);
  }

  return parts.join(', ').slice(0, maxLen);
}
