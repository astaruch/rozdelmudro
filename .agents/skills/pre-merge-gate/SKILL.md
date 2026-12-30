---
name: pre-merge-gate
description: >-
  Top-level L2 pre-merge readiness umbrella for RozdelMúdro v3. Inspects the
  branch diff, routes changed paths to the applicable L0 review rubrics
  (ux-review, backend-cloud-ops-security-audit, client state/routing),
  runs the single deterministic verification gate once (check:docs, functions
  build + ESM smoke, typecheck, lint, Vitest guardrails, npm run security:all
  with live Docker Firebase Emulator, production build, and cross-engine
  Playwright E2E), runs a conditional live browser UX pass on UI/workbench
  changes, defaults to dual-model-cold-audit (with a separate UX Opus handover
  whenever UI/UX paths are touched, plus non-blocking Done/Skipped user
  confirmation), audits commit hygiene, and stops with a unified Pass/Fail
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
| `src/App.tsx`, `src/components/**`, `src/styles/**`, `src/theme/**`, `src/i18n/**`, `index.html`, `public/manifest*`, `scripts/generate-readme-assets.mjs`, `docs/screenshots/**`, `scripts/generate-visual-gallery.mjs` *(workbench UI)* | Load L0 `.agents/skills/ux-review/SKILL.md` + verify README screenshot parity (`docs/screenshots/*.webp`) when app UI/styles changed |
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

Run sequentially so 16 GiB laptops stay comfortable and Docker ports never collide. **Keep Phase 2 strictly read-only on tracked files** — complete pre-gate commits *before* `/pre-merge-gate`: (a) if screenshot-captured UI/styles changed visually, run `npm run screenshots`, visually inspect `docs/screenshots/*.webp`, and commit (or add `Screenshots-Impact: none (<reason>)`); (b) if shipped client inputs changed, run `npm run version:bump` and commit `chore(release): bump client version to X.Y.Z`. **Option A:** Step 4 (`npm run security:all`) always runs in full (do **not** run `emulator:up` + `test:emulator` separately; `security:rules` manages the emulator cleanly — use `.agents/skills/firebase-emulator-testing/SKILL.md` for interactive previews). **Before step 4**, run the `firebase-emulator-testing` §2 pre-flight check and ask the user if another emulator/preview is running (`security:all` wipes `rozdelmudro-firebase-emulator`).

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

## Phase 3 — Live Browser UX, Cold Review & Commit Hygiene

1. **Conditional Live Browser Human UX Pass (T1/T2 default on any Phase 1 Row 1 path, `e2e-visual/**`, or `scripts/{run-visual-diff,visual-diff-regions,build-visual-coverage}.mjs`; skip on T0 or `"skip live browser"` / `"no browser"`):**
   - Launch **before or in parallel with Step 2** (strictly after Phase 2 completes, before pausing for wrapper completion or `Done`/`Skipped`) so live evidence feeds UX briefs and Phase 4.
   - Follow `.agents/skills/ux-review/references/live-browser.md` via `browser` subagent (`Model: "flash"`, read-only on tracked files; short-lived `127.0.0.1` `http.server` for `visual-gallery/`, blanked-Firebase `mktemp` build + `--bypass-lock` `vite preview` on a non-`4173` port, or `localhost:5173` emulator; tear down servers/temp dir afterward).
   - **Mandatory:** `344×882` + `1440×900` Light (re-assert `window.innerWidth` & `scrollWidth <= clientWidth`), interactive traversal, zero `console.error`/`pageerror`; **orchestrator** inspects screenshots for Lenses 1–6. **Optional** (theme/CSS): `393×852`, `744×1133`, app Dark, `forced-colors`, reduced-motion. When clean Phase 2 workbench has `identicalBundle: true`, require matching `git hash-object` pre-gate showcase evidence or report `PARTIAL (diff states not exercised)`.
2. **Execute the dual-model cold review (fresh context, strictly read-only, default for T1 & T2):**
   - Follow `.agents/skills/dual-model-cold-audit/SKILL.md` (passing exact Phase 1 git facts, Phase 2 gate results, and the mandatory leaf-reviewer no-recursion rule into every brief upfront).
   - **Split UX vs. Engineering/Security external passes when UI/UX paths are touched** *(sanitize `<ref-slug>` by replacing `/` with `-`, or use short SHA; launch automatically via `/usr/local/bin/claude-opus-readonly` — or opt-in `/usr/local/bin/claude-opus-verify` when the user explicitly requests live `Bash`/browser checks on this trusted repo — falling back to manual copy-paste handovers only when unavailable, failed, or requested)*:
     - **Phase 1 Row 1 UI/UX/CSS/i18n/screenshots/workbench-UI touched:** launch a dedicated internal UX reviewer (`ux-review` + `references/{onboarding,async-feedback}.md` + `.webp` inspection) **and** run/emit a **separate UX-focused external Opus pass** targeting `/tmp/external-ux-review-<repo>-<ref-slug>-r<N>.md`. Include Phase 2 step 6 `visual-gallery/manifest.json` summary (`changed`, `new-no-baseline`, `base-failed`, `failed`, `axe`/`overflow`/`consoleErrors`) and Step 1 live-browser evidence (when available) in **both** UX briefs.
     - **Backend/rules/sync/routing/CI/governance touched** *(excluding version-only `package*.json` bumps)*: launch the internal engineering/security reviewer **and** run/emit the **code/security external Opus pass** targeting `/tmp/external-cold-audit-<repo>-<ref-slug>-r<N>.md`.
     - *(Run/emit only the touched track(s); when both are touched, run both in parallel — up to 2 wrapper slots — or emit both handovers together in manual mode.)*
   - **Completion & non-hanging checkpoint:** In wrapper mode, wait reactively for all internal and background tasks (validate exit `0`, non-empty Markdown, and verdict line; on failure, report exact stderr and fall back to manual handover — never silently downgrade or retry with `claude-opus-verify`). In manual mode, end the turn asking the user to reply **`Done`** or **`Skipped`**.
     - On completion / **`Done`**: read & archive **only the exact report path(s) issued this round** (never glob `/tmp/external-*.md`) into scratch, verify `HEAD` + `git status --porcelain --ignored` if `claude-opus-verify` ran, then reconcile against primary source truth.
     - On **`Skipped`** or upfront opt-out: follow `.agents/skills/dual-model-cold-audit/SKILL.md` Steps 2.3–2.4 (`T1`: `internal-only (external skipped)`; `T2`: second disjoint internal reviewer as `single-provider` unless 1-reviewer `internal-only` was requested).
   - Reconcile contested findings against primary source truth (code, installed tarball, emulator output, or vendor docs) — never downgrade without primary evidence.
3. **Commit Hygiene & Phase-Closure Check (`AGENTS.md §1` & `§7`):**
   - Commits are small, focused, and independently green (`small-cls`), with *What* subject + *Why* body (`cl-descriptions`), and `<handle>@users.noreply.github.com` authors (`git log --format='%h %ae %s'`).
   - Clean working tree (`git status --short --untracked-files=all`), manual cloud/console changes reconciled in `docs/`, `chore(release): bump client version to X.Y.Z` present iff shipped client inputs changed (`check:version` passes without unintended waivers), and if screenshot-captured UI/styles changed visually, `docs/screenshots/*.webp` refreshed & visually inspected (or `Screenshots-Impact: none (<reason>)`).

---

## Phase 4 — Unified Pre-Merge Scorecard & Hard Stop

Present **one concise Pre-Merge Scorecard** covering:

1. **Automated Gate Matrix** (`PASS` / `FAIL` / `SKIPPED` with exact counts **and a `Duration` column** per `npm` step + total — unit tests, emulator rules/functions, security scanners, E2E projects, and conditional Visual Coverage + Diff reported as `N changed / M new - reviewed` / `K base-failed - reviewed (HEAD inspected manually)` / `0 changed` / `N/A` / `FAIL`, noting iPhone 15 Light only — does not replace `344px`–`4K`, Dark mode, or README screenshots; treat `baseCrashed`, `failed > 0`, and any `axe`/`overflow`/`consoleErrors` as `FAIL`). Whenever `visual:diff` ran, print `file:///.../visual-gallery/index.html` in a fenced `text` block (1-click copy; never leave a local HTTP server running).
2. **Triggered Rubric, Live Browser & Cold Review Summary** (tier, mode `dual-model` vs. `single-provider` vs. `internal-only (external skipped)`, Live Browser UX status `PASS` / `PARTIAL (diff states not exercised)` / `FAIL` / `SKIPPED (opted out)` / `N/A`, separate UX vs. Engineering/Security reconciliation tables when applicable, and `P0`–`P3` + `INFO` findings split into **Group A — Fix Before Merge** and **Group B — Optional Polish (Non-Blocking)** as numbered `A1…` / `B1…` Markdown tables with `ID | Sev | Finding (Plain English) | Effort | Pros (Do Now) | Cons / Risk (Defer)`, ordered easiest-first in Group B).
3. **Commit Hygiene & Phase Closure** (`PASS` / `NEEDS ATTENTION`).
4. **Overall Verdict:** `GO` / `GO WITH MINOR CAVEATS` *(cap here when Live Browser is `PARTIAL`)* / `NO-GO`.

**Mandatory Hard Stop:** Do **not** apply fixes, commit, merge, or push until the user reviews the scorecard and gives explicit sign-off.
