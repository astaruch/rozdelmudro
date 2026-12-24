import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { InviteJoinView } from '../components/InviteJoinView';
import { FeatureFlagsProvider } from '../flags';
import type { Locale } from '../domain/types';
import { I18nProvider } from '../i18n/I18nContext';
import { TRANSLATIONS } from '../i18n/translations';
import { enqueueOutboxMutation, wipeAllLocalData } from '../storage';
import { savePendingExpenseDeepLink } from '../sync/hashRouter';
import { closeLocalRepositoryDb, createLocalRepository } from '../sync/localRepository';
import { JOIN_TRIP_TIMEOUT_MS, SyncProvider } from '../sync/SyncContext';
import { SyncEngineError, type PreviewInviteMember, type TripRepository } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

function makeFirebaseMockRepo(
  overrides: Partial<TripRepository> = {},
): TripRepository {
  const base = createLocalRepository({ uidOverride: 'uid_step2_mock' });
  return {
    ...base,
    mode: 'firebase',
    ...overrides,
  };
}

function renderWithApp(repo: TripRepository, locale: Locale = 'sk') {
  return render(
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <SyncProvider repository={repo}>
          <App />
        </SyncProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

function renderInviteOnly(
  repo: TripRepository,
  props: { isUpdatingApp?: boolean; onJoined?: () => void } = {},
  locale: Locale = 'sk',
) {
  const onJoined = props.onJoined ?? vi.fn();
  const utils = render(
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <SyncProvider repository={repo}>
          <FeatureFlagsProvider
            repository={repo}
            initialRemoteConfig={{
              revision: 1,
              updatedAtIso: null,
              allowUrlOverrides: true,
              flags: { guestMode: true, christmasSnow: false },
            }}
          >
            <InviteJoinView isUpdatingApp={props.isUpdatingApp} onJoined={onJoined} />
          </FeatureFlagsProvider>
        </SyncProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
  return { ...utils, onJoined };
}

describe('Branch 2 Slice 2E-1 — Invite Step 2 Redesign (isClaimedByMe, D6-A, M1, C1, D2-A M2)', () => {
  afterEach(async () => {
    await closeLocalRepositoryDb();
    await wipeAllLocalData();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('renders standalone 1-tap isClaimedByMe card (hiding C1/M2), respects preview.isSettled, and enters already-joined trip via selectTrip + pendingExpenseId without calling joinTrip when trip is already in trips', async () => {
    const creatorRepo = createLocalRepository({ uidOverride: 'uid_creator_claimed' });
    const created = await creatorRepo.createTrip({
      name: 'Settled Dolomites',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra', 'Martin'],
    });
    await creatorRepo.setTripSettled(created.trip.id, true);
    const joinSpy = vi.spyOn(creatorRepo, 'joinTrip');

    renderWithApp(creatorRepo, 'sk');

    // Wait for warm Home with already-loaded trips, then paste invite link to the same trip
    expect(await screen.findByText('Settled Dolomites')).toBeInTheDocument();
    savePendingExpenseDeepLink(created.trip.id, 'exp_deep_123');
    fireEvent.click(screen.getByTestId('toggle-paste-invite'));
    fireEvent.change(screen.getByTestId('paste-invite-input'), {
      target: {
        value: `https://example.org/#/t/${created.trip.id}?k=${encodeURIComponent(created.inviteSecret)}`,
      },
    });
    fireEvent.click(screen.getByTestId('submit-paste-invite'));

    expect(await screen.findByTestId('invite-already-joined-card')).toBeInTheDocument();
    expect(screen.getByTestId('invite-already-joined-callout')).toHaveTextContent(
      'V tomto výlete ste už pripojení ako Adam',
    );
    expect(screen.getByText(TRANSLATIONS.sk.tripSettledBadge)).toBeInTheDocument();
    expect(screen.queryByTestId('invite-roster-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('invite-taken-members-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('invite-new-member-toggle')).not.toBeInTheDocument();

    // Claimed guest sees "Nie ste Adam?" D6-A escape hatch
    expect(screen.getByTestId('invite-switch-account-btn')).toHaveTextContent('Nie ste Adam?');

    // 1-tap Open Trip enters trip directly via selectTrip without extra joinTrip call
    fireEvent.click(screen.getByTestId('invite-open-trip-btn'));
    expect(await screen.findByTestId('expenses-view')).toBeInTheDocument();
    expect(joinSpy).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('pendingExpenseId')).toBeNull();
  });

  it('supports D6-A inline 2-step wipe confirmation with focus safety, isUpdatingApp lock, and partial-wipe warning retry/dismiss', async () => {
    let signedIn = true;
    let wipeCount = 0;
    let resolveFirstWipe: (() => void) | null = null;

    const previewMembers: PreviewInviteMember[] = [
      { id: 'm1', nickname: 'Adam', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'm2', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
    ];

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: signedIn ? 'uid_alice_d6a' : '',
        isAnonymous: !signedIn,
        linkedProvider: signedIn ? ('email' as const) : null,
        displayName: signedIn ? 'Alice' : '',
        email: signedIn ? 'alice@example.com' : null,
        emailVerified: signedIn,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_d6a_1',
        tripName: 'Taliansko 2026',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: previewMembers,
      })),
      wipeAndSignOut: vi.fn(async () => {
        wipeCount += 1;
        if (wipeCount === 1) {
          await new Promise<void>((resolve) => {
            resolveFirstWipe = resolve;
          });
        }
        signedIn = false;
        return {
          fullyCleared: wipeCount >= 2,
          remainingDbNames: wipeCount >= 2 ? [] : ['rozdelmudro_local_v1'],
        };
      }),
    });

    window.history.replaceState(null, '', '/#/t/trip_d6a_1?k=secret_d6a_1234567890');

    const { rerender } = renderInviteOnly(repo, { isUpdatingApp: true }, 'sk');

    // Switch account trigger is disabled while isUpdatingApp=true
    const switchBtn = await screen.findByTestId('invite-switch-account-btn');
    expect(switchBtn).toHaveTextContent('Zmeniť účet');
    expect(switchBtn).toBeDisabled();

    // Re-render with isUpdatingApp=false -> trigger unlocks
    rerender(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <InviteJoinView isUpdatingApp={false} onJoined={vi.fn()} />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    const enabledSwitchBtn = screen.getByTestId('invite-switch-account-btn');
    expect(enabledSwitchBtn).not.toBeDisabled();
    fireEvent.click(enabledSwitchBtn);

    // Inline confirmation opens with Cancel focused for safety; Cancel returns focus to trigger
    const cancelBtn = await screen.findByTestId('invite-switch-cancel-btn');
    expect(document.activeElement).toBe(cancelBtn);
    fireEvent.click(cancelBtn);
    expect(screen.queryByTestId('invite-switch-confirm-box')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('invite-switch-account-btn'));
    });

    // Confirm wipe -> shows switching-account busy card while wipe is in flight
    fireEvent.click(screen.getByTestId('invite-switch-account-btn'));
    fireEvent.click(await screen.findByTestId('invite-switch-confirm-btn'));

    expect(await screen.findByTestId('invite-switching-account-card')).toBeInTheDocument();
    await waitFor(() => {
      expect(resolveFirstWipe).not.toBeNull();
    });
    const finishFirstWipe = resolveFirstWipe as (() => void) | null;
    finishFirstWipe?.();

    // First attempt returns fullyCleared: false -> shows partial-wipe warning + Retry/Continue anyway
    expect(await screen.findByTestId('invite-switch-account-warning')).toBeInTheDocument();
    expect(screen.getByTestId('invite-switch-dismiss-btn')).toHaveTextContent('Pokračovať aj tak');
    expect(screen.getByTestId('invite-join-view')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/t/trip_d6a_1');

    // Retry succeeds cleanly and clears warning
    fireEvent.click(screen.getByTestId('invite-switch-retry-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('invite-switch-account-warning')).not.toBeInTheDocument();
    });
    expect(wipeCount).toBe(2);
  });

  it('enforces hardened C1 radio validation, M1 social proof, split diacritics-insensitive duplicate warnings, jump link (>8), and MEMBER_ALREADY_CLAIMED preview refresh', async () => {
    let claimCount = 0;
    let membersState: PreviewInviteMember[] = [
      { id: 't1', nickname: 'Adam', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 't2', nickname: 'Eva', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 't3', nickname: 'Marek', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'a1', nickname: 'Lukáš', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a2', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a3', nickname: 'Jana', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a4', nickname: 'Filip', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a5', nickname: 'Zuzka', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a6', nickname: 'Roman', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a7', nickname: 'Nina', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a8', nickname: 'Boris', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
      { id: 'a9', nickname: 'Karol', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
    ];

    const previewSpy = vi.fn(async () => ({
      tripId: 'trip_c1_big',
      tripName: 'Chorvátsko 2026',
      baseCurrency: 'EUR' as const,
      isSettled: false,
      members: membersState,
    }));

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_c1',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: previewSpy,
      joinTrip: vi.fn(async () => {
        claimCount += 1;
        // Simulate race condition where Petra got claimed by an account on another device
        membersState = membersState.map((m) =>
          m.id === 'a2' ? { ...m, isClaimed: true, isInUse: true, protectionMode: 'account' as const } : m,
        );
        throw new SyncEngineError('MEMBER_ALREADY_CLAIMED', 'Claimed by another device');
      }),
    });

    window.history.replaceState(null, '', '/#/t/trip_c1_big?k=secret_c1_1234567890');
    renderInviteOnly(repo, {}, 'sk');

    // Anonymous guest in cloud mode lands on Step 1 (S1-B) first -> advance as guest to Step 2
    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));

    // M1 social proof (3 taken: Adam, Eva a ešte 1 člen) & jump link (>8 available + taken)
    expect(await screen.findByTestId('invite-social-proof')).toHaveTextContent(
      'Vo výlete už sú: Adam, Eva a ešte 1 člen',
    );
    expect(screen.getByTestId('invite-jump-to-taken-link')).toBeInTheDocument();

    // No radio starts checked; submitting empty shows polite error & focuses first radio
    expect(screen.getByTestId('c1-member-radio-a1')).not.toBeChecked();
    expect(screen.getByTestId('invite-step2-submit-btn')).toHaveTextContent('Vyberte svoje meno');
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    expect(await screen.findByTestId('invite-select-required-error')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByTestId('c1-member-radio-a1'));

    // Select "+ Nie som v zozname", type diacritics-stripped available name "lukas" -> warns + 1-tap select
    fireEvent.click(screen.getByTestId('invite-new-member-toggle'));
    const customInput = await screen.findByTestId('invite-new-member-input');
    fireEvent.change(customInput, { target: { value: 'lukas' } });
    expect(customInput).toHaveAttribute('data-rm-unsaved-draft', 'true');
    expect(screen.getByTestId('invite-dup-available-warning')).toHaveTextContent('Lukáš');

    // Type taken name "adam" -> shows taken warning pointing to "Už vo výlete"
    fireEvent.change(customInput, { target: { value: 'adam' } });
    expect(screen.getByTestId('invite-dup-taken-warning')).toHaveTextContent('Už vo výlete');

    // Switch back to "lukas" and click 1-tap select -> selects Lukáš radio cleanly
    fireEvent.change(customInput, { target: { value: 'lukas' } });
    fireEvent.click(screen.getByTestId('invite-dup-select-btn'));
    expect(screen.getByTestId('c1-member-radio-a1')).toBeChecked();
    expect(screen.getByTestId('invite-step2-submit-btn')).toHaveTextContent('Pokračovať ako Lukáš');

    // Select Petra (a2), trigger MEMBER_ALREADY_CLAIMED -> refreshes preview & clears selection
    fireEvent.click(screen.getByTestId('invite-member-a2'));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    expect(await screen.findByTestId('invite-action-error')).toBeInTheDocument();
    expect(claimCount).toBe(1);
    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('invite-step2-submit-btn')).toHaveTextContent('Vyberte svoje meno');
    });
    // Petra moved into M2 taken list as a plain <li>
    expect(screen.getByTestId('invite-member-a2').tagName).toBe('LI');
  });

  it('auto-opens custom name input without "Voľné mená (0)" when 0 available members exist, sorts M2 locked-first with top-5 + Show all (N), and handles inline PIN unlock + error focus return', async () => {
    const members: PreviewInviteMember[] = [
      { id: 'u1', nickname: 'Adam', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'u2', nickname: 'Eva', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'l1', nickname: 'Martin', isClaimed: true, isLocked: true, isClaimedByMe: false, protectionMode: 'pin' as const, isInUse: true },
      { id: 'u3', nickname: 'Jana', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'l2', nickname: 'Petra', isClaimed: true, isLocked: true, isClaimedByMe: false, protectionMode: 'account_pin' as const, isInUse: true },
      { id: 'u4', nickname: 'Marek', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
      { id: 'u5', nickname: 'Filip', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account' as const, isInUse: true },
    ];

    const onJoined = vi.fn();
    const joinSpy = vi.fn(async (input: { memberId?: string; pin?: string }) => {
      if (input.pin !== '1234') {
        throw new SyncEngineError('INVALID_PIN', 'Wrong PIN');
      }
      return {
        tripId: 'trip_m2_zero_avail',
        tripName: 'Alpy 2027',
        memberId: input.memberId ?? 'l1',
        hydrated: true,
      };
    });

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_m2',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_m2_zero_avail',
        tripName: 'Alpy 2027',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members,
      })),
      getTripWorkspace: vi.fn(async () => ({
        trip: {
          id: 'trip_m2_zero_avail',
          name: 'Alpy 2027',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          adminUids: ['uid_admin_other'],
          allowedUids: ['uid_guest_m2'],
          createdAtIso: '2026-12-01T10:00:00.000Z',
          updatedAtIso: '2026-12-01T10:00:00.000Z',
        },
        members: [
          {
            id: 'l1',
            nickname: 'Martin',
            claimedByUids: ['uid_guest_m2'],
            protectionMode: 'pin' as const,
            accountOwnerUid: null,
            isLocked: true,
            isArchived: false,
            createdAtIso: '2026-12-01T10:00:00.000Z',
          },
        ],
        allMembers: [
          {
            id: 'l1',
            nickname: 'Martin',
            claimedByUids: ['uid_guest_m2'],
            protectionMode: 'pin' as const,
            accountOwnerUid: null,
            isLocked: true,
            isArchived: false,
            createdAtIso: '2026-12-01T10:00:00.000Z',
          },
        ],
        subgroups: [],
        expenses: [],
        activity: [],
        paymentProfiles: {},
        myMemberId: 'l1',
        isAdmin: false,
        inviteSecret: undefined,
      })),
      joinTrip: joinSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_m2_zero_avail?k=secret_m2_1234567890');
    renderInviteOnly(repo, { onJoined }, 'sk');

    // Anonymous guest in cloud mode advances from Step 1 to Step 2
    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));

    // Zero available members -> auto-opened input without "Voľné mená (0)"
    expect(await screen.findByTestId('invite-empty-available-new-member')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-available-heading')).not.toBeInTheDocument();
    expect(screen.getByTestId('invite-new-member-input')).toBeInTheDocument();

    // M2 Taken list: locked rows sorted first (Martin, Petra), capped at 5 initially + Show all (7)
    const takenList = screen.getByTestId('invite-taken-list');
    const initialItems = Array.from(takenList.querySelectorAll(':scope > li'));
    expect(initialItems).toHaveLength(5);
    expect(initialItems[0]).toHaveTextContent('Martin');
    expect(initialItems[1]).toHaveTextContent('Petra');
    expect(initialItems[2]).toHaveTextContent('Adam');

    // Unlocked taken row is plain <li> (zero disabled <button>)
    expect(screen.getByTestId('invite-member-u1').tagName).toBe('LI');
    expect(screen.queryByTestId('invite-member-u5')).not.toBeInTheDocument();

    // Show all (7) reveals remaining rows, Show fewer collapses back to 5
    const toggleAllBtn = screen.getByTestId('invite-taken-toggle-all-btn');
    expect(toggleAllBtn).toHaveTextContent('Zobraziť všetkých (7)');
    fireEvent.click(toggleAllBtn);
    expect(screen.getByTestId('invite-member-u5')).toBeInTheDocument();
    expect(toggleAllBtn).toHaveTextContent('Zobraziť menej');
    fireEvent.click(toggleAllBtn);
    expect(screen.queryByTestId('invite-member-u5')).not.toBeInTheDocument();

    // Expand locked row Martin -> inline PIN form outside C1 form -> wrong PIN shows inline error & returns focus
    fireEvent.click(screen.getByTestId('invite-member-l1'));
    const pinInput = await screen.findByTestId('invite-pin-input');
    fireEvent.change(pinInput, { target: { value: '9999' } });
    fireEvent.click(screen.getByTestId('invite-submit-pin'));

    expect(await screen.findByTestId('invite-pin-error')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-action-error')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('invite-pin-input'));
    });

    // Valid PIN joins cleanly
    fireEvent.change(screen.getByTestId('invite-pin-input'), { target: { value: '1234' } });
    fireEvent.click(screen.getByTestId('invite-submit-pin'));
    await waitFor(() => {
      expect(onJoined).toHaveBeenCalledTimes(1);
    });
  });

  it('blocks Step 2 and isClaimedByMe behind inline retry callout when previewRefreshError is set', async () => {
    let previewCalls = 0;
    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_refresh',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => {
        previewCalls += 1;
        if (previewCalls === 2) {
          throw new SyncEngineError('NETWORK_ERROR', 'Refresh dropped');
        }
        return {
          tripId: 'trip_refresh_err',
          tripName: 'Refresh Test Trip',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          members: [
            {
              id: 'm1',
              nickname: 'Petra',
              isClaimed: false,
              isLocked: false,
              isClaimedByMe: false,
              protectionMode: 'open' as const,
              isInUse: false,
            },
          ],
        };
      }),
      joinTrip: vi.fn(async () => {
        throw new SyncEngineError('MEMBER_ALREADY_CLAIMED', 'Already claimed');
      }),
    });

    window.history.replaceState(null, '', '/#/t/trip_refresh_err?k=secret_refresh_1234567890');
    renderInviteOnly(repo, {}, 'sk');

    // Anonymous guest in cloud mode advances from Step 1 to Step 2
    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));

    // Select Petra -> MEMBER_ALREADY_CLAIMED triggers preview refresh (call #2) which fails -> inline retry blocks Step 2
    fireEvent.click(await screen.findByTestId('invite-member-m1'));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    expect(await screen.findByTestId('invite-preview-refresh-error')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-roster-list')).not.toBeInTheDocument();

    // Retry preview refresh (call #3) succeeds -> Step 2 returns cleanly
    fireEvent.click(screen.getByTestId('invite-retry-preview-refresh-btn'));
    expect(await screen.findByTestId('invite-roster-list')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-preview-refresh-error')).not.toBeInTheDocument();
  });

  it('reuses shared dirty-outbox confirmation in Invite D6-A when queued edits exist on another trip', async () => {
    const ownerRepo = createLocalRepository({ uidOverride: 'uid_dirty_d6a' });
    const tripA = await ownerRepo.createTrip({
      name: 'Other Dirty Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Alice',
      initialMemberNames: ['Bob'],
    });
    const wsA = await ownerRepo.getTripWorkspace(tripA.trip.id);
    const aliceId = wsA.members.find((m) => m.nickname === 'Alice')!.id;

    const ownerOverviews = await ownerRepo.listJoinedTrips();

    await enqueueOutboxMutation({
      opId: 'op_dirty_d6a_1',
      tripId: tripA.trip.id,
      expenseId: 'exp_dirty_1',
      opType: 'create',
      baseRevision: 0,
      baseSnapshot: null,
      proposedExpense: {
        id: 'exp_dirty_1',
        tripId: tripA.trip.id,
        type: 'expense',
        description: 'Offline lunch',
        originalCurrency: 'EUR',
        originalAmountMinor: 1200,
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: 1200,
        payerMemberId: aliceId,
        splitMode: 'equal',
        splitInputs: { [aliceId]: 1 },
        splitsBaseMinorUnits: { [aliceId]: 1200 },
        expenseDate: '2026-12-16',
        createdByMemberId: aliceId,
        createdByUid: 'uid_dirty_d6a',
        updatedByMemberId: aliceId,
        updatedByUid: 'uid_dirty_d6a',
        createdAtIso: '2026-12-16T10:00:00.000Z',
        updatedAtIso: '2026-12-16T10:00:00.000Z',
        revision: 1,
        isDeleted: false,
      },
    });

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_dirty_d6a',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Alice',
        email: 'alice@example.com',
        emailVerified: true,
      })),
      listJoinedTrips: vi.fn(async () => ownerOverviews),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_invite_dirty_target',
        tripName: 'Target Invite Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm_target', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(
      null,
      '',
      '/#/t/trip_invite_dirty_target?k=secret_dirty_1234567890',
    );
    renderInviteOnly(repo, {}, 'sk');

    fireEvent.click(await screen.findByTestId('invite-switch-account-btn'));
    expect(await screen.findByTestId('invite-switch-confirm-box')).toBeInTheDocument();
    expect(screen.getByTestId('invite-switch-dirty-note')).toBeInTheDocument();
    expect(screen.getByTestId('invite-switch-sync-first-btn')).toBeInTheDocument();
    expect(screen.getByTestId('invite-switch-confirm-btn')).toHaveTextContent(/Zahodiť|vymazať/i);
  });

  it('discloses permanent guest-access loss and other guest trips in guest D6-A switch confirmation', async () => {
    const guestRepo = createLocalRepository({ uidOverride: 'uid_guest_multi' });
    const otherTrip = await guestRepo.createTrip({
      name: 'Other Guest Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Eva'],
    });
    const currentTrip = await guestRepo.createTrip({
      name: 'Current Guest Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
    });
    expect(otherTrip.trip.id).not.toBe(currentTrip.trip.id);

    renderWithApp(guestRepo, 'sk');
    expect(await screen.findByText('Current Guest Trip')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-paste-invite'));
    fireEvent.change(screen.getByTestId('paste-invite-input'), {
      target: {
        value: `https://example.org/#/t/${currentTrip.trip.id}?k=${encodeURIComponent(currentTrip.inviteSecret)}`,
      },
    });
    fireEvent.click(screen.getByTestId('submit-paste-invite'));

    expect(await screen.findByTestId('invite-already-joined-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invite-switch-account-btn'));

    const confirmBox = await screen.findByTestId('invite-switch-confirm-box');
    expect(confirmBox).toHaveTextContent(/k 1 ďalšiemu výletu/i);
    expect(confirmBox).toHaveTextContent(/4-miestny PIN/i);
    expect(confirmBox).toHaveTextContent(/správca výletu/i);
  });

  it('R-19: disables invite-header-back-btn in AppHeader while D6-A switching-account wipe is in flight', async () => {
    let resolveWipe!: (res: { fullyCleared: boolean; remainingDbNames: string[] }) => void;
    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => 'uid_switch_hdr_r19',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_switch_hdr_r19',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Alice',
        email: 'alice@example.com',
        emailVerified: true,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_hdr_r19',
        tripName: 'Header Lock Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
      wipeAndSignOut: vi.fn(
        () =>
          new Promise<{ fullyCleared: boolean; remainingDbNames: string[] }>((resolve) => {
            resolveWipe = resolve;
          }),
      ),
    });

    window.history.replaceState(null, '', '/#/t/trip_hdr_r19?k=secret_hdr_1234567890');
    renderWithApp(repo, 'sk');

    fireEvent.click(await screen.findByTestId('invite-switch-account-btn'));
    fireEvent.click(await screen.findByTestId('invite-switch-confirm-btn'));

    expect(await screen.findByTestId('invite-switching-account-card')).toBeInTheDocument();
    expect(screen.getByTestId('invite-header-back-btn')).toBeDisabled();

    resolveWipe({ fullyCleared: true, remainingDbNames: [] });
    expect(await screen.findByTestId('invite-step1-card')).toBeInTheDocument();
    expect(screen.getByTestId('invite-header-back-btn')).not.toBeDisabled();
  });

  it('R-22: keeps keyboard focus on C1 new-member radio on arrow-key selection and focuses text input only on pointer click', async () => {
    const repo = makeFirebaseMockRepo({
      getCurrentUid: () => 'uid_focus_r22',
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_focus_r22',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Alice',
        email: 'alice@example.com',
        emailVerified: true,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_focus_r22',
        tripName: 'Focus Radio Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          { id: 'm1', nickname: 'Petra', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
          { id: 'm2', nickname: 'Martin', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        ],
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_focus_r22?k=secret_r22_1234567890');
    renderInviteOnly(repo, {}, 'sk');

    const newRadio = (await screen.findByTestId('c1-new-member-radio')) as HTMLInputElement;
    // Simulate keyboard selection (focus radio + change without pointerDown)
    newRadio.focus();
    fireEvent.click(newRadio);
    await new Promise((r) => setTimeout(r, 20));
    const customInput = screen.getByTestId('invite-new-member-input');
    expect(document.activeElement).toBe(newRadio);
    expect(document.activeElement).not.toBe(customInput);

    // Switch back to Petra, then select via pointerDown + click -> focuses custom name input
    fireEvent.click(screen.getByTestId('c1-member-radio-m1'));
    const newLabel = screen.getByTestId('invite-new-member-toggle');
    fireEvent.pointerDown(newLabel);
    fireEvent.click(newRadio);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('invite-new-member-input'));
    });

    // D2-11 (F-3 isolated guard 1 — fieldset onKeyDown): drag-cancel pointerDown on unselected new-member label
    // followed directly by keyboard ArrowDown (without sibling radio click) must NOT focus custom input
    fireEvent.click(screen.getByTestId('c1-member-radio-m1'));
    fireEvent.pointerDown(newLabel); // arms ref because !isNewSelected (drag-cancel — no click)
    newRadio.focus();
    fireEvent.keyDown(screen.getByTestId('invite-roster-list'), { key: 'ArrowDown' });
    fireEvent.click(newRadio);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(newRadio);
    expect(document.activeElement).not.toBe(screen.getByTestId('invite-new-member-input'));

    // D2-11 (F-3 isolated guard 2 — sibling radio onChange): drag-cancel pointerDown on unselected new-member label
    // followed by clicking a different sibling radio m2 (zero keyDown) must clear ref so subsequent keyboard selection stays on newRadio
    fireEvent.click(screen.getByTestId('c1-member-radio-m1'));
    fireEvent.pointerDown(newLabel); // arms ref because !isNewSelected (drag-cancel — no click)
    fireEvent.click(screen.getByTestId('c1-member-radio-m2')); // fires ONLY sibling onChange (no keyDown)
    newRadio.focus();
    fireEvent.click(newRadio);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(newRadio);
    expect(document.activeElement).not.toBe(screen.getByTestId('invite-new-member-input'));
  });

  it('Slice 5: opens AccountCompareDialog from Step 1, allows frictionless Open Guest re-entry with In use badge, and requires confirmAccountTakeover for signed-in accounts claiming an in-use open slot', async () => {
    const members: PreviewInviteMember[] = [
      { id: 'm_free', nickname: 'Zuzka', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open', isInUse: false },
      { id: 'm_open_in_use', nickname: 'Marek', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'open', isInUse: true },
      { id: 'm_acct_locked', nickname: 'Adam', isClaimed: true, isLocked: false, isClaimedByMe: false, protectionMode: 'account', isInUse: true },
    ];

    const guestJoinSpy = vi.fn(async (_input: { memberId?: string; confirmAccountTakeover?: boolean }) => ({
      tripId: 'trip_s5_1',
      tripName: 'Tatry 2027',
      memberId: 'm_open_in_use',
      hydrated: true,
    }));
    const guestRepo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_s5',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_s5_1',
        tripName: 'Tatry 2027',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members,
      })),
      joinTrip: guestJoinSpy,
      getTripWorkspace: vi.fn(async () => ({
        trip: {
          id: 'trip_s5_1',
          name: 'Tatry 2027',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          adminUids: ['u_adam'],
          allowedUids: ['u_adam', 'uid_guest_s5'],
          createdAtIso: '2026-12-01T10:00:00.000Z',
          updatedAtIso: '2026-12-01T10:00:00.000Z',
        },
        members: [],
        subgroups: [],
        paymentProfiles: {},
        expenses: [],
        activity: [],
        myMemberId: 'm_open_in_use',
        isAdmin: false,
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_s5_1?k=secret_s5_1234567890');
    const firstRender = renderInviteOnly(guestRepo, {}, 'en');

    fireEvent.click(await screen.findByTestId('invite-compare-options-btn'));
    const compareDialog = await screen.findByTestId('account-compare-dialog');
    expect(compareDialog).toHaveTextContent('Guest + PIN');
    expect(compareDialog).toHaveTextContent('Account');
    expect(compareDialog.textContent).not.toMatch(/\bL[123]\b|\bPWA\b|Open Guest/);
    fireEvent.click(screen.getByTestId('account-compare-done-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('account-compare-dialog')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('invite-continue-as-guest-btn'));
    expect(await screen.findByTestId('invite-member-in-use-badge-m_open_in_use')).toHaveTextContent('In use');
    expect(screen.getByTestId('invite-member-m_acct_locked').tagName).toBe('LI');
    expect(screen.getByTestId('invite-member-m_acct_locked')).toHaveTextContent('Account locked');

    fireEvent.click(screen.getByTestId('c1-member-radio-m_open_in_use'));
    expect(screen.queryByTestId('invite-confirm-takeover-callout')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    await waitFor(() => {
      expect(guestJoinSpy).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: 'm_open_in_use' }),
      );
    });
    expect(guestJoinSpy.mock.calls[0]?.[0]).not.toHaveProperty('confirmAccountTakeover');
    firstRender.unmount();

    window.sessionStorage.clear();
    const acctJoinSpy = vi.fn(async () => ({
      tripId: 'trip_s5_2',
      tripName: 'Tatry 2027',
      memberId: 'm_open_in_use',
      hydrated: true,
    }));
    const acctRepo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_acct_s5',
        isAnonymous: false,
        linkedProvider: 'email' as const,
        displayName: 'Marek',
        email: 'user@example.com',
        emailVerified: true,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_s5_2',
        tripName: 'Tatry 2027',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members,
      })),
      joinTrip: acctJoinSpy,
      getTripWorkspace: vi.fn(async () => ({
        trip: {
          id: 'trip_s5_2',
          name: 'Tatry 2027',
          baseCurrency: 'EUR' as const,
          isSettled: false,
          adminUids: ['u_adam'],
          allowedUids: ['u_adam', 'uid_acct_s5'],
          createdAtIso: '2026-12-01T10:00:00.000Z',
          updatedAtIso: '2026-12-01T10:00:00.000Z',
        },
        members: [],
        subgroups: [],
        paymentProfiles: {},
        expenses: [],
        activity: [],
        myMemberId: 'm_open_in_use',
        isAdmin: false,
      })),
    });

    window.history.replaceState(null, '', '/#/t/trip_s5_2?k=secret_s5_1234567890');
    renderInviteOnly(acctRepo, {}, 'en');
    fireEvent.click(await screen.findByTestId('c1-member-radio-m_open_in_use'));
    expect(await screen.findByTestId('invite-confirm-takeover-callout')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    expect(await screen.findByTestId('invite-confirm-takeover-error')).toBeInTheDocument();
    expect(acctJoinSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('invite-confirm-takeover-checkbox'));
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    await waitFor(() => {
      expect(acctJoinSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          memberId: 'm_open_in_use',
          confirmAccountTakeover: true,
        }),
      );
    });
  });

  it('shows pinRequired copy (not Incorrect PIN) and refreshes stale invite preview on PIN_REQUIRED and PIN-row ACCOUNT_LOCKED races (R3-01)', async () => {
    const previewSpy = vi.fn(async () => ({
      tripId: 'trip_r301',
      tripName: 'Race Trip',
      baseCurrency: 'EUR' as const,
      isSettled: false,
      members: [
        { id: 'm_open_race', nickname: 'Lukas', isClaimed: false, isLocked: false, isClaimedByMe: false, protectionMode: 'open' as const, isInUse: false },
        { id: 'm_pin_race', nickname: 'Nina', isClaimed: true, isLocked: true, isClaimedByMe: false, protectionMode: 'pin' as const, isInUse: true },
      ],
    }));
    const joinSpy = vi
      .fn()
      .mockRejectedValueOnce(
        new SyncEngineError(
          'INVALID_PIN',
          'PIN_REQUIRED: This member profile is protected by a 4-digit PIN. Enter the PIN to continue.',
        ),
      )
      .mockRejectedValueOnce(
        new SyncEngineError(
          'PERMISSION_DENIED',
          'ACCOUNT_LOCKED: This name is locked to another account.',
        ),
      );

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_r301',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: previewSpy,
      joinTrip: joinSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_r301?k=secret_r301_1234567890');
    renderInviteOnly(repo, {}, 'en');

    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));
    fireEvent.click(await screen.findByTestId('c1-member-radio-m_open_race'));
    const previewCallsBeforePinReq = previewSpy.mock.calls.length;
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));

    // Must render dedicated pinRequired copy — NEVER "Incorrect 4-digit PIN"
    expect(await screen.findByText(/protected by a 4-digit PIN/i)).toBeInTheDocument();
    expect(screen.queryByText(/incorrect 4-digit PIN/i)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(previewSpy.mock.calls.length).toBeGreaterThan(previewCallsBeforePinReq);
    });

    // Submitting a stale PIN-locked row that was concurrently locked to an account closes the PIN form & refreshes preview
    fireEvent.click(screen.getByTestId('invite-member-m_pin_race'));
    fireEvent.change(screen.getByTestId('invite-pin-input'), { target: { value: '1234' } });
    const previewCallsBeforeAcctLocked = previewSpy.mock.calls.length;
    fireEvent.click(screen.getByTestId('invite-submit-pin'));

    expect(await screen.findByText(/locked to another account/i)).toBeInTheDocument();
    expect(screen.queryByTestId('invite-pin-input')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(previewSpy.mock.calls.length).toBeGreaterThan(previewCallsBeforeAcctLocked);
    });
  });

  it('F-08: clears stale partial-wipe warning and Retry button as soon as User B signs in after a switch', async () => {
    let signedInUser: 'a' | 'b' | null = 'a';
    const wipeSpy = vi.fn(async () => {
      signedInUser = null;
      return {
        fullyCleared: false,
        remainingDbNames: ['firestore/[DEFAULT]/demo-rozdelmudro/main'],
      };
    });

    const repo = makeFirebaseMockRepo({
      getCurrentUid: () =>
        signedInUser === 'a' ? 'uid_user_a' : signedInUser === 'b' ? 'uid_user_b' : '',
      getAccountStatus: vi.fn(async () => {
        if (signedInUser === 'b') {
          return {
            uid: 'uid_user_b',
            isAnonymous: false,
            linkedProvider: 'email' as const,
            displayName: 'Bob',
            email: 'user@example.com',
            emailVerified: true,
          };
        }
        return {
          uid: 'uid_user_a',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Alice',
          email: 'test@example.com',
          emailVerified: true,
        };
      }),
      signInEmailAccount: vi.fn(async () => {
        signedInUser = 'b';
        return {
          uid: 'uid_user_b',
          isAnonymous: false,
          linkedProvider: 'email' as const,
          displayName: 'Bob',
          email: 'user@example.com',
          emailVerified: true,
        };
      }),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: vi.fn(async () => ({
        tripId: 'trip_f08',
        tripName: 'Alps 2027',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: [
          {
            id: 'm_bob',
            nickname: 'Bob',
            isClaimed: false,
            isLocked: false,
            isClaimedByMe: false,
            protectionMode: 'open' as const,
            isInUse: false,
          },
        ],
      })),
      wipeAndSignOut: wipeSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_f08?k=secret_f08_1234567890');
    renderInviteOnly(repo, {}, 'en');

    // Trigger account switch -> partial wipe shows warning + Retry while signed out
    fireEvent.click(await screen.findByTestId('invite-switch-account-btn'));
    fireEvent.click(await screen.findByTestId('invite-switch-confirm-btn'));
    expect(await screen.findByTestId('invite-switch-account-warning')).toBeInTheDocument();
    expect(screen.getByTestId('invite-switch-retry-btn')).toBeInTheDocument();

    // User B signs in on Step 1 without dismissing the warning first
    fireEvent.click(screen.getByRole('tab', { name: /log in/i }));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'valid-passphrase-14' },
    });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

    // Warning and Retry button must disappear once User B is authenticated on Step 2
    await waitFor(() => {
      expect(screen.queryByTestId('invite-switch-account-warning')).not.toBeInTheDocument();
      expect(screen.queryByTestId('invite-switch-retry-btn')).not.toBeInTheDocument();
    });
    expect(wipeSpy).toHaveBeenCalledTimes(1);
  });

  it('F-02 / R2 P2-2: bounds hung joinTrip callables with JOIN_TRIP_TIMEOUT_MS and refreshes preview on newNickname MEMBER_ALREADY_CLAIMED', async () => {
    let previewCalls = 0;
    let claimedNow = false;
    const previewSpy = vi.fn(async () => {
      previewCalls += 1;
      return {
        tripId: 'trip_f02_timeout',
        tripName: 'Timeout Trip',
        baseCurrency: 'EUR' as const,
        isSettled: false,
        members: claimedNow
          ? [
              {
                id: 'm_new_late',
                nickname: 'Lucia',
                isClaimed: true,
                isLocked: false,
                isClaimedByMe: true,
                protectionMode: 'open' as const,
                isInUse: true,
              },
            ]
          : [
              {
                id: 'm_open_1',
                nickname: 'Marek',
                isClaimed: false,
                isLocked: false,
                isClaimedByMe: false,
                protectionMode: 'open' as const,
                isInUse: false,
              },
            ],
      };
    });
    const joinSpy = vi
      .fn()
      .mockImplementationOnce(() => new Promise<never>(() => undefined))
      .mockImplementationOnce(async () => {
        claimedNow = true;
        throw new SyncEngineError(
          'MEMBER_ALREADY_CLAIMED',
          'You have already claimed a member profile',
        );
      });

    const repo = makeFirebaseMockRepo({
      getAccountStatus: vi.fn(async () => ({
        uid: 'uid_guest_f02',
        isAnonymous: true,
        linkedProvider: null,
        displayName: '',
        email: null,
      })),
      listJoinedTrips: vi.fn(async () => []),
      listMyTripRequests: vi.fn(async () => []),
      previewInvite: previewSpy,
      joinTrip: joinSpy,
    });

    window.history.replaceState(null, '', '/#/t/trip_f02_timeout?k=secret_f02_1234567890');
    renderInviteOnly(repo, {}, 'en');

    fireEvent.click(await screen.findByTestId('invite-continue-as-guest-btn'));
    fireEvent.click(await screen.findByTestId('c1-new-member-radio'));
    fireEvent.change(await screen.findByTestId('invite-new-member-input'), {
      target: { value: 'Lucia' },
    });

    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
      await vi.advanceTimersByTimeAsync(JOIN_TRIP_TIMEOUT_MS + 100);
    } finally {
      vi.useRealTimers();
    }

    await waitFor(() => {
      expect(screen.getByTestId('invite-step2-submit-btn')).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    // Retry with newNickname hits MEMBER_ALREADY_CLAIMED -> refreshes preview -> flips to 1-tap Open Trip card
    const beforeRetryPreviewCalls = previewCalls;
    fireEvent.click(screen.getByTestId('invite-step2-submit-btn'));
    await waitFor(() => {
      expect(previewCalls).toBeGreaterThan(beforeRetryPreviewCalls);
      expect(screen.getByTestId('invite-open-trip-btn')).toBeInTheDocument();
    });
  });
});
