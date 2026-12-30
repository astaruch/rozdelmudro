# RozdelMúdro v3 — Agent & Contributor Engineering Rules

These rules apply unconditionally to all AI coding agents and contributors working in this repository. Pair them with the on-demand skills in `.agents/skills/` (`pre-merge-gate`, `ux-review`, `backend-cloud-ops-security-audit`, `firebase-emulator-testing`, `dual-model-cold-audit`) before completing UI, security, limit/scaling, or cloud deploy changes.

---

## 1. Collaboration, Branching & Git Discipline

- **Align before large or ambiguous work:** When given a specification, handoff prompt, tentative idea, or design question, confirm understanding and align on the plan in chat before editing files.
- **Gate commits, merges, and pushes:** Never run `git commit`, `git merge`, or `git push` during interactive previewing, UI review, or design discussion without explicit user sign-off.
- **Work on feature branches:** Implement non-trivial changes on a dedicated `feat/*` or `fix/*` branch off `main`.
- **Small, self-contained commits (`small-cls`):** Keep each commit focused on one logical change (separate renames/refactors/dep bumps from new behavior) so every commit builds and passes tests independently. Branches that change shipped client inputs end with a separate `chore(release): bump client version to X.Y.Z` commit produced by `npm run version:bump` (never touching `functions/package.json`).
- **What + Why commit descriptions (`cl-descriptions`):** Use a concise imperative first line (`type(scope): summary`, ~72 chars max) summarizing *what* changed, followed by a brief body explaining *why* (problem, trade-off, or invariant) instead of rehashing the file diff.
- **Evidence-based review handling (`handling-comments`):** Resolve review findings neutrally against primary source evidence, clarify confusing behavior directly in code/tests/docs (not only in chat), and explicitly track deferred items (following Google's Developer Code Review Guidelines).
- **Subagent model efficiency:** When delegating routine Git staging/branching/commit/merge/push operations to a subagent, prefer the lightest available model tier (e.g., `flash`) to save quota and turn latency.
- **Privacy-safe commit headers:** Always commit using a GitHub `noreply` address (`<handle>@users.noreply.github.com`). `npm run check:pii` scans `git log --all` locally and `HEAD` in CI, failing on personal email addresses.

---

## 2. Zero-PII & Privacy Boundaries

- **Zero emails in Firestore:** User email addresses stay strictly inside Firebase Authentication's encrypted vault. Never write `email` to `users/{uid}`, `tripRequests/{requestId}`, `trips/{tripId}`, or any subcollection (`firestore.rules` explicitly blocks `'email' in request.resource.data`).
- **Email/Password + Anonymous auth only (zero Google OAuth):** RozdelMúdro v3 intentionally supports **only** Firebase Anonymous Auth and Email/Password (`providerId === 'password'`, minimum `14`-char password policy). Google Sign-In / OAuth popups are **not implemented** (keeps owner support email private, avoids iOS PWA OAuth popups, and keeps production CSP permanently free of `apis.google.com` / `accounts.google.com`). Never re-introduce `GoogleAuthProvider`, `linkWithPopup`, `signInWithPopup`, or `google.com` provider branches.
- **Admin-only live lookup:** Resolving a requester's Auth email (`getAuth().getUser(uid)`) is permitted **solely** inside `tripCreationGate` (`action: 'adminList'`) after verifying the caller is a Platform Admin (`_secrets/platformAdmin`). Approving a trip request must never add the Platform Admin to `trip.allowedUids`.
- **Synthetic test data only:** Never place real personal names paired with real contact details, real IBANs, real phone numbers, real Firebase API keys (`AIza...`), PATs, or cloud project numbers in source, tests, mocks, or docs. Use only allowlisted synthetic fixtures (`test@example.com`, `user@example.com`, `SK8911000000002612345678`, `+41791234567`, `<PROJECT_ID>`).
- **URL & lock-screen secret hygiene:** Strip `?k=<inviteSecret>` and `flag_*` query params immediately via `history.replaceState` on preview/join/boot; enforce `Referrer-Policy: strict-origin`; scrub PII/bidi controls and `?k=` query strings from push notifications and Activity Log summaries; support `hideLockScreenAmounts` generic push text; keep `wipeAllLocalData()` deleting closeable `rozdelmudro_*` / `firestore/*` / `firebase-messaging-database` / `fcm_*` IndexedDBs, cooperatively emptying & fail-closed verifying uncloseable Firebase SDK singleton stores (`firebaseLocalStorageDb`, `firebase-installations-database`), and clearing Web Storage (incl. project-scoped `firestore_*` keys; default `mode: 'device-reset'` clears everything while routine signed-in `mode: 'logout'` preserves strictly validated `DEVICE_UI_PREFERENCE_KEYS` in `localStorage` only), active notifications, and push subscriptions.

---

## 3. Security, Firestore Rules & Billing-DoS Firewall

- **Region & Cloud Run resource caps:** Keep Cloud Firestore and all Cloud Functions v2 in **`europe-west6` (Zürich)** with `maxInstances: 2`, `cpu: 'gcf_gen1'`, `concurrency: 1`, `memory: '256MiB'`, `timeoutSeconds: 10`, and origin-restricted `cors` (`https://astaruch.github.io` in production).
- **App Check & replay protection:** Production callables must keep `enforceAppCheck: true`, with `consumeAppCheckToken: true` (`MUTATION_RUNTIME_OPTIONS`) and `limitedUseAppCheckTokens: true` (`MUTATION_CALLABLE_OPTIONS` in `src/sync/firebaseRepository.ts`) selectively enforced on high-risk unjoined/auth/PIN mutation callables (`joinTrip`, `verifyOrSetPin`, `tripCreationGate`), while routine authenticated callables use reusable tokens to preserve free-tier assessment quota.
- **Zero read amplification:** Verify `inviteSecretHash` or PIN lockout state **before** performing secondary collection reads (`members`, `expenses`, etc.).
- **Default-deny & `< 8 KB` CEL bounds:**
  - Direct client creation on `trips/{tripId}` is forbidden (`allow create: if false`).
  - `/_secrets/{docId}` (including `_secrets/platformAdmin`, `_secrets/killSwitch`, `_secrets/featureFlagsAudit`) and `/trips/{tripId}/_secrets/{docId}` enforce `allow read, write: if false`.
  - `/appConfig/featureFlags` allows authenticated single-doc `get` (`isSignedIn() && !isKillSwitchActive()`) and denies `list` and all client writes (mutated strictly via Platform-Admin-verified `tripCreationGate` `action: 'setFeatureFlags'` with live auth check, `bypassCache: true`, monotonic CAS `expectedRevision`, zero actor/UID fields in the public doc, and 30-entry `_secrets/featureFlagsAudit` ring buffer).
  - Enforce bounded sizes on `users/{uid}` (`fcmTokens <= 10` slots, `token <= 350` chars, `joinedTripIds`, `mutedTripIds`), `trips/{tripId}` (`allowedUids <= 50`, `adminUids` `1..10`), `members/{memberId}` (`claimedByUids <= 5`), and `expenses/{expenseId}` (monotonic `revision == resource.data.revision + 1`).
  - `paymentProfiles/{memberId}` is writable **strictly** by the claimed profile owner (`request.auth.uid in member.claimedByUids` and `configuredByOwner == true`) — not even Trip Admins may write another member's banking details.
- **Browser CSP & Service Worker:** Maintain zero `'unsafe-eval'`, zero inline `<script>` in production (`public/frame-buster.js` external pre-React clickjacking + theme sync), zero external CDN `importScripts` in `src/sw.ts`, and strict allowlist validation on SW deep links (`#/account` and `#/t/<tripId>[/e/<expenseId>]` with zero query secrets).

---

## 4. Financial Math & Non-Custodial Payments

- **Integer minor units only:** Never store floating-point currency amounts. Respect `CURRENCY_DECIMALS` (`0` decimals for `HUF` and `JPY`; `2` decimals for `EUR`, `CHF`, `CZK`, `PLN`, `GBP`, `USD`).
- **Safe AST math & deterministic Hamilton splits:** Parse inline expressions (`24 + 18.50 + 12`) strictly via the zero-`eval` recursive-descent parser (`src/domain/math/`). Every split (`equal`, `exact`, `shares`, `percentage`) must produce integer shares `>= 0` summing **identically** to `baseAmountMinor` using deterministic FNV-1a `hash(expenseId + ":" + memberId)` remainder assignment.
- **Deterministic settlements & Solo isolation:** Exclude `type === 'settlement'` and `isDeleted === true` from `Spent` consumption KPIs; keep `isSoloExpense` (`Len ja`) isolated from shared group daily averages and Web Push broadcasts; sort creditors/debtors deterministically before greedy min-cash-flow matching.
- **Validated offline QR standards:** Validate Mod-97 IBAN, BIC, Revtag (`^[a-zA-Z0-9._-]{1,32}$`), and Swiss TWINT (`^\+41[0-9]{9}$`), strip bidi/control characters (`\p{Cf}`), neutralize CSV/TSV formula prefixes (`=`, `+`, `-`, `@`, `|`, `%`, leading quotes/whitespace), and restrict SEPA `EPC` QR strictly to `EUR`.

---

## 5. Responsive Layout, CSS & Mild-Daltonism Design System

- **Viewport coverage (`344px` → `4K`):** Guarantee `scrollWidth <= innerWidth` across `344×882` (Galaxy Z Fold Cover), `393×852` (iPhone 15 Pro), `744×1133` (iPad Mini), `884×1104` (Fold Unfolded), `1920×1080` (FullHD Firefox), and `3840×2160` (4K Firefox).
  - Header switches at `680px` (`min-[680px]:`), **not** `768px`, so iPad Mini (`744px`) gets the inline tablet header while `< 680px` gets the 2-row header + 4-tab segmented control.
  - Content uses header-flush `max-w-6xl` (`1152px`) containers (`max-w-2xl` on standalone forms). Long user strings (`tripName`, `email`, `description`) must include `break-words` / `[overflow-wrap:anywhere]` or `min-w-0 truncate`.
- **Touch targets & mobile inputs:** Every interactive button, tab, checkbox, switch, and link must meet `min-h-[44px] min-w-[44px]` with `py-2` so multi-word buttons that wrap to 2 lines at `344px` retain vertical padding. All `<input>`, `<select>`, and `<textarea>` controls must use `>= 16px` font size (`text-base`) so iOS Safari never auto-zooms, and modals must use `dvh`-safe scrolling.
- **Android & iOS Mobile PWA parity:** Treat both Android/Chromium PWA and iOS/iPadOS Home Screen PWA as first-class targets — preserve 1-tap `beforeinstallprompt` (`PwaInstallBanner.tsx`) + `192×192`/`512×512` PNG icons + `display: "standalone"` + `platform: 'android'` Web Push & `navigator.share` (with clipboard fallback) on Android alongside the optional 2-step `Share → Add to Home Screen` banner, the optional `PwaInstallGuideModal` illustrated guide (preserving its Apple Add-to-Home-Screen in-app webview tip), `apple-touch-icon.png` (`180×180`), and 1-tap zero-lecture guest entry on iOS/iPadOS (zero pre-join iOS/webview walls, Safari 7-day notes, or post-join iOS guest storage warnings).
- **Semantic `--rm-*` tokens & Mild Daltonism (`Deuteranomaly` / `Protanomaly`):**
  - Use theme variables from `src/styles/index.css` (never hardcoded Tailwind grays/greens/reds that break Dark mode or contrast).
  - Maintain WCAG 2.2 AA `>= 4.5:1` text contrast and `>= 3.0:1` (`SC 1.4.11`) non-text border contrast (`border-[var(--rm-input-border)]` on interactive outlined buttons, inputs, and selects; `--rm-border` is for passive card dividers only).
  - Never rely on color alone (especially green vs. red/amber): pair every status, diff, alert, switch, and chart series with **shape/icon/pattern/text cues** (`✓`, `✕`, `!`, clock, lock SVGs with `aria-hidden="true"`, `+` / `−` sign symmetry on balances/shares, Ocean Blue `--rm-diff-*` with `≠` pills on conflicts, and Ocean Blue `--rm-chart-solo` + `.rm-solo-hatch` diagonal stripes on charts).
  - **Async feedback & loading discipline (Apple HIG / NN/g):** Use `<Button busy>` / `<SelectableRow busy>` / `<InlineConfirm busy>` (never raw `<button type="submit">` outside `src/components/ui/` or bare `'…'` labels) so busy controls retain focus via `aria-disabled="true"`, render static monochrome 3-dot SVGs under `prefers-reduced-motion`, and guard double-taps/rapid `Enter` with synchronous `useRef` locks (`useAsyncAction` / `useKeyedAsyncAction`). Split per-action busy states (never duplicate self-busy inside `disabled`), gate non-interactive loading spinners with `useDelayedFlag(150)` inside persistent pre-mounted `role="status"` regions (never feed `useDelayedFlag` into `busy`), and keep passive background refreshes silent and draft-safe (see `.agents/skills/ux-review/references/async-feedback.md`).
  - **Zero decorative OS emojis** in UI components (`src/`); always use theme-inheriting inline monochrome SVGs (`stroke="currentColor"`, `aria-hidden="true"`).

---

## 6. SK / CS / EN Localization Standards

- **Complete 3-locale parity:** Localize all user-facing copy and error codes across Slovak (`sk`), Czech (`cs`), and English (`en`) in `src/i18n/`.
- **Natural Slavic phrasing & plurals:** Avoid Slovakisms in Czech (use Czech `zvací odkaz`, `sdílet`, `smazat`, not Slovak calques) and avoid raw database/engineering jargon (`trip documents`, `UID` outside diagnostic `<details>`, `Pending` bank jargon for offline edits). Use proper 3-form SK/CS plurals (`1`, `2–4`, `5+`) and gender-neutral past participles (`Zaplatené` / `Uhradené`).

---

## 7. Mandatory Docs/Specs/Security Sync & Definition of Done

Code, security mirrors, tests, and documentation **must never drift apart**:
1. **`firestore.rules` changes** MUST update `src/domain/security/firestoreRuleEvaluator.ts`, `src/__tests__/securityAndFunctions.test.ts`, and the relevant security section in `docs/SPEC.md` / `docs/ARCHITECTURE.md` / `docs/CLOUD_SETUP.md`.
2. **Backend (`functions/src/**`, `functions/package.json`), deploy CLI (`tools/firebase-cli/**`), Firebase/PWA/CSP config (`firebase.json`, `firestore.indexes.json`, `vite.config.ts`, `src/sw.ts`), CI (`.github/workflows/**`), domain/sync/flags (`src/domain/**`, `src/sync/**`, `src/flags/**`), or new/removed view component changes** MUST update the corresponding documentation (`README.md`, `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CLOUD_SETUP.md`, `docs/LIMITS_AND_SCALING.md`, `docs/IMPLEMENTATION_STATUS.md`) in the same branch (`npm run check:docs` enforces this automatically, auto-exempting dependency-only edits in `functions/package.json` or `tools/firebase-cli/package*.json` and paired SHA-pinned `uses:`-only bumps in `.github/workflows/*.yml`; pure internal refactors with zero behavior/doc impact must include `Docs-Impact: none (<reason>)` in the commit message).
3. **README showcase screenshots (`docs/screenshots/*.webp`):** Whenever UI views, primitives, or theme styles captured by `scripts/generate-readme-assets.mjs` change visually, regenerate the assets via `npm run screenshots` (and visually inspect all 5 `.webp` files for clipping/parity) before running the final production build and E2E gate (`npm run check:docs` enforces this automatically; purely non-visual edits must include `Screenshots-Impact: none (<reason>)` in the commit message).
4. **Run review skills on non-trivial changes:** Before merging a branch or triggering a deploy, run `.agents/skills/pre-merge-gate/SKILL.md` (which routes touched paths to `.agents/skills/ux-review/SKILL.md`, `.agents/skills/backend-cloud-ops-security-audit/SKILL.md`, and `.agents/skills/dual-model-cold-audit/SKILL.md`, and runs the single verification gate + live Docker emulator once). Use `.agents/skills/firebase-emulator-testing/SKILL.md` directly for local live previews with seeded groups/invite links or when interactively debugging `firestore.rules`, `functions/`, or `src/sync/firebaseRepository.ts`.
5. **Full local verification gate before merge:**
   - `npm run check:pii`
   - `npm run check:docs`
   - `npm run check:version` (after running `npm run version:bump` on branches touching shipped client inputs; before `npm test`, `npm run build`, and `test:e2e:all`)
   - `npm --prefix functions run build`
   - `npm run typecheck`
   - `npm run lint`
   - `npm test -- --run` (includes `designAndI18nGuardrails.test.ts`)
   - `VITE_BASE_PATH=/rozdelmudro/ npm run build`
   - `VITE_BASE_PATH=/rozdelmudro/ npm run test:e2e:all`

---

## 8. Adding a New Feature Flag

Feature flags are display/UX preferences only, never security or access control. Complete all steps in one branch:
1. **Registry (`src/flags/registry.ts`):** Add the flag name to `FeatureFlagName` and its definition to `FEATURE_FLAG_REGISTRY` (`name`, `defaultValue`, unique lowercase `flag_*` `urlKey`, `allowUrlOverride: false` unless anyone may safely toggle it via URL). `FEATURE_FLAG_NAMES` and `DEFAULT_FEATURE_FLAGS` derive automatically.
2. **Backend (`functions/src/featureFlags.ts`):** Update `ALLOWED_FEATURE_FLAG_KEYS`, `BackendFeatureFlagsValues`, `DEFAULT_BACKEND_FEATURE_FLAGS` (matching the client default), and `mergedFlags` in `handleSetFeatureFlags` (preserving omitted keys for deploy-skew safety). A missing backend key makes every Admin flag save fail.
3. **Admin UI & 3-Locale i18n (`src/i18n/adminFlagsStrings.ts`, `src/components/admin/adminFlagPresentation.ts`):** Add flat SK/CS/EN keys (short title, Flags title & description, Links caveat, confirm prompt) and register the flag in `ADMIN_FLAG_PRESENTATION`. Both `AdminFeatureFlagsTab` and `AdminShareLinksTab` auto-render from the registry.
4. **Consumer & A11y Gates:** Read via `useFeatureFlags()`, respect `isColdFlagsPending`, and gate decorative/motion flags behind `prefers-reduced-motion`, `forced-colors`, `print`, and a persistent user opt-out in `AppearanceCard`.
5. **Tests & Guardrails:** Cover flag ON/OFF, URL override, and omitted-key backend merge in `featureFlags.test.tsx`, `securityAndFunctions.test.ts`, `adminConsoleAndFlagsUi.test.tsx`, and `e2e/feature-flags-admin.spec.ts` (`344px` WCAG AA). Reuse `makeFeatureFlags()` / `makeRemoteFeatureFlagsConfig()` in `src/__tests__/helpers/featureFlagFixtures.ts`. `designAndI18nGuardrails.test.ts` enforces registry ↔ backend ↔ presentation parity automatically.
6. **Docs & Rollout Order:** Sync `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CLOUD_SETUP.md` §5b, and `docs/IMPLEMENTATION_STATUS.md`, run `npm run version:bump`, and **wait for `deploy-firebase.yml` (Cloud Functions) to finish before saving the new flag in Admin → Flags**.

Do not add per-flag code to `hashRouter.ts`, the repositories, `AdminShareLinksTab.tsx`, `AdminFeatureFlagsTab.tsx`, or `firestore.rules` — they are registry-driven or flag-agnostic (`SyncContext.tsx` only reads `guestMode` for pasted-invite guest-home reuse).
