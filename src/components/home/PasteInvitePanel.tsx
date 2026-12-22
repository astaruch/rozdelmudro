import { useId, type FormEvent, type RefObject } from 'react';
import { useAsyncAction } from '../../hooks/useAsyncAction';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getPwaPushStrings } from '../../i18n/pwaPushStrings';
import { resolveInstallBrandName } from '../PwaInstallBanner';
import { Button, Callout } from '../ui';

export interface PasteInvitePanelProps {
  inputRef?: RefObject<HTMLInputElement | null>;
  value: string;
  error: string | null;
  isOpening: boolean;
  /** Render expanded without Cancel clutter (Standalone W1 top card & W2 Signed-In Empty) */
  alwaysOpen?: boolean;
  /** Omit outer card chrome when already embedded inside a parent Card */
  embedded?: boolean;
  /** Optional custom heading text (e.g. standalone W1 matching iOS guide Step 3 verbatim) */
  title?: string;
  /** Omit heading & subtitle when parent Card already provides them */
  hideHeader?: boolean;
  /** Semantic heading level when header is rendered */
  headingAs?: 'h2' | 'h3';
  /** Optional ref attached to the heading when focus-on-transition targets this card */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onChange: (value: string) => void;
  onSubmit: (e: FormEvent) => Promise<unknown>;
  onPasteFromClipboard: () => Promise<unknown>;
  onClear?: () => void;
  onCancel?: () => void;
}

export function PasteInvitePanel({
  inputRef,
  value,
  error,
  isOpening,
  alwaysOpen = false,
  embedded = false,
  title,
  hideHeader = false,
  headingAs: Heading = 'h3',
  headingRef,
  onChange,
  onSubmit,
  onPasteFromClipboard,
  onClear,
  onCancel,
}: PasteInvitePanelProps) {
  const { locale, t } = useI18n();
  const pws = getPwaPushStrings(locale);
  const obs = getOnboardingStrings(locale);
  const generatedId = useId();
  const inputId = embedded ? `${generatedId}-paste-invite-input` : 'paste-invite-input';
  const hasDraft = value.trim().length > 0;
  const clipboardPasteAction = useAsyncAction();

  return (
    <form
      noValidate
      data-rm-unsaved-draft={hasDraft ? 'true' : undefined}
      onSubmit={(ev) => void onSubmit(ev)}
      onKeyDown={(ev) => {
        if (!alwaysOpen && onCancel && ev.key === 'Escape') {
          ev.preventDefault();
          onCancel();
        }
      }}
      data-testid="paste-invite-form"
      className={
        embedded
          ? 'space-y-3'
          : 'max-w-2xl border border-l-4 border-[var(--rm-primary)] rounded-xl bg-[var(--rm-surface)] p-4 sm:p-5 space-y-3'
      }
    >
      {!hideHeader && (
        <div className="space-y-1">
          <Heading
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className={`${
              Heading === 'h2' ? 'text-base sm:text-lg font-bold' : 'text-sm sm:text-base font-semibold'
            } text-[var(--rm-text)] break-words focus:outline-none`}
          >
            {title ?? pws.pasteInviteFormTitle}
          </Heading>
          <p className="text-xs text-[var(--rm-muted)] break-words">{pws.pasteInviteFormHint}</p>
        </div>
      )}

      <div>
        <label htmlFor={inputId} className="block text-sm font-medium mb-1">
          {pws.pasteInviteInputLabel}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          data-testid="paste-invite-input"
          type="text"
          autoComplete="off"
          value={value}
          onChange={(ev) => onChange(ev.target.value)}
          placeholder={pws.pasteInvitePlaceholder(resolveInstallBrandName(t.appName))}
          className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
        />
      </div>

      {error && (
        <Callout variant="danger" size="xs" data-testid="paste-invite-error">
          {error}
        </Callout>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          busy={isOpening}
          busyLabel={obs.pasteOpeningBtn}
          disabled={clipboardPasteAction.isBusy}
          data-testid="submit-paste-invite"
        >
          {pws.pasteInviteSubmitBtn}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          busy={clipboardPasteAction.isBusy}
          disabled={isOpening}
          data-testid="paste-invite-clipboard-btn"
          onClick={() => void clipboardPasteAction.run(() => onPasteFromClipboard())}
        >
          {pws.pasteClipboardBtn}
        </Button>
        {alwaysOpen ? (
          hasDraft && onClear ? (
            <Button
              variant="subtle"
              size="sm"
              disabled={isOpening}
              data-testid="clear-paste-invite"
              onClick={onClear}
            >
              {obs.pasteClearBtn}
            </Button>
          ) : null
        ) : onCancel ? (
          <Button
            variant="subtle"
            size="sm"
            disabled={isOpening}
            data-testid="cancel-paste-invite"
            onClick={onCancel}
          >
            {t.homeCancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
