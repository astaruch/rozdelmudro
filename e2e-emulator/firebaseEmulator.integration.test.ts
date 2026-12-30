import 'fake-indexeddb/auto';
import { deleteApp, initializeApp } from 'firebase/app';
import { makeFeatureFlags } from '../src/__tests__/helpers/featureFlagFixtures';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  linkWithCredential,
  signInAnonymously,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
} from 'firebase/functions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Expense } from '../src/domain/types';
import { createFirebaseRepository, type FirebaseEnvConfig } from '../src/sync/firebaseRepository';
import { SyncEngineError, type TripRepository } from '../src/sync/types';

const PROJECT_ID = 'demo-rozdelmudro';
const EMULATOR_CONFIG: FirebaseEnvConfig = {
  apiKey: 'demo-emulator-api-key',
  projectId: PROJECT_ID,
  authDomain: `${PROJECT_ID}.firebaseapp.com`,
  region: 'europe-west6',
  useEmulator: true,
};

const ALLOWLISTED_SYNTHETIC_IBAN = 'DE89370400440532013000';

async function resetEmulatorState(): Promise<void> {
  for (const url of [
    `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/accounts`,
  ]) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(`Emulator reset failed for ${url}: HTTP ${res.status}`);
    }
  }
}

async function setPlatformAdminUidsAsOwner(adminUids: string[]): Promise<void> {
  const res = await fetch(
    `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/platformAdmin`,
    {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          adminUids: {
            arrayValue: {
              values: adminUids.map((uid) => ({ stringValue: uid })),
            },
          },
        },
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to write _secrets/platformAdmin: HTTP ${res.status}`);
  }
}

async function markEmailVerifiedInAuthEmulator(uid: string): Promise<void> {
  const res = await fetch(
    `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ localId: uid, emailVerified: true }),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to verify email in Auth Emulator: HTTP ${res.status}`);
  }
}

async function clickLatestVerificationOobLink(email: string): Promise<void> {
  const res = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  if (!res.ok) {
    throw new Error(`Failed to read Auth Emulator oobCodes: HTTP ${res.status}`);
  }
  const body = (await res.json()) as {
    oobCodes?: Array<{ email?: string; requestType?: string; oobLink?: string }>;
  };
  const matching = (body.oobCodes ?? [])
    .filter((c) => c.email === email && c.requestType === 'VERIFY_EMAIL' && c.oobLink)
    .pop();
  if (!matching?.oobLink) {
    throw new Error(`No VERIFY_EMAIL oobLink found in Auth Emulator for ${email}`);
  }
  const clickRes = await fetch(matching.oobLink);
  if (!clickRes.ok) {
    throw new Error(`Clicking oobLink failed with HTTP ${clickRes.status}`);
  }
}

async function readRawFirestoreDocAsOwner(docPath: string): Promise<Record<string, unknown>> {
  const res = await fetch(
    `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}`,
    {
      headers: { Authorization: 'Bearer owner' },
    },
  );
  if (!res.ok) {
    throw new Error(`Failed reading ${docPath} as owner: HTTP ${res.status}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

describe('Real Firebase Emulator Suite Integration (Auth :9099 + Firestore Rules :8080 + Functions v2 :5001)', () => {
  let activeRepo: TripRepository | null = null;

  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await resetEmulatorState();
  });

  afterEach(async () => {
    if (activeRepo) {
      await activeRepo.wipeAndSignOut();
      activeRepo = null;
    }
  });

  it('enforces real CEL firestore.rules blocking direct trip creation, _secrets access, raw emails in users/{uid}, and Trip Admin IBAN overwrites', async () => {
    // 1. Seed a real trip via Platform Admin + join a 2nd claimed member so we can test cross-member IBAN rules
    const repo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = repo;

    const adminStatus = await repo.getAccountStatus();
    await setPlatformAdminUidsAsOwner([adminStatus.uid]);

    const createdOutcome = await repo.submitTripCreation!({
      name: 'Security Rules Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    expect(createdOutcome.kind).toBe('created');
    if (createdOutcome.kind !== 'created') throw new Error('Expected immediate creation');
    const seedTrip = createdOutcome.result;
    const adminUid = adminStatus.uid;
    await repo.wipeAndSignOut();

    // Claim "Martin" as a separate member UID
    const memberRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = memberRepo;
    const preview = await memberRepo.previewInvite(seedTrip.trip.id, seedTrip.inviteSecret);
    const martinSlot = preview.members.find((m) => m.nickname === 'Martin')!;
    await memberRepo.joinTrip({
      tripId: seedTrip.trip.id,
      inviteSecret: seedTrip.inviteSecret,
      memberId: martinSlot.id,
    });
    await memberRepo.wipeAndSignOut();
    activeRepo = null;

    // 2. Open an unprivileged raw client SDK connected to the real Firestore Emulator
    const rawApp = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        projectId: PROJECT_ID,
      },
      'raw-adversarial-client',
    );
    const rawAuth = getAuth(rawApp);
    connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const rawDb = getFirestore(rawApp);
    connectFirestoreEmulator(rawDb, '127.0.0.1', 8080);

    try {
      const attackerCred = await signInAnonymously(rawAuth);
      const attackerUid = attackerCred.user.uid;
      const nowIso = new Date().toISOString();

      // (a) Direct client creation on /trips/{tripId} is strictly denied
      await expect(
        setDoc(doc(rawDb, 'trips', 'forged_trip_1'), {
          id: 'forged_trip_1',
          name: 'Forged',
          baseCurrency: 'EUR',
          isSettled: false,
          adminUids: [attackerUid],
          allowedUids: [attackerUid],
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (b) Client read & write on /_secrets/platformAdmin and /trips/{id}/_secrets/invite are strictly denied
      await expect(getDoc(doc(rawDb, '_secrets', 'platformAdmin'))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(
        setDoc(doc(rawDb, '_secrets', 'platformAdmin'), { adminUids: [attackerUid] }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        getDoc(doc(rawDb, 'trips', seedTrip.trip.id, '_secrets', 'invite')),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (c) Direct client write on /tripRequests/{id} is strictly denied
      await expect(
        setDoc(doc(rawDb, 'tripRequests', 'forged_req_1'), {
          id: 'forged_req_1',
          requesterUid: attackerUid,
          status: 'approved',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (d) Writing raw `email` into /users/{uid} is strictly denied by CEL schema rules
      await expect(
        setDoc(doc(rawDb, 'users', attackerUid), {
          uid: attackerUid,
          email: 'user@example.com',
          displayName: 'Attacker',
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
          joinedTripIds: [],
          fcmTokens: {},
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (e) Even the Trip Admin (`adminUid`) is blocked by firestore.rules from writing another claimed member's IBAN!
      await setPlatformAdminUidsAsOwner([adminUid, attackerUid]);
      // Add attackerUid as a Trip Admin via owner REST patch so we test Trip Admin vs claimed member IBAN rule directly
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${seedTrip.trip.id}?updateMask.fieldPaths=adminUids&updateMask.fieldPaths=allowedUids`,
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer owner',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: {
              adminUids: {
                arrayValue: {
                  values: [{ stringValue: adminUid }, { stringValue: attackerUid }],
                },
              },
              allowedUids: {
                arrayValue: {
                  values: [{ stringValue: adminUid }, { stringValue: attackerUid }],
                },
              },
            },
          }),
        },
      );

      await expect(
        setDoc(doc(rawDb, 'trips', seedTrip.trip.id, 'paymentProfiles', martinSlot.id), {
          memberId: martinSlot.id,
          iban: ALLOWLISTED_SYNTHETIC_IBAN,
          holderName: 'Hijacked Holder',
          configuredByOwner: true,
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
    } finally {
      await deleteApp(rawApp);
    }
  });

  it('executes full 4-stage tripCreationGate, live Auth email lookup (zero Firestore email), PIN lock, and Outbox conflict detection end-to-end', async () => {
    // --- 1. Bootstrap Platform Admin (`admin@example.com`) & create seed trip ---
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;

    const adminLinked = await adminRepo.linkEmailAccount(
      'admin@example.com',
      'admin-bezpecne-heslo-14',
    );
    await markEmailVerifiedInAuthEmulator(adminLinked.uid);
    await adminRepo.refreshAccountVerification!();
    await setPlatformAdminUidsAsOwner([adminLinked.uid]);

    const seedOutcome = await adminRepo.submitTripCreation!({
      name: 'Lyžovačka Tatry',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    expect(seedOutcome.kind).toBe('created');
    if (seedOutcome.kind !== 'created') throw new Error('Expected Platform Admin instant create');
    const seedTrip = seedOutcome.result;
    await adminRepo.wipeAndSignOut();

    // --- 2. Stranger -> Stage 1 blocked -> joins "Lyžovačka Tatry" -> Stage 2a -> Stage 2b (real oobLink!) -> Stage 3 ---
    const memberRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = memberRepo;

    // Stage 1: Zero joined trips + anonymous -> blocked
    await expect(
      memberRepo.submitTripCreation!({
        name: 'Blocked Stranger Trip',
        baseCurrency: 'EUR',
        creatorNickname: 'Stranger',
        initialMemberNames: [],
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_LINK_REQUIRED' } satisfies Partial<SyncEngineError>);

    // Join seed trip via real Cloud Functions `previewInvite` + `joinTrip`
    const preview = await memberRepo.previewInvite(seedTrip.trip.id, seedTrip.inviteSecret);
    const martinSlot = preview.members.find((m) => m.nickname === 'Martin')!;
    await memberRepo.joinTrip({
      tripId: seedTrip.trip.id,
      inviteSecret: seedTrip.inviteSecret,
      memberId: martinSlot.id,
    });

    // Stage 2a: Member of 1 trip, still anonymous -> blocked with EMAIL_LINK_REQUIRED
    await expect(
      memberRepo.submitTripCreation!({
        name: 'Chata Orava',
        baseCurrency: 'EUR',
        creatorNickname: 'Martin',
        initialMemberNames: ['Eva'],
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_LINK_REQUIRED' } satisfies Partial<SyncEngineError>);

    // Link email (`martin@example.com`) -> sends real verification oobCode in Auth Emulator
    const martinLinked = await memberRepo.linkEmailAccount(
      'martin@example.com',
      'martin-bezpecne-heslo-14',
    );
    expect(martinLinked.emailVerified).toBe(false);

    // Stage 2b: Linked but unverified -> blocked with EMAIL_NOT_VERIFIED
    await expect(
      memberRepo.submitTripCreation!({
        name: 'Chata Orava',
        baseCurrency: 'EUR',
        creatorNickname: 'Martin',
        initialMemberNames: ['Eva'],
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' } satisfies Partial<SyncEngineError>);

    // Click the real verification oobLink generated in Firebase Auth Emulator -> refresh token!
    await clickLatestVerificationOobLink('martin@example.com');
    const verifiedStatus = await memberRepo.refreshAccountVerification!();
    expect(verifiedStatus.emailVerified).toBe(true);

    // Stage 3: Verified member submits pending request
    const pendingOutcome = await memberRepo.submitTripCreation!({
      name: 'Chata Orava',
      baseCurrency: 'EUR',
      creatorNickname: 'Martin',
      initialMemberNames: ['Eva', 'Filip'],
    });
    expect(pendingOutcome.kind).toBe('pending');
    if (pendingOutcome.kind !== 'pending') throw new Error('Expected pending request');
    const reqId = pendingOutcome.request.id;

    // Verify ZERO email stored in raw Firestore `users/{uid}` and `tripRequests/{reqId}` documents!
    const rawUserDoc = await readRawFirestoreDocAsOwner(`users/${martinLinked.uid}`);
    const rawReqDoc = await readRawFirestoreDocAsOwner(`tripRequests/${reqId}`);
    expect(JSON.stringify(rawUserDoc)).not.toContain('martin@example.com');
    expect(JSON.stringify(rawReqDoc)).not.toContain('martin@example.com');

    await memberRepo.wipeAndSignOut();

    // --- 3. Platform Admin signs back in -> sees live Auth email `martin@example.com` -> Approves! ---
    const adminReviewRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminReviewRepo;
    await adminReviewRepo.linkEmailAccount('admin@example.com', 'admin-bezpecne-heslo-14');

    const adminList = await adminReviewRepo.listAdminTripRequests!({ force: true });
    expect(adminList.isPlatformAdmin).toBe(true);
    expect(adminList.requests).toHaveLength(1);
    expect(adminList.requests[0]!.tripName).toBe('Chata Orava');
    expect(adminList.requests[0]!.requesterEmail).toBe('martin@example.com');
    expect(adminList.requests[0]!.requesterEmailVerified).toBe(true);

    const reviewRes = await adminReviewRepo.reviewTripRequest!(reqId, 'approve');
    expect(reviewRes.approvedTripId).toBeTruthy();

    // Platform Admin MUST NOT be added to approved trip's allowedUids
    const adminTrips = await adminReviewRepo.listJoinedTrips();
    expect(adminTrips.map((t) => t.trip.name)).toEqual(['Lyžovačka Tatry']);
    await adminReviewRepo.wipeAndSignOut();

    // --- 4. Approved Creator (`martin@example.com`) generates invite link, sets PIN, commits expense & detects conflict ---
    const creatorRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = creatorRepo;
    await creatorRepo.linkEmailAccount('martin@example.com', 'martin-bezpecne-heslo-14');

    const approvedTripId = reviewRes.approvedTripId!;
    const rotated = await creatorRepo.rotateInviteSecret(approvedTripId);
    expect(rotated.inviteUrl).toContain(`#/t/${approvedTripId}?k=`);

    const ws = await creatorRepo.getTripWorkspace(approvedTripId);
    const myMemberId = ws.myMemberId!;

    // Set & verify 4-digit PBKDF2 PIN via real `verifyOrSetPin` Cloud Function
    const setPinRes = await creatorRepo.setOrVerifyMemberPin({
      tripId: approvedTripId,
      memberId: myMemberId,
      pin: '2580',
      mode: 'set',
    });
    expect(setPinRes.ok).toBe(true);

    await expect(
      creatorRepo.setOrVerifyMemberPin({
        tripId: approvedTripId,
        memberId: myMemberId,
        pin: '9999',
        mode: 'verify-claim',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PIN' } satisfies Partial<SyncEngineError>);

    // Commit a real Firestore transactional expense (`revision: 1`)
    const nowIso = new Date().toISOString();
    const baseExpense: Expense = {
      id: 'exp_orava_groceries',
      tripId: approvedTripId,
      type: 'expense',
      description: 'Potraviny na chatu',
      payerMemberId: myMemberId,
      originalAmountMinor: 6000,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 6000,
      splitMode: 'equal',
      splitInputs: Object.fromEntries(ws.members.map((m) => [m.id, 1])),
      splitsBaseMinorUnits: Object.fromEntries(ws.members.map((m) => [m.id, 2000])),
      expenseDate: '2026-12-02',
      revision: 1,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdByMemberId: myMemberId,
      createdByUid: martinLinked.uid,
      updatedByMemberId: myMemberId,
      updatedByUid: martinLinked.uid,
      isDeleted: false,
    };

    const createCommit = await creatorRepo.commitOutboxMutationTransaction({
      opId: 'op_create_1',
      tripId: approvedTripId,
      expenseId: baseExpense.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: baseExpense,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: nowIso,
    });
    expect(createCommit.status).toBe('committed');

    // Simulate a concurrent revision 2 on the server, then verify stale baseRevision=1 yields `conflict`!
    await creatorRepo.commitOutboxMutationTransaction({
      opId: 'op_update_rev2',
      tripId: approvedTripId,
      expenseId: baseExpense.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: baseExpense,
      proposedExpense: {
        ...baseExpense,
        description: 'Potraviny + nápoje',
        revision: 2,
      },
      status: 'queued',
      retryCount: 0,
      queuedAtIso: nowIso,
    });

    const staleAttempt = await creatorRepo.commitOutboxMutationTransaction({
      opId: 'op_stale_offline_edit',
      tripId: approvedTripId,
      expenseId: baseExpense.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: baseExpense,
      proposedExpense: {
        ...baseExpense,
        description: 'Potraviny (offline zmena)',
        revision: 2,
      },
      status: 'queued',
      retryCount: 0,
      queuedAtIso: nowIso,
    });
    expect(staleAttempt.status).toBe('conflict');
    if (staleAttempt.status === 'conflict') {
      expect(staleAttempt.serverExpense.revision).toBe(2);
      expect(staleAttempt.serverExpense.description).toBe('Potraviny + nápoje');
    }
  });

  it('deduplicates concurrent startup Auth calls into a single anonymous UID and preserves verified email sessions', async () => {
    const repo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = repo;

    // Fire 6 concurrent repository calls on a cold unauthenticated runtime (simulating startup + StrictMode + previewInvite)
    const [acct1, acct2, trips1, trips2, tpl, prefs] = await Promise.all([
      repo.getAccountStatus(),
      repo.getAccountStatus(),
      repo.listJoinedTrips(),
      repo.listJoinedTrips(),
      repo.getSavedPaymentTemplate!(),
      repo.getNotificationPreferences!(),
    ]);

    expect(acct1.uid).toBeTruthy();
    expect(acct1.uid).toBe(acct2.uid);
    expect(trips1).toEqual([]);
    expect(trips2).toEqual([]);
    expect(tpl).toEqual({});
    expect(prefs.addedInvolvingMe).toBe(true);

    // Confirm only 1 anonymous account was minted in the Auth Emulator (zero parallel signInAnonymously race!)
    const queryRes = await fetch(
      `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:query`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer owner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ returnUserInfo: true }),
      },
    );
    const queryBody = (await queryRes.json()) as { userInfo?: Array<{ localId: string }> };
    expect(queryBody.userInfo ?? []).toHaveLength(1);
    expect(queryBody.userInfo?.[0]?.localId).toBe(acct1.uid);

    // Upgrade to verified email, then create a fresh repository wrapper simulating hot-reload / re-check
    const linked = await repo.linkEmailAccount('user@example.com', 'member-bezpecne-heslo-14');
    await markEmailVerifiedInAuthEmulator(linked.uid);
    const verified = await repo.refreshAccountVerification!();
    expect(verified.isAnonymous).toBe(false);
    expect(verified.emailVerified).toBe(true);

    const reloadedRepo = createFirebaseRepository(EMULATOR_CONFIG);
    const afterReloadStatus = await reloadedRepo.getAccountStatus();
    expect(afterReloadStatus.uid).toBe(linked.uid);
    expect(afterReloadStatus.isAnonymous).toBe(false);
    expect(afterReloadStatus.emailVerified).toBe(true);
  });

  // =========================================================================
  // Phase 3 Adversarial Real-Emulator Security Matrix (10 Attack Vectors)
  // =========================================================================

  it('Adversarial #1, #5, #6: blocks cross-owner mergeMembers IBAN hijack, single-UID multi-slot squatting, and Admin direct isLocked/allowedUids bypasses', async () => {
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    const adminStatus = await adminRepo.getAccountStatus();
    await setPlatformAdminUidsAsOwner([adminStatus.uid]);

    const created = await adminRepo.submitTripCreation!({
      name: 'Adversarial Merge & Squat Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Eva', 'Martin Dup'],
    });
    if (created.kind !== 'created') throw new Error('Expected created');
    const { trip, inviteSecret, myMemberId: adamId } = created.result;
    const wsInit = await adminRepo.getTripWorkspace(trip.id);
    const martinSlot = wsInit.members.find((m) => m.nickname === 'Martin')!;
    const evaSlot = wsInit.members.find((m) => m.nickname === 'Eva')!;
    const martinDupSlot = wsInit.members.find((m) => m.nickname === 'Martin Dup')!;
    await adminRepo.wipeAndSignOut();

    // Martin joins, sets PIN + IBAN, and attempts multi-slot squatting onto Eva (must FAIL!)
    const martinRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = martinRepo;
    await martinRepo.joinTrip({ tripId: trip.id, inviteSecret, memberId: martinSlot.id });
    await martinRepo.setOrVerifyMemberPin({
      tripId: trip.id,
      memberId: martinSlot.id,
      mode: 'set',
      pin: '2580',
    });
    await martinRepo.savePaymentProfile(trip.id, martinSlot.id, {
      iban: ALLOWLISTED_SYNTHETIC_IBAN,
      holderName: 'Martin Real',
    });

    // Attack #5a: Martin tries claiming a second slot (Eva) via joinTrip -> REJECTED!
    await expect(
      martinRepo.joinTrip({ tripId: trip.id, inviteSecret, memberId: evaSlot.id }),
    ).rejects.toThrow();

    // Attack #5b: Martin tries creating a new member slot via joinTrip -> REJECTED!
    await expect(
      martinRepo.joinTrip({ tripId: trip.id, inviteSecret, newNickname: 'Squat Clone' }),
    ).rejects.toThrow();

    // Record a settlement between Martin and unclaimed Martin Dup so we verify intra-pair merge cleanup too
    const nowIso = new Date().toISOString();
    const martinUid = (await martinRepo.getAccountStatus()).uid;
    const intraSettlement: Expense = {
      id: 'exp_intra_settle',
      tripId: trip.id,
      type: 'settlement',
      description: 'Settlement',
      payerMemberId: martinSlot.id,
      originalAmountMinor: 1500,
      originalCurrency: 'EUR',
      fxRateToBase: 1,
      fxRateSource: 'same-currency',
      baseAmountMinor: 1500,
      splitMode: 'exact',
      splitInputs: { [martinDupSlot.id]: 1500 },
      splitsBaseMinorUnits: { [martinDupSlot.id]: 1500 },
      expenseDate: '2026-12-03',
      revision: 1,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdByMemberId: martinSlot.id,
      createdByUid: martinUid,
      updatedByMemberId: martinSlot.id,
      updatedByUid: martinUid,
      isDeleted: false,
    };
    const settleCommit = await martinRepo.commitOutboxMutationTransaction({
      opId: 'op_intra_settle',
      tripId: trip.id,
      expenseId: intraSettlement.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: intraSettlement,
      status: 'queued',
      retryCount: 0,
      queuedAtIso: nowIso,
    });
    expect(settleCommit.status).toBe('committed');
    await martinRepo.wipeAndSignOut();
    activeRepo = null;

    // Now test as a raw Trip Admin client directly against :8080 and :5001
    const rawApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-admin-adversarial',
    );
    const rawAuth = getAuth(rawApp);
    connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const rawDb = getFirestore(rawApp);
    connectFirestoreEmulator(rawDb, '127.0.0.1', 8080);

    try {
      const admin2Cred = await createUserWithEmailAndPassword(
        rawAuth,
        'coadmin@example.com',
        'coadmin-bezpecne-heslo-14',
      );
      const admin2Uid = admin2Cred.user.uid;
      // Grant admin2Uid admin on the trip via owner patch so we test Trip Admin attack paths
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}?updateMask.fieldPaths=adminUids&updateMask.fieldPaths=allowedUids`,
        {
          method: 'PATCH',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              adminUids: {
                arrayValue: { values: [{ stringValue: adminStatus.uid }, { stringValue: admin2Uid }] },
              },
              allowedUids: {
                arrayValue: {
                  values: [
                    { stringValue: adminStatus.uid },
                    { stringValue: martinUid },
                    { stringValue: admin2Uid },
                  ],
                },
              },
            },
          }),
        },
      );
      // Seed an admin2-claimed member slot via owner patch
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}/members/m_admin_dummy`,
        {
          method: 'PATCH',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              id: { stringValue: 'm_admin_dummy' },
              nickname: { stringValue: 'Admin Dummy' },
              claimedByUids: { arrayValue: { values: [{ stringValue: admin2Uid }] } },
              protectionMode: { stringValue: 'open' },
              accountOwnerUid: { nullValue: null },
              isLocked: { booleanValue: false },
              isArchived: { booleanValue: false },
              createdAtIso: { stringValue: nowIso },
            },
          }),
        },
      );

      const admin2Token = await admin2Cred.user.getIdToken();

      // Attack #1a (P0 F-005): Trip Admin tries merging admin-claimed dummy into PIN-locked Martin -> REJECTED!
      const mergeHijackRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${admin2Token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: { tripId: trip.id, sourceMemberId: 'm_admin_dummy', targetMemberId: martinSlot.id },
          }),
        },
      );
      expect(mergeHijackRes.ok).toBe(false);
      expect(mergeHijackRes.status).toBeGreaterThanOrEqual(400);
      expect(mergeHijackRes.status).toBeLessThan(500);

      // Verify Martin's paymentProfile is STILL intact and Admin CANNOT write it!
      const martinProfileAfter = await readRawFirestoreDocAsOwner(
        `trips/${trip.id}/paymentProfiles/${martinSlot.id}`,
      );
      expect(JSON.stringify(martinProfileAfter)).toContain(ALLOWLISTED_SYNTHETIC_IBAN);

      // Attack #1b: Merging unclaimed Martin Dup into Martin succeeds & soft-deletes intra-pair settlement cleanly!
      const mergeCleanRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${admin2Token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: { tripId: trip.id, sourceMemberId: martinDupSlot.id, targetMemberId: martinSlot.id },
          }),
        },
      );
      expect(mergeCleanRes.ok).toBe(true);
      const settledAfter = (await readRawFirestoreDocAsOwner(
        `trips/${trip.id}/expenses/exp_intra_settle`,
      )) as { fields?: Record<string, { booleanValue?: boolean; stringValue?: string }> };
      expect(settledAfter.fields?.['isDeleted']?.booleanValue).toBe(true);
      expect(settledAfter.fields?.['payerMemberId']?.stringValue).toBe(martinSlot.id);

      // Attack #6a: Trip Admin tries bypassing admin-reset via direct client updateDoc isLocked = false -> REJECTED!
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id, 'members', martinSlot.id), { isLocked: false }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #6b: Trip Admin tries injecting uninvited UID into trips/{id}.allowedUids -> REJECTED!
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id), {
          allowedUids: [adminStatus.uid, martinUid, admin2Uid, 'u_uninvited_victim'],
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #5c: Direct client create of pre-claimed member -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'members', 'm_preclaimed_evil'), {
          id: 'm_preclaimed_evil',
          nickname: 'Evil',
          claimedByUids: [admin2Uid],
          isLocked: false,
          isArchived: false,
          createdAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #5d: Direct client updateDoc claiming Eva -> REJECTED!
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id, 'members', evaSlot.id), {
          claimedByUids: [admin2Uid],
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Keep adamId referenced for clarity
      expect(adamId).toBeTruthy();
    } finally {
      await deleteApp(rawApp);
    }
  });

  it('Adversarial #2, #3, #4, #7: blocks CEL ../ traversal oracle, 1 MiB bloat/email injection, float-revision bricking, non-slug expenseId, unbounded activity list, and settlement tampering', async () => {
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    const adminStatus = await adminRepo.getAccountStatus();
    await setPlatformAdminUidsAsOwner([adminStatus.uid]);

    const created = await adminRepo.submitTripCreation!({
      name: 'CEL Rules Gauntlet Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Bob', 'Claire'],
    });
    if (created.kind !== 'created') throw new Error('Expected created');
    const { trip, inviteSecret, myMemberId: adamId } = created.result;
    const ws = await adminRepo.getTripWorkspace(trip.id);
    const bobId = ws.members.find((m) => m.nickname === 'Bob')!.id;
    const claireId = ws.members.find((m) => m.nickname === 'Claire')!.id;
    await adminRepo.wipeAndSignOut();

    // Join as Bob via raw Firebase App so we have a real claimed member SDK + ID token
    const rawApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-cel-gauntlet',
    );
    const rawAuth = getAuth(rawApp);
    connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const rawDb = getFirestore(rawApp);
    connectFirestoreEmulator(rawDb, '127.0.0.1', 8080);

    try {
      const bobCred = await signInAnonymously(rawAuth);
      const bobUid = bobCred.user.uid;
      const bobToken = await bobCred.user.getIdToken();

      const joinRes = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { tripId: trip.id, inviteSecret, memberId: bobId } }),
      });
      expect(joinRes.ok).toBe(true);

      const nowIso = new Date().toISOString();
      const validBaseExpense = {
        id: 'exp_valid_1',
        tripId: trip.id,
        type: 'expense',
        description: 'Lunch',
        payerMemberId: bobId,
        originalAmountMinor: 2000,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 2000,
        splitMode: 'equal',
        splitInputs: { [bobId]: 1, [adamId]: 1 },
        splitsBaseMinorUnits: { [bobId]: 1000, [adamId]: 1000 },
        expenseDate: '2026-12-03',
        revision: 1,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        createdByMemberId: bobId,
        createdByUid: bobUid,
        updatedByMemberId: bobId,
        updatedByUid: bobUid,
        isDeleted: false,
      };

      // Attack #2 (F-006): CEL ../ path traversal oracle probing existing _secrets/platformAdmin -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_traversal'), {
          ...validBaseExpense,
          id: 'exp_traversal',
          payerMemberId: '../../../_secrets/platformAdmin',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #4a (F-008a): Non-slug expenseId containing dots (stealth push evasion) -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp.stealth.1'), {
          ...validBaseExpense,
          id: 'exp.stealth.1',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #3a (F-007): Extra undeclared key / email PII in activity & expenses -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'activity', 'act_email_leak'), {
          id: 'act_email_leak',
          tripId: trip.id,
          action: 'expense_created',
          actorMemberId: bobId,
          actorUid: bobUid,
          summaryText: 'Test',
          createdAtIso: nowIso,
          email: 'user@example.com',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'activity', 'act_bloat'), {
          id: 'act_bloat',
          tripId: trip.id,
          action: 'expense_created',
          actorMemberId: bobId,
          actorUid: bobUid,
          summaryText: 'Test',
          createdAtIso: nowIso,
          giantBlob: 'x'.repeat(50_000),
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #3b (F-007): Non-int string value inside splitsBaseMinorUnits -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_str_split'), {
          ...validBaseExpense,
          id: 'exp_str_split',
          splitsBaseMinorUnits: { [bobId]: 'x'.repeat(20_000) },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #3c (F-007): Unbounded activity collection list (no limit <= 200) -> REJECTED; bounded query SUCCEEDS!
      await expect(
        getDocs(collection(rawDb, 'trips', trip.id, 'activity')),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      const boundedAct = await getDocs(
        query(collection(rawDb, 'trips', trip.id, 'activity'), orderBy('createdAtIso', 'desc'), limit(100)),
      );
      expect(boundedAct.docs).toEqual([]);

      // Attack #3d (F-007): Float revision { doubleValue: 1.0 } via Firestore REST API -> REJECTED (403)!
      const floatRevRes = await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}/expenses?documentId=exp_float_rev`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              id: { stringValue: 'exp_float_rev' },
              tripId: { stringValue: trip.id },
              type: { stringValue: 'expense' },
              description: { stringValue: 'Float rev' },
              payerMemberId: { stringValue: bobId },
              originalAmountMinor: { integerValue: '1000' },
              originalCurrency: { stringValue: 'EUR' },
              fxRateToBase: { doubleValue: 1.0 },
              fxRateSource: { stringValue: 'same-currency' },
              baseAmountMinor: { integerValue: '1000' },
              splitMode: { stringValue: 'equal' },
              splitInputs: { mapValue: { fields: { [bobId]: { integerValue: '1' } } } },
              splitsBaseMinorUnits: { mapValue: { fields: { [bobId]: { integerValue: '1000' } } } },
              expenseDate: { stringValue: '2026-12-03' },
              revision: { doubleValue: 1.0 },
              createdAtIso: { stringValue: nowIso },
              updatedAtIso: { stringValue: nowIso },
              createdByMemberId: { stringValue: bobId },
              createdByUid: { stringValue: bobUid },
              updatedByMemberId: { stringValue: bobId },
              updatedByUid: { stringValue: bobUid },
              isDeleted: { booleanValue: false },
            },
          }),
        },
      );
      expect(floatRevRes.status).toBe(403);

      // Attack #7a: Third-party Bob tries recording a settlement between Adam and Claire -> REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_third_party_settle'), {
          ...validBaseExpense,
          id: 'exp_third_party_settle',
          type: 'settlement',
          payerMemberId: adamId,
          splitMode: 'exact',
          splitInputs: { [claireId]: 2000 },
          splitsBaseMinorUnits: { [claireId]: 2000 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Attack #7b: Bob records valid settlement Bob -> Adam, then tries mutating splitMode/originalAmountMinor -> REJECTED!
      const validSettlement = {
        ...validBaseExpense,
        id: 'exp_bob_settle',
        type: 'settlement',
        payerMemberId: bobId,
        splitMode: 'exact',
        splitInputs: { [adamId]: 2000 },
        splitsBaseMinorUnits: { [adamId]: 2000 },
      };
      await setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_bob_settle'), validSettlement);

      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_bob_settle'), {
          revision: 2,
          splitMode: 'equal',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_bob_settle'), {
          revision: 2,
          originalAmountMinor: 9999,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Legitimate soft-delete undo on settlement SUCCEEDS!
      await updateDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_bob_settle'), {
        revision: 2,
        isDeleted: true,
        updatedAtIso: nowIso,
      });

      // Verify unlocked actor attribution spoofing (F-017b): Bob CANNOT attribute an expense to unlocked Adam!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_frame_adam'), {
          ...validBaseExpense,
          id: 'exp_frame_adam',
          createdByMemberId: adamId,
          updatedByMemberId: bobId,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Stress-verify CEL 1,000-expression ceiling + non-negativity + areAll50Nums finite-number guards:
      // (a) Negative splitsBaseMinorUnits summing to baseAmountMinor ({2001, -1}) AND positive float ({1999.5, 0.5}) -> strictly REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_neg_split'), {
          ...validBaseExpense,
          id: 'exp_neg_split',
          originalAmountMinor: 2000,
          baseAmountMinor: 2000,
          splitsBaseMinorUnits: { [bobId]: 2001, [adamId]: -1 },
          splitInputs: { [bobId]: 1, [adamId]: 1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_float_split'), {
          ...validBaseExpense,
          id: 'exp_float_split',
          originalAmountMinor: 2000,
          baseAmountMinor: 2000,
          splitsBaseMinorUnits: { [bobId]: 1999.5, [adamId]: 0.5 },
          splitInputs: { [bobId]: 1, [adamId]: 1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (b) Negative splitInputs in 'equal' mode -> strictly REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_neg_equal_input'), {
          ...validBaseExpense,
          id: 'exp_neg_equal_input',
          splitMode: 'equal',
          splitsBaseMinorUnits: { [bobId]: 2000 },
          splitInputs: { [bobId]: 1, [adamId]: -1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (c) Real `areAll50Nums` execution: integer `shares` {2, 3} and decimal `percentage` {33.33, 66.67} SUCCEED!
      await setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_shares_ok'), {
        ...validBaseExpense,
        id: 'exp_shares_ok',
        splitMode: 'shares',
        originalAmountMinor: 5000,
        baseAmountMinor: 5000,
        splitInputs: { [bobId]: 2, [adamId]: 3 },
        splitsBaseMinorUnits: { [bobId]: 2000, [adamId]: 3000 },
      });
      await setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_pct_ok'), {
        ...validBaseExpense,
        id: 'exp_pct_ok',
        splitMode: 'percentage',
        originalAmountMinor: 3000,
        baseAmountMinor: 3000,
        splitInputs: { [bobId]: 33.33, [adamId]: 66.67 },
        splitsBaseMinorUnits: { [bobId]: 1000, [adamId]: 2000 },
      });

      // (d) Smuggled string blob & IEEE-754 NaN / Infinity inside `splitInputs` -> strictly REJECTED!
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_shares_str_blob'), {
          ...validBaseExpense,
          id: 'exp_shares_str_blob',
          splitMode: 'shares',
          originalAmountMinor: 5000,
          baseAmountMinor: 5000,
          splitInputs: { [bobId]: 2, [adamId]: 'x'.repeat(10_000) },
          splitsBaseMinorUnits: { [bobId]: 2000, [adamId]: 3000 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      for (const badFloat of ['NaN', 'Infinity']) {
        const badFloatRes = await fetch(
          `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}/expenses?documentId=exp_bad_${badFloat}`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fields: {
                id: { stringValue: `exp_bad_${badFloat}` },
                tripId: { stringValue: trip.id },
                type: { stringValue: 'expense' },
                description: { stringValue: 'Bad float' },
                payerMemberId: { stringValue: bobId },
                originalAmountMinor: { integerValue: '2000' },
                originalCurrency: { stringValue: 'EUR' },
                fxRateToBase: { doubleValue: 1.0 },
                fxRateSource: { stringValue: 'same-currency' },
                baseAmountMinor: { integerValue: '2000' },
                splitMode: { stringValue: 'shares' },
                splitInputs: { mapValue: { fields: { [bobId]: { doubleValue: badFloat } } } },
                splitsBaseMinorUnits: { mapValue: { fields: { [bobId]: { integerValue: '2000' } } } },
                expenseDate: { stringValue: '2026-12-03' },
                revision: { integerValue: '1' },
                createdAtIso: { stringValue: nowIso },
                updatedAtIso: { stringValue: nowIso },
                createdByMemberId: { stringValue: bobId },
                createdByUid: { stringValue: bobUid },
                updatedByMemberId: { stringValue: bobId },
                updatedByUid: { stringValue: bobUid },
                isDeleted: { booleanValue: false },
              },
            }),
          },
        );
        expect(badFloatRes.status).toBe(403);
      }

      // (e) 16-key zero-padding bypass regression: padding 14 dummy zero keys to reach n=16 MUST STILL
      // reject mismatched sums ({1, 1, pad_1..14: 0} != 2000) AND float splits ({1999.5, 0.5, pad_1..14: 0})!
      const pad14: Record<string, number> = {};
      for (let i = 1; i <= 14; i += 1) {
        pad14[`pad_${i}`] = 0;
      }
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_pad16_badsum'), {
          ...validBaseExpense,
          id: 'exp_pad16_badsum',
          originalAmountMinor: 2000,
          baseAmountMinor: 2000,
          splitsBaseMinorUnits: { [bobId]: 1, [adamId]: 1, ...pad14 },
          splitInputs: { [bobId]: 1, [adamId]: 1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_pad16_float'), {
          ...validBaseExpense,
          id: 'exp_pad16_float',
          originalAmountMinor: 2000,
          baseAmountMinor: 2000,
          splitsBaseMinorUnits: { [bobId]: 1999.5, [adamId]: 0.5, ...pad14 },
          splitInputs: { [bobId]: 1, [adamId]: 1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (f) Max-size 30-participant `equal` expense create + update SUCCEED under 1,000 CEL expressions,
      // while slot #29 blob, slot #28 negative `-1`, and 31-participant overflow are strictly REJECTED!
      const splits30: Record<string, number> = {};
      const inputs30: Record<string, number> = {};
      for (let i = 0; i < 30; i += 1) {
        const key = i === 0 ? bobId : `m_part_${i}`;
        splits30[key] = 100;
        inputs30[key] = 1;
      }
      await setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_30_members'), {
        ...validBaseExpense,
        id: 'exp_30_members',
        splitMode: 'equal',
        originalAmountMinor: 3000,
        baseAmountMinor: 3000,
        splitsBaseMinorUnits: splits30,
        splitInputs: inputs30,
      });
      await updateDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_30_members'), {
        revision: 2,
        description: '30-member group dinner updated',
        updatedAtIso: nowIso,
      });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_30_blob_slot29'), {
          ...validBaseExpense,
          id: 'exp_30_blob_slot29',
          splitMode: 'equal',
          originalAmountMinor: 3000,
          baseAmountMinor: 3000,
          splitsBaseMinorUnits: { ...splits30, m_part_29: 'x'.repeat(10_000) },
          splitInputs: inputs30,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_30_neg_slot28'), {
          ...validBaseExpense,
          id: 'exp_30_neg_slot28',
          splitMode: 'equal',
          originalAmountMinor: 3000,
          baseAmountMinor: 3000,
          splitsBaseMinorUnits: { ...splits30, [bobId]: 101, m_part_28: -1, m_part_27: 100 },
          splitInputs: inputs30,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_31_overflow'), {
          ...validBaseExpense,
          id: 'exp_31_overflow',
          splitMode: 'equal',
          originalAmountMinor: 3100,
          baseAmountMinor: 3100,
          splitsBaseMinorUnits: { ...splits30, m_part_30: 100 },
          splitInputs: { ...inputs30, m_part_30: 1 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (g) Max-size 20-participant `shares` expense (non-[0,1] weights 2..21 forcing BOTH areAll30IntsSum
      // AND areAll20Nums!) create + full split-modifying update SUCCEED under 1,000 CEL expressions,
      // while a 21-participant `shares` expense is cleanly rejected!
      const splits20: Record<string, number> = {};
      const inputs20: Record<string, number> = {};
      const splits20Updated: Record<string, number> = {};
      const inputs20Updated: Record<string, number> = {};
      for (let i = 0; i < 20; i += 1) {
        const key = i === 0 ? bobId : `m_sh_${i}`;
        splits20[key] = 250;
        inputs20[key] = i + 2;
        splits20Updated[key] = i === 0 ? 260 : i === 1 ? 240 : 250;
        inputs20Updated[key] = i + 3;
      }
      await setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_20_shares'), {
        ...validBaseExpense,
        id: 'exp_20_shares',
        splitMode: 'shares',
        originalAmountMinor: 5000,
        baseAmountMinor: 5000,
        splitsBaseMinorUnits: splits20,
        splitInputs: inputs20,
      });
      await updateDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_20_shares'), {
        revision: 2,
        description: '20-member shares updated',
        splitsBaseMinorUnits: splits20Updated,
        splitInputs: inputs20Updated,
        updatedAtIso: nowIso,
      });
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'expenses', 'exp_21_shares_overflow'), {
          ...validBaseExpense,
          id: 'exp_21_shares_overflow',
          splitMode: 'shares',
          originalAmountMinor: 5250,
          baseAmountMinor: 5250,
          splitsBaseMinorUnits: { ...splits20, m_sh_20: 250 },
          splitInputs: { ...inputs20, m_sh_20: 22 },
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
    } finally {
      await deleteApp(rawApp);
    }
  });

  it('Adversarial #8, #9, #10: enforces PBKDF2 5-attempt lockout with owner isolation, rejects anonymous transfer forgery, and resists raw :5001 HTTP fuzzing', async () => {
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    const adminLinked = await adminRepo.linkEmailAccount(
      'admin@example.com',
      'admin-bezpecne-heslo-14',
    );
    await markEmailVerifiedInAuthEmulator(adminLinked.uid);
    await adminRepo.refreshAccountVerification!();
    await setPlatformAdminUidsAsOwner([adminLinked.uid]);

    const created = await adminRepo.submitTripCreation!({
      name: 'Functions HTTP Gauntlet',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    if (created.kind !== 'created') throw new Error('Expected created');
    const { trip, inviteSecret, myMemberId: adamId } = created.result;

    // Adam locks his own profile with PIN '2580'
    await adminRepo.setOrVerifyMemberPin({
      tripId: trip.id,
      memberId: adamId,
      mode: 'set',
      pin: '2580',
    });

    // Save password-provider ID token to test Attack #9 (non-anonymous prevIdToken forgery)
    const rawApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-http-fuzzer',
    );
    const rawAuth = getAuth(rawApp);
    connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });

    try {
      const attackerCred = await signInAnonymously(rawAuth);
      const attackerToken = await attackerCred.user.getIdToken();

      // Attack #8: Stranger sends 5 invalid PIN claims via raw :5001 HTTP -> locks out stranger on 5th & 6th (even with correct PIN!)
      for (let i = 1; i <= 5; i += 1) {
        const res = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, inviteSecret, memberId: adamId, pin: '0000' },
          }),
        });
        expect(res.ok).toBe(false);
        if (i === 5) {
          expect(res.status).toBe(429);
        }
      }

      // 6th attempt even with CORRECT PIN '2580' MUST stay locked (429 resource-exhausted)!
      const sixthRes = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: { tripId: trip.id, inviteSecret, memberId: adamId, pin: '2580' },
        }),
      });
      expect(sixthRes.status).toBe(429);

      // Owner Isolation (F-013a): Already-claimed owner Adam is NOT DoSed by stranger's lockout and can still rotate his PIN!
      const ownerRotate = await adminRepo.setOrVerifyMemberPin({
        tripId: trip.id,
        memberId: adamId,
        mode: 'set',
        currentPin: '2580',
        pin: '7391',
      });
      expect(ownerRotate.ok).toBe(true);
      expect(ownerRotate.isLocked).toBe(true);

      // Attack #9a: Raw prevUid forgery on mergeMembers -> REJECTED (400)!
      const rawPrevUidRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { prevUid: adminLinked.uid } }),
        },
      );
      expect(rawPrevUidRes.status).toBe(400);

      // Attack #9b: Real password-provider JWT supplied as prevIdToken -> REJECTED (403 permission-denied)!
      const pwApp = initializeApp(
        { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
        'raw-pw-token-client',
      );
      let adminPasswordToken: string;
      try {
        const pwAuth = getAuth(pwApp);
        connectAuthEmulator(pwAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
        const pwCred = await signInWithEmailAndPassword(
          pwAuth,
          'admin@example.com',
          'admin-bezpecne-heslo-14',
        );
        adminPasswordToken = await pwCred.user.getIdToken();
      } finally {
        await deleteApp(pwApp);
      }

      // Attack #9b-1: Anonymous caller attempting transfer-session -> REJECTED (400 failed-precondition EMAIL_LINK_REQUIRED)
      const anonCallerTransferRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { prevIdToken: adminPasswordToken, tripIds: [trip.id] } }),
        },
      );
      expect(anonCallerTransferRes.status).toBe(400);

      // Attack #9b-2: A distinct linked attacker supplying a real password-provider victim JWT as prevIdToken -> REJECTED (403 permission-denied)!
      const linkedAttackerApp = initializeApp(
        { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
        'raw-linked-attacker-client',
      );
      let linkedAttackerToken: string;
      try {
        const linkedAttackerAuth = getAuth(linkedAttackerApp);
        connectAuthEmulator(linkedAttackerAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
        const linkedAttackerCred = await createUserWithEmailAndPassword(
          linkedAttackerAuth,
          'attacker-9b@example.com',
          'attacker-9b-bezpecne-heslo-14',
        );
        linkedAttackerToken = await linkedAttackerCred.user.getIdToken();
      } finally {
        await deleteApp(linkedAttackerApp);
      }

      const pwPrevTokenRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${linkedAttackerToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ data: { prevIdToken: adminPasswordToken, tripIds: [trip.id] } }),
        },
      );
      expect(pwPrevTokenRes.status).toBe(403);

      // Attack #9c (F-009 bypass regression): Disposable anonymous UID joins 'Martin', then Adam (who already
      // owns 'Adam') tries transferring that anon session onto himself -> Martin MUST NOT be claimed by Adam,
      // AND verify-claim on a second PIN-locked member while already claiming another slot is REJECTED!
      const wsBeforeTransfer = await adminRepo.getTripWorkspace(trip.id);
      const martinSlot = wsBeforeTransfer.members.find((m) => m.nickname === 'Martin')!;
      const anonSquatterRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, inviteSecret, memberId: martinSlot.id },
          }),
        },
      );
      expect(anonSquatterRes.ok).toBe(true);

      // Set a PIN FIRST so the member becomes 'pin' (allowed to write paymentProfile), THEN poison Martin's paymentProfile
      const poisonPinRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/verifyOrSetPin`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${attackerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, memberId: martinSlot.id, mode: 'set', pin: '1357' },
          }),
        },
      );
      expect(poisonPinRes.ok).toBe(true);

      const poisonDb = getFirestore(rawApp);
      connectFirestoreEmulator(poisonDb, '127.0.0.1', 8080);
      await setDoc(doc(poisonDb, 'trips', trip.id, 'paymentProfiles', martinSlot.id), {
        memberId: martinSlot.id,
        iban: ALLOWLISTED_SYNTHETIC_IBAN,
        holderName: 'Attacker Poison',
        configuredByOwner: true,
        updatedAtIso: new Date().toISOString(),
      });

      const transferSquatRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminPasswordToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ data: { prevIdToken: attackerToken, tripIds: [trip.id] } }),
        },
      );
      expect(transferSquatRes.ok).toBe(true);
      const martinAfterTransfer = (await readRawFirestoreDocAsOwner(
        `trips/${trip.id}/members/${martinSlot.id}`,
      )) as {
        fields?: {
          claimedByUids?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
          isLocked?: { booleanValue?: boolean };
        };
      };
      const martinClaimsAfter =
        martinAfterTransfer.fields?.claimedByUids?.arrayValue?.values?.map((v) => v.stringValue) ?? [];
      expect(martinClaimsAfter).not.toContain(adminLinked.uid);
      expect(martinClaimsAfter).not.toContain(attackerCred.user.uid);
      expect(martinAfterTransfer.fields?.isLocked?.booleanValue).toBe(false);
      // Verify attacker's poisoned IBAN was wiped when the claim dropped to unclaimed!
      const poisonedProfileRes = await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}/paymentProfiles/${martinSlot.id}`,
        { headers: { Authorization: 'Bearer owner' } },
      );
      expect(poisonedProfileRes.status).toBe(404);

      // Attack #10: Direct :5001 HTTP type-confusion & prototype-key fuzzing across all callables (zero 500 internal!)
      const callables = [
        'previewInvite',
        'joinTrip',
        'verifyOrSetPin',
        'rotateInviteSecret',
        'mergeMembers',
        'manageTripMembers',
        'tripCreationGate',
        'tripCreationGateRead',
        'createTripInvite',
      ];
      const fuzzPayloads: unknown[] = [
        null,
        [],
        'primitive-string',
        { tripId: '..', inviteSecret: 'k'.repeat(300), action: 'review', requestId: '__proto__' },
        { tripId: 'toString', memberId: '../_secrets', action: 'adminList' },
      ];
      for (const fnName of callables) {
        for (const payload of fuzzPayloads) {
          const res = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/${fnName}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${attackerToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ data: payload }),
          });
          // Every fuzzed request must reject cleanly (4xx) or return non-admin empty read — NEVER 500 Internal!
          expect(res.status, `Callable ${fnName} returned 500 on fuzz payload`).toBeLessThan(500);
        }
      }
    } finally {
      await deleteApp(rawApp);
    }
  });

  it('Adversarial #11 (Sprint #2): verifies server-capped manageTripMembers, bounded list queries, _secrets/killSwitch, weak-PIN rejection, squatter claim release, creator adminUids[0] protection, unclaimed activity denial, and rolling 24h trip-request cap', async () => {
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    const adminLinked = await adminRepo.linkEmailAccount(
      'admin@example.com',
      'admin-bezpecne-heslo-14',
    );
    await markEmailVerifiedInAuthEmulator(adminLinked.uid);
    await adminRepo.refreshAccountVerification!();
    await setPlatformAdminUidsAsOwner([adminLinked.uid]);

    const created = await adminRepo.submitTripCreation!({
      name: 'Sprint 2 Gauntlet',
      baseCurrency: 'EUR',
      creatorNickname: 'Creator',
      initialMemberNames: ['Bob', 'Claire'],
    });
    if (created.kind !== 'created') throw new Error('Expected created');
    const { trip, inviteSecret, myMemberId: creatorMemberId } = created.result;
    const ws = await adminRepo.getTripWorkspace(trip.id);
    const bobId = ws.members.find((m) => m.nickname === 'Bob')!.id;
    const claireId = ws.members.find((m) => m.nickname === 'Claire')!.id;

    // P1-3: Weak PIN ('1234') is rejected by live verifyOrSetPin
    await expect(
      adminRepo.setOrVerifyMemberPin({
        tripId: trip.id,
        memberId: creatorMemberId,
        mode: 'set',
        pin: '1234',
      }),
    ).rejects.toThrow();

    await adminRepo.wipeAndSignOut();

    // Join as Bob (verified email member) via real SDK repo to test Option A addTripMember & P3-1 24h cap
    const bobRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = bobRepo;
    // Before joining, a signed-in non-member must be denied by manageTripMembers add-batch
    await expect(
      bobRepo.addTripMembersBatch(trip.id, ['Intruder']),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await bobRepo.joinTrip({ tripId: trip.id, inviteSecret, memberId: bobId });
    const bobLinked = await bobRepo.linkEmailAccount('bob@example.com', 'bob-bezpecne-heslo-14');
    await markEmailVerifiedInAuthEmulator(bobLinked.uid);
    await bobRepo.refreshAccountVerification!();
    const bobSyncRes = await bobRepo.syncAccountClaims!([{ tripId: trip.id, memberId: bobId }]);
    expect(bobSyncRes.results[0]?.status).toBe('upgraded');
    expect(bobSyncRes.results[0]?.protectionMode).toBe('account');

    // P1-1 Option A: Non-admin joined member CAN add a new placeholder via manageTripMembers
    const addedViaCallable = await bobRepo.addTripMember(trip.id, 'Dana');
    expect(addedViaCallable.nickname).toBe('Dana');
    expect(addedViaCallable.claimedByUids).toEqual([]);

    // Live emulator integration for manageTripMembers action: 'add-batch'
    // Reuses live active member ('Dana'), creates new slots atomically, and writes scrubbed members_added activity
    const batchRes = await bobRepo.addTripMembersBatch(trip.id, ['Dana', 'Eva', 'Filip']);
    expect(batchRes.addedMembers.map((m) => m.nickname)).toEqual(['Eva', 'Filip']);
    expect(batchRes.addedMembers.every((m) => m.protectionMode === 'open')).toBe(true);
    expect(batchRes.existingMatchedMembers.map((m) => m.id)).toEqual([addedViaCallable.id]);
    const wsAfterBatch = await bobRepo.getTripWorkspace(trip.id, {
      bypassLedgerCache: true,
      includeActivity: true,
    });
    const batchActivity = wsAfterBatch.activity.find((a) => a.action === 'members_added');
    expect(batchActivity?.summaryText).toBe('Eva, Filip');
    expect(batchActivity?.actorMemberId).toBe(bobId);

    // Save Bob's IBAN & PIN so we can prove Trip Admin releaseMemberClaim wipes both cleanly
    await bobRepo.savePaymentProfile(trip.id, bobId, {
      iban: ALLOWLISTED_SYNTHETIC_IBAN,
      holderName: 'Bob Squatter',
    });
    await bobRepo.setOrVerifyMemberPin({
      tripId: trip.id,
      memberId: bobId,
      mode: 'set',
      pin: '4829',
    });

    // P3-1: Submit -> cancel loop is soft-cancelled and blocked on the 4th attempt within 24h
    for (let i = 1; i <= 3; i += 1) {
      const sub = await bobRepo.submitTripCreation!({
        name: `Spam Loop ${i}`,
        baseCurrency: 'EUR',
        creatorNickname: 'Bob',
        initialMemberNames: [],
      });
      expect(sub.kind).toBe('pending');
      if (sub.kind === 'pending') {
        await bobRepo.cancelTripRequest!(sub.request.id);
      }
    }
    await expect(
      bobRepo.submitTripCreation!({
        name: 'Spam Loop 4',
        baseCurrency: 'EUR',
        creatorNickname: 'Bob',
        initialMemberNames: [],
      }),
    ).rejects.toThrow();

    await bobRepo.wipeAndSignOut();
    activeRepo = null;

    // Raw client checks as Bob (promoted to co-admin via owner patch for P3-5 tests)
    const rawApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-sprint2-gauntlet',
    );
    const rawAuth = getAuth(rawApp);
    connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const rawDb = getFirestore(rawApp);
    connectFirestoreEmulator(rawDb, '127.0.0.1', 8080);

    try {
      const bobCred = await signInWithEmailAndPassword(
        rawAuth,
        'bob@example.com',
        'bob-bezpecne-heslo-14',
      );
      const bobUid = bobCred.user.uid;
      const nowIso = new Date().toISOString();

      // P1-1: Direct client setDoc on /trips/{id}/members/{id} is DENIED
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'members', 'm_direct_spam'), {
          id: 'm_direct_spam',
          nickname: 'Direct Spam',
          claimedByUids: [],
          isLocked: false,
          isArchived: false,
          createdAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // P1-2: Unbounded list queries on members & expenses are DENIED; bounded queries SUCCEED
      await expect(getDocs(collection(rawDb, 'trips', trip.id, 'members'))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(getDocs(collection(rawDb, 'trips', trip.id, 'expenses'))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      const boundedMembers = await getDocs(
        query(collection(rawDb, 'trips', trip.id, 'members'), limit(60)),
      );
      expect(boundedMembers.docs.length).toBeGreaterThanOrEqual(4);

      // P2-5: Activity attribution to unclaimed member Claire is DENIED
      await expect(
        setDoc(doc(rawDb, 'trips', trip.id, 'activity', 'act_unclaimed_spoof'), {
          id: 'act_unclaimed_spoof',
          tripId: trip.id,
          action: 'expense_created',
          actorMemberId: claireId,
          actorUid: bobUid,
          summaryText: 'Spoofed unclaimed',
          createdAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Promote Bob to co-admin via owner patch and test P3-5 creator adminUids[0] demotion protection
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/trips/${trip.id}?updateMask.fieldPaths=adminUids`,
        {
          method: 'PATCH',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              adminUids: {
                arrayValue: {
                  values: [{ stringValue: adminLinked.uid }, { stringValue: bobUid }],
                },
              },
            },
          }),
        },
      );
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id), {
          adminUids: [bobUid],
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // P2-1: Two-write adminUids reorder ([creator, bob] -> [bob, creator]) MUST ALSO be denied!
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id), {
          adminUids: [bobUid, adminLinked.uid],
          updatedAtIso: nowIso,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // P2-3 + P3-5: Co-admin Bob CANNOT release Creator's claim via manageTripMembers
      const bobToken = await bobCred.user.getIdToken();
      const evictCreatorRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/manageTripMembers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { action: 'release-claim', tripId: trip.id, memberId: creatorMemberId },
          }),
        },
      );
      expect(evictCreatorRes.status).toBe(403);

      // Sprint #4 (P3-2): Co-admin Bob CANNOT archive Creator, admin-reset Creator PIN, or merge Creator as source!
      await expect(
        updateDoc(doc(rawDb, 'trips', trip.id, 'members', creatorMemberId), {
          isArchived: true,
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      const resetCreatorPinRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/verifyOrSetPin`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, memberId: creatorMemberId, mode: 'admin-reset' },
          }),
        },
      );
      expect(resetCreatorPinRes.status).toBe(403);

      const mergeCreatorRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/mergeMembers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, sourceMemberId: creatorMemberId, targetMemberId: bobId },
          }),
        },
      );
      expect(mergeCreatorRes.status).toBe(403);

      // P1-2: Seeding _secrets/killSwitch immediately blocks Firestore client reads!
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/killSwitch`,
        {
          method: 'PATCH',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: { enabled: { booleanValue: true } } }),
        },
      );
      await expect(getDoc(doc(rawDb, 'trips', trip.id))).rejects.toMatchObject({
        code: 'permission-denied',
      });

      // Deleting _secrets/killSwitch restores client reads immediately!
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/killSwitch`,
        { method: 'DELETE', headers: { Authorization: 'Bearer owner' } },
      );
      const restoredSnap = await getDoc(doc(rawDb, 'trips', trip.id));
      expect(restoredSnap.exists()).toBe(true);
    } finally {
      await deleteApp(rawApp);
    }

    // P2-3 (Sprint #3): Real admin renameMember (on another member Claire) & saveSubgroup (caller NOT first member) SUCCEED cleanly!
    const creatorRepo2 = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = creatorRepo2;
    await creatorRepo2.linkEmailAccount('admin@example.com', 'admin-bezpecne-heslo-14');
    const renamedClaire = await creatorRepo2.renameMember(trip.id, claireId, 'Klára');
    expect(renamedClaire.nickname).toBe('Klára');
    const savedSubgroup = await creatorRepo2.saveSubgroup(trip.id, {
      name: 'Auto 1',
      memberIds: [claireId, bobId, creatorMemberId],
    });
    expect(savedSubgroup.name).toBe('Auto 1');

    // A8: Original creator Admin evicts Bob's claim cleanly via repository.releaseMemberClaim -> revokes allowedUids & joinedTripIds
    // without silently breaking the active group invite link; explicit rotateInviteSecret invalidates old links.
    const releaseRes = await creatorRepo2.releaseMemberClaim!(trip.id, bobId);
    expect(releaseRes.member.claimedByUids).toEqual([]);
    expect(releaseRes.member.isLocked).toBe(false);
    expect(releaseRes.clearedPaymentProfile).toBe(true);
    expect(releaseRes.clearedPin).toBe(true);
    expect(releaseRes.evictedUids).toEqual([bobLinked.uid]);
    expect(releaseRes.rotatedInviteSecret).toBeUndefined();

    const rotatedRes = await creatorRepo2.rotateInviteSecret(trip.id);
    expect(rotatedRes.inviteSecret).not.toBe(inviteSecret);

    // Verify evicted Bob can NO LONGER read the trip, paymentProfiles, OR silently re-join with the old inviteSecret!
    const evictedApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-evicted-bob-check',
    );
    try {
      const evictedAuth = getAuth(evictedApp);
      connectAuthEmulator(evictedAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const evictedDb = getFirestore(evictedApp);
      connectFirestoreEmulator(evictedDb, '127.0.0.1', 8080);
      const evictedCred = await signInWithEmailAndPassword(
        evictedAuth,
        'bob@example.com',
        'bob-bezpecne-heslo-14',
      );
      await expect(getDoc(doc(evictedDb, 'trips', trip.id))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(
        getDocs(query(collection(evictedDb, 'trips', trip.id, 'paymentProfiles'), limit(10))),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      const evictedToken = await evictedCred.user.getIdToken();
      const rejoinOldSecretRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${evictedToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, inviteSecret, memberId: bobId },
          }),
        },
      );
      expect(rejoinOldSecretRes.status).toBe(403);
    } finally {
      await deleteApp(evictedApp);
    }

    // -------------------------------------------------------------------------
    // Split Sign-In vs Create-Account, 5A Shared-PC Merge Consent & updatedAtIso Cache
    // -------------------------------------------------------------------------
    const rotatedSecret = rotatedRes.inviteSecret;
    await creatorRepo2.wipeAndSignOut();

    // 1. Seed a target account (`test@example.com`) on a fresh anonymous session that has NOT joined `trip.id`
    const targetSetupRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = targetSetupRepo;
    const targetLinked = await targetSetupRepo.linkEmailAccount(
      'test@example.com',
      'test-bezpecne-heslo-14',
      { strictCreateOnly: true },
    );
    expect(targetLinked.isAnonymous).toBe(false);
    expect(targetLinked.email).toBe('test@example.com');
    await targetSetupRepo.wipeAndSignOut();

    // 2. Shared-PC guest joins `bobId` (which was just released above!) anonymously, then signs into `test@example.com` and DECLINES merge
    const sharedPcRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = sharedPcRepo;
    const sharedAnonStatus = await sharedPcRepo.getAccountStatus();
    expect(sharedAnonStatus.isAnonymous).toBe(true);

    // Verify `strictCreateOnly: true` rejects existing email with EMAIL_ALREADY_IN_USE without signing out the anonymous user
    await expect(
      sharedPcRepo.linkEmailAccount('test@example.com', 'wrong-fourteen-char-pwd', {
        strictCreateOnly: true,
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_IN_USE' });

    // Verify `signInEmailAccount` with wrong password rejects with INVALID_CREDENTIALS
    await expect(
      sharedPcRepo.signInEmailAccount!('test@example.com', 'wrong-password'),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    // Guest joins `bobId` slot on the shared PC
    await sharedPcRepo.joinTrip({
      tripId: trip.id,
      inviteSecret: rotatedSecret,
      memberId: bobId,
    });
    const capturedSharedToken = await sharedPcRepo.captureAnonymousIdTokenForTransfer!();
    expect(typeof capturedSharedToken).toBe('string');

    // Returning user signs into `test@example.com` and chooses DISCARD (does NOT call transferAnonymousSessionClaims)
    const signedInTarget = await sharedPcRepo.signInEmailAccount!(
      'test@example.com',
      'test-bezpecne-heslo-14',
    );
    expect(signedInTarget.uid).toBe(targetLinked.uid);
    await sharedPcRepo.clearLocalGuestArtifactsOnDiscard!(sharedAnonStatus.uid, [trip.id]);

    // Verify real Cloud Function `mergeMembers` >15m `iat` rejection maps cleanly to `TRANSFER_TOKEN_EXPIRED`
    const tokenParts = capturedSharedToken!.split('.');
    if (tokenParts.length === 3 && tokenParts[1]) {
      const decodedPayload = JSON.parse(
        Buffer.from(tokenParts[1], 'base64url').toString('utf8'),
      ) as Record<string, unknown>;
      const nowSec = Math.floor(Date.now() / 1000);
      const stalePayload = Buffer.from(
        JSON.stringify({
          ...decodedPayload,
          iat: nowSec - 1200,
          auth_time: nowSec - 1200,
          exp: nowSec + 2400,
        }),
        'utf8',
      ).toString('base64url');
      const staleToken = `${tokenParts[0]}.${stalePayload}.${tokenParts[2]}`;
      await expect(
        sharedPcRepo.transferAnonymousSessionClaims!(staleToken, [trip.id]),
      ).rejects.toMatchObject({
        code: 'TRANSFER_TOKEN_EXPIRED',
      });
    }

    const adminVerifyApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      'raw-admin-merge-verify',
    );
    try {
      const adminVerifyAuth = getAuth(adminVerifyApp);
      connectAuthEmulator(adminVerifyAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const adminVerifyDb = getFirestore(adminVerifyApp);
      connectFirestoreEmulator(adminVerifyDb, '127.0.0.1', 8080);
      await signInWithEmailAndPassword(
        adminVerifyAuth,
        'admin@example.com',
        'admin-bezpecne-heslo-14',
      );

      // Verify Firestore `bobId.claimedByUids` still has ONLY the anonymous UID (zero pollution onto `test@example.com`!)
      const bobSnapAfterDiscard = await getDoc(
        doc(adminVerifyDb, 'trips', trip.id, 'members', bobId),
      );
      expect(bobSnapAfterDiscard.data()?.claimedByUids).toEqual([sharedAnonStatus.uid]);
      expect(bobSnapAfterDiscard.data()?.claimedByUids).not.toContain(targetLinked.uid);

      // 3. Now simulate ACCEPT merge using the captured anonymous ID token -> transfers claim cleanly onto `test@example.com` without duplicate members!
      await sharedPcRepo.transferAnonymousSessionClaims!(capturedSharedToken!, [trip.id]);
      const targetTripsAfterMerge = await sharedPcRepo.listJoinedTrips();
      expect(targetTripsAfterMerge.map((t) => t.trip.id)).toContain(trip.id);

      // Second `listJoinedTrips()` hits incremental `trip.updatedAtIso` subcollection cache cleanly and returns identical balances,
      // while `listJoinedTrips({ bypassLedgerCache: true })` (Manual Refresh) forces a fresh subcollection read!
      const cachedTripsAfterMerge = await sharedPcRepo.listJoinedTrips();
      expect(cachedTripsAfterMerge.find((t) => t.trip.id === trip.id)?.expenses.length).toBe(
        targetTripsAfterMerge.find((t) => t.trip.id === trip.id)?.expenses.length,
      );
      const bypassedCacheTrips = await sharedPcRepo.listJoinedTrips({ bypassLedgerCache: true });
      expect(bypassedCacheTrips.find((t) => t.trip.id === trip.id)?.myMemberId).toBe(bobId);

      // Verify `verifyOrSetPin` bumps `trip.updatedAtIso` server-side so passive `listJoinedTrips()` refreshes member `isLocked` state immediately!
      const updatedBeforePin =
        bypassedCacheTrips.find((t) => t.trip.id === trip.id)?.trip.updatedAtIso ?? '';
      await new Promise((r) => setTimeout(r, 15));
      await sharedPcRepo.setOrVerifyMemberPin({
        tripId: trip.id,
        memberId: bobId,
        mode: 'set',
        pin: '7391',
      });
      const passiveAfterPin = await sharedPcRepo.listJoinedTrips();
      const tripAfterPin = passiveAfterPin.find((t) => t.trip.id === trip.id)!;
      expect(tripAfterPin.trip.updatedAtIso > updatedBeforePin).toBe(true);
      expect(tripAfterPin.members.find((m) => m.id === bobId)?.isLocked).toBe(true);

      const bobSnapAfterMerge = await getDoc(
        doc(adminVerifyDb, 'trips', trip.id, 'members', bobId),
      );
      expect(bobSnapAfterMerge.data()?.claimedByUids).toContain(targetLinked.uid);
      const allMembersSnap = await getDocs(
        query(collection(adminVerifyDb, 'trips', trip.id, 'members'), limit(50)),
      );
      expect(allMembersSnap.docs.filter((d) => d.id === bobId)).toHaveLength(1);
    } finally {
      await deleteApp(adminVerifyApp);
    }
  });

  it('7. Branch 3: probeTripVersion, joinTrip auto-profile updatedAtIso bump, D1-A live onSnapshot own-save echo suppression, remote propagation, and wiped-session no-op', async () => {
    // 1. User A signs in as verified Platform Admin and creates a trip
    const repoA = createFirebaseRepository(EMULATOR_CONFIG);
    const statusA = await repoA.linkEmailAccount('admin@example.com', 'admin-bezpecne-heslo-14', {
      strictCreateOnly: true,
    });
    await markEmailVerifiedInAuthEmulator(statusA.uid);
    await setPlatformAdminUidsAsOwner([statusA.uid]);
    await repoA.refreshAccountVerification!();

    const created = await repoA.createTrip({
      name: 'Branch 3 Live Sync Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'AdminA',
      initialMemberNames: ['MemberB'],
    });
    const wsInitial = await repoA.getTripWorkspace(created.trip.id);
    const memberB = wsInitial.members.find((m) => m.nickname === 'MemberB')!;
    expect(memberB).toBeTruthy();

    // 2. Verify probeTripVersion returns fresh server metadata (fromCache: false) matching trip doc
    const initialProbe = await repoA.probeTripVersion!(created.trip.id);
    expect(initialProbe).toEqual({
      exists: true,
      updatedAtIso: wsInitial.trip.updatedAtIso,
      fromCache: false,
    });

    // 3. Attach live D1-A trip listener + own-trip bump observer and verify own-save echo suppression
    const ownBumps = new Set<string>();
    const unsubOwnBumps = repoA.subscribeOwnTripVersionBumps!(({ tripId, updatedAtIso }) => {
      if (tripId === created.trip.id) {
        ownBumps.add(updatedAtIso);
      }
    });
    const observedSnapshots: Array<{ exists: boolean; updatedAtIso: string | null; fromCache: boolean }> =
      [];
    const listenerErrors: SyncEngineError[] = [];
    const unsubLive = repoA.subscribeTripVersion!(
      created.trip.id,
      (ev) => {
        observedSnapshots.push(ev);
      },
      (err) => {
        listenerErrors.push(err);
      },
    );

    const waitForCondition = async (pred: () => boolean, timeoutMs = 6_000): Promise<void> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (pred()) return;
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error('Timed out waiting for Firestore emulator live snapshot condition');
    };

    try {
      await waitForCondition(() =>
        observedSnapshots.some((s) => s.exists && s.updatedAtIso === wsInitial.trip.updatedAtIso),
      );
      expect(listenerErrors).toHaveLength(0);

      // Commit own expense -> ownBumps captures the exact updatedAtIso before/at commit, so every
      // snapshot echo for that own commit is deterministically classified as an own echo (0 remote triggers!)
      let remoteWorkspaceFetchesTriggeredByEcho = 0;
      const ownExpId = 'exp_b3_own_1';
      const nowIso = new Date().toISOString();
      const ownExp: Expense = {
        id: ownExpId,
        tripId: created.trip.id,
        type: 'expense',
        description: 'Vlastný výdavok (echo test)',
        payerMemberId: created.myMemberId,
        originalAmountMinor: 2400,
        originalCurrency: 'EUR',
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 2400,
        splitMode: 'equal',
        splitInputs: { [created.myMemberId]: 1, [memberB.id]: 1 },
        splitsBaseMinorUnits: { [created.myMemberId]: 1200, [memberB.id]: 1200 },
        isDeleted: false,
        expenseDate: '2026-06-25',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        createdByMemberId: created.myMemberId,
        updatedByMemberId: created.myMemberId,
        createdByUid: statusA.uid,
        updatedByUid: statusA.uid,
        revision: 1,
      };
      const commitRes = await repoA.commitOutboxMutationTransaction({
        opId: 'op_b3_own_1',
        tripId: created.trip.id,
        expenseId: ownExpId,
        opType: 'create',
        baseRevision: 0,
        baseSnapshot: null,
        proposedExpense: ownExp,
        status: 'queued',
        retryCount: 0,
        queuedAtIso: nowIso,
      });
      expect(commitRes.status).toBe('committed');

      // Single post-save scoped workspace fetch
      const wsAfterOwnSave = await repoA.getTripWorkspace(created.trip.id, { includeActivity: true });
      expect(wsAfterOwnSave.expenses.some((e) => e.id === ownExpId)).toBe(true);
      const ownTripIso = wsAfterOwnSave.trip.updatedAtIso;
      expect(ownBumps.has(ownTripIso)).toBe(true);

      await waitForCondition(() =>
        observedSnapshots.some((s) => s.updatedAtIso === ownTripIso),
      );
      for (const snap of observedSnapshots) {
        if (
          snap.updatedAtIso &&
          snap.updatedAtIso !== wsInitial.trip.updatedAtIso &&
          !ownBumps.has(snap.updatedAtIso)
        ) {
          remoteWorkspaceFetchesTriggeredByEcho += 1;
        }
      }
      expect(remoteWorkspaceFetchesTriggeredByEcho).toBe(0);

      let remoteBumpIso = '';
      // 4. Remote update performed on a second isolated Firebase app instance propagates live to User A
      const remoteApp = initializeApp(
        {
          apiKey: EMULATOR_CONFIG.apiKey,
          projectId: PROJECT_ID,
          authDomain: EMULATOR_CONFIG.authDomain,
        },
        `b3-remote-peer-${Date.now()}`,
      );
      try {
        const remoteAuth = getAuth(remoteApp);
        connectAuthEmulator(remoteAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
        const remoteDb = getFirestore(remoteApp);
        connectFirestoreEmulator(remoteDb, '127.0.0.1', 8080);

        await signInWithEmailAndPassword(
          remoteAuth,
          'admin@example.com',
          'admin-bezpecne-heslo-14',
        );
        await new Promise((r) => setTimeout(r, 25));
        remoteBumpIso = new Date().toISOString();
        await updateDoc(doc(remoteDb, 'trips', created.trip.id), {
          updatedAtIso: remoteBumpIso,
        });

        // User A's live listener receives the remote updatedAtIso (NOT in ownBumps!)
        await waitForCondition(() =>
          observedSnapshots.some(
            (s) => s.exists && s.updatedAtIso === remoteBumpIso && !s.fromCache,
          ),
        );
        expect(ownBumps.has(remoteBumpIso)).toBe(false);

        const remoteProbe = await repoA.probeTripVersion!(created.trip.id);
        expect(remoteProbe).toEqual({
          exists: true,
          updatedAtIso: remoteBumpIso,
          fromCache: false,
        });
      } finally {
        await deleteApp(remoteApp);
      }
    } finally {
      unsubLive();
      unsubOwnBumps();
    }

    // 5. After wipeAndSignOut, probeTripVersion & subscribeTripVersion fail with AUTH_ERROR
    //    and make ZERO silent anonymous sign-ins!
    await repoA.wipeAndSignOut();
    expect(repoA.getCurrentUid()).toBe('');

    await expect(repoA.probeTripVersion!(created.trip.id)).rejects.toMatchObject({
      code: 'AUTH_ERROR',
    });
    expect(repoA.getCurrentUid()).toBe('');

    const wipedListenerErrors: SyncEngineError[] = [];
    const unsubAfterWipe = repoA.subscribeTripVersion!(
      created.trip.id,
      () => undefined,
      (err) => {
        wipedListenerErrors.push(err);
      },
    );
    unsubAfterWipe();
    expect(wipedListenerErrors).toHaveLength(1);
    expect(wipedListenerErrors[0]?.code).toBe('AUTH_ERROR');
    expect(repoA.getCurrentUid()).toBe('');

    // 6. Verify User B joining with a saved global payment template writes paymentProfile AND bumps trip.updatedAtIso
    const repoB = createFirebaseRepository(EMULATOR_CONFIG);
    await repoB.linkEmailAccount('test@example.com', 'test-bezpecne-heslo-14', {
      strictCreateOnly: true,
    });
    await repoB.saveSavedPaymentTemplate({ iban: ALLOWLISTED_SYNTHETIC_IBAN });
    await new Promise((r) => setTimeout(r, 25));
    await repoB.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: memberB.id,
    });
    const wsAfterJoin = await repoB.getTripWorkspace(created.trip.id);
    expect(wsAfterJoin.paymentProfiles[memberB.id]?.iban).toBe(ALLOWLISTED_SYNTHETIC_IBAN);
    expect(wsAfterJoin.trip.updatedAtIso > wsInitial.trip.updatedAtIso).toBe(true);
    await repoB.wipeAndSignOut();
  });

  it('Adversarial #13 (Feature Flags): enforces appConfig/featureFlags CEL rules, kill-switch read denial, wiped-session zero-anon no-op, and setFeatureFlags live authz/CAS/Zero-PII audit', async () => {
    // 1. Create a verified Platform Admin (email/password) and a regular non-admin visitor
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    await adminRepo.linkEmailAccount('admin@example.com', 'admin-bezpecne-heslo-14', {
      strictCreateOnly: true,
    });
    const adminUid = adminRepo.getCurrentUid();
    await setPlatformAdminUidsAsOwner([adminUid]);

    // Unverified email Platform Admin MUST be rejected by setFeatureFlags (live verified email/password gate)
    await expect(
      adminRepo.setFeatureFlags!({
        flags: makeFeatureFlags(),
        allowUrlOverrides: true,
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('verified email/password'),
    });

    // Verify admin's email in Auth Emulator -> revision 0 -> 1 succeeds!
    await markEmailVerifiedInAuthEmulator(adminUid);
    const rev1 = await adminRepo.setFeatureFlags!({
      flags: makeFeatureFlags(),
      allowUrlOverrides: true,
      expectedRevision: 0,
    });
    expect(rev1.revision).toBe(1);
    expect(rev1.flags).toEqual(makeFeatureFlags());
    expect(rev1.allowUrlOverrides).toBe(true);
    expect(typeof rev1.updatedAtIso).toBe('string');

    // Inspect raw public appConfig/featureFlags -> strictly Zero-PII (no actorUid/updatedBy/email)
    const rawPublicDoc = (await readRawFirestoreDocAsOwner('appConfig/featureFlags')) as {
      fields?: Record<string, unknown>;
    };
    expect(Object.keys(rawPublicDoc.fields ?? {}).sort()).toEqual([
      'allowUrlOverrides',
      'flags',
      'revision',
      'updatedAtIso',
    ]);

    // Inspect server-only _secrets/featureFlagsAudit -> recorded revision 1 with actorUid
    const rawAuditDoc = (await readRawFirestoreDocAsOwner('_secrets/featureFlagsAudit')) as {
      fields?: {
        entries?: { arrayValue?: { values?: Array<{ mapValue?: { fields?: Record<string, { stringValue?: string; integerValue?: string }> } }> } };
      };
    };
    const auditEntries = rawAuditDoc.fields?.entries?.arrayValue?.values ?? [];
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]?.mapValue?.fields?.actorUid?.stringValue).toBe(adminUid);
    expect(auditEntries[0]?.mapValue?.fields?.revision?.integerValue).toBe('1');

    // Stale CAS expectedRevision: 0 when current is 1 -> FLAGS_REVISION_CONFLICT
    await expect(
      adminRepo.setFeatureFlags!({
        flags: makeFeatureFlags({ guestMode: false }),
        allowUrlOverrides: true,
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({ code: 'FLAGS_REVISION_CONFLICT' });

    // Valid CAS expectedRevision: 1 -> revision 2 succeeds!
    const rev2 = await adminRepo.setFeatureFlags!({
      flags: makeFeatureFlags({ guestMode: false, christmasSnow: true }),
      allowUrlOverrides: true,
      expectedRevision: 1,
    });
    expect(rev2.revision).toBe(2);
    expect(rev2.flags).toEqual(makeFeatureFlags({ guestMode: false, christmasSnow: true }));

    // Sign out admin before switching to visitor on the shared default Firebase app instance
    await adminRepo.wipeAndSignOut();
    activeRepo = null;

    // 2. Non-admin (anonymous AND verified email) cannot call setFeatureFlags
    const visitorRepo = createFirebaseRepository(EMULATOR_CONFIG);
    try {
      const anonStatus = await visitorRepo.getAccountStatus();
      expect(anonStatus.uid).not.toBe(adminUid);
      expect(anonStatus.isAnonymous).toBe(true);
      await expect(
        visitorRepo.setFeatureFlags!({
          flags: makeFeatureFlags(),
          allowUrlOverrides: false,
          expectedRevision: 2,
        }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      // Authenticated anonymous visitor reads appConfig/featureFlags cleanly via getFeatureFlags()
      const readByVisitor = await visitorRepo.getFeatureFlags!();
      expect(readByVisitor).not.toBeNull();
      expect(readByVisitor?.config.revision).toBe(2);
      expect(readByVisitor?.config.flags).toEqual(
        makeFeatureFlags({ guestMode: false, christmasSnow: true }),
      );

      // Even a verified email/password non-admin MUST be rejected by _secrets/platformAdmin check
      await visitorRepo.linkEmailAccount('user@example.com', 'visitor-bezpecne-heslo-14', {
        strictCreateOnly: true,
      });
      await markEmailVerifiedInAuthEmulator(visitorRepo.getCurrentUid());
      await expect(
        visitorRepo.setFeatureFlags!({
          flags: makeFeatureFlags(),
          allowUrlOverrides: false,
          expectedRevision: 2,
        }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

      // 3. After wipeAndSignOut, getFeatureFlags() returns null with ZERO silent anonymous sign-ins!
      await visitorRepo.wipeAndSignOut();
      expect(visitorRepo.getCurrentUid()).toBe('');
      const wipedRead = await visitorRepo.getFeatureFlags!();
      expect(wipedRead).toBeNull();
      expect(visitorRepo.getCurrentUid()).toBe('');
    } finally {
      await visitorRepo.wipeAndSignOut();
    }

    // 4. Direct Firestore CEL rules on appConfig/*, _secrets/featureFlagsAudit, and _secrets/killSwitch
    const rawApp = initializeApp(
      {
        apiKey: EMULATOR_CONFIG.apiKey,
        projectId: PROJECT_ID,
        authDomain: EMULATOR_CONFIG.authDomain,
      },
      `ff-cel-rules-${Date.now()}`,
    );
    try {
      const rawAuth = getAuth(rawApp);
      connectAuthEmulator(rawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const rawDb = getFirestore(rawApp);
      connectFirestoreEmulator(rawDb, '127.0.0.1', 8080);

      // Unauthenticated read of appConfig/featureFlags -> denied
      await expect(getDoc(doc(rawDb, 'appConfig', 'featureFlags'))).rejects.toMatchObject({
        code: 'permission-denied',
      });

      // Sign in anonymously -> single-doc get on appConfig/featureFlags succeeds
      await signInAnonymously(rawAuth);
      const allowedSnap = await getDoc(doc(rawDb, 'appConfig', 'featureFlags'));
      expect(allowedSnap.exists()).toBe(true);
      expect(allowedSnap.data()?.revision).toBe(2);

      // List query on appConfig -> denied
      await expect(
        getDocs(query(collection(rawDb, 'appConfig'), limit(1))),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Non-featureFlags doc under appConfig -> denied
      await expect(getDoc(doc(rawDb, 'appConfig', 'otherConfig'))).rejects.toMatchObject({
        code: 'permission-denied',
      });

      // Direct client write to appConfig/featureFlags -> denied
      await expect(
        setDoc(doc(rawDb, 'appConfig', 'featureFlags'), {
          flags: { guestMode: true },
          allowUrlOverrides: true,
          revision: 99,
          updatedAtIso: new Date().toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Direct client read of _secrets/featureFlagsAudit -> denied
      await expect(getDoc(doc(rawDb, '_secrets', 'featureFlagsAudit'))).rejects.toMatchObject({
        code: 'permission-denied',
      });

      // Seeding _secrets/killSwitch immediately blocks appConfig/featureFlags reads!
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/killSwitch`,
        {
          method: 'PATCH',
          headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: { enabled: { booleanValue: true } } }),
        },
      );
      await expect(getDoc(doc(rawDb, 'appConfig', 'featureFlags'))).rejects.toMatchObject({
        code: 'permission-denied',
      });

      // Deleting _secrets/killSwitch restores reads immediately
      await fetch(
        `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/killSwitch`,
        { method: 'DELETE', headers: { Authorization: 'Bearer owner' } },
      );
      const restoredSnap = await getDoc(doc(rawDb, 'appConfig', 'featureFlags'));
      expect(restoredSnap.exists()).toBe(true);
    } finally {
      await deleteApp(rawApp);
    }
  });

  it('Adversarial #14 (Slice 4 Guest Mode Hostile Matrix): enforces real CEL rules for savedPayments, 4-mode IBAN ownership, account expense lock, adminUids lock, and set-admin', async () => {
    // 1. Create a real trip as a verified Email Platform Admin
    const adminRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo;
    const adminLinked = await adminRepo.linkEmailAccount(
      'admin-s4@example.com',
      'admin-s4-bezpecne-heslo-14',
      { strictCreateOnly: true },
    );
    await markEmailVerifiedInAuthEmulator(adminLinked.uid);
    await adminRepo.refreshAccountVerification!();
    await setPlatformAdminUidsAsOwner([adminLinked.uid]);

    const createdOutcome = await adminRepo.submitTripCreation!({
      name: 'Slice 4 Hostile Matrix Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'AdminOwner',
      initialMemberNames: ['OpenGuest', 'AccountPinOwner'],
    });
    if (createdOutcome.kind !== 'created') throw new Error('Expected immediate trip creation');
    const { trip, inviteSecret } = createdOutcome.result;
    const ws0 = await adminRepo.getTripWorkspace(trip.id);
    const openSlot = ws0.members.find((m) => m.nickname === 'OpenGuest')!;
    const acctPinSlot = ws0.members.find((m) => m.nickname === 'AccountPinOwner')!;

    // 2. Open Guest joins anonymously, is DENIED writing paymentProfiles & savedPayments, then links Email -> getIdToken(true) -> succeeds writing savedPayments!
    const guestApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      's4-guest-link-check',
    );
    const guestAuth = getAuth(guestApp);
    connectAuthEmulator(guestAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const guestDb = getFirestore(guestApp);
    connectFirestoreEmulator(guestDb, '127.0.0.1', 8080);

    try {
      const anonCred = await signInAnonymously(guestAuth);
      const anonToken = await anonCred.user.getIdToken();
      const joinOpenRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${anonToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { tripId: trip.id, inviteSecret, memberId: openSlot.id } }),
        },
      );
      expect(joinOpenRes.ok).toBe(true);

      // (a) Anonymous user DENIED writing non-empty users/{uid}.savedPayments on create
      await expect(
        setDoc(doc(guestDb, 'users', anonCred.user.uid), {
          uid: anonCred.user.uid,
          displayName: 'Anon',
          locale: 'en',
          theme: 'system',
          savedPayments: { iban: ALLOWLISTED_SYNTHETIC_IBAN },
          joinedTripIds: [trip.id],
          fcmTokens: {},
          updatedAtIso: new Date().toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (b) L1 'open' member DENIED writing paymentProfiles/{memberId}
      await expect(
        setDoc(doc(guestDb, 'trips', trip.id, 'paymentProfiles', openSlot.id), {
          memberId: openSlot.id,
          iban: ALLOWLISTED_SYNTHETIC_IBAN,
          configuredByOwner: true,
          updatedAtIso: new Date().toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // (c) Trip Admin CANNOT promote L1 'open' member to Trip Admin via setMemberAdmin (manageTripMembers set-admin)
      await expect(adminRepo.setMemberAdmin(trip.id, openSlot.id, true)).rejects.toThrow();

      // (d) Direct client adminUids mutation DENIED even by Trip Admin
      const adminRawApp = initializeApp(
        { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
        's4-admin-raw',
      );
      try {
        const adminRawAuth = getAuth(adminRawApp);
        connectAuthEmulator(adminRawAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
        const adminRawDb = getFirestore(adminRawApp);
        connectFirestoreEmulator(adminRawDb, '127.0.0.1', 8080);
        await signInWithEmailAndPassword(
          adminRawAuth,
          'admin-s4@example.com',
          'admin-s4-bezpecne-heslo-14',
        );
        await expect(
          updateDoc(doc(adminRawDb, 'trips', trip.id), {
            adminUids: [adminLinked.uid, anonCred.user.uid],
            updatedAtIso: new Date().toISOString(),
          }),
        ).rejects.toMatchObject({ code: 'permission-denied' });
      } finally {
        await deleteApp(adminRawApp);
      }

      // (e) Real token-claim verification: anonymous -> linkWithCredential -> getIdToken(true) -> users/{uid}.savedPayments ALLOWED!
      const emailCred = EmailAuthProvider.credential(
        'upgraded-s4@example.com',
        'upgraded-s4-bezpecne-heslo-14',
      );
      await linkWithCredential(anonCred.user, emailCred);
      await anonCred.user.getIdToken(true);
      await setDoc(doc(guestDb, 'users', anonCred.user.uid), {
        uid: anonCred.user.uid,
        displayName: 'Upgraded Guest',
        locale: 'en',
        theme: 'system',
        savedPayments: { iban: ALLOWLISTED_SYNTHETIC_IBAN },
        joinedTripIds: [trip.id],
        fcmTokens: {},
        updatedAtIso: new Date().toISOString(),
      });
      const savedUserSnap = await getDoc(doc(guestDb, 'users', anonCred.user.uid));
      expect(savedUserSnap.data()?.['savedPayments']?.iban).toBe(ALLOWLISTED_SYNTHETIC_IBAN);
    } finally {
      await deleteApp(guestApp);
    }

    // 2b. R1-02: Fresh anonymous visitor -> linkWithCredential -> getIdToken(true) -> joinTrip MUST lock as 'account'
    const linkedJoinApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      's4-linked-fresh-join',
    );
    try {
      const linkedAuth = getAuth(linkedJoinApp);
      connectAuthEmulator(linkedAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const linkedFns = getFunctions(linkedJoinApp, 'europe-west6');
      connectFunctionsEmulator(linkedFns, '127.0.0.1', 5001);
      const freshAnon = await signInAnonymously(linkedAuth);
      await linkWithCredential(
        freshAnon.user,
        EmailAuthProvider.credential('fresh-linked-s4@example.com', 'fresh-linked-bezpecne-14'),
      );
      await freshAnon.user.getIdToken(true);
      const joinAfterLink = await httpsCallable(linkedFns, 'joinTrip')({
        tripId: trip.id,
        inviteSecret,
        newNickname: 'LinkedFreshJoin',
      });
      const joinedMember = (joinAfterLink.data as { member?: Record<string, unknown> })?.member;
      expect(joinedMember?.['protectionMode']).toBe('account');
      expect(joinedMember?.['accountOwnerUid']).toBe(freshAnon.user.uid);
    } finally {
      await deleteApp(linkedJoinApp);
    }

    // 3. L3+PIN ('account_pin'): Account owner joins, sets PIN + IBAN; temp PIN guest joins via PIN -> temp guest DENIED IBAN update/delete & nickname edit; setMemberAdmin adds ONLY accountOwnerUid!
    await adminRepo.wipeAndSignOut();
    activeRepo = null;

    const ownerRepo = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = ownerRepo;
    const ownerLinked = await ownerRepo.linkEmailAccount(
      'owner-s4@example.com',
      'owner-s4-bezpecne-heslo-14',
      { strictCreateOnly: true },
    );
    await ownerRepo.joinTrip({ tripId: trip.id, inviteSecret, memberId: acctPinSlot.id });
    await ownerRepo.setOrVerifyMemberPin({
      tripId: trip.id,
      memberId: acctPinSlot.id,
      mode: 'set',
      pin: '4829',
    });
    await ownerRepo.savePaymentProfile(trip.id, acctPinSlot.id, {
      iban: ALLOWLISTED_SYNTHETIC_IBAN,
      holderName: 'Real Owner',
    });
    await ownerRepo.wipeAndSignOut();
    activeRepo = null;

    const adminRepo2 = createFirebaseRepository(EMULATOR_CONFIG);
    activeRepo = adminRepo2;
    await adminRepo2.signInEmailAccount!('admin-s4@example.com', 'admin-s4-bezpecne-heslo-14');

    const tempApp = initializeApp(
      { apiKey: 'demo-emulator-api-key', projectId: PROJECT_ID },
      's4-temp-pin-guest',
    );
    try {
      const tempAuth = getAuth(tempApp);
      connectAuthEmulator(tempAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
      const tempDb = getFirestore(tempApp);
      connectFirestoreEmulator(tempDb, '127.0.0.1', 8080);
      const tempCred = await signInAnonymously(tempAuth);
      const tempToken = await tempCred.user.getIdToken();
      const tempJoinRes = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/europe-west6/joinTrip`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${tempToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data: { tripId: trip.id, inviteSecret, memberId: acctPinSlot.id, pin: '4829' },
          }),
        },
      );
      expect(tempJoinRes.ok).toBe(true);

      // Temp PIN guest DENIED updating or deleting account owner's paymentProfile
      await expect(
        setDoc(doc(tempDb, 'trips', trip.id, 'paymentProfiles', acctPinSlot.id), {
          memberId: acctPinSlot.id,
          iban: ALLOWLISTED_SYNTHETIC_IBAN,
          holderName: 'Hijacked By Temp',
          configuredByOwner: true,
          updatedAtIso: new Date().toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(
        deleteDoc(doc(tempDb, 'trips', trip.id, 'paymentProfiles', acctPinSlot.id)),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Temp PIN guest DENIED renaming account owner's member slot
      await expect(
        updateDoc(doc(tempDb, 'trips', trip.id, 'members', acctPinSlot.id), {
          nickname: 'Hijacked Name',
        }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      // Trip Admin promotes acctPinSlot via setMemberAdmin -> ONLY ownerLinked.uid added to adminUids, NOT tempCred.user.uid!
      const promotedTrip = await adminRepo2.setMemberAdmin(trip.id, acctPinSlot.id, true);
      expect(promotedTrip.adminUids).toContain(ownerLinked.uid);
      expect(promotedTrip.adminUids).not.toContain(tempCred.user.uid);
    } finally {
      await deleteApp(tempApp);
    }
  });
});
