/**
 * src/__tests__/securityAndFunctions.test.ts
 *
 * Adversarial Verification Suite for Hardened Firebase (`europe-west6` Zürich)
 * Security Architecture:
 * 1. Structural & configuration invariants (`firebase.json`, `firestore.indexes.json`,
 *    `firestore.rules`, `functions/src/index.ts` CORS & caps).
 * 2. 55+ positive & negative `firestore.rules` evaluation tests via `FirestoreRuleSimulator`
 *    (Zero-Leak Subcollection Model, `_secrets` isolation, raw email ban, immutable
 *    `baseCurrency`, admin-only `isSettled`/`name`/`isArchived`, strict client `claimedByUids`
 *    self-claim-only guard, `allowedUids <= 50`, `claimedByUids <= 5`, monotonic `revision + 1`,
 *    PIN-locked expense create anti-framing & edit guard, Claimed IBAN schema/regex integrity,
 *    append-only `activity`).
 * 3. Cryptographic & transactional Cloud Functions v2 RPC tests (`crypto.ts` bounded iterations,
 *    input type/length guards, secret-first zero-amplification reads, unlocked-claim hijack
 *    blocking, `handleVerifyOrSetPin` pre-checks & 5-attempt / 15-min lockout & admin-reset
 *    IBAN clearing, `handleRotateInviteSecret`, `handleMergeMembers` equal-mode splitInputs
 *    parity + `createdByMemberId` remapping + malformed record quarantine, and `index.ts`
 *    complete `UserProfile` seeding).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_PIN_PBKDF2_ITERATIONS,
  MIN_PIN_PBKDF2_ITERATIONS,
  PIN_PBKDF2_ITERATIONS,
  generateInviteSecret,
  hashInviteSecret,
  hashMemberPin,
  verifyInviteSecretConstantTime,
  verifyMemberPinConstantTime,
} from '../../functions/src/crypto';
import {
  FEATURE_FLAGS_AUDIT_MAX_ENTRIES,
  handleSetFeatureFlags,
} from '../../functions/src/featureFlags';
import {
  InMemoryBackendStore,
  InMemoryRateLimiter,
  MAX_ACTIVE_TRIP_MEMBERS,
  MAX_INVITE_SECRET_LENGTH,
  MAX_PIN_CUMULATIVE_STRANGER_FAILURES,
  MAX_TOTAL_TRIP_MEMBERS,
  PIN_LOCKOUT_DURATION_MS,
  RpcError,
  SERVER_MERGE_ACTOR_UID,
  buildSeededUserProfileRecord,
  handleAddTripMember,
  handleAddTripMembersBatch,
  handleBillingBudgetAlert,
  handleCancelTripRequest,
  handleCreateTripInvite,
  handleJoinTrip,
  handleListAdminTripRequests,
  handleMergeMembers,
  handleReleaseMemberClaim,
  isWeakFourDigitPin,
  handlePreviewInvite,
  handleReviewTripRequest,
  handleRotateInviteSecret,
  handleSetTripMemberAdmin,
  handleSubmitTripCreation,
  handleSyncAccountClaim,
  handleTransferAnonymousSession,
  handleVerifyOrSetPin,
  resolvePlatformAdminUids,
  validateAddTripMembersBatchPayload,
  type BackendExpenseRecord,
  type BackendMemberRecord,
  type BackendStoreAdapter,
  type BackendTransaction,
  type BackendTripRecord,
} from '../../functions/src/handlers';
import {
  formatMembersAddedSummary,
  getMaxExpenseParticipants,
  selectBestMatchingActiveMember,
} from '../../functions/src/memberBatchCore';
import { ACTION_ACCESS_POLICY } from '../../functions/src/accessPolicy';
import {
  dispatchTripApprovalPush,
  handleExpenseWrittenPush,
  InMemoryPushAdapter,
} from '../../functions/src/pushTrigger';
import { scanTextForPiiOrSecrets } from '../../scripts/check-no-pii.mjs';
import {
  FirestoreRuleSimulator,
  verifyFirestoreRulesTextInvariants,
} from '../domain/security';
import { buildProductionCsp } from '../../vite.config';

const ROOT_DIR = resolve(process.cwd());
const ALLOWLISTED_IBAN = 'SK8911000000002612345678';
const ALLOWLISTED_TWINT = '+41791234567';
const ALLOWLISTED_EMAIL = 'test@example.com';

function makeValidUserDoc(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    displayName: 'Adam',
    locale: 'sk',
    theme: 'system',
    savedPayments: {},
    notificationPrefs: {
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    },
    joinedTripIds: ['trip_1'],
    fcmTokens: {},
    updatedAtIso: '2026-11-29T12:00:00.000Z',
    ...overrides,
  };
}

function makeValidTripDoc(
  overrides: Record<string, unknown> = {},
): BackendTripRecord & Record<string, unknown> {
  return {
    id: 'trip_1',
    name: 'Skitrip Jasna 2027',
    baseCurrency: 'EUR',
    adminUids: ['u_admin'],
    allowedUids: ['u_admin', 'u_bob', 'u_martin'],
    isSettled: false,
    createdAtIso: '2026-11-29T10:00:00.000Z',
    updatedAtIso: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

function makeValidMemberDoc(
  id: string,
  nickname: string,
  overrides: Partial<BackendMemberRecord> & Record<string, unknown> = {},
): BackendMemberRecord & Record<string, unknown> {
  const locked = Boolean(overrides.isLocked);
  return {
    id,
    nickname,
    claimedByUids: [],
    protectionMode: locked ? 'pin' : 'open',
    accountOwnerUid: null,
    isLocked: locked,
    isArchived: false,
    createdAtIso: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

function makeValidExpenseDoc(
  overrides: Partial<BackendExpenseRecord> & Record<string, unknown> = {},
): BackendExpenseRecord & Record<string, unknown> {
  return {
    id: 'exp_1',
    tripId: 'trip_1',
    type: 'expense',
    description: 'Skipass Jasna',
    payerMemberId: 'm_martin',
    originalAmountMinor: 12000,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor: 12000,
    splitMode: 'equal',
    splitInputs: { m_admin: 1, m_bob: 1, m_martin: 1 },
    splitsBaseMinorUnits: { m_admin: 4000, m_bob: 4000, m_martin: 4000 },
    expenseDate: '2026-11-29',
    revision: 1,
    createdAtIso: '2026-11-29T11:00:00.000Z',
    updatedAtIso: '2026-11-29T11:00:00.000Z',
    createdByMemberId: 'm_martin',
    createdByUid: 'u_martin',
    updatedByMemberId: 'm_martin',
    updatedByUid: 'u_martin',
    isDeleted: false,
    ...overrides,
  };
}

// ============================================================================
// PART 1: Structural & Configuration Audits
// ============================================================================

describe('Firebase Configuration & Structural Security Invariants', () => {
  it('configures firebase.json with firestore.rules, indexes, Node 22 functions, and emulator ports', () => {
    const raw = readFileSync(resolve(ROOT_DIR, 'firebase.json'), 'utf8');
    const cfg = JSON.parse(raw) as Record<string, unknown>;

    expect(cfg['firestore']).toEqual({
      rules: 'firestore.rules',
      indexes: 'firestore.indexes.json',
    });

    const fnCfg = cfg['functions'] as Record<string, unknown>;
    expect(fnCfg['source']).toBe('functions');
    expect(fnCfg['runtime']).toBe('nodejs22');

    const emulators = cfg['emulators'] as Record<string, unknown>;
    expect(emulators['hub']).toEqual({ host: '127.0.0.1', port: 4400 });
    expect(emulators['ui']).toEqual({ enabled: true, host: '127.0.0.1', port: 4000 });
    expect(emulators['auth']).toEqual({ host: '127.0.0.1', port: 9099 });
    expect(emulators['firestore']).toEqual({ host: '127.0.0.1', port: 8080 });
    expect(emulators['functions']).toEqual({ host: '127.0.0.1', port: 5001 });
    expect(emulators['singleProjectMode']).toBe(true);
  });

  it('defines composite indexes for expenses (isDeleted ASC, expenseDate DESC, createdAtIso DESC) and activity (createdAtIso DESC)', () => {
    const raw = readFileSync(resolve(ROOT_DIR, 'firestore.indexes.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      indexes: Array<{
        collectionGroup: string;
        fields: Array<{ fieldPath: string; order: string }>;
      }>;
    };

    const expenseIdx = parsed.indexes.find((idx) => idx.collectionGroup === 'expenses');
    expect(expenseIdx).toBeDefined();
    expect(expenseIdx?.fields).toEqual([
      { fieldPath: 'isDeleted', order: 'ASCENDING' },
      { fieldPath: 'expenseDate', order: 'DESCENDING' },
      { fieldPath: 'createdAtIso', order: 'DESCENDING' },
    ]);

    const activityIdx = parsed.indexes.find((idx) => idx.collectionGroup === 'activity');
    expect(activityIdx).toBeDefined();
    expect(
      activityIdx?.fields.some((f) => f.fieldPath === 'createdAtIso' && f.order === 'DESCENDING'),
    ).toBe(true);
  });

  it('verifies all mandatory security invariants are structurally present in firestore.rules', () => {
    const rulesText = readFileSync(resolve(ROOT_DIR, 'firestore.rules'), 'utf8');
    const audit = verifyFirestoreRulesTextInvariants(rulesText);

    expect(audit.missingInvariants).toEqual([]);
    expect(audit.valid).toBe(true);

    expect(rulesText).toContain("!('email' in request.resource.data)");
    expect(rulesText).toContain('request.resource.data.baseCurrency == resource.data.baseCurrency');
    expect(rulesText).toContain('hasBoundedStringList(request.resource.data.allowedUids, 1, 50, 2000)');
    expect(rulesText).toContain('hasBoundedStringList(request.resource.data.claimedByUids, 0, 5, 400)');
    expect(rulesText).toContain('d.revision == prev.revision + 1');
    expect(rulesText).toContain('allow update, delete: if false;');
  });

  it('locks Cloud Functions v2 to europe-west6 with strict billing DoS caps, App Check enforcement, and origin-restricted CORS in functions/src/runtime.ts & index.ts', () => {
    const runtimeSource = readFileSync(resolve(ROOT_DIR, 'functions/src/runtime.ts'), 'utf8');
    const indexSource = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');

    expect(runtimeSource).toContain("region: 'europe-west6'");
    expect(runtimeSource).toContain('maxInstances: 2');
    expect(runtimeSource).toContain("cpu: 'gcf_gen1'");
    expect(runtimeSource).toContain('concurrency: 1');
    expect(runtimeSource).toContain("memory: '256MiB'");
    expect(runtimeSource).toContain('timeoutSeconds: 10');
    expect(runtimeSource).toContain('enforceAppCheck: true');
    expect(runtimeSource).toContain('consumeAppCheckToken: true');
    expect(runtimeSource).toContain("process.env['FUNCTIONS_EMULATOR'] === 'true'");
    expect(runtimeSource).toContain("['https://astaruch.github.io']");
    expect(runtimeSource).toContain('extractObjectPayload');
    expect(indexSource).toContain('buildSeededUserProfileRecord');

    for (const exportedFn of [
      'export const createTripInvite',
      'export const previewInvite',
      'export const joinTrip',
      'export const verifyOrSetPin',
      'export const rotateInviteSecret',
      'export const mergeMembers',
      'export const manageTripMembers',
      'export const tripCreationGateRead',
      'export const tripCreationGate',
    ]) {
      expect(indexSource).toContain(exportedFn);
    }
  });

  it('passes zero-PII and zero-secret hygiene check across all Phase 2 backend files', () => {
    const ownedFiles = [
      'firebase.json',
      'firestore.indexes.json',
      'firestore.rules',
      'functions/package.json',
      'functions/tsconfig.json',
      'functions/src/firebase-functions-ambient.d.ts',
      'functions/src/accessPolicy.ts',
      'functions/src/memberBatchCore.ts',
      'functions/src/runtime.ts',
      'functions/src/policyCallable.ts',
      'functions/src/crypto.ts',
      'functions/src/handlers.ts',
      'functions/src/index.ts',
      'src/domain/security/accessPolicy.ts',
      'src/domain/memberBatch.ts',
      'src/domain/security/firestoreRuleEvaluator.ts',
      'src/domain/security/index.ts',
    ];
    for (const rel of ownedFiles) {
      const text = readFileSync(resolve(ROOT_DIR, rel), 'utf8');
      expect(scanTextForPiiOrSecrets(text, rel)).toEqual([]);
    }
  });
});

// ============================================================================
// PART 2: Adversarial Firestore Security Rules Suite (55+ Cases)
// ============================================================================

describe('Adversarial Firestore Security Rules Evaluator (Zero-Leak Subcollection Model)', () => {
  let sim: FirestoreRuleSimulator;

  beforeEach(() => {
    sim = new FirestoreRuleSimulator();
    sim.seedAdminDoc('trips/trip_1', makeValidTripDoc());
    sim.seedAdminDoc('trips/trip_1/_secrets/invite', {
      inviteSecretHash: hashInviteSecret('super_secret_invite_token_12345'),
    });
    sim.seedAdminDoc('trips/trip_1/_secrets/pins', {
      pins: { m_martin: { saltHex: '00'.repeat(16), hashHex: '11'.repeat(32) } },
    });
    sim.seedAdminDoc(
      'trips/trip_1/members/m_admin',
      makeValidMemberDoc('m_admin', 'Adam', { claimedByUids: ['u_admin'] }),
    );
    sim.seedAdminDoc(
      'trips/trip_1/members/m_bob',
      makeValidMemberDoc('m_bob', 'Bob', { claimedByUids: ['u_bob'] }),
    );
    sim.seedAdminDoc(
      'trips/trip_1/members/m_martin',
      makeValidMemberDoc('m_martin', 'Martin', { claimedByUids: ['u_martin'], isLocked: true }),
    );
    sim.seedAdminDoc(
      'trips/trip_1/members/m_unclaimed',
      makeValidMemberDoc('m_unclaimed', 'Tomas', { claimedByUids: [], isLocked: false }),
    );
  });

  describe('Default deny & server-only _secrets isolation', () => {
    it('1. denies unauthenticated read and write to arbitrary top-level paths', () => {
      expect(sim.readDoc(null, 'systemConfig/global').allowed).toBe(false);
      expect(sim.createDoc(null, 'systemConfig/global', { open: true }).allowed).toBe(false);
    });

    it('2. denies authenticated access to undeclared trip subcollections', () => {
      expect(sim.readDoc({ uid: 'u_admin' }, 'trips/trip_1/rawExports/doc1').allowed).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_admin' }, 'trips/trip_1/rawExports/doc1', { ok: true }).allowed,
      ).toBe(false);
    });

    it('3. denies even Trip Admins from reading _secrets/invite or _secrets/pins', () => {
      expect(sim.readDoc({ uid: 'u_admin' }, 'trips/trip_1/_secrets/invite').allowed).toBe(false);
      expect(sim.readDoc({ uid: 'u_admin' }, 'trips/trip_1/_secrets/pins').allowed).toBe(false);
    });

    it('4. denies any client write/update/delete on _secrets/{secretId}', () => {
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/_secrets/invite', {
          inviteSecretHash: 'forged',
        }).allowed,
      ).toBe(false);
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1/_secrets/pins').allowed).toBe(false);
    });
  });

  describe('users/{uid} strict owner isolation & raw email prohibition', () => {
    it('5. allows owner to create, read, update, and delete own users/{uid} profile', () => {
      expect(sim.createDoc({ uid: 'u_bob' }, 'users/u_bob', makeValidUserDoc('u_bob')).allowed).toBe(
        true,
      );
      expect(sim.readDoc({ uid: 'u_bob' }, 'users/u_bob').allowed).toBe(true);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'users/u_bob', { theme: 'dark', locale: 'cs' }).allowed,
      ).toBe(true);
      expect(sim.deleteDoc({ uid: 'u_bob' }, 'users/u_bob').allowed).toBe(true);
    });

    it('6. denies unauthenticated read or write on users/{uid}', () => {
      sim.seedAdminDoc('users/u_bob', makeValidUserDoc('u_bob'));
      expect(sim.readDoc(null, 'users/u_bob').allowed).toBe(false);
      expect(sim.updateDoc(null, 'users/u_bob', { theme: 'dark' }).allowed).toBe(false);
    });

    it('7. denies cross-user read, update, or delete on another member users/{uid}', () => {
      sim.seedAdminDoc('users/u_bob', makeValidUserDoc('u_bob'));
      expect(sim.readDoc({ uid: 'u_admin' }, 'users/u_bob').allowed).toBe(false);
      expect(sim.updateDoc({ uid: 'u_admin' }, 'users/u_bob', { displayName: 'Pwn' }).allowed).toBe(
        false,
      );
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'users/u_bob').allowed).toBe(false);
    });

    it('8. forbids storing raw email field inside users/{uid}', () => {
      const withEmail = makeValidUserDoc('u_bob', { email: ALLOWLISTED_EMAIL });
      expect(sim.createDoc({ uid: 'u_bob' }, 'users/u_bob', withEmail).allowed).toBe(false);
    });

    it('9. enforces joinedTripIds.size() <= 100 on users/{uid}', () => {
      const tooManyTrips = Array.from({ length: 101 }, (_, i) => `trip_${i}`);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'users/u_bob',
          makeValidUserDoc('u_bob', { joinedTripIds: tooManyTrips }),
        ).allowed,
      ).toBe(false);
    });

    it('10. enforces fcmTokens.keys().size() <= 10 on users/{uid}', () => {
      const fcmTokens: Record<string, unknown> = {};
      for (let i = 0; i < 11; i++) {
        fcmTokens[`dev_${i}`] = { token: `t_${i}`, platform: 'desktop', updatedAtIso: '2026-11-29' };
      }
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'users/u_bob', makeValidUserDoc('u_bob', { fcmTokens }))
          .allowed,
      ).toBe(false);
    });

    it('11. rejects unsupported locale or theme values on users/{uid}', () => {
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'users/u_bob',
          makeValidUserDoc('u_bob', { locale: 'de' }),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'users/u_bob',
          makeValidUserDoc('u_bob', { theme: 'amoled' }),
        ).allowed,
      ).toBe(false);
    });
  });

  describe('trips/{tripId}, tripRequests/{requestId}, and _secrets/{docId} access control & immutable baseCurrency', () => {
    it('12. strictly denies ALL direct client trip creation on trips/{tripId} (must go through tripCreationGate)', () => {
      const resAuth = sim.createDoc(
        { uid: 'u_creator' },
        'trips/trip_new',
        makeValidTripDoc({
          id: 'trip_new',
          adminUids: ['u_creator'],
          allowedUids: ['u_creator'],
          baseCurrency: 'CHF',
        }),
      );
      expect(resAuth.allowed).toBe(false);

      const resAdmin = sim.createDoc(
        { uid: 'u_admin' },
        'trips/trip_direct',
        makeValidTripDoc({
          id: 'trip_direct',
          adminUids: ['u_admin'],
          allowedUids: ['u_admin'],
          baseCurrency: 'EUR',
        }),
      );
      expect(resAdmin.allowed).toBe(false);

      const resUnauth = sim.createDoc(null, 'trips/trip_anon', makeValidTripDoc({ id: 'trip_anon' }));
      expect(resUnauth.allowed).toBe(false);
    });

    it('13. enforces root _secrets/platformAdmin complete client read/write lockdown', () => {
      sim.seedAdminDoc('_secrets/platformAdmin', { adminUids: ['u_admin'] });
      expect(sim.readDoc(null, '_secrets/platformAdmin').allowed).toBe(false);
      expect(sim.readDoc({ uid: 'u_admin' }, '_secrets/platformAdmin').allowed).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_admin' }, '_secrets/other', { adminUids: ['u_admin'] }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, '_secrets/platformAdmin', { adminUids: ['u_bob'] }).allowed,
      ).toBe(false);
      expect(sim.deleteDoc({ uid: 'u_admin' }, '_secrets/platformAdmin').allowed).toBe(false);
    });

    it('14. allows only requesterUid to read tripRequests/{requestId} and denies all direct client writes', () => {
      sim.seedAdminDoc('tripRequests/treq_1', {
        id: 'treq_1',
        requesterUid: 'u_bob',
        requesterDisplayName: 'Bob',
        contextTripId: 'trip_1',
        contextTripName: 'Tatry',
        tripName: 'Chata Orava',
        baseCurrency: 'EUR',
        creatorNickname: 'Bob',
        initialMemberNames: ['Eva'],
        status: 'pending',
        createdAtIso: '2026-12-01T12:00:00.000Z',
        updatedAtIso: '2026-12-01T12:00:00.000Z',
      });

      expect(sim.readDoc({ uid: 'u_bob' }, 'tripRequests/treq_1').allowed).toBe(true);
      expect(sim.readDoc({ uid: 'u_admin' }, 'tripRequests/treq_1').allowed).toBe(false);
      expect(sim.readDoc({ uid: 'u_stranger' }, 'tripRequests/treq_1').allowed).toBe(false);
      expect(sim.readDoc(null, 'tripRequests/treq_1').allowed).toBe(false);

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'tripRequests/treq_forged', {
          id: 'treq_forged',
          requesterUid: 'u_bob',
          status: 'approved',
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'tripRequests/treq_1', { status: 'approved' }).allowed,
      ).toBe(false);
      expect(sim.deleteDoc({ uid: 'u_bob' }, 'tripRequests/treq_1').allowed).toBe(false);
    });

    it('15. denies unauthenticated and non-member reads on trips/{tripId}', () => {
      expect(sim.readDoc(null, 'trips/trip_1').allowed).toBe(false);
      expect(sim.readDoc({ uid: 'u_stranger' }, 'trips/trip_1').allowed).toBe(false);
    });

    it('16. allows regular trip member updatedAtIso-only touch, while restricting name & isSettled flips strictly to Trip Admins', () => {
      expect(sim.readDoc({ uid: 'u_bob' }, 'trips/trip_1').allowed).toBe(true);

      // Non-admin updatedAtIso touch succeeds
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1', {
          updatedAtIso: '2026-11-29T13:30:00.000Z',
        }).allowed,
      ).toBe(true);

      // Non-admin CANNOT flip isSettled or edit trip name
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1', {
          isSettled: true,
          updatedAtIso: '2026-11-29T13:31:00.000Z',
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1', {
          name: 'Sabotaged Trip Name',
          updatedAtIso: '2026-11-29T13:32:00.000Z',
        }).allowed,
      ).toBe(false);

      // Trip Admin CAN update name and isSettled (with valid boolean)
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          name: 'Skitrip Jasna & Tatry',
          isSettled: true,
          updatedAtIso: '2026-11-29T13:35:00.000Z',
        }).allowed,
      ).toBe(true);

      // Even Trip Admin cannot write non-bool isSettled or tamper trip.id
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          isSettled: 'settled',
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          id: 'other_trip_id',
        }).allowed,
      ).toBe(false);
    });

    it('17. blocks privilege escalation by regular member attempting to edit adminUids or allowedUids', () => {
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1', {
          adminUids: ['u_admin', 'u_bob'],
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1', {
          allowedUids: ['u_admin', 'u_bob', 'u_martin', 'u_friend'],
        }).allowed,
      ).toBe(false);
    });

    it('18. locks both adminUids and allowedUids against direct client mutations even by Trip Admin (Admin SDK RPCs only)', () => {
      // Direct client adminUids mutation is forbidden (manageTripMembers set-admin RPC enforces Account-only promotion)
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          adminUids: ['u_admin', 'u_martin'],
        }).allowed,
      ).toBe(false);
      // Direct client allowedUids injection is strictly forbidden (joinTrip / transferAnonymousSession Admin SDK only)
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          allowedUids: ['u_admin', 'u_bob', 'u_martin', 'u_uninvited'],
        }).allowed,
      ).toBe(false);
    });

    it('19. forbids mutating trip.baseCurrency or trip.createdAtIso even by Trip Admin', () => {
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', { baseCurrency: 'CHF' }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          createdAtIso: '2020-01-01T00:00:00.000Z',
        }).allowed,
      ).toBe(false);
    });

    it('20. forbids hard-deleting trips/{tripId}', () => {
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1').allowed).toBe(false);
    });
  });

  describe('trips/{tripId}/members/{memberId} claiming, PIN lock & archive rules', () => {
    it('21. allows trip member to read members while denying ALL direct client member creates (P1-1: must route via manageTripMembers)', () => {
      expect(sim.readDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_martin').allowed).toBe(true);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_extra',
          makeValidMemberDoc('m_extra', 'Lucia', { claimedByUids: [] }),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_admin' },
          'trips/trip_1/members/m_admin_extra',
          makeValidMemberDoc('m_admin_extra', 'Lucia', { claimedByUids: [] }),
        ).allowed,
      ).toBe(false);
      // Pre-claiming on direct client create is also blocked
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_bob2',
          makeValidMemberDoc('m_bob2', 'Bob Alt', { claimedByUids: ['u_bob'] }),
        ).allowed,
      ).toBe(false);
    });

    it('22. blocks creating a member with mismatched id, >40 char nickname, isLocked: true, isArchived: true, bad createdAtIso, or foreign claimedByUids', () => {
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('wrong_id', 'Lucia'),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('m_x', 'N'.repeat(41)),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('m_x', 'Lucia', { isLocked: true }),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('m_x', 'Lucia', { isArchived: true }),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('m_x', 'Lucia', { createdAtIso: 'bad' }),
        ).allowed,
      ).toBe(false);
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/members/m_x',
          makeValidMemberDoc('m_x', 'Lucia', { claimedByUids: ['u_martin'] }),
        ).allowed,
      ).toBe(false);
    });

    it('23. blocks any client (including claimed owner & Admin) from directly flipping isLocked: false -> true', () => {
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_bob', { isLocked: true }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_bob', { isLocked: true }).allowed,
      ).toBe(false);
    });

    it('24. blocks non-admin from renaming, claiming, or archiving claimed/unclaimed members; allows Admin archive', () => {
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_martin', {
          nickname: 'Spoofed Martin',
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_martin', {
          claimedByUids: ['u_martin', 'u_bob'],
        }).allowed,
      ).toBe(false);
      // Regular member cannot archive admin, unclaimed member, OR even own claimed member
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_admin', {
          isArchived: true,
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_unclaimed', {
          isArchived: true,
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_bob', {
          isArchived: true,
        }).allowed,
      ).toBe(false);
      // Regular member cannot rename an unclaimed placeholder
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_unclaimed', {
          nickname: 'Renamed By NonAdmin',
        }).allowed,
      ).toBe(false);
      // Trip Admin CAN rename an unclaimed placeholder and archive a member
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_unclaimed', {
          nickname: 'Tomas K.',
        }).allowed,
      ).toBe(true);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_unclaimed', {
          isArchived: true,
        }).allowed,
      ).toBe(true);
    });

    it('25. CRITICAL: blocks client-side claimedByUids rewrite by BOTH claimed owners AND Trip Admins (preventing Admin IBAN takeover)', () => {
      // Seed m_martin with 5 Admin-SDK-linked UIDs: owner can rename while keeping claimedByUids unchanged
      sim.seedAdminDoc(
        'trips/trip_1/members/m_martin',
        makeValidMemberDoc('m_martin', 'Martin', {
          claimedByUids: ['u_martin', 'u_m2', 'u_m3', 'u_m4', 'u_m5'],
          isLocked: true,
        }),
      );
      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/members/m_martin', {
          nickname: 'Martin K.',
        }).allowed,
      ).toBe(true);

      // Claimed owner cannot rewrite claimedByUids directly via client SDK (must use Cloud Function)
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_bob', {
          claimedByUids: ['u_bob', 'u_martin'],
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_bob', {
          claimedByUids: ['u_martin'],
        }).allowed,
      ).toBe(false);

      // Trip Admin CANNOT overwrite or clear claimedByUids on a claimed member to bypass paymentProfiles protection!
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_martin', {
          claimedByUids: ['u_admin'],
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_martin', {
          claimedByUids: [],
        }).allowed,
      ).toBe(false);
      // Trip Admin also cannot client-claim an unclaimed member on behalf of another UID
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_unclaimed', {
          claimedByUids: ['u_bob'],
        }).allowed,
      ).toBe(false);
    });

    it('26. blocks direct client claimedByUids and isLocked mutations (all claims & PIN unlocks run via Admin SDK RPCs)', () => {
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_unclaimed', {
          claimedByUids: ['u_stranger'],
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_unclaimed', {
          claimedByUids: ['u_bob'],
          nickname: 'Hijacked Name',
        }).allowed,
      ).toBe(false);
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/members/m_unclaimed', {
          claimedByUids: ['u_bob'],
        }).allowed,
      ).toBe(false);
      // Even Trip Admin cannot bypass verifyOrSetPin(admin-reset) by directly setting isLocked: false
      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_locked', {
          isLocked: false,
        }).allowed,
      ).toBe(false);
    });

    it('27. forbids hard-deleting members/{memberId}', () => {
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1/members/m_unclaimed').allowed).toBe(
        false,
      );
    });
  });

  describe('trips/{tripId}/subgroups/{subgroupId} CRUD & validation', () => {
    it('28. allows regular trip members to create, read, update, and delete valid subgroups', () => {
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/subgroups/sg_auto1', {
          id: 'sg_auto1',
          name: 'Auto 1',
          memberIds: ['m_admin', 'm_bob'],
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(true);
      expect(sim.readDoc({ uid: 'u_martin' }, 'trips/trip_1/subgroups/sg_auto1').allowed).toBe(true);
      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/subgroups/sg_auto1', {
          name: 'Auto 1 + Batozina',
        }).allowed,
      ).toBe(true);
      expect(sim.deleteDoc({ uid: 'u_bob' }, 'trips/trip_1/subgroups/sg_auto1').allowed).toBe(true);
    });

    it('29. rejects subgroups with invalid name length or empty/>50 memberIds, and blocks outsiders', () => {
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/subgroups/sg_bad1', {
          id: 'sg_bad1',
          name: '',
          memberIds: ['m_bob'],
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/subgroups/sg_bad2', {
          id: 'sg_bad2',
          name: 'Auto 2',
          memberIds: [],
        }).allowed,
      ).toBe(false);
      expect(sim.readDoc({ uid: 'u_outsider' }, 'trips/trip_1/subgroups/sg_auto1').allowed).toBe(
        false,
      );
    });
  });

  describe('trips/{tripId}/paymentProfiles/{memberId} Claimed IBAN Integrity & Schema Tightening', () => {
    it('30. allows claimed owner to create, update, and delete own paymentProfile; members can read', () => {
      expect(
        sim.createDoc({ uid: 'u_martin' }, 'trips/trip_1/paymentProfiles/m_martin', {
          memberId: 'm_martin',
          iban: ALLOWLISTED_IBAN,
          holderName: 'Martin Test',
          revtag: 'martin_pay.1',
          twintPhone: ALLOWLISTED_TWINT,
          configuredByOwner: true,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(true);

      expect(sim.readDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_martin').allowed).toBe(
        true,
      );
      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/paymentProfiles/m_martin', {
          revtag: 'martin-updated_2',
        }).allowed,
      ).toBe(true);
      expect(
        sim.deleteDoc({ uid: 'u_martin' }, 'trips/trip_1/paymentProfiles/m_martin').allowed,
      ).toBe(true);
    });

    it('31. blocks outsiders from reading paymentProfiles/{memberId}', () => {
      sim.seedAdminDoc('trips/trip_1/paymentProfiles/m_martin', {
        memberId: 'm_martin',
        iban: ALLOWLISTED_IBAN,
        configuredByOwner: true,
        updatedAtIso: '2026-11-29T12:00:00.000Z',
      });
      expect(sim.readDoc(null, 'trips/trip_1/paymentProfiles/m_martin').allowed).toBe(false);
      expect(
        sim.readDoc({ uid: 'u_stranger' }, 'trips/trip_1/paymentProfiles/m_martin').allowed,
      ).toBe(false);
    });

    it('32. blocks regular members from creating or editing another member paymentProfile', () => {
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_martin', {
          memberId: 'm_martin',
          iban: ALLOWLISTED_IBAN,
          configuredByOwner: false,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);
    });

    it('33. CRITICAL: blocks even Trip Admin from overwriting or deleting a CLAIMED member IBAN', () => {
      sim.seedAdminDoc('trips/trip_1/paymentProfiles/m_martin', {
        memberId: 'm_martin',
        iban: ALLOWLISTED_IBAN,
        configuredByOwner: true,
        updatedAtIso: '2026-11-29T12:00:00.000Z',
      });

      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/paymentProfiles/m_martin', {
          revtag: 'attacker_tag',
        }).allowed,
      ).toBe(false);
      expect(
        sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1/paymentProfiles/m_martin').allowed,
      ).toBe(false);
    });

    it('34. strictly denies Trip Admin pre-filling unclaimed paymentProfile (configuredByOwner true OR false) to prevent IBAN spoofing', () => {
      // Admin CANNOT spoof configuredByOwner: true on an unclaimed member
      expect(
        sim.createDoc({ uid: 'u_admin' }, 'trips/trip_1/paymentProfiles/m_unclaimed', {
          memberId: 'm_unclaimed',
          iban: ALLOWLISTED_IBAN,
          holderName: 'Tomas Spoofed',
          configuredByOwner: true,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);

      // Admin CANNOT pre-fill an unclaimed member even with configuredByOwner: false (owner-only!)
      expect(
        sim.createDoc({ uid: 'u_admin' }, 'trips/trip_1/paymentProfiles/m_unclaimed', {
          memberId: 'm_unclaimed',
          iban: ALLOWLISTED_IBAN,
          holderName: 'Tomas Unclaimed',
          configuredByOwner: false,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);

      // Even a claimed owner MUST set configuredByOwner: true (false is rejected)
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          memberId: 'm_bob',
          iban: ALLOWLISTED_IBAN,
          holderName: 'Bob Owner',
          configuredByOwner: false,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);
    });

    it('35. enforces strict field allowlist, required memberId/configuredByOwner/updatedAtIso, length caps, and revtag/twintPhone regexes', () => {
      // Upgrade m_bob to 'account' for this schema test so protection-mode owner check passes and field rules are exercised
      sim.seedAdminDoc(
        'trips/trip_1/members/m_bob',
        makeValidMemberDoc('m_bob', 'Bob', {
          claimedByUids: ['u_bob'],
          protectionMode: 'account',
          accountOwnerUid: 'u_bob',
        }),
      );
      const baseBobProfile = {
        memberId: 'm_bob',
        configuredByOwner: true,
        updatedAtIso: '2026-11-29T12:00:00.000Z',
      };

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          iban: 'X'.repeat(35),
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          holderName: 'H'.repeat(71),
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          bic: 'B'.repeat(12),
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          revtag: 'r'.repeat(33),
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          revtag: 'bad tag?evil=1',
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          twintPhone: 'not-a-swiss-twint',
        }).allowed,
      ).toBe(false);
      // Missing memberId, non-bool configuredByOwner, or unexpected extra key rejected
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          configuredByOwner: true,
          updatedAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          configuredByOwner: 'true',
        }).allowed,
      ).toBe(false);
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          injectedKey: 'evil',
        }).allowed,
      ).toBe(false);
      // Empty optional revtag / twintPhone strings are permitted
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/paymentProfiles/m_bob', {
          ...baseBobProfile,
          revtag: '',
          twintPhone: '',
        }).allowed,
      ).toBe(true);
    });
  });

  describe('trips/{tripId}/expenses/{expenseId} monotonic revision, anti-framing & PIN Lock enforcement', () => {
    it('36. allows trip member to create a valid revision 1 expense with matching createdByUid and existing unlocked creator', () => {
      const exp = makeValidExpenseDoc({
        id: 'exp_bob_1',
        createdByMemberId: 'm_bob',
        createdByUid: 'u_bob',
        updatedByMemberId: 'm_bob',
        updatedByUid: 'u_bob',
      });
      expect(sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_bob_1', exp).allowed).toBe(
        true,
      );
    });

    it('37. rejects expense create with revision != 1, non-positive/float minor amounts, bad FX, bad currency/splits/dates, or spoofed UID', () => {
      const bobBase = {
        createdByMemberId: 'm_bob',
        createdByUid: 'u_bob',
        updatedByMemberId: 'm_bob',
        updatedByUid: 'u_bob',
      };

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_rev2',
          makeValidExpenseDoc({ ...bobBase, id: 'e_rev2', revision: 2 }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_zero',
          makeValidExpenseDoc({ ...bobBase, id: 'e_zero', originalAmountMinor: 0 }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_float',
          makeValidExpenseDoc({ ...bobBase, id: 'e_float', baseAmountMinor: 100.5 }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_fx',
          makeValidExpenseDoc({ ...bobBase, id: 'e_fx', fxRateToBase: 0 }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_ccy',
          makeValidExpenseDoc({ ...bobBase, id: 'e_ccy', originalCurrency: 'BTC' as 'EUR' }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_empty_splits',
          makeValidExpenseDoc({ ...bobBase, id: 'e_empty_splits', splitsBaseMinorUnits: {} }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_bad_date',
          makeValidExpenseDoc({ ...bobBase, id: 'e_bad_date', expenseDate: '2026-1-9' }),
        ).allowed,
      ).toBe(false);

      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_spoof',
          makeValidExpenseDoc({
            ...bobBase,
            id: 'e_spoof',
            createdByUid: 'u_martin',
          }),
        ).allowed,
      ).toBe(false);
    });

    it('37b. ANTI-FRAMING & IMMORTAL EXPENSE GUARD: blocks nonexistent member references and framing a PIN-locked member on create', () => {
      // Nonexistent createdByMemberId (would otherwise create an undeletable/uneditable expense)
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_ghost_creator',
          makeValidExpenseDoc({
            id: 'e_ghost_creator',
            createdByMemberId: 'm_nonexistent',
            createdByUid: 'u_bob',
            updatedByMemberId: 'm_bob',
            updatedByUid: 'u_bob',
          }),
        ).allowed,
      ).toBe(false);

      // Nonexistent payerMemberId or updatedByMemberId
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_ghost_payer',
          makeValidExpenseDoc({
            id: 'e_ghost_payer',
            payerMemberId: 'm_nonexistent',
            createdByMemberId: 'm_bob',
            createdByUid: 'u_bob',
            updatedByMemberId: 'm_bob',
            updatedByUid: 'u_bob',
          }),
        ).allowed,
      ).toBe(false);

      // Framing PIN-locked m_martin by u_bob is rejected
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_frame_locked',
          makeValidExpenseDoc({
            id: 'e_frame_locked',
            createdByMemberId: 'm_martin',
            createdByUid: 'u_bob',
            updatedByMemberId: 'm_bob',
            updatedByUid: 'u_bob',
          }),
        ).allowed,
      ).toBe(false);

      // Claimed owner u_martin CAN create own locked expense
      expect(
        sim.createDoc(
          { uid: 'u_martin' },
          'trips/trip_1/expenses/e_martin_legit',
          makeValidExpenseDoc({
            id: 'e_martin_legit',
            createdByMemberId: 'm_martin',
            createdByUid: 'u_martin',
            updatedByMemberId: 'm_martin',
            updatedByUid: 'u_martin',
          }),
        ).allowed,
      ).toBe(true);
    });

    it('37c. ANTI-FRAMING (#72 MED-4): denies framing a PIN-locked updatedByMemberId on expense create and update', () => {
      // Framing PIN-locked m_martin via updatedByMemberId on create is rejected
      expect(
        sim.createDoc(
          { uid: 'u_bob' },
          'trips/trip_1/expenses/e_frame_updater_create',
          makeValidExpenseDoc({
            id: 'e_frame_updater_create',
            createdByMemberId: 'm_bob',
            createdByUid: 'u_bob',
            updatedByMemberId: 'm_martin',
            updatedByUid: 'u_bob',
          }),
        ).allowed,
      ).toBe(false);

      // Framing PIN-locked m_martin via updatedByMemberId on update is rejected
      sim.seedAdminDoc(
        'trips/trip_1/expenses/e_frame_updater_target',
        makeValidExpenseDoc({
          id: 'e_frame_updater_target',
          createdByMemberId: 'm_bob',
          createdByUid: 'u_bob',
          updatedByMemberId: 'm_bob',
          updatedByUid: 'u_bob',
          revision: 1,
        }),
      );
      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/e_frame_updater_target', {
          description: 'Edited framing Martin',
          revision: 2,
          updatedByMemberId: 'm_martin',
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);
    });

    it('38. allows regular member to edit an UNLOCKED member expense when incrementing revision + 1 (rejecting nonexistent payer/updater)', () => {
      sim.seedAdminDoc(
        'trips/trip_1/expenses/exp_unlocked',
        makeValidExpenseDoc({
          id: 'exp_unlocked',
          createdByMemberId: 'm_bob',
          createdByUid: 'u_bob',
          updatedByMemberId: 'm_bob',
          updatedByUid: 'u_bob',
          revision: 1,
        }),
      );

      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/expenses/exp_unlocked', {
          description: 'Updated by Martin',
          revision: 2,
          updatedByMemberId: 'm_martin',
          updatedByUid: 'u_martin',
        }).allowed,
      ).toBe(true);

      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/expenses/exp_unlocked', {
          payerMemberId: 'm_ghost',
          revision: 3,
          updatedByMemberId: 'm_martin',
          updatedByUid: 'u_martin',
        }).allowed,
      ).toBe(false);
    });

    it('39. rejects stale revision (revision == 1) or skipped revision (revision == 3) on update', () => {
      sim.seedAdminDoc(
        'trips/trip_1/expenses/exp_rev',
        makeValidExpenseDoc({
          id: 'exp_rev',
          createdByMemberId: 'm_bob',
          createdByUid: 'u_bob',
          revision: 1,
        }),
      );

      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_rev', {
          revision: 1,
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);

      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_rev', {
          revision: 3,
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);
    });

    it('40. rejects mutating createdByMemberId, createdByUid, or createdAtIso on expense update', () => {
      sim.seedAdminDoc(
        'trips/trip_1/expenses/exp_imm',
        makeValidExpenseDoc({
          id: 'exp_imm',
          createdByMemberId: 'm_bob',
          createdByUid: 'u_bob',
          revision: 1,
        }),
      );

      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_imm', {
          createdByMemberId: 'm_admin',
          revision: 2,
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);
    });

    it('41. PIN LOCK GUARD: blocks regular member from editing or soft-deleting PIN-locked Martin expense', () => {
      sim.seedAdminDoc('trips/trip_1/expenses/exp_martin', makeValidExpenseDoc({ id: 'exp_martin' }));

      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_martin', {
          description: 'Tampered by Bob',
          revision: 2,
          updatedByMemberId: 'm_bob',
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);

      expect(
        sim.updateDoc({ uid: 'u_bob' }, 'trips/trip_1/expenses/exp_martin', {
          isDeleted: true,
          revision: 2,
          updatedByMemberId: 'm_bob',
          updatedByUid: 'u_bob',
        }).allowed,
      ).toBe(false);
    });

    it('42. allows claimed owner (u_martin) and Trip Admin (emergency override) to update PIN-locked expense', () => {
      sim.seedAdminDoc('trips/trip_1/expenses/exp_martin', makeValidExpenseDoc({ id: 'exp_martin' }));

      expect(
        sim.updateDoc({ uid: 'u_martin' }, 'trips/trip_1/expenses/exp_martin', {
          description: 'Edited by Martin',
          revision: 2,
          updatedByMemberId: 'm_martin',
          updatedByUid: 'u_martin',
        }).allowed,
      ).toBe(true);

      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/expenses/exp_martin', {
          isDeleted: true,
          revision: 3,
          updatedByMemberId: 'm_admin',
          updatedByUid: 'u_admin',
        }).allowed,
      ).toBe(true);
    });

    it('43. forbids hard-deleting expenses/{expenseId}', () => {
      sim.seedAdminDoc('trips/trip_1/expenses/exp_martin', makeValidExpenseDoc({ id: 'exp_martin' }));
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1/expenses/exp_martin').allowed).toBe(
        false,
      );
    });
  });

  describe('trips/{tripId}/activity/{logId} append-only audit log', () => {
    it('44. allows trip member to append and read activity entry with matching id, tripId, actorUid, and ISO timestamp', () => {
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_1', {
          id: 'act_1',
          tripId: 'trip_1',
          action: 'expense_created',
          actorMemberId: 'm_bob',
          actorUid: 'u_bob',
          summaryText: 'Bob added Skipass (120.00 EUR)',
          createdAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(true);

      expect(sim.readDoc({ uid: 'u_martin' }, 'trips/trip_1/activity/act_1').allowed).toBe(true);
    });

    it('45. blocks spoofed actorUid, mismatched id/tripId, missing createdAtIso, or >300 char summaryText on activity create', () => {
      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_spoof', {
          id: 'act_spoof',
          tripId: 'trip_1',
          action: 'expense_created',
          actorMemberId: 'm_martin',
          actorUid: 'u_martin',
          summaryText: 'Spoofed entry',
          createdAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_bad_id', {
          id: 'wrong_id',
          tripId: 'trip_1',
          action: 'expense_created',
          actorMemberId: 'm_bob',
          actorUid: 'u_bob',
          summaryText: 'Bad id',
          createdAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_no_trip', {
          id: 'act_no_trip',
          action: 'expense_created',
          actorMemberId: 'm_bob',
          actorUid: 'u_bob',
          summaryText: 'Missing tripId',
          createdAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_bad_iso', {
          id: 'act_bad_iso',
          tripId: 'trip_1',
          action: 'expense_created',
          actorMemberId: 'm_bob',
          actorUid: 'u_bob',
          summaryText: 'Non-string timestamp',
          createdAtIso: 999999,
        }).allowed,
      ).toBe(false);

      expect(
        sim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/act_long', {
          id: 'act_long',
          tripId: 'trip_1',
          action: 'expense_created',
          actorMemberId: 'm_bob',
          actorUid: 'u_bob',
          summaryText: 'S'.repeat(301),
          createdAtIso: '2026-11-29T12:00:00.000Z',
        }).allowed,
      ).toBe(false);
    });

    it('46. strictly forbids updating or deleting existing activity log entries even for Trip Admin', () => {
      sim.seedAdminDoc('trips/trip_1/activity/act_1', {
        id: 'act_1',
        tripId: 'trip_1',
        action: 'expense_created',
        actorMemberId: 'm_bob',
        actorUid: 'u_bob',
        summaryText: 'Original log',
        createdAtIso: '2026-11-29T12:00:00.000Z',
      });

      expect(
        sim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1/activity/act_1', {
          summaryText: 'Rewritten history',
        }).allowed,
      ).toBe(false);
      expect(sim.deleteDoc({ uid: 'u_admin' }, 'trips/trip_1/activity/act_1').allowed).toBe(false);
    });
  });
});

// ============================================================================
// PART 3: Crypto & Transactional Cloud Functions v2 RPC Suite
// ============================================================================

describe('Cloud Functions v2 Crypto & Transactional RPC Handlers', () => {
  let store: InMemoryBackendStore;
  let inviteSecret: string;

  beforeEach(async () => {
    store = new InMemoryBackendStore();
    store.seedTrip(
      makeValidTripDoc({
        id: 'trip_1',
        name: 'Skitrip Jasna & CH 2027',
        baseCurrency: 'EUR',
        adminUids: ['u_admin'],
        allowedUids: ['u_admin', 'u_martin'],
      }),
    );
    store.seedMember(
      'trip_1',
      makeValidMemberDoc('m_admin', 'Adam', { claimedByUids: ['u_admin'] }),
    );
    store.seedMember(
      'trip_1',
      makeValidMemberDoc('m_martin', 'Martin', { claimedByUids: ['u_martin'], isLocked: false }),
    );
    store.seedMember(
      'trip_1',
      makeValidMemberDoc('m_unclaimed', 'Michal', { claimedByUids: [], isLocked: false }),
    );
    store.seedMember(
      'trip_1',
      makeValidMemberDoc('m_old_dup', 'Old Archived', {
        claimedByUids: [],
        isLocked: false,
        isArchived: true,
      }),
    );
    store.seedPaymentProfile('trip_1', {
      memberId: 'm_martin',
      iban: ALLOWLISTED_IBAN,
      holderName: 'Martin Test',
      twintPhone: ALLOWLISTED_TWINT,
      configuredByOwner: true,
      updatedAtIso: '2026-11-29T10:00:00.000Z',
    });
    store.seedExpense('trip_1', makeValidExpenseDoc());

    const created = await handleCreateTripInvite(store, {
      uid: 'u_admin',
      tripId: 'trip_1',
    });
    inviteSecret = created.inviteSecret;
  });

  describe('node:crypto constant-time SHA-256 & bounded PBKDF2-SHA256 helpers', () => {
    it('hashes and constant-time verifies 128-bit invite secrets accurately', () => {
      const secret = generateInviteSecret(16);
      expect(secret.length).toBeGreaterThanOrEqual(20);

      const hex = hashInviteSecret(secret);
      expect(hex).toMatch(/^[0-9a-f]{64}$/);
      expect(verifyInviteSecretConstantTime(secret, hex)).toBe(true);
      expect(verifyInviteSecretConstantTime(`${secret}_tampered`, hex)).toBe(false);
      expect(verifyInviteSecretConstantTime('', hex)).toBe(false);
      expect(verifyInviteSecretConstantTime(secret, 'not-valid-hex')).toBe(false);
    });

    it('derives salted PBKDF2-SHA256 PIN hashes, honors custom bounded iterations (100k..600k), and rejects out-of-range iterations', () => {
      const h1 = hashMemberPin('0429');
      const h2 = hashMemberPin('0429');
      const hCustom = hashMemberPin('0429', undefined, 200_000);

      expect(h1.iterations).toBe(PIN_PBKDF2_ITERATIONS);
      expect(h1.saltHex).not.toBe(h2.saltHex);
      expect(h1.hashHex).not.toBe(h2.hashHex);
      expect(hCustom.iterations).toBe(200_000);

      expect(verifyMemberPinConstantTime('0429', h1.saltHex, h1.hashHex)).toBe(true);
      expect(verifyMemberPinConstantTime('0428', h1.saltHex, h1.hashHex)).toBe(false);
      expect(verifyMemberPinConstantTime('429', h1.saltHex, h1.hashHex)).toBe(false);

      // Custom stored iterations (200_000) verified accurately
      expect(verifyMemberPinConstantTime('0429', hCustom.saltHex, hCustom.hashHex, 200_000)).toBe(
        true,
      );
      expect(verifyMemberPinConstantTime('0429', hCustom.saltHex, hCustom.hashHex, 100_000)).toBe(
        false,
      );

      // Out-of-bounds iterations (< 100_000 or > 600_000) rejected without CPU DoS
      expect(
        verifyMemberPinConstantTime('0429', h1.saltHex, h1.hashHex, MIN_PIN_PBKDF2_ITERATIONS - 1),
      ).toBe(false);
      expect(
        verifyMemberPinConstantTime('0429', h1.saltHex, h1.hashHex, MAX_PIN_PBKDF2_ITERATIONS + 1),
      ).toBe(false);

      expect(() => hashMemberPin('123')).toThrow();
      expect(() => hashMemberPin('12345')).toThrow();
      expect(() => hashMemberPin('12a4')).toThrow();
      expect(() => hashMemberPin('0429', undefined, 50_000)).toThrow();
      expect(() => hashMemberPin('0429', undefined, 700_000)).toThrow();
    });
  });

  describe('Untrusted payload hardening & zero read-amplification on invalid inviteSecret', () => {
    it('rejects null, primitive, array, non-string fields, and oversized inviteSecret (>256 chars) with invalid-argument (never TypeError 500)', async () => {
      for (const badPayload of [null, undefined, 'string', 42, ['array']]) {
        await expect(
          handleCreateTripInvite(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
          handlePreviewInvite(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
          handleJoinTrip(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
          handleVerifyOrSetPin(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
          handleRotateInviteSecret(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
          handleMergeMembers(store, badPayload as unknown as never),
        ).rejects.toMatchObject({ code: 'invalid-argument' });
      }

      // Null / non-string optional fields on joinTrip and verifyOrSetPin
      await expect(
        handleJoinTrip(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret,
          memberId: null as unknown as string,
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handleJoinTrip(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret,
          newNickname: 12345 as unknown as string,
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handleJoinTrip(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_unclaimed',
          pin: null as unknown as string,
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // Oversized inviteSecret (> MAX_INVITE_SECRET_LENGTH = 256)
      const hugeSecret = 'k'.repeat(MAX_INVITE_SECRET_LENGTH + 1);
      await expect(
        handleCreateTripInvite(store, {
          uid: 'u_admin',
          tripId: 'trip_1',
          inviteSecret: hugeSecret,
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handlePreviewInvite(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret: hugeSecret,
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handleJoinTrip(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret: hugeSecret,
          newNickname: 'Test',
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('performs ZERO listMembers / getMember / getPinSecrets / getUserJoinedTripIds reads when inviteSecret is wrong', async () => {
      let listMembersCalls = 0;
      let getMemberCalls = 0;
      let getPinSecretsCalls = 0;
      let getUserJoinedCalls = 0;

      const countingStore: BackendStoreAdapter = {
        runTransaction<T>(fn: (tx: BackendTransaction) => Promise<T>): Promise<T> {
          return store.runTransaction((innerTx) =>
            fn({
              ...innerTx,
              async listMembers(tId) {
                listMembersCalls += 1;
                return innerTx.listMembers(tId);
              },
              async getMember(tId, mId) {
                getMemberCalls += 1;
                return innerTx.getMember(tId, mId);
              },
              async getPinSecrets(tId) {
                getPinSecretsCalls += 1;
                return innerTx.getPinSecrets(tId);
              },
              async getUserJoinedTripIds(u) {
                getUserJoinedCalls += 1;
                return innerTx.getUserJoinedTripIds(u);
              },
            }),
          );
        },
      };

      await expect(
        handlePreviewInvite(countingStore, {
          uid: 'u_attacker',
          tripId: 'trip_1',
          inviteSecret: 'wrong_secret_guess_1234',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        handleJoinTrip(countingStore, {
          uid: 'u_attacker',
          tripId: 'trip_1',
          inviteSecret: 'wrong_secret_guess_1234',
          memberId: 'm_unclaimed',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      expect(listMembersCalls).toBe(0);
      expect(getMemberCalls).toBe(0);
      expect(getPinSecretsCalls).toBe(0);
      expect(getUserJoinedCalls).toBe(0);
    });

    it('pre-checks 4-digit PIN format BEFORE opening a transaction on verify-claim and disable', async () => {
      let txCount = 0;
      const spyStore: BackendStoreAdapter = {
        runTransaction<T>(fn: (tx: BackendTransaction) => Promise<T>): Promise<T> {
          txCount += 1;
          return store.runTransaction(fn);
        },
      };

      await expect(
        handleVerifyOrSetPin(spyStore, {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'verify-claim',
          pin: '12',
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handleVerifyOrSetPin(spyStore, {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'disable',
          currentPin: 'abcd',
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      expect(txCount).toBe(0);
    });
  });

  describe('handleCreateTripInvite & handlePreviewInvite (Zero PII/Expense Leak)', () => {
    it('restricts handleCreateTripInvite strictly to Trip Admins', async () => {
      await expect(
        handleCreateTripInvite(store, { uid: 'u_martin', tripId: 'trip_1' }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        handleCreateTripInvite(store, { uid: '', tripId: 'trip_1' }),
      ).rejects.toMatchObject({ code: 'unauthenticated' });
    });

    it('returns ONLY safe trip metadata and active member summaries on previewInvite (zero IBANs, expenses, or UIDs)', async () => {
      const preview = await handlePreviewInvite(store, {
        uid: 'u_anon_visitor',
        tripId: 'trip_1',
        inviteSecret,
      });

      expect(preview).toEqual({
        tripId: 'trip_1',
        tripName: 'Skitrip Jasna & CH 2027',
        baseCurrency: 'EUR',
        isSettled: false,
        members: [
          {
            id: 'm_admin',
            nickname: 'Adam',
            isClaimed: true,
            isLocked: false,
            isClaimedByCaller: false,
            protectionMode: 'open',
            isInUse: true,
          },
          {
            id: 'm_martin',
            nickname: 'Martin',
            isClaimed: true,
            isLocked: false,
            isClaimedByCaller: false,
            protectionMode: 'open',
            isInUse: true,
          },
          {
            id: 'm_unclaimed',
            nickname: 'Michal',
            isClaimed: false,
            isLocked: false,
            isClaimedByCaller: false,
            protectionMode: 'open',
            isInUse: false,
          },
        ],
      });

      const serialized = JSON.stringify(preview);
      expect(serialized).not.toContain(ALLOWLISTED_IBAN);
      expect(serialized).not.toContain(ALLOWLISTED_TWINT);
      expect(serialized).not.toContain('Skipass');
      expect(serialized).not.toContain('12000');
      expect(serialized).not.toContain('u_admin');
      expect(serialized).not.toContain('u_martin');
      expect(serialized).not.toContain('Old Archived');
    });

    it('rejects previewInvite with wrong secret or unknown tripId using uniform permission-denied', async () => {
      await expect(
        handlePreviewInvite(store, {
          uid: 'u_anon',
          tripId: 'trip_1',
          inviteSecret: 'wrong_secret_value_12345',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        handlePreviewInvite(store, {
          uid: 'u_anon',
          tripId: 'trip_nonexistent',
          inviteSecret,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
    });
  });

  describe('handleJoinTrip hijack protection, tripName return, device bounds (<= 5), and trip bounds (<= 50)', () => {
    it('atomically claims an unclaimed member, returns tripName, and appends uid to trip.allowedUids AND users/{uid}.joinedTripIds', async () => {
      const res = await handleJoinTrip(store, {
        uid: 'u_michal_phone',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_unclaimed',
      });

      expect(res.tripName).toBe('Skitrip Jasna & CH 2027');
      expect(res.memberId).toBe('m_unclaimed');
      expect(res.member.claimedByUids).toEqual(['u_michal_phone']);
      expect(store.peekTrip('trip_1')?.allowedUids).toContain('u_michal_phone');
      expect(store.peekUserJoinedTrips('u_michal_phone')).toEqual(['trip_1']);
    });

    it('allows Open Guest re-entry with FIFO rotation (<= 3), blocks Account-locked takeover, and requires explicit confirmation for Account takeover of an in-use Open slot', async () => {
      // 1. Open Guest ('open') allows frictionless re-entry from up to 3 devices (FIFO eviction on 4th)
      const secondDevice = await handleJoinTrip(store, {
        uid: 'u_martin_phone2',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_martin',
      });
      expect(secondDevice.member.protectionMode).toBe('open');
      expect(secondDevice.member.claimedByUids).toEqual(['u_martin', 'u_martin_phone2']);

      // Same UID (u_martin) CAN idempotently re-run joinTrip on own open member
      const idempotent = await handleJoinTrip(store, {
        uid: 'u_martin',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_martin',
      });
      expect(idempotent.tripName).toBe('Skitrip Jasna & CH 2027');
      expect(idempotent.member.claimedByUids).toEqual(['u_martin', 'u_martin_phone2']);

      // 3rd and 4th devices trigger FIFO eviction of oldest device ('u_martin') + cleanup of allowedUids/joinedTripIds
      await handleJoinTrip(store, {
        uid: 'u_martin_phone3',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_martin',
      });
      const fourthDevice = await handleJoinTrip(store, {
        uid: 'u_martin_phone4',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_martin',
      });
      expect(fourthDevice.member.claimedByUids).toEqual([
        'u_martin_phone2',
        'u_martin_phone3',
        'u_martin_phone4',
      ]);
      expect(store.peekTrip('trip_1')?.allowedUids).not.toContain('u_martin');
      expect(store.peekUserJoinedTrips('u_martin')).not.toContain('trip_1');

      // 2. Non-anonymous caller claiming an in-use 'open' slot requires confirmAccountTakeover: true
      await expect(
        handleJoinTrip(store, {
          uid: 'u_account_owner',
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_martin',
          callerIsNonAnonymous: true,
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      const confirmed = await handleJoinTrip(store, {
        uid: 'u_account_owner',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_martin',
        callerIsNonAnonymous: true,
        confirmAccountTakeover: true,
      });
      expect(confirmed.member.protectionMode).toBe('account');
      expect(confirmed.member.accountOwnerUid).toBe('u_account_owner');
      expect(confirmed.member.claimedByUids).toEqual(['u_account_owner']);
      expect(store.peekTrip('trip_1')?.allowedUids).not.toContain('u_martin_phone2');
      expect(store.peekUserJoinedTrips('u_martin_phone4')).not.toContain('trip_1');

      // 3. Once 'account'-locked, another UID is strictly rejected with permission-denied (ACCOUNT_LOCKED)
      await expect(
        handleJoinTrip(store, {
          uid: 'u_attacker_device',
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_martin',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      expect(store.peekMember('trip_1', 'm_martin')?.claimedByUids).toEqual(['u_account_owner']);
      expect(store.peekTrip('trip_1')?.allowedUids).not.toContain('u_attacker_device');
    });

    it('atomically creates and claims a brand-new TripMember when newNickname (1..40 chars) is supplied', async () => {
      const res = await handleJoinTrip(store, {
        uid: 'u_zuzka',
        tripId: 'trip_1',
        inviteSecret,
        newNickname: 'Zuzka',
      });

      expect(res.tripName).toBe('Skitrip Jasna & CH 2027');
      expect(res.member.nickname).toBe('Zuzka');
      expect(res.member.claimedByUids).toEqual(['u_zuzka']);
      expect(res.member.isLocked).toBe(false);
      expect(store.peekMember('trip_1', res.memberId)?.nickname).toBe('Zuzka');
      expect(store.peekTrip('trip_1')?.allowedUids).toContain('u_zuzka');
      expect(store.peekUserJoinedTrips('u_zuzka')).toEqual(['trip_1']);
    });

    it('enforces max 5 linked devices (claimedByUids <= 5) on a PIN-locked member profile', async () => {
      // Device 1 claims unclaimed Michal and enables 4-digit PIN for multi-device claiming
      await handleJoinTrip(store, {
        uid: 'u_dev_1',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_unclaimed',
      });
      await handleVerifyOrSetPin(store, {
        uid: 'u_dev_1',
        tripId: 'trip_1',
        memberId: 'm_unclaimed',
        mode: 'set',
        pin: '4826',
      });

      for (let i = 2; i <= 5; i++) {
        await handleJoinTrip(store, {
          uid: `u_dev_${i}`,
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_unclaimed',
          pin: '4826',
        });
      }
      expect(store.peekMember('trip_1', 'm_unclaimed')?.claimedByUids).toHaveLength(5);

      await expect(
        handleJoinTrip(store, {
          uid: 'u_dev_6',
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_unclaimed',
          pin: '4826',
        }),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      // Atomic rollback check: u_dev_6 was NOT added to allowedUids or joinedTripIds
      expect(store.peekTrip('trip_1')?.allowedUids).not.toContain('u_dev_6');
      expect(store.peekUserJoinedTrips('u_dev_6')).toEqual([]);
    });

    it('enforces max 50 UIDs in trip.allowedUids while still allowing an existing UID to re-run join', async () => {
      const fiftyUids = ['u_admin', 'u_martin', ...Array.from({ length: 48 }, (_, i) => `u_f_${i}`)];
      store.seedTrip(
        makeValidTripDoc({
          id: 'trip_1',
          adminUids: ['u_admin'],
          allowedUids: fiftyUids,
        }),
      );

      await expect(
        handleJoinTrip(store, {
          uid: 'u_fifty_first',
          tripId: 'trip_1',
          inviteSecret,
          newNickname: 'Overflow User',
        }),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      // Existing allowedUid can still claim an unclaimed slot cleanly
      const okExisting = await handleJoinTrip(store, {
        uid: 'u_f_0',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_unclaimed',
      });
      expect(okExisting.allowedUidsCount).toBe(50);
    });
  });

  describe('handleVerifyOrSetPin PBKDF2 verification, custom iterations, 5-attempt / 15-min lockout & admin-reset IBAN safety', () => {
    it('sets a 4-digit PIN for claimed owner, requires PIN on joinTrip/verify-claim, and locks out after 5 failed attempts for 15 minutes', async () => {
      let clockMs = Date.parse('2026-11-29T14:00:00.000Z');
      const now = () => clockMs;

      // Non-owner cannot set Martin's PIN
      await expect(
        handleVerifyOrSetPin(
          store,
          { uid: 'u_admin', tripId: 'trip_1', memberId: 'm_martin', mode: 'set', pin: '2580' },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Martin sets his 4-digit PIN
      const setRes = await handleVerifyOrSetPin(
        store,
        { uid: 'u_martin', tripId: 'trip_1', memberId: 'm_martin', mode: 'set', pin: '2580' },
        { now },
      );
      expect(setRes.isLocked).toBe(true);
      expect(store.peekMember('trip_1', 'm_martin')?.isLocked).toBe(true);
      expect(store.peekPinSecrets('trip_1').pins['m_martin']?.hashHex).toMatch(/^[0-9a-f]{64}$/);

      // Overwriting an already-locked PIN without currentPin is blocked and records ownerFailedAttempts #1 (isolated from stranger claim lockout)
      await expect(
        handleVerifyOrSetPin(
          store,
          { uid: 'u_martin', tripId: 'trip_1', memberId: 'm_martin', mode: 'set', pin: '9999' },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      expect(store.peekPinSecrets('trip_1').pins['m_martin']?.ownerFailedAttempts).toBe(1);
      expect(store.peekPinSecrets('trip_1').pins['m_martin']?.failedAttempts).toBe(0);

      // Attempts #1..#4 via joinTrip with wrong PIN return permission-denied and persist stranger failedAttempts
      for (const expectedCount of [1, 2, 3, 4]) {
        await expect(
          handleJoinTrip(
            store,
            {
              uid: 'u_martin_desktop',
              tripId: 'trip_1',
              inviteSecret,
              memberId: 'm_martin',
              pin: '0000',
            },
            { now },
          ),
        ).rejects.toMatchObject({ code: 'permission-denied' });
        expect(store.peekPinSecrets('trip_1').pins['m_martin']?.failedAttempts).toBe(expectedCount);
      }

      // Attempt #5 triggers 15-minute cooldown (resource-exhausted)
      await expect(
        handleJoinTrip(
          store,
          {
            uid: 'u_martin_desktop',
            tripId: 'trip_1',
            inviteSecret,
            memberId: 'm_martin',
            pin: '0000',
          },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      const lockedState = store.peekPinSecrets('trip_1').pins['m_martin']!;
      expect(lockedState.failedAttempts).toBe(5);
      expect(lockedState.lockedUntilMs).toBe(clockMs + PIN_LOCKOUT_DURATION_MS);

      // Even the CORRECT PIN ('2580') is rejected while inside the 15-minute cooldown window!
      clockMs += 14 * 60 * 1000;
      await expect(
        handleJoinTrip(
          store,
          {
            uid: 'u_martin_desktop',
            tripId: 'trip_1',
            inviteSecret,
            memberId: 'm_martin',
            pin: '2580',
          },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      // Advance past 15 minutes -> correct PIN succeeds, claims desktop UID, and resets lockout counters!
      clockMs += 2 * 60 * 1000;
      const joinedDesktop = await handleJoinTrip(
        store,
        {
          uid: 'u_martin_desktop',
          tripId: 'trip_1',
          inviteSecret,
          memberId: 'm_martin',
          pin: '2580',
        },
        { now },
      );
      expect(joinedDesktop.member.claimedByUids).toEqual(['u_martin', 'u_martin_desktop']);
      expect(store.peekPinSecrets('trip_1').pins['m_martin']?.failedAttempts).toBe(0);
      expect(store.peekPinSecrets('trip_1').pins['m_martin']?.lockedUntilMs).toBe(0);

      // Verify stored custom iterations (150_000) in _secrets/pins are honored by handlers.ts
      const customPin = hashMemberPin('2580', undefined, 150_000);
      store.seedPinSecrets('trip_1', {
        pins: {
          m_martin: {
            saltHex: customPin.saltHex,
            hashHex: customPin.hashHex,
            iterations: 150_000,
            failedAttempts: 0,
            lockedUntilMs: 0,
            updatedAtIso: '2026-11-29T14:16:00.000Z',
          },
        },
      });

      store.seedTrip(
        makeValidTripDoc({
          allowedUids: ['u_admin', 'u_martin', 'u_martin_desktop', 'u_martin_ipad'],
        }),
      );
      const claimedIpad = await handleVerifyOrSetPin(
        store,
        {
          uid: 'u_martin_ipad',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'verify-claim',
          pin: '2580',
        },
        { now },
      );
      expect(claimedIpad.claimedByUids).toContain('u_martin_ipad');

      // Owner can disable PIN lock by supplying valid currentPin
      const disabled = await handleVerifyOrSetPin(
        store,
        {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'disable',
          currentPin: '2580',
        },
        { now },
      );
      expect(disabled.isLocked).toBe(false);
      expect(store.peekPinSecrets('trip_1').pins['m_martin']).toBeUndefined();
    });

    it('clears paymentProfiles/{memberId} on Admin emergency PIN reset so Admin cannot hijack owner IBAN', async () => {
      await handleVerifyOrSetPin(store, {
        uid: 'u_martin',
        tripId: 'trip_1',
        memberId: 'm_martin',
        mode: 'set',
        pin: '7391',
      });
      expect(store.peekPaymentProfile('trip_1', 'm_martin')?.iban).toBe(ALLOWLISTED_IBAN);

      // Regular member cannot trigger admin-reset
      await expect(
        handleVerifyOrSetPin(store, {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'admin-reset',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Trip Admin performs emergency PIN reset
      const resetRes = await handleVerifyOrSetPin(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
        memberId: 'm_martin',
        mode: 'admin-reset',
      });

      expect(resetRes.isLocked).toBe(false);
      expect(resetRes.paymentProfileCleared).toBe(true);
      expect(store.peekPaymentProfile('trip_1', 'm_martin')).toBeNull();
      // Martin's claimedByUids remain intact so Admin still cannot write a fake IBAN under firestore.rules!
      expect(store.peekMember('trip_1', 'm_martin')?.claimedByUids).toEqual(['u_martin']);
    });

    it('bumps trip.updatedAtIso across set, new-UID verify-claim, disable, and admin-reset (without bumping on failed PIN guesses)', async () => {
      let clockMs = Date.parse('2026-12-08T08:00:00.000Z');
      const now = () => clockMs;
      store.seedTrip(
        makeValidTripDoc({
          allowedUids: ['u_admin', 'u_martin', 'u_martin_phone'],
          updatedAtIso: '2026-12-08T07:00:00.000Z',
        }),
      );

      // 1. `set` bumps trip.updatedAtIso
      await handleVerifyOrSetPin(
        store,
        { uid: 'u_martin', tripId: 'trip_1', memberId: 'm_martin', mode: 'set', pin: '7391' },
        { now },
      );
      expect(store.peekTrip('trip_1')?.updatedAtIso).toBe('2026-12-08T08:00:00.000Z');

      // 2. Failed stranger PIN guess does NOT bump trip.updatedAtIso (no cache-busting DoS)
      clockMs += 60_000;
      await expect(
        handleVerifyOrSetPin(
          store,
          {
            uid: 'u_martin_phone',
            tripId: 'trip_1',
            memberId: 'm_martin',
            mode: 'verify-claim',
            pin: '9999',
          },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      expect(store.peekTrip('trip_1')?.updatedAtIso).toBe('2026-12-08T08:00:00.000Z');

      // 3. Successful new-UID `verify-claim` bumps trip.updatedAtIso
      clockMs += 60_000;
      await handleVerifyOrSetPin(
        store,
        {
          uid: 'u_martin_phone',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'verify-claim',
          pin: '7391',
        },
        { now },
      );
      expect(store.peekTrip('trip_1')?.updatedAtIso).toBe('2026-12-08T08:02:00.000Z');

      // 4. `disable` bumps trip.updatedAtIso
      clockMs += 60_000;
      await handleVerifyOrSetPin(
        store,
        {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'disable',
          currentPin: '7391',
        },
        { now },
      );
      expect(store.peekTrip('trip_1')?.updatedAtIso).toBe('2026-12-08T08:03:00.000Z');

      // 5. Re-lock (evicting other open device with explicit confirmation) + `admin-reset` bumps trip.updatedAtIso
      clockMs += 60_000;
      await handleVerifyOrSetPin(
        store,
        {
          uid: 'u_martin',
          tripId: 'trip_1',
          memberId: 'm_martin',
          mode: 'set',
          pin: '7391',
          confirmEvictOtherDevices: true,
        },
        { now },
      );
      clockMs += 60_000;
      await handleVerifyOrSetPin(
        store,
        { uid: 'u_admin', tripId: 'trip_1', memberId: 'm_martin', mode: 'admin-reset' },
        { now },
      );
      expect(store.peekTrip('trip_1')?.updatedAtIso).toBe('2026-12-08T08:05:00.000Z');
    });
  });

  describe('handleRotateInviteSecret', () => {
    it('rotates the 128-bit invite secret (admin-only) and immediately invalidates the old link', async () => {
      await expect(
        handleRotateInviteSecret(store, { uid: 'u_martin', tripId: 'trip_1' }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      const rotated = await handleRotateInviteSecret(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
      });
      expect(rotated.inviteSecret).not.toBe(inviteSecret);

      // Old invite link fails on both previewInvite and joinTrip
      await expect(
        handlePreviewInvite(store, { uid: 'u_new', tripId: 'trip_1', inviteSecret }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        handleJoinTrip(store, {
          uid: 'u_new',
          tripId: 'trip_1',
          inviteSecret,
          newNickname: 'Latecomer',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // New invite link succeeds immediately
      const previewNew = await handlePreviewInvite(store, {
        uid: 'u_new',
        tripId: 'trip_1',
        inviteSecret: rotated.inviteSecret,
      });
      expect(previewNew.tripId).toBe('trip_1');
    });
  });

  describe('handleMergeMembers atomic duplicate member consolidation, equal splitInputs parity & lock inheritance', () => {
    it('merges duplicate members atomically, keeps equal splitInputs at 1, remaps createdByMemberId, quarantines corrupted records, and preserves sum === baseAmountMinor', async () => {
      // Lock m_martin so merged expenses originally created by m_mato_dup inherit m_martin.isLocked
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_martin', 'Martin', {
          claimedByUids: ['u_martin'],
          isLocked: true,
        }),
      );
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_mato_dup', 'Mato (Duplikat)', {
          claimedByUids: [],
          isLocked: false,
        }),
      );
      store.seedSubgroup('trip_1', {
        id: 'sg_car1',
        name: 'Auto 1',
        memberIds: ['m_admin', 'm_mato_dup', 'm_martin'],
        updatedAtIso: '2026-11-29T10:00:00.000Z',
      });

      // Expense A: BOTH m_martin (334) and m_mato_dup (333) + m_admin (333) participated in €10.00 equal split, created by m_mato_dup!
      store.seedExpense(
        'trip_1',
        makeValidExpenseDoc({
          id: 'exp_overlap',
          payerMemberId: 'm_mato_dup',
          createdByMemberId: 'm_mato_dup',
          createdByUid: 'u_martin_laptop',
          updatedByMemberId: 'm_mato_dup',
          updatedByUid: 'u_martin_laptop',
          originalAmountMinor: 1000,
          baseAmountMinor: 1000,
          splitMode: 'equal',
          splitInputs: { m_martin: 1, m_mato_dup: 1, m_admin: 1 },
          splitsBaseMinorUnits: { m_martin: 334, m_mato_dup: 333, m_admin: 333 },
          revision: 2,
        }),
      );

      // Expense B: Exact split where m_mato_dup participated alongside m_admin (plus m_martin overlapping)
      store.seedExpense(
        'trip_1',
        makeValidExpenseDoc({
          id: 'exp_source_only',
          payerMemberId: 'm_admin',
          originalAmountMinor: 500,
          baseAmountMinor: 500,
          splitMode: 'exact',
          splitInputs: { m_admin: 200, m_martin: 100, m_mato_dup: 200 },
          splitsBaseMinorUnits: { m_admin: 200, m_martin: 100, m_mato_dup: 200 },
          revision: 1,
        }),
      );

      // Expense C: Untouched expense
      store.seedExpense(
        'trip_1',
        makeValidExpenseDoc({
          id: 'exp_untouched',
          payerMemberId: 'm_admin',
          originalAmountMinor: 800,
          baseAmountMinor: 800,
          splitInputs: { m_admin: 1, m_martin: 1 },
          splitsBaseMinorUnits: { m_admin: 400, m_martin: 400 },
          revision: 4,
        }),
      );

      // Expense D: Corrupted legacy/tampered record with null splitsBaseMinorUnits & splitInputs (must not throw TypeError!)
      store.seedExpense(
        'trip_1',
        makeValidExpenseDoc({
          id: 'exp_corrupted',
          payerMemberId: 'm_mato_dup',
          splitInputs: null as unknown as Record<string, number>,
          splitsBaseMinorUnits: null as unknown as Record<string, number>,
          revision: 1,
        }),
      );

      // Reject non-admin and self-merge
      await expect(
        handleMergeMembers(store, {
          uid: 'u_martin',
          tripId: 'trip_1',
          sourceMemberId: 'm_mato_dup',
          targetMemberId: 'm_martin',
        }),
      ).rejects.toBeInstanceOf(RpcError);

      await expect(
        handleMergeMembers(store, {
          uid: 'u_admin',
          tripId: 'trip_1',
          sourceMemberId: 'm_martin',
          targetMemberId: 'm_martin',
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // Execute atomic admin merge: m_mato_dup -> m_martin
      const mergeRes = await handleMergeMembers(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
        sourceMemberId: 'm_mato_dup',
        targetMemberId: 'm_martin',
      });

      expect(mergeRes.mergedClaimedByUids).toEqual(['u_martin']);
      expect(mergeRes.touchedExpenseIds.sort()).toEqual(['exp_overlap', 'exp_source_only']);

      // Source member is archived with emptied claimedByUids
      const archivedSource = store.peekMember('trip_1', 'm_mato_dup')!;
      expect(archivedSource.isArchived).toBe(true);
      expect(archivedSource.claimedByUids).toEqual([]);

      // Target member preserves owner claimedByUids without cross-owner injection
      const target = store.peekMember('trip_1', 'm_martin')!;
      expect(target.claimedByUids).toEqual(['u_martin']);

      // Expense A: payer & createdByMemberId remapped to m_martin, equal splitInputs stays 1 (NOT 2!), sum === 1000
      const expOverlap = store.peekExpense('trip_1', 'exp_overlap')!;
      expect(expOverlap.payerMemberId).toBe('m_martin');
      expect(expOverlap.createdByMemberId).toBe('m_martin');
      expect(expOverlap.updatedByMemberId).toBe('m_admin');
      expect(expOverlap.splitsBaseMinorUnits).toEqual({ m_martin: 667, m_admin: 333 });
      expect(
        Object.values(expOverlap.splitsBaseMinorUnits).reduce((a, b) => a + b, 0),
      ).toBe(expOverlap.baseAmountMinor);
      expect(expOverlap.splitInputs).toEqual({ m_martin: 1, m_admin: 1 });
      expect(expOverlap.revision).toBe(3);

      // Expense B: exact splitInputs summed (100 + 200 = 300), splitsBaseMinorUnits summed, revision 1 -> 2
      const expSourceOnly = store.peekExpense('trip_1', 'exp_source_only')!;
      expect(expSourceOnly.splitsBaseMinorUnits).toEqual({ m_admin: 200, m_martin: 300 });
      expect(expSourceOnly.splitInputs).toEqual({ m_admin: 200, m_martin: 300 });
      expect(
        Object.values(expSourceOnly.splitsBaseMinorUnits).reduce((a, b) => a + b, 0),
      ).toBe(expSourceOnly.baseAmountMinor);
      expect(expSourceOnly.revision).toBe(2);

      // Expense C: untouched revision preserved at 4
      expect(store.peekExpense('trip_1', 'exp_untouched')?.revision).toBe(4);

      // Activity log entry appended
      const activities = store.peekActivities('trip_1');
      expect(activities).toHaveLength(1);
      expect(activities[0]?.action).toBe('member_renamed');
      expect(activities[0]?.actorUid).toBe('u_admin');
      expect(activities[0]?.summaryText).toContain('Mato (Duplikat)');
      expect(activities[0]?.summaryText).toContain('Martin');
    });

    it('guards paymentProfiles on handleMergeMembers (#58 HIGH-1) and clears !configuredByOwner profile on handleJoinTrip (#58 HIGH-2)', async () => {
      const store = new InMemoryBackendStore();
      store.seedTrip(makeValidTripDoc());
      const { inviteSecret } = await handleCreateTripInvite(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
      });
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_admin', 'Adam', { claimedByUids: ['u_admin'] }),
      );
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_unclaimed_join', 'Tomas', { claimedByUids: [] }),
      );
      store.seedPaymentProfile('trip_1', {
        memberId: 'm_unclaimed_join',
        iban: ALLOWLISTED_IBAN,
        holderName: 'Admin Prefill',
        configuredByOwner: false,
        updatedAtIso: '2026-11-29T10:00:00.000Z',
      });

      // HIGH-2: Claiming an unclaimed member via handleJoinTrip clears its !configuredByOwner paymentProfile
      await handleJoinTrip(store, {
        uid: 'u_tomas',
        tripId: 'trip_1',
        inviteSecret,
        memberId: 'm_unclaimed_join',
      });
      expect(store.peekPaymentProfile('trip_1', 'm_unclaimed_join')).toBeNull();

      // HIGH-1 Case A: Merging claimed victim into unclaimed-prefilled target deletes target paymentProfile
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_unclaimed_target', 'Tomas Target', { claimedByUids: [] }),
      );
      store.seedPaymentProfile('trip_1', {
        memberId: 'm_unclaimed_target',
        iban: ALLOWLISTED_IBAN,
        holderName: 'Admin Trap',
        configuredByOwner: false,
        updatedAtIso: '2026-11-29T10:05:00.000Z',
      });
      await handleMergeMembers(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
        sourceMemberId: 'm_unclaimed_join',
        targetMemberId: 'm_unclaimed_target',
      });
      expect(store.peekPaymentProfile('trip_1', 'm_unclaimed_target')).toBeNull();

      // HIGH-1 Case B: Merging unclaimed duplicate into claimed owner preserves configuredByOwner: true
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_owner_a', 'Owner A', { claimedByUids: ['u_owner_a'] }),
      );
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_dup_unclaimed', 'Owner A Dup', { claimedByUids: [] }),
      );
      store.seedPaymentProfile('trip_1', {
        memberId: 'm_owner_a',
        iban: ALLOWLISTED_IBAN,
        holderName: 'Owner A Real',
        configuredByOwner: true,
        updatedAtIso: '2026-11-29T10:10:00.000Z',
      });
      await handleMergeMembers(store, {
        uid: 'u_admin',
        tripId: 'trip_1',
        sourceMemberId: 'm_dup_unclaimed',
        targetMemberId: 'm_owner_a',
      });
      expect(store.peekPaymentProfile('trip_1', 'm_owner_a')).toMatchObject({
        iban: ALLOWLISTED_IBAN,
        configuredByOwner: true,
      });

      // P0 Fix (F-005): Merging a differently claimed member into m_owner_a is STRICTLY REJECTED (prevents cross-owner IBAN hijack)
      store.seedMember(
        'trip_1',
        makeValidMemberDoc('m_victim_b', 'Victim B', { claimedByUids: ['u_victim_b'] }),
      );
      await expect(
        handleMergeMembers(store, {
          uid: 'u_admin',
          tripId: 'trip_1',
          sourceMemberId: 'm_victim_b',
          targetMemberId: 'm_owner_a',
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
      expect(store.peekPaymentProfile('trip_1', 'm_owner_a')).toMatchObject({
        iban: ALLOWLISTED_IBAN,
        configuredByOwner: true,
      });
    });
  });

  describe('buildSeededUserProfileRecord complete UserProfile seeding', () => {
    it('seeds complete default UserProfile fields when users/{uid} does not yet exist (and preserves existing prefs) so client updates satisfy firestore.rules', () => {
      const seededUser = buildSeededUserProfileRecord(
        'u_brand_new_anon',
        ['trip_1'],
        '2026-11-29T12:00:00.000Z',
        undefined,
      );

      expect(seededUser['uid']).toBe('u_brand_new_anon');
      expect(seededUser['locale']).toBe('sk');
      expect(seededUser['theme']).toBe('system');
      expect(seededUser['displayName']).toBe('');
      expect(seededUser['fcmTokens']).toEqual({});
      expect(seededUser['savedPayments']).toEqual({});
      expect(seededUser['joinedTripIds']).toEqual(['trip_1']);
      expect(seededUser['notificationPrefs']).toEqual({
        addedInvolvingMe: true,
        editedInvolvingMe: true,
        settledWithMe: true,
        allTripActivity: false,
        hideLockScreenAmounts: false,
        mutedTripIds: [],
      });

      // Verify subsequent client profile update passes FirestoreRuleSimulator!
      const ruleSim = new FirestoreRuleSimulator();
      ruleSim.seedAdminDoc('users/u_brand_new_anon', seededUser);
      expect(
        ruleSim.updateDoc({ uid: 'u_brand_new_anon' }, 'users/u_brand_new_anon', {
          displayName: 'Michal Novy',
        }).allowed,
      ).toBe(true);

      // Verify partial legacy doc backfills missing defaults while preserving existing fields
      const partialExisting = {
        uid: 'u_partial',
        locale: 'cs',
        joinedTripIds: ['trip_0'],
      };
      const backfilledPatch = buildSeededUserProfileRecord(
        'u_partial',
        ['trip_0', 'trip_1'],
        '2026-11-29T12:05:00.000Z',
        partialExisting,
      );
      const mergedPartial: Record<string, unknown> = { ...partialExisting, ...backfilledPatch };
      expect(mergedPartial['locale']).toBe('cs');
      expect(mergedPartial['theme']).toBe('system');
      expect(mergedPartial['fcmTokens']).toEqual({});
      ruleSim.seedAdminDoc('users/u_partial', mergedPartial);
      expect(
        ruleSim.updateDoc({ uid: 'u_partial' }, 'users/u_partial', {
          displayName: 'Pavel',
        }).allowed,
      ).toBe(true);

      // Verify < 8 KB strict allowlist rejects undeclared bloat keys on users/{uid}
      expect(
        ruleSim.updateDoc({ uid: 'u_partial' }, 'users/u_partial', {
          undeclaredBlob: 'x'.repeat(500),
        }).allowed,
      ).toBe(false);
    });

    it('verifies signed prevIdToken JWT in handleTransferAnonymousSession while rejecting raw UIDs, non-anonymous tokens, and stale iat', async () => {
      const store = new InMemoryBackendStore();
      const nowMs = Date.parse('2026-11-29T20:00:00.000Z');
      const nowSec = Math.floor(nowMs / 1000);

      store.seedTrip({
        id: 'trip_anon_1',
        name: 'Zermatt 2027',
        baseCurrency: 'CHF',
        adminUids: ['u_anon_old'],
        allowedUids: ['u_anon_old', 'u_other'],
        isSettled: false,
        createdAtIso: '2026-11-29T18:00:00.000Z',
        updatedAtIso: '2026-11-29T18:00:00.000Z',
      });
      store.seedMember('trip_anon_1', {
        id: 'm_creator',
        nickname: 'Adam',
        claimedByUids: ['u_anon_old'],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-11-29T18:00:00.000Z',
      });

      const validHeaderPayloadSig = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1X2Fub25fb2xkIn0.signature_ok';

      const nowOpts = { now: () => nowMs };

      // 1. Rejects raw prevUid payload
      await expect(
        handleTransferAnonymousSession(
          store,
          {
            uid: 'u_email_linked',
            prevIdToken: validHeaderPayloadSig,
            prevUid: 'u_anon_old',
          } as never,
          async () => ({
            uid: 'u_anon_old',
            iat: nowSec - 30,
            exp: nowSec + 3570,
            firebase: { sign_in_provider: 'anonymous' },
          }),
          nowOpts,
        ),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // 2. Rejects non-anonymous sign_in_provider
      await expect(
        handleTransferAnonymousSession(
          store,
          { uid: 'u_email_linked', prevIdToken: validHeaderPayloadSig, tripIds: ['trip_anon_1'] },
          async () => ({
            uid: 'u_anon_old',
            iat: nowSec - 30,
            exp: nowSec + 3570,
            firebase: { sign_in_provider: 'password' },
          }),
          nowOpts,
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // 3. Rejects stale iat (> 900s old)
      await expect(
        handleTransferAnonymousSession(
          store,
          { uid: 'u_email_linked', prevIdToken: validHeaderPayloadSig, tripIds: ['trip_anon_1'] },
          async () => ({
            uid: 'u_anon_old',
            iat: nowSec - 901,
            exp: nowSec + 2699,
            firebase: { sign_in_provider: 'anonymous' },
          }),
          nowOpts,
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // 4. Transfers ownership atomically when signed anonymous prevIdToken is valid & fresh
      let checkedRevoked = false;
      const res = await handleTransferAnonymousSession(
        store,
        { uid: 'u_email_linked', prevIdToken: validHeaderPayloadSig, tripIds: ['trip_anon_1'] },
        async (_token, checkRevoked) => {
          checkedRevoked = Boolean(checkRevoked);
          return {
            uid: 'u_anon_old',
            iat: nowSec - 45,
            exp: nowSec + 3555,
            firebase: { sign_in_provider: 'anonymous' },
          };
        },
        nowOpts,
      );

      expect(checkedRevoked).toBe(true);
      expect(res.transferredTripIds).toEqual(['trip_anon_1']);
      expect(store.peekTrip('trip_anon_1')?.allowedUids).toEqual(['u_email_linked', 'u_other']);
      expect(store.peekTrip('trip_anon_1')?.adminUids).toEqual(['u_email_linked']);
      expect(store.peekMember('trip_anon_1', 'm_creator')?.claimedByUids).toEqual([
        'u_email_linked',
      ]);
      expect(store.peekUserJoinedTrips('u_email_linked')).toEqual(['trip_anon_1']);

      // F-009 regression: transferring a second disposable anon session into u_email_linked
      // (who already owns m_creator) MUST NOT grant u_email_linked a second active member claim!
      store.seedMember('trip_anon_1', {
        id: 'm_victim',
        nickname: 'Victim',
        claimedByUids: ['u_anon_squat'],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-11-29T18:05:00.000Z',
      });
      store.seedTrip({
        id: 'trip_anon_1',
        name: 'Zermatt 2027',
        baseCurrency: 'CHF',
        adminUids: ['u_email_linked'],
        allowedUids: ['u_email_linked', 'u_other', 'u_anon_squat'],
        isSettled: false,
        createdAtIso: '2026-11-29T18:00:00.000Z',
        updatedAtIso: '2026-11-29T18:00:00.000Z',
      });
      await handleTransferAnonymousSession(
        store,
        {
          uid: 'u_email_linked',
          prevIdToken: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1X2Fub25fc3F1YXQifQ.sig123456',
          tripIds: ['trip_anon_1'],
        },
        async () => ({
          uid: 'u_anon_squat',
          iat: nowSec - 10,
          exp: nowSec + 3500,
          firebase: { sign_in_provider: 'anonymous' },
        }),
        nowOpts,
      );
      expect(store.peekMember('trip_anon_1', 'm_victim')?.claimedByUids).toEqual([]);

      // F-009 regression: verifyOrSetPin(verify-claim) ALSO blocks claiming a second active member!
      store.seedMember('trip_anon_1', {
        id: 'm_locked_other',
        nickname: 'LockedOther',
        claimedByUids: ['u_other'],
        protectionMode: 'pin',
        accountOwnerUid: null,
        isLocked: true,
        isArchived: false,
        createdAtIso: '2026-11-29T18:10:00.000Z',
      });
      await handleVerifyOrSetPin(store, {
        uid: 'u_other',
        tripId: 'trip_anon_1',
        memberId: 'm_locked_other',
        mode: 'set',
        pin: '4826',
      });
      await expect(
        handleVerifyOrSetPin(store, {
          uid: 'u_email_linked',
          tripId: 'trip_anon_1',
          memberId: 'm_locked_other',
          mode: 'verify-claim',
          pin: '4826',
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    });

    it('builds exact ReCaptchaEnterpriseProvider CSP permanently free of Google OAuth domains', () => {
      const localCsp = buildProductionCsp({});
      expect(localCsp).toContain("script-src 'self';");
      expect(localCsp).not.toContain('apis.google.com');
      expect(localCsp).not.toContain('firebaseio.com');

      const prodRecaptchaCsp = buildProductionCsp({
        VITE_FIREBASE_PROJECT_ID: 'rozdelmudro-v3',
        VITE_RECAPTCHA_SITE_KEY: 'site_key_public_example',
      });
      expect(prodRecaptchaCsp).toContain(
        "script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/;",
      );
      expect(prodRecaptchaCsp).toContain(
        'frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/;',
      );
      expect(prodRecaptchaCsp).toContain('https://europe-west6-rozdelmudro-v3.cloudfunctions.net');
      expect(prodRecaptchaCsp).not.toContain('https://*.run.app');
      expect(prodRecaptchaCsp).toContain("img-src 'self' data: blob: https://www.gstatic.com;");
      expect(prodRecaptchaCsp).not.toContain('apis.google.com');
      expect(prodRecaptchaCsp).not.toContain('accounts.google.com');
      expect(prodRecaptchaCsp).not.toContain('127.0.0.1');
      expect(prodRecaptchaCsp).not.toContain('http://');

      const emulatorCsp = buildProductionCsp({
        VITE_FIREBASE_PROJECT_ID: 'demo-rozdelmudro',
        VITE_USE_FIREBASE_EMULATOR: 'true',
      });
      expect(emulatorCsp).toContain('http://127.0.0.1:9099');
      expect(emulatorCsp).toContain('http://127.0.0.1:8080');
      expect(emulatorCsp).toContain('http://127.0.0.1:5001');

      const withLegacyGoogleFlag = buildProductionCsp({
        VITE_FIREBASE_PROJECT_ID: 'rozdelmudro-v3',
        VITE_RECAPTCHA_SITE_KEY: 'site_key_public_example',
        VITE_ENABLE_GOOGLE_AUTH: 'true',
      });
      expect(withLegacyGoogleFlag).not.toContain('https://apis.google.com');
      expect(withLegacyGoogleFlag).not.toContain('https://accounts.google.com');
    });

    it('wires limitedUseAppCheckTokens selectively on high-risk callables (joinTrip, verifyOrSetPin, tripCreationGate), keeps routine callables standard, and guards initializeAppCheck with appId', () => {
      const repoSource = readFileSync(resolve(ROOT_DIR, 'src/sync/firebaseRepository.ts'), 'utf8');

      expect(repoSource).toMatch(
        /const\s+MUTATION_CALLABLE_OPTIONS\s*:\s*HttpsCallableOptions\s*=\s*\{\s*limitedUseAppCheckTokens:\s*true,?\s*\};/,
      );

      // Verify the 6 high-risk mutation httpsCallable(...) sites pass MUTATION_CALLABLE_OPTIONS
      // (joinTrip, verifyOrSetPin, and tripCreationGate: submit, cancel, review, setFeatureFlags),
      // and confirm the legacy joinTrip duplicate-member replay loop (mergeJoinedTripsAndReplayClaims) is removed
      const mutationCallableMatches = [
        ...repoSource.matchAll(
          /\(\s*rt\.functions,\s*'([^']+)',\s*MUTATION_CALLABLE_OPTIONS,?\s*\)/g,
        ),
      ].map((m) => m[1]);
      expect(mutationCallableMatches).toHaveLength(6);
      expect(new Set(mutationCallableMatches)).toEqual(
        new Set(['joinTrip', 'tripCreationGate', 'verifyOrSetPin']),
      );
      expect(repoSource).not.toContain('mergeJoinedTripsAndReplayClaims');

      // Verify routine & read callables use standard reusable App Check tokens (preserving reCAPTCHA free tier)
      expect(repoSource).toMatch(/\(\s*rt\.functions,\s*'previewInvite'\s*\)/);
      expect(repoSource).not.toMatch(/'previewInvite'\s*,\s*MUTATION_CALLABLE_OPTIONS/);
      expect(repoSource).toMatch(/\(\s*rt\.functions,\s*'tripCreationGateRead',?\s*\)/);
      expect(repoSource).not.toMatch(/'tripCreationGateRead'\s*,\s*MUTATION_CALLABLE_OPTIONS/);
      expect(repoSource).not.toMatch(/'manageTripMembers'\s*,\s*MUTATION_CALLABLE_OPTIONS/);
      expect(repoSource).not.toMatch(/'mergeMembers'\s*,\s*MUTATION_CALLABLE_OPTIONS/);
      expect(repoSource).not.toMatch(/'rotateInviteSecret'\s*,\s*MUTATION_CALLABLE_OPTIONS/);

      // Verify initializeAppCheck is guarded with Boolean(config.appId)
      expect(repoSource).toMatch(
        /if\s*\([^)]*Boolean\(config\.appId\)[^)]*\)\s*\{[\s\S]*?initializeAppCheck\(/,
      );
    });

    it('enforces < 8 KB CEL bounds on users/{uid} fcmTokens, joinedTripIds, and notificationPrefs in firestore.rules and FirestoreRuleSimulator', () => {
      const rulesText = readFileSync(resolve(ROOT_DIR, 'firestore.rules'), 'utf8');
      expect(rulesText).toContain('function isValidFcmEntry(entry)');
      expect(rulesText).toContain('function isValidFcmSlot(tokens, idx)');
      expect(rulesText).toContain('hasBoundedStringList(request.resource.data.joinedTripIds, 0, 100, 1400)');
      expect(rulesText).toContain(
        'hasBoundedStringList(request.resource.data.notificationPrefs.mutedTripIds, 0, 100, 1200)',
      );
      expect(rulesText).toContain(
        "isOptionalBool(request.resource.data.notificationPrefs, 'addedInvolvingMe')",
      );

      const ruleSim = new FirestoreRuleSimulator();
      const baseDoc = makeValidUserDoc('u_bounds');

      // Valid baseline create succeeds
      expect(ruleSim.createDoc({ uid: 'u_bounds' }, 'users/u_bounds', baseDoc).allowed).toBe(true);

      // Rejects fcmTokens with oversized token (> 350 chars)
      expect(
        ruleSim.updateDoc({ uid: 'u_bounds' }, 'users/u_bounds', {
          fcmTokens: {
            dev_1: {
              token: 't'.repeat(351),
              platform: 'desktop',
              updatedAtIso: '2026-11-29T12:00:00.000Z',
            },
          },
        }).allowed,
      ).toBe(false);

      // Rejects fcmTokens with non-map string value
      expect(
        ruleSim.updateDoc({ uid: 'u_bounds' }, 'users/u_bounds', {
          fcmTokens: {
            dev_1: 'raw-string-token',
          },
        }).allowed,
      ).toBe(false);

      // Rejects joinedTripIds whose joined length exceeds 2000
      const oversizedTrips = Array.from({ length: 50 }, (_, i) => `trip_${i}_${'a'.repeat(35)}`);
      expect(oversizedTrips.join('').length).toBeGreaterThan(2000);
      expect(
        ruleSim.updateDoc({ uid: 'u_bounds' }, 'users/u_bounds', {
          joinedTripIds: oversizedTrips,
        }).allowed,
      ).toBe(false);

      // Rejects notificationPrefs.mutedTripIds whose joined length exceeds 1600
      const oversizedMuted = Array.from({ length: 50 }, (_, i) => `trip_${i}_${'b'.repeat(27)}`);
      expect(oversizedMuted.join('').length).toBeGreaterThan(1600);
      expect(
        ruleSim.updateDoc({ uid: 'u_bounds' }, 'users/u_bounds', {
          notificationPrefs: {
            addedInvolvingMe: true,
            editedInvolvingMe: true,
            settledWithMe: true,
            allTripActivity: false,
            hideLockScreenAmounts: false,
            mutedTripIds: oversizedMuted,
          },
        }).allowed,
      ).toBe(false);

      // Rejects non-boolean notificationPrefs.addedInvolvingMe
      expect(
        ruleSim.updateDoc({ uid: 'u_bounds' }, 'users/u_bounds', {
          notificationPrefs: {
            addedInvolvingMe: 'yes',
            editedInvolvingMe: true,
            settledWithMe: true,
            allTripActivity: false,
            hideLockScreenAmounts: false,
            mutedTripIds: [],
          },
        }).allowed,
      ).toBe(false);
    });

    it('revokes anonymous refresh tokens after handleTransferAnonymousSession in functions/src/index.ts', () => {
      const indexSource = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
      expect(indexSource).toMatch(
        /handleTransferAnonymousSession\([\s\S]*?\.revokeRefreshTokens\(res\.previousAnonymousUid\)/,
      );
    });
  });

  describe('Invite-Only Trust Chain & Platform Admin Trip Creation Gate (tripCreationGate)', () => {
    let gateStore: InMemoryBackendStore;

    beforeEach(() => {
      gateStore = new InMemoryBackendStore();
      gateStore.seedPlatformAdminUids(['u_platform_owner']);
      gateStore.seedTrip({
        id: 'trip_existing',
        name: 'Lyžovačka Jasná',
        baseCurrency: 'EUR',
        adminUids: ['u_platform_owner'],
        allowedUids: ['u_platform_owner', 'u_martin_1', 'u_martin_2'],
        isSettled: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      });
      gateStore.seedUserSummary('u_platform_owner', {
        displayName: 'Správca',
        savedPayments: {
          iban: ALLOWLISTED_IBAN,
          holderName: 'Spravca Ucet',
        },
        joinedTripIds: ['trip_existing'],
      });
      gateStore.seedUserSummary('u_martin_1', {
        displayName: 'Martin',
        savedPayments: {
          iban: ALLOWLISTED_IBAN,
          holderName: 'Martin Prvy',
        },
        joinedTripIds: ['trip_existing'],
      });
      gateStore.seedUserSummary('u_martin_2', {
        displayName: 'Martin',
        joinedTripIds: ['trip_existing'],
      });
      gateStore.seedUserSummary('u_stranger', {
        displayName: 'Cudzinec',
        joinedTripIds: [],
      });
    });

    it('merges and deduplicates _secrets/platformAdmin and envAdminUidsRaw safely', () => {
      expect(
        resolvePlatformAdminUids(['u_platform_owner', 'u_second'], 'u_second, u_env_admin '),
      ).toEqual(['u_second', 'u_env_admin', 'u_platform_owner']);
    });

    it('creates trip immediately for Platform Admin with hashed invite secret and owner payment profile', async () => {
      const out = await handleSubmitTripCreation(gateStore, {
        uid: 'u_platform_owner',
        callerAuth: {
          uid: 'u_platform_owner',
          hasPasswordProvider: false,
          emailVerified: false,
        },
        name: 'Silvester Tatry',
        baseCurrency: 'CHF',
        creatorNickname: 'Adam',
        initialMemberNames: ['Barbora', 'Cyril', 'adam'],
      });

      expect(out.status).toBe('created');
      if (out.status !== 'created') return;
      expect(out.trip.name).toBe('Silvester Tatry');
      expect(out.trip.baseCurrency).toBe('CHF');
      expect(out.inviteSecret.length).toBeGreaterThanOrEqual(16);

      const storedSecret = gateStore.peekInviteSecret(out.trip.id);
      expect(storedSecret?.inviteSecretHash).toBe(hashInviteSecret(out.inviteSecret));
      const ownerPayment = gateStore.peekPaymentProfile(out.trip.id, out.myMemberId);
      expect(ownerPayment?.iban).toBe(ALLOWLISTED_IBAN);
      expect(ownerPayment?.configuredByOwner).toBe(true);
    });

    it('rejects non-admin anonymous, unverified-email, and zero-trip stranger submissions', async () => {
      // 1. Anonymous member of existing trip -> EMAIL_LINK_REQUIRED
      await expect(
        handleSubmitTripCreation(gateStore, {
          uid: 'u_martin_1',
          callerAuth: { uid: 'u_martin_1', hasPasswordProvider: false, emailVerified: false },
          name: 'Chata Orava',
          baseCurrency: 'EUR',
          creatorNickname: 'Martin',
        }),
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringContaining('EMAIL_LINK_REQUIRED'),
      });

      // 2. Email-linked but unverified member -> EMAIL_NOT_VERIFIED
      await expect(
        handleSubmitTripCreation(gateStore, {
          uid: 'u_martin_1',
          callerAuth: { uid: 'u_martin_1', hasPasswordProvider: true, emailVerified: false },
          name: 'Chata Orava',
          baseCurrency: 'EUR',
          creatorNickname: 'Martin',
        }),
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringContaining('EMAIL_NOT_VERIFIED'),
      });

      // 3. Verified email but NOT a member of any real trip -> INVITE_MEMBERSHIP_REQUIRED
      await expect(
        handleSubmitTripCreation(gateStore, {
          uid: 'u_stranger',
          callerAuth: { uid: 'u_stranger', hasPasswordProvider: true, emailVerified: true },
          name: 'Spam Výlet',
          baseCurrency: 'EUR',
          creatorNickname: 'Cudzinec',
        }),
      ).rejects.toMatchObject({
        code: 'permission-denied',
        message: expect.stringContaining('INVITE_MEMBERSHIP_REQUIRED'),
      });
    });

    it('enqueues pending requests without storing email in Firestore, enforces <= 2 cap, enriches Auth email only for Platform Admin, and provisions trip on approval without adding Platform Admin to allowedUids', async () => {
      const first = await handleSubmitTripCreation(gateStore, {
        uid: 'u_martin_1',
        callerAuth: { uid: 'u_martin_1', hasPasswordProvider: true, emailVerified: true },
        name: 'Víkend Bojnice',
        baseCurrency: 'EUR',
        creatorNickname: 'Martin',
        initialMemberNames: ['Eva', 'Filip'],
      });
      expect(first.status).toBe('pending');
      if (first.status !== 'pending') return;

      // Verify zero email fields stored in Firestore tripRequests document
      const rawStored = gateStore.peekTripRequest(first.request.id) as unknown as Record<
        string,
        unknown
      >;
      expect('email' in rawStored).toBe(false);
      expect('requesterEmail' in rawStored).toBe(false);
      expect(scanTextForPiiOrSecrets(JSON.stringify(rawStored), 'tripRequests')).toEqual([]);

      // Second Martin submits a request too
      const secondMartin = await handleSubmitTripCreation(gateStore, {
        uid: 'u_martin_2',
        callerAuth: { uid: 'u_martin_2', hasPasswordProvider: true, emailVerified: true },
        name: 'splav Hrona',
        baseCurrency: 'EUR',
        creatorNickname: 'Martin',
      });
      expect(secondMartin.status).toBe('pending');

      // u_martin_1 can submit a 2nd open pending request, but a 3rd is capped!
      const secondForMartin1 = await handleSubmitTripCreation(gateStore, {
        uid: 'u_martin_1',
        callerAuth: { uid: 'u_martin_1', hasPasswordProvider: true, emailVerified: true },
        name: 'Praha Výlet',
        baseCurrency: 'CZK',
        creatorNickname: 'Martin',
      });
      expect(secondForMartin1.status).toBe('pending');

      await expect(
        handleSubmitTripCreation(gateStore, {
          uid: 'u_martin_1',
          callerAuth: { uid: 'u_martin_1', hasPasswordProvider: true, emailVerified: true },
          name: 'Tretí Výlet Spam',
          baseCurrency: 'EUR',
          creatorNickname: 'Martin',
        }),
      ).rejects.toMatchObject({
        code: 'resource-exhausted',
        message: expect.stringContaining('TOO_MANY_PENDING_TRIP_REQUESTS'),
      });

      // Non-admin calling adminList receives isPlatformAdmin: false and triggers ZERO Auth lookups
      let authLookupCalls = 0;
      const nonAdminList = await handleListAdminTripRequests(
        gateStore,
        { uid: 'u_martin_1' },
        async () => {
          authLookupCalls += 1;
          return { email: 'martin1@example.com', emailVerified: true };
        },
      );
      expect(nonAdminList).toEqual({ isPlatformAdmin: false, requests: [] });
      expect(authLookupCalls).toBe(0);

      // Platform Admin calling adminList receives live Auth emails distinguishing the two Martins
      const authDirectory: Record<string, string> = {
        u_martin_1: 'martin.prvy@example.com',
        u_martin_2: 'martin.druhy@example.com',
      };
      const adminList = await handleListAdminTripRequests(
        gateStore,
        { uid: 'u_platform_owner' },
        async (targetUid) => ({
          email: authDirectory[targetUid] ?? null,
          emailVerified: true,
        }),
      );
      expect(adminList.isPlatformAdmin).toBe(true);
      expect(adminList.requests).toHaveLength(3);
      expect(adminList.requests.map((r) => r.requesterEmail)).toContain('martin.prvy@example.com');
      expect(adminList.requests.map((r) => r.requesterEmail)).toContain('martin.druhy@example.com');

      // Non-admin cannot approve their own request
      await expect(
        handleReviewTripRequest(gateStore, {
          uid: 'u_martin_1',
          requestId: first.request.id,
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Platform Admin approves first request -> trip created for u_martin_1 ONLY (Zero-Leak preserved!)
      const approved = await handleReviewTripRequest(gateStore, {
        uid: 'u_platform_owner',
        requestId: first.request.id,
        decision: 'approve',
      });
      expect(approved.request.status).toBe('approved');
      expect(approved.trip).toBeDefined();
      expect(approved.trip?.allowedUids).toEqual(['u_martin_1']);
      expect(approved.trip?.adminUids).toEqual(['u_martin_1']);
      expect(approved.trip?.allowedUids).not.toContain('u_platform_owner');
      expect(gateStore.peekUserJoinedTrips('u_martin_1')).toContain(approved.trip!.id);
      expect(gateStore.peekPaymentProfile(approved.trip!.id, approved.myMemberId!)?.iban).toBe(
        ALLOWLISTED_IBAN,
      );

      // Approved request cannot be cancelled, while second pending request can be cancelled by requester
      await expect(
        handleCancelTripRequest(gateStore, {
          uid: 'u_martin_1',
          requestId: first.request.id,
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      if (secondForMartin1.status === 'pending') {
        const cancelled = await handleCancelTripRequest(gateStore, {
          uid: 'u_martin_1',
          requestId: secondForMartin1.request.id,
        });
        expect(cancelled.deleted).toBe(true);
      }

      // Dispatches localized Web Push notifications for request_submitted and request_approved
      const pushAdapter = new InMemoryPushAdapter();
      pushAdapter.seedUserProfile('u_platform_owner', {
        locale: 'sk',
        fcmTokens: {
          dev_admin: {
            token: 'token_admin_1',
            platform: 'desktop',
            updatedAtIso: '2026-12-01T12:00:00.000Z',
          },
        },
      });
      pushAdapter.seedUserProfile('u_martin_1', {
        locale: 'en',
        fcmTokens: {
          dev_req: {
            token: 'token_martin_1',
            platform: 'android',
            updatedAtIso: '2026-12-01T12:00:00.000Z',
          },
        },
      });

      const subPush = await dispatchTripApprovalPush(pushAdapter, {
        kind: 'request_submitted',
        recipientUids: ['u_platform_owner'],
        tripName: 'Víkend Bojnice',
        requesterDisplayName: 'Martin',
        requestId: first.request.id,
      });
      expect(subPush.notificationsSent).toBe(1);
      expect(pushAdapter.sentMessages[0]?.notification?.body).toContain('Martin');

      const appPush = await dispatchTripApprovalPush(pushAdapter, {
        kind: 'request_approved',
        recipientUids: ['u_martin_1'],
        tripName: 'Víkend Bojnice',
        approvedTripId: approved.trip!.id,
        requestId: first.request.id,
      });
      expect(appPush.notificationsSent).toBe(1);
      expect(pushAdapter.sentMessages[1]?.data?.['deepLink']).toBe(`#/t/${approved.trip!.id}`);
    });
  });

  describe('Sprint #2 Deep Security & Billing-DoS Hardening (P1-1..P3-5)', () => {
    it('P1-1: handleAddTripMember allows joined members to add placeholders, strips bidi, and enforces <= 50 total members', async () => {
      const s = new InMemoryBackendStore();
      s.seedTrip({
        id: 'trip_cap',
        name: 'Alps',
        baseCurrency: 'EUR',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        isSettled: false,
        adminUids: ['u_owner'],
        allowedUids: ['u_owner', 'u_member'],
      });
      for (let i = 0; i < MAX_TOTAL_TRIP_MEMBERS - 1; i++) {
        s.seedMember('trip_cap', {
          id: `m_${i}`,
          nickname: `Member ${i}`,
          claimedByUids: i === 0 ? ['u_owner'] : i === 1 ? ['u_member'] : [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: i >= 45, // archived members still count toward total 50-doc cap
          createdAtIso: '2026-12-01T10:00:00.000Z',
        });
      }

      // Non-member is denied before reading subcollections
      await expect(
        handleAddTripMember(s, { uid: 'u_stranger', tripId: 'trip_cap', nickname: 'Eve' }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // 50th member succeeds via non-admin joined member (Option A) and strips bidi control chars
      const added = await handleAddTripMember(s, {
        uid: 'u_member',
        tripId: 'trip_cap',
        nickname: 'Lucia\u202E',
      });
      expect(added.member.nickname).toBe('Lucia');
      expect(added.member.claimedByUids).toEqual([]);
      expect(added.member.isLocked).toBe(false);

      // 51st member is blocked with resource-exhausted
      await expect(
        handleAddTripMember(s, { uid: 'u_owner', tripId: 'trip_cap', nickname: 'Overflow' }),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });
    });

    it('add-batch: atomically adds multiple members with +1ms ordering, matches live active members deterministically, logs members_added only for claimed callers, and enforces caps & rate limits', async () => {
      // Policy & split-cap parity checks
      expect(ACTION_ACCESS_POLICY['rpc:manageTripMembers.add-batch']).toMatchObject({
        callableName: 'manageTripMembers',
        actionKey: 'add-batch',
        callerAuth: 'signed_in',
        appCheckMode: 'standard',
        rateLimitPerMin: 15,
      });
      expect(getMaxExpenseParticipants('equal', true)).toBe(30);
      expect(getMaxExpenseParticipants('equal', false)).toBe(30);
      expect(getMaxExpenseParticipants('exact', true)).toBe(30);
      expect(getMaxExpenseParticipants('exact', false)).toBe(20);
      expect(getMaxExpenseParticipants('shares', true)).toBe(20);
      expect(getMaxExpenseParticipants('percentage', true)).toBe(20);
      expect(
        formatMembersAddedSummary(
          Array.from({ length: 40 }, (_, i) => `LongMemberName_${i}`),
          300,
        ).length,
      ).toBeLessThanOrEqual(300);

      // Deterministic tie-breaker: exact case-insensitive > diacritic-folded; claimed > protected > earliest > id
      const picked = selectBestMatchingActiveMember('Tomas', [
        {
          id: 'm_unclaimed',
          nickname: 'Tomáš',
          claimedByUids: [],
          protectionMode: 'open',
          createdAtIso: '2026-12-01T08:00:00.000Z',
        },
        {
          id: 'm_claimed',
          nickname: 'Tomáš',
          claimedByUids: ['u_tomas'],
          protectionMode: 'account',
          createdAtIso: '2026-12-01T09:00:00.000Z',
        },
      ]);
      expect(picked?.id).toBe('m_claimed');

      const s = new InMemoryBackendStore();
      s.seedTrip({
        id: 'trip_batch',
        name: 'Silvester',
        baseCurrency: 'EUR',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        isSettled: false,
        adminUids: ['u_owner'],
        allowedUids: ['u_owner', 'u_guest', 'u_unclaimed'],
      });
      s.seedMember('trip_batch', {
        id: 'm_owner',
        nickname: 'Andrej',
        claimedByUids: ['u_owner'],
        protectionMode: 'account',
        accountOwnerUid: 'u_owner',
        isLocked: true,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      });
      s.seedMember('trip_batch', {
        id: 'm_katka',
        nickname: 'Katka',
        claimedByUids: ['u_katka'],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-12-01T10:01:00.000Z',
      });
      s.seedMember('trip_batch', {
        id: 'm_archived_palo',
        nickname: 'Palo',
        claimedByUids: [],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: true,
        createdAtIso: '2026-12-01T10:02:00.000Z',
      });

      // Pre-transaction payload guards (zero Firestore reads)
      expect(() =>
        validateAddTripMembersBatchPayload({ tripId: 'trip_batch', nicknames: [] }),
      ).toThrow(/1 to 50/);
      expect(() =>
        validateAddTripMembersBatchPayload({
          tripId: 'trip_batch',
          nicknames: ['x'.repeat(201)],
        }),
      ).toThrow(/200 raw characters/);
      await expect(
        handleAddTripMembersBatch(s, {
          uid: 'u_owner',
          tripId: 'trip_batch',
          nicknames: ['\u0301'],
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // Stranger rejected before member reads
      await expect(
        handleAddTripMembersBatch(s, {
          uid: 'u_stranger',
          tripId: 'trip_batch',
          nicknames: ['Mišo'],
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Mixed batch: matches live Katka (concurrent join), ignores archived Palo so creates new Palo + Mišo, dedupes in-batch
      const res = await handleAddTripMembersBatch(
        s,
        {
          uid: 'u_owner',
          tripId: 'trip_batch',
          nicknames: ['katka', 'Palo\u202E', 'Mišo', 'miso'],
        },
        { now: () => Date.parse('2026-12-30T12:00:00.000Z') },
      );
      expect(res.existingMatchedMembers.map((m) => m.id)).toEqual(['m_katka']);
      expect(res.addedMembers.map((m) => m.nickname)).toEqual(['Palo', 'Mišo']);
      expect(res.addedMembers[0]?.createdAtIso).toBe('2026-12-30T12:00:00.000Z');
      expect(res.addedMembers[1]?.createdAtIso).toBe('2026-12-30T12:00:00.001Z');
      expect(res.updatedAtIso).toBe('2026-12-30T12:00:00.001Z');

      const activities = s.peekActivities('trip_batch');
      expect(activities).toHaveLength(1);
      expect(activities[0]?.action).toBe('members_added');
      expect(activities[0]?.actorMemberId).toBe('m_owner');
      expect(activities[0]?.summaryText).toBe('Palo, Mišo');

      // Unclaimed caller adds Zuzka without leaking raw Auth UID into activity log
      const resUnclaimed = await handleAddTripMembersBatch(
        s,
        {
          uid: 'u_unclaimed',
          tripId: 'trip_batch',
          nicknames: ['Zuzka'],
        },
        { now: () => Date.parse('2026-12-30T12:05:00.000Z') },
      );
      expect(resUnclaimed.addedMembers.map((m) => m.nickname)).toEqual(['Zuzka']);
      expect(s.peekActivities('trip_batch')).toHaveLength(1);

      // Fill up to 50 active members (currently 5 active: Andrej, Katka, Palo, Mišo, Zuzka)
      for (let i = 0; i < 45; i++) {
        s.seedMember('trip_batch', {
          id: `m_fill_${i}`,
          nickname: `Guest ${i}`,
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-12-01T11:00:00.000Z',
        });
      }

      // Matching existing at 50/50 succeeds without bumping updatedAtIso
      const prevUpdatedAt = s.peekTrip('trip_batch')!.updatedAtIso;
      const matchAtCap = await handleAddTripMembersBatch(s, {
        uid: 'u_owner',
        tripId: 'trip_batch',
        nicknames: ['Katka'],
      });
      expect(matchAtCap.addedMembers).toEqual([]);
      expect(matchAtCap.existingMatchedMembers.map((m) => m.id)).toEqual(['m_katka']);
      expect(s.peekTrip('trip_batch')!.updatedAtIso).toBe(prevUpdatedAt);

      // Exceeding 50 active members rejects atomically with MAX_TRIP_MEMBERS_REACHED and zero echoed nickname
      await expect(
        handleAddTripMembersBatch(s, {
          uid: 'u_owner',
          tripId: 'trip_batch',
          nicknames: ['Ibanez'],
        }),
      ).rejects.toSatisfy((err: unknown) => {
        const rpcErr = err as { code?: string; message?: string };
        return (
          rpcErr.code === 'resource-exhausted' &&
          Boolean(rpcErr.message?.includes('MAX_TRIP_MEMBERS_REACHED')) &&
          Boolean(rpcErr.message?.includes('50 active members')) &&
          !rpcErr.message?.includes('Ibanez')
        );
      });
    });

    it('scrubs accidental PII from members_added activity summaries, clamps trip.updatedAtIso monotonically, and rate-limits legacy manageTripMembers.add', async () => {
      expect(ACTION_ACCESS_POLICY['rpc:manageTripMembers.add'].rateLimitPerMin).toBe(15);
      expect(
        formatMembersAddedSummary([
          'user@example.com',
          'SK8911000000002612345678',
          '+41791234567',
          'Katka',
        ]),
      ).toBe('[REDACTED], [REDACTED], [REDACTED], Katka');

      const s = new InMemoryBackendStore();
      await s.runTransaction(async (tx) => {
        tx.setTrip({
          id: 'trip_mono',
          name: 'Monotonic Trip',
          baseCurrency: 'EUR',
          inviteSecretHash: 'h',
          allowedUids: ['u_owner'],
          adminUids: ['u_owner'],
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
          updatedAtIso: '2026-12-01T12:00:00.500Z',
        });
        tx.setMember('trip_mono', {
          id: 'm_owner',
          nickname: 'Andrej',
          claimedByUids: ['u_owner'],
          protectionMode: 'account',
          accountOwnerUid: 'u_owner',
          isLocked: true,
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        });
      });

      // Clock skewed earlier than existing trip.updatedAtIso must still advance monotonically
      const res = await handleAddTripMembersBatch(
        s,
        {
          uid: 'u_owner',
          tripId: 'trip_mono',
          nicknames: ['test@example.com', 'Lukas'],
        },
        { nowMs: Date.parse('2026-12-01T12:00:00.000Z') },
      );

      expect(res.addedMembers).toHaveLength(2);
      expect(Date.parse(res.updatedAtIso)).toBeGreaterThan(Date.parse('2026-12-01T12:00:00.500Z'));
      const act = s.peekActivities('trip_mono').find((a) => a.action === 'members_added');
      expect(act?.summaryText).toBe('[REDACTED], Lukas');
      expect(act?.summaryText).not.toContain('test@example.com');
    });

    it('P1-2: handleBillingBudgetAlert writes _secrets/killSwitch at >= 100% and FirestoreRuleSimulator blocks client reads/writes while active', async () => {
      const s = new InMemoryBackendStore();
      const below = await handleBillingBudgetAlert(s, {
        budgetDisplayName: 'RM kill-switch budget',
        costAmount: 0.9,
        budgetAmount: 1.0,
        currencyCode: 'CHF',
      });
      expect(below.killSwitchTriggered).toBe(false);
      expect(s.peekKillSwitch()).toBeNull();

      const triggered = await handleBillingBudgetAlert(s, {
        budgetDisplayName: 'RM kill-switch budget',
        costAmount: 1.0,
        budgetAmount: 1.0,
        currencyCode: 'CHF',
      });
      expect(triggered.killSwitchTriggered).toBe(true);
      expect(s.peekKillSwitch()?.enabled).toBe(true);

      // Simulator enforces _secrets/killSwitch across trips, users, and subcollections
      const killSim = new FirestoreRuleSimulator();
      killSim.seedAdminDoc('trips/trip_1', makeValidTripDoc());
      killSim.seedAdminDoc('users/u_admin', makeValidUserDoc('u_admin'));
      killSim.seedAdminDoc('_secrets/killSwitch', { enabled: true });
      expect(killSim.readDoc({ uid: 'u_admin' }, 'trips/trip_1').allowed).toBe(false);
      expect(killSim.readDoc({ uid: 'u_admin' }, 'users/u_admin').allowed).toBe(false);
      expect(
        killSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          ...makeValidTripDoc(),
          name: 'Blocked',
        }).allowed,
      ).toBe(false);
    });

    it('P1-3: enforces weak-PIN denylist, cumulative 10-failure permanent stranger hard-lockout, and new-device claim audit log', async () => {
      expect(isWeakFourDigitPin('1234')).toBe(true);
      expect(isWeakFourDigitPin('0000')).toBe(true);
      expect(isWeakFourDigitPin('2026')).toBe(true);
      expect(isWeakFourDigitPin('4829')).toBe(false);

      const s = new InMemoryBackendStore();
      s.seedTrip({
        id: 'trip_pin',
        name: 'Pin Trip',
        baseCurrency: 'EUR',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        isSettled: false,
        adminUids: ['u_owner'],
        allowedUids: ['u_owner'],
      });
      s.seedMember('trip_pin', {
        id: 'm_owner',
        nickname: 'Owner',
        claimedByUids: ['u_owner'],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      });
      const { inviteSecret } = await handleCreateTripInvite(s, {
        uid: 'u_owner',
        tripId: 'trip_pin',
      });

      // Weak PIN rejected on set
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_owner',
          tripId: 'trip_pin',
          memberId: 'm_owner',
          mode: 'set',
          pin: '1234',
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // Strong PIN accepted
      let currentTime = Date.parse('2026-12-01T12:00:00.000Z');
      const now = () => currentTime;
      await handleVerifyOrSetPin(
        s,
        { uid: 'u_owner', tripId: 'trip_pin', memberId: 'm_owner', mode: 'set', pin: '4829' },
        { now },
      );

      // 10 cumulative wrong stranger attempts across two 15-min cooldown windows permanently hard-lock
      for (let i = 0; i < 5; i++) {
        await expect(
          handleJoinTrip(
            s,
            { uid: 'u_bad', tripId: 'trip_pin', inviteSecret, memberId: 'm_owner', pin: '3715' },
            { now },
          ),
        ).rejects.toMatchObject({
          code: i === 4 ? 'resource-exhausted' : 'permission-denied',
        });
      }
      currentTime += PIN_LOCKOUT_DURATION_MS + 1000;
      for (let i = 0; i < 5; i++) {
        await expect(
          handleJoinTrip(
            s,
            { uid: 'u_bad', tripId: 'trip_pin', inviteSecret, memberId: 'm_owner', pin: '3716' },
            { now },
          ),
        ).rejects.toMatchObject({
          code: i === 4 ? 'resource-exhausted' : 'permission-denied',
        });
      }
      expect(s.peekPinSecrets('trip_pin').pins['m_owner']?.cumulativeStrangerFailures).toBe(
        MAX_PIN_CUMULATIVE_STRANGER_FAILURES,
      );
      expect(s.peekPinSecrets('trip_pin').pins['m_owner']?.hardLockedStranger).toBe(true);

      // Even 24 hours later with the CORRECT PIN, stranger claim stays permanently blocked until owner resets!
      currentTime += 24 * 60 * 60 * 1000;
      await expect(
        handleJoinTrip(
          s,
          { uid: 'u_second_dev', tripId: 'trip_pin', inviteSecret, memberId: 'm_owner', pin: '4829' },
          { now },
        ),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      // Owner resetting PIN clears hard-lock, and subsequent valid new-device join logs an audit activity entry
      await handleVerifyOrSetPin(
        s,
        {
          uid: 'u_owner',
          tripId: 'trip_pin',
          memberId: 'm_owner',
          mode: 'set',
          currentPin: '4829',
          pin: '7391',
        },
        { now },
      );
      expect(s.peekPinSecrets('trip_pin').pins['m_owner']?.hardLockedStranger).toBe(false);
      await handleJoinTrip(
        s,
        { uid: 'u_second_dev', tripId: 'trip_pin', inviteSecret, memberId: 'm_owner', pin: '7391' },
        { now },
      );
      expect(
        s.peekActivities('trip_pin').some((a) => a.summaryText.includes('new device linked via PIN')),
      ).toBe(true);
    });

    it('P2-2 & P2-3 & P3-5: enforces InMemoryRateLimiter, Trip Admin releaseMemberClaim eviction, and creator adminUids[0] protection', async () => {
      const limiter = new InMemoryRateLimiter(100);
      expect(limiter.check('u_1', 2, 60_000, 1000)).toBe(true);
      expect(limiter.check('u_1', 2, 60_000, 2000)).toBe(true);
      expect(limiter.check('u_1', 2, 60_000, 3000)).toBe(false);
      expect(limiter.check('u_1', 2, 60_000, 62_000)).toBe(true);

      const s = new InMemoryBackendStore();
      s.seedTrip({
        id: 'trip_evict',
        name: 'Evict Trip',
        baseCurrency: 'EUR',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        isSettled: false,
        adminUids: ['u_creator', 'u_coadmin', 'u_squatter'],
        allowedUids: ['u_creator', 'u_coadmin', 'u_squatter'],
      });
      s.seedMember('trip_evict', {
        id: 'm_creator',
        nickname: 'Creator',
        claimedByUids: ['u_creator'],
        protectionMode: 'account',
        accountOwnerUid: 'u_creator',
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      });
      s.seedMember('trip_evict', {
        id: 'm_victim',
        nickname: 'Victim',
        claimedByUids: ['u_squatter'],
        protectionMode: 'pin',
        accountOwnerUid: null,
        isLocked: true,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      });
      s.seedPaymentProfile('trip_evict', {
        memberId: 'm_victim',
        configuredByOwner: true,
        iban: ALLOWLISTED_IBAN,
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      });

      // Co-admin CANNOT evict original creator adminUids[0]
      await expect(
        handleReleaseMemberClaim(s, {
          uid: 'u_coadmin',
          tripId: 'trip_evict',
          memberId: 'm_creator',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Non-admin cannot release claim
      s.seedTrip({
        ...s.peekTrip('trip_evict')!,
        adminUids: ['u_creator', 'u_coadmin'],
      });
      await expect(
        handleReleaseMemberClaim(s, {
          uid: 'u_squatter',
          tripId: 'trip_evict',
          memberId: 'm_victim',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Admin evicting squatter clears claimedByUids, isLocked, PIN secret, paymentProfile, and strips admin role
      s.seedTrip({
        ...s.peekTrip('trip_evict')!,
        adminUids: ['u_creator', 'u_coadmin', 'u_squatter'],
      });
      const res = await handleReleaseMemberClaim(s, {
        uid: 'u_creator',
        tripId: 'trip_evict',
        memberId: 'm_victim',
      });
      expect(res.member.claimedByUids).toEqual([]);
      expect(res.clearedPaymentProfile).toBe(true);
      expect(res.evictedUids).toEqual(['u_squatter']);
      expect(s.peekMember('trip_evict', 'm_victim')?.claimedByUids).toEqual([]);
      expect(s.peekMember('trip_evict', 'm_victim')?.isLocked).toBe(false);
      expect(s.peekPaymentProfile('trip_evict', 'm_victim')).toBeNull();
      expect(s.peekTrip('trip_evict')?.adminUids).not.toContain('u_squatter');
      expect(s.peekTrip('trip_evict')?.allowedUids).not.toContain('u_squatter');

      // Simulator blocks co-admin from BOTH demoting AND two-write reordering original creator adminUids[0] (P2-1 / P3-5)
      const creatorSim = new FirestoreRuleSimulator();
      creatorSim.seedAdminDoc(
        'trips/trip_1',
        makeValidTripDoc({
          adminUids: ['u_admin', 'u_coadmin'],
          allowedUids: ['u_admin', 'u_coadmin', 'u_bob'],
        }),
      );
      expect(
        creatorSim.updateDoc({ uid: 'u_coadmin' }, 'trips/trip_1', {
          ...makeValidTripDoc({
            adminUids: ['u_coadmin'],
            allowedUids: ['u_admin', 'u_coadmin', 'u_bob'],
          }),
        }).allowed,
      ).toBe(false);
      // Two-write reorder attack ([u_admin, u_coadmin] -> [u_coadmin, u_admin]) MUST be denied!
      expect(
        creatorSim.updateDoc({ uid: 'u_coadmin' }, 'trips/trip_1', {
          ...makeValidTripDoc({
            adminUids: ['u_coadmin', 'u_admin'],
            allowedUids: ['u_admin', 'u_coadmin', 'u_bob'],
          }),
        }).allowed,
      ).toBe(false);
      // Direct client adminUids mutation is strictly denied even for original creator (must use manageTripMembers set-admin RPC)
      expect(
        creatorSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_1', {
          ...makeValidTripDoc({
            adminUids: ['u_coadmin'],
            allowedUids: ['u_admin', 'u_coadmin', 'u_bob'],
          }),
        }).allowed,
      ).toBe(false);
    });

    it('P2-4, P2-5 & P3-1: narrows connect-src CSP (zero *.googleapis.com), blocks unclaimed activity attribution, and enforces rolling 24h <= 3 trip-request cap', async () => {
      const prodCsp = buildProductionCsp({
        VITE_FIREBASE_PROJECT_ID: 'demo-proj',
        VITE_FIREBASE_REGION: 'europe-west6',
        VITE_RECAPTCHA_SITE_KEY: 'site_key_public_example',
      });
      expect(prodCsp).not.toContain('*.googleapis.com');
      expect(prodCsp).toContain('https://firestore.googleapis.com');
      expect(prodCsp).toContain('https://identitytoolkit.googleapis.com');
      expect(prodCsp).toContain('https://securetoken.googleapis.com');
      expect(prodCsp).toContain('https://firebaseappcheck.googleapis.com');

      // P2-5: activity create with unclaimed actorMemberId is denied
      const actSim = new FirestoreRuleSimulator();
      actSim.seedAdminDoc('trips/trip_1', makeValidTripDoc());
      actSim.seedAdminDoc(
        'trips/trip_1/members/m_unclaimed',
        makeValidMemberDoc('m_unclaimed', 'Guest', { claimedByUids: [] }),
      );
      expect(
        actSim.createDoc({ uid: 'u_bob' }, 'trips/trip_1/activity/log_spoof', {
          id: 'log_spoof',
          tripId: 'trip_1',
          actorUid: 'u_bob',
          actorMemberId: 'm_unclaimed',
          action: 'expense_created',
          targetExpenseId: 'exp_1',
          summaryText: 'Spoofed',
          createdAtIso: '2026-12-01T10:00:00.000Z',
        }).allowed,
      ).toBe(false);

      // P3-1: Submit -> cancel loop is capped at 3 requests per rolling 24h window via soft-cancel
      const gateStore = new InMemoryBackendStore();
      gateStore.seedTrip({
        id: 'trip_existing',
        name: 'Existing',
        baseCurrency: 'EUR',
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
        isSettled: false,
        adminUids: ['u_host'],
        allowedUids: ['u_host', 'u_spammer'],
      });
      gateStore.seedUserSummary('u_spammer', {
        displayName: 'Sam',
        joinedTripIds: ['trip_existing'],
      });
      const callerAuth = {
        uid: 'u_spammer',
        hasPasswordProvider: true,
        emailVerified: true,
      };
      const fixedNow = () => Date.parse('2026-12-01T15:00:00.000Z');
      for (let i = 1; i <= 3; i++) {
        const sub = await handleSubmitTripCreation(
          gateStore,
          {
            uid: 'u_spammer',
            callerAuth,
            name: `Loop Trip ${i}`,
            baseCurrency: 'EUR',
            creatorNickname: 'Sam',
            initialMemberNames: [],
          },
          { now: fixedNow },
        );
        expect(sub.status).toBe('pending');
        if (sub.status === 'pending') {
          await handleCancelTripRequest(
            gateStore,
            { uid: 'u_spammer', requestId: sub.request.id },
            { now: fixedNow },
          );
          expect(gateStore.peekTripRequest(sub.request.id)?.status).toBe('cancelled');
        }
      }
      // 4th submit within 24h is blocked even though 0 requests are pending!
      await expect(
        handleSubmitTripCreation(
          gateStore,
          {
            uid: 'u_spammer',
            callerAuth,
            name: 'Loop Trip 4',
            baseCurrency: 'EUR',
            creatorNickname: 'Sam',
            initialMemberNames: [],
          },
          { now: fixedNow },
        ),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });
    });

    it('Sprint #3 (P3-2 & P3-4 & P2-4): strips server-side bidi on join/create, separates active (50) vs archived/total (100) member caps, and tags mergeMembers expenses with SERVER_MERGE_ACTOR_UID', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_pa']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_pa',
        callerAuth: { uid: 'u_pa', hasPasswordProvider: true, emailVerified: true },
        name: 'Ski\u202E Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Admin\u202E',
        initialMemberNames: ['Eva\u202E'],
      });
      expect(created.status).toBe('created');
      if (created.status !== 'created') return;
      expect(created.trip.name).toBe('Ski Trip');
      expect(s.peekMember(created.trip.id, created.myMemberId)?.nickname).toBe('Admin');

      // Join with bidi control char in newNickname -> stripped server-side
      const joined = await handleJoinTrip(s, {
        uid: 'u_new',
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        newNickname: 'Martin\u202E',
      });
      expect(joined.member.nickname).toBe('Martin');

      // Seed archived members so total = 60, active = 49 -> adding 50th active SUCCEEDS, 51st active FAILS!
      for (let i = 0; i < 46; i++) {
        s.seedMember(created.trip.id, {
          id: `m_act_${i}`,
          nickname: `Act ${i}`,
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        });
      }
      for (let i = 0; i < 11; i++) {
        s.seedMember(created.trip.id, {
          id: `m_arch_${i}`,
          nickname: `Arch ${i}`,
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: true,
          createdAtIso: '2026-12-01T10:00:00.000Z',
        });
      }
      expect(MAX_ACTIVE_TRIP_MEMBERS).toBe(50);
      expect(MAX_TOTAL_TRIP_MEMBERS).toBe(100);
      const fiftieth = await handleAddTripMember(s, {
        uid: 'u_pa',
        tripId: created.trip.id,
        nickname: 'Fifty',
      });
      expect(fiftieth.member.nickname).toBe('Fifty');
      await expect(
        handleAddTripMember(s, { uid: 'u_pa', tripId: created.trip.id, nickname: 'FiftyOne' }),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });

      // Merge writes tag updatedByUid with SERVER_MERGE_ACTOR_UID so pushTrigger skips push storms
      s.seedExpense(created.trip.id, {
        ...makeValidExpenseDoc({
          id: 'exp_merge_tag',
          tripId: created.trip.id,
          payerMemberId: 'm_act_0',
          createdByMemberId: 'm_act_0',
          updatedByMemberId: 'm_act_0',
          splitInputs: { m_act_0: 1, [created.myMemberId]: 1 },
          splitsBaseMinorUnits: { m_act_0: 500, [created.myMemberId]: 500 },
          originalAmountMinor: 1000,
          baseAmountMinor: 1000,
        }),
      });
      await handleMergeMembers(s, {
        uid: 'u_pa',
        tripId: created.trip.id,
        sourceMemberId: 'm_act_0',
        targetMemberId: created.myMemberId,
      });
      expect(s.peekExpense(created.trip.id, 'exp_merge_tag')?.updatedByUid).toBe(
        SERVER_MERGE_ACTOR_UID,
      );
    });

    it('Sprint #4 (P2-2, P2-6, P3-1, P3-2): fails closed on mergeMembers >500 expenses or >100 subgroups, auto-rotates invite on release-claim eviction, and protects creator adminUids[0] across admin-reset, mergeMembers, and isArchived', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Sprint4 Hardening Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['CoAdmin', 'Squatter'],
      });
      expect(created.status).toBe('created');
      if (created.status !== 'created') return;
      const tripId = created.trip.id;
      const allMembers = await s.runTransaction((tx) => tx.listMembers(tripId));
      const coAdminMember = allMembers.find((m) => m.nickname === 'CoAdmin')!;
      const squatterMember = allMembers.find((m) => m.nickname === 'Squatter')!;

      // Join CoAdmin & Squatter and promote CoAdmin to co-admin
      await handleJoinTrip(s, {
        uid: 'u_coadmin',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: coAdminMember.id,
      });
      await handleJoinTrip(s, {
        uid: 'u_squatter',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: squatterMember.id,
      });
      s.seedTrip({
        ...s.peekTrip(tripId)!,
        adminUids: ['u_creator', 'u_coadmin'],
      });

      // Creator sets PIN
      await handleVerifyOrSetPin(s, {
        uid: 'u_creator',
        tripId,
        memberId: created.myMemberId,
        mode: 'set',
        pin: '4829',
      });

      // P3-2a: Co-admin CANNOT run admin-reset on original creator's PIN
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_coadmin',
          tripId,
          memberId: created.myMemberId,
          mode: 'admin-reset',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // P3-2b: Co-admin CANNOT merge/archive original creator as sourceMemberId
      await expect(
        handleMergeMembers(s, {
          uid: 'u_coadmin',
          tripId,
          sourceMemberId: created.myMemberId,
          targetMemberId: coAdminMember.id,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // P3-2c: FirestoreRuleSimulator blocks co-admin from setting isArchived: true on creator's member doc
      const sim = new FirestoreRuleSimulator();
      sim.seedAdminDoc(
        `trips/${tripId}`,
        makeValidTripDoc({
          id: tripId,
          adminUids: ['u_creator', 'u_coadmin'],
          allowedUids: ['u_creator', 'u_coadmin', 'u_squatter'],
        }),
      );
      sim.seedAdminDoc(`trips/${tripId}/members/${created.myMemberId}`, {
        id: created.myMemberId,
        nickname: 'Creator',
        claimedByUids: ['u_creator'],
        isLocked: true,
        isArchived: false,
        createdAtIso: '2026-12-04T08:00:00.000Z',
      });
      expect(
        sim.updateDoc({ uid: 'u_coadmin' }, `trips/${tripId}/members/${created.myMemberId}`, {
          id: created.myMemberId,
          nickname: 'Creator',
          claimedByUids: ['u_creator'],
          isLocked: true,
          isArchived: true,
          createdAtIso: '2026-12-04T08:00:00.000Z',
        }).allowed,
      ).toBe(false);

      // A8: Evicting squatter does NOT auto-rotate _secrets/invite (avoids breaking active group invites);
      // explicit handleRotateInviteSecret invalidates the old link when desired.
      const released = await handleReleaseMemberClaim(s, {
        uid: 'u_creator',
        tripId,
        memberId: squatterMember.id,
      });
      expect(released.evictedUids).toEqual(['u_squatter']);
      expect(released.rotatedInviteSecret).toBeUndefined();

      const rotated = await handleRotateInviteSecret(s, {
        uid: 'u_creator',
        tripId,
      });
      expect(rotated.inviteSecret).not.toBe(created.inviteSecret);

      await expect(
        handleJoinTrip(s, {
          uid: 'u_squatter',
          tripId,
          inviteSecret: created.inviteSecret,
          memberId: squatterMember.id,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // New rotated secret works for a legitimate invitee
      const legitJoin = await handleJoinTrip(s, {
        uid: 'u_legit',
        tripId,
        inviteSecret: rotated.inviteSecret,
        memberId: squatterMember.id,
      });
      expect(legitJoin.member.claimedByUids).toEqual(['u_legit']);

      // P2-2: handleMergeMembers fails closed on > 500 expenses
      const extraPlaceholder = await handleAddTripMember(s, {
        uid: 'u_creator',
        tripId,
        nickname: 'DupTarget',
      });
      for (let i = 0; i < 501; i += 1) {
        s.seedExpense(tripId, {
          ...makeValidExpenseDoc({
            id: `exp_ovf_${i}`,
            tripId,
            payerMemberId: created.myMemberId,
            createdByMemberId: created.myMemberId,
            updatedByMemberId: created.myMemberId,
            splitInputs: { [created.myMemberId]: 1 },
            splitsBaseMinorUnits: { [created.myMemberId]: 100 },
            originalAmountMinor: 100,
            baseAmountMinor: 100,
          }),
        });
      }
      await expect(
        handleMergeMembers(s, {
          uid: 'u_creator',
          tripId,
          sourceMemberId: extraPlaceholder.member.id,
          targetMemberId: created.myMemberId,
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      // P2-6: handleMergeMembers fails closed on > 100 subgroups (on a fresh trip with <= 500 expenses)
      const sSub = new InMemoryBackendStore();
      sSub.seedPlatformAdminUids(['u_creator']);
      const createdSub = await handleSubmitTripCreation(sSub, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Subgroup Overflow Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['Dup'],
      });
      if (createdSub.status !== 'created') return;
      const subMembers = await sSub.runTransaction((tx) => tx.listMembers(createdSub.trip.id));
      const dupMember = subMembers.find((m) => m.nickname === 'Dup')!;
      for (let i = 0; i < 101; i += 1) {
        sSub.seedSubgroup(createdSub.trip.id, {
          id: `sg_${i}`,
          name: `Group ${i}`,
          memberIds: [createdSub.myMemberId],
          updatedAtIso: '2026-12-04T08:00:00.000Z',
        });
      }
      await expect(
        handleMergeMembers(sSub, {
          uid: 'u_creator',
          tripId: createdSub.trip.id,
          sourceMemberId: dupMember.id,
          targetMemberId: createdSub.myMemberId,
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    });

    it('enforces appConfig/featureFlags Firestore rule boundaries and handleSetFeatureFlags authz, CAS, zero-PII, and 30-entry audit cap', async () => {
      const sim = new FirestoreRuleSimulator();
      sim.seedAdminDoc('appConfig/featureFlags', {
        revision: 1,
        updatedAtIso: '2026-12-20T10:00:00.000Z',
        allowUrlOverrides: true,
        flags: { guestMode: false },
      });

      // Authenticated get on appConfig/featureFlags allowed; unauthenticated, other docs, and all writes denied
      expect(
        sim.evaluate({ auth: { uid: 'u_any' }, op: 'read', path: 'appConfig/featureFlags' }).allowed,
      ).toBe(true);
      expect(
        sim.evaluate({ auth: null, op: 'read', path: 'appConfig/featureFlags' }).allowed,
      ).toBe(false);
      expect(
        sim.evaluate({ auth: { uid: 'u_any' }, op: 'read', path: 'appConfig/other' }).allowed,
      ).toBe(false);
      expect(
        sim.evaluate({
          auth: { uid: 'u_admin' },
          op: 'update',
          path: 'appConfig/featureFlags',
          requestData: { revision: 2, allowUrlOverrides: true, flags: { guestMode: true } },
        }).allowed,
      ).toBe(false);
      expect(
        sim.evaluate({
          auth: { uid: 'u_admin' },
          op: 'delete',
          path: 'appConfig/featureFlags',
        }).allowed,
      ).toBe(false);

      // Kill switch blocks even signed-in reads of appConfig/featureFlags
      sim.seedAdminDoc('_secrets/killSwitch', { active: true });
      expect(
        sim.evaluate({ auth: { uid: 'u_any' }, op: 'read', path: 'appConfig/featureFlags' }).allowed,
      ).toBe(false);

      // Backend handleSetFeatureFlags tests
      const store = new InMemoryBackendStore();
      store.seedPlatformAdminUids(['u_admin']);

      // Unverified or non-password caller denied BEFORE touching store
      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: false },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: { guestMode: true },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Non-admin verified caller denied
      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_member',
          callerAuth: { uid: 'u_member', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: { guestMode: true },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Malformed unknown flag key rejected
      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: { guestMode: true, extra: true } as unknown as { guestMode: boolean },
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // Empty flags object and non-boolean flag values rejected
      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: {},
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: { christmasSnow: 'on' as unknown as boolean },
        }),
      ).rejects.toMatchObject({ code: 'invalid-argument' });

      // First valid write succeeds (rev 0 -> 1) with zero actor/UID fields in public doc
      // AND strictly passes { bypassCache: true } to tx.getPlatformAdminUids (EXT-P3-4).
      // Omitted christmasSnow defaults to false on fresh doc.
      const observedBypassFlags: Array<boolean | undefined> = [];
      const origRunTx = store.runTransaction.bind(store);
      const spiedStore = {
        ...store,
        runTransaction: <T,>(
          fn: Parameters<typeof store.runTransaction<T>>[0],
        ): Promise<T> =>
          origRunTx((tx) => {
            const wrappedTx = {
              ...tx,
              getPlatformAdminUids: async (opts?: { bypassCache?: boolean }) => {
                observedBypassFlags.push(opts?.bypassCache);
                return tx.getPlatformAdminUids(opts);
              },
            };
            return fn(wrappedTx);
          }),
      };

      const res1 = await handleSetFeatureFlags(spiedStore, {
        uid: 'u_admin',
        callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
        expectedRevision: 0,
        allowUrlOverrides: false,
        flags: { guestMode: true },
      });
      expect(observedBypassFlags).toEqual([true]);
      expect(res1.config.revision).toBe(1);
      expect(res1.config.flags).toEqual({ guestMode: true, christmasSnow: false });
      expect(res1.config.allowUrlOverrides).toBe(false);
      const publicDoc = store.peekFeatureFlags();
      expect(publicDoc).not.toBeNull();
      expect(Object.keys(publicDoc!).sort()).toEqual([
        'allowUrlOverrides',
        'flags',
        'revision',
        'updatedAtIso',
      ]);

      // Subset write toggling ONLY christmasSnow preserves stored guestMode
      const res2 = await handleSetFeatureFlags(store, {
        uid: 'u_admin',
        callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
        expectedRevision: 1,
        allowUrlOverrides: false,
        flags: { christmasSnow: true },
      });
      expect(res2.config.revision).toBe(2);
      expect(res2.config.flags).toEqual({ guestMode: true, christmasSnow: true });

      // Stale cached PWA client sending ONLY guestMode preserves stored christmasSnow (zero clobber)
      const res3 = await handleSetFeatureFlags(store, {
        uid: 'u_admin',
        callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
        expectedRevision: 2,
        allowUrlOverrides: true,
        flags: { guestMode: false },
      });
      expect(res3.config.revision).toBe(3);
      expect(res3.config.flags).toEqual({ guestMode: false, christmasSnow: true });

      // Legacy Firestore doc omitting christmasSnow merges cleanly on both snow-only and guest-only subsets
      const legacyStore = new InMemoryBackendStore();
      legacyStore.seedPlatformAdminUids(['u_admin']);
      legacyStore.seedFeatureFlags({
        revision: 4,
        updatedAtIso: '2026-12-20T10:00:00.000Z',
        allowUrlOverrides: true,
        flags: { guestMode: false } as unknown as { guestMode: boolean; christmasSnow: boolean },
      });
      const legacyRes1 = await handleSetFeatureFlags(legacyStore, {
        uid: 'u_admin',
        callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
        expectedRevision: 4,
        allowUrlOverrides: true,
        flags: { christmasSnow: true },
      });
      expect(legacyRes1.config.revision).toBe(5);
      expect(legacyRes1.config.flags).toEqual({ guestMode: false, christmasSnow: true });

      // Stale expectedRevision throws CAS conflict
      await expect(
        handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: 0,
          allowUrlOverrides: true,
          flags: { guestMode: false, christmasSnow: false },
        }),
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'feature_flags_revision_conflict',
      });

      // Ring buffer caps _secrets/featureFlagsAudit at 30 entries
      for (let rev = 3; rev <= 34; rev += 1) {
        await handleSetFeatureFlags(store, {
          uid: 'u_admin',
          callerAuth: { uid: 'u_admin', hasPasswordProvider: true, emailVerified: true },
          expectedRevision: rev,
          allowUrlOverrides: rev % 2 === 0,
          flags: { guestMode: rev % 2 === 1, christmasSnow: rev % 3 === 0 },
        });
      }
      const audit = store.peekFeatureFlagsAudit();
      expect(audit?.entries).toHaveLength(FEATURE_FLAGS_AUDIT_MAX_ENTRIES);
      expect(audit?.entries[0]?.revision).toBe(6);
      expect(audit?.entries[FEATURE_FLAGS_AUDIT_MAX_ENTRIES - 1]?.revision).toBe(35);
      expect(audit?.entries[FEATURE_FLAGS_AUDIT_MAX_ENTRIES - 1]?.actorUid).toBe('u_admin');
      expect(audit?.entries[FEATURE_FLAGS_AUDIT_MAX_ENTRIES - 1]?.flags).toEqual({
        guestMode: false,
        christmasSnow: false,
      });
    });
  });

  describe('Slice 3 — 4-mode protection transitions, pinSetByUid anti-hijack, set-admin, sync-account-claim & multi-trip transfer', () => {
    it('enforces confirmEvictOtherDevices on open -> pin, protects account_pin from temp PIN guests, preserves IBAN on account_pin disable/admin-reset, and rejects admin-reset on account', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Tatra Weekend',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['Eva', 'Lukas'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const allMembers = await s.runTransaction((tx) => tx.listMembers(tripId));
      const eva = allMembers.find((m) => m.nickname === 'Eva')!;
      const lukas = allMembers.find((m) => m.nickname === 'Lukas')!;

      // Two open guest devices join Eva
      await handleJoinTrip(s, {
        uid: 'u_eva_1',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: eva.id,
      });
      await handleJoinTrip(s, {
        uid: 'u_eva_2',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: eva.id,
      });

      // Locking 'open' -> 'pin' without confirmEvictOtherDevices fails while another device shares the slot
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_eva_1',
          tripId,
          memberId: eva.id,
          mode: 'set',
          pin: '7391',
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      // Confirming eviction locks to 'pin', evicts u_eva_2, and records pinSetByUid = u_eva_1
      const locked = await handleVerifyOrSetPin(s, {
        uid: 'u_eva_1',
        tripId,
        memberId: eva.id,
        mode: 'set',
        pin: '7391',
        confirmEvictOtherDevices: true,
      });
      expect(locked.protectionMode).toBe('pin');
      expect(s.peekMember(tripId, eva.id)?.claimedByUids).toEqual(['u_eva_1']);
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_eva_2');
      expect(s.peekUserJoinedTrips('u_eva_2')).not.toContain(tripId);
      expect(s.peekPinSecrets(tripId).pins[eva.id]?.pinSetByUid).toBe('u_eva_1');

      // Anonymous PIN disable wipes IBAN on 'pin' -> 'open'
      s.seedPaymentProfile(tripId, {
        memberId: eva.id,
        iban: 'SK8911000000002612345678',
        configuredByOwner: true,
        updatedAtIso: '2026-12-09T08:00:00.000Z',
      });
      const disabledPin = await handleVerifyOrSetPin(s, {
        uid: 'u_eva_1',
        tripId,
        memberId: eva.id,
        mode: 'disable',
        currentPin: '7391',
      });
      expect(disabledPin.protectionMode).toBe('open');
      expect(disabledPin.paymentProfileCleared).toBe(true);
      expect(s.peekPaymentProfile(tripId, eva.id)).toBeNull();

      // Account user claims Lukas -> 'account', rejects admin-reset when no PIN is set
      await handleJoinTrip(s, {
        uid: 'u_lukas_acct',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: lukas.id,
        callerIsNonAnonymous: true,
      });
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_creator',
          tripId,
          memberId: lukas.id,
          mode: 'admin-reset',
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      // Account owner adds temporary PIN -> 'account_pin', sets IBAN, and friend joins via PIN
      await handleVerifyOrSetPin(s, {
        uid: 'u_lukas_acct',
        tripId,
        memberId: lukas.id,
        mode: 'set',
        pin: '4829',
      });
      s.seedPaymentProfile(tripId, {
        memberId: lukas.id,
        iban: 'SK8911000000002612345678',
        configuredByOwner: true,
        updatedAtIso: '2026-12-09T08:00:00.000Z',
      });
      await handleJoinTrip(s, {
        uid: 'u_temp_pin_guest',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: lukas.id,
        pin: '4829',
      });
      expect(s.peekMember(tripId, lukas.id)?.claimedByUids).toEqual([
        'u_lukas_acct',
        'u_temp_pin_guest',
      ]);

      // Temp PIN guest CANNOT set or disable PIN on 'account_pin'
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_temp_pin_guest',
          tripId,
          memberId: lukas.id,
          mode: 'disable',
          currentPin: '4829',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        handleVerifyOrSetPin(s, {
          uid: 'u_temp_pin_guest',
          tripId,
          memberId: lukas.id,
          mode: 'set',
          currentPin: '4829',
          pin: '9173',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Account owner changes PIN WITHOUT currentPin -> evicts temp PIN guest, preserves IBAN
      const rotatedPin = await handleVerifyOrSetPin(s, {
        uid: 'u_lukas_acct',
        tripId,
        memberId: lukas.id,
        mode: 'set',
        pin: '9173',
      });
      expect(rotatedPin.protectionMode).toBe('account_pin');
      expect(s.peekMember(tripId, lukas.id)?.claimedByUids).toEqual(['u_lukas_acct']);
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_temp_pin_guest');
      expect(s.peekPaymentProfile(tripId, lukas.id)?.iban).toBe('SK8911000000002612345678');

      // Re-join a temp PIN guest, then Trip Admin runs admin-reset -> strips PIN ('account_pin' -> 'account'),
      // evicts temp PIN guest, and PRESERVES owner's IBAN
      await handleJoinTrip(s, {
        uid: 'u_temp_pin_guest2',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: lukas.id,
        pin: '9173',
      });
      const adminReset = await handleVerifyOrSetPin(s, {
        uid: 'u_creator',
        tripId,
        memberId: lukas.id,
        mode: 'admin-reset',
      });
      expect(adminReset.protectionMode).toBe('account');
      expect(adminReset.paymentProfileCleared).toBe(false);
      expect(s.peekMember(tripId, lukas.id)?.claimedByUids).toEqual(['u_lukas_acct']);
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_temp_pin_guest2');
      expect(s.peekPaymentProfile(tripId, lukas.id)?.iban).toBe('SK8911000000002612345678');
    });

    it('blocks shared-PIN hijack in handleSyncAccountClaim and handleTransferAnonymousSession via pinSetByUid', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Alps Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['SharedPinSlot', 'SoloPinSlot'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const allMembers = await s.runTransaction((tx) => tx.listMembers(tripId));
      const sharedSlot = allMembers.find((m) => m.nickname === 'SharedPinSlot')!;
      const soloSlot = allMembers.find((m) => m.nickname === 'SoloPinSlot')!;

      // Owner u_pin_owner sets PIN on SharedPinSlot; u_borrower joins via PIN
      await handleJoinTrip(s, {
        uid: 'u_pin_owner',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: sharedSlot.id,
      });
      await handleVerifyOrSetPin(s, {
        uid: 'u_pin_owner',
        tripId,
        memberId: sharedSlot.id,
        mode: 'set',
        pin: '7391',
      });
      await handleJoinTrip(s, {
        uid: 'u_borrower',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: sharedSlot.id,
        pin: '7391',
      });

      // u_borrower links Email and calls sync-account-claim -> MUST NOT steal ownership of SharedPinSlot
      const borrowerSync = await handleSyncAccountClaim(s, {
        uid: 'u_borrower',
        callerAuth: { uid: 'u_borrower', hasPasswordProvider: true, emailVerified: false },
        pairs: [{ tripId, memberId: sharedSlot.id }],
      });
      expect(borrowerSync.results[0]?.status).toBe('skipped');
      expect(borrowerSync.results[0]?.reason).toBe('shared-pin-not-originator');
      expect(s.peekMember(tripId, sharedSlot.id)?.protectionMode).toBe('pin');
      expect(s.peekMember(tripId, sharedSlot.id)?.accountOwnerUid).toBeNull();

      // u_borrower signing into an existing account via transfer-session ALSO MUST NOT steal SharedPinSlot
      const nowSec = Math.floor(Date.now() / 1000);
      await handleTransferAnonymousSession(
        s,
        {
          uid: 'u_borrower_existing_acct',
          prevIdToken: 'signed-anon-jwt-borrower',
          tripIds: [tripId],
          callerIsNonAnonymous: true,
        },
        async () => ({
          uid: 'u_borrower',
          iat: nowSec - 10,
          exp: nowSec + 300,
          firebase: { sign_in_provider: 'anonymous' },
        }),
      );
      expect(s.peekMember(tripId, sharedSlot.id)?.protectionMode).toBe('pin');
      expect(s.peekMember(tripId, sharedSlot.id)?.accountOwnerUid).toBeNull();
      expect(s.peekMember(tripId, sharedSlot.id)?.claimedByUids).toContain(
        'u_borrower_existing_acct',
      );

      // Conversely, u_pin_owner (who set the PIN) CAN upgrade SharedPinSlot -> 'account_pin'
      const ownerSync = await handleSyncAccountClaim(s, {
        uid: 'u_pin_owner',
        callerAuth: { uid: 'u_pin_owner', hasPasswordProvider: true, emailVerified: false },
        pairs: [{ tripId, memberId: sharedSlot.id }],
      });
      expect(ownerSync.results[0]?.status).toBe('upgraded');
      expect(ownerSync.results[0]?.protectionMode).toBe('account_pin');
      expect(s.peekMember(tripId, sharedSlot.id)?.accountOwnerUid).toBe('u_pin_owner');

      // Sole claimant on SoloPinSlot also upgrades cleanly via sync-account-claim
      await handleJoinTrip(s, {
        uid: 'u_solo',
        tripId,
        inviteSecret: created.inviteSecret,
        memberId: soloSlot.id,
      });
      await handleVerifyOrSetPin(s, {
        uid: 'u_solo',
        tripId,
        memberId: soloSlot.id,
        mode: 'set',
        pin: '4829',
      });
      const soloSync = await handleSyncAccountClaim(s, {
        uid: 'u_solo',
        callerAuth: { uid: 'u_solo', hasPasswordProvider: true, emailVerified: false },
        pairs: [{ tripId, memberId: soloSlot.id }],
      });
      expect(soloSync.results[0]?.status).toBe('upgraded');
      expect(soloSync.results[0]?.protectionMode).toBe('account_pin');
      expect(s.peekMember(tripId, soloSlot.id)?.accountOwnerUid).toBe('u_solo');
    });

    it('handles multi-trip transfer with shared evictee in a single write, fixes ghost allowedUids, and enforces Account-only set-admin & protected merge guards', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const t1 = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Trip One',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['OpenA', 'AcctPinForeign'],
      });
      const t2 = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Trip Two',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['OpenB'],
      });
      if (t1.status !== 'created' || t2.status !== 'created') throw new Error('expected created trips');
      const t1Members = await s.runTransaction((tx) => tx.listMembers(t1.trip.id));
      const t2Members = await s.runTransaction((tx) => tx.listMembers(t2.trip.id));
      const openA = t1Members.find((m) => m.nickname === 'OpenA')!;
      const foreignSlot = t1Members.find((m) => m.nickname === 'AcctPinForeign')!;
      const openB = t2Members.find((m) => m.nickname === 'OpenB')!;

      // u_prev_guest and u_shared_evictee both claim OpenA (t1) and OpenB (t2)
      for (const pair of [
        { tripId: t1.trip.id, secret: t1.inviteSecret, memberId: openA.id },
        { tripId: t2.trip.id, secret: t2.inviteSecret, memberId: openB.id },
      ]) {
        await handleJoinTrip(s, {
          uid: 'u_prev_guest',
          tripId: pair.tripId,
          inviteSecret: pair.secret,
          memberId: pair.memberId,
        });
        await handleJoinTrip(s, {
          uid: 'u_shared_evictee',
          tripId: pair.tripId,
          inviteSecret: pair.secret,
          memberId: pair.memberId,
        });
      }

      // Transfer u_prev_guest -> u_real_acct across BOTH trips in one call:
      // Multi-claimant 'open' slots are NOT silently hijacked during background transfer;
      // explicit handleSyncAccountClaim with confirmAccountTakeover: true upgrades both and evicts u_shared_evictee!
      const nowSec = Math.floor(Date.now() / 1000);
      await handleTransferAnonymousSession(
        s,
        {
          uid: 'u_real_acct',
          prevIdToken: 'signed-anon-jwt-prev-guest',
          tripIds: [t1.trip.id, t2.trip.id],
          callerIsNonAnonymous: true,
        },
        async () => ({
          uid: 'u_prev_guest',
          iat: nowSec - 10,
          exp: nowSec + 300,
          firebase: { sign_in_provider: 'anonymous' },
        }),
      );
      expect(s.peekMember(t1.trip.id, openA.id)?.protectionMode).toBe('open');
      expect(s.peekMember(t2.trip.id, openB.id)?.protectionMode).toBe('open');
      expect(s.peekMember(t1.trip.id, openA.id)?.claimedByUids).toEqual([
        'u_real_acct',
        'u_shared_evictee',
      ]);

      const confirmedSync = await handleSyncAccountClaim(s, {
        uid: 'u_real_acct',
        callerAuth: { uid: 'u_real_acct', hasPasswordProvider: true, emailVerified: true },
        pairs: [
          { tripId: t1.trip.id, memberId: openA.id },
          { tripId: t2.trip.id, memberId: openB.id },
        ],
        confirmAccountTakeover: true,
      });
      expect(confirmedSync.results.map((r) => r.status)).toEqual(['upgraded', 'upgraded']);
      expect(s.peekUserJoinedTrips('u_shared_evictee')).toEqual([]);
      expect(s.peekMember(t1.trip.id, openA.id)?.protectionMode).toBe('account');
      expect(s.peekMember(t2.trip.id, openB.id)?.protectionMode).toBe('account');

      // Ghost allowedUids check: u_guest_temp joins foreignSlot ('account_pin'), then transfers to u_target_acct
      // Since foreignSlot belongs to u_foreign_owner, u_guest_temp is dropped and u_target_acct does NOT receive ghost allowedUids
      await handleJoinTrip(s, {
        uid: 'u_foreign_owner',
        tripId: t1.trip.id,
        inviteSecret: t1.inviteSecret,
        memberId: foreignSlot.id,
        callerIsNonAnonymous: true,
      });
      await handleVerifyOrSetPin(s, {
        uid: 'u_foreign_owner',
        tripId: t1.trip.id,
        memberId: foreignSlot.id,
        mode: 'set',
        pin: '4829',
      });
      await handleJoinTrip(s, {
        uid: 'u_guest_temp',
        tripId: t1.trip.id,
        inviteSecret: t1.inviteSecret,
        memberId: foreignSlot.id,
        pin: '4829',
      });
      await handleTransferAnonymousSession(
        s,
        {
          uid: 'u_target_acct',
          prevIdToken: 'signed-anon-jwt-guest-temp',
          tripIds: [t1.trip.id],
          callerIsNonAnonymous: true,
        },
        async () => ({
          uid: 'u_guest_temp',
          iat: nowSec - 10,
          exp: nowSec + 300,
          firebase: { sign_in_provider: 'anonymous' },
        }),
      );
      expect(s.peekTrip(t1.trip.id)?.allowedUids).not.toContain('u_guest_temp');
      expect(s.peekTrip(t1.trip.id)?.allowedUids).not.toContain('u_target_acct');
      expect(s.peekMember(t1.trip.id, foreignSlot.id)?.claimedByUids).toEqual(['u_foreign_owner']);

      // set-admin: rejects 'open'/'pin', promotes 'account_pin' adding ONLY accountOwnerUid, protects creator from co-admin
      const openOnlyRes = await handleAddTripMember(s, {
        uid: 'u_creator',
        tripId: t1.trip.id,
        nickname: 'GuestOnly',
      });
      const openOnly = openOnlyRes.member;
      await handleJoinTrip(s, {
        uid: 'u_open_only',
        tripId: t1.trip.id,
        inviteSecret: t1.inviteSecret,
        memberId: openOnly.id,
      });
      await expect(
        handleSetTripMemberAdmin(s, {
          uid: 'u_creator',
          tripId: t1.trip.id,
          memberId: openOnly.id,
          makeAdmin: true,
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      // Re-attach temp guest to foreignSlot ('account_pin'), promote foreignSlot -> ONLY u_foreign_owner added to adminUids!
      await handleJoinTrip(s, {
        uid: 'u_temp_pin_only',
        tripId: t1.trip.id,
        inviteSecret: t1.inviteSecret,
        memberId: foreignSlot.id,
        pin: '4829',
      });
      const promoted = await handleSetTripMemberAdmin(s, {
        uid: 'u_creator',
        tripId: t1.trip.id,
        memberId: foreignSlot.id,
        makeAdmin: true,
      });
      expect(promoted.trip.adminUids).toEqual(['u_creator', 'u_foreign_owner']);
      expect(promoted.trip.adminUids).not.toContain('u_temp_pin_only');

      // Co-admin CANNOT demote creator (adminUids[0])
      await expect(
        handleSetTripMemberAdmin(s, {
          uid: 'u_foreign_owner',
          tripId: t1.trip.id,
          memberId: t1.myMemberId,
          makeAdmin: false,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // handleMergeMembers blocks merging 'account' source into unclaimed 'open' target (downgrade) and injecting UIDs into 'account'
      const unclaimedOpen = (
        await handleAddTripMember(s, {
          uid: 'u_creator',
          tripId: t1.trip.id,
          nickname: 'UnclaimedOpen',
        })
      ).member;
      await expect(
        handleMergeMembers(s, {
          uid: 'u_creator',
          tripId: t1.trip.id,
          sourceMemberId: openA.id, // 'account'
          targetMemberId: unclaimedOpen.id, // unclaimed 'open'
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
      await expect(
        handleMergeMembers(s, {
          uid: 'u_creator',
          tripId: t1.trip.id,
          sourceMemberId: openOnly.id, // 'open' with u_open_only
          targetMemberId: openA.id, // 'account' with u_real_acct
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    });
  });

  describe('Slice 4 — Restrictive firestore.rules Hostile Matrix (4-mode IBAN, savedPayments, account expense lock, adminUids lock, unarchive guard)', () => {
    it('enforces the full Slice 4 table-driven hostile matrix across users, trips, members, paymentProfiles, and expenses', () => {
      const mSim = new FirestoreRuleSimulator();
      mSim.seedAdminDoc(
        'trips/trip_m',
        makeValidTripDoc({
          id: 'trip_m',
          adminUids: ['u_admin'],
          allowedUids: ['u_admin', 'u_open', 'u_pin', 'u_acct', 'u_acct_owner', 'u_temp_pin', 'u_other'],
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_admin',
        makeValidMemberDoc('m_admin', 'Admin', {
          claimedByUids: ['u_admin'],
          protectionMode: 'account',
          accountOwnerUid: 'u_admin',
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_open',
        makeValidMemberDoc('m_open', 'OpenGuest', {
          claimedByUids: ['u_open'],
          protectionMode: 'open',
          accountOwnerUid: null,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_pin',
        makeValidMemberDoc('m_pin', 'PinGuest', {
          claimedByUids: ['u_pin'],
          protectionMode: 'pin',
          accountOwnerUid: null,
          isLocked: true,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_acct',
        makeValidMemberDoc('m_acct', 'AccountOnly', {
          claimedByUids: ['u_acct'],
          protectionMode: 'account',
          accountOwnerUid: 'u_acct',
          isLocked: false,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_acct_pin',
        makeValidMemberDoc('m_acct_pin', 'AccountPlusPin', {
          claimedByUids: ['u_acct_owner', 'u_temp_pin'],
          protectionMode: 'account_pin',
          accountOwnerUid: 'u_acct_owner',
          isLocked: true,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_other',
        makeValidMemberDoc('m_other', 'Other', {
          claimedByUids: ['u_other'],
          protectionMode: 'open',
          accountOwnerUid: null,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_arch_stale',
        makeValidMemberDoc('m_arch_stale', 'StaleArchived', {
          claimedByUids: ['u_other'],
          protectionMode: 'open',
          accountOwnerUid: null,
          isArchived: true,
        }),
      );
      mSim.seedAdminDoc(
        'trips/trip_m/members/m_arch_clean',
        makeValidMemberDoc('m_arch_clean', 'CleanArchived', {
          claimedByUids: [],
          protectionMode: 'open',
          accountOwnerUid: null,
          isArchived: true,
        }),
      );

      // 1. users/{uid}.savedPayments: anonymous denied non-empty on create & update, allowed empty {} or preserving unchanged legacy savedPayments; linked password allowed
      const baseUser = makeValidUserDoc('u_anon');
      expect(
        mSim.createDoc({ uid: 'u_anon', signInProvider: 'anonymous' }, 'users/u_anon', {
          ...baseUser,
          savedPayments: { iban: ALLOWLISTED_IBAN },
        }).allowed,
      ).toBe(false);
      expect(
        mSim.createDoc({ uid: 'u_anon', signInProvider: 'anonymous' }, 'users/u_anon', {
          ...baseUser,
          savedPayments: {},
        }).allowed,
      ).toBe(true);
      // Seed legacy anonymous user with non-empty savedPayments -> updating displayName while preserving savedPayments succeeds, mutating IBAN fails, clearing to {} succeeds
      mSim.seedAdminDoc('users/u_legacy_anon', {
        ...makeValidUserDoc('u_legacy_anon'),
        savedPayments: { iban: ALLOWLISTED_IBAN },
      });
      expect(
        mSim.updateDoc({ uid: 'u_legacy_anon', signInProvider: 'anonymous' }, 'users/u_legacy_anon', {
          displayName: 'Renamed Anon',
        }).allowed,
      ).toBe(true);
      expect(
        mSim.updateDoc({ uid: 'u_legacy_anon', signInProvider: 'anonymous' }, 'users/u_legacy_anon', {
          savedPayments: { iban: ALLOWLISTED_IBAN, holderName: 'Mutated' },
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_legacy_anon', signInProvider: 'anonymous' }, 'users/u_legacy_anon', {
          savedPayments: {},
        }).allowed,
      ).toBe(true);
      // Linked password user succeeds writing savedPayments
      expect(
        mSim.createDoc({ uid: 'u_linked', signInProvider: 'password' }, 'users/u_linked', {
          ...makeValidUserDoc('u_linked'),
          savedPayments: { iban: ALLOWLISTED_IBAN },
        }).allowed,
      ).toBe(true);

      // 2. paymentProfiles/{memberId}: table-driven matrix across all 4 modes
      const makeProfile = (memberId: string) => ({
        memberId,
        iban: ALLOWLISTED_IBAN,
        configuredByOwner: true,
        updatedAtIso: '2026-12-09T10:00:00.000Z',
      });
      // L1 'open' member cannot write IBAN
      expect(
        mSim.createDoc({ uid: 'u_open' }, 'trips/trip_m/paymentProfiles/m_open', makeProfile('m_open'))
          .allowed,
      ).toBe(false);
      // L2 'pin' claimed owner CAN write & delete IBAN
      expect(
        mSim.createDoc({ uid: 'u_pin' }, 'trips/trip_m/paymentProfiles/m_pin', makeProfile('m_pin'))
          .allowed,
      ).toBe(true);
      expect(mSim.deleteDoc({ uid: 'u_pin' }, 'trips/trip_m/paymentProfiles/m_pin').allowed).toBe(true);
      // L3 'account' owner CAN write IBAN, Trip Admin CANNOT
      expect(
        mSim.createDoc({ uid: 'u_acct' }, 'trips/trip_m/paymentProfiles/m_acct', makeProfile('m_acct'))
          .allowed,
      ).toBe(true);
      expect(
        mSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_m/paymentProfiles/m_acct', makeProfile('m_acct'))
          .allowed,
      ).toBe(false);
      // L3+PIN 'account_pin': owner CAN write, temp PIN guest CANNOT write OR delete!
      expect(
        mSim.createDoc(
          { uid: 'u_temp_pin' },
          'trips/trip_m/paymentProfiles/m_acct_pin',
          makeProfile('m_acct_pin'),
        ).allowed,
      ).toBe(false);
      expect(
        mSim.createDoc(
          { uid: 'u_acct_owner' },
          'trips/trip_m/paymentProfiles/m_acct_pin',
          makeProfile('m_acct_pin'),
        ).allowed,
      ).toBe(true);
      expect(
        mSim.deleteDoc({ uid: 'u_temp_pin' }, 'trips/trip_m/paymentProfiles/m_acct_pin').allowed,
      ).toBe(false);
      expect(
        mSim.deleteDoc({ uid: 'u_acct_owner' }, 'trips/trip_m/paymentProfiles/m_acct_pin').allowed,
      ).toBe(true);

      // 3. L3 'account' (isLocked: false!) expense edit protection: u_other CANNOT edit m_acct's expense; u_acct and u_admin CAN
      mSim.seedAdminDoc(
        'trips/trip_m/expenses/exp_acct',
        makeValidExpenseDoc({
          id: 'exp_acct',
          tripId: 'trip_m',
          payerMemberId: 'm_acct',
          createdByMemberId: 'm_acct',
          createdByUid: 'u_acct',
          updatedByMemberId: 'm_acct',
          updatedByUid: 'u_acct',
          splitInputs: { m_acct: 1, m_other: 1 },
          splitsBaseMinorUnits: { m_acct: 6000, m_other: 6000 },
        }),
      );
      expect(
        mSim.updateDoc({ uid: 'u_other' }, 'trips/trip_m/expenses/exp_acct', {
          description: 'Tampered by guest',
          revision: 2,
          updatedByMemberId: 'm_other',
          updatedByUid: 'u_other',
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_acct' }, 'trips/trip_m/expenses/exp_acct', {
          description: 'Edited by owner',
          revision: 2,
          updatedByMemberId: 'm_acct',
          updatedByUid: 'u_acct',
        }).allowed,
      ).toBe(true);
      expect(
        mSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_m/expenses/exp_acct', {
          description: 'Corrected by Trip Admin',
          revision: 3,
          updatedByMemberId: 'm_admin',
          updatedByUid: 'u_admin',
        }).allowed,
      ).toBe(true);

      // 4. members/{memberId}: temp PIN guest CANNOT rename 'account_pin' slot; unarchiving stale-claimed member is blocked
      expect(
        mSim.updateDoc({ uid: 'u_temp_pin' }, 'trips/trip_m/members/m_acct_pin', {
          nickname: 'Hijacked Name',
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_acct_owner' }, 'trips/trip_m/members/m_acct_pin', {
          nickname: 'Owner Renamed',
        }).allowed,
      ).toBe(true);
      expect(
        mSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_m/members/m_arch_stale', {
          isArchived: false,
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_m/members/m_arch_clean', {
          isArchived: false,
        }).allowed,
      ).toBe(true);

      // 5. trips/{tripId}.adminUids is strictly client-immutable even for Trip Admin
      expect(
        mSim.updateDoc({ uid: 'u_admin' }, 'trips/trip_m', {
          adminUids: ['u_admin', 'u_acct'],
        }).allowed,
      ).toBe(false);

      // 6. R1-03: legacy member doc (absent protectionMode/accountOwnerUid) blocks null-injection while allowing valid rename
      const legacyPinMember = makeValidMemberDoc('m_leg_pin', 'LegacyPin', {
        claimedByUids: ['u_pin'],
        isLocked: true,
      }) as Record<string, unknown>;
      delete legacyPinMember['protectionMode'];
      delete legacyPinMember['accountOwnerUid'];
      mSim.seedAdminDoc('trips/trip_m/members/m_leg_pin', legacyPinMember);
      expect(
        mSim.updateDoc({ uid: 'u_pin' }, 'trips/trip_m/members/m_leg_pin', {
          nickname: 'LegacyPinRenamed',
          protectionMode: null,
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_pin' }, 'trips/trip_m/members/m_leg_pin', {
          nickname: 'LegacyPinRenamed',
          accountOwnerUid: null,
        }).allowed,
      ).toBe(false);
      expect(
        mSim.updateDoc({ uid: 'u_pin' }, 'trips/trip_m/members/m_leg_pin', {
          nickname: 'LegacyPinRenamed',
        }).allowed,
      ).toBe(true);
    });

    it('normalizes v0.4.0 legacy member docs (absent protectionMode) across handlers and pushTrigger while still rejecting invalid protectionMode values (R1-01)', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['uid_leg_admin']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'uid_leg_admin',
        callerAuth: { uid: 'uid_leg_admin', hasPasswordProvider: true, emailVerified: true },
        name: 'Legacy v040 Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Admin',
        initialMemberNames: ['LegacyOpen', 'LegacyPin', 'LegacyTarget'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const seededMembers = await s.runTransaction((tx) => tx.listMembers(tripId));
      const openMember = seededMembers.find((m) => m.nickname === 'LegacyOpen')!;
      const pinMember = seededMembers.find((m) => m.nickname === 'LegacyPin')!;
      const targetMember = seededMembers.find((m) => m.nickname === 'LegacyTarget')!;

      // Strip protectionMode & accountOwnerUid to simulate pre-v0.5.0 Firestore documents
      const stripLegacy = (m: BackendMemberRecord, isLocked: boolean, claimedByUids: string[]) => {
        const legacy = { ...m, isLocked, claimedByUids } as Record<string, unknown>;
        delete legacy['protectionMode'];
        delete legacy['accountOwnerUid'];
        s.seedMember(tripId, legacy as unknown as BackendMemberRecord);
      };
      stripLegacy(openMember, false, ['uid_leg_open']);
      stripLegacy(pinMember, true, ['uid_leg_pin']);
      stripLegacy(targetMember, false, []);
      s.seedTrip({
        ...s.peekTrip(tripId)!,
        allowedUids: ['uid_leg_admin', 'uid_leg_open', 'uid_leg_pin'],
      });

      // 1. joinTrip on legacy unlocked member succeeds and backfills protectionMode: 'open'
      const joined = await handleJoinTrip(s, {
        tripId,
        inviteSecret: created.inviteSecret,
        uid: 'uid_leg_open_2',
        memberId: openMember.id,
        callerIsNonAnonymous: false,
      });
      expect(joined.member.protectionMode).toBe('open');
      expect(s.peekMember(tripId, openMember.id)?.protectionMode).toBe('open');

      // 2. verifyOrSetPin (enable) on legacy unlocked target succeeds and persists 'pin'
      const legacyTargetJoin = await handleJoinTrip(s, {
        tripId,
        inviteSecret: created.inviteSecret,
        uid: 'uid_leg_target',
        memberId: targetMember.id,
        callerIsNonAnonymous: false,
      });
      expect(legacyTargetJoin.member.protectionMode).toBe('open');

      // Re-strip targetMember to legacy unlocked and test verifyOrSetPin set directly
      stripLegacy(targetMember, false, ['uid_leg_target']);
      const pinRes = await handleVerifyOrSetPin(s, {
        tripId,
        memberId: targetMember.id,
        uid: 'uid_leg_target',
        mode: 'set',
        pin: '4829',
      });
      expect(pinRes.isLocked).toBe(true);
      expect(s.peekMember(tripId, targetMember.id)?.protectionMode).toBe('pin');

      // 3. release-claim on legacy PIN-locked member succeeds and persists 'open'
      const relRes = await handleReleaseMemberClaim(s, {
        tripId,
        memberId: pinMember.id,
        uid: 'uid_leg_admin',
      });
      expect(relRes.member.protectionMode).toBe('open');
      expect(relRes.member.claimedByUids).toEqual([]);

      // 4. sync-account-claim on legacy unlocked member upgrades cleanly to 'account'
      stripLegacy(openMember, false, ['uid_leg_acct']);
      s.seedTrip({
        ...s.peekTrip(tripId)!,
        allowedUids: ['uid_leg_admin', 'uid_leg_acct', 'uid_leg_target'],
      });
      await s.runTransaction(async (tx) => {
        await tx.getUserJoinedTripIds('uid_leg_acct');
        tx.setUserJoinedTripIds('uid_leg_acct', [tripId], '2026-12-01T10:00:00.000Z');
      });
      const syncRes = await handleSyncAccountClaim(s, {
        uid: 'uid_leg_acct',
        callerAuth: { uid: 'uid_leg_acct', hasPasswordProvider: true, emailVerified: true },
        pairs: [{ tripId, memberId: openMember.id }],
      });
      expect(syncRes.results[0]?.status).toBe('upgraded');
      expect(s.peekMember(tripId, openMember.id)?.protectionMode).toBe('account');

      // 5. Invalid non-undefined protectionMode (null / bogus string) STILL fails closed
      const corrupted = { ...targetMember, protectionMode: null } as unknown as BackendMemberRecord;
      s.seedMember(tripId, corrupted);
      await expect(
        handleReleaseMemberClaim(s, { tripId, memberId: targetMember.id, uid: 'uid_leg_admin' }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      // 6. pushTrigger delivers to legacy isLocked: true member and skips legacy isLocked: false member
      const legacyLockedPushMember = {
        id: 'm_leg_push_pin',
        nickname: 'LegacyPushPin',
        claimedByUids: ['uid_push_pin'],
        isLocked: true,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      } as unknown as BackendMemberRecord;
      const legacyOpenPushMember = {
        id: 'm_leg_push_open',
        nickname: 'LegacyPushOpen',
        claimedByUids: ['uid_push_open'],
        isLocked: false,
        isArchived: false,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      } as unknown as BackendMemberRecord;
      const getUserProfileSpy = vi.fn(async (uid: string) => ({
        uid,
        displayName: uid,
        locale: 'en' as const,
        notificationPrefs: {
          addedInvolvingMe: true,
          editedInvolvingMe: true,
          settledWithMe: true,
          allTripActivity: true,
          hideLockScreenAmounts: false,
          mutedTripIds: [],
        },
        fcmTokens: {
          dev_1: {
            token: `tok_${uid}_${'x'.repeat(24)}`,
            platform: 'android' as const,
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          },
        },
      }));
      const sendMulticastSpy = vi.fn(async (msg: { tokens: string[] }) => ({
        responses: msg.tokens.map(() => ({ success: true, messageId: 'msg-1' })),
        successCount: msg.tokens.length,
        failureCount: 0,
      }));
      const pushOut = await handleExpenseWrittenPush(
        {
          getTrip: async () => ({
            id: 'trip_push_leg',
            name: 'Legacy Push Trip',
            baseCurrency: 'EUR',
            createdAtIso: '2026-12-01T10:00:00.000Z',
            updatedAtIso: '2026-12-01T10:00:00.000Z',
            adminUids: ['uid_actor'],
            allowedUids: ['uid_actor', 'uid_push_pin', 'uid_push_open'],
            isArchived: false,
            isSettled: false,
          }),
          listMembers: async () => [legacyLockedPushMember, legacyOpenPushMember],
          getUserProfile: getUserProfileSpy,
          pruneUserFcmTokens: vi.fn(async () => undefined),
          sendMulticast: sendMulticastSpy,
        },
        {
          tripId: 'trip_push_leg',
          expenseId: 'exp_leg_1',
          before: null,
          after: {
            id: 'exp_leg_1',
            type: 'expense',
            description: 'Hut soup',
            originalAmountMinor: 1200,
            originalCurrency: 'EUR',
            fxRateToBase: 1,
            fxDate: '2026-12-01',
            baseAmountMinor: 1200,
            paidByMemberId: 'm_leg_push_pin',
            splitMode: 'equal',
            splitInputs: { m_leg_push_pin: 1, m_leg_push_open: 1 },
            splitsBaseMinorUnits: { m_leg_push_pin: 600, m_leg_push_open: 600 },
            date: '2026-12-01',
            isDeleted: false,
            revision: 1,
            createdByUid: 'uid_actor',
            updatedByUid: 'uid_actor',
            updatedAtIso: '2026-12-01T10:05:00.000Z',
          },
        },
      );
      expect(pushOut.notificationsSent).toBe(1);
      expect(getUserProfileSpy).toHaveBeenCalledTimes(1);
      expect(getUserProfileSpy).toHaveBeenCalledWith('uid_push_pin');
    });

    it('defers listMembers on PIN verify failures and preserves calling co-admin during admin-reset overflow trim (R1-10b)', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Pin Hardening Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['PinCoAdmin'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const members = await s.runTransaction((tx) => tx.listMembers(tripId));
      const pinMember = members.find((m) => m.nickname === 'PinCoAdmin')!;

      // Seed a legacy co-admin at position 0 of a 5-device 'pin' slot
      s.seedMember(tripId, {
        ...pinMember,
        claimedByUids: ['u_coadmin', 'u_d2', 'u_d3', 'u_d4', 'u_d5'],
        protectionMode: 'pin',
        accountOwnerUid: null,
        isLocked: true,
      });
      s.seedTrip({
        ...s.peekTrip(tripId)!,
        adminUids: ['u_creator', 'u_coadmin'],
        allowedUids: ['u_creator', 'u_coadmin', 'u_d2', 'u_d3', 'u_d4', 'u_d5', 'u_stranger'],
      });
      s.seedPinSecrets(tripId, {
        pins: {
          [pinMember.id]: {
            ...hashMemberPin('4829'),
            failedAttempts: 0,
            lockedUntilMs: 0,
            cumulativeStrangerFailures: 0,
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          },
        },
      });

      // 1. Wrong PIN during verify-claim performs ZERO listMembers reads (P3-7)
      let listMembersCalls = 0;
      const countingStore: BackendStoreAdapter = {
        runTransaction: (fn) =>
          s.runTransaction((tx) =>
            fn({
              ...tx,
              listMembers: async (tid) => {
                listMembersCalls += 1;
                return tx.listMembers(tid);
              },
            }),
          ),
      };
      await expect(
        handleVerifyOrSetPin(countingStore, {
          tripId,
          memberId: pinMember.id,
          uid: 'u_d2',
          mode: 'verify-claim',
          pin: '9999',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      expect(listMembersCalls).toBe(0);

      // 2. Co-admin performing admin-reset on their own 5-device 'pin' slot retains themselves (P3-8)
      await handleVerifyOrSetPin(s, {
        tripId,
        memberId: pinMember.id,
        uid: 'u_coadmin',
        mode: 'admin-reset',
      });
      const afterReset = s.peekMember(tripId, pinMember.id)!;
      expect(afterReset.protectionMode).toBe('open');
      expect(afterReset.claimedByUids).toContain('u_coadmin');
      expect(afterReset.claimedByUids).toHaveLength(3);
      expect(s.peekTrip(tripId)?.adminUids).toContain('u_coadmin');
      expect(s.peekTrip(tripId)?.allowedUids).toContain('u_coadmin');
    });

    it('preserves caller at index 0 of legacy 5-device unlocked member during joinTrip and transferAnonymousSession (R2-03)', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Legacy 5-Device Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['LegacyRejoin', 'LegacyTransfer'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const invite = await handleCreateTripInvite(s, {
        tripId,
        uid: 'u_creator',
      });
      const members = await s.runTransaction((tx) => tx.listMembers(tripId));
      const mRejoin = members.find((m) => m.nickname === 'LegacyRejoin')!;
      const mTransfer = members.find((m) => m.nickname === 'LegacyTransfer')!;

      // Legacy v0.4.0 unlocked members (absent protectionMode) with 5 claimants where caller is at index 0
      const legacyRejoinDoc = {
        ...mRejoin,
        claimedByUids: ['u_a', 'u_b', 'u_c', 'u_d', 'u_e'],
        isLocked: false,
      } as Record<string, unknown>;
      delete legacyRejoinDoc['protectionMode'];
      delete legacyRejoinDoc['accountOwnerUid'];
      s.seedMember(tripId, legacyRejoinDoc as unknown as typeof mRejoin);

      const legacyTransferDoc = {
        ...mTransfer,
        claimedByUids: ['u_anon_0', 'u_t2', 'u_t3', 'u_t4', 'u_t5'],
        isLocked: false,
      } as Record<string, unknown>;
      delete legacyTransferDoc['protectionMode'];
      delete legacyTransferDoc['accountOwnerUid'];
      s.seedMember(tripId, legacyTransferDoc as unknown as typeof mTransfer);

      s.seedTrip({
        ...s.peekTrip(tripId)!,
        allowedUids: [
          'u_creator',
          'u_a',
          'u_b',
          'u_c',
          'u_d',
          'u_e',
          'u_anon_0',
          'u_t2',
          'u_t3',
          'u_t4',
          'u_t5',
        ],
      });
      await s.runTransaction(async (tx) => {
        const seedUids = ['u_a', 'u_b', 'u_c', 'u_d', 'u_e', 'u_anon_0', 'u_t2', 'u_t3', 'u_t4', 'u_t5'];
        for (const uid of seedUids) {
          await tx.getUserJoinedTripIds(uid);
        }
        for (const uid of seedUids) {
          tx.setUserJoinedTripIds(uid, [tripId], '2026-12-01T10:00:00.000Z');
        }
      });

      // 1. joinTrip re-join by u_a (index 0 of 5) preserves u_a and evicts oldest non-callers (u_b, u_c)
      await handleJoinTrip(s, {
        tripId,
        inviteSecret: invite.inviteSecret,
        uid: 'u_a',
        callerIsNonAnonymous: false,
        memberId: mRejoin.id,
      });
      const afterRejoin = s.peekMember(tripId, mRejoin.id)!;
      expect(afterRejoin.protectionMode).toBe('open');
      expect(afterRejoin.claimedByUids).toEqual(['u_d', 'u_e', 'u_a']);
      expect(s.peekTrip(tripId)?.allowedUids).toContain('u_a');
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_b');
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_c');

      // 2. transferAnonymousSession merging u_anon_0 (index 0 of 5) into u_acct preserves u_acct and evicts u_t2, u_t3
      const nowSec = Math.floor(Date.now() / 1000);
      const transferOut = await handleTransferAnonymousSession(
        s,
        {
          uid: 'u_acct',
          prevIdToken: 'mock_prev_anon_token',
          tripIds: [tripId],
        },
        async () => ({
          uid: 'u_anon_0',
          iat: nowSec - 10,
          exp: nowSec + 3600,
          firebase: { sign_in_provider: 'anonymous' },
        }),
      );
      expect(transferOut.transferredTripIds).toContain(tripId);
      const afterTransfer = s.peekMember(tripId, mTransfer.id)!;
      expect(afterTransfer.protectionMode).toBe('open');
      expect(afterTransfer.claimedByUids).toEqual(['u_t4', 'u_t5', 'u_acct']);
      expect(s.peekTrip(tripId)?.allowedUids).toContain('u_acct');
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_t2');
      expect(s.peekTrip(tripId)?.allowedUids).not.toContain('u_t3');
      expect(await s.runTransaction((tx) => tx.getUserJoinedTripIds('u_t2'))).toEqual([]);
      expect(await s.runTransaction((tx) => tx.getUserJoinedTripIds('u_t3'))).toEqual([]);
    });

    it('rejects verify-claim by caller holding another member before evaluating PIN while keeping lockout check read-free (R2-07)', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Pin Probe Order Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['ProtectedTarget'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const members = await s.runTransaction((tx) => tx.listMembers(tripId));
      const target = members.find((m) => m.nickname === 'ProtectedTarget')!;
      s.seedMember(tripId, {
        ...target,
        claimedByUids: ['u_owner'],
        protectionMode: 'pin',
        accountOwnerUid: null,
        isLocked: true,
      });
      s.seedTrip({
        ...s.peekTrip(tripId)!,
        allowedUids: ['u_creator', 'u_owner'],
      });
      s.seedPinSecrets(tripId, {
        pins: {
          [target.id]: {
            ...hashMemberPin('4829'),
            failedAttempts: 0,
            lockedUntilMs: 0,
            cumulativeStrangerFailures: 0,
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          },
        },
      });

      // u_creator already holds Creator -> wrong PIN must fail with failed-precondition, NOT permission-denied, and NOT increment failedAttempts
      await expect(
        handleVerifyOrSetPin(s, {
          tripId,
          memberId: target.id,
          uid: 'u_creator',
          mode: 'verify-claim',
          pin: '0000',
        }),
      ).rejects.toMatchObject({ code: 'failed-precondition' });

      const pinsAfter = await s.runTransaction((tx) => tx.getPinSecrets(tripId));
      expect(pinsAfter.pins[target.id]?.failedAttempts).toBe(0);
      expect(pinsAfter.pins[target.id]?.cumulativeStrangerFailures).toBe(0);

      // When target PIN is locked out, verify-claim short-circuits BEFORE listMembers (0 member-list reads)
      s.seedPinSecrets(tripId, {
        pins: {
          [target.id]: {
            ...hashMemberPin('4829'),
            failedAttempts: 5,
            lockedUntilMs: Date.now() + 60_000,
            cumulativeStrangerFailures: 5,
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          },
        },
      });
      let lockedListCalls = 0;
      const countingStore: BackendStoreAdapter = {
        runTransaction: (fn) =>
          s.runTransaction((tx) =>
            fn({
              ...tx,
              listMembers: async (tid) => {
                lockedListCalls += 1;
                return tx.listMembers(tid);
              },
            }),
          ),
      };
      await expect(
        handleVerifyOrSetPin(countingStore, {
          tripId,
          memberId: target.id,
          uid: 'u_creator',
          mode: 'verify-claim',
          pin: '0000',
        }),
      ).rejects.toMatchObject({ code: 'resource-exhausted' });
      expect(lockedListCalls).toBe(0);
    });

    it('rejects joinTrip with missing PIN on PIN-locked member via PIN_REQUIRED without burning failed attempts (R2-08)', async () => {
      const s = new InMemoryBackendStore();
      s.seedPlatformAdminUids(['u_creator']);
      const created = await handleSubmitTripCreation(s, {
        uid: 'u_creator',
        callerAuth: { uid: 'u_creator', hasPasswordProvider: true, emailVerified: true },
        name: 'Missing Pin Race Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Creator',
        initialMemberNames: ['PinRaceTarget'],
      });
      if (created.status !== 'created') throw new Error('expected created trip');
      const tripId = created.trip.id;
      const invite = await handleCreateTripInvite(s, { tripId, uid: 'u_creator' });
      const members = await s.runTransaction((tx) => tx.listMembers(tripId));
      const target = members.find((m) => m.nickname === 'PinRaceTarget')!;
      s.seedMember(tripId, {
        ...target,
        claimedByUids: ['u_owner'],
        protectionMode: 'pin',
        accountOwnerUid: null,
        isLocked: true,
      });
      s.seedPinSecrets(tripId, {
        pins: {
          [target.id]: {
            ...hashMemberPin('4829'),
            failedAttempts: 0,
            lockedUntilMs: 0,
            cumulativeStrangerFailures: 0,
            updatedAtIso: '2026-12-01T10:00:00.000Z',
          },
        },
      });

      await expect(
        handleJoinTrip(s, {
          tripId,
          inviteSecret: invite.inviteSecret,
          uid: 'u_stale_guest',
          callerIsNonAnonymous: false,
          memberId: target.id,
        }),
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: expect.stringContaining('PIN_REQUIRED'),
      });

      const pinsAfter = await s.runTransaction((tx) => tx.getPinSecrets(tripId));
      expect(pinsAfter.pins[target.id]?.failedAttempts).toBe(0);
      expect(pinsAfter.pins[target.id]?.cumulativeStrangerFailures).toBe(0);
    });

    it('rejects prevIdToken with non-empty firebase.identities in handleTransferAnonymousSession (R2-09)', async () => {
      const s = new InMemoryBackendStore();
      const nowSec = Math.floor(Date.now() / 1000);
      await expect(
        handleTransferAnonymousSession(
          s,
          {
            uid: 'u_dest_acct',
            prevIdToken: 'mock_linked_prev_token',
          },
          async () => ({
            uid: 'u_linked_prev',
            iat: nowSec - 10,
            exp: nowSec + 3600,
            firebase: {
              sign_in_provider: 'anonymous',
              identities: { email: ['user@example.com'] },
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'permission-denied' });
    });
  });
});
