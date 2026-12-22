import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InlineAuthForm } from '../components/auth/InlineAuthForm';
import { I18nProvider } from '../i18n/I18nContext';
import { SyncEngineError, type SyncAccountStatus } from '../sync/types';

const VERIFIED_ACCOUNT: SyncAccountStatus = {
  uid: 'uid_verified_user',
  isAnonymous: false,
  linkedProvider: 'email',
  displayName: 'Petra',
  email: 'user@example.com',
  emailVerified: true,
};

function renderAuthForm(
  props: Partial<React.ComponentProps<typeof InlineAuthForm>> = {},
  locale: 'sk' | 'cs' | 'en' = 'sk',
) {
  const onLinkEmailAccount = vi.fn().mockResolvedValue(VERIFIED_ACCOUNT);
  const onSignInEmailAccount = vi.fn().mockResolvedValue({
    account: VERIFIED_ACCOUNT,
    requiresMergeDecision: false,
  });
  const onSendPasswordReset = vi.fn().mockResolvedValue(undefined);
  const onCreateSuccess = vi.fn();
  const onSignInSuccess = vi.fn();

  const view = render(
    <I18nProvider initialLocale={locale}>
      <InlineAuthForm
        installBrandName="RozdelMúdro"
        onLinkEmailAccount={onLinkEmailAccount}
        onSignInEmailAccount={onSignInEmailAccount}
        onSendPasswordReset={onSendPasswordReset}
        onCreateSuccess={onCreateSuccess}
        onSignInSuccess={onSignInSuccess}
        {...props}
      />
    </I18nProvider>,
  );

  return {
    ...view,
    onLinkEmailAccount,
    onSignInEmailAccount,
    onSendPasswordReset,
    onCreateSuccess,
    onSignInSuccess,
  };
}

describe('InlineAuthForm (Shared Email-Only Auth Component)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('uses unique useId() attributes by default and supports compatAccountIds for Profile', () => {
    const noopLink = vi.fn().mockResolvedValue(VERIFIED_ACCOUNT);
    const noopSignIn = vi.fn().mockResolvedValue({
      account: VERIFIED_ACCOUNT,
      requiresMergeDecision: false,
    });
    const noopReset = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <I18nProvider initialLocale="sk">
        <div>
          <InlineAuthForm
            installBrandName="RozdelMúdro"
            onLinkEmailAccount={noopLink}
            onSignInEmailAccount={noopSignIn}
            onSendPasswordReset={noopReset}
          />
          <InlineAuthForm
            installBrandName="RozdelMúdro"
            onLinkEmailAccount={noopLink}
            onSignInEmailAccount={noopSignIn}
            onSendPasswordReset={noopReset}
          />
        </div>
      </I18nProvider>,
    );

    const emailInputs = screen.getAllByTestId('account-email-input');
    expect(emailInputs).toHaveLength(2);
    expect(emailInputs[0]!.id).toBeTruthy();
    expect(emailInputs[1]!.id).toBeTruthy();
    expect(emailInputs[0]!.id).not.toBe(emailInputs[1]!.id);
    expect(emailInputs[0]!.id).not.toBe('account-email-input');

    rerender(
      <I18nProvider initialLocale="sk">
        <InlineAuthForm
          installBrandName="RozdelMúdro"
          compatAccountIds
          onLinkEmailAccount={noopLink}
          onSignInEmailAccount={noopSignIn}
          onSendPasswordReset={noopReset}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('account-email-input').id).toBe('account-email-input');
    expect(screen.getByTestId('account-password-input').id).toBe('account-password-input');
    expect(screen.getByTestId('auth-tab-signin').id).toBe('auth-tab-signin');
    expect(screen.getByTestId('auth-tab-create').id).toBe('auth-tab-create');
  });

  it('marks data-rm-unsaved-draft="true" while dirty and clears it on resetTrigger (wipeEventCount) or submit', async () => {
    const { rerender, onSignInEmailAccount } = renderAuthForm({ resetTrigger: 2 });

    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();

    const emailInput = screen.getByTestId('account-email-input') as HTMLInputElement;
    const passwordInput = screen.getByTestId('account-password-input') as HTMLInputElement;

    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    fireEvent.change(passwordInput, { target: { value: 'secret-passphrase' } });
    fireEvent.click(screen.getByTestId('auth-password-visibility-btn'));
    expect(passwordInput.type).toBe('text');

    // Trigger wipe reset (2 -> 3) -> clears email, password, password visibility, and unsaved-draft attribute
    rerender(
      <I18nProvider initialLocale="sk">
        <InlineAuthForm
          installBrandName="RozdelMúdro"
          resetTrigger={3}
          onLinkEmailAccount={vi.fn().mockResolvedValue(VERIFIED_ACCOUNT)}
          onSignInEmailAccount={onSignInEmailAccount}
          onSendPasswordReset={vi.fn().mockResolvedValue(undefined)}
        />
      </I18nProvider>,
    );

    expect(emailInput.value).toBe('');
    expect(passwordInput.value).toBe('');
    expect(passwordInput.type).toBe('password');
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();

    // Typing again marks dirty; successful submit clears dirty flag
    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'valid-pass' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    fireEvent.submit(emailInput.closest('form')!);
    await waitFor(() => {
      expect(onSignInEmailAccount).toHaveBeenCalledWith('user@example.com', 'valid-pass');
      expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();
    });
  });

  it('uses localized dynamic aria-label on password toggle without aria-pressed', () => {
    renderAuthForm({}, 'en');

    const passwordInput = screen.getByTestId('account-password-input') as HTMLInputElement;
    const toggleBtn = screen.getByTestId('auth-password-visibility-btn');

    expect(passwordInput.type).toBe('password');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Show password');
    expect(toggleBtn).not.toHaveAttribute('aria-pressed');

    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe('text');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Hide password');
    expect(toggleBtn).not.toHaveAttribute('aria-pressed');
  });

  it('enforces minLength=14, autocomplete=new-password, strictCreateOnly=true, and tabOrder=create-first on Sign up', async () => {
    const { onLinkEmailAccount, onCreateSuccess } = renderAuthForm({
      defaultTab: 'create',
      tabOrder: 'create-first',
    });

    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('data-testid', 'auth-tab-create');
    expect(tabs[1]).toHaveAttribute('data-testid', 'auth-tab-signin');

    const emailInput = screen.getByTestId('account-email-input') as HTMLInputElement;
    const passwordInput = screen.getByTestId('account-password-input') as HTMLInputElement;

    expect(passwordInput).toHaveAttribute('minlength', '14');
    expect(passwordInput).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.queryByTestId('reset-password-btn')).not.toBeInTheDocument();

    // Short password rejected client-side before calling onLinkEmailAccount
    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'short123' } });
    fireEvent.submit(emailInput.closest('form')!);

    expect(await screen.findByTestId('account-auth-error')).toBeInTheDocument();
    expect(onLinkEmailAccount).not.toHaveBeenCalled();

    // Switching to signin removes minLength and flips autocomplete to current-password
    fireEvent.click(screen.getByTestId('auth-tab-signin'));
    expect(passwordInput).not.toHaveAttribute('minlength');
    expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByTestId('reset-password-btn')).toBeInTheDocument();

    // Switch back to create and submit valid 14+ password
    fireEvent.click(screen.getByTestId('auth-tab-create'));
    fireEvent.change(passwordInput, { target: { value: 'fourteen-char-valid-pass' } });
    fireEvent.submit(emailInput.closest('form')!);

    await waitFor(() => {
      expect(onLinkEmailAccount).toHaveBeenCalledWith(
        'user@example.com',
        'fourteen-char-valid-pass',
        { strictCreateOnly: true },
      );
      expect(onCreateSuccess).toHaveBeenCalledWith(VERIFIED_ACCOUNT);
    });
  });

  it('offers 1-tap switch to sign-in on EMAIL_ALREADY_IN_USE preserving inputs and focusing submit', async () => {
    const onLinkEmailAccount = vi
      .fn()
      .mockRejectedValue(new SyncEngineError('EMAIL_ALREADY_IN_USE', 'Already in use'));
    renderAuthForm({
      defaultTab: 'create',
      onLinkEmailAccount,
    });

    const emailInput = screen.getByTestId('account-email-input') as HTMLInputElement;
    const passwordInput = screen.getByTestId('account-password-input') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'user@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'fourteen-char-valid-pass' } });
    fireEvent.submit(emailInput.closest('form')!);

    expect(await screen.findByTestId('auth-switch-to-signin-callout')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auth-switch-to-signin-btn'));

    expect(screen.getByTestId('auth-tab-signin')).toHaveAttribute('aria-selected', 'true');
    expect(emailInput.value).toBe('user@example.com');
    expect(passwordInput.value).toBe('fourteen-char-valid-pass');
    expect(screen.queryByTestId('auth-switch-to-signin-callout')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('auth-email-submit-btn'));
    });
  });

  it('locks Forgot Password with resetBusy during in-flight reset and enforces 44px touch target', async () => {
    let resolveReset: (() => void) | null = null;
    const onSendPasswordReset = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveReset = resolve;
        }),
    );

    renderAuthForm({ onSendPasswordReset }, 'sk');

    const resetBtn = screen.getByTestId('reset-password-btn');
    expect(resetBtn.className).toContain('min-h-[44px]');
    expect(resetBtn.className).toContain('min-w-[44px]');

    // Empty email -> validation error without invoking callback
    fireEvent.click(resetBtn);
    expect(await screen.findByTestId('account-auth-error')).toBeInTheDocument();
    expect(onSendPasswordReset).not.toHaveBeenCalled();

    // Valid email -> enters resetBusy lock, blocks duplicate clicks & submit
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: '  user@example.com  ' },
    });
    fireEvent.click(resetBtn);

    expect(onSendPasswordReset).toHaveBeenCalledTimes(1);
    expect(onSendPasswordReset).toHaveBeenCalledWith('user@example.com');
    expect(resetBtn).not.toBeDisabled();
    expect(resetBtn).toHaveAttribute('aria-disabled', 'true');
    expect(resetBtn).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('auth-email-submit-btn')).toBeDisabled();

    // Duplicate click ignored while busy
    fireEvent.click(resetBtn);
    expect(onSendPasswordReset).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveReset?.();
    });

    expect(await screen.findByTestId('account-auth-notice')).toBeInTheDocument();
    expect(resetBtn).not.toBeDisabled();
    expect(resetBtn).not.toHaveAttribute('aria-disabled', 'true');
    expect(resetBtn).not.toHaveAttribute('aria-busy', 'true');
  });

  it('hides completely when hideWhenPendingTransfer is true', () => {
    const { container } = renderAuthForm({ hideWhenPendingTransfer: true });
    expect(container.firstChild).toBeNull();
  });

  it('still invokes onSignInSuccess when parent unmounts the form during async sign-in', async () => {
    let resolveSignIn: ((v: { account: SyncAccountStatus; requiresMergeDecision: boolean }) => void) | null =
      null;
    const onSignInEmailAccount = vi.fn(
      () =>
        new Promise<{ account: SyncAccountStatus; requiresMergeDecision: boolean }>((resolve) => {
          resolveSignIn = resolve;
        }),
    );
    const { unmount, onSignInSuccess } = renderAuthForm({ onSignInEmailAccount });

    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'valid-pass' },
    });
    fireEvent.submit(screen.getByTestId('account-email-input').closest('form')!);

    // Parent flips account.isAnonymous=false -> unmounts InlineAuthForm before promise resolves
    unmount();

    await act(async () => {
      resolveSignIn?.({ account: VERIFIED_ACCOUNT, requiresMergeDecision: false });
    });

    expect(onSignInSuccess).toHaveBeenCalledWith({
      account: VERIFIED_ACCOUNT,
      requiresMergeDecision: false,
    });
  });
});
