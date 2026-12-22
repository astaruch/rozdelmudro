import { type ReactNode, useEffect, useRef } from 'react';
import { ChevronDownIcon } from './icons';

export interface InlineDisclosureProps {
  summary: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  testId?: string;
  summaryTestId?: string;
  className?: string;
  children: ReactNode;
}

export function InlineDisclosure({
  summary,
  defaultOpen = false,
  open,
  onToggle,
  testId,
  summaryTestId,
  className = '',
  children,
}: InlineDisclosureProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const initialDefaultOpenRef = useRef<boolean>(defaultOpen);
  const isControlled = open !== undefined;

  // Apply uncontrolled defaultOpen once on mount so native <details> toggling is never reset on parent re-renders
  useEffect(() => {
    if (!isControlled && initialDefaultOpenRef.current && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [isControlled]);

  return (
    <details
      ref={detailsRef}
      open={isControlled ? open : undefined}
      data-testid={testId}
      onToggle={(event) => onToggle?.(event.currentTarget.open)}
      className={`group rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] ${className}`.trim()}
    >
      <summary
        data-testid={summaryTestId}
        className="flex min-h-[44px] min-w-[44px] list-none items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-sm font-medium text-[var(--rm-text)] hover:bg-[var(--rm-subtle)] cursor-pointer [&::-webkit-details-marker]:hidden"
      >
        <span className="min-w-0 break-words">{summary}</span>
        <ChevronDownIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)] transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3.5 py-3 rounded-b-lg">
        {children}
      </div>
    </details>
  );
}
