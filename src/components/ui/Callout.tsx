import type { HTMLAttributes, ReactNode } from 'react';
import {
  AlertTriangleIcon,
  CheckIcon,
  ErrorCircleIcon,
  InfoCircleIcon,
} from './icons';

/**
 * Callout Color-Role Map:
 * - `neutral`: Onboarding hints, Welcome Strip, informational FYI notes (never collides with Ocean Blue Conflicts)
 * - `info`: Diff/conflict or structured reference info
 * - `primary` / `success`: positive confirmation or featured primary callout
 * - `warning`: offline, pending, or browser limitation notices
 * - `danger`: errors & destructive alerts (`role="alert"` by default)
 */
export type CalloutVariant = 'neutral' | 'info' | 'primary' | 'success' | 'warning' | 'danger';
export type CalloutSize = 'sm' | 'xs';

export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: CalloutVariant;
  size?: CalloutSize;
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Opt-in live region semantics for dynamic non-danger callouts (`danger` defaults to `role="alert"`). */
  live?: 'polite' | 'assertive' | false;
  children: ReactNode;
}

const VARIANT_STYLES: Record<CalloutVariant, string> = {
  neutral: 'border-[var(--rm-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)]',
  info: 'border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)]',
  primary: 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]',
  success: 'border-[var(--rm-pos)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]',
  warning: 'border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)]',
  danger: 'border-[var(--rm-neg)] bg-[var(--rm-neg-bg)] text-[var(--rm-neg)]',
};

const SIZE_STYLES: Record<CalloutSize, string> = {
  sm: 'text-sm',
  xs: 'text-xs',
};

function renderDefaultIcon(variant: CalloutVariant): ReactNode {
  switch (variant) {
    case 'success':
      return <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" />;
    case 'warning':
      return <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />;
    case 'danger':
      return <ErrorCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />;
    case 'info':
    case 'primary':
    default:
      return <InfoCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />;
  }
}

export function Callout({
  variant = 'info',
  size = 'sm',
  title,
  icon,
  actions,
  live = false,
  role,
  'aria-live': ariaLive,
  className = '',
  children,
  ...rest
}: CalloutProps) {
  const resolvedRole =
    role !== undefined
      ? role
      : variant === 'danger'
        ? 'alert'
        : live
          ? 'status'
          : undefined;
  const resolvedAriaLive = ariaLive !== undefined ? ariaLive : live ? live : undefined;

  return (
    <div
      role={resolvedRole}
      aria-live={resolvedAriaLive}
      className={`rounded-lg border border-l-4 p-3 sm:p-4 ${SIZE_STYLES[size]} ${VARIANT_STYLES[variant]} ${className}`.trim()}
      {...rest}
    >
      <div className="flex items-start gap-2.5">
        {icon ?? renderDefaultIcon(variant)}
        <div className="min-w-0 flex-1 space-y-1.5">
          {title ? (
            <div className="font-semibold break-words [overflow-wrap:anywhere]">{title}</div>
          ) : null}
          <div className="break-words [overflow-wrap:anywhere]">{children}</div>
          {actions ? <div className="flex flex-wrap items-center gap-2 pt-1">{actions}</div> : null}
        </div>
      </div>
    </div>
  );
}
