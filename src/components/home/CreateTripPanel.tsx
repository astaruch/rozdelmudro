import type { FormEvent } from 'react';
import type { SupportedCurrency } from '../../domain/types';
import { useI18n } from '../../i18n/I18nContext';
import { getPwaPushStrings } from '../../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { SyncAccountStatus } from '../../sync/types';
import { Button, Callout } from '../ui';
import type { OpenAccountOptions } from './AppHeader';

const CURRENCIES: SupportedCurrency[] = ['EUR', 'CHF', 'CZK', 'PLN', 'HUF', 'GBP', 'USD', 'JPY'];

export interface CreateTripPanelProps {
  brandTitle: string;
  account: SyncAccountStatus;
  visibleTripsCount: number;
  openPendingRequestsCount: number;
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
  onChangeTripName: (value: string) => void;
  onChangeTripCurrency: (currency: SupportedCurrency) => void;
  onChangeTripCreator: (value: string) => void;
  onChangeTripMembers: (value: string) => void;
  onSubmitCreateTrip: (e: FormEvent) => Promise<unknown>;
  onCancelCreateTrip: () => void;
  onClosePanel: () => void;
  onOpenAccount: (opts?: boolean | OpenAccountOptions) => void;
  onSwitchToPasteInvite: () => void;
  onOpenDemoTrip: () => void;
  onStageCheckVerified: () => Promise<unknown>;
  onStageResendVerification: () => Promise<unknown>;
}

export function CreateTripPanel({
  brandTitle,
  account,
  visibleTripsCount,
  openPendingRequestsCount,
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
  onChangeTripName,
  onChangeTripCurrency,
  onChangeTripCreator,
  onChangeTripMembers,
  onSubmitCreateTrip,
  onCancelCreateTrip,
  onClosePanel,
  onOpenAccount,
  onSwitchToPasteInvite,
  onOpenDemoTrip,
  onStageCheckVerified,
  onStageResendVerification,
}: CreateTripPanelProps) {
  const { locale, t } = useI18n();
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);

  if (account.isPlatformAdmin !== true && visibleTripsCount === 0) {
    /* Stage 1: 0 real joined trips -> Invite-Only explanation card */
    return (
      <div
        data-testid="create-trip-stage-invite-only"
        className="max-w-2xl border border-l-4 border-[var(--rm-primary)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3.5"
      >
        <div className="space-y-1.5">
          <h3 className="text-sm sm:text-base font-bold flex items-center gap-2">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]"
            >
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>{uxs.inviteOnlyStageTitle(brandTitle)}</span>
          </h3>
          <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
            {uxs.inviteOnlyStageBody}
          </p>
        </div>

        {account.isAnonymous && (
          <div className="p-3 rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2">
            <p className="text-xs font-medium text-[var(--rm-text)] break-words">
              {uxs.inviteOnlySignInHint}
            </p>
            <button
              type="button"
              data-testid="stage-signin-account-btn"
              onClick={() =>
                onOpenAccount({
                  focusEmailLink: true,
                  origin: 'new-trip-gate',
                  authTab: 'signin',
                })
              }
              className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] text-xs sm:text-sm font-semibold cursor-pointer"
            >
              {uxs.inviteOnlySignInCta}
            </button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="stage-paste-invite-btn"
            onClick={onSwitchToPasteInvite}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {pws.pasteInviteToggleBtn}
          </button>
          <button
            type="button"
            data-testid="stage-open-demo-trip-btn"
            onClick={onOpenDemoTrip}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {uxs.inviteOnlyTryDemoCta}
          </button>
          <button
            type="button"
            onClick={onClosePanel}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {uxs.stageCloseBtn}
          </button>
        </div>
      </div>
    );
  }

  if (account.isPlatformAdmin !== true && account.isAnonymous) {
    /* Stage 2a: >= 1 real trip, still anonymous -> Link Email checklist */
    return (
      <div
        data-testid="create-trip-stage-link-email"
        className="max-w-2xl border border-l-4 border-[var(--rm-primary)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3.5"
      >
        <h3 className="text-sm sm:text-base font-bold">{uxs.requestGateChecklistTitle}</h3>

        <ul className="space-y-2.5 text-xs sm:text-sm list-none p-0 m-0">
          <li className="flex items-center gap-2 font-semibold text-[var(--rm-pos)]">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-4 h-4 shrink-0"
            >
              <path d="m4.5 10.5 3.5 3.5 7.5-8" />
            </svg>
            <span>{uxs.requestGateStepMemberDone}</span>
          </li>

          <li className="p-3 rounded border border-l-4 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] space-y-2">
            <div className="font-bold flex items-center gap-1.5">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-4 h-4 shrink-0"
              >
                <rect width="20" height="16" x="2" y="4" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
              <span>{uxs.requestGateStepEmailLinkPending}</span>
            </div>
            <p className="text-xs break-words">{uxs.requestGateStepEmailLinkDesc}</p>
            <button
              type="button"
              data-testid="stage-link-email-btn"
              onClick={() =>
                onOpenAccount({
                  focusEmailLink: true,
                  origin: 'new-trip-gate',
                  authTab: 'create',
                })
              }
              className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] text-xs sm:text-sm font-semibold cursor-pointer"
            >
              {uxs.requestGateLinkEmailCta}
            </button>
          </li>

          <li className="flex items-center gap-2 text-xs text-[var(--rm-muted)]">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
              className="w-4 h-4 shrink-0"
            >
              <circle cx="10" cy="10" r="7" />
            </svg>
            <span>{uxs.requestGateStepVerifyFuture}</span>
          </li>
        </ul>

        <div>
          <button
            type="button"
            onClick={onClosePanel}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {uxs.stageCloseBtn}
          </button>
        </div>
      </div>
    );
  }

  if (account.isPlatformAdmin !== true && !account.emailVerified) {
    /* Stage 2b: >= 1 real trip, email linked, emailVerified === false -> Verify Email checklist */
    return (
      <div
        data-testid="create-trip-stage-verify-email"
        className="max-w-2xl border border-l-4 border-[var(--rm-warn-border)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3.5"
      >
        <h3 className="text-sm sm:text-base font-bold">{uxs.requestGateChecklistTitle}</h3>

        <ul className="space-y-2 text-xs sm:text-sm list-none p-0 m-0">
          <li className="flex items-center gap-2 font-semibold text-[var(--rm-pos)]">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-4 h-4 shrink-0"
            >
              <path d="m4.5 10.5 3.5 3.5 7.5-8" />
            </svg>
            <span>{uxs.requestGateStepMemberDone}</span>
          </li>

          <li className="flex items-center gap-2 font-semibold text-[var(--rm-pos)]">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-4 h-4 shrink-0"
            >
              <path d="m4.5 10.5 3.5 3.5 7.5-8" />
            </svg>
            <span>{uxs.requestGateStepEmailLinkedDone}</span>
          </li>

          <li className="p-3 rounded border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-2.5">
            <div className="font-bold flex items-center gap-1.5">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-4 h-4 shrink-0"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <span>{uxs.requestGateStepVerifyPending}</span>
            </div>
            <p className="text-xs break-words">{uxs.requestGateVerifyDesc}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                busy={stageVerifyAction === 'check' || (stageVerifyAction === null && stageVerifyBusy)}
                busyLabel={t.busyCheckingLabel}
                disabled={stageVerifyAction === 'resend'}
                data-testid="stage-check-email-verified-btn"
                onClick={() => void onStageCheckVerified()}
              >
                {uxs.checkEmailVerifiedBtn}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                busy={stageVerifyAction === 'resend'}
                busyLabel={t.busySendingLabel}
                disabled={stageVerifyAction === 'check' || (stageVerifyAction === null && stageVerifyBusy)}
                data-testid="stage-resend-verification-btn"
                onClick={() => void onStageResendVerification()}
              >
                {uxs.resendVerificationEmailBtn}
              </Button>
            </div>
          </li>
        </ul>

        {stageVerifyError && (
          <p
            role="alert"
            data-testid="stage-verify-error"
            className="p-2 rounded border border-[var(--rm-neg)] border-l-4 bg-[var(--rm-neg-bg)] text-[var(--rm-neg)] flex items-start gap-1.5 text-xs font-semibold break-words"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-3.5 h-3.5 shrink-0 mt-0.5"
            >
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
            </svg>
            <span className="min-w-0 flex-1">{stageVerifyError}</span>
          </p>
        )}

        {stageVerifyNotice && (
          <p
            role="status"
            data-testid="stage-verify-notice"
            className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-3.5 h-3.5 shrink-0"
            >
              <path d="m4.5 10.5 3.5 3.5 7.5-8" />
            </svg>
            <span className="min-w-0">{stageVerifyNotice}</span>
          </p>
        )}

        <div>
          <button
            type="button"
            onClick={onClosePanel}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {uxs.stageCloseBtn}
          </button>
        </div>
      </div>
    );
  }

  if (account.isPlatformAdmin !== true && openPendingRequestsCount >= 2) {
    /* Stage 3 Cap Guard: already has 2 open pending requests */
    return (
      <div
        data-testid="create-trip-stage-cap-reached"
        className="max-w-2xl border border-l-4 border-[var(--rm-warn-border)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3"
      >
        <h3 className="text-sm sm:text-base font-bold flex items-center gap-2 text-[var(--rm-warn-fg)]">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="w-4 h-4 shrink-0"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          <span>{uxs.requestGateCapReachedTitle}</span>
        </h3>
        <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
          {uxs.requestGateCapReachedBody}
        </p>
        <div>
          <button
            type="button"
            onClick={onClosePanel}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {uxs.stageCloseBtn}
          </button>
        </div>
      </div>
    );
  }

  /* Stage 3 (Verified Member Request Form) or Stage 4 (Platform Admin Instant Create) */
  const hasUnsavedCreateDraft =
    newTripName.trim().length > 0 ||
    newTripMembers.trim().length > 0 ||
    (newTripCreator.trim().length > 0 &&
      newTripCreator.trim() !== (account.displayName || '').trim());

  return (
    <form
      noValidate
      onSubmit={(e) => void onSubmitCreateTrip(e)}
      data-testid="create-trip-form"
      data-rm-unsaved-draft={hasUnsavedCreateDraft ? 'true' : undefined}
      className="max-w-2xl border border-[var(--rm-primary)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3.5"
    >
      <h3 className="text-sm sm:text-base font-semibold">
        {account.isPlatformAdmin === true ? t.homeCreateTitle : uxs.requestTripFormTitle}
      </h3>

      {stageVerifyNotice && (
        <p
          role="status"
          data-testid="stage-verify-notice"
          className="p-2.5 rounded border border-l-4 border-[var(--rm-pos)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs font-semibold flex items-center gap-1.5 break-words"
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="w-3.5 h-3.5 shrink-0"
          >
            <path d="m4.5 10.5 3.5 3.5 7.5-8" />
          </svg>
          <span className="min-w-0">{stageVerifyNotice}</span>
        </p>
      )}

      {account.isPlatformAdmin !== true && (
        <Callout
          id="request-trip-admin-note"
          variant="neutral"
          size="xs"
          role="note"
          data-testid="request-trip-admin-note"
        >
          {uxs.requestTripAdminTransparencyNote}
        </Callout>
      )}

      <div>
        <label htmlFor="trip-name-input" className="block text-sm font-medium mb-1">
          {t.homeTripNameLabel}
        </label>
        <input
          id="trip-name-input"
          type="text"
          required
          aria-required="true"
          maxLength={80}
          value={newTripName}
          onChange={(e) => onChangeTripName(e.target.value)}
          placeholder={t.homeTripNamePlaceholder}
          className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
        />
      </div>

      <div>
        <label htmlFor="trip-currency-select" className="block text-sm font-medium mb-1">
          {t.homeCurrencyLabel}
        </label>
        <select
          id="trip-currency-select"
          value={newTripCurrency}
          onChange={(e) => onChangeTripCurrency(e.target.value as SupportedCurrency)}
          className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="trip-creator-input" className="block text-sm font-medium mb-1">
          {t.homeCreatorNameLabel}
        </label>
        <input
          id="trip-creator-input"
          type="text"
          required
          aria-required="true"
          maxLength={40}
          value={newTripCreator}
          onChange={(e) => onChangeTripCreator(e.target.value)}
          placeholder={t.homeCreatorNamePlaceholder}
          className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
        />
      </div>

      <div>
        <label htmlFor="trip-members-input" className="block text-sm font-medium mb-1">
          {t.homeMembersLabel}
        </label>
        <input
          id="trip-members-input"
          type="text"
          value={newTripMembers}
          onChange={(e) => onChangeTripMembers(e.target.value)}
          placeholder={t.homeMembersPlaceholder}
          className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
        />
      </div>

      {createTripError && (
        <div
          role="alert"
          data-testid="create-trip-error"
          className="p-2.5 rounded border border-[var(--rm-neg)] border-l-4 bg-[var(--rm-neg-bg)] text-[var(--rm-neg)] flex items-start gap-2 text-xs sm:text-sm font-semibold break-words [overflow-wrap:anywhere]"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="w-4 h-4 shrink-0 mt-0.5"
          >
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
          </svg>
          <span className="min-w-0 flex-1">{createTripError}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          busy={isCreatingTrip}
          busyLabel={
            account.isPlatformAdmin === true ? t.busySavingLabel : uxs.requestTripSubmittingBtn
          }
          aria-describedby={
            account.isPlatformAdmin !== true ? 'request-trip-admin-note' : undefined
          }
          data-testid="submit-create-trip"
        >
          {account.isPlatformAdmin === true ? t.homeCreateSubmit : uxs.requestTripSubmitBtn}
        </Button>
        <Button
          type="button"
          variant="subtle"
          disabled={isCreatingTrip}
          onClick={onCancelCreateTrip}
        >
          {t.homeCancel}
        </Button>
      </div>
    </form>
  );
}
