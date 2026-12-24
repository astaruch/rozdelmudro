import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App, filterValidLedgerExpenses } from '../App';
import { makeFeatureFlags } from './helpers/featureFlagFixtures';
import { buildProductionCsp } from '../../vite.config';
import type { Expense, Locale } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import {
  enqueueOutboxMutation,
  getOutboxMutation,
  getOutboxMutationsForTrip,
  markOutboxSyncing,
  recoverStaleSyncingMutations,
  requeueOutboxMutationAfterError,
  resolveOutboxConflict,
  STALE_OUTBOX_SYNCING_MS,
  wipeAllLocalData,
} from '../storage';
import {
  computeDisplayNameProfileUpdate,
  normalizeUserProfile,
} from '../sync/firebaseRepository';
import {
  buildExpensePermalink,
  buildInviteUrl,
  clearPendingInviteSession,
  closeLocalRepositoryDb,
  constantTimeEqualHex,
  consumeLocationRoute,
  consumePendingExpenseDeepLink,
  createLocalRepository,
  drainTripOutbox,
  getOrCreateLocalDeviceUid,
  hashPinPBKDF2,
  isFirebaseConfigured,
  mapFirebaseCallableError,
  PENDING_INVITE_SESSION_KEY,
  PIN_LOCKOUT_DURATION_MS,
  readPendingExpenseDeepLink,
  readPendingInviteSession,
  savePendingExpenseDeepLink,
  sha256Hex,
  SyncEngineError,
  SyncProvider,
  type TripRepository,
  verifyPinPBKDF2,
} from '../sync';
import { ThemeProvider } from '../theme/ThemeContext';

function renderApp(repo: TripRepository, locale: Locale = 'sk') {
  return render(
    createElement(
      ThemeProvider,
      { initialTheme: 'light', children: createElement(
        I18nProvider,
        { initialLocale: locale, children: createElement(
          SyncProvider,
          { repository: repo, children: createElement(App) },
        ) },
      ) },
    ),
  );
}

function makeExpense(overrides: Partial<Expense> & { tripId: string; payerMemberId: string }): Expense {
  const { tripId, payerMemberId, ...rest } = overrides;
  const id = rest.id ?? 'exp_1';
  const baseAmountMinor = rest.baseAmountMinor ?? 6000;
  return {
    id,
    tripId,
    type: 'expense',
    description: 'Skipass Jasná',
    payerMemberId,
    originalAmountMinor: baseAmountMinor,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor,
    splitMode: 'equal',
    splitInputs: { [payerMemberId]: 1 },
    splitsBaseMinorUnits: { [payerMemberId]: baseAmountMinor },
    expenseDate: '2026-11-29',
    revision: 1,
    createdAtIso: '2026-11-29T10:00:00.000Z',
    updatedAtIso: '2026-11-29T10:00:00.000Z',
    createdByMemberId: payerMemberId,
    createdByUid: 'uid_creator',
    updatedByMemberId: payerMemberId,
    updatedByUid: 'uid_creator',
    isDeleted: false,
    ...rest,
  };
}

describe('Phase 2 — URL Secret Stripping, Local Sync Repository, PIN Lockout, Outbox Drainer & Conflict Modal', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.history.replaceState(null, '', '/');
  });

  it('1. immediately strips ?k=<inviteSecret> from hash & search via history.replaceState while returning inviteSecret in memory', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    window.history.replaceState(null, '', '/rozdelmudro/?lang=en#/t/trip_jasna_27?k=secret_token_123456');
    replaceSpy.mockClear();

    const parsed = consumeLocationRoute(window);
    expect(parsed).toEqual({
      kind: 'invite',
      tripId: 'trip_jasna_27',
      inviteSecret: 'secret_token_123456',
    });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(window.location.href).not.toContain('secret_token_123456');
    expect(window.location.href).not.toContain('k=');
    expect(window.location.search).toBe('?lang=en');
    expect(window.location.hash).toBe('#/t/trip_jasna_27');
    expect(readPendingInviteSession('trip_jasna_27')).toEqual({
      tripId: 'trip_jasna_27',
      inviteSecret: 'secret_token_123456',
    });
    expect(readPendingInviteSession('other_trip')).toBeNull();
    clearPendingInviteSession();
    expect(window.sessionStorage.getItem(PENDING_INVITE_SESSION_KEY)).toBeNull();

    // Also strips ?k= placed in window.location.search or on malformed routes
    window.history.replaceState(null, '', '/?k=leak_in_search_999999#/t/trip_jasna_27');
    const parsedFromSearch = consumeLocationRoute(window);
    expect(parsedFromSearch).toEqual({
      kind: 'invite',
      tripId: 'trip_jasna_27',
      inviteSecret: 'leak_in_search_999999',
    });
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('leak_in_search_999999');

    // Rejects prototype-pollution route IDs while still stripping ?k=
    window.history.replaceState(null, '', '/#/t/__proto__?k=secret_proto_123456');
    const protoRoute = consumeLocationRoute(window);
    expect(protoRoute).toEqual({ kind: 'home' });
    expect(window.location.href).not.toContain('secret_proto_123456');
  });

  it('2. preserves pendingExpenseId and pendingInvite in sessionStorage across reloads and omits secrets from expense permalinks', async () => {
    const permalink = buildExpensePermalink('trip_abc', 'exp_dinner_42', {
      origin: 'https://astaruch.github.io',
      pathname: '/rozdelmudro/',
    });
    expect(permalink).toBe('https://astaruch.github.io/rozdelmudro/#/t/trip_abc/e/exp_dinner_42');
    expect(permalink).not.toContain('?k=');

    const inviteLink = buildInviteUrl('trip_abc', 'sec_987654', {
      origin: 'https://astaruch.github.io',
      pathname: '/rozdelmudro/',
    });
    expect(inviteLink).toBe('https://astaruch.github.io/rozdelmudro/#/t/trip_abc?k=sec_987654');

    savePendingExpenseDeepLink('trip_abc', 'exp_dinner_42');
    expect(window.sessionStorage.getItem('pendingExpenseId')).toBe('exp_dinner_42');
    expect(readPendingExpenseDeepLink('other_trip')).toBeNull();
    expect(readPendingExpenseDeepLink('trip_abc')).toEqual({
      tripId: 'trip_abc',
      expenseId: 'exp_dinner_42',
    });

    const consumed = consumePendingExpenseDeepLink('trip_abc');
    expect(consumed).toBe('exp_dinner_42');
    expect(window.sessionStorage.getItem('pendingExpenseId')).toBeNull();

    // Verify F5 reload resilience: after ?k= is stripped from URL, remounting App on #/t/<tripId>
    // resumes the pending Group Invitation from tab-scoped sessionStorage until cancelled or joined
    const hostRepo = createLocalRepository({ uidOverride: 'uid_host_refresh' });
    const hostTrip = await hostRepo.createTrip({
      name: 'Víkend Roháče',
      baseCurrency: 'EUR',
      creatorNickname: 'Host',
      initialMemberNames: ['Barbora'],
    });
    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_refresh' });
    window.history.replaceState(
      null,
      '',
      `/rozdelmudro/#/t/${hostTrip.trip.id}?k=${hostTrip.inviteSecret}`,
    );

    const firstMount = renderApp(inviteeRepo, 'en');
    await waitFor(() => {
      expect(screen.getByText('Víkend Roháče')).toBeInTheDocument();
    });
    expect(window.location.href).not.toContain(hostTrip.inviteSecret);
    expect(window.location.hash).toBe(`#/t/${hostTrip.trip.id}`);
    firstMount.unmount();

    // Simulate browser F5 reload on the stripped URL `#/t/<tripId>` (zero ?k= in URL!)
    const reloadedMount = renderApp(inviteeRepo, 'en');
    await waitFor(() => {
      expect(screen.getByText('Víkend Roháče')).toBeInTheDocument();
      expect(screen.getByText(/Barbora/)).toBeInTheDocument();
    });
    reloadedMount.unmount();
    await wipeAllLocalData();
    expect(window.sessionStorage.getItem(PENDING_INVITE_SESSION_KEY)).toBeNull();
  });

  it('3. hashes 4-digit PINs with 100k PBKDF2-SHA256 + random salt and verifies in constant time', async () => {
    const digestA = await sha256Hex('rozdelmudro-secret');
    const digestB = await sha256Hex('rozdelmudro-secret');
    const digestC = await sha256Hex('other-secret');
    expect(constantTimeEqualHex(digestA, digestB)).toBe(true);
    expect(constantTimeEqualHex(digestA, digestC)).toBe(false);

    const record1 = await hashPinPBKDF2('2580');
    const record2 = await hashPinPBKDF2('2580');
    expect(record1.iterations).toBe(100_000);
    expect(record1.saltHex).not.toBe(record2.saltHex);
    expect(record1.hashHex).not.toBe(record2.hashHex);

    expect(await verifyPinPBKDF2('2580', record1)).toBe(true);
    expect(await verifyPinPBKDF2('2581', record1)).toBe(false);
    expect(await verifyPinPBKDF2('12ab', record1)).toBe(false);

    expect(isFirebaseConfigured({ VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_PROJECT_ID: '' })).toBe(
      false,
    );
    expect(
      isFirebaseConfigured({
        VITE_FIREBASE_API_KEY: 'synthetic_key',
        VITE_FIREBASE_PROJECT_ID: 'synthetic-proj',
      }),
    ).toBe(true);
  });

  it('4. supports trip creation, zero-PII previewInvite, unclaimed/new-member joins, and claimedByUids <= 5 bound', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await creatorRepo.createTrip({
      name: 'Skitrip Jasná 2027',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Michal'],
    });

    expect(created.trip.adminUids).toEqual(['uid_adam']);
    expect(created.trip.allowedUids).toEqual(['uid_adam']);

    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_martin_phone' });
    // Before joining, direct workspace read is strictly denied
    await expect(inviteeRepo.getTripWorkspace(created.trip.id)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });

    // Wrong invite secret is rejected
    await expect(inviteeRepo.previewInvite(created.trip.id, 'wrong_secret_token')).rejects.toMatchObject({
      code: 'INVALID_INVITE',
    });

    // Valid previewInvite returns ONLY trip metadata + member claim/lock flags
    const preview = await inviteeRepo.previewInvite(created.trip.id, created.inviteSecret);
    expect(preview.tripName).toBe('Skitrip Jasná 2027');
    expect(preview.baseCurrency).toBe('EUR');
    expect(preview.members).toHaveLength(3);
    expect(Object.keys(preview).sort()).toEqual([
      'baseCurrency',
      'isSettled',
      'members',
      'tripId',
      'tripName',
    ]);

    const martinPreview = preview.members.find((m) => m.nickname === 'Martin')!;
    expect(martinPreview.isClaimed).toBe(false);

    // Join by claiming Martin
    const joinedMartin = await inviteeRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martinPreview.id,
    });
    expect(joinedMartin.memberId).toBe(martinPreview.id);

    // Join as a brand-new member (Tomáš)
    const tomasRepo = createLocalRepository({ uidOverride: 'uid_tomas' });
    const joinedTomas = await tomasRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      newNickname: 'Tomáš',
    });
    const wsAfterTomas = await creatorRepo.getTripWorkspace(created.trip.id);
    expect(wsAfterTomas.members.map((m) => m.nickname)).toEqual([
      'Adam',
      'Martin',
      'Michal',
      'Tomáš',
    ]);
    expect(wsAfterTomas.trip.allowedUids).toContain('uid_tomas');
    expect(joinedTomas.tripName).toBe('Skitrip Jasná 2027');

    // Unlocked already-claimed member rejects hijack from another UID without PIN (#24 HIGH-1)
    const attackerRepo = createLocalRepository({ uidOverride: 'uid_attacker_hijack' });
    await expect(
      attackerRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martinPreview.id,
      }),
    ).rejects.toMatchObject({ code: 'MEMBER_ALREADY_CLAIMED' });

    // Same UID re-joining is idempotent
    const reJoinSameUid = await inviteeRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martinPreview.id,
    });
    expect(reJoinSameUid.memberId).toBe(martinPreview.id);

    // Once Martin enables 4-digit PIN lock, up to 5 total devices can claim with valid PIN; 6th rejects!
    await inviteeRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: martinPreview.id,
      mode: 'set',
      pin: '2468',
    });

    for (let dev = 2; dev <= 5; dev++) {
      const devRepo = createLocalRepository({ uidOverride: `uid_martin_dev_${dev}` });
      await devRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martinPreview.id,
        pin: '2468',
      });
    }
    const sixthDeviceRepo = createLocalRepository({ uidOverride: 'uid_martin_dev_6' });
    await expect(
      sixthDeviceRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martinPreview.id,
        pin: '2468',
      }),
    ).rejects.toMatchObject({ code: 'MAX_DEVICES_REACHED' });

    // P0 Fix (F-005): Merging differently claimed Tomas into PIN-locked Martin is strictly rejected
    await expect(
      creatorRepo.mergeMembers(created.trip.id, joinedTomas.memberId, martinPreview.id),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('5. enforces 4-digit PIN lock, 5-attempt / 15-minute lockout, and admin PIN reset clearing paymentProfiles', async () => {
    let simulatedNow = Date.parse('2026-11-29T12:00:00.000Z');
    const adminRepo = createLocalRepository({
      uidOverride: 'uid_admin',
      nowMs: () => simulatedNow,
    });
    const martinPhoneRepo = createLocalRepository({
      uidOverride: 'uid_martin_1',
      nowMs: () => simulatedNow,
    });
    const martinPcRepo = createLocalRepository({
      uidOverride: 'uid_martin_pc',
      nowMs: () => simulatedNow,
    });

    const created = await adminRepo.createTrip({
      name: 'Tatry PIN Test',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['Martin'],
    });
    const preview = await martinPhoneRepo.previewInvite(created.trip.id, created.inviteSecret);
    const martinId = preview.members.find((m) => m.nickname === 'Martin')!.id;

    await martinPhoneRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martinId,
    });

    // Martin enables 4-digit PIN lock
    const setRes = await martinPhoneRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: martinId,
      mode: 'set',
      pin: '7391',
    });
    expect(setRes.isLocked).toBe(true);

    // 5 wrong PIN attempts from PC trigger 15-minute lockout
    for (let attempt = 1; attempt <= 4; attempt++) {
      await expect(
        martinPcRepo.joinTrip({
          tripId: created.trip.id,
          inviteSecret: created.inviteSecret,
          memberId: martinId,
          pin: '0000',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PIN' });
    }

    await expect(
      martinPcRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martinId,
        pin: '0000',
      }),
    ).rejects.toMatchObject({ code: 'PIN_LOCKED_OUT' });

    // Even the CORRECT PIN is rejected while inside the 15-minute cooldown window
    simulatedNow += 5 * 60 * 1000;
    await expect(
      martinPcRepo.joinTrip({
        tripId: created.trip.id,
        inviteSecret: created.inviteSecret,
        memberId: martinId,
        pin: '7391',
      }),
    ).rejects.toMatchObject({ code: 'PIN_LOCKED_OUT' });

    // After 15 minutes pass, the correct PIN succeeds and appends PC UID without evicting phone UID
    simulatedNow += PIN_LOCKOUT_DURATION_MS;
    const pcJoin = await martinPcRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: martinId,
      pin: '7391',
    });
    expect(pcJoin.memberId).toBe(martinId);

    const ws = await adminRepo.getTripWorkspace(created.trip.id);
    const martinMember = ws.members.find((m) => m.id === martinId)!;
    expect(martinMember.claimedByUids).toEqual(['uid_martin_1', 'uid_martin_pc']);

    // Non-admin cannot run admin-reset
    await expect(
      martinPhoneRepo.setOrVerifyMemberPin({
        tripId: created.trip.id,
        memberId: martinId,
        mode: 'admin-reset',
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    // Admin can emergency-reset PIN, unlocking the profile
    const resetRes = await adminRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: martinId,
      mode: 'admin-reset',
    });
    expect(resetRes.isLocked).toBe(false);
  });

  it('6. handles retroactive renameMember, subgroups CRUD, rotateInviteSecret, and exact-sum mergeMembers', async () => {
    const adminRepo = createLocalRepository({ uidOverride: 'uid_admin' });
    const memberRepo = createLocalRepository({ uidOverride: 'uid_m2' });

    const created = await adminRepo.createTrip({
      name: 'Alps Merge & Subgroups',
      baseCurrency: 'CHF',
      creatorNickname: 'Adam',
      initialMemberNames: ['Mato', 'Martin Dup', 'Michal'],
    });
    const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
    const adam = ws0.members.find((m) => m.nickname === 'Adam')!;
    const mato = ws0.members.find((m) => m.nickname === 'Mato')!;
    const martinDup = ws0.members.find((m) => m.nickname === 'Martin Dup')!;
    const michal = ws0.members.find((m) => m.nickname === 'Michal')!;

    await memberRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: mato.id,
    });

    // Regular member cannot rename Adam, but CAN rename their own claimed profile retroactively
    await expect(memberRepo.renameMember(created.trip.id, adam.id, 'Hijack')).rejects.toBeInstanceOf(
      SyncEngineError,
    );
    await memberRepo.renameMember(created.trip.id, mato.id, 'Martin K.');

    // Subgroups CRUD
    const sg = await memberRepo.saveSubgroup(created.trip.id, {
      name: 'Auto 1',
      memberIds: [adam.id, mato.id, martinDup.id],
    });
    expect(sg.name).toBe('Auto 1');

    // Seed an expense where BOTH mato (2000) and martinDup (1500) + adam (2500) = 6000 participate
    await adminRepo.seedServerExpenseForSync(
      makeExpense({
        id: 'exp_shared_car',
        tripId: created.trip.id,
        payerMemberId: martinDup.id,
        originalCurrency: 'CHF',
        originalAmountMinor: 6000,
        baseAmountMinor: 6000,
        splitMode: 'exact',
        splitInputs: { [adam.id]: 2500, [mato.id]: 2000, [martinDup.id]: 1500 },
        splitsBaseMinorUnits: { [adam.id]: 2500, [mato.id]: 2000, [martinDup.id]: 1500 },
      }),
    );

    // Admin merges `Martin Dup` -> `Martin K.` (`mato`)
    await expect(
      memberRepo.mergeMembers(created.trip.id, martinDup.id, mato.id),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const mergeRes = await adminRepo.mergeMembers(created.trip.id, martinDup.id, mato.id);
    expect(mergeRes.updatedExpenseCount).toBe(1);

    const wsAfterMerge = await adminRepo.getTripWorkspace(created.trip.id);
    expect(wsAfterMerge.members.map((m) => m.nickname)).toEqual(['Adam', 'Martin K.', 'Michal']);
    const mergedExp = wsAfterMerge.expenses.find((e) => e.id === 'exp_shared_car')!;
    expect(mergedExp.payerMemberId).toBe(mato.id);
    expect(mergedExp.revision).toBe(2);
    expect(mergedExp.splitsBaseMinorUnits).toEqual({
      [adam.id]: 2500,
      [mato.id]: 3500,
    });
    const splitSum = Object.values(mergedExp.splitsBaseMinorUnits).reduce((a, b) => a + b, 0);
    expect(splitSum).toBe(mergedExp.baseAmountMinor);

    // Subgroup updated & deleteSubgroup works
    expect(wsAfterMerge.subgroups[0]?.memberIds).toEqual([adam.id, mato.id]);
    const sg2 = await adminRepo.saveSubgroup(created.trip.id, {
      name: 'Auto 2',
      memberIds: [michal.id],
    });
    await adminRepo.deleteSubgroup(created.trip.id, sg2.id);
    const wsAfterDeleteSg = await adminRepo.getTripWorkspace(created.trip.id);
    expect(wsAfterDeleteSg.subgroups.map((s) => s.name)).toEqual(['Auto 1']);

    // Rotate invite secret invalidates old secret immediately
    const oldSecret = created.inviteSecret;
    const rotated = await adminRepo.rotateInviteSecret(created.trip.id);
    expect(rotated.inviteSecret).not.toBe(oldSecret);
    await expect(memberRepo.previewInvite(created.trip.id, oldSecret)).rejects.toMatchObject({
      code: 'INVALID_INVITE',
    });
    const validNewPreview = await memberRepo.previewInvite(created.trip.id, rotated.inviteSecret);
    expect(validNewPreview.tripId).toBe(created.trip.id);

    // Activity log captured member_renamed and subgroup_saved
    expect(wsAfterMerge.activity.some((a) => a.action === 'member_renamed')).toBe(true);
    expect(wsAfterMerge.activity.some((a) => a.action === 'subgroup_saved')).toBe(true);
  });

  it('7. drains clean Outbox commits (rev 1 -> 2) and detects concurrent revision conflicts for keep-mine, keep-server, and merge', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_adam' });
    const created = await repo.createTrip({
      name: 'Outbox Conflict Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws0 = await repo.getTripWorkspace(created.trip.id);
    const adamId = ws0.myMemberId!;
    const martinId = ws0.members.find((m) => m.nickname === 'Martin')!.id;

    // 1. Offline create -> drain -> commits at revision 1
    const baseExp = makeExpense({
      id: 'exp_dinner',
      tripId: created.trip.id,
      payerMemberId: adamId,
      description: 'Koliba v1',
      baseAmountMinor: 4000,
      originalAmountMinor: 4000,
      splitInputs: { [adamId]: 1, [martinId]: 1 },
      splitsBaseMinorUnits: { [adamId]: 2000, [martinId]: 2000 },
    });

    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: baseExp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: baseExp,
    });

    const createDrain = await drainTripOutbox(created.trip.id, repo);
    expect(createDrain.committedCount).toBe(1);
    expect(createDrain.conflictCount).toBe(0);
    expect(await getOutboxMutationsForTrip(created.trip.id)).toHaveLength(0);

    // 2. Clean offline update (revision 1 -> 2)
    const rev1Server = (await repo.getTripWorkspace(created.trip.id)).expenses[0]!;
    expect(rev1Server.revision).toBe(1);

    await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: baseExp.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: rev1Server,
      proposedExpense: {
        ...rev1Server,
        description: 'Koliba v2',
        baseAmountMinor: 5000,
        originalAmountMinor: 5000,
        splitsBaseMinorUnits: { [adamId]: 2500, [martinId]: 2500 },
      },
    });

    const cleanUpdateDrain = await drainTripOutbox(created.trip.id, repo);
    expect(cleanUpdateDrain.committedCount).toBe(1);
    const rev2Server = (await repo.getTripWorkspace(created.trip.id)).expenses[0]!;
    expect(rev2Server.revision).toBe(2);
    expect(rev2Server.description).toBe('Koliba v2');

    // 3. Simulate offline edit based on revision 2 WHILE another member advances server to revision 3
    await enqueueOutboxMutation({
      opId: 'op_conflict_demo',
      tripId: created.trip.id,
      expenseId: baseExp.id,
      opType: 'update',
      baseRevision: 2,
      baseSnapshot: rev2Server,
      proposedExpense: {
        ...rev2Server,
        description: 'Adam Offline Edit',
        baseAmountMinor: 6000,
        originalAmountMinor: 6000,
        splitsBaseMinorUnits: { [adamId]: 3000, [martinId]: 3000 },
      },
    });

    await repo.seedServerExpenseForSync({
      ...rev2Server,
      description: 'Martin Remote Edit',
      baseAmountMinor: 7000,
      originalAmountMinor: 7000,
      splitsBaseMinorUnits: { [adamId]: 3500, [martinId]: 3500 },
      revision: 3,
    });

    const conflictDrain = await drainTripOutbox(created.trip.id, repo);
    expect(conflictDrain.committedCount).toBe(0);
    expect(conflictDrain.conflictCount).toBe(1);

    const pendingConflicts = await getOutboxMutationsForTrip(created.trip.id);
    expect(pendingConflicts[0]?.status).toBe('conflict');
    expect(pendingConflicts[0]?.serverConflictSnapshot?.revision).toBe(3);

    // Resolve via 'keep-mine' -> rebases onto revision 3 -> drains cleanly to revision 4!
    await resolveOutboxConflict('op_conflict_demo', 'keep-mine');
    const resolvedDrain = await drainTripOutbox(created.trip.id, repo);
    expect(resolvedDrain.committedCount).toBe(1);
    const rev4Server = (await repo.getTripWorkspace(created.trip.id)).expenses[0]!;
    expect(rev4Server.revision).toBe(4);
    expect(rev4Server.description).toBe('Adam Offline Edit');
    expect(rev4Server.baseAmountMinor).toBe(6000);
  });

  it('8. renders ConflictReviewModal in UI, resolves via Edit & Merge, shows Active vs Settled trips, and wipes device cache cleanly', async () => {
    const initialUid = getOrCreateLocalDeviceUid();
    const repo = createLocalRepository();
    const created = await repo.createTrip({
      name: 'Jasná UI Conflict',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const adamId = ws.myMemberId!;
    const martinId = ws.members.find((m) => m.nickname === 'Martin')!.id;

    const serverRev2 = makeExpense({
      id: 'exp_ui_1',
      tripId: created.trip.id,
      payerMemberId: adamId,
      description: 'Večera Server',
      baseAmountMinor: 5000,
      originalAmountMinor: 5000,
      splitInputs: { [adamId]: 1, [martinId]: 1 },
      splitsBaseMinorUnits: { [adamId]: 2500, [martinId]: 2500 },
      revision: 2,
    });
    await repo.seedServerExpenseForSync(serverRev2);

    await enqueueOutboxMutation({
      opId: 'op_ui_conflict',
      tripId: created.trip.id,
      expenseId: 'exp_ui_1',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverRev2, revision: 1 },
      proposedExpense: {
        ...serverRev2,
        description: 'Večera Moja Offline',
        baseAmountMinor: 6000,
        originalAmountMinor: 6000,
        splitsBaseMinorUnits: { [adamId]: 3000, [martinId]: 3000 },
      },
    });
    await drainTripOutbox(created.trip.id, repo);

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);

    renderApp(repo, 'sk');

    const openConflictBtn = await screen.findByTestId('open-conflict-review');
    expect(openConflictBtn).toHaveTextContent('Vyriešiť konflikt (1)');

    fireEvent.click(openConflictBtn);
    const modal = await screen.findByTestId('conflict-review-modal');
    expect(modal).toBeInTheDocument();
    expect(screen.getByTestId('conflict-card-mine')).toHaveTextContent('Večera Moja Offline');
    expect(screen.getByTestId('conflict-card-server')).toHaveTextContent('Večera Server');

    // Click "Upraviť a zlúčiť" (Edit & Merge), edit description & amount to 80 EUR, and save
    fireEvent.click(screen.getByTestId('conflict-merge'));
    fireEvent.change(screen.getByTestId('conflict-merge-description'), {
      target: { value: 'Večera Zlúčená' },
    });
    fireEvent.change(screen.getByTestId('conflict-merge-amount'), {
      target: { value: '80' },
    });
    fireEvent.click(screen.getByTestId('conflict-merge-submit'));

    await waitFor(() => {
      expect(screen.queryByTestId('conflict-review-modal')).not.toBeInTheDocument();
    });

    const afterMergeWs = await repo.getTripWorkspace(created.trip.id);
    expect(afterMergeWs.expenses[0]?.revision).toBe(3);
    expect(afterMergeWs.expenses[0]?.description).toBe('Večera Zlúčená');
    expect(afterMergeWs.expenses[0]?.baseAmountMinor).toBe(8000);

    // Archive trip in Výlet (Group) tab -> confirm 2-step warning (unsettled balance exists) -> verify it appears under Archivované výlety on Home
    fireEvent.click(screen.getByTestId('trip-tab-group'));
    const settleBtn = await screen.findByTestId('toggle-trip-settled');
    expect(settleBtn).toHaveTextContent('Archivovať výlet');
    fireEvent.click(settleBtn);
    const confirmSettleBtn = await screen.findByTestId('confirm-settle-trip-btn');
    expect(confirmSettleBtn).toHaveTextContent('Archivovať aj tak');
    fireEvent.click(confirmSettleBtn);
    expect(await screen.findByTestId('trip-admin-notice')).toHaveTextContent(
      'Výlet bol archivovaný.',
    );

    fireEvent.click(screen.getByRole('button', { name: /Výlety/ }));
    const settledList = await screen.findByTestId('settled-trips-list');
    expect(settledList).toHaveTextContent('Jasná UI Conflict');
    expect(settledList).toHaveTextContent('Archivované');

    // Wipe device cache from Účet (Account) via 2-step confirmation -> clears trips, outbox, and regenerates device UID
    fireEvent.click(screen.getByTestId('header-account-btn'));
    const wipeBtn = await screen.findByTestId('wipe-device-cache');
    fireEvent.click(wipeBtn);
    fireEvent.click(await screen.findByTestId('confirm-wipe-device-btn'));

    await waitFor(async () => {
      expect(await repo.listJoinedTrips()).toEqual([]);
    });
    const nextUid = getOrCreateLocalDeviceUid();
    expect(nextUid).not.toBe(initialUid);
  });

  it('9. renders InviteJoinView with pendingExpenseId resume, Settings Subgroup Auto 2 + PIN Lock UI, and keep-server conflict discard', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_9' });
    const created = await creatorRepo.createTrip({
      name: 'Krkonoše 2027',
      baseCurrency: 'CZK',
      creatorNickname: 'Ondřej',
      initialMemberNames: ['Martin', 'Lucie'],
    });
    const ws0 = await creatorRepo.getTripWorkspace(created.trip.id);
    const ondrejId = ws0.myMemberId!;
    const martinId = ws0.members.find((m) => m.nickname === 'Martin')!.id;

    await creatorRepo.seedServerExpenseForSync(
      makeExpense({
        id: 'exp_deep_target',
        tripId: created.trip.id,
        payerMemberId: ondrejId,
        createdByMemberId: martinId,
        description: 'Boudy Ubytování',
        originalCurrency: 'CZK',
        originalAmountMinor: 120000,
        baseAmountMinor: 120000,
        splitInputs: { [ondrejId]: 1, [martinId]: 1 },
        splitsBaseMinorUnits: { [ondrejId]: 60000, [martinId]: 60000 },
        revision: 2,
      }),
    );

    // Unjoined visitor first opens shareable permalink #/t/<tripId>/e/exp_deep_target -> saves pendingExpenseId
    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_9' });
    savePendingExpenseDeepLink(created.trip.id, 'exp_deep_target');

    // Now visitor opens Invite Link #/t/<tripId>?k=<inviteSecret>
    window.history.replaceState(
      null,
      '',
      `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
    );

    renderApp(inviteeRepo, 'sk');

    const joinView = await screen.findByTestId('invite-join-view');
    expect(joinView).toBeInTheDocument();
    // ?k= must already be stripped from URL bar even while previewInvite is loading!
    expect(window.location.href).not.toContain('?k=');
    expect(await screen.findByText(/Krkonoše 2027/)).toBeInTheDocument();

    // Pick "Martin" via C1 radio + unified sticky CTA -> joins trip and immediately lands on focused expense banner!
    fireEvent.click(screen.getByTestId(`invite-member-${martinId}`));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    const focusedBanner = await screen.findByTestId('focused-expense-banner');
    expect(focusedBanner).toHaveTextContent('Boudy Ubytování');

    // Open Skupina (Group) tab -> expand subgroup form, create Subgroup Auto 2 and set + disable 4-digit PIN
    fireEvent.click(screen.getByTestId('trip-tab-group'));
    fireEvent.click(await screen.findByTestId('toggle-new-subgroup-btn'));
    const sgInput = await screen.findByTestId('subgroup-name-input');
    fireEvent.change(sgInput, { target: { value: 'Auto 2' } });
    fireEvent.click(screen.getByTestId('save-subgroup-btn'));
    expect(await screen.findByText(/Auto 2 \(3\)/)).toBeInTheDocument();

    // Expand collapsed 4-digit PIN disclosure, then set + disable PIN
    fireEvent.click(screen.getByTestId('trip-pin-disclosure-summary'));
    fireEvent.change(screen.getByTestId('member-pin-input'), { target: { value: '4826' } });
    fireEvent.click(screen.getByTestId('enable-pin-btn'));
    expect(await screen.findByTestId('disable-pin-btn')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('member-pin-input'), { target: { value: '4826' } });
    fireEvent.click(screen.getByTestId('disable-pin-btn'));
    expect(await screen.findByTestId('enable-pin-btn')).toBeInTheDocument();

    // Queue a conflicted mutation and resolve via 'keep-server' button in UI
    await enqueueOutboxMutation({
      opId: 'op_keep_server_9',
      tripId: created.trip.id,
      expenseId: 'exp_deep_target',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: makeExpense({
        id: 'exp_deep_target',
        tripId: created.trip.id,
        payerMemberId: ondrejId,
        originalCurrency: 'CZK',
        originalAmountMinor: 100000,
        baseAmountMinor: 100000,
      }),
      proposedExpense: makeExpense({
        id: 'exp_deep_target',
        tripId: created.trip.id,
        payerMemberId: ondrejId,
        description: 'Stale Local Draft',
        originalCurrency: 'CZK',
        originalAmountMinor: 100000,
        baseAmountMinor: 100000,
      }),
    });
    await drainTripOutbox(created.trip.id, inviteeRepo);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    const openConflict = await screen.findByTestId('open-conflict-review');
    fireEvent.click(openConflict);
    fireEvent.click(await screen.findByTestId('conflict-keep-server'));

    await waitFor(() => {
      expect(screen.queryByTestId('conflict-review-modal')).not.toBeInTheDocument();
    });
    const finalWs = await inviteeRepo.getTripWorkspace(created.trip.id);
    expect(finalWs.expenses[0]?.description).toBe('Boudy Ubytování');
    expect(finalWs.expenses[0]?.revision).toBe(2);
  });

  it('10. saves pendingExpenseId AND strips ?k= on combined #/t/<tripId>/e/<expenseId>?k=<secret> deep link', () => {
    window.history.replaceState(
      null,
      '',
      '/rozdelmudro/#/t/trip_combo_10/e/exp_combo_99?k=secret_combo_abcdef',
    );
    const parsed = consumeLocationRoute(window);
    expect(parsed).toEqual({
      kind: 'invite',
      tripId: 'trip_combo_10',
      inviteSecret: 'secret_combo_abcdef',
    });
    expect(window.location.href).not.toContain('secret_combo_abcdef');
    expect(window.location.href).not.toContain('k=');
    expect(window.location.hash).toBe('#/t/trip_combo_10');
    expect(readPendingExpenseDeepLink('trip_combo_10')).toEqual({
      tripId: 'trip_combo_10',
      expenseId: 'exp_combo_99',
    });
    expect(consumePendingExpenseDeepLink('trip_combo_10')).toBe('exp_combo_99');
  });

  it('11. ensures create retry idempotency in commitOutboxMutationTransaction and requeueOutboxMutationAfterError retry/skip behavior', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_11' });
    const otherRepo = createLocalRepository({ uidOverride: 'uid_other_11' });
    const created = await creatorRepo.createTrip({
      name: 'Retry Idempotency Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Michal'],
    });
    const ws = await creatorRepo.getTripWorkspace(created.trip.id);
    const adamId = ws.myMemberId!;
    const michalId = ws.members.find((m) => m.nickname === 'Michal')!.id;
    await otherRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: michalId,
    });

    const exp = makeExpense({
      id: 'exp_idempotent_1',
      tripId: created.trip.id,
      payerMemberId: adamId,
      baseAmountMinor: 3000,
      originalAmountMinor: 3000,
    });
    const queued = await enqueueOutboxMutation({
      opId: 'op_create_idem',
      tripId: created.trip.id,
      expenseId: exp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });
    expect(queued).not.toBeNull();

    // First commit succeeds at revision 1
    const firstCommit = await creatorRepo.commitOutboxMutationTransaction(queued!);
    expect(firstCommit.status).toBe('committed');

    // Simulated network-drop retry of the SAME create by the same UID returns 'committed' (not self-conflict!)
    const retryCommit = await creatorRepo.commitOutboxMutationTransaction(queued!);
    expect(retryCommit.status).toBe('committed');
    if (retryCommit.status === 'committed') {
      expect(retryCommit.expense.revision).toBe(1);
      expect(retryCommit.expense.createdByUid).toBe('uid_creator_11');
    }

    // A different UID attempting create with the same expenseId still gets 'conflict'
    const otherAttempt = await otherRepo.commitOutboxMutationTransaction(queued!);
    expect(otherAttempt.status).toBe('conflict');

    // Verify requeueOutboxMutationAfterError increments retryCount and preserves lastError + baseRevision
    await markOutboxSyncing('op_create_idem');
    const requeued1 = await requeueOutboxMutationAfterError('op_create_idem', 'Socket timeout');
    expect(requeued1.status).toBe('queued');
    expect(requeued1.retryCount).toBe(1);
    expect(requeued1.lastError).toBe('Socket timeout');
    expect(requeued1.baseRevision).toBe(0);

    await markOutboxSyncing('op_create_idem');
    const requeued2 = await requeueOutboxMutationAfterError('op_create_idem', 'Offline reset');
    expect(requeued2.retryCount).toBe(2);
    expect(requeued2.lastError).toBe('Offline reset');
    expect((await getOutboxMutation('op_create_idem'))?.retryCount).toBe(2);

    // Clean up op_create_idem, then test that PERMISSION_DENIED on a PIN-locked expense does NOT block draining unrelated expenses
    await closeLocalRepositoryDb();
    await wipeAllLocalData();

    const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_drain' });
    const regRepo = createLocalRepository({ uidOverride: 'uid_reg_drain' });
    const trip2 = await adminRepo.createTrip({
      name: 'Partial Drain Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'AdminLocked',
      initialMemberNames: ['Regular'],
    });
    const ws2 = await adminRepo.getTripWorkspace(trip2.trip.id);
    const adminMemberId = ws2.myMemberId!;
    const regMemberId = ws2.members.find((m) => m.nickname === 'Regular')!.id;
    await regRepo.joinTrip({
      tripId: trip2.trip.id,
      inviteSecret: trip2.inviteSecret,
      memberId: regMemberId,
    });
    await adminRepo.setOrVerifyMemberPin({
      tripId: trip2.trip.id,
      memberId: adminMemberId,
      mode: 'set',
      pin: '1357',
    });

    const lockedExp = makeExpense({
      id: 'exp_locked_admin',
      tripId: trip2.trip.id,
      payerMemberId: adminMemberId,
      createdByMemberId: adminMemberId,
      createdByUid: 'uid_admin_drain',
      baseAmountMinor: 2000,
      originalAmountMinor: 2000,
    });
    await adminRepo.seedServerExpenseForSync(lockedExp);

    await enqueueOutboxMutation({
      opId: 'op_blocked_locked',
      tripId: trip2.trip.id,
      expenseId: lockedExp.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: lockedExp,
      proposedExpense: { ...lockedExp, description: 'Unauthorized Edit' },
      queuedAtIso: '2026-11-29T10:00:01.000Z',
    });
    const ownExp = makeExpense({
      id: 'exp_unblocked_own',
      tripId: trip2.trip.id,
      payerMemberId: regMemberId,
      createdByMemberId: regMemberId,
      description: 'Healthy Subsequent Expense',
      baseAmountMinor: 1500,
      originalAmountMinor: 1500,
    });
    await enqueueOutboxMutation({
      opId: 'op_healthy_next',
      tripId: trip2.trip.id,
      expenseId: ownExp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: ownExp,
      queuedAtIso: '2026-11-29T10:00:02.000Z',
    });

    const drainReport = await drainTripOutbox(trip2.trip.id, regRepo);
    expect(drainReport.errors).toHaveLength(1);
    expect(drainReport.committedCount).toBe(1);
    expect(drainReport.committedExpenses[0]?.id).toBe('exp_unblocked_own');
    // Terminal PERMISSION_DENIED mutations are evicted so they never poison applyOutboxOverlay
    const remaining = await getOutboxMutationsForTrip(trip2.trip.id);
    expect(remaining).toHaveLength(0);

    // Transient NETWORK_ERROR keeps mutation queued and increments retryCount
    const transientExp = makeExpense({
      id: 'exp_transient_net',
      tripId: trip2.trip.id,
      payerMemberId: regMemberId,
      createdByMemberId: regMemberId,
      description: 'Transient Offline Expense',
      baseAmountMinor: 1200,
      originalAmountMinor: 1200,
    });
    await enqueueOutboxMutation({
      opId: 'op_transient_net',
      tripId: trip2.trip.id,
      expenseId: transientExp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: transientExp,
      queuedAtIso: '2026-11-29T10:00:03.000Z',
    });
    const transientRepo: TripRepository = {
      ...regRepo,
      commitOutboxMutationTransaction: async () => {
        throw new SyncEngineError('NETWORK_ERROR', 'Simulated transient outage');
      },
    };
    const netDrain = await drainTripOutbox(trip2.trip.id, transientRepo);
    expect(netDrain.errors).toHaveLength(1);
    const afterNet = await getOutboxMutationsForTrip(trip2.trip.id);
    expect(afterNet).toHaveLength(1);
    expect(afterNet[0]?.opId).toBe('op_transient_net');
    expect(afterNet[0]?.status).toBe('queued');
    expect(afterNet[0]?.retryCount).toBe(1);
    expect(afterNet[0]?.lastError).toBe('Simulated transient outage');
  });

  it('12. ConflictReviewModal merge preserves equal { [id]: 1 } without remainder skew, updates 1-participant exact splitInputs, and updates foreign FX', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_merge_math' });
    const created = await repo.createTrip({
      name: 'Merge Math Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'A',
      initialMemberNames: ['B', 'C'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const [mA, mB, mC] = ws.members.map((m) => m.id) as [string, string, string];

    // Case 1: 3-person equal split of 10.00 EUR (334/333/333) merged to 100.00 EUR -> must be 3334/3333/3333 (NOT 3340/3330/3330!) with splitInputs { 1, 1, 1 }
    const serverEqual = makeExpense({
      id: 'exp_eq_3way',
      tripId: created.trip.id,
      payerMemberId: mA,
      splitMode: 'equal',
      baseAmountMinor: 1200,
      originalAmountMinor: 1200,
      splitInputs: { [mA]: 1, [mB]: 1, [mC]: 1 },
      splitsBaseMinorUnits: { [mA]: 400, [mB]: 400, [mC]: 400 },
      revision: 2,
    });
    await repo.seedServerExpenseForSync(serverEqual);
    await enqueueOutboxMutation({
      opId: 'op_eq_3way',
      tripId: created.trip.id,
      expenseId: 'exp_eq_3way',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverEqual, revision: 1 },
      proposedExpense: {
        ...serverEqual,
        description: 'Equal 3-Way Mine',
        baseAmountMinor: 1000,
        originalAmountMinor: 1000,
        splitInputs: { [mA]: 1, [mB]: 1, [mC]: 1 },
        splitsBaseMinorUnits: { [mA]: 334, [mB]: 333, [mC]: 333 },
      },
      queuedAtIso: '2026-11-29T10:00:01.000Z',
    });

    // Case 2: 1-participant exact split merged to 45.50 EUR -> splitInputs must be { [mA]: 4550 } (NOT { [mA]: 1 }!)
    const serverExact1 = makeExpense({
      id: 'exp_exact_solo',
      tripId: created.trip.id,
      payerMemberId: mA,
      splitMode: 'exact',
      baseAmountMinor: 3000,
      originalAmountMinor: 3000,
      splitInputs: { [mA]: 3000 },
      splitsBaseMinorUnits: { [mA]: 3000 },
      revision: 2,
    });
    await repo.seedServerExpenseForSync(serverExact1);
    await enqueueOutboxMutation({
      opId: 'op_exact_solo',
      tripId: created.trip.id,
      expenseId: 'exp_exact_solo',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverExact1, revision: 1 },
      proposedExpense: {
        ...serverExact1,
        description: 'Exact Solo Mine',
        baseAmountMinor: 2500,
        originalAmountMinor: 2500,
        splitInputs: { [mA]: 2500 },
        splitsBaseMinorUnits: { [mA]: 2500 },
      },
      queuedAtIso: '2026-11-29T10:00:02.000Z',
    });

    // Case 3: Foreign currency CHF -> EUR expense merged to 110.00 EUR -> fxRateSource: 'manual-base-amount', fxRateToBase: 1.1
    const serverFx = makeExpense({
      id: 'exp_fx_chf',
      tripId: created.trip.id,
      payerMemberId: mA,
      originalCurrency: 'CHF',
      originalAmountMinor: 10000,
      fxRateToBase: 1.05,
      fxRateSource: 'auto-ecb',
      baseAmountMinor: 10500,
      splitMode: 'equal',
      splitInputs: { [mA]: 1, [mB]: 1 },
      splitsBaseMinorUnits: { [mA]: 5250, [mB]: 5250 },
      revision: 2,
    });
    await repo.seedServerExpenseForSync(serverFx);
    await enqueueOutboxMutation({
      opId: 'op_fx_chf',
      tripId: created.trip.id,
      expenseId: 'exp_fx_chf',
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverFx, revision: 1 },
      proposedExpense: {
        ...serverFx,
        description: 'FX CHF Mine',
        baseAmountMinor: 10600,
        splitsBaseMinorUnits: { [mA]: 5300, [mB]: 5300 },
      },
      queuedAtIso: '2026-11-29T10:00:03.000Z',
    });

    await drainTripOutbox(created.trip.id, repo);
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'en');

    // Merge Conflict 1 (exp_eq_3way -> 100 EUR)
    fireEvent.click(await screen.findByTestId('open-conflict-review'));
    await waitFor(() => {
      expect(screen.getByTestId('conflict-card-mine')).toHaveTextContent('Equal 3-Way Mine');
    });
    fireEvent.click(screen.getByTestId('conflict-merge'));
    fireEvent.change(screen.getByTestId('conflict-merge-amount'), { target: { value: '100' } });
    fireEvent.click(screen.getByTestId('conflict-merge-submit'));

    // Wait for Conflict 2 (exp_exact_solo -> 45.50 EUR) to load cleanly via key={firstConflict.opId}
    await waitFor(() => {
      expect(screen.getByTestId('conflict-card-mine')).toHaveTextContent('Exact Solo Mine');
    });
    fireEvent.click(screen.getByTestId('conflict-merge'));
    fireEvent.change(screen.getByTestId('conflict-merge-amount'), { target: { value: '45.50' } });
    fireEvent.click(screen.getByTestId('conflict-merge-submit'));

    // Wait for Conflict 3 (exp_fx_chf -> 110 EUR)
    await waitFor(() => {
      expect(screen.getByTestId('conflict-card-mine')).toHaveTextContent('FX CHF Mine');
    });
    fireEvent.click(screen.getByTestId('conflict-merge'));
    fireEvent.change(screen.getByTestId('conflict-merge-amount'), { target: { value: '110' } });
    fireEvent.click(screen.getByTestId('conflict-merge-submit'));

    await waitFor(() => {
      expect(screen.queryByTestId('conflict-review-modal')).not.toBeInTheDocument();
    });

    const finalWs = await repo.getTripWorkspace(created.trip.id);
    const mergedEq = finalWs.expenses.find((e) => e.id === 'exp_eq_3way')!;
    expect(mergedEq.splitInputs).toEqual({ [mA]: 1, [mB]: 1, [mC]: 1 });
    expect(Object.values(mergedEq.splitsBaseMinorUnits).sort((a, b) => a - b)).toEqual([
      3333,
      3333,
      3334,
    ]);

    const mergedExact = finalWs.expenses.find((e) => e.id === 'exp_exact_solo')!;
    expect(mergedExact.baseAmountMinor).toBe(4550);
    expect(mergedExact.splitInputs).toEqual({ [mA]: 4550 });
    expect(mergedExact.splitsBaseMinorUnits).toEqual({ [mA]: 4550 });

    const mergedFx = finalWs.expenses.find((e) => e.id === 'exp_fx_chf')!;
    expect(mergedFx.originalAmountMinor).toBe(10000);
    expect(mergedFx.baseAmountMinor).toBe(11000);
    expect(mergedFx.fxRateSource).toBe('manual-base-amount');
    expect(mergedFx.fxRateToBase).toBe(1.1);
  });

  it('13. quarantines poisoned expenses in filterValidLedgerExpenses, maps Firebase Callable errors, builds conditional CSP, and supports Admin Merge/Reset UI', async () => {
    const healthy = makeExpense({
      id: 'exp_ok',
      tripId: 'trip_q',
      payerMemberId: 'm1',
      baseAmountMinor: 2000,
      splitsBaseMinorUnits: { m1: 1000, m2: 1000 },
    });
    const poisonedNeg = makeExpense({
      id: 'exp_neg',
      tripId: 'trip_q',
      payerMemberId: 'm1',
      baseAmountMinor: 1000,
      splitsBaseMinorUnits: { m1: 3000, m2: -2000 },
    });
    const poisonedSum = makeExpense({
      id: 'exp_bad_sum',
      tripId: 'trip_q',
      payerMemberId: 'm1',
      baseAmountMinor: 5000,
      splitsBaseMinorUnits: { m1: 1000, m2: 1000 },
    });
    expect(filterValidLedgerExpenses([healthy, poisonedNeg, poisonedSum])).toEqual([healthy]);

    // Firebase Callable error normalization
    expect(
      mapFirebaseCallableError({ code: 'functions/already-exists', message: 'Already claimed' })
        .code,
    ).toBe('MEMBER_ALREADY_CLAIMED');
    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'PIN locked for 15 minutes',
      }).code,
    ).toBe('PIN_LOCKED_OUT');
    expect(
      mapFirebaseCallableError({
        code: 'functions/resource-exhausted',
        message: 'Maximum of 5 linked devices',
      }).code,
    ).toBe('MAX_DEVICES_REACHED');
    expect(
      mapFirebaseCallableError({
        code: 'functions/permission-denied',
        message: 'Invalid 4-digit PIN',
      }).code,
    ).toBe('INVALID_PIN');
    expect(
      mapFirebaseCallableError({
        code: 'functions/permission-denied',
        message: 'Invalid or expired trip invite link',
      }).code,
    ).toBe('INVALID_INVITE');
    expect(
      mapFirebaseCallableError({ code: 'functions/invalid-argument', message: 'Bad field' }).code,
    ).toBe('VALIDATION_ERROR');

    // Conditional CSP verification
    const localCsp = buildProductionCsp({ VITE_FIREBASE_PROJECT_ID: '' });
    expect(localCsp).toMatch(/(?:^|;\s*)script-src 'self'(?:;|$)/);
    expect(localCsp).not.toContain('frame-src');

    const cloudCsp = buildProductionCsp({
      VITE_FIREBASE_PROJECT_ID: 'rozdelmudro-v3',
      VITE_RECAPTCHA_SITE_KEY: 'site_key_public_example',
    });
    expect(cloudCsp).toContain(
      "script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/",
    );
    expect(cloudCsp).toContain(
      'frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/',
    );
    expect(cloudCsp).not.toContain('apis.google.com');
    expect(cloudCsp).not.toContain('accounts.google.com');

    // Google OAuth is not implemented; legacy env vars must never widen CSP
    const legacyGoogleFlagCsp = buildProductionCsp({
      VITE_FIREBASE_PROJECT_ID: 'rozdelmudro-v3',
      VITE_ENABLE_GOOGLE_AUTH: 'true',
    });
    expect(legacyGoogleFlagCsp).not.toContain('apis.google.com');
    expect(legacyGoogleFlagCsp).not.toContain('accounts.google.com');

    // Admin Member Management UI (Merge Duplicate Members + Emergency Reset PIN)
    const adminRepo = createLocalRepository({ uidOverride: 'uid_admin_ui' });
    const memberRepo = createLocalRepository({ uidOverride: 'uid_member_ui' });
    const created = await adminRepo.createTrip({
      name: 'Admin UI Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Admin',
      initialMemberNames: ['DupGuest', 'LockedFriend'],
    });
    const ws0 = await adminRepo.getTripWorkspace(created.trip.id);
    const lockedFriendId = ws0.members.find((m) => m.nickname === 'LockedFriend')!.id;
    await memberRepo.joinTrip({
      tripId: created.trip.id,
      inviteSecret: created.inviteSecret,
      memberId: lockedFriendId,
    });
    await memberRepo.setOrVerifyMemberPin({
      tripId: created.trip.id,
      memberId: lockedFriendId,
      mode: 'set',
      pin: '9999',
    });

    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(adminRepo, 'en');

    await screen.findByRole('heading', { name: 'Admin UI Trip' });
    fireEvent.click(screen.getByTestId('trip-tab-group'));

    const adminCard = await screen.findByTestId('admin-member-management-card');
    expect(adminCard).toBeInTheDocument();

    // Open collapsible Advanced Admin Tools <details>
    fireEvent.click(screen.getByTestId('toggle-admin-tools-btn'));

    // Reset LockedFriend's PIN via Admin UI (2-step InlineConfirm)
    const resetPinBtn = await screen.findByTestId(`admin-reset-pin-${lockedFriendId}`);
    fireEvent.click(resetPinBtn);
    fireEvent.click(await screen.findByTestId(`confirm-admin-reset-pin-${lockedFriendId}`));
    await waitFor(async () => {
      const wsAfterReset = await adminRepo.getTripWorkspace(created.trip.id);
      expect(wsAfterReset.members.find((m) => m.id === lockedFriendId)?.isLocked).toBe(false);
    });

    // Merge DupGuest into Admin via Admin UI (2-step confirmation)
    fireEvent.click(screen.getByTestId('admin-merge-members-btn'));
    fireEvent.click(await screen.findByTestId('confirm-merge-members-btn'));
    await waitFor(async () => {
      const wsAfterMerge = await adminRepo.getTripWorkspace(created.trip.id);
      expect(wsAfterMerge.members.map((m) => m.nickname)).toEqual(['Admin', 'LockedFriend']);
    });
  });

  it('15. recovers stale syncing outbox mutations after crash/reload and serializes drain via Web Locks (F-011)', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_stale_recovery' });
    const created = await repo.createTrip({
      name: 'Stale Outbox Recovery',
      baseCurrency: 'EUR',
      creatorNickname: 'Eva',
      initialMemberNames: ['Peter'],
    });
    const ws = await repo.getTripWorkspace(created.trip.id);
    const evaId = ws.myMemberId!;
    const peterId = ws.members.find((m) => m.nickname === 'Peter')!.id;

    const exp = makeExpense({
      id: 'exp_stale_1',
      tripId: created.trip.id,
      payerMemberId: evaId,
      description: 'Crashed tab edit',
      baseAmountMinor: 2000,
      originalAmountMinor: 2000,
      splitInputs: { [evaId]: 1, [peterId]: 1 },
      splitsBaseMinorUnits: { [evaId]: 1000, [peterId]: 1000 },
    });

    const queued = await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: exp.id,
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: exp,
    });
    expect(queued).not.toBeNull();

    // Mark as syncing 35s ago (simulating a killed/reloaded PWA tab)
    const staleStart = Date.now() - STALE_OUTBOX_SYNCING_MS - 5_000;
    await markOutboxSyncing(queued!.opId, staleStart);

    // Fresh (<30s) check should NOT recover, whereas current-time check recovers to 'queued'
    expect(await recoverStaleSyncingMutations(created.trip.id, staleStart + 1_000)).toBe(0);
    expect((await getOutboxMutation(queued!.opId))?.status).toBe('syncing');

    // Re-editing a stale-syncing item recovers it instead of throwing "sync transaction is in flight"
    const coalesced = await enqueueOutboxMutation({
      tripId: created.trip.id,
      expenseId: exp.id,
      opType: 'update',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: { ...exp, description: 'Recovered offline edit' },
    });
    expect(coalesced?.status).toBe('queued');
    expect(coalesced?.proposedExpense.description).toBe('Recovered offline edit');

    // Verify drainTripOutbox acquires the per-trip Web Lock when navigator.locks is present
    const lockNames: string[] = [];
    const originalLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: vi.fn(async (name: string, cb: () => Promise<unknown>) => {
          lockNames.push(name);
          return cb();
        }),
      },
    });
    try {
      const report = await drainTripOutbox(created.trip.id, repo);
      expect(report.committedCount).toBe(1);
      expect(lockNames).toEqual([`rm-outbox-${created.trip.id}`]);
    } finally {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: originalLocks,
      });
    }
  });

  it('16. scopes wipeAllLocalData SW cleanup to active app basePath and reports fullyCleared (F-015)', async () => {
    const appClose = vi.fn();
    const appUnsub = vi.fn().mockResolvedValue(true);
    const siblingClose = vi.fn();
    const siblingUnsub = vi.fn().mockResolvedValue(true);

    const originalSw = navigator.serviceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: vi.fn().mockResolvedValue([
          {
            scope: `${window.location.origin}/rozdelmudro/`,
            getNotifications: vi.fn().mockResolvedValue([{ close: appClose }]),
            pushManager: { getSubscription: vi.fn().mockResolvedValue({ unsubscribe: appUnsub }) },
          },
          {
            scope: `${window.location.origin}/other-sibling/`,
            getNotifications: vi.fn().mockResolvedValue([{ close: siblingClose }]),
            pushManager: { getSubscription: vi.fn().mockResolvedValue({ unsubscribe: siblingUnsub }) },
          },
        ]),
      },
    });

    try {
      const res = await wipeAllLocalData({ basePath: '/rozdelmudro/' });
      expect(res.fullyCleared).toBe(true);
      expect(res.remainingDbNames).toEqual([]);
      expect(appClose).toHaveBeenCalledTimes(1);
      expect(appUnsub).toHaveBeenCalledTimes(1);
      expect(siblingClose).not.toHaveBeenCalled();
      expect(siblingUnsub).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: originalSw,
      });
    }
  });

  it('17. two-phase acceptInvite (memberId): hydration failure retries getTripWorkspace without re-calling joinTrip and preserves pendingExpenseId until success', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_17' });
    const created = await creatorRepo.createTrip({
      name: 'Livigno 2027',
      baseCurrency: 'EUR',
      creatorNickname: 'Ján',
      initialMemberNames: ['Petra'],
    });
    const ws0 = await creatorRepo.getTripWorkspace(created.trip.id);
    const janId = ws0.myMemberId!;
    const petraId = ws0.members.find((m) => m.nickname === 'Petra')!.id;

    await creatorRepo.seedServerExpenseForSync(
      makeExpense({
        id: 'exp_livigno_skipass',
        tripId: created.trip.id,
        payerMemberId: janId,
        description: 'Skipass Livigno',
        originalCurrency: 'EUR',
        originalAmountMinor: 12000,
        baseAmountMinor: 12000,
        splitInputs: { [janId]: 1, [petraId]: 1 },
        splitsBaseMinorUnits: { [janId]: 6000, [petraId]: 6000 },
        revision: 1,
      }),
    );

    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_17' });
    const joinSpy = vi.spyOn(inviteeRepo, 'joinTrip');
    const setDisplayNameSpy = vi.spyOn(inviteeRepo, 'setDisplayName');
    const origGetWorkspace = inviteeRepo.getTripWorkspace.bind(inviteeRepo);
    let failOnce = true;
    vi.spyOn(inviteeRepo, 'getTripWorkspace').mockImplementation(async (tripId: string) => {
      if (failOnce && tripId === created.trip.id) {
        failOnce = false;
        throw new SyncEngineError('NETWORK_ERROR', 'Simulated transient hydration failure');
      }
      return origGetWorkspace(tripId);
    });

    savePendingExpenseDeepLink(created.trip.id, 'exp_livigno_skipass');
    window.history.replaceState(
      null,
      '',
      `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
    );

    renderApp(inviteeRepo, 'sk');
    expect(await screen.findByText(/Livigno 2027/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`invite-member-${petraId}`));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    // Must show dedicated hydrate-failed card (NEVER empty Home and NEVER "invalid invite")
    const failedCard = await screen.findByTestId('invite-hydrate-failed-card');
    expect(failedCard).toHaveTextContent('Výlet bol pridaný');
    expect(screen.getByTestId('invite-hydrate-diagnostic-details')).toHaveTextContent(
      'NETWORK_ERROR',
    );
    expect(screen.queryByTestId('home-view')).not.toBeInTheDocument();
    // pendingExpenseId must still be preserved until hydration succeeds
    expect(window.sessionStorage.getItem('pendingExpenseId')).toBe('exp_livigno_skipass');
    // SyncContext must NOT trigger an extra client setDisplayName call for roster memberId claims
    expect(setDisplayNameSpy).not.toHaveBeenCalled();

    // Retry must only hydrate — never re-call joinTrip!
    fireEvent.click(screen.getByTestId('invite-retry-hydrate-btn'));
    const focusedBanner = await screen.findByTestId('focused-expense-banner');
    expect(focusedBanner).toHaveTextContent('Skipass Livigno');
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem('pendingExpenseId')).toBeNull();
  });

  it('18. two-phase acceptInvite (newNickname): retries without re-joining, auto-seeds displayName, and survives background listJoinedTrips failure', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_18' });
    const created = await creatorRepo.createTrip({
      name: 'Tatry 2027',
      baseCurrency: 'EUR',
      creatorNickname: 'Ján',
      initialMemberNames: ['Eva'],
    });

    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_18' });
    const joinSpy = vi.spyOn(inviteeRepo, 'joinTrip');
    const origGetWorkspace = inviteeRepo.getTripWorkspace.bind(inviteeRepo);
    let failOnce = true;
    vi.spyOn(inviteeRepo, 'getTripWorkspace').mockImplementation(async (tripId: string) => {
      if (failOnce && tripId === created.trip.id) {
        failOnce = false;
        throw new SyncEngineError('NETWORK_ERROR', 'Simulated first hydration drop');
      }
      return origGetWorkspace(tripId);
    });
    vi.spyOn(inviteeRepo, 'listJoinedTrips').mockRejectedValue(
      new SyncEngineError('NETWORK_ERROR', 'Background overview failure'),
    );

    window.history.replaceState(
      null,
      '',
      `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
    );

    renderApp(inviteeRepo, 'sk');
    expect(await screen.findByText(/Tatry 2027/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('invite-new-member-toggle'));
    fireEvent.change(screen.getByTestId('invite-new-member-input'), {
      target: { value: 'Lukáš' },
    });
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    expect(await screen.findByTestId('invite-hydrate-failed-card')).toBeInTheDocument();
    // Self-typed newNickname auto-seeds blank global displayName
    expect((await inviteeRepo.getAccountStatus()).displayName).toBe('Lukáš');

    fireEvent.click(screen.getByTestId('invite-retry-hydrate-btn'));
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('home-view')).not.toBeInTheDocument();
  });

  it('19. wipe during invite hydration failure resets hydration state cleanly', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_19' });
    const created = await creatorRepo.createTrip({
      name: 'Alpy 2027',
      baseCurrency: 'EUR',
      creatorNickname: 'Ján',
      initialMemberNames: ['Marek'],
    });
    const ws0 = await creatorRepo.getTripWorkspace(created.trip.id);
    const marekId = ws0.members.find((m) => m.nickname === 'Marek')!.id;

    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_19' });
    vi.spyOn(inviteeRepo, 'getTripWorkspace').mockRejectedValue(
      new SyncEngineError('NETWORK_ERROR', 'Offline during hydration'),
    );

    window.history.replaceState(
      null,
      '',
      `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
    );

    renderApp(inviteeRepo, 'sk');
    expect(await screen.findByText(/Alpy 2027/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`invite-member-${marekId}`));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    expect(await screen.findByTestId('invite-hydrate-failed-card')).toBeInTheDocument();

    // Open Profile and wipe device while invite hydration is failed
    fireEvent.click(screen.getByTestId('invite-header-account-btn'));
    fireEvent.click(await screen.findByTestId('wipe-device-cache'));
    fireEvent.click(await screen.findByTestId('confirm-wipe-device-btn'));

    // After wipe, returns to clean Home without stale invite-hydrate-failed-card
    await waitFor(() => {
      expect(screen.queryByTestId('invite-hydrate-failed-card')).not.toBeInTheDocument();
      expect(screen.getByTestId('toggle-create-trip')).toBeInTheDocument();
      expect(screen.queryByTestId('active-trips-list')).not.toBeInTheDocument();
    });
  });

  it('20. generic tripHydration renders TripLoadFailedCard on transient cold-start error and preserves stale-while-error on background refresh failures', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_hydration_20' });
    const created = await repo.createTrip({
      name: 'Dolomity 2027',
      baseCurrency: 'EUR',
      creatorNickname: 'Peter',
      initialMemberNames: ['Anna'],
    });

    const origGetWorkspace = repo.getTripWorkspace.bind(repo);
    let mode: 'fail-network' | 'ok' | 'fail-perm' = 'fail-network';
    vi.spyOn(repo, 'getTripWorkspace').mockImplementation(async (tripId: string) => {
      if (tripId === created.trip.id && mode === 'fail-network') {
        throw new SyncEngineError('NETWORK_ERROR', 'Transient outage');
      }
      if (tripId === created.trip.id && mode === 'fail-perm') {
        throw new SyncEngineError('PERMISSION_DENIED', 'Access revoked');
      }
      return origGetWorkspace(tripId);
    });

    // Cold-start direct deep link to joined trip under transient network error
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'sk');

    // Must show generic TripLoadFailedCard (never empty Home!) with diagnostic code
    expect(await screen.findByTestId('trip-load-failed-card')).toBeInTheDocument();
    expect(screen.getByTestId('trip-hydrate-diagnostic-details')).toHaveTextContent(
      'NETWORK_ERROR',
    );
    expect(screen.queryByTestId('toggle-create-trip')).not.toBeInTheDocument();

    // Retry once network recovers -> enters trip
    mode = 'ok';
    fireEvent.click(screen.getByTestId('trip-retry-hydrate-btn'));
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();

    // Transient network error during refreshAll must keep loaded workspace (stale-while-error)
    mode = 'fail-network';
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    expect(screen.getByTestId('expenses-view')).toBeInTheDocument();
    expect(screen.queryByTestId('trip-load-failed-card')).not.toBeInTheDocument();

    // Terminal PERMISSION_DENIED during refreshAll clears workspace to access-denied TripLoadFailedCard (no Retry)
    mode = 'fail-perm';
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });
    expect(await screen.findByTestId('trip-load-failed-card')).toBeInTheDocument();
    expect(screen.queryByTestId('trip-retry-hydrate-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('trip-hydrate-back-home-btn')).toBeInTheDocument();
    expect(screen.getByTestId('trip-hydrate-diagnostic-details')).toHaveTextContent(
      'PERMISSION_DENIED',
    );
  });

  it('21. classifies raw Firestore FirebaseError permission-denied as terminal access error (no stuck retry loop or stale workspace leak)', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_raw_fb_err_21' });
    const created = await repo.createTrip({
      name: 'Raw Firestore Error Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Peter',
      initialMemberNames: ['Anna'],
    });

    const origGetWorkspace = repo.getTripWorkspace.bind(repo);
    let rejectRawPermission = true;
    vi.spyOn(repo, 'getTripWorkspace').mockImplementation(async (tripId: string) => {
      if (tripId === created.trip.id && rejectRawPermission) {
        throw Object.assign(new Error('Missing or insufficient permissions.'), {
          name: 'FirebaseError',
          code: 'permission-denied',
        });
      }
      return origGetWorkspace(tripId);
    });

    // Cold deep link with raw Firestore permission-denied must bounce Home (not stuck Retry card)
    window.history.replaceState(null, '', `/#/t/${created.trip.id}`);
    renderApp(repo, 'en');

    expect(await screen.findByTestId('toggle-create-trip')).toBeInTheDocument();
    expect(screen.queryByTestId('trip-load-failed-card')).not.toBeInTheDocument();

    // Now allow entry, then simulate mid-session revocation returning raw permission-denied
    rejectRawPermission = false;
    fireEvent.click(await screen.findByTestId(`trip-card-${created.trip.id}`));
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();

    rejectRawPermission = true;
    await act(async () => {
      await window.__RM_LOCAL_SYNC_BRIDGE__?.refreshAll();
    });

    // Workspace MUST be cleared (never keeping stale paymentProfiles) and show access-denied card without Retry
    expect(await screen.findByTestId('trip-load-failed-card')).toBeInTheDocument();
    expect(screen.queryByTestId('expenses-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trip-retry-hydrate-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('trip-hydrate-diagnostic-details')).toHaveTextContent(
      'permission-denied',
    );
  });

  it('22. cancels stale hydrateJoinedTrip on cancelInvite (routeSeqRef) and preserves existing displayName with onlyIfBlank', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_22' });
    const created = await creatorRepo.createTrip({
      name: 'Stale Race Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Ján',
      initialMemberNames: ['Eva'],
    });

    const inviteeRepo = createLocalRepository({ uidOverride: 'uid_invitee_22' });
    // Pre-populate persisted server displayName to verify onlyIfBlank never overwrites it
    await inviteeRepo.setDisplayName('Existing Server Name');
    await inviteeRepo.setDisplayName('Should Not Overwrite', { onlyIfBlank: true });
    expect((await inviteeRepo.getAccountStatus()).displayName).toBe('Existing Server Name');

    // Verify Firebase transaction helper persists when existing users/{uid} has displayName: ""
    // (fallbackName MUST be "" so normalizeUserProfile does not mask blank server names)
    const blankExistingProfile = normalizeUserProfile(
      'uid_fb_guest',
      { uid: 'uid_fb_guest', displayName: '' },
      '',
    );
    const seededUpdate = computeDisplayNameProfileUpdate(
      blankExistingProfile,
      'Marek',
      '2026-12-14T08:00:00.000Z',
      true,
    );
    expect(seededUpdate?.displayName).toBe('Marek');
    const existingProfile = normalizeUserProfile(
      'uid_fb_guest',
      { uid: 'uid_fb_guest', displayName: 'Existing Name' },
      '',
    );
    expect(
      computeDisplayNameProfileUpdate(existingProfile, 'Marek', '2026-12-14T08:00:00.000Z', true),
    ).toBeNull();

    const origGetWorkspace = inviteeRepo.getTripWorkspace.bind(inviteeRepo);
    let resolveDelayedWorkspace: ((ws: Awaited<ReturnType<typeof origGetWorkspace>>) => void) | null =
      null;
    vi.spyOn(inviteeRepo, 'getTripWorkspace').mockImplementation(
      (tripId: string) =>
        new Promise((resolve) => {
          void origGetWorkspace(tripId).then((ws) => {
            resolveDelayedWorkspace = () => resolve(ws);
          });
        }),
    );

    window.history.replaceState(
      null,
      '',
      `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
    );

    renderApp(inviteeRepo, 'sk');
    expect(await screen.findByText(/Stale Race Trip/)).toBeInTheDocument();

    const ws0 = await creatorRepo.getTripWorkspace(created.trip.id);
    const evaId = ws0.members.find((m) => m.nickname === 'Eva')!.id;
    fireEvent.click(screen.getByTestId(`invite-member-${evaId}`));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    // Wait until Phase 2 hydrating card is active and delayed workspace promise is pending
    expect(await screen.findByTestId('invite-hydrating-card')).toBeInTheDocument();
    await waitFor(() => {
      expect(resolveDelayedWorkspace).not.toBeNull();
    });

    // User clicks tunneled Invite header Back (← Späť) while hydration is in flight -> cancels invite (bumps routeSeqRef)
    fireEvent.click(screen.getByTestId('invite-header-back-btn'));
    expect(await screen.findByTestId('toggle-create-trip')).toBeInTheDocument();

    // Now the stale getTripWorkspace resolves — must NOT hijack navigation back into the trip
    await act(async () => {
      resolveDelayedWorkspace?.(await origGetWorkspace(created.trip.id));
    });
    expect(screen.getByTestId('toggle-create-trip')).toBeInTheDocument();
    expect(screen.queryByTestId('expenses-view')).not.toBeInTheDocument();
  });

  it('persists local feature flags across preserveSimulatedCloudAuth close and enforces CAS conflicts', async () => {
    await closeLocalRepositoryDb();
    window.localStorage.clear();

    const adminRepo = createLocalRepository({
      uidOverride: 'uid_local_admin',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_local_admin'],
    });
    const nonAdminRepo = createLocalRepository({
      uidOverride: 'uid_local_user',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_local_admin'],
    });

    const initial = await adminRepo.getFeatureFlags!();
    expect(initial?.config).toMatchObject({
      revision: 0,
      allowUrlOverrides: true,
      flags: makeFeatureFlags(),
    });

    await expect(
      nonAdminRepo.setFeatureFlags!({
        expectedRevision: 0,
        allowUrlOverrides: true,
        flags: makeFeatureFlags({ guestMode: false }),
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const saved = await adminRepo.setFeatureFlags!({
      expectedRevision: 0,
      allowUrlOverrides: false,
      flags: makeFeatureFlags({ guestMode: false, christmasSnow: true }),
    });
    expect(saved.revision).toBe(1);
    expect(saved.flags).toEqual(makeFeatureFlags({ guestMode: false, christmasSnow: true }));

    await expect(
      adminRepo.setFeatureFlags!({
        expectedRevision: 0,
        allowUrlOverrides: true,
        flags: makeFeatureFlags(),
      }),
    ).rejects.toMatchObject({ code: 'FLAGS_REVISION_CONFLICT' });

    // D6-A local E2E switch preserves memoryLocalFeatureFlags across localStorage wipe
    await closeLocalRepositoryDb({ preserveSimulatedCloudAuth: true });
    window.localStorage.clear();
    const afterPreserve = await adminRepo.getFeatureFlags!();
    expect(afterPreserve?.config.revision).toBe(1);
    expect(afterPreserve?.config.flags).toEqual(
      makeFeatureFlags({ guestMode: false, christmasSnow: true }),
    );

    // Default close clears memoryLocalFeatureFlags cleanly
    await closeLocalRepositoryDb();
    window.localStorage.clear();
    const afterFullReset = await adminRepo.getFeatureFlags!();
    expect(afterFullReset?.config.revision).toBe(0);
  });
});
