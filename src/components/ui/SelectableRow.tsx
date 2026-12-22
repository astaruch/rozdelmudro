import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from 'react';
import { useOptionalI18n } from '../../i18n/I18nContext';
import { ChevronRightIcon, SpinnerIcon } from './icons';

export interface SelectableRowProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  /** Decorative / non-interactive badges only (rendered inside <button>). */
  badges?: ReactNode;
  /** Decorative / non-interactive trailing value only (rendered inside <button>). */
  trailing?: ReactNode;
  showChevron?: boolean;
  selected?: boolean;
  busy?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  disclosure?: ReactNode;
  disclosureId?: string;
  srContext?: string;
  testId?: string;
  className?: string;
  onClick?: () => void;
}

export function SelectableRow({
  title,
  subtitle,
  leading,
  badges,
  trailing,
  showChevron = false,
  selected = false,
  busy = false,
  disabled = false,
  expanded,
  disclosure,
  disclosureId,
  srContext,
  testId,
  className = '',
  onClick,
}: SelectableRowProps) {
  const i18n = useOptionalI18n();
  const busySrFallback = i18n?.t.busyWorkingLabel ?? 'Working…';

  // D2-A: busy wins over native disabled so keyboard/VoiceOver focus stays on the row button.
  const nativeDisabled = Boolean(disabled) && !busy;

  function handleClick(e: ReactMouseEvent<HTMLButtonElement>) {
    if (busy) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onClick?.();
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (busy && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  const showDisclosure = Boolean(disclosure) && expanded !== false;
  const containerClasses = [
    'rounded-lg border',
    selected
      ? 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)]'
      : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)]',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={containerClasses}>
      <button
        type="button"
        data-testid={testId}
        disabled={nativeDisabled}
        aria-disabled={busy ? 'true' : undefined}
        aria-busy={busy || undefined}
        aria-expanded={expanded}
        aria-controls={showDisclosure && disclosureId ? disclosureId : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={`flex min-h-[44px] min-w-[44px] w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2 text-left [&:not(:disabled):not([aria-disabled=true])]:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 ${
          selected
            ? 'text-[var(--rm-primary-soft-fg)]'
            : 'text-[var(--rm-text)] [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-subtle)]'
        }`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          {busy && !showChevron ? <SpinnerIcon className="h-4 w-4 shrink-0" /> : leading}
          <span className="block min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0 break-words text-sm font-semibold [overflow-wrap:anywhere]">
                {title}
              </span>
              {badges}
            </span>
            {subtitle ? (
              <span className="mt-0.5 block text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {subtitle}
              </span>
            ) : null}
          </span>
        </span>
        {trailing || showChevron ? (
          <span className="flex shrink-0 items-center gap-2">
            {trailing}
            {showChevron ? (
              busy ? (
                <SpinnerIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)]" />
              ) : (
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)]" />
              )
            ) : null}
          </span>
        ) : null}
        {busy ? <span className="sr-only"> — {busySrFallback}</span> : null}
        {srContext ? <span className="sr-only"> ({srContext})</span> : null}
      </button>
      {showDisclosure ? (
        <div
          id={disclosureId}
          className="border-t border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3.5 py-3 rounded-b-lg"
        >
          {disclosure}
        </div>
      ) : null}
    </div>
  );
}
