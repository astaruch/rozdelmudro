/**
 * functions/src/policyCallable.ts
 *
 * Declarative Cloud Functions v2 callable wrappers bound directly to `ACTION_ACCESS_POLICY`.
 *
 * Invariants:
 * 1. Zero Firestore data reads in this wrapper (only delegates kill-switch & live Auth checks
 *    to `runtime.ts` in canonical order: `requireCallerUid` -> `extractObjectPayload` ->
 *    `resolveAction` -> `enforceCallableRateLimit` -> `validatePayload` ->
 *    `assertKillSwitchNotActive` -> `enforceCallerAuth` -> `handler`).
 * 2. Mutates `onCall(...)`'s returned function IN PLACE (`Object.assign`) so Firebase CLI's
 *    `__endpoint` discovery metadata is never stripped by a wrapper closure.
 * 3. Every action router asserts uniform `appCheckMode` across all its registered actions
 *    at module load time.
 */

import {
  HttpsError,
  onCall,
  type CallableFunction,
  type CallableOptions,
  type CallableRequest,
} from 'firebase-functions/v2/https';
import {
  ACTION_ACCESS_POLICY,
  type ActionPolicyEntry,
  type ActionPolicyId,
  type AppCheckMode,
} from './accessPolicy.js';
import { RpcError, type CallerAuthContext } from './handlers.js';
import {
  assertKillSwitchNotActive,
  enforceCallableRateLimit,
  extractObjectPayload,
  FUNCTION_RUNTIME_OPTIONS,
  isNonAnonymousRequest,
  isVerifiedEmailRequest,
  mapErrorToHttpsError,
  MUTATION_RUNTIME_OPTIONS,
  requireCallerUid,
  resolveLiveCallerAuthContext,
} from './runtime.js';

export interface PolicyExecutionContext<TPayload extends object = Record<string, unknown>> {
  readonly uid: string;
  readonly payload: TPayload;
  readonly request: CallableRequest<unknown>;
  readonly policy: ActionPolicyEntry;
  readonly callerAuth?: CallerAuthContext;
}

export interface PolicyRuntimeDeps {
  readonly assertKillSwitch?: () => Promise<void>;
  readonly enforceRateLimit?: (
    bucketName: string,
    uid: string,
    request: CallableRequest<unknown>,
    limitPerMin: number,
  ) => void;
  readonly resolveLiveAuth?: (uid: string) => Promise<CallerAuthContext>;
}

export interface DefinePolicyCallableConfig<
  TPayload extends object,
  TRes,
  TValidated = TPayload,
> {
  readonly policyId: ActionPolicyId;
  readonly validatePayload?: (payload: TPayload) => TValidated;
  readonly runtimeDeps?: PolicyRuntimeDeps;
  readonly handler: (
    ctx: Omit<PolicyExecutionContext<TPayload>, 'payload'> & { readonly payload: TValidated },
  ) => Promise<TRes>;
}

export interface PolicyActionHandler<TRes, TValidated = Record<string, unknown>> {
  readonly policyId: ActionPolicyId;
  readonly validatePayload?: (payload: Record<string, unknown>) => TValidated;
  readonly handler: (
    ctx: Omit<PolicyExecutionContext<Record<string, unknown>>, 'payload'> & {
      readonly payload: TValidated;
    },
  ) => Promise<TRes>;
}

type ErasedPolicyActionHandler<TRes> = {
  readonly policyId: ActionPolicyId;
  readonly validatePayload?: (payload: Record<string, unknown>) => unknown;
  readonly handler: (
    ctx: Omit<PolicyExecutionContext<Record<string, unknown>>, 'payload'> & {
      readonly payload: unknown;
    },
  ) => Promise<TRes>;
};

export function policyAction<TRes, TValidated = Record<string, unknown>>(
  action: PolicyActionHandler<TRes, TValidated>,
): ErasedPolicyActionHandler<TRes> {
  return action as unknown as ErasedPolicyActionHandler<TRes>;
}

export interface DefinePolicyActionRouterConfig<TRes> {
  readonly callableName: string;
  readonly resolveAction?: (payload: Record<string, unknown>) => string;
  readonly invalidActionMessage: string;
  readonly runtimeDeps?: PolicyRuntimeDeps;
  readonly actions: Record<string, ErasedPolicyActionHandler<TRes>>;
}

function resolveRuntimeOptionsForMode(mode: AppCheckMode): CallableOptions {
  return mode === 'limited_use' ? MUTATION_RUNTIME_OPTIONS : FUNCTION_RUNTIME_OPTIONS;
}

function requireRpcPolicy(policyId: ActionPolicyId): ActionPolicyEntry & { appCheckMode: AppCheckMode } {
  const policy = ACTION_ACCESS_POLICY[policyId] as ActionPolicyEntry | undefined;
  if (!policy || policy.kind !== 'rpc' || !policy.appCheckMode) {
    throw new Error(`Invalid RPC policyId "${String(policyId)}".`);
  }
  return policy as ActionPolicyEntry & { appCheckMode: AppCheckMode };
}

async function enforceCallerAuthPolicy(
  policy: ActionPolicyEntry,
  uid: string,
  request: CallableRequest<unknown>,
  resolveLiveAuth: (targetUid: string) => Promise<CallerAuthContext> = resolveLiveCallerAuthContext,
): Promise<CallerAuthContext | undefined> {
  if (policy.authCheck === 'live_account') {
    const liveAuth = await resolveLiveAuth(uid);
    if (policy.callerAuth === 'non_anonymous' && !liveAuth.hasPasswordProvider) {
      if (policy.requiredRole === 'PLATFORM_ADMIN') {
        throw new RpcError('permission-denied', 'Platform Admin account required.');
      }
      throw new RpcError(
        'failed-precondition',
        'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
      );
    }
    if (policy.callerAuth === 'verified') {
      if (!liveAuth.hasPasswordProvider || !liveAuth.emailVerified) {
        if (policy.requiredRole === 'PLATFORM_ADMIN') {
          throw new RpcError(
            'permission-denied',
            'Only a verified email/password Platform Admin can perform this action.',
          );
        }
        if (!liveAuth.hasPasswordProvider) {
          throw new RpcError(
            'failed-precondition',
            'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
          );
        }
        throw new RpcError(
          'failed-precondition',
          'EMAIL_NOT_VERIFIED: Verify your email address via the confirmation link first.',
        );
      }
    }
    return liveAuth;
  }

  // Token-claim auth check (zero Admin Auth API reads)
  if (policy.callerAuth === 'non_anonymous' && !isNonAnonymousRequest(request)) {
    if (policy.requiredRole === 'PLATFORM_ADMIN') {
      throw new RpcError('permission-denied', 'Platform Admin account required.');
    }
    throw new RpcError(
      'failed-precondition',
      'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
    );
  }

  if (policy.callerAuth === 'verified') {
    if (!isNonAnonymousRequest(request)) {
      if (policy.requiredRole === 'PLATFORM_ADMIN') {
        throw new RpcError(
          'permission-denied',
          'Only a verified email/password Platform Admin can perform this action.',
        );
      }
      throw new RpcError(
        'failed-precondition',
        'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
      );
    }
    if (!isVerifiedEmailRequest(request)) {
      if (policy.requiredRole === 'PLATFORM_ADMIN') {
        throw new RpcError(
          'permission-denied',
          'Only a verified email/password Platform Admin can perform this action.',
        );
      }
      throw new RpcError(
        'failed-precondition',
        'EMAIL_NOT_VERIFIED: Verify your email address via the confirmation link first.',
      );
    }
  }

  return undefined;
}

export type PolicyCallableFunction<TPayload, TRes> = CallableFunction<TPayload, Promise<TRes>> & {
  __policyId?: string;
  __policyIds?: readonly string[];
  __appCheckMode?: AppCheckMode;
  __endpoint?: Record<string, unknown>;
};

export function definePolicyCallable<
  TPayload extends object = Record<string, unknown>,
  TRes = unknown,
  TValidated = TPayload,
>(
  config: DefinePolicyCallableConfig<TPayload, TRes, TValidated>,
): PolicyCallableFunction<TPayload, TRes> {
  const policy = requireRpcPolicy(config.policyId);
  const runtimeOptions = resolveRuntimeOptionsForMode(policy.appCheckMode);

  const assertKillSwitch = config.runtimeDeps?.assertKillSwitch ?? assertKillSwitchNotActive;
  const enforceRateLimit = config.runtimeDeps?.enforceRateLimit ?? enforceCallableRateLimit;
  const resolveLiveAuth = config.runtimeDeps?.resolveLiveAuth ?? resolveLiveCallerAuthContext;

  const fn = onCall(
    runtimeOptions,
    async (request: CallableRequest<TPayload>): Promise<TRes> => {
      const uid = requireCallerUid(request);
      try {
        const rawPayload = extractObjectPayload<TPayload>(request.data);
        if (typeof policy.rateLimitPerMin === 'number' && policy.rateLimitPerMin > 0) {
          enforceRateLimit(
            policy.callableName ?? policy.id,
            uid,
            request,
            policy.rateLimitPerMin,
          );
        }
        const validatedPayload = config.validatePayload
          ? config.validatePayload(rawPayload)
          : (rawPayload as unknown as TValidated);
        await assertKillSwitch();
        const callerAuth = await enforceCallerAuthPolicy(policy, uid, request, resolveLiveAuth);
        return await config.handler({
          uid,
          payload: validatedPayload,
          request,
          policy,
          ...(callerAuth ? { callerAuth } : {}),
        });
      } catch (err) {
        throw mapErrorToHttpsError(err);
      }
    },
  );

  // Mutate in place to preserve Firebase CLI's `__endpoint` callable metadata
  return Object.assign(fn, {
    __policyId: policy.id,
    __appCheckMode: policy.appCheckMode,
  });
}

export function definePolicyActionRouter<TRes = unknown>(
  config: DefinePolicyActionRouterConfig<TRes>,
): PolicyCallableFunction<Record<string, unknown>, TRes> {
  const entries = Object.entries(config.actions);
  if (entries.length === 0) {
    throw new Error(`Policy action router "${config.callableName}" must define at least one action.`);
  }

  let sharedAppCheckMode: AppCheckMode | null = null;
  const policyIds: ActionPolicyId[] = [];
  const resolvedHandlers = new Map<
    string,
    {
      policy: ActionPolicyEntry & { appCheckMode: AppCheckMode };
      actionConfig: ErasedPolicyActionHandler<TRes>;
    }
  >();

  for (const [actionKey, actionConfig] of entries) {
    const policy = requireRpcPolicy(actionConfig.policyId);
    if (policy.callableName && policy.callableName !== config.callableName) {
      throw new Error(
        `Policy "${policy.id}" belongs to callable "${policy.callableName}", not "${config.callableName}".`,
      );
    }
    if (sharedAppCheckMode === null) {
      sharedAppCheckMode = policy.appCheckMode;
    } else if (sharedAppCheckMode !== policy.appCheckMode) {
      throw new Error(
        `Policy action router "${config.callableName}" mixes App Check modes ("${sharedAppCheckMode}" vs "${policy.appCheckMode}" on "${policy.id}").`,
      );
    }
    policyIds.push(actionConfig.policyId);
    resolvedHandlers.set(actionKey, { policy, actionConfig });
  }

  const runtimeOptions = resolveRuntimeOptionsForMode(sharedAppCheckMode!);
  const assertKillSwitch = config.runtimeDeps?.assertKillSwitch ?? assertKillSwitchNotActive;
  const enforceRateLimit = config.runtimeDeps?.enforceRateLimit ?? enforceCallableRateLimit;
  const resolveLiveAuth = config.runtimeDeps?.resolveLiveAuth ?? resolveLiveCallerAuthContext;

  const fn = onCall(
    runtimeOptions,
    async (request: CallableRequest<Record<string, unknown>>): Promise<TRes> => {
      const uid = requireCallerUid(request);
      try {
        const rawPayload = extractObjectPayload<Record<string, unknown>>(request.data);
        const actionKey = config.resolveAction
          ? config.resolveAction(rawPayload)
          : typeof rawPayload['action'] === 'string'
            ? rawPayload['action']
            : '';
        const resolved = resolvedHandlers.get(actionKey);
        if (!resolved) {
          throw new RpcError('invalid-argument', config.invalidActionMessage);
        }

        const { policy, actionConfig } = resolved;
        if (typeof policy.rateLimitPerMin === 'number' && policy.rateLimitPerMin > 0) {
          enforceRateLimit(
            `${config.callableName}:${actionKey}`,
            uid,
            request,
            policy.rateLimitPerMin,
          );
        }
        const validatedPayload = actionConfig.validatePayload
          ? actionConfig.validatePayload(rawPayload)
          : rawPayload;
        await assertKillSwitch();
        const callerAuth = await enforceCallerAuthPolicy(policy, uid, request, resolveLiveAuth);
        return await actionConfig.handler({
          uid,
          payload: validatedPayload,
          request,
          policy,
          ...(callerAuth ? { callerAuth } : {}),
        });
      } catch (err) {
        if (err instanceof HttpsError) {
          throw err;
        }
        throw mapErrorToHttpsError(err);
      }
    },
  );

  // Mutate in place to preserve Firebase CLI's `__endpoint` callable metadata
  return Object.assign(fn, {
    __policyIds: Object.freeze(policyIds),
    __appCheckMode: sharedAppCheckMode!,
  });
}
