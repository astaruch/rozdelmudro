import { useState, type FormEvent, type RefObject } from 'react';
import { DEMO_TRIP_ID, getDemoTripName } from '../../domain/demoTrip';
import { computeTripBalances, formatMinorUnits } from '../../domain/math';
import type { Locale, SupportedCurrency } from '../../domain/types';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getPwaPushStrings } from '../../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { filterValidLedgerExpenses, type DeniedDeepLinkState } from '../../sync/SyncContext';
import type { JoinedTripOverview, SyncAccountStatus, TripCreationRequest } from '../../sync/types';
import { Badge, Button, Callout, Card, InlineConfirm, SelectableRow } from '../ui';
import type { OpenAccountOptions } from './AppHeader';
import { CreateTripPanel } from './CreateTripPanel';
import { PasteInvitePanel } from './PasteInvitePanel';
import { DeniedDeepLinkCallout } from './WelcomeLandingView';

function computeTripCardMetrics(item: JoinedTripOverview): {
  myCostMinor: number;
  myNetMinor: number;
} {
  try {
    const memberIds = (item.allMembers ?? item.members).map((m) => m.id);
    const safeExpenses = filterValidLedgerExpenses(item.expenses);
    const report = computeTripBalances(safeExpenses, memberIds);
    if (!item.myMemberId) {
      return { myCostMinor: 0, myNetMinor: 0 };
    }
    const mine = report.byMember[item.myMemberId];
    return {
      myCostMinor: mine?.spentTotalMinor ?? 0,
      myNetMinor: mine?.netBalanceMinor ?? 0,
    };
  } catch {
    return { myCostMinor: 0, myNetMinor: 0 };
  }
}

function formatSignedNetBalance(
  netMinor: number,
  currency: SupportedCurrency,
  locale: Locale,
): { label: string; colorClass: string } {
  if (netMinor > 0) {
    return {
      label: `+${formatMinorUnits(netMinor, currency, locale)}`,
      colorClass: 'text-[var(--rm-pos)]',
    };
  }
  if (netMinor < 0) {
    return {
      label: `\u2212${formatMinorUnits(Math.abs(netMinor), currency, locale)}`,
      colorClass: 'text-[var(--rm-neg)]',
    };
  }
  return {
    label: formatMinorUnits(0, currency, locale),
    colorClass: 'text-[var(--rm-muted)]',
  };
}

export interface HomeViewProps {
  brandTitle: string;
  account: SyncAccountStatus;
  supportsAccountLinking: boolean;
  deniedDeepLink: DeniedDeepLinkState | null;
  onDismissDeniedDeepLink: () => void;
  visibleTripsCount: number;
  activeTrips: JoinedTripOverview[];
  settledTrips: JoinedTripOverview[];
  myTripRequests: TripCreationRequest[];
  openPendingRequestsCount: number;
  cancelReqBusyId: string | null;
  pasteInviteOpen: boolean;
  pasteInviteValue: string;
  pasteInviteError: string | null;
  isOpeningPastedInvite: boolean;
  pasteInviteInputRef: RefObject<HTMLInputElement | null>;
  pasteInviteToggleRef: RefObject<HTMLButtonElement | null>;
  submittedRequestBanner: string | null;
  createOpen: boolean;
  newTripName: string;
  newTripCurrency: SupportedCurrency;
  newTripCreator: string;
  newTripMembers: string;
  createTripError: string | null;
  isCreatingTrip: boolean;
  stageVerifyAction?: 'check' | 'resend' | null;
  stageVerifyBusy?: boolean;
  stageVerifyNotice: string | null;
  stageVerifyError: string | null;
  onTogglePasteInvite: () => void;
  onToggleCreateTrip: () => void;
  onChangePasteInviteValue: (value: string) => void;
  onSubmitPasteInvite: (e: FormEvent) => Promise<unknown>;
  onPasteInviteFromClipboard: () => Promise<unknown>;
  onCancelPasteInvite: () => void;
  onChangeTripName: (value: string) => void;
  onChangeTripCurrency: (currency: SupportedCurrency) => void;
  onChangeTripCreator: (value: string) => void;
  onChangeTripMembers: (value: string) => void;
  onSubmitCreateTrip: (e: FormEvent) => Promise<unknown>;
  onCancelCreateTrip: () => void;
  onCloseCreatePanel: () => void;
  onSwitchToPasteInvite: () => void;
  onOpenDemoTripFromStage: () => void;
  onStageCheckVerified: () => Promise<unknown>;
  onStageResendVerification: () => Promise<unknown>;
  onCancelMyTripRequest: (requestId: string) => Promise<unknown>;
  onOpenAccount: (opts?: boolean | OpenAccountOptions) => void;
  onOpenTrip: (tripId: string) => void;
}

export function HomeView({
  brandTitle,
  account,
  supportsAccountLinking,
  deniedDeepLink,
  onDismissDeniedDeepLink,
  visibleTripsCount,
  activeTrips,
  settledTrips,
  myTripRequests,
  openPendingRequestsCount,
  cancelReqBusyId,
  pasteInviteOpen,
  pasteInviteValue,
  pasteInviteError,
  isOpeningPastedInvite,
  pasteInviteInputRef,
  pasteInviteToggleRef,
  submittedRequestBanner,
  createOpen,
  newTripName,
  newTripCurrency,
  newTripCreator,
  newTripMembers,
  createTripError,
  isCreatingTrip,
  stageVerifyAction = null,
  stageVerifyBusy = false,
  stageVerifyNotice,
  stageVerifyError,
  onTogglePasteInvite,
  onToggleCreateTrip,
  onChangePasteInviteValue,
  onSubmitPasteInvite,
  onPasteInviteFromClipboard,
  onCancelPasteInvite,
  onChangeTripName,
  onChangeTripCurrency,
  onChangeTripCreator,
  onChangeTripMembers,
  onSubmitCreateTrip,
  onCancelCreateTrip,
  onCloseCreatePanel,
  onSwitchToPasteInvite,
  onOpenDemoTripFromStage,
  onStageCheckVerified,
  onStageResendVerification,
  onCancelMyTripRequest,
  onOpenAccount,
  onOpenTrip,
}: HomeViewProps) {
  const { locale, t } = useI18n();
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const [cancelReqError, setCancelReqError] = useState<{ id: string; message: string } | null>(
    null,
  );

  async function handleCancelRequest(requestId: string, rethrowOnError: boolean) {
    setCancelReqError(null);
    try {
      await onCancelMyTripRequest(requestId);
    } catch (err: unknown) {
      setCancelReqError({
        id: requestId,
        message: formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback),
      });
      if (rethrowOnError) {
        throw err;
      }
    }
  }

  return (
    <section className="space-y-5">
      <DeniedDeepLinkCallout
        deniedDeepLink={deniedDeepLink}
        isSignedIn={!account.isAnonymous}
        onDismiss={onDismissDeniedDeepLink}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base sm:text-lg font-semibold">{t.homeActiveTrips}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={pasteInviteToggleRef}
            variant={pasteInviteOpen ? 'soft' : 'secondary'}
            size="sm"
            aria-expanded={pasteInviteOpen}
            data-testid="toggle-paste-invite"
            onClick={onTogglePasteInvite}
          >
            {pws.pasteInviteToggleBtn}
          </Button>
          <Button
            variant={createOpen ? 'soft' : 'primary'}
            size="sm"
            aria-expanded={createOpen}
            data-testid="toggle-create-trip"
            onClick={onToggleCreateTrip}
          >
            {t.homeNewTrip}
          </Button>
        </div>
      </div>

      {pasteInviteOpen && (
        <PasteInvitePanel
          inputRef={pasteInviteInputRef}
          value={pasteInviteValue}
          error={pasteInviteError}
          isOpening={isOpeningPastedInvite}
          onChange={onChangePasteInviteValue}
          onSubmit={onSubmitPasteInvite}
          onPasteFromClipboard={onPasteInviteFromClipboard}
          onCancel={onCancelPasteInvite}
        />
      )}

      {submittedRequestBanner && (
        <Callout
          variant="success"
          size="sm"
          live="polite"
          data-testid="trip-request-submitted-notice"
          className="font-semibold"
        >
          {submittedRequestBanner}
        </Callout>
      )}

      {createOpen && (
        <CreateTripPanel
          brandTitle={brandTitle}
          account={account}
          visibleTripsCount={visibleTripsCount}
          openPendingRequestsCount={openPendingRequestsCount}
          newTripName={newTripName}
          newTripCurrency={newTripCurrency}
          newTripCreator={newTripCreator}
          newTripMembers={newTripMembers}
          createTripError={createTripError}
          isCreatingTrip={isCreatingTrip}
          stageVerifyAction={stageVerifyAction}
          stageVerifyBusy={stageVerifyBusy}
          stageVerifyNotice={stageVerifyNotice}
          stageVerifyError={stageVerifyError}
          onChangeTripName={onChangeTripName}
          onChangeTripCurrency={onChangeTripCurrency}
          onChangeTripCreator={onChangeTripCreator}
          onChangeTripMembers={onChangeTripMembers}
          onSubmitCreateTrip={onSubmitCreateTrip}
          onCancelCreateTrip={onCancelCreateTrip}
          onClosePanel={onCloseCreatePanel}
          onOpenAccount={onOpenAccount}
          onSwitchToPasteInvite={onSwitchToPasteInvite}
          onOpenDemoTrip={onOpenDemoTripFromStage}
          onStageCheckVerified={onStageCheckVerified}
          onStageResendVerification={onStageResendVerification}
        />
      )}

      {myTripRequests.length > 0 && (
        <div data-testid="my-pending-trip-requests" className="space-y-2.5">
          <h3 className="text-sm sm:text-base font-semibold">{uxs.myRequestsSectionHeading}</h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {myTripRequests.map((req) => {
              const isRejected = req.status === 'rejected';
              const isBusy = cancelReqBusyId === req.id;
              return (
                <div
                  key={req.id}
                  data-testid={`my-trip-request-${req.id}`}
                  className={`p-3.5 sm:p-4 rounded border border-l-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 ${
                    isRejected
                      ? 'border-[var(--rm-neg)] bg-[var(--rm-subtle)]'
                      : 'border-[var(--rm-warn-border)] bg-[var(--rm-surface)]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-sm sm:text-base break-words [overflow-wrap:anywhere]">
                        {req.tripName}
                      </span>
                      <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold">
                        {req.baseCurrency}
                      </span>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded border font-semibold ${
                          isRejected
                            ? 'border-[var(--rm-neg)] bg-[var(--rm-neg-bg)] text-[var(--rm-neg)]'
                            : 'border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)]'
                        }`}
                      >
                        {isRejected ? (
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
                            <path d="m15 9-6 6" />
                            <path d="m9 9 6 6" />
                          </svg>
                        ) : (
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
                        )}
                        <span>
                          {isRejected ? uxs.myRequestRejectedBadge : uxs.myRequestPendingBadge}
                        </span>
                      </span>
                    </div>
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {isRejected ? uxs.myRequestRejectedDesc : uxs.myRequestPendingDesc}
                    </p>
                  </div>

                  {isRejected ? (
                    <div className="self-start sm:self-auto shrink-0 space-y-1.5">
                      <Button
                        variant="secondary"
                        size="xs"
                        busy={isBusy}
                        disabled={Boolean(cancelReqBusyId) && !isBusy}
                        srContext={req.tripName}
                        data-testid={`cancel-my-trip-request-${req.id}`}
                        onClick={() => void handleCancelRequest(req.id, false)}
                      >
                        {uxs.dismissRejectedRequestBtn}
                      </Button>
                      {cancelReqError?.id === req.id && (
                        <p role="alert" className="text-xs font-semibold text-[var(--rm-neg)]">
                          {cancelReqError.message}
                        </p>
                      )}
                    </div>
                  ) : (
                    <InlineConfirm
                      triggerLabel={uxs.cancelTripRequestBtn}
                      triggerVariant="secondary"
                      triggerTestId={`cancel-my-trip-request-${req.id}`}
                      triggerSrContext={req.tripName}
                      confirmMessage={uxs.cancelTripRequestConfirmPrompt(req.tripName)}
                      confirmLabel={uxs.cancelTripRequestBtn}
                      confirmTestId={`confirm-cancel-my-trip-request-${req.id}`}
                      cancelLabel={t.homeCancel}
                      cancelTestId={`keep-my-trip-request-${req.id}`}
                      tone="warning"
                      busy={isBusy}
                      disabled={Boolean(cancelReqBusyId) && !isBusy}
                      errorMessage={cancelReqError?.id === req.id ? cancelReqError.message : null}
                      onOpenChange={(next) => {
                        if (!next && cancelReqError?.id === req.id) {
                          setCancelReqError(null);
                        }
                      }}
                      onConfirm={() => handleCancelRequest(req.id, true)}
                      className="self-start sm:self-auto shrink-0"
                      openClassName="w-full sm:basis-full"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTrips.length === 0 ? (
        <Card className="space-y-3 text-sm text-[var(--rm-muted)]">
          <p>{account.isPlatformAdmin === true ? t.homeEmptyActive : uxs.homeEmptyInviteOnly}</p>
          {supportsAccountLinking && settledTrips.length === 0 && account.isAnonymous && (
            <div className="pt-3 border-t border-[var(--rm-border)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <span className="text-xs font-medium text-[var(--rm-text)] break-words">
                {uxs.homeReturningUserHint}
              </span>
              <Button
                variant="secondary"
                size="sm"
                data-testid="home-returning-signin-btn"
                onClick={() =>
                  onOpenAccount({
                    focusEmailLink: true,
                    origin: 'empty-home-cta',
                    authTab: 'signin',
                  })
                }
                className="self-start sm:self-auto shrink-0"
              >
                {uxs.homeReturningUserSignInBtn}
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div data-testid="active-trips-list" className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {activeTrips.map((item) => {
            const { myCostMinor, myNetMinor } = computeTripCardMetrics(item);
            const netFormatted = formatSignedNetBalance(myNetMinor, item.trip.baseCurrency, locale);
            return (
              <SelectableRow
                key={item.trip.id}
                testId={`trip-card-${item.trip.id}`}
                title={item.trip.name}
                badges={<Badge variant="primary">{item.trip.baseCurrency}</Badge>}
                subtitle={`${t.formatTripMembersCount(item.members.length)} · ${t.tripMyCost}: ${formatMinorUnits(myCostMinor, item.trip.baseCurrency, locale)}`}
                trailing={
                  <span className={`text-sm font-bold tabular-nums ${netFormatted.colorClass}`}>
                    {netFormatted.label}
                  </span>
                }
                showChevron
                onClick={() => onOpenTrip(item.trip.id)}
              />
            );
          })}
        </div>
      )}

      {settledTrips.length > 0 && (
        <div className="space-y-2.5 pt-2">
          <h2 className="text-base sm:text-lg font-semibold">{t.homePastTrips}</h2>
          <div data-testid="settled-trips-list" className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {settledTrips.map((item) => {
              const { myCostMinor } = computeTripCardMetrics(item);
              return (
                <SelectableRow
                  key={item.trip.id}
                  testId={`trip-card-${item.trip.id}`}
                  title={item.trip.name}
                  badges={<Badge variant="neutral">{t.tripSettledBadge}</Badge>}
                  subtitle={`${t.tripMyCost}: ${formatMinorUnits(myCostMinor, item.trip.baseCurrency, locale)}`}
                  trailing={
                    <span className="text-xs font-semibold text-[var(--rm-muted)]">
                      {item.trip.baseCurrency}
                    </span>
                  }
                  showChevron
                  onClick={() => onOpenTrip(item.trip.id)}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Read-Only Interactive Example Trip (zero DB writes) */}
      <div data-testid="demo-trip-home-section" className="space-y-2.5 pt-2">
        <h2 className="text-base sm:text-lg font-semibold">{uxs.demoHomeSectionHeading}</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <SelectableRow
            testId="open-demo-trip-card"
            title={getDemoTripName(locale)}
            badges={
              <>
                <Badge variant="primary">EUR</Badge>
                <Badge variant="neutral">{uxs.demoHomeBadge}</Badge>
              </>
            }
            subtitle={uxs.demoHomeCardSubtitle}
            trailing={
              <span className="text-xs sm:text-sm font-semibold text-[var(--rm-primary-text)]">
                {uxs.demoHomeOpenBtn}
              </span>
            }
            showChevron
            onClick={() => onOpenTrip(DEMO_TRIP_ID)}
          />
        </div>
      </div>
    </section>
  );
}
