import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { SyncEngineError, type SyncAccountStatus as AccountStatus } from '../../sync/types';
import { Button, Callout, CheckIcon, SegmentedControl } from '../ui';

export type InlineAuthTab = 'signin' | 'create';

export interface InlineAuthSignInOutcome {
  account: AccountStatus;
  requiresMergeDecision: boolean;
}

export interface InlineAuthFormProps {
  /** Controlled active tab; omit to use uncontrolled defaultTab */
  tab?: InlineAuthTab;
  /** Initial tab when uncontrolled (defaults to 'signin') */
  defaultTab?: InlineAuthTab;
  /** Visual order of tabs in the SegmentedControl */
  tabOrder?: 'signin-first' | 'create-first';
  /** Controlled tab change callback */
  onTabChange?: (nextTab: InlineAuthTab) => void;
  /** Brand name used in default Sign-in helper text */
  installBrandName: string;
  /** Optional override for Sign-in helper text (pass null to omit) */
  signInDescription?: string | null;
  /** Optional override for Sign-up helper text (pass null to omit) */
  createDescription?: string | null;
  /** Preserve `#account-email-input` / `#account-password-input` / `#auth-tab-*` IDs for Profile compat */
  compatAccountIds?: boolean;
  /** Render primary submit CTA full-width (used on Landing & Invite Step 1) */
  fullWidthSubmit?: boolean;
  /** Hide the entire form whenever a pending anonymous transfer is awaiting consent */
  hideWhenPendingTransfer?: boolean;
  /** Monotonic wipe counter (e.g. `wipeEventCount`) that clears typed inputs and form state */
  resetTrigger?: number;
  /** External busy/disabled guard (e.g. while `authTransition` is active) */
  disabled?: boolean;
  onLinkEmailAccount: (
    email: string,
    password: string,
    options?: { strictCreateOnly?: boolean },
  ) => Promise<AccountStatus>;
  onSignInEmailAccount: (email: string, password: string) => Promise<InlineAuthSignInOutcome>;
  onSendPasswordReset: (email: string) => Promise<unknown>;
  onCreateSuccess?: (account: AccountStatus) => void | Promise<void>;
  onSignInSuccess?: (outcome: InlineAuthSignInOutcome) => void | Promise<void>;
  onInteractionStart?: () => void;
  onCancel?: () => void;
}

function isEmailAlreadyInUseError(err: unknown): boolean {
  if (err instanceof SyncEngineError && err.code === 'EMAIL_ALREADY_IN_USE') {
    return true;
  }
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = String((err as { code?: unknown }).code ?? '');
    return code === 'EMAIL_ALREADY_IN_USE' || code === 'auth/email-already-in-use';
  }
  return false;
}

export function InlineAuthForm({
  tab,
  defaultTab = 'signin',
  tabOrder = 'signin-first',
  onTabChange,
  installBrandName,
  signInDescription,
  createDescription,
  compatAccountIds = false,
  fullWidthSubmit = false,
  hideWhenPendingTransfer = false,
  resetTrigger = 0,
  disabled = false,
  onLinkEmailAccount,
  onSignInEmailAccount,
  onSendPasswordReset,
  onCreateSuccess,
  onSignInSuccess,
  onInteractionStart,
  onCancel,
}: InlineAuthFormProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const generatedId = useId();

  const [internalTab, setInternalTab] = useState<InlineAuthTab>(defaultTab);
  const activeTab: InlineAuthTab = tab ?? internalTab;
  const isSignUp = activeTab === 'create';

  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [resetBusy, setResetBusy] = useState<boolean>(false);
  const [switchToSignInOffer, setSwitchToSignInOffer] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const authSubmitBtnRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef<boolean>(true);
  const prevResetTriggerRef = useRef<number>(resetTrigger);
  const resetEpochRef = useRef<number>(0);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (focusTimerRef.current !== null) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (resetTrigger === prevResetTriggerRef.current) return;
    prevResetTriggerRef.current = resetTrigger;
    resetEpochRef.current += 1;
    setInternalTab(defaultTab);
    setEmailInput('');
    setPasswordInput('');
    setShowPassword(false);
    setSwitchToSignInOffer(false);
    setErrorMessage(null);
    setSuccessNotice(null);
  }, [defaultTab, resetTrigger]);

  if (hideWhenPendingTransfer) {
    return null;
  }

  const emailInputId = compatAccountIds ? 'account-email-input' : `${generatedId}-email`;
  const passwordInputId = compatAccountIds ? 'account-password-input' : `${generatedId}-password`;
  const signInTabId = compatAccountIds ? 'auth-tab-signin' : `${generatedId}-tab-signin`;
  const createTabId = compatAccountIds ? 'auth-tab-create' : `${generatedId}-tab-create`;
  const signInPanelId = compatAccountIds ? 'auth-panel-signin' : `${generatedId}-panel-signin`;
  const createPanelId = compatAccountIds ? 'auth-panel-create' : `${generatedId}-panel-create`;

  const isBusy = authBusy || resetBusy || disabled;
  const isDirty = emailInput.trim().length > 0 || passwordInput.length > 0;

  const signInPasswordLabel =
    t.settingsPasswordInputLabel.replace(/\s*\([^)]*\)\s*$/, '').trim() ||
    t.settingsPasswordInputLabel;

  const resolvedSignInDesc =
    signInDescription === undefined ? uxs.authSignInDesc(installBrandName) : signInDescription;
  const resolvedCreateDesc =
    createDescription === undefined ? uxs.authCreateDesc : createDescription;
  const activeDescription = isSignUp ? resolvedCreateDesc : resolvedSignInDesc;

  function setActiveTab(nextTab: InlineAuthTab) {
    if (tab === undefined) {
      setInternalTab(nextTab);
    }
    onTabChange?.(nextTab);
  }

  function handleTabChange(nextTab: InlineAuthTab) {
    if (isBusy) return;
    onInteractionStart?.();
    setActiveTab(nextTab);
    setSwitchToSignInOffer(false);
    setErrorMessage(null);
    setSuccessNotice(null);
  }

  function handleSwitchToSignInTab() {
    if (isBusy) return;
    onInteractionStart?.();
    setActiveTab('signin');
    setSwitchToSignInOffer(false);
    setErrorMessage(null);
    setSuccessNotice(null);
    if (focusTimerRef.current !== null) {
      clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = setTimeout(() => {
      focusTimerRef.current = null;
      authSubmitBtnRef.current?.focus();
    }, 0);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (isBusy) return;
    onInteractionStart?.();
    setErrorMessage(null);
    setSuccessNotice(null);
    setSwitchToSignInOffer(false);
    const submitEpoch = resetEpochRef.current;

    if (isSignUp) {
      if (passwordInput.length < 14) {
        setErrorMessage(t.settingsPasswordTooShortError);
        return;
      }
      setAuthBusy(true);
      try {
        const linked = await onLinkEmailAccount(emailInput, passwordInput, {
          strictCreateOnly: true,
        });
        if (resetEpochRef.current !== submitEpoch) return;
        if (mountedRef.current) {
          setEmailInput('');
          setPasswordInput('');
          setShowPassword(false);
        }
        await onCreateSuccess?.(linked);
      } catch (err: unknown) {
        if (!mountedRef.current || resetEpochRef.current !== submitEpoch) return;
        if (isEmailAlreadyInUseError(err)) {
          setSwitchToSignInOffer(true);
        }
        setErrorMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
      } finally {
        if (mountedRef.current) {
          setAuthBusy(false);
        }
      }
      return;
    }

    if (!emailInput.trim() || !passwordInput) {
      return;
    }

    setAuthBusy(true);
    try {
      const outcome = await onSignInEmailAccount(emailInput, passwordInput);
      if (resetEpochRef.current !== submitEpoch) return;
      if (mountedRef.current) {
        setEmailInput('');
        setPasswordInput('');
        setShowPassword(false);
      }
      await onSignInSuccess?.(outcome);
    } catch (err: unknown) {
      if (!mountedRef.current || resetEpochRef.current !== submitEpoch) return;
      setErrorMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      if (mountedRef.current) {
        setAuthBusy(false);
      }
    }
  }

  async function handleSendPasswordReset() {
    if (isBusy) return;
    onInteractionStart?.();
    setErrorMessage(null);
    setSuccessNotice(null);
    const trimmed = emailInput.trim();
    if (!trimmed) {
      setErrorMessage(t.settingsResetPasswordEmailRequired);
      return;
    }
    const resetEpoch = resetEpochRef.current;
    setResetBusy(true);
    try {
      await onSendPasswordReset(trimmed);
      if (!mountedRef.current || resetEpochRef.current !== resetEpoch) return;
      setSuccessNotice(t.settingsResetPasswordSentNotice);
    } catch (err: unknown) {
      if (!mountedRef.current || resetEpochRef.current !== resetEpoch) return;
      setErrorMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      if (mountedRef.current) {
        setResetBusy(false);
      }
    }
  }

  const signInOption = {
    value: 'signin' as const,
    id: signInTabId,
    label: uxs.authTabSignIn,
    testId: 'auth-tab-signin',
    disabled: isBusy,
    ...(activeTab === 'signin' ? { ariaControls: signInPanelId } : {}),
  };

  const createOption = {
    value: 'create' as const,
    id: createTabId,
    label: uxs.authTabCreateAccount,
    testId: 'auth-tab-create',
    disabled: isBusy,
    ...(activeTab === 'create' ? { ariaControls: createPanelId } : {}),
  };

  const tabOptions =
    tabOrder === 'create-first' ? [createOption, signInOption] : [signInOption, createOption];

  const passwordToggleLabel = showPassword ? uxs.authHidePasswordAria : uxs.authShowPasswordAria;

  return (
    <div className="space-y-3">
      <SegmentedControl<InlineAuthTab>
        role="tablist"
        columns={2}
        ariaLabel={uxs.authTablistAriaLabel}
        value={activeTab}
        onChange={handleTabChange}
        options={tabOptions}
      />

      <form
        id={isSignUp ? createPanelId : signInPanelId}
        role="tabpanel"
        aria-labelledby={isSignUp ? createTabId : signInTabId}
        data-rm-unsaved-draft={isDirty ? 'true' : undefined}
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-2.5"
      >
        {activeDescription && (
          <p className="text-xs text-[var(--rm-muted)] break-words">{activeDescription}</p>
        )}

        <div>
          <label htmlFor={emailInputId} className="block text-sm font-medium mb-1">
            {t.settingsEmailInputLabel}
          </label>
          <input
            id={emailInputId}
            data-testid="account-email-input"
            type="email"
            autoComplete="username"
            required
            disabled={isBusy}
            value={emailInput}
            onChange={(e) => {
              setEmailInput(e.target.value);
              setSwitchToSignInOffer(false);
            }}
            placeholder={t.settingsEmailPlaceholder}
            className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base disabled:opacity-60"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={passwordInputId} className="block text-sm font-medium">
            {isSignUp ? t.settingsPasswordInputLabel : signInPasswordLabel}
          </label>
          <div className="flex items-stretch gap-1.5">
            <input
              id={passwordInputId}
              data-testid="account-password-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              minLength={isSignUp ? 14 : undefined}
              maxLength={4096}
              required
              disabled={isBusy}
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base disabled:opacity-60"
            />
            <button
              type="button"
              aria-label={passwordToggleLabel}
              title={passwordToggleLabel}
              disabled={isBusy}
              data-testid="auth-password-visibility-btn"
              onClick={() => setShowPassword((v) => !v)}
              className="min-h-[44px] min-w-[44px] px-2.5 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] inline-flex items-center justify-center shrink-0 enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
            >
              {showPassword ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-4 h-4"
                >
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                  <path d="m1 1 22 22" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-4 h-4"
                >
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>

          {isSignUp && (
            <div
              data-testid="auth-password-length-cue"
              className={`text-xs font-semibold flex items-center gap-1.5 ${
                passwordInput.length >= 14 ? 'text-[var(--rm-pos)]' : 'text-[var(--rm-muted)]'
              }`}
            >
              {passwordInput.length >= 14 ? (
                <CheckIcon className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0"
                >
                  <circle cx="10" cy="10" r="6.5" />
                </svg>
              )}
              <span>
                {passwordInput.length >= 14
                  ? uxs.authPasswordLengthMet(passwordInput.length)
                  : uxs.authPasswordLengthProgress(passwordInput.length)}
              </span>
            </div>
          )}
        </div>

        {switchToSignInOffer && isSignUp && (
          <div
            role="region"
            aria-label={uxs.authTabSignIn}
            data-testid="auth-switch-to-signin-callout"
            className="p-3 rounded border border-l-4 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] space-y-2"
          >
            <p className="text-xs font-semibold break-words">{uxs.authSwitchToSignInCallout}</p>
            <Button
              variant="primary"
              size="sm"
              disabled={isBusy}
              data-testid="auth-switch-to-signin-btn"
              onClick={handleSwitchToSignInTab}
            >
              {uxs.authSwitchToSignInBtn}
            </Button>
          </div>
        )}

        <div className={fullWidthSubmit ? 'space-y-2 pt-0.5' : 'flex flex-wrap gap-2 pt-0.5'}>
          <Button
            ref={authSubmitBtnRef}
            type="submit"
            variant="primary"
            fullWidth={fullWidthSubmit}
            busy={authBusy}
            disabled={resetBusy || disabled}
            busyLabel={isSignUp ? uxs.authCreatingBtn : uxs.authSigningInBtn}
            data-testid="auth-email-submit-btn"
          >
            {isSignUp ? uxs.authCreateSubmitBtn : uxs.authSignInSubmitBtn}
          </Button>
          {!isSignUp && (
            <Button
              variant="subtle"
              size="sm"
              fullWidth={fullWidthSubmit}
              busy={resetBusy}
              disabled={authBusy || disabled}
              data-testid="reset-password-btn"
              onClick={() => void handleSendPasswordReset()}
            >
              {t.settingsResetPasswordBtn}
            </Button>
          )}
          {onCancel && (
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              data-testid="close-email-auth-btn"
              onClick={() => {
                setSwitchToSignInOffer(false);
                setErrorMessage(null);
                setSuccessNotice(null);
                onCancel();
              }}
            >
              {t.homeCancel}
            </Button>
          )}
        </div>
      </form>

      {errorMessage && (
        <Callout variant="danger" data-testid="account-auth-error">
          {errorMessage}
        </Callout>
      )}
      {successNotice && (
        <p
          role="status"
          data-testid="account-auth-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{successNotice}</span>
        </p>
      )}
    </div>
  );
}
