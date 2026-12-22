import { useRef, useState } from 'react';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../../hooks/useDelayedFlag';
import { resolveBrandName } from '../../i18n/brandName';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { getSyncErrorDiagnosticCode, isTerminalAccessError } from '../../sync/types';
import { Button, Callout, Card, SpinnerIcon } from '../ui';

export interface TripHydrationCardProps {
  status: 'loading' | 'failed';
  error: unknown;
  tripName?: string | null;
  onRetry: () => Promise<boolean>;
  onBackHome: () => void;
}

export function TripHydrationCard({
  status,
  error,
  tripName,
  onRetry,
  onBackHome,
}: TripHydrationCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const [retrying, setRetrying] = useState<boolean>(false);
  const retryInFlightRef = useRef(false);
  const showLoadingSpinner = useDelayedFlag(status === 'loading', ASYNC_BUSY_SHOW_DELAY_MS);

  const diagnosticCode = getSyncErrorDiagnosticCode(error);
  const terminalAccess = isTerminalAccessError(error);
  const loadingLiveText =
    status === 'loading'
      ? `${uxs.tripHydrationLoadingTitle(tripName)} ${uxs.tripHydrationLoadingBody}`
      : '';

  async function handleRetry() {
    if (retryInFlightRef.current || retrying) return;
    retryInFlightRef.current = true;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      retryInFlightRef.current = false;
      setRetrying(false);
    }
  }

  return (
    <section
      data-testid={status === 'loading' ? 'trip-loading-card' : 'trip-load-failed-card'}
      className="max-w-2xl mx-auto"
    >
      <Card padding="lg" className={status === 'loading' ? undefined : 'space-y-3'}>
        <span
          role="status"
          aria-live="polite"
          data-testid="trip-hydration-live-region"
          className="sr-only"
        >
          {loadingLiveText}
        </span>
        {status === 'loading' ? (
          <div className="space-y-1.5">
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
              {uxs.tripHydrationLoadingTitle(tripName)}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2">
              {showLoadingSpinner ? (
                <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
              ) : null}
              <span>{uxs.tripHydrationLoadingBody}</span>
            </p>
          </div>
        ) : (
          <>
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
              {tripName || resolveBrandName(t.appName)}
            </h2>
            <Callout variant="danger">
              {terminalAccess ? uxs.tripHydrateAccessDeniedBody : uxs.tripHydrateFailedBody}
            </Callout>
            <div className="flex flex-wrap gap-2">
              {!terminalAccess && (
                <Button
                  variant="primary"
                  busy={retrying}
                  busyLabel={uxs.tripHydrationRetryingBtn}
                  data-testid="trip-retry-hydrate-btn"
                  onClick={() => void handleRetry()}
                >
                  {uxs.tripHydrationRetryBtn}
                </Button>
              )}
              <Button
                variant={terminalAccess ? 'primary' : 'subtle'}
                disabled={retrying}
                data-testid="trip-hydrate-back-home-btn"
                onClick={onBackHome}
              >
                {t.inviteBackHome}
              </Button>
            </div>
            <details
              data-testid="trip-hydrate-diagnostic-details"
              className="border-t border-[var(--rm-border)] pt-2 text-xs text-[var(--rm-muted)]"
            >
              <summary className="cursor-pointer min-h-[44px] py-2 inline-flex items-center font-medium text-[var(--rm-text)]">
                {uxs.tripHydrationDiagnosticsSummary}
              </summary>
              <p className="pt-1 font-mono break-all">
                {uxs.tripHydrationErrorCodeLabel} {diagnosticCode}
              </p>
            </details>
          </>
        )}
      </Card>
    </section>
  );
}
