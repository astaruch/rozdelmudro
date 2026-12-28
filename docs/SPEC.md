# RozdelMúdro v3 — Audited Product & Technical Specification

> [!NOTE]
> **Goal:** Build the 3rd-generation expense-splitting web app for trips and friend groups—combining **v1's** reusable sub-groups & stats and **v2's** clean utilitarian layout with a hardened cloud database, **offline-first PWA sync with explicit conflict resolution**, **detailed Web Push notifications**, **flexible splits + inline math + solo expense tracking**, **historical multi-currency rates**, **progressive account & PIN entry protection**, and **post-trip SK/CZ/SEPA QR + Revolut + TWINT settlement helpers**—with zero servers to maintain.

---

## 1. High-Level Architecture & Tech Stack

```mermaid
flowchart LR
  subgraph Client["Static PWA (GitHub Pages)"]
    UI["React 19 + TypeScript + Tailwind v4"]
    SW["Bundled Service Worker (Workbox + Web Push)"]
    Cache["Firestore IndexedDB Read Cache + FX Cache"]
    Outbox["IndexedDB Offline Outbox (Revision-Aware)"]
  end

  subgraph Firebase["Firebase Cloud — europe-west6 (Zürich)"]
    Auth["Firebase Auth (Anonymous -> Email/Password >=14 chars)"]
    DB["Cloud Firestore + Subcollection Security Rules"]
    CF["Cloud Functions v2 (Join/PIN Auth + Push Trigger)"]
    FCM["Firebase Cloud Messaging (Web Push)"]
  end

  subgraph External["Free Keyless Public API"]
    FX["Frankfurter / ECB Historical FX API"]
  end

  UI <--> Cache
  UI <--> Outbox
  Cache <--> DB
  Outbox -->|runTransaction on online| DB
  UI <--> Auth
  UI <-->|Callable RPCs| CF
  UI -->|no-referrer| FX
  DB --> CF --> FCM --> SW
```

| Layer | Choice | Why it fits |
| :--- | :--- | :--- |
| **Frontend Hosting** | **GitHub Pages** (`astaruch.github.io/rozdelmudro` + optional `/financesplit` English alias) | 100% static build via GitHub Actions OIDC, €0 hosting, zero trademark/Safe-Browsing flags. |
| **UI Stack** | **React + TypeScript + Vite + Tailwind CSS** | Fast static bundle, rock-solid PWA (`vite-plugin-pwa`), responsive across `344px` Fold cover up to `3840×2160` 4K Firefox. |
| **Database & Offline** | **Cloud Firestore (`europe-west6`) + IndexedDB Outbox** | Never pauses between trips; Firestore IndexedDB serves offline reads while our thin **IndexedDB Outbox** preserves & coalesces offline edits for reliable conflict review. |
| **Identity & Security** | **Firebase Auth + App Check (`reCAPTCHA Enterprise`) + Firestore Rules** | Silent **Anonymous Auth** (`Auto clean-up: OFF`) on first visit, seamless upgrade to **Email/Password (`>= 14` chars)**, server-side PIN verification & atomic trip joining. |
| **Push & Cloud Logic** | **Cloud Functions v2 (`europe-west6`) + FCM** | Handles atomic invite joins, rate-limited PIN checks, signed `prevIdToken` transfers, member merges, and localized push notifications (`enforceAppCheck: true`, capped via hard GCP quotas). |
| **Historical FX Rates** | **Frankfurter API (ECB reference rates)** + IndexedDB cache | Free, keyless, supports historical dates (`YYYY-MM-DD`), cached locally for offline expense entry & TWINT CHF preview. |
| **Localization & Theme** | **i18n (`sk`, `cs`, `en`)** + **Theme (`light`, `dark`, `system`)** | Instant switcher, auto-detected from browser/URL; preserves playful v2 touches (*"Múdrujem..."* / *"Počítám..."* / *"Crunching..."*). |

---

## 2. Progressive Identity, Multi-Device & Permissions Model

```mermaid
stateDiagram-v2
  [*] --> InvitePreview: Opens #/t/<tripId>?k=<inviteSecret> (calls previewInvite)
  InvitePreview --> Tier0_Claimed: Atomic joinTrip + claim/create Member (strips ?k= from URL)
  Tier0_Claimed --> Tier1_PinLock: Enables Entry PIN Lock in Settings (rate-limited)
  Tier0_Claimed --> Tier2_SyncedAccount: Links Email/Password >=14 chars (transfers via signed prevIdToken)
  Tier1_PinLock --> Tier2_SyncedAccount: Links Email/Password >=14 chars
```

### Identity Tiers & Option A 2-Layer Settings UX (`Profil / Profile` vs. `Výlet / Trip`)
- **2-Layer Information Architecture:**
  - **Global `Profil / Profile` (`AccountSettingsView`) & Dedicated Top-Bar Platform `Admin` Console (`AdminConsoleView` — Option 1 / `D6`):** Unified destination taxonomy (`Profil` / `Profile` for the purely personal global screen & navigation links; `Admin` for the dedicated Platform Admin Console; `používateľský účet` / `uživatelský účet` / `user account` for the optional auth entity; `Bezpečnosť zariadenia` / `Device Safety` for device wipe; canonical per-locale glossary constants in `src/i18n/glossary.ts` enforcing EN `Log in` / `Sign up` / `Log out` / `Continue as guest`, SK/CS `Pokračovať bez účtu` / `Pokračovat bez účtu`, `Režim hosťa` / `Režim hosta` / `Guest mode`, `Pozvánka na výlet` / `Trip invite`, and `Admin`, guarded against legacy drift by `designAndI18nGuardrails.test.ts`). Accessible via the monochrome **Person-in-circle Profile button** (`header-account-btn`, `invite-header-account-btn` on Invite error/`hydrate-failed` cards, `trip-header-account-btn`, `mobile-trip-header-account-btn` — displaying the user's `displayName` or `Profil` / `Profile`, plus a non-color clock cue `⏱` when an email is awaiting verification) and the `Výlet` shortcut card (`open-global-account-btn`, plus `initialSection: 'payments'` direct navigation from Trip payment setup CTAs), preserving `ExpenseFormView` drafts and `pendingInvite` state when opened mid-flow. For confirmed Platform Admins, a dedicated top-bar Shield **`Admin`** button (`header-admin-btn` on Home, `trip-header-admin-btn` on wide Desktop `>= 1024px` inside Trips, and the symmetrical `[Admin]`↔`[Profile]` switcher inside Account headers — rendered via `<Button variant="headerOutline">` with a high-contrast semantic `!` pending badge and localized pending count in `aria-label`) opens the 3-tab **`AdminConsoleView`** (`Approvals | Flags | Links`, default tab `'approvals'` when pending requests exist else `'flags'`), keeping `Profil` purely personal: **Tab 1 (`Approvals`)** renders `AdminApprovalQueueCard`, **Tab 2 (`Flags`)** manages global `guestMode` (default `ON` for the 3-level guest workflow; toggleable `OFF` for Account-only mode), `christmasSnow` (default `OFF`; optional seasonal behind-cards branched 6-point monochrome SVG snowfall via `--rm-snow`, previewable via `#/?flag_snow=on|off`, surfacing a live `Snow: ON` badge in the Admin Console header when active, suppressed on screens without `Profil` or during loading/error recovery, accompanied by a one-time lowest-priority neutral `<Callout>` notice with `Turn off` / `Keep` buttons on first snowfall, persisted per-device under `rm_christmas_snow`, never overridden by `flag_snow=on`, and automatically disabled under `prefers-reduced-motion`, `forced-colors`, and `print`), and `allowUrlOverrides` (default `ON`) via `tripCreationGate` (`action: 'setFeatureFlags'` accepting non-empty subsets of known boolean flags and preserving omitted keys to prevent deploy-skew clobbering) with diff-aware `<InlineConfirm>`, Ocean Blue remote-update notice, CAS conflict focus recovery, registry-driven switch rendering (`ADMIN_FLAG_PRESENTATION`), and a cross-tab `"Create a link in Links →"` shortcut, and **Tab 3 (`Links`)** renders a registry-driven **3-way `Global | ON | OFF`** generator for every `allowUrlOverride: true` flag (`guestMode` → `flag_guest`, `christmasSnow` → `flag_snow`, emitting only explicitly overridden `flag_*` params in canonical order for Site `#/` and Invite `#/t/<tripId>[/e/<expenseId>]?k=<secret>[&flag_...]` URLs, preserving `/financesplit/` base paths, showing live `remoteConfig` status and neutral `"not loaded"` fallback badges when `remoteConfig === null`, applying smart non-clobbering pasted-flag seeding, and keeping `rm_flag_url_overrides_v1` as the single source of truth across direct navigation, pasted invites, and `D6-A` account switches). Active unsaved drafts (`Admin Flags`, `Profile` Display Name, `Global Payment` IBAN/TWINT) are protected across App Update reloads, SW deep links, `← Back`, `[Profile]`↔`[Admin]`, and Bell → Trip via **Scope-Aware Option 2 (`D10`)** (`hasUnsavedViewDraft(containerRef)` avoiding false prompts when returning to a hidden `ExpenseFormView`, and lossless in-place switching to `Approvals` while `AdminConsoleView` is already mounted). `Profil` houses **Identity & Optional Account Hero** (`CardSection` layout, transient in-memory email display when signed in, `Not logged in` / `Bez prihlásenia` / `Bez přihlášení` badge for 0-trip ephemeral sessions when `guestMode === false`, inline Default Profile Name, shared Email-only `<InlineAuthForm>` with split **`Prihlásiť sa` (`Log in`)** vs. **`Vytvoriť účet` (`Sign up`)** `<SegmentedControl role="tablist">` + `tabpanel`, `44×44px` password visibility toggle with dynamic `aria-label`, live `Minimálne 14 znakov (0/14)` progress cue, 1-tap switch to Log in on `EMAIL_ALREADY_IN_USE`, and post-password **Shared-PC Merge Consent** with dedicated merged/discarded notices), **Prägnanz Default Payment Wallet** (collapsing behind `+ Nastaviť platobné údaje` when empty — re-collapsing cleanly on empty save, clear, and wipe — auto-opening when navigated with `initialSection: 'payments'`, showing the full formatted IBAN + `<CopyButton>` when saved, non-clobbering sync to active trips, and `<InlineConfirm>` on both Clear via `extraTriggerSlot` and Overwrite Custom Trips), **Push Notifications** (demoting the broken solid-green Push CTA on non-standalone iOS browsers to an amber warning `<Callout>` with co-located Lock-Screen Preview + 4 `<SwitchRow>` category switches inside `<InlineDisclosure>`), a **Separate App Install Card** (`Pridať aplikáciu na plochu` housing the single surviving `account-open-pwa-guide-btn` CTA, without post-join iOS guest storage scare banners), **Always-Visible Appearance & Language (`<SegmentedControl size="sm">` with full `ariaLabel` for `SK / CS / EN` + `Light / Dark / System`, plus the conditional `Sneženie / Sněžení / Snowfall` `<SwitchRow>` when `christmasSnow` is enabled)**, **Truthful `Bezpečnosť zariadenia` (Device Safety)** (reusing shared dirty-outbox-aware `<WipeSessionConfirm>`, unconditionally mounted collapsed `account-diagnostics-disclosure` showing SemVer + build ID, `CopyButton` on diagnostic UID, truthful Guest/Signed-In wipe copy + offline queued-outbox hint + `dangerConfirm`), and a clean **About & Credits** footer.
  - **Header Notification Inbox (`NotificationInboxModal`, `[Bell]` button):** Accessible via `header-inbox-btn` / `mobile-trip-header-inbox-btn` with a single numeric unread badge (`unreadInboxCount + adminPendingCount`), opening a non-unmounting `dvh`-safe `ModalSheet` (popping its transient history entry cleanly before navigation, checking `hasUnsavedExpenseDraft` **before** calling `onMarkItemRead` so canceling a draft discard leaves the item unread, rendering draft-discard and unavailable-trip notices inside `ModalSheet`'s `pinnedBanner`, using `<InlineConfirm>` for Clear History with focus restoration, and rendering `12px` contrast-safe timestamps) backed by a Zero-PII ID-only IndexedDB ring buffer (`rozdelmudro_inbox_v1`, `<= 50` pointers written by `src/sw.ts` and live ledger/activity synthesis, resolved in memory while honoring `hideLockScreenAmounts`, with a pinned Platform Admin Queue section excluded from *Mark all as read*).
  - **Zero-CLS Status Bar, Uniform Home Cards, App Chrome & Lightweight Async Signalization:** Single-row `SyncStatusBar` (`Synchronizované · HH:MM`) scoping `role="status"` strictly to status text (not wrapping interactive Refresh/Resolve buttons) with a single spinner on the `44×44px` **`[↻ Obnoviť]`** button (`manual-sync-btn`, bypassing the 5-minute `trip.updatedAtIso` subcollection cache on explicit refresh while enforcing a `10s` cross-tab cooldown), a `150ms`-debounced `3px` absolute header-bottom progress bar (`--rm-progress-track` / `--rm-progress-fill`, `CLS = 0`, `prefers-reduced-motion` static fallback), consistent outlined Profile pill chrome & left-aligned fallback `<h1>` in `AppHeader`, `<Callout>` icons across `AppStatusBanners` (with neutral non-conflict Demo banner), and uniform `<SelectableRow>` trip cards on `HomeView` (neutral `0,00 €` balance text, active toggle states, `<InlineConfirm>` on pending trip-request cancel while keeping 1-tap Dismiss on rejected requests).
  - **Per-Trip `Výlet / Trip` (`TripGroupView`, 4th trip tab):** Arranged in a balanced `max-w-6xl` (`1152px`) W3 2-column desktop layout (`lg:grid-cols-2`), housing **Role & Admins Banner** (`<Card>` + `<Badge>` incl. `Archivované / Archived`), **Left column:** **Invite Friends** (URL, inline `<CopyButton>`, Share with `AbortError` guard, QR + `<InlineConfirm>` Reset Invite Link), **Members & Admins** (`Make Admin` / `Remove Admin` with `srContext`, `<InlineConfirm>` self-demotion & sole-admin guard, inline `+ Add Member` capped at `<= 50` active members, collapsible **Advanced Admin Tools** with rotating chevron, `<InlineConfirm>` Merge Duplicate Members, `<InlineConfirm>` Emergency PIN Reset with quote-safe multi-device copy, and `<InlineConfirm>` Release Member Claim), **Sub-groups** (moved to Left column for 2-column symmetry, collapsed behind `+ New Subgroup` with auto-focus, `try/catch` busy/error handling, `<InlineConfirm>` delete, and fixed length-0 checkbox snap-back bug), and **Trip Administration** (Rename Trip + explicit **Archive Trip / Restore to Active Trips** with `<Callout>` warning when unsettled transfers remain); **Right column:** **My Settings in This Trip** (retroactive nickname with busy guard, zero-detour first-time inline IBAN setup with `autoCapitalize="characters" autoCorrect="off" spellCheck={false}` on IBAN/BIC + checked-by-default *"Also save as default in Profile"* checkbox + `← Späť na Vyrovnanie` return button when opened from Balances, `<SegmentedControl>` Global vs. Custom payment mode + `<InlineConfirm>` Clear Payments, collapsed `<InlineDisclosure>` 4-digit PIN Lock with `autoComplete="one-time-code"`, busy guard & `<LockIcon />` badge, and `<SwitchRow>` per-trip mute) plus the `Profil` shortcut card.

1. **Level 1 — Guest (`protectionMode: 'open'`, `accountOwnerUid: null` — Frictionless Entry & Re-Entry):**
   - Opening `/rozdelmudro/#/t/<tripId>?k=<inviteSecret>` silently initializes a Firebase Anonymous UID (after awaiting `auth.authStateReady()` with deduplicated anonymous sign-in and `persistentMultipleTabManager()` IndexedDB caching), strips `?k=...` from the browser URL bar immediately via `history.replaceState` (stashing `{ tripId, inviteSecret }` in tab-scoped `sessionStorage` `rm_pending_invite_v1`), and calls `previewInvite` (returning only `{ tripName, baseCurrency, members: [{ id, nickname, isClaimed, isLocked, protectionMode, isInUse }] }`—zero UIDs, zero expenses, zero IBANs).
   - **Frictionless Re-Entry (`<= 3` devices FIFO):** Unclaimed and in-use `'open'` members are selectable in Invite Step 2 (`"In use"` neutral badge when active on another guest device). Another guest device can reopen an `'open'` name via the invite link up to `3` concurrent devices (oldest device evicted FIFO along with its `allowedUids` / `joinedTripIds` when holding no other slot). A signed-in Account claiming an in-use `'open'` slot must explicitly confirm takeover (`confirmAccountTakeover: true`), which upgrades the slot to `'account'` and disconnects guest devices.
   - **Zero-Lecture Onboarding & Compare Dialog:** Invite Step 1 and Welcome Landing keep guest entry concise and offer `<AccountCompareDialog>` comparing Guest, Guest + PIN, and Account in plain language (zero internal jargon).
   - **Strict Capability Boundaries:** `'open'` guest slots can add/split expenses and pay via QR, but **cannot** store trip IBAN (`paymentProfiles`), save global IBAN (`users/{uid}.savedPayments`), receive Web Push broadcasts (`pushTrigger.ts` skips `'open'` members before `getUserProfile`), or become Trip Admins.
   - `acceptInvite` executes in **two phases**: **Phase 1** invokes `joinTrip` atomically (bounded by `JOIN_TRIP_TIMEOUT_MS = 30s`, fencing late responses against `externalWipeEpoch` and reconciling invite preview automatically if a late commit or `MEMBER_ALREADY_CLAIMED` occurs); **Phase 2** hydrates `getTripWorkspace(joined.tripId)` atomically before clearing `pendingInvite` or consuming `pendingExpenseId`, with `retryInviteHydration` never re-invoking `joinTrip`.
2. **Level 2 — Guest + PIN (`protectionMode: 'pin'`, `accountOwnerUid: null` — Entry PIN Lock in `Výlet / Trip`):**
   - In **`Výlet / Trip`**, any member can set a **4-digit PIN** (stored only in server-private `trips/{tripId}/_secrets/pins` using salted `PBKDF2-SHA256` with `pinSetByUid` anti-hijack attribution, verified exclusively via `verifyOrSetPin` with a **5 failed attempts / 15-minute cooldown** + **10 cumulative stranger failures** hard-lock). Enabling PIN on a co-claimed `'open'` slot requires explicit eviction confirmation (`confirmEvictOtherDevices: true`).
   - **Multi-device support (`claimedByUids: string[]`, max 5):** Claiming a PIN-locked profile on another device requires the 4-digit PIN and appends the device UID.
   - **Unlocked Capabilities:** Protects expenses from edits by other non-admin members (`firestore.rules` `canEditCreatedBy`), unlocks **trip-local IBAN** (`paymentProfiles/{memberId}` strictly for `claimedByUids`), and unlocks **device push notifications** (shown as `Ready` in Profile's per-trip push eligibility checklist). Disabling or admin-resetting an anonymous `'pin'` clears trip `paymentProfiles/{memberId}` and trims `claimedByUids <= 3`.
3. **Level 3 — Account (`protectionMode: 'account'` or `'account_pin'`, `accountOwnerUid: uid` — Email + Password Only):**
   - Uses shared Email-only `<InlineAuthForm>` (zero Google OAuth code or UI; keeps owner support email private, avoids iOS PWA OAuth popups, and keeps production CSP permanently free of `apis.google.com`/`accounts.google.com`) with two explicit tabs: **`Prihlásiť sa` (`Log in` — `signInEmailAccount`)** and **`Vytvoriť účet` (`Sign up` — `linkEmailAccount({ strictCreateOnly: true })`, `14..4096` chars)**.
   - **Post-Link Claim Sync (`sync-account-claim`):** Linking an anonymous session via `linkWithCredential` refreshes the ID token (`getIdToken(true)`), sets a bounded `rm_pending_sync_account_claim_v1` recovery marker, and invokes `manageTripMembers` (`action: 'sync-account-claim'`, `<= 25` pairs/call) to upgrade sole-claimed `'open' → 'account'` and `pinSetByUid`/sole-claimed `'pin' → 'account_pin'` (never allowing a shared-PIN borrower to hijack ownership).
   - **Account + Temporary PIN (`account_pin`):** Account owners may optionally add a temporary 4-digit PIN for secondary guest devices (`<= 5` total UIDs with non-owner FIFO rotation). Only `accountOwnerUid` can edit `paymentProfiles/{memberId}`, rename the slot, or change/disable the PIN (waiving `currentPin`, evicting temporary PIN devices while **preserving IBAN**). Co-admin `admin-reset` on `'account_pin'` strips the PIN and disconnects temporary PIN devices while **preserving the owner's account & IBAN** (`admin-reset` is rejected on `'account'` slots without a PIN).
   - **Account-Only Capabilities:** Global reusable payment wallet (`users/{uid}.savedPayments`, enforced by `isNonAnonymousAuth()` in `firestore.rules`), cross-device trip & push sync, trip creation requests, and **Trip Admin promotion** (strictly server-enforced via `manageTripMembers` `action: 'set-admin'`, adding only `accountOwnerUid` to `trip.adminUids`).
   - **Legacy v0.4.0 Member Normalization:** Pre-v0.5.0 member documents that omit `protectionMode` are normalized seamlessly across `firestore.rules`, Cloud Functions transactions (`requireValidMemberProtection`), and `pushTrigger` (`isLocked === true` → `'pin'`, `isLocked === false` → `'open'`, `accountOwnerUid: null`) and persisted on write; present-but-invalid `protectionMode` values (`null` or unknown strings) fail closed on mutating transactions and push eligibility (while read-only `previewInvite` and archived-member cleanup during transfer fall back safely via `resolveCurrentMemberProtection`).
   - **Shared-PC Safety, Merge Consent, Unified `isNoSession` & `D6-A` Invite Switch:** Before `signInEmailAccount` on an active anonymous session, `SyncContext` requires a server-confirmed guest trips read and `captureAnonymousIdTokenForTransfer()` (`GUEST_TRIPS_UNVERIFIED` / `GUEST_TRANSFER_TOKEN_UNAVAILABLE`), prompting post-password **Shared-PC Merge Consent** (`prevIdToken` `<= 15m` window, `<= 25` trips; never transfers onto archived slots, never overwrites foreign `accountOwnerUid`, never grants ghost `allowedUids` when dropped). Shared `<WipeSessionConfirm>` powers both `Profil → Bezpečnosť zariadenia` and Invite `D6-A` account switching (`sessionMode === 'noSession'` and zero-init `subscribeToAuthChanges()` prevent silent orphan anonymous sessions or post-wipe Firebase resurrection on disk; `wipeAndSignOut()` removes stale `[id^="fire_app_check_"]` containers, signs out sibling tabs, deletes closeable DBs, and cooperatively empties/verifies uncloseable Firebase SDK singleton IndexedDBs without self-blocking).

### Roles & Capabilities Matrix

| Action | Guest (`'open'`) | Guest + PIN (`'pin'`) | Account (`'account'` / `'account_pin'`) | Trip Admin (Account-Only) |
| :--- | :---: | :---: | :---: | :---: |
| Add regular expenses & solo expenses | Yes | Yes | Yes | Yes |
| Record / undo **Settlement** (`type === 'settlement'`) | **Payer or Receiver** | **Payer or Receiver** | **Payer or Receiver** | **Yes (any settlement)** |
| Create / edit **Sub-groups** (`Auto 1`, `Apartmán B`) | Yes | Yes | Yes | Yes |
| Edit / soft-delete *open* member's regular expense | Yes *(logged + undoable)* | Yes *(logged + undoable)* | Yes *(logged + undoable)* | Yes *(logged + undoable)* |
| Edit / soft-delete *protected* (`pin`/`account`/`account_pin`) member's expense | **No** | **`claimedByUids` only** | **`claimedByUids` only** | **Yes (emergency override, logged)** |
| Edit `paymentProfiles/{memberId}` (Trip IBAN/Revolut/TWINT) | **No** *(add PIN or Account)* | **`claimedByUids` only** | **`accountOwnerUid` only** *(temp PIN guests denied)* | **No — strictly owner-only** |
| Save reusable Global Wallet (`users/{uid}.savedPayments`) | **No** | **No** | **Yes (`isNonAnonymousAuth()`)** | **Yes** |
| Receive Web Push notifications | **No** *(skipped before profile read)* | **Yes (this device)** | **Yes (all devices)** | **Yes** |
| **Rename own display name** | **Own claimed slot** | **`claimedByUids` only** | **`accountOwnerUid` only** | **Yes (any member)** |
| Archive/merge members, promote/demote Trip Admins (`set-admin`, Account-only), release claims (`release-claim`, no invite auto-rotate), rotate invite link | Add placeholder (`<= 50` active cap) | Add placeholder (`<= 50` active cap) | Add placeholder (`<= 50` active cap) | **Yes** *(creator `adminUids[0]` pinned against co-admin demotion/eviction/archive/merge/PIN-reset)* |

---

## 3. Core Functional Features

### 3.0 Startup (`Domov / Výlety`), Classical Onboarding v2 (`W1` / `W1b` / `W2` / `Degraded`) & 2-Step Invite (`Pozvánka`) Flows
- **Explicit 11-Row Top-to-Bottom Routing (`resolveActiveScreenKind()` in `src/App.tsx`):**
  1. `route === 'account'` → `AccountSettingsView`
  2. `pendingInvite !== null` → `InviteJoinView` (2-step classical invite)
  3. Active trip / hydrating trip / Demo trip → Trip views or `TripHydrationCard`
  4. `isNoSession` (`isWipedSession || authRevokedNoSession || isWiping`) → `guestHomeEntered ? W1b : W1` (with 1-line session-expired notice on `authRevokedNoSession`, zero orphan anonymous sign-in)
  5. `bootPhase === 'booting'` (cold cloud boot, `!authTransition`) → neutral `BootingView` + neutral header (no `PwaInstallBanner`, no Update banner)
  6. `authTransition` active on `W1` / `W1b` / `W2` → preserves the pre-transition screen instance mounted in busy state so `<InlineAuthForm>` never unmounts mid-login
  7. Any trip (including archived), any `myTripRequests`, or `account.isPlatformAdmin === true` → `HomeView`
  8. `bootPhase === 'degraded'` (account/trips boot failure — strictly decoupled from background `adminCheckStatus`) → `DegradedHomeView` (coalescing Retry + `<PasteInvitePanel>` + Demo Trip card + `Profil` pill)
  9. `!supportsAccountLinking` (plain local mode) → `HomeView`
  10. `!account.isAnonymous` (signed-in 0-trip non-admin, or while `adminCheckStatus` is `'pending'`/`'failed'`) → **`W2` (`SignedEmptyView`, non-tunneled)** showing `Účet: <email>`, unverified-email callout, optional subtle admin-check retry when `adminCheckStatus === 'failed'`, `<PasteInvitePanel>` as sole primary CTA, and Demo Trip card
  11. `account.isAnonymous` (0-trip guest) → `guestHomeEntered ? W1b : W1`
- **Classical Welcome Landing (`W1` — `WelcomeLandingView`) & Guest Home (`W1b` — `GuestHomeView`):**
  - Centered `max-w-2xl` with tunneled `AppHeader` (`Brand | SK/CS/EN 16px <select> w/ white chevron | Theme toggle`, zero `Profil` pill) and `<SyncStatusBar>` gated strictly on `!isOnline || totalConflicts > 0 || totalQueuedCount > 0`.
  - In `isStandaloneDisplayMode()` with 0 trips (`D4`), promotes expanded `<PasteInvitePanel>` (`Otvoriť výlet cez pozývací odkaz` / `Open Trip via Invite Link`, matching `PwaInstallGuideModal` Step 3 verbatim) to the top of `W1`.
  - Card 1 (`S1-B` / Guest Mode enabled by default): Email-only `Log in | Sign up` (`Log in` default). When the `guestMode` feature flag is **`ON` (default)** globally (via `appConfig/featureFlags` or compiled default) or overridden for the current tab via a shareable `?flag_guest=on` link (when `allowUrlOverrides` is `ON`; `flag_*` params are parsed from hash/search, stripped immediately from the URL bar, persisted in `BASE_URL`-scoped `sessionStorage`, and preserved across invite reloads, `D6-A` switches, and Step 1b discards), Card 1 additionally renders `"or"` → **`Pokračovať bez účtu` / `Continue as guest`** + concise helper + **`Compare options`** (`AccountCompareDialog`, compact 4-column modal without any Safari 7-day note or redundant `(i)` popover) → `<PasteInvitePanel>` + invite-only note. When `guestMode` is toggled **`OFF`** by a Platform Admin (or via `?flag_guest=off`), new visitors see a clean Account-only entry card with zero Guest CTA or compare button (`D2`, `D7`); existing anonymous guests keep 100% access to their already-joined trips, while joining a *new* trip via invite prompts Account-only Step 1 (upgrading their anonymous session in place via `linkWithCredential` with zero data loss) unless `?flag_guest=on` is present. Card 2: Prominent Demo Trip card (`getDemoTripName(locale)`), paired with non-bait `← Späť na úvod` / `Mám pozývací odkaz` Demo exit buttons for 0-trip non-admins (`AppStatusBanners.tsx`).
  - **Cold Denied-Link Notice:** All 4 unauthorized / post-wipe trip or expense deep-link branches clear the hash (`setBrowserTripHash(null)`), retain `{ tripId, expenseId }` for automatic post-login open if authorized, and surface a dismissible neutral `<Callout>` (`K tomuto výletu nemáte prístup`) across `W1`, `W1b`, `W2`, and `HomeView`.
- **Startup / Multi-Trip Home Screen (`HomeView`, `/#/`):**
  - Lists **Active Groups & Trips** (2-column grid on `>= 1024px`: trip name, base currency badge, member count, **My Cost**, and live **`+` / `−` Net Balance**) and **Archived Trips** (`Archivované` badge + historical personal trip cost).
  - Includes **`+ Nový výlet` (Create / Request Trip)** centered `max-w-2xl` progressive 4-stage flow:
    1. **Stage 1 (`0` real joined trips):** Brand-aware invite-only explanation (`RozdelMúdro` / `FinanceSplit`), 1-tap **`Vyskúšať ukážkový výlet →`** button to explore the Demo Trip immediately, and a shortcut to sign into an existing linked account.
    2. **Stage 2a (`>= 1` real trip, anonymous):** Numbered `1.`–`3.` checklist prompting the member to link Email + `>= 14`-char Password in `Profil` (with an inline **`← Pokračovať k žiadosti o výlet`** button in `Profil` to return straight to the flow).
    3. **Stage 2b (`>= 1` real trip, email linked, `emailVerified === false`):** Numbered checklist prompting inbox verification, with **`E-mail mám potvrdený — skontrolovať`**, **`Znova odoslať overovací e-mail`**, and automatic `focus`/`visibilitychange` verification refresh when returning from an email app.
    4. **Stage 3 (`>= 1` real trip + `emailVerified === true`):** Proactively renders a cap notice when `>= 2` open pending requests already exist; otherwise displays the request form with a transparent privacy note (disclosing that the Platform Admin sees the requester's name + verified email during review, while `tripRequests` and `trips` in Firestore store zero email addresses), plus a **Pending / Declined Requests** section on Home. **Platform Admins** (and default offline local mode) create trips immediately, review pending requests in the dedicated Top-Bar **`Admin`** console (`Approvals` tab: `[Obnoviť]`, `[Schváliť výlet]`, and 2-step confirmed `[Zamietnuť]` without adding the Platform Admin to `trip.allowedUids`; push notifications deep-link straight to `#/account` → `Admin` `Approvals`), and newly approved empty trips display an invite callout in **`Výdavky`** leading to 1-tap invite link + QR generation in **`Výlet`**.
  - Dedicated **Read-Only 10-Member (`A–J`) Demo Trip (`demo-skitrip-tatry`)** card (`18` multi-currency `EUR`/`CHF`/`CZK` expenses + live synthetic QR previews with zero Firestore/IndexedDB writes).
- **2-Step Classical Invite Workflow (`InviteJoinView`, `/#/t/<tripId>?k=<inviteSecret>`):**
  - **Chrome & Banner Discipline (`D3-A`):** Normal Invite Steps `1`, `1b`, and `2` render the tunneled header (`← Späť | Brand | SK/CS/EN | Theme`) and gate `<SyncStatusBar>` on offline/conflicts/outbox, while `hydrate-failed` and error cards retain `invite-header-account-btn` (`Profil`). `PwaInstallBanner` is suppressed via `suppressBanner` (keeping its modal host mounted) on `'booting'`, `authTransition`, `W1`, and **all** Invite steps, with zero post-join iOS guest storage scare banners across `PwaInstallBanner`, `PwaInstallGuideModal`, and `PushAndInstallCard`.
  - **Parallel Cold-Invite Resolution:** Runs `previewInvite`, `resolveInviteAccountContext` (`~12s` bounded retry card on error, never blocking existing `pendingInvite.error`), and zero-network local IndexedDB `getAllOutboxMutations()` hydration in parallel.
  - **Step 1 (`S1-B`, auto-skipped when already signed in, already `isClaimedByMe`, or `!supportsAccountLinking`):** Displays `Pozvánka na výlet`, member count, trip name/currency/`isSettled` badge, `Sign up | Log in` (`Sign up` default) via `<InlineAuthForm>` → `"or"` → 1-tap **`Pokračovať bez účtu` / `Continue as guest`** + concise helper + **`Compare options`** (`AccountCompareDialog`, zero `(i)` popover and zero Safari 7-day note) + `<RecaptchaNotice />`, tracking per-trip `rm_invite_guest_step1_v1` separately from `W1b`. Because unprotected Open Guest slots are freely re-enterable via the trip invite link, tapping `Continue as guest` advances straight to Step 2 in 1 tap on every platform (including iOS Safari, non-Safari iOS browsers, and chat in-app webviews) with zero pre-join install/webview walls; optional `PwaInstallGuideModal` retains `isInAppWebview()` detection strictly for Apple's Add-to-Home-Screen webview limitation. Signing into an account that already owns a member on the invited trip auto-enters the trip once any merge consent settles.
  - **Step 1b (Reload-Safe Merge Consent):** Driven strictly from `Boolean(pendingAnonymousTransfer)` (suppressing duplicate `global-merge-consent-banner` only while rendered), handling `isTokenExpired`, gating both Merge and Discard until `signedInTripsConfirmed` (with inline Retry), and wiring `<InlineConfirm>` Discard with `{ preserveActiveInvite: true }`.
  - **Step 2 (`isClaimedByMe`, `D6-A`, `M1`, Hardened `C1`, `D2-A` `M2`):** Shows `Krok 2 z 2` only when Step 1 was visited; renders a non-destructive inline preview-refresh retry callout blocking Step 2/`isClaimedByMe` on refresh errors; renders a standalone 1-tap **`Otvoriť výlet`** card when `isClaimedByMe` (hiding `C1`/`M2` and entering directly via `selectTrip` + `consumePendingExpenseDeepLink` when already in `trips`); surfaces `D6-A` `Zmeniť účet` / `"Nie ste {meno}?"` behind shared `<WipeSessionConfirm>` on both Step 2 and `isClaimedByMe` (clearing any stale partial-wipe warning and hiding Retry once authenticated, with a `Continue anyway` dismiss label that restores heading focus while signed out); displays `M1` 3-form social proof; renders hardened **`C1`** full-row `>= 48px` `appearance-none` radio cards with `:has(>input:focus-visible)` rings, sibling `+ Nie som v zozname` input (auto-opened when 0 available without `"Voľné mená (0)"`), split diacritics-insensitive available/taken duplicate-name warning, jump link (`> 8` available), safe-area sticky CTA + `MEMBER_ALREADY_CLAIMED` preview refresh; and renders **`D2-A` `M2`** `"Už vo výlete"` sorted locked-first with a single admin hint above, plain `<li>` unlocked rows, first 5 rows in page flow (zero inner scroll) + `Zobraziť všetkých (N)` toggle, and inline PIN `<form>` keyed by `member.id`.
  - **Single-Slot Guest Welcome Strip:** After joining as a guest (`sessionMode === 'guest' && !isReadOnlyDemo`), a dismissible neutral `<Callout>` (`rm_guest_welcome_dismissed_v1`, cleared by `wipeAllLocalData()`) offers a 1-tap shortcut to `Profil` to save a default IBAN or link an email to create a user account — never stacking with higher-priority banners (`global-merge-consent-banner`, `trip-missing-payment-banner`, conflicts, or `auth-auto-return-banner`).

### 3.1 Expense Entry (`Nový výdavok` — Stacked Fields & Preselected Checkboxes)
- **Strict Top-to-Bottom Field Order (each on its own dedicated full-width line):**
  1. **Meno / Paid by (Payer):** Full-width select defaulting to the current user (single payer -> N recipients).
  2. **Za čo / Purpose (Description):** Full-width text input on its own line.
  3. **Suma + Mena / Amount + Currency (`2+5+7`):**
     - Works in **both** the main Amount input and per-person Exact split inputs.
     - Safe AST parser (zero `eval`, max `120` chars, max parenthesis depth `16`, rejects ambiguous multi-separator numbers like `1,200.50`, guards `/ 0` and `MAX_SAFE_INTEGER`).
     - Renders `[ + ] [ - ] [ × ] [ ÷ ] [ ( ) ]` **inline directly below the Amount input** (so iOS Safari's virtual keyboard never covers it!) with live preview (`= 54.50 EUR`).
  4. **Dátum / Date:** Full-width selectable `<input type="date">` defaulting to today (`YYYY-MM-DD`), easily changed for past receipts (drives historical FX lookup).
  5. **Pre koho / Included People (Interactive Checkboxes — Preselected All by Default!):**
     - **Default state on new expense:** **All active trip members are checked (`[x]`) by default** so the common *"everyone minus one person"* case takes a single tap to uncheck one name.
     - **Quick Selection Buttons & Inline Subgroup Creator (`+ Nová skupina`):** **`Vybrať všetkých` (Select all)**, **`Zrušiť výber` (Clear all)**, **`Len ja` (Just me — solo expense)**, saved subgroups (`Auto 1`, `Apartmán B`), plus an inline **`+ Nová skupina` button** right next to them (pre-seeded with the currently checked members so creating e.g. `Auto 2` mid-receipt takes 3 seconds; subgroups can also be added/edited/deleted anytime in `Výlet`).
     - **Explicit Per-Member Checkbox Rows:** Every member appears in a clean vertical list (`[x] Name` on the left + live calculated share `13.63 €` or Exact/Share/`%` input on the right) so users can selectively check/uncheck any combination of people.
     - **Strict `isSolo` rule (`Len ja`):** `type === 'expense' && recipients.length === 1 && recipients[0] === payerMemberId`. Adds `€0.00` to net group balances (zero impact on settlements, zero push notifications to others) while adding to **My Trip Cost (`Spent`)**.
- **4 Split Modes (all rendered in the split-mode switcher):**
  1. **Equal (`Rovnako`)** — even split across checked members.
  2. **Exact (`Suma €`)** — exact amounts per checked person with live remaining counter.
  3. **Shares (`Podiely`)** — weights (`1×`, `2×`, `0.5×`) with live euro share preview.
  4. **Percentage (`Percentá %`)** — per-person `%` input (auto-initialized evenly across checked members, e.g. `34% / 33% / 33%`) showing live euro equivalent per person and a live **`Súčet: X % / 100 %`** validation status. Raw `splitInputs` are stored alongside `splitsBaseMinorUnits` so re-editing preserves original inputs.
- **In-Flow Save Footer & Batch Entry (`Uložiť + ďalší` / `Save + next`):**
  - Uses a clean in-flow form footer (`expense-sticky-footer`) that never overlaps participant selection chips or member rows on compact viewports (`wcag258` `target-size` compliant).
  - When creating expenses, provides both **`Uložiť výdavok` (`Save expense`)** and **`Uložiť + ďalší` (`Save + next`)** for rapid receipt batch entry—retaining payer, date, currency/FX mode, participants, and split mode across consecutive entries, showing a confirmation banner with **`Resetovať` (`Reset`)**, and switching the top cancel action to **`Hotovo` (`Done`)** once at least one expense is saved in the batch.
- **Direct Shareable Expense Permalinks (`/#/t/<tripId>/e/<expenseId>`):**
  - 1-tap Share (`navigator.share` / clipboard copy); omits `inviteSecret` so outsiders get `PERMISSION_DENIED`. Soft-deleted targets display a *"Deleted expense — Restore"* banner; unauthenticated visits save `pendingExpenseId` in `sessionStorage` and jump straight to it after sign-in/join.

### 3.2 Multi-Currency, `0`-Decimal Currencies & Historical FX
- Supports currency-aware minor units via `CURRENCY_DECIMALS` (`HUF: 0`, `JPY: 0`, default `2` for `EUR`, `CHF`, `CZK`, `PLN`, `GBP`, `USD`).
- Fetches historical ECB rates for **`expenseDate`** from Frankfurter API (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, rate sanity-checked `0 < rate < 1e6`) with IndexedDB offline fallback.
- **Manual Revolut Override:** Payer can override either the FX rate or exact converted base amount charged on their card, locking `baseAmountMinor` permanently.

### 3.3 Minor-Unit Exact Math & Deterministic Settlements
- Strict server + client invariants: `originalAmountMinor > 0`, `baseAmountMinor > 0`, `fxRateToBase > 0`, **`every split >= 0`** (blocking negative-split credit forgery!), and **`sum(splitsBaseMinorUnits) === baseAmountMinor`** via **Largest Remainder (Hamilton) apportionment** with deterministic `(expenseId, memberId)` hash tie-breaking.
- **Balance View (with PR #2):** Filter by person (*Me* / *All*); displays **Net Balance**, **My Trip Cost (`Spent`, excluding settlements)**, and **Paid Out-of-Pocket**.
- **Min-Cash-Flow Settlements (`Vyrovnanie / Balances`):**
  - Deterministic tie-breaking `(abs(balance) desc, memberId asc)` grouped by role (**You owe** → **Owed to you** → **Other transfers**).
  - Role-aware actions: **Payer** sees **`Zaplatiť` (`Pay`)** + **`Označiť uhradené` (`Mark as paid`)**; **Receiver** sees an inline `<CopyButton>` **`Pripomenúť` (`Remind`, native share with `AbortError` cancel guard + clipboard fallback)** + **`Označiť uhradené`** (never a confusing `Pay` button to pay themselves) plus a `<Callout variant="primary">` prompt to add payment details when owed money without a saved IBAN/Revolut/TWINT; **Trip Admins** can also mark third-party transfers as paid.
  - **3-Second Smooth In-Place Undo (`3000ms`):** Clicking **`Označiť uhradené`** (or marking paid inside `PaymentModal`) immediately persists the settlement to storage/Outbox while keeping that exact row in its slot for `3s` as `✓ From → To · ~~Amount~~ · Uhradené` with an inline **`[↺ Späť]` (`Undo`)** button and a GPU-composited `60/120fps` `scaleX` progress bar (pausing on `[↺ Späť]` hover/focus, with zero page/row jump even when settling multiple rows in sequence). The `All Settled!` summary card is gated on `displaySections.length === 0` so it never flashes prematurely while a 3-second Undo row is still visible, and desktop 2-column headings (`Vyrovnanie po výlete` / `Prehľad členov`) align horizontally.

### 3.4 Post-Trip Settlement & Owner-Only Payment Helpers (QR, Revolut, TWINT)
- **Post-Trip Workflow (No Dedicated Nav Clutter):** Because groups typically settle up **once after the trip ends** rather than continuously, there is no top-level `"QR Pay"` navigation tab. Instead:
  1. Each member configures their own optional **IBAN**, **Revolut (`@username`)**, and/or **TWINT (`+41` phone)** inside **`Výlet / Trip`** (zero-detour first-time inline setup with checked-by-default global sync) or **`Profil / Profile`** (global defaults synced cleanly to active trips without clobbering per-trip custom overrides). Non-owners (including Trip Admins) can **never** pre-fill or edit another member's banking details.
  2. In **`Vyrovnanie / Balances -> Vyrovnanie po výlete`**, clicking **`Zaplatiť / Pay`** on a transfer `From -> To` opens a scroll-locked `dvh` `ModalSheet` displaying **only the payment methods configured by that claimed owner** (`configuredByOwner === true`) with a `<SegmentedControl role="tablist">` QR switcher (`PAY by square` / `QR Platba` / `SEPA EPC`), specific inline `<CopyButton>`s (`IBAN`, `Amount`, and `Note` / `TWINT Phone`, `Amount`, and `Note`), secondary Revolut link (`subtle disabled` in read-only Demo), and a single pinned Primary **`Označiť ako uhradené`** footer button — or a 1-tap **`Požiadať o platobné údaje` (`Request payment details`)** share/copy action (with `AbortError` cancel guard) that sends the recipient a direct trip or invite link to enter their own IBAN/Revolut/TWINT.
  3. **`ConflictReviewModal`:** Presents symmetric Ocean Blue (`--rm-diff-*` + `≠`) side-by-side Mine vs. Server diff cards, wires `subtitleId` (`aria-describedby`) and `aria-expanded` on the custom merge editor, and pins resolution actions in the `ModalSheet` `footer` with strictly one Primary CTA at a time.

| Method | Standard / Format | Offline? | Validation & Sanitization Rules |
| :--- | :--- | :---: | :--- |
| **Slovak IBAN (`SK…`)** | **`PAY by square`** (`bysquare`, pure-ESM lazy chunk) | **Yes** | Mod-97 IBAN validation; strips `\t\r\n`, bidi, and lone surrogates; Latin + Cyrillic ASCII transliteration; pre-fills amount, currency, holder name, and smart-budgeted `"RozdelMudro: <Payer> - <Trip>"` (`<= 140` ASCII chars). |
| **Czech IBAN (`CZ…`)** | **`QR Platba` (`SPD*1.0*`)** | **Yes** | Latin + Cyrillic ASCII transliteration, strips `*`/`%` delimiters, enforces `RN <= 35` & smart-budgeted `MSG <= 60` chars (preserving brand + payer first, trimming only trip preferring clean word boundaries and omitting `< 4`-char stubs); warns if currency `!= CZK`. |
| **EU / SEPA IBAN** | **EPC QR (`BCD` v002)** | **Yes** | **Strictly `EUR`-only** (hidden/disabled or explicit ECB EUR conversion toggle when `baseCurrency != 'EUR'`); strips `\r\n` and lone surrogates; `holderName <= 70` chars; smart-budgeted `"RozdelMudro: <Payer> - <Trip>"` (`<= 140` chars) clamped to EPC069-12's strict `331`-byte UTF-8 QR Version 13-M payload limit; requires BIC for non-EEA SEPA (`CH`, `GB`). |
| **Revolut** | `https://revolut.me/<revtag>/<ccy><amount>/<note>` | Link | Enforces `revtag` regex `^[a-zA-Z0-9._-]{1,32}$` (prevents path injection!), lowercase `<ccy>`, smart-budgeted `<Brand>:<Payer>-<Trip>` (`<= 40` ASCII chars, spaces -> `_`, preserving brand + payer first and omitting `< 4`-char stubs), `rel="noopener noreferrer"`. |
| **TWINT** | **1-Tap Copy `+41` Phone, Note & `CHF` Amount** | **Yes** | Enforces `^\+41[0-9]{9}$` (no custom image/URL uploads). Displays payment note with 1-tap Copy Note, plus offline-cached ECB `EUR -> CHF` helper labeled *"Approx. cached ECB rate (date)"* when trip is not in `CHF`. |

### 3.5 Compact Date-Grouped Expenses Feed, Unified W3 `1152px` Responsive Layout & Safe Export
- **`Výdavky / Expenses` Content Rules (Compact Splitwise-Style Feed):**
  - Groups expenses chronologically by date header (with daily spend subtotal), showing description (expanding to full non-truncated wrapped text on row open), compact payer + group tag (`Všetci (6)` / `Auto 1 (4)`), iconized Ocean-Blue `<Badge variant="solo">` on Solo entries, solid Ocean-Blue `<Badge variant="conflict">` (`≠`) across all 5 conflict sites, and personal net impact (`vrátia vám` / `váš podiel` / `mimo vás`) on the right.
  - Expanding any row reveals the full audit breakdown: date, payer, original foreign FX amount, **explicit included-participant names & per-person share chips**, plus `srContext`-annotated **Edit**, **Duplicate** (pre-fills a new draft), inline `<CopyButton>` **Share Link** (opens the native share sheet where supported or copies `#/t/<tripId>/e/<expenseId>` cleanly without hijacking URL focus), and **Delete / Undo settlement** actions (with a FAB-clear sticky Undo bar).
  - Search, member filter (*Involving me only* / specific member), sort order, CSV/TSV export, and Activity History stay tucked behind spatially aligned `Filtrovať` (collapsible with an active filter count badge + 1-tap `Clear filters`) and `Export a história` toggles (rendering `ActivityLogPanel` side-by-side on `>= 1024px` desktop when opened).
  - **No confusing `"Pending"` bank jargon:** Online synced expenses show zero sync badge; an expense entered without internet shows explicit plain language (*"Offline"* pill + *"Uložené v zariadení — odošle sa po pripojení"*).
- **Navigation & Unified W3 `1152px` (`max-w-6xl`) Responsive Viewports:**
  1. **Mobile (`< 680px` — Fold Cover `344×882` & iPhone 15 Pro `393×852`):**
     - **Row 1 (Green Top Bar `#15803D`):** `[← Výlety] Trip Name` on the left + crisp white `[+ Výdavok]` (`[+]` below `390px`), `[Bell]` Notification Inbox, and `[Person]` Profile buttons on the right, respecting `viewport-fit=cover` safe-area insets.
     - **Row 2 (Segmented Tab Control):** 4-button segmented bar (`Výdavky` | `Vyrovnanie` | `Štatistiky` | `Výlet`) with active pill + underline state, paired with a persistent bottom-right `+` FAB across all trip tabs except the expense form.
  2. **Tablet (`680px–1023px` — iPad Mini `744×1133` & Unfolded Fold `884×1104`):** Single-row green header with inline underlined active tab pills, compact `+ Výdavok` up to `1024px` so trip titles never clip, `[Bell]` Notification Inbox + `[Profil]` button (icon-only below `840px`, labeled `>= 840px`), and unified `max-w-6xl` (`1152px`) container alignment.
  3. **Desktop (`>= 1024px` — FullHD `1920×1080` & 4K UHD `3840×2160`):** Zero width jumping across tabs—every primary view (`Home`, `Výdavky`, `Vyrovnanie`, `Štatistiky`, `Výlet`, `Profil`) aligns flush with the `max-w-6xl` (`1152px`) header using balanced 2-column desktop grids (`lg:grid-cols-2` / `lg:grid-cols-12`) so individual cards and rows remain ~`480–640px` wide, while standalone single-column forms (`ExpenseFormView`, `InviteJoinView`) center cleanly at `max-w-2xl` (`672px`).
- **Formula-Safe CSV & Google Sheets TSV Export:**
  - `.csv` (UTF-8 BOM, RFC-4180 quoted) + **1-click `"Copy for Google Sheets (TSV)"`**.
  - Normalizes all ASCII + Unicode line/cell breaks (`\t`, `\r`, `\n`, `\v`, `\f`, `\u0085`, `\u2028`, `\u2029`) to spaces, strips control/bidi format characters (`\p{Cf}`), prepends `'` to any string matching `/^[\s\p{Cf}\u0000-\u001F\u007F-\u009F"']*[=+\-@|%\uFF1D\uFF0B\uFF0D\uFF20]/u` (blocking quoted TSV `=IMPORTDATA` bypasses), RFC-quotes TSV cells containing `"`, and **never** exports emails, IBANs, or phone numbers.
- **Append-Only Activity Log & Safe Undo:** `Undo` executes as a standard guarded mutation incrementing `revision` (warning if newer edits occurred since that log entry) and respecting Entry PIN Locks.
- **Dedicated `Štatistiky pre fajnšmekrov` (Expert Stats Screen):**
  - `<SwitchRow>` toggle to include/exclude personal **`Len ja` (Solo)** expenses.
  - **4 Top Equal-Height `<Card>` KPI Cards:** **(1) Total Shared Group Spend** (+ daily average), **(2) My Total Cost (`Spent`)** (broken into Shared + Solo & daily average), **(3) Top Payer ("Bankár výletu")** (who fronted the most money & % of group payments), and **(4) Highest Consumption** (+ single largest trip expense).
  - **Charts & Breakdowns (Invariant 4-Card Palette — `--rm-primary` Paid/My Share/Payer Share, `--rm-chart-shared` Shared Group Spend, `.rm-solo-hatch` + `<Badge variant="solo">` Solo):**
    1. **Paid Out-of-Pocket vs. Personal Cost (`Spent`)** grouped horizontal bar chart for every member.
    2. **Daily Spending Timeline** bar chart (**Group Spend** vs. **My Share** per day).
    3. **Top Largest Expenses & Payer Card Share** table/breakdown.

### 3.6 Locked Visual Theme (RozdelMúdro v2 Green), Mild-Daltonism Readability & WCAG 2.2 AA
- **Selected Visual Identity — RozdelMúdro v2 Green + System Sans (`src/styles/index.css`):**
  - **Light Mode (Crisp Surface & Daltonism-Friendly Separation):** `#15803D` (`green-700`) header bar with white text, underlined `#052E16` active tab pills, and white `[+ Výdavok]` CTA (`#14532D` text); `#EEF2F6` cool-tinted page canvas so `#FFFFFF` cards stand out clearly with `#94A3B8` (`1px`) card borders and `#64748B` input borders; teal-shifted positive (`#065F46`) vs. crimson (`#BE123C` on `#FFE4E6`) balances, warm `#FEF3C7` (`amber-100`) warning tint separated from `#DCFCE7` green soft fill, and **Ocean Blue (`#E0F2FE` / `#0284C7` / `#0C4A6E`)** conflict diff highlights; framed `#E2E8F0` (`#64748B` border) chart tracks with **Ocean Blue (`#0284C7`) + `.rm-solo-hatch` diagonal stripes** on `Len ja` (`Solo`) segments instead of red-green-confusable brown.
  - **Dark Mode:** `#14532D` deep green header, `#4ADE80` primary buttons (`#052E16` text), `#0F1310` canvas / `#171C18` cards / `#435047` borders, `#34D399` positive vs. `#FDA4AF` negative, `#38BDF8` hatched `Solo` chart bars, and **Ocean Blue (`#0C3B5E` / `#38BDF8` / `#F0F9FF`)** conflict diff highlights (`10.4:1` contrast on `#171C18` cards); synchronous pre-paint `rm_theme` sync in `public/frame-buster.js` prevents Light/Dark reload flash.
  - **Consistent Controls, Sign Symmetry & Zero "Vibecoded" Fluff:** Monochrome `18×18px` SVG checkboxes, `w-11 h-6` sliding pill switches with `✓` inside `ON` thumbs, explicit `+` / `−` sign symmetry across `Výdavky` (`váš podiel`) and `Vyrovnanie` personal transfers, `✓` / `!` / clock / lock / `≠` non-color SVG cues across all inline notices, `border-l-4` alerts/warnings, live split math bars, `PIN` badges, and `ConflictReviewModal` field diffs — zero decorative OS emojis.
- **WCAG 2.2 AA Verified (`@axe-core/playwright`):** `≥4.5:1` text contrast and `≥3:1` control/track contrast in Light & Dark modes, redundant non-color cues (signs, strikethrough, icons, diagonal hatch, active underline), `≥16px` inputs (no iOS auto-zoom), `tabular-nums` money alignment, `≥44×44px` touch targets, `[overflow-wrap:anywhere]` long-string safety down to `344px`, `aria-live="polite"`, and `prefers-reduced-motion`.
- **Responsive Async Feedback & Reduced-Motion Discipline (`D2-A`, `D4-A`):** Interactive async actions use `<Button busy>`, `<SelectableRow busy>`, and `<InlineConfirm busy>` backed by synchronous `useRef` locks (`useAsyncAction` / `useKeyedAsyncAction`) rather than bare `'…'` labels or native `disabled` traps while busy (`busy` retains focus via `aria-disabled="true"` and suppresses click/`Enter`/`Space` while keeping `Tab`/`Escape` working, renders inline monochrome 3-dot SVGs under `prefers-reduced-motion`, and prevents idle `344px` width inflation). Non-interactive loading placeholders gate spinners behind `useDelayedFlag(150)` inside persistent pre-mounted `role="status" aria-live="polite"` containers (`TripHydrationCard`, `InviteJoinView`, QR loaders, `FxOverridePanel`).

### 3.7 Screen Blueprints (ASCII)

#### Blueprint 1 — Startup (`Domov / Výlety`) & Mobile Trip View (`iPhone 393px` / `Fold 344px`)
```text
┌────────────────────────────────────────┐   ┌────────────────────────────────────────┐
│ RozdelMúdro          [Bell] [Profil]   │   │ [← Výlety] Skitrip [+ Výdavok][Bell][P]│ ← Clean green bar + 3px busy bar
├────────────────────────────────────────┤   ├────────────────────────────────────────┤
│ Synchronizované · 09:41    [↻ Obnoviť] │   │ [Výdavky] [Vyrovnanie] [Štat.] [Výlet] │ ← Underlined active tab
├────────────────────────────────────────┤   ├────────────────────────────────────────┤
│ Aktívne skupiny a výlety  [+ Nový výlet]│  │ Výdavky (12)   [Filtrovať] [Export…]   │
│ ┌────────────────────────────────────┐ │   │ Pi 29. nov               Spolu 414,50 €│
│ │ Skitrip Jasná & CH [EUR]  +64,50 € │ │   │ ┌────────────────────────────────────┐ │
│ │ 6 členov · Môj náklad: 312,00 €    │ │   │ │ Skipass Jasná        vrátia +60,00€│ │
│ ├────────────────────────────────────┤ │   │ │ Platil: Martin · 360 € · Všetci(6) │ │
│ │ Chata Silvester [EUR]     −18,50 € │ │   │ ├────────────────────────────────────┤ │
│ │ 8 členov · Môj náklad: 95,00 €     │ │   │ │ Večera Koliba         podiel 13,63€│ │
│ └────────────────────────────────────┘ │   │ │ Zaplatili ste 54,50 € · Auto 1 (4) │ │
│ Archivované výlety                     │   │ └────────────────────────────────────┘ │
│ ┌────────────────────────────────────┐ │   │                                    (+) │
│ │ Chorvátsko 2026      [Archivované] │ │   └────────────────────────────────────────┘
│ │ Môj náklad: 684,00 €               │ │
│ └────────────────────────────────────┘ │
└────────────────────────────────────────┘
```

#### Blueprint 2 — Unified `1152px` (`max-w-6xl`) Header-Flush Desktop (`>= 1024px`)
```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ [← Výlety] Skitrip Jasná 2027  [Výdavky] [Vyrovnanie] [Štatistiky] [Výlet] [+ Výdavok] [Bell] [Profil] │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│   1152px Header-Flush Workspace (max-w-6xl mx-auto, 2-column grids on >= 1024px):        │
│   • Výdavky: Date-grouped Splitwise feed (expandable shares/FX) + side-by-side History   │
│   • Vyrovnanie: 3 KPI cards + 2-col [Role-grouped Settlements (3s inline Undo) | Members]│
│   • Štatistiky: 4 KPI cards + 2-col [Paid vs. Spent (framed + Ocean-Blue hatch) | Daily] │
│   • Výlet: Hero banner + 2-col [Invite + Members + Archive Trip | My Trip Setup + Groups]│
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Offline Outbox, Conflict Resolution, PWA Install & Detailed Push

- **PWA Install:** **Android** gets a 1-tap native `"Install App"` button (`beforeinstallprompt`) + immediate browser Web Push; **iOS / iPadOS** gets a dismissible optional 2-step `Share -> Add to Home Screen` guide and illustrated `PwaInstallGuideModal` (with `<SegmentedControl role="tablist">` platform switcher and Apple Add-to-Home-Screen in-app webview tip). `PwaInstallBanner` supports `suppressBanner` (keeping the modal host mounted while hiding the top strip on `route === 'account'`, `'booting'`, `authTransition`, `W1`, and Invite steps).
- **Connection Status & Revision-Aware Offline Outbox:**
  - Top-bar status chip (`SyncStatusBar`, `D5-A`) shows **Online & Synced** (*"Last sync 14:22"* — kept strictly outside `aria-live` when idle, with concise passive-update announcements `"Výlet bol aktualizovaný"` / `"Výlet byl aktualizován"` / `"Trip updated"` emitted via one pre-mounted `sr-only` polite region and auto-cleared after `2.5s`), **Offline** (*"Last synced 14:22 — changes save locally and auto-sync when online"*), or **Queued Edits** (*"3 changes waiting to sync"* + manual **Retry Sync**). Unchanged passive probes remain 100% invisible.
  - **Why an explicit IndexedDB Outbox:** Firestore `runTransaction` fails offline, and raw queued `updateDoc` calls get silently rolled back on `revision` mismatch. Our thin **IndexedDB Outbox** (`{ opId, tripId, expenseId, baseRevision, baseSnapshot, proposedPayload }`) coalesces multiple offline edits to the same expense and drains via `runTransaction` on reconnect:
    - `server.revision === baseRevision` -> commits cleanly (`revision + 1`), using **`D3-A` scoped save refresh** (`[getTripWorkspace(tripId, { includeActivity: true }), safeGetOutboxMutationsForTrip(tripId)]` online; `outboxByTrip[tripId]` only offline) to avoid redundant global account/trips/admin fan-out.
    - `server.revision !== baseRevision` -> transitions Outbox item to `conflict` and opens the **Side-by-Side Conflict Review Modal** (**Keep Mine** / **Keep `<User>`'s** / **Edit & Merge**), logging all versions in `ACTIVITY_LOG`.
  - **Dirty-Draft & Frozen-Anchor Safety Across Background Refreshes:** `ExpenseFormView` freezes its server edit anchor on mount (auto-reseeding after conflict resolution and showing a calm Ocean Blue `"Reload latest"` notice if remote edits arrive), secondary settings forms preserve dirty drafts (`data-rm-unsaved-draft="true"`), SW deep-link clicks (`RM_NAVIGATE_DEEP_LINK`) show a non-blocking inline banner instead of discarding unsaved edits, and `PaymentModal` freezes recipient payment details until explicit `"Refresh QR"`.
  - **Quota-Safe Passive Auto-Refresh (Triggers 1–3, Zero Backend Deploy):** Read-only `isPassiveRefreshing` (isolated from `isSyncing`, `<HeaderAsyncProgressBar>`, `<main aria-busy>`, and `canReloadSafelyNow()`, and never clearing `activeWorkspace` on passive errors) keeps open trips fresh via:
    1. **Trigger 1 (`visibilitychange` / `focus` resume):** `30s` cross-tab cooldown (`BASE_URL`-scoped `localStorage` + `BroadcastChannel` + `try/catch` Web Locks) running a 2-read `probeTripVersion(tripId)` and passively refreshing only on `updatedAtIso !==` (`> 30 min` hidden/stale triggers full passive reconcile; `60s` Home cooldown without admin checks; `online` reconnect drains queued outbox via tracked `syncNow()` or runs passive probe when empty; `maybeAutoVerify` calls `reload(user)` with `0` Firestore reads while still unverified).
    2. **Trigger 2 (Validated SW push hints):** `src/sw.ts` attaches safe-ID-validated (`1..128` chars) optional `tripId` (zero PII/secrets) to `RM_INBOX_UPDATED`, validated via shared `src/pwa/swMessageGuard.ts` (`origin` + active controller + `BASE_URL` `scriptURL` scope) and coalesced over `1.5s` (`12s` per-trip cooldown; pending hints are preserved in dirty state on tab hide; `tripId` pushes while on Home mark Home dirty and trigger a coalesced Home refresh; non-active/hidden trips mark dirty only; `refreshAdmin` isolated to verified admin pushes).
    3. **Trigger 3 (`D1-A` visible-only single-doc `onSnapshot`):** Attached strictly while visible + online + active non-demo trip + active session + active user (`15 min` inactivity auto-detach via throttled capture-phase listeners), with strict canonical ISO-8601 validation, value-compared snapshots, `60s`-TTL `ownTripBumpIsoSet` echo suppression scoped to local-tab `opId`s (`2.5s` debounce / `10s` `maxWait`, `5s` min live spacing, `6` live refreshes / `5 min` per-trip budget scheduling a single trailing 2-read catch-up probe when the budget window slides open), hard-stop on `permission-denied` until next active refresh, and synchronous detach on hidden/offline/trip-switch/wipe/sign-out/unmount.
- **Granular Web Push Notifications (Detailed by Default):**
  - **Rich lock-screen details by default** (*"Michal pridal 'Skipass' (240 €) — tvoj podiel: 60 €"*), plus an optional **"Hide amounts & details on lock screen"** toggle in Notification Settings (never including IBANs/TWINT/emails).
  - Per-category toggles (`New involving me` [ON], `Edited/deleted involving me` [ON], `Settled with me` [ON], `All trip activity` [OFF]) + per-trip **Mute**. Server trigger verifies `recipientUid in trip.allowedUids`, skips `isSolo` expenses, debounces rapid edits, and prunes dead FCM tokens.

---

## 5. Subcollection Data Model & Hardened Security Architecture

> [!CAUTION]
> **Zero-Leak Privacy Invariants:**
> 1. **`email` stays strictly inside Firebase Auth's encrypted vault**—never written to `users/{uid}`, `tripRequests/{requestId}`, or `trips/{tripId}`, and never visible to other trip members. Only Platform Admins reviewing a pending trip request see the requester's live Auth email via `tripCreationGate` (`adminList`). `users/{uid}` is strictly owner-only (`uid == request.auth.uid`).
> 2. **Server-only `_secrets`, Authenticated `appConfig/featureFlags` & Locked `trips` Creation:** Direct client creation on `trips/{tripId}` is forbidden (`allow create: if false`). Platform Admin UIDs (`_secrets/platformAdmin`), feature-flag change history (`_secrets/featureFlagsAudit`, capped at `30` entries), `inviteSecretHash`, and salted PIN hashes (`trips/{tripId}/_secrets/{doc}`) enforce `allow read, write: if false` (accessible only to Admin SDK in Cloud Functions—impossible to read or brute-force from DevTools). Global feature flags (`appConfig/featureFlags`, holding strictly `{ flags: { guestMode, christmasSnow }, allowUrlOverrides, revision, updatedAtIso }` with zero actor/UID/email fields) allow authenticated single-doc `get` (`isSignedIn() && !isKillSwitchActive()`) while denying `list`, other `appConfig/*` docs, and all client writes (mutated strictly via Platform-Admin-verified `tripCreationGate` `action: 'setFeatureFlags'` accepting a non-empty subset of known boolean flags while preserving omitted keys from the existing doc, with live auth check, `bypassCache: true`, and strict CAS `expectedRevision`).
> 3. **Strictly Owner-Only IBAN Integrity:** `paymentProfiles/{memberId}` is readable only by `trip.allowedUids` and writable **strictly** by `request.auth.uid in member.claimedByUids` with `configuredByOwner == true` (neither Trip Admins nor unclaimed profiles can write banking details; third-party members cannot record or undo another pair's `settlement` transfer).

```mermaid
erDiagram
  FIREBASE_AUTH_VAULT ||--|| USER_PROFILE : "private email/password or anonymous"
  USER_PROFILE ||--o{ TRIP : "owner-only joinedTripIds"
  TRIP ||--|| TRIP_SECRETS : "_secrets (Admin SDK only: inviteHash, PINs)"
  TRIP ||--|{ TRIP_MEMBER : "members subcollection"
  TRIP ||--o{ SUBGROUP : "subgroups subcollection"
  TRIP ||--o{ PAYMENT_PROFILE : "paymentProfiles subcollection (IBAN/TWINT/Revolut)"
  TRIP ||--o{ EXPENSE : "expenses subcollection"
  TRIP ||--o{ ACTIVITY_LOG : "activity subcollection (append-only)"

  USER_PROFILE {
    string uid PK "uid == auth.uid only"
    string displayName
    string locale "sk | cs | en"
    string theme "light | dark | system"
    map savedPayments "owner template"
    map notificationPrefs "toggles + hideLockScreenAmounts + mutedTrips[]"
    array joinedTripIds
    map fcmTokens
  }

  TRIP {
    string tripId PK "128-bit random ID"
    string name
    string baseCurrency "immutable after create"
    array adminUids
    array allowedUids "max 50 UIDs; strict read gate"
  }

  TRIP_MEMBER {
    string memberId PK
    string nickname
    string protectionMode "open | pin | account | account_pin"
    string accountOwnerUid "nullable; non-anon owner UID for account modes"
    array claimedByUids "<= 3 FIFO (open), <= 5 (pin/account_pin), 1 (account)"
    bool isLocked "mirrors memberHasPin(protectionMode)"
    bool isArchived
  }

  PAYMENT_PROFILE {
    string memberId PK "validated Mod-97 IBAN, revtag regex, +41 phone"
    string iban
    string holderName
    string revtag
    string twintPhone
  }

  EXPENSE {
    string expenseId PK
    string type "expense | settlement"
    string description
    string payerMemberId
    int originalAmountMinor "> 0"
    string originalCurrency
    float fxRateToBase "> 0"
    int baseAmountMinor "> 0"
    string splitMode "equal | exact | shares | percentage"
    map splitInputs "raw inputs for lossless re-edit"
    map splitsBaseMinorUnits "all >= 0; sum == baseAmountMinor"
    string expenseDate "YYYY-MM-DD"
    int revision "monotonic +1"
    string createdByMemberId "immutable"
    string createdByUid "immutable"
    bool isDeleted
  }
```

- **Browser & Hosting Hardening:**
  - Page-level **`Referrer-Policy: strict-origin`** (satisfies Google Cloud API Key HTTP Referrer restrictions while stripping all paths/queries/hashes), `rel="noopener noreferrer"` on external links, synchronous pre-React clickjacking frame-buster (`if (window.top !== window.self)`), strict `<meta>` CSP (`object-src 'none'; base-uri 'none'; form-action 'none'`), and locally bundled Service Worker scripts (`injectRegister: false`, owned registration via `src/pwa/appUpdateManager.ts` with `updateViaCache: 'none'`).
- **PWA Versioning, Stale-UI Detection & Offline Chunk Recovery (Option V3):**
  - Bumpable client SemVer (`0.1.0` → `0.2.0` → `1.0.0`, root `package.json` + `package-lock.json` only) paired with a deterministic 12-hex content-hash `<meta name="rm-build-id">` injected strictly into `index.html`, displayed **only** inside the collapsed `Technické údaje` / `Technical diagnostics` disclosure in `Profil` (zero version strings in headers, footers, landing, or banners).
  - **Shipped-Bundle-Aware Automated Version Guard & Release Tagging (`scripts/version-bump-lib.mjs`, `scripts/check-version-bump.mjs`, `scripts/bump-version.mjs`, `.github/workflows/tag-release.yml`):** Contributors run `npm run version:bump` (idempotent, zero-dependency, inferring `minor` from frontend `feat:` commits vs. `patch` relative to `origin/main` tip, preserving higher manual bumps in `auto` mode, with explicit `-- major` for `0.x → 1.0.0`, updating only root `package.json.version`, `package-lock.json.version`, and `package-lock.json.packages[""].version`). Enforced in `.github/workflows/ci.yml` (`unit-and-security`, read-only) on `pull_request` and `push: main` (intentionally omitted from `deploy-pages.yml` so cosmetic version issues never block production hotfixes). Classifies shipped client inputs using `--no-renames`: `index.html`, `public/**`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `src/**` (excluding only `src/__tests__/**`, `*.test.*`/`*.spec.*`, and test-only `src/domain/security/{firestoreRuleEvaluator,index}.ts`), plus semantic diffs of root `package.json` (`scripts.build`, runtime `dependencies`, `overrides`, `optionalDependencies`, `peerDependencies`, and build-toolchain `devDependencies` `vite`, `vite-plugin-pwa`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`) and `package-lock.json` (unified reachability from runtime + build-toolchain roots, excluding `@types/*`, unreachable `dev`/`devOptional` entries, and no-emit `typescript`). Enforces **V0** (valid SemVer synced across `package.json`, `package-lock.json.version`, and `package-lock.json.packages[""].version`), **V1** (shipped input changes require `head > base` and no collision with `origin/main` tip; waiver `Version-Impact: none (<reason>)`), **V2** (non-shipped changes must keep `head === base` so docs/test/CI merges preserve byte-identical no-op Pages deploys and avoid false phone Update banners; waiver `Version-Impact: bump-only (<reason>)`), and **V3** (strictly monotonic; reverts roll forward). Completely isolated from `Docs-Impact:` / `DOCS_IMPACT_NONE=1`. On `push: main` when root `package.json.version` increases, isolated `.github/workflows/tag-release.yml` (`permissions: contents: write` on the single job only, zero `npm ci`, zero `setup-node`, zero third-party actions, SHA-pinned checkout `persist-credentials: false`, running in parallel with `deploy-pages.yml`) rejects SemVer downgrades and creates tag `vX.Y.Z` via `gh api` (failing on duplicate tag collisions at another SHA), while `deploy-pages.yml` appends `(vX.Y.Z)` to the GitHub Pages deploy commit message.
  - Keeps `skipWaiting()` + `clients.claim()` active in `src/sw.ts` (with fail-closed scope-checked `SKIP_WAITING` + `event.waitUntil` and `PRECACHE_IGNORE_URL_PARAMS = [/.*/]`) alongside GitHub Pages hashed-asset retention (`scripts/sync-pages-assets.mjs`) and idle warm-up of `src/domain/payments` (`src/pwa/loadLazyChunk.ts`), so normal refreshes, legacy tabs, push handlers, and offline QR codes keep working seamlessly across releases.
  - Detects newer builds on boot, app resume (`visibilitychange` → visible, `5 min` SW update throttle with `BASE_URL`-scoped `rm_` keys and `10s` request timeouts), `controllerchange`, and real chunk load failures via a `?k=`-stripped same-origin HTML probe answered from the active SW's precache (`0` network bytes when SW-controlled, throttled when uncontrolled, `0` Firestore/App Check calls). Renders a calm `<Callout variant="neutral">` Update banner (suppressing `PwaInstallBanner`, hidden during wipe/post-wipe/merge/invite/conflict, keeping `"Later"` dismissed across brief switches until the next app resume after the cooldown elapses or a newer build arrives) and gates `window.location.reload()` synchronously via `canReloadSafelyNow()` (blocking active wipe, pending merge consent `prevIdToken`, sync/async ops while keeping browser `Notification.requestPermission()` outside busy tracking, requiring inline draft confirmation for unsaved expense, New Trip, and dirty inline payment forms on both the Update banner and `TripInviteCard` `"Reload app"`, and enforcing a `60s` `sessionStorage` loop-breaker).
  - `TripInviteCard` and `PaymentModal` separate lazy chunk/QR loading and error states from action errors, clear stale QR images on prop/tab changes, distinguish offline `warning` from online `danger` recovery (`Try again` + `Reload app`), auto-retry once on reconnect (including when connectivity drops after an error), and keep Copy Invite Link, validated IBAN/Revolut/TWINT + Amount fallback copy (with validated BIC displayed and bidi-tainted/invalid IBANs rejected), and `Mark as Paid` usable on error.

---

## 6. Git Workflow, Isolated Subfolder Pages Deploy & Billing DoS Protection

- **Repository & Subfolder Pages Deploy (`astaruch/rozdelmudro` -> `astaruch/astaruch.github.io/rozdelmudro/`):**
  - Public source repository lives at `git@github.com:astaruch/rozdelmudro.git` (legacy private `astaruch/rozdelmudro-v3` retained as archive; Firebase/GCP Project ID remains `rozdelmudro-v3`), with a `main`-only GitHub **`production` Environment** isolating `PAGES_DEPLOY_SSH_KEY`, `GCP_WIF_PROVIDER`, and `GCP_DEPLOYER_SA` exclusively to the `deploy` and `deploy-firebase` jobs while PR/feature branches run `ci.yml` secret-free.
  - `.github/workflows/deploy-pages.yml` isolates `secrets.PAGES_DEPLOY_SSH_KEY` strictly inside an npm-free `main`-only, repo-guarded, `environment: production` `deploy` job using pinned GitHub SSH host keys + `git` + our zero-dependency asset-retention sync helper (`scripts/sync-pages-assets.mjs`) into `./pages-repo/rozdelmudro/` and `./pages-repo/financesplit/`. Top-level/non-`assets/` files are mirrored cleanly (exact deletion of obsolete files), while content-hashed `assets/**` chunks are retained across the last `5` deploys and up to `30` days (tracked via `.rm-asset-retention.json`, preserving the clean-tree no-op skip on unchanged builds and supporting emergency `workflow_dispatch` `purge_old_assets: true`) so open browser/PWA tabs never hit stale-chunk 404s right after a release. Hard path and symlink guards abort if any path outside `rozdelmudro/` or `financesplit/` is touched, and each deploy commit records the validated client SemVer `(vX.Y.Z)` alongside the source SHA. All GitHub Actions are pinned to 40-char commit SHAs alongside our CI PII/secret scanner (`scripts/check-no-pii.mjs`) and high/critical dependency audit.
- **Credits & Source Links:** `README.md` and a subtle **About / Credits** footer in `Profil / Účet` credit Michal Krajčovič (`https://github.com/m-krajcovic/RozdelMudro`) for RozdelMúdro v1 & v2 and link to `https://github.com/astaruch/rozdelmudro`.
- **Keyless Firebase OIDC (`europe-west6` Zürich — see [`docs/CLOUD_SETUP.md`](./CLOUD_SETUP.md)):** Google Cloud Workload Identity Federation locked via CEL attribute condition (pinning repo, immutable numeric repo/owner/actor IDs, `refs/heads/main`, and `workflow_ref`) + per-SA `workloadIdentityUser` `principalSet` binding + least-privilege deployer & minimal 6-role Function runtime (`functions-runtime@`) service accounts + `gcf-artifacts` paired `DELETE` + `KEEP` cleanup policies.
- **Protecting the Billing Account & App Check Firewall:**
  - Production Firebase API key restricted strictly to `https://astaruch.github.io/*` and `https://<PROJECT_ID>.firebaseapp.com/*` (`localhost` excluded; restricted to the 6 client APIs only).
  - Hard caps on Cloud Functions v2 (`region: 'europe-west6'`, `maxInstances: 2`, `cpu: 'gcf_gen1'`, `concurrency: 1`, `memory: '256MiB'`, `timeoutSeconds: 10`, `enforceAppCheck: true`, selective `consumeAppCheckToken: true` on high-risk unjoined/auth/PIN mutations) + **hard GCP per-minute & daily API Quota limits** (keeping `reCAPTCHA Enterprise CreateAssessment` well below the `10,000/mo` free tier without publishing live console thresholds) + automatic GCP Cloud Billing Budget kill switch (`onBillingBudgetAlert` writing `_secrets/killSwitch` at `>= 100%` of the configured kill-switch budget). See [`docs/LIMITS_AND_SCALING.md`](./LIMITS_AND_SCALING.md) for all enforced caps and scaling steps.
  - **Firebase App Check (`ReCaptchaEnterpriseProvider`, short multi-hour TTL tuned to assessment budget)** with `.grecaptcha-badge { visibility: hidden }` (preventing `344px` Fold Cover `+` FAB overlap) and required Google Privacy/Terms attribution in `Profil / Účet`.

---

## 7. Test Matrix, Autonomous Handover Ledger & Phased Execution

### 7.1 CI-Minutes-Optimized Testing (`Vitest` + `Playwright` + `axe-core` + Emulator)
- **Parallelized Tier A PR Gate (3 parallel jobs: `unit-and-security` + `security-scanners` + `e2e-tier-a`):**
  - `Vitest` (AST math, `0`-decimal & Hamilton splits, QR/Revolut/TWINT/TSV sanitizers, Outbox coalescing, Firestore rule evaluator) + PII/docs/version guards + Gitleaks & Trivy scans.
  - Playwright Chromium headless shell (`--only-shell`) sweeping all 6 viewports (`344×882` Fold Cover, `884×1104` Fold Unfolded, `393×852` iPhone 15 Pro, `744×1133` iPad Mini, **`1920×1080` FullHD**, **`3840×2160` 4K UHD**) asserting `scrollWidth <= innerWidth`, Offline Outbox + Conflict Modal E2E, and `@axe-core/playwright` WCAG 2.2 AA scans.
- **Tier B Full Cross-Engine Matrix (`Desktop Firefox` FullHD & 4K + `WebKit` + `Chromium`):** Runs **locally at every phase gate (`0` GitHub minutes)** and on `main` merges.
- **Optional Fork-Safe Visual Regression Workflow (`.github/workflows/visual-review.yml`):** Path-filtered `pull_request`-only workflow (`contents: read`, `persist-credentials: false`, `fetch-depth: 2`, skipping fork PRs via `head.repo != null && head.repo.full_name == github.repository`, job `timeout-minutes: 20` with step-level `timeout-minutes: 14`, watching all visual harness scripts including `scripts/visual-diff-regions.mjs`, `scripts/build-visual-coverage.mjs`, and `scripts/write-visual-summary.mjs`) running `node scripts/run-visual-diff.mjs --mode=diff --base=HEAD^1 --base-label=main --head-label="PR · <sha>" --with-coverage --no-html` across the `91` iPhone 15 Light-mode scenarios with up to 3 workers (on `>=4`-vCPU hosts), `threshold: 0.02` / `maxDiffPixels: 0` (`updateSnapshots: 'none'`), isolated temp `git archive` Base builds (running `npm ci --ignore-scripts` when `package-lock.json` differs), fast minified `rm-build-id` precheck short-circuiting identical bundles to a single HEAD pass (evaluating Before as "Before app under current shared scenarios" via Base ∩ Head `loadBaseScenarioIds()` intersection for zero-extra-pass Base coverage; note that `--with-coverage` captures pixels from the unminified `--minify false` JS/CSS rebuild for V8 sourcemap accuracy and records `captureBundle: "unminified"` in `manifest.json` + `$GITHUB_STEP_SUMMARY`, so run plain `npm run visual:diff` when upgrading Vite/Tailwind/Lightning CSS or lockfile build tooling), deterministic V8 `isBlockCoverage === false` sanitization + per-conversion `structuredClone(ast)` (preventing `ast-v8-to-istanbul`'s global `WeakSet` from dropping `&&`/`||`/`??` branches across scenarios; 0-delta repeatability proven across identical runs), symmetric `freezeClock` React Fiber + V8 capture window across `baseline`/`diff`/`gallery`/`coverage`, non-fatal coverage collection & delta post-processing isolation (keeping visual diff `0`/`1`/`2` exit codes intact; build failures still fail the run), compact `coverageDelta` payload (validating both `baseSha` and `headSha`), build-time zero-dep PNG diff-region extraction + Patience-style vertical-shift alignment & nested-box merging (`scripts/visual-diff-regions.mjs`) producing per-image `viewBox` hollow Red (`#dc2626` / `#b91c1c`) modified and dashed Ocean Blue (`#0369a1`) inserted/removed overlays + region/shift metadata in `Copy Feedback`, a strict-CSP offline workbench (`Before` / `After` labels, PR-first `Changed / Warnings` landing, `Grid | Compare | Focus`, chronological `Before | After | Side-by-Side | Pixel Diff` tabs, 1-row sticky card headers with dynamic `--topbar-h`, `Screen | Full modal` switcher, real-`Fit` Zoom modal with `#zoom-stage` focus & `B`/`A`/`D`/`Space` shortcuts, modifier-safe shortcuts, build-scoped `localStorage` verdicts, and a Critique-calm `◎ Coverage` delta tab with hairline KPI bar, top-of-tab `JS Executed Summary by Area`, unified 69-file inventory with `Kind` & `Changed (N)` filter tabs, zero-delta silence, CVD-safe `▲`/`▼` & `✓ −N`/`! +N` inline deltas, and explicit single-banner unavailability notice on partial/filtered runs), exit codes `0` (clean) / `2` (reviewable diffs or partial `base-failed`) / `1` (hard failure, base crash, or total base failure), unit-tested sanitized `$GITHUB_STEP_SUMMARY` (`scripts/write-visual-summary.mjs` incl. Coverage Delta table, `Before failed`, and `axe`/`overflow`/`consoleErrors` IDs), conditional `5`-day gallery artifact uploads on diff/findings/coverage-change (`exit_code != '0' || has_findings == 'true' || has_coverage_change == 'true'`, excluding `.meta/`, `.flows.json`, and `playwright-results.json`), and a fail-on-findings step after upload (failing on `axe`/`overflow`/`consoleErrors`; a base crash or unreadable manifest fails the diff/summary step directly with exit `1`, while partial `base-failed` stays reviewable). Covers iPhone 15 Light mode only and complements (never replaces) the `344px`–`4K` E2E, Dark mode, and README screenshot checks.

### 7.2 Context-Safe Handover Ledger (`docs/IMPLEMENTATION_STATUS.md`)
Committed from Phase 0 alongside `README.md`, `docs/SPEC.md`, and `docs/ARCHITECTURE.md`. Updated at every submodule/phase commit with: **(a)** completed work & SHAs, **(b)** test counts, **(c)** Functional + AppSec Cold Review findings & fixes, **(d)** Spec Deviations & Decisions Log, and **(e)** exact next step for seamless `/compact` or multi-chat handover.

### 7.3 Phased Implementation Plan (Dual Cold Functional + Cold AppSec Review Gates)

1. **Phase 0 — Git Repo, Docs Baseline & Keyless GitHub Actions CI/CD ("Walking Skeleton"):**
   - Initialize Git, commit `docs/SPEC.md`, `docs/CLOUD_SETUP.md`, `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_STATUS.md`, and `README.md` (with step-by-step `europe-west6` Firebase + OIDC + GCP quota setup guide).
   - Scaffold Vite + React + TypeScript + Tailwind PWA shell (`strict-origin` referrer, frame-buster, CSP, `sk`/`cs`/`en` i18n, `light`/`dark`/`system` WCAG AA themes) + SHA-pinned `.github/workflows/ci.yml` (incl. `gitleaks`/PII check) & `deploy-pages.yml` + `Vitest` & `Playwright` (`axe-core`) harness.
   - *Gate:* Local CI green + **Cold Functional Review #0 + Cold AppSec Audit #0** + ledger update.
2. **Phase 1 — Core Math, Multi-Currency Splits, Payment Encoders & Safe Exporter:**
   - *Parallel pure modules:* **(a)** Safe AST math parser, `CURRENCY_DECIMALS` + Hamilton minor-unit splits (`equal`/`exact`/`shares`/`%`/`isSolo`), deterministic min-cash-flow solver; **(b)** Hardened encoders (`PAY by square` SK, `SPAYD` CZ, `EPC` EUR-only SEPA, `Revolut`, `+41` `TWINT`) + TSV/CSV sanitizer + IndexedDB Outbox engine.
   - *Gate:* `Vitest` 100% pass + **Cold Functional Review #1 + Cold AppSec Audit #1** + ledger update.
3. **Phase 2 — Hardened Firebase (`europe-west6`), Subcollection Rules, Auth Functions & Outbox Sync:**
   - Firestore subcollection schema + `firestore.rules` + Callable Functions (`tripCreationGate`, `tripCreationGateRead`, `createTripInvite`, `previewInvite`, atomic `joinTrip`, rate-limited `verifyOrSetPin`, `rotateInviteSecret`, `mergeMembers`, `manageTripMembers`) + Pub/Sub `onBillingBudgetAlert` kill switch + `@firebase/rules-unit-testing` suite.
   - Sync status banner, IndexedDB Outbox -> `runTransaction` drainer, Side-by-Side Conflict Modal, Multi-trip switcher, Tier 0/1/2 identity + sync nudges + **"Sign Out & Wipe Device Cache"**, Sub-groups CRUD.
   - *Gate:* Emulator rules & conflict tests green + **Cold Functional Review #2 + Cold AppSec Audit #2** + ledger update.
4. **Phase 3 — Expenses, Solo Tracking, Historical FX, Export & Fold-to-4K Firefox UI:**
   - Expense form (inline math bar below focused input, `Just me` chip, Frankfurter FX + Revolut override, `#/t/<tripId>/e/<expenseId>` deep links), Balance view (`Balance` + `Spent` + `Paid`), **FullHD (`1920×1080`) & 4K (`3840×2160`) Desktop Firefox** mass-edit workspace, CSV/Sheets TSV export, append-only Activity Log + guarded Undo.
   - *Gate:* Full Tier B `Playwright` + `axe-core` matrix locally across all 6 viewports & Firefox/WebKit/Chromium + **Cold Functional Review #3 + Cold AppSec Audit #3** + ledger update.
5. **Phase 4 — Payment Sheet (SK/CZ/SEPA QR, Revolut, TWINT) & Charts:**
   - Interactive Payment Modal wired to claimed/unclaimed-safe `paymentProfiles`, profile payment settings with sync nudge, and trip spending charts.
   - *Gate:* `Vitest` + `Playwright` pass + **Cold Functional Review #4 + Cold AppSec Audit #4** + ledger update.
6. **Phase 5 — Detailed Web Push Notifications, Android/iOS Install Polish & Final Security Audit:**
   - `onExpenseWritten` Cloud Function v2 (detailed lock-screen notifications by default + privacy toggle, `allowedUids` & `isSolo` checks, token pruning) + bundled Service Worker FCM handler, Android 1-tap `Install App` + iOS Home Screen guide + offline illustrated `PwaInstallGuideModal` (with chat-webview detection, preserved `beforeinstallprompt` across banner dismissal, proactive iOS non-standalone Push callout, iPhone install-first `Copy invite link` callout + Home in-memory `Paste Invite Link` handoff for iOS standalone PWAs, safe non-navigating Demo `revolut.me` preview, and collapsible `Offline Mode, Privacy & Fair-Use Limits` summary in `Profil`), keyless OIDC Firebase deploy workflow (`/rozdelmudro` + `/financesplit` support), and final docs polish.
   - *Gate:* Full E2E verification + **Final Cold Functional Review + Final Cold AppSec Audit** + final `IMPLEMENTATION_STATUS.md` sign-off.
