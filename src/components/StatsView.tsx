/**
 * src/components/StatsView.tsx
 *
 * Phase 4 "Štatistiky pre fajnšmekrov" / Expert Statistics View.
 *
 * Responsive from 344px Galaxy Z Fold Cover up to 3840x2160 4K Desktop with zero external
 * chart libraries, zero horizontal overflow, full sk/cs/en localization, and strict WCAG 2.2 AA
 * contrast in both Light and Dark themes.
 */

import { useMemo, useState } from 'react';
import { formatMinorUnits } from '../domain/math';
import { computeTripStats } from '../domain/stats';
import type { Locale } from '../domain/types';
import { useI18n } from '../i18n/I18nContext';
import { getStatsStrings } from '../i18n/statsStrings';
import { filterValidLedgerExpenses, useSync } from '../sync/SyncContext';
import { Badge, Button, Callout, Card, SwitchRow } from './ui';

export interface StatsViewProps {
  onAddExpense: () => void;
}

const LOCALE_BCP47_MAP: Record<Locale, string> = {
  sk: 'sk-SK',
  cs: 'cs-CZ',
  en: 'en-US',
};

function formatSharePercent(percent: number, locale: Locale): string {
  const safeValue = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const bcp47 = LOCALE_BCP47_MAP[locale] ?? 'sk-SK';
  try {
    const formatted = new Intl.NumberFormat(bcp47, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(safeValue);
    return locale === 'en' ? `${formatted}%` : `${formatted}\u00A0%`;
  } catch {
    const fallback = Number(safeValue.toFixed(1)).toString();
    return `${fallback}%`;
  }
}

function computeBarPercent(valueMinor: number, maxMinor: number): number {
  if (valueMinor <= 0 || maxMinor <= 0) {
    return 0;
  }
  const raw = (valueMinor / maxMinor) * 100;
  return Math.max(2, Math.min(100, raw));
}

export function StatsView({ onAddExpense }: StatsViewProps) {
  const { locale } = useI18n();
  const s = getStatsStrings(locale);
  const { activeWorkspace, activeExpenses } = useSync();

  // Default `true` so users immediately see their full Shared + Solo breakdown;
  // toggling `false` cleanly filters charts & personal totals to shared-only.
  const [includeSolo, setIncludeSolo] = useState<boolean>(true);
  const [userPickedMemberId, setUserPickedMemberId] = useState<string | null>(null);

  const validLedgerExpenses = useMemo(
    () => filterValidLedgerExpenses(activeExpenses),
    [activeExpenses],
  );

  // Pre-compute full-activity stats (`includeSolo: true`) to discover any archived members with history
  const fullActivityProbe = useMemo(() => {
    if (!activeWorkspace) return null;
    const allMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
    return computeTripStats({
      expenses: validLedgerExpenses,
      members: allMembers,
      perspectiveMemberId: activeWorkspace.myMemberId,
      includeSolo: true,
    });
  }, [activeWorkspace, validLedgerExpenses]);

  const selectableMembers = useMemo(() => {
    if (!activeWorkspace) return [];
    const allMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
    const activeIdsWithHistory = new Set(
      (fullActivityProbe?.memberBars ?? []).map((bar) => bar.memberId),
    );
    return allMembers.filter((m) => !m.isArchived || activeIdsWithHistory.has(m.id));
  }, [activeWorkspace, fullActivityProbe]);

  const effectiveMemberId = useMemo(() => {
    if (!activeWorkspace) return null;
    if (userPickedMemberId && selectableMembers.some((m) => m.id === userPickedMemberId)) {
      return userPickedMemberId;
    }
    if (
      activeWorkspace.myMemberId &&
      selectableMembers.some((m) => m.id === activeWorkspace.myMemberId)
    ) {
      return activeWorkspace.myMemberId;
    }
    return selectableMembers[0]?.id ?? activeWorkspace.members[0]?.id ?? null;
  }, [activeWorkspace, selectableMembers, userPickedMemberId]);

  const stats = useMemo(() => {
    if (!activeWorkspace) return null;
    const allMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
    return computeTripStats({
      expenses: validLedgerExpenses,
      members: allMembers,
      perspectiveMemberId: effectiveMemberId,
      includeSolo,
    });
  }, [activeWorkspace, effectiveMemberId, includeSolo, validLedgerExpenses]);

  if (!activeWorkspace || !stats) {
    return (
      <section className="w-full">
        <div className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-4 text-sm text-[var(--rm-muted)]">
          {s.noActiveTripNotice}
        </div>
      </section>
    );
  }

  const { trip, myMemberId } = activeWorkspace;
  const baseCurrency = trip.baseCurrency;
  const fullMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
  const perspectiveMemberName =
    fullMembers.find((m) => m.id === effectiveMemberId)?.nickname ?? effectiveMemberId ?? '';
  const isPerspectiveMe = Boolean(effectiveMemberId && effectiveMemberId === myMemberId);

  // Clean Empty State when the trip has zero valid non-settlement expenses
  if (stats.totalExpenseCount === 0) {
    return (
      <section
        data-testid="stats-view"
        aria-labelledby="stats-main-heading"
        className="w-full space-y-4"
      >
        <div>
          <h2 id="stats-main-heading" className="text-base sm:text-lg font-semibold">
            {s.heading}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--rm-muted)] mt-0.5">{s.subheading}</p>
        </div>

        <Card as="div" padding="lg" data-testid="stats-empty-state" className="space-y-3">
          <h3 className="text-sm sm:text-base font-semibold text-[var(--rm-text)]">
            {s.emptyTitle}
          </h3>
          <p className="text-xs sm:text-sm text-[var(--rm-muted)] max-w-xl">{s.emptyBody}</p>
          <div>
            <Button
              variant="primary"
              data-testid="stats-empty-add-expense-btn"
              onClick={onAddExpense}
            >
              {s.emptyAddExpenseCta}
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  const maxMemberBarMinor = Math.max(
    1,
    ...stats.memberBars.map((m) => Math.max(m.paidMinor, m.spentMinor)),
  );

  const maxDailyBarMinor = Math.max(
    1,
    ...stats.dailyTimeline.map((d) => Math.max(d.groupSpendMinor, d.myShareMinor)),
  );

  return (
    <div data-testid="stats-view" className="w-full space-y-5">
      {/* Header & Controls Bar */}
      <div className="space-y-3">
        <div>
          <h2 id="stats-main-heading" className="text-base sm:text-lg font-semibold">
            {s.heading}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--rm-muted)] mt-0.5">{s.subheading}</p>
        </div>

        <Card
          as="section"
          padding="sm"
          aria-label={s.controlsAriaLabel}
          className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end"
        >
          {/* Perspective Member Select */}
          <div className="min-w-0">
            <label
              htmlFor="stats-member-select"
              className="block text-xs font-medium text-[var(--rm-muted)] mb-1"
            >
              {s.perspectiveLabel}
            </label>
            <select
              id="stats-member-select"
              data-testid="stats-member-select"
              value={effectiveMemberId ?? ''}
              onChange={(e) => setUserPickedMemberId(e.target.value)}
              className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            >
              {selectableMembers.map((member) => {
                const suffixes: string[] = [];
                if (member.id === myMemberId) {
                  suffixes.push(s.meSuffix);
                }
                if (member.isArchived) {
                  suffixes.push(s.archivedSuffix);
                }
                return (
                  <option key={member.id} value={member.id}>
                    {member.nickname}
                    {suffixes.length > 0 ? ` (${suffixes.join(', ')})` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Accessible Solo ("Len ja") Switch */}
          <div className="min-w-0">
            <SwitchRow
              testId="stats-include-solo-switch"
              label={s.includeSoloLabel}
              description={includeSolo ? s.includeSoloHintOn : s.includeSoloHintOff}
              checked={includeSolo}
              onChange={setIncludeSolo}
            />
          </div>
        </Card>
      </div>

      {/* Notice when trip only has Solo expenses and user toggled includeSolo off */}
      {stats.includedExpenseCount === 0 && (
        <Callout
          variant="neutral"
          live="polite"
          data-testid="stats-only-solo-excluded-notice"
        >
          {s.onlySoloExcludedNotice}
        </Callout>
      )}

      {/* 4 Top KPI Cards (equal height via Card + h-full) */}
      <section
        data-testid="stats-kpi-grid"
        aria-label={s.kpiSectionAriaLabel}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch"
      >
        {/* KPI 1: Total Shared Group Spend (+ daily avg) */}
        <Card
          as="div"
          padding="sm"
          data-testid="stats-kpi-group-spend"
          className="h-full space-y-1 min-w-0"
        >
          <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
            {s.kpiGroupSpendTitle}
          </div>
          <div className="text-lg sm:text-xl font-bold tabular-nums text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
            {formatMinorUnits(stats.totalSharedGroupSpendMinor, baseCurrency, locale)}
          </div>
          <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
            {s.kpiGroupSpendDailyAvg(
              formatMinorUnits(stats.dailyAverageGroupMinor, baseCurrency, locale),
              stats.sharedActiveDaysCount,
            )}
          </div>
          {includeSolo && stats.totalSoloSpendMinor > 0 && (
            <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
              {s.kpiGroupSpendWithSoloNote(
                formatMinorUnits(stats.totalIncludedSpendMinor, baseCurrency, locale),
              )}
            </div>
          )}
        </Card>

        {/* KPI 2: My Total Cost (Shared + Solo breakdown + daily avg) */}
        <Card
          as="div"
          padding="sm"
          data-testid="stats-kpi-my-cost"
          className="h-full space-y-1 min-w-0"
        >
          <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
            {s.kpiMyCostTitle(perspectiveMemberName, isPerspectiveMe)}
          </div>
          <div className="text-lg sm:text-xl font-bold tabular-nums text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
            {formatMinorUnits(stats.myTotalCostMinor, baseCurrency, locale)}
          </div>
          <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
            {s.kpiMyCostBreakdown(
              formatMinorUnits(stats.mySharedCostMinor, baseCurrency, locale),
              formatMinorUnits(stats.mySoloCostMinor, baseCurrency, locale),
              includeSolo,
            )}
          </div>
          <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
            {s.kpiMyCostDailyAvg(
              formatMinorUnits(stats.myDailyAverageMinor, baseCurrency, locale),
            )}
          </div>
        </Card>

        {/* KPI 3: Top Payer ("Bankár výletu") */}
        <Card
          as="div"
          padding="sm"
          data-testid="stats-kpi-top-payer"
          className="h-full space-y-1 min-w-0"
        >
          <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
            {s.kpiTopPayerTitle}
          </div>
          <div className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
            {stats.topPayer ? stats.topPayer.nickname : s.kpiNoneDash}
          </div>
          <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
            {stats.topPayer
              ? s.kpiTopPayerDetail(
                  formatMinorUnits(stats.topPayer.paidOutMinor, baseCurrency, locale),
                  formatSharePercent(stats.topPayer.sharePercent, locale),
                )
              : s.kpiTopPayerEmptyHint}
          </div>
        </Card>

        {/* KPI 4: Highest Consumption (+ single largest expense) */}
        <Card
          as="div"
          padding="sm"
          data-testid="stats-kpi-highest-consumer"
          className="h-full space-y-1 min-w-0"
        >
          <div className="text-xs font-medium text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
            {s.kpiHighestConsumerTitle}
          </div>
          <div className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
            {stats.highestConsumer ? stats.highestConsumer.nickname : s.kpiNoneDash}
          </div>
          <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
            {stats.highestConsumer
              ? s.kpiHighestConsumerAmount(
                  formatMinorUnits(stats.highestConsumer.spentMinor, baseCurrency, locale),
                )
              : s.kpiHighestConsumerEmptyHint}
          </div>
          {stats.largestExpense && (
            <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere]">
              {s.kpiLargestExpenseLine(
                stats.largestExpense.description,
                formatMinorUnits(stats.largestExpense.baseAmountMinor, baseCurrency, locale),
              )}
            </div>
          )}
        </Card>
      </section>

      {/* W3 2-Column Desktop Grid (>= 1024px) for Paid vs. Spent & Daily Spending Timeline */}
      <div
        className={
          stats.dailyTimeline.length > 0
            ? 'grid grid-cols-1 lg:grid-cols-2 gap-4 items-start'
            : ''
        }
      >
        {/* Visual Section 1: Paid Out-of-Pocket vs. Personal Cost (Spent) */}
        <Card
          as="section"
          padding="sm"
          data-testid="stats-paid-vs-spent"
          aria-labelledby="stats-paid-vs-spent-heading"
          className="space-y-3.5 min-w-0"
        >
          <div className="space-y-1">
            <h3 id="stats-paid-vs-spent-heading" className="text-sm sm:text-base font-semibold">
              {s.paidVsSpentHeading}
            </h3>
            <p className="text-xs text-[var(--rm-muted)]">{s.paidVsSpentDesc}</p>

            {/* Accessible Daltonism-Friendly Color + Hatch Legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-[var(--rm-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-3.5 h-3.5 rounded-xs bg-[var(--rm-primary)]"
                />
                <span>{s.paidLabel}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-3.5 h-3.5 rounded-xs bg-[var(--rm-chart-shared)]"
                />
                <span>{s.spentLabel}</span>
              </span>
              {includeSolo && stats.totalSoloSpendMinor > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 h-3.5 rounded-xs rm-solo-hatch border border-[var(--rm-chart-solo-text)]"
                  />
                  <span>{s.soloBadge}</span>
                </span>
              )}
            </div>
          </div>

          <div className="divide-y divide-[var(--rm-border)]">
            {stats.memberBars.map((memberBar) => {
              const paidPct = computeBarPercent(memberBar.paidMinor, maxMemberBarMinor);
              const spentPct = computeBarPercent(memberBar.spentMinor, maxMemberBarMinor);
              const sharedPortionPct =
                memberBar.spentMinor > 0
                  ? (memberBar.sharedSpentMinor / memberBar.spentMinor) * 100
                  : 0;
              const soloPortionPct =
                memberBar.spentMinor > 0
                  ? (memberBar.soloSpentMinor / memberBar.spentMinor) * 100
                  : 0;

              return (
                <div
                  key={memberBar.memberId}
                  data-testid={`stats-member-bar-${memberBar.memberId}`}
                  className="py-3 first:pt-1 last:pb-0 space-y-2 min-w-0"
                >
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="min-w-0 max-w-full font-semibold text-sm text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                      {memberBar.nickname}
                    </span>
                    {memberBar.memberId === myMemberId && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs font-semibold shrink-0">
                        {s.meSuffix}
                      </span>
                    )}
                    {memberBar.isArchived && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--rm-subtle)] text-[var(--rm-muted)] border border-[var(--rm-border)] text-xs font-medium shrink-0">
                        {s.archivedSuffix}
                      </span>
                    )}
                  </div>

                  {/* Paid Out-of-Pocket Row */}
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                      <span className="text-[var(--rm-muted)]">{s.paidLabel}</span>
                      <span className="font-semibold tabular-nums text-[var(--rm-text)]">
                        {formatMinorUnits(memberBar.paidMinor, baseCurrency, locale)}
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="w-full h-3 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                    >
                      {paidPct > 0 && (
                        <div
                          className="h-full rounded-[1px] bg-[var(--rm-primary)]"
                          style={{ width: `${paidPct}%` }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Personal Cost (Spent) Row */}
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                      <span className="text-[var(--rm-muted)] min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                        {s.spentLabel}
                        {includeSolo && memberBar.soloSpentMinor > 0 && (
                          <span>
                            {' '}
                            (
                            {s.spentSharedAndSoloDetail(
                              formatMinorUnits(memberBar.sharedSpentMinor, baseCurrency, locale),
                              formatMinorUnits(memberBar.soloSpentMinor, baseCurrency, locale),
                            )}
                            )
                          </span>
                        )}
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--rm-text)] shrink-0">
                        {formatMinorUnits(memberBar.spentMinor, baseCurrency, locale)}
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="w-full h-3 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                    >
                      {spentPct > 0 && (
                        <div
                          className="h-full flex gap-0.5 rounded-[1px] overflow-hidden"
                          style={{ width: `${spentPct}%` }}
                        >
                          {sharedPortionPct > 0 && (
                            <div
                              className="h-full bg-[var(--rm-chart-shared)]"
                              style={{ width: `${sharedPortionPct}%` }}
                            />
                          )}
                          {soloPortionPct > 0 && (
                            <div
                              className="h-full rm-solo-hatch"
                              style={{ width: `${soloPortionPct}%` }}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Visual Section 2: Daily Spending Timeline */}
        {stats.dailyTimeline.length > 0 && (
          <Card
            as="section"
            padding="sm"
            data-testid="stats-daily-timeline"
            aria-labelledby="stats-daily-timeline-heading"
            className="space-y-3.5 min-w-0"
          >
            <div className="space-y-1">
              <h3 id="stats-daily-timeline-heading" className="text-sm sm:text-base font-semibold">
                {s.dailyTimelineHeading}
              </h3>
              <p className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {s.dailyTimelineDesc(perspectiveMemberName, isPerspectiveMe)}
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-[var(--rm-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 h-3.5 rounded-xs bg-[var(--rm-chart-shared)] shrink-0"
                  />
                  <span>{s.dailyGroupSpendLabel}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 h-3.5 rounded-xs bg-[var(--rm-primary)] shrink-0"
                  />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {s.dailyMyShareLabel(perspectiveMemberName, isPerspectiveMe)}
                  </span>
                </span>
              </div>
            </div>

            <div className="divide-y divide-[var(--rm-border)]">
              {stats.dailyTimeline.map((day) => {
                const groupBarPct = computeBarPercent(day.groupSpendMinor, maxDailyBarMinor);
                const myShareBarPct = computeBarPercent(day.myShareMinor, maxDailyBarMinor);

                return (
                  <div
                    key={day.date}
                    data-testid={`stats-timeline-day-${day.date}`}
                    className="py-3 first:pt-1 last:pb-0 space-y-2 min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-xs sm:text-sm tabular-nums text-[var(--rm-text)]">
                        {day.date}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--rm-subtle)] text-[var(--rm-muted)] border border-[var(--rm-border)] text-xs tabular-nums">
                        {s.dailyExpenseCountLabel(day.expenseCount)}
                      </span>
                    </div>

                    {/* Group Spend Bar */}
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                        <span className="text-[var(--rm-muted)]">{s.dailyGroupSpendLabel}</span>
                        <span className="font-semibold tabular-nums text-[var(--rm-text)]">
                          {formatMinorUnits(day.groupSpendMinor, baseCurrency, locale)}
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className="w-full h-3 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                      >
                        {groupBarPct > 0 && (
                          <div
                            className="h-full rounded-[1px] bg-[var(--rm-chart-shared)]"
                            style={{ width: `${groupBarPct}%` }}
                          />
                        )}
                      </div>
                    </div>

                    {/* My Share Bar */}
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                        <span className="text-[var(--rm-muted)] min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                          {s.dailyMyShareLabel(perspectiveMemberName, isPerspectiveMe)}
                        </span>
                        <span className="font-semibold tabular-nums text-[var(--rm-text)] shrink-0">
                          {formatMinorUnits(day.myShareMinor, baseCurrency, locale)}
                        </span>
                      </div>
                      <div
                        aria-hidden="true"
                        className="w-full h-3 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                      >
                        {myShareBarPct > 0 && (
                          <div
                            className="h-full rounded-[1px] bg-[var(--rm-primary)]"
                            style={{ width: `${myShareBarPct}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        )}
      </div>

      {/* Visual Section 3: Top Largest Expenses & Payer Share (2-col on desktop, stacked on mobile) */}
      {stats.includedExpenseCount > 0 && (
        <section
          data-testid="stats-top-expenses"
          aria-label={s.topExpensesSectionAriaLabel}
          className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start"
        >
          {/* Left Card: Top 5 Largest Expenses */}
          <Card
            as="div"
            padding="sm"
            data-testid="stats-top-expenses-list"
            className="space-y-3 min-w-0"
          >
            <div className="space-y-0.5">
              <h3 className="text-sm sm:text-base font-semibold">{s.topExpensesHeading}</h3>
              <p className="text-xs text-[var(--rm-muted)]">{s.topExpensesDesc}</p>
            </div>

            <div className="divide-y divide-[var(--rm-border)]">
              {stats.topExpenses.map((item, idx) => {
                const barWidth = Math.max(2, Math.min(100, item.shareOfTotalPercent));
                return (
                  <div
                    key={item.id}
                    data-testid={`stats-top-expense-${item.id}`}
                    className="py-2.5 first:pt-1 last:pb-0 space-y-1.5 min-w-0"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold tabular-nums text-[var(--rm-muted)] shrink-0">
                            {idx + 1}.
                          </span>
                          <span className="min-w-0 max-w-full text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                            {item.description}
                          </span>
                          {item.isSolo && (
                            <Badge variant="solo" className="shrink-0">
                              {s.soloBadge}
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-[var(--rm-muted)] tabular-nums break-words [overflow-wrap:anywhere] mt-0.5">
                          {item.expenseDate} · {s.paidByPrefix}: {item.payerNickname}
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-sm font-bold text-[var(--rm-text)]">
                          {formatMinorUnits(item.baseAmountMinor, baseCurrency, locale)}
                        </div>
                        <div className="text-xs text-[var(--rm-muted)]">
                          {formatSharePercent(item.shareOfTotalPercent, locale)}{' '}
                          {s.shareOfTotalSuffix}
                        </div>
                      </div>
                    </div>

                    <div
                      aria-hidden="true"
                      className="w-full h-2.5 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                    >
                      <div
                        className={`h-full rounded-[1px] ${
                          item.isSolo ? 'rm-solo-hatch' : 'bg-[var(--rm-chart-shared)]'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Right Card: Payer Share Breakdown */}
          <Card
            as="div"
            padding="sm"
            data-testid="stats-payer-shares-list"
            className="space-y-3 min-w-0"
          >
            <div className="space-y-0.5">
              <h3 className="text-sm sm:text-base font-semibold">{s.payerSharesHeading}</h3>
              <p className="text-xs text-[var(--rm-muted)]">{s.payerSharesDesc}</p>
            </div>

            <div className="divide-y divide-[var(--rm-border)]">
              {stats.payerShares.map((payer) => {
                const barWidth = Math.max(2, Math.min(100, payer.sharePercent));
                return (
                  <div
                    key={payer.memberId}
                    data-testid={`stats-payer-share-${payer.memberId}`}
                    className="py-2.5 first:pt-1 last:pb-0 space-y-1.5 min-w-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 min-w-0">
                      <span className="min-w-0 max-w-full text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                        {payer.nickname}
                        {payer.memberId === myMemberId && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs font-semibold">
                            {s.meSuffix}
                          </span>
                        )}
                      </span>
                      <span className="text-xs sm:text-sm tabular-nums shrink-0">
                        <span className="font-bold text-[var(--rm-text)]">
                          {formatMinorUnits(payer.paidMinor, baseCurrency, locale)}
                        </span>
                        <span className="text-[var(--rm-muted)]">
                          {' '}
                          · {formatSharePercent(payer.sharePercent, locale)}
                        </span>
                      </span>
                    </div>

                    <div
                      aria-hidden="true"
                      className="w-full h-2.5 rounded-xs bg-[var(--rm-track)] border border-[var(--rm-track-border)] p-[1px] overflow-hidden"
                    >
                      <div
                        className="h-full rounded-[1px] bg-[var(--rm-primary)]"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </section>
      )}
    </div>
  );
}
