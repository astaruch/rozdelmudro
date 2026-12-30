import type { KeyboardEvent, MutableRefObject, RefObject } from 'react';
import { formatMinorUnits } from '../../domain/math';
import type {
  SplitMode,
  SupportedCurrency,
  TripMember,
  TripSubgroup,
} from '../../domain/types';
import { getAddMembersModalStrings } from '../../i18n/addMembersModalStrings';
import { getExpenseFormStrings } from '../../i18n/expenseFormStrings';
import { useI18n } from '../../i18n/I18nContext';
import {
  AlertTriangleIcon,
  Badge,
  Button,
  Callout,
  CheckIcon,
  CloseIcon,
  SegmentedControl,
  UserPlusIcon,
} from '../ui';
import { formatMinorForInput, type ExactSplitEval } from './expenseFormHelpers';

export interface ParticipantsSplitSectionProps {
  baseCurrency: SupportedCurrency;
  originalCurrency: SupportedCurrency;
  displayedMembers: readonly TripMember[];
  activeNonArchivedMembers: readonly TripMember[];
  subgroups: readonly TripSubgroup[];
  orderedCheckedIds: readonly string[];
  payerMemberId: string;
  isSolo: boolean;
  splitMode: SplitMode;
  isFormReadOnly: boolean;
  exactInputMap: Record<string, string>;
  sharesInputMap: Record<string, string>;
  percentageInputMap: Record<string, string>;
  exactPerMemberEval: Record<string, ExactSplitEval>;
  apportionSplits: Record<string, number> | null;
  hasNegativeInput: boolean;
  hasInvalidSyntaxInput: boolean;
  exactRemainingMinor: number | null;
  isPercentageBalanced: boolean;
  percentageSumFormatted: string;
  showInlineSubgroupCreator: boolean;
  inlineSubgroupName: string;
  inlineSubgroupError: string | null;
  isSavingSubgroup: boolean;
  exactSplitInputRefs: MutableRefObject<Record<string, HTMLInputElement | null>>;
  onApplyParticipantSelection: (nextIds: string[], nextMode?: SplitMode) => void;
  onToggleMemberChecked: (memberId: string) => void;
  onSwitchSplitMode: (mode: SplitMode) => void;
  onToggleInlineSubgroupCreator: () => void;
  onInlineSubgroupNameChange: (val: string) => void;
  onSubgroupInputKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onSaveInlineSubgroup: () => void;
  onCancelInlineSubgroup: () => void;
  onExactSplitFocus: (memberId: string) => void;
  onSplitInputChange: (memberId: string, val: string) => void;
  archivedDisambiguationIds?: ReadonlySet<string>;
  canAddMembers?: boolean;
  addMembersTriggerRef?: RefObject<HTMLButtonElement | null>;
  addMembersNotice?: string | null;
  onOpenAddMembers?: (triggerEl: HTMLButtonElement) => void;
  onDismissAddMembersNotice?: () => void;
}

export function ParticipantsSplitSection({
  baseCurrency,
  originalCurrency,
  displayedMembers,
  activeNonArchivedMembers,
  subgroups,
  orderedCheckedIds,
  payerMemberId,
  isSolo,
  splitMode,
  isFormReadOnly,
  exactInputMap,
  sharesInputMap,
  percentageInputMap,
  exactPerMemberEval,
  apportionSplits,
  hasNegativeInput,
  hasInvalidSyntaxInput,
  exactRemainingMinor,
  isPercentageBalanced,
  percentageSumFormatted,
  showInlineSubgroupCreator,
  inlineSubgroupName,
  inlineSubgroupError,
  isSavingSubgroup,
  exactSplitInputRefs,
  onApplyParticipantSelection,
  onToggleMemberChecked,
  onSwitchSplitMode,
  onToggleInlineSubgroupCreator,
  onInlineSubgroupNameChange,
  onSubgroupInputKeyDown,
  onSaveInlineSubgroup,
  onCancelInlineSubgroup,
  onExactSplitFocus,
  onSplitInputChange,
  archivedDisambiguationIds,
  canAddMembers = false,
  addMembersTriggerRef,
  addMembersNotice = null,
  onOpenAddMembers,
  onDismissAddMembersNotice,
}: ParticipantsSplitSectionProps) {
  const { locale } = useI18n();
  const s = getExpenseFormStrings(locale);
  const ams = getAddMembersModalStrings(locale);

  return (
    <div className="space-y-3 pt-1 border-t border-[var(--rm-border)]">
      <div>
        <span id="expense-participants-label" className="block text-sm font-medium mb-2">
          {s.participantsLabel}
        </span>

        {/* Quick Filter Chips + Saved Subgroups + Inline `+ Nová skupina` */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            data-testid="participants-select-all"
            disabled={isFormReadOnly}
            onClick={() => onApplyParticipantSelection(activeNonArchivedMembers.map((m) => m.id))}
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {s.selectAllBtn}
          </button>

          <button
            type="button"
            data-testid="participants-clear-all"
            disabled={isFormReadOnly}
            onClick={() => onApplyParticipantSelection([])}
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {s.clearAllBtn}
          </button>

          <button
            type="button"
            data-testid="participants-solo"
            aria-pressed={isSolo}
            disabled={isFormReadOnly}
            onClick={() =>
              onApplyParticipantSelection(payerMemberId ? [payerMemberId] : [], 'equal')
            }
            className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold cursor-pointer ${
              isSolo
                ? 'bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] border-transparent'
                : 'bg-[var(--rm-subtle)] text-[var(--rm-text)] border-[var(--rm-input-border)]'
            }`}
          >
            {s.soloBtn}
          </button>

          {subgroups.map((sg) => {
            const validSgMemberIds = sg.memberIds.filter((id) =>
              displayedMembers.some((m) => m.id === id),
            );
            const isActiveSubgroup =
              validSgMemberIds.length > 0 &&
              validSgMemberIds.length === orderedCheckedIds.length &&
              validSgMemberIds.every((id) => orderedCheckedIds.includes(id));

            return (
              <button
                key={sg.id}
                type="button"
                data-testid={`subgroup-chip-${sg.id}`}
                aria-pressed={isActiveSubgroup}
                disabled={isFormReadOnly}
                onClick={() => onApplyParticipantSelection(validSgMemberIds)}
                className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border text-xs sm:text-sm font-semibold cursor-pointer max-w-full break-words ${
                  isActiveSubgroup
                    ? 'bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] border-transparent'
                    : 'bg-[var(--rm-subtle)] text-[var(--rm-text)] border-[var(--rm-input-border)]'
                }`}
              >
                {sg.name} ({validSgMemberIds.length})
              </button>
            );
          })}

          <button
            type="button"
            data-testid="inline-add-subgroup-toggle"
            aria-expanded={showInlineSubgroupCreator}
            disabled={isFormReadOnly}
            onClick={onToggleInlineSubgroupCreator}
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            {s.addSubgroupToggleBtn}
          </button>
        </div>
      </div>

      {/* Compact Inline Subgroup Creator */}
      {showInlineSubgroupCreator && (
        <div
          data-testid="inline-subgroup-creator"
          className="rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-2.5"
        >
          <div>
            <label htmlFor="inline-subgroup-name" className="block text-xs font-medium mb-1">
              {s.inlineSubgroupNameLabel}
            </label>
            <input
              id="inline-subgroup-name"
              data-testid="inline-subgroup-name"
              type="text"
              maxLength={40}
              value={inlineSubgroupName}
              onChange={(e) => onInlineSubgroupNameChange(e.target.value)}
              onKeyDown={onSubgroupInputKeyDown}
              placeholder={s.inlineSubgroupNamePlaceholder}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
          </div>

          <p className="text-xs text-[var(--rm-muted)]">
            {s.inlineSubgroupMembersNote(orderedCheckedIds.length)}
          </p>

          {inlineSubgroupError && (
            <Callout variant="danger" size="xs">
              {inlineSubgroupError}
            </Callout>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              data-testid="inline-save-subgroup"
              busy={isSavingSubgroup}
              onClick={onSaveInlineSubgroup}
            >
              {s.inlineSubgroupSaveBtn}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isSavingSubgroup}
              onClick={onCancelInlineSubgroup}
            >
              {s.inlineSubgroupCancelBtn}
            </Button>
          </div>
        </div>
      )}

      {/* Subtle Solo Indicator */}
      {isSolo && (
        <Callout
          variant="neutral"
          size="xs"
          data-testid="solo-expense-indicator"
          icon={<Badge variant="solo">{s.soloBtn}</Badge>}
        >
          {s.soloIndicatorText}
        </Callout>
      )}

      {/* 4 Split Mode Switcher Tabs (Equal / Exact / Shares / Percentage) */}
      <SegmentedControl<SplitMode>
        role="radiogroup"
        columns={4}
        size="sm"
        ariaLabel={s.splitModeGroupAriaLabel}
        value={splitMode}
        onChange={onSwitchSplitMode}
        options={[
          {
            value: 'equal',
            label: s.splitModeEqual,
            testId: 'split-mode-equal',
            disabled: isFormReadOnly,
          },
          {
            value: 'exact',
            label: s.splitModeExact,
            testId: 'split-mode-exact',
            disabled: isFormReadOnly,
          },
          {
            value: 'shares',
            label: s.splitModeShares,
            testId: 'split-mode-shares',
            disabled: isFormReadOnly,
          },
          {
            value: 'percentage',
            label: s.splitModePercentage,
            testId: 'split-mode-percentage',
            disabled: isFormReadOnly,
          },
        ]}
      />

      {/* Mode-Specific Live Validation Status Bar */}
      {splitMode === 'exact' &&
        exactRemainingMinor !== null &&
        (() => {
          const isExactBalanced =
            exactRemainingMinor === 0 && !hasNegativeInput && !hasInvalidSyntaxInput;
          return (
            <div
              aria-live="polite"
              data-testid="split-exact-remaining"
              className={`rounded border px-3 py-2 text-xs font-semibold tabular-nums flex items-center gap-2 ${
                isExactBalanced
                  ? 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
                  : 'border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)]'
              }`}
            >
              {isExactBalanced ? (
                <CheckIcon className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangleIcon className="w-4 h-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 break-words">
                {isExactBalanced
                  ? s.splitExactRemainingBalanced(formatMinorUnits(0, originalCurrency, locale))
                  : exactRemainingMinor > 0
                    ? s.splitExactRemainingLeft(
                        formatMinorUnits(exactRemainingMinor, originalCurrency, locale),
                      )
                    : exactRemainingMinor < 0
                      ? s.splitExactRemainingOver(
                          formatMinorUnits(
                            Math.abs(exactRemainingMinor),
                            originalCurrency,
                            locale,
                          ),
                        )
                      : hasNegativeInput
                        ? s.errNegativeSplitInput
                        : s.errInvalidSplitInput}
              </span>
            </div>
          );
        })()}

      {splitMode === 'percentage' && (
        <div
          aria-live="polite"
          data-testid="split-percentage-total"
          className={`rounded border px-3 py-2 text-xs font-semibold tabular-nums flex items-center gap-2 ${
            isPercentageBalanced
              ? 'border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
              : 'border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)]'
          }`}
        >
          {isPercentageBalanced ? (
            <CheckIcon className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangleIcon className="w-4 h-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 break-words">
            {s.splitPercentageTotal(percentageSumFormatted)}
          </span>
        </div>
      )}

      {/* Per-Member Explicit Checkbox Rows */}
      <div
        role="group"
        aria-labelledby="expense-participants-label"
        className={
          splitMode === 'equal'
            ? `grid grid-cols-1 sm:grid-cols-2 gap-1.5${canAddMembers ? '' : ' pb-2'}`
            : `space-y-1.5${canAddMembers ? '' : ' pb-2'}`
        }
      >
        {displayedMembers.map((member) => {
          const isChecked = orderedCheckedIds.includes(member.id);
          const computedShareMinor =
            isChecked && apportionSplits ? apportionSplits[member.id] : undefined;
          const exactEvalForMember =
            splitMode === 'exact' ? exactPerMemberEval[member.id] : undefined;

          return (
            <div
              key={member.id}
              data-testid={`member-row-${member.id}`}
              className={`scroll-mb-52 rounded-lg border ${
                splitMode === 'equal'
                  ? ''
                  : 'p-1.5 space-y-1.5 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-2.5'
              } ${
                isChecked
                  ? 'bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] border-[var(--rm-primary)]'
                  : 'bg-[var(--rm-subtle)] text-[var(--rm-text)] border-[var(--rm-input-border)]'
              }`}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={isChecked}
                disabled={isFormReadOnly}
                data-testid={`member-check-${member.id}`}
                onClick={() => onToggleMemberChecked(member.id)}
                className="w-full sm:flex-1 min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`w-[18px] h-[18px] rounded-xs border flex items-center justify-center shrink-0 ${
                      isChecked
                        ? 'bg-[var(--rm-primary)] border-[var(--rm-primary)] text-[var(--rm-primary-fg)]'
                        : 'bg-[var(--rm-surface)] border-[var(--rm-input-border)]'
                    }`}
                  >
                    {isChecked && <CheckIcon className="w-3 h-3" />}
                  </span>
                  <span className="text-sm font-semibold truncate">{member.nickname}</span>
                  {archivedDisambiguationIds?.has(member.id) && (
                    <span className="shrink-0 text-xs font-normal text-[var(--rm-muted)]">
                      ({ams.archivedMemberSuffix})
                    </span>
                  )}
                </span>

                <span
                  data-testid={`member-share-${member.id}`}
                  className="text-xs sm:text-sm font-semibold tabular-nums shrink-0"
                >
                  {isChecked
                    ? computedShareMinor !== undefined
                      ? formatMinorUnits(computedShareMinor, baseCurrency, locale)
                      : '—'
                    : s.memberUncheckedDash}
                </span>
              </button>

              {isChecked && splitMode !== 'equal' && (
                <div className="sm:w-48 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={(el) => {
                        if (splitMode === 'exact') {
                          exactSplitInputRefs.current[member.id] = el;
                        }
                      }}
                      id={`split-input-${member.id}`}
                      data-testid={`split-input-${member.id}`}
                      type="text"
                      inputMode="decimal"
                      maxLength={120}
                      disabled={isFormReadOnly}
                      aria-label={
                        splitMode === 'exact'
                          ? s.memberSplitInputAriaExact(member.nickname, originalCurrency)
                          : splitMode === 'shares'
                            ? s.memberSplitInputAriaShares(member.nickname)
                            : s.memberSplitInputAriaPercentage(member.nickname)
                      }
                      value={
                        splitMode === 'exact'
                          ? (exactInputMap[member.id] ?? '')
                          : splitMode === 'shares'
                            ? (sharesInputMap[member.id] ?? '1')
                            : (percentageInputMap[member.id] ?? '0')
                      }
                      onFocus={() => {
                        if (splitMode === 'exact') {
                          onExactSplitFocus(member.id);
                        }
                      }}
                      onChange={(e) => onSplitInputChange(member.id, e.target.value)}
                      placeholder={
                        splitMode === 'exact'
                          ? formatMinorForInput(0, originalCurrency)
                          : splitMode === 'shares'
                            ? '1'
                            : '0'
                      }
                      className="w-full min-w-[44px] min-h-[44px] scroll-mb-52 px-2.5 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base tabular-nums"
                    />
                    <span className="text-xs font-semibold shrink-0 min-w-[1.5rem] text-right">
                      {splitMode === 'exact'
                        ? originalCurrency
                        : splitMode === 'shares'
                          ? '×'
                          : '%'}
                    </span>
                  </div>

                  {splitMode === 'exact' &&
                    exactEvalForMember &&
                    (exactInputMap[member.id] ?? '').trim().length > 0 &&
                    (!exactEvalForMember.ok || exactEvalForMember.hasOperator) && (
                      <div
                        data-testid={`split-math-preview-${member.id}`}
                        className={`text-xs font-semibold tabular-nums ${
                          exactEvalForMember.ok
                            ? 'text-[var(--rm-primary-soft-fg)]'
                            : 'px-2 py-0.5 rounded border border-[var(--rm-neg)] bg-[var(--rm-neg-bg)] text-[var(--rm-neg)] inline-flex items-center gap-1'
                        }`}
                      >
                        {!exactEvalForMember.ok && (
                          <AlertTriangleIcon className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          {exactEvalForMember.ok
                            ? `= ${formatMinorUnits(
                                exactEvalForMember.minor,
                                originalCurrency,
                                locale,
                              )}`
                            : exactEvalForMember.reason === 'negative'
                              ? s.errNegativeSplitInput
                              : s.errInvalidSplitInput}
                        </span>
                      </div>
                    )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add Members to Trip Trigger + Persistent Pre-Mounted Status Region */}
      {canAddMembers && onOpenAddMembers && (
        <div>
          <Button
            ref={addMembersTriggerRef}
            variant="secondary"
            fullWidth
            disabled={isFormReadOnly}
            leftIcon={<UserPlusIcon className="h-4 w-4 shrink-0" />}
            data-testid="expense-add-members-btn"
            onClick={(e) => {
              e.currentTarget.focus();
              onOpenAddMembers(e.currentTarget);
            }}
          >
            {ams.triggerExpenseParticipantsBtn}
          </Button>
          <div role="status" aria-live="polite" data-testid="expense-add-members-status">
            {addMembersNotice && (
              <div className="mt-2 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] px-3 py-2 text-xs font-medium flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <CheckIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {addMembersNotice}
                  </span>
                </span>
                {onDismissAddMembersNotice && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={ams.dismissNoticeAriaLabel}
                    data-testid="expense-add-members-status-dismiss"
                    onClick={onDismissAddMembersNotice}
                    className="-my-2 -mr-2 shrink-0"
                  >
                    <CloseIcon className="h-4 w-4" />
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
