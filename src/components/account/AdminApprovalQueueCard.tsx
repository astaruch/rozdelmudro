import { useRef, useState, type RefObject } from 'react';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { AdminTripCreationRequest } from '../../sync/types';
import { AlertTriangleIcon, Button, CheckIcon, CloseIcon } from '../ui';

export interface AdminApprovalQueueCardProps {
  cardRef: RefObject<HTMLDivElement | null>;
  requests: readonly AdminTripCreationRequest[];
  onRefreshRequests: () => Promise<unknown>;
  onReviewRequest: (requestId: string, decision: 'approve' | 'reject') => Promise<unknown>;
}

export function AdminApprovalQueueCard({
  cardRef,
  requests,
  onRefreshRequests,
  onReviewRequest,
}: AdminApprovalQueueCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [reviewBusyState, setReviewBusyState] = useState<{
    id: string;
    decision: 'approve' | 'reject';
  } | null>(null);
  const reviewInFlightRef = useRef(false);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [refreshingAdminList, setRefreshingAdminList] = useState<boolean>(false);
  const refreshInFlightRef = useRef(false);
  const [adminReviewNotice, setAdminReviewNotice] = useState<string | null>(null);
  const [adminReviewError, setAdminReviewError] = useState<string | null>(null);

  async function handleAdminRefreshRequests() {
    if (refreshInFlightRef.current || refreshingAdminList) return;
    refreshInFlightRef.current = true;
    setRefreshingAdminList(true);
    setAdminReviewError(null);
    try {
      await onRefreshRequests();
    } finally {
      refreshInFlightRef.current = false;
      setRefreshingAdminList(false);
    }
  }

  async function handleAdminReviewRequest(
    requestId: string,
    tripName: string,
    decision: 'approve' | 'reject',
  ) {
    if (reviewInFlightRef.current || reviewBusyState) return;
    reviewInFlightRef.current = true;
    setReviewBusyState({ id: requestId, decision });
    setAdminReviewError(null);
    setAdminReviewNotice(null);
    try {
      await onReviewRequest(requestId, decision);
      setConfirmRejectId(null);
      setAdminReviewNotice(
        decision === 'approve'
          ? uxs.adminApprovedNotice(tripName)
          : uxs.adminRejectedNotice(tripName),
      );
    } catch (err: unknown) {
      setAdminReviewError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
    } finally {
      reviewInFlightRef.current = false;
      setReviewBusyState(null);
    }
  }

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      data-testid="platform-admin-requests-card"
      className="border border-[var(--rm-primary)] rounded bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3.5 outline-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm sm:text-base font-bold">
            {uxs.adminPanelHeading(requests.length)}
          </h3>
          <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">{uxs.adminPanelDesc}</p>
        </div>
        <Button
          variant="subtle"
          size="sm"
          busy={refreshingAdminList}
          busyLabel={uxs.adminRefreshingBtn}
          data-testid="admin-refresh-requests-btn"
          onClick={() => void handleAdminRefreshRequests()}
          className="shrink-0"
        >
          {uxs.adminRefreshBtn}
        </Button>
      </div>

      {adminReviewError && (
        <p
          role="alert"
          data-testid="admin-review-error"
          className="p-2 rounded border border-[var(--rm-neg)] border-l-4 bg-[var(--rm-neg-bg)] text-[var(--rm-neg)] flex items-start gap-1.5 text-xs font-semibold break-words"
        >
          <AlertTriangleIcon className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="min-w-0 flex-1">{adminReviewError}</span>
        </p>
      )}

      {adminReviewNotice && (
        <p
          role="status"
          data-testid="admin-review-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{adminReviewNotice}</span>
        </p>
      )}

      {requests.length === 0 ? (
        <p
          data-testid="admin-requests-empty"
          className="text-xs sm:text-sm text-[var(--rm-muted)] break-words"
        >
          {uxs.adminPanelEmpty}
        </p>
      ) : (
        <div className="space-y-3">
          {requests.map((req) => {
            const allInitialNames = [req.creatorNickname, ...req.initialMemberNames]
              .filter(Boolean)
              .join(', ');
            const isApproving =
              reviewBusyState?.id === req.id && reviewBusyState.decision === 'approve';
            const isRejecting =
              reviewBusyState?.id === req.id && reviewBusyState.decision === 'reject';
            const isConfirmingReject = confirmRejectId === req.id;
            return (
              <div
                key={req.id}
                data-testid={`admin-request-item-${req.id}`}
                className="p-3.5 rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-bold text-sm sm:text-base break-words [overflow-wrap:anywhere]">
                      {req.tripName}
                    </span>
                    <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold">
                      {req.baseCurrency}
                    </span>
                  </div>
                  <span className="text-xs text-[var(--rm-muted)] tabular-nums">
                    {req.createdAtIso.slice(0, 10)}
                  </span>
                </div>

                <div className="text-xs space-y-1 text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                  <div>
                    <span className="font-semibold">{uxs.adminRequesterLabel}:</span>{' '}
                    <span>{req.requesterDisplayName}</span>
                    {req.requesterEmail && (
                      <span
                        data-testid={`admin-request-email-${req.id}`}
                        className="font-mono text-[var(--rm-primary-text)] ml-1"
                      >
                        ({req.requesterEmail})
                      </span>
                    )}
                  </div>
                  <div className="text-[var(--rm-muted)]">
                    {uxs.adminContextTripLabel(req.contextTripName)}
                  </div>
                  {allInitialNames && (
                    <div className="text-[var(--rm-muted)]">
                      {uxs.adminMembersPreviewLabel(allInitialNames)}
                    </div>
                  )}
                </div>

                {isConfirmingReject ? (
                  <div
                    role="region"
                    aria-label={uxs.adminRejectBtn}
                    data-testid={`admin-confirm-reject-box-${req.id}`}
                    className="p-3 rounded border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-2.5"
                  >
                    <p className="text-xs sm:text-sm font-semibold flex items-start gap-2 break-words">
                      <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="min-w-0 flex-1">
                        {uxs.adminConfirmRejectPrompt(req.tripName)}
                      </span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        busy={isRejecting}
                        busyLabel={t.busyRejectingLabel}
                        disabled={Boolean(reviewBusyState) && !isRejecting}
                        data-testid={`admin-confirm-reject-btn-${req.id}`}
                        srContext={req.tripName}
                        onClick={() => void handleAdminReviewRequest(req.id, req.tripName, 'reject')}
                      >
                        {uxs.adminConfirmRejectBtn}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(reviewBusyState)}
                        data-testid={`admin-cancel-reject-btn-${req.id}`}
                        onClick={() => setConfirmRejectId(null)}
                      >
                        {t.homeCancel}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <Button
                      variant="primary"
                      size="sm"
                      busy={isApproving}
                      busyLabel={t.busyApprovingLabel}
                      disabled={Boolean(reviewBusyState) && !isApproving}
                      data-testid={`admin-approve-request-${req.id}`}
                      leftIcon={<CheckIcon className="w-3.5 h-3.5" />}
                      srContext={req.tripName}
                      onClick={() => void handleAdminReviewRequest(req.id, req.tripName, 'approve')}
                    >
                      {uxs.adminApproveBtn}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={Boolean(reviewBusyState)}
                      data-testid={`admin-reject-request-${req.id}`}
                      leftIcon={<CloseIcon className="w-3.5 h-3.5" />}
                      srContext={req.tripName}
                      onClick={() => {
                        setAdminReviewError(null);
                        setAdminReviewNotice(null);
                        setConfirmRejectId(req.id);
                      }}
                    >
                      {uxs.adminRejectBtn}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
