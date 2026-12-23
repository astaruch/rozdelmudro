# RozdelMúdro v3 — System Design & Security Architecture

This document explains the end-to-end architecture, security boundaries, offline conflict-resolution state machine, financial math invariants, and payment QR standards of **RozdelMúdro v3**.

---

## 1. End-to-End System Topology

```mermaid
flowchart TB
  subgraph Browser["Client PWA (GitHub Pages: /rozdelmudro & /financesplit)"]
    UI["React 19 + TypeScript + Tailwind v4 UI"]
    Math["Deterministic Minor-Unit Math & Safe AST Parser"]
    QR["Offline Payment Encoders (PAY by square, SPAYD, EPC, Revolut, TWINT)"]
    ReadCache["Firestore IndexedDB Read Cache"]
    Outbox["Explicit IndexedDB Outbox (Revision-Aware Write Queue)"]
    InboxDB["Zero-PII ID-Only IndexedDB Inbox (rozdelmudro_inbox_v1 <= 50)"]
    FXCache["IndexedDB Historical FX Cache"]
    SW["Bundled Service Worker (Workbox App Shell + FCM Push)"]
  end

  subgraph GCP["Google Cloud / Firebase — europe-west6 (Zürich)"]
    Auth["Firebase Auth Vault (Anonymous UID -> Optional Verified Email/Password >=14 chars)"]
    Rules["Cloud Firestore + Subcollection Security Rules"]
    Secrets["_secrets (Server-Only: platformAdmin, killSwitch, Invite SHA-256 & Salted PINs)"]
    RPC["Callable Cloud Functions v2 (tripCreationGate, tripCreationGateRead, createTripInvite, previewInvite, joinTrip, verifyOrSetPin, rotateInviteSecret, mergeMembers, manageTripMembers)"]
    Trigger["Background Functions v2 (onExpenseWritten Push + onBillingBudgetAlert Kill Switch)"]
    FCM["Firebase Cloud Messaging"]
  end

  subgraph PublicFX["Public Keyless FX Feed"]
    ECB["Frankfurter API (ECB Historical Reference Rates)"]
  end

  UI --> Math
  UI --> QR
  UI <--> ReadCache
  UI <--> Outbox
  UI <--> InboxDB
  SW -->|pushManager.getSubscription() guard| InboxDB
  UI <--> FXCache
  FXCache -->|referrerPolicy: no-referrer| ECB
  ReadCache <--> Rules
  Outbox -->|runTransaction on reconnect| Rules
  UI <--> Auth
  UI <-->|Authenticated Callable RPC| RPC
  RPC <--> Auth
  RPC <--> Secrets
  RPC <--> Rules
  RPC --> FCM
  Rules --> Trigger --> FCM --> SW
```

---

## 2. Offline Outbox & Optimistic Concurrency State Machine

Standard Firestore `runTransaction` calls fail immediately when a phone loses signal on a ski slope, while raw offline `updateDoc` calls against monotonic `revision` rules get silently discarded by the SDK on reconnect if another user edited the same row.

To guarantee **zero silent overwrites and zero lost offline edits**, RozdelMúdro v3 separates **offline reads** (Firestore IndexedDB persistence) from **offline writes** (our explicit `IndexedDB Outbox`):

```mermaid
stateDiagram-v2
  [*] --> LocalQueued: User creates or edits Expense (online or offline)
  LocalQueued --> LocalQueued: User edits same Expense again offline (coalesces payload, keeps original baseRevision)
  LocalQueued --> Draining: Network online -> runTransaction(expenseRef)
  Draining --> Synced: server.revision == baseRevision (writes revision = baseRevision + 1 + ActivityLog)
  Draining --> ConflictReview: server.revision != baseRevision (preserves both versions!)
  ConflictReview --> Draining: User selects Keep Mine / Keep Server / Edit & Merge (updates baseRevision to latest)
  Synced --> [*]
```

---

## 3. Privacy & Security Boundaries (Zero Public PII Leaks)

```mermaid
flowchart LR
  Internet["Unauthenticated / Unjoined Internet User"]
  MemberA["Joined Member A (uid_A in allowedUids)"]
  MemberB_Locked["Joined Member B — PIN Locked (uid_B in claimedByUids)"]
  Admin["Trip Admin (uid_Admin in adminUids)"]

  Internet -- "BLOCKED (PERMISSION_DENIED)" --> TripDoc["trips/{tripId} & Subcollections"]
  Internet -- "previewInvite(tripId, secret) RPC ONLY" --> Preview["Trip Name + Nicknames ONLY (Zero IBANs/Amounts)"]

  MemberA -- "Read allowed; Write own expenses & subgroups" --> TripDoc
  MemberA -- "BLOCKED from editing Member B's locked expenses" --> LockedExp["Expense created by Member B"]
  MemberA -- "BLOCKED from editing Member B's IBAN" --> PayB["paymentProfiles/memberB"]

  MemberB_Locked -- "Write own expenses & own IBAN" --> PayB
  Admin -- "Emergency override on expenses; CANNOT edit claimed IBAN" --> TripDoc
```

### Key Defense-in-Depth Controls
1. **Zero Email in Firestore, Invite-Only Trip Creation Gate & Global Feature Flags (`tripCreationGate` + `tripCreationGateRead` + `appConfig/featureFlags`):** Direct client trip creation is denied (`allow create: if false` on `trips/{tripId}`). Non-admin users must already belong to `>= 1` real trip (`allowedUids`), link Email/Password (`>= 14` chars), and verify their email (`emailVerified == true`, verified live via `getAuth().getUser(uid)` with fail-closed disabled/deleted account checks) before submitting a pending `tripRequests/{requestId}` (`<= 2` open pending requests per user and `<= 3` total requests per rolling 24h window via soft-cancel, owner-read only, zero client writes). User login emails remain strictly inside **Firebase Authentication's encrypted vault**—never stored in `users/{uid}`, `tripRequests/{requestId}`, `trips/{tripId}`, or `appConfig/featureFlags`—and are looked up live via `getAuth().getUser(uid)` exclusively inside the Platform-Admin-gated `adminList` RPC (`tripCreationGateRead`, using reusable App Check tokens and an instance-local `30/min` rate limiter + 60s `_secrets/platformAdmin` cache). Approving a request provisions the trip strictly for `requesterUid` (never adding the Platform Admin to `allowedUids`). Global feature flags (`appConfig/featureFlags`: `guestMode` default `true` for the 3-level guest workflow / toggleable `false` for Account-only mode, `allowUrlOverrides` default `true`, plus `revision` and `updatedAtIso`, zero actor/UID fields) are authenticated single-doc `get`-only (`!isKillSwitchActive()`, `list` and all writes denied) and mutated exclusively via `tripCreationGate` (`action: 'setFeatureFlags'`, business logic isolated in `functions/src/featureFlags.ts`, enforcing `MUTATION_RUNTIME_OPTIONS`, live verified email/password Auth check, `getPlatformAdminUids({ bypassCache: true })`, strict monotonic CAS `expectedRevision` → `FLAGS_REVISION_CONFLICT`, and a bounded 30-entry `_secrets/featureFlagsAudit` ring buffer). Client reads (`getFeatureFlags()`) mirror `probeTripVersion` by checking `rt.auth.currentUser` directly so wiped/revoked sessions return `null` with zero silent anonymous creation.
2. **Server-Only `_secrets`, Billing Circuit Breaker & Hardened CEL Rules:** Platform Admin UIDs (`_secrets/platformAdmin`), the automatic GCP Billing Budget circuit breaker (`_secrets/killSwitch`, written by `onBillingBudgetAlert` on Pub/Sub topic `billing-budget-alerts` at `>= 100%` budget), server-generated 128-bit invite link `SHA-256` hashes (`trips/{tripId}/_secrets/invite`), and salted `PBKDF2`/`scrypt` 4-digit PIN hashes (`trips/{tripId}/_secrets/pins`, enforcing weak-PIN denylist, 5-attempt/15-minute cooldowns, and cumulative 10-failure permanent stranger hard-lockout) live under `_secrets` with `allow read, write: if false` in `firestore.rules`. Every collection/subcollection enforces `isSafeId`, `.keys().hasOnly(...)` schema allowlists, `!('email' in ...)`, `!isKillSwitchActive()`, bounded `allow list` ceilings (`tripRequests <= 20`, `trips <= 100`, `members <= 110`, `subgroups <= 100`, `paymentProfiles <= 110`, `expenses <= 500/page` paginated up to `2,000` with fail-closed truncation guard, `activity <= 200`), zero-cost short-circuiting before `get()`/`exists()` reads, integer `revision` checks, uniform non-negative integer split conservation (`1..30` / `<= 20` finite inputs), pinned creator index (`adminUids[0]` cannot be demoted, reordered, evicted, archived, merged as source, or PIN-reset by co-admins), claimed-only `activity.actorMemberId` attribution, and denied direct client creates on `trips` and `members`. See [`docs/LIMITS_AND_SCALING.md`](./LIMITS_AND_SCALING.md) for the complete limits table.
3. **Single-Source Declarative Access Policy, Atomic Join & Server-Enforced Member Management:** Every callable in `functions/src/index.ts` is declared via `definePolicyCallable` / `definePolicyActionRouter` (`functions/src/policyCallable.ts`) backed by the pure zero-import `ACTION_ACCESS_POLICY` registry in `functions/src/accessPolicy.ts` (bridged to the client via `src/domain/security/accessPolicy.ts` and verified in CI by `scripts/check-functions-policy.mjs` against compiled `functions/lib/index.js` `__endpoint` billing/SA caps and `__policyId` / `__appCheckMode` metadata). `joinTrip` atomically binds `allowedUids` and `claimedByUids` with 4-mode protection (`open` FIFO `<= 3` re-entry, `pin` / `account_pin` PIN verification, `account` lock, and explicit `confirmAccountTakeover` on in-use open slots). `manageTripMembers` enforces server-capped member additions (`action: 'add'`, `<= 50` active / `<= 100` total), Account-only Trip Admin promotion/demotion (`action: 'set-admin'`, adding strictly `accountOwnerUid`, pinning creator `adminUids[0]`, paired with client-immutable `trips/{tripId}.adminUids` in `firestore.rules`), bounded post-link claim upgrades (`action: 'sync-account-claim'`, `<= 25` pairs/call, `pinSetByUid` anti-hijack), and Trip Admin claim eviction (`action: 'release-claim'`, clearing claim/PIN/payment profile and evicting `allowedUids`/`joinedTripIds` without silently breaking active group invite links—explicit `rotateInviteSecret` invalidates old links when desired). `pushTrigger.ts` pre-filters push recipients strictly to UIDs claiming `>= 1` active protected (`pin`/`account`/`account_pin`) member before any `getUserProfile` read.
4. **Strictly Owner-Only Payment, Non-Anonymous Global Wallet & Settlement Party Integrity:** `paymentProfiles/{memberId}` (`create`, `update`, `delete`) requires `configuredByOwner == true` and `canManagePaymentProfile(tripId, memberId)` (`isProtectedMemberData` + `accountOwnerUid` for `account`/`account_pin`, `claimedByUids` for `pin`; denies `'open'` guests, temporary PIN guests on `'account_pin'`, and Trip Admins). Non-empty writes to `users/{uid}.savedPayments` require `isNonAnonymousAuth()` (allowing `{}` clears and preserving unchanged legacy entries). Protected (`pin`/`account`/`account_pin`) expenses enforce `canEditCreatedBy` (`claimedByUids` or Trip Admin), and `type == 'settlement'` records enforce full immutability on update and Payer/Receiver/Admin party checks.
5. **Strict Browser Hardening, Stale-Outbox Recovery & Scoped Shared-PC Wipe:**
   - External pre-React clickjacking frame-buster & pre-paint `rm_theme` synchronizer (`public/frame-buster.js` + `src/main.tsx` throw guard) + narrow `<meta>` CSP (`script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`, exact 7 Firebase/FCM/AppCheck Google endpoints + `https://<region>-<projectId>.cloudfunctions.net` with zero wildcard `*.googleapis.com`, zero `*.run.app`, and zero `'unsafe-eval'`).
   - Page-level `Referrer-Policy: strict-origin` (satisfies Google Cloud API Key HTTP Referrer restrictions while stripping all URL paths and `#` hashes) and read-time bidi/PII scrubbing on `activity.summaryText`.
   - Offline Outbox recovers stale `syncing` items (`> 30s` after tab crash/reload) and triggers post-recovery drains uniformly inside `retryBoot()`, stamps each mutation with local-only `authorUid` (preserved across `resolveOutboxConflict` rebases even when `actorUid` is empty, re-stamped and drained strictly for server-confirmed `transferredTripIds` on guest claim merge so untransferred trips retain `prevUid`, purged by `prevUid` on overlapping-trip discard, and skipped via item-scoped `continue` on cross-UID `PERMISSION_DENIED` so foreign-authored edits are neither deleted nor head-of-line blocking — accepted trade-off: foreign-authored edits remain queued and retried on subsequent drains until Shared-PC Wipe or original-author sign-in), tracks global unsent/conflict counts across all local trips (`getAllOutboxMutations()`) to guard the 2-step Sign-Out/Wipe flow, excludes unmerged guest trips from background drains during pending Shared-PC Merge Consent (backed by Zero-Secret `rm_pending_guest_trips_v1` `sessionStorage` + `BroadcastChannel('rm-auth-transfer')`), and serializes per-trip drains across tabs via `navigator.locks`; passive/focus overview refreshes cache unchanged trip subcollections by `${uid}:${trip.updatedAtIso}` (`MAX_TRIP_LEDGER_CACHE_ENTRIES = 100`, `5`-minute `TRIP_LEDGER_CACHE_TTL_MS`) and deduplicate concurrent `users/{uid}` reads (`1.5s` TTL), while explicit manual refresh (`manual-sync-btn`, `10s` cross-tab cooldown via `sessionStorage` + `BroadcastChannel('rm-sync-cooldown')`) forces `{ bypassLedgerCache: true }` for guaranteed fresh reads; Shared-PC `wipeAllLocalData()` increments an in-memory `wipeEpoch` and coordinates sibling tabs via `BroadcastChannel('rm-wipe')` (including clearing the in-memory `rm_had_signed_in_session_v1` revocation cache across tabs), closes active notifications/push subscriptions before deleting `rozdelmudro_inbox_v1` alongside all `rozdelmudro_*`/`firebase*`/`fcm_*` stores, scopes Service Worker push/notification cleanup strictly to the app base path (preserving sibling origin sites), and surfaces a visible warning in `Profil / Účet` if any IndexedDB handle was blocked (`!fullyCleared`).
   - Formula-injection sanitization on CSV & Google Sheets TSV exports (stripping `\t`, `\r`, `\n` inside TSV cells and escaping leading whitespace + `[=+-@|%]`).

---

## 4. Minor-Unit Financial Math & Multi-Currency Invariants

1. **Currency-Aware Minor Units (`CURRENCY_DECIMALS`):**
   - `2`-decimal currencies (`EUR`, `CHF`, `CZK`, `PLN`, `USD`, `GBP`) store integer cents (`€10.00` = `1000`).
   - `0`-decimal currencies (`HUF`, `JPY`) store integer major units (`1000 Ft` = `1000`).
2. **Largest Remainder (Hamilton) Apportionment:**
   - Every split (`equal`, `exact`, `shares`, `percentage`) converts raw `splitInputs` into `splitsBaseMinorUnits` such that:
     - Every share is an integer `>= 0` (preventing negative-split credit forgery).
     - `sum(splitsBaseMinorUnits) === baseAmountMinor` holds **without exception**.
     - Fractional remainder pennies (e.g., `1000 / 3` -> `334, 333, 333`) are assigned deterministically via `hash(expenseId + ":" + memberId)` so rounding never systematically favors or penalizes alphabetical order.
3. **Deterministic Min-Cash-Flow Settlements:**
   - Net balances across all members sum strictly to `0`.
   - Creditors and debtors are sorted by `(abs(balance) DESC, memberId ASC)` before greedy matching so every device renders the exact same settlement list.

---

## 5. Non-Custodial Payment Standards

| Standard | Target Banks / Apps | Key Technical Constraints |
| :--- | :--- | :--- |
| **`PAY by square`** | Slovak banks (Tatra, SLSP George, VÚB, ČSOB SK, 365, mBank SK) | LZMA-compressed XML + custom base32hex QR (`bysquare`), Mod-97 IBAN verified, offline-capable, smart-budgeted `"RozdelMudro: <Payer> - <Trip>"` (`<= 140` ASCII chars, Latin + Cyrillic transliteration). |
| **`QR Platba` (`SPAYD`)** | Czech banks (ČS George, ČSOB CZ, Air Bank, KB, Moneta, Fio, RB) | `SPD*1.0*ACC:...*AM:...*CC:...*MSG:...`, ASCII-transliterated, `*`/`%` stripped, smart-budgeted `MSG <= 60` chars (payer preserved first). |
| **EPC SEPA QR (`BCD` v002)** | EU SEPA banks (`AT`, `DE`, `NL`, etc.) | **Strictly `EUR`-only**; requires `holderName <= 70` chars, BIC for non-EEA SEPA (`CH`, `GB`), surrogate-safe slicing, and strict `<= 331` UTF-8 byte payload clamp (QR Version 13-M). |
| **Revolut Deep Link** | Revolut (`iOS` / `Android` / Web) | `https://revolut.me/<revtag>/<ccy><amount>/<note>` with `^[a-zA-Z0-9._-]{1,32}$` validation and smart-budgeted `<= 40`-char `<Brand>:<Payer>-<Trip>` slug. |
| **TWINT P2P Helper** | Swiss TWINT bank apps (`CHF` only) | Validated `^\+41[0-9]{9}$` + 1-tap phone, payment note, and CHF copy (with cached ECB `EUR -> CHF` preview if trip != `CHF`). |

---

## 6. Modular UI Architecture & Design-System Primitives

To enforce consistent Gestalt hierarchy, WCAG 2.2 AA (`SC 1.4.11` control borders, `>= 44×44px` touch targets, `py-2` mobile wrap padding), and Mild-Daltonism (`--rm-*` token-only + non-color icon/shape cues) invariants without adding external UI framework weight:

- **Shared Primitives (`src/components/ui/`):** Zero-dependency Tailwind v4 + `var(--rm-*)` primitives (`Button`, `Card`/`CardHeader`/`CardSection`, `Callout` incl. `neutral` onboarding variant, `Badge` enforcing solid `--rm-diff-pill-*` for `conflict` and mandatory leading person icon for `solo`, `SelectableRow`, `SegmentedControl` with internal `size="sm" | "md"` map and `ReactNode`/accessible tab helpers, `ModalSheet`, `InlineConfirm` with post-confirm focus restoration and adjacent error rendering, `InlineDisclosure`, `SwitchRow`, `CopyButton` with synchronous `execCommand` fallback + `'copied' | 'failed' | 'cancelled'` handling, and monochrome `icons.tsx`). Automated Vitest guardrails (`src/__tests__/designAndI18nGuardrails.test.ts` + `src/__tests__/uiPrimitives.test.tsx`) enforce zero hardcoded hex/Tailwind palette colors, color-role separation, and `min-h-[44px] min-w-[44px]` across interactive primitives.
- **Feature Sub-Components & Zero-Dep Feature Flags (`src/flags/*`, `src/components/admin/*`):** Oversized top-level screens (`src/App.tsx`, `AccountSettingsView.tsx`, `TripGroupView.tsx`, `ExpenseFormView.tsx`) act as state orchestrators over focused feature modules (`src/components/auth/InlineAuthForm.tsx`, `src/components/shared/`, `src/components/home/` incl. `WelcomeLandingView.tsx` (`W1`/`W1b`/`W2`/`Degraded`/`BootingView`), `src/components/account/` incl. shared dirty-outbox `<WipeSessionConfirm>`, `src/components/admin/` housing the 3-tab `AdminConsoleView`, `AdminFeatureFlagsTab`, `AdminShareLinksTab`, and `usePlatformAdminVisibility`, `src/components/trip/`, `src/components/expense/`). The zero-dependency Feature Flags engine (`src/flags/{registry,resolver,FeatureFlagsContext,index}.ts`) resolves typed flags (`guestMode = true`, `allowUrlOverrides = true`) across remote Firestore snapshots, `BASE_URL`-scoped `sessionStorage` URL overrides (`flag_guest=on|off`, parsed from hash/search and stripped immediately alongside `?k=`), and compiled defaults, while preserving `guestOverride` across invite reloads, `D6-A` switches, and Step 1b discards. Canonical per-locale UI glossary constants live in `src/i18n/glossary.ts`, Onboarding v2 strings in `src/i18n/onboardingStrings.ts`, and Admin Console / Flags strings in `src/i18n/adminFlagsStrings.ts` (enforced by Vitest drift & 3-form plural guardrails).
- **Scope-Aware Option 2 Unified Dirty-Draft Guard (`D10`):** `App.tsx` scopes departing-view checks strictly to the unmounting container via `hasUnsavedViewDraft(containerRef)` and routes App Update reloads, SW deep links, `← Back`, `[Profile]`↔`[Admin]`, and Bell → Trip through a unified non-blocking `pendingUnsavedNav` banner (zero false prompts when returning to a hidden `ExpenseFormView`, lossless in-place switch to `Approvals` while `AdminConsoleView` is already mounted).
- **Onboarding v2 Routing, Decoupled Boot & Session Safety (`src/App.tsx`, `src/sync/SyncContext.tsx`, `src/sync/hashRouter.ts`, `src/components/InviteJoinView.tsx`, `src/components/PwaInstallBanner.tsx`):** `resolveActiveScreenKind()` evaluates the explicit 11-row routing precedence (preserving pre-transition screens during `authTransition`), `SyncContext` decouples fast boot (`account` + `trips` + `myTripRequests`) from UID-keyed background `adminCheckStatus` (`'pending' | 'resolved' | 'failed'`), keeps `rawTripsRef` and `tripsReadRef` atomically in lockstep so `signInEmailAccount` never observes `source === 'server'` with a stale empty trip list, persists non-PII `rm_had_signed_in_session_v1` to block silent anonymous fallback on revoked sessions while keeping explicit guest opt-in + `session-revoked` Invite recovery reachable, enforces unified `isNoSession` across auto-retries, `hasNoFirebaseSession()`, and `hasActiveAnonymousSession`, tags `BroadcastChannel('rm-wipe')` with per-tab `senderTabId` for `D6-A` `wipeDeviceAndSignOut({ preserveActiveInvite: true })`, hydrates local IndexedDB outbox mutations in parallel on cold invite boot (zero network reads), separates per-trip `rm_invite_guest_step1_v1` from `rm_guest_home_entered_v1`, hardens `isInAppWebview()` (standalone early-return first, `FB_IAB`/`FBIOS`/`Viber`, silent iOS/iPadOS `WKWebView` w/ real-browser exclusions, used by `PwaInstallGuideModal`'s Apple Add-to-Home-Screen webview tip), and suppresses `PwaInstallBanner` via `suppressBanner` on `'booting'`, `authTransition`, `W1`, and all Invite steps while keeping Invite Step 1 guest entry 1-tap with zero pre-join iOS/webview walls or post-join iOS guest storage warnings.

---

## 7. PWA Versioning, Service Worker Lifecycle & Stale-UI Recovery (Option V3)

- **Product Generation vs. App SemVer:** "RozdelMúdro v3" identifies the current product generation; the bumpable client application SemVer lives in root `package.json` (`0.1.0` → `0.2.0` → `1.0.0`, synced with root `package-lock.json`; `functions/package.json` remains independent so frontend bumps do not redeploy Cloud Functions). Client bumps are generated in-PR via idempotent `npm run version:bump` (`scripts/bump-version.mjs`), enforced by two-sided CI guard `npm run check:version` (`scripts/check-version-bump.mjs` + `scripts/version-bump-lib.mjs` in `.github/workflows/ci.yml`, upholding V0–V3 so shipped PRs always bump while docs/test/CI-only PRs preserve the Pages clean-tree no-op skip and zero-false-banner invariant), tagged as `vX.Y.Z` post-merge by isolated `.github/workflows/tag-release.yml` (zero `npm ci`, `contents: write` only), and recorded in the Pages deploy commit message `(vX.Y.Z)` by `.github/workflows/deploy-pages.yml`.
- **Content-Hash `<meta name="rm-build-id">` (`vite.config.ts`, `src/styles/index.css`, & `src/pwa/appVersion.ts`):** During `generateBundle`, a post-order Vite plugin hashes `appVersion`, sorted emitted asset filenames, final `index.html`, `src/sw.ts`, `public/**` (including `public/frame-buster.js` and PWA icons), and the PWA `manifest` config into a 12-hex `<meta name="rm-build-id" content="..." />` tag strictly in `index.html` (never baked into JS bundles, while `src/styles/index.css` scopes Tailwind v4 scanning to `source("../")` excluding `src/__tests__/` so docs-only and test-only commits preserve byte-identical CSS/JS hashes and build IDs while real frontend, SW, `public/`, manifest, brand, or `VITE_*` changes get distinct build IDs). Because `vite-plugin-pwa` builds the Workbox precache manifest in `closeBundle` after `index.html` is written, the precache revision tracks `<meta name="rm-build-id">` automatically.
- **Diagnostics-Only Display (`src/components/account/DeviceSafetyCard.tsx`):** The version and build ID render strictly inside the collapsed `Technické údaje` / `Technical diagnostics` disclosure (`account-diagnostics-disclosure`, rendered unconditionally across cloud, local, and post-wipe modes while keeping the cloud UID row conditional inside). Zero version strings appear in headers, footers, landing pages, or banners.
- **Service Worker Ownership & Option V3 Probe (`src/pwa/appUpdateManager.ts`, `src/sw.ts`, `src/sync/firebaseRepository.ts`):** `vite.config.ts` sets `injectRegister: false` so `appUpdateManager.ensureRegistration()` is the sole owner of `${scope}sw.js` registration (`{ scope, updateViaCache: 'none' }`), requiring exact scope equality (`registration.scope === new URL(scope, origin).href`) so an unrelated root-scope `/` worker on the same origin cannot block or hijack `/rozdelmudro/sw.js` or `/financesplit/sw.js`. `src/sw.ts` keeps `skipWaiting()` + `clients.claim()` active (hardening `SKIP_WAITING` with fail-closed scope verification + `event.waitUntil`) and `firebaseRepository.ts` delegates push registration to `appUpdateManager.ensureRegistration()` while keeping a read-only exact-scope `getRegistration(scope)` helper (`findExistingScopedServiceWorkerRegistration`) with defensive `messagingMod?.isSupported` checks and an unconditional W3C `pushManager` unsubscribe fallback in `unregisterPushToken()`. On boot, `visibilitychange` resume (5-min `BASE_URL`-scoped `rm_` throttle guarding backward clock jumps, `10s` timeouts on `reg.update()` and HTML probe `fetch`, and `"Later"` cooldown across brief switches), `controllerchange`, and chunk errors, `appUpdateManager` calls `registration.update()` and probes `buildCleanProbeUrl(location)` (explicitly stripping `?k=`) with `{ cache: 'no-cache', credentials: 'same-origin' }`. Because Workbox's `PrecacheRoute` answers from precache (`PRECACHE_IGNORE_URL_PARAMS = [/.*/]`), the probe returns the exact build ID a reload will load (`0` network bytes when SW-controlled, throttled when uncontrolled, `0` first-visit false prompts, never auto-reloading sibling tabs). Clicking `Aktualizovať` evaluates synchronous live `canReloadSafelyNow()` refs (blocking `isWipingRef`, `isSyncingRef`, `asyncOpCountRef`, `authTransitionInFlightRef`, and active `pendingAnonymousTransfer`, while keeping `Notification.requestPermission()` outside `trackAsyncOp`, plus focus-managed 400ms-armed inline confirmation for unsaved expense, New Trip, and inline payment forms on both the Update banner and `TripInviteCard` `"Reload app"`) and records a `60s` `sessionStorage` loop-breaker before calling `window.location.reload()`.
- **Explicit Lazy Chunk Loading & Idle Warm-Up (`src/pwa/loadLazyChunk.ts`, `TripInviteCard.tsx`, `PaymentModal.tsx`):** `loadLazyChunk()` awaits strictly the dynamic `import()` (preventing Vite 8 from folding `.then()` callbacks inside `__vitePreload` or silently resolving prevented preloads to `undefined`), broadcasts real chunk errors to `appUpdateManager`, and warms `src/domain/payments` (`payments`, `encoders`, `vendor-qr-payments`) once on browser idle (`saveData` respected). `TripInviteCard` and `PaymentModal` maintain independent `loading | ready | error` states, clear stale QR images on prop/tab changes, distinguish offline `warning` from online `danger` recovery (`Retry` + `Reload app`), auto-retry once on reconnect (including when connectivity drops after an error), and preserve Copy Link, validated IBAN/Revolut/TWINT + Amount fallback copy (with validated BIC displayed and bidi-tainted/invalid IBANs rejected), and `Mark as Paid`.

---

## 8. Responsive Async Feedback & Quota-Safe Passive Auto-Refresh (Branch 3)

- **Focus-Retaining Async Primitives & Static Guardrails (`src/components/ui/{Button,SelectableRow,InlineConfirm,CopyButton,icons}.tsx`, `src/hooks/{useAsyncAction,useDelayedFlag}.ts`, `src/__tests__/{asyncFeedbackContract,designAndI18nGuardrails}.test.*`):**
  - `D2-A` `Button` and `SelectableRow` give `busy` precedence over native `disabled` (`aria-disabled="true"`, `onClick`/`onKeyDown` suppression for `Enter`/`Space` while preserving `Tab`/`Escape` and keyboard focus), render the grid-stack busy overlay strictly while `busy === true` (zero idle `344px` width inflation), swap to inline monochrome 3-dot SVGs under `prefers-reduced-motion`, and localize `sr-only` fallbacks via `useOptionalI18n()`.
  - `useAsyncAction` / `useKeyedAsyncAction<TKey>` provide synchronous `inFlightRef`, per-key `Set` concurrency, `mountedRef`, and `scopeKey`/`epoch` staleness discard across high-risk actions (`BalancesView`, `ExpensesView`, `ExpenseFormView`, `ConflictReviewModal`, `TripMembersCard`, `NotificationInboxModal`).
  - `useDelayedFlag(active, 150)` (`ASYNC_BUSY_SHOW_DELAY_MS = 150`, `ASYNC_BUSY_MIN_VISIBLE_MS = 300`) gates non-interactive loading spinners inside persistent pre-mounted `role="status" aria-live="polite"` containers (`TripHydrationCard`, `InviteJoinView`, `TripInviteCard`, `PaymentModal`, `FxOverridePanel`) and is statically banned from `busy={...}` props via TypeScript TSX AST guardrails in `designAndI18nGuardrails.test.ts` (alongside zero raw `<button type="submit">`, zero duplicate self-busy `disabled` traps, zero bare `'…'` labels, and per-file raw `<button>` ratchets).
- **Safety Prerequisites for Live Background Sync (`ExpenseFormView.tsx`, `outboxDrainer.ts`, `SyncContext.tsx`, `PaymentModal.tsx`, `App.tsx`):**
  - `ExpenseFormView` freezes its `initialAnchor` (`serverExpense ?? editingExpense`) on mount so background updates never silently rebase an open edit; `outboxDrainer.ts` centralizes `OwnCommitRecord` tracking + `BASE_URL`-scoped `BroadcastChannel('rm-own-commits:<scope>')` + `expectedOpId` re-drains and `OUTBOX_SYNCING` 1-shot retry so only verified own commits can re-anchor.
  - Dirty-guarded remote re-seed effects + `data-rm-unsaved-draft="true"` protect secondary forms (`GlobalPaymentCard`, `ProfileIdentityCard`, `TripAdminCard`, `TripMySettingsCard`, `TripMembersCard`, `TripSubgroupsCard`, `CreateTripPanel`), `App.tsx` intercepts `RM_NAVIGATE_DEEP_LINK` via a non-blocking banner (`AppStatusBanners.tsx`, focus on Stay) when drafts exist, and `PaymentModal` freezes recipient payment details compared via `arePaymentTemplatesEqual` + `Boolean(configuredByOwner)`.
- **Shared Generation Ordering, `D3-A` Scoped Save Refresh & Passive Isolation (`src/sync/{SyncContext,firebaseRepository,localRepository,foregroundRefreshCoordinator}.ts*`, `src/pwa/swMessageGuard.ts`):**
  - `executeExpenseMutationImmediate` uses **`D3-A` scoped save refresh**: online saves fetch `[getTripWorkspace(tripId, { includeActivity: true }), safeGetOutboxMutationsForTrip(tripId)]` and splice `rawTrips`/`rawTripsRef` + inbox synthesis (skipping global account/trips/requests/admin fan-out); offline saves refresh `outboxByTrip[tripId]` only (`0` Firestore reads). `getTripWorkspace` reuses fresh `tripLedgerCache` entries matching `trip.updatedAtIso` (eliminating double ledger reads within a refresh) and supports `{ includeActivity: false }` (preserving prior `activity` while `ActivityLogPanel` loads full activity on demand).
  - Read-only `passiveRefreshActiveTrip` / `passiveRefreshHomeTrips` track `isPassiveRefreshing` strictly outside `isSyncing`, `trackAsyncOp`, `<HeaderAsyncProgressBar>`, `<main aria-busy>`, and `canReloadSafelyNow()`. Shared monotonic generation counters (`workspaceGenRef`, `tripsGenRef`) with asymmetric cancellation (`refreshSeqRef` unchanged) ensure stale passive fetches never overwrite active saves and passive errors never blank dirty workspaces. `getTripWorkspace` and `listJoinedTripsWithMeta` skip `tripLedgerCache` writes whenever any backing snapshot falls back to local persistence cache (`fromCache: true`), and `passiveRefreshActiveTrip` returns `{ committed: false, completedFreshRead: false }` for aborted or `fromCache` reads (while concurrent joiners mirror `{ committed: res.committed, completedFreshRead: false }`) so torn cached active workspaces never commit or clear dirty markers on explicit non-fresh probe/reconcile/live/broadcast outcomes.
  - `ForegroundRefreshCoordinator` orchestrates **Trigger 1** (`visibilitychange`/`focus` `30s` active-trip 2-read `probeTripVersion` / `60s` Home / `> 30m` reconcile + read-only `online` split + `0`-read `checkEmailVerifiedFast`), **Trigger 2** (shared `swMessageGuard.ts` + validated `1..128`-char optional `tripId` in `src/sw.ts` + `1.5s` burst coalesce + `12s` per-trip cooldown, preserving pending hints across tab hides and triggering coalesced Home refreshes when `tripId` pushes arrive on Home), and **Trigger 3** (`D1-A` visible-only `onSnapshot(doc(db, 'trips', tripId))` reading `rt.auth.currentUser` directly without `ensureAuthenticatedUser()`, synchronously detached on local/sibling wipe via `activeTripSnapshotUnsubscribers`, hidden, offline, trip switch, sign-out, unmount, or `15 min` user inactivity, with strict canonical ISO-8601 validation, `60s`-TTL local-tab-`opId`-scoped `ownTripBumpIsoSet` echo suppression, `2.5s` debounce / `10s` `maxWait`, `5s` min live spacing, `6/5 min` per-trip live refresh budget scheduling a single trailing 2-read catch-up probe when the window reopens, post-resolution `localStorage` cooldown stamps, and `permission-denied` hard-stop). Cross-tab coordination uses `BASE_URL`-scoped `rm_`-prefixed `localStorage`, `sessionStorage` (`rm_local_tab_op_ids_v1`), `BroadcastChannel` (broadcasting after winner refresh completes), and `try/catch` Web Locks (`ifAvailable: true`, re-marking dirty on `forceBypassCooldown` `{ acquired: false }` contention and kicking `flushDeferred()` when a superseded pre-reset lock holder exits with pending deferred work), with per-key dirty generation counters, epoch-gated per-trip in-flight passive refresh deduplication (cleared on account switch/wipe, with post-join version re-check), and passive commit deferral while `ConflictReviewModal` or `PaymentModal` is open.
