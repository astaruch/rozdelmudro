/**
 * src/domain/demoTrip.ts
 *
 * Pure in-memory, deterministic, read-only Demo Trip (`demo-skitrip-tatry`):
 * - Zero Firestore / IndexedDB / localStorage writes (safe even when connected to production cloud).
 * - 10 generic members (`Adam` .. `Jakub`, A–J), with `Adam` as the viewer perspective (`Vy` / `You`).
 * - 3 subgroups (`Auto 1`, `Auto 2`, `Lyžiari` / `Skiers`), synthetic allowlisted QR profiles,
 *   and 18 multi-day expenses across EUR, CHF, and CZK showcasing equal, exact, shares, percentage,
 *   Solo ("Len ja"), and recorded settlement rows.
 */
import { apportionSplitsMinorUnits, formatMinorUnits } from './math';
import type {
  ActivityLogEntry,
  Expense,
  Locale,
  PaymentProfile,
  SplitMode,
  SupportedCurrency,
  TripMember,
  TripSubgroup,
  TripSummary,
} from './types';
import type { JoinedTripOverview, TripWorkspace } from '../sync/types';

export const DEMO_TRIP_ID = 'demo-skitrip-tatry';

export function isDemoTripId(tripId: string | null | undefined): boolean {
  return tripId === DEMO_TRIP_ID;
}

const DEMO_MEMBER_SPECS = [
  { id: 'mem_demo_a', nickname: 'Adam', isViewer: true, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_b', nickname: 'Barbora', isViewer: false, isAdmin: false, isJoined: true, isLocked: true },
  { id: 'mem_demo_c', nickname: 'Cyril', isViewer: false, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_d', nickname: 'Diana', isViewer: false, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_e', nickname: 'Ema', isViewer: false, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_f', nickname: 'Filip', isViewer: false, isAdmin: true, isJoined: true, isLocked: false },
  { id: 'mem_demo_g', nickname: 'Gréta', isViewer: false, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_h', nickname: 'Hana', isViewer: false, isAdmin: false, isJoined: true, isLocked: false },
  { id: 'mem_demo_i', nickname: 'Ivan', isViewer: false, isAdmin: false, isJoined: false, isLocked: false },
  { id: 'mem_demo_j', nickname: 'Jakub', isViewer: false, isAdmin: false, isJoined: false, isLocked: false },
] as const;

interface LocalizedText {
  sk: string;
  cs: string;
  en: string;
}

interface DemoExpenseBlueprint {
  idSuffix: string;
  date: string;
  title: LocalizedText;
  payerIdx: number;
  baseAmountMinor: number;
  originalCurrency?: SupportedCurrency;
  originalAmountMinor?: number;
  fxRateToBase?: number;
  participantIndices: readonly number[];
  splitMode?: SplitMode;
  rawInputsByIdx?: Record<number, number>;
  isSettlementToIdx?: number;
}

const ALL_TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const AUTO_1 = [0, 1, 2, 3, 4] as const;
const AUTO_2 = [5, 6, 7, 8, 9] as const;
const SKIERS = [0, 1, 3, 5, 7, 9] as const;

const DEMO_EXPENSE_BLUEPRINTS: readonly DemoExpenseBlueprint[] = [
  // Day 1 — 2026-11-25
  {
    idSuffix: '01',
    date: '2026-11-25',
    title: {
      sk: 'Chata Chopok — záloha za ubytovanie (10 osôb)',
      cs: 'Chata Chopok — záloha za ubytování (10 osob)',
      en: 'Chalet Chopok — lodging deposit (10 guests)',
    },
    payerIdx: 1, // Barbora
    baseAmountMinor: 120000, // 1 200,00 €
    participantIndices: ALL_TEN,
  },
  {
    idSuffix: '02',
    date: '2026-11-25',
    title: {
      sk: 'Diaľničná známka (Auto 1)',
      cs: 'Dálniční známka (Auto 1)',
      en: 'Highway vignette (Car 1)',
    },
    payerIdx: 0, // Adam (viewer -> positive row!)
    baseAmountMinor: 1200, // 12,00 €
    participantIndices: AUTO_1,
  },
  {
    idSuffix: '03',
    date: '2026-11-25',
    title: {
      sk: 'Benzín tam (Auto 2)',
      cs: 'Benzín tam (Auto 2)',
      en: 'Fuel outbound (Car 2)',
    },
    payerIdx: 5, // Filip (Auto 2 only -> "nezahrnutí" for Adam!)
    baseAmountMinor: 6450, // 64,50 €
    participantIndices: AUTO_2,
  },
  {
    idSuffix: '04',
    date: '2026-11-25',
    title: {
      sk: 'Veľký nákup potravín na chatu',
      cs: 'Velký nákup potravin na chatu',
      en: 'Chalet groceries & breakfast supplies',
    },
    payerIdx: 3, // Diana
    baseAmountMinor: 18640, // 186,40 €
    participantIndices: ALL_TEN,
  },
  // Day 2 — 2026-11-26
  {
    idSuffix: '05',
    date: '2026-11-26',
    title: {
      sk: 'Celodenné skipasy Jasná (6× Lyžiari)',
      cs: 'Celodenní skipasy Jasná (6× Lyžaři)',
      en: 'Full-day ski passes Jasná (6× Skiers)',
    },
    payerIdx: 5, // Filip
    baseAmountMinor: 35400, // 354,00 €
    participantIndices: SKIERS,
  },
  {
    idSuffix: '06',
    date: '2026-11-26',
    title: {
      sk: 'Ranné espresso a croissant',
      cs: 'Ranní espresso a croissant',
      en: 'Morning espresso & croissant',
    },
    payerIdx: 0, // Adam Solo ("Len ja")
    baseAmountMinor: 580, // 5,80 €
    participantIndices: [0],
  },
  {
    idSuffix: '07',
    date: '2026-11-26',
    title: {
      sk: 'Obed na svahu — Kamenná chata',
      cs: 'Oběd na svahu — Kamenná chata',
      en: 'Mountain hut lunch — Kamenná chata',
    },
    payerIdx: 2, // Cyril
    baseAmountMinor: 14850, // 148,50 €
    participantIndices: ALL_TEN,
  },
  {
    idSuffix: '08',
    date: '2026-11-26',
    title: {
      sk: 'Požičovňa lyží a prilby (presné sumy)',
      cs: 'Půjčovna lyží a helmy (přesné částky)',
      en: 'Ski & helmet rental (exact amounts)',
    },
    payerIdx: 7, // Hana
    baseAmountMinor: 7400, // 74,00 €
    participantIndices: [7, 8, 9],
    splitMode: 'exact',
    rawInputsByIdx: { 7: 2200, 8: 2600, 9: 2600 },
  },
  // Day 3 — 2026-11-27
  {
    idSuffix: '09',
    date: '2026-11-27',
    title: {
      sk: 'Spoločná večera — Koliba Bystrá',
      cs: 'Společná večeře — Koliba Bystrá',
      en: 'Group dinner — Koliba Bystrá',
    },
    payerIdx: 0, // Adam (viewer -> positive +198,00 € row!)
    baseAmountMinor: 22000, // 220,00 €
    participantIndices: ALL_TEN,
  },
  {
    idSuffix: '10',
    date: '2026-11-27',
    title: {
      sk: 'Švajčiarska diaľničná známka (CHF)',
      cs: 'Švýcarská dálniční známka (CHF)',
      en: 'Swiss motorway vignette (CHF)',
    },
    payerIdx: 1, // Barbora (foreign FX CHF -> EUR)
    baseAmountMinor: 4280, // 42,80 €
    originalCurrency: 'CHF',
    originalAmountMinor: 4000, // 40,00 CHF
    fxRateToBase: 1.07,
    participantIndices: AUTO_1,
  },
  {
    idSuffix: '11',
    date: '2026-11-27',
    title: {
      sk: 'Večerný wellness & sauna',
      cs: 'Večerní wellness a sauna',
      en: 'Evening wellness & sauna',
    },
    payerIdx: 4, // Ema
    baseAmountMinor: 11200, // 112,00 €
    participantIndices: [0, 1, 2, 4, 6, 7, 8],
  },
  // Day 4 — 2026-11-28
  {
    idSuffix: '12',
    date: '2026-11-28',
    title: {
      sk: 'Obed po ceste v Brne (CZK)',
      cs: 'Oběd po cestě v Brně (CZK)',
      en: 'Roadtrip lunch stop in Brno (CZK)',
    },
    payerIdx: 5, // Filip (foreign FX CZK -> EUR)
    baseAmountMinor: 7400, // 74,00 €
    originalCurrency: 'CZK',
    originalAmountMinor: 185000, // 1 850,00 Kč
    fxRateToBase: 0.04,
    participantIndices: AUTO_2,
  },
  {
    idSuffix: '13',
    date: '2026-11-28',
    title: {
      sk: 'Čerstvé pečivo, káva a ovocie',
      cs: 'Čerstvé pečivo, káva a ovoce',
      en: 'Fresh bakery, coffee & fruit',
    },
    payerIdx: 6, // Gréta
    baseAmountMinor: 4320, // 43,20 €
    participantIndices: ALL_TEN,
  },
  {
    idSuffix: '14',
    date: '2026-11-28',
    title: {
      sk: 'Après-ski drinky (podiely)',
      cs: 'Après-ski drinky (podíly)',
      en: 'Après-ski drinks (shares)',
    },
    payerIdx: 3, // Diana
    baseAmountMinor: 9600, // 96,00 €
    participantIndices: [0, 1, 2, 3, 5, 7],
    splitMode: 'shares',
    rawInputsByIdx: { 0: 1, 1: 1, 2: 2, 3: 1, 5: 2, 7: 1 },
  },
  // Day 5 — 2026-11-29
  {
    idSuffix: '15',
    date: '2026-11-29',
    title: {
      sk: 'Doplatok ubytovania + pobytová daň',
      cs: 'Doplatek ubytování + rekreační poplatek',
      en: 'Chalet final balance + tourist tax',
    },
    payerIdx: 5, // Filip
    baseAmountMinor: 68000, // 680,00 €
    participantIndices: ALL_TEN,
  },
  {
    idSuffix: '16',
    date: '2026-11-29',
    title: {
      sk: 'Drevené brikety do krbu a gril (percentá)',
      cs: 'Dřevěné brikety do krbu a gril (procenta)',
      en: 'Fireplace briquettes & BBQ (percentage)',
    },
    payerIdx: 8, // Ivan
    baseAmountMinor: 3500, // 35,00 €
    participantIndices: [0, 1, 5, 8],
    splitMode: 'percentage',
    rawInputsByIdx: { 0: 25, 1: 25, 5: 25, 8: 25 },
  },
  // Day 6 — 2026-11-30
  {
    idSuffix: '17',
    date: '2026-11-30',
    title: {
      sk: 'Tankovanie na cestu domov (Auto 1)',
      cs: 'Tankování na cestu domů (Auto 1)',
      en: 'Fuel return trip (Car 1)',
    },
    payerIdx: 1, // Barbora
    baseAmountMinor: 6150, // 61,50 €
    participantIndices: AUTO_1,
  },
  {
    idSuffix: '18',
    date: '2026-11-30',
    title: {
      sk: 'Čiastočná úhrada prevodom',
      cs: 'Částečná úhrada převodem',
      en: 'Partial bank transfer settlement',
    },
    payerIdx: 9, // Jakub -> Barbora
    baseAmountMinor: 12000, // 120,00 €
    participantIndices: [1],
    isSettlementToIdx: 1,
  },
];

export function getDemoTripName(locale: Locale): string {
  if (locale === 'en') return 'Tatras Ski Trip (Demo)';
  if (locale === 'cs') return 'Skitrip Tatry (Ukázka)';
  return 'Skitrip Tatry (Ukážka)';
}

export function buildDemoTripWorkspace(locale: Locale = 'sk', currentUid = ''): TripWorkspace {
  const viewerUid = currentUid.trim() || 'uid_demo_viewer';
  const adminUid = 'uid_demo_f';
  const baseCreatedIso = '2026-11-25T08:00:00.000Z';

  const members: TripMember[] = DEMO_MEMBER_SPECS.map((spec, idx) => {
    const memberUid = spec.isViewer ? viewerUid : `uid_demo_${spec.id.slice(-1)}`;
    const isAccountMember = spec.isJoined && (spec.isAdmin || spec.id === 'mem_demo_d');
    const protectionMode = spec.isLocked
      ? 'pin'
      : isAccountMember
        ? 'account'
        : 'open';
    return {
      id: spec.id,
      nickname: spec.nickname,
      claimedByUids: spec.isJoined ? [memberUid] : [],
      protectionMode,
      accountOwnerUid: isAccountMember ? memberUid : null,
      isLocked: spec.isLocked,
      isArchived: false,
      createdAtIso: `2026-11-25T08:0${idx}:00.000Z`,
    };
  });

  const allowedUids = members.flatMap((m) => m.claimedByUids);

  const trip: TripSummary = {
    id: DEMO_TRIP_ID,
    name: getDemoTripName(locale),
    baseCurrency: 'EUR',
    adminUids: [adminUid],
    allowedUids,
    isSettled: false,
    createdAtIso: baseCreatedIso,
    updatedAtIso: '2026-11-30T18:30:00.000Z',
  };

  const subgroups: TripSubgroup[] = [
    {
      id: 'sg_demo_auto1',
      name: locale === 'en' ? 'Car 1' : 'Auto 1',
      memberIds: AUTO_1.map((idx) => members[idx]!.id),
      updatedAtIso: baseCreatedIso,
    },
    {
      id: 'sg_demo_auto2',
      name: locale === 'en' ? 'Car 2' : 'Auto 2',
      memberIds: AUTO_2.map((idx) => members[idx]!.id),
      updatedAtIso: baseCreatedIso,
    },
    {
      id: 'sg_demo_skiers',
      name: locale === 'en' ? 'Skiers' : locale === 'cs' ? 'Lyžaři' : 'Lyžiari',
      memberIds: SKIERS.map((idx) => members[idx]!.id),
      updatedAtIso: baseCreatedIso,
    },
  ];

  // Synthetic allowlisted payment profiles (verified by scripts/check-no-pii.mjs)
  const paymentProfiles: Record<string, PaymentProfile> = {
    mem_demo_b: {
      memberId: 'mem_demo_b',
      iban: 'SK8911000000002612345678',
      holderName: 'Barbora Demo',
      revtag: 'barbora_demo',
      twintPhone: '+41791234567',
      updatedAtIso: baseCreatedIso,
      configuredByOwner: true,
    },
    mem_demo_d: {
      memberId: 'mem_demo_d',
      iban: 'AT611904300234573201',
      holderName: 'Diana Demo',
      updatedAtIso: baseCreatedIso,
      configuredByOwner: true,
    },
    mem_demo_f: {
      memberId: 'mem_demo_f',
      iban: 'CZ6508000000192000145399',
      holderName: 'Filip Demo',
      revtag: 'filip_demo',
      updatedAtIso: baseCreatedIso,
      configuredByOwner: true,
    },
  };

  const expenses: Expense[] = [];
  const activity: ActivityLogEntry[] = [];

  for (let i = 0; i < DEMO_EXPENSE_BLUEPRINTS.length; i += 1) {
    const bp = DEMO_EXPENSE_BLUEPRINTS[i]!;
    const expenseId = `exp_demo_${bp.idSuffix}`;
    const payer = members[bp.payerIdx]!;
    const actorUid = payer.claimedByUids[0] ?? adminUid;
    const createdIso = `${bp.date}T${String(9 + (i % 10)).padStart(2, '0')}:20:00.000Z`;
    const description = bp.title[locale];

    let splitMode: SplitMode = bp.splitMode ?? 'equal';
    let splitInputs: Record<string, number> = {};
    let splitsBaseMinorUnits: Record<string, number>;

    if (bp.isSettlementToIdx !== undefined) {
      const recipient = members[bp.isSettlementToIdx]!;
      splitMode = 'exact';
      splitInputs = { [recipient.id]: bp.baseAmountMinor };
      splitsBaseMinorUnits = { [recipient.id]: bp.baseAmountMinor };
    } else if (bp.rawInputsByIdx && splitMode !== 'equal') {
      const pIds = bp.participantIndices.map((idx) => members[idx]!.id);
      for (const [idxStr, val] of Object.entries(bp.rawInputsByIdx)) {
        const m = members[Number(idxStr)]!;
        splitInputs[m.id] = val;
      }
      splitsBaseMinorUnits = apportionSplitsMinorUnits({
        expenseId,
        baseAmountMinor: bp.baseAmountMinor,
        originalAmountMinor: bp.originalAmountMinor ?? bp.baseAmountMinor,
        splitMode,
        participantIds: pIds,
        splitInputs,
      });
    } else {
      const pIds = bp.participantIndices.map((idx) => members[idx]!.id);
      for (const id of pIds) {
        splitInputs[id] = 1;
      }
      splitsBaseMinorUnits = apportionSplitsMinorUnits({
        expenseId,
        baseAmountMinor: bp.baseAmountMinor,
        originalAmountMinor: bp.originalAmountMinor ?? bp.baseAmountMinor,
        splitMode: 'equal',
        participantIds: pIds,
        splitInputs,
      });
    }

    const expense: Expense = {
      id: expenseId,
      tripId: DEMO_TRIP_ID,
      type: bp.isSettlementToIdx !== undefined ? 'settlement' : 'expense',
      description,
      payerMemberId: payer.id,
      originalAmountMinor: bp.originalAmountMinor ?? bp.baseAmountMinor,
      originalCurrency: bp.originalCurrency ?? 'EUR',
      fxRateToBase: bp.fxRateToBase ?? 1,
      fxRateSource:
        bp.originalCurrency && bp.originalCurrency !== 'EUR' ? 'auto-ecb' : 'same-currency',
      baseAmountMinor: bp.baseAmountMinor,
      splitMode,
      splitInputs,
      splitsBaseMinorUnits,
      expenseDate: bp.date,
      revision: 1,
      createdAtIso: createdIso,
      updatedAtIso: createdIso,
      createdByMemberId: payer.id,
      createdByUid: actorUid,
      updatedByMemberId: payer.id,
      updatedByUid: actorUid,
      isDeleted: false,
    };

    expenses.push(expense);

    const summaryText =
      bp.isSettlementToIdx !== undefined
        ? `${payer.nickname} → ${members[bp.isSettlementToIdx]!.nickname} (${formatMinorUnits(
            bp.baseAmountMinor,
            'EUR',
            locale,
          )})`
        : description;

    activity.push({
      id: `act_demo_${bp.idSuffix}`,
      tripId: DEMO_TRIP_ID,
      action: bp.isSettlementToIdx !== undefined ? 'settlement_recorded' : 'expense_created',
      actorMemberId: payer.id,
      actorUid,
      targetExpenseId: expenseId,
      beforeSnapshot: null,
      afterSnapshot: expense,
      afterRevision: 1,
      summaryText,
      createdAtIso: createdIso,
    });
  }

  return {
    trip,
    members,
    allMembers: members,
    subgroups,
    paymentProfiles,
    expenses,
    activity,
    myMemberId: 'mem_demo_a',
    isAdmin: false,
  };
}

export function buildDemoTripOverview(locale: Locale = 'sk', currentUid = ''): JoinedTripOverview {
  const ws = buildDemoTripWorkspace(locale, currentUid);
  return {
    trip: ws.trip,
    members: ws.members,
    allMembers: ws.allMembers,
    expenses: ws.expenses,
    myMemberId: ws.myMemberId,
    isAdmin: ws.isAdmin,
  };
}
