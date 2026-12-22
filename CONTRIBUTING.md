# Contributing to RozdelMúdro v3

Thank you for contributing to **RozdelMúdro v3**! To keep the app fast, privacy-preserving, accessible (including for mild red-green color blindness), and safe to operate within strict cloud free-tier quotas, every contributor and AI coding agent follows the same guardrails.

---

## 1. Read First

- **[`AGENTS.md`](./AGENTS.md)** — Canonical engineering, privacy, security, financial-math, CSS/mild-daltonism, SK/CS/EN localization, and docs-sync rules.
- **[`SECURITY.md`](./SECURITY.md)** — Threat model, vulnerability disclosure policy, and local offline security scanner commands.
- **[`docs/SPEC.md`](./docs/SPEC.md)** & **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)** — Product specification, system topology, offline Outbox state machine, and security boundaries.
- **[`docs/CLOUD_SETUP.md`](./docs/CLOUD_SETUP.md)** & **[`docs/LIMITS_AND_SCALING.md`](./docs/LIMITS_AND_SCALING.md)** — `europe-west6` (Zürich) Firebase, App Check, API quota firewall, keyless WIF runbook, enforced limits, and free-tier user capacity guide.
- **[`.agents/skills/`](./.agents/skills/)** — Modular skills for end-to-end branch readiness (`pre-merge-gate`), UI/UX + Mild Daltonism + Gestalt (`ux-review`), Backend + Cloud Ops + Security + Scaling Limits (`backend-cloud-ops-security-audit`), local Docker Emulator testing (`firebase-emulator-testing`), and Dual-Model Cold Audits (`dual-model-cold-audit`).

---

## 2. Local Setup & Git Privacy

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure a privacy-safe Git author email for this repo (`npm run check:pii` scans `git log --all` locally and `HEAD` in CI, rejecting personal email addresses — omit non-`noreply` `Co-Authored-By:` trailers as well, such as personal or third-party AI emails):
   ```bash
   git config user.email "<your-github-handle>@users.noreply.github.com"
   ```
3. Start the local offline-capable dev server:
   ```bash
   npm run dev
   ```
4. Use **only synthetic allowlisted fixtures** in tests, mocks, and docs (`test@example.com`, `user@example.com`, `SK8911000000002612345678`, `+41791234567`, `<PROJECT_ID>`).
5. Follow [Google's Developer Code Review Guidelines](https://google.github.io/eng-practices/review/developer/) for commits and PRs: keep commits small and independently green (`small-cls`), write imperative *what* + *why* commit descriptions (`cl-descriptions`), and resolve review comments directly in code/tests/docs against primary evidence (`handling-comments`).

---

## 3. Keeping Code, Security Mirrors & Docs in Sync

Whenever your branch modifies:
- **`firestore.rules`** → also update `src/domain/security/firestoreRuleEvaluator.ts`, `src/__tests__/securityAndFunctions.test.ts`, and the security docs (`docs/SPEC.md` / `docs/ARCHITECTURE.md` / `docs/CLOUD_SETUP.md`).
- **`functions/src/**`, `functions/package.json`, `tools/firebase-cli/**`, `vite.config.ts`, `firebase.json`, `firestore.indexes.json`, `src/sw.ts`, `.github/workflows/**`, `src/domain/**`, `src/sync/**`, or adds/removes view files in `src/components/`** → update the matching documentation in `docs/` (`SPEC.md`, `ARCHITECTURE.md`, `CLOUD_SETUP.md`, `LIMITS_AND_SCALING.md`, `IMPLEMENTATION_STATUS.md`) or `README.md` in the **same PR/branch**.
  - For pure internal refactors with zero behavior or documentation impact, include `Docs-Impact: none (<short reason>)` in your commit body.
  - **Dependabot PRs:** Dependency-only bumps in `functions/package.json` or `tools/firebase-cli/package*.json` and paired SHA-pinned `uses:`-only bumps in `.github/workflows/*.yml` are automatically exempted from `check:docs` so security and version updates stay mergeable (edits to `scripts`, `engines`, `run:`, `env:`, `permissions:`, etc. still require docs). Dependabot PRs touching shipped root runtime or build-toolchain dependencies (`react`, `firebase`, `vite`, etc.) intentionally still require the maintainer to check out the PR branch and run `npm run version:bump` before merge. Lint/test dev-dependency bumps (e.g., `eslint`, `vitest`) can also trigger `check:version` when they move a shared transitive build package — run `npm run version:bump` or add `Version-Impact: none (<reason>)`.
- **Screenshot-captured UI views, `src/components/ui/**`, `src/styles/**`, or `scripts/generate-readme-assets.mjs`** → regenerate and visually inspect `docs/screenshots/*.webp` via `npm run screenshots` before running the final production build and E2E suite.
  - For purely non-visual edits (e.g., accessibility attributes or internal refactors), include `Screenshots-Impact: none (<short reason>)` in your commit body.
- **Shipped client inputs (`index.html`, `public/**`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, non-test `src/**` excluding `src/domain/security/{firestoreRuleEvaluator,index}.ts`, or `scripts.build` / runtime / build-toolchain deps in root `package.json`/`package-lock.json`)** → run `npm run version:bump` (updates ONLY root `package.json` + `package-lock.json`; leaves `functions/package.json` untouched) and commit the bump as a separate `chore(release): bump client version to X.Y.Z` commit **before** running the final `npm test` / `npm run build` / `test:e2e:all` gate (and before invoking `/pre-merge-gate`).
  - `npm run check:version` enforces **V0–V3** on PRs and `main` (requiring a bump on shipped changes and forbidding gratuitous bumps on docs/test/CI-only PRs so clean no-op Pages deploys and zero-false-banner invariants stay intact). Use standalone trailer lines `Version-Impact: none (<reason>)` only if a shipped file edit cannot affect the compiled bundle, or `Version-Impact: bump-only (<reason>)` for an intentional catch-up release commit. Note that a `Version-Impact:` trailer applies across the entire PR comparison range (same scope as `Docs-Impact:`) — keep **Merge commits** enabled on `main` (or preserve commit bodies if squashing) so trailers reach `push: main` CI. Once the repository is public (or on GitHub Pro), enabling *"Require branches to be up to date before merging"* with `Security, Typecheck, Lint & Unit Tests` also blocks concurrent duplicate version bumps pre-merge.

---

## 4. Pre-PR Verification Checklist

Run the full verification gate locally before opening or merging a branch:

```bash
npm run check:pii
npm run check:docs
npm run check:version
npm --prefix functions run build
npm run typecheck
npm run lint
npm test -- --run
VITE_BASE_PATH=/rozdelmudro/ npm run build
VITE_BASE_PATH=/rozdelmudro/ npm run test:e2e:all

# Reproducible Dockerized local security suite (zero cloud credentials required;
# note: `security:all` already includes `security:rules`, which boots & tears down the Firebase Emulator):
npm run security:secrets   # check:pii + Gitleaks (.gitleaks.toml)
npm run security:sast      # Semgrep (--config auto --error)
npm run security:deps      # npm audit + Trivy (HIGH/CRITICAL)
npm run security:rules     # Local Docker Firebase Emulator adversarial suite
npm run security:all       # secrets + sast + deps + rules (add `-- --with-dast` for ZAP + Nuclei)
```

All unit tests (including CSS/mild-daltonism contrast, zero-emoji, SK/CS/EN parity, and docs-inventory checks in `src/__tests__/designAndI18nGuardrails.test.ts`) and all 5 Playwright browser/viewport projects (`344×882` Fold Cover through `3840×2160` 4K Firefox + `axe-core` WCAG 2.2 AA) must pass with zero errors.
