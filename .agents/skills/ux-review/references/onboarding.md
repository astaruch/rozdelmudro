# Onboarding, Authentication, Invite & In-App Webview Checklist (`ux-review` Reference)

Companion checklist for `.agents/skills/ux-review/SKILL.md`. Apply whenever changing `WelcomeLandingView`, `InviteJoinView`, `InlineAuthForm`, `AppHeader`, `AppStatusBanners`, `PwaInstallBanner`, `PwaInstallGuideModal`, `SyncContext` boot/auth transitions, or SK/CS/EN onboarding copy.

---

## 1. Classical 2-Step Onboarding & Entry Hierarchy

1. **One decision per step (Hick's Law & Prägnanz) & Feature Flag (`guestMode` Default ON):**
   - **Default 3-Level Guest Mode (`guestMode = true` globally or via `?flag_guest=on` when `allowUrlOverrides` is `ON`):** Landing (`W1`) & Invite Step 1 (`S1-B`) offer Email + Password (`Log in | Sign up`, zero Google OAuth UI) alongside 1-tap `Continue as guest` (`Pokračovať bez účtu` / `Pokračovat bez účtu`), a 1-line helper, and the compact 4-column `Compare options` (`AccountCompareDialog`) modal (zero redundant `(i)` toggle/popover and zero Safari 7-day storage note). `flag_*` query params are stripped immediately from the URL, stored in `BASE_URL`-scoped `sessionStorage`, and preserved across invite reloads, `D6-A` switches, and Step 1b discards.
   - **Account-Only Mode (`guestMode = false` via Platform Admin Console or `?flag_guest=off`, `D2`):** When toggled `OFF`, Landing (`W1`), Invite Step 1, and Invite `session-revoked` present clean Email + Password with **no** `Continue as guest` CTA and no `Compare options` trigger (`D7`). Existing anonymous guests retain 100% access to their already-joined trips, while joining a *new* trip via invite prompts Account-only Step 1 (upgrading their anonymous session in place via `linkWithCredential` with zero data loss) unless `?flag_guest=on` is present.
   - **Invite Step 2 ("Who are you in this trip?"):** Ask strictly *which member* the visitor is — never mix Email/Password sign-up forms alongside the trip member picker.
   - **Zero-trip Landing (`W1`):** Keep the prominent `Demo Trip` card directly below the primary entry card (no duplicate Demo CTA). In standalone PWA mode (`isStandaloneDisplayMode()`) with 0 trips, promote the expanded `Paste invite link` panel to the top of `W1` matching Step 3 of the iOS install guide verbatim — except immediately after an explicit `Log out`, when the Login card renders first with the `✓ You’re logged out.` notice and heading focus.
2. **Tunneled vs. non-tunneled headers:**
   - Use the calm tunneled header (`Brand | 16px Lang <select> | Theme` on `W1`; `← Back | Brand | 16px Lang <select> | Theme` on Invite Steps 1 / 1b / 2) to eliminate navigation distraction on `344px` screens.
   - Keep `Profil` reachable on `W1b` (Guest Home), `W2` (Signed-In Empty), `Degraded Home`, `HomeView`, inside trips, and on `hydrate-failed` / invalid-invite error cards so users are never trapped. For Platform Admins, render the dedicated Top-Bar Shield `Admin` button (with semantic high-contrast `!` pending badge + pending count in `aria-label`, via `<Button variant="headerOutline">`) next to `Profil` on Home and wide Desktop (`>= 1024px`) inside Trips, opening the separate 3-tab `AdminConsoleView` (`Approvals | Flags | Links`) while keeping `Profil` purely personal (`D6`) and protecting unsaved drafts via Scope-Aware Option 2 (`D10`, zero false prompts returning to a hidden `ExpenseFormView`, lossless in-place switch to `Approvals` while `AdminConsoleView` is mounted).
   - On tunneled screens, gate `SyncStatusBar` strictly on `!isOnline || totalConflicts > 0 || totalQueuedCount > 0` (never render a passive green "Online" strip on a fresh Landing or Invite page).
3. **Anti-flicker boot, transitions & degraded states:**
   - Cold cloud boot shows a neutral skeleton + neutral header (`bootPhase === 'booting'`) with `PwaInstallBanner` and Update banner suppressed — never flash `W1` or `W2` before trips resolve.
   - Keep the current `W1` / `W1b` / `W2` view mounted in busy state during `authTransition` (never unmount `InlineAuthForm` mid-login).
   - Keep `adminCheckStatus` decoupled from `bootPhase`: slow or failed platform-admin checks must never trigger `Degraded Home` ("Couldn't load your trips") for healthy signed-in users.
   - Post-wipe (`isWipedSession`) and revoked sessions (`authRevokedNoSession`) route to `W1` (or `W1b` when explicitly chosen) without auto-creating orphan anonymous accounts; on `W1`, `isNoSession` without a confirmed snapshot falls back to the compiled flag defaults (`guestMode = true`, `allowUrlOverrides = false`, avoiding silent anonymous creation post-wipe), while explicit `mode: 'logout'` keeps confirmed zero-PII `remoteConfig` in memory (still clearing `urlOverrides`) and active invites preserve their confirmed snapshot across `D6-A` switches.

---

## 2. Invite Step 1b (Merge Consent) & Step 2 Controls

1. **Reload-safe Step 1b merge consent:**
   - Drive Step 1b directly from `pendingAnonymousTransfer` in `SyncContext` so reloading mid-flow preserves consent and suppresses the duplicate global banner.
   - Gate Merge/Discard buttons until the signed-in user's trips are server-confirmed; Discard from Step 1b preserves the active invite (`#/t/<tripId>` + `rm_pending_invite_v1`) and refreshes preview under the signed-in UID.
2. **Invite Step 2 (`isClaimedByMe`, `M1`, `C1`, `M2`, `D6-A`):**
   - **Already claimed (`isClaimedByMe`):** Render a standalone 1-tap `Open Trip` card hiding the `C1`/`M2` pickers, plus the `D6-A` wrong-account switch bar (`Account: … · Switch account` / `"Not {name}?"` for guests).
   - **Wrong-account switch (`D6-A`):** Protect unsaved local edits with the shared dirty-outbox 2-step confirmation (disabled while `isUpdatingApp`), tag `BroadcastChannel('rm-wipe')` with a per-tab `senderTabId` to prevent self-echo, avoid creating an orphan anonymous user (zero-init `subscribeToAuthChanges()`), reopen the preserved invite on Step 1, use a `Continue anyway` dismiss button (never `Cancel`) that restores heading focus on any partial-wipe warning, and clear stale switch warnings + hide Retry once the next user authenticates (matching `DeviceSafetyCard` on Profile).
   - **Selectable members (`C1`):** Unclaimed slots and in-use `'open'` guest slots (badged `"In use"`, with an explicit takeover confirmation checkbox when a signed-in account selects an in-use `'open'` slot) use a native `<fieldset><legend>` radio group where each `<input type="radio">` stretches across its `>= 48px` `<label>` (`appearance-none peer absolute inset-0 h-full w-full opacity-0`) with a visible `has-[>input:focus-visible]` card ring so Chromium, Firefox, and WebKit all pass `>= 44×44px` touch targets and keyboard focus contrast.
   - **Protected already-joined members (`M2`, zero inner scroll):** Sort PIN-locked (`pin` / `account_pin`) rows before non-interactive `account`-locked rows, state the protection hint once above the list, cap initial display at 5 rows in normal page flow with a `Show all (N)` toggle, and place each PIN-locked row's unlock inside its own inline `<form>` keyed by `member.id`.

---

## 3. Zero-Lecture Guest Entry & Optional iOS / iPadOS PWA Guidance

1. **Banner discipline & optional install guidance (zero pre-join walls):**
   - Suppress `PwaInstallBanner` via `suppressBanner` (keeping its modal host mounted) on `'booting'`, `authTransition`, `W1`, and all Invite steps.
   - Tapping `Continue as guest` on Invite Step 1 (or session-revoked invite recovery) advances **straight to Step 2 in 1 tap** on all platforms — including iOS Safari, non-Safari iOS browsers, and chat in-app webviews (`WhatsApp`, `Messenger`, `Telegram`, `Instagram`, `Facebook`, `Viber`, or silent iOS/iPadOS `WKWebView`). Never gate guest entry behind pre-join install/webview walls, Safari 7-day storage notes, or post-join iOS guest storage scare banners.
   - Keep `PwaInstallGuideModal` (opened optionally from `PwaInstallBanner` or `Profile → App Install`) intact with its illustrated iOS/Android steps and Apple Add-to-Home-Screen in-app webview tip (`isInAppWebview()`).

---

## 4. Terminology, Glossary & Focus Hygiene

1. **Cross-locale symmetry:**
   - **EN:** Standardize strictly on `Log in`, `Sign up`, `Log out`, `Continue as guest`, `Guest mode`, and `Trip invite`.
   - **SK / CS:** Use `Pokračovať bez účtu` / `Pokračovat bez účtu`, unified `Režim hosťa` / `Režim hosta` (never `Hosťovský režim`), and natural `Pozvánka na výlet` in both SK and CS (never `Pozvánka do výletu`).
   - Reuse canonical per-locale glossary constants for standalone buttons/tabs/badges/eyebrows while keeping grammatical Slavic declension in full prose sentences.
2. **Form & focus details:**
   - Password visibility toggles and header theme toggles use dynamic localized `aria-label` (drop `aria-pressed` so screen readers do not announce contradictory pressed/unpressed states).
   - Wrapping Google reCAPTCHA Privacy/Terms links carry `min-h-[44px] min-w-[44px] py-2` touch targets.
   - Move focus to the step heading (`tabIndex={-1}`) on explicit screen transitions — never on background sync refreshes.
