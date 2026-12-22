import { useEffect, useRef, useState, type RefObject } from 'react';
import { isMemberProtected } from '../../domain/security/accessPolicy';
import type { NotificationPreferences } from '../../domain/types';
import { resolveBrandName } from '../../i18n/brandName';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getPwaPushStrings } from '../../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { SessionMode } from '../../sync/SyncContext';
import type { JoinedTripOverview } from '../../sync/types';
import { Badge, Button, Callout, Card, CheckIcon, InlineDisclosure, LockIcon, SwitchRow } from '../ui';

export interface PushAndInstallCardProps {
  cardRef: RefObject<HTMLDivElement | null>;
  sessionMode?: SessionMode;
  trips?: readonly JoinedTripOverview[];
  currentUid?: string;
  isAnonymous?: boolean;
  supportsAccountLinking?: boolean;
  pushEnabled: boolean;
  notificationPrefs: NotificationPreferences;
  activeTripName: string | undefined;
  installBrandName: string;
  pwaStandalone: boolean;
  pwaInstalling: boolean;
  pwaCanInstallPrompt: boolean;
  pwaIosEligible: boolean;
  showIosGuestInstallGuard?: boolean;
  detailsOpen: boolean;
  wipeResetCount: number;
  onSetDetailsOpen: (open: boolean) => void;
  onEnablePush: () => Promise<{ enabled: boolean }>;
  onDisablePush: () => Promise<unknown>;
  onSaveNotificationPreferences: (prefs: NotificationPreferences) => Promise<unknown>;
  onTriggerPwaInstall: () => Promise<unknown>;
  onOpenPwaGuide: (platform?: 'ios' | 'android') => void;
  onOpenCreateAccount?: () => void;
}

export function PushAndInstallCard({
  cardRef,
  sessionMode,
  trips = [],
  currentUid = '',
  isAnonymous = false,
  supportsAccountLinking = false,
  pushEnabled,
  notificationPrefs,
  activeTripName,
  installBrandName,
  pwaStandalone,
  pwaInstalling,
  pwaCanInstallPrompt,
  pwaIosEligible,
  showIosGuestInstallGuard = false,
  detailsOpen,
  wipeResetCount,
  onSetDetailsOpen,
  onEnablePush,
  onDisablePush,
  onSaveNotificationPreferences,
  onTriggerPwaInstall,
  onOpenPwaGuide,
  onOpenCreateAccount,
}: PushAndInstallCardProps) {
  const { locale, t } = useI18n();
  const obs = getOnboardingStrings(locale);
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);

  const isNoSession = sessionMode === 'noSession';
  const tripEligibilityRows = !isNoSession
    ? trips.map((item) => {
        const myMember = item.myMemberId
          ? (item.members.find((m) => m.id === item.myMemberId) ?? null)
          : currentUid
            ? (item.members.find((m) => !m.isArchived && m.claimedByUids.includes(currentUid)) ?? null)
            : null;
        const isProtected = myMember ? isMemberProtected(myMember.protectionMode) : false;
        const isMuted = notificationPrefs.mutedTripIds.includes(item.trip.id);
        return {
          tripId: item.trip.id,
          tripName: item.trip.name,
          isProtected,
          isMuted,
        };
      })
    : [];
  const hasAnyProtectedTrip = tripEligibilityRows.some((r) => r.isProtected);
  const showAllOpenGuestPushHint =
    !isNoSession &&
    supportsAccountLinking &&
    isAnonymous &&
    tripEligibilityRows.length > 0 &&
    !hasAnyProtectedTrip;
  const [pushBusy, setPushBusy] = useState<boolean>(false);
  const [pushNotice, setPushNotice] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const latestPrefsRef = useRef<NotificationPreferences>(notificationPrefs);
  latestPrefsRef.current = notificationPrefs;
  const wipeResetCountRef = useRef<number>(wipeResetCount);
  wipeResetCountRef.current = wipeResetCount;
  const isNoSessionRef = useRef<boolean>(isNoSession);
  isNoSessionRef.current = isNoSession;

  useEffect(() => {
    if (wipeResetCount === 0) return;
    setPushNotice(null);
    setPushError(null);
    setPrefsNotice(null);
    setPrefsError(null);
  }, [wipeResetCount]);

  async function handleTogglePushRegistration() {
    if (pushBusy || isNoSession) return;
    const startWipeReset = wipeResetCountRef.current;
    setPushBusy(true);
    setPushError(null);
    setPushNotice(null);
    try {
      if (pushEnabled) {
        await onDisablePush();
        if (wipeResetCountRef.current !== startWipeReset || isNoSessionRef.current) return;
        setPushNotice(pws.pushDisabledNotice);
      } else {
        const res = await onEnablePush();
        if (wipeResetCountRef.current !== startWipeReset || isNoSessionRef.current) return;
        if (res.enabled) {
          setPushNotice(pws.pushEnabledNotice);
        } else {
          setPushError(pws.pushPermissionBlockedError);
        }
      }
    } catch (err: unknown) {
      if (wipeResetCountRef.current !== startWipeReset || isNoSessionRef.current) return;
      setPushError(formatLocalizedError(err, locale, pws.pushSaveErrorFallback));
    } finally {
      setPushBusy(false);
    }
  }

  async function handleUpdateNotificationPrefs(
    mutate: (current: NotificationPreferences) => NotificationPreferences,
  ) {
    if (isNoSession) return;
    setPrefsError(null);
    setPrefsNotice(null);
    const nextPrefs = mutate(latestPrefsRef.current);
    latestPrefsRef.current = nextPrefs;
    try {
      await onSaveNotificationPreferences(nextPrefs);
      setPrefsNotice(pws.pushPrefsSavedNotice);
    } catch (err: unknown) {
      setPrefsError(formatLocalizedError(err, locale, pws.pushSaveErrorFallback));
    }
  }

  return (
    <div className="space-y-5">
      {/* Card 1: Push Notifications & Privacy Preferences */}
      <div ref={cardRef} tabIndex={-1} className="outline-none">
        <Card data-testid="push-settings-card" padding="md" className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-semibold">{pws.pushHeading}</h3>
            <p className="text-xs text-[var(--rm-muted)] break-words">{pws.pushDesc}</p>
          </div>

          {pwaIosEligible ? (
            <Callout
              variant="warning"
              title={pws.iosPushStandaloneTitle}
              data-testid="ios-push-standalone-callout"
            >
              {pws.iosPushStandaloneBody(installBrandName)}
            </Callout>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-2.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)]">
              <span className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] min-w-0 sm:flex-1 break-words [overflow-wrap:anywhere]">
                {pushEnabled ? pws.pushStatusEnabled : pws.pushStatusDisabled}
              </span>
              <Button
                variant={pushEnabled ? 'secondary' : 'primary'}
                size="sm"
                busy={pushBusy}
                busyLabel={pushEnabled ? pws.disablingPushBtn : pws.enablingPushBtn}
                disabled={isNoSession}
                aria-describedby={isNoSession ? 'push-no-session-hint' : undefined}
                data-testid="toggle-push-btn"
                onClick={() => void handleTogglePushRegistration()}
                className="self-start sm:self-auto sm:shrink-0"
              >
                {pushEnabled ? pws.disablePushBtn : pws.enablePushBtn}
              </Button>
            </div>
          )}

          {isNoSession && (
            <p
              id="push-no-session-hint"
              data-testid="push-no-session-hint"
              className="text-xs text-[var(--rm-muted)] break-words"
            >
              {uxs.profileNoSessionHint}
            </p>
          )}

          {pushError && (
            <Callout variant="danger" data-testid="push-settings-error">
              {pushError}
            </Callout>
          )}
          {pushNotice && (
            <p
              role="status"
              aria-live="polite"
              data-testid="push-settings-notice"
              className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
            >
              <CheckIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="min-w-0">{pushNotice}</span>
            </p>
          )}

          {showAllOpenGuestPushHint && (
            <Callout
              variant="info"
              size="xs"
              data-testid="push-guest-protection-hint"
              actions={
                onOpenCreateAccount ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    data-testid="push-guest-signup-btn"
                    onClick={onOpenCreateAccount}
                  >
                    {uxs.authTabCreateAccount}
                  </Button>
                ) : undefined
              }
            >
              {pws.pushGuestAllOpenNotice}
            </Callout>
          )}

          {tripEligibilityRows.length > 0 && (
            <div
              data-testid="push-eligibility-checklist"
              className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-[var(--rm-text)]">
                {pws.pushEligibilityHeading}
              </p>
              <ul className="divide-y divide-[var(--rm-border)]">
                {tripEligibilityRows.map((row) => (
                  <li
                    key={row.tripId}
                    data-testid={`push-eligibility-row-${row.tripId}`}
                    className="py-2 first:pt-0 last:pb-0 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-medium text-[var(--rm-text)] min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                        {row.tripName}
                      </span>
                      {!row.isProtected ? (
                        <Badge
                          variant="neutral"
                          icon={<LockIcon className="w-3 h-3 shrink-0" />}
                          data-testid={`push-eligibility-status-${row.tripId}`}
                        >
                          {pws.pushEligibilityNeedsProtectionBadge}
                        </Badge>
                      ) : row.isMuted ? (
                        <Badge
                          variant="neutral"
                          data-testid={`push-eligibility-status-${row.tripId}`}
                        >
                          {pws.pushEligibilityMutedBadge}
                        </Badge>
                      ) : (
                        <Badge
                          variant="primary"
                          icon={<CheckIcon className="w-3 h-3 shrink-0" />}
                          data-testid={`push-eligibility-status-${row.tripId}`}
                        >
                          {pws.pushEligibilityReadyBadge}
                        </Badge>
                      )}
                    </div>
                    {!row.isProtected && (
                      <p className="text-xs text-[var(--rm-muted)] break-words">
                        {pws.pushEligibilityNeedsProtectionHint}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Collapsible Lock-Screen Privacy Preview & 4 Category Switches */}
          <InlineDisclosure
            open={detailsOpen}
            onToggle={onSetDetailsOpen}
            summary={uxs.pushAdvancedDisclosureSummary}
            testId="push-advanced-disclosure"
            summaryTestId="push-advanced-summary"
          >
            <div className="space-y-3.5">
              <div className="space-y-2.5">
                <SwitchRow
                  testId="pref-hide-lockscreen-switch"
                  label={pws.hideLockScreenLabel}
                  description={pws.hideLockScreenDesc}
                  checked={notificationPrefs.hideLockScreenAmounts}
                  disabled={isNoSession}
                  onChange={() =>
                    void handleUpdateNotificationPrefs((cur) => ({
                      ...cur,
                      hideLockScreenAmounts: !cur.hideLockScreenAmounts,
                    }))
                  }
                />

                <div
                  data-testid="lockscreen-push-preview"
                  aria-live="polite"
                  className="p-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-[var(--rm-muted)]">
                    <span>{pws.lockScreenPreviewHeading}</span>
                    <span>
                      {notificationPrefs.hideLockScreenAmounts
                        ? pws.lockScreenPreviewModePrivate
                        : pws.lockScreenPreviewModeDetailed}
                    </span>
                  </div>
                  <div className="text-xs font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.lockScreenPreviewTitle(
                      resolveBrandName(t.appName),
                      activeTripName || pws.sampleTripFallback,
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--rm-text)] tabular-nums break-words [overflow-wrap:anywhere]">
                    {notificationPrefs.hideLockScreenAmounts
                      ? pws.lockScreenPreviewPrivateBody
                      : pws.lockScreenPreviewDetailedBody}
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[var(--rm-border)]">
                <h4 className="text-xs font-semibold text-[var(--rm-text)]">
                  {pws.categoriesGroupLabel}
                </h4>

                {(
                  [
                    {
                      testId: 'pref-added-switch',
                      checked: notificationPrefs.addedInvolvingMe,
                      label: pws.prefAddedLabel,
                      desc: pws.prefAddedDesc,
                      toggle: (cur: NotificationPreferences): NotificationPreferences => ({
                        ...cur,
                        addedInvolvingMe: !cur.addedInvolvingMe,
                      }),
                    },
                    {
                      testId: 'pref-edited-switch',
                      checked: notificationPrefs.editedInvolvingMe,
                      label: pws.prefEditedLabel,
                      desc: pws.prefEditedDesc,
                      toggle: (cur: NotificationPreferences): NotificationPreferences => ({
                        ...cur,
                        editedInvolvingMe: !cur.editedInvolvingMe,
                      }),
                    },
                    {
                      testId: 'pref-settled-switch',
                      checked: notificationPrefs.settledWithMe,
                      label: pws.prefSettledLabel,
                      desc: pws.prefSettledDesc,
                      toggle: (cur: NotificationPreferences): NotificationPreferences => ({
                        ...cur,
                        settledWithMe: !cur.settledWithMe,
                      }),
                    },
                    {
                      testId: 'pref-all-activity-switch',
                      checked: notificationPrefs.allTripActivity,
                      label: pws.prefAllActivityLabel,
                      desc: pws.prefAllActivityDesc,
                      toggle: (cur: NotificationPreferences): NotificationPreferences => ({
                        ...cur,
                        allTripActivity: !cur.allTripActivity,
                      }),
                    },
                  ] as const
                ).map((item) => (
                  <SwitchRow
                    key={item.testId}
                    testId={item.testId}
                    label={item.label}
                    description={item.desc}
                    checked={item.checked}
                    disabled={isNoSession}
                    onChange={() => void handleUpdateNotificationPrefs(item.toggle)}
                  />
                ))}
              </div>

              {/* Co-located preference toggle feedback */}
              {prefsError && (
                <Callout variant="danger" data-testid="push-prefs-error">
                  {prefsError}
                </Callout>
              )}
              {prefsNotice && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="push-prefs-notice"
                  className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
                >
                  <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="min-w-0">{prefsNotice}</span>
                </p>
              )}
            </div>
          </InlineDisclosure>
        </Card>
      </div>

      {/* Card 2: Dedicated App Install Card (single surviving visual guide CTA) */}
      <Card data-testid="account-pwa-install-helper" padding="md" className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-sm sm:text-base font-semibold">{pws.appInstallCardHeading}</h3>
          <p className="text-xs text-[var(--rm-muted)] break-words">
            {pwaStandalone ? pws.accountInstallAlreadyStandaloneNote : pws.accountInstallHelperDesc}
          </p>
        </div>
        {showIosGuestInstallGuard && (
          <Callout
            variant="warning"
            size="xs"
            title={obs.iosGuestPostJoinWarningTitle}
            data-testid="account-ios-guest-install-guard"
          >
            {obs.iosGuestPostJoinWarningBody}
          </Callout>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {pwaCanInstallPrompt && (
            <Button
              variant="primary"
              size="sm"
              busy={pwaInstalling}
              data-testid="account-pwa-install-btn"
              onClick={() => void onTriggerPwaInstall()}
            >
              {pws.installAppBtn}
            </Button>
          )}
          <Button
            variant={pwaIosEligible && !pwaCanInstallPrompt ? 'primary' : 'secondary'}
            size="sm"
            data-testid="account-open-pwa-guide-btn"
            onClick={() => onOpenPwaGuide(pwaIosEligible ? 'ios' : undefined)}
          >
            {pws.openVisualGuideBtn}
          </Button>
        </div>
      </Card>
    </div>
  );
}
