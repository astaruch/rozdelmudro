import { useEffect, useRef, useState, type RefObject } from 'react';
import { useFeatureFlags } from '../../flags';
import { getAdminFlagsStrings } from '../../i18n/adminFlagsStrings';
import { useI18n } from '../../i18n/I18nContext';
import { useSync } from '../../sync/SyncContext';
import { AdminApprovalQueueCard } from '../account/AdminApprovalQueueCard';
import { Badge, CheckIcon, ClockIcon, CloseIcon, SegmentedControl, SnowflakeIcon } from '../ui';
import { AdminFeatureFlagsTab } from './AdminFeatureFlagsTab';
import { AdminShareLinksTab } from './AdminShareLinksTab';

export type AdminConsoleTab = 'approvals' | 'flags' | 'links';

export interface AdminConsoleViewProps {
  initialTab?: AdminConsoleTab | null;
  activeTabOverride?: { tab: AdminConsoleTab; seq: number } | null;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function AdminConsoleView({
  initialTab = null,
  activeTabOverride = null,
  headingRef,
}: AdminConsoleViewProps) {
  const { locale } = useI18n();
  const s = getAdminFlagsStrings(locale);
  const { adminPendingRequests, refreshAdminRequests, reviewTripRequest } = useSync();
  const { remoteConfig } = useFeatureFlags();

  // Default tab computed ONCE on mount so approving the last request never jerks the user off Approvals
  const [activeTab, setActiveTab] = useState<AdminConsoleTab>(
    () => initialTab ?? (adminPendingRequests.length > 0 ? 'approvals' : 'flags'),
  );
  const [flagsDirty, setFlagsDirty] = useState<boolean>(false);
  const approvalsCardRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusTabRef = useRef<AdminConsoleTab | null>(null);

  // In-place lossless tab jump (e.g. Bell CTA or SW #/account while AdminConsoleView is already mounted)
  useEffect(() => {
    if (activeTabOverride) {
      setActiveTab(activeTabOverride.tab);
    }
  }, [activeTabOverride]);

  // Focus destination tab button after React commits aria-selected="true" and unhides the panel
  useEffect(() => {
    const target = pendingFocusTabRef.current;
    if (target && target === activeTab && typeof document !== 'undefined') {
      pendingFocusTabRef.current = null;
      document.getElementById(`admin-tab-${target}`)?.focus();
    }
  }, [activeTab]);

  const hasRemoteConfig = remoteConfig !== null;
  const liveGuestOn = remoteConfig?.flags.guestMode === true;
  const liveSnowOn = remoteConfig?.flags.christmasSnow === true;

  function switchTabAndFocus(targetTab: AdminConsoleTab) {
    pendingFocusTabRef.current = targetTab;
    setActiveTab(targetTab);
  }

  return (
    <section data-testid="admin-console-view" className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rm-border)] pb-3">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words focus:outline-none"
        >
          {s.consoleHeading}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {!hasRemoteConfig ? (
            <Badge
              variant="neutral"
              icon={<ClockIcon className="h-3.5 w-3.5 shrink-0" />}
              data-testid="admin-console-live-status-badge"
            >
              {s.liveNotLoadedBadge}
            </Badge>
          ) : (
            <Badge
              variant={liveGuestOn ? 'primary' : 'neutral'}
              icon={
                liveGuestOn ? (
                  <CheckIcon className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <CloseIcon className="h-3.5 w-3.5 shrink-0" />
                )
              }
              data-testid="admin-console-live-status-badge"
            >
              {liveGuestOn ? s.liveGuestOnBadge : s.liveGuestOffBadge}
            </Badge>
          )}
          {hasRemoteConfig && liveSnowOn && (
            <Badge
              variant="neutral"
              icon={<SnowflakeIcon className="h-3.5 w-3.5 shrink-0" />}
              data-testid="admin-console-live-snow-badge"
            >
              {s.liveSnowOnBadge}
            </Badge>
          )}
        </div>
      </div>

      <SegmentedControl<AdminConsoleTab>
        role="tablist"
        columns="auto"
        size="sm"
        ariaLabel={s.consoleTabsAriaLabel}
        testId="admin-console-tablist"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          {
            value: 'approvals',
            id: 'admin-tab-approvals',
            ariaControls: 'admin-panel-approvals',
            testId: 'admin-tab-approvals',
            label: s.tabApprovals(adminPendingRequests.length),
          },
          {
            value: 'flags',
            id: 'admin-tab-flags',
            ariaControls: 'admin-panel-flags',
            testId: 'admin-tab-flags',
            label: s.tabFlags,
            badge:
              flagsDirty && activeTab !== 'flags' ? (
                <>
                  <span
                    aria-hidden="true"
                    data-testid="admin-tab-flags-dirty-cue"
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[11px] font-extrabold leading-none text-[var(--rm-warn-fg)]"
                  >
                    !
                  </span>
                  <span className="sr-only">{s.unsavedBadge}</span>
                </>
              ) : undefined,
          },
          {
            value: 'links',
            id: 'admin-tab-links',
            ariaControls: 'admin-panel-links',
            testId: 'admin-tab-links',
            label: s.tabLinks,
          },
        ]}
      />

      {/* All 3 tabpanels remain mounted (hidden) so dirty Flags drafts survive tab switches */}
      <div
        role="tabpanel"
        id="admin-panel-approvals"
        aria-labelledby="admin-tab-approvals"
        hidden={activeTab !== 'approvals'}
      >
        <AdminApprovalQueueCard
          cardRef={approvalsCardRef}
          requests={adminPendingRequests}
          onRefreshRequests={refreshAdminRequests}
          onReviewRequest={reviewTripRequest}
        />
      </div>

      <div
        role="tabpanel"
        id="admin-panel-flags"
        aria-labelledby="admin-tab-flags"
        hidden={activeTab !== 'flags'}
      >
        <AdminFeatureFlagsTab
          onDirtyChange={setFlagsDirty}
          onSwitchToLinksTab={() => switchTabAndFocus('links')}
        />
      </div>

      <div
        role="tabpanel"
        id="admin-panel-links"
        aria-labelledby="admin-tab-links"
        hidden={activeTab !== 'links'}
      >
        <AdminShareLinksTab onSwitchToFlagsTab={() => switchTabAndFocus('flags')} />
      </div>
    </section>
  );
}
