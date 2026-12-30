// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTION_ACCESS_POLICY,
  assertMemberPolicy,
  deriveMemberAccessLevel,
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  isNonAnonymousAuthToken,
  listRpcPolicyEntries,
  MEMBER_PROTECTION_MODES,
  memberHasPin,
  parseProtectionMode,
  resolveMemberCapabilities,
  type MemberProtectionMode,
  type MemberProtectionSnapshot,
} from '../domain/security/accessPolicy';

const ROOT_DIR = resolve(__dirname, '../..');

describe('Single-Source Access Policy & Declarative Callable Guardrails', () => {
  it('enforces functions/src/index.ts wraps every callable via definePolicyCallable / definePolicyActionRouter (zero raw onCall) with 1-to-1 registry coverage', () => {
    const indexSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
    const policyCallableSrc = readFileSync(
      resolve(ROOT_DIR, 'functions/src/policyCallable.ts'),
      'utf8',
    );
    const accessPolicySrc = readFileSync(
      resolve(ROOT_DIR, 'functions/src/accessPolicy.ts'),
      'utf8',
    );
    const memberBatchCoreSrc = readFileSync(
      resolve(ROOT_DIR, 'functions/src/memberBatchCore.ts'),
      'utf8',
    );

    // 1. Pure shared core modules have zero imports
    expect(Array.from(accessPolicySrc.matchAll(/^\s*import\s+/gm))).toHaveLength(0);
    expect(Array.from(memberBatchCoreSrc.matchAll(/^\s*import\s+/gm))).toHaveLength(0);

    // 2. index.ts never imports or invokes raw onCall directly
    expect(indexSrc).not.toMatch(/\bonCall\b/);

    // 3. policyCallable.ts performs zero direct Firestore reads (only delegates kill-switch to runtime.ts)
    expect(policyCallableSrc).not.toContain('firebase-admin/firestore');
    expect(policyCallableSrc).not.toContain('getFirestore');
    expect(policyCallableSrc).not.toContain('runTransaction');

    // 4. Every RPC policy in ACTION_ACCESS_POLICY is referenced verbatim in index.ts
    const rpcPolicies = listRpcPolicyEntries();
    const indexPolicyRefs = Array.from(
      indexSrc.matchAll(/policyId:\s*'([^']+)'/g),
      (m) => m[1]!,
    );
    expect(new Set(indexPolicyRefs).size).toBe(indexPolicyRefs.length);
    expect(new Set(indexPolicyRefs)).toEqual(new Set(rpcPolicies.map((p) => p.id)));

    // 5. Uniform appCheckMode per multi-action callable router
    const modesByCallable = new Map<string, Set<string>>();
    for (const entry of rpcPolicies) {
      expect(entry.callableName, `RPC policy ${entry.id} missing callableName`).toBeTruthy();
      expect(entry.appCheckMode, `RPC policy ${entry.id} missing appCheckMode`).toBeTruthy();
      const set = modesByCallable.get(entry.callableName!) ?? new Set<string>();
      set.add(entry.appCheckMode!);
      modesByCallable.set(entry.callableName!, set);
    }
    for (const [callableName, modes] of modesByCallable.entries()) {
      expect(
        modes.size,
        `Callable "${callableName}" mixes App Check modes: ${Array.from(modes).join(', ')}`,
      ).toBe(1);
    }

    // 6. Client MUTATION_CALLABLE_OPTIONS parity with server limited_use policies
    const repoSrc = readFileSync(resolve(ROOT_DIR, 'src/sync/firebaseRepository.ts'), 'utf8');
    const limitedUseCallables = Array.from(modesByCallable.entries())
      .filter(([, modes]) => modes.has('limited_use'))
      .map(([name]) => name)
      .sort();
    expect(limitedUseCallables).toEqual(['joinTrip', 'tripCreationGate', 'verifyOrSetPin']);
    for (const callableName of limitedUseCallables) {
      expect(repoSrc).toMatch(
        new RegExp(`rt\\.functions,\\s*'${callableName}',\\s*MUTATION_CALLABLE_OPTIONS`),
      );
    }
    for (const standardCallable of [
      'previewInvite',
      'rotateInviteSecret',
      'mergeMembers',
      'manageTripMembers',
      'tripCreationGateRead',
    ]) {
      expect(repoSrc).not.toMatch(
        new RegExp(`'${standardCallable}'\\s*,\\s*MUTATION_CALLABLE_OPTIONS`),
      );
    }
  });

  it('verifies pure protection helpers, effective-owner predicate, and assertMemberPolicy truth table', () => {
    expect(parseProtectionMode('open')).toBe('open');
    expect(parseProtectionMode('pin')).toBe('pin');
    expect(parseProtectionMode('account')).toBe('account');
    expect(parseProtectionMode('account_pin')).toBe('account_pin');
    expect(parseProtectionMode(undefined)).toBeNull();
    expect(parseProtectionMode(null)).toBeNull();
    expect(parseProtectionMode('legacy')).toBeNull();

    expect(isMemberProtected('open')).toBe(false);
    expect(isMemberProtected('pin')).toBe(true);
    expect(isMemberProtected('account')).toBe(true);
    expect(isMemberProtected('account_pin')).toBe(true);

    expect(memberHasPin('open')).toBe(false);
    expect(memberHasPin('pin')).toBe(true);
    expect(memberHasPin('account')).toBe(false);
    expect(memberHasPin('account_pin')).toBe(true);

    expect(isAccountProtected('open')).toBe(false);
    expect(isAccountProtected('pin')).toBe(false);
    expect(isAccountProtected('account')).toBe(true);
    expect(isAccountProtected('account_pin')).toBe(true);

    const openSlot: MemberProtectionSnapshot = {
      protectionMode: 'open',
      accountOwnerUid: null,
      claimedByUids: ['uid_a', 'uid_b'],
    };
    const pinSlot: MemberProtectionSnapshot = {
      protectionMode: 'pin',
      accountOwnerUid: null,
      claimedByUids: ['uid_a', 'uid_b'],
    };
    const accountSlot: MemberProtectionSnapshot = {
      protectionMode: 'account',
      accountOwnerUid: 'uid_owner',
      claimedByUids: ['uid_owner'],
    };
    const accountPinSlot: MemberProtectionSnapshot = {
      protectionMode: 'account_pin',
      accountOwnerUid: 'uid_owner',
      claimedByUids: ['uid_owner', 'uid_temp_pin'],
    };

    // Effective owner across all 4 modes
    expect(isEffectiveMemberOwner(openSlot, 'uid_a')).toBe(true);
    expect(isEffectiveMemberOwner(openSlot, 'uid_stranger')).toBe(false);
    expect(isEffectiveMemberOwner(pinSlot, 'uid_b')).toBe(true);
    expect(isEffectiveMemberOwner(accountSlot, 'uid_owner')).toBe(true);
    expect(isEffectiveMemberOwner(accountSlot, 'uid_stranger')).toBe(false);
    expect(isEffectiveMemberOwner(accountPinSlot, 'uid_owner')).toBe(true);
    // CRITICAL: temporary PIN device is claimant, NOT effective owner on account_pin
    expect(isEffectiveMemberOwner(accountPinSlot, 'uid_temp_pin')).toBe(false);

    // assertMemberPolicy enforces effective_owner on verifyOrSetPin.disable
    const disablePolicy = ACTION_ACCESS_POLICY['rpc:verifyOrSetPin.disable'];
    expect(assertMemberPolicy(disablePolicy, { uid: 'uid_owner', member: accountPinSlot }).ok).toBe(
      true,
    );
    expect(
      assertMemberPolicy(disablePolicy, { uid: 'uid_temp_pin', member: accountPinSlot }),
    ).toMatchObject({ ok: false, code: 'permission-denied' });
    expect(assertMemberPolicy(disablePolicy, { uid: 'uid_a', member: openSlot })).toMatchObject({
      ok: false,
      code: 'failed-precondition',
    });

    // admin-reset rejects account (no PIN) and non-admin callers
    const adminResetPolicy = ACTION_ACCESS_POLICY['rpc:verifyOrSetPin.admin-reset'];
    expect(
      assertMemberPolicy(adminResetPolicy, {
        uid: 'uid_admin',
        isTripAdmin: true,
        member: accountSlot,
      }),
    ).toMatchObject({ ok: false, code: 'failed-precondition' });
    expect(
      assertMemberPolicy(adminResetPolicy, {
        uid: 'uid_non_admin',
        isTripAdmin: false,
        member: pinSlot,
      }),
    ).toMatchObject({ ok: false, code: 'permission-denied' });
    expect(
      assertMemberPolicy(adminResetPolicy, {
        uid: 'uid_admin',
        isTripAdmin: true,
        member: accountPinSlot,
      }).ok,
    ).toBe(true);
  });

  it('verifies resolveMemberCapabilities truth table across all 4 protection modes and caller roles', () => {
    const modes: Record<MemberProtectionMode, MemberProtectionSnapshot> = {
      open: { protectionMode: 'open', accountOwnerUid: null, claimedByUids: ['uid_guest'] },
      pin: { protectionMode: 'pin', accountOwnerUid: null, claimedByUids: ['uid_pin'] },
      account: { protectionMode: 'account', accountOwnerUid: 'uid_acc', claimedByUids: ['uid_acc'] },
      account_pin: {
        protectionMode: 'account_pin',
        accountOwnerUid: 'uid_acc',
        claimedByUids: ['uid_acc', 'uid_temp'],
      },
    };

    // L1 Open Guest: IBAN blocked, push blocked, global wallet blocked, PIN manageable
    const l1 = resolveMemberCapabilities({
      uid: 'uid_guest',
      isAnonymous: true,
      emailVerified: false,
      member: modes.open,
    });
    expect(l1.accessLevel).toBe('guest');
    expect(l1.canEditTripPaymentProfile).toBe(false);
    expect(l1.canEditGlobalSavedPayments).toBe(false);
    expect(l1.canReceiveTripPush).toBe(false);
    expect(l1.canEnableProfilePush).toBe(false);
    expect(l1.canRenameMember).toBe(true);
    expect(l1.canManageMemberPin).toBe(true);
    expect(l1.canDisablePinWithoutCurrent).toBe(false);
    expect(l1.canRequestNewTrip).toBe(false);

    // L2 PIN Guest: per-trip IBAN + trip push unlocked, global wallet & admin still blocked
    const l2 = resolveMemberCapabilities({
      uid: 'uid_pin',
      isAnonymous: true,
      emailVerified: false,
      member: modes.pin,
    });
    expect(l2.accessLevel).toBe('pin_guest');
    expect(l2.canEditTripPaymentProfile).toBe(true);
    expect(l2.canEditGlobalSavedPayments).toBe(false);
    expect(l2.canReceiveTripPush).toBe(true);
    expect(l2.canEnableProfilePush).toBe(true);
    expect(l2.canManageMemberPin).toBe(true);
    expect(l2.canDisablePinWithoutCurrent).toBe(false);

    // L3 Account owner on account_pin: full control + owner PIN waiver + admin promotion of account targets only
    const l3Owner = resolveMemberCapabilities({
      uid: 'uid_acc',
      isAnonymous: false,
      emailVerified: true,
      isTripAdmin: true,
      member: modes.account_pin,
    });
    expect(l3Owner.accessLevel).toBe('account');
    expect(l3Owner.canEditTripPaymentProfile).toBe(true);
    expect(l3Owner.canEditGlobalSavedPayments).toBe(true);
    expect(l3Owner.canReceiveTripPush).toBe(true);
    expect(l3Owner.canManageMemberPin).toBe(true);
    expect(l3Owner.canDisablePinWithoutCurrent).toBe(true);
    expect(l3Owner.canRequestNewTrip).toBe(true);
    expect(l3Owner.isTempPinGuest).toBe(false);
    expect(l3Owner.canPromoteTargetToAdmin(modes.open)).toBe(false);
    expect(l3Owner.canPromoteTargetToAdmin(modes.pin)).toBe(false);
    expect(l3Owner.canPromoteTargetToAdmin(modes.account)).toBe(true);
    expect(l3Owner.canPromoteTargetToAdmin(modes.account_pin)).toBe(true);

    // Temporary PIN guest on account_pin: receives push, CANNOT edit IBAN, rename, or manage PIN!
    const tempPinGuest = resolveMemberCapabilities({
      uid: 'uid_temp',
      isAnonymous: true,
      emailVerified: false,
      member: modes.account_pin,
    });
    expect(tempPinGuest.accessLevel).toBe('pin_guest');
    expect(tempPinGuest.isTempPinGuest).toBe(true);
    expect(tempPinGuest.isEffectiveOwner).toBe(false);
    expect(tempPinGuest.canReceiveTripPush).toBe(true);
    expect(tempPinGuest.canEditTripPaymentProfile).toBe(false);
    expect(tempPinGuest.canRenameMember).toBe(false);
    expect(tempPinGuest.canManageMemberPin).toBe(false);
    expect(tempPinGuest.canDisablePinWithoutCurrent).toBe(false);

    // Multi-trip L2 anonymous user on an open trip still unlocks Profile Push via hasAnyProtectedTrip
    const multiTripL2 = resolveMemberCapabilities({
      uid: 'uid_guest',
      isAnonymous: true,
      emailVerified: false,
      member: modes.open,
      hasAnyProtectedTrip: true,
    });
    expect(multiTripL2.canReceiveTripPush).toBe(false);
    expect(multiTripL2.canEnableProfilePush).toBe(true);
    expect(
      deriveMemberAccessLevel({
        isAnonymous: true,
        member: modes.open,
        uid: 'uid_guest',
        hasAnyProtectedTrip: true,
      }),
    ).toBe('pin_guest');

    expect(MEMBER_PROTECTION_MODES).toEqual(['open', 'pin', 'account', 'account_pin']);
  });

  it('mirrors firestore.rules isNonAnonymousAuth() in isNonAnonymousAuthToken and delegates from runtime.ts (R1-02)', () => {
    const runtimeSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/runtime.ts'), 'utf8');
    expect(runtimeSrc).toContain('return isNonAnonymousAuthToken(request.auth?.token);');

    expect(
      isNonAnonymousAuthToken({ firebase: { sign_in_provider: 'anonymous', identities: {} } }),
    ).toBe(false);
    expect(
      isNonAnonymousAuthToken({
        firebase: { sign_in_provider: 'anonymous', identities: { email: ['user@example.com'] } },
      }),
    ).toBe(true);
    expect(
      isNonAnonymousAuthToken({
        firebase: { sign_in_provider: 'password', identities: { email: ['user@example.com'] } },
      }),
    ).toBe(true);
    expect(
      isNonAnonymousAuthToken({ firebase: { sign_in_provider: 'anonymous', identities: [] } }),
    ).toBe(false);
    expect(isNonAnonymousAuthToken({})).toBe(false);
    expect(isNonAnonymousAuthToken(undefined)).toBe(false);
  });

  it('keeps client tsconfig.app.json strictly isolated from functions/node_modules and server-SDK modules (CI parity)', () => {
    const collectSourceFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          out.push(...collectSourceFiles(fullPath));
        } else if (/\.(ts|tsx|mts|cts)$/.test(entry.name)) {
          out.push(fullPath);
        }
      }
      return out;
    };

    // 1. Static import guardrail: no file in src/ may import server-SDK-bearing files in functions/src/
    const forbiddenImportRe =
      /(?:from\s+['"]|import\(\s*['"])[^'"]*functions\/src\/(?:runtime|index|policyCallable)(?:\.(?:ts|js))?['"]/;
    const staticViolations: string[] = [];
    for (const file of collectSourceFiles(resolve(ROOT_DIR, 'src'))) {
      const content = readFileSync(file, 'utf8');
      if (forbiddenImportRe.test(content)) {
        staticViolations.push(file.slice(ROOT_DIR.length + 1));
      }
    }
    expect(staticViolations).toEqual([]);

    // 2. Transitive compiler-graph guardrail: catches leaks into functions/node_modules even when installed locally
    const tscBin = resolve(ROOT_DIR, 'node_modules/typescript/bin/tsc');
    const resolvedFiles = execFileSync(
      process.execPath,
      [tscBin, '-p', 'tsconfig.app.json', '--noEmit', '--listFilesOnly'],
      { cwd: ROOT_DIR, encoding: 'utf8' },
    )
      .split(/\r?\n/)
      .filter(Boolean);
    const leakedSdkFiles = resolvedFiles.filter((p) =>
      /(?:^|[\\/])(?:functions|tools[\\/]firebase-cli)[\\/]node_modules[\\/]/.test(p),
    );
    expect(leakedSdkFiles).toEqual([]);
  }, 30_000);
});
