import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'article';
  padding?: 'lg' | 'md' | 'sm' | 'none';
  tone?: 'surface' | 'subtle';
  children: ReactNode;
}

const PADDING_CLASSES = {
  lg: 'p-5 sm:p-6',
  md: 'p-4 sm:p-5',
  sm: 'p-3 sm:p-4',
  none: '',
} as const;

const TONE_CLASSES = {
  surface: 'bg-[var(--rm-surface)]',
  subtle: 'bg-[var(--rm-subtle)]',
} as const;

export function Card({
  as: Tag = 'section',
  padding = 'md',
  tone = 'surface',
  className = '',
  children,
  ...rest
}: CardProps) {
  const classes = [
    'rounded-xl border border-[var(--rm-border)] text-[var(--rm-text)]',
    TONE_CLASSES[tone],
    PADDING_CLASSES[padding],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Tag className={classes} {...rest}>
      {children}
    </Tag>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  titleAs?: 'h2' | 'h3';
  titleId?: string;
  className?: string;
}

export function CardHeader({
  title,
  subtitle,
  badge,
  action,
  titleAs: Heading = 'h2',
  titleId,
  className = '',
}: CardHeaderProps) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 ${className}`.trim()}>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Heading
            id={titleId}
            className="min-w-0 break-words text-base font-semibold text-[var(--rm-text)] [overflow-wrap:anywhere]"
          >
            {title}
          </Heading>
          {badge}
        </div>
        {subtitle ? (
          <p className="text-sm text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
            {subtitle}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export interface CardSectionProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  subtitle?: ReactNode;
  divider?: boolean;
  children: ReactNode;
}

export function CardSection({
  title,
  subtitle,
  divider = true,
  className = '',
  children,
  ...rest
}: CardSectionProps) {
  const classes = [
    divider ? 'mt-4 border-t border-[var(--rm-border)] pt-4' : '',
    'space-y-3',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} {...rest}>
      {title || subtitle ? (
        <div className="space-y-1">
          {title ? (
            <h3 className="text-sm font-semibold text-[var(--rm-text)] break-words">{title}</h3>
          ) : null}
          {subtitle ? (
            <p className="text-xs text-[var(--rm-muted)] break-words">{subtitle}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
