import { useEffect, useMemo, useState } from 'react';
import { computeTripBalances, formatMinorUnits, isForbiddenObjectKey } from '../domain/math';
import { useKeyedAsyncAction } from '../hooks/useAsyncAction';
import type { Expense, Locale, SettlementTransfer, SupportedCurrency } from '../domain/types';
import { formatLocalizedError } from '../i18n/errorMessages';
import { useI18n } from '../i18n/I18nContext';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import {
  filterValidLedgerExpenses,
  hasPayableOwnerPaymentProfile,
  useSync,
} from '../sync/SyncContext';
import { PaymentModal } from './PaymentModal';
import {
  Button,
  Callout,
  CheckIcon,
  CopyButton,
  copyTextWithFallback,
  type CopyActionResult,
} from './ui';

export const IN_PLACE_SETTLEMENT_UNDO_MS = 3_000;
const HOVER_MOUNT_GUARD_MS = 120;

type TransferSectionId = 'you-owe' | 'owed-to-you' | 'others';

interface RecentlySettledItem {
  expenseId: string;
  recordedExpense: Expense;
  transfer: SettlementTransfer;
  sectionId: TransferSectionId;
  slotIndex: number;
  createdAtMs: number;
  startedAtMs: number;
  remainingMs: number;
  paused: boolean;
  undoing: boolean;
}

type DisplayTransferRow =
  | { kind: 'active'; transfer: SettlementTransfer }
  | { kind: 'settled'; item: RecentlySettledItem };

function resolveTransferSectionId(
  tr: SettlementTransfer,
  myMemberId: string | null,
): TransferSectionId {
  if (!myMemberId) return 'others';
  if (tr.fromMemberId === myMemberId) return 'you-owe';
  if (tr.toMemberId === myMemberId) return 'owed-to-you';
  return 'others';
}

function mergeSectionRows(
  activeItems: readonly SettlementTransfer[],
  settledItems: readonly RecentlySettledItem[],
): DisplayTransferRow[] {
  const rows: DisplayTransferRow[] = activeItems.map((transfer) => ({
    kind: 'active',
    transfer,
  }));
  const orderedSettled = [...settledItems].sort((a, b) => a.slotIndex - b.slotIndex);
  for (const item of orderedSettled) {
    const clampedIdx = Math.max(0, Math.min(rows.length, item.slotIndex));
    rows.splice(clampedIdx, 0, { kind: 'settled', item });
  }
  return rows;
}

export interface BalancesViewProps {
  onSelectPayTransfer?: (transfer: SettlementTransfer) => void;
  onOpenSettings?: () => void;
  onReloadApp?: () => void;
  isReloadDisabled?: boolean;
}

function formatSignedNet(
  amountMinor: number,
  currency: SupportedCurrency,
  locale: Locale,
): { text: string; colorClass: string } {
  if (amountMinor > 0) {
    return {
      text: `+${formatMinorUnits(amountMinor, currency, locale)}`,
      colorClass: 'text-[var(--rm-pos)]',
    };
  }
  if (amountMinor < 0) {
    return {
      text: `\u2212${formatMinorUnits(Math.abs(amountMinor), currency, locale)}`,
      colorClass: 'text-[var(--rm-neg)]',
    };
  }
  return {
    text: formatMinorUnits(0, currency, locale),
    colorClass: 'text-[var(--rm-pos)]',
  };
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export function BalancesView({
  onSelectPayTransfer,
  onOpenSettings,
  onReloadApp,
  isReloadDisabled = false,
}: BalancesViewProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const {
    isOnline,
    activeWorkspace,
    isReadOnlyDemo,
    activeExpenses,
    recordSettlementTransfer,
    softDeleteExpense,
    setPaymentModalOpen,
  } = useSync();

  const [selectedPersonId, setSelectedPersonId] = useState<string>('all');
  const [activePayTransfer, setActivePayTransfer] = useState<SettlementTransfer | null>(null);

  useEffect(() => {
    setPaymentModalOpen(activePayTransfer !== null);
    return () => {
      setPaymentModalOpen(false);
    };
  }, [activePayTransfer, setPaymentModalOpen]);
  const settleAction = useKeyedAsyncAction<string>({ scopeKey: activeWorkspace?.trip.id });
  const undoAction = useKeyedAsyncAction<string>({ scopeKey: activeWorkspace?.trip.id });
  const [recentlySettled, setRecentlySettled] = useState<RecentlySettledItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setRecentlySettled([]);
  }, [activeWorkspace?.trip.id]);

  // Schedule a single zero-rerender timeout per active item (synchronized with the CSS scaleX bar)
  useEffect(() => {
    const timers: number[] = [];

    for (const item of recentlySettled) {
      if (item.paused || item.undoing) continue;
      const elapsed = Math.max(0, Date.now() - item.startedAtMs);
      const delayMs = Math.max(0, item.remainingMs - elapsed);

      const timerId = window.setTimeout(() => {
        setRecentlySettled((prev) => {
          const target = prev.find((it) => it.expenseId === item.expenseId);
          if (!target || target.paused || target.undoing) return prev;
          const kept = prev.filter((it) => it.expenseId !== item.expenseId);
          return kept.map((it) =>
            it.sectionId === target.sectionId && it.slotIndex > target.slotIndex
              ? { ...it, slotIndex: Math.max(0, it.slotIndex - 1) }
              : it,
          );
        });
      }, delayMs);

      timers.push(timerId);
    }

    return () => {
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
    };
  }, [recentlySettled]);

  const report = useMemo(() => {
    if (!activeWorkspace) return null;
    const validExpenses = filterValidLedgerExpenses(activeExpenses);
    const pool = activeWorkspace.allMembers ?? activeWorkspace.members;
    const memberIds = pool.map((m) => m.id);
    return computeTripBalances(validExpenses, memberIds);
  }, [activeExpenses, activeWorkspace]);

  if (!activeWorkspace || !report) {
    return null;
  }

  const { trip, paymentProfiles, myMemberId } = activeWorkspace;
  const fullMembers = activeWorkspace.allMembers ?? activeWorkspace.members;

  const myProfile =
    myMemberId &&
    !isForbiddenObjectKey(myMemberId) &&
    Object.prototype.hasOwnProperty.call(paymentProfiles, myMemberId)
      ? paymentProfiles[myMemberId]
      : undefined;
  const myHasPayableProfile = hasPayableOwnerPaymentProfile(myProfile);

  const allOwedToMeTotalMinor = myMemberId
    ? report.transfers
        .filter((tr) => tr.toMemberId === myMemberId)
        .reduce((acc, tr) => acc + tr.amountMinor, 0)
    : 0;
  const showMissingPaymentPrompt = Boolean(
    !isReadOnlyDemo &&
      !trip.isSettled &&
      myMemberId &&
      allOwedToMeTotalMinor > 0 &&
      !myHasPayableProfile,
  );

  const displayableMembers = fullMembers.filter((m) => {
    if (!m.isArchived) return true;
    const s = report.byMember[m.id];
    return Boolean(
      s && (s.netBalanceMinor !== 0 || s.spentTotalMinor !== 0 || s.paidOutMinor !== 0),
    );
  });

  function resolveMemberName(memberId: string): string {
    return fullMembers.find((m) => m.id === memberId)?.nickname ?? memberId;
  }

  const kpiMemberId = selectedPersonId !== 'all' ? selectedPersonId : myMemberId;
  const isOtherMemberKpi = Boolean(kpiMemberId && kpiMemberId !== myMemberId);
  const kpiMemberName = kpiMemberId ? resolveMemberName(kpiMemberId) : '';
  const kpiSummary = kpiMemberId ? (report.byMember[kpiMemberId] ?? null) : null;
  const kpiNetFormatted = kpiSummary
    ? formatSignedNet(kpiSummary.netBalanceMinor, trip.baseCurrency, locale)
    : null;

  const visibleMembers =
    selectedPersonId === 'all'
      ? displayableMembers
      : displayableMembers.filter((m) => m.id === selectedPersonId);

  const filteredTransfers =
    selectedPersonId === 'all'
      ? report.transfers
      : report.transfers.filter(
          (tr) => tr.fromMemberId === selectedPersonId || tr.toMemberId === selectedPersonId,
        );

  // Order transfers so what YOU owe comes FIRST, what is owed TO YOU comes SECOND, and others LAST
  const youOweTransfers: SettlementTransfer[] = [];
  const owedToYouTransfers: SettlementTransfer[] = [];
  const otherTransfers: SettlementTransfer[] = [];

  for (const tr of filteredTransfers) {
    const secId = resolveTransferSectionId(tr, myMemberId);
    if (secId === 'you-owe') {
      youOweTransfers.push(tr);
    } else if (secId === 'owed-to-you') {
      owedToYouTransfers.push(tr);
    } else {
      otherTransfers.push(tr);
    }
  }

  const visibleSettledItems = recentlySettled.filter((it) => {
    const matchingLedgerExp = activeExpenses.find((e) => e.id === it.expenseId);
    if (matchingLedgerExp?.isDeleted) return false;
    if (selectedPersonId === 'all') return true;
    return (
      it.transfer.fromMemberId === selectedPersonId || it.transfer.toMemberId === selectedPersonId
    );
  });

  const candidateSections: Array<{
    id: TransferSectionId;
    heading: string | null;
    activeItems: SettlementTransfer[];
  }> = myMemberId
    ? [
        { id: 'you-owe', heading: uxs.settlementsGroupYouOwe, activeItems: youOweTransfers },
        { id: 'owed-to-you', heading: uxs.settlementsGroupOwedToYou, activeItems: owedToYouTransfers },
        { id: 'others', heading: uxs.settlementsGroupOthers, activeItems: otherTransfers },
      ]
    : [{ id: 'others', heading: null, activeItems: filteredTransfers }];

  const displaySections: Array<{
    id: TransferSectionId;
    heading: string | null;
    rows: DisplayTransferRow[];
  }> = [];

  for (const sec of candidateSections) {
    const settledInSec = visibleSettledItems.filter((it) => it.sectionId === sec.id);
    const mergedRows = mergeSectionRows(sec.activeItems, settledInSec);
    if (mergedRows.length > 0) {
      displaySections.push({
        id: sec.id,
        heading: sec.heading,
        rows: mergedRows,
      });
    }
  }

  const zeroCurrencyFormatted = formatMinorUnits(0, trip.baseCurrency, locale);

  const canonicalTripUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}#/t/${trip.id}`
      : `#/t/${trip.id}`;

  function buildShareableTripUrl(forMemberId: string): string {
    const member = fullMembers.find((m) => m.id === forMemberId);
    const isUnclaimed = Boolean(member && member.claimedByUids.length === 0);
    if (isUnclaimed) {
      return activeWorkspace?.inviteUrl ?? '';
    }
    return canonicalTripUrl;
  }

  function findTransferSlot(transfer: SettlementTransfer): {
    sectionId: TransferSectionId;
    slotIndex: number;
  } {
    const sectionId = resolveTransferSectionId(transfer, myMemberId);
    const sec = displaySections.find((s) => s.id === sectionId);
    if (!sec) {
      return { sectionId, slotIndex: 0 };
    }
    const idx = sec.rows.findIndex(
      (r) =>
        r.kind === 'active' &&
        r.transfer.fromMemberId === transfer.fromMemberId &&
        r.transfer.toMemberId === transfer.toMemberId,
    );
    return { sectionId, slotIndex: idx >= 0 ? idx : 0 };
  }

  function setSettledItemPaused(expenseId: string, paused: boolean, fromHover = false) {
    const now = Date.now();
    setRecentlySettled((prev) =>
      prev.map((it) => {
        if (it.expenseId !== expenseId || it.undoing || it.paused === paused) return it;
        if (paused && fromHover && now - it.createdAtMs < HOVER_MOUNT_GUARD_MS) {
          return it;
        }
        if (paused) {
          const elapsed = Math.max(0, now - it.startedAtMs);
          return {
            ...it,
            paused: true,
            remainingMs: Math.max(150, it.remainingMs - elapsed),
          };
        }
        return {
          ...it,
          paused: false,
          startedAtMs: now,
        };
      }),
    );
  }

  function handlePayClick(transfer: SettlementTransfer) {
    onSelectPayTransfer?.(transfer);
    setActivePayTransfer(transfer);
  }

  async function handleRemindShare(transfer: SettlementTransfer): Promise<CopyActionResult> {
    setErrorMsg(null);
    const fromName = resolveMemberName(transfer.fromMemberId);
    const toName = resolveMemberName(transfer.toMemberId);
    const formattedAmount = formatMinorUnits(transfer.amountMinor, trip.baseCurrency, locale);
    const url = buildShareableTripUrl(transfer.fromMemberId);
    const message = uxs.settlementRemindMessage(
      fromName,
      toName,
      formattedAmount,
      trip.name,
      url,
    );

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: trip.name,
          text: message,
        });
        return 'cancelled';
      } catch (err: unknown) {
        if (isAbortError(err)) {
          return 'cancelled';
        }
        // Fall back to clipboard copy on non-cancel share failures
      }
    }

    const copied = await copyTextWithFallback(message);
    if (copied) {
      return 'copied';
    }
    setErrorMsg(t.expensesErrorFallback);
    return 'failed';
  }

  async function handleModalMarkPaid(transfer: SettlementTransfer) {
    const key = `${transfer.fromMemberId}->${transfer.toMemberId}`;
    await settleAction.run(key, async ({ isCurrent }) => {
      setErrorMsg(null);
      const { sectionId, slotIndex } = findTransferSlot(transfer);
      const fromName = resolveMemberName(transfer.fromMemberId);
      const toName = resolveMemberName(transfer.toMemberId);
      const recorded = await recordSettlementTransfer(
        transfer,
        `${t.expensesSettlementPrefix}: ${fromName} → ${toName}`,
      );
      if (!isCurrent()) return;
      const now = Date.now();
      setActivePayTransfer(null);
      setRecentlySettled((prev) => [
        ...prev,
        {
          expenseId: recorded.id,
          recordedExpense: recorded,
          transfer,
          sectionId,
          slotIndex,
          createdAtMs: now,
          startedAtMs: now,
          remainingMs: IN_PLACE_SETTLEMENT_UNDO_MS,
          paused: false,
          undoing: false,
        },
      ]);
    });
  }

  async function handleSettleUp(
    transfer: SettlementTransfer,
    sectionId: TransferSectionId,
    slotIndex: number,
  ) {
    const key = `${transfer.fromMemberId}->${transfer.toMemberId}`;
    await settleAction.run(key, async ({ isCurrent }) => {
      setErrorMsg(null);
      try {
        const fromName = resolveMemberName(transfer.fromMemberId);
        const toName = resolveMemberName(transfer.toMemberId);
        const recorded = await recordSettlementTransfer(
          transfer,
          `${t.expensesSettlementPrefix}: ${fromName} → ${toName}`,
        );
        if (!isCurrent()) return;
        const now = Date.now();
        setActivePayTransfer((prev) =>
          prev &&
          prev.fromMemberId === transfer.fromMemberId &&
          prev.toMemberId === transfer.toMemberId
            ? null
            : prev,
        );
        setRecentlySettled((prev) => [
          ...prev,
          {
            expenseId: recorded.id,
            recordedExpense: recorded,
            transfer,
            sectionId,
            slotIndex,
            createdAtMs: now,
            startedAtMs: now,
            remainingMs: IN_PLACE_SETTLEMENT_UNDO_MS,
            paused: false,
            undoing: false,
          },
        ]);
      } catch (err: unknown) {
        if (isCurrent()) {
          setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
        }
      }
    });
  }

  async function handleUndoInPlace(item: RecentlySettledItem) {
    if (item.undoing) return;
    await undoAction.run(item.expenseId, async ({ isCurrent }) => {
      setErrorMsg(null);
      setRecentlySettled((prev) =>
        prev.map((it) =>
          it.expenseId === item.expenseId ? { ...it, undoing: true, paused: true } : it,
        ),
      );
      try {
        const latest =
          activeExpenses.find((e) => e.id === item.expenseId) ?? item.recordedExpense;
        await softDeleteExpense(latest);
        if (isCurrent()) {
          setRecentlySettled((prev) => prev.filter((it) => it.expenseId !== item.expenseId));
        }
      } catch (err: unknown) {
        if (isCurrent()) {
          setRecentlySettled((prev) =>
            prev.map((it) =>
              it.expenseId === item.expenseId ? { ...it, undoing: false, paused: false } : it,
            ),
          );
          setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
        }
      }
    });
  }

  function renderTransferRow(
    tr: SettlementTransfer,
    sectionId: TransferSectionId,
    slotIndex: number,
  ) {
    const key = `${tr.fromMemberId}->${tr.toMemberId}`;
    const fromName = resolveMemberName(tr.fromMemberId);
    const toName = resolveMemberName(tr.toMemberId);
    const isMyOutgoingPayment = Boolean(myMemberId && tr.fromMemberId === myMemberId);
    const isOwedToMe = Boolean(myMemberId && tr.toMemberId === myMemberId);

    // Strictly only Payer, Receiver, or Trip Admin can click Settle Up (disabled in read-only Demo)
    const canMarkSettled =
      !isReadOnlyDemo && (isMyOutgoingPayment || isOwedToMe || activeWorkspace!.isAdmin);
    const canRemind = !isReadOnlyDemo && isOwedToMe;
    const hasRowActions = isMyOutgoingPayment || canRemind || canMarkSettled;

    return (
      <div
        key={key}
        data-testid={`settlement-row-${tr.fromMemberId}-${tr.toMemberId}`}
        className="p-3.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-sm sm:text-base font-semibold break-words [overflow-wrap:anywhere]">
              {fromName} → {toName}
            </div>
            <div
              className={`text-sm font-bold tabular-nums ${
                isMyOutgoingPayment
                  ? 'text-[var(--rm-neg)]'
                  : isOwedToMe
                    ? 'text-[var(--rm-pos)]'
                    : 'text-[var(--rm-text)]'
              }`}
            >
              {isMyOutgoingPayment
                ? `\u2212${formatMinorUnits(tr.amountMinor, trip.baseCurrency, locale)}`
                : isOwedToMe
                  ? `+${formatMinorUnits(tr.amountMinor, trip.baseCurrency, locale)}`
                  : formatMinorUnits(tr.amountMinor, trip.baseCurrency, locale)}
            </div>
          </div>

          {hasRowActions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isMyOutgoingPayment && (
                <Button
                  variant="primary"
                  size="xs"
                  srContext={`${fromName} → ${toName}`}
                  disabled={settleAction.isBusy(key)}
                  data-testid={`pay-transfer-${tr.fromMemberId}-${tr.toMemberId}`}
                  onClick={() => handlePayClick(tr)}
                >
                  {t.balancesPayBtn}
                </Button>
              )}

              {canRemind && (
                <CopyButton
                  variant="soft"
                  size="xs"
                  srContext={fromName}
                  testId={`remind-transfer-${tr.fromMemberId}-${tr.toMemberId}`}
                  label={uxs.settlementRemindBtn}
                  copiedLabel={uxs.settlementRemindCopiedShort}
                  failedLabel={uxs.copyFailedLabel}
                  onCopy={() => handleRemindShare(tr)}
                />
              )}

              {canMarkSettled && (
                <Button
                  variant="subtle"
                  size="xs"
                  srContext={`${fromName} → ${toName}`}
                  data-testid={`settle-transfer-${tr.fromMemberId}-${tr.toMemberId}`}
                  busy={settleAction.isBusy(key)}
                  busyLabel={t.busySettlingLabel}
                  onClick={() => void handleSettleUp(tr, sectionId, slotIndex)}
                >
                  {t.balancesSettleUpBtn}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderSettledInPlaceRow(item: RecentlySettledItem) {
    const tr = item.transfer;
    const fromName = resolveMemberName(tr.fromMemberId);
    const toName = resolveMemberName(tr.toMemberId);

    return (
      <div
        key={`settled-${item.expenseId}`}
        data-testid={`settled-row-${tr.fromMemberId}-${tr.toMemberId}`}
        className="p-3.5 relative overflow-hidden bg-[var(--rm-subtle)]"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4">
          <div role="status" aria-live="polite" className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="w-[18px] h-[18px] rounded-full bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] inline-flex items-center justify-center shrink-0"
              >
                <CheckIcon className="w-3 h-3" strokeWidth={2.6} />
              </span>
              <span className="text-sm sm:text-base font-semibold text-[var(--rm-muted)] break-words [overflow-wrap:anywhere] min-w-0">
                {fromName} → {toName}
              </span>
            </div>
            <div className="pl-[26px] text-xs sm:text-sm tabular-nums text-[var(--rm-muted)]">
              <span className="line-through">
                {formatMinorUnits(tr.amountMinor, trip.baseCurrency, locale)}
              </span>
              {' · '}
              <span className="font-bold text-[var(--rm-pos)]">
                {uxs.settlementInPlaceDoneBadge}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondaryAccent"
              size="xs"
              busy={item.undoing || undoAction.isBusy(item.expenseId)}
              data-testid={`undo-settlement-${tr.fromMemberId}-${tr.toMemberId}`}
              onMouseEnter={() => setSettledItemPaused(item.expenseId, true, true)}
              onMouseLeave={(e) => {
                if (typeof document === 'undefined' || document.activeElement !== e.currentTarget) {
                  setSettledItemPaused(item.expenseId, false);
                }
              }}
              onFocus={() => setSettledItemPaused(item.expenseId, true, false)}
              onBlur={() => setSettledItemPaused(item.expenseId, false)}
              onClick={() => void handleUndoInPlace(item)}
              leftIcon={
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0"
                >
                  <path d="M3 7v6h6" />
                  <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
                </svg>
              }
              className="border-[var(--rm-primary)] hover:bg-[var(--rm-primary-soft)] sm:text-sm"
            >
              {uxs.settlementInPlaceUndoBtn}
            </Button>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--rm-track)] overflow-hidden"
        >
          <div
            data-paused={item.paused || item.undoing ? 'true' : 'false'}
            className="w-full h-full bg-[var(--rm-primary)] rm-settle-progress-bar"
          />
        </div>
      </div>
    );
  }

  return (
    <div data-testid="balances-view" className="w-full space-y-5">
      <div inert={Boolean(activePayTransfer)} className="space-y-5">
        {/* Header + Person Filter */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-base sm:text-lg font-semibold">{t.balancesHeading}</h2>
          <div className="w-full sm:w-64">
            <label
              htmlFor="balances-person-filter"
              className="block text-xs font-medium text-[var(--rm-muted)] mb-1"
            >
              {t.balancesFilterLabel}
            </label>
            <select
              id="balances-person-filter"
              data-testid="balances-person-filter"
              value={selectedPersonId}
              onChange={(e) => setSelectedPersonId(e.target.value)}
              className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            >
              <option value="all">{t.balancesFilterAll}</option>
              {displayableMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nickname}
                  {m.id === myMemberId ? ` (${t.balancesMeSuffix})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {errorMsg && (
          <Callout variant="danger" size="xs" className="font-medium">
            {errorMsg}
          </Callout>
        )}

        {/* Permanent Prompt in Vyrovnanie when owed money & missing banking details */}
        {showMissingPaymentPrompt && (
          <Callout
            variant="primary"
            size="xs"
            role="region"
            aria-label={uxs.missingPaymentBannerTitle(
              formatMinorUnits(allOwedToMeTotalMinor, trip.baseCurrency, locale),
            )}
            data-testid="balances-missing-payment-card"
            title={uxs.missingPaymentBannerTitle(
              formatMinorUnits(allOwedToMeTotalMinor, trip.baseCurrency, locale),
            )}
            actions={
              onOpenSettings ? (
                <Button
                  variant="primary"
                  size="xs"
                  data-testid="balances-missing-payment-cta"
                  onClick={() => onOpenSettings()}
                >
                  {uxs.missingPaymentBannerCta}
                </Button>
              ) : undefined
            }
          >
            {uxs.missingPaymentBannerBody}
          </Callout>
        )}

        {/* Personal Highlight KPI Strip */}
        {kpiSummary && kpiNetFormatted && kpiMemberId && (
          <section
            data-testid="balances-kpi-strip"
            aria-label={
              isOtherMemberKpi
                ? `${kpiMemberName}: ${t.balancesColBalance}`
                : t.balancesKpiMyBalance
            }
            className="grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            <div
              data-testid="kpi-my-balance"
              className="min-w-0 border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3.5 space-y-1"
            >
              <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {isOtherMemberKpi
                  ? `${kpiMemberName}: ${t.balancesColBalance}`
                  : t.balancesKpiMyBalance}
              </div>
              <div
                className={`text-lg sm:text-base md:text-lg lg:text-xl font-bold tabular-nums break-words [overflow-wrap:anywhere] ${kpiNetFormatted.colorClass}`}
              >
                {kpiNetFormatted.text}
              </div>
              <div className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {kpiSummary.netBalanceMinor > 0
                  ? isOtherMemberKpi
                    ? t.balancesKpiBalanceOwedToMember
                    : t.balancesKpiBalanceOwedToMe
                  : kpiSummary.netBalanceMinor < 0
                    ? isOtherMemberKpi
                      ? t.balancesKpiBalanceMemberOwes
                      : t.balancesKpiBalanceIOwe
                    : t.balancesKpiBalanceSettled}
              </div>
            </div>

            <div
              data-testid="kpi-my-spent"
              className="min-w-0 border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3.5 space-y-1"
            >
              <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {isOtherMemberKpi
                  ? `${kpiMemberName}: ${t.balancesColSpent}`
                  : t.balancesKpiMySpent}
              </div>
              <div className="text-lg sm:text-base md:text-lg lg:text-xl font-bold tabular-nums text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {formatMinorUnits(kpiSummary.spentTotalMinor, trip.baseCurrency, locale)}
              </div>
              <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
                {t.balancesKpiSpentBreakdownPrefix}:{' '}
                {formatMinorUnits(kpiSummary.spentSharedMinor, trip.baseCurrency, locale)} ·{' '}
                {t.expensesSoloLabel}:{' '}
                {formatMinorUnits(kpiSummary.spentSoloMinor, trip.baseCurrency, locale)}
              </div>
            </div>

            <div
              data-testid="kpi-my-paid"
              className="min-w-0 border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3.5 space-y-1"
            >
              <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {isOtherMemberKpi
                  ? `${kpiMemberName}: ${t.balancesColPaid}`
                  : t.balancesKpiMyPaid}
              </div>
              <div className="text-lg sm:text-base md:text-lg lg:text-xl font-bold tabular-nums text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {formatMinorUnits(kpiSummary.paidOutMinor, trip.baseCurrency, locale)}
              </div>
              <div className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {t.balancesKpiPaidSubtitle}
              </div>
            </div>
          </section>
        )}

        {/* W3 2-Column Desktop Grid (>= 1024px): Settlements on Left, Member Summary on Right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Post-Trip Min-Cash-Flow Settlements (Prioritized: You Owe -> Owed to You -> Others) */}
          <section
            data-testid="balances-settlements-section"
            aria-labelledby="balances-settlements-heading"
            className="lg:col-span-7 space-y-3 min-w-0"
          >
            <div className="lg:min-h-[2.75rem]">
              <h3 id="balances-settlements-heading" className="text-sm sm:text-base font-semibold">
                {t.balancesSettlementsHeading}
              </h3>
              <p className="text-xs text-[var(--rm-muted)]">{t.balancesSettlementsDesc}</p>
            </div>

            {displaySections.length > 0 && (
              <div className="space-y-4">
                {displaySections.map((sec) => (
                  <div
                    key={sec.id}
                    data-testid={`settlements-group-${sec.id}`}
                    className="space-y-1.5"
                  >
                    {sec.heading && (
                      <div className="px-1 text-xs font-semibold text-[var(--rm-muted)]">
                        {sec.heading}
                      </div>
                    )}
                    <div className="border border-[var(--rm-border)] rounded-lg overflow-hidden bg-[var(--rm-surface)] divide-y divide-[var(--rm-border)]">
                      {sec.rows.map((row, idx) =>
                        row.kind === 'active'
                          ? renderTransferRow(row.transfer, sec.id, idx)
                          : renderSettledInPlaceRow(row.item),
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {displaySections.length === 0 && (
              <div
                data-testid="balances-all-settled"
                className="border border-[var(--rm-border)] border-l-4 border-l-[var(--rm-primary)] rounded-lg bg-[var(--rm-surface)] p-4 text-sm font-medium text-[var(--rm-pos)] flex items-center gap-2.5 break-words [overflow-wrap:anywhere]"
              >
                <span
                  aria-hidden="true"
                  className="w-[18px] h-[18px] rounded-full bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] inline-flex items-center justify-center shrink-0"
                >
                  <CheckIcon className="w-3 h-3" strokeWidth={2.6} />
                </span>
                <span>
                  {selectedPersonId !== 'all'
                    ? `${resolveMemberName(selectedPersonId)}: ${t.balancesMemberSettledMsg} (${zeroCurrencyFormatted}).`
                    : `${t.balancesAllSettledMsg} (${zeroCurrencyFormatted}).`}
                </span>
              </div>
            )}
          </section>

          {/* Member Summary Section */}
          <section
            data-testid="balances-members-section"
            aria-labelledby="balances-members-heading"
            className="lg:col-span-5 space-y-3 min-w-0"
          >
            <div className="lg:min-h-[2.75rem]">
              <h3 id="balances-members-heading" className="text-sm sm:text-base font-semibold">
                {t.balancesMembersHeading}
              </h3>
            </div>
            <div className="border border-[var(--rm-border)] rounded-lg bg-[var(--rm-surface)] divide-y divide-[var(--rm-border)]">
              {visibleMembers.map((member) => {
                const summary = report.byMember[member.id];
                const netMinor = summary?.netBalanceMinor ?? 0;
                const spentTotal = summary?.spentTotalMinor ?? 0;
                const spentShared = summary?.spentSharedMinor ?? 0;
                const spentSolo = summary?.spentSoloMinor ?? 0;
                const paidOut = summary?.paidOutMinor ?? 0;
                const netFmt = formatSignedNet(netMinor, trip.baseCurrency, locale);

                return (
                  <div
                    key={member.id}
                    data-testid={`member-balance-${member.id}`}
                    className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5 items-start"
                  >
                    <div className="min-w-0 font-semibold text-sm sm:text-base break-words [overflow-wrap:anywhere]">
                      {member.nickname}
                      {member.id === myMemberId && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs font-semibold">
                          {t.balancesMeSuffix}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 text-xs sm:text-sm tabular-nums sm:text-right break-words [overflow-wrap:anywhere]">
                      <span className="text-[var(--rm-muted)]">{t.balancesColBalance}: </span>
                      <span className={`font-bold ${netFmt.colorClass}`}>{netFmt.text}</span>
                    </div>

                    <div className="min-w-0 text-xs sm:text-sm tabular-nums break-words [overflow-wrap:anywhere]">
                      <div>
                        <span className="text-[var(--rm-muted)]">{t.balancesColSpent}: </span>
                        <span className="font-semibold">
                          {formatMinorUnits(spentTotal, trip.baseCurrency, locale)}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--rm-muted)]">
                        {t.balancesKpiSpentBreakdownPrefix}:{' '}
                        {formatMinorUnits(spentShared, trip.baseCurrency, locale)} ·{' '}
                        {t.expensesSoloLabel}:{' '}
                        {formatMinorUnits(spentSolo, trip.baseCurrency, locale)}
                      </div>
                    </div>

                    <div className="min-w-0 text-xs sm:text-sm tabular-nums sm:text-right break-words [overflow-wrap:anywhere]">
                      <span className="text-[var(--rm-muted)]">{t.balancesColPaid}: </span>
                      <span className="font-semibold">
                        {formatMinorUnits(paidOut, trip.baseCurrency, locale)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      {activePayTransfer && (() => {
        const recipientId = activePayTransfer.toMemberId;
        const recipientMember = fullMembers.find((m) => m.id === recipientId);
        const recipientIsClaimed = Boolean(
          recipientMember && recipientMember.claimedByUids.length > 0,
        );
        const rawRecipientProfile =
          !isForbiddenObjectKey(recipientId) &&
          Object.prototype.hasOwnProperty.call(paymentProfiles, recipientId)
            ? paymentProfiles[recipientId]
            : undefined;
        const effectiveRecipientProfile =
          rawRecipientProfile?.configuredByOwner === true ? rawRecipientProfile : undefined;

        return (
          <PaymentModal
            key={`${activePayTransfer.fromMemberId}->${activePayTransfer.toMemberId}`}
            transfer={activePayTransfer}
            fromMemberName={
              fullMembers.find((m) => m.id === activePayTransfer.fromMemberId)?.nickname ?? ''
            }
            toMemberName={
              fullMembers.find((m) => m.id === activePayTransfer.toMemberId)?.nickname ?? ''
            }
            tripName={trip.name}
            baseCurrency={trip.baseCurrency}
            recipientProfile={effectiveRecipientProfile}
            recipientIsClaimed={recipientIsClaimed}
            isRecipientMe={Boolean(myMemberId && activePayTransfer.toMemberId === myMemberId)}
            isReadOnlyDemo={isReadOnlyDemo}
            isOnline={isOnline}
            isReloadDisabled={isReloadDisabled}
            tripShareUrl={canonicalTripUrl}
            inviteUrl={activeWorkspace.inviteUrl}
            onClose={() => setActivePayTransfer(null)}
            onMarkPaid={handleModalMarkPaid}
            onOpenSettings={onOpenSettings}
            onReloadApp={onReloadApp}
          />
        );
      })()}
    </div>
  );
}
