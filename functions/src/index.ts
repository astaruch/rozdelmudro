/**
 * functions/src/index.ts
 *
 * Cloud Functions v2 (`europe-west6` Zürich) production entry point with strict billing DoS
 * resource caps (`maxInstances: 2`, `concurrency: 1`, `cpu: 'gcf_gen1'`, `memory: '256MiB'`, `timeoutSeconds: 10`),
 * dedicated least-privilege runtime SA (`functions-runtime@`, never default Compute Engine Editor),
 * Firebase App Check enforcement (`enforceAppCheck: true`, `consumeAppCheckToken: true` on mutations),
 * signed `prevIdToken` JWT verification (`admin.auth().verifyIdToken(prevIdToken, true)`),
 * explicit origin-allowlisted CORS, complete `UserProfile` default seeding, and Detailed Web Push
 * (`onExpenseWritten`) with dead FCM token pruning.
 */

import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onMessagePublished } from 'firebase-functions/v2/pubsub';
import {
  handleSetFeatureFlags,
  validateSetFeatureFlagsPayload,
  type BackendFeatureFlagsRecord,
  type FeatureFlagsAuditRecord,
  type SetFeatureFlagsOutput,
} from './featureFlags.js';
import {
  buildSeededUserProfileRecord,
  handleAddTripMember,
  handleAddTripMembersBatch,
  handleBillingBudgetAlert,
  handleCancelTripRequest,
  handleCreateTripInvite,
  handleJoinTrip,
  handleListAdminTripRequests,
  handleMergeMembers,
  handlePreviewInvite,
  handleReleaseMemberClaim,
  handleReviewTripRequest,
  handleRotateInviteSecret,
  handleSetTripMemberAdmin,
  handleSubmitTripCreation,
  handleSyncAccountClaim,
  handleTransferAnonymousSession,
  handleVerifyOrSetPin,
  isPlainObject,
  RpcError,
  validateAddTripMembersBatchPayload,
  type AddTripMemberOutput,
  type AddTripMembersBatchOutput,
  type BackendActivityRecord,
  type BackendExpenseRecord,
  type BackendMemberRecord,
  type BackendPaymentProfileRecord,
  type BackendStoreAdapter,
  type BackendSubgroupRecord,
  type BackendTransaction,
  type BackendTripRecord,
  type BackendTripRequestRecord,
  type BillingBudgetPubSubPayload,
  type CancelTripRequestOutput,
  type CreateTripInviteInput,
  type InviteSecretRecord,
  type JoinTripInput,
  type KillSwitchRecord,
  type ListAdminTripRequestsOutput,
  type MergeMembersOutput,
  type PreviewInviteInput,
  type ReleaseMemberClaimOutput,
  type ReviewTripRequestDecision,
  type ReviewTripRequestOutput,
  type RotateInviteSecretInput,
  type SetTripMemberAdminOutput,
  type SubmitTripCreationOutput,
  type SupportedCurrencyCode,
  type SyncAccountClaimOutput,
  type TransferAnonymousSessionOutput,
  type TripPinSecretsRecord,
  type VerifyOrSetPinInput,
  type VerifyOrSetPinOutput,
} from './handlers.js';
import {
  definePolicyActionRouter,
  definePolicyCallable,
  policyAction,
} from './policyCallable.js';
import {
  dispatchTripApprovalPush,
  handleExpenseWrittenPush,
  type PushBackendAdapter,
  type PushUserProfileRecord,
} from './pushTrigger.js';
import {
  FUNCTION_RUNTIME_OPTIONS,
  FUNCTIONS_RUNTIME_SERVICE_ACCOUNT,
  IS_FUNCTIONS_EMULATOR,
  isNonAnonymousRequest,
  MUTATION_RUNTIME_OPTIONS,
  tripPushRateLimiter,
} from './runtime.js';

export {
  FUNCTION_RUNTIME_OPTIONS,
  FUNCTIONS_RUNTIME_SERVICE_ACCOUNT,
  MUTATION_RUNTIME_OPTIONS,
};

export {
  buildExpensePushCopy,
  buildTripApprovalPushCopy,
  dispatchTripApprovalPush,
  formatPushCurrency,
  handleExpenseWrittenPush,
  InMemoryPushAdapter,
  isDeadFcmTokenErrorCode,
  isSolo,
  isSoloExpenseRecord,
  scrubPushText,
  type ExpensePushEventKind,
  type ExpensePushOptions,
  type ExpensePushResult,
  type ExpensePushSkipReason,
  type ExpenseWrittenEventInput,
  type PushBackendAdapter,
  type PushFcmDeviceSlot,
  type PushLocale,
  type PushNotificationPreferences,
  type PushUserProfileRecord,
  type RecipientDispatchSummary,
  type TripApprovalPushInput,
} from './pushTrigger.js';

const PLATFORM_ADMIN_CACHE_TTL_MS = 60_000;
let cachedPlatformAdmins: { uids: string[]; fetchedAtMs: number } | null = null;

export function createFirestoreBackendStore(db: Firestore = getFirestore()): BackendStoreAdapter {
  return {
    runTransaction<T>(fn: (tx: BackendTransaction) => Promise<T>): Promise<T> {
      return db.runTransaction(async (firestoreTx) => {
        const userSnapCache = new Map<
          string,
          { exists: boolean; data: Record<string, unknown> | undefined }
        >();

        const tx: BackendTransaction = {
          async getTrip(tripId) {
            const snap = await firestoreTx.get(db.doc(`trips/${tripId}`));
            return snap.exists ? (snap.data() as unknown as BackendTripRecord) : null;
          },
          setTrip(trip) {
            firestoreTx.set(
              db.doc(`trips/${trip.id}`),
              trip as unknown as Record<string, unknown>,
            );
          },
          async getInviteSecret(tripId) {
            const snap = await firestoreTx.get(db.doc(`trips/${tripId}/_secrets/invite`));
            return snap.exists ? (snap.data() as unknown as InviteSecretRecord) : null;
          },
          setInviteSecret(tripId, secret) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/_secrets/invite`),
              secret as unknown as Record<string, unknown>,
            );
          },
          async getPinSecrets(tripId) {
            const snap = await firestoreTx.get(db.doc(`trips/${tripId}/_secrets/pins`));
            if (!snap.exists) {
              return { pins: {} };
            }
            const raw = snap.data() as unknown as Partial<TripPinSecretsRecord> | undefined;
            return { pins: raw?.pins ? { ...raw.pins } : {} };
          },
          setPinSecrets(tripId, secrets) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/_secrets/pins`),
              secrets as unknown as Record<string, unknown>,
            );
          },
          async getMember(tripId, memberId) {
            const snap = await firestoreTx.get(db.doc(`trips/${tripId}/members/${memberId}`));
            return snap.exists ? (snap.data() as unknown as BackendMemberRecord) : null;
          },
          async listMembers(tripId) {
            const snap = await firestoreTx.get(db.collection(`trips/${tripId}/members`).limit(110));
            return snap.docs.map((d) => d.data() as unknown as BackendMemberRecord);
          },
          setMember(tripId, member) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/members/${member.id}`),
              member as unknown as Record<string, unknown>,
            );
          },
          async listSubgroups(tripId) {
            // Bounded to 101 docs so handleMergeMembers fails closed on overflow (> 100) (P2-6)
            const snap = await firestoreTx.get(db.collection(`trips/${tripId}/subgroups`).limit(101));
            return snap.docs.map((d) => d.data() as unknown as BackendSubgroupRecord);
          },
          setSubgroup(tripId, subgroup) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/subgroups/${subgroup.id}`),
              subgroup as unknown as Record<string, unknown>,
            );
          },
          async getPaymentProfile(tripId, memberId) {
            const snap = await firestoreTx.get(
              db.doc(`trips/${tripId}/paymentProfiles/${memberId}`),
            );
            return snap.exists ? (snap.data() as unknown as BackendPaymentProfileRecord) : null;
          },
          setPaymentProfile(tripId, profile) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/paymentProfiles/${profile.memberId}`),
              profile as unknown as Record<string, unknown>,
            );
          },
          deletePaymentProfile(tripId, memberId) {
            firestoreTx.delete(db.doc(`trips/${tripId}/paymentProfiles/${memberId}`));
          },
          async listExpenses(tripId) {
            // Bounded to 501 docs so handleMergeMembers fails closed on > 500 instead of silently truncating (P2-2 / P3-7)
            const snap = await firestoreTx.get(db.collection(`trips/${tripId}/expenses`).limit(501));
            return snap.docs.map((d) => d.data() as unknown as BackendExpenseRecord);
          },
          setExpense(tripId, expense) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/expenses/${expense.id}`),
              expense as unknown as Record<string, unknown>,
            );
          },
          appendActivity(tripId, entry: BackendActivityRecord) {
            firestoreTx.set(
              db.doc(`trips/${tripId}/activity/${entry.id}`),
              entry as unknown as Record<string, unknown>,
            );
          },
          async getUserJoinedTripIds(uid) {
            const snap = await firestoreTx.get(db.doc(`users/${uid}`));
            const data = snap.exists ? snap.data() : undefined;
            userSnapCache.set(uid, { exists: snap.exists, data });
            if (!snap.exists) {
              return [];
            }
            const ids = data?.['joinedTripIds'];
            return Array.isArray(ids)
              ? ids.filter((item): item is string => typeof item === 'string')
              : [];
          },
          setUserJoinedTripIds(uid, joinedTripIds, updatedAtIso) {
            const cached = userSnapCache.get(uid);
            if (!cached) {
              throw new Error(
                `Transaction invariant violation: setUserJoinedTripIds("${uid}") called before reading users/${uid}.`,
              );
            }
            const payload = buildSeededUserProfileRecord(
              uid,
              joinedTripIds,
              updatedAtIso,
              cached.exists ? cached.data : undefined,
            );
            firestoreTx.set(db.doc(`users/${uid}`), payload, { merge: true });
          },
          async getPlatformAdminUids(options?: { bypassCache?: boolean }) {
            const nowMs = Date.now();
            if (
              !options?.bypassCache &&
              !IS_FUNCTIONS_EMULATOR &&
              cachedPlatformAdmins &&
              nowMs - cachedPlatformAdmins.fetchedAtMs < PLATFORM_ADMIN_CACHE_TTL_MS
            ) {
              return [...cachedPlatformAdmins.uids];
            }
            const snap = await firestoreTx.get(db.doc('_secrets/platformAdmin'));
            if (!snap.exists) {
              cachedPlatformAdmins = { uids: [], fetchedAtMs: nowMs };
              return [];
            }
            const raw = snap.data()?.['adminUids'];
            const parsed = Array.isArray(raw)
              ? raw.filter((item): item is string => typeof item === 'string')
              : [];
            cachedPlatformAdmins = { uids: parsed, fetchedAtMs: nowMs };
            return [...parsed];
          },
          async getFeatureFlags() {
            const snap = await firestoreTx.get(db.doc('appConfig/featureFlags'));
            return snap.exists ? (snap.data() as unknown as BackendFeatureFlagsRecord) : null;
          },
          setFeatureFlags(record) {
            firestoreTx.set(
              db.doc('appConfig/featureFlags'),
              record as unknown as Record<string, unknown>,
            );
          },
          async getFeatureFlagsAudit() {
            const snap = await firestoreTx.get(db.doc('_secrets/featureFlagsAudit'));
            return snap.exists ? (snap.data() as unknown as FeatureFlagsAuditRecord) : null;
          },
          setFeatureFlagsAudit(record) {
            firestoreTx.set(
              db.doc('_secrets/featureFlagsAudit'),
              record as unknown as Record<string, unknown>,
            );
          },
          async getUserSummary(uid) {
            const snap = await firestoreTx.get(db.doc(`users/${uid}`));
            const data = snap.exists ? snap.data() : undefined;
            userSnapCache.set(uid, { exists: snap.exists, data });
            if (!snap.exists || !data) {
              return {
                exists: false,
                displayName: '',
                savedPayments: {},
                joinedTripIds: [],
              };
            }
            const rawPayments = data['savedPayments'];
            const savedPayments: Record<string, string> = {};
            if (isPlainObject(rawPayments)) {
              for (const k of ['iban', 'holderName', 'bic', 'revtag', 'twintPhone'] as const) {
                if (typeof rawPayments[k] === 'string' && rawPayments[k].trim().length > 0) {
                  savedPayments[k] = rawPayments[k];
                }
              }
            }
            const ids = data['joinedTripIds'];
            return {
              exists: true,
              displayName: typeof data['displayName'] === 'string' ? data['displayName'] : '',
              savedPayments,
              joinedTripIds: Array.isArray(ids)
                ? ids.filter((item): item is string => typeof item === 'string')
                : [],
            };
          },
          setUserProfileSummary(uid, joinedTripIds, updatedAtIso, displayNameFallback) {
            const cached = userSnapCache.get(uid);
            const payload = buildSeededUserProfileRecord(
              uid,
              joinedTripIds,
              updatedAtIso,
              cached?.exists ? cached.data : undefined,
              displayNameFallback,
            );
            firestoreTx.set(db.doc(`users/${uid}`), payload, { merge: true });
          },
          async getTripRequest(requestId) {
            const snap = await firestoreTx.get(db.doc(`tripRequests/${requestId}`));
            return snap.exists ? (snap.data() as unknown as BackendTripRequestRecord) : null;
          },
          async listTripRequestsByRequester(requesterUid) {
            const snap = await firestoreTx.get(
              db.collection('tripRequests').where('requesterUid', '==', requesterUid),
            );
            return snap.docs.map((d) => d.data() as unknown as BackendTripRequestRecord);
          },
          async listPendingTripRequests() {
            const snap = await firestoreTx.get(
              db.collection('tripRequests').where('status', '==', 'pending'),
            );
            return snap.docs.map((d) => d.data() as unknown as BackendTripRequestRecord);
          },
          setTripRequest(request) {
            firestoreTx.set(
              db.doc(`tripRequests/${request.id}`),
              request as unknown as Record<string, unknown>,
            );
          },
          deleteTripRequest(requestId) {
            firestoreTx.delete(db.doc(`tripRequests/${requestId}`));
          },
          async getKillSwitch() {
            const snap = await firestoreTx.get(db.doc('_secrets/killSwitch'));
            return snap.exists ? (snap.data() as unknown as KillSwitchRecord) : null;
          },
          setKillSwitch(record) {
            firestoreTx.set(
              db.doc('_secrets/killSwitch'),
              record as unknown as Record<string, unknown>,
            );
          },
        };

        return fn(tx);
      });
    },
  };
}

export function createFirestorePushAdapter(
  db: Firestore = getFirestore(),
  messaging: Messaging = getMessaging(),
): PushBackendAdapter {
  return {
    async getTrip(tripId) {
      const snap = await db.doc(`trips/${tripId}`).get();
      return snap.exists ? (snap.data() as unknown as BackendTripRecord) : null;
    },
    async listMembers(tripId) {
      // Bounded to 110 docs (matching <= 50 active / <= 100 total members) to cap push trigger reads
      const snap = await db.collection(`trips/${tripId}/members`).limit(110).get();
      return snap.docs.map((docSnap) => docSnap.data() as unknown as BackendMemberRecord);
    },
    async getUserProfile(uid) {
      const snap = await db.doc(`users/${uid}`).get();
      return snap.exists ? (snap.data() as unknown as PushUserProfileRecord) : null;
    },
    sendMulticast(message) {
      return messaging.sendEachForMulticast(message);
    },
    async pruneUserFcmTokens(uid, deadSlotKeys, deadTokens) {
      if (deadSlotKeys.length === 0 && deadTokens.length === 0) {
        return;
      }
      const userRef = db.doc(`users/${uid}`);
      const deadSlotSet = new Set(deadSlotKeys);
      const deadTokenSet = new Set(deadTokens);

      await db.runTransaction(async (firestoreTx) => {
        const snap = await firestoreTx.get(userRef);
        if (!snap.exists) {
          return;
        }
        const data = snap.data();
        const rawTokens = data?.['fcmTokens'];
        if (!isPlainObject(rawTokens)) {
          return;
        }

        const slotsToRemove: string[] = [];

        for (const [slotKey, slotVal] of Object.entries(rawTokens)) {
          if (
            slotKey === '__proto__' ||
            slotKey === 'prototype' ||
            slotKey === 'constructor' ||
            slotKey.length === 0
          ) {
            continue;
          }
          const slotToken =
            isPlainObject(slotVal) && typeof slotVal['token'] === 'string'
              ? slotVal['token'].trim()
              : '';
          const matchesDeadToken = deadTokenSet.size > 0 && deadTokenSet.has(slotToken);
          const matchesDeadSlot =
            deadSlotSet.has(slotKey) && (deadTokenSet.size === 0 || matchesDeadToken);

          if (matchesDeadSlot || matchesDeadToken) {
            slotsToRemove.push(slotKey);
          }
        }

        if (slotsToRemove.length > 0) {
          const firstSlot = slotsToRemove[0]!;
          const moreFieldsAndValues: unknown[] = [];
          for (let i = 1; i < slotsToRemove.length; i += 1) {
            moreFieldsAndValues.push(
              new FieldPath('fcmTokens', slotsToRemove[i]!),
              FieldValue.delete(),
            );
          }
          moreFieldsAndValues.push(new FieldPath('updatedAtIso'), new Date().toISOString());

          firestoreTx.update(
            userRef,
            new FieldPath('fcmTokens', firstSlot),
            FieldValue.delete(),
            ...moreFieldsAndValues,
          );
        }
      });
    },
  };
}

// Low-volume authenticated admin mutations use standard App Check tokens (P1-4 quota preservation)
export const createTripInvite = definePolicyCallable<
  Omit<CreateTripInviteInput, 'uid'>,
  Awaited<ReturnType<typeof handleCreateTripInvite>>
>({
  policyId: 'rpc:createTripInvite',
  handler: ({ uid, payload }) =>
    // Always generate 128-bit CSPRNG inviteSecret server-side in production callables
    handleCreateTripInvite(createFirestoreBackendStore(), {
      uid,
      tripId: payload.tripId,
    }),
});

export const previewInvite = definePolicyCallable<
  Omit<PreviewInviteInput, 'uid'>,
  Awaited<ReturnType<typeof handlePreviewInvite>>
>({
  policyId: 'rpc:previewInvite',
  handler: ({ uid, payload }) =>
    handlePreviewInvite(createFirestoreBackendStore(), {
      uid,
      tripId: payload.tripId,
      inviteSecret: payload.inviteSecret,
    }),
});

export const joinTrip = definePolicyCallable<
  Omit<JoinTripInput, 'uid'>,
  Awaited<ReturnType<typeof handleJoinTrip>>
>({
  policyId: 'rpc:joinTrip',
  handler: ({ uid, payload, request }) =>
    handleJoinTrip(createFirestoreBackendStore(), {
      uid,
      tripId: payload.tripId,
      inviteSecret: payload.inviteSecret,
      memberId: payload.memberId,
      newNickname: payload.newNickname,
      pin: payload.pin,
      callerIsNonAnonymous: isNonAnonymousRequest(request),
      ...(payload.confirmAccountTakeover === true ? { confirmAccountTakeover: true } : {}),
    }),
});

function invokeVerifyOrSetPin(
  uid: string,
  payload: Record<string, unknown>,
  mode: VerifyOrSetPinInput['mode'],
): Promise<VerifyOrSetPinOutput> {
  return handleVerifyOrSetPin(createFirestoreBackendStore(), {
    uid,
    tripId: payload['tripId'] as string,
    memberId: payload['memberId'] as string,
    mode,
    ...(payload['pin'] !== undefined ? { pin: payload['pin'] as string } : {}),
    ...(payload['currentPin'] !== undefined
      ? { currentPin: payload['currentPin'] as string }
      : {}),
    ...(payload['confirmEvictOtherDevices'] === true ? { confirmEvictOtherDevices: true } : {}),
  });
}

export const verifyOrSetPin = definePolicyActionRouter<VerifyOrSetPinOutput>({
  callableName: 'verifyOrSetPin',
  resolveAction: (payload) => (typeof payload['mode'] === 'string' ? payload['mode'] : ''),
  invalidActionMessage: 'mode must be one of "set", "verify-claim", "disable", or "admin-reset".',
  actions: {
    set: policyAction({
      policyId: 'rpc:verifyOrSetPin.set',
      handler: ({ uid, payload }) => invokeVerifyOrSetPin(uid, payload, 'set'),
    }),
    'verify-claim': policyAction({
      policyId: 'rpc:verifyOrSetPin.verify-claim',
      handler: ({ uid, payload }) => invokeVerifyOrSetPin(uid, payload, 'verify-claim'),
    }),
    disable: policyAction({
      policyId: 'rpc:verifyOrSetPin.disable',
      handler: ({ uid, payload }) => invokeVerifyOrSetPin(uid, payload, 'disable'),
    }),
    'admin-reset': policyAction({
      policyId: 'rpc:verifyOrSetPin.admin-reset',
      handler: ({ uid, payload }) => invokeVerifyOrSetPin(uid, payload, 'admin-reset'),
    }),
  },
});

export const rotateInviteSecret = definePolicyCallable<
  Omit<RotateInviteSecretInput, 'uid'>,
  Awaited<ReturnType<typeof handleRotateInviteSecret>>
>({
  policyId: 'rpc:rotateInviteSecret',
  handler: ({ uid, payload }) =>
    handleRotateInviteSecret(createFirestoreBackendStore(), {
      uid,
      tripId: payload.tripId,
    }),
});

export const mergeMembers = definePolicyActionRouter<
  MergeMembersOutput | TransferAnonymousSessionOutput
>({
  callableName: 'mergeMembers',
  resolveAction: (payload) => {
    if ('prevUid' in payload || 'rawPrevUid' in payload || 'sourceUid' in payload) {
      throw new RpcError(
        'invalid-argument',
        'Raw UID strings are untrusted; pass a signed prevIdToken JWT.',
      );
    }
    return 'prevIdToken' in payload ? 'transfer-session' : 'merge';
  },
  invalidActionMessage: 'Invalid mergeMembers payload.',
  actions: {
    'transfer-session': policyAction({
      policyId: 'rpc:mergeMembers.transfer-session',
      handler: ({ uid, payload, request }) =>
        handleTransferAnonymousSession(
          createFirestoreBackendStore(),
          {
            uid,
            prevIdToken: payload['prevIdToken'] as string,
            callerIsNonAnonymous: isNonAnonymousRequest(request),
            ...(payload['tripIds'] !== undefined
              ? { tripIds: payload['tripIds'] as string[] }
              : {}),
          },
          (idToken, checkRevoked = true) => getAuth().verifyIdToken(idToken, checkRevoked),
        ).then(async (res) => {
          await getAuth()
            .revokeRefreshTokens(res.previousAnonymousUid)
            .catch(() => undefined);
          return res;
        }),
    }),
    merge: policyAction({
      policyId: 'rpc:mergeMembers.merge',
      handler: ({ uid, payload }) =>
        handleMergeMembers(createFirestoreBackendStore(), {
          uid,
          tripId: payload['tripId'] as string,
          sourceMemberId: payload['sourceMemberId'] as string,
          targetMemberId: payload['targetMemberId'] as string,
        }),
    }),
  },
});

/**
 * Server-enforced member lifecycle callable:
 * - `action: 'add'` (any joined member): creates an unclaimed member enforcing <= 50 active / <= 100 total members
 * - `action: 'add-batch'` (any joined member, rate-limited): atomically adds 1..50 unclaimed members while reusing live active matches
 * - `action: 'release-claim'` (Trip Admin only): resets claim to open, clearing PIN & paymentProfile
 * - `action: 'set-admin'` (Trip Admin only): promotes/demotes Account-owned member (adds only accountOwnerUid)
 * - `action: 'sync-account-claim'` (live Email/Password account): upgrades own open/pin slots to account/account_pin
 */
export const manageTripMembers = definePolicyActionRouter<
  | AddTripMemberOutput
  | AddTripMembersBatchOutput
  | ReleaseMemberClaimOutput
  | SetTripMemberAdminOutput
  | SyncAccountClaimOutput
>({
  callableName: 'manageTripMembers',
  invalidActionMessage:
    'manageTripMembers action must be "add", "add-batch", "release-claim", "set-admin", or "sync-account-claim".',
  actions: {
    add: policyAction({
      policyId: 'rpc:manageTripMembers.add',
      handler: ({ uid, payload }) =>
        handleAddTripMember(createFirestoreBackendStore(), {
          uid,
          tripId: payload['tripId'] as string,
          nickname: payload['nickname'] as string,
        }),
    }),
    'add-batch': policyAction({
      policyId: 'rpc:manageTripMembers.add-batch',
      validatePayload: (payload) => validateAddTripMembersBatchPayload(payload),
      handler: ({ uid, payload }) =>
        handleAddTripMembersBatch(createFirestoreBackendStore(), {
          uid,
          tripId: payload.tripId,
          nicknames: payload.nicknames,
        }),
    }),
    'release-claim': policyAction({
      policyId: 'rpc:manageTripMembers.release-claim',
      handler: ({ uid, payload }) =>
        handleReleaseMemberClaim(createFirestoreBackendStore(), {
          uid,
          tripId: payload['tripId'] as string,
          memberId: payload['memberId'] as string,
        }),
    }),
    'set-admin': policyAction({
      policyId: 'rpc:manageTripMembers.set-admin',
      handler: ({ uid, payload }) =>
        handleSetTripMemberAdmin(createFirestoreBackendStore(), {
          uid,
          tripId: payload['tripId'] as string,
          memberId: payload['memberId'] as string,
          makeAdmin: payload['makeAdmin'] as boolean,
        }),
    }),
    'sync-account-claim': policyAction({
      policyId: 'rpc:manageTripMembers.sync-account-claim',
      validatePayload: (payload) => {
        const rawPairs = payload['pairs'];
        if (!Array.isArray(rawPairs) || rawPairs.length > 25) {
          throw new RpcError('invalid-argument', 'pairs must be an array of at most 25 entries.');
        }
        return {
          pairs: rawPairs as Array<{ tripId: string; memberId: string }>,
          confirmAccountTakeover: payload['confirmAccountTakeover'] === true,
        };
      },
      handler: ({ uid, payload, callerAuth }) => {
        if (!callerAuth) {
          throw new RpcError(
            'failed-precondition',
            'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
          );
        }
        return handleSyncAccountClaim(createFirestoreBackendStore(), {
          uid,
          callerAuth,
          pairs: payload.pairs,
          ...(payload.confirmAccountTakeover ? { confirmAccountTakeover: true } : {}),
        });
      },
    }),
  },
});

export type TripCreationGateResponse =
  | SubmitTripCreationOutput
  | CancelTripRequestOutput
  | ListAdminTripRequestsOutput
  | ReviewTripRequestOutput
  | SetFeatureFlagsOutput;

function invokeAdminListTripRequests(uid: string): Promise<ListAdminTripRequestsOutput> {
  const envAdminUidsRaw = process.env['PLATFORM_ADMIN_UIDS'];
  return handleListAdminTripRequests(
    createFirestoreBackendStore(),
    { uid },
    async (targetUid) => {
      const userRecord = await getAuth().getUser(targetUid);
      return {
        email: userRecord.email ?? null,
        emailVerified: Boolean(userRecord.emailVerified),
      };
    },
    { envAdminUidsRaw },
  );
}

/**
 * Read-only Platform Admin queue check using standard reusable App Check tokens
 * (`FUNCTION_RUNTIME_OPTIONS`, without `consumeAppCheckToken: true`) so session
 * checks and 15s polling do not burn limited-use reCAPTCHA Enterprise quota.
 */
export const tripCreationGateRead = definePolicyActionRouter<ListAdminTripRequestsOutput>({
  callableName: 'tripCreationGateRead',
  invalidActionMessage: 'tripCreationGateRead only supports action "adminList".',
  actions: {
    adminList: policyAction({
      policyId: 'rpc:tripCreationGateRead.adminList',
      handler: ({ uid }) => invokeAdminListTripRequests(uid),
    }),
  },
});

export const tripCreationGate = definePolicyActionRouter<TripCreationGateResponse>({
  callableName: 'tripCreationGate',
  invalidActionMessage:
    'tripCreationGate action must be one of "submit", "cancel", "adminList", "review", or "setFeatureFlags".',
  actions: {
    submit: policyAction({
      policyId: 'rpc:tripCreationGate.submit',
      handler: async ({ uid, payload, callerAuth }) => {
        const envAdminUidsRaw = process.env['PLATFORM_ADMIN_UIDS'];
        if (!callerAuth) {
          throw new RpcError('unauthenticated', 'Unable to verify active authentication account.');
        }
        const outcome = await handleSubmitTripCreation(
          createFirestoreBackendStore(),
          {
            uid,
            callerAuth,
            name: payload['name'] as string,
            baseCurrency: payload['baseCurrency'] as SupportedCurrencyCode,
            ...(payload['creatorNickname'] !== undefined
              ? { creatorNickname: payload['creatorNickname'] as string }
              : {}),
            ...(payload['initialMemberNames'] !== undefined
              ? { initialMemberNames: payload['initialMemberNames'] as string[] }
              : {}),
            // Always generate 128-bit CSPRNG inviteSecret server-side in production callables
          },
          { envAdminUidsRaw },
        );

        if (outcome.status === 'pending' && outcome.adminUidsToNotify.length > 0) {
          await dispatchTripApprovalPush(createFirestorePushAdapter(), {
            kind: 'request_submitted',
            recipientUids: outcome.adminUidsToNotify,
            tripName: outcome.request.tripName,
            requesterDisplayName: outcome.request.requesterDisplayName,
            requestId: outcome.request.id,
          }).catch(() => undefined);
        }

        return outcome;
      },
    }),
    cancel: policyAction({
      policyId: 'rpc:tripCreationGate.cancel',
      handler: ({ uid, payload }) =>
        handleCancelTripRequest(createFirestoreBackendStore(), {
          uid,
          requestId: payload['requestId'] as string,
        }),
    }),
    adminList: policyAction({
      policyId: 'rpc:tripCreationGate.adminList',
      handler: ({ uid }) => invokeAdminListTripRequests(uid),
    }),
    review: policyAction({
      policyId: 'rpc:tripCreationGate.review',
      handler: async ({ uid, payload }) => {
        const envAdminUidsRaw = process.env['PLATFORM_ADMIN_UIDS'];
        const reviewRes = await handleReviewTripRequest(
          createFirestoreBackendStore(),
          {
            uid,
            requestId: payload['requestId'] as string,
            decision: payload['decision'] as ReviewTripRequestDecision,
          },
          { envAdminUidsRaw },
        );

        if (reviewRes.request.status === 'approved' && reviewRes.trip) {
          await dispatchTripApprovalPush(createFirestorePushAdapter(), {
            kind: 'request_approved',
            recipientUids: [reviewRes.request.requesterUid],
            tripName: reviewRes.trip.name,
            approvedTripId: reviewRes.trip.id,
            requestId: reviewRes.request.id,
          }).catch(() => undefined);
        }

        return reviewRes;
      },
    }),
    setFeatureFlags: policyAction({
      policyId: 'rpc:tripCreationGate.setFeatureFlags',
      // Validate cheap payload shape BEFORE invoking live Admin Auth lookup (zero amplification)
      validatePayload: (payload) =>
        validateSetFeatureFlagsPayload({
          expectedRevision: payload['expectedRevision'],
          allowUrlOverrides: payload['allowUrlOverrides'],
          flags: payload['flags'],
        }),
      handler: ({ uid, payload, callerAuth }) => {
        const envAdminUidsRaw = process.env['PLATFORM_ADMIN_UIDS'];
        if (!callerAuth) {
          throw new RpcError(
            'permission-denied',
            'Only a verified email/password Platform Admin can update feature flags.',
          );
        }
        return handleSetFeatureFlags(
          createFirestoreBackendStore(),
          {
            uid,
            callerAuth,
            expectedRevision: payload.expectedRevision,
            allowUrlOverrides: payload.allowUrlOverrides,
            flags: payload.flags,
          },
          { envAdminUidsRaw },
        );
      },
    }),
  },
});

export const onExpenseWritten = onDocumentWritten(
  {
    document: 'trips/{tripId}/expenses/{expenseId}',
    region: 'europe-west6',
    serviceAccount: FUNCTIONS_RUNTIME_SERVICE_ACCOUNT,
    maxInstances: 2,
    concurrency: 1,
    cpu: 'gcf_gen1',
    memory: '256MiB',
    timeoutSeconds: 10,
  },
  async (event) => {
    const beforeSnap = event.data?.before;
    const afterSnap = event.data?.after;
    return handleExpenseWrittenPush(
      createFirestorePushAdapter(),
      {
        tripId: event.params.tripId,
        expenseId: event.params.expenseId,
        before: beforeSnap?.exists ? beforeSnap.data() : null,
        after: afterSnap?.exists ? afterSnap.data() : null,
        beforeUpdatedAtServerMs: beforeSnap?.updateTime?.toMillis(),
        afterUpdatedAtServerMs: afterSnap?.updateTime?.toMillis(),
      },
      {
        rateLimiter: tripPushRateLimiter,
      },
    );
  },
);

/**
 * Automatic GCP Cloud Billing Budget kill switch (P1-2):
 * Subscribes to Pub/Sub topic `billing-budget-alerts` and writes `_secrets/killSwitch`
 * whenever budget spend reaches >= 100% (`alertThresholdExceeded >= 1.0`), immediately
 * freezing all client Firestore reads/writes and callable RPCs until manually cleared.
 */
export const onBillingBudgetAlert = onMessagePublished(
  {
    topic: 'billing-budget-alerts',
    region: 'europe-west6',
    serviceAccount: FUNCTIONS_RUNTIME_SERVICE_ACCOUNT,
    maxInstances: 1,
    concurrency: 1,
    cpu: 'gcf_gen1',
    memory: '256MiB',
    timeoutSeconds: 10,
  },
  async (event) => {
    const rawJson = event.data.message.json as unknown;
    if (!isPlainObject(rawJson)) {
      return { killSwitchTriggered: false, record: null };
    }
    return handleBillingBudgetAlert(
      createFirestoreBackendStore(),
      rawJson as BillingBudgetPubSubPayload,
    );
  },
);
