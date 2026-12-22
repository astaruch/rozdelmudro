import type { RefObject } from 'react';
import { evaluateAmountExpressionToMinor, formatMinorUnits } from '../../domain/math';
import type { SupportedCurrency } from '../../domain/types';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../../hooks/useDelayedFlag';
import { getExpenseFormStrings } from '../../i18n/expenseFormStrings';
import { useI18n } from '../../i18n/I18nContext';
import { AlertTriangleIcon, Callout, SegmentedControl, SpinnerIcon } from '../ui';
import {
  formatFxRateForDisplay,
  type AutoFxFetchState,
  type FxOverrideMode,
} from './expenseFormHelpers';

export interface FxOverridePanelProps {
  originalCurrency: SupportedCurrency;
  baseCurrency: SupportedCurrency;
  fxOverrideMode: FxOverrideMode;
  autoFxState: AutoFxFetchState;
  manualRateInput: string;
  manualBaseAmountInput: string;
  convertedBaseAmountMinor: number | null;
  isFormReadOnly: boolean;
  fxBaseInputRef: RefObject<HTMLInputElement | null>;
  onSelectMode: (mode: FxOverrideMode) => void;
  onManualRateChange: (val: string) => void;
  onManualBaseFocus: () => void;
  onManualBaseChange: (val: string) => void;
}

export function FxOverridePanel({
  originalCurrency,
  baseCurrency,
  fxOverrideMode,
  autoFxState,
  manualRateInput,
  manualBaseAmountInput,
  convertedBaseAmountMinor,
  isFormReadOnly,
  fxBaseInputRef,
  onSelectMode,
  onManualRateChange,
  onManualBaseFocus,
  onManualBaseChange,
}: FxOverridePanelProps) {
  const { locale } = useI18n();
  const s = getExpenseFormStrings(locale);
  const showAutoFxSpinner = useDelayedFlag(
    fxOverrideMode === 'auto-ecb' && autoFxState.status === 'loading',
    ASYNC_BUSY_SHOW_DELAY_MS,
  );

  const manualBaseTrimmed = manualBaseAmountInput.trim();
  const manualBaseEval =
    fxOverrideMode === 'manual-base-amount' && manualBaseTrimmed.length > 0
      ? evaluateAmountExpressionToMinor(manualBaseAmountInput, baseCurrency)
      : null;
  const manualBaseHasMath = /[+\-*/×÷()]/.test(manualBaseTrimmed);

  return (
    <div
      data-testid="fx-override-panel"
      className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-3"
    >
      <div className="text-sm font-semibold">
        {s.fxPanelHeading(originalCurrency, baseCurrency)}
      </div>

      <SegmentedControl<FxOverrideMode>
        role="radiogroup"
        columns="auto"
        size="sm"
        ariaLabel={s.fxModeGroupAriaLabel}
        value={fxOverrideMode}
        onChange={onSelectMode}
        options={[
          {
            value: 'auto-ecb',
            label: s.fxModeAutoEcb,
            testId: 'fx-mode-auto-ecb',
            disabled: isFormReadOnly,
          },
          {
            value: 'manual-rate',
            label: s.fxModeManualRate,
            testId: 'fx-mode-manual-rate',
            disabled: isFormReadOnly,
          },
          {
            value: 'manual-base-amount',
            label: s.fxModeManualBase,
            testId: 'fx-mode-manual-base',
            disabled: isFormReadOnly,
          },
        ]}
      />

      <div
        role="status"
        aria-live="polite"
        className={
          fxOverrideMode === 'auto-ecb' && autoFxState.status !== 'error'
            ? 'space-y-1.5 text-xs'
            : 'sr-only'
        }
      >
        {fxOverrideMode === 'auto-ecb' && autoFxState.status === 'loading' && (
          <p className="text-[var(--rm-muted)] flex items-center gap-1.5">
            {showAutoFxSpinner ? (
              <SpinnerIcon className="w-3.5 h-3.5 shrink-0 text-[var(--rm-primary-text)]" />
            ) : null}
            <span>{s.fxFetchingStatus}</span>
          </p>
        )}
        {fxOverrideMode === 'auto-ecb' && autoFxState.status === 'ready' && (
          <>
            <p className="font-medium text-[var(--rm-text)] tabular-nums">
              {s.fxAutoReadyLabel(
                originalCurrency,
                formatFxRateForDisplay(autoFxState.rate),
                baseCurrency,
                autoFxState.rateDate,
              )}
            </p>
            {autoFxState.isApproximateOfflineFallback && (
              <Callout variant="warning" size="xs">
                {s.fxOfflineApproximateNote(autoFxState.rateDate)}
              </Callout>
            )}
          </>
        )}
      </div>

      {fxOverrideMode === 'auto-ecb' && autoFxState.status === 'error' && (
        <Callout variant="warning" role="alert" size="xs" data-testid="fx-offline-uncached-alert">
          {s.fxOfflineUncachedPrompt}
        </Callout>
      )}

      {fxOverrideMode === 'manual-rate' && (
        <div>
          <label htmlFor="expense-fx-rate-input" className="block text-xs font-medium mb-1">
            {s.fxManualRateLabel(originalCurrency, baseCurrency)}
          </label>
          <input
            id="expense-fx-rate-input"
            data-testid="expense-fx-rate-input"
            type="text"
            inputMode="decimal"
            disabled={isFormReadOnly}
            value={manualRateInput}
            onChange={(e) => onManualRateChange(e.target.value)}
            placeholder={s.fxManualRatePlaceholder}
            className="w-full min-w-[44px] min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base tabular-nums"
          />
        </div>
      )}

      {fxOverrideMode === 'manual-base-amount' && (
        <div className="space-y-1.5">
          <label htmlFor="expense-fx-base-amount-input" className="block text-xs font-medium mb-1">
            {s.fxManualBaseLabel(baseCurrency)}
          </label>
          <input
            ref={fxBaseInputRef}
            id="expense-fx-base-amount-input"
            data-testid="expense-fx-base-amount-input"
            type="text"
            inputMode="decimal"
            disabled={isFormReadOnly}
            value={manualBaseAmountInput}
            onFocus={onManualBaseFocus}
            onChange={(e) => onManualBaseChange(e.target.value)}
            placeholder={s.fxManualBasePlaceholder}
            className="w-full min-w-[44px] min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base tabular-nums"
          />
          {manualBaseEval && (!manualBaseEval.ok || manualBaseHasMath) && (
            <div
              aria-live="polite"
              data-testid="fx-base-math-preview"
              className={`text-xs font-semibold tabular-nums break-words ${
                manualBaseEval.ok
                  ? 'text-[var(--rm-pos)]'
                  : 'text-[var(--rm-neg)] inline-flex items-center gap-1'
              }`}
            >
              {!manualBaseEval.ok && <AlertTriangleIcon className="w-3.5 h-3.5 shrink-0" />}
              <span>
                {manualBaseEval.ok
                  ? `= ${formatMinorUnits(manualBaseEval.amountMinor, baseCurrency, locale)}`
                  : s.errExpressionByCode(manualBaseEval.code)}
              </span>
            </div>
          )}
        </div>
      )}

      {convertedBaseAmountMinor !== null && (
        <p
          data-testid="fx-converted-preview"
          className="text-xs font-semibold text-[var(--rm-pos)] tabular-nums"
        >
          {s.fxConvertedPreview(formatMinorUnits(convertedBaseAmountMinor, baseCurrency, locale))}
        </p>
      )}
    </div>
  );
}
