# RozdelMúdro v3 — Verified Cloud & Security Runbook (`europe-west6` Zürich)

> [!IMPORTANT]
> Placeholders (`<PROJECT_ID>`, `<PROJECT_NUMBER>`, `firebase-deployer@<project>.iam.gserviceaccount.com`, `<REPO_ID>`, `<OWNER_ID>`) keep this runbook fork-portable and `npm run check:pii` green. Firebase web config fields (`projectId`, `messagingSenderId` = project number, browser `apiKey`) are public by Firebase design; keep **console-only operational tunables** (exact live quota numbers, budget trip amounts, payment card limits, and Platform Admin UIDs) in a private password-manager note outside Git.

---

## 1. Project, Region & Billing Firewall

- **Firebase / GCP Project ID:** `<PROJECT_ID>` (configured in `.firebaserc` as `rozdelmudro-v3`, overridden in CI via `vars.VITE_FIREBASE_PROJECT_ID`)
- **Plan & Billing Profile:** **Blaze** (`Individual` profile), backed by a hard-limited payment instrument + **two-tier GCP Billing Budgets** (a low **email-only** early-warning budget + a separate **hard-block kill-switch** budget wired to Pub/Sub; keep exact live amounts in your private ops note).
- **Automatic Billing Circuit Breaker (`billing-budget-alerts` → `onBillingBudgetAlert` → `_secrets/killSwitch`):**
  - GCP Cloud Billing Budgets only send emails by default—they do **not** cap Firestore or Cloud Run charges on their own.
  - Because GCP budget notifications are computed on delayed billing export data (hours of lag), and `_secrets/killSwitch` cannot stop unauthenticated Identity Toolkit sign-ups, raw Cloud Run invocation ingress before handler execution, or minimal read billing from denied Firestore rules, treat `_secrets/killSwitch` as an **automatic circuit breaker** (paired with `cpu: 'gcf_gen1'`, a hard-limited payment instrument, per-service GCP quotas, and optional manual GCP Billing detachment in extreme incidents) rather than a real-time hard spend cap.
  - To activate the circuit breaker:
    1. In **Google Cloud Console → Pub/Sub → Topics**, create topic **`billing-budget-alerts`** (same GCP project) and verify only Google's managed Billing Budget alert system service account (`billing-budget-alert` system SA) holds `Pub/Sub Publisher` on it.
    2. In **Google Cloud Console → Billing → Budgets & alerts**, create:
       - **Early-warning budget (email-only):** `50%` / `90%` / `100%` email notifications (Pub/Sub unchecked).
       - **Circuit-breaker budget:** check **Connect a Pub/Sub topic to this budget** and select `billing-budget-alerts`.
    3. Deploy Cloud Functions (`onBillingBudgetAlert` subscribes to `billing-budget-alerts` in `europe-west6`). When `costAmount >= budgetAmount` (`>= 100%`), `onBillingBudgetAlert` automatically writes `_secrets/killSwitch`, which immediately blocks all client Firestore reads/writes (`firestore.rules`) and all Cloud Functions callables (`resource-exhausted`).
    4. **Recovery:** After investigating the cause in Billing Reports, **first raise or reset the kill-switch budget threshold** (otherwise the next budget Pub/Sub notification for the current billing month will immediately re-trip the kill switch), **then** delete `_secrets/killSwitch` in **Firebase Console → Firestore Database → Data**; traffic resumes within `5s`.
- **Telemetry / AI:** Gemini in Firebase = `Off`; Google Analytics = `Off`.
- **Cloud Firestore `(default)`:** Standard edition, **`europe-west6` (Zürich)**, Production mode, Scheduled Backups = `Off`, PITR = `Off`.
- **Enforced App, Scale & Free-Tier Limits:** See [`docs/LIMITS_AND_SCALING.md`](./LIMITS_AND_SCALING.md) for the complete table of hard caps, free-tier user capacity estimates, and safe scaling steps.

---

## 2. Browser API Key Restrictions (`APIs & Services → Credentials`)

- **Application Restrictions (`Websites` — exact 2 entries, zero `localhost`):**
  1. `https://astaruch.github.io/*`
  2. `https://<PROJECT_ID>.firebaseapp.com/*` *(required for Firebase Auth `/__/auth/action` password-reset handler)*
- **API Restrictions (`Restrict key` — exact 6 client APIs ONLY; `reCAPTCHA Enterprise API` is intentionally excluded because App Check verifies assessments server-to-server):**
  1. `Cloud Firestore API` (`firestore.googleapis.com`)
  2. `FCM Registration API` (`fcmregistrations.googleapis.com` — *not* server-side `Firebase Cloud Messaging API`)
  3. `Firebase App Check API` (`firebaseappcheck.googleapis.com`)
  4. `Firebase Installations API` (`firebaseinstallations.googleapis.com`)
  5. `Identity Toolkit API` (`identitytoolkit.googleapis.com`)
  6. `Token Service API` (`securetoken.googleapis.com`)

---

## 3. Recommended GCP Per-Service Quotas (`IAM & Admin → Quotas & System Limits`)

> Keep exact live production quota numbers private in your GCP Console so attackers cannot use published thresholds as an availability-DoS blueprint.

| Service API | Quota Metric | Default | Recommended Limit | Why |
| :--- | :--- | :---: | :---: | :--- |
| **`Identity Toolkit API`** | `Queries per minute` | `180,000` | **Tight project QPM ceiling** | Blocks Auth flood |
| **`Identity Toolkit API`** | `Queries per minute per user` | `30,000` | **Tight per-IP burst cap** | Per-IP burst limit |
| **`Identity Toolkit API`** | `Send Verification Code per day` | `4,000,000` | **Low daily email ceiling** | Caps email/reset dispatch |
| **`Token Service API`** | `Token exchange per minute` | `18,000` | **Tight project QPM ceiling** | Caps JWT refresh floods |
| **`Token Service API`** | `Token exchange requests per minute` | `6,000` | **Tight project QPM ceiling** | Caps JWT refresh floods |
| **`Cloud Firestore API`** | `Databases Per Project` | `100` | **`1`** | Prevents creating a 2nd non-free-tier DB |
| **`Firebase Installations API`** | `Create / Delete / Generate auth token / min` | `10,000–1,000,000` | **Tight project & per-user caps** | Upstream gate for FCM & App Check |
| **`reCAPTCHA Enterprise API`** | `CreateAssessment Requests per day` | Unlimited | **Cap well below `10,000/mo` free tier** | Prevents ever crossing the `#10,001` paid-tier cliff |
| **`reCAPTCHA Enterprise API`** | `Requests per minute` | `60,000` | **Tight per-minute burst cap** | Blocks rapid assessment burst spikes |

*(Note: `FCM Registration API` and `Firebase App Check API` expose no user-adjustable quota rows in GCP; `FCM Registration` is upstream-gated by `Firebase Installations API` per-user quotas. Also keep standard Firebase Authentication — **do not** upgrade to paid Identity Platform, where anonymous users count as billable MAUs.)*

---

## 4. Firebase Authentication (`Authentication → Sign-in method & Settings`)

- **Anonymous:** `Enabled` (`Auto clean-up: OFF` so 30+ day trips never orphan `allowedUids` / `claimedByUids`; `SMS MFA: OFF`).
- **Email/Password:** `Enabled` (`Email link passwordless: OFF`).
- **Google Sign-In:** **Not implemented** (Email/Password + Anonymous only; keeps owner support email private, avoids iOS PWA OAuth popups, and keeps production CSP permanently free of `apis.google.com` / `accounts.google.com`).
- **User actions:** `Enable create (sign-up) = ON`, `Enable delete = ON`, `Email enumeration protection = ON`; `Activity logging = OFF`; `Sign-up quota = 100 / IP / hour` (default permanent cap).
- **Password policy:** **`Require enforcement`**, **Minimum password length = `14` characters** (`Max = 4096`).
- **Authorized domains:** `astaruch.github.io` (`Custom`), `<PROJECT_ID>.firebaseapp.com` (`Default`), `<PROJECT_ID>.web.app` (`Default`); **`localhost` deleted** (local dev uses Local IndexedDB mode or Firebase Emulator Suite).

---

## 5. Web Push & App Check (`Fraud Defense / reCAPTCHA Enterprise`)

- **Web Push VAPID key:** Public key stored in `VITE_FIREBASE_VAPID_KEY`.
- **Firebase App Check:** Registered Web App with **`Fraud Defense (reCAPTCHA Enterprise)`** score-based key locked to `astaruch.github.io`:
  - **Site key:** `VITE_RECAPTCHA_SITE_KEY`
  - **Token time to live (TTL):** Score-based `reCAPTCHA Enterprise` runs **100% invisibly** in the background (zero CAPTCHA puzzles for users). Start with a multi-hour TTL (e.g., `4h`); if active usage grows toward the `10,000/month` free tier, raising reusable TTL (e.g., `24h`, up to `7 days`) stretches free-tier capacity 3–6× with zero code changes and without weakening the 3 single-use `consumeAppCheckToken` callables.
  - **Enforcement:** `enforceAppCheck: true` on all Cloud Functions v2, with `consumeAppCheckToken: true` (single-use replay-protected tokens) selectively enforced on high-risk unjoined/auth/PIN mutations (`joinTrip`, `verifyOrSetPin`, `tripCreationGate`) while routine authenticated callables (`previewInvite`, `tripCreationGateRead`, `manageTripMembers`, `mergeMembers`, `rotateInviteSecret`, `createTripInvite`) use reusable tokens to preserve free-tier assessment budget. Enable **Cloud Firestore** App Check enforcement in `Firebase Console → App Check → APIs` once the production web bundle shows ~100% verified requests — **leave `Authentication (PREVIEW)` Unenforced** (enforcing Auth App Check can require Identity Platform upgrade and risk breaking Firebase's hosted `<PROJECT_ID>.firebaseapp.com/__/auth/action` links or strict-privacy mobile WebViews).
  - **UI Layout (`344px` Fold Cover):** `.grecaptcha-badge { visibility: hidden !important; }` prevents the `256×60px` floating badge from overlapping the mobile `+` FAB, paired with Google's required inline Privacy Policy + Terms of Service attribution in the `Profil / Účet` About & Credits footer.

---

## 5b. Bootstrapping Platform Admin for Invite-Only Trip Approval (`_secrets/platformAdmin`)

Direct client creation on `trips/{tripId}` is completely locked down (`allow create: if false` in `firestore.rules`). Only **Platform Admin** UIDs create trips immediately; all other users must belong to `>= 1` existing trip, have a linked + verified email (`emailVerified == true`), and submit a pending request (`tripRequests/{requestId}`, max `2` open pending requests per user) via `tripCreationGate` for manual Platform Admin review.

To register yourself as Platform Admin with zero secrets stored in Git:
1. Open the deployed app (`https://astaruch.github.io/rozdelmudro/`), click the top-right **`Profil`** (`Profile`) button, create/sign in & verify your Email + 14-char Password, expand **`Technické údaje účtu`** at the bottom of the Identity card, and click **`Kopírovať ID`** (`ID účtu / UID`).
2. In **Firebase Console → Firestore Database → Data**, create root collection **`_secrets`**, document ID **`platformAdmin`**, with field:
   - `adminUids` (`array` of `string`): `["<YOUR_FIREBASE_UID>"]`
   *(Client reads and writes on `/_secrets/{docId}` are strictly denied by `firestore.rules`; only Cloud Functions Admin SDK can read it. Alternatively or additionally, `PLATFORM_ADMIN_UIDS` can be set as a comma-separated environment variable on the `tripCreationGate` Cloud Run service.)*
3. Reload the app — a dedicated top-bar Shield **`Admin`** button now appears next to **`Profil`** on Home (and on wide Desktop `>= 1024px` inside Trips), opening the 3-tab **Platform Admin Console**:
   - **`Approvals`:** Lists pending trip requests (requester's name, live Auth email, context trip, `[Obnoviť]`, `[Schváliť výlet]`, and 2-step confirmed `[Zamietnuť]`). The top-bar **`Admin`** button displays a semantic `!` pending badge and the **`[Bell]` Notification Inbox** increments its numeric badge with a pinned **`Čaká na schválenie (N)`** shortcut whenever requests are waiting; tapping a new-request push notification deep-links straight to `#/account` → `Admin` `Approvals`.
   - **`Flags`:** Manages global feature flags stored in `appConfig/featureFlags` (`guestMode` default `ON` for the 3-level guest workflow; toggleable `OFF` for Account-only mode; `christmasSnow` default `OFF` for optional seasonal snowfall; `allowUrlOverrides` default `ON`) via `tripCreationGate` (`action: 'setFeatureFlags'`, strictly CAS-versioned with audit entries in `_secrets/featureFlagsAudit` and zero actor UIDs/emails in the public doc). **Operator note:** Never manually delete `appConfig/featureFlags` in Firebase Console — always edit values through the Admin Console. Returning clients refresh cached flags after the `60`-minute SWR TTL (new visits and explicit Admin reloads fetch fresh immediately).
   - **`Links`:** Registry-driven **3-way `Global | ON | OFF`** link generator for every URL-overridable flag (`flag_guest`, `flag_snow`, and future flags), emitting only explicitly overridden `flag_*` params for Site (`#/` or `#/?flag_...`) or Trip Invite (`#/t/<tripId>[/e/<expenseId>]?k=<secret>[&flag_...]`, preserving `/financesplit/` base paths) URLs so you can share guest-enabled invites or preview combinations in a Private/Incognito window without flipping the global defaults.
   *(Note: Firebase Anonymous Auth MUST remain enabled in `Authentication → Sign-in method` even when `guestMode` is `OFF`, because invite previews, cold boot, and existing guest trip memberships depend on it.)*

---

## 6. GitHub Actions Secrets & Variables (`astaruch/rozdelmudro`)

- **`production` Environment Secrets (strictly `main`-only deployment branch policy; auto-deploy on merge to `main`, optional required reviewers — free on public repos):**
  - `PAGES_DEPLOY_SSH_KEY` *(write Deploy Key scoped strictly to `astaruch/astaruch.github.io`; accessed only by the `deploy` job in `deploy-pages.yml`)*
  - `GCP_WIF_PROVIDER` *(keyless Firebase deploy: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-pool/providers/github-provider`; accessed only by `deploy-firebase`)*
  - `GCP_DEPLOYER_SA` *(keyless Firebase deploy: `firebase-deployer@<project>.iam.gserviceaccount.com`; accessed only by `deploy-firebase`)*
- **Repository Secrets (`secrets.*` — isolated build-only public Firebase web config):**
  - `VITE_FIREBASE_API_KEY` *(injected strictly at the `Build static bundle` step of `deploy-pages.yml`, never exposed to deploy/PR jobs)*
- **Repository Variables (`vars.*`):**
  - `VITE_FIREBASE_PROJECT_ID` (`<PROJECT_ID>`)
  - `VITE_FIREBASE_REGION` (`europe-west6`)
  - `VITE_FIREBASE_AUTH_DOMAIN` (`<PROJECT_ID>.firebaseapp.com`)
  - `VITE_FIREBASE_APP_ID`
  - `VITE_FIREBASE_MESSAGING_SENDER_ID`
  - `VITE_FIREBASE_VAPID_KEY`
  - `VITE_RECAPTCHA_SITE_KEY`
- **Build, Local Emulator & E2E Environment Flags (Non-Secret):**
  - `VITE_BASE_PATH` (`/rozdelmudro/` or `/financesplit/` subpath prefix)
  - `VITE_DEFAULT_LOCALE` (`sk` for `/rozdelmudro/`, `en` for `/financesplit/`)
  - `VITE_OUT_DIR` (`dist` or `dist-financesplit` static output folder)
  - `VITE_USE_FIREBASE_EMULATOR` (`true` only when connecting locally to Auth `:9099`, Firestore `:8080`, and Functions `:5001` emulators via `npm run emulator:up` / `npm run dev:emulator`; never set in production)
  - `VITE_ENABLE_E2E_BRIDGE` (`true` only in local/CI Playwright E2E runs to expose `__RM_LOCAL_SYNC_BRIDGE__` in local mode)
  - `VITE_ALLOW_DOCKER_HOST` (`true` only during local `npm run security:dast` runs so `vite preview` accepts `host.docker.internal` from bridge-isolated ZAP/Nuclei containers without `--network host`)
  - `PLATFORM_ADMIN_UIDS` *(optional Cloud Functions env var fallback — note that manual Cloud Run console env edits are overwritten on the next `firebase deploy`, so always use Firestore `_secrets/platformAdmin` as the durable source of truth)*
  - `ALLOWED_ORIGINS` *(optional comma-separated HTTPS origins allowlist for Cloud Functions v2 callable CORS; defaults to `https://astaruch.github.io` so forks can deploy to their own origin without code changes; persist via `functions/.env` or code if migrating domains, since manual Cloud Run env edits are overwritten on redeploy)*
  - `FUNCTIONS_EMULATOR` *(set automatically to `'true'` by the Firebase Functions Emulator runtime to allow localhost callable CORS and skip live reCAPTCHA App Check inside offline `demo-rozdelmudro` emulator runs)*
- **Public-Repo `production` Environment Isolation:** Both `deploy-pages.yml` (`deploy` job) and `deploy-firebase.yml` (`deploy-firebase` job) declare `environment: production` while keeping `build` and `verify-backend` secret-free (no `environment`). Feature/PR branches run `ci.yml` with zero secrets; only `main` receives deployment credentials (with `main`-only auto-deploy, or optional required reviewer click if enabled in **Settings → Environments → `production`**).

> [!WARNING]
> **Never enable GitHub Pages on `astaruch/rozdelmudro` and never create a `gh-pages` branch in it.** GitHub serves project sites at `https://astaruch.github.io/<repo>/`, so enabling Pages on `astaruch/rozdelmudro` would collide with and override the live app published into `astaruch/astaruch.github.io/rozdelmudro/`.

---

## 7. Keyless Workload Identity Federation, Minimal Runtime SA & Artifact Registry Cleanup (Phase 5)

1. **Workload Identity Pool & Provider (`IAM & Admin → Workload Identity Federation`):**
   - **Issuer URL:** `https://token.actions.githubusercontent.com` *(exact string with no trailing slash or invisible trailing whitespace — stray spaces cause Google STS `invalid_grant: Configured OIDC issuer is an invalid URL.`)*
   - **Attribute Mapping:**
     - `google.subject = assertion.sub`
     - `attribute.repository = assertion.repository`
     - `attribute.repository_id = assertion.repository_id`
     - `attribute.repository_owner = assertion.repository_owner`
     - `attribute.repository_owner_id = assertion.repository_owner_id`
     - `attribute.ref = assertion.ref`
     - `attribute.ref_type = assertion.ref_type`
     - `attribute.actor = assertion.actor`
     - `attribute.actor_id = assertion.actor_id`
     - `attribute.workflow_ref = assertion.workflow_ref`
   - **Locked CEL Attribute Condition (pins workflow + immutable numeric GitHub IDs + `production` Environment):**
     ```cel
     assertion.repository == 'astaruch/rozdelmudro' && assertion.repository_id == '<REPO_ID>' && assertion.repository_owner == 'astaruch' && assertion.repository_owner_id == '<OWNER_ID>' && assertion.actor == 'astaruch' && assertion.actor_id == '<OWNER_ID>' && assertion.ref == 'refs/heads/main' && assertion.ref_type == 'branch' && assertion.workflow_ref == 'astaruch/rozdelmudro/.github/workflows/deploy-firebase.yml@refs/heads/main' && assertion.environment == 'production'
     ```
     *(When migrating from the archived private `astaruch/rozdelmudro-v3` repo to public `astaruch/rozdelmudro`, note that the new repo has a **distinct numeric `<REPO_ID>`** while the Firebase/GCP Project ID stays `rozdelmudro-v3`. **Pre-Push Cutover Sequence — follow in exact order:**)*
     1. Create an **empty** public `astaruch/rozdelmudro` repository, capture its numeric `<REPO_ID>`, enable **Private Vulnerability Reporting** + **Secret Scanning / Push Protection** on the repo, and verify GitHub account settings **Keep my email addresses private** and **Block command line pushes that expose my email** are enabled before pushing.
     2. Create GitHub Environment **`production`**, set **Deployment branches** to **`Selected branches and tags` → `main` only**, and add its 3 secrets (`PAGES_DEPLOY_SSH_KEY` using a fresh Deploy Key on `astaruch/astaruch.github.io`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`). *(Creating `production` before the first push prevents GitHub from auto-creating an unprotected Environment.)*
     3. Add the 7 Repository Variables (`vars.VITE_*`) and 1 Repository Secret (`secrets.VITE_FIREBASE_API_KEY`).
     4. Update the GCP WIF CEL condition (`astaruch/rozdelmudro`, new `<REPO_ID>`, `workflow_ref`, `assertion.environment == 'production'`) and add `principalSet://.../attribute.repository_id/<REPO_ID>` on `firebase-deployer`.
     5. Export a clean single-commit tree via `git archive` into a brand-new directory with `git init -b main` (**never** attach `astaruch/rozdelmudro` as a remote on the legacy `rozdelmudro-v3` clone or push legacy tags/branches). **Before committing**, set repo-local noreply identity (`git config user.name "astaruch"` and `git config user.email "astaruch@users.noreply.github.com"` — a fresh `git init` does not inherit the legacy clone's local config!). **After committing and before pushing `main`**, verify `git rev-list --all --count` equals `1`, `git tag` is empty, `git log --format='%ae %ce'` shows only `@users.noreply.github.com`, and `node scripts/check-no-pii.mjs` exits `0` (requires no `npm install`).
     6. Verify `CI`, `deploy-pages`, `deploy-firebase` (confirming `firebase deploy` actually ran in logs — if `paths:` did not trigger on the root commit, run **Actions → Run workflow** on `main` and do **not** proceed to Step 7 until it succeeds), and `tag-release` (`v1.0.0` tag — create manually if `paths:` does not trigger on the root commit).
     7. Remove the legacy repo's Deploy Key, old `<LEGACY_REPO_ID>` WIF binding, and legacy repo secrets, then archive private `astaruch/rozdelmudro-v3`.
     8. Enable `main` Branch Rulesets (require PR, require CI status checks, require up-to-date branches, block force-push/deletion).
   - **WIF → Deployer Service Account Binding (`roles/iam.workloadIdentityUser`):** On **`firebase-deployer@<project>.iam.gserviceaccount.com` → Principals with access**, bind:
     `principalSet://iam.googleapis.com/projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-pool/attribute.repository_id/<REPO_ID>` → **`Workload Identity User`** (`roles/iam.workloadIdentityUser`).
     *(Use `attribute.repository_id/<REPO_ID>` rather than `subject/...` — adding `environment: production` appends `:environment:production` and newer GitHub repos emit `repo:<owner>@<owner_id>/<repo>@<repo_id>:...` in `sub`, which would break a brittle `subject/` binding while `attribute.repository_id/<REPO_ID>` remains stable and the CEL enforces `ref`, `workflow_ref`, `actor`, and `environment`.)*
2. **Dedicated Minimal Cloud Functions Runtime Service Account (`functions-runtime@<project>.iam.gserviceaccount.com`):**
   - Bound explicitly in `functions/src/index.ts` via `serviceAccount: 'functions-runtime@'` across all 9 `onCall` callables, `onExpenseWritten`, and `onBillingBudgetAlert` (with `memory: '256MiB'`, `cpu: 'gcf_gen1'`, `concurrency: 1`) — never default Compute Engine Editor!
   - `functions/package.json` includes `"gcp-build": ""` so Google Cloud Buildpacks do not attempt to re-run `tsc -p tsconfig.json` against the CI-compiled `lib/`-only staged bundle.
   - Grant **only** these 6 minimal roles: `roles/datastore.user` (Firestore transactional access), `roles/firebasecloudmessaging.admin` (*Firebase Cloud Messaging API Admin* for Web Push dispatch), `roles/firebaseauth.admin` (`verifyIdToken`, `revokeRefreshTokens`, live `getUser(uid)` lookup), `roles/firebaseappcheck.tokenVerifier` (required for `consumeAppCheckToken` replay protection), `roles/eventarc.eventReceiver` (Eventarc delivery), and `roles/run.invoker` (Cloud Run invocation for Eventarc triggers).
3. **Deployer Service Account (`firebase-deployer@<project>.iam.gserviceaccount.com`) & Build SA:**
   - Grant `roles/firebaserules.admin`, `roles/datastore.indexAdmin`, `roles/cloudfunctions.developer`, `roles/run.admin` (for v2 Cloud Run service config & public `onCall` invoker policy), `roles/artifactregistry.reader`, `roles/eventarc.admin`, `roles/pubsub.viewer`, `roles/serviceusage.serviceUsageConsumer`, and a **minimal custom metadata role** containing **only** `firebase.projects.get`, `datastore.databases.get`, `datastore.databases.getMetadata`, `datastore.databases.list`, and `pubsub.topics.create` *(keep `pubsub.topics.create` — it carries no publish/delete capability and avoids `403` if `onBillingBudgetAlert` is ever recreated or another `onMessagePublished` trigger is added)* (avoids `roles/firebase.viewer` which includes `datastore.entities.get/list` and `resourcemanager.projects.getIamPolicy`, and avoids `roles/pubsub.editor` which could delete `billing-budget-alerts` or publish fake `>= 100%` alerts). **Invariant:** never grant `resourcemanager.projects.getIamPolicy` to `firebase-deployer` — on a first Gen2 deploy, `firebase-tools` prints a harmless warning (*"Could not verify the necessary IAM configuration…"*) suggesting `roles/run.invoker` + `roles/eventarc.eventReceiver` on the default compute SA; **ignore that hint** (our triggers execute as `functions-runtime@`, and granting `getIamPolicy` would make `ensureBindings` attempt `setIamPolicy` and fail with `403`).
   - Grant `roles/iam.serviceAccountUser` **strictly per-SA** on ONLY `functions-runtime@` and the Cloud Build SA (strip `Editor` from the default Compute Engine SA, keeping only build roles: `roles/cloudbuild.builds.builder` / *Cloud Build Service Account*, `roles/artifactregistry.writer`, `roles/logging.logWriter`, `roles/storage.objectViewer`). Strip unused legacy `Editor` from `<PROJECT_ID>@appspot.gserviceaccount.com` as well (leaving 0 project roles on it; leave Google-managed service agents untouched) and do **not** grant `actAs` on `@appspot` (`deploy-firebase.yml` sets `FIREBASE_SKIP_INFORMATIONAL_IAM=true` to bypass the CLI's informational `@appspot` pre-check while GCP enforces real IAM server-side).
   - Pre-create the `billing-budget-alerts` Pub/Sub topic and pre-provision the Pub/Sub & Eventarc service agents once as Owner (`service-<PROJECT_NUMBER>@gcp-sa-pubsub` → project-level unconditional `roles/iam.serviceAccountTokenCreator`; `service-<PROJECT_NUMBER>@gcp-sa-eventarc` → `roles/eventarc.serviceAgent`).
   - **Required Enabled GCP APIs (verify before first CI deploy since `firebase-deployer` cannot enable APIs):** `cloudfunctions`, `cloudbuild`, `artifactregistry`, `run`, `eventarc`, **`eventarcpublishing`** *(required for Eventarc-backed Firestore Gen2 triggers like `onExpenseWritten`)*, **`cloudbilling`** *(checked by `firebase-tools` to verify the Blaze plan before uploading Gen2 functions)*, `pubsub`, `storage`, `firestore`, `firebaserules`, `firebase`, `serviceusage`, `fcm`, `fcmregistrations`, `firebaseappcheck`, `firebaseinstallations`, `recaptchaenterprise`, `identitytoolkit`, `securetoken`, `iamcredentials`, `sts`, `cloudresourcemanager`, `iam`, `logging`, and `monitoring`.
4. **`europe-west6` Artifact Registry Cleanup Policy (`gcf-artifacts`):**
   - Pre-create the Docker repository `gcf-artifacts` (`Standard` mode) in `europe-west6` before the first CI deploy (so `firebase deploy --non-interactive` passes its cleanup-policy check with exit `0`), with **`Immutable image tags: Disabled`** (Cloud Functions re-pushes `latest`/cache tags on redeploys) and **`Vulnerability scanning: Disabled`** (Container Scanning is a paid per-image API; CI already runs free `npm audit` + Trivy).
   - Under **Cleanup policies**, select **Delete artifacts** *(not Dry run)* and configure **both** a **DELETE** rule (`tagState: ANY`, `olderThan: 1d`) **and** a **KEEP** rule (keep the **2 most recent versions** per package) — a KEEP rule alone deletes nothing unless paired with a DELETE rule — keeping storage safely inside the `0.5 GB` free tier.

---

## 8. Free-Tier Early-Warning Alerts (`Monitoring → Alerting`)

Cloud Monitoring Alerting Policies are free under Google Cloud's published pricing schedule ([Cloud Monitoring Pricing](https://cloud.google.com/stackdriver/pricing) — verified December 2026: billing postponed to no sooner than September 1, 2027) and provide zero-code advance email warnings before hitting free-tier ceilings:

1. **Email Notification Channel (`Monitoring → Alerting → Notification channels`):** Add an **Email** channel (e.g., `RozdelMudro Alerts`).
2. **Alert #1 — `reCAPTCHA Enterprise` Free-Tier Warning (#1 bottleneck):**
   - **Resource / Metric:** `Consumed API` → `serviceruntime.googleapis.com/api/request_count`
   - **Filter:** `service = recaptchaenterprise.googleapis.com`
   - **Transform:** Rolling window `23 hour(s)`, rolling window function `sum`, across time series `sum`
   - **Trigger:** `Above threshold` at ~50% of the `10,000/month` free-tier daily pace (store exact threshold in your private ops note), **Autoclose:** `1 day`, **Documentation:** include clickable Firebase App Check TTL, GCP Quotas, and Billing console links.
3. **Alert #2 — Cloud Firestore Reads Warning (#2 bottleneck):**
   - **Resource / Metric:** `Firestore Instance` → `firestore.googleapis.com/document/read_count`
   - **Transform:** Rolling window `23 hour(s)`, rolling window function `sum`, across time series `sum`
   - **Trigger:** `Above threshold` at ~50% of the `50,000/day` always-free tier (store exact threshold in your private ops note), **Autoclose:** `1 day`, **Documentation:** include clickable Firestore Usage, App Check enforcement, Cloud Logs, and Firestore Data (`_secrets/killSwitch`) console links.
4. **Alert #3 — Cloud Run / Functions `5xx` Errors:** Once Gen2 functions are live, add a `Cloud Run Revision` → `run.googleapis.com/request_count` alert filtered by `response_code_class = 5xx` (`15 min` rolling `sum`, **Group by:** `service_name`, `Any time series violates` → `Above threshold` `0` or `1`, **Autoclose:** `30 min` so sparse `5xx` series do not silence subsequent errors for 24h) to catch unhandled exceptions, `256MiB` OOMs, or `10s` timeouts immediately (`4xx` App Check/rate-limit/kill-switch responses never trigger this alert).
