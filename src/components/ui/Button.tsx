import type {
  ButtonHTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  Ref,
} from 'react';
import { useOptionalI18n } from '../../i18n/I18nContext';
import { SpinnerIcon } from './icons';

export type ButtonVariant =
  | 'primary'
  | 'soft'
  | 'secondary'
  | 'secondaryAccent'
  | 'subtle'
  | 'subtleAccent'
  | 'danger'
  | 'dangerConfirm'
  | 'headerPrimary'
  | 'headerOutline'
  | 'ghost';

export type ButtonSize = 'md' | 'sm' | 'xs' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  active?: boolean;
  busy?: boolean;
  busyLabel?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  srContext?: string;
  ref?: Ref<HTMLButtonElement>;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] font-semibold',
  soft: 'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  secondary:
    'border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] font-medium [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-subtle)]',
  secondaryAccent:
    'border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-primary-text)] font-semibold [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-subtle)]',
  subtle:
    'border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] font-medium [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-surface)]',
  subtleAccent:
    'border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-primary-text)] font-semibold [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-surface)]',
  danger:
    'border border-[var(--rm-neg)] bg-[var(--rm-surface)] text-[var(--rm-neg)] font-medium [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-neg-bg)]',
  dangerConfirm:
    'border border-[var(--rm-neg)] bg-[var(--rm-neg)] text-[var(--rm-primary-fg)] font-semibold',
  headerPrimary:
    'border border-transparent bg-[var(--rm-header-btn-bg)] text-[var(--rm-header-btn-fg)] font-semibold',
  headerOutline:
    'border border-[var(--rm-header-border)] bg-transparent text-[var(--rm-header-fg)] font-medium [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-header-hover)]',
  ghost:
    'border border-transparent bg-transparent text-[var(--rm-text)] font-medium [&:not(:disabled):not([aria-disabled=true])]:hover:bg-[var(--rm-subtle)]',
};

// Mutually exclusive active class sets (never concatenated over inactive classes) so Tailwind v4 CSS order cannot clobber active styles
const ACTIVE_VARIANT_CLASSES: Partial<Record<ButtonVariant, string>> = {
  secondary:
    'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  secondaryAccent:
    'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  subtle:
    'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  subtleAccent:
    'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  ghost:
    'border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] font-semibold',
  headerOutline:
    'border border-[var(--rm-header-fg)] bg-[var(--rm-header-active)] text-[var(--rm-header-fg)] font-semibold',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] min-w-[44px] px-4 py-2 text-sm',
  sm: 'min-h-[44px] min-w-[44px] px-3 py-2 text-sm',
  xs: 'min-h-[44px] min-w-[44px] px-3 py-2 text-xs',
  icon: 'min-h-[44px] min-w-[44px] p-2 text-sm',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  fullWidth = false,
  active = false,
  busy = false,
  busyLabel,
  leftIcon,
  rightIcon,
  srContext,
  type = 'button',
  disabled,
  onClick,
  onKeyDown,
  className = '',
  children,
  ref,
  ...rest
}: ButtonProps) {
  const i18n = useOptionalI18n();
  const busySrFallback = i18n?.t.busyWorkingLabel ?? 'Working…';

  // D2-A: busy wins over native disabled so keyboard/VoiceOver focus stays on the button
  // rather than dropping to <body>, while clicks and Enter/Space activations are suppressed.
  const nativeDisabled = Boolean(disabled) && !busy;

  function handleClick(e: ReactMouseEvent<HTMLButtonElement>) {
    if (busy) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onClick?.(e);
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (busy && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onKeyDown?.(e);
  }

  const variantClasses = active
    ? (ACTIVE_VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[variant])
    : VARIANT_CLASSES[variant];
  const classes = [
    'inline-flex items-center justify-center gap-2 rounded-lg text-center leading-snug [&:not(:disabled):not([aria-disabled=true])]:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
    SIZE_CLASSES[size],
    variantClasses,
    fullWidth ? 'w-full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const isIconSize = size === 'icon';

  return (
    <button
      ref={ref}
      type={type}
      disabled={nativeDisabled}
      aria-disabled={busy ? 'true' : undefined}
      aria-busy={busy || undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={classes}
      {...rest}
    >
      {busy ? (
        isIconSize ? (
          <>
            <span className="inline-grid place-items-center">
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 inline-flex items-center justify-center invisible pointer-events-none"
              >
                {leftIcon}
                {children}
                {rightIcon}
              </span>
              <span className="col-start-1 row-start-1 inline-flex items-center justify-center">
                <SpinnerIcon className="h-4 w-4 shrink-0" />
              </span>
            </span>
            {busyLabel ? (
              <span className="sr-only">{busyLabel}</span>
            ) : !rest['aria-label'] && !rest['aria-labelledby'] ? (
              <span className="sr-only">{busySrFallback}</span>
            ) : null}
          </>
        ) : (
          <>
            <span className="inline-grid place-items-center">
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2 invisible pointer-events-none"
              >
                {leftIcon}
                {children}
                {rightIcon}
              </span>
              <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2">
                <SpinnerIcon className="h-4 w-4 shrink-0" />
                {busyLabel ? <span>{busyLabel}</span> : children}
              </span>
            </span>
            {!busyLabel ? <span className="sr-only"> — {busySrFallback}</span> : null}
          </>
        )
      ) : (
        <>
          {leftIcon}
          {children}
          {rightIcon}
        </>
      )}
      {srContext ? <span className="sr-only"> ({srContext})</span> : null}
    </button>
  );
}
