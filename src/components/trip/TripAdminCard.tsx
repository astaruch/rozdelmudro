import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TripSummary } from '../../domain/types';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { Button, Callout, Card, CheckIcon, InlineConfirm } from '../ui';

export interface TripAdminCardProps {
  trip: TripSummary;
  unsettledTransfersCount: number;
  onRenameTrip: (tripId: string, nextName: string) => Promise<unknown>;
  onSetTripSettled: (tripId: string, settled: boolean) => Promise<unknown>;
}

export function TripAdminCard({
  trip,
  unsettledTransfersCount,
  onRenameTrip,
  onSetTripSettled,
}: TripAdminCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [renameTripInput, setRenameTripInput] = useState<string>(trip.name);
  const [seededTripName, setSeededTripName] = useState<string>(trip.name);
  const prevTripIdRef = useRef<string>(trip.id);
  const isRenameDirty = renameTripInput !== seededTripName;
  const isRenameDirtyRef = useRef<boolean>(false);
  isRenameDirtyRef.current = isRenameDirty;
  const [renamingTrip, setRenamingTrip] = useState<boolean>(false);
  const renameInFlightRef = useRef<boolean>(false);
  const [settlingTrip, setSettlingTrip] = useState<boolean>(false);
  const settleInFlightRef = useRef<boolean>(false);
  const [confirmSettleTrip, setConfirmSettleTrip] = useState<boolean>(false);
  const [tripAdminNotice, setTripAdminNotice] = useState<string | null>(null);
  const [tripAdminError, setTripAdminError] = useState<string | null>(null);
  const settleBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const tripChanged = prevTripIdRef.current !== trip.id;
    prevTripIdRef.current = trip.id;
    if (tripChanged || !isRenameDirtyRef.current) {
      setRenameTripInput(trip.name);
      setSeededTripName(trip.name);
    }
  }, [trip.id, trip.name]);

  const hasRemoteTripNameUpdate = isRenameDirty && trip.name !== seededTripName;

  function handleLoadLatestTripName() {
    setRenameTripInput(trip.name);
    setSeededTripName(trip.name);
    setTripAdminError(null);
  }

  useEffect(() => {
    setConfirmSettleTrip(false);
  }, [trip.id]);

  async function handleRenameTrip(e: FormEvent) {
    e.preventDefault();
    if (renameInFlightRef.current || renamingTrip) return;
    const trimmed = renameTripInput.trim();
    if (!trimmed) return;
    renameInFlightRef.current = true;
    setRenamingTrip(true);
    setTripAdminError(null);
    setTripAdminNotice(null);
    try {
      await onRenameTrip(trip.id, trimmed);
      setRenameTripInput(trimmed);
      setSeededTripName(trimmed);
      setTripAdminNotice(uxs.tripRenamedNotice);
    } catch (err: unknown) {
      setTripAdminError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
    } finally {
      renameInFlightRef.current = false;
      setRenamingTrip(false);
    }
  }

  async function executeSetTripSettled(nextSettled: boolean, rethrowOnError = false) {
    if (settleInFlightRef.current || settlingTrip) return;
    settleInFlightRef.current = true;
    setSettlingTrip(true);
    setTripAdminError(null);
    setTripAdminNotice(null);
    try {
      await onSetTripSettled(trip.id, nextSettled);
      setConfirmSettleTrip(false);
      setTripAdminNotice(nextSettled ? uxs.tripSettledNotice : uxs.tripReopenedNotice);
    } catch (err: unknown) {
      setTripAdminError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
      if (rethrowOnError) {
        throw err;
      }
    } finally {
      settleInFlightRef.current = false;
      setSettlingTrip(false);
    }
  }

  return (
    <Card data-testid="trip-admin-card" className="space-y-4">
      <h3 className="text-sm sm:text-base font-semibold">{uxs.tripAdminCardHeading}</h3>

      {tripAdminError && (
        <Callout variant="danger" size="xs">
          {tripAdminError}
        </Callout>
      )}
      {tripAdminNotice && (
        <p
          role="status"
          data-testid="trip-admin-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{tripAdminNotice}</span>
        </p>
      )}

      <form
        onSubmit={handleRenameTrip}
        data-rm-unsaved-draft={isRenameDirty ? 'true' : undefined}
        className="space-y-2"
      >
        {hasRemoteTripNameUpdate && (
          <Callout
            variant="info"
            size="xs"
            live="polite"
            data-testid="trip-rename-remote-updated"
            actions={
              <Button
                variant="secondary"
                size="xs"
                data-testid="trip-rename-load-latest-btn"
                onClick={handleLoadLatestTripName}
              >
                {uxs.loadLatestBtn}
              </Button>
            }
          >
            {uxs.remoteFieldUpdatedNotice}
          </Callout>
        )}
        <label htmlFor="rename-trip-input" className="block text-sm font-medium">
          {uxs.renameTripLabel}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="rename-trip-input"
            data-testid="rename-trip-input"
            type="text"
            maxLength={80}
            value={renameTripInput}
            onChange={(e) => {
              setRenameTripInput(e.target.value);
              setTripAdminError(null);
              setTripAdminNotice(null);
            }}
            className="w-full sm:flex-1 min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
          />
          <Button
            type="submit"
            variant="primary"
            busy={renamingTrip}
            busyLabel={uxs.renamingTripBtn}
            disabled={!renameTripInput.trim()}
            data-testid="rename-trip-btn"
            className="sm:shrink-0"
          >
            {uxs.renameTripBtn}
          </Button>
        </div>
      </form>

      <div className="border-t border-[var(--rm-border)] pt-3 space-y-2.5">
        <div>
          <h4 className="text-sm font-semibold">{uxs.tripSettleSectionHeading}</h4>
          <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
            {uxs.tripSettleSectionDesc}
          </p>
        </div>

        {!trip.isSettled && unsettledTransfersCount > 0 ? (
          <div data-testid={confirmSettleTrip ? 'confirm-settle-warning' : undefined}>
            <InlineConfirm
              triggerLabel={t.settingsMarkSettledBtn}
              triggerVariant="subtle"
              triggerTestId="toggle-trip-settled"
              confirmMessage={uxs.confirmSettleUnsettledPrompt(unsettledTransfersCount)}
              confirmLabel={uxs.confirmSettleTripBtn}
              confirmVariant="primary"
              confirmTestId="confirm-settle-trip-btn"
              cancelLabel={t.homeCancel}
              cancelTestId="cancel-settle-trip-btn"
              tone="warning"
              busy={settlingTrip}
              open={confirmSettleTrip}
              onOpenChange={(next) => {
                setConfirmSettleTrip(next);
                if (next) {
                  setTripAdminError(null);
                  setTripAdminNotice(null);
                }
              }}
              focusAfterConfirmRef={settleBtnRef}
              onConfirm={() => executeSetTripSettled(true, true)}
            />
          </div>
        ) : (
          <Button
            ref={settleBtnRef}
            variant="subtle"
            size="sm"
            busy={settlingTrip}
            data-testid="toggle-trip-settled"
            onClick={() => void executeSetTripSettled(!trip.isSettled)}
          >
            {trip.isSettled ? t.settingsReopenTripBtn : t.settingsMarkSettledBtn}
          </Button>
        )}
      </div>
    </Card>
  );
}
