import { useMemo, useRef, useState } from 'react';
import { exportTripToCsv, exportTripToSheetsTsv } from '../domain/export';
import { formatMinorUnits, isForbiddenObjectKey, isSoloExpense } from '../domain/math';
import type { Expense, Locale, TripMember, TripSubgroup } from '../domain/types';
import { useKeyedAsyncAction } from '../hooks/useAsyncAction';
import { useI18n } from '../i18n/I18nContext';
import { isFinanceSplitBrand, resolveBrandName } from '../i18n/brandName';
import { formatLocalizedError } from '../i18n/errorMessages';
import type { Dictionary } from '../i18n/translations';
import { getUxLayerStrings, type UxLayerDictionary } from '../i18n/uxLayerStrings';
import { buildExpensePermalink } from '../sync/hashRouter';
import {
  canUserManageSettlement,
  filterValidLedgerExpenses,
  isExpensePinLockedForUser,
  useSync,
} from '../sync/SyncContext';
import { ActivityLogPanel } from './ActivityLogPanel';
import {
  AlertTriangleIcon,
  Badge,
  Button,
  Callout,
  Card,
  CheckIcon,
  ChevronDownIcon,
  CopyButton,
  copyTextWithFallback,
  type CopyActionResult,
} from './ui';

export interface ExpensesViewProps {
  onAddExpense: () => void;
  onEditExpense: (expense: Expense) => void;
  onDuplicateExpense?: (expense: Expense) => void;
  onOpenGroupInvite?: () => void;
}

export type ExpenseSortKey = 'date' | 'date-asc' | 'amount' | 'description';

export interface FormattedExpensePeople {
  kind: 'settlement' | 'solo' | 'shared';
  payerName: string;
  paidByText: string;
  includedText: string;
  myShareMinor: number | null;
}

export function formatExpensePeopleInfo(
  exp: Expense,
  members: readonly TripMember[],
  subgroups: readonly TripSubgroup[],
  myMemberId: string | null,
  t: Dictionary,
): FormattedExpensePeople {
  const memberOrder = new Map<string, number>();
  const nicknameMap = new Map<string, string>();
  members.forEach((m, idx) => {
    memberOrder.set(m.id, idx);
    nicknameMap.set(m.id, m.nickname);
  });

  const resolveName = (id: string): string => nicknameMap.get(id) ?? id;
  const payerName = resolveName(exp.payerMemberId);

  if (exp.type === 'settlement') {
    const splitKeys = Object.keys(exp.splitsBaseMinorUnits).filter(
      (id) => !isForbiddenObjectKey(id),
    );
    const recipientId =
      splitKeys.find((id) => (exp.splitsBaseMinorUnits[id] ?? 0) > 0) ?? splitKeys[0] ?? '';
    const recipientName = resolveName(recipientId);
    const settlementLine = `${t.expensesSettlementPrefix}: ${payerName} → ${recipientName}`;
    return {
      kind: 'settlement',
      payerName,
      paidByText: settlementLine,
      includedText: settlementLine,
      myShareMinor: null,
    };
  }

  if (isSoloExpense(exp)) {
    const soloLine = `${t.expensesSoloLabel} (${payerName})`;
    const myShareMinor =
      myMemberId && exp.payerMemberId === myMemberId ? exp.baseAmountMinor : null;
    return {
      kind: 'solo',
      payerName,
      paidByText: `${t.expensesPaidByPrefix}: ${payerName}`,
      includedText: soloLine,
      myShareMinor,
    };
  }

  const splitKeys = Object.keys(exp.splitsBaseMinorUnits).filter((id) => !isForbiddenObjectKey(id));
  let rawIncludedIds: string[];
  if (exp.splitMode === 'equal') {
    rawIncludedIds = splitKeys;
  } else {
    const positiveIds = splitKeys.filter((id) => (exp.splitsBaseMinorUnits[id] ?? 0) > 0);
    rawIncludedIds = positiveIds.length > 0 ? positiveIds : splitKeys;
  }

  const orderedIncludedIds = rawIncludedIds.slice().sort((a, b) => {
    const idxA = memberOrder.get(a);
    const idxB = memberOrder.get(b);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return a.localeCompare(b);
  });

  const includedSet = new Set<string>(orderedIncludedIds);
  const includedNames = orderedIncludedIds.map(resolveName);
  const activeMemberIds = members.filter((m) => !m.isArchived).map((m) => m.id);

  const isEveryone =
    activeMemberIds.length > 0 &&
    includedSet.size === activeMemberIds.length &&
    activeMemberIds.every((id) => includedSet.has(id));

  const matchedSubgroup = !isEveryone
    ? subgroups.find((sg) => {
        const uniqueSgIds = Array.from(new Set(sg.memberIds));
        return (
          uniqueSgIds.length === includedSet.size &&
          uniqueSgIds.every((id) => includedSet.has(id))
        );
      })
    : undefined;

  let includedText: string;
  if (isEveryone) {
    includedText = `${t.expensesIncludedPrefix}: ${t.expensesIncludedEveryone} (${orderedIncludedIds.length}): ${includedNames.join(', ')}`;
  } else if (matchedSubgroup) {
    includedText = `${t.expensesIncludedPrefix}: ${matchedSubgroup.name} (${orderedIncludedIds.length}): ${includedNames.join(', ')}`;
  } else {
    includedText = `${t.expensesIncludedPrefix} (${orderedIncludedIds.length}): ${includedNames.join(', ')}`;
  }

  const rawMyShare =
    myMemberId && !isForbiddenObjectKey(myMemberId)
      ? (exp.splitsBaseMinorUnits[myMemberId] ?? 0)
      : 0;

  return {
    kind: 'shared',
    payerName,
    paidByText: `${t.expensesPaidByPrefix}: ${payerName}`,
    includedText,
    myShareMinor: rawMyShare > 0 ? rawMyShare : null,
  };
}

function buildCompactGroupTag(
  exp: Expense,
  members: readonly TripMember[],
  subgroups: readonly TripSubgroup[],
  uxs: UxLayerDictionary,
): string {
  const splitKeys = Object.keys(exp.splitsBaseMinorUnits).filter((id) => !isForbiddenObjectKey(id));
  const includedIds =
    exp.splitMode === 'equal'
      ? splitKeys
      : splitKeys.filter((id) => (exp.splitsBaseMinorUnits[id] ?? 0) > 0);
  const effectiveIds = includedIds.length > 0 ? includedIds : splitKeys;
  const includedSet = new Set<string>(effectiveIds);
  const activeMemberIds = members.filter((m) => !m.isArchived).map((m) => m.id);

  const isEveryone =
    activeMemberIds.length > 0 &&
    includedSet.size === activeMemberIds.length &&
    activeMemberIds.every((id) => includedSet.has(id));

  if (isEveryone) {
    return uxs.expensesGroupSummaryAll(includedSet.size);
  }

  const matchedSubgroup = subgroups.find((sg) => {
    const uniqueSgIds = Array.from(new Set(sg.memberIds));
    return (
      uniqueSgIds.length === includedSet.size && uniqueSgIds.every((id) => includedSet.has(id))
    );
  });

  if (matchedSubgroup) {
    return `${matchedSubgroup.name} (${includedSet.size})`;
  }

  return uxs.expensesGroupSummaryPeople(includedSet.size);
}

function formatDateGroupHeader(dateIso: string, locale: Locale): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    return dateIso;
  }
  try {
    const dt = new Date(`${dateIso}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) {
      return dateIso;
    }
    const intlLocale = locale === 'sk' ? 'sk-SK' : locale === 'cs' ? 'cs-CZ' : 'en-US';
    const currentYear = new Date().getUTCFullYear();
    const expYear = dt.getUTCFullYear();
    return new Intl.DateTimeFormat(intlLocale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(expYear !== currentYear ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return dateIso;
  }
}

function expenseInvolvesMember(exp: Expense, memberId: string): boolean {
  if (exp.payerMemberId === memberId) return true;
  if (isForbiddenObjectKey(memberId)) return false;
  if (exp.splitMode === 'equal') {
    return Object.prototype.hasOwnProperty.call(exp.splitsBaseMinorUnits, memberId);
  }
  return (exp.splitsBaseMinorUnits[memberId] ?? 0) > 0;
}

export function buildCsvDownloadFilename(tripName: string): string {
  const normalized = tripName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  const safeSlug = normalized || (isFinanceSplitBrand() ? 'financesplit' : 'rozdelmudro');
  return `${safeSlug}-expenses.csv`;
}

function triggerCsvDownload(csvContent: string, filename: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    if (typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 10_000);
    }
  }
}

export function ExpensesView({
  onAddExpense,
  onEditExpense,
  onDuplicateExpense,
  onOpenGroupInvite,
}: ExpensesViewProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const {
    account,
    activeWorkspace,
    isReadOnlyDemo,
    activeExpenses,
    outboxMutations,
    setConflictModalOpen,
    focusedExpenseId,
    clearFocusedExpense,
    softDeleteExpense,
    restoreExpense,
  } = useSync();

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<ExpenseSortKey>('date');
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);
  const [showMoreTools, setShowMoreTools] = useState<boolean>(false);
  const [showActivityLog, setShowActivityLog] = useState<boolean>(false);
  const [expandedOverrides, setExpandedOverrides] = useState<Map<string, boolean>>(() => new Map());
  const [lastDeletedExpense, setLastDeletedExpense] = useState<Expense | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const deleteAction = useKeyedAsyncAction<string>({ scopeKey: activeWorkspace?.trip.id });
  const restoreAction = useKeyedAsyncAction<string>({ scopeKey: activeWorkspace?.trip.id });
  const [exportingTsv, setExportingTsv] = useState<boolean>(false);
  const exportTsvInFlightRef = useRef(false);

  const validLedgerExpenses = useMemo(
    () => filterValidLedgerExpenses(activeExpenses),
    [activeExpenses],
  );

  const activeLedgerExpenses = useMemo(
    () => validLedgerExpenses.filter((exp) => !exp.isDeleted),
    [validLedgerExpenses],
  );

  const pendingSyncExpenseIds = useMemo(() => {
    const set = new Set<string>();
    for (const mut of outboxMutations) {
      if (mut.status === 'queued' || mut.status === 'syncing') {
        set.add(mut.expenseId);
      }
    }
    return set;
  }, [outboxMutations]);

  const conflictedExpenseIds = useMemo(() => {
    const set = new Set<string>();
    for (const mut of outboxMutations) {
      if (mut.status === 'conflict') {
        set.add(mut.expenseId);
      }
    }
    return set;
  }, [outboxMutations]);

  // Track focus and conflict activation sources separately so a previously collapsed row
  // still auto-expands when a deep link or live conflict newly targets it during the same mount.
  const autoExpandKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const id of conflictedExpenseIds) {
      keys.add(`c:${id}`);
    }
    if (focusedExpenseId) {
      keys.add(`f:${focusedExpenseId}`);
    }
    return keys;
  }, [conflictedExpenseIds, focusedExpenseId]);
  const [seenAutoExpandKeys, setSeenAutoExpandKeys] = useState<Set<string>>(autoExpandKeys);
  if (autoExpandKeys !== seenAutoExpandKeys) {
    const newlyActivatedIds: string[] = [];
    for (const key of autoExpandKeys) {
      if (!seenAutoExpandKeys.has(key)) {
        newlyActivatedIds.push(key.slice(2));
      }
    }
    setSeenAutoExpandKeys(autoExpandKeys);
    if (newlyActivatedIds.length > 0 && expandedOverrides.size > 0) {
      let changed = false;
      const next = new Map(expandedOverrides);
      for (const id of newlyActivatedIds) {
        if (next.get(id) === false) {
          next.delete(id);
          changed = true;
        }
      }
      if (changed) {
        setExpandedOverrides(next);
      }
    }
  }

  const focusedExpense = useMemo(() => {
    if (!focusedExpenseId) return null;
    return activeExpenses.find((e) => e.id === focusedExpenseId) ?? null;
  }, [activeExpenses, focusedExpenseId]);

  const filteredAndSortedExpenses = useMemo(() => {
    if (!activeWorkspace) return [];
    const pool = activeWorkspace.allMembers ?? activeWorkspace.members;
    const trimmedSearch = searchQuery.trim().toLowerCase();
    const targetMemberId =
      memberFilter === 'mine' ? (activeWorkspace.myMemberId ?? 'all') : memberFilter;

    const filtered = activeLedgerExpenses.filter((exp) => {
      if (targetMemberId !== 'all' && !expenseInvolvesMember(exp, targetMemberId)) {
        return false;
      }
      if (trimmedSearch.length > 0) {
        const payerName = pool.find((m) => m.id === exp.payerMemberId)?.nickname ?? '';
        const haystack = `${exp.description} ${payerName} ${exp.expenseDate}`.toLowerCase();
        if (!haystack.includes(trimmedSearch)) {
          return false;
        }
      }
      return true;
    });

    return filtered.slice().sort((a, b) => {
      if (sortBy === 'date-asc') {
        if (a.expenseDate !== b.expenseDate) {
          return a.expenseDate.localeCompare(b.expenseDate);
        }
        if (a.createdAtIso !== b.createdAtIso) {
          return a.createdAtIso.localeCompare(b.createdAtIso);
        }
        return a.id.localeCompare(b.id);
      }
      if (sortBy === 'amount') {
        if (b.baseAmountMinor !== a.baseAmountMinor) {
          return b.baseAmountMinor - a.baseAmountMinor;
        }
      } else if (sortBy === 'description') {
        const cmp = a.description.localeCompare(b.description);
        if (cmp !== 0) return cmp;
      }
      if (b.expenseDate !== a.expenseDate) {
        return b.expenseDate.localeCompare(a.expenseDate);
      }
      if (b.createdAtIso !== a.createdAtIso) {
        return b.createdAtIso.localeCompare(a.createdAtIso);
      }
      return a.id.localeCompare(b.id);
    });
  }, [activeLedgerExpenses, activeWorkspace, memberFilter, searchQuery, sortBy]);

  const dateGroups = useMemo(() => {
    const groups: Array<{
      dateIso: string;
      items: Expense[];
      daySpendMinor: number;
      hasRegularExpense: boolean;
    }> = [];
    for (const exp of filteredAndSortedExpenses) {
      const last = groups[groups.length - 1];
      if (last && last.dateIso === exp.expenseDate) {
        last.items.push(exp);
        if (exp.type === 'expense') {
          last.daySpendMinor += exp.baseAmountMinor;
          last.hasRegularExpense = true;
        }
      } else {
        groups.push({
          dateIso: exp.expenseDate,
          items: [exp],
          daySpendMinor: exp.type === 'expense' ? exp.baseAmountMinor : 0,
          hasRegularExpense: exp.type === 'expense',
        });
      }
    }
    return groups;
  }, [filteredAndSortedExpenses]);

  if (!activeWorkspace) {
    return null;
  }

  const { trip, subgroups, myMemberId } = activeWorkspace;
  const fullMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
  const relevantMembers = fullMembers.filter(
    (m) => !m.isArchived || activeLedgerExpenses.some((exp) => expenseInvolvesMember(exp, m.id)),
  );

  const activeFilterCount =
    (searchQuery.trim().length > 0 ? 1 : 0) +
    (memberFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'date' ? 1 : 0);
  const hasActiveFilter = activeFilterCount > 0;

  function resetFilters() {
    setSearchQuery('');
    setMemberFilter('all');
    setSortBy('date');
  }

  function toggleRowExpanded(expId: string) {
    const defaultExpanded = focusedExpenseId === expId || conflictedExpenseIds.has(expId);
    setExpandedOverrides((prev) => {
      const next = new Map(prev);
      const nextExpanded = !(prev.get(expId) ?? defaultExpanded);
      if (nextExpanded === defaultExpanded) {
        next.delete(expId);
      } else {
        next.set(expId, nextExpanded);
      }
      return next;
    });
  }

  async function handleSharePermalink(exp: Expense): Promise<CopyActionResult> {
    setErrorMsg(null);
    const url = buildExpensePermalink(trip.id, exp.id);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: resolveBrandName(t.appName), url });
        return 'cancelled';
      } catch (err: unknown) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'name' in err &&
          (err as { name?: unknown }).name === 'AbortError'
        ) {
          return 'cancelled';
        }
        // Non-cancel native share failure; fall back to clipboard copy below
      }
    }
    const copied = await copyTextWithFallback(url);
    return copied ? 'copied' : 'failed';
  }

  async function handleSoftDelete(exp: Expense) {
    if (conflictedExpenseIds.has(exp.id)) {
      setConflictModalOpen(true);
      return;
    }
    await deleteAction.run(exp.id, async () => {
      setErrorMsg(null);
      setLastDeletedExpense(null);
      setActionNotice(null);
      try {
        await softDeleteExpense(exp);
        setLastDeletedExpense(exp);
        setActionNotice(
          exp.type === 'settlement' ? uxs.settlementUndoneNotice : t.expensesDeletedNotice,
        );
      } catch (err: unknown) {
        setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
      }
    });
  }

  async function handleRestoreDeleted(exp: Expense) {
    if (conflictedExpenseIds.has(exp.id)) {
      setConflictModalOpen(true);
      return;
    }
    await restoreAction.run(exp.id, async () => {
      setErrorMsg(null);
      setLastDeletedExpense(null);
      setActionNotice(null);
      try {
        await restoreExpense(exp);
        setActionNotice(t.expensesRestoredNotice);
      } catch (err: unknown) {
        setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
      }
    });
  }

  async function handleUndoLastDeleted() {
    if (!lastDeletedExpense || restoreAction.isAnyBusy) return;
    const latestDeleted =
      activeExpenses.find((e) => e.id === lastDeletedExpense.id) ?? {
        ...lastDeletedExpense,
        isDeleted: true,
      };
    await handleRestoreDeleted(latestDeleted);
  }

  function handleExportCsv() {
    setErrorMsg(null);
    setLastDeletedExpense(null);
    try {
      const csv = exportTripToCsv({
        trip: {
          id: trip.id,
          name: trip.name,
          baseCurrency: trip.baseCurrency,
        },
        members: relevantMembers.map((m) => ({
          id: m.id,
          nickname: m.nickname,
          isArchived: m.isArchived,
        })),
        expenses: activeLedgerExpenses,
      });
      triggerCsvDownload(csv, buildCsvDownloadFilename(trip.name));
      setActionNotice(t.expensesExportCsvDoneNotice);
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
    }
  }

  async function handleExportTsv() {
    if (exportTsvInFlightRef.current || exportingTsv) return;
    exportTsvInFlightRef.current = true;
    setExportingTsv(true);
    setErrorMsg(null);
    setLastDeletedExpense(null);
    setActionNotice(null);
    try {
      const tsv = exportTripToSheetsTsv({
        trip: {
          id: trip.id,
          name: trip.name,
          baseCurrency: trip.baseCurrency,
        },
        members: relevantMembers.map((m) => ({
          id: m.id,
          nickname: m.nickname,
          isArchived: m.isArchived,
        })),
        expenses: activeLedgerExpenses,
      });
      const copied = await copyTextWithFallback(tsv);
      if (copied) {
        setActionNotice(t.expensesExportTsvDoneNotice);
      } else {
        setErrorMsg(t.expensesErrorFallback);
      }
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
    } finally {
      exportTsvInFlightRef.current = false;
      setExportingTsv(false);
    }
  }

  function renderExpenseRow(exp: Expense) {
    const info = formatExpensePeopleInfo(exp, fullMembers, subgroups, myMemberId, t);
    const isOfflineQueued = pendingSyncExpenseIds.has(exp.id);
    const isConflicted = conflictedExpenseIds.has(exp.id);
    const isFocused = focusedExpenseId === exp.id;
    const isExpanded = expandedOverrides.get(exp.id) ?? (isFocused || isConflicted);
    const lockedForCaller = isExpensePinLockedForUser(exp, activeWorkspace!, account.uid);
    const settlementAllowedForCaller = canUserManageSettlement(
      exp,
      activeWorkspace!,
      account.uid,
    );
    const hasForeignFx = exp.originalCurrency !== trip.baseCurrency;

    const totalFormatted = formatMinorUnits(exp.baseAmountMinor, trip.baseCurrency, locale);
    const payerSubtitle =
      myMemberId && exp.payerMemberId === myMemberId
        ? uxs.expensesYouPaidSubtitle(totalFormatted)
        : uxs.expensesMemberPaidSubtitle(info.payerName, totalFormatted);
    const compactGroupTag =
      info.kind === 'shared' ? buildCompactGroupTag(exp, fullMembers, subgroups, uxs) : '';
    const datePrefix =
      sortBy !== 'date' && sortBy !== 'date-asc' ? `${exp.expenseDate} · ` : '';

    const hasCustomSettlementNote =
      info.kind === 'settlement' &&
      Boolean(exp.description.trim()) &&
      exp.description.trim() !== info.paidByText.trim() &&
      !exp.description.trim().includes('→');

    // Personal net impact for right column (Splitwise style)
    let impactTopLabel: string | null = null;
    let impactValueLabel: string;
    let impactColorClass = 'text-[var(--rm-text)]';

    if (info.kind === 'settlement') {
      impactTopLabel = uxs.expensesImpactSettlement;
      impactValueLabel = totalFormatted;
      impactColorClass = 'text-[var(--rm-text)]';
    } else if (info.kind === 'solo') {
      if (!myMemberId || exp.payerMemberId === myMemberId) {
        impactTopLabel = t.expensesSoloLabel.toLowerCase();
        impactValueLabel = totalFormatted;
        impactColorClass = 'text-[var(--rm-text)]';
      } else {
        impactTopLabel = null;
        impactValueLabel = uxs.expensesImpactNotInvolved;
        impactColorClass = 'text-[var(--rm-muted)] font-medium text-xs';
      }
    } else if (myMemberId) {
      const myPaid = exp.payerMemberId === myMemberId ? exp.baseAmountMinor : 0;
      const myShare = info.myShareMinor ?? 0;
      const myNet = myPaid - myShare;

      if (myPaid === 0 && myShare === 0) {
        impactTopLabel = null;
        impactValueLabel = uxs.expensesImpactNotInvolved;
        impactColorClass = 'text-[var(--rm-muted)] font-medium text-xs';
      } else if (myNet > 0) {
        impactTopLabel = uxs.expensesImpactOwedToYou;
        impactValueLabel = `+${formatMinorUnits(myNet, trip.baseCurrency, locale)}`;
        impactColorClass = 'text-[var(--rm-pos)]';
      } else if (myNet < 0) {
        impactTopLabel = uxs.expensesImpactYourShare;
        impactValueLabel = `\u2212${formatMinorUnits(Math.abs(myNet), trip.baseCurrency, locale)}`;
        impactColorClass = 'text-[var(--rm-neg)]';
      } else {
        impactTopLabel = uxs.expensesImpactYourShare;
        impactValueLabel = formatMinorUnits(myShare, trip.baseCurrency, locale);
        impactColorClass = 'text-[var(--rm-text)]';
      }
    } else {
      impactValueLabel = totalFormatted;
    }

    // Individual share breakdown chips for expanded drawer
    const shareChips: Array<{ id: string; label: string }> = [];
    if (info.kind === 'shared') {
      fullMembers.forEach((m) => {
        if (isForbiddenObjectKey(m.id)) return;
        const amt = exp.splitsBaseMinorUnits[m.id];
        if (typeof amt === 'number' && amt > 0) {
          shareChips.push({
            id: m.id,
            label: `${m.nickname}: ${formatMinorUnits(amt, trip.baseCurrency, locale)}`,
          });
        }
      });
    }

    return (
      <article
        key={exp.id}
        data-testid={`expense-item-${exp.id}`}
        className={`bg-[var(--rm-surface)] ${
          isFocused ? 'ring-2 ring-inset ring-[var(--rm-primary)]' : ''
        }`}
      >
        <button
          type="button"
          data-testid={`toggle-expense-row-${exp.id}`}
          aria-expanded={isExpanded}
          onClick={() => toggleRowExpanded(exp.id)}
          className="w-full min-h-[56px] min-w-[44px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 hover:bg-[var(--rm-subtle)] focus-visible:-outline-offset-2 cursor-pointer"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                className={`max-w-full min-w-0 text-sm sm:text-base font-semibold text-[var(--rm-text)] ${
                  isExpanded ? 'break-words [overflow-wrap:anywhere]' : 'truncate'
                }`}
              >
                {info.kind === 'settlement' ? info.paidByText : exp.description}
              </span>
              {info.kind === 'solo' && (
                <Badge variant="solo" className="shrink-0">
                  {t.expensesSoloLabel}
                </Badge>
              )}
              {isOfflineQueued && (
                <span
                  data-testid={`expense-offline-badge-${exp.id}`}
                  className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3 h-3 shrink-0"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                  <span>{t.expensesOfflineCompactBadge}</span>
                </span>
              )}
              {isConflicted && (
                <Badge
                  variant="conflict"
                  icon={<span aria-hidden="true">≠</span>}
                  data-testid={`expense-conflict-badge-${exp.id}`}
                  title={t.statusConflictPrefix}
                  className="shrink-0 max-w-full"
                >
                  {t.expensesConflictCompactBadge}
                  <span className="sr-only">: {t.statusConflictPrefix}</span>
                </Badge>
              )}
            </div>

            <div className="text-xs text-[var(--rm-muted)] truncate tabular-nums">
              {info.kind === 'settlement'
                ? `${datePrefix}${hasCustomSettlementNote ? exp.description : uxs.settlementRecordedSubtitle}`
                : info.kind === 'solo'
                  ? `${datePrefix}${payerSubtitle}`
                  : `${datePrefix}${payerSubtitle} · ${compactGroupTag}`}
            </div>
          </div>

          <div className="shrink-0 flex items-center gap-2">
            <div className="text-right tabular-nums">
              {impactTopLabel && (
                <div className={`text-[11px] leading-tight font-medium ${impactColorClass}`}>
                  {impactTopLabel}
                </div>
              )}
              {impactValueLabel && (
                <div
                  className={
                    impactTopLabel
                      ? `text-sm leading-snug font-bold ${impactColorClass}`
                      : impactColorClass
                  }
                >
                  {impactValueLabel}
                </div>
              )}
            </div>

            <ChevronDownIcon
              className={`w-4 h-4 text-[var(--rm-muted)] shrink-0 transition-transform ${
                isExpanded ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {isExpanded && (
          <div
            data-testid={`expense-details-${exp.id}`}
            className="px-3.5 pb-3.5 pt-2.5 border-t border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2.5"
          >
            <div className="text-xs text-[var(--rm-muted)] space-y-1 break-words [overflow-wrap:anywhere]">
              <div>
                <span className="tabular-nums font-medium text-[var(--rm-text)]">
                  {exp.expenseDate}
                </span>{' '}
                · {info.paidByText} ·{' '}
                <strong className="tabular-nums text-[var(--rm-text)]">{totalFormatted}</strong>
                {hasForeignFx && (
                  <span className="ml-1 tabular-nums">
                    ({uxs.expensesOriginalFxLabel(
                      formatMinorUnits(exp.originalAmountMinor, exp.originalCurrency, locale),
                    )})
                  </span>
                )}
              </div>
              {info.kind !== 'settlement' ? (
                <div>{info.includedText}</div>
              ) : hasCustomSettlementNote ? (
                <div>{exp.description}</div>
              ) : null}
            </div>

            {shareChips.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {shareChips.map((chip) => (
                  <span
                    key={chip.id}
                    className="max-w-full text-xs px-2 py-0.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] tabular-nums break-words [overflow-wrap:anywhere]"
                  >
                    {chip.label}
                  </span>
                ))}
              </div>
            )}

            {isOfflineQueued && (
              <div className="text-xs font-medium text-[var(--rm-warn-fg)] flex items-center gap-1.5">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span>{t.expensesOfflineSavedBadge}</span>
              </div>
            )}

            {isConflicted && (
              <div className="text-xs font-semibold text-[var(--rm-diff-fg)] flex items-center gap-1.5">
                <Badge variant="conflict" aria-hidden="true" className="shrink-0">
                  ≠
                </Badge>
                <span className="min-w-0 break-words">{t.statusConflictPrefix}</span>
              </div>
            )}

            {lockedForCaller && (
              <div className="text-xs text-[var(--rm-muted)]">{t.expensesLockedHint}</div>
            )}

            {!settlementAllowedForCaller && !lockedForCaller && (
              <div className="text-xs text-[var(--rm-muted)]">{uxs.settlementLockedPartyHint}</div>
            )}

            <div className="pt-0.5 flex flex-wrap items-center gap-2">
              {isConflicted && !isReadOnlyDemo && (
                <button
                  type="button"
                  data-testid={`resolve-conflict-expense-${exp.id}`}
                  onClick={() => setConflictModalOpen(true)}
                  className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span aria-hidden="true">≠</span>
                  <span>
                    {t.statusConflictAction}
                    {(info.kind === 'settlement' ? info.paidByText : exp.description) ? (
                      <span className="sr-only">
                        {' '}
                        ({info.kind === 'settlement' ? info.paidByText : exp.description})
                      </span>
                    ) : null}
                  </span>
                </button>
              )}
              {!isReadOnlyDemo && exp.type === 'expense' && (
                <Button
                  variant="secondary"
                  size="xs"
                  srContext={exp.description}
                  data-testid={`edit-expense-${exp.id}`}
                  disabled={lockedForCaller || isConflicted || deleteAction.isBusy(exp.id)}
                  title={
                    isConflicted
                      ? t.statusConflictPrefix
                      : lockedForCaller
                        ? t.expensesLockedHint
                        : undefined
                  }
                  onClick={() => onEditExpense(exp)}
                >
                  {t.expensesEditBtn}
                </Button>
              )}
              {!isReadOnlyDemo && exp.type === 'expense' && onDuplicateExpense && (
                <Button
                  variant="secondary"
                  size="xs"
                  srContext={exp.description}
                  disabled={deleteAction.isBusy(exp.id)}
                  data-testid={`duplicate-expense-${exp.id}`}
                  onClick={() => onDuplicateExpense(exp)}
                >
                  {uxs.expensesDuplicateBtn}
                </Button>
              )}
              <CopyButton
                variant="secondary"
                size="xs"
                srContext={exp.description}
                testId={`share-expense-${exp.id}`}
                label={t.expensesShareLinkBtn}
                copiedLabel={t.expensesLinkCopiedNotice}
                failedLabel={uxs.copyFailedLabel}
                onCopy={() => handleSharePermalink(exp)}
              />
              {!isReadOnlyDemo ? (
                <Button
                  variant="danger"
                  size="xs"
                  srContext={exp.description}
                  data-testid={`delete-expense-${exp.id}`}
                  busy={deleteAction.isBusy(exp.id)}
                  busyLabel={
                    exp.type === 'settlement' ? t.busyUndoingLabel : t.busyDeletingLabel
                  }
                  disabled={lockedForCaller || !settlementAllowedForCaller || isConflicted}
                  title={
                    isConflicted
                      ? t.statusConflictPrefix
                      : lockedForCaller
                        ? t.expensesLockedHint
                        : !settlementAllowedForCaller
                          ? uxs.settlementLockedPartyHint
                          : undefined
                  }
                  onClick={() => void handleSoftDelete(exp)}
                >
                  {exp.type === 'settlement' ? uxs.settlementUndoBtn : t.expensesDeleteBtn}
                </Button>
              ) : (
                <span className="text-xs px-2 py-1 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-muted)] font-semibold">
                  {uxs.demoHomeBadge}
                </span>
              )}
            </div>
          </div>
        )}
      </article>
    );
  }

  const focusedDeletedLocked =
    focusedExpense?.isDeleted === true
      ? isExpensePinLockedForUser(focusedExpense, activeWorkspace, account.uid) ||
        !canUserManageSettlement(focusedExpense, activeWorkspace, account.uid)
      : false;
  const focusedDeletedConflicted =
    focusedExpense?.isDeleted === true ? conflictedExpenseIds.has(focusedExpense.id) : false;

  return (
    <div data-testid="expenses-view" className="w-full space-y-4">
      {/* Compact Header + Tucked-Away Search/Filter & Export/History Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base sm:text-lg font-semibold">
          {activeLedgerExpenses.length > 0
            ? uxs.expensesCountHeading(activeLedgerExpenses.length)
            : t.expensesHeading}
        </h2>

        {activeLedgerExpenses.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 max-w-full">
            <button
              type="button"
              data-testid="toggle-expenses-filter-btn"
              aria-expanded={showFilterBar}
              onClick={() => setShowFilterBar((v) => !v)}
              className={`inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                showFilterBar || hasActiveFilter
                  ? 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
                  : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)]'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <span>{uxs.expensesFilterToggleBtn}</span>
              {activeFilterCount > 0 && (
                <Badge variant="primary" data-testid="expenses-active-filter-count">
                  {activeFilterCount}
                </Badge>
              )}
            </button>

            <button
              type="button"
              data-testid="toggle-expenses-more-btn"
              aria-expanded={showMoreTools || showActivityLog}
              onClick={() => setShowMoreTools((v) => !v)}
              className={`inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                showMoreTools || showActivityLog
                  ? 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
                  : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)]'
              }`}
            >
              <span>{uxs.expensesMoreToolsBtn}</span>
            </button>
          </div>
        ) : activeWorkspace.activity.length > 0 ? (
          <button
            type="button"
            data-testid="toggle-activity-log-btn"
            aria-expanded={showActivityLog}
            onClick={() => setShowActivityLog((v) => !v)}
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-xs font-semibold cursor-pointer"
          >
            {showActivityLog ? t.expensesToggleActivityHide : t.expensesToggleActivityShow} (
            {activeWorkspace.activity.length})
          </button>
        ) : null}
      </div>

      {/* Collapsible Search, Member Filter ("Involving me") & Sort Bar (aligned directly beneath Filter toggle) */}
      {activeLedgerExpenses.length > 0 && showFilterBar && (
        <Card as="div" padding="sm" data-testid="expenses-filter-panel" className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="expenses-search-input"
                className="block text-xs font-medium text-[var(--rm-muted)] mb-1"
              >
                {t.expensesSearchLabel}
              </label>
              <input
                id="expenses-search-input"
                data-testid="expenses-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.expensesSearchPlaceholder}
                className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
              />
            </div>

            <div>
              <label
                htmlFor="expenses-member-filter"
                className="block text-xs font-medium text-[var(--rm-muted)] mb-1"
              >
                {t.expensesMemberFilterLabel}
              </label>
              <select
                id="expenses-member-filter"
                data-testid="expenses-member-filter"
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
              >
                <option value="all">{t.expensesMemberFilterAll}</option>
                {myMemberId && <option value="mine">{uxs.expensesFilterOnlyMine}</option>}
                {relevantMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nickname}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="expenses-sort-select"
                className="block text-xs font-medium text-[var(--rm-muted)] mb-1"
              >
                {t.expensesSortLabel}
              </label>
              <select
                id="expenses-sort-select"
                data-testid="expenses-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ExpenseSortKey)}
                className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
              >
                <option value="date">{t.expensesSortDate}</option>
                <option value="date-asc">{t.expensesSortDateOldest}</option>
                <option value="amount">{t.expensesSortAmount}</option>
                <option value="description">{t.expensesSortDescription}</option>
              </select>
            </div>
          </div>

          {hasActiveFilter && (
            <div className="flex justify-end">
              <Button
                variant="subtle"
                size="xs"
                data-testid="clear-expenses-filters-btn"
                onClick={resetFilters}
              >
                {uxs.expensesClearFiltersBtn}
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Collapsible Export & Activity History Toolbar (aligned beneath More toggle) */}
      {activeLedgerExpenses.length > 0 && (showMoreTools || showActivityLog) && (
        <Card
          as="div"
          padding="sm"
          data-testid="expenses-more-toolbar"
          className="flex flex-wrap items-center gap-2"
        >
          <Button
            variant="subtle"
            size="xs"
            data-testid="export-csv-btn"
            onClick={handleExportCsv}
          >
            {t.expensesExportCsvBtn}
          </Button>
          <Button
            variant="subtle"
            size="xs"
            busy={exportingTsv}
            data-testid="export-tsv-btn"
            onClick={() => void handleExportTsv()}
          >
            {t.expensesExportTsvBtn}
          </Button>
          <Button
            variant="subtle"
            size="xs"
            data-testid="toggle-activity-log-btn"
            aria-expanded={showActivityLog}
            onClick={() => setShowActivityLog((v) => !v)}
          >
            {showActivityLog ? t.expensesToggleActivityHide : t.expensesToggleActivityShow} (
            {activeWorkspace.activity.length})
          </Button>
        </Card>
      )}

      {/* Permalink Banner: Soft-Deleted Expense Restore vs Active Focused Expense */}
      {focusedExpense && focusedExpense.isDeleted ? (
        <div
          role="region"
          aria-live="polite"
          data-testid="deleted-expense-banner"
          className="border border-l-4 border-[var(--rm-warn-border)] rounded bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] p-3.5 space-y-2.5"
        >
          <div className="space-y-1">
            <div className="text-sm font-bold flex items-center gap-2">
              <AlertTriangleIcon className="w-4 h-4 shrink-0" />
              <span>{t.expensesDeletedBannerTitle}</span>
            </div>
            <div className="text-xs sm:text-sm font-medium break-words">
              <strong>{focusedExpense.description}</strong> · {focusedExpense.expenseDate} ·{' '}
              <span className="tabular-nums font-semibold">
                {formatMinorUnits(focusedExpense.baseAmountMinor, trip.baseCurrency, locale)}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {focusedDeletedConflicted && (
              <button
                type="button"
                data-testid="resolve-conflict-deleted-expense-btn"
                onClick={() => setConflictModalOpen(true)}
                className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)] text-xs sm:text-sm font-semibold cursor-pointer inline-flex items-center gap-1.5"
              >
                <span aria-hidden="true">≠</span>
                <span>{t.statusConflictAction}</span>
              </button>
            )}
            <Button
              variant="primary"
              size="xs"
              data-testid="restore-deleted-expense-btn"
              busy={restoreAction.isBusy(focusedExpense.id)}
              busyLabel={t.busyRestoringLabel}
              disabled={focusedDeletedLocked || focusedDeletedConflicted}
              title={
                focusedDeletedConflicted
                  ? t.statusConflictPrefix
                  : focusedDeletedLocked
                    ? t.expensesLockedHint
                    : undefined
              }
              onClick={() => void handleRestoreDeleted(focusedExpense)}
              className="sm:text-sm"
            >
              {t.expensesRestoreBtn}
            </Button>
            <Button
              variant="secondary"
              size="xs"
              disabled={restoreAction.isBusy(focusedExpense.id)}
              data-testid="dismiss-deleted-expense-btn"
              onClick={clearFocusedExpense}
              className="sm:text-sm"
            >
              {t.focusedExpenseDismissBtn}
            </Button>
          </div>
        </div>
      ) : focusedExpenseId ? (
        <div
          data-testid="focused-expense-banner"
          className="border border-[var(--rm-primary)] rounded-lg bg-[var(--rm-surface)] p-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
        >
          <span className="flex-1 min-w-0 break-words [overflow-wrap:anywhere]">
            {t.focusedExpenseBannerPrefix}{' '}
            <strong>{focusedExpense ? focusedExpense.description : focusedExpenseId}</strong>
          </span>
          <Button
            variant="subtle"
            size="xs"
            data-testid="dismiss-focused-expense-btn"
            onClick={clearFocusedExpense}
            className="shrink-0"
          >
            {t.focusedExpenseDismissBtn}
          </Button>
        </div>
      ) : null}

      {actionNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="expenses-action-notice"
          className={`p-2.5 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-medium ${
            lastDeletedExpense
              ? 'sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] sm:bottom-4 z-20 shadow-md mr-16 sm:mr-0'
              : ''
          }`}
        >
          <span className="flex-1 min-w-0 flex items-center gap-2 break-words [overflow-wrap:anywhere]">
            <CheckIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
            <span>{actionNotice}</span>
          </span>
          {lastDeletedExpense && (
            <Button
              variant="primary"
              size="xs"
              data-testid="undo-deleted-expense-btn"
              busy={restoreAction.isBusy(lastDeletedExpense.id)}
              busyLabel={t.busyUndoingLabel}
              onClick={() => void handleUndoLastDeleted()}
              className="shrink-0"
            >
              {uxs.actionUndoBtn}
            </Button>
          )}
        </div>
      )}

      {errorMsg && (
        <Callout variant="danger" size="xs" className="sm:text-sm font-medium">
          {errorMsg}
        </Callout>
      )}

      {/* Expense Feed (+ side-by-side Activity Log on >= 1024px when toggled open) */}
      <div
        className={
          showActivityLog
            ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start'
            : 'space-y-4'
        }
      >
        <div className={showActivityLog ? 'lg:col-span-7 min-w-0' : 'min-w-0'}>
          {activeLedgerExpenses.length === 0 ? (
            <div className="space-y-3">
              {!isReadOnlyDemo &&
                onOpenGroupInvite &&
                (activeWorkspace.members.length <= 1 ||
                  !activeWorkspace.inviteUrl ||
                  activeWorkspace.members.every(
                    (m) =>
                      m.claimedByUids.length === 0 ||
                      (Boolean(account.uid) && m.claimedByUids.includes(account.uid)),
                  )) && (
                  <div
                    data-testid="empty-trip-invite-callout"
                    className="p-4 rounded border border-l-4 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 sm:flex-1 space-y-0.5">
                      <div className="text-xs sm:text-sm font-bold break-words">
                        {uxs.emptyTripInviteCalloutTitle}
                      </div>
                      <p className="text-xs break-words">{uxs.emptyTripInviteCalloutBody}</p>
                    </div>
                    <Button
                      variant="primary"
                      size="xs"
                      data-testid="empty-state-invite-friends-btn"
                      onClick={onOpenGroupInvite}
                      className="self-start sm:self-auto sm:text-sm shrink-0"
                    >
                      {uxs.emptyTripInviteCalloutCta}
                    </Button>
                  </div>
                )}

              <div className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-5 space-y-3">
                <p className="text-sm text-[var(--rm-muted)]">{t.expensesEmptyState}</p>
                <Button
                  variant="primary"
                  data-testid="empty-state-add-expense-btn"
                  onClick={onAddExpense}
                >
                  {t.navAddLong}
                </Button>
              </div>
            </div>
          ) : filteredAndSortedExpenses.length === 0 ? (
            <Card as="div" padding="md" className="space-y-3 text-sm text-[var(--rm-muted)]">
              <p>{t.expensesNoFilterMatches}</p>
              {hasActiveFilter && (
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="empty-clear-expenses-filters-btn"
                    onClick={resetFilters}
                  >
                    {uxs.expensesClearFiltersBtn}
                  </Button>
                </div>
              )}
            </Card>
          ) : sortBy === 'date' || sortBy === 'date-asc' ? (
            <div className="space-y-4">
              {dateGroups.map((group) => (
                <section
                  key={group.dateIso}
                  data-testid={`expense-date-group-${group.dateIso}`}
                  className="space-y-1.5"
                >
                  <div className="px-1 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--rm-muted)]">
                    <span>{formatDateGroupHeader(group.dateIso, locale)}</span>
                    {group.hasRegularExpense && (
                      <span className="tabular-nums">
                        {uxs.expensesDayTotalLabel(
                          formatMinorUnits(group.daySpendMinor, trip.baseCurrency, locale),
                        )}
                      </span>
                    )}
                  </div>

                  <div className="border border-[var(--rm-border)] rounded overflow-hidden bg-[var(--rm-surface)] divide-y divide-[var(--rm-border)]">
                    {group.items.map((exp) => renderExpenseRow(exp))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="border border-[var(--rm-border)] rounded overflow-hidden bg-[var(--rm-surface)] divide-y divide-[var(--rm-border)]">
              {filteredAndSortedExpenses.map((exp) => renderExpenseRow(exp))}
            </div>
          )}
        </div>

        {showActivityLog && (
          <div className="lg:col-span-5 min-w-0">
            <ActivityLogPanel />
          </div>
        )}
      </div>
    </div>
  );
}
