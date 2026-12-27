import type { HTMLAttributes, ReactNode } from 'react';
import { UserIcon } from './icons';

/**
 * Semantic Color-Role Map (`AGENTS.md` §5, Mild Daltonism):
 * - `primary`: positive / primary status (green)
 * - `warning`: offline / pending / warning (amber)
 * - `danger`: destructive / error (red)
 * - `conflict`: solid Ocean Blue `--rm-diff-pill-*` reserved strictly for edit/sync conflicts (paired with `≠`)
 * - `solo`: Ocean Blue `--rm-chart-solo` reserved strictly for Solo (`Len ja`) items with a mandatory leading person icon
 * - `neutral` / `header`: passive metadata chips
 */
export type BadgeVariant =
  | 'neutral'
  | 'primary'
  | 'info'
  | 'conflict'
  | 'solo'
  | 'warning'
  | 'danger'
  | 'header';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  icon?: ReactNode;
  children: ReactNode;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'border-[var(--rm-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)]',
  primary: 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]',
  info: 'border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)]',
  conflict:
    'border-transparent bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] forced-colors:border-[CanvasText]',
  solo: 'border-[var(--rm-chart-solo)] bg-[var(--rm-diff-bg)] text-[var(--rm-chart-solo-text)]',
  warning: 'border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)]',
  danger: 'border-[var(--rm-neg)] bg-[var(--rm-neg-bg)] text-[var(--rm-neg)]',
  header: 'border-[var(--rm-header-border)] bg-[var(--rm-header-active)] text-[var(--rm-header-fg)]',
};

export function Badge({
  variant = 'neutral',
  icon,
  className = '',
  children,
  ...rest
}: BadgeProps) {
  // Enforce non-color shape cue on Solo badges so Ocean Blue Solo & Conflict pills stay distinct under CVD
  const resolvedIcon =
    icon !== undefined ? icon : variant === 'solo' ? <UserIcon className="h-3 w-3 shrink-0" /> : null;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-tight ${BADGE_CLASSES[variant]} ${className}`.trim()}
      {...rest}
    >
      {resolvedIcon}
      <span>{children}</span>
    </span>
  );
}
