/**
 * scripts/check-functions-policy.mjs
 *
 * Runtime Node ESM verification against compiled `functions/lib/index.js` +
 * `functions/lib/accessPolicy.js`. Run right after `npm --prefix functions run build`
 * in CI and Firebase deploy workflows (never imported from root Vitest so
 * `deploy-pages.yml` never needs `functions/node_modules`).
 *
 * Verifies:
 * 1. Every exported HTTPS callable carries `__policyId` or `__policyIds`.
 * 2. Every exported HTTPS callable preserves Firebase CLI's `__endpoint` metadata
 *    (guaranteeing our wrapper mutates `onCall`'s return value in place).
 * 3. Runtime exported policy IDs match `ACTION_ACCESS_POLICY` (`kind === 'rpc'`) 1-to-1
 *    with exact `appCheckMode` (`consumeAppCheckToken`) parity.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const rootDir = process.cwd();
const indexUrl = pathToFileURL(resolve(rootDir, 'functions/lib/index.js')).href;
const policyUrl = pathToFileURL(resolve(rootDir, 'functions/lib/accessPolicy.js')).href;
const policyCallableUrl = pathToFileURL(resolve(rootDir, 'functions/lib/policyCallable.js')).href;
const runtimeUrl = pathToFileURL(resolve(rootDir, 'functions/lib/runtime.js')).href;

const [indexMod, policyMod, policyCallableMod, runtimeMod] = await Promise.all([
  import(indexUrl),
  import(policyUrl),
  import(policyCallableUrl),
  import(runtimeUrl),
]);

const ACTION_ACCESS_POLICY = policyMod.ACTION_ACCESS_POLICY;
const expectedRpcEntries = Object.values(ACTION_ACCESS_POLICY).filter(
  (entry) => entry && entry.kind === 'rpc',
);
const expectedPolicyMap = new Map(expectedRpcEntries.map((entry) => [entry.id, entry]));

const NON_CALLABLE_FUNCTION_EXPORTS = new Set(['onExpenseWritten', 'onBillingBudgetAlert']);
const discoveredPolicyIds = new Set();
const callableExports = [];

for (const [exportName, exportValue] of Object.entries(indexMod)) {
  if (typeof exportValue !== 'function') {
    continue;
  }
  const endpoint = exportValue.__endpoint;
  if (!endpoint || typeof endpoint !== 'object') {
    // Plain re-exported helper functions (e.g., from pushTrigger.js) have no __endpoint
    continue;
  }
  if (NON_CALLABLE_FUNCTION_EXPORTS.has(exportName)) {
    continue;
  }
  if (!endpoint.callableTrigger) {
    continue;
  }

  callableExports.push(exportName);

  const singleId = exportValue.__policyId;
  const multiIds = exportValue.__policyIds;
  const ids =
    typeof singleId === 'string'
      ? [singleId]
      : Array.isArray(multiIds)
        ? multiIds
        : null;

  if (!ids || ids.length === 0) {
    throw new Error(
      `Callable export "${exportName}" is missing runtime __policyId / __policyIds metadata.`,
    );
  }

  for (const id of ids) {
    const policy = expectedPolicyMap.get(id);
    if (!policy) {
      throw new Error(
        `Callable export "${exportName}" references unknown RPC policyId "${String(id)}".`,
      );
    }
    if (policy.callableName && policy.callableName !== exportName) {
      throw new Error(
        `Policy "${id}" declares callableName "${policy.callableName}", but is bound to "${exportName}".`,
      );
    }
    if (discoveredPolicyIds.has(id)) {
      throw new Error(`Duplicate runtime registration for policyId "${id}".`);
    }
    discoveredPolicyIds.add(id);

    // Verify compiled Firebase v2 __endpoint billing-DoS caps & least-privilege SA
    if (
      endpoint.serviceAccountEmail !== 'functions-runtime@' ||
      endpoint.maxInstances !== 2 ||
      endpoint.concurrency !== 1 ||
      endpoint.availableMemoryMb !== 256 ||
      endpoint.timeoutSeconds !== 10 ||
      endpoint.cpu !== 'gcf_gen1' ||
      !Array.isArray(endpoint.region) ||
      endpoint.region[0] !== 'europe-west6'
    ) {
      throw new Error(
        `Callable "${exportName}" (${id}) __endpoint violates billing-DoS / SA caps: ${JSON.stringify(endpoint)}`,
      );
    }

    if (exportValue.__appCheckMode !== policy.appCheckMode) {
      throw new Error(
        `Callable "${exportName}" (${id}) __appCheckMode="${String(exportValue.__appCheckMode)}" does not match policy "${policy.appCheckMode}".`,
      );
    }
  }
}

if (callableExports.length !== 9) {
  throw new Error(
    `Expected 9 callable exports with __endpoint.callableTrigger, found ${callableExports.length}: ${callableExports.join(', ')}`,
  );
}

for (const expectedId of expectedPolicyMap.keys()) {
  if (!discoveredPolicyIds.has(expectedId)) {
    throw new Error(
      `RPC policy "${expectedId}" in ACTION_ACCESS_POLICY is not registered by any callable in functions/lib/index.js.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Behavioral runtime checks on compiled policyCallable.js & runtime.js
// ---------------------------------------------------------------------------
const { definePolicyActionRouter, definePolicyCallable, policyAction } = policyCallableMod;
const { resolveLiveCallerAuthContext } = runtimeMod;

// 1. Execution order: rateLimit -> validatePayload -> killSwitch -> handler
const callOrder = [];
const samplePreview = definePolicyCallable({
  policyId: 'rpc:previewInvite',
  runtimeDeps: {
    enforceRateLimit: () => callOrder.push('rateLimit'),
    assertKillSwitch: async () => {
      callOrder.push('killSwitch');
    },
  },
  validatePayload: (p) => {
    callOrder.push('validatePayload');
    return p;
  },
  handler: async () => {
    callOrder.push('handler');
    return { ok: true };
  },
});
assert.equal(samplePreview.__policyId, 'rpc:previewInvite');
assert.equal(samplePreview.__appCheckMode, 'standard');
assert.ok(samplePreview.__endpoint?.callableTrigger);
await samplePreview.run({ data: { tripId: 't1' }, auth: { uid: 'u1', token: {} } });
assert.deepEqual(callOrder, ['rateLimit', 'validatePayload', 'killSwitch', 'handler']);

// 2. setFeatureFlags runs validatePayload BEFORE liveAuth (zero amplification) and maps unmet PLATFORM_ADMIN to permission-denied
callOrder.length = 0;
let liveAuthCalls = 0;
const sampleGate = definePolicyActionRouter({
  callableName: 'tripCreationGate',
  invalidActionMessage: 'bad action',
  runtimeDeps: {
    assertKillSwitch: async () => {
      callOrder.push('killSwitch');
    },
    resolveLiveAuth: async (uid) => {
      liveAuthCalls += 1;
      callOrder.push('liveAuth');
      return { uid, hasPasswordProvider: false, emailVerified: false };
    },
  },
  actions: {
    setFeatureFlags: policyAction({
      policyId: 'rpc:tripCreationGate.setFeatureFlags',
      validatePayload: (p) => {
        callOrder.push('validatePayload');
        if (p['bad']) {
          const err = new Error('bad payload');
          err.code = 'invalid-argument';
          throw err;
        }
        return p;
      },
      handler: async () => {
        callOrder.push('handler');
        return { saved: true };
      },
    }),
  },
});
assert.deepEqual(sampleGate.__policyIds, ['rpc:tripCreationGate.setFeatureFlags']);
assert.equal(sampleGate.__appCheckMode, 'limited_use');
await assert.rejects(() =>
  sampleGate.run({ data: { action: 'setFeatureFlags', bad: true }, auth: { uid: 'u1', token: {} } }),
);
assert.equal(liveAuthCalls, 0);

callOrder.length = 0;
await assert.rejects(
  () => sampleGate.run({ data: { action: 'setFeatureFlags' }, auth: { uid: 'u1', token: {} } }),
  (err) => err?.code === 'permission-denied',
);
assert.deepEqual(callOrder, ['validatePayload', 'killSwitch', 'liveAuth']);

// 3. Mixed appCheckMode in one router throws immediately
assert.throws(() =>
  definePolicyActionRouter({
    callableName: 'tripCreationGate',
    invalidActionMessage: 'bad',
    actions: {
      a: policyAction({ policyId: 'rpc:tripCreationGate.submit', handler: async () => undefined }),
      b: policyAction({ policyId: 'rpc:previewInvite', handler: async () => undefined }),
    },
  }),
);

// 4. Token-based non_anonymous rejects anonymous callers with EMAIL_LINK_REQUIRED
const sampleMerge = definePolicyActionRouter({
  callableName: 'mergeMembers',
  invalidActionMessage: 'bad',
  runtimeDeps: {
    assertKillSwitch: async () => undefined,
  },
  actions: {
    'transfer-session': policyAction({
      policyId: 'rpc:mergeMembers.transfer-session',
      handler: async () => ({ transferred: true }),
    }),
  },
});
await assert.rejects(
  () =>
    sampleMerge.run({
      data: { action: 'transfer-session' },
      auth: { uid: 'u1', token: { firebase: { sign_in_provider: 'anonymous' } } },
    }),
  (err) => err?.code === 'failed-precondition' && String(err?.message).includes('EMAIL_LINK_REQUIRED'),
);

// 5. resolveLiveCallerAuthContext strictly checks password provider without relying on userRecord.email
assert.deepEqual(
  await resolveLiveCallerAuthContext('u_anon', async () => ({
    disabled: false,
    emailVerified: false,
    email: 'stale@example.com',
    providerData: [],
  })),
  { uid: 'u_anon', hasPasswordProvider: false, emailVerified: false },
);
assert.deepEqual(
  await resolveLiveCallerAuthContext('u_unverified', async () => ({
    disabled: false,
    emailVerified: false,
    providerData: [{ providerId: 'password' }],
  })),
  { uid: 'u_unverified', hasPasswordProvider: true, emailVerified: false },
);
assert.deepEqual(
  await resolveLiveCallerAuthContext('u_verified', async () => ({
    disabled: false,
    emailVerified: true,
    providerData: [{ providerId: 'password' }],
  })),
  { uid: 'u_verified', hasPasswordProvider: true, emailVerified: true },
);
await assert.rejects(
  () =>
    resolveLiveCallerAuthContext('u_disabled', async () => ({
      disabled: true,
      emailVerified: true,
      providerData: [{ providerId: 'password' }],
    })),
  (err) => err?.code === 'permission-denied',
);

console.log(
  `Functions policy check OK (${callableExports.length} callables, ${discoveredPolicyIds.size} RPC policies + runtime wrapper/auth checks verified with intact __endpoint metadata).`,
);
