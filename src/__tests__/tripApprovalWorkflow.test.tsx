import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App, parseServiceWorkerDeepLinkMessage } from '../App';
import { I18nProvider } from '../i18n/I18nContext';
import { isValidNotificationDeepLink, sanitizePushDeepLink } from '../sw';
import {
  closeLocalRepositoryDb,
  createLocalRepository,
  markLocalAuthSimEmailClicked,
} from '../sync/localRepository';
import { SyncProvider } from '../sync/SyncContext';
import { ThemeProvider } from '../theme/ThemeContext';

describe('Invite-Only 4-Stage Trip Creation + Verified Email + Platform Admin Review', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = '#/';
    await closeLocalRepositoryDb();
  });

  it('guides non-admin users through Stage 1 -> Stage 2a -> Stage 2b -> Stage 3 (+ 2-request cap), lets Platform Admin review with 2-step reject & approve, and guides approved owner to invite friends in 1 tap', async () => {
    const adminRepo = createLocalRepository({
      uidOverride: 'uid_platform_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });

    const strangerRepo = createLocalRepository({
      uidOverride: 'uid_stranger',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });

    // --- 1. Zero-trip stranger lands on W1 Welcome Landing -> Demo Trip -> non-bait exit ---
    const strangerRender = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={strangerRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();
    expect(screen.getByTestId('landing-invite-only-note')).toHaveTextContent('pozývací odkaz');

    // Opening Demo Trip from W1 offers non-bait Back to welcome + Have invite link CTAs (never "+ Create your own trip")
    fireEvent.click(screen.getByTestId('open-demo-trip-card'));
    expect(await screen.findByTestId('demo-readonly-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('demo-create-own-trip-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('demo-open-paste-invite-btn')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('demo-exit-to-welcome-btn'));
    expect(await screen.findByTestId('welcome-landing-view')).toBeInTheDocument();

    // Exiting Demo via "Mám pozývací odkaz" returns to W1 with Paste Invite form expanded
    fireEvent.click(screen.getByTestId('open-demo-trip-card'));
    fireEvent.click(await screen.findByTestId('demo-open-paste-invite-btn'));
    expect(await screen.findByTestId('paste-invite-form')).toBeInTheDocument();

    strangerRender.unmount();
    cleanup();

    // --- 2. Platform Admin creates an initial trip and invites uid_member ---
    const seedTrip = await adminRepo.createTrip({
      name: 'Lyžovačka Tatry',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });

    const memberRepo = createLocalRepository({
      uidOverride: 'uid_member',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });

    const preview = await memberRepo.previewInvite(seedTrip.trip.id, seedTrip.inviteSecret);
    const martinSlot = preview.members.find((m) => m.nickname === 'Martin')!;
    await memberRepo.joinTrip({
      tripId: seedTrip.trip.id,
      inviteSecret: seedTrip.inviteSecret,
      memberId: martinSlot.id,
    });

    // --- 3. Stage 2a: Member of >= 1 real trip, still anonymous -> Link Email checklist ---
    const memberRender = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={memberRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByText('Lyžovačka Tatry')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('toggle-create-trip'));
    expect(await screen.findByTestId('create-trip-stage-link-email')).toBeInTheDocument();

    // Clicking "Prepojiť e-mail v Účte →" opens Account with email form expanded
    fireEvent.click(screen.getByTestId('stage-link-email-btn'));
    expect(await screen.findByTestId('account-settings-view')).toBeInTheDocument();

    const emailInput = (await screen.findByLabelText(/E-mail/i)) as HTMLInputElement;
    const passwordInput = screen.getByLabelText(/Heslo/i, {
      selector: 'input',
    }) as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'martin@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'velmi-bezpecne-heslo-14' } });
    fireEvent.submit(emailInput.closest('form')!);

    // Account shows awaiting-verification warning box + inline "← Pokračovať k žiadosti o výlet" CTA
    expect(await screen.findByTestId('account-email-unverified-box')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('account-continue-to-trip-request-btn'));

    // Lands straight back on Home with Stage 2b (Verify Email) open
    expect(await screen.findByTestId('create-trip-stage-verify-email')).toBeInTheDocument();

    // Checking BEFORE clicking email link shows unverified error
    fireEvent.click(screen.getByTestId('stage-check-email-verified-btn'));
    expect(await screen.findByTestId('stage-verify-error')).toBeInTheDocument();

    // Simulate clicking email verification link in inbox -> Check again -> transitions to Stage 3 with success notice!
    markLocalAuthSimEmailClicked('uid_member');
    fireEvent.click(screen.getByTestId('stage-check-email-verified-btn'));
    expect(await screen.findByTestId('request-trip-admin-note')).toBeInTheDocument();
    expect(screen.getByTestId('stage-verify-notice')).toBeInTheDocument();

    // --- 4. Stage 3: Submit 2 Pending Trip Requests + verify proactive 2-request cap card ---
    fireEvent.change(document.getElementById('trip-name-input')!, {
      target: { value: 'Chata Orava' },
    });
    fireEvent.change(document.getElementById('trip-creator-input')!, {
      target: { value: 'Martin' },
    });
    fireEvent.change(document.getElementById('trip-members-input')!, {
      target: { value: 'Eva, Filip' },
    });
    fireEvent.click(screen.getByTestId('submit-create-trip'));

    expect(await screen.findByTestId('trip-request-submitted-notice')).toBeInTheDocument();
    expect(await screen.findByTestId('my-pending-trip-requests')).toBeInTheDocument();
    expect(screen.getByText('Chata Orava')).toBeInTheDocument();

    // Submit a 2nd request
    fireEvent.click(screen.getByTestId('toggle-create-trip'));
    fireEvent.change(document.getElementById('trip-name-input')!, {
      target: { value: 'Dočasný Výlet' },
    });
    fireEvent.click(screen.getByTestId('submit-create-trip'));
    await waitFor(() => {
      expect(screen.getByText('Dočasný Výlet')).toBeInTheDocument();
    });

    // Opening "+ Nový výlet" with 2 open pending requests proactively shows the cap card instead of a blank form
    fireEvent.click(screen.getByTestId('toggle-create-trip'));
    expect(await screen.findByTestId('create-trip-stage-cap-reached')).toBeInTheDocument();

    // Cancel "Dočasný Výlet" via 2-step InlineConfirm -> cap is released -> submit "Výlet Na Zamietnutie"
    const myReqs = await memberRepo.listMyTripRequests!();
    const tempReq = myReqs.find((r) => r.tripName === 'Dočasný Výlet')!;
    fireEvent.click(screen.getByTestId(`cancel-my-trip-request-${tempReq.id}`));
    fireEvent.click(await screen.findByTestId(`confirm-cancel-my-trip-request-${tempReq.id}`));
    await waitFor(() => {
      expect(screen.queryByText('Dočasný Výlet')).not.toBeInTheDocument();
    });

    // Form now appears again because open pending count dropped to 1
    expect(await screen.findByTestId('create-trip-form')).toBeInTheDocument();
    fireEvent.change(document.getElementById('trip-name-input')!, {
      target: { value: 'Výlet Na Zamietnutie' },
    });
    fireEvent.click(screen.getByTestId('submit-create-trip'));
    await waitFor(() => {
      expect(screen.getByText('Výlet Na Zamietnutie')).toBeInTheDocument();
    });

    memberRender.unmount();
    cleanup();

    // --- 5. Platform Admin reviews: 2-step Reject on "Výlet Na Zamietnutie" + Approve on "Chata Orava" ---
    const adminRender = render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={adminRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    const inboxHeaderBtn = await screen.findByTestId('header-inbox-btn');
    expect(await screen.findByTestId('header-inbox-btn-badge')).toHaveTextContent('2');
    fireEvent.click(inboxHeaderBtn);

    expect(await screen.findByTestId('inbox-pinned-admin-section')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('inbox-open-admin-queue-btn'));

    expect(await screen.findByTestId('platform-admin-requests-card')).toBeInTheDocument();
    const adminListed = (await adminRepo.listAdminTripRequests!()).requests;
    const oravaReq = adminListed.find((r) => r.tripName === 'Chata Orava')!;
    const rejectTargetReq = adminListed.find((r) => r.tripName === 'Výlet Na Zamietnutie')!;
    expect(screen.getByTestId(`admin-request-email-${oravaReq.id}`)).toHaveTextContent(
      'martin@example.com',
    );

    // 2-step inline reject confirmation prevents accidental thumb slips
    fireEvent.click(screen.getByTestId(`admin-reject-request-${rejectTargetReq.id}`));
    expect(
      await screen.findByTestId(`admin-confirm-reject-box-${rejectTargetReq.id}`),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`admin-cancel-reject-btn-${rejectTargetReq.id}`));
    expect(
      screen.queryByTestId(`admin-confirm-reject-box-${rejectTargetReq.id}`),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`admin-reject-request-${rejectTargetReq.id}`));
    fireEvent.click(await screen.findByTestId(`admin-confirm-reject-btn-${rejectTargetReq.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId(`admin-request-card-${rejectTargetReq.id}`)).not.toBeInTheDocument();
    });

    // Approve "Chata Orava"
    fireEvent.click(screen.getByTestId(`admin-approve-request-${oravaReq.id}`));
    expect(await screen.findByTestId('admin-review-notice')).toBeInTheDocument();
    expect(await screen.findByTestId('admin-requests-empty')).toBeInTheDocument();

    // Platform Admin is NOT added to "Chata Orava"
    fireEvent.click(screen.getByTestId('account-back-btn'));
    expect(screen.queryByText('Chata Orava')).not.toBeInTheDocument();

    adminRender.unmount();
    cleanup();

    // --- 6. Approved requester sees declined badge + opens "Chata Orava" -> Empty Invite Callout -> 1-tap invite link ---
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={memberRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    // Declined request shows on Home and can be dismissed
    expect(await screen.findByText('Výlet Na Zamietnutie')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`cancel-my-trip-request-${rejectTargetReq.id}`));
    await waitFor(() => {
      expect(screen.queryByText('Výlet Na Zamietnutie')).not.toBeInTheDocument();
    });

    const approvedTripBtn = await screen.findByText('Chata Orava');
    fireEvent.click(approvedTripBtn);

    // Empty newly-approved trip surfaces an Invite Friends callout right in ExpensesView
    expect(await screen.findByTestId('empty-trip-invite-callout')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('empty-state-invite-friends-btn'));

    // Lands straight on Výlet tab where 1-tap generate creates the link with positive copy
    const generateBtn = await screen.findByTestId('generate-initial-invite-link');
    fireEvent.click(generateBtn);

    const inviteInput = (await screen.findByTestId('settings-invite-url')) as HTMLInputElement;
    expect(inviteInput.value).toContain('#/t/');
    expect(inviteInput.value).toContain('?k=');
    expect(
      await screen.findByText('Pozývací odkaz je pripravený na zdieľanie.'),
    ).toBeInTheDocument();
  });

  it('routes #/account push deep links in both SW helpers and cold-window hash startup', async () => {
    expect(isValidNotificationDeepLink('#/account')).toBe(true);
    expect(sanitizePushDeepLink('#/account')).toBe('#/account');
    expect(
      parseServiceWorkerDeepLinkMessage({
        type: 'RM_NAVIGATE_DEEP_LINK',
        deepLink: '#/account',
      }),
    ).toEqual({
      kind: 'account',
      deepLink: '#/account',
    });

    const adminRepo = createLocalRepository({
      uidOverride: 'uid_platform_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_platform_owner'],
    });
    window.location.hash = '#/account';

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={adminRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('platform-admin-requests-card')).toBeInTheDocument();
  });
});
