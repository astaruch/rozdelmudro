import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AdminApprovalQueueCard } from '../components/account/AdminApprovalQueueCard';
import { ProfileIdentityCard } from '../components/account/ProfileIdentityCard';
import { FxOverridePanel } from '../components/expense/FxOverridePanel';
import { AppStatusBanners } from '../components/home/AppStatusBanners';
import { CreateTripPanel } from '../components/home/CreateTripPanel';
import { SyncStatusBar } from '../components/home/SyncStatusBar';
import { TripHydrationCard } from '../components/home/TripHydrationCard';
import { NotificationInboxModal } from '../components/NotificationInboxModal';
import { TripAdminCard } from '../components/trip/TripAdminCard';
import { TripInviteCard } from '../components/trip/TripInviteCard';
import { Button, CopyButton, InlineConfirm, RefreshIcon, SelectableRow } from '../components/ui';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../hooks/useDelayedFlag';
import { I18nProvider } from '../i18n/I18nContext';
import type { ResolvedInboxItem } from '../sync/SyncContext';
import type { AdminTripCreationRequest, SyncAccountStatus } from '../sync/types';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Branch 3 Commit 6 — Async-Control Behavioral Contract Suite', () => {
  it('enforces D2-A focus retention, Enter/Space/click suppression, reduced-motion dots, and safe cleanup on Button, SelectableRow, InlineConfirm, and CopyButton', async () => {
    const submitSpy = vi.fn();
    const rowSpy = vi.fn();
    const confirmDeferred = createDeferred<void>();
    const confirmSpy = vi.fn(() => confirmDeferred.promise);
    const copyDeferred = createDeferred<'copied'>();
    const copySpy = vi.fn(() => copyDeferred.promise);

    function PrimitiveHarness() {
      const [submitting, setSubmitting] = useState(false);
      const [rowBusy, setRowBusy] = useState(false);
      return (
        <I18nProvider initialLocale="en">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (submitting) return;
              submitSpy();
              setSubmitting(true);
            }}
          >
            <input data-testid="contract-input" defaultValue="Dinner" />
            <Button
              type="submit"
              variant="primary"
              busy={submitting}
              busyLabel="Saving…"
              data-testid="contract-submit"
            >
              Save
            </Button>
            <Button
              size="icon"
              variant="secondary"
              busy={submitting}
              aria-label="Refresh"
              data-testid="contract-icon"
            >
              <RefreshIcon data-testid="contract-icon-svg" />
            </Button>
          </form>

          <SelectableRow
            title="Dolomites 2026"
            showChevron
            busy={rowBusy}
            testId="contract-row"
            onClick={() => {
              rowSpy();
              setRowBusy(true);
            }}
          />

          <InlineConfirm
            triggerLabel="Remove item"
            confirmMessage="Confirm removal?"
            confirmLabel="Yes, remove"
            cancelLabel="Cancel"
            confirmTestId="contract-ic-confirm"
            onConfirm={confirmSpy}
          />

          <CopyButton
            label="Share link"
            copiedLabel="Shared"
            testId="contract-copy"
            onCopy={copySpy}
          />
        </I18nProvider>
      );
    }

    const { unmount } = render(<PrimitiveHarness />);

    // 1. Button retains focus across idle -> busy, suppresses click/Enter/Space, renders reduced-motion dots
    const submitBtn = screen.getByTestId('contract-submit');
    submitBtn.focus();
    expect(document.activeElement).toBe(submitBtn);
    fireEvent.click(submitBtn);
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(submitBtn);
    expect(submitBtn).not.toBeDisabled();
    expect(submitBtn).toHaveAttribute('aria-disabled', 'true');
    expect(submitBtn).toHaveAttribute('aria-busy', 'true');
    expect(submitBtn.querySelector('.rm-spinner-dots')).not.toBeNull();

    // Repeated click, Enter, Space, and form submit while busy are all suppressed
    fireEvent.click(submitBtn);
    fireEvent.keyDown(submitBtn, { key: 'Enter' });
    fireEvent.keyDown(submitBtn, { key: ' ' });
    fireEvent.submit(screen.getByTestId('contract-input').closest('form')!);
    expect(submitSpy).toHaveBeenCalledTimes(1);

    // Icon button swaps in-place without side-by-side overflow
    const iconBtn = screen.getByTestId('contract-icon');
    expect(iconBtn).toHaveAttribute('aria-busy', 'true');
    expect(iconBtn).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('contract-icon-svg').closest('[aria-hidden="true"]')).not.toBeNull();

    // 2. SelectableRow retains focus, swaps trailing chevron to spinner, suppresses duplicate triggers
    const rowBtn = screen.getByTestId('contract-row');
    rowBtn.focus();
    fireEvent.click(rowBtn);
    expect(rowSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(rowBtn);
    expect(rowBtn).toHaveAttribute('aria-busy', 'true');
    expect(rowBtn).toHaveAttribute('aria-disabled', 'true');
    expect(rowBtn.querySelector('.rm-spin')).not.toBeNull();
    fireEvent.click(rowBtn);
    fireEvent.keyDown(rowBtn, { key: 'Enter' });
    expect(rowSpy).toHaveBeenCalledTimes(1);

    // 3. InlineConfirm and CopyButton block synchronous same-tick double-taps via ref locks
    fireEvent.click(screen.getByRole('button', { name: 'Remove item' }));
    const confirmBtn = screen.getByTestId('contract-ic-confirm');
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    const copyBtn = screen.getByTestId('contract-copy');
    fireEvent.click(copyBtn);
    fireEvent.click(copyBtn);
    expect(copySpy).toHaveBeenCalledTimes(1);

    // 4. Clean unmount while deferred promises are still pending
    unmount();
    await act(async () => {
      confirmDeferred.resolve();
      copyDeferred.resolve('copied');
    });
  });

  it('AdminApprovalQueueCard spins only the clicked action with localized busyLabel (zero literal ellipsis), disables siblings, and blocks double-taps', async () => {
    const refreshDeferred = createDeferred<void>();
    const reviewDeferred = createDeferred<void>();
    const onRefresh = vi.fn(() => refreshDeferred.promise);
    const onReview = vi.fn(() => reviewDeferred.promise);

    const requests: AdminTripCreationRequest[] = [
      {
        id: 'req_1',
        requesterUid: 'uid_req_1',
        requesterDisplayName: 'Jana',
        requesterEmail: 'user@example.com',
        requesterEmailVerified: true,
        tripName: 'Tatry 2026',
        baseCurrency: 'EUR',
        creatorNickname: 'Jana',
        initialMemberNames: ['Peter'],
        contextTripId: 'trip_ctx_1',
        contextTripName: 'Alpy',
        status: 'pending',
        createdAtIso: '2026-12-18T10:00:00.000Z',
        updatedAtIso: '2026-12-18T10:00:00.000Z',
      },
      {
        id: 'req_2',
        requesterUid: 'uid_req_2',
        requesterDisplayName: 'Marek',
        requesterEmail: 'test@example.com',
        requesterEmailVerified: true,
        tripName: 'Praha',
        baseCurrency: 'CZK',
        creatorNickname: 'Marek',
        initialMemberNames: [],
        contextTripId: 'trip_ctx_1',
        contextTripName: 'Alpy',
        status: 'pending',
        createdAtIso: '2026-12-18T11:00:00.000Z',
        updatedAtIso: '2026-12-18T11:00:00.000Z',
      },
    ];

    render(
      <I18nProvider initialLocale="sk">
        <AdminApprovalQueueCard
          cardRef={createRef<HTMLDivElement>()}
          requests={requests}
          onRefreshRequests={onRefresh}
          onReviewRequest={onReview}
        />
      </I18nProvider>,
    );

    // Refresh button spins via Button busy & blocks same-tick double click
    const refreshBtn = screen.getByTestId('admin-refresh-requests-btn');
    refreshBtn.focus();
    fireEvent.click(refreshBtn);
    fireEvent.click(refreshBtn);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(refreshBtn);
    expect(refreshBtn).toHaveAttribute('aria-busy', 'true');
    expect(refreshBtn).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      refreshDeferred.resolve();
    });
    await waitFor(() => {
      expect(refreshBtn).not.toHaveAttribute('aria-busy', 'true');
    });

    // Approving req_1 spins ONLY req_1 approve with localized label (no literal '…') and disables siblings
    const approve1 = screen.getByTestId('admin-approve-request-req_1');
    const reject1 = screen.getByTestId('admin-reject-request-req_1');
    const approve2 = screen.getByTestId('admin-approve-request-req_2');

    approve1.focus();
    fireEvent.click(approve1);
    fireEvent.click(approve1);
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(approve1);
    expect(approve1).toHaveAttribute('aria-busy', 'true');
    expect(approve1).toHaveAttribute('aria-disabled', 'true');
    expect(approve1).toHaveTextContent(/Schvaľujem…/);
    expect(approve1.textContent?.trim()).not.toBe('…');

    expect(reject1).toBeDisabled();
    expect(reject1).not.toHaveAttribute('aria-busy', 'true');
    expect(approve2).toBeDisabled();
    expect(approve2).not.toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      reviewDeferred.resolve();
    });
    await waitFor(() => {
      expect(approve1).not.toHaveAttribute('aria-busy', 'true');
    });
  });

  it('ProfileIdentityCard and AppStatusBanners split merge and verification busy states so only the clicked button spins', async () => {
    const mergeDeferred = createDeferred<void>();
    const verifyDeferred = createDeferred<SyncAccountStatus>();
    const onCompleteTransfer = vi.fn(() => mergeDeferred.promise);
    const onRefreshVerification = vi.fn(() => verifyDeferred.promise);

    const unverifiedAccount: SyncAccountStatus = {
      uid: 'uid_contract_1',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Eva',
      email: 'user@example.com',
      emailVerified: false,
    };

    const pendingTransfer = {
      guestUid: 'uid_guest_1',
      prevIdToken: 'synthetic-guest-token',
      capturedAtMs: Date.now(),
      guestTrips: [
        {
          tripId: 'trip_guest_1',
          tripName: 'Krakow',
          baseCurrency: 'EUR' as const,
          myNickname: 'Eva',
        },
      ],
      isTokenExpired: false,
    };

    render(
      <I18nProvider initialLocale="en">
        <ProfileIdentityCard
          cardRef={createRef<HTMLDivElement>()}
          account={unverifiedAccount}
          supportsAccountLinking={true}
          installBrandName="RozdelMúdro"
          openedFromTripGate={false}
          pendingAnonymousTransfer={pendingTransfer}
          showEmailForm={false}
          authTab="signin"
          wipeResetCount={0}
          onSetShowEmailForm={vi.fn()}
          onSetAuthTab={vi.fn()}
          onUpdateGlobalDisplayName={vi.fn(async () => undefined)}
          onLinkEmailAccount={vi.fn(async () => unverifiedAccount)}
          onSignInEmailAccount={vi.fn(async () => ({
            account: unverifiedAccount,
            requiresMergeDecision: false,
          }))}
          onCompleteAnonymousTransfer={onCompleteTransfer}
          onSendEmailVerificationLink={vi.fn(async () => undefined)}
          onRefreshAccountVerification={onRefreshVerification}
          onSendPasswordReset={vi.fn(async () => undefined)}
          onMaybeTriggerGoalAutoReturn={vi.fn()}
          isNewTripGateOrigin={false}
        />
      </I18nProvider>,
    );

    // Clicking Merge Accept spins ONLY Accept while disabling Discard
    const acceptBtn = screen.getByTestId('merge-consent-accept-btn');
    const discardBtn = screen.getByTestId('merge-consent-discard-btn');
    acceptBtn.focus();
    fireEvent.click(acceptBtn);
    fireEvent.click(acceptBtn);
    expect(onCompleteTransfer).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(acceptBtn);
    expect(acceptBtn).toHaveAttribute('aria-busy', 'true');
    expect(acceptBtn).toHaveAttribute('aria-disabled', 'true');
    expect(discardBtn).toBeDisabled();
    expect(discardBtn).not.toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      mergeDeferred.resolve();
    });
    await waitFor(() => {
      expect(acceptBtn).not.toHaveAttribute('aria-busy', 'true');
    });

    // Clicking Check Verified spins ONLY Check while disabling Resend
    const checkBtn = screen.getByTestId('account-check-verification-btn');
    const resendBtn = screen.getByTestId('account-resend-verification-btn');
    checkBtn.focus();
    fireEvent.click(checkBtn);
    fireEvent.click(checkBtn);
    expect(onRefreshVerification).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(checkBtn);
    expect(checkBtn).toHaveAttribute('aria-busy', 'true');
    expect(resendBtn).toBeDisabled();
    expect(resendBtn).not.toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      verifyDeferred.resolve({ ...unverifiedAccount, emailVerified: true });
    });
    await waitFor(() => {
      expect(checkBtn).not.toHaveAttribute('aria-busy', 'true');
    });

    // AppStatusBanners split globalMergeAction ('discard' spins only Discard)
    render(
      <I18nProvider initialLocale="en">
        <AppStatusBanners
          route="home"
          activeTrip={null}
          hasPendingInvite={false}
          isReadOnlyDemo={false}
          showTopMissingPaymentBanner={false}
          showGuestWelcomeStrip={false}
          guestWelcomeName=""
          owedToMeTotalMinor={0}
          pendingAnonymousTransfer={pendingTransfer}
          globalMergeAction="discard"
          globalMergeError={null}
          autoReturnBanner={null}
          onDemoCreateOwnTrip={vi.fn()}
          onOpenMissingPaymentSetup={vi.fn()}
          onDismissMissingPaymentBanner={vi.fn()}
          onOpenProfileFromWelcome={vi.fn()}
          onDismissGuestWelcome={vi.fn()}
          onGlobalMergeDecision={vi.fn(async () => true)}
          onDismissAutoReturnBanner={vi.fn()}
        />
      </I18nProvider>,
    );

    const globalAccept = screen.getByTestId('global-merge-consent-accept-btn');
    const globalDiscard = screen.getByTestId('global-merge-consent-discard-btn');
    expect(globalDiscard).toHaveAttribute('aria-busy', 'true');
    expect(globalDiscard).toHaveAttribute('aria-disabled', 'true');
    expect(globalAccept).toBeDisabled();
    expect(globalAccept).not.toHaveAttribute('aria-busy', 'true');
  });

  it('CreateTripPanel, SyncStatusBar, and NotificationInboxModal lock busy actions, disable siblings, and block rapid double clicks', async () => {
    const createTripDeferred = createDeferred<void>();
    const onCreateSubmit = vi.fn((e: React.FormEvent) => {
      e.preventDefault();
      return createTripDeferred.promise;
    });

    const verifiedAdmin: SyncAccountStatus = {
      uid: 'uid_admin_1',
      isAnonymous: false,
      linkedProvider: 'email',
      displayName: 'Admin',
      email: 'user@example.com',
      emailVerified: true,
      isPlatformAdmin: true,
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <CreateTripPanel
          brandTitle="RozdelMúdro"
          account={verifiedAdmin}
          visibleTripsCount={1}
          openPendingRequestsCount={0}
          newTripName="Vysoke Tatry"
          newTripCurrency="EUR"
          newTripCreator="Admin"
          newTripMembers="Jana"
          createTripError={null}
          isCreatingTrip={true}
          stageVerifyAction={null}
          stageVerifyNotice={null}
          stageVerifyError={null}
          onChangeTripName={vi.fn()}
          onChangeTripCurrency={vi.fn()}
          onChangeTripCreator={vi.fn()}
          onChangeTripMembers={vi.fn()}
          onSubmitCreateTrip={onCreateSubmit}
          onCancelCreateTrip={vi.fn()}
          onClosePanel={vi.fn()}
          onOpenAccount={vi.fn()}
          onSwitchToPasteInvite={vi.fn()}
          onOpenDemoTrip={vi.fn()}
          onStageCheckVerified={vi.fn(async () => undefined)}
          onStageResendVerification={vi.fn(async () => undefined)}
        />
        <SyncStatusBar
          conflictsCount={0}
          isOnline={true}
          isSyncing={true}
          queuedCount={2}
          lastSyncLabel="12:00"
          manualSyncFeedback={null}
          hasAccountUid={true}
          onOpenConflictModal={vi.fn()}
          onSyncNow={vi.fn(async () => undefined)}
          onManualSyncNow={vi.fn(async () => undefined)}
        />
      </I18nProvider>,
    );

    const submitCreateBtn = screen.getByTestId('submit-create-trip');
    expect(submitCreateBtn).toHaveAttribute('type', 'submit');
    expect(submitCreateBtn).toHaveAttribute('aria-busy', 'true');
    expect(submitCreateBtn).toHaveAttribute('aria-disabled', 'true');
    expect(submitCreateBtn).not.toBeDisabled();
    fireEvent.click(submitCreateBtn);
    expect(onCreateSubmit).not.toHaveBeenCalled();

    const syncNowBtn = screen.getByTestId('sync-now-btn');
    expect(syncNowBtn).toHaveAttribute('aria-busy', 'true');
    expect(syncNowBtn).toHaveAttribute('aria-disabled', 'true');
    expect(syncNowBtn).not.toBeDisabled();

    // R-07: manual-sync-btn (queuedCount === 0) retains focus via aria-disabled, renders reduced-motion 3-dot SpinnerIcon, and suppresses busy clicks
    const onManualSync = vi.fn(async () => undefined);
    const manualSyncView = render(
      <I18nProvider initialLocale="en">
        <SyncStatusBar
          conflictsCount={0}
          isOnline={true}
          isSyncing={true}
          queuedCount={0}
          lastSyncLabel="12:00"
          manualSyncFeedback={null}
          hasAccountUid={true}
          onOpenConflictModal={vi.fn()}
          onSyncNow={vi.fn(async () => undefined)}
          onManualSyncNow={onManualSync}
        />
      </I18nProvider>,
    );
    const manualSyncBtn = manualSyncView.getByTestId('manual-sync-btn');
    manualSyncBtn.focus();
    expect(document.activeElement).toBe(manualSyncBtn);
    expect(manualSyncBtn).toHaveAttribute('aria-busy', 'true');
    expect(manualSyncBtn).toHaveAttribute('aria-disabled', 'true');
    expect(manualSyncBtn).not.toBeDisabled();
    expect(manualSyncBtn.querySelector('.rm-spinner-dots')).not.toBeNull();
    fireEvent.click(manualSyncBtn);
    expect(onManualSync).not.toHaveBeenCalled();
    manualSyncView.unmount();

    // NotificationInboxModal navigatingRef blocks rapid double-tap & disables sibling items
    const markReadDeferred = createDeferred<void>();
    const onMarkItemRead = vi.fn(() => markReadDeferred.promise);
    const onNavigateToTrip = vi.fn();
    const markAllDeferred = createDeferred<void>();
    const onMarkAllRead = vi.fn(() => markAllDeferred.promise);

    const inboxItems: ResolvedInboxItem[] = [
      {
        id: 'inbox_1',
        kind: 'expense',
        tripId: 'trip_1',
        expenseId: 'exp_1',
        deepLink: '#/t/trip_1/e/exp_1',
        receivedAtIso: '2026-12-18T12:00:00.000Z',
        read: false,
        tripName: 'Tatry',
        expenseDescription: 'Lunch',
        amountMinor: 1500,
        currency: 'EUR',
        hideAmounts: false,
      },
      {
        id: 'inbox_2',
        kind: 'expense',
        tripId: 'trip_2',
        expenseId: 'exp_2',
        deepLink: '#/t/trip_2/e/exp_2',
        receivedAtIso: '2026-12-18T12:05:00.000Z',
        read: false,
        tripName: 'Alpy',
        expenseDescription: 'Coffee',
        amountMinor: 500,
        currency: 'EUR',
        hideAmounts: false,
      },
    ];

    rerender(
      <I18nProvider initialLocale="en">
        <NotificationInboxModal
          items={inboxItems}
          unreadCount={2}
          isPlatformAdmin={false}
          adminPendingRequests={[]}
          pushEnabled={true}
          onMarkItemRead={onMarkItemRead}
          onMarkAllRead={onMarkAllRead}
          onClearHistory={vi.fn(async () => undefined)}
          onNavigateToTrip={onNavigateToTrip}
          onOpenAdminQueue={vi.fn()}
          onOpenPushSettings={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    );

    const markAllBtn = screen.getByTestId('inbox-mark-all-read-btn');
    fireEvent.click(markAllBtn);
    fireEvent.click(markAllBtn);
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
    expect(markAllBtn).toHaveAttribute('aria-busy', 'true');
    expect(markAllBtn).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      markAllDeferred.resolve();
    });

    const row1 = screen.getByTestId('inbox-item-inbox_1');
    const row2 = screen.getByTestId('inbox-item-inbox_2');
    fireEvent.click(row1);
    fireEvent.click(row1);
    fireEvent.click(row2);
    expect(onMarkItemRead).toHaveBeenCalledTimes(1);
    expect(row1).toHaveAttribute('aria-busy', 'true');
    expect(row1).toHaveAttribute('aria-disabled', 'true');
    expect(row2).toBeDisabled();

    await act(async () => {
      markReadDeferred.resolve();
    });
    await waitFor(() => {
      expect(onNavigateToTrip).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps persistent pre-mounted role="status" live regions with 150ms useDelayedFlag spinners in TripHydrationCard, FxOverridePanel, and TripInviteCard', () => {
    vi.useFakeTimers();
    try {
      function DelayCheck() {
        const delayed = useDelayedFlag(true, ASYNC_BUSY_SHOW_DELAY_MS);
        return <span data-testid="delay-check">{delayed ? 'yes' : 'no'}</span>;
      }

      const { rerender } = render(
        <I18nProvider initialLocale="en">
          <DelayCheck />
          <TripHydrationCard
            status="loading"
            error={null}
            tripName="Alpy"
            onRetry={vi.fn(async () => true)}
            onBackHome={vi.fn()}
          />
          <FxOverridePanel
            originalCurrency="CHF"
            baseCurrency="EUR"
            fxOverrideMode="auto-ecb"
            autoFxState={{ status: 'loading' }}
            manualRateInput=""
            manualBaseAmountInput=""
            convertedBaseAmountMinor={null}
            isFormReadOnly={false}
            fxBaseInputRef={createRef<HTMLInputElement>()}
            onSelectMode={vi.fn()}
            onManualRateChange={vi.fn()}
            onManualBaseFocus={vi.fn()}
            onManualBaseChange={vi.fn()}
          />
          <TripInviteCard
            tripId="trip_qr_1"
            tripName="Alpy"
            inviteUrl="https://example.com/#/t/trip_qr_1?k=secret1234567890"
            isAdmin={true}
            onRotateInviteSecret={vi.fn(async () => undefined)}
          />
        </I18nProvider>,
      );

      // Persistent role="status" containers mount immediately even BEFORE 150ms spinner reveals
      const loadingCard = screen.getByTestId('trip-loading-card');
      expect(loadingCard.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
      expect(loadingCard.querySelector('.rm-spin')).toBeNull();

      const fxPanel = screen.getByTestId('fx-override-panel');
      expect(fxPanel.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
      expect(fxPanel.querySelector('.rm-spin')).toBeNull();

      const inviteCard = screen.getByTestId('trip-invite-card');
      expect(inviteCard.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();

      expect(screen.getByTestId('delay-check')).toHaveTextContent('no');

      // Advance past 150ms NN/g threshold -> spinners appear cleanly
      act(() => {
        vi.advanceTimersByTime(ASYNC_BUSY_SHOW_DELAY_MS);
      });
      expect(screen.getByTestId('delay-check')).toHaveTextContent('yes');
      expect(loadingCard.querySelector('.rm-spin')).not.toBeNull();
      expect(fxPanel.querySelector('.rm-spin')).not.toBeNull();

      // FxOverridePanel error alert renders as sibling (never nested inside role="status")
      rerender(
        <I18nProvider initialLocale="en">
          <FxOverridePanel
            originalCurrency="CHF"
            baseCurrency="EUR"
            fxOverrideMode="auto-ecb"
            autoFxState={{ status: 'error', error: 'Offline' }}
            manualRateInput=""
            manualBaseAmountInput=""
            convertedBaseAmountMinor={null}
            isFormReadOnly={false}
            fxBaseInputRef={createRef<HTMLInputElement>()}
            onSelectMode={vi.fn()}
            onManualRateChange={vi.fn()}
            onManualBaseFocus={vi.fn()}
            onManualBaseChange={vi.fn()}
          />
        </I18nProvider>,
      );
      const fxAlert = screen.getByTestId('fx-offline-uncached-alert');
      expect(fxAlert.closest('[role="status"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('guards TripAdminCard rename and TripInviteCard initial link generation against same-tick double triggers via synchronous refs', async () => {
    const renameDeferred = createDeferred<void>();
    const onRenameTrip = vi.fn(() => renameDeferred.promise);
    const rotateDeferred = createDeferred<void>();
    const onRotateInviteSecret = vi.fn(() => rotateDeferred.promise);

    render(
      <I18nProvider initialLocale="en">
        <TripAdminCard
          trip={{
            id: 'trip_admin_lock',
            name: 'Alpy',
            baseCurrency: 'EUR',
            isSettled: false,
            createdAtIso: '2026-12-10T10:00:00.000Z',
            updatedAtIso: '2026-12-10T10:00:00.000Z',
            adminUids: ['uid_admin'],
            allowedUids: ['uid_admin'],
          }}
          unsettledTransfersCount={0}
          onRenameTrip={onRenameTrip}
          onSetTripSettled={vi.fn(async () => undefined)}
        />
        <TripInviteCard
          tripId="trip_admin_lock"
          tripName="Alpy"
          inviteUrl={undefined}
          isAdmin={true}
          onRotateInviteSecret={onRotateInviteSecret}
        />
      </I18nProvider>,
    );

    const renameInput = screen.getByTestId('rename-trip-input');
    fireEvent.change(renameInput, { target: { value: 'Alpy 2027' } });
    const renameForm = renameInput.closest('form')!;
    fireEvent.submit(renameForm);
    fireEvent.submit(renameForm);
    expect(onRenameTrip).toHaveBeenCalledTimes(1);

    const genBtn = screen.getByTestId('generate-initial-invite-link');
    fireEvent.click(genBtn);
    fireEvent.click(genBtn);
    expect(onRotateInviteSecret).toHaveBeenCalledTimes(1);

    await act(async () => {
      renameDeferred.resolve();
      rotateDeferred.resolve();
    });
  });
});
