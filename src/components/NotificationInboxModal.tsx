import { useEffect, useRef, useState } from 'react';
import { formatMinorUnits } from '../domain/math';
import type { Locale } from '../domain/types';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useI18n } from '../i18n/I18nContext';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import type { ResolvedInboxItem } from '../sync/SyncContext';
import type { AdminTripCreationRequest } from '../sync/types';
import { BellIcon, Button, Callout, InlineConfirm, ModalSheet, SpinnerIcon } from './ui';

export interface NotificationInboxModalProps {
  items: readonly ResolvedInboxItem[];
  unreadCount: number;
  isPlatformAdmin: boolean;
  adminPendingRequests: readonly AdminTripCreationRequest[];
  pushEnabled: boolean;
  hasUnsavedExpenseDraft?: () => boolean;
  onMarkItemRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onClearHistory: () => Promise<void>;
  onNavigateToTrip: (tripId: string, expenseId: string | null) => void;
  onOpenAdminQueue: () => void;
  onOpenPushSettings: () => void;
  onClose: () => void;
}

function formatInboxTimestamp(iso: string, locale: Locale): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hhmm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (isSameDay) {
    return hhmm;
  }
  const localeTag = locale === 'cs' ? 'cs-CZ' : locale === 'en' ? 'en-GB' : 'sk-SK';
  try {
    const dayMonth = new Intl.DateTimeFormat(localeTag, {
      day: 'numeric',
      month: 'numeric',
    }).format(date);
    return `${dayMonth} · ${hhmm}`;
  } catch {
    return hhmm;
  }
}

let inFlightModalHistoryBacks = 0;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(
    'popstate',
    () => {
      if (inFlightModalHistoryBacks > 0) {
        inFlightModalHistoryBacks -= 1;
      }
    },
    true,
  );
}

export function NotificationInboxModal({
  items,
  unreadCount,
  isPlatformAdmin,
  adminPendingRequests,
  pushEnabled,
  hasUnsavedExpenseDraft,
  onMarkItemRead,
  onMarkAllRead,
  onClearHistory,
  onNavigateToTrip,
  onOpenAdminQueue,
  onOpenPushSettings,
  onClose,
}: NotificationInboxModalProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelDiscardDraftBtnRef = useRef<HTMLButtonElement | null>(null);
  const suppressRestoreFocusRef = useRef<boolean>(false);
  const pushedHistoryRef = useRef<boolean>(false);
  const ignoreInheritedBackPopsRef = useRef<number>(0);
  const pendingPostPopActionRef = useRef<(() => void) | null>(null);
  const pendingPostPopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef<() => void>(onClose);
  onCloseRef.current = onClose;

  const [unavailableNotice, setUnavailableNotice] = useState<string | null>(null);
  const [navigatingItemId, setNavigatingItemId] = useState<string | null>(null);
  const navigatingRef = useRef(false);
  const markAllReadAction = useAsyncAction();
  const [pendingDraftNavTarget, setPendingDraftNavTarget] = useState<{
    itemId: string;
    tripId: string;
    expenseId: string | null;
  } | null>(null);

  function requestClose() {
    onCloseRef.current();
    if (
      pushedHistoryRef.current &&
      typeof window !== 'undefined' &&
      (window.history?.state as { rmInboxModal?: unknown } | null)?.rmInboxModal === true
    ) {
      pushedHistoryRef.current = false;
      inFlightModalHistoryBacks += 1;
      setTimeout(() => {
        if (inFlightModalHistoryBacks > 0) {
          inFlightModalHistoryBacks = 0;
        }
      }, 250);
      try {
        window.history.back();
      } catch {
        if (inFlightModalHistoryBacks > 0) {
          inFlightModalHistoryBacks -= 1;
        }
      }
    }
  }

  function closeModalAndNavigate(navigateFn: () => void) {
    suppressRestoreFocusRef.current = true;
    if (
      pushedHistoryRef.current &&
      typeof window !== 'undefined' &&
      typeof window.history?.back === 'function' &&
      (window.history.state as { rmInboxModal?: unknown } | null)?.rmInboxModal === true
    ) {
      pushedHistoryRef.current = false;
      let executed = false;
      const runOnce = () => {
        if (executed) return;
        executed = true;
        if (pendingPostPopTimerRef.current !== null) {
          clearTimeout(pendingPostPopTimerRef.current);
          pendingPostPopTimerRef.current = null;
        }
        pendingPostPopActionRef.current = null;
        onCloseRef.current();
        navigateFn();
      };
      pendingPostPopActionRef.current = runOnce;
      pendingPostPopTimerRef.current = setTimeout(runOnce, 40);
      try {
        window.history.back();
        return;
      } catch {
        runOnce();
        return;
      }
    }
    pushedHistoryRef.current = false;
    onCloseRef.current();
    navigateFn();
  }

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
      ignoreInheritedBackPopsRef.current = inFlightModalHistoryBacks;
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      if (currentState.rmInboxModal !== true || ignoreInheritedBackPopsRef.current > 0) {
        try {
          window.history.pushState({ ...currentState, rmInboxModal: true }, '');
        } catch {
          // Ignore pushState errors in restricted contexts
        }
      }
      pushedHistoryRef.current = true;
    }

    const handlePopState = () => {
      if (ignoreInheritedBackPopsRef.current > 0 && !pendingPostPopActionRef.current) {
        ignoreInheritedBackPopsRef.current -= 1;
        return;
      }
      pushedHistoryRef.current = false;
      if (pendingPostPopTimerRef.current !== null) {
        clearTimeout(pendingPostPopTimerRef.current);
        pendingPostPopTimerRef.current = null;
      }
      const postPop = pendingPostPopActionRef.current;
      if (postPop) {
        pendingPostPopActionRef.current = null;
        postPop();
        return;
      }
      onCloseRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (pendingPostPopTimerRef.current !== null) {
        clearTimeout(pendingPostPopTimerRef.current);
        pendingPostPopTimerRef.current = null;
      }
    };
  }, []);

  function formatItemHeadline(item: ResolvedInboxItem): string {
    if (item.kind === 'trip_approved') {
      if (item.hideAmounts || !item.tripName) {
        return uxs.inboxTripApprovedGeneric;
      }
      return uxs.inboxTripApprovedTitle(item.tripName);
    }

    if (item.hideAmounts) {
      return uxs.inboxExpenseGenericActivity('');
    }

    if (item.isDeletedExpense) {
      return uxs.inboxExpenseDeletedLabel(item.tripName ?? '');
    }

    const formattedAmount =
      typeof item.amountMinor === 'number' && item.currency
        ? formatMinorUnits(item.amountMinor, item.currency, locale)
        : '';

    if (item.isSettlement || item.actionHint === 'settlement_recorded') {
      if (item.actorNickname && formattedAmount) {
        return uxs.inboxItemSettlementRecorded(item.actorNickname, formattedAmount);
      }
      if (item.expenseDescription && formattedAmount) {
        return uxs.inboxItemFallbackExpense(item.expenseDescription, formattedAmount);
      }
    }

    if (item.actorNickname && item.expenseDescription && formattedAmount) {
      if (item.actionHint === 'expense_updated') {
        return uxs.inboxItemExpenseUpdated(
          item.actorNickname,
          item.expenseDescription,
          formattedAmount,
        );
      }
      if (item.actionHint === 'expense_restored') {
        return uxs.inboxItemExpenseRestored(
          item.actorNickname,
          item.expenseDescription,
          formattedAmount,
        );
      }
      return uxs.inboxItemExpenseAdded(
        item.actorNickname,
        item.expenseDescription,
        formattedAmount,
      );
    }

    if (item.expenseDescription && formattedAmount) {
      return uxs.inboxItemFallbackExpense(item.expenseDescription, formattedAmount);
    }

    return uxs.inboxExpenseGenericActivity(item.tripName ?? '');
  }

  async function handleSelectRow(item: ResolvedInboxItem) {
    if (navigatingRef.current) return;
    navigatingRef.current = true;
    setNavigatingItemId(item.id);
    setUnavailableNotice(null);
    try {
      if (item.isTripUnavailable || !item.tripId) {
        await onMarkItemRead(item.id);
        setUnavailableNotice(uxs.inboxTripUnavailableNotice);
        return;
      }
      const targetTripId = item.tripId;
      const targetExpenseId =
        item.kind === 'expense' && !item.isDeletedExpense ? (item.expenseId ?? null) : null;
      if (hasUnsavedExpenseDraft?.()) {
        setPendingDraftNavTarget({
          itemId: item.id,
          tripId: targetTripId,
          expenseId: targetExpenseId,
        });
        queueMicrotask(() => {
          cancelDiscardDraftBtnRef.current?.focus();
        });
        return;
      }
      await onMarkItemRead(item.id);
      closeModalAndNavigate(() => {
        onNavigateToTrip(targetTripId, targetExpenseId);
      });
    } finally {
      navigatingRef.current = false;
      setNavigatingItemId(null);
    }
  }

  const showPinnedAdmin = isPlatformAdmin && adminPendingRequests.length > 0;
  const hasPinnedNotice = Boolean(pendingDraftNavTarget || unavailableNotice);

  return (
    <ModalSheet
      title={uxs.inboxModalTitle}
      titleIcon={<BellIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />}
      titleId="notification-inbox-title"
      closeLabel={uxs.stageCloseBtn}
      closeButtonText={uxs.stageCloseBtn}
      closeTestId="inbox-close-btn"
      closeButtonRef={closeBtnRef}
      dialogTestId="notification-inbox-modal"
      maxWidthClass="max-w-lg"
      bodyClassName="space-y-3"
      footerClassName="bg-[var(--rm-subtle)] space-y-2.5"
      suppressFocusRestoreRef={suppressRestoreFocusRef}
      onClose={requestClose}
      pinnedBanner={
        hasPinnedNotice ? (
          <div className="space-y-2">
            {pendingDraftNavTarget && (
              <Callout
                variant="warning"
                size="xs"
                role="alert"
                data-testid="inbox-discard-draft-confirm"
                actions={
                  <>
                    <Button
                      variant="dangerConfirm"
                      size="xs"
                      data-testid="inbox-confirm-discard-draft-btn"
                      onClick={() => {
                        const target = pendingDraftNavTarget;
                        setPendingDraftNavTarget(null);
                        void onMarkItemRead(target.itemId);
                        closeModalAndNavigate(() => {
                          onNavigateToTrip(target.tripId, target.expenseId);
                        });
                      }}
                    >
                      {uxs.inboxDiscardDraftConfirmBtn}
                    </Button>
                    <Button
                      ref={cancelDiscardDraftBtnRef}
                      variant="secondary"
                      size="xs"
                      data-testid="inbox-cancel-discard-draft-btn"
                      onClick={() => {
                        setPendingDraftNavTarget(null);
                        queueMicrotask(() => {
                          closeBtnRef.current?.focus();
                        });
                      }}
                    >
                      {t.homeCancel}
                    </Button>
                  </>
                }
              >
                <span className="font-semibold">{uxs.inboxDiscardDraftPrompt}</span>
              </Callout>
            )}

            {unavailableNotice && (
              <Callout
                variant="warning"
                size="xs"
                role="status"
                data-testid="inbox-unavailable-notice"
              >
                <span className="font-semibold">{unavailableNotice}</span>
              </Callout>
            )}
          </div>
        ) : undefined
      }
      footer={
        items.length > 0 ? (
          <InlineConfirm
            triggerLabel={uxs.inboxClearHistoryBtn}
            triggerVariant="secondary"
            triggerTestId="inbox-clear-history-btn"
            confirmMessage={uxs.inboxConfirmClearPrompt}
            confirmLabel={uxs.inboxConfirmClearBtn}
            confirmTestId="inbox-confirm-clear-btn"
            cancelLabel={t.homeCancel}
            cancelTestId="inbox-cancel-clear-btn"
            tone="danger"
            focusAfterConfirmRef={closeBtnRef}
            onConfirm={onClearHistory}
            extraTriggerSlot={
              <Button
                variant="secondary"
                size="sm"
                busy={markAllReadAction.isBusy}
                disabled={unreadCount === 0}
                data-testid="inbox-mark-all-read-btn"
                onClick={() => {
                  void markAllReadAction.run(async () => {
                    await onMarkAllRead();
                    queueMicrotask(() => {
                      closeBtnRef.current?.focus();
                    });
                  });
                }}
              >
                {uxs.inboxMarkAllReadBtn}
              </Button>
            }
          />
        ) : undefined
      }
    >
      {/* Pinned Live Platform Admin Queue (excluded from Mark all read) */}
      {showPinnedAdmin && (
        <Callout
          variant="warning"
          size="xs"
          data-testid="inbox-pinned-admin-section"
          title={uxs.inboxPinnedAdminHeading(adminPendingRequests.length)}
          actions={
            <Button
              variant="secondary"
              size="xs"
              fullWidth
              data-testid="inbox-open-admin-queue-btn"
              onClick={() => {
                closeModalAndNavigate(onOpenAdminQueue);
              }}
            >
              {uxs.inboxPinnedAdminOpenCta}
            </Button>
          }
        >
          <ul className="space-y-1 text-xs list-none p-0 m-0">
            {adminPendingRequests.slice(0, 3).map((req) => (
              <li key={req.id} className="font-medium break-words [overflow-wrap:anywhere]">
                {req.tripName} ({req.baseCurrency}) — {req.requesterDisplayName}
              </li>
            ))}
          </ul>
        </Callout>
      )}

      {/* Notification Items List */}
      {items.length === 0 ? (
        <div
          data-testid="inbox-empty-state"
          className="p-4 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-center space-y-1.5"
        >
          <p className="text-sm font-semibold text-[var(--rm-text)]">{uxs.inboxEmptyTitle}</p>
          <p className="text-xs text-[var(--rm-muted)] break-words">{uxs.inboxEmptyBody}</p>
        </div>
      ) : (
        <ul data-testid="inbox-items-list" className="space-y-2 list-none p-0 m-0">
          {items.map((item) => {
            const headline = formatItemHeadline(item);
            const timestamp = formatInboxTimestamp(item.receivedAtIso, locale);
            const isItemBusy = navigatingItemId === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  data-testid={`inbox-item-${item.id}`}
                  aria-busy={isItemBusy || undefined}
                  aria-disabled={isItemBusy ? 'true' : undefined}
                  disabled={navigatingItemId !== null && !isItemBusy}
                  onClick={() => void handleSelectRow(item)}
                  className={`w-full min-h-[44px] min-w-[44px] px-3 py-2.5 rounded-lg border text-left flex flex-col gap-1 [&:not(:disabled):not([aria-disabled=true])]:cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:cursor-not-allowed ${
                    !item.read
                      ? 'border-[var(--rm-primary)] border-l-4 bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold'
                      : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-subtle)]'
                  }`}
                >
                  <div className="w-full flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {isItemBusy && <SpinnerIcon className="w-3.5 h-3.5 shrink-0" />}
                      {!item.read && (
                        <span
                          data-testid="inbox-item-unread-pill"
                          className="shrink-0 text-xs leading-4 px-1.5 py-0.5 rounded bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] font-bold"
                        >
                          {uxs.inboxUnreadBadge}
                        </span>
                      )}
                      {item.tripName && !item.hideAmounts && (
                        <span
                          className={`text-xs font-semibold truncate ${
                            !item.read ? 'text-[var(--rm-primary-soft-fg)]' : 'text-[var(--rm-muted)]'
                          }`}
                        >
                          {item.tripName}
                        </span>
                      )}
                    </div>
                    {timestamp && (
                      <span
                        className={`text-xs tabular-nums shrink-0 ${
                          !item.read ? 'text-[var(--rm-primary-soft-fg)]' : 'text-[var(--rm-muted)]'
                        }`}
                      >
                        {timestamp}
                      </span>
                    )}
                  </div>
                  <span className="text-xs sm:text-sm break-words [overflow-wrap:anywhere]">
                    {headline}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Optional Push Enable Shortcut when push is off */}
      {!pushEnabled && (
        <Callout
          variant="neutral"
          size="xs"
          data-testid="inbox-push-callout"
          actions={
            <Button
              variant="secondary"
              size="xs"
              data-testid="inbox-enable-push-shortcut"
              onClick={() => {
                closeModalAndNavigate(onOpenPushSettings);
              }}
            >
              {uxs.inboxEnablePushCta}
            </Button>
          }
        >
          <span className="text-[var(--rm-muted)]">{uxs.inboxEnablePushHint}</span>
        </Callout>
      )}
    </ModalSheet>
  );
}
