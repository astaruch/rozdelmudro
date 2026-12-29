import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMinorUnits, getCurrencyDecimals, isSupportedCurrency } from '../domain/math';
import { buildPaymentNote } from '../domain/payments/note';
import {
  sliceUtf16Safe,
  stripLoneSurrogates,
  validateAndNormalizeBic,
  validateAndNormalizeIban,
  validateRevtag,
  validateTwintPhone,
} from '../domain/payments/validators';
import type {
  PaymentProfile,
  SettlementTransfer,
  SupportedCurrency,
} from '../domain/types';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../hooks/useDelayedFlag';
import { resolveBrandName } from '../i18n/brandName';
import { formatLocalizedError } from '../i18n/errorMessages';
import { useI18n } from '../i18n/I18nContext';
import { getPaymentStrings } from '../i18n/paymentStrings';
import { getPwaPushStrings } from '../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import { getCachedFxRate, type CachedFxRateEntry } from '../storage';
import { loadLazyChunk } from '../pwa/loadLazyChunk';
import { arePaymentTemplatesEqual } from './shared/PaymentFieldsForm';
import {
  Badge,
  Button,
  Callout,
  CopyButton,
  ExternalLinkIcon,
  copyTextWithFallback,
  ModalSheet,
  SegmentedControl,
  SpinnerIcon,
} from './ui';

type PaymentsModule = typeof import('../domain/payments');
type QrTabMode = 'domestic' | 'sepa';

const MAX_TRANSFER_MINOR_UNITS = 99_999_999_999;

export interface PaymentModalProps {
  transfer: SettlementTransfer;
  fromMemberName: string;
  toMemberName: string;
  tripName: string;
  baseCurrency: SupportedCurrency;
  recipientProfile?: PaymentProfile;
  recipientIsClaimed?: boolean;
  isRecipientMe?: boolean;
  isReadOnlyDemo?: boolean;
  isOnline?: boolean;
  isReloadDisabled?: boolean;
  tripShareUrl?: string;
  inviteUrl?: string;
  onClose: () => void;
  onMarkPaid: (transfer: SettlementTransfer) => Promise<void>;
  onOpenSettings?: () => void;
  onReloadApp?: () => void;
}

function sanitizeDisplayText(raw: unknown, maxLength = 140): string {
  if (typeof raw !== 'string') return '';
  const cleaned = stripLoneSurrogates(raw)
    .replace(/[\t\r\n]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return sliceUtf16Safe(cleaned, maxLength).trim();
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function formatIbanGroups(iban: string): string {
  return iban
    .replace(/[\s-]+/g, '')
    .toUpperCase()
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

export function PaymentModal({
  transfer,
  fromMemberName,
  toMemberName,
  tripName,
  baseCurrency,
  recipientProfile,
  recipientIsClaimed = false,
  isRecipientMe = false,
  isReadOnlyDemo = false,
  isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true,
  isReloadDisabled = false,
  tripShareUrl,
  inviteUrl,
  onClose,
  onMarkPaid,
  onOpenSettings,
  onReloadApp,
}: PaymentModalProps) {
  const { locale } = useI18n();
  const ps = getPaymentStrings(locale);
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);

  const [paymentsMod, setPaymentsMod] = useState<PaymentsModule | null>(null);
  const [helpersState, setHelpersState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [helpersAttempt, setHelpersAttempt] = useState<number>(0);
  const [helpersFailedCount, setHelpersFailedCount] = useState<number>(0);
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;
  const wasOfflineHelpersErrorRef = useRef<boolean>(false);
  const [qrMode, setQrMode] = useState<QrTabMode>('domestic');
  const [qrState, setQrState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrAttempt, setQrAttempt] = useState<number>(0);
  const [cachedChfEntry, setCachedChfEntry] = useState<CachedFxRateEntry | null>(null);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);
  const [requestingDetails, setRequestingDetails] = useState<boolean>(false);
  const requestDetailsInFlightRef = useRef(false);
  const [markingPaid, setMarkingPaid] = useState<boolean>(false);
  const markingPaidInFlightRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const showHelpersSpinner = useDelayedFlag(
    !paymentsMod && helpersState !== 'error',
    ASYNC_BUSY_SHOW_DELAY_MS,
  );
  const showQrSpinner = useDelayedFlag(qrState === 'loading', ASYNC_BUSY_SHOW_DELAY_MS);

  // Defense-in-depth: only ever display banking details configured directly by the claimed owner.
  // Freeze the displayed snapshot (profile + QR note names) at modal mount so background refreshes
  // never silently swap a live QR code while the payer is scanning it.
  const liveEffectiveProfile =
    recipientProfile?.configuredByOwner === true ? recipientProfile : undefined;
  const [frozenProfile, setFrozenProfile] = useState<PaymentProfile | undefined>(
    () => liveEffectiveProfile,
  );
  const [frozenFromMemberName, setFrozenFromMemberName] = useState<string>(() => fromMemberName);
  const [frozenToMemberName, setFrozenToMemberName] = useState<string>(() => toMemberName);
  const [frozenTripName, setFrozenTripName] = useState<string>(() => tripName);
  const effectiveProfile = frozenProfile;
  const hasLiveProfileChanged =
    Boolean(frozenProfile?.configuredByOwner) !== Boolean(liveEffectiveProfile?.configuredByOwner) ||
    !arePaymentTemplatesEqual(frozenProfile, liveEffectiveProfile);

  const rawPayerForNote = sanitizeDisplayText(frozenFromMemberName, 60);
  const safeFromMemberName = rawPayerForNote || ps.defaultMemberFallback;
  const safeToMemberName =
    sanitizeDisplayText(frozenToMemberName, 60) || ps.defaultRecipientFallback;
  const safeTripName = sanitizeDisplayText(frozenTripName, 80) || ps.defaultTripFallback;

  const hasIban = Boolean(
    typeof effectiveProfile?.iban === 'string' && effectiveProfile.iban.trim(),
  );
  const hasRevtag = Boolean(
    typeof effectiveProfile?.revtag === 'string' && effectiveProfile.revtag.trim(),
  );
  const hasTwint = Boolean(
    typeof effectiveProfile?.twintPhone === 'string' && effectiveProfile.twintPhone.trim(),
  );
  const hasAnyMethod = hasIban || hasRevtag || hasTwint;

  const fallbackValidation = useMemo(() => {
    const ibanRes =
      hasIban && effectiveProfile?.iban ? validateAndNormalizeIban(effectiveProfile.iban) : null;
    const bicRes =
      effectiveProfile?.bic ? validateAndNormalizeBic(effectiveProfile.bic) : null;
    const revtagRes =
      hasRevtag && effectiveProfile?.revtag ? validateRevtag(effectiveProfile.revtag) : null;
    const twintRes =
      hasTwint && effectiveProfile?.twintPhone
        ? validateTwintPhone(effectiveProfile.twintPhone)
        : null;
    const validIban = ibanRes?.ok ? ibanRes.iban : null;
    const validBic = bicRes?.ok ? bicRes.bic : null;
    const validRevtag = revtagRes?.ok ? revtagRes.revtag : null;
    const validTwint = twintRes?.ok ? twintRes.phone : null;
    const cleanedHolderName = sanitizeDisplayText(effectiveProfile?.holderName, 70);
    const hasValidCopyableDetails = Boolean(validIban || validRevtag || validTwint);
    const hasInvalidOnlyDetails = hasAnyMethod && !hasValidCopyableDetails;
    return {
      validIban,
      validBic,
      validRevtag,
      validTwint,
      cleanedHolderName,
      hasValidCopyableDetails,
      hasInvalidOnlyDetails,
      hasInvalidIban: Boolean(ibanRes && !ibanRes.ok),
    };
  }, [effectiveProfile, hasAnyMethod, hasIban, hasRevtag, hasTwint]);

  const isValidTransferAmount =
    typeof transfer?.amountMinor === 'number' &&
    Number.isSafeInteger(transfer.amountMinor) &&
    transfer.amountMinor > 0 &&
    transfer.amountMinor <= MAX_TRANSFER_MINOR_UNITS &&
    isSupportedCurrency(baseCurrency);

  const asciiBrandPrefix = resolveBrandName('RozdelMudro', { ascii: true });
  const paymentNote = useMemo(
    () =>
      buildPaymentNote({
        brandPrefix: asciiBrandPrefix,
        payerName: rawPayerForNote,
        tripName: safeTripName,
        mode: 'standard',
      }),
    [asciiBrandPrefix, rawPayerForNote, safeTripName],
  );
  const payBySquarePaymentNote = useMemo(
    () =>
      buildPaymentNote({
        brandPrefix: asciiBrandPrefix,
        payerName: rawPayerForNote,
        tripName: safeTripName,
        mode: 'payBySquare',
      }),
    [asciiBrandPrefix, rawPayerForNote, safeTripName],
  );
  const spaydPaymentNote = useMemo(
    () =>
      buildPaymentNote({
        brandPrefix: asciiBrandPrefix,
        payerName: rawPayerForNote,
        tripName: safeTripName,
        mode: 'spayd',
      }),
    [asciiBrandPrefix, rawPayerForNote, safeTripName],
  );
  const revolutPaymentNote = useMemo(
    () =>
      buildPaymentNote({
        brandPrefix: asciiBrandPrefix,
        payerName: rawPayerForNote,
        tripName: safeTripName,
        mode: 'revolut',
      }),
    [asciiBrandPrefix, rawPayerForNote, safeTripName],
  );
  const formattedTransferAmount = isValidTransferAmount
    ? formatMinorUnits(transfer.amountMinor, baseCurrency, locale)
    : '—';
  const fallbackPlainAmount = isValidTransferAmount
    ? getCurrencyDecimals(baseCurrency) === 0
      ? String(transfer.amountMinor)
      : `${Math.trunc(transfer.amountMinor / 100)}.${String(Math.abs(transfer.amountMinor % 100)).padStart(2, '0')}`
    : '';

  // Lazy-load `../domain/payments` so `bysquare` & `qrcode` remain in their separate chunk
  useEffect(() => {
    let cancelled = false;
    if (!hasAnyMethod) {
      setHelpersState('idle');
      wasOfflineHelpersErrorRef.current = false;
      return;
    }
    wasOfflineHelpersErrorRef.current = false;
    setHelpersState('loading');
    void (async () => {
      try {
        const mod = await loadLazyChunk(
          () => import('../domain/payments'),
          (m) =>
            Boolean(
              m &&
                typeof m.validateAndNormalizeIban === 'function' &&
                typeof m.renderQrSvgDataUrl === 'function',
            ),
        );
        if (!cancelled) {
          setPaymentsMod(mod);
          setHelpersState('ready');
          setHelpersFailedCount(0);
          wasOfflineHelpersErrorRef.current = false;
        }
      } catch {
        if (!cancelled) {
          setPaymentsMod(null);
          setHelpersState('error');
          if (!isOnlineRef.current) {
            wasOfflineHelpersErrorRef.current = true;
          } else {
            setHelpersFailedCount((prev) => prev + 1);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasAnyMethod, helpersAttempt]);

  useEffect(() => {
    if (!isOnline && hasAnyMethod && helpersState === 'error') {
      wasOfflineHelpersErrorRef.current = true;
      return;
    }
    if (isOnline && hasAnyMethod && helpersState === 'error' && wasOfflineHelpersErrorRef.current) {
      wasOfflineHelpersErrorRef.current = false;
      setHelpersAttempt((prev) => prev + 1);
    }
  }, [hasAnyMethod, helpersState, isOnline]);

  // Load cached ECB `baseCurrency -> CHF` rate when recipient configured Swiss TWINT on a non-CHF trip
  useEffect(() => {
    let cancelled = false;
    if (!hasTwint || baseCurrency === 'CHF') {
      setCachedChfEntry(null);
      return;
    }
    void (async () => {
      try {
        const direct = await getCachedFxRate(baseCurrency, 'CHF');
        if (direct) {
          if (!cancelled) setCachedChfEntry(direct);
          return;
        }
        const inverse = await getCachedFxRate('CHF', baseCurrency);
        if (inverse && inverse.rate > 0 && Number.isFinite(1 / inverse.rate)) {
          const invertedRate = 1 / inverse.rate;
          if (invertedRate > 0 && invertedRate < 1_000_000 && !cancelled) {
            setCachedChfEntry({
              ...inverse,
              fromCurrency: baseCurrency,
              toCurrency: 'CHF',
              rate: invertedRate,
            });
            return;
          }
        }
        if (!cancelled) setCachedChfEntry(null);
      } catch {
        if (!cancelled) setCachedChfEntry(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [baseCurrency, hasTwint]);

  const ibanDetails = useMemo(() => {
    if (!hasIban || !paymentsMod || !effectiveProfile?.iban) {
      return null;
    }
    const ibanCheck = paymentsMod.validateAndNormalizeIban(effectiveProfile.iban);
    if (!ibanCheck.ok) {
      return {
        valid: false as const,
        error: ibanCheck.error ?? 'Invalid IBAN',
      };
    }

    const countryCode = ibanCheck.countryCode;
    const isSlovak = countryCode === 'SK';
    const isCzech = countryCode === 'CZ';
    const isDomestic = isSlovak || isCzech;
    const canSwitchDomesticAndSepa = isDomestic && baseCurrency === 'EUR';
    const effectiveMode: QrTabMode = isDomestic
      ? baseCurrency === 'EUR'
        ? qrMode
        : 'domestic'
      : 'sepa';

    const cleanedProfileHolder = sanitizeDisplayText(effectiveProfile.holderName, 70);
    const effectiveHolder = cleanedProfileHolder || safeToMemberName;
    const rawBic = typeof effectiveProfile.bic === 'string' ? effectiveProfile.bic.trim() : '';
    const bicCheck = rawBic ? paymentsMod.validateAndNormalizeBic(rawBic) : null;
    const validNormalizedBic = bicCheck && bicCheck.ok ? bicCheck.bic : '';

    const plainAmount = isValidTransferAmount
      ? paymentsMod.formatMinorUnitsForPayment(transfer.amountMinor, baseCurrency)
      : '';

    if (effectiveMode === 'domestic' && isSlovak) {
      const skRes = paymentsMod.encodeSlovakPayBySquare({
        iban: ibanCheck.iban,
        bic: effectiveProfile.bic,
        amountMinor: transfer.amountMinor,
        currency: baseCurrency,
        holderName: effectiveHolder,
        note: payBySquarePaymentNote,
      });
      return {
        valid: true as const,
        iban: ibanCheck.iban,
        bic: validNormalizedBic,
        holderName: effectiveHolder,
        countryCode,
        isSlovak,
        isCzech,
        canSwitchDomesticAndSepa,
        effectiveMode,
        plainAmount,
        standardLabel: ps.qrTabSlovak,
        standardDesc: ps.qrStandardSlovakDesc,
        note: payBySquarePaymentNote,
        qrPayload: skRes.ok ? skRes.payload : null,
        qrInfoKind: skRes.ok ? null : ('error' as const),
        qrInfoMessage: skRes.ok ? null : skRes.error,
        showCzCurrencyWarning: false,
      };
    }

    if (effectiveMode === 'domestic' && isCzech) {
      const czRes = paymentsMod.encodeCzechSpayd({
        iban: ibanCheck.iban,
        bic: effectiveProfile.bic,
        amountMinor: transfer.amountMinor,
        currency: baseCurrency,
        holderName: effectiveHolder,
        note: spaydPaymentNote,
      });
      return {
        valid: true as const,
        iban: ibanCheck.iban,
        bic: validNormalizedBic,
        holderName: effectiveHolder,
        countryCode,
        isSlovak,
        isCzech,
        canSwitchDomesticAndSepa,
        effectiveMode,
        plainAmount,
        standardLabel: ps.qrTabCzech,
        standardDesc: ps.qrStandardCzechDesc,
        note: spaydPaymentNote,
        qrPayload: czRes.ok ? czRes.payload : null,
        qrInfoKind: czRes.ok ? null : ('error' as const),
        qrInfoMessage: czRes.ok ? null : czRes.error,
        showCzCurrencyWarning: czRes.ok ? czRes.nonCzkWarning : baseCurrency !== 'CZK',
      };
    }

    // SEPA EPC QR mode (`effectiveMode === 'sepa'`)
    if (baseCurrency !== 'EUR') {
      return {
        valid: true as const,
        iban: ibanCheck.iban,
        bic: validNormalizedBic,
        holderName: effectiveHolder,
        countryCode,
        isSlovak,
        isCzech,
        canSwitchDomesticAndSepa,
        effectiveMode,
        plainAmount,
        standardLabel: ps.qrTabSepa,
        standardDesc: ps.qrStandardSepaDesc,
        note: paymentNote,
        qrPayload: null,
        qrInfoKind: 'eur-only' as const,
        qrInfoMessage: ps.sepaEurOnlyInfo(baseCurrency),
        showCzCurrencyWarning: false,
      };
    }

    const sepaRes = paymentsMod.encodeSepaEpcQr({
      iban: ibanCheck.iban,
      bic: effectiveProfile.bic,
      amountMinor: transfer.amountMinor,
      currency: 'EUR',
      holderName: effectiveHolder,
      note: paymentNote,
    });

    if (!sepaRes.ok) {
      const missingBic = sepaRes.error.includes('BIC is strictly required');
      const outsideSepa = sepaRes.error.includes('outside the SEPA');
      return {
        valid: true as const,
        iban: ibanCheck.iban,
        bic: validNormalizedBic,
        holderName: effectiveHolder,
        countryCode,
        isSlovak,
        isCzech,
        canSwitchDomesticAndSepa,
        effectiveMode,
        plainAmount,
        standardLabel: ps.qrTabSepa,
        standardDesc: ps.qrStandardSepaDesc,
        note: paymentNote,
        qrPayload: null,
        qrInfoKind: missingBic
          ? ('bic-required' as const)
          : outsideSepa
            ? ('outside-sepa' as const)
            : ('error' as const),
        qrInfoMessage: missingBic
          ? ps.sepaBicRequiredNote(countryCode)
          : outsideSepa
            ? ps.ibanUnsupportedQrNote(countryCode)
            : sepaRes.error,
        showCzCurrencyWarning: false,
      };
    }

    return {
      valid: true as const,
      iban: ibanCheck.iban,
      bic: sepaRes.bic || validNormalizedBic,
      holderName: effectiveHolder,
      countryCode,
      isSlovak,
      isCzech,
      canSwitchDomesticAndSepa,
      effectiveMode,
      plainAmount,
      standardLabel: ps.qrTabSepa,
      standardDesc: ps.qrStandardSepaDesc,
      note: sepaRes.encodedNote,
      qrPayload: sepaRes.payload,
      qrInfoKind: null,
      qrInfoMessage: null,
      showCzCurrencyWarning: false,
    };
  }, [
    baseCurrency,
    effectiveProfile,
    hasIban,
    isValidTransferAmount,
    payBySquarePaymentNote,
    paymentNote,
    paymentsMod,
    ps,
    qrMode,
    safeToMemberName,
    spaydPaymentNote,
    transfer.amountMinor,
  ]);

  const activeQrPayload = ibanDetails && ibanDetails.valid ? ibanDetails.qrPayload : null;

  useEffect(() => {
    let cancelled = false;
    if (!paymentsMod || !activeQrPayload) {
      setQrDataUrl(null);
      setQrState('idle');
      return;
    }
    setQrDataUrl(null);
    setQrState('loading');
    void paymentsMod.renderQrSvgDataUrl(activeQrPayload).then(
      (url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrState('error');
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeQrPayload, paymentsMod, qrAttempt]);

  const revolutDetails = useMemo(() => {
    if (!hasRevtag || !paymentsMod || !effectiveProfile?.revtag) {
      return null;
    }
    const res = paymentsMod.buildRevolutPayUrl({
      revtag: effectiveProfile.revtag,
      currency: baseCurrency,
      amountMinor: transfer.amountMinor,
      note: revolutPaymentNote,
    });
    if (!res.ok) {
      return { valid: false as const, error: res.error };
    }
    return { valid: true as const, ...res };
  }, [
    baseCurrency,
    effectiveProfile?.revtag,
    hasRevtag,
    paymentsMod,
    revolutPaymentNote,
    transfer.amountMinor,
  ]);

  const twintDetails = useMemo(() => {
    if (!hasTwint || !paymentsMod || !effectiveProfile?.twintPhone) {
      return null;
    }
    const res = paymentsMod.buildTwintPayHelper({
      twintPhone: effectiveProfile.twintPhone,
      tripCurrency: baseCurrency,
      amountMinor: transfer.amountMinor,
      ...(cachedChfEntry
        ? {
            cachedChfRate: cachedChfEntry.rate,
            cachedRateDate: cachedChfEntry.rateDate,
          }
        : {}),
    });
    return res.ok ? res : null;
  }, [
    baseCurrency,
    cachedChfEntry,
    effectiveProfile?.twintPhone,
    hasTwint,
    paymentsMod,
    transfer.amountMinor,
  ]);

  const hasRenderableSection = Boolean(
    (ibanDetails && ibanDetails.valid) || (revolutDetails && revolutDetails.valid) || twintDetails,
  );

  const hasInvalidProfileField = Boolean(
    paymentsMod &&
      ((hasIban &&
        effectiveProfile?.iban &&
        !paymentsMod.validateAndNormalizeIban(effectiveProfile.iban).ok) ||
        (hasRevtag &&
          effectiveProfile?.revtag &&
          !paymentsMod.validateRevtag(effectiveProfile.revtag).ok) ||
        (hasTwint &&
          effectiveProfile?.twintPhone &&
          !paymentsMod.validateTwintPhone(effectiveProfile.twintPhone).ok)),
  );

  async function handleMarkPaidClick() {
    if (!isValidTransferAmount || markingPaidInFlightRef.current || markingPaid) return;
    markingPaidInFlightRef.current = true;
    setMarkingPaid(true);
    setErrorMsg(null);
    try {
      await onMarkPaid(transfer);
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, ps.recordSettlementError));
    } finally {
      markingPaidInFlightRef.current = false;
      setMarkingPaid(false);
    }
  }

  async function handleRequestPaymentDetails() {
    if (requestDetailsInFlightRef.current || requestingDetails) return;
    requestDetailsInFlightRef.current = true;
    setRequestingDetails(true);
    setErrorMsg(null);
    try {
      const fallbackTripUrl =
        tripShareUrl ||
        (typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}${window.location.search}${window.location.hash}`
          : '');

      const message = recipientIsClaimed
        ? uxs.requestPaymentDetailsMessageJoined(
            safeToMemberName,
            formattedTransferAmount,
            safeTripName,
            fallbackTripUrl,
          )
        : uxs.requestPaymentDetailsMessageUnjoined(
            safeToMemberName,
            formattedTransferAmount,
            safeTripName,
            inviteUrl,
          );

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: safeTripName,
            text: message,
          });
          return;
        } catch (err: unknown) {
          if (isAbortError(err)) {
            return;
          }
          // Fall back to clipboard copy below
        }
      }

      const copied = await copyTextWithFallback(message);
      if (copied) {
        setErrorMsg(null);
        setRequestNotice(uxs.requestPaymentDetailsCopiedNotice(safeToMemberName));
      } else {
        setRequestNotice(null);
        setErrorMsg(uxs.copyFailedLabel);
      }
    } finally {
      requestDetailsInFlightRef.current = false;
      setRequestingDetails(false);
    }
  }

  function renderEmptyProfileFallback() {
    const showSelfCta = Boolean(onOpenSettings && isRecipientMe);

    return (
      <div
        data-testid="payment-modal-empty"
        className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3"
      >
        <h3 className="text-sm font-semibold break-words">
          {ps.emptyProfileTitle(safeToMemberName)}
        </h3>
        <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
          {ps.emptyProfileBody}
        </p>

        {requestNotice && (
          <Callout
            variant="success"
            size="xs"
            live="polite"
            data-testid="payment-request-details-notice"
          >
            {requestNotice}
          </Callout>
        )}

        {isReadOnlyDemo ? null : showSelfCta && onOpenSettings ? (
          <Button
            variant="secondary"
            size="xs"
            data-testid="payment-modal-open-settings"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          >
            {ps.openMyPaymentDetailsBtn}
          </Button>
        ) : !isRecipientMe ? (
          <Button
            variant="soft"
            size="xs"
            busy={requestingDetails}
            data-testid="payment-modal-request-details"
            onClick={() => void handleRequestPaymentDetails()}
            className="max-w-full text-left"
          >
            {uxs.requestPaymentDetailsBtn(safeToMemberName)}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <ModalSheet
      title={ps.modalTitle}
      titleId="payment-modal-title"
      headerMetaTestId={`pay-info-${transfer.fromMemberId}-${transfer.toMemberId}`}
      headerExtra={
        <>
          <p className="text-xs sm:text-sm font-semibold break-words [overflow-wrap:anywhere]">
            {ps.modalTransferLabel(safeFromMemberName, safeToMemberName)}
          </p>
          <div className="text-base sm:text-lg font-bold tabular-nums text-[var(--rm-text)]">
            {formattedTransferAmount}
          </div>
        </>
      }
      closeLabel={ps.modalCloseBtn}
      closeButtonText={ps.modalCloseBtn}
      closeDisabled={markingPaid}
      closeTestId="payment-modal-close"
      closeOnBackdropClick={false}
      dialogTestId="payment-modal"
      maxWidthClass="max-w-lg"
      onClose={onClose}
      footer={
        !isReadOnlyDemo ? (
          <Button
            variant="primary"
            size="md"
            fullWidth
            busy={markingPaid}
            busyLabel={ps.markingAsPaidBtn}
            disabled={!isValidTransferAmount}
            data-testid="payment-modal-mark-paid"
            onClick={() => void handleMarkPaidClick()}
          >
            {ps.markAsPaidBtn}
          </Button>
        ) : undefined
      }
    >

        {!isValidTransferAmount && (
          <Callout variant="danger" size="xs" data-testid="payment-invalid-amount-error">
            {ps.invalidTransferAmountError}
          </Callout>
        )}

        {errorMsg && (
          <Callout variant="danger" size="xs" data-testid="payment-modal-error">
            {errorMsg}
          </Callout>
        )}

        {isReadOnlyDemo && (
          <Callout variant="warning" size="xs" role="status" data-testid="payment-demo-qr-warning">
            {uxs.demoPaymentQrPreviewNote}
          </Callout>
        )}

        <span
          role="status"
          aria-live="polite"
          data-testid="payment-profile-changed-live-region"
          className="sr-only"
        >
          {hasLiveProfileChanged ? ps.paymentProfileChangedNotice : ''}
        </span>

        {hasLiveProfileChanged && (
          <Callout
            variant="info"
            size="xs"
            data-testid="payment-modal-profile-changed-banner"
            icon={
              <Badge variant="conflict" aria-hidden="true" className="shrink-0">
                ≠
              </Badge>
            }
            actions={
              <Button
                variant="secondary"
                size="xs"
                data-testid="payment-modal-refresh-qr-btn"
                onClick={() => {
                  setFrozenProfile(liveEffectiveProfile);
                  setFrozenFromMemberName(fromMemberName);
                  setFrozenToMemberName(toMemberName);
                  setFrozenTripName(tripName);
                }}
              >
                {ps.refreshQrBtn}
              </Button>
            }
          >
            {ps.paymentProfileChangedNotice}
          </Callout>
        )}

        {/* Recipient Payment Methods OR Empty / Invalid Fallback */}
        {!hasAnyMethod ? (
          renderEmptyProfileFallback()
        ) : helpersState === 'error' ? (
          <div className="space-y-3.5" data-testid="payment-helpers-error-fallback">
            {!isOnline ? (
              <Callout
                variant="warning"
                size="xs"
                role="status"
                data-testid="payment-helpers-offline"
              >
                {uxs.qrOfflineHint}
              </Callout>
            ) : (
              <Callout
                variant="danger"
                size="xs"
                data-testid="payment-helpers-error"
                actions={
                  <>
                    <Button
                      variant={helpersFailedCount >= 2 && onReloadApp ? 'secondary' : 'primary'}
                      size="xs"
                      data-testid="payment-helpers-retry-btn"
                      onClick={() => setHelpersAttempt((n) => n + 1)}
                    >
                      {uxs.retryActionBtn}
                    </Button>
                    {onReloadApp && (
                      <Button
                        variant={helpersFailedCount >= 2 ? 'primary' : 'secondary'}
                        size="xs"
                        disabled={isReloadDisabled}
                        data-testid="payment-helpers-reload-btn"
                        onClick={onReloadApp}
                      >
                        {uxs.reloadAppBtn}
                      </Button>
                    )}
                  </>
                }
              >
                {fallbackValidation.hasValidCopyableDetails
                  ? uxs.paymentHelpersFallbackHint
                  : ps.paymentHelpersLoadError}
              </Callout>
            )}

            {fallbackValidation.hasInvalidOnlyDetails ? (
              <Callout
                variant="warning"
                size="xs"
                data-testid="payment-fallback-invalid"
              >
                {ps.invalidPaymentDetailsError}
              </Callout>
            ) : (
              <section
                data-testid="payment-manual-fallback"
                aria-label={ps.qrSectionHeading}
                className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2.5"
              >
                {fallbackValidation.hasInvalidIban && (
                  <Callout
                    variant="warning"
                    size="xs"
                    data-testid="payment-fallback-invalid-iban"
                  >
                    {ps.invalidPaymentDetailsError}
                  </Callout>
                )}
                <dl className="space-y-1.5 text-xs sm:text-sm">
                  {fallbackValidation.validIban && (
                    <div className="space-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)]">{ps.ibanFieldLabel}</dt>
                      <dd
                        data-testid="payment-fallback-iban-display"
                        className="font-mono font-semibold text-xs sm:text-sm break-words"
                      >
                        {formatIbanGroups(fallbackValidation.validIban)}
                      </dd>
                    </div>
                  )}
                  {fallbackValidation.validBic && (
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)] shrink-0">{ps.bicFieldLabel}</dt>
                      <dd className="font-mono font-semibold text-xs sm:text-sm break-all min-w-0">
                        {fallbackValidation.validBic}
                      </dd>
                    </div>
                  )}
                  {fallbackValidation.cleanedHolderName && (
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)] shrink-0">
                        {ps.holderFieldLabel}
                      </dt>
                      <dd
                        data-testid="payment-fallback-holder-display"
                        className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0"
                      >
                        {fallbackValidation.cleanedHolderName}
                      </dd>
                    </div>
                  )}
                  {fallbackValidation.validRevtag && (
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)] shrink-0">{ps.revtagLabel}</dt>
                      <dd
                        data-testid="payment-fallback-revtag-display"
                        className="font-mono font-semibold text-xs sm:text-sm break-all min-w-0"
                      >
                        @{fallbackValidation.validRevtag}
                      </dd>
                    </div>
                  )}
                  {fallbackValidation.validTwint && (
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)] shrink-0">
                        {ps.twintPhoneLabel}
                      </dt>
                      <dd
                        data-testid="payment-fallback-twint-display"
                        className="font-mono font-semibold text-xs sm:text-sm break-all min-w-0"
                      >
                        {fallbackValidation.validTwint}
                      </dd>
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <dt className="text-xs text-[var(--rm-muted)]">{ps.modalNoteLabel}</dt>
                    <dd
                      data-testid="payment-fallback-note-display"
                      className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0"
                    >
                      {paymentNote}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2 pt-1">
                  {fallbackValidation.validIban && (
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      testId="payment-fallback-copy-iban"
                      text={fallbackValidation.validIban}
                      label={ps.copyIbanBtn}
                      copiedLabel={ps.copiedIbanLabel}
                      failedLabel={uxs.copyFailedLabel}
                    />
                  )}
                  {fallbackValidation.validRevtag && (
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      testId="payment-fallback-copy-revtag"
                      text={`@${fallbackValidation.validRevtag}`}
                      label={ps.revolutCopyBtn}
                      copiedLabel={ps.copiedRevtagLabel}
                      failedLabel={uxs.copyFailedLabel}
                    />
                  )}
                  {fallbackValidation.validTwint && (
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      testId="payment-fallback-copy-twint"
                      text={fallbackValidation.validTwint}
                      label={ps.twintCopyPhoneBtn}
                      copiedLabel={ps.copiedPhoneLabel}
                      failedLabel={uxs.copyFailedLabel}
                    />
                  )}
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!paymentNote}
                    testId="payment-fallback-copy-note"
                    text={paymentNote}
                    label={ps.copyNoteBtn}
                    copiedLabel={ps.copiedNoteLabel}
                    failedLabel={uxs.copyFailedLabel}
                  />
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!isValidTransferAmount}
                    testId="payment-fallback-copy-amount"
                    text={fallbackPlainAmount}
                    label={ps.copyAmountBtn(formattedTransferAmount)}
                    copiedLabel={ps.copiedAmountLabel}
                    failedLabel={uxs.copyFailedLabel}
                  />
                </div>
                {fallbackValidation.validTwint && baseCurrency !== 'CHF' && (
                  <p
                    data-testid="payment-fallback-twint-currency-note"
                    className="text-xs text-[var(--rm-muted)] break-words"
                  >
                    {ps.twintFallbackTripCurrencyNote(baseCurrency)}
                  </p>
                )}
              </section>
            )}
          </div>
        ) : !paymentsMod ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="payment-modal-loading"
            className="p-4 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-xs sm:text-sm text-[var(--rm-muted)] flex items-center justify-center gap-2"
          >
            {showHelpersSpinner ? (
              <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
            ) : null}
            <span>{ps.modalLoadingEncoders}</span>
          </div>
        ) : !hasRenderableSection ? (
          <div className="space-y-3.5">
            {(isValidTransferAmount || hasInvalidProfileField) && (
              <Callout variant="danger" size="xs" data-testid="payment-invalid-profile-error">
                {ibanDetails && !ibanDetails.valid
                  ? formatLocalizedError(ibanDetails.error, locale, ps.invalidPaymentDetailsError)
                  : revolutDetails && !revolutDetails.valid
                    ? formatLocalizedError(
                        revolutDetails.error,
                        locale,
                        ps.invalidPaymentDetailsError,
                      )
                    : ps.invalidPaymentDetailsError}
              </Callout>
            )}
            {renderEmptyProfileFallback()}
          </div>
        ) : (
          <div className="space-y-3.5">
            {ibanDetails && !ibanDetails.valid && (
              <Callout variant="danger" size="xs" data-testid="payment-iban-invalid-error">
                {formatLocalizedError(ibanDetails.error, locale, ps.invalidPaymentDetailsError)}
              </Callout>
            )}
            {revolutDetails &&
              !revolutDetails.valid &&
              (isValidTransferAmount || !fallbackValidation.validRevtag) && (
                <Callout variant="danger" size="xs" data-testid="payment-revolut-invalid-error">
                  {formatLocalizedError(revolutDetails.error, locale, ps.invalidPaymentDetailsError)}
                </Callout>
              )}

            {/* 1. Bank IBAN & Offline QR Section */}
            {ibanDetails && ibanDetails.valid && (
              <section
                data-testid="payment-section-iban"
                aria-label={ps.qrSectionHeading}
                className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3"
              >
                <h3 className="text-sm font-semibold">{ps.qrSectionHeading}</h3>

                {/* Domestic vs SEPA EPC QR Switcher Tabs (SK/CZ IBANs in EUR trips) */}
                {ibanDetails.canSwitchDomesticAndSepa && (
                  <SegmentedControl<QrTabMode>
                    role="tablist"
                    columns={2}
                    size="sm"
                    ariaLabel={ps.qrTablistAriaLabel}
                    value={ibanDetails.effectiveMode}
                    onChange={setQrMode}
                    options={[
                      {
                        value: 'domestic',
                        id: 'payment-qr-tab-domestic',
                        testId: 'qr-tab-domestic',
                        ariaControls: 'payment-qr-tabpanel',
                        label: ibanDetails.isSlovak ? ps.qrTabSlovak : ps.qrTabCzech,
                      },
                      {
                        value: 'sepa',
                        id: 'payment-qr-tab-sepa',
                        testId: 'qr-tab-sepa',
                        ariaControls: 'payment-qr-tabpanel',
                        label: ps.qrTabSepa,
                      },
                    ]}
                  />
                )}

                <div
                  id="payment-qr-tabpanel"
                  role={ibanDetails.canSwitchDomesticAndSepa ? 'tabpanel' : undefined}
                  aria-labelledby={
                    ibanDetails.canSwitchDomesticAndSepa
                      ? ibanDetails.effectiveMode === 'domestic'
                        ? 'payment-qr-tab-domestic'
                        : 'payment-qr-tab-sepa'
                      : undefined
                  }
                  className="space-y-2.5"
                >
                  {ibanDetails.showCzCurrencyWarning && (
                    <Callout
                      variant="warning"
                      size="xs"
                      role="status"
                      data-testid="payment-cz-currency-warning"
                    >
                      {ps.czNonCzkWarning(baseCurrency)}
                    </Callout>
                  )}

                  {ibanDetails.qrInfoMessage && (
                    <Callout
                      variant="warning"
                      size="xs"
                      role="status"
                      data-testid={
                        ibanDetails.qrInfoKind === 'eur-only'
                          ? 'payment-sepa-eur-only-note'
                          : ibanDetails.qrInfoKind === 'bic-required'
                            ? 'payment-sepa-bic-required-note'
                            : 'payment-iban-note'
                      }
                    >
                      {ibanDetails.qrInfoMessage}
                    </Callout>
                  )}

                  <div
                    role="status"
                    aria-live="polite"
                    data-testid={
                      ibanDetails.qrPayload && qrState === 'loading'
                        ? 'payment-qr-loading'
                        : undefined
                    }
                    className={
                      ibanDetails.qrPayload && qrState === 'loading'
                        ? 'p-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs text-[var(--rm-muted)] flex items-center justify-center gap-2'
                        : 'sr-only'
                    }
                  >
                    {ibanDetails.qrPayload && qrState === 'loading' ? (
                      <>
                        {showQrSpinner ? (
                          <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
                        ) : null}
                        <span>{uxs.qrLoadingLabel}</span>
                      </>
                    ) : null}
                  </div>

                  {ibanDetails.qrPayload && qrState === 'ready' && qrDataUrl && (
                    <div className="space-y-2">
                      <p className="text-xs text-[var(--rm-muted)] break-words">
                        {ibanDetails.standardDesc}
                      </p>
                      <div className="flex justify-center">
                        <div className="rounded bg-white p-2 border border-[var(--rm-border)] inline-block">
                          <img
                            src={qrDataUrl}
                            alt={ps.qrImageAlt(ibanDetails.standardLabel, safeToMemberName)}
                            width={176}
                            height={176}
                            data-testid="payment-qr-img"
                            data-qr-mode={ibanDetails.effectiveMode}
                            className="w-44 h-44 max-w-full block"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {ibanDetails.qrPayload && qrState === 'error' && (
                    <Callout
                      variant="danger"
                      size="xs"
                      data-testid="payment-qr-error"
                      actions={
                        <Button
                          variant="secondary"
                          size="xs"
                          data-testid="payment-qr-retry-btn"
                          onClick={() => setQrAttempt((n) => n + 1)}
                        >
                          {uxs.retryActionBtn}
                        </Button>
                      }
                    >
                      {uxs.qrLoadFailedError}
                    </Callout>
                  )}

                  <dl className="space-y-1 text-xs sm:text-sm">
                    <div className="space-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)]">{ps.ibanFieldLabel}</dt>
                      <dd
                        data-testid="payment-iban-display"
                        className="font-mono font-semibold text-xs sm:text-sm break-words"
                      >
                        {formatIbanGroups(ibanDetails.iban)}
                      </dd>
                    </div>
                    {ibanDetails.bic && (
                      <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                        <dt className="text-xs text-[var(--rm-muted)] shrink-0">
                          {ps.bicFieldLabel}
                        </dt>
                        <dd className="font-mono font-semibold text-xs sm:text-sm break-all min-w-0">
                          {ibanDetails.bic}
                        </dd>
                      </div>
                    )}
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)] shrink-0">
                        {ps.holderFieldLabel}
                      </dt>
                      <dd className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0">
                        {ibanDetails.holderName}
                      </dd>
                    </div>
                    <div className="space-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)]">
                        {ps.modalNoteLabel}
                      </dt>
                      <dd
                        data-testid="payment-note-display"
                        className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0"
                      >
                        {ibanDetails.note}
                      </dd>
                    </div>
                  </dl>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      testId="payment-copy-iban"
                      text={ibanDetails.iban}
                      label={ps.copyIbanBtn}
                      copiedLabel={ps.copiedIbanLabel}
                      failedLabel={uxs.copyFailedLabel}
                    />
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      disabled={!ibanDetails.note}
                      testId="payment-copy-note"
                      text={ibanDetails.note}
                      label={ps.copyNoteBtn}
                      copiedLabel={ps.copiedNoteLabel}
                      failedLabel={uxs.copyFailedLabel}
                      srContext={ps.qrSectionHeading}
                    />
                    <CopyButton
                      variant="secondary"
                      size="xs"
                      disabled={!isValidTransferAmount}
                      testId="payment-copy-amount"
                      text={ibanDetails.plainAmount}
                      label={ps.copyAmountBtn(formattedTransferAmount)}
                      copiedLabel={ps.copiedAmountLabel}
                      failedLabel={uxs.copyFailedLabel}
                      srContext={ps.qrSectionHeading}
                      className="col-span-2"
                    />
                  </div>
                </div>
              </section>
            )}

            {/* 2. Revolut Deep Link Section */}
            {revolutDetails && revolutDetails.valid && (
              <section
                data-testid="payment-section-revolut"
                aria-label={ps.revolutSectionHeading}
                className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2.5"
              >
                <h3 className="text-sm font-semibold">{ps.revolutSectionHeading}</h3>
                {isReadOnlyDemo ? (
                  <>
                    <Button
                      variant="subtle"
                      size="sm"
                      fullWidth
                      disabled
                      data-testid="payment-revolut-demo-preview"
                    >
                      <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                        {ps.revolutOpenLinkBtn(revolutDetails.revtag, formattedTransferAmount)}
                      </span>
                    </Button>
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {pws.demoRevolutPreviewHint}
                    </p>
                  </>
                ) : (
                  <>
                    <a
                      href={revolutDetails.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="payment-revolut-link"
                      className="w-full min-h-[44px] min-w-[44px] px-4 py-2.5 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 text-center"
                    >
                      <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                        {ps.revolutOpenLinkBtn(revolutDetails.revtag, formattedTransferAmount)}
                      </span>
                      <ExternalLinkIcon className="w-4 h-4 shrink-0" />
                      <span className="sr-only">{ps.opensInNewTabSrOnly}</span>
                    </a>
                    <p className="text-xs text-[var(--rm-muted)] break-words">{ps.revolutHint}</p>
                  </>
                )}

                <dl className="space-y-1.5 text-xs sm:text-sm">
                  <div className="space-y-0.5">
                    <dt className="text-xs text-[var(--rm-muted)]">{ps.revolutFieldLabel}</dt>
                    <dd
                      data-testid="payment-revolut-tag-display"
                      className="font-mono font-semibold text-sm break-words [overflow-wrap:anywhere]"
                    >
                      @{revolutDetails.revtag}
                    </dd>
                  </div>
                  {paymentNote && (
                    <div className="space-y-0.5">
                      <dt className="text-xs text-[var(--rm-muted)]">{ps.modalNoteLabel}</dt>
                      <dd
                        data-testid="payment-revolut-note-display"
                        className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0"
                      >
                        {paymentNote}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    testId="payment-revolut-copy-revtag"
                    text={`@${revolutDetails.revtag}`}
                    label={ps.revolutCopyBtn}
                    copiedLabel={ps.copiedRevtagLabel}
                    failedLabel={uxs.copyFailedLabel}
                    srContext={ps.revolutSectionHeading}
                  />
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!paymentNote}
                    testId="payment-revolut-copy-note"
                    text={paymentNote}
                    label={ps.copyNoteBtn}
                    copiedLabel={ps.copiedNoteLabel}
                    failedLabel={uxs.copyFailedLabel}
                    srContext={ps.revolutSectionHeading}
                  />
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!isValidTransferAmount}
                    testId="payment-revolut-copy-amount"
                    text={revolutDetails.formattedAmount}
                    label={ps.copyAmountBtn(formattedTransferAmount)}
                    copiedLabel={ps.copiedAmountLabel}
                    failedLabel={uxs.copyFailedLabel}
                    srContext={ps.revolutSectionHeading}
                    className="col-span-2"
                  />
                </div>

                {!isReadOnlyDemo && (
                  <a
                    href={revolutDetails.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="payment-revolut-profile-link"
                    className="w-full min-h-[44px] min-w-[44px] px-2 py-2 rounded-lg text-xs sm:text-sm font-medium text-[var(--rm-primary-text)] underline underline-offset-4 hover:text-[var(--rm-text)] inline-flex items-center justify-center gap-1.5 text-center break-words [overflow-wrap:anywhere]"
                  >
                    <span>{ps.revolutOpenProfileLinkBtn}</span>
                    <ExternalLinkIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="sr-only">{ps.opensInNewTabSrOnly}</span>
                  </a>
                )}
              </section>
            )}

            {/* 3. Swiss TWINT (+41) Helper Section */}
            {twintDetails && (
              <section
                data-testid="payment-section-twint"
                aria-label={ps.twintSectionHeading}
                className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2.5"
              >
                <h3 className="text-sm font-semibold">{ps.twintSectionHeading}</h3>

                <dl className="space-y-1.5 text-xs sm:text-sm">
                  <div className="space-y-0.5">
                    <dt className="text-xs text-[var(--rm-muted)]">{ps.twintPhoneLabel}</dt>
                    <dd
                      data-testid="payment-twint-phone-display"
                      className="font-mono font-semibold text-sm tabular-nums break-words"
                    >
                      {twintDetails.formattedPhoneDisplay}
                    </dd>
                  </div>
                  <div className="space-y-0.5">
                    <dt className="text-xs text-[var(--rm-muted)]">{ps.modalNoteLabel}</dt>
                    <dd
                      data-testid="payment-twint-note-display"
                      className="font-medium text-xs sm:text-sm break-words [overflow-wrap:anywhere] min-w-0"
                    >
                      {paymentNote}
                    </dd>
                  </div>
                </dl>

                {baseCurrency !== 'CHF' && (
                  <>
                    {twintDetails.chfAmountMinor !== null && twintDetails.cachedRateDate ? (
                      <div
                        data-testid="payment-twint-chf-preview"
                        className="p-2.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] space-y-0.5"
                      >
                        <div className="text-xs sm:text-sm font-semibold tabular-nums text-[var(--rm-text)]">
                          {ps.twintConvertedAmountLabel(
                            formatMinorUnits(twintDetails.chfAmountMinor, 'CHF', locale),
                          )}
                        </div>
                        <div className="text-xs text-[var(--rm-muted)]">
                          {ps.twintApproxCachedEcbLabel(twintDetails.cachedRateDate)}
                        </div>
                      </div>
                    ) : (
                      <p
                        data-testid="payment-twint-no-rate-note"
                        className="text-xs text-[var(--rm-muted)] break-words"
                      >
                        {ps.twintNoCachedRateNote(baseCurrency)}
                      </p>
                    )}
                  </>
                )}

                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    testId="payment-twint-copy-phone"
                    text={twintDetails.phone}
                    label={ps.twintCopyPhoneBtn}
                    copiedLabel={ps.copiedPhoneLabel}
                    failedLabel={uxs.copyFailedLabel}
                  />
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!paymentNote}
                    testId="payment-twint-copy-note"
                    text={paymentNote}
                    label={ps.copyNoteBtn}
                    copiedLabel={ps.copiedNoteLabel}
                    failedLabel={uxs.copyFailedLabel}
                    srContext={ps.twintSectionHeading}
                  />
                  <CopyButton
                    variant="secondary"
                    size="xs"
                    disabled={!isValidTransferAmount}
                    testId="payment-twint-copy-amount"
                    text={twintDetails.formattedChfAmount ?? twintDetails.formattedTripAmount}
                    label={ps.twintCopyAmountBtn(
                      twintDetails.chfAmountMinor !== null
                        ? formatMinorUnits(twintDetails.chfAmountMinor, 'CHF', locale)
                        : formattedTransferAmount,
                    )}
                    copiedLabel={ps.copiedAmountLabel}
                    failedLabel={uxs.copyFailedLabel}
                    srContext={ps.twintSectionHeading}
                    className="col-span-2"
                  />
                </div>
              </section>
            )}
          </div>
        )}
    </ModalSheet>
  );
}
