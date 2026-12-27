import { type KeyboardEvent, type ReactNode, useRef } from 'react';

export type SegmentedControlSize = 'md' | 'sm';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  id?: string;
  ariaLabel?: string;
  icon?: ReactNode;
  badge?: ReactNode;
  testId?: string;
  disabled?: boolean;
  ariaControls?: string;
}

type SegmentedControlAriaLabel =
  | { ariaLabel: string; ariaLabelledBy?: string }
  | { ariaLabel?: string; ariaLabelledBy: string };

export type SegmentedControlProps<T extends string> = SegmentedControlAriaLabel & {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaDescribedBy?: string;
  role?: 'tablist' | 'radiogroup' | 'group';
  columns?: 2 | 3 | 4 | 'auto';
  size?: SegmentedControlSize;
  className?: string;
  testId?: string;
};

const GRID_CLASSES = {
  2: 'grid grid-cols-2 gap-1',
  3: 'grid grid-cols-3 gap-1',
  4: 'grid grid-cols-2 sm:grid-cols-4 gap-1',
  // Wrapping flex row paired with `basis-[min-content] grow shrink min-w-[44px] max-w-full`:
  // prevents mid-word breaks at 344px-393px (100% text), keeps a 44px touch-target floor,
  // and wraps cleanly without horizontal overflow under WCAG text spacing / 125%-200% text resize.
  auto: 'flex flex-wrap gap-1',
} as const;

const SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  md: 'px-2.5 py-2 text-sm',
  sm: 'px-2 py-2 text-xs',
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  role = 'radiogroup',
  columns = 'auto',
  size = 'md',
  className = '',
  testId,
}: SegmentedControlProps<T>) {
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemRole = role === 'tablist' ? 'tab' : role === 'radiogroup' ? 'radio' : undefined;
  const usesRovingTabIndex = role === 'tablist' || role === 'radiogroup';

  const selectedEnabledIndex = options.findIndex((o) => o.value === value && !o.disabled);
  const firstEnabledIndex = options.findIndex((o) => !o.disabled);
  const activeTabStopIndex =
    selectedEnabledIndex !== -1 ? selectedEnabledIndex : firstEnabledIndex;

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    if (!usesRovingTabIndex) return;
    const enabledIndices = options
      .map((o, idx) => (o.disabled ? -1 : idx))
      .filter((idx) => idx !== -1);
    if (enabledIndices.length === 0) return;

    const pos = enabledIndices.indexOf(currentIdx);
    let targetIdx: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      targetIdx = enabledIndices[(pos + 1) % enabledIndices.length]!;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      targetIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]!;
    } else if (event.key === 'Home') {
      targetIdx = enabledIndices[0]!;
    } else if (event.key === 'End') {
      targetIdx = enabledIndices[enabledIndices.length - 1]!;
    }

    if (targetIdx === null) return;
    event.preventDefault();
    const targetOption = options[targetIdx];
    if (targetOption) {
      onChange(targetOption.value);
      optionRefs.current[targetIdx]?.focus();
    }
  }

  return (
    <div
      role={role}
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      data-testid={testId}
      className={`rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-tab-strip)] p-1 ${GRID_CLASSES[columns]} ${className}`.trim()}
    >
      {options.map((opt, idx) => {
        const isSelected = opt.value === value;
        const ariaState =
          itemRole === 'tab'
            ? {
                'aria-selected': isSelected,
                'aria-controls': opt.ariaControls,
              }
            : itemRole === 'radio'
              ? { 'aria-checked': isSelected }
              : { 'aria-pressed': isSelected };

        return (
          <button
            key={opt.value}
            id={opt.id}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role={itemRole}
            aria-label={opt.ariaLabel}
            tabIndex={usesRovingTabIndex ? (idx === activeTabStopIndex ? 0 : -1) : undefined}
            data-testid={opt.testId}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            onKeyDown={(ev) => handleKeyDown(ev, idx)}
            {...ariaState}
            className={`inline-flex min-h-[44px] min-w-[44px] ${
              columns === 'auto' ? 'basis-[min-content] grow shrink max-w-full' : 'flex-1'
            } items-center justify-center gap-1.5 rounded-md border text-center leading-snug enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${SIZE_CLASSES[size]} ${
              isSelected
                ? 'border-[var(--rm-primary)] bg-[var(--rm-surface)] font-semibold text-[var(--rm-text)] shadow-sm forced-colors:forced-color-adjust-none forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:focus-visible:outline-[CanvasText]'
                : 'border-transparent bg-transparent font-medium text-[var(--rm-muted)] enabled:hover:text-[var(--rm-text)]'
            }`}
          >
            {opt.icon}
            <span className="min-w-0 break-words">{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
