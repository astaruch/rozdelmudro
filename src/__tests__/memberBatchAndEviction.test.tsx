import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  cleanMemberNickname,
  getMaxExpenseParticipants,
  parseMemberNamesBatch,
} from '../domain/memberBatch';
import type { TripMember } from '../domain/types';
import { formatLocalizedError } from '../i18n/errorMessages';
import { createLocalRepository } from '../sync/localRepository';
import { isManageTripMembersBatchSkewError } from '../sync/firebaseRepository';
import { drainTripOutbox } from '../sync/outboxDrainer';
import { clearAllOutboxMutations, enqueueOutboxMutation } from '../storage';
import { SyncEngineError } from '../sync/types';

function makeMember(id: string, nickname: string, overrides?: Partial<TripMember>): TripMember {
  return {
    id,
    nickname,
    claimedByUids: [],
    protectionMode: 'open',
    accountOwnerUid: null,
    isLocked: false,
    isArchived: false,
    createdAtIso: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Member Batch Parser, Local Batch Repository & Outbox Eviction Reporting', () => {
  it('parses CRLF/comma/semicolon names, matches existing active members, flags duplicates & >40 chars, and respects 50/100 caps', () => {
    const existing: TripMember[] = [
      makeMember('m1', 'Andrej', { claimedByUids: ['u1'] }),
      makeMember('m2', 'Tomáš', { claimedByUids: ['u2'] }),
      makeMember('m3', 'Palo', { isArchived: true }),
    ];

    const parsed = parseMemberNamesBatch(
      `Tomas, Palo; Mišo\r\nmiso, \u0301, ${'A'.repeat(45)}, Katka`,
      existing,
      98, // 100 - 98 = 2 total slots left (tighter than 50 - 2 = 48 active slots)
    );

    expect(parsed.existingMatches.map((m) => m.id)).toEqual(['m2']);
    expect(parsed.newNames).toEqual(['Palo', 'Mišo', 'Katka']);
    expect(parsed.duplicateBatchCount).toBe(1);
    expect(parsed.tooLongCount).toBe(1);
    expect(parsed.remainingSlots).toBe(2);
    expect(parsed.exceedsCap).toBe(true);
    expect(parsed.uniqueResolvedCount).toBe(4);
    expect(cleanMemberNickname('  Lucia\u202E  ')).toBe('Lucia');
    expect(getMaxExpenseParticipants('exact', false)).toBe(20);
    expect(getMaxExpenseParticipants('exact', true)).toBe(30);
  });

  it('localRepository.addTripMembersBatch matches active members, preserves +1ms order, logs members_added, and enforces 50 active cap', async () => {
    const repo = createLocalRepository({
      uidOverride: 'u_owner_batch',
      nowMs: () => Date.parse('2026-12-30T12:00:00.000Z'),
    });
    const created = await repo.createTrip({
      name: 'Silvester',
      baseCurrency: 'EUR',
      creatorNickname: 'Andrej',
      initialMemberNames: ['Tomino'],
    });

    const res = await repo.addTripMembersBatch(created.trip.id, [
      'tomino',
      'Katka',
      'Palo',
      'katka',
    ]);
    expect(res.existingMatchedMembers.map((m) => m.nickname)).toEqual(['Tomino']);
    expect(res.addedMembers.map((m) => m.nickname)).toEqual(['Katka', 'Palo']);
    // Monotonic baseMs advances strictly past trip.updatedAtIso (12:00:00.000Z) with +1ms ordering
    expect(res.addedMembers[0]?.createdAtIso).toBe('2026-12-30T12:00:00.001Z');
    expect(res.addedMembers[1]?.createdAtIso).toBe('2026-12-30T12:00:00.002Z');

    const ws = await repo.getTripWorkspace(created.trip.id);
    expect(ws.activity.some((a) => a.action === 'members_added' && a.summaryText === 'Katka, Palo')).toBe(
      true,
    );

    // Fill to 50 active members (currently 4: Andrej, Tomino, Katka, Palo)
    const remaining46 = Array.from({ length: 46 }, (_, i) => `Friend ${i + 1}`);
    const filled = await repo.addTripMembersBatch(created.trip.id, remaining46);
    expect(filled.addedMembers).toHaveLength(46);

    // Matching existing at 50/50 succeeds
    const matchOnly = await repo.addTripMembersBatch(created.trip.id, ['Katka']);
    expect(matchOnly.addedMembers).toHaveLength(0);
    expect(matchOnly.existingMatchedMembers.map((m) => m.nickname)).toEqual(['Katka']);

    // Adding 1 more exceeds 50 active members with MAX_TRIP_MEMBERS_REACHED
    await expect(repo.addTripMembersBatch(created.trip.id, ['Overflow'])).rejects.toMatchObject({
      code: 'MAX_TRIP_MEMBERS_REACHED',
    });
  });

  it('localizes SERVER_UPDATE_PENDING across SK, CS, and EN', () => {
    for (const loc of ['sk', 'cs', 'en'] as const) {
      const msg = formatLocalizedError(
        new SyncEngineError('SERVER_UPDATE_PENDING', 'raw router mismatch'),
        loc,
        'FALLBACK',
      );
      expect(msg).not.toBe('FALLBACK');
      expect(msg).not.toContain('router');
    }
  });

  it('drainTripOutbox records evictedOps ONLY for terminal evictions and NOT for transient network requeues', async () => {
    const tripId = 'trip_evict_test';
    await clearAllOutboxMutations();
    const baseExpense = {
      id: 'exp_1',
      tripId,
      type: 'expense' as const,
      description: 'Test',
      payerMemberId: 'm1',
      originalAmountMinor: 1000,
      originalCurrency: 'EUR' as const,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      baseAmountMinor: 1000,
      splitMode: 'equal' as const,
      splitInputs: { m1: 1 },
      splitsBaseMinorUnits: { m1: 1000 },
      expenseDate: '2026-12-30',
      revision: 1,
      createdAtIso: '2026-12-30T10:00:00.000Z',
      updatedAtIso: '2026-12-30T10:00:00.000Z',
      createdByMemberId: 'm1',
      createdByUid: 'u1',
      updatedByMemberId: 'm1',
      updatedByUid: 'u1',
      isDeleted: false,
    };

    // 1. Transient NETWORK_ERROR requeues and does NOT populate evictedOps
    await enqueueOutboxMutation({
      tripId,
      expenseId: 'exp_net',
      opType: 'create',
      authorUid: 'u1',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: { ...baseExpense, id: 'exp_net' },
    });
    const transientReport = await drainTripOutbox(tripId, {
      getCurrentUid: () => 'u1',
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('NETWORK_ERROR', 'offline');
      },
    } as never);
    expect(transientReport.evictedOps).toEqual([]);
    expect(transientReport.errors).toHaveLength(1);
    await clearAllOutboxMutations();

    // 2. Terminal PERMISSION_DENIED evicts the op and records it in evictedOps
    const queuedTerm = await enqueueOutboxMutation({
      tripId,
      expenseId: 'exp_perm',
      opType: 'create',
      authorUid: 'u1',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: { ...baseExpense, id: 'exp_perm' },
    });
    const evictedReport = await drainTripOutbox(tripId, {
      getCurrentUid: () => 'u1',
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('PERMISSION_DENIED', 'rule rejected');
      },
    } as never);
    expect(evictedReport.evictedOps).toEqual([
      { opId: queuedTerm!.opId, code: 'PERMISSION_DENIED', message: 'rule rejected' },
    ]);
    await clearAllOutboxMutations();
  });

  it('classifies reverse deploy-skew on manageTripMembers add-batch strictly across all three signals', () => {
    expect(
      isManageTripMembersBatchSkewError({
        code: 'functions/invalid-argument',
        message:
          'manageTripMembers action must be "add", "release-claim", "set-admin", or "sync-account-claim".',
      }),
    ).toBe(true);
    expect(
      isManageTripMembersBatchSkewError({
        code: 'functions/invalid-argument',
        message:
          'manageTripMembers action must be "add", "add-batch", "release-claim", "set-admin", or "sync-account-claim".',
      }),
    ).toBe(false);
    expect(
      isManageTripMembersBatchSkewError({
        code: 'functions/permission-denied',
        message: 'manageTripMembers action must be "add".',
      }),
    ).toBe(false);
    expect(
      isManageTripMembersBatchSkewError({
        code: 'functions/invalid-argument',
        message: 'nicknames must contain 1 to 50 items.',
      }),
    ).toBe(false);
  });
});
