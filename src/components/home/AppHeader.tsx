import type { RefObject } from 'react';
import type { Locale, TripSummary } from '../../domain/types';
import { getAdminFlagsStrings } from '../../i18n/adminFlagsStrings';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { useOptionalTheme } from '../../theme/ThemeContext';
import type { AccountAuthOrigin, AccountInitialSection } from '../AccountSettingsView';
import { Button, ShieldCheckIcon } from '../ui';

export type TripTabRoute = 'expenses' | 'balances' | 'stats' | 'add' | 'group';
export type ActiveRoute = 'home' | TripTabRoute | 'account';
export type ActiveScreenKind =
  | 'account'
  | 'invite'
  | 'trip'
  | 'booting'
  | 'landing'
  | 'guest-home'
  | 'signed-empty'
  | 'degraded'
  | 'home';

export interface OpenAccountOptions {
  focusEmailLink?: boolean;
  origin?: AccountAuthOrigin;
  authTab?: 'signin' | 'create' | null;
  section?: AccountInitialSection;
}

function ProfilePersonIcon({ className = 'w-4 h-4 shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="9.5" r="3.2" />
      <path d="M6.4 18.6a6.4 6.4 0 0 1 11.2 0" />
    </svg>
  );
}

function UnverifiedClockGlyph({ className = 'w-3.5 h-3.5 shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function SunGlyph({ className = 'w-[18px] h-[18px] shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonGlyph({ className = 'w-[18px] h-[18px] shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function HeaderAsyncProgressBar({
  visible,
  label,
}: {
  visible: boolean;
  label: string;
}) {
  if (!visible) return null;
  return (
    <div
      role="progressbar"
      aria-label={label}
      data-testid="header-async-progress"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-[var(--rm-progress-track)]"
    >
      <div className="h-full w-full bg-[var(--rm-progress-fill)] rm-async-progress-bar" />
    </div>
  );
}

function HeaderInboxBellButton({
  testId,
  badgeCount,
  ariaLabel,
  disabled = false,
  onClick,
}: {
  testId: string;
  badgeCount: number;
  ariaLabel: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      data-testid={testId}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={onClick}
      className="relative inline-flex items-center justify-center min-h-[44px] min-w-[44px] w-11 h-11 rounded border border-[var(--rm-header-border)] enabled:hover:bg-[var(--rm-header-hover)] enabled:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[18px] h-[18px] shrink-0"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {badgeCount > 0 && (
        <span
          data-testid={`${testId}-badge`}
          aria-hidden="true"
          className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--rm-header-btn-bg)] text-[var(--rm-header-btn-fg)] text-[10px] leading-4 font-bold text-center tabular-nums"
        >
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      )}
    </button>
  );
}

function HeaderAdminButton({
  testId,
  label,
  ariaLabel,
  pendingCount,
  labelClassName,
  disabled = false,
  className = '',
  onClick,
}: {
  testId: string;
  label: string;
  ariaLabel: string;
  pendingCount: number;
  labelClassName: string;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="headerOutline"
      size="xs"
      disabled={disabled}
      data-testid={testId}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={onClick}
      className={`relative !gap-1.5 !rounded !px-2.5 sm:!px-3 !font-bold shrink-0 ${className}`.trim()}
    >
      <ShieldCheckIcon className="w-[18px] h-[18px] shrink-0" />
      <span className={labelClassName}>{label}</span>
      {pendingCount > 0 && (
        <span
          data-testid={`${testId}-pending-badge`}
          aria-hidden="true"
          className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--rm-header-bg)] bg-[var(--rm-header-btn-bg)] text-[10px] font-extrabold leading-none text-[var(--rm-header-btn-fg)]"
        >
          !
        </span>
      )}
    </Button>
  );
}

export interface AppHeaderProps {
  route: ActiveRoute;
  activeScreenKind: ActiveScreenKind;
  accountSubView?: 'profile' | 'admin';
  showAdminNav?: boolean;
  adminPendingCount?: number;
  inviteNeedsAccountHeader?: boolean;
  inviteBackDisabled?: boolean;
  accountBackDisabled?: boolean;
  brandTitle: string;
  hasPendingInvite: boolean;
  activeTrip: TripSummary | null;
  isReadOnlyDemo: boolean;
  isAsyncBusy: boolean;
  totalInboxBadgeCount: number;
  inboxAriaLabel: string;
  profileVisibleLabel: string;
  profileAriaLabel: string;
  isEmailUnverified: boolean;
  homeHeadingRef: RefObject<HTMLHeadingElement | null>;
  onCloseAccount: () => void;
  onNavigateHome: () => void;
  onOpenInboxModal: () => void;
  onOpenAccount: (opts?: boolean | OpenAccountOptions) => void;
  onOpenAdmin?: () => void;
  onSelectTripTab: (tab: TripTabRoute) => void;
  onStartAddExpense: () => void;
}

export function AppHeader({
  route,
  activeScreenKind,
  accountSubView = 'profile',
  showAdminNav = false,
  adminPendingCount = 0,
  inviteNeedsAccountHeader = false,
  inviteBackDisabled = false,
  accountBackDisabled = false,
  brandTitle,
  hasPendingInvite,
  activeTrip,
  isReadOnlyDemo,
  isAsyncBusy,
  totalInboxBadgeCount,
  inboxAriaLabel,
  profileVisibleLabel,
  profileAriaLabel,
  isEmailUnverified,
  homeHeadingRef,
  onCloseAccount,
  onNavigateHome,
  onOpenInboxModal,
  onOpenAccount,
  onOpenAdmin,
  onSelectTripTab,
  onStartAddExpense,
}: AppHeaderProps) {
  const { locale, setLocale, t } = useI18n();
  const themeCtx = useOptionalTheme();
  const resolvedTheme = themeCtx?.resolvedTheme ?? 'light';
  const setPreference = themeCtx?.setPreference;
  const uxs = getUxLayerStrings(locale);
  const obs = getOnboardingStrings(locale);
  const afs = getAdminFlagsStrings(locale);
  const adminAriaLabel =
    adminPendingCount > 0 ? afs.adminPendingAria(adminPendingCount) : afs.adminHeaderLabel;

  const tripTabs: Array<{ key: TripTabRoute; label: string }> = [
    { key: 'expenses', label: t.navExpenses },
    { key: 'balances', label: t.navBalances },
    { key: 'stats', label: t.navStats },
    { key: 'group', label: t.navGroup },
  ];

  const themeToggleLabel =
    resolvedTheme === 'dark' ? obs.headerThemeSwitchLightAria : obs.headerThemeSwitchDarkAria;

  const renderTunneledLangThemeControls = () => (
    <div className="flex items-center gap-1.5 shrink-0">
      <select
        data-testid="tunneled-lang-select"
        aria-label={obs.headerLangAriaLabel}
        value={locale}
        onChange={(ev) => setLocale(ev.target.value as Locale)}
        className="rm-header-select min-h-[44px] min-w-[44px] rounded border border-[var(--rm-header-border)] bg-transparent text-[var(--rm-header-fg)] text-base font-bold hover:bg-[var(--rm-header-hover)] shrink-0"
      >
        <option value="sk" className="bg-[var(--rm-surface)] text-[var(--rm-text)]">
          SK
        </option>
        <option value="cs" className="bg-[var(--rm-surface)] text-[var(--rm-text)]">
          CS
        </option>
        <option value="en" className="bg-[var(--rm-surface)] text-[var(--rm-text)]">
          EN
        </option>
      </select>
      <button
        type="button"
        data-testid="tunneled-theme-toggle"
        aria-label={themeToggleLabel}
        title={themeToggleLabel}
        onClick={() => setPreference?.(resolvedTheme === 'dark' ? 'light' : 'dark')}
        className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] w-11 h-11 rounded border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 cursor-pointer"
      >
        {resolvedTheme === 'dark' ? <SunGlyph /> : <MoonGlyph />}
      </button>
    </div>
  );

  if (activeScreenKind === 'account') {
    const subViewLabel =
      accountSubView === 'admin' ? afs.adminHeaderLabel : uxs.profilePillDefaultLabel;
    return (
      <header className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              disabled={accountBackDisabled}
              data-testid="account-back-btn"
              onClick={onCloseAccount}
              className="min-h-[44px] min-w-[44px] max-w-[46%] sm:max-w-[18rem] px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] enabled:hover:bg-[var(--rm-header-hover)] enabled:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed truncate shrink-0"
            >
              {hasPendingInvite
                ? uxs.backToInviteBtn
                : activeTrip
                  ? `← ${activeTrip.name}`
                  : `← ${t.navAllTrips}`}
            </button>
            <h1 className="min-w-0 text-sm sm:text-base font-bold tracking-tight truncate">
              <span className="hidden min-[420px]:inline">{brandTitle} · </span>
              <span>{subViewLabel}</span>
            </h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <HeaderInboxBellButton
              testId="header-inbox-btn"
              badgeCount={totalInboxBadgeCount}
              ariaLabel={inboxAriaLabel}
              disabled={accountBackDisabled}
              onClick={onOpenInboxModal}
            />
            {accountSubView === 'admin' ? (
              <Button
                variant="headerOutline"
                size="xs"
                disabled={accountBackDisabled}
                data-testid="account-switch-to-profile-btn"
                aria-label={profileAriaLabel}
                title={profileAriaLabel}
                onClick={() => onOpenAccount({ origin: 'profile-pill' })}
                className="!gap-1.5 !rounded !px-2.5 sm:!px-3 !font-semibold shrink-0"
              >
                <ProfilePersonIcon className="w-[18px] h-[18px] shrink-0" />
                <span className="hidden sm:inline max-w-[10rem] truncate">
                  {profileVisibleLabel}
                </span>
                {isEmailUnverified && <UnverifiedClockGlyph />}
              </Button>
            ) : showAdminNav && onOpenAdmin ? (
              <HeaderAdminButton
                testId="header-admin-btn"
                label={afs.adminHeaderLabel}
                ariaLabel={adminAriaLabel}
                pendingCount={adminPendingCount}
                labelClassName="hidden sm:inline"
                disabled={accountBackDisabled}
                onClick={onOpenAdmin}
              />
            ) : null}
          </div>
        </div>
        <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
      </header>
    );
  }

  if (activeScreenKind === 'invite') {
    if (!inviteNeedsAccountHeader) {
      return (
        <header
          data-testid="tunneled-invite-header"
          className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]"
        >
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                type="button"
                disabled={inviteBackDisabled}
                data-testid="invite-header-back-btn"
                onClick={onNavigateHome}
                className="min-h-[44px] min-w-[44px] px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] enabled:hover:bg-[var(--rm-header-hover)] enabled:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
              >
                {obs.headerBackBtn}
              </button>
              <h1 className="min-w-0 text-base font-bold tracking-tight truncate">{brandTitle}</h1>
            </div>
            {renderTunneledLangThemeControls()}
          </div>
          <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
        </header>
      );
    }

    return (
      <header className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              disabled={inviteBackDisabled}
              data-testid="invite-header-back-btn"
              onClick={onNavigateHome}
              className="min-h-[44px] min-w-[44px] px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] enabled:hover:bg-[var(--rm-header-hover)] enabled:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
            >
              {obs.headerBackBtn}
            </button>
            <h1 className="min-w-0 text-base font-bold truncate">{brandTitle}</h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <HeaderInboxBellButton
              testId="header-inbox-btn"
              badgeCount={totalInboxBadgeCount}
              ariaLabel={inboxAriaLabel}
              onClick={onOpenInboxModal}
            />
            <button
              type="button"
              data-testid="invite-header-account-btn"
              aria-label={profileAriaLabel}
              title={profileAriaLabel}
              onClick={() => onOpenAccount({ origin: 'profile-pill' })}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 min-[390px]:px-3 py-2 rounded text-xs sm:text-sm font-semibold border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 cursor-pointer"
            >
              <ProfilePersonIcon className="w-[18px] h-[18px] shrink-0" />
              <span className="hidden min-[390px]:inline max-w-[8rem] sm:max-w-[11rem] truncate">
                {profileVisibleLabel}
              </span>
              {isEmailUnverified && <UnverifiedClockGlyph />}
            </button>
          </div>
        </div>
        <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
      </header>
    );
  }

  if (activeScreenKind === 'booting') {
    return (
      <header
        data-testid="booting-header"
        className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]"
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 min-h-[44px]">
          <h1 className="min-w-0 text-base sm:text-lg font-bold tracking-tight truncate">
            {brandTitle}
          </h1>
        </div>
        <HeaderAsyncProgressBar visible={true} label={t.loadingLabel} />
      </header>
    );
  }

  if (activeScreenKind === 'landing') {
    return (
      <header
        data-testid="tunneled-landing-header"
        className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]"
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <h1
            ref={homeHeadingRef}
            tabIndex={-1}
            className="min-w-0 flex-1 text-base sm:text-lg font-bold tracking-tight truncate focus:outline-none"
          >
            {brandTitle}
          </h1>
          {renderTunneledLangThemeControls()}
        </div>
        <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
      </header>
    );
  }

  if (
    activeScreenKind === 'home' ||
    activeScreenKind === 'guest-home' ||
    activeScreenKind === 'signed-empty' ||
    activeScreenKind === 'degraded'
  ) {
    return (
      <header className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
          <h1
            ref={homeHeadingRef}
            tabIndex={-1}
            className="min-w-0 text-base sm:text-lg font-bold tracking-tight truncate focus:outline-none"
          >
            {brandTitle}
          </h1>
          <div className="flex items-center gap-1.5 shrink-0">
            {showAdminNav && onOpenAdmin && (
              <HeaderAdminButton
                testId="header-admin-btn"
                label={afs.adminHeaderLabel}
                ariaLabel={adminAriaLabel}
                pendingCount={adminPendingCount}
                labelClassName="hidden sm:inline"
                onClick={onOpenAdmin}
              />
            )}
            <HeaderInboxBellButton
              testId="header-inbox-btn"
              badgeCount={totalInboxBadgeCount}
              ariaLabel={inboxAriaLabel}
              onClick={onOpenInboxModal}
            />
            <button
              type="button"
              data-testid="header-account-btn"
              aria-label={profileAriaLabel}
              title={profileAriaLabel}
              onClick={() => onOpenAccount({ origin: 'profile-pill' })}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] ${showAdminNav ? 'px-2.5 sm:px-3' : 'px-3'} py-2 rounded text-xs sm:text-sm font-semibold border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 cursor-pointer`}
            >
              <ProfilePersonIcon className="w-[18px] h-[18px] shrink-0" />
              <span
                className={`${showAdminNav ? 'hidden sm:inline' : ''} max-w-[7.5rem] sm:max-w-[12rem] truncate`.trim()}
              >
                {profileVisibleLabel}
              </span>
              {isEmailUnverified && <UnverifiedClockGlyph />}
            </button>
          </div>
        </div>
        <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
      </header>
    );
  }

  if (activeTrip) {
    return (
      <>
        <header className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <button
                type="button"
                onClick={onNavigateHome}
                className="min-h-[44px] min-w-[44px] px-2 sm:px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 whitespace-nowrap cursor-pointer"
              >
                ← {t.navAllTrips}
              </button>
              <h1 className="min-w-0 text-xs sm:text-sm lg:text-base font-bold truncate">
                {activeTrip.name}
              </h1>
            </div>

            {/* Tablet (>= 680px: iPad Mini 744px, Unfolded Fold 884px) & Desktop inline navigation */}
            <nav
              aria-label={t.tripSectionsAriaLabel}
              className="hidden min-[680px]:flex items-center gap-1 lg:gap-1.5 shrink-0"
            >
              {tripTabs.map((tab) => {
                const active = route === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    data-testid={`trip-tab-${tab.key}`}
                    onClick={() => onSelectTripTab(tab.key)}
                    aria-current={active ? 'page' : undefined}
                    className={`min-h-[44px] min-w-[44px] px-2.5 lg:px-3 py-2 rounded border text-xs cursor-pointer ${
                      active
                        ? 'bg-[var(--rm-header-active)] border-[var(--rm-header-border)] font-bold underline decoration-2 underline-offset-4'
                        : 'border-transparent font-semibold hover:bg-[var(--rm-header-hover)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
              {!isReadOnlyDemo && (
                <button
                  type="button"
                  data-testid="header-add-expense-btn"
                  aria-label={t.navAddLong}
                  onClick={onStartAddExpense}
                  className="ml-0.5 min-h-[44px] min-w-[44px] px-3 lg:px-3.5 py-2 rounded text-xs font-bold bg-[var(--rm-header-btn-bg)] text-[var(--rm-header-btn-fg)] whitespace-nowrap cursor-pointer"
                >
                  <span className="lg:hidden">{t.navAdd}</span>
                  <span className="hidden lg:inline">{t.navAddLong}</span>
                </button>
              )}
              {showAdminNav && onOpenAdmin && (
                <HeaderAdminButton
                  testId="trip-header-admin-btn"
                  label={afs.adminHeaderLabel}
                  ariaLabel={adminAriaLabel}
                  pendingCount={adminPendingCount}
                  labelClassName="hidden min-[1200px]:inline"
                  className="hidden min-[1024px]:inline-flex"
                  onClick={onOpenAdmin}
                />
              )}
              <HeaderInboxBellButton
                testId="header-inbox-btn"
                badgeCount={totalInboxBadgeCount}
                ariaLabel={inboxAriaLabel}
                onClick={onOpenInboxModal}
              />
              <button
                type="button"
                data-testid="trip-header-account-btn"
                aria-label={profileAriaLabel}
                title={profileAriaLabel}
                onClick={() => onOpenAccount({ origin: 'profile-pill' })}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] whitespace-nowrap cursor-pointer"
              >
                <ProfilePersonIcon className="w-[18px] h-[18px] shrink-0" />
                <span className="hidden min-[840px]:inline max-w-[8rem] lg:max-w-[11rem] truncate">
                  {profileVisibleLabel}
                </span>
                {isEmailUnverified && <UnverifiedClockGlyph />}
              </button>
            </nav>

            {/* Mobile / Fold Cover (< 680px): [+] (<390px) / [+ Výdavok] (>=390px) + [Bell] + [Person] */}
            <div className="min-[680px]:hidden flex items-center gap-1.5 shrink-0">
              {!isReadOnlyDemo && (
                <button
                  type="button"
                  data-testid="mobile-header-add-expense-btn"
                  aria-label={t.navAddLong}
                  title={t.navAddLong}
                  onClick={onStartAddExpense}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 py-2 rounded text-[11px] sm:text-xs font-bold bg-[var(--rm-header-btn-bg)] text-[var(--rm-header-btn-fg)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-[18px] h-[18px] shrink-0 min-[390px]:hidden"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  <span className="hidden min-[390px]:inline">{t.navAdd}</span>
                </button>
              )}
              <HeaderInboxBellButton
                testId="mobile-trip-header-inbox-btn"
                badgeCount={totalInboxBadgeCount}
                ariaLabel={inboxAriaLabel}
                onClick={onOpenInboxModal}
              />
              <button
                type="button"
                data-testid="mobile-trip-header-account-btn"
                aria-label={profileAriaLabel}
                title={profileAriaLabel}
                onClick={() => onOpenAccount({ origin: 'profile-pill' })}
                className="relative inline-flex items-center justify-center min-h-[44px] min-w-[44px] w-11 h-11 rounded border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 cursor-pointer"
              >
                <ProfilePersonIcon className="w-[18px] h-[18px] shrink-0" />
                {isEmailUnverified && (
                  <span
                    data-testid="mobile-trip-header-unverified-badge"
                    aria-hidden="true"
                    className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[var(--rm-header-btn-bg)] text-[var(--rm-header-btn-fg)] flex items-center justify-center"
                  >
                    <UnverifiedClockGlyph className="w-2.5 h-2.5" />
                  </span>
                )}
              </button>
            </div>
          </div>
          <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
        </header>

        {/* Mobile Segmented 4-Tab Control (< 680px) */}
        <nav
          aria-label={t.tripSectionsAriaLabel}
          className="min-[680px]:hidden px-1.5 py-1.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface)]"
        >
          <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[var(--rm-tab-strip)]">
            {tripTabs.map((tab) => {
              const active = route === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-testid={`mobile-trip-tab-${tab.key}`}
                  onClick={() => onSelectTripTab(tab.key)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[44px] min-w-[44px] px-1 py-2 rounded-md border text-[11px] sm:text-xs truncate cursor-pointer ${
                    active
                      ? 'bg-[var(--rm-surface)] border-[var(--rm-primary)] border-b-2 text-[var(--rm-primary-text)] font-bold shadow-xs'
                      : 'border-transparent text-[var(--rm-muted)] font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>
      </>
    );
  }

  return (
    <header className="rm-safe-header bg-[var(--rm-header-bg)] text-[var(--rm-header-fg)]">
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onNavigateHome}
            className="min-h-[44px] min-w-[44px] px-2.5 py-2 rounded text-xs font-semibold border border-[var(--rm-header-border)] hover:bg-[var(--rm-header-hover)] shrink-0 cursor-pointer"
          >
            ← {t.navAllTrips}
          </button>
          <h1 className="min-w-0 text-base font-bold truncate">{brandTitle}</h1>
        </div>
      </div>
      <HeaderAsyncProgressBar visible={isAsyncBusy} label={t.loadingLabel} />
    </header>
  );
}
