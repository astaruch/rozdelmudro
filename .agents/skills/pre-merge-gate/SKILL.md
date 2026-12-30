---
name: pre-merge-gate
description: >-
  Top-level L2 pre-merge readiness umbrella for RozdelMúdro v3. Inspects the
  branch diff, routes changed paths to the applicable L0 review rubrics
  (ux-review, backend-cloud-ops-security-audit, client state/routing),
  runs the single deterministic verification gate once (check:docs, functions
  build + ESM smoke, typecheck, lint, Vitest guardrails, npm run security:all
  with live Docker Firebase Emulator, production build, and cross-engine
  Playwright E2E), defaults to dual-model-cold-audit (with a separate UX Opus
  handover whenever UI/UX paths are touched, plus non-blocking Done/Skipped
  user confirmation), audits commit hygiene, and stops with a unified Pass/Fail
  scorecard before any merge or push.
---

# Pre-Merge Readiness Gate (L2 Umbrella)

Run this top-level **L2 umbrella** before merging a feature/fix branch into `main` or triggering a production deploy.

- **Layer discipline (zero circular nesting):**
  - **L0 Pure Rubrics:** `ux-review`, `backend-cloud-ops-security-audit`
  - **L1 Local Stack Runbook:** `firebase-emulator-testing`
  - **L2 Orchestrators:** `dual-model-cold-audit` (cold multi-model review) + `pre-merge-gate` (this umbrella)
- **Single-source-of-truth discipline:** Defer canonical rules to [`AGENTS.md`](../../../AGENTS.md), numeric caps to [`docs/LIMITS_AND_SCALING.md`](../../../docs/LIMITS_AND_SCALING.md), and cloud setup to [`docs/CLOUD_SETUP.md`](../../../docs/CLOUD_SETUP.md). Never duplicate thresholds here.

---

## Phase 1 — Diff Inspection, Path Routing & Blast-Radius Tier

1. **Capture branch state** (against `origin/main`, or an explicit base ref if provided):
   ```bash
   git status --short --untracked-files=all
   git log --format='%h %ae %s' origin/main..HEAD
   git diff --stat origin/main..HEAD
   git diff --name-only origin/main..HEAD
   ```
2. **Route touched paths to applicable rubrics & checks** (mark untouched layers `N/A` unless the user requests **`full`** release mode, which forces every deterministic gate + optional DAST):

| Touched Paths | Triggered Rubric / Focus |
| --- | --- |
| `src/App.tsx`, `src/components/**`, `src/styles/**`, `src/theme/**`, `src/i18n/**`, `index.html`, `public/manifest*`, `scripts/generate-readme-assets.mjs`, `docs/screenshots/**` | Load L0 `.agents/skills/ux-review/SKILL.md` + verify README screenshot parity (`docs/screenshots/*.webp`) |
| `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `functions/**`, `src/{domain,sync,storage,security}/**`, `src/main.tsx`, `src/sw.ts`, `public/frame-buster.js`, `vite.config.ts`, `package.json`, `package-lock.json` *(excluding version-only bumps)*, `docker-compose.emulator.yml`, `docker/Dockerfile.emulator`, `.gitleaks.toml`, `.semgrepignore`, `.github/workflows/**`, `tools/firebase-cli/**`, `scripts/check-no-pii.mjs`, `scripts/security/**`, `SECURITY.md`, `docs/{CLOUD_SETUP,LIMITS_AND_SCALING}.md` | Load L0 `.agents/skills/backend-cloud-ops-security-audit/SKILL.md` |
| `src/App.tsx`, `src/sync/hashRouter.ts`, `src/sync/SyncContext.tsx` | **Client State & Routing audit:** cold deep links (`#/account`, `#/t/...`), Back/Forward history symmetry, async refresh/hydration race conditions, `?k=` secret stripping, offline/Demo Trip isolation |
| `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `.agents/skills/**`, `scripts/check-*.mjs`, `scripts/bump-version.mjs`, `scripts/version-bump-lib.mjs`, `e2e-visual/**`, `playwright.visual.config.ts`, `scripts/run-visual-diff.mjs`, `scripts/generate-visual-gallery.mjs`, `scripts/visual-diff-regions.mjs`, `scripts/build-visual-coverage.mjs`, `scripts/write-visual-summary.mjs` | **Governance & Guardrail audit:** non-circular skill layering, zero broken paths/references, guardrail test coverage |

3. **Classify blast-radius tier** *(by risk, never file count)*:
   - **T0 (Trivial):** Isolated formatting, comment, or typo tweak → deterministic gate only, skip cold review.
   - **T1 (Standard):** Normal feature/bugfix/UI change → deterministic gate + **dual-model cold review (default)** scoped to the triggered rubrics.
   - **T2 (High Blast Radius):** Auth/rules, Cloud Functions, IAM/WIF, billing/scaling caps, CI/CD deploy pipelines, complex router/sync state, public-release docs, or first live deploy → deterministic gate + **dual-model cold review (default)** with full adversarial depth across all triggered L0 rubrics.
   - *(Blast radius sizes scope/depth only — never drops the external Opus pass unless the user explicitly opts out upfront, e.g., `"internal only"`, `"single-model"`, or `"no Opus"`.)*

---

## Phase 2 — Single Deterministic Verification Gate

Run sequentially so 16 GiB laptops stay comfortable and Docker containers never fight over ports. **Keep Phase 2 strictly read-only on tracked repo files** — complete two pre-gate commits during implementation *before* invoking `/pre-merge-gate`: (a) if screenshot-captured UI/styles changed visually, run `npm run screenshots`, visually inspect `docs/screenshots/*.webp` for clipping/contrast/copy parity, and commit them (or use `Screenshots-Impact: none (<reason>)`); (b) if shipped client inputs changed, run `npm run version:bump` and commit `chore(release): bump client version to X.Y.Z` (`check:docs` and `check:version` enforce both). **Option A (unconditional full security suite):** Step 4 (`npm run security:all`) always runs in full regardless of touched paths. **Do not** run `npm run emulator:up` + `npm run test:emulator` separately when running `npm run security:all` — `security:rules` inside `security:all` already builds, boots, tests, and tears down the Dockerized Firebase Emulator cleanly (use `.agents/skills/firebase-emulator-testing/SKILL.md` for interactive debugging or live previews). **Before step 4 (`npm run security:all`), run the `firebase-emulator-testing` Section 2 pre-flight check:** if a live preview or another chat's emulator is running, ask the user before continuing since `security:all` wipes and tears down `rozdelmudro-firebase-emulator`.

```bash
# 1. PII/secret hygiene (always required),
#    docs/rules mirror sync & read-only version bump guard (optional: `npm run version:bump -- --dry-run`)
npm run check:pii
npm run check:docs
npm run check:version

# 2. Cloud Functions TypeScript build + Node ESM entrypoint load check
npm --prefix functions run build
node -e "import('./functions/lib/index.js').then(() => console.log('functions ESM OK'))"

# 3. Static analysis & unit/guardrail tests (includes designAndI18nGuardrails.test.ts
#    and accessPolicyGuardrails.test.ts CI-parity tsc --listFilesOnly client-isolation check
#    verifying tsconfig.app.json resolves zero files from functions/node_modules)
npm run typecheck
npm run lint
npm test -- --run

# 4. Offline Docker security suite (Option A: ALWAYS run in full regardless of touched paths):
#    secrets (check:pii + Gitleaks full history) + sast (Semgrep) +
#    deps (npm audit root/functions + Trivy) + rules (live Docker Firebase Emulator)
#    Append `-- --with-dast` (OWASP ZAP + Nuclei) on CSP/SW/SPA or full release gates.
npm run security:all

# 5. Production GitHub Pages build + full cross-engine Playwright E2E (344px -> 4K + axe-core)
#    (Always run strictly after any `npm run screenshots` or `security:all` step because `screenshots` blanks Firebase env vars.)
VITE_BASE_PATH=/rozdelmudro/ npm run build
VITE_BASE_PATH=/rozdelmudro/ npm run test:e2e:all

# 6. Conditional Visual Coverage & Regression Diff (iPhone 15 Light · 91 scenarios; ~3 min with up to 3 workers)
#    Run ONLY when the branch diff matches the `paths:` filter in `.github/workflows/visual-review.yml` (honoring `!` exclusions; single source of truth).
#    6a. Run `npm run visual:diff -- --with-coverage` (or standalone `npm run visual:coverage` + `npm run visual:diff` when checking standalone HTML coverage).
#        `--with-coverage` runs a fast minified `rm-build-id` precheck first, captures screenshots & symmetric Before/After V8 + React Fiber coverage from an unminified (`--minify false`, incl. CSS) rebuild inside `freezeClock` (recorded as `captureBundle: "unminified"` in `manifest.json`), uses single-pass Base-ID filtering on identical bundles, and embeds `coverageDelta` in `visual-gallery/manifest.json`. When upgrading Vite, Tailwind, Lightning CSS, or lockfile build tooling, also run plain `npm run visual:diff` to diff the minified production CSS/JS bundle.
#    6b. Reuse an existing `visual-gallery/manifest.json` iff ALL hold:
#      mode === "diff" && filtered === false && working tree clean
#      && headSha === `git rev-parse --short HEAD` (exact, so no `-dirty`)
#      && coverageDelta?.status === "ok"
#      && the 7-char SHA in parentheses in baseRef (e.g., "origin/main (a862583)")
#         matches `git merge-base HEAD origin/main | cut -c1-7` (with `origin/main` or `main` ref, never `HEAD^1`).
#    Exit codes: 0 = 0 changed (does NOT guarantee zero axe/overflow/console findings — inspect manifest.json),
#    2 = N changed / new-no-baseline / partial base-failed (reviewable), 1 = hard failure / base crash / total base failure.
#    A plain minified `npm run visual:diff` fallback may be used to capture screenshots while diagnosing a coverage-build error,
#    but NEVER satisfies Step 6 — keep Step 6 marked `FAIL` until `--with-coverage` succeeds with `coverageDelta.status === "ok"`.
npm run visual:diff -- --with-coverage
```

After step 4, confirm `docker ps -a --filter name=rozdelmudro` shows zero leftover emulator or scanner containers. *(Note: in `git worktree` sandboxes, `git`, `docker`, `security:*`, and multi-browser Playwright runs require host access outside the default read-only sandbox.)*

---

## Phase 3 — Cold Review & Commit Hygiene

1. **Execute the dual-model cold review (fresh context, strictly read-only, default for T1 & T2):**
   - Follow `.agents/skills/dual-model-cold-audit/SKILL.md` (passing exact Phase 1 git facts, Phase 2 gate results, and the mandatory leaf-reviewer no-recursion rule into every brief upfront).
   - **Split UX vs. Engineering/Security external passes when UI/UX paths are touched** *(sanitize `<ref-slug>` by replacing `/` with `-`, or use short SHA; launch automatically via `/usr/local/bin/claude-opus-readonly` — or opt-in `/usr/local/bin/claude-opus-verify` when the user explicitly requests live `Bash`/browser checks on this trusted repo — falling back to manual copy-paste handovers only when unavailable, failed, or requested)*:
     - **UI/UX/CSS/i18n/screenshots touched:** launch a dedicated internal UX reviewer (`ux-review` + `references/{onboarding,async-feedback}.md` + `.webp` inspection) **and** run/emit a **separate UX-focused external Opus pass** targeting `/tmp/external-ux-review-<repo>-<ref-slug>-r<N>.md`. Whenever Phase 2 step 6 ran, include `visual-gallery/manifest.json` summary plus any `changed`, `new-no-baseline`, `base-failed`, `failed`, and quality finding (`axe`/`overflow`/`consoleErrors`) scenario IDs in **both** the internal and external UX briefs.
     - **Backend/rules/sync/routing/CI/governance touched** *(excluding version-only `package*.json` bumps)*: launch the internal engineering/security reviewer **and** run/emit the **code/security external Opus pass** targeting `/tmp/external-cold-audit-<repo>-<ref-slug>-r<N>.md`.
     - *(If only one track is touched, run/emit only that track; if both tracks are touched, launch both in parallel — up to 2 wrapper slots — or print both clearly labeled handovers in the same turn in manual mode.)*
   - **Completion & non-hanging checkpoint:** In automated wrapper mode, end the turn to wait reactively for all internal and background wrapper tasks (validate exit `0` + verdict line; on failure, report exact stderr and fall back to manual handover rather than silently downgrading). In manual mode, end the turn asking the user to reply **`Done`** or **`Skipped`**.
     - On completion / **`Done`**: read & archive **only the exact report file path(s) issued in this round** (never glob `/tmp/external-*.md`) into the session scratch archive, verify `HEAD` + `git status --porcelain --ignored` if `claude-opus-verify` ran, then reconcile against primary source truth.
     - On **`Skipped`** or explicit upfront opt-out: follow `.agents/skills/dual-model-cold-audit/SKILL.md` Steps 2.3–2.4 (for T1 finalize immediately as `internal-only (external skipped)`; for T2 run a second disjoint internal reviewer as `single-provider` unless the user explicitly asked for 1-reviewer `internal-only`).
   - Reconcile any contested findings against primary source truth (code, installed package tarball, empirical emulator output, or official vendor docs) — never downgrade a finding without primary evidence.
2. **Commit Hygiene & Phase-Closure Check (`AGENTS.md §1` & `§7`):**
   - Every commit on the branch is focused and independently green (`small-cls`) with an imperative *What* subject + *Why* body (`cl-descriptions`).
   - Every commit author uses `<handle>@users.noreply.github.com` (verified by `git log --format='%h %ae %s'`).
   - Working tree has zero unexpected modifications or untracked leftovers (`git status --short --untracked-files=all`).
   - Any manual cloud/console/UI changes performed during the branch are reconciled in `docs/CLOUD_SETUP.md`, `docs/LIMITS_AND_SCALING.md`, or `docs/IMPLEMENTATION_STATUS.md`.
   - Client version bump commit (`chore(release): bump client version to X.Y.Z` via `npm run version:bump`) is present iff shipped client inputs changed (`npm run check:version` passes without unintended waivers).
   - Visual showcase screenshots in `docs/screenshots/*.webp` are refreshed (`npm run screenshots`) and visually inspected whenever screenshot-captured UI/styles changed (or explicitly exempted with `Screenshots-Impact: none (<reason>)`).

---

## Phase 4 — Unified Pre-Merge Scorecard & Hard Stop

Present **one concise Pre-Merge Scorecard** covering:

1. **Automated Gate Matrix** (`PASS` / `FAIL` / `SKIPPED` with exact counts **and a `Duration` column** showing each `npm` step duration + combined total so regressions stand out — unit tests, emulator rules/functions suite, security scanners, E2E projects, and conditional Visual Coverage + Visual Diff reported as `N changed / M new - reviewed` / `K base-failed - reviewed (HEAD capture inspected manually)` / `0 changed` / `N/A` / `FAIL` with an explicit note that it covers iPhone 15 Light mode only and does not replace `344px`–`4K`, Dark mode, or README screenshots; treat `baseCrashed`, `failed > 0`, and any `axe`/`overflow`/`consoleErrors` findings as `FAIL`). Whenever `visual:diff` ran, always print `file:///.../visual-gallery/index.html` inside a fenced `text` code block (1-click copy for the browser address bar; never start a local HTTP server).
2. **Triggered Rubric & Cold Review Summary** (tier, mode `dual-model` vs. `single-provider` vs. `internal-only (external skipped)`, separate UX vs. Engineering/Security reconciliation tables when applicable, and `P0`–`P3` + `INFO` findings split into **Group A — Fix Before Merge** and **Group B — Optional Polish (Non-Blocking)** as numbered `A1…` / `B1…` Markdown tables with `ID | Sev | Finding (Plain English) | Effort | Pros (Do Now) | Cons / Risk (Defer)`, ordered easiest-first in Group B).
3. **Commit Hygiene & Phase Closure** (`PASS` / `NEEDS ATTENTION`).
4. **Overall Verdict:** `GO` / `GO WITH MINOR CAVEATS` / `NO-GO`.

**Mandatory Hard Stop:** Do **not** apply fixes, commit, merge, or push until the user reviews the scorecard and gives explicit sign-off.
