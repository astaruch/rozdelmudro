import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDB } from 'idb';
import { createElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InMemoryRateLimiter,
  SERVER_MERGE_ACTOR_UID,
  type BackendExpenseRecord,
  type BackendMemberRecord,
  type BackendTripRecord,
} from '../../functions/src/handlers';
import {
  InMemoryPushAdapter,
  buildExpensePushCopy,
  buildTripApprovalPushCopy,
  dispatchTripApprovalPush,
  formatPushCurrency,
  handleExpenseWrittenPush,
  isDeadFcmTokenErrorCode,
  isSolo,
  isSoloExpenseRecord,
  scrubPushText,
} from '../../functions/src/pushTrigger';
import { resolvePwaAliasMeta } from '../../vite.config';
import { App } from '../App';
import {
  PWA_INSTALL_DISMISSED_KEY,
  PwaInstallBanner,
  type BeforeInstallPromptEvent,
} from '../components/PwaInstallBanner';
import { TripSettingsPanel } from '../components/TripSettingsPanel';
import type { Locale } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { wipeAllLocalData } from '../storage';
import { parsePastedInviteInput } from '../sync/hashRouter';
import {
  handleServiceWorkerNotificationClick,
  handleServiceWorkerPush,
  isValidNotificationDeepLink,
  parsePushPayload,
  sanitizePushDeepLink,
  type ServiceWorkerSelf,
  type SwNotificationClickEvent,
  type SwPushEvent,
  type SwWindowClient,
} from '../sw';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  SyncProvider,
  type TripRepository,
} from '../sync';
import { LOCAL_STORE_DB_NAME } from '../sync/localRepository';
import { ThemeProvider } from '../theme/ThemeContext';

const ROOT_DIR = resolve(process.cwd());

const ALLOWLISTED_SYNTHETIC_IBAN = 'SK8911000000002612345678';
const ALLOWLISTED_SYNTHETIC_PHONE = '+41791234567';
const ALLOWLISTED_SYNTHETIC_EMAIL = 'test@example.com';

function renderWithProviders(
  repo: TripRepository,
  element: ReturnType<typeof createElement>,
  locale: Locale = 'sk',
) {
  return render(
    createElement(ThemeProvider, {
      initialTheme: 'light',
      children: createElement(I18nProvider, {
        initialLocale: locale,
        children: createElement(SyncProvider, {
          repository: repo,
          children: element,
        }),
      }),
    }),
  );
}

function makeTrip(overrides: Partial<BackendTripRecord> = {}): BackendTripRecord {
  return {
    id: 'trip_jasna',
    name: 'Skitrip Jasna',
    baseCurrency: 'EUR',
    isSettled: false,
    adminUids: ['uid_michal'],
    allowedUids: ['uid_michal', 'uid_jana', 'uid_petr'],
    createdAtIso: '2026-11-29T08:00:00.000Z',
    updatedAtIso: '2026-11-29T08:00:00.000Z',
    ...overrides,
  };
}

function makeMembers(): BackendMemberRecord[] {
  return [
    {
      id: 'm_michal',
      nickname: 'Michal',
      claimedByUids: ['uid_michal'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_michal',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-11-29T08:00:00.000Z',
    },
    {
      id: 'm_jana',
      nickname: 'Jana',
      claimedByUids: ['uid_jana'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_jana',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-11-29T08:00:00.000Z',
    },
    {
      id: 'm_petr',
      nickname: 'Petr',
      claimedByUids: ['uid_petr'],
      protectionMode: 'account',
      accountOwnerUid: 'uid_petr',
      isLocked: false,
      isArchived: false,
      createdAtIso: '2026-11-29T08:00:00.000Z',
    },
  ];
}

function makeExpense(overrides: Partial<BackendExpenseRecord> = {}): BackendExpenseRecord {
  return {
    id: 'exp_skipass',
    tripId: 'trip_jasna',
    type: 'expense',
    description: 'Skipass',
    payerMemberId: 'm_michal',
    originalAmountMinor: 24000,
    originalCurrency: 'EUR',
    fxRateToBase: 1,
    fxRateSource: 'same-currency',
    baseAmountMinor: 24000,
    splitMode: 'equal',
    splitInputs: { m_michal: 1, m_jana: 1, m_petr: 1 },
    splitsBaseMinorUnits: { m_michal: 8000, m_jana: 8000, m_petr: 8000 },
    expenseDate: '2026-11-29',
    revision: 1,
    createdAtIso: '2026-11-29T10:00:00.000Z',
    updatedAtIso: '2026-11-29T10:00:00.000Z',
    createdByMemberId: 'm_michal',
    createdByUid: 'uid_michal',
    updatedByMemberId: 'm_michal',
    updatedByUid: 'uid_michal',
    isDeleted: false,
    ...overrides,
  };
}

describe('Phase 5 — Detailed Web Push Backend, Bundled Zero-CDN SW, PWA Install & Deploy Workflows', () => {
  beforeEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
  });

  // =========================================================================
  // 1. Cloud Function v2 Push Engine (`functions/src/pushTrigger.ts`)
  // =========================================================================
  describe('functions/src/pushTrigger.ts — handleExpenseWrittenPush & InMemoryPushAdapter', () => {
    it('formats detailed lock-screen push by default in sk, cs, and en with actor, description, amount, and personal share', async () => {
      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());

      adapter.seedUserProfile('uid_michal', {
        locale: 'sk',
        fcmTokens: { dev_m1: { token: 'tok_michal_1', platform: 'android' } },
      });
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });
      adapter.seedUserProfile('uid_petr', {
        locale: 'cs',
        fcmTokens: { dev_p1: { token: 'tok_petr_1', platform: 'ios-pwa' } },
      });

      const exp = makeExpense({
        baseAmountMinor: 24000,
        originalAmountMinor: 24000,
        splitsBaseMinorUnits: { m_michal: 10000, m_jana: 6000, m_petr: 8000 },
      });

      const res = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: null,
        after: exp,
      });

      expect(res.status).toBe('sent');
      expect(res.eventKind).toBe('added');
      expect(res.recipientsNotified).toBe(2);
      expect(res.notificationsSent).toBe(2);

      // Actor uid_michal is strictly excluded
      expect(res.dispatches.map((d) => d.uid)).toEqual(['uid_jana', 'uid_petr']);

      const janaDispatch = res.dispatches.find((d) => d.uid === 'uid_jana')!;
      expect(janaDispatch.title).toBe('RozdelMúdro · Skitrip Jasna');
      expect(janaDispatch.body).toContain("Michal pridal 'Skipass'");
      expect(janaDispatch.body).toContain('240,00');
      expect(janaDispatch.body).toContain('váš podiel:');
      expect(janaDispatch.body).toContain('60,00');
      expect(janaDispatch.deepLink).toBe('#/t/trip_jasna/e/exp_skipass');
      expect(janaDispatch.deepLink).not.toContain('?k=');

      const petrDispatch = res.dispatches.find((d) => d.uid === 'uid_petr')!;
      expect(petrDispatch.body).toContain("Michal přidal 'Skipass'");
      expect(petrDispatch.body).toContain('váš podíl:');
      expect(petrDispatch.body).toContain('80,00');

      // English detailed copy + 0-decimal HUF and JPY formatting
      const enHufCopy = buildExpensePushCopy({
        locale: 'en',
        eventKind: 'added',
        hideLockScreenAmounts: false,
        tripName: 'Budapest Weekend',
        actorNickname: 'Michal',
        description: 'Thermal Bath',
        isSettlement: false,
        baseCurrency: 'HUF',
        baseAmountMinor: 12000,
        originalCurrency: 'HUF',
        originalAmountMinor: 12000,
        myShareMinor: 4000,
      });
      expect(enHufCopy.title).toBe('RozdelMúdro · Budapest Weekend');
      expect(enHufCopy.body).toContain("Michal added 'Thermal Bath'");
      expect(enHufCopy.body).toContain('your share:');
      expect(enHufCopy.body).toMatch(/HUF\s*12,000/);
      expect(enHufCopy.body).not.toContain('.00');

      const jpyFormatted = formatPushCurrency(1500, 'JPY', 'en');
      expect(jpyFormatted).toMatch(/1,500/);
      expect(jpyFormatted).not.toContain('.00');

      // Multi-currency displays original / base
      const multiCcyCopy = buildExpensePushCopy({
        locale: 'en',
        eventKind: 'added',
        hideLockScreenAmounts: false,
        tripName: 'Zermatt',
        actorNickname: 'Michal',
        description: 'Fondue',
        isSettlement: false,
        baseCurrency: 'EUR',
        baseAmountMinor: 10000,
        originalCurrency: 'CHF',
        originalAmountMinor: 9500,
        myShareMinor: 5000,
      });
      expect(multiCcyCopy.body).toContain('/');
      expect(multiCcyCopy.body).toContain('CHF');
    });

    it('supports settled, edited, deleted, and restored event variants across sk, cs, and en', async () => {
      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'en',
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      // 1. Settled
      const settlement = makeExpense({
        id: 'set_1',
        type: 'settlement',
        description: 'Vyrovnanie Michal -> Jana',
        baseAmountMinor: 5000,
        originalAmountMinor: 5000,
        splitsBaseMinorUnits: { m_jana: 5000 },
        splitInputs: { m_jana: 5000 },
        splitMode: 'exact',
      });
      const settledRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'set_1',
        before: null,
        after: settlement,
      });
      expect(settledRes.status).toBe('sent');
      expect(settledRes.eventKind).toBe('settled');
      expect(settledRes.dispatches[0]?.body).toContain("Michal settled 'Vyrovnanie Michal -> Jana'");

      // 2. Edited (> 15s later)
      const beforeExp = makeExpense({ updatedAtIso: '2026-11-29T10:00:00.000Z', baseAmountMinor: 20000 });
      const editedExp = makeExpense({
        updatedAtIso: '2026-11-29T10:01:00.000Z',
        baseAmountMinor: 24000,
        originalAmountMinor: 24000,
        revision: 2,
      });
      const editedRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: beforeExp,
        after: editedExp,
      });
      expect(editedRes.status).toBe('sent');
      expect(editedRes.eventKind).toBe('edited');
      expect(editedRes.dispatches[0]?.body).toContain("Michal edited 'Skipass'");

      // 3a. Rapid soft-delete (< 15s after edit) is debounced to prevent delete/restore push floods (P1-1)
      const rapidDeletedRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: editedExp,
        after: {
          ...editedExp,
          isDeleted: true,
          revision: 3,
          updatedAtIso: '2026-11-29T10:01:05.000Z',
        },
      });
      expect(rapidDeletedRes.status).toBe('skipped');
      expect(rapidDeletedRes.skippedReason).toBe('debounced');

      // 3b. Deleted (> 15s later)
      const deletedExp = {
        ...editedExp,
        isDeleted: true,
        revision: 3,
        updatedAtIso: '2026-11-29T10:01:30.000Z',
      };
      const deletedRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: editedExp,
        after: deletedExp,
      });
      expect(deletedRes.status).toBe('sent');
      expect(deletedRes.eventKind).toBe('deleted');
      expect(deletedRes.dispatches[0]?.body).toContain("Michal deleted 'Skipass'");

      // 4. Restored (> 15s later; rapid < 15s restore is likewise debounced)
      const rapidRestoredRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: deletedExp,
        after: {
          ...deletedExp,
          isDeleted: false,
          revision: 4,
          updatedAtIso: '2026-11-29T10:01:35.000Z',
        },
      });
      expect(rapidRestoredRes.status).toBe('skipped');
      expect(rapidRestoredRes.skippedReason).toBe('debounced');

      const restoredRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: deletedExp,
        after: {
          ...deletedExp,
          isDeleted: false,
          revision: 4,
          updatedAtIso: '2026-11-29T10:02:00.000Z',
        },
      });
      expect(restoredRes.status).toBe('sent');
      expect(restoredRes.eventKind).toBe('restored');
      expect(restoredRes.dispatches[0]?.body).toContain("Michal restored 'Skipass'");

      // 5. Hard-deleted is ignored
      const hardDelRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: editedExp,
        after: null,
      });
      expect(hardDelRes.status).toBe('skipped');
      expect(hardDelRes.skippedReason).toBe('hard-deleted');
    });

    it('enforces hideLockScreenAmounts: true generic lock-screen mode (zero amounts, zero item names)', async () => {
      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        notificationPrefs: { hideLockScreenAmounts: true },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });
      adapter.seedUserProfile('uid_petr', {
        locale: 'en',
        notificationPrefs: { hideLockScreenAmounts: true },
        fcmTokens: { dev_p1: { token: 'tok_petr_1', platform: 'ios-pwa' } },
      });

      const exp = makeExpense({
        description: 'Tajný darček 999',
        baseAmountMinor: 12345,
        originalAmountMinor: 12345,
      });

      const res = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_skipass',
        before: null,
        after: exp,
      });

      expect(res.status).toBe('sent');
      for (const dispatch of res.dispatches) {
        expect(dispatch.hideLockScreenAmounts).toBe(true);
        expect(dispatch.body).not.toContain('Tajný');
        expect(dispatch.body).not.toContain('123');
        expect(dispatch.body).not.toContain('€');
        expect(dispatch.body).not.toContain('EUR');
      }
      expect(res.dispatches[0]?.body).toBe(
        'V skupine pribudol nový výdavok. Otvorte aplikáciu pre detaily.',
      );
      expect(res.dispatches[1]?.body).toBe(
        'A new expense was added to your trip. Open the app to view details.',
      );
    });

    it('enforces Solo ("Len ja") zero-leak guard and does NOT misclassify 2-person 1-cent equal splits as Solo', async () => {
      const soloExp = makeExpense({
        payerMemberId: 'm_michal',
        splitMode: 'equal',
        splitInputs: { m_michal: 1 },
        splitsBaseMinorUnits: { m_michal: 1500 },
        baseAmountMinor: 1500,
        originalAmountMinor: 1500,
      });
      expect(isSoloExpenseRecord(soloExp)).toBe(true);
      expect(isSolo(soloExp)).toBe(true);

      // 2-person 1-cent equal split: m_michal gets 1 cent, m_jana gets 0 cents, splitInputs has both > 0
      const oneCentTwoPersonEqual = makeExpense({
        payerMemberId: 'm_michal',
        splitMode: 'equal',
        splitInputs: { m_michal: 1, m_jana: 1 },
        splitsBaseMinorUnits: { m_michal: 1, m_jana: 0 },
        baseAmountMinor: 1,
        originalAmountMinor: 1,
      });
      expect(isSoloExpenseRecord(oneCentTwoPersonEqual)).toBe(false);

      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        notificationPrefs: { allTripActivity: true },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      // Solo expense skips BEFORE sending any push even when allTripActivity is true
      const soloRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_solo',
        before: null,
        after: soloExp,
      });
      expect(soloRes.status).toBe('skipped');
      expect(soloRes.skippedReason).toBe('solo-expense');
      expect(adapter.sentMessages).toHaveLength(0);

      // 2-person 1-cent equal split notifies Jana!
      const oneCentRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_1c',
        before: null,
        after: oneCentTwoPersonEqual,
      });
      expect(oneCentRes.status).toBe('sent');
      expect(oneCentRes.dispatches.map((d) => d.uid)).toEqual(['uid_jana']);

      // P2-4: Server-side mergeMembers rewrites (updatedByUid === SERVER_MERGE_ACTOR_UID) skip push storms
      const mergeRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_merged',
        before: oneCentTwoPersonEqual,
        after: { ...oneCentTwoPersonEqual, revision: 2, updatedByUid: SERVER_MERGE_ACTOR_UID },
      });
      expect(mergeRes.status).toBe('skipped');
      expect(mergeRes.skippedReason).toBe('server-merge');

      // P2-4: Per-trip push rate cap stops alternating-amount broadcast storms before Firestore reads
      const limiter = new InMemoryRateLimiter(100);
      const nowMs = Date.parse('2026-12-03T12:00:00.000Z');
      const r1 = await handleExpenseWrittenPush(
        adapter,
        { tripId: 'trip_jasna', expenseId: 'exp_rl_1', before: null, after: oneCentTwoPersonEqual },
        { rateLimiter: limiter, maxPushesPerMinute: 2, nowMs },
      );
      const r2 = await handleExpenseWrittenPush(
        adapter,
        { tripId: 'trip_jasna', expenseId: 'exp_rl_2', before: null, after: oneCentTwoPersonEqual },
        { rateLimiter: limiter, maxPushesPerMinute: 2, nowMs: nowMs + 1000 },
      );
      const r3 = await handleExpenseWrittenPush(
        adapter,
        { tripId: 'trip_jasna', expenseId: 'exp_rl_3', before: null, after: oneCentTwoPersonEqual },
        { rateLimiter: limiter, maxPushesPerMinute: 2, nowMs: nowMs + 2000 },
      );
      expect(r1.status).toBe('sent');
      expect(r2.status).toBe('sent');
      expect(r3.status).toBe('skipped');
      expect(r3.skippedReason).toBe('rate-limited');
    });

    it('enforces allowedUids membership, mutedTripIds, per-category toggles, and 15s same-actor debounce', async () => {
      const adapter = new InMemoryPushAdapter();
      // Only uid_michal and uid_jana are in allowedUids; uid_intruder is NOT
      adapter.seedTrip(makeTrip({ allowedUids: ['uid_michal', 'uid_jana', 'uid_petr'] }));
      adapter.seedMembers('trip_jasna', [
        ...makeMembers(),
        {
          id: 'm_intruder',
          nickname: 'Intruder',
          claimedByUids: ['uid_intruder'],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-29T08:00:00.000Z',
        },
      ]);

      adapter.seedUserProfile('uid_intruder', {
        locale: 'en',
        notificationPrefs: { allTripActivity: true },
        fcmTokens: { dev_i1: { token: 'tok_intruder', platform: 'desktop' } },
      });
      // Jana muted this trip
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        notificationPrefs: { mutedTripIds: ['trip_jasna'] },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });
      // Petr is NOT involved in the expense below, and allTripActivity is false
      adapter.seedUserProfile('uid_petr', {
        locale: 'sk',
        notificationPrefs: { allTripActivity: false },
        fcmTokens: { dev_p1: { token: 'tok_petr_1', platform: 'android' } },
      });

      const expBetweenMichalAndJana = makeExpense({
        splitInputs: { m_michal: 1, m_jana: 1 },
        splitsBaseMinorUnits: { m_michal: 12000, m_jana: 12000 },
      });

      const resMuted = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_1',
        before: null,
        after: expBetweenMichalAndJana,
      });
      expect(resMuted.status).toBe('skipped');
      expect(resMuted.skippedReason).toBe('no-recipients');

      // Enable allTripActivity for Petr -> Petr receives push, Intruder still blocked
      adapter.seedUserProfile('uid_petr', {
        locale: 'sk',
        notificationPrefs: { allTripActivity: true },
        fcmTokens: { dev_p1: { token: 'tok_petr_1', platform: 'android' } },
      });
      const resAllActivity = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_1',
        before: null,
        after: expBetweenMichalAndJana,
      });
      expect(resAllActivity.status).toBe('sent');
      expect(resAllActivity.dispatches.map((d) => d.uid)).toEqual(['uid_petr']);

      // Slice 3: Open Guest ('open') member is skipped BEFORE getUserProfile even when allTripActivity is true
      const openAdapter = new InMemoryPushAdapter();
      openAdapter.seedTrip({
        id: 'trip_open_push',
        name: 'Open Push Test',
        baseCurrency: 'EUR',
        allowedUids: ['uid_michal', 'uid_open_guest'],
        adminUids: ['uid_michal'],
        isSettled: false,
        createdAtIso: '2026-11-29T08:00:00.000Z',
        updatedAtIso: '2026-11-29T08:00:00.000Z',
      });
      openAdapter.seedMembers('trip_open_push', [
        {
          id: 'm_michal',
          nickname: 'Michal',
          claimedByUids: ['uid_michal'],
          protectionMode: 'account',
          accountOwnerUid: 'uid_michal',
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-29T08:00:00.000Z',
        },
        {
          id: 'm_open_guest',
          nickname: 'Guest',
          claimedByUids: ['uid_open_guest'],
          protectionMode: 'open',
          accountOwnerUid: null,
          isLocked: false,
          isArchived: false,
          createdAtIso: '2026-11-29T08:00:00.000Z',
        },
      ]);
      openAdapter.seedUserProfile('uid_open_guest', {
        locale: 'en',
        notificationPrefs: { allTripActivity: true },
        fcmTokens: { dev_o1: { token: 'tok_open_1', platform: 'android' } },
      });
      let profileReadCount = 0;
      const origGetProfile = openAdapter.getUserProfile.bind(openAdapter);
      openAdapter.getUserProfile = async (uid: string) => {
        profileReadCount += 1;
        return origGetProfile(uid);
      };
      const resOpenSkip = await handleExpenseWrittenPush(openAdapter, {
        tripId: 'trip_open_push',
        expenseId: 'exp_open_1',
        before: null,
        after: makeExpense({
          tripId: 'trip_open_push',
          splitInputs: { m_michal: 1, m_open_guest: 1 },
          splitsBaseMinorUnits: { m_michal: 12000, m_open_guest: 12000 },
        }),
      });
      expect(resOpenSkip.status).toBe('skipped');
      expect(resOpenSkip.skippedReason).toBe('no-recipients');
      expect(profileReadCount).toBe(0);

      // Unmute Jana, but turn off addedInvolvingMe / editedInvolvingMe / settledWithMe selectively
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        notificationPrefs: {
          addedInvolvingMe: false,
          editedInvolvingMe: false,
          settledWithMe: false,
          allTripActivity: false,
        },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });
      adapter.seedUserProfile('uid_petr', {
        locale: 'sk',
        notificationPrefs: { allTripActivity: false },
        fcmTokens: { dev_p1: { token: 'tok_petr_1', platform: 'android' } },
      });

      const resAddedOff = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_2',
        before: null,
        after: expBetweenMichalAndJana,
      });
      expect(resAddedOff.status).toBe('skipped');

      // 15s same-actor rapid-edit debounce
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        notificationPrefs: { editedInvolvingMe: true },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });
      const beforeEdit = makeExpense({
        updatedAtIso: '2026-11-29T10:00:00.000Z',
        updatedByUid: 'uid_michal',
        baseAmountMinor: 10000,
      });
      const rapidEdit = makeExpense({
        updatedAtIso: '2026-11-29T10:00:10.000Z', // 10s < 15s
        updatedByUid: 'uid_michal',
        description: 'Skipass (typo fix)',
        baseAmountMinor: 10000,
        revision: 2,
      });
      const debouncedRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_3',
        before: beforeEdit,
        after: rapidEdit,
      });
      expect(debouncedRes.status).toBe('skipped');
      expect(debouncedRes.skippedReason).toBe('debounced');

      // Non-ledger-field edit (only revision/updatedAtIso changed) -> no-ledger-change
      const noopEditRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_3',
        before: beforeEdit,
        after: { ...beforeEdit, updatedAtIso: '2026-11-29T10:05:00.000Z', revision: 2 },
      });
      expect(noopEditRes.status).toBe('skipped');
      expect(noopEditRes.skippedReason).toBe('no-ledger-change');
    });

    it('scrubs PII (IBAN, phone, email) and bidi/control characters from description, actorNickname, and tripName', async () => {
      const scrubbed = scrubPushText(
        `\u202E\u0007Pay ${ALLOWLISTED_SYNTHETIC_IBAN} or ${ALLOWLISTED_SYNTHETIC_PHONE} / ${ALLOWLISTED_SYNTHETIC_EMAIL}`,
      );
      expect(scrubbed).not.toContain('\u202E');
      expect(scrubbed).not.toContain('\u0007');
      expect(scrubbed).not.toContain(ALLOWLISTED_SYNTHETIC_IBAN);
      expect(scrubbed).not.toContain(ALLOWLISTED_SYNTHETIC_PHONE);
      expect(scrubbed).not.toContain(ALLOWLISTED_SYNTHETIC_EMAIL);
      expect(scrubbed).toContain('[REDACTED]');

      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(
        makeTrip({
          name: `Trip \u202E ${ALLOWLISTED_SYNTHETIC_EMAIL}`,
        }),
      );
      adapter.seedMembers('trip_jasna', [
        {
          ...makeMembers()[0]!,
          nickname: `Michal ${ALLOWLISTED_SYNTHETIC_PHONE}`,
        },
        makeMembers()[1]!,
      ]);
      adapter.seedUserProfile('uid_jana', {
        locale: 'en',
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      const res = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_pii',
        before: null,
        after: makeExpense({
          description: `Transfer to ${ALLOWLISTED_SYNTHETIC_IBAN}\u202E`,
          splitsBaseMinorUnits: { m_michal: 12000, m_jana: 12000 },
        }),
      });

      expect(res.status).toBe('sent');
      const dispatch = res.dispatches[0]!;
      expect(dispatch.title).not.toContain(ALLOWLISTED_SYNTHETIC_EMAIL);
      expect(dispatch.title).not.toContain('\u202E');
      expect(dispatch.body).not.toContain(ALLOWLISTED_SYNTHETIC_IBAN);
      expect(dispatch.body).not.toContain(ALLOWLISTED_SYNTHETIC_PHONE);
      expect(dispatch.body).not.toContain('\u202E');
      expect(dispatch.deepLink).toBe('#/t/trip_jasna/e/exp_pii');
      expect(dispatch.deepLink).not.toContain('?k=');
    });

    it('prunes dead registration-token-not-registered & invalid-registration-token FCM slots while keeping healthy ones', async () => {
      expect(isDeadFcmTokenErrorCode('messaging/registration-token-not-registered')).toBe(true);
      expect(isDeadFcmTokenErrorCode('invalid-registration-token')).toBe(true);
      expect(isDeadFcmTokenErrorCode('messaging/internal-error')).toBe(false);

      const adapter = new InMemoryPushAdapter((msg) => ({
        successCount: 1,
        failureCount: 3,
        responses: msg.tokens.map((tok) => {
          if (tok === 'tok_good') return { success: true, messageId: 'm_ok' };
          if (tok === 'tok_dead_1') {
            return {
              success: false,
              error: { code: 'messaging/registration-token-not-registered', message: 'gone' },
            };
          }
          if (tok === 'tok_dead_2') {
            return {
              success: false,
              error: { code: 'invalid-registration-token', message: 'invalid' },
            };
          }
          return {
            success: false,
            error: { code: 'messaging/unavailable', message: 'transient' },
          };
        }),
      }));

      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'sk',
        fcmTokens: {
          dev_good: { token: 'tok_good', platform: 'android', updatedAtIso: '2026-11-29T10:00:00.000Z' },
          dev_dead_1: { token: 'tok_dead_1', platform: 'android', updatedAtIso: '2026-11-29T09:00:00.000Z' },
          dev_dead_2: { token: 'tok_dead_2', platform: 'ios-pwa', updatedAtIso: '2026-11-29T08:00:00.000Z' },
          dev_transient: { token: 'tok_transient', platform: 'desktop', updatedAtIso: '2026-11-29T07:00:00.000Z' },
        },
      });

      const res = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_prune',
        before: null,
        after: makeExpense(),
      });

      expect(res.status).toBe('sent');
      expect(res.prunedTokenCount).toBe(2);
      expect(res.dispatches[0]?.prunedSlotKeys.sort()).toEqual(['dev_dead_1', 'dev_dead_2']);
      expect(adapter.prunedHistory).toHaveLength(1);

      const updatedJana = adapter.peekUserProfile('uid_jana');
      expect(Object.keys(updatedJana?.fcmTokens ?? {}).sort()).toEqual(['dev_good', 'dev_transient']);
    });
  });

  // =========================================================================
  // 2. Bundled Zero-CDN Service Worker (`src/sw.ts`)
  // =========================================================================
  describe('src/sw.ts — parsePushPayload, deep-link validation & SW event handlers', () => {
    it('validates notification deep links strictly and rejects open redirects & XSS schemes', () => {
      expect(isValidNotificationDeepLink('#/t/trip_123')).toBe(true);
      expect(isValidNotificationDeepLink('#/t/trip_123/e/exp_456')).toBe(true);

      expect(isValidNotificationDeepLink('https://evil.example/#/t/trip_123')).toBe(false);
      expect(isValidNotificationDeepLink('javascript:alert(1)')).toBe(false);
      expect(isValidNotificationDeepLink('#/t/trip_123?k=secret')).toBe(false);
      expect(isValidNotificationDeepLink('#/t/__proto__/e/exp_1')).toBe(false);
      expect(isValidNotificationDeepLink('')).toBe(false);
    });

    it('sanitizes deep links by stripping ?k= secrets and falls back to tripId/expenseId', () => {
      expect(sanitizePushDeepLink('#/t/trip_1/e/exp_2?k=superSecretKey')).toBe('#/t/trip_1/e/exp_2');
      expect(
        sanitizePushDeepLink('https://astaruch.github.io/rozdelmudro/#/t/trip_1?k=secret'),
      ).toBe('#/t/trip_1');
      expect(sanitizePushDeepLink('javascript:alert(1)', 'trip_9', 'exp_8')).toBe(
        '#/t/trip_9/e/exp_8',
      );
      expect(sanitizePushDeepLink('https://evil.example/phish')).toBeUndefined();
    });

    it('parses push payloads, scrubs bidi/control chars, strips ?k=, and handles FinanceSplit defaults', () => {
      const parsed = parsePushPayload(
        {
          notification: {
            title: 'RozdelMúdro\u202E · Jasna\u0007',
            body: "Michal pridal 'Skipass'\n(240,00 €)",
          },
          data: {
            tripId: 'trip_jasna',
            expenseId: 'exp_1',
            deepLink: '#/t/trip_jasna/e/exp_1?k=leakedInviteSecret',
          },
        },
        'https://astaruch.github.io/rozdelmudro/',
      );

      expect(parsed.title).toBe('RozdelMúdro · Jasna');
      expect(parsed.options.body).toBe("Michal pridal 'Skipass' (240,00 €)");
      expect(parsed.options.icon).toBe('pwa-192x192.png');
      expect(parsed.options.badge).toBe('pwa-192x192.png');
      expect(parsed.options.data?.deepLink).toBe('#/t/trip_jasna/e/exp_1');
      expect(parsed.options.data?.deepLink).not.toContain('?k=');

      const fallbackFs = parsePushPayload({}, 'https://astaruch.github.io/financesplit/');
      expect(fallbackFs.title).toBe('FinanceSplit');
      expect(fallbackFs.options.body).toBe('New trip activity');
    });

    it('handles push event via handleServiceWorkerPush and notificationclick postMessage + openWindow fallback', async () => {
      const showNotification = vi.fn().mockResolvedValue(undefined);
      const swPushTarget: Pick<ServiceWorkerSelf, 'registration'> = {
        registration: {
          scope: 'https://astaruch.github.io/rozdelmudro/',
          showNotification,
        },
      };

      const pushEvent: SwPushEvent = {
        data: {
          json: () => ({
            notification: { title: 'RozdelMúdro · Jasna', body: 'Nový výdavok' },
            data: { tripId: 'trip_1', expenseId: 'exp_2', deepLink: '#/t/trip_1/e/exp_2?k=nope' },
          }),
          text: () => '',
        },
        waitUntil: vi.fn(),
      };

      await handleServiceWorkerPush(swPushTarget, pushEvent);
      expect(showNotification).toHaveBeenCalledTimes(1);
      expect(showNotification).toHaveBeenCalledWith(
        'RozdelMúdro · Jasna',
        expect.objectContaining({
          body: 'Nový výdavok',
          data: { deepLink: '#/t/trip_1/e/exp_2', tripId: 'trip_1', expenseId: 'exp_2' },
        }),
      );

      // 1. Existing same-origin window client -> focus() + RM_NAVIGATE_DEEP_LINK postMessage
      const focus = vi.fn().mockResolvedValue(undefined as unknown as SwWindowClient);
      const postMessage = vi.fn();
      const openWindow = vi.fn().mockResolvedValue(null);
      const existingClient: SwWindowClient = {
        url: 'https://astaruch.github.io/rozdelmudro/#/t/other',
        focus,
        postMessage,
      };
      const swClickTarget: Pick<ServiceWorkerSelf, 'registration' | 'clients' | 'location'> = {
        registration: { scope: 'https://astaruch.github.io/rozdelmudro/', showNotification },
        location: {
          origin: 'https://astaruch.github.io',
          href: 'https://astaruch.github.io/rozdelmudro/sw.js',
        },
        clients: {
          matchAll: vi.fn().mockResolvedValue([existingClient]),
          openWindow,
          claim: vi.fn().mockResolvedValue(undefined),
        },
      };

      const close = vi.fn();
      const clickEvent: SwNotificationClickEvent = {
        notification: { data: { deepLink: '#/t/trip_1/e/exp_2' }, close },
        waitUntil: vi.fn(),
      };
      await handleServiceWorkerNotificationClick(swClickTarget, clickEvent);
      expect(close).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith({
        type: 'RM_NAVIGATE_DEEP_LINK',
        deepLink: '#/t/trip_1/e/exp_2',
      });
      expect(openWindow).not.toHaveBeenCalled();

      // 2. No same-origin client -> openWindow(`${scopeUrl}${deepLink}`)
      const swFallbackTarget: Pick<ServiceWorkerSelf, 'registration' | 'clients' | 'location'> = {
        ...swClickTarget,
        clients: {
          matchAll: vi.fn().mockResolvedValue([]),
          openWindow,
          claim: vi.fn().mockResolvedValue(undefined),
        },
      };
      await handleServiceWorkerNotificationClick(swFallbackTarget, clickEvent);
      expect(openWindow).toHaveBeenCalledWith(
        'https://astaruch.github.io/rozdelmudro/#/t/trip_1/e/exp_2',
      );

      // 3. Invalid / open-redirect deep link -> ignored completely
      openWindow.mockClear();
      const evilEvent: SwNotificationClickEvent = {
        notification: { data: { deepLink: 'https://evil.example/steal' }, close: vi.fn() },
        waitUntil: vi.fn(),
      };
      await handleServiceWorkerNotificationClick(swFallbackTarget, evilEvent);
      expect(openWindow).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // 3. Vite Alias Metadata & GitHub Actions Workflow Structural Security Checks
  // =========================================================================
  describe('vite.config.ts alias metadata & GitHub Actions workflow security invariants', () => {
    it('resolves /rozdelmudro/ vs /financesplit/ PWA alias metadata accurately', () => {
      const rmMeta = resolvePwaAliasMeta({ VITE_BASE_PATH: '/rozdelmudro/' });
      expect(rmMeta.basePath).toBe('/rozdelmudro/');
      expect(rmMeta.isFinanceSplit).toBe(false);
      expect(rmMeta.defaultLocale).toBe('sk');
      expect(rmMeta.appName).toBe('RozdelMúdro');

      const fsMeta = resolvePwaAliasMeta({ VITE_BASE_PATH: '/financesplit/' });
      expect(fsMeta.basePath).toBe('/financesplit/');
      expect(fsMeta.isFinanceSplit).toBe(true);
      expect(fsMeta.defaultLocale).toBe('en');
      expect(fsMeta.appName).toBe('FinanceSplit');
      expect(fsMeta.description).toContain('Privacy-first');
    });

    it('enforces 40-char SHA-pinned actions, main-repo gate, shred -u, and strict path guards in both deploy workflows', () => {
      const firebaseYml = readFileSync(
        resolve(ROOT_DIR, '.github/workflows/deploy-firebase.yml'),
        'utf8',
      );
      const pagesYml = readFileSync(
        resolve(ROOT_DIR, '.github/workflows/deploy-pages.yml'),
        'utf8',
      );

      const workflowsDir = resolve(ROOT_DIR, '.github/workflows');
      const workflowFiles = readdirSync(workflowsDir)
        .filter((f) => /\.ya?ml$/.test(f))
        .sort();
      expect(workflowFiles.length).toBeGreaterThanOrEqual(4);
      for (const name of workflowFiles) {
        const content = readFileSync(resolve(workflowsDir, name), 'utf8');
        const usesMatches = Array.from(content.matchAll(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/gm)).map(
          (m) => m[1] ?? '',
        );
        expect(usesMatches.length, `${name} must declare GitHub Actions steps`).toBeGreaterThan(0);
        for (const actionRef of usesMatches) {
          expect(
            actionRef,
            `${name} action "${actionRef}" must be pinned to a full 40-char commit SHA`,
          ).toMatch(/^[^@]+@[0-9a-f]{40}$/);
        }
      }

      for (const [name, content] of [
        ['deploy-firebase.yml', firebaseYml],
        ['deploy-pages.yml', pagesYml],
      ] as const) {
        expect(content, `${name} must shred ephemeral credentials`).toContain('shred -u');
        expect(content, `${name} must run credential cleanup with if: always()`).toContain(
          'if: always()',
        );
      }

      // Firebase workflow specific invariants
      expect(firebaseYml).toContain(
        "github.ref == 'refs/heads/main' && github.repository == 'astaruch/rozdelmudro'",
      );
      expect(firebaseYml).toMatch(
        /^\s{2}deploy-firebase:[\s\S]*?^\s{4}environment:\s*production$/m,
      );
      expect(firebaseYml).toContain(
        'ERROR: GCP_WIF_PROVIDER and GCP_DEPLOYER_SA must be configured',
      );
      expect(firebaseYml).not.toContain('Skipping Firebase deploy');
      expect(firebaseYml).toContain('id-token: write');
      expect(firebaseYml).toContain('umask 077');

      // Pages workflow specific invariants
      expect(pagesYml).toContain(
        'if [ "${{ github.repository }}" = "astaruch/rozdelmudro" ]; then',
      );
      expect(pagesYml).toContain(
        "github.ref == 'refs/heads/main' && github.repository == 'astaruch/rozdelmudro'",
      );
      expect(pagesYml).toMatch(/^\s{2}deploy:[\s\S]*?^\s{4}environment:\s*production$/m);
      expect(pagesYml).toContain('rozdelmudro/*|financesplit/*)');
      expect(pagesYml).toContain('git add -- rozdelmudro/ financesplit/');
      expect(pagesYml).toContain('VITE_OUT_DIR: dist-financesplit');
    });
  });

  // =========================================================================
  // 4. TripSettingsPanel Push Settings Card & Live Lock-Screen Preview
  // =========================================================================
  describe('TripSettingsPanel — push-settings-card toggles & lockscreen-push-preview', () => {
    it('toggles push registration, lock-screen privacy preview, category switches, and active-trip mute', async () => {
      Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        writable: true,
        value: {
          permission: 'granted',
          requestPermission: vi.fn().mockResolvedValue('granted'),
        },
      });

      const repo = createLocalRepository({ uidOverride: 'uid_push_ui' });
      const created = await repo.createTrip({
        name: 'Alpy 2026',
        baseCurrency: 'EUR',
        creatorNickname: 'Adam',
        initialMemberNames: ['Martin'],
      });
      window.location.hash = `#/t/${created.trip.id}`;

      renderWithProviders(repo, createElement(TripSettingsPanel), 'sk');

      // 1. Navigate to Global Account layer (Účet) where push-settings-card & lockscreen preview live
      fireEvent.click(await screen.findByTestId('open-global-account-btn'));
      const pushCard = await screen.findByTestId('push-settings-card');
      expect(pushCard).toBeInTheDocument();

      // Enable & disable push notifications
      const toggleBtn = screen.getByTestId('toggle-push-btn');
      fireEvent.click(toggleBtn);
      await waitFor(
        () => {
          expect(screen.getByTestId('push-settings-notice')).toBeInTheDocument();
          expect(toggleBtn).not.toBeDisabled();
        },
        { timeout: 3000 },
      );
      expect((await repo.getPushStatus?.())?.enabled).toBe(true);

      fireEvent.click(toggleBtn);
      await waitFor(
        async () => {
          expect((await repo.getPushStatus?.())?.enabled).toBe(false);
        },
        { timeout: 3000 },
      );

      // 2. Lock-screen preview defaults to detailed (shows 'Skipass' and '240,00 €')
      const preview = screen.getByTestId('lockscreen-push-preview');
      expect(preview).toHaveTextContent('Skipass');
      expect(preview).toHaveTextContent('240,00');

      const hideSwitch = screen.getByTestId('pref-hide-lockscreen-switch');
      expect(hideSwitch).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(hideSwitch);

      await waitFor(() => {
        expect(hideSwitch).toHaveAttribute('aria-checked', 'true');
      });
      expect(preview).not.toHaveTextContent('Skipass');
      expect(preview).not.toHaveTextContent('240,00');

      // 3. Category switches
      const addedSwitch = screen.getByTestId('pref-added-switch');
      expect(addedSwitch).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(addedSwitch);
      await waitFor(() => {
        expect(addedSwitch).toHaveAttribute('aria-checked', 'false');
      });

      const allActivitySwitch = screen.getByTestId('pref-all-activity-switch');
      expect(allActivitySwitch).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(allActivitySwitch);
      await waitFor(() => {
        expect(allActivitySwitch).toHaveAttribute('aria-checked', 'true');
      });

      // 4. Return to TripGroupView (Skupina) -> toggle active-trip mute switch
      fireEvent.click(screen.getByTestId('account-back-btn'));
      const muteSwitch = await screen.findByTestId('pref-mute-trip-switch');
      expect(muteSwitch).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(muteSwitch);
      await waitFor(() => {
        expect(muteSwitch).toHaveAttribute('aria-checked', 'true');
      });

      await waitFor(async () => {
        const savedPrefs = await repo.getNotificationPreferences?.();
        expect(savedPrefs?.hideLockScreenAmounts).toBe(true);
        expect(savedPrefs?.addedInvolvingMe).toBe(false);
        expect(savedPrefs?.allTripActivity).toBe(true);
        expect(savedPrefs?.mutedTripIds).toContain(created.trip.id);
      });
    });
  });

  // =========================================================================
  // 5. PwaInstallBanner (`beforeinstallprompt` + iOS Home Screen Guide)
  // =========================================================================
  describe('PwaInstallBanner — beforeinstallprompt install/dismiss & iOS guide', () => {
    it('captures beforeinstallprompt, triggers prompt() on install, and persists dismissal', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_pwa_1' });
      const { unmount } = renderWithProviders(repo, createElement(PwaInstallBanner), 'en');

      expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();

      const promptMock = vi.fn().mockResolvedValue(undefined);
      const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
      Object.defineProperty(installEvent, 'prompt', { value: promptMock });
      Object.defineProperty(installEvent, 'userChoice', {
        value: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      });

      act(() => {
        window.dispatchEvent(installEvent);
      });

      expect(installEvent.defaultPrevented).toBe(true);
      expect(await screen.findByTestId('pwa-install-banner')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('pwa-install-btn'));
      await waitFor(() => {
        expect(promptMock).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();
      });

      // Re-mount and verify dismiss persists to localStorage
      unmount();
      renderWithProviders(repo, createElement(PwaInstallBanner), 'en');

      const dismissEvent = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
      Object.defineProperty(dismissEvent, 'prompt', { value: vi.fn().mockResolvedValue(undefined) });
      act(() => {
        window.dispatchEvent(dismissEvent);
      });

      expect(await screen.findByTestId('pwa-install-banner')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('pwa-dismiss-btn'));
      expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY)).toBe('1');
    });

    it('suppresses pwa-android-guide after accepting 1-tap Install App on Android Chrome even while browser tab remains non-standalone', async () => {
      const originalUa = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent');
      Object.defineProperty(window.navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
      });

      try {
        const repo = createLocalRepository({ uidOverride: 'uid_pwa_android_accept' });
        renderWithProviders(repo, createElement(PwaInstallBanner), 'en');

        // Before beforeinstallprompt arrives on Android, fallback guide banner is eligible
        expect(await screen.findByTestId('pwa-android-guide')).toBeInTheDocument();

        const promptMock = vi.fn().mockResolvedValue(undefined);
        const installEvent = new Event('beforeinstallprompt', {
          cancelable: true,
        }) as BeforeInstallPromptEvent;
        Object.defineProperty(installEvent, 'prompt', { value: promptMock });
        Object.defineProperty(installEvent, 'userChoice', {
          value: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
        });

        act(() => {
          window.dispatchEvent(installEvent);
        });

        expect(await screen.findByTestId('pwa-install-banner')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('pwa-install-btn'));

        await waitFor(() => {
          expect(promptMock).toHaveBeenCalledTimes(1);
          expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();
        });
        // Regression guard: matchMedia('(display-mode: standalone)') is still false in the open
        // Android Chrome tab while WebAPK installs, yet pwa-android-guide MUST NOT resurface!
        expect(screen.queryByTestId('pwa-android-guide')).not.toBeInTheDocument();
      } finally {
        if (originalUa) {
          Object.defineProperty(window.navigator, 'userAgent', originalUa);
        } else {
          delete (window.navigator as unknown as Record<string, unknown>)['userAgent'];
        }
      }
    });

    it('renders 2-step iOS guide when window.__RM_FORCE_IOS_INSTALL_GUIDE__ is true and hides on dismiss', async () => {
      window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
      const repo = createLocalRepository({ uidOverride: 'uid_pwa_ios' });
      renderWithProviders(repo, createElement(PwaInstallBanner), 'sk');

      const iosGuide = await screen.findByTestId('pwa-ios-guide');
      expect(iosGuide).toBeInTheDocument();
      expect(iosGuide).toHaveTextContent('Share');
      expect(iosGuide).toHaveTextContent('Add to Home Screen');

      fireEvent.click(screen.getByTestId('pwa-dismiss-btn'));
      expect(screen.queryByTestId('pwa-ios-guide')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY)).toBe('1');
    });

    it('preserves deferredPrompt in AccountSettingsView after top banner dismiss, opens illustrated PwaInstallGuideModal with webview alert, and expands Fair-Use disclosure', async () => {
      window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
      window.__RM_FORCE_IN_APP_WEBVIEW__ = true;

      try {
        const repo = createLocalRepository({ uidOverride: 'uid_pwa_modal' });
        renderWithProviders(repo, createElement(App), 'en');

        const iosBanner = await screen.findByTestId('pwa-ios-guide');
        expect(iosBanner).toBeInTheDocument();

        // Dispatch beforeinstallprompt and then dismiss top banner — prompt must survive for Account!
        const promptMock = vi.fn().mockResolvedValue(undefined);
        const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
        Object.defineProperty(installEvent, 'prompt', { value: promptMock });
        Object.defineProperty(installEvent, 'userChoice', {
          value: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
        });
        act(() => {
          window.dispatchEvent(installEvent);
        });

        expect(await screen.findByTestId('pwa-install-banner')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('pwa-dismiss-btn'));
        expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();

        // Open Account -> verify iOS standalone push callout, preserved 1-tap Install button, and Fair-Use summary
        fireEvent.click(screen.getByTestId('header-account-btn'));
        expect(await screen.findByTestId('ios-push-standalone-callout')).toBeInTheDocument();
        expect(screen.getByTestId('account-pwa-install-btn')).toBeInTheDocument();
        expect(screen.getByTestId('account-fair-use-disclosure')).toBeInTheDocument();

        // Open visual guide modal -> verify webview warning + tab switching + Escape close
        fireEvent.click(screen.getByTestId('account-open-pwa-guide-btn'));
        const modal = await screen.findByTestId('pwa-install-guide-modal');
        expect(modal).toBeInTheDocument();
        expect(screen.getByTestId('pwa-guide-webview-warning')).toBeInTheDocument();
        expect(screen.getByTestId('pwa-guide-panel-ios')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('pwa-guide-tab-android'));
        expect(await screen.findByTestId('pwa-guide-panel-android')).toBeInTheDocument();
        expect(screen.getByTestId('pwa-guide-direct-install-btn')).toBeInTheDocument();

        fireEvent.keyDown(window, { key: 'Escape' });
        await waitFor(() => {
          expect(screen.queryByTestId('pwa-install-guide-modal')).not.toBeInTheDocument();
        });

        // Trigger preserved 1-tap install directly from AccountSettingsView
        fireEvent.click(screen.getByTestId('account-pwa-install-btn'));
        await waitFor(() => {
          expect(promptMock).toHaveBeenCalledTimes(1);
        });
      } finally {
        delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
        delete window.__RM_FORCE_IN_APP_WEBVIEW__;
      }
    });

    it('parses pasted chat invite links in memory, supports 1-tap clipboard paste, and shows iPhone install-first copy callout on InviteJoinView without leaking ?k=', async () => {
      // Pure parser checks: full URL, query-param ?k= before #/t/, multiple links in chat, relative hash, malformed secret, and invalid text
      expect(
        parsePastedInviteInput(
          'Ahoj Michal, pripoj sa prosím: https://astaruch.github.io/rozdelmudro/#/t/trip_abc?k=secret_token_12345.',
        ),
      ).toEqual({
        tripId: 'trip_abc',
        inviteSecret: 'secret_token_12345',
      });
      expect(
        parsePastedInviteInput(
          'https://astaruch.github.io/financesplit/?k=query_secret_789#/t/trip_query',
        ),
      ).toEqual({
        tripId: 'trip_query',
        inviteSecret: 'query_secret_789',
      });
      expect(
        parsePastedInviteInput(
          'Pozri fotky https://example.com/photos a tu je výlet: https://astaruch.github.io/rozdelmudro/#/t/trip_second?k=second_secret_456!',
        ),
      ).toEqual({
        tripId: 'trip_second',
        inviteSecret: 'second_secret_456',
      });
      expect(parsePastedInviteInput('#/t/trip_xyz/e/exp_9?k=sec_987654')).toEqual({
        tripId: 'trip_xyz',
        inviteSecret: 'sec_987654',
        pendingExpenseId: 'exp_9',
      });
      expect(parsePastedInviteInput('https://astaruch.github.io/rozdelmudro/#/t/trip_abc?k=123')).toBeNull();
      expect(parsePastedInviteInput('https://astaruch.github.io/rozdelmudro/#/t/trip_no_secret')).toBeNull();
      expect(parsePastedInviteInput('hello world')).toBeNull();

      // End-to-end Home paste flow + iOS install-first callout across isolated storage users
      window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true;
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      const readTextMock = vi.fn();
      const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: writeTextMock, readText: readTextMock },
      });

      try {
        const adminRepo = createLocalRepository({ uidOverride: 'uid_creator_ios' });
        const created = await adminRepo.createTrip({
          name: 'Vysoké Tatry PWA',
          baseCurrency: 'EUR',
          creatorNickname: 'Adam',
          initialMemberNames: ['Mama'],
        });
        const chatMessage = `Tu je pozvánka do výletu: https://astaruch.github.io/rozdelmudro/#/t/${created.trip.id}?k=${created.inviteSecret}&flag_guest=on`;
        readTextMock.mockResolvedValue(chatMessage);

        const momPwaRepo = createLocalRepository({
          uidOverride: 'uid_mom_homescreen',
          enforceApprovalGate: true,
        });
        renderWithProviders(momPwaRepo, createElement(App), 'sk');

        fireEvent.click(await screen.findByTestId('toggle-paste-invite'));
        const input = (await screen.findByLabelText(/Pozývací odkaz/i)) as HTMLInputElement;

        // Invalid input shows localized alert
        fireEvent.change(input, { target: { value: 'len obyčajný text' } });
        fireEvent.click(screen.getByTestId('submit-paste-invite'));
        expect(await screen.findByTestId('paste-invite-error')).toBeInTheDocument();

        // 1-tap Paste from clipboard populates input, then submit opens InviteJoinView Step 1 without leaking ?k=
        fireEvent.click(screen.getByTestId('paste-invite-clipboard-btn'));
        await waitFor(() => {
          expect(input.value).toContain(created.inviteSecret);
        });
        fireEvent.click(screen.getByTestId('submit-paste-invite'));

        await waitFor(() => {
          expect(screen.getByTestId('invite-step1-card')).toBeInTheDocument();
          expect(screen.getByText(/Vysoké Tatry PWA/)).toBeInTheDocument();
        });
        expect(window.location.href).not.toContain(created.inviteSecret);

        // On iOS non-standalone Safari, tapping Continue as guest reveals the 3-step `nainštalujete` guide
        // AND the top PwaInstallBanner strip is suppressed on all Invite steps (while modal host stays mounted!)
        expect(screen.queryByTestId('pwa-ios-guide')).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
        expect(screen.getByTestId('invite-ios-install-first-callout')).toBeInTheDocument();
        expect(screen.getByTestId('invite-ios-install-first-callout')).toHaveTextContent(/nainštalujete/i);
        expect(screen.queryByTestId('pwa-ios-guide')).not.toBeInTheDocument();

        // When both navigator.clipboard.writeText and document.execCommand('copy') fail/deny, do NOT show false-positive notice
        writeTextMock.mockRejectedValueOnce(new Error('Clipboard blocked'));
        const originalExecCommand = document.execCommand;
        document.execCommand = vi.fn().mockReturnValue(false);
        try {
          fireEvent.click(screen.getByTestId('invite-copy-link-btn'));
          await waitFor(() => {
            expect(writeTextMock).toHaveBeenCalledTimes(1);
            expect(document.execCommand).toHaveBeenCalledWith('copy');
          });
          expect(screen.getByTestId('invite-copy-link-btn')).toHaveTextContent(/Kopírovanie zlyhalo/i);
        } finally {
          document.execCommand = originalExecCommand;
        }

        fireEvent.click(screen.getByTestId('invite-copy-link-btn'));
        await waitFor(() => {
          expect(writeTextMock).toHaveBeenCalledTimes(2);
          expect(writeTextMock.mock.calls[1]?.[0]).toContain(
            `#/t/${created.trip.id}?k=${created.inviteSecret}`,
          );
          expect(screen.getByTestId('invite-copy-link-btn')).toHaveTextContent(
            /Pozývací odkaz bol skopírovaný/i,
          );
        });

        // Opening visual guide from the invite callout opens PwaInstallGuideModal directly on iOS tab
        fireEvent.click(screen.getByTestId('invite-ios-open-guide-btn'));
        expect(await screen.findByTestId('pwa-install-guide-modal')).toBeInTheDocument();
        expect(screen.getByTestId('pwa-guide-steps-ios')).toBeInTheDocument();
      } finally {
        delete window.__RM_FORCE_IOS_INSTALL_GUIDE__;
        if (originalClipboard) {
          Object.defineProperty(navigator, 'clipboard', originalClipboard);
        } else {
          delete (navigator as unknown as Record<string, unknown>)['clipboard'];
        }
      }
    });

    it('suppresses Android beforeinstallprompt on InviteJoinView (D3-A) while showing it after join, disables claimed-by-other-unlocked rows, retries preview errors, and renders dismissible Guest Welcome Strip', async () => {
      const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_onboard_c5' });
      const created = await creatorRepo.createTrip({
        name: 'Alpy Onboarding C5',
        baseCurrency: 'EUR',
        creatorNickname: 'Ján',
        initialMemberNames: ['Petra'],
      });
      const ws = await creatorRepo.getTripWorkspace(created.trip.id);
      const janId = ws.members.find((m) => m.nickname === 'Ján')!.id;
      const petraId = ws.members.find((m) => m.nickname === 'Petra')!.id;

      const inviteeRepo = createLocalRepository({
        uidOverride: 'uid_invitee_onboard_c5',
        enforceApprovalGate: true,
      });
      const origPreview = inviteeRepo.previewInvite.bind(inviteeRepo);
      let failPreviewOnce = true;
      vi.spyOn(inviteeRepo, 'previewInvite').mockImplementation(async (tId, secret) => {
        if (failPreviewOnce) {
          failPreviewOnce = false;
          throw new Error('Temporary network drop');
        }
        return origPreview(tId, secret);
      });

      window.history.replaceState(
        null,
        '',
        `/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}&flag_guest=on`,
      );

      render(
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={inviteeRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>,
      );

      // 1. Preview error offers 1-tap Retry
      const retryBtn = await screen.findByTestId('invite-retry-preview-btn');
      fireEvent.click(retryBtn);

      // 2. Step 1 loads: Android beforeinstallprompt is suppressed across ALL Invite steps (D3-A)
      expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
      expect(screen.getByText(/Alpy Onboarding C5/)).toBeInTheDocument();
      const promptEvent = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
      });
      fireEvent(window, promptEvent);
      expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();

      // Advance as guest from Step 1 -> Step 2 (banner remains suppressed on Step 2)
      fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
      expect(await screen.findByTestId('invite-step2-member-form')).toBeInTheDocument();
      expect(screen.queryByTestId('pwa-install-banner')).not.toBeInTheDocument();

      // 3. Claimed-by-other-unlocked row (Ján) renders in M2 "Už vo výlete" as a plain non-button item with single admin-release hint above
      const janRow = screen.getByTestId(`invite-member-${janId}`);
      expect(janRow.tagName).toBe('LI');
      expect(screen.getByTestId('invite-taken-admin-hint')).toHaveTextContent(/správca výletu/i);

      // 4. Unclaimed row (Petra) uses C1 radio + sticky CTA: submitting empty shows polite error, selecting Petra updates CTA and enters trip
      fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
      expect(await screen.findByTestId('invite-select-required-error')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId(`invite-member-${petraId}`));
      expect(screen.getByTestId('invite-step2-submit-btn')).toHaveTextContent('Pokračovať ako Petra');
      fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

      // 5. Enters trip -> deferred Android beforeinstallprompt banner now surfaces + single-slot Guest Welcome Strip works cleanly
      expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
      expect(await screen.findByTestId('pwa-install-banner')).toBeInTheDocument();
      const welcomeStrip = await screen.findByTestId('guest-welcome-strip');
      expect(welcomeStrip).toHaveTextContent('Petra');
      expect(welcomeStrip).toHaveTextContent(/používateľský účet/i);

      fireEvent.click(screen.getByTestId('guest-welcome-dismiss-btn'));
      expect(screen.queryByTestId('guest-welcome-strip')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('rm_guest_welcome_dismissed_v1')).toBe('1');
    });

    it('purges tab-scoped sessionStorage rm_pending_invite_v1, #/t/<tripId> hash, and unsubmitted paste-invite input on sibling-tab BroadcastChannel rm-wipe', async () => {
      type MessageHandler = ((ev: MessageEvent) => void) | null;
      const subscribers = new Set<{ onmessage: MessageHandler }>();
      const originalBC = globalThis.BroadcastChannel;

      class MockBroadcastChannel {
        readonly name: string;
        onmessage: MessageHandler = null;
        constructor(name: string) {
          this.name = name;
          subscribers.add(this);
        }
        postMessage(data: unknown) {
          for (const sub of subscribers) {
            if (sub !== this && typeof sub.onmessage === 'function') {
              sub.onmessage({ data } as MessageEvent);
            }
          }
        }
        close() {
          subscribers.delete(this);
        }
      }

      Object.defineProperty(globalThis, 'BroadcastChannel', {
        configurable: true,
        writable: true,
        value: MockBroadcastChannel,
      });

      try {
        const repo = createLocalRepository({ uidOverride: 'uid_shared_pc_tab_b' });
        renderWithProviders(repo, createElement(App), 'en');

        // User opens paste-invite disclosure on Home and enters an unsubmitted plaintext ?k= link,
        // while a stashed pending invite & #/t/ hash exist in Tab B's sessionStorage/location.
        fireEvent.click(await screen.findByTestId('toggle-paste-invite'));
        const pasteInput = (await screen.findByLabelText(/Invite link/i)) as HTMLInputElement;
        fireEvent.change(pasteInput, {
          target: { value: 'https://astaruch.github.io/financesplit/#/t/trip_tab_b?k=top_secret_invite_key' },
        });
        expect(pasteInput.value).toContain('top_secret_invite_key');

        window.sessionStorage.setItem(
          'rm_pending_invite_v1',
          JSON.stringify({ tripId: 'trip_tab_b', inviteSecret: 'top_secret_invite_key' }),
        );
        window.history.replaceState(null, '', '#/t/trip_tab_b');

        // Sibling Tab A triggers Shared-PC wipe via BroadcastChannel('rm-wipe')
        act(() => {
          const sender = new MockBroadcastChannel('rm-wipe');
          sender.postMessage({ type: 'wipe-requested' });
          sender.close();
        });

        await waitFor(() => {
          expect(window.sessionStorage.getItem('rm_pending_invite_v1')).toBeNull();
          expect(['', '#/']).toContain(window.location.hash);
          expect(screen.queryByTestId('paste-invite-form')).not.toBeInTheDocument();
        });

        // Re-opening paste-invite form confirms the unsubmitted secret string was wiped from state
        fireEvent.click(screen.getByTestId('toggle-paste-invite'));
        const reopenedInput = (await screen.findByLabelText(/Invite link/i)) as HTMLInputElement;
        expect(reopenedInput.value).toBe('');

        // Escape and Cancel both collapse paste-invite-form and restore keyboard focus to toggle-paste-invite
        fireEvent.keyDown(reopenedInput, { key: 'Escape' });
        await waitFor(() => {
          expect(screen.queryByTestId('paste-invite-form')).not.toBeInTheDocument();
          expect(document.activeElement).toBe(screen.getByTestId('toggle-paste-invite'));
        });

        fireEvent.click(screen.getByTestId('toggle-paste-invite'));
        expect(await screen.findByTestId('paste-invite-form')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('cancel-paste-invite'));
        await waitFor(() => {
          expect(screen.queryByTestId('paste-invite-form')).not.toBeInTheDocument();
          expect(document.activeElement).toBe(screen.getByTestId('toggle-paste-invite'));
        });
      } finally {
        Object.defineProperty(globalThis, 'BroadcastChannel', {
          configurable: true,
          writable: true,
          value: originalBC,
        });
      }
    });
  });

  // =========================================================================
  // 6. Cold Functional Review #71 & Cold AppSec Audit #72 Regression Guards
  // =========================================================================
  describe('Cold Review #71 & AppSec Audit #72 regression guards', () => {
    it('#71 HIGH-1: configures NodeNext in functions/tsconfig.json and explicit .js relative imports in functions/src/{handlers,pushTrigger,index}.ts', () => {
      const tsconfig = JSON.parse(
        readFileSync(resolve(ROOT_DIR, 'functions/tsconfig.json'), 'utf8'),
      ) as { compilerOptions?: { module?: string; moduleResolution?: string } };
      expect(tsconfig.compilerOptions?.module).toBe('NodeNext');
      expect(tsconfig.compilerOptions?.moduleResolution).toBe('NodeNext');

      const handlersSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/handlers.ts'), 'utf8');
      const pushTriggerSrc = readFileSync(
        resolve(ROOT_DIR, 'functions/src/pushTrigger.ts'),
        'utf8',
      );
      const runtimeSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/runtime.ts'), 'utf8');
      const policyCallableSrc = readFileSync(
        resolve(ROOT_DIR, 'functions/src/policyCallable.ts'),
        'utf8',
      );
      const featureFlagsSrc = readFileSync(
        resolve(ROOT_DIR, 'functions/src/featureFlags.ts'),
        'utf8',
      );
      const accessPolicySrc = readFileSync(
        resolve(ROOT_DIR, 'functions/src/accessPolicy.ts'),
        'utf8',
      );
      const indexSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');

      expect(handlersSrc).toContain("from './crypto.js'");
      expect(pushTriggerSrc).toContain("from './handlers.js'");
      expect(runtimeSrc).toContain("from './handlers.js'");
      expect(policyCallableSrc).toContain("from './accessPolicy.js'");
      expect(policyCallableSrc).toContain("from './runtime.js'");
      expect(indexSrc).toContain("from './handlers.js'");
      expect(indexSrc).toContain("from './pushTrigger.js'");
      expect(indexSrc).toContain("from './policyCallable.js'");
      expect(indexSrc).toContain("from './runtime.js'");
      // Pure single-source policy registry must stay import-free
      expect(Array.from(accessPolicySrc.matchAll(/^\s*import\s+/gm))).toHaveLength(0);

      for (const [name, src] of [
        ['handlers.ts', handlersSrc],
        ['pushTrigger.ts', pushTriggerSrc],
        ['runtime.ts', runtimeSrc],
        ['policyCallable.ts', policyCallableSrc],
        ['featureFlags.ts', featureFlagsSrc],
        ['index.ts', indexSrc],
      ] as const) {
        const relativeImports = Array.from(src.matchAll(/from\s+['"](\.[^'"]+)['"]/g)).map(
          (m) => m[1] ?? '',
        );
        expect(relativeImports.length, `${name} should have relative imports`).toBeGreaterThan(0);
        for (const spec of relativeImports) {
          expect(spec, `${name} specifier "${spec}" must end in .js`).toMatch(/\.js$/);
        }
      }
    });

    it('#71 HIGH-2 & #72 MED-6 & P1-1/P2-1: pins firebase-tools via lockfile, runs npm ci before SHA-pinned auth@v3, includes hidden .firebaserc, rejects //iam.googleapis.com/ prefix, and binds every Cloud Function v2 to functions-runtime@', () => {
      const firebaseYml = readFileSync(
        resolve(ROOT_DIR, '.github/workflows/deploy-firebase.yml'),
        'utf8',
      );
      const cliPkg = JSON.parse(
        readFileSync(resolve(ROOT_DIR, 'tools/firebase-cli/package.json'), 'utf8'),
      ) as { dependencies?: Record<string, string> };
      const functionsPkg = JSON.parse(
        readFileSync(resolve(ROOT_DIR, 'functions/package.json'), 'utf8'),
      ) as { scripts?: Record<string, string> };
      const pagesYml = readFileSync(
        resolve(ROOT_DIR, '.github/workflows/deploy-pages.yml'),
        'utf8',
      );
      const functionsIndex = readFileSync(
        resolve(ROOT_DIR, 'functions/src/index.ts'),
        'utf8',
      );

      expect(cliPkg.dependencies?.['firebase-tools']).toMatch(/^\d+\.\d+\.\d+$/);
      // Round-3 P0-1: Prevent Google Cloud Buildpacks from re-running `tsc` against a lib-only staged bundle
      expect(functionsPkg.scripts?.['gcp-build']).toBe('');
      // Round-3 P1-1: Ensure deploy-pages fails closed if any required Firebase/App Check/VAPID var is missing
      expect(pagesYml).toContain('-z "$VITE_FIREBASE_APP_ID"');
      expect(pagesYml).toContain('-z "$VITE_FIREBASE_API_KEY"');
      expect(pagesYml).toContain('-z "$VITE_FIREBASE_MESSAGING_SENDER_ID"');
      expect(pagesYml).toContain('-z "$VITE_FIREBASE_VAPID_KEY"');
      expect(firebaseYml).toContain('functions/package-lock.json');
      expect(firebaseYml).toContain('tools/firebase-cli/package-lock.json');
      expect(firebaseYml).toContain('include-hidden-files: true');
      expect(firebaseYml).toContain(
        'npm --prefix ./deploy-workspace/functions ci --omit=dev --ignore-scripts',
      );
      expect(firebaseYml).toContain(
        'npm --prefix ./deploy-workspace/firebase-cli ci --ignore-scripts',
      );
      expect(firebaseYml).toMatch(
        /uses:\s*google-github-actions\/auth@[0-9a-f]{40}\b/,
      );
      expect(firebaseYml).toContain('create_credentials_file: true');
      expect(firebaseYml).toContain('cleanup_credentials: true');
      expect(firebaseYml).toContain("FIREBASE_SKIP_INFORMATIONAL_IAM: 'true'");
      expect(firebaseYml).not.toContain("token_format: 'access_token'");
      expect(firebaseYml).toContain(
        './firebase-cli/node_modules/.bin/firebase deploy --project "$TARGET_PROJECT"',
      );
      expect(firebaseYml).not.toContain('npm install --global');
      expect(firebaseYml).not.toContain('CLEAN_PROVIDER=');
      expect(firebaseYml).not.toMatch(/\bnpx\b/);
      expect(firebaseYml).not.toMatch(/firebase deploy[^\n]*--debug/);

      const installIdx = firebaseYml.indexOf(
        'npm --prefix ./deploy-workspace/firebase-cli ci --ignore-scripts',
      );
      const prodDepsIdx = firebaseYml.indexOf(
        'npm --prefix ./deploy-workspace/functions ci --omit=dev --ignore-scripts',
      );
      const mintCredsIdx = firebaseYml.indexOf('google-github-actions/auth@');
      expect(prodDepsIdx).toBeGreaterThan(-1);
      expect(installIdx).toBeGreaterThan(-1);
      expect(mintCredsIdx).toBeGreaterThan(prodDepsIdx);
      expect(mintCredsIdx).toBeGreaterThan(installIdx);

      // P1-1 & P3-2: Verify dedicated minimal runtime SA is bound across EVERY exported Cloud Function v2
      const functionsRuntime = readFileSync(
        resolve(ROOT_DIR, 'functions/src/runtime.ts'),
        'utf8',
      );
      const policyCallable = readFileSync(
        resolve(ROOT_DIR, 'functions/src/policyCallable.ts'),
        'utf8',
      );
      expect(functionsRuntime).toContain(
        "export const FUNCTIONS_RUNTIME_SERVICE_ACCOUNT = 'functions-runtime@';",
      );
      expect(functionsRuntime).toMatch(
        /export const FUNCTION_RUNTIME_OPTIONS[\s\S]*?serviceAccount:\s*FUNCTIONS_RUNTIME_SERVICE_ACCOUNT/,
      );
      expect(functionsRuntime).toMatch(
        /export const MUTATION_RUNTIME_OPTIONS(?:\s*:\s*CallableOptions)?\s*=\s*\{\s*\.\.\.FUNCTION_RUNTIME_OPTIONS,/,
      );
      expect(policyCallable).toContain(
        "mode === 'limited_use' ? MUTATION_RUNTIME_OPTIONS : FUNCTION_RUNTIME_OPTIONS",
      );
      const policyCallableExports = Array.from(
        functionsIndex.matchAll(
          /^export const ([A-Za-z0-9_]+) = (definePolicyCallable|definePolicyActionRouter)\b/gm,
        ),
      );
      expect(policyCallableExports.length).toBe(9);
      expect(functionsIndex).not.toMatch(/\bonCall\b/);
      expect(functionsIndex).toMatch(
        /export const onExpenseWritten = onDocumentWritten\(\s*\{[\s\S]*?serviceAccount:\s*FUNCTIONS_RUNTIME_SERVICE_ACCOUNT/,
      );
      expect(functionsIndex).toMatch(
        /export const onBillingBudgetAlert = onMessagePublished\(\s*\{[\s\S]*?serviceAccount:\s*FUNCTIONS_RUNTIME_SERVICE_ACCOUNT/,
      );
    });

    it('#72 HIGH-1: wipeAllLocalData() closes active SW notifications and unsubscribes pushManager.getSubscription()', async () => {
      const closeNotif1 = vi.fn();
      const closeNotif2 = vi.fn();
      const unsubscribe = vi.fn().mockResolvedValue(true);
      const getSubscription = vi.fn().mockResolvedValue({ unsubscribe });
      const getNotifications = vi.fn().mockResolvedValue([
        { close: closeNotif1 },
        { close: closeNotif2 },
      ]);
      const getRegistrations = vi.fn().mockResolvedValue([
        {
          getNotifications,
          pushManager: { getSubscription },
        },
      ]);

      const originalSwDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { getRegistrations },
      });

      try {
        await wipeAllLocalData();
        expect(getRegistrations).toHaveBeenCalledTimes(1);
        expect(getNotifications).toHaveBeenCalledTimes(1);
        expect(closeNotif1).toHaveBeenCalledTimes(1);
        expect(closeNotif2).toHaveBeenCalledTimes(1);
        expect(getSubscription).toHaveBeenCalledTimes(1);
        expect(unsubscribe).toHaveBeenCalledTimes(1);
      } finally {
        if (originalSwDescriptor) {
          Object.defineProperty(navigator, 'serviceWorker', originalSwDescriptor);
        } else {
          delete (navigator as unknown as Record<string, unknown>)['serviceWorker'];
        }
      }
    });

    it('#71 MED-3 & #72 MED-2: persists syncUserLocale("en"), uses runTransaction in firebaseRepository.ts, and uses FieldPath + FieldValue.delete() in functions/src/index.ts', async () => {
      const repo = createLocalRepository({ uidOverride: 'uid_locale_sync' });
      await repo.syncUserLocale?.('en');

      const db = await openDB(LOCAL_STORE_DB_NAME);
      try {
        const storedProfile = (await db.get('userProfiles', 'uid_locale_sync')) as
          | { locale?: string }
          | undefined;
        expect(storedProfile?.locale).toBe('en');
      } finally {
        db.close();
      }

      const firebaseRepoSrc = readFileSync(
        resolve(ROOT_DIR, 'src/sync/firebaseRepository.ts'),
        'utf8',
      );
      expect(firebaseRepoSrc).toContain('runTransaction(rt.db');
      expect(firebaseRepoSrc).toContain('async syncUserLocale');

      const functionsIndexSrc = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
      expect(functionsIndexSrc).toContain("new FieldPath('fcmTokens'");
      expect(functionsIndexSrc).toContain('FieldValue.delete()');
    });

    it('#72 MED-3, MED-4, LOW-7: enforces server-time debounce, NaN debounce, actor anti-framing, and NBSP IBAN + ?k= scrubbing', async () => {
      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'en',
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      // 1. Server updateTime (5s apart) defeats forged +60s client updatedAtIso
      const beforeExp = makeExpense({
        updatedAtIso: '2026-11-29T10:00:00.000Z',
        updatedByUid: 'uid_michal',
        baseAmountMinor: 10000,
      });
      const forgedAfterExp = makeExpense({
        updatedAtIso: '2026-11-29T10:01:00.000Z', // forged +60s client clock
        updatedByUid: 'uid_michal',
        description: 'Skipass (typo fix)',
        baseAmountMinor: 10000,
        revision: 2,
      });
      const serverDebounced = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_srv_debounce',
        before: beforeExp,
        after: forgedAfterExp,
        beforeUpdatedAtServerMs: 1_700_000_000_000,
        afterUpdatedAtServerMs: 1_700_000_005_000, // 5s < 15s
      });
      expect(serverDebounced.status).toBe('skipped');
      expect(serverDebounced.skippedReason).toBe('debounced');

      // 2. Malformed NaN client updatedAtIso fails closed (debounced)
      const nanDebounced = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_nan_debounce',
        before: beforeExp,
        after: { ...forgedAfterExp, updatedAtIso: 'not-a-timestamp' },
      });
      expect(nanDebounced.status).toBe('skipped');
      expect(nanDebounced.skippedReason).toBe('debounced');

      // 3. resolveActorNickname ignores updatedByMemberId claimed by another user
      const unclaimedActorAdapter = new InMemoryPushAdapter();
      unclaimedActorAdapter.seedTrip(
        makeTrip({ allowedUids: ['uid_intruder_member', 'uid_jana'] }),
      );
      unclaimedActorAdapter.seedMembers('trip_jasna', makeMembers());
      unclaimedActorAdapter.seedUserProfile('uid_jana', {
        locale: 'en',
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      const framedRes = await handleExpenseWrittenPush(unclaimedActorAdapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_framed_actor',
        before: null,
        after: makeExpense({
          createdByUid: 'uid_intruder_member',
          updatedByUid: 'uid_intruder_member',
          createdByMemberId: 'm_michal', // claimed by uid_michal, NOT uid_intruder_member
          updatedByMemberId: 'm_michal',
          splitsBaseMinorUnits: { m_michal: 12000, m_jana: 12000 },
        }),
      });
      expect(framedRes.status).toBe('sent');
      expect(framedRes.dispatches[0]?.body).toContain("Member added 'Skipass'");
      expect(framedRes.dispatches[0]?.body).not.toContain('Michal added');

      // 4. scrubPushText redacts NBSP-separated IBAN and ?k= invite token
      const nbspIban = ALLOWLISTED_SYNTHETIC_IBAN.match(/.{1,4}/g)!.join('\u00A0');
      const scrubbedNbsp = scrubPushText(`Pay ${nbspIban} via ?k=secret_token_12345`);
      expect(scrubbedNbsp).not.toContain('SK89');
      expect(scrubbedNbsp).not.toContain('5678');
      expect(scrubbedNbsp).not.toContain('secret_token_12345');
      expect(scrubbedNbsp).toContain('[REDACTED]');
    });

    it('#71 MED-4 & #72 MED-5: handleServiceWorkerNotificationClick ignores out-of-scope sibling tab and calls openWindow under /rozdelmudro/', async () => {
      const siblingFocus = vi.fn().mockResolvedValue(undefined as unknown as SwWindowClient);
      const siblingPostMessage = vi.fn();
      const openWindow = vi.fn().mockResolvedValue(null);
      const siblingClient: SwWindowClient = {
        url: 'https://astaruch.github.io/other-app/',
        focus: siblingFocus,
        postMessage: siblingPostMessage,
      };

      const swTarget: Pick<ServiceWorkerSelf, 'registration' | 'clients' | 'location'> = {
        registration: {
          scope: 'https://astaruch.github.io/rozdelmudro/',
          showNotification: vi.fn().mockResolvedValue(undefined),
        },
        location: {
          origin: 'https://astaruch.github.io',
          href: 'https://astaruch.github.io/rozdelmudro/sw.js',
        },
        clients: {
          matchAll: vi.fn().mockResolvedValue([siblingClient]),
          openWindow,
          claim: vi.fn().mockResolvedValue(undefined),
        },
      };

      const close = vi.fn();
      await handleServiceWorkerNotificationClick(swTarget, {
        notification: { data: { deepLink: '#/t/trip_1/e/exp_2' }, close },
        waitUntil: vi.fn(),
      });

      expect(close).toHaveBeenCalledTimes(1);
      expect(siblingFocus).not.toHaveBeenCalled();
      expect(siblingPostMessage).not.toHaveBeenCalled();
      expect(openWindow).toHaveBeenCalledTimes(1);
      expect(openWindow).toHaveBeenCalledWith(
        'https://astaruch.github.io/rozdelmudro/#/t/trip_1/e/exp_2',
      );
    });

    it('#73 F-008b & F-014c: bypasses rapid-edit debounce on Solo->Shared flip and honors hideLockScreenAmounts on trip approval push', async () => {
      const adapter = new InMemoryPushAdapter();
      adapter.seedTrip(makeTrip());
      adapter.seedMembers('trip_jasna', makeMembers());
      adapter.seedUserProfile('uid_jana', {
        locale: 'en',
        notificationPrefs: {
          addedInvolvingMe: true,
          editedInvolvingMe: true,
          settledWithMe: true,
          allTripActivity: false,
          hideLockScreenAmounts: true,
          mutedTripIds: [],
        },
        fcmTokens: { dev_j1: { token: 'tok_jana_1', platform: 'android' } },
      });

      // Solo -> Shared within 4 seconds by same actor MUST NOT be debounced away
      const beforeSolo = makeExpense({
        updatedAtIso: '2026-11-29T10:00:00.000Z',
        updatedByUid: 'uid_michal',
        payerMemberId: 'm_michal',
        baseAmountMinor: 12000,
        splitsBaseMinorUnits: { m_michal: 12000 },
        revision: 1,
      });
      const afterShared = makeExpense({
        updatedAtIso: '2026-11-29T10:00:04.000Z',
        updatedByUid: 'uid_michal',
        payerMemberId: 'm_michal',
        baseAmountMinor: 12000,
        splitsBaseMinorUnits: { m_michal: 6000, m_jana: 6000 },
        revision: 2,
      });

      const soloToSharedRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_solo_to_shared',
        before: beforeSolo,
        after: afterShared,
        beforeUpdatedAtServerMs: 1_700_000_000_000,
        afterUpdatedAtServerMs: 1_700_000_004_000,
      });
      expect(soloToSharedRes.status).toBe('sent');
      expect(soloToSharedRes.dispatches).toHaveLength(1);
      expect(soloToSharedRes.dispatches[0]?.uid).toBe('uid_jana');

      // Rapid (<15s) shared amount/share inflation (€0.02 -> €10,000) MUST NOT be debounced away
      const baitAndSwitchRes = await handleExpenseWrittenPush(adapter, {
        tripId: 'trip_jasna',
        expenseId: 'exp_bait_switch',
        before: makeExpense({
          updatedAtIso: '2026-11-29T10:00:00.000Z',
          updatedByUid: 'uid_michal',
          payerMemberId: 'm_michal',
          baseAmountMinor: 2,
          splitsBaseMinorUnits: { m_michal: 1, m_jana: 1 },
          revision: 1,
        }),
        after: makeExpense({
          updatedAtIso: '2026-11-29T10:00:01.000Z',
          updatedByUid: 'uid_michal',
          payerMemberId: 'm_michal',
          baseAmountMinor: 1_000_000,
          splitsBaseMinorUnits: { m_michal: 1, m_jana: 999_999 },
          revision: 2,
        }),
        beforeUpdatedAtServerMs: 1_700_000_000_000,
        afterUpdatedAtServerMs: 1_700_000_001_000,
      });
      expect(baitAndSwitchRes.status).toBe('sent');
      expect(baitAndSwitchRes.dispatches).toHaveLength(1);
      expect(baitAndSwitchRes.dispatches[0]?.uid).toBe('uid_jana');

      // Trip approval push honors hideLockScreenAmounts: true (generic copy without trip name)
      const hiddenCopy = buildTripApprovalPushCopy({
        locale: 'en',
        kind: 'request_approved',
        tripName: 'Secret Alps Trip',
        hideLockScreenAmounts: true,
      });
      expect(hiddenCopy.body).not.toContain('Secret Alps Trip');

      const approvalRes = await dispatchTripApprovalPush(adapter, {
        kind: 'request_approved',
        recipientUids: ['uid_jana'],
        tripName: 'Secret Alps Trip',
        approvedTripId: 'trip_jasna',
        requestId: 'treq_secret_1',
      });
      expect(approvalRes.notificationsSent).toBe(1);
      expect(adapter.sentMessages.at(-1)?.notification?.body).not.toContain('Secret Alps Trip');
    });
  });
});
