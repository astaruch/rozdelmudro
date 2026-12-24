---
name: backend-cloud-ops-security-audit
description: >-
  Runs an adversarial 7-lens backend AppSec, Zero-PII privacy, Firestore security
  rules, Cloud Functions v2 authz, GCP/Firebase Billing-DoS, keyless WIF deploy
  readiness, scaling-limits, and public-docs Kerckhoffs audit on RozdelMúdro v3.
  Activate before merging changes to firestore.rules, firestore.indexes.json,
  firebase.json, functions/, src/domain/, src/sync/, src/storage/, src/security/,
  src/sw.ts, public/frame-buster.js, vite.config.ts, .github/workflows/,
  tools/firebase-cli/, scripts/security/, SECURITY.md, docs/CLOUD_SETUP.md, or
  docs/LIMITS_AND_SCALING.md, or whenever changing limits/quotas or preparing a
  cloud release.
---

# Backend, Cloud Ops & Security Audit Rubric (L0)

Use this adversarial 7-lens rubric when auditing backend code, security rules, sync/auth, financial/payment logic, PWA CSP/SW, CI/CD deploy pipelines, scaling limits, or cloud docs in **RozdelMúdro v3**.

- **Pure L0 rubric:** When loaded by an orchestrator (`.agents/skills/dual-model-cold-audit/SKILL.md`, `.agents/skills/pre-merge-gate/SKILL.md`) **or as a leaf reviewer**, apply this rubric only — **never re-invoke an orchestrator or emit handovers**.
- **Source-of-truth discipline:** Canonical numeric caps live in [`docs/LIMITS_AND_SCALING.md`](../../../docs/LIMITS_AND_SCALING.md) and canonical GCP/WIF console steps live in [`docs/CLOUD_SETUP.md`](../../../docs/CLOUD_SETUP.md). Verify code against those canonical docs rather than trusting memorized numbers.
- **Verification tags:** `[repo]` = verify directly in repository files/tests; `[live: owner attests]` = console/cloud state verified outside Git.

## Automated Local Security Suite (Run First)

All deterministic scanners run offline-safe in Docker with zero live GCP/Firebase credentials:

```bash
npm run security:secrets   # check:pii (files + git log) + Docker Gitleaks (.gitleaks.toml)
npm run security:sast      # Docker Semgrep (--config auto --error, .semgrepignore)
npm run security:deps      # npm audit (root + functions) + Docker Trivy (HIGH/CRITICAL)
npm run security:rules     # Local Docker Firebase Emulator adversarial Rules + Functions v2 suite
npm run security:dast      # Sequential local OWASP ZAP (AJAX Spider) -> Nuclei against emulator preview
npm run security:all       # secrets + sast + deps + rules (add -- --with-dast for full DAST)
```

---

## Lens 1 — `firestore.rules` ↔ `FirestoreRuleSimulator` ↔ Cloud Functions Authz `[repo]`

1. **Default-deny, anti-traversal & simulator parity:**
   - `/trips/{tripId}` client `create` stays `false` (provisioned solely via `tripCreationGate`); `/_secrets/{docId}` (incl. `platformAdmin`, `killSwitch`, `featureFlagsAudit`) and `/trips/{tripId}/_secrets/{docId}` stay `allow read, write: if false`; `/tripRequests/{requestId}` stays requester-read-only with client writes denied; `/appConfig/featureFlags` allows single-doc authenticated `get` (`!isKillSwitchActive()`) while denying `list`, non-`featureFlags` IDs, and all client writes.
   - Every path wildcard and cross-doc reference (`tripId`, `memberId`, `subgroupId`, `expenseId`, `logId`, `payerMemberId`, `createdByMemberId`, `updatedByMemberId`, `targetExpenseId`) enforces `isSafeId` (`^[A-Za-z0-9_-]{1,128}$`).
   - Every `firestore.rules` change is mirrored in `src/domain/security/firestoreRuleEvaluator.ts` and covered by allow + deny tests in `src/__tests__/securityAndFunctions.test.ts` and `e2e-emulator/firebaseEmulator.integration.test.ts`.
2. **Horizontal & vertical privilege escalation (IDOR):**
   - `paymentProfiles/{memberId}`: writable **only** by a claimed owner (`request.auth.uid in getMember(...).claimedByUids && configuredByOwner == true`) — never by Trip Admins on another member's slot.
   - `members` & `trips`: client writes cannot mutate `trips.allowedUids`, `members.claimedByUids`, or `members.isLocked`; single-UID multi-slot squatting is blocked; dropping the last claim atomically clears `isLocked`, `paymentProfiles/{memberId}`, and `pinsDoc.pins[memberId]`.
   - `mergeMembers`: blocks cross-owner merges, co-admin creator (`adminUids[0]`) source merges, and PIN-locked claim injection; auto-soft-deletes intra-pair self-settlements; fails closed under Firestore's hard **500-op transaction physics limit** (`MAX_MERGE_TRANSACTION_WRITES` + bounded scans matching `docs/LIMITS_AND_SCALING.md §2`).
   - `expenses`: monotonic `revision == prev.revision + 1`, immutable creator fields, `canActOnMemberPath` anti-spoofing, PIN-locked creator/actor anti-framing, and `settlement` writes restricted to Payer/Receiver/Admin with amount/party immutability on update.
   - `tripCreationGate`: approval never adds Platform Admin UID to `trip.allowedUids`/`adminUids`; `resolveLiveCallerAuthContext` fails closed on disabled/deleted Auth users; `action: 'setFeatureFlags'` verifies live verified email/password Auth + `getPlatformAdminUids({ bypassCache: true })`, enforces strict monotonic CAS (`expectedRevision` → `FLAGS_REVISION_CONFLICT`), writes zero actor/UID fields into public `appConfig/featureFlags`, and records bounded `<= 30` audit entries in `_secrets/featureFlagsAudit`.

---

## Lens 2 — Billing-DoS Firewall, Cloud Run Caps & Kill-Switch `[repo]` / `[live: owner attests]`

1. **Cloud Run v2 runtime caps & SA isolation (`functions/src/index.ts`) `[repo]`:**
   - Every exported v2 function (`onCall`, `onDocumentWritten`, `onMessagePublished`) spreads `FUNCTION_RUNTIME_OPTIONS`/`MUTATION_RUNTIME_OPTIONS` (or explicitly sets equivalent options), binds `serviceAccount: FUNCTIONS_RUNTIME_SERVICE_ACCOUNT` (`'functions-runtime@'`), pins `region: 'europe-west6'`, and matches the `maxInstances`/`cpu`/`concurrency`/`memory`/`timeoutSeconds` caps in `docs/LIMITS_AND_SCALING.md §4` with comfortable headroom above empirical cold-import RSS.
   - `onBillingBudgetAlert` writes `_secrets/killSwitch` at `>= 100%` of the kill-switch budget; `firestore.rules` (`isKillSwitchActive()`) and callables (`assertKillSwitchNotActive()`) fail closed when active. `[live: owner attests]` Two-tier budget recovery order: **raise/reset the kill-switch budget first, then delete `_secrets/killSwitch`**.
2. **App Check & zero amplification `[repo]`:**
   - Production callables enforce `enforceAppCheck: true`; high-risk unjoined/auth/PIN mutations (`joinTrip`, `verifyOrSetPin`, `tripCreationGate`) use `MUTATION_RUNTIME_OPTIONS` (`consumeAppCheckToken: true`) matched by `MUTATION_CALLABLE_OPTIONS` in `firebaseRepository.ts`; routine read callables enforce `InMemoryRateLimiter` caps matching `docs/LIMITS_AND_SCALING.md §4`.
   - Callables validate input bounds and verify authz / `inviteSecretHash` / isolated owner-vs-stranger PIN lockout **before** secondary subcollection reads; zero-cost CEL schema checks precede `get()`/`exists()`.
   - Every collection enforces a bounded `allow list` (`request.query.limit != null && <= N`) matching `docs/LIMITS_AND_SCALING.md §2` and client `.limit(...)`, direct client `members` `create` stays `false` (`manageTripMembers` enforces `MAX_ACTIVE_TRIP_MEMBERS`/`MAX_TOTAL_TRIP_MEMBERS`), and trip requests enforce `MAX_PENDING_TRIP_REQUESTS_PER_USER` / `MAX_TRIP_REQUESTS_PER_24H` + verified password Auth.
3. **Bounded `< 8 KB` documents & Firestore 1,000-expression CEL physics `[repo]`:**
   - Every collection enforces strict `.keys().hasOnly(...)` allowlists, uniform `areAll30IntsSum` / `areAll20Nums` split validation (zero size-tiered padding bypass), and `activity` `get()`/`getAfter()` snapshot binding — verified under Firestore's hard **1,000-expression CEL engine limit** via `npm run security:rules`.

---

## Lens 3 — Zero-PII, Auth Vault & Shared-Device Hygiene `[repo]`

1. **Zero emails in Firestore & zero silent anon creation:** Neither client nor Functions ever write `email` to Firestore (`!('email' in request.resource.data)`). Live `getAuth().getUser(uid)` lookup is permitted strictly in Platform-Admin-verified `handleListAdminTripRequests`. Client `getFeatureFlags()` reads `rt.auth.currentUser` directly (mirroring `probeTripVersion`) so wiped/revoked sessions return `null` with zero silent `signInAnonymously()` creation.
2. **Secret, push & session hygiene:** 128-bit CSPRNG invite secrets stored as `SHA-256` (`constantTimeEqualHex`/`timingSafeEqual`); `?k=` stripped immediately via `history.replaceState`, never leaked via `Referer` (`Referrer-Policy: strict-origin`), activity summaries, or push payloads (`scrubPushText`); push debounce checks `beforeIsSolo` and `amountOrShareIncreased` and honors `hideLockScreenAmounts`; `handleTransferAnonymousSession` verifies signed `prevIdToken` JWTs (`MAX_ANONYMOUS_TOKEN_AGE_SECONDS`) and revokes refresh tokens.
3. **Shared-PC wipe & secret scan:** `wipeAllLocalData`/`wipeAndSignOut` coordinate sibling tabs early via `BroadcastChannel('rm-wipe')` (freshness-guarded `< 1s` sibling Auth `signOut` before `terminate`/`deleteApp` so suspended background tabs cannot sign out a newer user), remove stale `[id^="fire_app_check_"]` containers, fence `getOrInitRuntime()` with a reference-counted `activeWipeCount` across both local and sibling teardown with bounded awaits, scope SW push/notification cleanup and `deleteToken()` to an existing app-scoped SW registration, remove FCM slots pre-`signOut`, clear Web Storage (incl. project-scoped `firestore_*` keys before and after IDB cleanup), delete closeable IndexedDBs (project-scoped `firestore/*`), and cooperatively empty & fail-closed verify uncloseable Firebase SDK credential stores (`firebaseLocalStorageDb`, `firebase-installations-database`) with an `oldVersion === 0` abort guard. `npm run security:secrets` (`check:pii` + Gitleaks) must pass across working tree and `git log --all`.

---

## Lens 4 — Financial, Cryptographic & Export Integrity `[repo]`

1. **Prototype pollution, bidi & traversal:** Check `isForbiddenObjectKey`, `Object.create(null)` maps, `isSafeFirestoreSegment`, and `stripControlAndBidiChars` (`\p{Cf}` + ASCII controls) on write and read paths.
2. **Math, outbox, PIN & export bounds:** Verify integer minor units (`MAX_MINOR_AMOUNT`), `fxRateToBase > 0`, exact Hamilton split sums, stale-`syncing` outbox recovery + `navigator.locks` cross-tab drain serialization, `PBKDF2-SHA256` (`PIN_PBKDF2_ITERATIONS`, `MAX_PIN_FAILED_ATTEMPTS`, `MAX_PIN_CUMULATIVE_STRANGER_FAILURES`, weak-PIN denylist), validated QR standards (EUR-only `EPC`), and CSV/TSV formula-injection neutralization.

---

## Lens 5 — Browser CSP, Clickjacking, SW & Sibling-Origin Isolation `[repo]` / `[live: owner attests]`

1. **Strict CSP (`vite.config.ts`) `[repo]`:** `default-src 'self'`, `script-src 'self'` (plus explicit reCAPTCHA hosts only when `VITE_RECAPTCHA_SITE_KEY` is set; zero `'unsafe-inline'`/`'unsafe-eval'` in `script-src`), exact Firebase/FCM/AppCheck + `https://<region>-<projectId>.cloudfunctions.net` in `connect-src` (zero wildcards), `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`.
2. **Clickjacking & SW isolation `[repo]`:** Synchronous pre-React `public/frame-buster.js` (`window.self !== window.top`), `src/security/frameBuster.ts` (`enforceTopLevelWindow()` check throwing in `src/main.tsx`), zero external CDN `importScripts` in `dist/sw.js`, and strict scope/origin/pattern validation in `src/sw.ts` and `src/App.tsx`.
3. **Same-origin siblings `[live: owner attests]`:** Because GitHub Pages shares one origin (`<user>.github.io`), confirm sibling paths on that origin carry no unpinned third-party CDN scripts or root Service Workers.

---

## Lens 6 — CI/CD Supply Chain, Keyless WIF & Live GCP Deploy Readiness `[repo]` / `[live: owner attests]`

1. **Supply chain & deploy workflows `[repo]`:**
   - Every `uses:` in `.github/workflows/*.yml` is 40-char SHA-pinned; `npm ci --ignore-scripts` runs **before** cloud credentials exist; `actions/checkout` enforces `persist-credentials: false`.
   - `tools/firebase-cli/` pins `firebase-tools` via lockfile (zero `npm install -g`, zero `npx`); `functions/package.json` keeps `"gcp-build": ""` (preventing Buildpacks from running `tsc` against the `lib/`-only bundle); `upload-artifact` sets `include-hidden-files: true` (`.firebaserc`); `deploy-firebase.yml` sets `FIREBASE_SKIP_INFORMATIONAL_IAM: 'true'` and `shred -u`.
   - `deploy-pages.yml` fails closed if any of the 6 required `VITE_FIREBASE_*`/`VITE_RECAPTCHA_SITE_KEY`/`VITE_FIREBASE_VAPID_KEY` vars/secrets is empty, enforces pinned GitHub Ed25519 `known_hosts`, `--no-links --no-specials --no-devices`, path-scope assertions, and `shred -u`.
2. **GCP IAM, WIF, APIs & Artifact Registry `[live: owner attests]`:**
   - Verify live console posture matches canonical [`docs/CLOUD_SETUP.md` §7](../../../docs/CLOUD_SETUP.md#7-keyless-workload-identity-federation-minimal-runtime-sa--artifact-registry-cleanup-phase-5): **zero** `resourcemanager.projects.getIamPolicy` on `firebase-deployer` (ignore first-deploy compute-SA hint), per-SA `Service Account User` strictly on `functions-runtime@` + Cloud Build SA, legacy `Editor` stripped from compute/`@appspot` (Google-managed service agents untouched), `workloadIdentityUser` bound via `principalSet://.../attribute.repository_id/<REPO_ID>`, all required APIs enabled (incl. `eventarcpublishing`), pre-created `gcf-artifacts` (mutable tags, Vulnerability scanning disabled, paired DELETE+KEEP), and safe `production` Environment cutover order on public repos.

---

## Lens 7 — Scaling Limits, Free-Tier Capacity, Monitoring & Public-Docs Kerckhoffs Hygiene `[repo]` / `[live: owner attests]`

1. **Mirrored limit sync & CEL check `[repo]`:** Any cap change must be synchronized across `firestore.rules`, `src/domain/security/firestoreRuleEvaluator.ts`, `functions/src/handlers.ts`, `functions/src/index.ts`, `src/sync/localRepository.ts`, `src/sync/firebaseRepository.ts`, `docs/LIMITS_AND_SCALING.md`, `docs/SPEC.md`, and `AGENTS.md`, then verified with `npm run security:rules` (1,000-expression CEL budget) and `designAndI18nGuardrails.test.ts` (`MAX_*` static parity).
2. **Free-tier capacity & monitoring `[repo]` + `[live: owner attests]`:** Re-verify headroom against [`docs/LIMITS_AND_SCALING.md` §1b](../../../docs/LIMITS_AND_SCALING.md#1b-free-tier-capacity--realistic-user-scaling-eg-100-active-users-in-week-1) **and current vendor pricing pages** (free tiers can change without a commit), especially `reCAPTCHA Enterprise` (reusable App Check TTL tunable up to `7 days`), Firestore daily reads/writes, Tier-2 `europe-west6` Cloud Run quotas, and Cloud Monitoring email alerts (`docs/CLOUD_SETUP.md` §8).
3. **Public-docs Kerckhoffs hygiene `[repo]`:** *"Publish mechanisms, withhold console-only live magnitudes & personal identifiers."* Confirm docs, test fixtures, and `git log --all` carry zero live quota numbers, live budget currency amounts, payment card limits/issuers, Admin UIDs, or unredacted project numbers; keep `docs/CLOUD_SETUP.md` canonical; confirm `LICENSE` + Dependabot before public flips.

---

## Verification Gate

Run the single canonical merge gate in **`AGENTS.md §7.5`** **plus** `npm run security:all` (run `.agents/skills/firebase-emulator-testing/SKILL.md` Section 2 pre-flight first if a preview may be active; do not run `emulator:up`/`test:emulator` redundantly alongside `security:all`).

- Zero `P0`/`P1` findings may remain open; any deferred `P2` or accepted trade-off must be explicitly tracked in `SECURITY.md` or `docs/IMPLEMENTATION_STATUS.md`.
- For standalone non-trivial (T1/T2) reviews, delegate orchestration to `.agents/skills/dual-model-cold-audit/SKILL.md` (or, without skills, run a fresh read-only reviewer against `git diff` + Lenses 1–7, reconcile against primary evidence, and stop before editing).
