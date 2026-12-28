# Security Policy — RozdelMúdro v3

## Architecture & Threat Model Summary

**RozdelMúdro v3** is a privacy-first, **non-custodial** group expense splitter PWA backed by Firebase (`europe-west6` / Zürich):

- **Non-custodial payments:** The app never processes, holds, or transmits funds. It generates offline standard payment QR codes (`PAY by square`, `SPAYD`, EUR-only `EPC`), `revolut.me` links, and `+41` TWINT copy helpers from strictly owner-configured `paymentProfiles/{memberId}`.
- **Zero-PII in Firestore & ID-only local notification inbox:** User email addresses live strictly inside Firebase Authentication's encrypted vault and are never written to Firestore (`firestore.rules` blocks `'email' in request.resource.data`; signed-in profile headers display `auth.currentUser.email` transiently in React memory only and scrub it on sign-out/wipe). Global runtime feature flags (`appConfig/featureFlags`) contain strictly boolean flag values, monotonic integer `revision`, and `updatedAtIso` (zero actor UIDs/emails; admin change history stays inside server-only `_secrets/featureFlagsAudit` capped at 30 entries; mutated solely via live-verified Platform Admin `tripCreationGate` `action: 'setFeatureFlags'` with CAS `expectedRevision` and `bypassCache: true`). Likewise, the client notification inbox (`rozdelmudro_inbox_v1`, capped at `50` entries) persists strictly opaque entity IDs, action enum hints, validated hash deep links, timestamps, revision numbers, and read booleans—never storing expense descriptions, currency amounts, member nicknames, or emails at rest in IndexedDB, opening ephemerally (`db.close()` after every transaction), checking `pushManager.getSubscription()` in the Service Worker before persisting Web Push pointers, and deleting closeable `rozdelmudro_*`/`firestore/*`/`firebase-messaging-database`/`fcm_*` IndexedDBs while cooperatively emptying and fail-closed verifying uncloseable Firebase SDK credential stores (`firebaseLocalStorageDb`, `firebase-installations-database`) and removing project-scoped `firestore_*` Web Storage keys during `wipeAllLocalData()` (which defaults to `mode: 'device-reset'` clearing all app keys, while routine signed-in `mode: 'logout'` runs the identical account/cache/push/IndexedDB teardown and preserves strictly validated non-PII `DEVICE_UI_PREFERENCE_KEYS` in `localStorage` only).
- **Billing-DoS defense:** Cloud Functions v2 enforce `maxInstances: 2`, `cpu: 'gcf_gen1'`, `concurrency: 1`, `memory: '256MiB'`, `timeoutSeconds: 10`, selective single-use App Check replay tokens on high-risk mutations, bounded `allow list` query ceilings across every Firestore collection, instance-local read-callable rate limiting, server-side `_secrets` isolation, and an automatic GCP Billing Budget kill switch (`onBillingBudgetAlert` writing `_secrets/killSwitch`). See [`docs/LIMITS_AND_SCALING.md`](./docs/LIMITS_AND_SCALING.md) for all enforced caps.

---

## Supported Versions

Security fixes are maintained on the latest `main` branch and the current production deployment.

| Branch / Release | Supported |
| :--- | :---: |
| `main` (`v1.x` release line / RozdelMúdro v3) | Yes |
| Older snapshots / forks | No |

---

## Reporting a Vulnerability

**Please do not open public GitHub Issues for undisclosed security vulnerabilities.**

1. Use **GitHub Private Vulnerability Reporting** (*Security -> Advisories -> Report a vulnerability*) on this repository.
2. Include:
   - Affected component (`firestore.rules`, `functions/`, client SPA/SW, CI workflow, or payment encoder).
   - Clear reproduction steps (ideally against the offline local Firebase Emulator `demo-rozdelmudro` — **never test exploits, load/DoS scripts, or active scanners against the live production Firebase project**).
   - Potential impact and any suggested remediation.
3. **Response expectation:** Maintainers aim to acknowledge valid reports within **72 hours** and coordinate remediation before public disclosure.

---

## Out-of-Scope / Known Platform Trade-Offs

- **Static GitHub Pages HTTP headers:** GitHub Pages does not support custom HTTP response headers (`X-Frame-Options`, `Permissions-Policy`, `COEP/COOP/CORP`, or HTTP-header `CSP frame-ancestors`). Clickjacking is mitigated in-app via synchronous pre-React `public/frame-buster.js` + `enforceTopLevelWindow()`, and CSP is delivered via `<meta http-equiv="Content-Security-Policy">`.
- **`style-src 'self' 'unsafe-inline'`:** Required by Google reCAPTCHA Enterprise injected styles on static hosting where per-request CSP nonces are unavailable. `script-src`, `object-src`, `base-uri`, `form-action`, `worker-src`, and `connect-src` remain strictly locked down.
- **Automated scanners against live infrastructure:** Do not run OWASP ZAP, Nuclei, fuzzers, or load tests against production endpoints. Use the local offline suite (`npm run security:all` / `npm run security:dast`) instead.
- **Account creation email-existence error (`EMAIL_ALREADY_IN_USE`) & explicit Shared-PC merge consent:** Splitting **Sign in** (`signInWithEmailAndPassword`, returning generic `INVALID_CREDENTIALS` on failure without creating phantom accounts) from **Create account** (`linkWithCredential` with `strictCreateOnly: true`, returning `EMAIL_ALREADY_IN_USE` with a 1-tap switch to Sign in) trades minor email-existence disclosure on account creation (protected by GCP Identity Toolkit per-minute sign-up quotas) to prevent accidental duplicate accounts. In the email/password Sign-In UI flow (`signInEmailAccount`), post-password **Shared-PC Merge Consent** requires explicit user confirmation within the 15-minute `prevIdToken` window (`13`-minute client threshold; never persisting the JWT to Web Storage, using only a Zero-Secret `sessionStorage` trip-ID marker across reloads/tabs to protect queued Outbox items and guide invite-link recovery) before transferring local anonymous guest trip claims (`transferAnonymousSessionClaims`), while **Discard** rotates any shared browser push subscription and purges guest outbox/inbox artifacts.
- **Feature flag scope (`guestMode` is a UI preference, not an access control):** `appConfig/featureFlags` (`guestMode = true` by default) governs whether the onboarding UI presents `Continue as guest`, not backend authorization — Firebase Anonymous Auth remains enabled because invite previews, cold boot, and existing guest trip memberships depend on it, and shareable `?flag_guest=on` links can be constructed by anyone while `allowUrlOverrides` is `ON`. Lazy anonymous identity on cold `/` is tracked separately (`EXT-06`).
- **Free-tier quota & circuit-breaker availability trade-off (accepted risk):** To guarantee near-zero personal cloud spend, production enforces tight GCP quotas (including `reCAPTCHA Enterprise` daily caps under the `10,000/month` free tier) and an automatic billing kill-switch (`_secrets/killSwitch`). Sustained volumetric floods can intentionally trip temporary availability throttling rather than incur unbounded bills.
- **Good-faith research safe harbor:** Good-faith security research conducted against the local offline Firebase Emulator (`demo-rozdelmudro`) or reported privately via GitHub Private Vulnerability Reporting without accessing other users' data or disrupting live production availability is welcomed.

---

## Running Local Security Checks

Contributors can reproduce the repository's full local security pipeline (Dockerized, offline-safe, zero cloud credentials required). Note that GitHub Actions PR CI runs Vitest (including `FirestoreRuleSimulator`), Gitleaks, Trivy, and Playwright, while the live Docker Firebase Emulator (`security:rules`) and Semgrep (`security:sast`) are enforced locally via `npm run security:all` before merging to `main` (optional future CI enhancement).

```bash
npm run security:secrets   # PII/history hygiene + Docker Gitleaks (.gitleaks.toml)
npm run security:sast      # Docker Semgrep (--config auto --error)
npm run security:deps      # npm audit (root + functions) + Docker Trivy fs scan
npm run security:rules     # Local Docker Firebase Emulator adversarial Rules + Functions v2 suite
npm run security:dast      # Sequential local OWASP ZAP (AJAX Spider) -> Nuclei against emulator preview
npm run security:all       # secrets + sast + deps + rules (add -- --with-dast to include DAST)
```
