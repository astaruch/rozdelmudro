import type { SavedPaymentTemplate } from '../../domain/types';
import { getPaymentStrings } from '../../i18n/paymentStrings';
import type { Locale } from '../../domain/types';

export function hasAnyPaymentField(tpl: SavedPaymentTemplate | undefined): boolean {
  if (!tpl) return false;
  return Boolean(
    tpl.iban?.trim() ||
      tpl.holderName?.trim() ||
      tpl.bic?.trim() ||
      tpl.revtag?.trim() ||
      tpl.twintPhone?.trim(),
  );
}

export function arePaymentTemplatesEqual(
  a: SavedPaymentTemplate | undefined,
  b: SavedPaymentTemplate | undefined,
): boolean {
  return (
    (a?.iban ?? '') === (b?.iban ?? '') &&
    (a?.holderName ?? '') === (b?.holderName ?? '') &&
    (a?.bic ?? '') === (b?.bic ?? '') &&
    (a?.revtag ?? '') === (b?.revtag ?? '') &&
    (a?.twintPhone ?? '') === (b?.twintPhone ?? '')
  );
}

export function formatIbanGroups(iban: string): string {
  return iban
    .replace(/[\s-]+/g, '')
    .toUpperCase()
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

export interface PaymentFieldsValues {
  iban: string;
  holderName: string;
  bic: string;
  revtag: string;
  twintPhone: string;
}

export interface PaymentFieldsFormProps {
  locale: Locale;
  values: PaymentFieldsValues;
  onChange: (patch: Partial<PaymentFieldsValues>) => void;
  idPrefix?: string;
  testIdPrefix?: string;
  disabled?: boolean;
}

const INPUT_CLASS =
  'w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base';

export function PaymentFieldsForm({
  locale,
  values,
  onChange,
  idPrefix = 'payment',
  testIdPrefix = 'payment',
  disabled = false,
}: PaymentFieldsFormProps) {
  const ps = getPaymentStrings(locale);

  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-iban-input`} className="block text-sm font-medium mb-1">
          {ps.ibanLabel}
        </label>
        <input
          id={`${idPrefix}-iban-input`}
          data-testid={`${testIdPrefix}-iban-input`}
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          value={values.iban}
          onChange={(e) => onChange({ iban: e.target.value })}
          placeholder={ps.ibanPlaceholder}
          className={INPUT_CLASS}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-holder-input`} className="block text-sm font-medium mb-1">
            {ps.holderNameLabel}
          </label>
          <input
            id={`${idPrefix}-holder-input`}
            data-testid={`${testIdPrefix}-holder-input`}
            type="text"
            maxLength={70}
            disabled={disabled}
            value={values.holderName}
            onChange={(e) => onChange({ holderName: e.target.value })}
            placeholder={ps.holderNamePlaceholder}
            className={INPUT_CLASS}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-bic-input`} className="block text-sm font-medium mb-1">
            {ps.bicLabel}
          </label>
          <input
            id={`${idPrefix}-bic-input`}
            data-testid={`${testIdPrefix}-bic-input`}
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={11}
            disabled={disabled}
            value={values.bic}
            onChange={(e) => onChange({ bic: e.target.value })}
            placeholder={ps.bicPlaceholder}
            className={INPUT_CLASS}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-revtag-input`} className="block text-sm font-medium mb-1">
            {ps.revtagLabel}
          </label>
          <input
            id={`${idPrefix}-revtag-input`}
            data-testid={`${testIdPrefix}-revtag-input`}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={120}
            disabled={disabled}
            value={values.revtag}
            onChange={(e) => onChange({ revtag: e.target.value })}
            placeholder={ps.revtagPlaceholder}
            className={INPUT_CLASS}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-twint-input`} className="block text-sm font-medium mb-1">
            {ps.twintLabel}
          </label>
          <input
            id={`${idPrefix}-twint-input`}
            data-testid={`${testIdPrefix}-twint-input`}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            disabled={disabled}
            value={values.twintPhone}
            onChange={(e) => onChange({ twintPhone: e.target.value })}
            placeholder={ps.twintPlaceholder}
            className={INPUT_CLASS}
          />
        </div>
      </div>
    </>
  );
}
