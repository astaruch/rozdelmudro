import { type ReactNode, useId } from 'react';
import { CheckIcon } from './icons';

export interface SwitchRowProps {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  testId?: string;
  id?: string;
  className?: string;
}

export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  testId,
  id,
  className = '',
}: SwitchRowProps) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const labelId = `${switchId}-label`;
  const descId = description ? `${switchId}-desc` : undefined;

  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 ${className}`.trim()}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div id={labelId} className="text-sm font-semibold text-[var(--rm-text)] break-words">
          {label}
        </div>
        {description ? (
          <p
            id={descId}
            className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]"
          >
            {description}
          </p>
        ) : null}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descId}
        data-testid={testId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg p-1 py-2 enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span
          aria-hidden="true"
          className={`relative inline-flex h-7 w-12 items-center rounded-full border ${
            checked
              ? 'border-[var(--rm-primary)] bg-[var(--rm-primary)]'
              : 'border-[var(--rm-input-border)] bg-[var(--rm-track)]'
          }`}
        >
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded-full border transition-transform ${
              checked
                ? 'translate-x-5.5 border-transparent bg-[var(--rm-primary-fg)] text-[var(--rm-primary)]'
                : 'translate-x-0.5 border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-muted)]'
            }`}
          >
            {checked ? <CheckIcon className="h-3 w-3" /> : null}
          </span>
        </span>
      </button>
    </div>
  );
}
