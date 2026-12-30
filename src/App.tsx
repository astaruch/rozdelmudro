import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AccountSettingsView,
  type AccountAuthOrigin,
  type AccountInitialSection,
} from './components/AccountSettingsView';
import { AdminConsoleView, type AdminConsoleTab } from './components/admin/AdminConsoleView';
import { usePlatformAdminVisibility } from './components/admin/usePlatformAdminVisibility';
import { Card, SpinnerIcon } from './components/ui';
import { BalancesView } from './components/BalancesView';
import { ConflictReviewModal } from './components/ConflictReviewModal';
import { ExpenseFormView } from './components/ExpenseFormView';
import { ExpensesView } from './components/ExpensesView';
import {
  AppHeader,
  type ActiveRoute,
  type ActiveScreenKind,
  type OpenAccountOptions,
  type TripTabRoute,
} from './components/home/AppHeader';
import { AppStatusBanners } from './components/home/AppStatusBanners';
import { HomeView } from './components/home/HomeView';
import { SyncStatusBar } from './components/home/SyncStatusBar';
import { TripHydrationCard } from './components/home/TripHydrationCard';
import {
  BootingView,
  DegradedHomeView,
  GuestHomeView,
  SignedEmptyView,
  WelcomeLandingView,
} from './components/home/WelcomeLandingView';
import { InviteJoinView } from './components/InviteJoinView';
import { NotificationInboxModal } from './components/NotificationInboxModal';
import { PwaInstallBanner, usePwaInstallState } from './components/PwaInstallBanner';
import { SnowfallOverlay } from './components/shared/SnowfallOverlay';
import { StatsView } from './components/StatsView';
import { TripGroupView } from './components/TripGroupView';
import { DEMO_TRIP_ID } from './domain/demoTrip';
import { computeTripBalances, isForbiddenObjectKey } from './domain/math';
import type { Expense, SupportedCurrency } from './domain/types';
import {
  FeatureFlagsProvider,
  useFeatureFlags,
  useHasFeatureFlagsProvider,
} from './flags';
import {
  resetSnowPreferenceMemory,
  resolveSnowPresentation,
  useForcedColors,
  usePrefersReducedMotion,
  useSnowPreference,
} from './theme/snowPreference';
import { isFinanceSplitBrand, resolveBrandName } from './i18n/brandName';
import { getAdminFlagsStrings } from './i18n/adminFlagsStrings';
import { formatLocalizedError } from './i18n/errorMessages';
import { useI18n } from './i18n/I18nContext';
import { getPwaPushStrings } from './i18n/pwaPushStrings';
import { getUxLayerStrings } from './i18n/uxLayerStrings';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from './hooks/useDelayedFlag';
import { appUpdateManager, useAppUpdateState } from './pwa/appUpdateManager';
import { isTrustedServiceWorkerMessageEvent } from './pwa/swMessageGuard';
import { getTodayLocalIsoDate } from './components/expense/expenseFormHelpers';
import {
  clearConsumedAccountHashGuard,
  consumeAccountHashRoute,
  consumeAccountHashStripEcho,
  setBrowserTripHash,
} from './sync/hashRouter';
import {
  filterValidLedgerExpenses,
  hasPayableOwnerPaymentProfile,
  SyncProvider,
  useOptionalSync,
  useSync,
  type BootPhase,
  type CompleteAnonymousTransferOptions,
} from './sync/SyncContext';

export { filterValidLedgerExpenses };

type PreAuthEntryScreen = 'landing' | 'guest-home' | 'signed-empty';

export function resolveActiveScreenKind(input: {
  route: ActiveRoute;
  hasPendingInvite: boolean;
  isTripHydrating: boolean;
  hasActiveTrip: boolean;
  isNoSession: boolean;
  bootPhase: BootPhase;
  authTransition: boolean;
  preAuthEntryScreen: PreAuthEntryScreen | null;
  hasAnyTripOrRequestOrAdmin: boolean;
  supportsAccountLinking: boolean;
  isAnonymous: boolean;
  guestHomeEntered: boolean;
  guestModeEnabled?: boolean;
}): ActiveScreenKind {
  const allowGuestHome = input.guestModeEnabled === true;
  // Row 1: Account / Profile screen
  if (input.route === 'account') return 'account';
  // Row 2: Pending Invite flow
  if (input.hasPendingInvite) return 'invite';
  // Row 3: Active trip, hydrating trip, or read-only Demo trip
  if (input.isTripHydrating || input.hasActiveTrip) return 'trip';
  // Row 4: Wiped or auth-revoked no-session state (zero auto-anonymous creation)
  if (input.isNoSession) return input.guestHomeEntered && allowGuestHome ? 'guest-home' : 'landing';
  // Row 5: Cold boot (only when !authTransition; starts 'ready' when !supportsAccountLinking)
  if (input.bootPhase === 'booting' && !input.authTransition) return 'booting';
  // Row 6: Active authTransition on W1 / W1b / W2 -> keep same pre-transition instance mounted
  if (input.authTransition && input.preAuthEntryScreen !== null) {
    return input.preAuthEntryScreen;
  }
  // Row 7: Any trip (including archived), any myTripRequests, or confirmed Platform Admin
  if (input.hasAnyTripOrRequestOrAdmin) return 'home';
  // Row 8: Degraded boot (trips/account boot failed — NOT pending/failed adminCheckStatus)
  if (input.bootPhase === 'degraded') return 'degraded';
  // Row 9: Plain local mode (!supportsAccountLinking)
  if (!input.supportsAccountLinking) return 'home';
  // Row 10: Signed-in 0-trip non-admin (or while adminCheckStatus is 'pending' / 'failed')
  if (!input.isAnonymous) return 'signed-empty';
  // Row 11: Default 0-trip anonymous guest
  return input.guestHomeEntered && allowGuestHome ? 'guest-home' : 'landing';
}

const SW_DEEP_LINK_REGEX = /^#\/t\/([A-Za-z0-9_-]{1,128})(?:\/e\/([A-Za-z0-9_-]{1,128}))?$/;

export type ParsedServiceWorkerDeepLink =
  | {
      kind: 'account';
      deepLink: '#/account';
    }
  | {
      kind: 'trip';
      tripId: string;
      expenseId: string | null;
      deepLink: string;
    };

export function parseServiceWorkerDeepLinkMessage(
  data: unknown,
): ParsedServiceWorkerDeepLink | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const msg = data as { type?: unknown; deepLink?: unknown };
  if (msg.type !== 'RM_NAVIGATE_DEEP_LINK' || typeof msg.deepLink !== 'string') {
    return null;
  }
  if (msg.deepLink === '#/account') {
    return {
      kind: 'account',
      deepLink: '#/account',
    };
  }
  const match = SW_DEEP_LINK_REGEX.exec(msg.deepLink);
  if (!match) {
    return null;
  }
  const tripId = match[1];
  const expenseId = match[2];
  if (!tripId || isForbiddenObjectKey(tripId)) {
    return null;
  }
  if (expenseId !== undefined && isForbiddenObjectKey(expenseId)) {
    return null;
  }
  return {
    kind: 'trip',
    tripId,
    expenseId: expenseId ?? null,
    deepLink: msg.deepLink,
  };
}

function AppShellContent() {
  const { locale, setLocale, t } = useI18n();
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const {
    supportsAccountLinking,
    bootPhase,
    accountStatus,
    adminCheckStatus,
    isOnline,
    isSyncing,
    isAsyncBusy,
    lastSyncLabel,
    manualSyncFeedback,
    passiveUpdateAnnouncementActive,
    manualSyncNow,
    account,
    sessionMode,
    trips,
    activeTripId,
    activeWorkspace,
    tripHydration,
    isTripsDegradedOrCached,
    workspaceError,
    retryTripHydration,
    retryBoot,
    isReadOnlyDemo,
    activeExpenses,
    focusedExpenseId,
    pendingInvite,
    queuedCount,
    totalQueuedCount,
    conflicts,
    totalConflicts,
    conflictModalOpen,
    setConflictModalOpen,
    selectTrip,
    submitTripCreation,
    myTripRequests,
    adminPendingRequests,
    refreshAdminRequests,
    cancelTripRequest,
    sendEmailVerificationLink,
    refreshAccountVerification,
    updateGlobalDisplayName,
    openInviteFromLink,
    cancelInvite,
    pushEnabled,
    inboxItems,
    unreadInboxCount,
    markInboxItemRead,
    markAllInboxRead,
    clearInboxHistory,
    pendingAnonymousTransfer,
    completeAnonymousTransfer,
    linkEmailAccount,
    signInEmailAccount,
    sendPasswordReset,
    syncNow,
    syncUserLocale,
    resolveConflict,
    isWiping,
    isNoSession,
    authRevokedNoSession,
    wipeEventCount,
    fullResetEventCount,
    siblingWipeEventCount,
    lastTeardown,
    clearLastTeardown,
    wipeDeviceAndSignOut,
    guestHomeEntered,
    enterGuestHome,
    leaveGuestHome,
    deniedDeepLink,
    dismissDeniedDeepLink,
    authTransition,
    canReloadSafelyNow,
  } = useSync();

  const appUpdateState = useAppUpdateState();

  useEffect(() => {
    return appUpdateManager.start();
  }, []);

  const [retiredDevSeedId, setRetiredDevSeedId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return (
        window.localStorage?.getItem('rm_retired_dev_seed_id_v1') ??
        window.localStorage?.getItem('rm_dev_demo_trip_id_v2') ??
        null
      );
    } catch {
      return null;
    }
  });
  const legacyCleanupDoneRef = useRef<boolean>(false);

  const [route, setRoute] = useState<ActiveRoute>('home');
  const [returnToTripRoute, setReturnToTripRoute] = useState<TripTabRoute>('group');
  const [focusGroupSection, setFocusGroupSection] = useState<'payments' | null>(null);
  const [groupOpenedFromBalances, setGroupOpenedFromBalances] = useState<boolean>(false);
  const [dismissedMissingPayKeys, setDismissedMissingPayKeys] = useState<Record<string, boolean>>(
    () => {
      if (typeof window === 'undefined') return {};
      try {
        const raw = window.localStorage?.getItem('rm_dismissed_missing_pay_banners_v1');
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, boolean>;
        }
      } catch {
        // Ignore storage errors
      }
      return {};
    },
  );
  const [guestWelcomeDismissed, setGuestWelcomeDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage?.getItem('rm_guest_welcome_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [duplicatingExpense, setDuplicatingExpense] = useState<Expense | null>(null);
  const [accountSubView, setAccountSubView] = useState<'profile' | 'admin'>('profile');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminConsoleTab | null>(null);
  const [adminTabOverride, setAdminTabOverride] = useState<{
    tab: AdminConsoleTab;
    seq: number;
  } | null>(null);
  const [pendingAdminDeepLink, setPendingAdminDeepLink] = useState<{
    navSeq: number;
    tab: AdminConsoleTab;
  } | null>(null);
  const adminNavSeqRef = useRef<number>(0);
  const mountedAdminNavSeqRef = useRef<number | null>(null);
  const accountContainerRef = useRef<HTMLDivElement | null>(null);
  const accountHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const [pendingUnsavedNav, setPendingUnsavedNav] = useState<{
    destinationLabel: string;
    source: 'sw-deeplink' | 'navigation';
    onProceed: () => void;
  } | null>(null);
  const hasUnsavedUpdateDraftRef = useRef<() => boolean>(() => false);
  const tripsForSwRef = useRef(trips);
  tripsForSwRef.current = trips;
  const uxsForSwRef = useRef(uxs);
  uxsForSwRef.current = uxs;
  const routeRef = useRef<ActiveRoute>(route);
  routeRef.current = route;
  const accountSubViewRef = useRef<'profile' | 'admin'>(accountSubView);
  accountSubViewRef.current = accountSubView;
  const { showPlatformAdminNav } = usePlatformAdminVisibility();
  const showPlatformAdminNavRef = useRef<boolean>(showPlatformAdminNav);
  showPlatformAdminNavRef.current = showPlatformAdminNav;
  const adminCheckStatusRef = useRef(adminCheckStatus);
  adminCheckStatusRef.current = adminCheckStatus;
  const afs = getAdminFlagsStrings(locale);
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [newTripName, setNewTripName] = useState<string>('');
  const [newTripCurrency, setNewTripCurrency] = useState<SupportedCurrency>('EUR');
  const [newTripCreator, setNewTripCreator] = useState<string>('');
  const [creatorTouched, setCreatorTouched] = useState<boolean>(false);
  const [newTripMembers, setNewTripMembers] = useState<string>('');
  const [createTripError, setCreateTripError] = useState<string | null>(null);
  const [isCreatingTrip, setIsCreatingTrip] = useState<boolean>(false);
  const createTripInFlightRef = useRef(false);
  const [submittedRequestBanner, setSubmittedRequestBanner] = useState<string | null>(null);
  const [stageVerifyAction, setStageVerifyAction] = useState<'check' | 'resend' | null>(null);
  const stageVerifyInFlightRef = useRef(false);
  const stageVerifyBusy = stageVerifyAction !== null;
  const [stageVerifyNotice, setStageVerifyNotice] = useState<string | null>(null);
  const [stageVerifyError, setStageVerifyError] = useState<string | null>(null);
  const [cancelReqBusyId, setCancelReqBusyId] = useState<string | null>(null);
  const cancelReqInFlightRef = useRef(false);
  const [openAccountForEmailLink, setOpenAccountForEmailLink] = useState<boolean>(false);
  const [openedAccountFromTripGate, setOpenedAccountFromTripGate] = useState<boolean>(false);
  const [accountAuthOrigin, setAccountAuthOrigin] = useState<AccountAuthOrigin>('profile-pill');
  const [accountInitialAuthTab, setAccountInitialAuthTab] = useState<'signin' | 'create' | null>(
    null,
  );
  const [accountInitialSection, setAccountInitialSection] =
    useState<AccountInitialSection>(null);
  const [inboxModalOpen, setInboxModalOpen] = useState<boolean>(false);
  const [autoReturnBanner, setAutoReturnBanner] = useState<string | null>(null);
  const lastAutoRoutedFocusedExpenseRef = useRef<string | null>(null);
  const tripTabClickedAfterInviteRef = useRef<boolean>(false);
  const [pendingInviteAutoReturnTripId, setPendingInviteAutoReturnTripId] = useState<
    string | null
  >(null);
  const [globalMergeAction, setGlobalMergeAction] = useState<'merge' | 'discard' | null>(null);
  const globalMergeInFlightRef = useRef(false);
  const [globalMergeError, setGlobalMergeError] = useState<string | null>(null);
  const homeHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const entryHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const shouldFocusEntryHeadingRef = useRef<boolean>(false);
  const lastPreAuthEntryScreenRef = useRef<PreAuthEntryScreen | null>(null);
  const [pasteInviteOpen, setPasteInviteOpen] = useState<boolean>(false);
  const [pasteInviteValue, setPasteInviteValue] = useState<string>('');
  const [pasteInviteError, setPasteInviteError] = useState<string | null>(null);
  const [isOpeningPastedInvite, setIsOpeningPastedInvite] = useState<boolean>(false);
  const pasteInviteInFlightRef = useRef(false);
  const pasteInviteInputRef = useRef<HTMLInputElement | null>(null);
  const pasteInviteToggleRef = useRef<HTMLButtonElement | null>(null);
  const prevAccountUidRef = useRef<string>(account.uid);
  const prevWipeEventCountRef = useRef<number>(wipeEventCount);
  const lastAutoOpenedDeniedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (pasteInviteOpen) {
      pasteInviteInputRef.current?.focus();
    }
  }, [pasteInviteOpen]);

  // Auto-open Paste Invite once when a cold denied trip/expense link arrives so Cancel collapses cleanly
  useEffect(() => {
    if (!deniedDeepLink) {
      lastAutoOpenedDeniedKeyRef.current = null;
      return;
    }
    const deniedKey = `${deniedDeepLink.tripId}:${deniedDeepLink.expenseId ?? ''}`;
    if (lastAutoOpenedDeniedKeyRef.current !== deniedKey) {
      lastAutoOpenedDeniedKeyRef.current = deniedKey;
      setCreateOpen(false);
      setPasteInviteError(null);
      setPasteInviteOpen(true);
    }
  }, [deniedDeepLink]);

  useEffect(() => {
    const uidCleared = prevAccountUidRef.current !== '' && account.uid === '';
    const wipeOccurred = prevWipeEventCountRef.current !== wipeEventCount;
    prevAccountUidRef.current = account.uid;
    prevWipeEventCountRef.current = wipeEventCount;
    if (uidCleared || wipeOccurred) {
      setPasteInviteOpen(false);
      setPasteInviteValue('');
      setPasteInviteError(null);
      setInboxModalOpen(false);
      setAutoReturnBanner(null);
      setStageVerifyNotice(null);
      setStageVerifyError(null);
    }
  }, [account.uid, wipeEventCount]);

  const handleAutoOpenEmailHandled = useCallback(() => {
    setOpenAccountForEmailLink(false);
    setAccountInitialAuthTab(null);
  }, []);

  const handleInitialAccountSectionHandled = useCallback(() => {
    setAccountInitialSection(null);
  }, []);

  const handleFocusGroupHandled = useCallback(() => {
    setFocusGroupSection(null);
  }, []);

  useEffect(() => {
    if (route !== 'group' && route !== 'account' && groupOpenedFromBalances) {
      setGroupOpenedFromBalances(false);
    }
  }, [groupOpenedFromBalances, route]);

  const owedToMeTotalMinor = useMemo(() => {
    if (!activeWorkspace || !activeWorkspace.myMemberId || activeWorkspace.trip.isSettled) {
      return 0;
    }
    const validExpenses = filterValidLedgerExpenses(activeExpenses);
    const pool = activeWorkspace.allMembers ?? activeWorkspace.members;
    const report = computeTripBalances(
      validExpenses,
      pool.map((m) => m.id),
    );
    return report.transfers
      .filter((tr) => tr.toMemberId === activeWorkspace.myMemberId)
      .reduce((acc, tr) => acc + tr.amountMinor, 0);
  }, [activeExpenses, activeWorkspace]);

  const myTripPaymentProfile =
    activeWorkspace &&
    activeWorkspace.myMemberId &&
    !isForbiddenObjectKey(activeWorkspace.myMemberId) &&
    Object.prototype.hasOwnProperty.call(
      activeWorkspace.paymentProfiles,
      activeWorkspace.myMemberId,
    )
      ? activeWorkspace.paymentProfiles[activeWorkspace.myMemberId]
      : undefined;

  const missingPayDismissKey =
    activeWorkspace && activeWorkspace.myMemberId
      ? `${activeWorkspace.trip.id}:${activeWorkspace.myMemberId}`
      : '';

  const showTopMissingPaymentBanner = Boolean(
    activeWorkspace &&
      !isReadOnlyDemo &&
      !activeWorkspace.trip.isSettled &&
      !pendingInvite &&
      (route === 'expenses' || route === 'stats') &&
      owedToMeTotalMinor > 0 &&
      !hasPayableOwnerPaymentProfile(myTripPaymentProfile) &&
      missingPayDismissKey &&
      !dismissedMissingPayKeys[missingPayDismissKey],
  );

  function handleDismissMissingPaymentBanner() {
    if (!missingPayDismissKey) return;
    setDismissedMissingPayKeys((prev) => {
      const next = { ...prev, [missingPayDismissKey]: true };
      try {
        window.localStorage?.setItem(
          'rm_dismissed_missing_pay_banners_v1',
          JSON.stringify(next),
        );
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  function handleDismissGuestWelcome() {
    setGuestWelcomeDismissed(true);
    try {
      window.localStorage?.setItem('rm_guest_welcome_dismissed_v1', '1');
    } catch {
      // Ignore storage errors
    }
  }

  const guestWelcomeName =
    activeWorkspace?.members.find((m) => m.id === activeWorkspace.myMemberId)?.nickname ||
    account.displayName ||
    uxs.profilePillDefaultLabel;

  const showGuestWelcomeStrip = Boolean(
    activeWorkspace &&
      !isReadOnlyDemo &&
      !pendingInvite &&
      sessionMode === 'guest' &&
      (route === 'expenses' || route === 'balances' || route === 'stats') &&
      !pendingAnonymousTransfer &&
      !showTopMissingPaymentBanner &&
      !autoReturnBanner &&
      conflicts.length === 0 &&
      !guestWelcomeDismissed,
  );

  const isFinanceSplitAlias = isFinanceSplitBrand();
  const brandTitle = resolveBrandName(t.appName);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isFinanceSplitAlias) {
      document.title = 'FinanceSplit';
      try {
        const hasStored = Boolean(window.localStorage?.getItem('rm_locale'));
        const hasQueryLang = Boolean(new URLSearchParams(window.location.search).get('lang'));
        if (!hasStored && !hasQueryLang && locale !== 'en') {
          setLocale('en');
        }
      } catch {
        // Ignore storage errors
      }
    }
  }, [isFinanceSplitAlias, locale, setLocale]);

  useEffect(() => {
    if (!account.uid) return;
    void syncUserLocale(locale).catch(() => undefined);
  }, [account.uid, locale, syncUserLocale]);

  // One-time cleanup of retired mutable dev-preview seed (and its auto-seeded display name)
  useEffect(() => {
    if (typeof window === 'undefined' || legacyCleanupDoneRef.current) return;
    let legacySeedId: string | null = null;
    try {
      legacySeedId = window.localStorage?.getItem('rm_dev_demo_trip_id_v2') ?? null;
    } catch {
      legacySeedId = null;
    }
    if (!legacySeedId) {
      legacyCleanupDoneRef.current = true;
      return;
    }

    legacyCleanupDoneRef.current = true;
    setRetiredDevSeedId(legacySeedId);
    try {
      window.localStorage?.setItem('rm_retired_dev_seed_id_v1', legacySeedId);
      window.localStorage?.removeItem('rm_dev_demo_trip_id_v2');
      window.localStorage?.removeItem('rm_dev_demo_auto_opened_v2');
      window.localStorage?.removeItem('rm_dev_demo_cleared_self_iban_v1');
    } catch {
      // Ignore storage errors
    }

    const nonSeedTrips = trips.filter((tr) => tr.trip.id !== legacySeedId);
    if (nonSeedTrips.length === 0) {
      setNewTripCreator('');
      setCreatorTouched(false);
      if (account.uid) {
        void updateGlobalDisplayName('').catch(() => undefined);
      }
    }
    if (activeTripId === legacySeedId) {
      void selectTrip(null);
      setRoute('home');
    }
  }, [account.uid, activeTripId, selectTrip, trips, updateGlobalDisplayName]);

  useEffect(() => {
    if (isReadOnlyDemo && route === 'add') {
      setEditingExpense(null);
      setDuplicatingExpense(null);
      setRoute('expenses');
    }
  }, [isReadOnlyDemo, route]);

  const hasUnsavedViewDraft = useCallback((containerEl: HTMLElement | null): boolean => {
    if (!containerEl) return false;
    return containerEl.querySelector('[data-rm-unsaved-draft="true"]') !== null;
  }, []);

  const focusAccountHeadingSoon = useCallback(() => {
    queueMicrotask(() => {
      accountHeadingRef.current?.focus();
    });
  }, []);

  const openAdminConsoleImmediate = useCallback(
    (tab?: AdminConsoleTab | null) => {
      setPendingUnsavedNav(null);
      setAutoReturnBanner(null);
      setOpenedAccountFromTripGate(false);
      setAccountInitialSection(null);
      if (account.isPlatformAdmin === true) {
        void refreshAdminRequests();
      }
      if (routeRef.current === 'account' && accountSubViewRef.current === 'admin') {
        if (tab) {
          adminNavSeqRef.current += 1;
          setAdminTabOverride({ tab, seq: adminNavSeqRef.current });
        }
        return;
      }
      const hasCurrentTrip = Boolean(activeWorkspace && activeWorkspace.trip.id === activeTripId);
      if (
        hasCurrentTrip &&
        (routeRef.current === 'expenses' ||
          routeRef.current === 'balances' ||
          routeRef.current === 'stats' ||
          routeRef.current === 'add' ||
          routeRef.current === 'group')
      ) {
        setReturnToTripRoute(routeRef.current);
      } else if (hasCurrentTrip && routeRef.current !== 'account') {
        setReturnToTripRoute('group');
      }
      adminNavSeqRef.current += 1;
      mountedAdminNavSeqRef.current = adminNavSeqRef.current;
      setPendingAdminDeepLink(null);
      setAdminInitialTab(tab ?? null);
      setAccountSubView('admin');
      setRoute('account');
      focusAccountHeadingSoon();
    },
    [
      account.isPlatformAdmin,
      activeTripId,
      activeWorkspace,
      focusAccountHeadingSoon,
      refreshAdminRequests,
    ],
  );

  const executeSwDeepLinkNavigation = useCallback(
    (parsed: ParsedServiceWorkerDeepLink) => {
      setInboxModalOpen(false);
      if (
        typeof window !== 'undefined' &&
        typeof window.history?.replaceState === 'function' &&
        (window.history.state as { rmInboxModal?: unknown } | null)?.rmInboxModal === true
      ) {
        const currentState = window.history.state as Record<string, unknown>;
        const rest: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(currentState)) {
          if (k !== 'rmInboxModal') {
            rest[k] = v;
          }
        }
        try {
          window.history.replaceState(Object.keys(rest).length > 0 ? rest : null, '');
        } catch {
          // Ignore replaceState errors in restricted contexts
        }
      }
      if (parsed.kind === 'account') {
        if (
          routeRef.current === 'account' &&
          accountSubViewRef.current === 'admin' &&
          showPlatformAdminNavRef.current
        ) {
          // Lossless in-place jump to Tab 1 (Approvals) while AdminConsoleView is already mounted
          adminNavSeqRef.current += 1;
          setAdminTabOverride({ tab: 'approvals', seq: adminNavSeqRef.current });
          void refreshAdminRequests();
          return;
        }
        setEditingExpense(null);
        setDuplicatingExpense(null);
        setOpenedAccountFromTripGate(false);
        if (showPlatformAdminNavRef.current) {
          adminNavSeqRef.current += 1;
          mountedAdminNavSeqRef.current = adminNavSeqRef.current;
          setPendingAdminDeepLink(null);
          setAdminInitialTab('approvals');
          setAccountSubView('admin');
        } else if (adminCheckStatusRef.current === 'pending') {
          adminNavSeqRef.current += 1;
          mountedAdminNavSeqRef.current = null;
          setPendingAdminDeepLink({ navSeq: adminNavSeqRef.current, tab: 'approvals' });
          setAccountSubView('profile');
        } else {
          setPendingAdminDeepLink(null);
          setAccountSubView('profile');
        }
        setRoute('account');
        void refreshAdminRequests();
        focusAccountHeadingSoon();
        if (
          typeof window !== 'undefined' &&
          (window.location.hash === '#/account' || window.location.hash.startsWith('#/account?'))
        ) {
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}`,
          );
        }
        return;
      }
      setEditingExpense(null);
      setDuplicatingExpense(null);
      setPendingAdminDeepLink(null);
      setRoute('expenses');
      void selectTrip(parsed.tripId, parsed.expenseId);
    },
    [focusAccountHeadingSoon, refreshAdminRequests, selectTrip],
  );

  useEffect(() => {
    if (wipeEventCount > 0) {
      setPendingUnsavedNav(null);
      setPendingAdminDeepLink(null);
      setAccountSubView('profile');
      mountedAdminNavSeqRef.current = null;
      setDismissedMissingPayKeys({});
      setGuestWelcomeDismissed(false);
      setEditingExpense(null);
      setDuplicatingExpense(null);
      setCreateOpen(false);
      setNewTripName('');
      setNewTripCurrency('EUR');
      setNewTripCreator('');
      setCreatorTouched(false);
      setNewTripMembers('');
      setCreateTripError(null);
      setSubmittedRequestBanner(null);
      setGlobalMergeError(null);
    }
  }, [wipeEventCount]);

  useEffect(() => {
    if (fullResetEventCount > 0) {
      resetSnowPreferenceMemory();
      setSnowAnnouncement('');
    }
  }, [fullResetEventCount]);

  // Resolve pending cold `#/account` admin deep-link once adminCheckStatus settles (latched per navSeq)
  useEffect(() => {
    if (!pendingAdminDeepLink) return;
    if (route !== 'account') {
      setPendingAdminDeepLink(null);
      return;
    }
    if (showPlatformAdminNav) {
      mountedAdminNavSeqRef.current = pendingAdminDeepLink.navSeq;
      setAdminInitialTab(pendingAdminDeepLink.tab);
      setAccountSubView('admin');
      setPendingAdminDeepLink(null);
      focusAccountHeadingSoon();
      return;
    }
    if (adminCheckStatus !== 'pending') {
      setAccountSubView('profile');
      setPendingAdminDeepLink(null);
      focusAccountHeadingSoon();
    }
  }, [adminCheckStatus, focusAccountHeadingSoon, pendingAdminDeepLink, route, showPlatformAdminNav]);

  // Keep Account header & body synchronized if Platform Admin eligibility turns false while Admin Console is open
  useEffect(() => {
    if (accountSubView === 'admin' && !showPlatformAdminNav && pendingAdminDeepLink === null) {
      setAccountSubView('profile');
    }
  }, [accountSubView, pendingAdminDeepLink, showPlatformAdminNav]);

  // Listen for Service Worker notificationclick deep-link messages (`RM_NAVIGATE_DEEP_LINK`)
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !navigator.serviceWorker ||
      typeof navigator.serviceWorker.addEventListener !== 'function'
    ) {
      return;
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (!isTrustedServiceWorkerMessageEvent(event)) {
        return;
      }
      const parsed = parseServiceWorkerDeepLinkMessage(event.data);
      if (!parsed) return;
      // Lossless in-place jump to Tab 1 (Approvals) when AdminConsoleView is already mounted
      if (
        parsed.kind === 'account' &&
        routeRef.current === 'account' &&
        accountSubViewRef.current === 'admin' &&
        showPlatformAdminNavRef.current
      ) {
        setPendingUnsavedNav(null);
        executeSwDeepLinkNavigation(parsed);
        return;
      }
      if (hasUnsavedUpdateDraftRef.current()) {
        const destinationLabel =
          parsed.kind === 'account'
            ? showPlatformAdminNavRef.current
              ? uxsForSwRef.current.swDeepLinkAdminLabel
              : uxsForSwRef.current.swDeepLinkAccountLabel
            : tripsForSwRef.current.find((entry) => entry.trip.id === parsed.tripId)?.trip.name ||
              uxsForSwRef.current.swDeepLinkDefaultTripLabel;
        setPendingUnsavedNav({
          destinationLabel,
          source: 'sw-deeplink',
          onProceed: () => executeSwDeepLinkNavigation(parsed),
        });
        return;
      }
      setPendingUnsavedNav(null);
      executeSwDeepLinkNavigation(parsed);
    };

    const sw = navigator.serviceWorker;
    sw.addEventListener('message', handleSwMessage);
    return () => {
      sw.removeEventListener?.('message', handleSwMessage);
    };
  }, [executeSwDeepLinkNavigation]);

  // Support cold-opening `#/account` directly from a push notification deep link
  // and keep Home view in sync when browser Back/Forward navigates back to `#/` or empty hash
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isExactAccountHashUrl = (rawUrl: string | undefined): boolean => {
      if (!rawUrl) return false;
      try {
        const parsedHash = new URL(rawUrl, window.location.href).hash;
        return parsedHash === '#/account' || parsedHash.startsWith('#/account?');
      } catch {
        return false;
      }
    };
    const checkAccountHash = () => {
      if (consumeAccountHashRoute(window)) {
        setEditingExpense(null);
        setDuplicatingExpense(null);
        setOpenedAccountFromTripGate(false);
        if (showPlatformAdminNavRef.current) {
          adminNavSeqRef.current += 1;
          mountedAdminNavSeqRef.current = adminNavSeqRef.current;
          setPendingAdminDeepLink(null);
          setAdminInitialTab('approvals');
          setAccountSubView('admin');
        } else if (adminCheckStatusRef.current === 'pending') {
          adminNavSeqRef.current += 1;
          mountedAdminNavSeqRef.current = null;
          setPendingAdminDeepLink({ navSeq: adminNavSeqRef.current, tab: 'approvals' });
          setAccountSubView('profile');
        } else {
          setPendingAdminDeepLink(null);
          setAccountSubView('profile');
        }
        setRoute('account');
        void refreshAdminRequests();
        return true;
      }
      return false;
    };
    const handleHashChange = (event: HashChangeEvent) => {
      if (checkAccountHash()) return;
      if (isExactAccountHashUrl(event.newURL)) {
        return;
      }
      const hash = window.location.hash;
      if (hash === '' && consumeAccountHashStripEcho()) {
        return;
      }
      clearConsumedAccountHashGuard();
      if (hash === '' || hash === '#/') {
        setEditingExpense(null);
        setDuplicatingExpense(null);
        setOpenedAccountFromTripGate(false);
        setRoute('home');
      } else if (hash.startsWith('#/t/')) {
        setEditingExpense(null);
        setDuplicatingExpense(null);
        setOpenedAccountFromTripGate(false);
        setRoute((prev) => (prev === 'account' ? 'home' : prev));
      }
    };
    checkAccountHash();
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, [refreshAdminRequests]);

  // Reset post-invite tab-click tracker whenever an invite flow is active so joining an invite
  // opened from another trip's tab (e.g. Trip/Balances) still lands on Expenses unless the user
  // explicitly clicks another trip tab after hydration clears pendingInvite.
  const pendingInviteTripId = pendingInvite?.tripId ?? null;
  useEffect(() => {
    if (pendingInviteTripId) {
      tripTabClickedAfterInviteRef.current = false;
    }
  }, [pendingInviteTripId]);

  // Enter trip workspace automatically when loaded via URL deep link (`#/t/<tripId>`)
  useEffect(() => {
    if (activeTripId && route === 'home' && !pendingInvite) {
      setRoute('expenses');
    }
  }, [activeTripId, pendingInvite, route]);

  // Keep route synced to Home if activeTripId clears (e.g., failed trip deep-link load)
  useEffect(() => {
    if (!activeTripId && !pendingInvite && route !== 'home' && route !== 'account') {
      setRoute('home');
    }
  }, [activeTripId, pendingInvite, route]);

  // Switch straight to Expenses view once whenever a new expense permalink (`#/t/<tripId>/e/<expenseId>`) arrives,
  // without clobbering an explicit tab switch if the user tapped another trip tab before passive effects flushed.
  useEffect(() => {
    if (!focusedExpenseId) {
      lastAutoRoutedFocusedExpenseRef.current = null;
      return;
    }
    if (!pendingInvite && lastAutoRoutedFocusedExpenseRef.current !== focusedExpenseId) {
      lastAutoRoutedFocusedExpenseRef.current = focusedExpenseId;
      setEditingExpense(null);
      setRoute('expenses');
    }
  }, [focusedExpenseId, pendingInvite]);

  const prevAccountDisplayNameRef = useRef<string>(account.displayName || '');

  useEffect(() => {
    const prevDisplayName = prevAccountDisplayNameRef.current;
    prevAccountDisplayNameRef.current = account.displayName || '';

    if (!account.displayName) return;

    const displayNameChanged = account.displayName !== prevDisplayName;
    if (!creatorTouched || (displayNameChanged && newTripCreator.trim() === '')) {
      setNewTripCreator(account.displayName);
      setCreatorTouched(false);
      if (createTripError === t.homeCreatorNameRequiredError) {
        setCreateTripError(null);
      }
    }
  }, [
    account.displayName,
    createTripError,
    creatorTouched,
    newTripCreator,
    t.homeCreatorNameRequiredError,
  ]);

  const visibleTrips = useMemo(
    () => (retiredDevSeedId ? trips.filter((tr) => tr.trip.id !== retiredDevSeedId) : trips),
    [retiredDevSeedId, trips],
  );
  const activeTrips = visibleTrips.filter((tr) => !tr.trip.isSettled);
  const settledTrips = visibleTrips.filter((tr) => tr.trip.isSettled);

  const isTripHydrating =
    !pendingInvite &&
    route !== 'account' &&
    activeTripId !== null &&
    tripHydration !== 'ready';
  const activeTrip =
    activeWorkspace && activeWorkspace.trip.id === activeTripId ? activeWorkspace.trip : null;
  const hasAnyTripOrRequestOrAdmin =
    visibleTrips.length > 0 || myTripRequests.length > 0 || account.isPlatformAdmin === true;

  const {
    flags: featureFlags,
    allowUrlOverrides,
    remoteConfig: remoteFeatureFlagsConfig,
    isColdFlagsPending,
  } = useFeatureFlags();
  const isGuestHomeLatched = lastPreAuthEntryScreenRef.current === 'guest-home';

  const activeScreenKind: ActiveScreenKind = resolveActiveScreenKind({
    route,
    hasPendingInvite: Boolean(pendingInvite),
    isTripHydrating,
    hasActiveTrip: Boolean(activeTrip),
    isNoSession,
    bootPhase,
    authTransition,
    preAuthEntryScreen: lastPreAuthEntryScreenRef.current,
    hasAnyTripOrRequestOrAdmin,
    supportsAccountLinking,
    isAnonymous: account.isAnonymous,
    guestHomeEntered,
    guestModeEnabled: featureFlags.guestMode || isGuestHomeLatched,
  });

  useLayoutEffect(() => {
    if (authTransition) return;
    if (
      activeScreenKind === 'landing' ||
      activeScreenKind === 'guest-home' ||
      activeScreenKind === 'signed-empty'
    ) {
      lastPreAuthEntryScreenRef.current = activeScreenKind;
    } else {
      lastPreAuthEntryScreenRef.current = null;
    }
  }, [activeScreenKind, authTransition]);

  const activeScreenKindRef = useRef<ActiveScreenKind>(activeScreenKind);
  activeScreenKindRef.current = activeScreenKind;

  useLayoutEffect(() => {
    if (siblingWipeEventCount > 0) {
      shouldFocusEntryHeadingRef.current = true;
      setOpenedAccountFromTripGate(false);
      setAccountAuthOrigin('profile-pill');
      setAccountInitialAuthTab(null);
      setAccountInitialSection(null);
      setRoute('home');
      const currentKind = activeScreenKindRef.current;
      if (
        currentKind === 'landing' ||
        currentKind === 'guest-home' ||
        currentKind === 'signed-empty' ||
        currentKind === 'degraded'
      ) {
        shouldFocusEntryHeadingRef.current = false;
        entryHeadingRef.current?.focus();
      }
    }
  }, [siblingWipeEventCount]);

  useLayoutEffect(() => {
    if (!shouldFocusEntryHeadingRef.current) return;
    if (
      activeScreenKind === 'landing' ||
      activeScreenKind === 'guest-home' ||
      activeScreenKind === 'signed-empty' ||
      activeScreenKind === 'degraded'
    ) {
      shouldFocusEntryHeadingRef.current = false;
      entryHeadingRef.current?.focus();
    } else if (activeScreenKind === 'home') {
      shouldFocusEntryHeadingRef.current = false;
      homeHeadingRef.current?.focus();
    } else if (activeScreenKind === 'trip' || activeScreenKind === 'invite' || activeScreenKind === 'account') {
      shouldFocusEntryHeadingRef.current = false;
    }
  }, [activeScreenKind]);

  const hydratingTripName = activeTripId
    ? (trips.find((tr) => tr.trip.id === activeTripId)?.trip.name ?? null)
    : null;

  function handleOpenAdmin(opts?: { tab?: AdminConsoleTab | null }) {
    const requestedTab = opts?.tab ?? null;
    if (route === 'account' && accountSubView === 'admin') {
      // Already mounted inside AdminConsoleView -> lossless in-place tab switch (zero discard banner!)
      openAdminConsoleImmediate(requestedTab);
      return;
    }
    if (route === 'account' && accountSubView === 'profile' && hasUnsavedViewDraft(accountContainerRef.current)) {
      setPendingUnsavedNav({
        destinationLabel: uxs.swDeepLinkAdminLabel,
        source: 'navigation',
        onProceed: () => openAdminConsoleImmediate(requestedTab),
      });
      return;
    }
    openAdminConsoleImmediate(requestedTab);
  }

  function handleOpenAccount(opts?: boolean | OpenAccountOptions) {
    const normalized =
      typeof opts === 'boolean'
        ? {
            focusEmailLink: opts,
            origin: opts ? ('new-trip-gate' as const) : ('profile-pill' as const),
            authTab: opts ? ('create' as const) : null,
            section: null,
          }
        : {
            focusEmailLink: Boolean(opts?.focusEmailLink),
            origin: opts?.origin ?? 'profile-pill',
            authTab: opts?.authTab ?? null,
            section: opts?.section ?? null,
          };

    if (normalized.section === 'admin-queue' && showPlatformAdminNav) {
      handleOpenAdmin({ tab: 'approvals' });
      return;
    }

    const applyOpenProfile = () => {
      setPendingUnsavedNav(null);
      setPendingAdminDeepLink(null);
      setAccountSubView('profile');
      setOpenAccountForEmailLink(normalized.focusEmailLink || normalized.authTab !== null);
      setOpenedAccountFromTripGate(normalized.origin === 'new-trip-gate');
      setAccountAuthOrigin(normalized.origin);
      setAccountInitialAuthTab(normalized.authTab);
      setAccountInitialSection(normalized.section);
      setAutoReturnBanner(null);
      if (account.isPlatformAdmin === true) {
        void refreshAdminRequests();
      }
      if (
        activeTrip &&
        (route === 'expenses' ||
          route === 'balances' ||
          route === 'stats' ||
          route === 'add' ||
          route === 'group')
      ) {
        setReturnToTripRoute(route);
      } else if (activeTrip && route !== 'account') {
        setReturnToTripRoute('group');
      }
      setRoute('account');
      focusAccountHeadingSoon();
    };

    if (route === 'account' && accountSubView === 'admin' && hasUnsavedViewDraft(accountContainerRef.current)) {
      setPendingUnsavedNav({
        destinationLabel: uxs.profilePillDefaultLabel,
        source: 'navigation',
        onProceed: applyOpenProfile,
      });
      return;
    }
    applyOpenProfile();
  }

  function handleOpenInboxModal() {
    if (account.isPlatformAdmin === true) {
      void refreshAdminRequests();
    }
    setInboxModalOpen(true);
  }

  const handleCloseInboxModal = useCallback(() => {
    setInboxModalOpen(false);
  }, []);

  const hasUnsavedExpenseDraft = useCallback((): boolean => {
    const formMounted =
      route === 'add' ||
      (route === 'account' && returnToTripRoute === 'add' && activeTrip !== null);
    if (!formMounted) return false;
    if (editingExpense !== null || duplicatingExpense !== null) return true;
    if (typeof document === 'undefined') return false;
    const descEl = document.getElementById('expense-description-input') as HTMLInputElement | null;
    const amtEl = document.getElementById('expense-amount-input') as HTMLInputElement | null;
    if (descEl?.value.trim() || amtEl?.value.trim()) return true;
    const fxRateEl = document.getElementById('expense-fx-rate-input') as HTMLInputElement | null;
    const fxBaseEl = document.getElementById(
      'expense-fx-base-amount-input',
    ) as HTMLInputElement | null;
    if (fxRateEl?.value.trim() || fxBaseEl?.value.trim()) return true;
    const currencyEl = document.getElementById(
      'expense-currency-select',
    ) as HTMLSelectElement | null;
    if (currencyEl && activeTrip && currencyEl.value && currencyEl.value !== activeTrip.baseCurrency) {
      return true;
    }
    const dateEl = document.getElementById('expense-date-input') as HTMLInputElement | null;
    if (dateEl && dateEl.value && dateEl.value !== getTodayLocalIsoDate()) {
      return true;
    }
    const splitInputs = document.querySelectorAll<HTMLInputElement>(
      'input[data-testid^="split-input-"]',
    );
    for (const input of splitInputs) {
      if (input.value.trim()) return true;
    }
    return false;
  }, [activeTrip, duplicatingExpense, editingExpense, returnToTripRoute, route]);

  const hasUnsavedUpdateDraft = useCallback((): boolean => {
    if (hasUnsavedExpenseDraft()) return true;
    if (
      createOpen &&
      (route === 'home' || (route === 'account' && (openedAccountFromTripGate || !activeTrip))) &&
      (newTripName.trim().length > 0 ||
        newTripMembers.trim().length > 0 ||
        (creatorTouched && newTripCreator.trim().length > 0))
    ) {
      return true;
    }
    if (typeof document !== 'undefined') {
      if (document.querySelector('[data-rm-unsaved-draft="true"]') !== null) {
        return true;
      }
    }
    return false;
  }, [
    activeTrip,
    createOpen,
    creatorTouched,
    hasUnsavedExpenseDraft,
    newTripCreator,
    newTripMembers,
    newTripName,
    openedAccountFromTripGate,
    route,
  ]);
  hasUnsavedUpdateDraftRef.current = hasUnsavedUpdateDraft;

  const canReloadAppNow =
    !isWiping &&
    !isSyncing &&
    !isAsyncBusy &&
    !authTransition &&
    !(pendingAnonymousTransfer && !pendingAnonymousTransfer.isTokenExpired);

  const handleApplyAppUpdate = useCallback(() => {
    appUpdateManager.requestReload(canReloadSafelyNow);
  }, [canReloadSafelyNow]);

  const handleDismissAppUpdate = useCallback(() => {
    appUpdateManager.dismissUpdate();
  }, []);

  const showAppUpdateBanner = Boolean(
    appUpdateState.updateAvailable &&
      !appUpdateState.dismissed &&
      activeScreenKind !== 'booting' &&
      !isNoSession &&
      !authTransition &&
      sessionMode !== 'noSession' &&
      !pendingAnonymousTransfer &&
      !pendingInvite &&
      !conflictModalOpen,
  );

  useEffect(() => {
    if (!pendingInviteAutoReturnTripId) return;
    setPendingInviteAutoReturnTripId(null);
    const alreadyJoinedTrip = trips.some(
      (tr) => tr.trip.id === pendingInviteAutoReturnTripId,
    );
    if (alreadyJoinedTrip) {
      cancelInvite();
      setRoute('expenses');
      void selectTrip(pendingInviteAutoReturnTripId);
      return;
    }
    setAutoReturnBanner(uxs.autoReturnedSignedInBanner);
    setRoute('home');
  }, [
    cancelInvite,
    pendingInviteAutoReturnTripId,
    selectTrip,
    trips,
    uxs.autoReturnedSignedInBanner,
  ]);

  async function handleGlobalMergeDecision(
    decision: 'merge' | 'discard',
    options?: CompleteAnonymousTransferOptions,
  ): Promise<boolean> {
    if (globalMergeInFlightRef.current || globalMergeAction !== null) return false;
    globalMergeInFlightRef.current = true;
    setGlobalMergeAction(decision);
    setGlobalMergeError(null);
    try {
      await completeAnonymousTransfer(decision, options);
      return true;
    } catch (err: unknown) {
      setGlobalMergeError(
        formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback),
      );
      return false;
    } finally {
      globalMergeInFlightRef.current = false;
      setGlobalMergeAction(null);
    }
  }

  function handleGoalAuthCompleted(origin: AccountAuthOrigin) {
    setOpenedAccountFromTripGate(false);
    setAccountAuthOrigin('profile-pill');
    setAccountInitialAuthTab(null);

    if (origin === 'invite-join' && pendingInvite) {
      setPendingInviteAutoReturnTripId(pendingInvite.tripId);
      return;
    }

    if (origin === 'new-trip-gate') {
      setAutoReturnBanner(uxs.autoReturnedSignedInBanner);
      setCreateOpen(true);
      setRoute('home');
      queueMicrotask(() => {
        (document.getElementById('trip-name-input') ?? homeHeadingRef.current)?.focus();
      });
      return;
    }

    if (origin === 'empty-home-cta') {
      setAutoReturnBanner(uxs.autoReturnedSignedInBanner);
      setRoute('home');
      queueMicrotask(() => {
        homeHeadingRef.current?.focus();
      });
    }
  }

  function executeCloseAccount() {
    setPendingUnsavedNav(null);
    setPendingAdminDeepLink(null);
    setAccountSubView('profile');
    setOpenedAccountFromTripGate(false);
    setAccountAuthOrigin('profile-pill');
    setAccountInitialAuthTab(null);
    setAccountInitialSection(null);
    if (account.displayName && newTripCreator.trim() === '') {
      setNewTripCreator(account.displayName);
      setCreatorTouched(false);
      if (createTripError === t.homeCreatorNameRequiredError) {
        setCreateTripError(null);
      }
    }
    if (pendingInvite) {
      setRoute('home');
      return;
    }
    if (activeTrip) {
      if (
        typeof window !== 'undefined' &&
        (window.location.hash === '' || window.location.hash === '#/')
      ) {
        setBrowserTripHash(activeTrip.id, focusedExpenseId);
      }
      setRoute(returnToTripRoute);
    } else {
      setRoute('home');
    }
  }

  function handleCloseAccount() {
    // Scope-Aware Option 2 (D10): inspect ONLY the departing Profile/Admin container,
    // never a hidden background ExpenseFormView we are safely returning to!
    if (hasUnsavedViewDraft(accountContainerRef.current)) {
      const destinationLabel = pendingInvite
        ? uxs.backToInviteBtn.replace(/^←\s*/, '')
        : activeTrip
          ? activeTrip.name
          : t.navAllTrips;
      setPendingUnsavedNav({
        destinationLabel,
        source: 'navigation',
        onProceed: executeCloseAccount,
      });
      return;
    }
    executeCloseAccount();
  }

  async function handleCreateTrip(e: FormEvent) {
    e.preventDefault();
    if (createTripInFlightRef.current || isCreatingTrip) return;
    const trimmedName = newTripName.trim();
    const trimmedCreator = newTripCreator.trim();

    if (!trimmedName) {
      setCreateTripError(t.homeTripNameRequiredError);
      document.getElementById('trip-name-input')?.focus();
      return;
    }
    if (!trimmedCreator) {
      setCreateTripError(t.homeCreatorNameRequiredError);
      document.getElementById('trip-creator-input')?.focus();
      return;
    }

    const parsedMembers = newTripMembers
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);

    createTripInFlightRef.current = true;
    setCreateTripError(null);
    setSubmittedRequestBanner(null);
    setIsCreatingTrip(true);
    try {
      const outcome = await submitTripCreation({
        name: trimmedName,
        baseCurrency: newTripCurrency,
        creatorNickname: trimmedCreator,
        initialMemberNames: parsedMembers,
      });

      setNewTripName('');
      setNewTripMembers('');
      setCreatorTouched(false);
      setCreateOpen(false);
      if (outcome.kind === 'created') {
        setRoute((prev) => (prev === 'home' ? 'expenses' : prev));
      } else {
        setSubmittedRequestBanner(uxs.requestTripSubmittedBanner(outcome.request.tripName));
      }

      if (!account.displayName && account.uid) {
        await updateGlobalDisplayName(trimmedCreator).catch(() => undefined);
      }
    } catch (err: unknown) {
      setCreateTripError(
        formatLocalizedError(
          err,
          locale,
          err instanceof Error && err.message ? err.message : t.homeCreatorNameRequiredError,
        ),
      );
    } finally {
      createTripInFlightRef.current = false;
      setIsCreatingTrip(false);
    }
  }

  async function handleStageResendVerification() {
    if (stageVerifyInFlightRef.current || stageVerifyBusy) return;
    stageVerifyInFlightRef.current = true;
    setStageVerifyAction('resend');
    setStageVerifyError(null);
    setStageVerifyNotice(null);
    try {
      await sendEmailVerificationLink();
      setStageVerifyNotice(uxs.verificationEmailSentNotice);
    } catch (err: unknown) {
      setStageVerifyError(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      stageVerifyInFlightRef.current = false;
      setStageVerifyAction(null);
    }
  }

  async function handleStageCheckVerified() {
    if (stageVerifyInFlightRef.current || stageVerifyBusy) return;
    stageVerifyInFlightRef.current = true;
    setStageVerifyAction('check');
    setStageVerifyError(null);
    setStageVerifyNotice(null);
    try {
      const updated = await refreshAccountVerification();
      if (updated.emailVerified) {
        setStageVerifyNotice(uxs.emailVerifiedSuccessNotice);
      } else {
        setStageVerifyError(uxs.emailStillUnverifiedNotice);
      }
    } catch (err: unknown) {
      setStageVerifyError(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      stageVerifyInFlightRef.current = false;
      setStageVerifyAction(null);
    }
  }

  async function handleCancelMyTripRequest(requestId: string) {
    if (cancelReqInFlightRef.current || cancelReqBusyId) return;
    cancelReqInFlightRef.current = true;
    setCancelReqBusyId(requestId);
    try {
      await cancelTripRequest(requestId);
    } finally {
      cancelReqInFlightRef.current = false;
      setCancelReqBusyId(null);
    }
  }

  function handleNavigateHome() {
    if (pendingInvite) {
      cancelInvite();
    }
    setOpenedAccountFromTripGate(false);
    setEditingExpense(null);
    setDuplicatingExpense(null);
    void selectTrip(null);
    setRoute('home');
  }

  async function handlePasteInviteSubmit(e: FormEvent) {
    e.preventDefault();
    if (pasteInviteInFlightRef.current || isOpeningPastedInvite) return;
    pasteInviteInFlightRef.current = true;
    setPasteInviteError(null);
    setIsOpeningPastedInvite(true);
    try {
      const ok = await openInviteFromLink(pasteInviteValue, {
        guestModeEnabled: featureFlags.guestMode,
        allowUrlOverrides: remoteFeatureFlagsConfig === null ? undefined : allowUrlOverrides,
      });
      if (!ok) {
        setPasteInviteError(pws.pasteInviteInvalidError);
        return;
      }
      setPasteInviteValue('');
      setPasteInviteOpen(false);
    } catch (err: unknown) {
      setPasteInviteError(formatLocalizedError(err, locale, pws.pasteInviteInvalidError));
    } finally {
      pasteInviteInFlightRef.current = false;
      setIsOpeningPastedInvite(false);
    }
  }

  async function handlePasteInviteFromClipboard() {
    setPasteInviteError(null);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setPasteInviteValue(text.trim());
          return;
        }
      }
      setPasteInviteError(pws.pasteClipboardUnavailableError);
    } catch {
      setPasteInviteError(pws.pasteClipboardUnavailableError);
    }
  }

  function handleClearPasteInvite() {
    setPasteInviteError(null);
    setPasteInviteValue('');
    queueMicrotask(() => {
      pasteInviteInputRef.current?.focus();
    });
  }

  function handleCancelPasteInvite() {
    setPasteInviteError(null);
    setPasteInviteValue('');
    setPasteInviteOpen(false);
    if (deniedDeepLink) {
      dismissDeniedDeepLink();
    }
    queueMicrotask(() => {
      pasteInviteToggleRef.current?.focus();
    });
  }

  const adminPendingCount = account.isPlatformAdmin === true ? adminPendingRequests.length : 0;
  const totalInboxBadgeCount = unreadInboxCount + adminPendingCount;
  const isEmailUnverified =
    !account.isAnonymous && account.linkedProvider === 'email' && !account.emailVerified;
  const profileVisibleLabel = account.displayName.trim() || uxs.profilePillDefaultLabel;
  const profileAriaLabel = uxs.profilePillAriaLabel(
    account.displayName.trim(),
    isEmailUnverified,
  );
  const inboxAriaLabel = uxs.inboxButtonAriaLabel(totalInboxBadgeCount);
  const openPendingRequestsCount = myTripRequests.filter((r) => r.status === 'pending').length;

  const isZeroTripNonAdminDemoExit =
    supportsAccountLinking && visibleTrips.length === 0 && account.isPlatformAdmin !== true;
  const isInviteErrorOrHydrateFailed = Boolean(
    pendingInvite &&
      (pendingInvite.phase === 'hydrate-failed' ||
        Boolean(pendingInvite.error) ||
        Boolean(pendingInvite.accountResolveError) ||
        Boolean(pendingInvite.previewRefreshError)),
  );
  const isInviteStep1bRendered = Boolean(
    activeScreenKind === 'invite' &&
      pendingInvite &&
      pendingAnonymousTransfer &&
      pendingInvite.phase !== 'switching-account' &&
      pendingInvite.phase !== 'hydrating' &&
      pendingInvite.phase !== 'hydrate-failed' &&
      !pendingInvite.loading &&
      !pendingInvite.error &&
      Boolean(pendingInvite.preview) &&
      !pendingInvite.accountResolveError &&
      (!supportsAccountLinking || isNoSession || accountStatus !== 'unresolved'),
  );
  const isTunneledChrome =
    activeScreenKind === 'landing' ||
    activeScreenKind === 'booting' ||
    activeScreenKind === 'degraded' ||
    (activeScreenKind === 'invite' && !isInviteErrorOrHydrateFailed);
  const showSyncStatusBar =
    !isTunneledChrome || !isOnline || totalConflicts.length > 0 || totalQueuedCount > 0;
  const isCenteredSurface =
    activeScreenKind === 'booting' ||
    activeScreenKind === 'landing' ||
    activeScreenKind === 'guest-home' ||
    activeScreenKind === 'signed-empty' ||
    activeScreenKind === 'degraded' ||
    activeScreenKind === 'invite' ||
    isTripHydrating;

  const handleTogglePasteInvite = () => {
    setPasteInviteOpen((prev) => {
      const next = !prev;
      if (next) {
        setCreateOpen(false);
        setPasteInviteError(null);
      }
      return next;
    });
  };

  const handleChangePasteInviteValue = (value: string) => {
    setPasteInviteValue(value);
    setPasteInviteError(null);
  };

  const handleOpenDemoTrip = () => {
    setCreateOpen(false);
    void selectTrip(DEMO_TRIP_ID);
    setRoute('expenses');
  };

  const pasteInviteBindings = {
    pasteInviteOpen,
    pasteInviteValue,
    pasteInviteError,
    isOpeningPastedInvite,
    pasteInviteInputRef,
    pasteInviteToggleRef,
    onTogglePasteInvite: handleTogglePasteInvite,
    onChangePasteInviteValue: handleChangePasteInviteValue,
    onSubmitPasteInvite: handlePasteInviteSubmit,
    onPasteInviteFromClipboard: handlePasteInviteFromClipboard,
    onClearPasteInvite: handleClearPasteInvite,
    onCancelPasteInvite: handleCancelPasteInvite,
  };

  const firstConflict = conflicts[0] ?? totalConflicts[0] ?? null;
  const conflictTripOverview = firstConflict
    ? (visibleTrips.find((tr) => tr.trip.id === firstConflict.tripId) ?? null)
    : null;
  const conflictCurrency: SupportedCurrency =
    activeWorkspace && firstConflict && activeWorkspace.trip.id === firstConflict.tripId
      ? activeWorkspace.trip.baseCurrency
      : (conflictTripOverview?.trip.baseCurrency ?? 'EUR');
  const conflictMembers =
    activeWorkspace && firstConflict && activeWorkspace.trip.id === firstConflict.tripId
      ? (activeWorkspace.allMembers ?? activeWorkspace.members)
      : (conflictTripOverview?.allMembers ?? conflictTripOverview?.members ?? []);

  const hasFloatingFab = Boolean(
    activeTrip &&
      !isReadOnlyDemo &&
      !pendingInvite &&
      route !== 'add' &&
      route !== 'account' &&
      route !== 'home',
  );

  function handleSelectTripTab(tab: TripTabRoute) {
    lastAutoRoutedFocusedExpenseRef.current = focusedExpenseId;
    tripTabClickedAfterInviteRef.current = true;
    setEditingExpense(null);
    setDuplicatingExpense(null);
    setRoute(tab);
  }

  function handleStartAddExpense() {
    tripTabClickedAfterInviteRef.current = true;
    setEditingExpense(null);
    setDuplicatingExpense(null);
    setRoute('add');
  }

  const isAdminDeepLinkResolving = Boolean(
    route === 'account' &&
      pendingAdminDeepLink !== null &&
      adminCheckStatus === 'pending' &&
      mountedAdminNavSeqRef.current !== pendingAdminDeepLink.navSeq,
  );
  const showDelayedAdminDeepLinkSpinner = useDelayedFlag(
    isAdminDeepLinkResolving,
    ASYNC_BUSY_SHOW_DELAY_MS,
  );

  const effectiveAccountSubView =
    accountSubView === 'admin' && showPlatformAdminNav ? 'admin' : 'profile';

  const [snowPreference, setSnowPreference] = useSnowPreference();
  const prefersReducedMotion = usePrefersReducedMotion();
  const forcedColorsActive = useForcedColors();
  const { topBannerEligible: pwaTopBannerEligible } = usePwaInstallState();
  const [snowAnnouncement, setSnowAnnouncement] = useState<string>('');
  const snowAnnouncementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announcedSnowPrefRef = useRef<'on' | 'off' | null>(null);
  const mainContainerRef = useRef<HTMLElement | null>(null);

  const suppressPwaInstallBanner =
    route === 'account' ||
    activeScreenKind === 'booting' ||
    activeScreenKind === 'landing' ||
    activeScreenKind === 'invite' ||
    authTransition ||
    showAppUpdateBanner;
  const isPwaInstallBannerVisible = pwaTopBannerEligible && !suppressPwaInstallBanner;

  const hasHigherPriorityBanner = Boolean(
    showAppUpdateBanner ||
      pendingUnsavedNav ||
      isReadOnlyDemo ||
      showTopMissingPaymentBanner ||
      showGuestWelcomeStrip ||
      isPwaInstallBannerVisible ||
      (deniedDeepLink && activeScreenKind !== 'trip') ||
      (pendingAnonymousTransfer && !isInviteStep1bRendered && route !== 'account') ||
      (autoReturnBanner && route !== 'account'),
  );

  // Stabilize undecided notice eligibility per screen/route key so background `visibilitychange`
  // flag flips or dismissing an upper banner never shifts content mid-tap under the user's finger.
  const snowScreenKey = `${activeScreenKind}:${route}:${activeTrip?.id ?? ''}:${effectiveAccountSubView}`;
  const [snowNoticeLatch, setSnowNoticeLatch] = useState<{
    screenKey: string;
    settled: boolean;
    blocked: boolean;
  }>(() => ({
    screenKey: snowScreenKey,
    settled: !isColdFlagsPending,
    blocked: !isColdFlagsPending && (!featureFlags.christmasSnow || hasHigherPriorityBanner),
  }));

  useEffect(() => {
    setSnowNoticeLatch((prev) => {
      if (prev.screenKey !== snowScreenKey) {
        return {
          screenKey: snowScreenKey,
          settled: !isColdFlagsPending,
          blocked: !isColdFlagsPending && (!featureFlags.christmasSnow || hasHigherPriorityBanner),
        };
      }
      if (!prev.settled && !isColdFlagsPending) {
        return {
          screenKey: snowScreenKey,
          settled: true,
          blocked: !featureFlags.christmasSnow || hasHigherPriorityBanner,
        };
      }
      return prev;
    });
  }, [featureFlags.christmasSnow, hasHigherPriorityBanner, isColdFlagsPending, snowScreenKey]);

  const effectiveNoticeBlocked =
    snowNoticeLatch.screenKey === snowScreenKey
      ? snowNoticeLatch.settled && snowNoticeLatch.blocked
      : !isColdFlagsPending && (!featureFlags.christmasSnow || hasHigherPriorityBanner);

  const snowPresentation = resolveSnowPresentation({
    flagEnabled: featureFlags.christmasSnow,
    isColdFlagsPending,
    prefersReducedMotion,
    forcedColorsActive,
    isAccountLoading: isAdminDeepLinkResolving,
    preference: snowPreference,
    activeScreenKind,
    route,
    accountSubView: effectiveAccountSubView,
    hasActiveTrip: Boolean(activeTrip),
    hasHigherPriorityBanner: hasHigherPriorityBanner || effectiveNoticeBlocked,
  });

  const recoverFocusAfterSnowNotice = useCallback(() => {
    requestAnimationFrame(() => {
      if (entryHeadingRef.current) {
        entryHeadingRef.current.focus();
        return;
      }
      if (homeHeadingRef.current) {
        homeHeadingRef.current.focus();
        return;
      }
      const fallbackHeading = mainContainerRef.current?.querySelector<HTMLElement>('h1, h2');
      if (fallbackHeading) {
        if (!fallbackHeading.hasAttribute('tabindex')) {
          fallbackHeading.setAttribute('tabindex', '-1');
        }
        fallbackHeading.focus();
        return;
      }
      if (mainContainerRef.current) {
        if (!mainContainerRef.current.hasAttribute('tabindex')) {
          mainContainerRef.current.setAttribute('tabindex', '-1');
        }
        mainContainerRef.current.focus();
      }
    });
  }, []);

  // Track whether keyboard focus was inside `christmas-snow-notice` so automatic dismissal
  // (e.g. OS reduced motion, cross-tab storage, or arriving higher-priority banner) recovers focus.
  const focusInsideSnowNoticeRef = useRef<boolean>(false);
  const prevShowSnowNoticeRef = useRef<boolean>(snowPresentation.showNotice);

  useEffect(() => {
    if (!snowPresentation.showNotice) {
      if (prevShowSnowNoticeRef.current && focusInsideSnowNoticeRef.current) {
        focusInsideSnowNoticeRef.current = false;
        recoverFocusAfterSnowNotice();
      }
      prevShowSnowNoticeRef.current = false;
      return;
    }
    prevShowSnowNoticeRef.current = true;
    const syncNoticeFocus = () => {
      const noticeEl = document.querySelector('[data-testid="christmas-snow-notice"]');
      focusInsideSnowNoticeRef.current = Boolean(
        noticeEl && document.activeElement && noticeEl.contains(document.activeElement),
      );
    };
    syncNoticeFocus();
    document.addEventListener('focusin', syncNoticeFocus);
    return () => {
      document.removeEventListener('focusin', syncNoticeFocus);
    };
  }, [recoverFocusAfterSnowNotice, snowPresentation.showNotice]);

  // Keep the pre-mounted polite live region clean at rest: clear on locale change, external
  // preference changes (e.g. Profile switch), or after a short timeout.
  const clearSnowAnnouncement = useCallback(() => {
    if (snowAnnouncementTimerRef.current !== null) {
      clearTimeout(snowAnnouncementTimerRef.current);
      snowAnnouncementTimerRef.current = null;
    }
    announcedSnowPrefRef.current = null;
    setSnowAnnouncement('');
  }, []);

  useEffect(() => {
    clearSnowAnnouncement();
  }, [clearSnowAnnouncement, locale]);

  useEffect(() => {
    if (announcedSnowPrefRef.current !== null && snowPreference !== announcedSnowPrefRef.current) {
      clearSnowAnnouncement();
    }
  }, [clearSnowAnnouncement, snowPreference]);

  useEffect(() => {
    return () => {
      if (snowAnnouncementTimerRef.current !== null) {
        clearTimeout(snowAnnouncementTimerRef.current);
      }
    };
  }, []);

  const announceSnowChoice = useCallback(
    (choice: 'on' | 'off', message: string) => {
      if (snowAnnouncementTimerRef.current !== null) {
        clearTimeout(snowAnnouncementTimerRef.current);
      }
      announcedSnowPrefRef.current = choice;
      setSnowAnnouncement(message);
      snowAnnouncementTimerRef.current = setTimeout(() => {
        snowAnnouncementTimerRef.current = null;
        announcedSnowPrefRef.current = null;
        setSnowAnnouncement('');
      }, 3_000);
    },
    [],
  );

  const handleTurnOffSnowFromNotice = useCallback(() => {
    focusInsideSnowNoticeRef.current = false;
    setSnowPreference('off');
    announceSnowChoice('off', uxs.snowTurnedOffAnnouncement);
    recoverFocusAfterSnowNotice();
  }, [announceSnowChoice, recoverFocusAfterSnowNotice, setSnowPreference, uxs.snowTurnedOffAnnouncement]);

  const handleKeepSnowOnFromNotice = useCallback(() => {
    focusInsideSnowNoticeRef.current = false;
    setSnowPreference('on');
    announceSnowChoice('on', uxs.snowKeptOnAnnouncement);
    recoverFocusAfterSnowNotice();
  }, [announceSnowChoice, recoverFocusAfterSnowNotice, setSnowPreference, uxs.snowKeptOnAnnouncement]);

  return (
    <div className="isolate min-h-screen flex flex-col bg-[var(--rm-bg)] text-[var(--rm-text)]">
      {snowPresentation.showSnow && <SnowfallOverlay />}

      {/* Pre-mounted polite live region for snowfall notice state changes */}
      <div role="status" aria-live="polite" className="sr-only" data-testid="snow-status-live-region">
        {snowAnnouncement}
      </div>

      {/* Top Header — Mobile (<680px) 2-row w/ Segmented Control vs Tablet/Desktop (>=680px incl. 744px iPad Mini) */}
      <AppHeader
        route={route}
        activeScreenKind={activeScreenKind}
        accountSubView={effectiveAccountSubView}
        showAdminNav={showPlatformAdminNav}
        adminPendingCount={adminPendingRequests.length}
        inviteNeedsAccountHeader={isInviteErrorOrHydrateFailed}
        inviteBackDisabled={pendingInvite?.phase === 'switching-account'}
        accountBackDisabled={isWiping}
        brandTitle={brandTitle}
        hasPendingInvite={Boolean(pendingInvite)}
        activeTrip={activeTrip}
        isReadOnlyDemo={isReadOnlyDemo}
        isAsyncBusy={isAsyncBusy}
        totalInboxBadgeCount={totalInboxBadgeCount}
        inboxAriaLabel={inboxAriaLabel}
        profileVisibleLabel={profileVisibleLabel}
        profileAriaLabel={profileAriaLabel}
        isEmailUnverified={isEmailUnverified}
        homeHeadingRef={homeHeadingRef}
        onCloseAccount={handleCloseAccount}
        onNavigateHome={handleNavigateHome}
        onOpenInboxModal={handleOpenInboxModal}
        onOpenAccount={handleOpenAccount}
        onOpenAdmin={() => handleOpenAdmin()}
        onSelectTripTab={handleSelectTripTab}
        onStartAddExpense={handleStartAddExpense}
      />

      {/* Explicit Zero-CLS Connection, Queued Outbox, Conflict & Manual Sync Status Bar */}
      {showSyncStatusBar && (
        <SyncStatusBar
          conflictsCount={isTunneledChrome ? totalConflicts.length : conflicts.length}
          isOnline={isOnline}
          isSyncing={isSyncing}
          isDegraded={
            bootPhase === 'degraded' ||
            isTripsDegradedOrCached ||
            Boolean(activeWorkspace?.fromCache) ||
            tripHydration === 'failed' ||
            pendingInvite?.phase === 'hydrate-failed' ||
            Boolean(pendingInvite?.accountResolveError || pendingInvite?.previewRefreshError)
          }
          queuedCount={isTunneledChrome ? totalQueuedCount : queuedCount}
          lastSyncLabel={lastSyncLabel}
          manualSyncFeedback={manualSyncFeedback}
          passiveUpdateAnnouncementActive={passiveUpdateAnnouncementActive}
          hasAccountUid={account.uid !== ''}
          onOpenConflictModal={() => setConflictModalOpen(true)}
          onSyncNow={syncNow}
          onManualSyncNow={manualSyncNow}
        />
      )}

      {/* Dismissible PWA Install Banner (Android/Desktop beforeinstallprompt + iOS Home Screen Guide) */}
      <PwaInstallBanner suppressBanner={suppressPwaInstallBanner} />

      {/* Centered Responsive Main Content (Unified W3 1152px `max-w-6xl` flush with header!) */}
      <main
        ref={mainContainerRef}
        aria-busy={isAsyncBusy || isSyncing}
        className={`flex-1 w-full max-w-6xl mx-auto rm-safe-x py-4 ${
          hasFloatingFab
            ? 'pb-[calc(6.5rem+env(safe-area-inset-bottom))]'
            : 'pb-[max(2rem,env(safe-area-inset-bottom))]'
        }`}
      >
        <div className={isCenteredSurface ? 'max-w-2xl mx-auto' : undefined}>
          <AppStatusBanners
            route={route}
            activeTrip={activeTrip}
            hasPendingInvite={Boolean(pendingInvite)}
            isReadOnlyDemo={isReadOnlyDemo}
            showAppUpdateBanner={showAppUpdateBanner}
            isUpdatingApp={appUpdateState.isReloading}
            canReloadAppNow={canReloadAppNow}
            hasUnsavedExpenseDraft={hasUnsavedUpdateDraft}
            onApplyAppUpdate={handleApplyAppUpdate}
            onDismissAppUpdate={handleDismissAppUpdate}
            pendingSwDeepLink={pendingUnsavedNav}
            onStayPendingSwDeepLink={() => setPendingUnsavedNav(null)}
            onProceedPendingSwDeepLink={() => {
              if (!pendingUnsavedNav) return;
              const proceed = pendingUnsavedNav.onProceed;
              setPendingUnsavedNav(null);
              proceed();
            }}
            showTopMissingPaymentBanner={showTopMissingPaymentBanner}
            showGuestWelcomeStrip={showGuestWelcomeStrip}
            guestWelcomeName={guestWelcomeName}
            owedToMeTotalMinor={owedToMeTotalMinor}
            pendingAnonymousTransfer={pendingAnonymousTransfer}
            suppressGlobalMergeBanner={isInviteStep1bRendered}
            globalMergeAction={globalMergeAction}
            globalMergeError={globalMergeError}
            autoReturnBanner={autoReturnBanner}
            isZeroTripNonAdminDemoExit={isZeroTripNonAdminDemoExit}
            onDemoCreateOwnTrip={() => {
              void selectTrip(null);
              setRoute('home');
              setCreateTripError(null);
              if (!creatorTouched && account.displayName) {
                setNewTripCreator(account.displayName);
              }
              setCreateOpen(true);
            }}
            onDemoExitToWelcome={() => {
              shouldFocusEntryHeadingRef.current = true;
              void selectTrip(null);
              setRoute('home');
            }}
            onDemoOpenPasteInvite={() => {
              void selectTrip(null);
              setRoute('home');
              setCreateOpen(false);
              setPasteInviteError(null);
              setPasteInviteOpen(true);
            }}
            onOpenMissingPaymentSetup={() => {
              setFocusGroupSection('payments');
              setRoute('group');
            }}
            onDismissMissingPaymentBanner={handleDismissMissingPaymentBanner}
            onOpenProfileFromWelcome={() => {
              handleDismissGuestWelcome();
              handleOpenAccount({ origin: 'profile-pill' });
            }}
            onDismissGuestWelcome={handleDismissGuestWelcome}
            onGlobalMergeDecision={handleGlobalMergeDecision}
            onDismissAutoReturnBanner={() => setAutoReturnBanner(null)}
            showChristmasSnowNotice={snowPresentation.showNotice}
            onTurnOffSnow={handleTurnOffSnowFromNotice}
            onKeepSnowOn={handleKeepSnowOnFromNotice}
          />
        </div>

        {/* Keep ExpenseFormView mounted (hidden) when user opens Profil from the Add Expense form so unsaved drafts survive */}
        {(route === 'add' ||
          (route === 'account' && returnToTripRoute === 'add' && activeTrip !== null)) && (
          <div hidden={route !== 'add'} aria-hidden={route !== 'add' ? 'true' : undefined}>
            <ExpenseFormView
              editingExpense={editingExpense}
              duplicateDraftExpense={duplicatingExpense}
              isHidden={route !== 'add'}
              hasPendingUnsavedNav={Boolean(pendingUnsavedNav)}
              onSaved={() => {
                setEditingExpense(null);
                setDuplicatingExpense(null);
                setRoute('expenses');
              }}
              onCancel={() => {
                setEditingExpense(null);
                setDuplicatingExpense(null);
                setRoute('expenses');
              }}
            />
          </div>
        )}

        {activeScreenKind === 'account' ? (
          <div ref={accountContainerRef}>
            {isAdminDeepLinkResolving ? (
              <section data-testid="admin-deeplink-loading-view" className="max-w-2xl mx-auto">
                <Card padding="lg">
                  <div role="status" aria-live="polite" className="min-h-[24px]">
                    {showDelayedAdminDeepLinkSpinner ? (
                      <p className="flex items-center gap-2 text-sm text-[var(--rm-muted)]">
                        <SpinnerIcon className="h-4 w-4 shrink-0 text-[var(--rm-primary-text)]" />
                        <span>{afs.adminDeepLinkLoading}</span>
                      </p>
                    ) : null}
                  </div>
                </Card>
              </section>
            ) : accountSubView === 'admin' && showPlatformAdminNav ? (
              <AdminConsoleView
                initialTab={adminInitialTab}
                activeTabOverride={adminTabOverride}
                headingRef={accountHeadingRef}
              />
            ) : (
              <AccountSettingsView
                hasPendingInvite={Boolean(pendingInvite)}
                autoOpenEmailLink={openAccountForEmailLink}
                authOrigin={accountAuthOrigin}
                initialAuthTab={accountInitialAuthTab}
                initialSection={accountInitialSection}
                checkHasUnsavedDraft={hasUnsavedUpdateDraft}
                isUpdatingApp={appUpdateState.isReloading}
                headingRef={accountHeadingRef}
                onAutoOpenHandled={handleAutoOpenEmailHandled}
                onInitialSectionHandled={handleInitialAccountSectionHandled}
                onGoalAuthCompleted={handleGoalAuthCompleted}
                openedFromTripGate={openedAccountFromTripGate}
                onContinueToTripRequest={() => {
                  setOpenedAccountFromTripGate(false);
                  setAccountAuthOrigin('profile-pill');
                  setCreateOpen(true);
                  setRoute('home');
                }}
                onWiped={() => {
                  shouldFocusEntryHeadingRef.current = true;
                  setOpenedAccountFromTripGate(false);
                  setAccountAuthOrigin('profile-pill');
                  setAccountInitialAuthTab(null);
                  setAccountInitialSection(null);
                  setAccountSubView('profile');
                  setPendingAdminDeepLink(null);
                  setPasteInviteOpen(false);
                  setPasteInviteValue('');
                  setPasteInviteError(null);
                  setAutoReturnBanner(null);
                  setGuestWelcomeDismissed(false);
                  setRoute('home');
                }}
              />
            )}
          </div>
        ) : activeScreenKind === 'invite' ? (
          <InviteJoinView
            isUpdatingApp={appUpdateState.isReloading}
            mergeAction={globalMergeAction}
            mergeError={globalMergeError}
            onResolveMergeDecision={handleGlobalMergeDecision}
            onJoined={() => {
              if (!tripTabClickedAfterInviteRef.current) {
                setRoute('expenses');
              }
            }}
            onOpenSettings={() =>
              handleOpenAccount({
                focusEmailLink: account.isAnonymous,
                origin: 'invite-join',
                authTab: account.isAnonymous ? 'signin' : null,
              })
            }
          />
        ) : activeScreenKind === 'trip' && isTripHydrating ? (
          <TripHydrationCard
            status={tripHydration === 'failed' ? 'failed' : 'loading'}
            error={workspaceError}
            tripName={hydratingTripName}
            onRetry={retryTripHydration}
            onBackHome={handleNavigateHome}
          />
        ) : activeScreenKind === 'booting' ? (
          <BootingView brandTitle={brandTitle} />
        ) : activeScreenKind === 'landing' ? (
          <WelcomeLandingView
            brandTitle={brandTitle}
            authRevokedNoSession={authRevokedNoSession}
            authTransition={authTransition}
            isWiping={isWiping}
            isUpdatingApp={appUpdateState.isReloading}
            wipeEventCount={wipeEventCount}
            lastTeardown={lastTeardown}
            pendingAnonymousTransfer={pendingAnonymousTransfer}
            deniedDeepLink={deniedDeepLink}
            headingRef={entryHeadingRef}
            onDismissDeniedDeepLink={dismissDeniedDeepLink}
            onClearLastTeardown={clearLastTeardown}
            onRetryTeardown={() =>
              wipeDeviceAndSignOut({ mode: lastTeardown?.mode ?? 'logout' })
            }
            onLinkEmailAccount={linkEmailAccount}
            onSignInEmailAccount={signInEmailAccount}
            onSendPasswordReset={sendPasswordReset}
            onAuthCompleted={() => {
              shouldFocusEntryHeadingRef.current = true;
            }}
            onContinueAsGuest={() => {
              shouldFocusEntryHeadingRef.current = true;
              enterGuestHome();
            }}
            onOpenDemoTrip={handleOpenDemoTrip}
            {...pasteInviteBindings}
          />
        ) : activeScreenKind === 'guest-home' ? (
          <GuestHomeView
            deniedDeepLink={deniedDeepLink}
            headingRef={entryHeadingRef}
            onDismissDeniedDeepLink={dismissDeniedDeepLink}
            onBackToLanding={() => {
              shouldFocusEntryHeadingRef.current = true;
              leaveGuestHome();
            }}
            onOpenDemoTrip={handleOpenDemoTrip}
            {...pasteInviteBindings}
          />
        ) : activeScreenKind === 'signed-empty' ? (
          <SignedEmptyView
            account={account}
            adminCheckStatus={adminCheckStatus}
            deniedDeepLink={deniedDeepLink}
            stageVerifyAction={stageVerifyAction}
            stageVerifyNotice={stageVerifyNotice}
            stageVerifyError={stageVerifyError}
            headingRef={entryHeadingRef}
            onDismissDeniedDeepLink={dismissDeniedDeepLink}
            onCheckVerified={handleStageCheckVerified}
            onResendVerification={handleStageResendVerification}
            onRetryAdminCheck={refreshAdminRequests}
            onOpenDemoTrip={handleOpenDemoTrip}
            {...pasteInviteBindings}
          />
        ) : activeScreenKind === 'degraded' ? (
          <DegradedHomeView
            headingRef={entryHeadingRef}
            onRetryBoot={() => {
              shouldFocusEntryHeadingRef.current = true;
              return retryBoot();
            }}
            onOpenDemoTrip={handleOpenDemoTrip}
            {...pasteInviteBindings}
          />
        ) : activeScreenKind === 'home' ? (
          <HomeView
            brandTitle={brandTitle}
            account={account}
            supportsAccountLinking={supportsAccountLinking}
            deniedDeepLink={deniedDeepLink}
            onDismissDeniedDeepLink={dismissDeniedDeepLink}
            visibleTripsCount={visibleTrips.length}
            activeTrips={activeTrips}
            settledTrips={settledTrips}
            myTripRequests={myTripRequests}
            openPendingRequestsCount={openPendingRequestsCount}
            cancelReqBusyId={cancelReqBusyId}
            pasteInviteOpen={pasteInviteOpen}
            pasteInviteValue={pasteInviteValue}
            pasteInviteError={pasteInviteError}
            isOpeningPastedInvite={isOpeningPastedInvite}
            pasteInviteInputRef={pasteInviteInputRef}
            pasteInviteToggleRef={pasteInviteToggleRef}
            submittedRequestBanner={submittedRequestBanner}
            createOpen={createOpen}
            newTripName={newTripName}
            newTripCurrency={newTripCurrency}
            newTripCreator={newTripCreator}
            newTripMembers={newTripMembers}
            createTripError={createTripError}
            isCreatingTrip={isCreatingTrip}
            stageVerifyAction={stageVerifyAction}
            stageVerifyNotice={stageVerifyNotice}
            stageVerifyError={stageVerifyError}
            onTogglePasteInvite={handleTogglePasteInvite}
            onToggleCreateTrip={() => {
              setCreateOpen((prev) => {
                const next = !prev;
                if (next) {
                  setPasteInviteOpen(false);
                  setCreateTripError(null);
                  setStageVerifyError(null);
                  setStageVerifyNotice(null);
                  if (!creatorTouched && account.displayName) {
                    setNewTripCreator(account.displayName);
                  }
                }
                return next;
              });
            }}
            onChangePasteInviteValue={handleChangePasteInviteValue}
            onSubmitPasteInvite={handlePasteInviteSubmit}
            onPasteInviteFromClipboard={handlePasteInviteFromClipboard}
            onCancelPasteInvite={handleCancelPasteInvite}
            onChangeTripName={(value) => {
              setNewTripName(value);
              setCreateTripError(null);
            }}
            onChangeTripCurrency={setNewTripCurrency}
            onChangeTripCreator={(value) => {
              setCreatorTouched(true);
              setNewTripCreator(value);
              setCreateTripError(null);
            }}
            onChangeTripMembers={setNewTripMembers}
            onSubmitCreateTrip={handleCreateTrip}
            onCancelCreateTrip={() => {
              setCreateTripError(null);
              setCreatorTouched(false);
              setNewTripName('');
              setNewTripMembers('');
              setNewTripCreator(account.displayName || '');
              setCreateOpen(false);
            }}
            onCloseCreatePanel={() => setCreateOpen(false)}
            onSwitchToPasteInvite={() => {
              setCreateOpen(false);
              setPasteInviteError(null);
              setPasteInviteOpen(true);
            }}
            onOpenDemoTripFromStage={handleOpenDemoTrip}
            onStageCheckVerified={handleStageCheckVerified}
            onStageResendVerification={handleStageResendVerification}
            onCancelMyTripRequest={handleCancelMyTripRequest}
            onOpenAccount={handleOpenAccount}
            onOpenTrip={(tripId) => {
              void selectTrip(tripId);
              setRoute('expenses');
            }}
          />
        ) : route === 'expenses' ? (
          <ExpensesView
            key={activeTrip?.id ?? 'none'}
            onAddExpense={handleStartAddExpense}
            onEditExpense={(exp) => {
              setDuplicatingExpense(null);
              setEditingExpense(exp);
              setRoute('add');
            }}
            onDuplicateExpense={(exp) => {
              setEditingExpense(null);
              setDuplicatingExpense(exp);
              setRoute('add');
            }}
            onOpenGroupInvite={() => handleSelectTripTab('group')}
          />
        ) : route === 'add' ? null : route === 'balances' ? (
          <BalancesView
            key={activeTrip?.id ?? 'none'}
            onOpenSettings={() => {
              setFocusGroupSection('payments');
              setGroupOpenedFromBalances(true);
              setRoute('group');
            }}
            onReloadApp={handleApplyAppUpdate}
            isReloadDisabled={!canReloadAppNow || appUpdateState.isReloading}
          />
        ) : route === 'group' ? (
          <TripGroupView
            key={activeTrip?.id ?? 'none'}
            onOpenAccount={(opts) =>
              handleOpenAccount({ origin: 'profile-pill', section: opts?.section ?? null })
            }
            focusSection={focusGroupSection}
            onFocusSectionHandled={handleFocusGroupHandled}
            onBackToBalances={
              groupOpenedFromBalances
                ? () => {
                    setGroupOpenedFromBalances(false);
                    setRoute('balances');
                  }
                : undefined
            }
            onReloadApp={handleApplyAppUpdate}
            isReloadDisabled={!canReloadAppNow || appUpdateState.isReloading}
            hasUnsavedDraft={hasUnsavedUpdateDraft}
            hasPendingUnsavedNav={Boolean(pendingUnsavedNav)}
          />
        ) : (
          <StatsView key={activeTrip?.id ?? 'none'} onAddExpense={handleStartAddExpense} />
        )}
      </main>

      {/* Persistent Bottom-Right + FAB across all Trip tabs */}
      {hasFloatingFab && (
        <button
          type="button"
          data-testid="mobile-fab-add-expense"
          aria-label={t.navAddLong}
          title={t.navAddLong}
          onClick={handleStartAddExpense}
          className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:right-[max(1.5rem,env(safe-area-inset-right))] z-20 min-h-[52px] min-w-[52px] w-13 h-13 sm:w-14 sm:h-14 rounded-full shadow-lg bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] flex items-center justify-center cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="w-6 h-6"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}

      {inboxModalOpen && (
        <NotificationInboxModal
          items={inboxItems}
          unreadCount={unreadInboxCount}
          isPlatformAdmin={account.isPlatformAdmin === true}
          adminPendingRequests={adminPendingRequests}
          pushEnabled={pushEnabled}
          hasUnsavedExpenseDraft={() =>
            hasUnsavedUpdateDraft() || hasUnsavedViewDraft(accountContainerRef.current)
          }
          onMarkItemRead={markInboxItemRead}
          onMarkAllRead={markAllInboxRead}
          onClearHistory={clearInboxHistory}
          onNavigateToTrip={(tripId, expenseId) => {
            setPendingUnsavedNav(null);
            setEditingExpense(null);
            setDuplicatingExpense(null);
            setAccountSubView('profile');
            setRoute('expenses');
            void selectTrip(tripId, expenseId);
          }}
          onOpenAdminQueue={() => {
            handleOpenAdmin({ tab: 'approvals' });
          }}
          onOpenPushSettings={() => {
            handleOpenAccount({
              origin: 'profile-pill',
              section: 'push',
            });
          }}
          onClose={handleCloseInboxModal}
        />
      )}

      {conflictModalOpen && firstConflict && (
        <ConflictReviewModal
          key={firstConflict.opId}
          mutation={firstConflict}
          baseCurrency={conflictCurrency}
          members={conflictMembers}
          onResolve={resolveConflict}
          onClose={() => setConflictModalOpen(false)}
        />
      )}
    </div>
  );
}

function SyncFeatureFlagsBridge({ children }: { children: React.ReactNode }) {
  const hasExistingProvider = useHasFeatureFlagsProvider();
  const sync = useSync();
  if (hasExistingProvider) {
    return <>{children}</>;
  }
  return (
    <FeatureFlagsProvider
      repository={sync.repository}
      getSessionGuard={sync.getSessionGuard}
      authSubEpoch={sync.authSubEpoch}
      isNoSession={sync.isNoSession}
      hasActivePendingInvite={Boolean(sync.pendingInvite)}
      preserveRemoteConfigOnNoSession={sync.preserveRemoteConfigOnNoSession}
    >
      {children}
    </FeatureFlagsProvider>
  );
}

export function App() {
  const existingSync = useOptionalSync();
  if (existingSync) {
    return (
      <SyncFeatureFlagsBridge>
        <AppShellContent />
      </SyncFeatureFlagsBridge>
    );
  }
  return (
    <SyncProvider>
      <SyncFeatureFlagsBridge>
        <AppShellContent />
      </SyncFeatureFlagsBridge>
    </SyncProvider>
  );
}
