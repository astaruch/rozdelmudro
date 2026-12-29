import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { buildRevolutProfileUrl } from '../../domain/payments/validators';
import {
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  memberHasPin,
  type SyncAccountClaimSkipReason,
} from '../../domain/security/accessPolicy';
import type {
  NotificationPreferences,
  PaymentProfile,
  SavedPaymentTemplate,
  TripMember,
} from '../../domain/types';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getPaymentStrings } from '../../i18n/paymentStrings';
import { getPwaPushStrings } from '../../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { AccountInitialSection } from '../AccountSettingsView';
import {
  arePaymentTemplatesEqual,
  formatIbanGroups,
  hasAnyPaymentField,
  PaymentFieldsForm,
  type PaymentFieldsValues,
} from '../shared/PaymentFieldsForm';
import {
  Badge,
  Button,
  Callout,
  Card,
  CheckIcon,
  ExternalLinkIcon,
  InlineConfirm,
  InlineDisclosure,
  LockIcon,
  SegmentedControl,
  ShieldCheckIcon,
  SwitchRow,
  UserIcon,
} from '../ui';

type TripPaymentMode = 'global' | 'custom';

export interface TripMySettingsCardProps {
  tripId: string;
  myMember: TripMember | null;
  currentUid?: string;
  isCloudMode?: boolean;
  isAnonymousAccount?: boolean;
  accountDisplayName: string;
  myServerPaymentProfile: PaymentProfile | undefined;
  savedPaymentTemplate: SavedPaymentTemplate;
  notificationPrefs: NotificationPreferences;
  paymentSectionRef: RefObject<HTMLDivElement | null>;
  onBackToBalances?: () => void;
  onOpenAccount?: (opts?: { section?: AccountInitialSection }) => void;
  onRenameTripMember: (tripId: string, memberId: string, nextNickname: string) => Promise<void>;
  onUpdateGlobalDisplayName: (displayName: string) => Promise<unknown>;
  onSavePaymentProfile: (
    tripId: string,
    memberId: string,
    input: SavedPaymentTemplate,
    options?: { updateGlobalTemplate?: boolean },
  ) => Promise<PaymentProfile | null>;
  onDeletePaymentProfile: (tripId: string, memberId: string) => Promise<void>;
  onSetOrVerifyMemberPin: (input: {
    tripId: string;
    memberId: string;
    mode: 'set' | 'disable';
    pin?: string;
    currentPin?: string;
    confirmEvictOtherDevices?: boolean;
  }) => Promise<unknown>;
  onLockMyMemberToAccount?: (
    tripId: string,
    memberId: string,
    options?: { confirmAccountTakeover?: boolean },
  ) => Promise<{
    results: ReadonlyArray<{
      tripId: string;
      memberId: string;
      status: 'upgraded' | 'already-owned' | 'skipped';
      reason?: SyncAccountClaimSkipReason;
    }>;
  }>;
  onSaveNotificationPreferences: (prefs: NotificationPreferences) => Promise<unknown>;
}

export function TripMySettingsCard({
  tripId,
  myMember,
  currentUid = '',
  isCloudMode = false,
  isAnonymousAccount = false,
  accountDisplayName,
  myServerPaymentProfile,
  savedPaymentTemplate,
  notificationPrefs,
  paymentSectionRef,
  onBackToBalances,
  onOpenAccount,
  onRenameTripMember,
  onUpdateGlobalDisplayName,
  onSavePaymentProfile,
  onDeletePaymentProfile,
  onSetOrVerifyMemberPin,
  onLockMyMemberToAccount,
  onSaveNotificationPreferences,
}: TripMySettingsCardProps) {
  const { locale, t } = useI18n();
  const ps = getPaymentStrings(locale);
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);

  const latestPrefsRef = useRef<NotificationPreferences>(notificationPrefs);
  latestPrefsRef.current = notificationPrefs;
  const paymentFieldsEditSeqRef = useRef<number>(0);
  const profileNameEditSeqRef = useRef<number>(0);

  const hasGlobalTemplate = hasAnyPaymentField(savedPaymentTemplate);
  const hasTripPaymentProfile = hasAnyPaymentField(myServerPaymentProfile);
  const isTripSyncedWithGlobal =
    hasGlobalTemplate &&
    hasTripPaymentProfile &&
    arePaymentTemplatesEqual(myServerPaymentProfile, savedPaymentTemplate);
  const isFirstTimeInlineSetup = !hasGlobalTemplate && !hasTripPaymentProfile;

  const [userPickedPaymentMode, setUserPickedPaymentMode] = useState<TripPaymentMode | null>(null);
  const [saveAlsoGlobal, setSaveAlsoGlobal] = useState<boolean>(true);

  const [paymentFields, setPaymentFields] = useState<PaymentFieldsValues>({
    iban: myServerPaymentProfile?.iban ?? '',
    holderName: myServerPaymentProfile?.holderName ?? '',
    bic: myServerPaymentProfile?.bic ?? '',
    revtag: myServerPaymentProfile?.revtag ?? '',
    twintPhone: myServerPaymentProfile?.twintPhone ?? '',
  });
  const [seededPaymentFields, setSeededPaymentFields] = useState<PaymentFieldsValues>(() => ({
    iban: myServerPaymentProfile?.iban ?? '',
    holderName: myServerPaymentProfile?.holderName ?? '',
    bic: myServerPaymentProfile?.bic ?? '',
    revtag: myServerPaymentProfile?.revtag ?? '',
    twintPhone: myServerPaymentProfile?.twintPhone ?? '',
  }));
  const [paymentAction, setPaymentAction] = useState<
    'apply-global' | 'save-custom' | 'clear' | null
  >(null);
  const paymentSaving = paymentAction !== null;
  const paymentInFlightRef = useRef(false);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const serverProfileName = myMember?.nickname || accountDisplayName || '';
  const [profileName, setProfileName] = useState<string>(serverProfileName);
  const [seededProfileName, setSeededProfileName] = useState<string>(serverProfileName);
  const [profileSaving, setProfileSaving] = useState<boolean>(false);
  const profileInFlightRef = useRef(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [pinValue, setPinValue] = useState<string>('');
  const [pinConfirmEvict, setPinConfirmEvict] = useState<boolean>(false);
  const [pinAction, setPinAction] = useState<'set' | 'disable' | null>(null);
  const pinSaving = pinAction !== null;
  const pinInFlightRef = useRef(false);
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const pinDisclosureRef = useRef<HTMLDivElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const protectionBoxRef = useRef<HTMLDivElement | null>(null);
  const protectionHeadingId = useId();
  const lockAccountConfirmRef = useRef<HTMLInputElement | null>(null);

  const [lockAccountConfirmEvict, setLockAccountConfirmEvict] = useState<boolean>(false);
  const [lockAccountSource, setLockAccountSource] = useState<'protection' | 'iban' | null>(null);
  const lockAccountInFlightRef = useRef<boolean>(false);
  const [lockAccountNotice, setLockAccountNotice] = useState<string | null>(null);
  const [lockAccountError, setLockAccountError] = useState<string | null>(null);

  const myProtectionMode = myMember?.protectionMode ?? 'open';
  const myHasPin = memberHasPin(myProtectionMode);
  const myIsProtected = isMemberProtected(myProtectionMode);
  const myIsAccount = isAccountProtected(myProtectionMode);
  const myIsEffectiveOwner = myMember
    ? currentUid
      ? isEffectiveMemberOwner(myMember, currentUid)
      : true
    : false;
  const myIsAccountOwner = Boolean(
    myMember && myIsAccount && currentUid && myMember.accountOwnerUid === currentUid,
  );
  const myIsTempPinGuest = Boolean(myMember && myIsAccount && !myIsEffectiveOwner);
  const canEditTripPayments = !isCloudMode || (myIsProtected && myIsEffectiveOwner);
  const canUseGlobalWallet = !isCloudMode || !isAnonymousAccount;
  const needsEvictConfirmOnPinSet = Boolean(
    myMember && myProtectionMode === 'open' && myMember.claimedByUids.length > 1,
  );
  const canLockSlotToCurrentAccount = Boolean(
    isCloudMode &&
      !isAnonymousAccount &&
      !myIsAccount &&
      myMember &&
      onLockMyMemberToAccount,
  );
  const needsTakeoverConfirmOnLockAccount = Boolean(
    myMember &&
      myProtectionMode === 'open' &&
      myMember.claimedByUids.filter((u) => u !== currentUid).length > 0,
  );

  async function handleLockMyMemberToAccount(source: 'protection' | 'iban') {
    if (!myMember || !onLockMyMemberToAccount || lockAccountInFlightRef.current) return;
    setLockAccountNotice(null);
    setLockAccountError(null);
    if (needsTakeoverConfirmOnLockAccount && !lockAccountConfirmEvict) {
      setLockAccountError(uxs.tripLockAccountConfirmErr);
      if (source === 'iban') {
        protectionBoxRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        setTimeout(() => lockAccountConfirmRef.current?.focus({ preventScroll: true }), 0);
      }
      return;
    }
    lockAccountInFlightRef.current = true;
    setLockAccountSource(source);
    let succeeded = false;
    let shouldRevealProtectionCard = source === 'iban';
    try {
      const res = await onLockMyMemberToAccount(tripId, myMember.id, {
        confirmAccountTakeover: needsTakeoverConfirmOnLockAccount ? true : undefined,
      });
      const outcome = res.results[0];
      if (outcome?.status === 'upgraded' || outcome?.status === 'already-owned') {
        setLockAccountNotice(uxs.tripLockAccountSuccess);
        setLockAccountConfirmEvict(false);
        succeeded = true;
        shouldRevealProtectionCard = true;
      } else if (outcome?.reason === 'shared-pin-not-originator') {
        setLockAccountError(uxs.tripLockAccountSharedPinNote);
      } else if (outcome?.reason === 'confirm-takeover-required') {
        setLockAccountError(uxs.tripLockAccountConfirmErr);
      } else if (outcome?.reason === 'owned-by-other') {
        setLockAccountError(uxs.tripLockAccountOwnedByOtherErr);
      } else if (
        outcome?.reason === 'not-joined' ||
        outcome?.reason === 'not-member' ||
        outcome?.reason === 'not-claimed'
      ) {
        setLockAccountError(uxs.tripLockAccountDisconnectedErr);
      } else {
        setLockAccountError(t.settingsPinErrorFallback);
      }
    } catch (err: unknown) {
      setLockAccountError(formatLocalizedError(err, locale, t.settingsPinErrorFallback));
    } finally {
      lockAccountInFlightRef.current = false;
      setLockAccountSource(null);
      if (shouldRevealProtectionCard) {
        if (source === 'iban') {
          protectionBoxRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }
        if (succeeded || source === 'iban') {
          setTimeout(
            () => protectionBoxRef.current?.focus({ preventScroll: source === 'iban' }),
            0,
          );
        }
      }
    }
  }

  const [muteNotice, setMuteNotice] = useState<string | null>(null);
  const [muteError, setMuteError] = useState<string | null>(null);

  const memberScopeKey = `${tripId}:${myMember?.id ?? 'none'}`;
  const prevNicknameScopeRef = useRef<string>(memberScopeKey);
  const isNicknameDirty = profileName !== seededProfileName;
  const isNicknameDirtyRef = useRef<boolean>(false);
  isNicknameDirtyRef.current = isNicknameDirty;

  useEffect(() => {
    const scopeChanged = prevNicknameScopeRef.current !== memberScopeKey;
    prevNicknameScopeRef.current = memberScopeKey;
    if (scopeChanged || !isNicknameDirtyRef.current) {
      setProfileName(serverProfileName);
      setSeededProfileName(serverProfileName);
    }
  }, [memberScopeKey, serverProfileName]);

  const paymentSyncKey = [
    tripId,
    myMember?.id ?? 'none',
    myServerPaymentProfile?.updatedAtIso ?? 'none',
    myServerPaymentProfile?.iban ?? '',
    myServerPaymentProfile?.holderName ?? '',
    myServerPaymentProfile?.bic ?? '',
    myServerPaymentProfile?.revtag ?? '',
    myServerPaymentProfile?.twintPhone ?? '',
  ].join('::');

  const prevPaymentScopeRef = useRef<string>(memberScopeKey);
  const isPaymentDraftDirty = !arePaymentTemplatesEqual(paymentFields, seededPaymentFields);
  const isPaymentDraftDirtyRef = useRef<boolean>(false);
  isPaymentDraftDirtyRef.current = isPaymentDraftDirty;

  // R4-5: Keep unsaved custom drafts visible and inside `[data-rm-unsaved-draft="true"]`
  // even if a remote passive refresh clears or syncs `myServerPaymentProfile` before Save/Clear.
  const derivedDefaultPaymentMode: TripPaymentMode =
    (hasTripPaymentProfile && !isTripSyncedWithGlobal) || isPaymentDraftDirty ? 'custom' : 'global';
  const effectivePaymentMode: TripPaymentMode = userPickedPaymentMode ?? derivedDefaultPaymentMode;

  useEffect(() => {
    const scopeChanged = prevPaymentScopeRef.current !== memberScopeKey;
    prevPaymentScopeRef.current = memberScopeKey;
    if (scopeChanged || !isPaymentDraftDirtyRef.current) {
      const nextFields: PaymentFieldsValues = {
        iban: myServerPaymentProfile?.iban ?? '',
        holderName: myServerPaymentProfile?.holderName ?? '',
        bic: myServerPaymentProfile?.bic ?? '',
        revtag: myServerPaymentProfile?.revtag ?? '',
        twintPhone: myServerPaymentProfile?.twintPhone ?? '',
      };
      setPaymentFields(nextFields);
      setSeededPaymentFields(nextFields);
    }
  }, [
    memberScopeKey,
    paymentSyncKey,
    myServerPaymentProfile?.bic,
    myServerPaymentProfile?.holderName,
    myServerPaymentProfile?.iban,
    myServerPaymentProfile?.revtag,
    myServerPaymentProfile?.twintPhone,
  ]);

  useEffect(() => {
    setUserPickedPaymentMode(null);
    setSaveAlsoGlobal(true);
    setPaymentError(null);
    setPaymentNotice(null);
  }, [tripId]);

  const isTripMuted = notificationPrefs.mutedTripIds.includes(tripId);
  const isPaymentFormDirty =
    !arePaymentTemplatesEqual(paymentFields, myServerPaymentProfile) || isPaymentDraftDirty;
  const hasRemoteNicknameUpdate = isNicknameDirty && serverProfileName !== seededProfileName;
  const hasRemotePaymentUpdate =
    isPaymentDraftDirty && !arePaymentTemplatesEqual(myServerPaymentProfile, seededPaymentFields);

  function handleLoadLatestTripNickname() {
    setProfileName(serverProfileName);
    setSeededProfileName(serverProfileName);
    setProfileError(null);
  }

  function handleLoadLatestTripPayments() {
    const latestFields: PaymentFieldsValues = {
      iban: myServerPaymentProfile?.iban ?? '',
      holderName: myServerPaymentProfile?.holderName ?? '',
      bic: myServerPaymentProfile?.bic ?? '',
      revtag: myServerPaymentProfile?.revtag ?? '',
      twintPhone: myServerPaymentProfile?.twintPhone ?? '',
    };
    setPaymentFields(latestFields);
    setSeededPaymentFields(latestFields);
    setPaymentError(null);
  }
  const hasFormOrSavedTripPayments = Boolean(
    paymentFields.iban.trim() ||
      paymentFields.holderName.trim() ||
      paymentFields.bic.trim() ||
      paymentFields.revtag.trim() ||
      paymentFields.twintPhone.trim() ||
      hasTripPaymentProfile,
  );

  function handlePaymentFieldsChange(patch: Partial<PaymentFieldsValues>) {
    paymentFieldsEditSeqRef.current += 1;
    if (paymentInFlightRef.current) {
      setUserPickedPaymentMode('custom');
    }
    setPaymentFields((prev) => ({ ...prev, ...patch }));
    setPaymentError(null);
  }

  async function handleSaveMyTripNickname(e: FormEvent) {
    e.preventDefault();
    if (!myMember || profileInFlightRef.current || profileSaving) return;
    const trimmed = profileName.trim();
    if (!trimmed) return;
    const editSeqAtStart = profileNameEditSeqRef.current;
    profileInFlightRef.current = true;
    setProfileSaving(true);
    setProfileError(null);
    setProfileNotice(null);
    try {
      await onRenameTripMember(tripId, myMember.id, trimmed);
      if (!accountDisplayName) {
        await onUpdateGlobalDisplayName(trimmed);
      }
      if (profileNameEditSeqRef.current === editSeqAtStart) {
        setProfileName(trimmed);
      }
      setSeededProfileName(trimmed);
      setProfileNotice(t.settingsProfileSavedNotice);
    } catch (err: unknown) {
      setProfileError(formatLocalizedError(err, locale, t.expensesErrorFallback));
    } finally {
      profileInFlightRef.current = false;
      setProfileSaving(false);
    }
  }

  function handlePrefillFromGlobal() {
    paymentFieldsEditSeqRef.current += 1;
    setPaymentFields({
      iban: savedPaymentTemplate.iban ?? '',
      holderName: savedPaymentTemplate.holderName ?? '',
      bic: savedPaymentTemplate.bic ?? '',
      revtag: savedPaymentTemplate.revtag ?? '',
      twintPhone: savedPaymentTemplate.twintPhone ?? '',
    });
    setPaymentError(null);
    setPaymentNotice(ps.settingsPaymentPrefilledNotice);
  }

  async function handleApplyGlobalPaymentsToThisTrip() {
    if (!myMember || paymentInFlightRef.current || paymentSaving) return;
    const editSeqAtStart = paymentFieldsEditSeqRef.current;
    paymentInFlightRef.current = true;
    setPaymentAction('apply-global');
    setPaymentError(null);
    setPaymentNotice(null);
    try {
      const saved = await onSavePaymentProfile(tripId, myMember.id, savedPaymentTemplate, {
        updateGlobalTemplate: false,
      });
      const appliedSource = saved ?? savedPaymentTemplate;
      const appliedFields: PaymentFieldsValues = {
        iban: appliedSource.iban ?? '',
        holderName: appliedSource.holderName ?? '',
        bic: appliedSource.bic ?? '',
        revtag: appliedSource.revtag ?? '',
        twintPhone: appliedSource.twintPhone ?? '',
      };
      const editedDuringApply = paymentFieldsEditSeqRef.current !== editSeqAtStart;
      if (!editedDuringApply) {
        setPaymentFields(appliedFields);
      }
      setSeededPaymentFields(appliedFields);
      setUserPickedPaymentMode(editedDuringApply ? 'custom' : null);
      setPaymentNotice(uxs.tripPaymentsAppliedGlobalNotice);
    } catch (err: unknown) {
      setPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
    } finally {
      paymentInFlightRef.current = false;
      setPaymentAction(null);
    }
  }

  async function handleSaveTripPaymentForm(e: FormEvent, updateGlobalTemplate: boolean) {
    e.preventDefault();
    if (!myMember || paymentInFlightRef.current || paymentSaving) return;
    const editSeqAtStart = paymentFieldsEditSeqRef.current;
    paymentInFlightRef.current = true;
    setPaymentAction('save-custom');
    setPaymentError(null);
    setPaymentNotice(null);
    try {
      const saved = await onSavePaymentProfile(tripId, myMember.id, paymentFields, {
        updateGlobalTemplate,
      });
      const savedFields: PaymentFieldsValues = {
        iban: saved?.iban ?? '',
        holderName: saved?.holderName ?? '',
        bic: saved?.bic ?? '',
        revtag: saved?.revtag ?? '',
        twintPhone: saved?.twintPhone ?? '',
      };
      const editedDuringSave = paymentFieldsEditSeqRef.current !== editSeqAtStart;
      if (!editedDuringSave) {
        setPaymentFields(savedFields);
      }
      setSeededPaymentFields(savedFields);
      if (editedDuringSave) {
        setUserPickedPaymentMode('custom');
      } else if (updateGlobalTemplate) {
        setUserPickedPaymentMode(null);
      }
      if (saved === null) {
        setPaymentNotice(ps.paymentClearedNotice);
      } else {
        setPaymentNotice(ps.paymentSavedNotice);
      }
    } catch (err: unknown) {
      setPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
    } finally {
      paymentInFlightRef.current = false;
      setPaymentAction(null);
    }
  }

  async function handleClearTripPayment() {
    if (!myMember || paymentInFlightRef.current || paymentSaving || !hasFormOrSavedTripPayments) {
      return;
    }
    const editSeqAtStart = paymentFieldsEditSeqRef.current;
    paymentInFlightRef.current = true;
    setPaymentAction('clear');
    setPaymentError(null);
    setPaymentNotice(null);
    try {
      await onDeletePaymentProfile(tripId, myMember.id);
      const emptyFields: PaymentFieldsValues = {
        iban: '',
        holderName: '',
        bic: '',
        revtag: '',
        twintPhone: '',
      };
      const editedDuringClear = paymentFieldsEditSeqRef.current !== editSeqAtStart;
      if (!editedDuringClear) {
        setPaymentFields(emptyFields);
      } else {
        setUserPickedPaymentMode('custom');
      }
      setSeededPaymentFields(emptyFields);
      setPaymentNotice(ps.paymentClearedNotice);
    } catch (err: unknown) {
      setPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
      throw err;
    } finally {
      paymentInFlightRef.current = false;
      setPaymentAction(null);
    }
  }

  async function handlePinSubmit(mode: 'set' | 'disable') {
    if (!myMember || pinInFlightRef.current || pinSaving) return;
    if (mode === 'set' && needsEvictConfirmOnPinSet && !pinConfirmEvict) {
      setPinError(uxs.pinConfirmEvictRequiredErr);
      return;
    }
    pinInFlightRef.current = true;
    setPinAction(mode);
    setPinError(null);
    setPinNotice(null);
    try {
      await onSetOrVerifyMemberPin({
        tripId,
        memberId: myMember.id,
        mode,
        ...(mode === 'set'
          ? {
              pin: pinValue.trim(),
              ...(needsEvictConfirmOnPinSet ? { confirmEvictOtherDevices: true } : {}),
            }
          : myIsAccountOwner
            ? {}
            : { currentPin: pinValue.trim() }),
      });
      setPinValue('');
      setPinConfirmEvict(false);
      setPinNotice(t.settingsPinSavedNotice);
    } catch (err: unknown) {
      setPinError(formatLocalizedError(err, locale, t.settingsPinErrorFallback));
    } finally {
      pinInFlightRef.current = false;
      setPinAction(null);
    }
  }

  async function handleToggleMuteTrip() {
    setMuteError(null);
    const cur = latestPrefsRef.current;
    const alreadyMuted = cur.mutedTripIds.includes(tripId);
    const nextPrefs: NotificationPreferences = {
      ...cur,
      mutedTripIds: alreadyMuted
        ? cur.mutedTripIds.filter((id) => id !== tripId)
        : [...cur.mutedTripIds, tripId],
    };
    latestPrefsRef.current = nextPrefs;
    try {
      await onSaveNotificationPreferences(nextPrefs);
      setMuteNotice(pws.pushPrefsSavedNotice);
    } catch (err: unknown) {
      setMuteError(formatLocalizedError(err, locale, pws.pushSaveErrorFallback));
    }
  }

  const paymentFeedback = (
    <>
      {hasRemotePaymentUpdate && (
        <Callout
          variant="info"
          size="xs"
          live="polite"
          data-testid="trip-payment-remote-updated"
          actions={
            <Button
              variant="secondary"
              size="xs"
              data-testid="trip-payment-load-latest-btn"
              onClick={handleLoadLatestTripPayments}
            >
              {uxs.loadLatestBtn}
            </Button>
          }
        >
          {uxs.remoteFieldUpdatedNotice}
        </Callout>
      )}
      {paymentError && (
        <Callout variant="danger" size="xs" data-testid="payment-profile-error">
          {paymentError}
        </Callout>
      )}
      {paymentNotice && (
        <p
          role="status"
          aria-live="polite"
          data-testid="payment-profile-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{paymentNotice}</span>
        </p>
      )}
    </>
  );

  const liveTripRevolutProfileUrl = paymentFields.revtag
    ? buildRevolutProfileUrl(paymentFields.revtag)
    : null;
  const savedGlobalRevolutProfileUrl = savedPaymentTemplate.revtag
    ? buildRevolutProfileUrl(savedPaymentTemplate.revtag)
    : null;

  const paymentFormActions = (
    <InlineConfirm
      triggerLabel={uxs.tripPaymentsClearForTripBtn}
      triggerVariant="secondary"
      triggerTestId="clear-payment-profile-btn"
      confirmMessage={uxs.confirmClearTripPaymentsPrompt}
      confirmLabel={uxs.tripPaymentsClearForTripBtn}
      confirmTestId="confirm-clear-payment-profile-btn"
      cancelLabel={t.homeCancel}
      cancelTestId="cancel-clear-payment-profile-btn"
      tone="warning"
      busy={paymentAction === 'clear'}
      disabled={!hasFormOrSavedTripPayments || (paymentSaving && paymentAction !== 'clear')}
      onConfirm={handleClearTripPayment}
      className="pt-0.5"
      extraTriggerSlot={
        <>
          <Button
            type="submit"
            variant="primary"
            busy={paymentAction === 'save-custom'}
            busyLabel={ps.savingPaymentBtn}
            disabled={paymentSaving && paymentAction !== 'save-custom'}
            data-testid="save-payment-profile-btn"
          >
            {ps.savePaymentBtn}
          </Button>
          {liveTripRevolutProfileUrl && (
            <a
              href={liveTripRevolutProfileUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="trip-test-revolut-link"
              className="max-w-full min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-subtle)] text-[var(--rm-text)] text-sm leading-snug font-medium inline-flex items-center justify-center gap-1.5 text-center break-words [overflow-wrap:anywhere]"
            >
              <span>{ps.revolutTestMyLinkBtn}</span>
              <ExternalLinkIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="sr-only">{ps.opensInNewTabSrOnly}</span>
            </a>
          )}
        </>
      }
    />
  );

  return (
    <Card data-testid="trip-my-settings-card" className="space-y-5">
      <h3 className="text-sm sm:text-base font-semibold border-b border-[var(--rm-border)] pb-2">
        {uxs.myTripSettingsHeading}
      </h3>

      {!myMember ? (
        <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
          {uxs.myTripSettingsUnclaimedNotice}
        </p>
      ) : (
        <>
          {/* 4.0 Protection status summary */}
          <div
            ref={protectionBoxRef}
            role="group"
            aria-labelledby={protectionHeadingId}
            tabIndex={-1}
            data-testid="trip-protection-status-card"
            className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rm-focus-ring)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                id={protectionHeadingId}
                className="text-xs font-semibold text-[var(--rm-muted)]"
              >
                {uxs.tripProtectionHeading}
              </span>
              <Badge
                variant={myIsAccount ? 'primary' : 'neutral'}
                icon={
                  myIsAccount ? (
                    <ShieldCheckIcon className="w-3.5 h-3.5 shrink-0" />
                  ) : myHasPin ? (
                    <LockIcon className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <UserIcon className="w-3.5 h-3.5 shrink-0" />
                  )
                }
                data-testid="trip-protection-status-badge"
              >
                {myProtectionMode === 'account_pin'
                  ? uxs.tripProtectionAccountPinLabel
                  : myProtectionMode === 'account'
                    ? uxs.tripProtectionAccountLabel
                    : myProtectionMode === 'pin'
                      ? uxs.tripProtectionGuestPinLabel
                      : uxs.tripProtectionGuestLabel}
              </Badge>
            </div>
            <p className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
              {myIsTempPinGuest
                ? uxs.tripProtectionTempPinGuestDesc
                : myProtectionMode === 'account_pin'
                  ? uxs.tripProtectionAccountPinDesc
                  : myProtectionMode === 'account'
                    ? uxs.tripProtectionAccountDesc
                    : myProtectionMode === 'pin'
                      ? uxs.tripProtectionGuestPinDesc
                      : uxs.tripProtectionGuestDesc}
            </p>
            {isCloudMode && !myIsAccount && (
              canLockSlotToCurrentAccount ? (
                <div className="space-y-2 pt-0.5">
                  {needsTakeoverConfirmOnLockAccount && (
                    <label className="flex items-start gap-2.5 min-h-[44px] py-1 cursor-pointer">
                      <input
                        ref={lockAccountConfirmRef}
                        type="checkbox"
                        data-testid="trip-lock-account-confirm-checkbox"
                        checked={lockAccountConfirmEvict}
                        onChange={(e) => {
                          setLockAccountConfirmEvict(e.target.checked);
                          if (e.target.checked) setLockAccountError(null);
                        }}
                        className="h-5 w-5 mt-0.5 shrink-0 accent-[var(--rm-primary)] cursor-pointer"
                      />
                      <span className="text-xs font-medium text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                        {uxs.tripLockAccountConfirmLabel}
                      </span>
                    </label>
                  )}
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    busy={lockAccountSource === 'protection'}
                    busyLabel={uxs.tripLockAccountBusy}
                    disabled={lockAccountSource === 'iban'}
                    data-testid="trip-protection-lock-account-btn"
                    onClick={() => void handleLockMyMemberToAccount('protection')}
                  >
                    {uxs.tripLockAccountBtn}
                  </Button>
                </div>
              ) : (
                onOpenAccount && (
                  <div>
                    <Button
                      type="button"
                      variant="soft"
                      size="xs"
                      data-testid="trip-protection-upgrade-account-btn"
                      onClick={() => onOpenAccount()}
                    >
                      {uxs.tripProtectionUpgradeAccountBtn}
                    </Button>
                  </div>
                )
              )
            )}
            {lockAccountError && (
              <Callout
                variant="danger"
                size="xs"
                role="alert"
                data-testid="trip-lock-account-error"
              >
                {lockAccountError}
              </Callout>
            )}
            {lockAccountNotice && (
              <Callout
                variant="success"
                size="xs"
                live="polite"
                data-testid="trip-lock-account-notice"
              >
                {lockAccountNotice}
              </Callout>
            )}
          </div>

          {/* 4a. My Nickname in This Trip */}
          {isCloudMode && myIsTempPinGuest ? (
            <div className="space-y-1.5" data-testid="trip-nickname-readonly-section">
              <div className="text-sm font-medium">{uxs.myTripNicknameLabel}</div>
              <div className="min-h-[44px] px-3 py-2.5 rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-base text-[var(--rm-text)] break-words">
                {myMember.nickname}
              </div>
              <Callout variant="neutral" size="xs" data-testid="trip-nickname-owner-only-note">
                {uxs.tripProtectionTempPinGuestDesc}
              </Callout>
            </div>
          ) : (
            <form
              onSubmit={handleSaveMyTripNickname}
              data-rm-unsaved-draft={isNicknameDirty ? 'true' : undefined}
              className="space-y-2.5"
            >
              {hasRemoteNicknameUpdate && (
                <Callout
                  variant="info"
                  size="xs"
                  live="polite"
                  data-testid="trip-nickname-remote-updated"
                  actions={
                    <Button
                      variant="secondary"
                      size="xs"
                      data-testid="trip-nickname-load-latest-btn"
                      onClick={handleLoadLatestTripNickname}
                    >
                      {uxs.loadLatestBtn}
                    </Button>
                  }
                >
                  {uxs.remoteFieldUpdatedNotice}
                </Callout>
              )}
              <div>
                <label htmlFor="settings-profile-name" className="block text-sm font-medium mb-0.5">
                  {uxs.myTripNicknameLabel}
                </label>
                <p className="text-xs text-[var(--rm-muted)] mb-1.5 break-words">
                  {uxs.myTripNicknameDesc}
                </p>
                <input
                  id="settings-profile-name"
                  data-testid="settings-profile-name-input"
                  type="text"
                  maxLength={40}
                  value={profileName}
                  onChange={(e) => {
                    profileNameEditSeqRef.current += 1;
                    setProfileName(e.target.value);
                    setProfileNotice(null);
                    setProfileError(null);
                  }}
                  placeholder={t.settingsProfileNamePlaceholder}
                  className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
                />
              </div>

              {profileError && (
                <Callout variant="danger" size="xs">
                  {profileError}
                </Callout>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  busy={profileSaving}
                  disabled={!profileName.trim()}
                  data-testid="settings-save-profile-name"
                >
                  {t.settingsProfileSaveBtn}
                </Button>
                {profileNotice && (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--rm-pos)]"
                  >
                    <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{profileNotice}</span>
                  </span>
                )}
              </div>
            </form>
          )}

          {/* 4b. Payment Details for This Trip */}
          <div
            ref={paymentSectionRef}
            id="trip-payment-settings-card"
            data-testid="payment-settings-card"
            tabIndex={-1}
            className="border-t border-[var(--rm-border)] pt-4 space-y-3.5 outline-none"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-semibold">{uxs.tripPaymentsHeading}</h4>
                <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
                  {isFirstTimeInlineSetup ? uxs.tripPaymentsFirstTimeHint : uxs.tripPaymentsDesc}
                </p>
              </div>
              {onBackToBalances && (
                <Button
                  variant="soft"
                  size="xs"
                  data-testid="back-to-balances-btn"
                  onClick={onBackToBalances}
                  className="shrink-0"
                >
                  {uxs.backToBalancesBtn}
                </Button>
              )}
            </div>

            {!canEditTripPayments ? (
              myIsTempPinGuest ? (
                <Callout variant="neutral" size="xs" data-testid="trip-iban-owner-only-note">
                  {uxs.tripIbanOwnerOnlyBody}
                </Callout>
              ) : (
                <Callout
                  variant="info"
                  size="xs"
                  title={uxs.tripIbanLockedTitle}
                  data-testid="trip-iban-protection-gate"
                  actions={
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        data-testid="trip-iban-jump-to-pin-btn"
                        onClick={() => {
                          const detailsEl =
                            pinDisclosureRef.current?.querySelector<HTMLDetailsElement>('details');
                          if (detailsEl) {
                            detailsEl.open = true;
                          }
                          pinDisclosureRef.current?.scrollIntoView?.({
                            behavior: 'smooth',
                            block: 'start',
                          });
                          setTimeout(() => pinInputRef.current?.focus(), 0);
                        }}
                      >
                        {uxs.tripIbanJumpToPinBtn}
                      </Button>
                      {canLockSlotToCurrentAccount ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          busy={lockAccountSource === 'iban'}
                          busyLabel={uxs.tripLockAccountBusy}
                          disabled={lockAccountSource === 'protection'}
                          data-testid="trip-iban-lock-account-btn"
                          onClick={() => void handleLockMyMemberToAccount('iban')}
                        >
                          {uxs.tripLockAccountBtn}
                        </Button>
                      ) : (
                        onOpenAccount && (
                          <Button
                            type="button"
                            variant="primary"
                            size="xs"
                            data-testid="trip-iban-upgrade-account-btn"
                            onClick={() => onOpenAccount()}
                          >
                            {uxs.tripProtectionUpgradeAccountBtn}
                          </Button>
                        )
                      )}
                    </div>
                  }
                >
                  {uxs.tripIbanLockedBody}
                </Callout>
              )
            ) : isFirstTimeInlineSetup || !canUseGlobalWallet ? (
              <form
                onSubmit={(e) =>
                  void handleSaveTripPaymentForm(e, canUseGlobalWallet ? saveAlsoGlobal : false)
                }
                data-rm-unsaved-draft={isPaymentFormDirty ? 'true' : undefined}
                className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3"
              >
                <PaymentFieldsForm
                  locale={locale}
                  values={paymentFields}
                  onChange={handlePaymentFieldsChange}
                />

                {canUseGlobalWallet && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={saveAlsoGlobal}
                    data-testid="save-also-global-checkbox"
                    onClick={() => setSaveAlsoGlobal((v) => !v)}
                    className={`w-full min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold flex items-center gap-2.5 text-left cursor-pointer ${
                      saveAlsoGlobal
                        ? 'bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] border-[var(--rm-primary)]'
                        : 'bg-[var(--rm-surface)] text-[var(--rm-text)] border-[var(--rm-input-border)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-[18px] h-[18px] rounded-xs border flex items-center justify-center shrink-0 ${
                        saveAlsoGlobal
                          ? 'bg-[var(--rm-primary)] border-[var(--rm-primary)] text-[var(--rm-primary-fg)]'
                          : 'bg-[var(--rm-surface)] border-[var(--rm-input-border)]'
                      }`}
                    >
                      {saveAlsoGlobal && <CheckIcon className="w-3 h-3" />}
                    </span>
                    <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                      {uxs.saveAlsoGlobalCheckboxLabel}
                    </span>
                  </button>
                )}

                {paymentFeedback}
                {paymentFormActions}
              </form>
            ) : (
              <>
                <SegmentedControl<TripPaymentMode>
                  role="radiogroup"
                  columns={2}
                  size="sm"
                  ariaLabel={uxs.tripPaymentsModeAriaLabel}
                  value={effectivePaymentMode}
                  onChange={(next) => {
                    setUserPickedPaymentMode(next);
                    setPaymentError(null);
                    setPaymentNotice(null);
                  }}
                  options={[
                    {
                      value: 'global',
                      testId: 'payment-mode-global',
                      label: uxs.tripPaymentsModeGlobal,
                    },
                    {
                      value: 'custom',
                      testId: 'payment-mode-custom',
                      label: uxs.tripPaymentsModeCustom,
                    },
                  ]}
                />

                {effectivePaymentMode === 'global' ? (
                  <div className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3">
                    {!hasGlobalTemplate ? (
                      <div className="space-y-2.5">
                        {hasTripPaymentProfile && (
                          <Callout
                            variant="warning"
                            size="xs"
                            role="status"
                            data-testid="trip-custom-still-active-warning"
                          >
                            {uxs.tripPaymentsCustomStillActiveWarning}
                          </Callout>
                        )}
                        <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
                          {uxs.tripPaymentsGlobalEmptyBody}
                        </p>
                        {onOpenAccount && (
                          <Button
                            variant="primary"
                            size="sm"
                            data-testid="setup-global-payments-btn"
                            onClick={() => onOpenAccount({ section: 'payments' })}
                            className="text-left break-words"
                          >
                            {uxs.tripPaymentsSetupGlobalCta}
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1 text-xs sm:text-sm">
                            {savedPaymentTemplate.iban && (
                              <div className="font-mono font-semibold tabular-nums break-words">
                                {ps.ibanFieldLabel}: {formatIbanGroups(savedPaymentTemplate.iban)}
                              </div>
                            )}
                            {savedPaymentTemplate.holderName && (
                              <div className="text-[var(--rm-text)] break-words">
                                {ps.holderFieldLabel}: {savedPaymentTemplate.holderName}
                              </div>
                            )}
                            {savedPaymentTemplate.bic && (
                              <div className="font-mono text-xs text-[var(--rm-muted)] break-words">
                                {ps.bicFieldLabel}: {savedPaymentTemplate.bic}
                              </div>
                            )}
                            {savedPaymentTemplate.revtag && (
                              <div className="text-[var(--rm-text)] break-words">
                                Revolut: @{savedPaymentTemplate.revtag.replace(/^@/, '')}
                              </div>
                            )}
                            {savedPaymentTemplate.twintPhone && (
                              <div className="font-mono tabular-nums text-[var(--rm-text)] break-words">
                                TWINT: {savedPaymentTemplate.twintPhone}
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 max-w-full flex flex-wrap items-center gap-2">
                            {onOpenAccount && (
                              <Button
                                variant="secondaryAccent"
                                size="sm"
                                data-testid="edit-global-payments-btn"
                                onClick={() => onOpenAccount({ section: 'payments' })}
                                className="max-w-full"
                              >
                                {uxs.tripPaymentsEditGlobalLink}
                              </Button>
                            )}
                            {savedGlobalRevolutProfileUrl && (
                              <a
                                href={savedGlobalRevolutProfileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid="trip-global-test-revolut-link"
                                className="max-w-full min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-subtle)] text-[var(--rm-text)] text-sm leading-snug font-medium inline-flex items-center justify-center gap-1.5 text-center break-words [overflow-wrap:anywhere]"
                              >
                                <span>{ps.revolutTestMyLinkBtn}</span>
                                <ExternalLinkIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="sr-only">{ps.opensInNewTabSrOnly}</span>
                              </a>
                            )}
                          </div>
                        </div>

                        {paymentFeedback}

                        {isTripSyncedWithGlobal ? (
                          <div className="space-y-2 pt-1 border-t border-[var(--rm-border)]">
                            <InlineConfirm
                              triggerLabel={uxs.tripPaymentsClearForTripBtn}
                              triggerVariant="secondary"
                              triggerTestId="clear-payment-profile-btn"
                              confirmMessage={uxs.confirmClearTripPaymentsPrompt}
                              confirmLabel={uxs.tripPaymentsClearForTripBtn}
                              confirmTestId="confirm-clear-payment-profile-btn"
                              cancelLabel={t.homeCancel}
                              cancelTestId="cancel-clear-payment-profile-btn"
                              tone="warning"
                              busy={paymentAction === 'clear'}
                              disabled={
                                !hasFormOrSavedTripPayments ||
                                (paymentSaving && paymentAction !== 'clear')
                              }
                              onConfirm={handleClearTripPayment}
                              extraTriggerSlot={
                                <Badge
                                  variant="primary"
                                  icon={<CheckIcon className="w-3 h-3 shrink-0" />}
                                  data-testid="trip-global-payment-synced-badge"
                                >
                                  {uxs.tripPaymentsSyncedBadge}
                                </Badge>
                              }
                            />
                          </div>
                        ) : hasTripPaymentProfile ? (
                          <div className="space-y-2.5 pt-1 border-t border-[var(--rm-border)]">
                            <Callout
                              variant="warning"
                              size="xs"
                              role="status"
                              data-testid="trip-custom-still-active-warning"
                            >
                              {uxs.tripPaymentsCustomStillActiveWarning}
                            </Callout>
                            <Button
                              variant="primary"
                              size="sm"
                              busy={paymentAction === 'apply-global'}
                              busyLabel={ps.savingPaymentBtn}
                              disabled={paymentSaving && paymentAction !== 'apply-global'}
                              data-testid="apply-global-payment-to-trip-btn"
                              onClick={() => void handleApplyGlobalPaymentsToThisTrip()}
                            >
                              {uxs.tripPaymentsOverwriteWithGlobalBtn}
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-2 pt-1 border-t border-[var(--rm-border)]">
                            <p className="text-xs text-[var(--rm-muted)] break-words">
                              {uxs.tripPaymentsUnsyncedHint}
                            </p>
                            <Button
                              variant="primary"
                              size="sm"
                              busy={paymentAction === 'apply-global'}
                              busyLabel={ps.savingPaymentBtn}
                              disabled={paymentSaving && paymentAction !== 'apply-global'}
                              data-testid="apply-global-payment-to-trip-btn"
                              onClick={() => void handleApplyGlobalPaymentsToThisTrip()}
                            >
                              {uxs.tripPaymentsApplyGlobalBtn}
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => void handleSaveTripPaymentForm(e, false)}
                    data-rm-unsaved-draft={isPaymentFormDirty ? 'true' : undefined}
                    className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3"
                  >
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {uxs.tripPaymentsCustomHint}
                    </p>

                    {hasGlobalTemplate && (
                      <div>
                        <Button
                          variant="soft"
                          size="sm"
                          disabled={paymentSaving}
                          data-testid="prefill-payment-profile-btn"
                          onClick={handlePrefillFromGlobal}
                        >
                          {ps.settingsPaymentPrefillBtn}
                        </Button>
                      </div>
                    )}

                    <PaymentFieldsForm
                      locale={locale}
                      values={paymentFields}
                      onChange={handlePaymentFieldsChange}
                    />

                    {paymentFeedback}
                    {paymentFormActions}
                  </form>
                )}
              </>
            )}
          </div>

          {/* 4c. 4-Digit Entry PIN Lock (Collapsed behind InlineDisclosure) */}
          <div ref={pinDisclosureRef} className="border-t border-[var(--rm-border)] pt-4">
            <InlineDisclosure
              testId="trip-pin-disclosure"
              summaryTestId="trip-pin-disclosure-summary"
              summary={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t.settingsPinHeading}</span>
                  <Badge
                    variant={myHasPin ? 'primary' : 'neutral'}
                    icon={myHasPin ? <LockIcon className="w-3 h-3" /> : undefined}
                  >
                    {myHasPin ? uxs.badgePin : t.settingsPinStatusUnlocked}
                  </Badge>
                </span>
              }
            >
              <div className="space-y-3">
                <p className="text-xs text-[var(--rm-muted)] break-words">{t.settingsPinDesc}</p>

                {isCloudMode && myIsTempPinGuest ? (
                  <Callout variant="neutral" size="xs" data-testid="pin-temp-guest-readonly-note">
                    {uxs.tripProtectionTempPinGuestDesc}
                  </Callout>
                ) : (
                  <>
                    <p className="text-xs font-semibold">
                      {myHasPin ? t.settingsPinStatusLocked : t.settingsPinStatusUnlocked}
                    </p>

                    {myProtectionMode === 'pin' && (
                      <p className="text-xs text-[var(--rm-muted)] break-words">
                        {uxs.pinDisableClearsIbanHint}
                      </p>
                    )}

                    {myIsAccountOwner && myHasPin && (
                      <p className="text-xs text-[var(--rm-muted)] break-words">
                        {uxs.pinAccountOwnerNoCurrentPinHint}
                      </p>
                    )}

                    <div className="max-w-xs">
                      <label htmlFor="member-pin-input" className="block text-sm font-medium mb-1">
                        {myHasPin && !myIsAccountOwner
                          ? t.settingsPinCurrentInputLabel
                          : t.settingsPinInputLabel}
                      </label>
                      <input
                        ref={pinInputRef}
                        id="member-pin-input"
                        data-testid="member-pin-input"
                        type="password"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={4}
                        disabled={pinSaving}
                        value={pinValue}
                        onChange={(e) => setPinValue(e.target.value)}
                        placeholder="0000"
                        className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
                      />
                    </div>

                    {needsEvictConfirmOnPinSet && (
                      <label className="flex items-start gap-2.5 min-h-[44px] py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pinConfirmEvict}
                          disabled={pinSaving}
                          data-testid="pin-confirm-evict-checkbox"
                          onChange={(e) => {
                            setPinConfirmEvict(e.target.checked);
                            if (e.target.checked) setPinError(null);
                          }}
                          className="h-5 w-5 mt-0.5 shrink-0 accent-[var(--rm-primary)] cursor-pointer"
                        />
                        <span className="text-xs sm:text-sm font-medium text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                          {uxs.pinConfirmEvictLabel}
                        </span>
                      </label>
                    )}

                    {pinError && (
                      <Callout variant="danger" size="xs">
                        {pinError}
                      </Callout>
                    )}
                    {pinNotice && (
                      <p
                        role="status"
                        className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
                      >
                        <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="min-w-0">{pinNotice}</span>
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {!myHasPin ? (
                        <Button
                          variant="primary"
                          busy={pinAction === 'set'}
                          busyLabel={t.busySavingLabel}
                          disabled={pinAction === 'disable'}
                          data-testid="enable-pin-btn"
                          onClick={() => void handlePinSubmit('set')}
                        >
                          {t.settingsPinEnableBtn}
                        </Button>
                      ) : (
                        <>
                          {myIsAccountOwner && (
                            <Button
                              variant="secondary"
                              busy={pinAction === 'set'}
                              busyLabel={t.busySavingLabel}
                              disabled={pinAction === 'disable'}
                              data-testid="update-pin-btn"
                              onClick={() => void handlePinSubmit('set')}
                            >
                              {uxs.pinAccountOwnerUpdateBtn}
                            </Button>
                          )}
                          <Button
                            variant="subtle"
                            busy={pinAction === 'disable'}
                            busyLabel={t.busySavingLabel}
                            disabled={pinAction === 'set'}
                            data-testid="disable-pin-btn"
                            onClick={() => void handlePinSubmit('disable')}
                          >
                            {t.settingsPinDisableBtn}
                          </Button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </InlineDisclosure>
          </div>
        </>
      )}

      {/* 4d. Mute Notifications for This Trip */}
      <div className="border-t border-[var(--rm-border)] pt-4 space-y-2">
        <h4 className="text-sm font-semibold">{uxs.tripMuteHeading}</h4>

        <SwitchRow
          testId="pref-mute-trip-switch"
          label={uxs.tripMuteSwitchLabel}
          description={pws.muteCurrentTripDesc}
          checked={isTripMuted}
          onChange={() => void handleToggleMuteTrip()}
        />

        {muteError && (
          <Callout variant="danger" size="xs">
            {muteError}
          </Callout>
        )}
        {muteNotice && (
          <p
            role="status"
            className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
          >
            <CheckIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="min-w-0">{muteNotice}</span>
          </p>
        )}
      </div>
    </Card>
  );
}
