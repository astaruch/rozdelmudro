# Live Browser Human UX Reviewer Protocol (`ux-review` Reference)

Companion runbook for [SKILL.md](../SKILL.md). Use this checklist to exercise rendered UI and visual-workbench surfaces like a real human tester via a live browser pass, closing the gap between static/jsdom checks (which miss computed CSS cascades, layout wrapping, and interactive state bugs) and `visual:diff` (which captures iPhone 15 Light app scenarios only and does not audit the `visual-gallery/index.html` workbench itself).

> **Layer & ownership boundary:** This file is part of L0 `ux-review`. When an L2 orchestrator (`pre-merge-gate`) or main chat during standalone `ux-review` runs a live browser pass, it launches the `browser` subagent (`Model: "flash"`) with this checklist to execute interactive traversal, capture verbatim DOM/console measurements, and save screenshots; the **main orchestrator** visually inspects the key screenshots before issuing the Lenses 1–6 `PASS` / `FAIL` sign-off. Text-only leaf reviewers (internal or external cold-audit passes) **must not** spawn browser subagents.

---

## 1. Execution Safety, Target Serving & Clean Teardown

1. **Local targets & local/no backend only:** Never run against production URLs **or** a live Firebase backend, and perform zero destructive actions on real user accounts. During `/pre-merge-gate` Phase 3, never modify tracked repository files.
2. **Serve each target cleanly (do not mix `file://` gallery with `/rozdelmudro/` `dist/`):**
   - **`visual-gallery/index.html`:** While `file:///.../visual-gallery/index.html` works in a human desktop browser (its CSP allows `file:` with `connect-src 'none'`, used for the Phase 4 scorecard link), the `browser` subagent sandbox blocks `file://` (`ERR_DISALLOWED_URL`). For the live `browser` subagent pass, serve `visual-gallery/` over a short-lived local static HTTP server on a free port and tear it down immediately afterward:
     ```bash
     python3 -m http.server <free-port> --bind 127.0.0.1 --directory visual-gallery
     ```
     Open `http://127.0.0.1:<free-port>/index.html`.
   - **App `dist/` preview (`VITE_BASE_PATH=/rozdelmudro/`):** Never open `dist/index.html` via `file://` or a plain `/` static server (all `/rozdelmudro/*` assets return `404`), and never reuse Phase 2 `dist/` blindly if a local `.env` has real Firebase keys. Build a throwaway local-only bundle with all Firebase/CSP env vars blanked into a unique per-run `/tmp` directory (preventing sibling-worktree collisions) and pass `--bypass-lock` to both `vite build` and `vite preview` (preventing Vite 8.4 per-project command lock errors against concurrent Playwright/DAST runs) on a free non-`4173` port (avoiding Playwright `reuseExistingServer` collisions and stale `/rozdelmudro/sw.js` precaches):
     ```bash
     OUT=$(mktemp -d /tmp/rm-live-preview-XXXXXX)
     VITE_FIREBASE_API_KEY='' VITE_FIREBASE_PROJECT_ID='' VITE_FIREBASE_APP_ID='' VITE_RECAPTCHA_SITE_KEY='' VITE_USE_FIREBASE_EMULATOR='' VITE_FIREBASE_VAPID_KEY='' VITE_BASE_PATH=/rozdelmudro/ npx vite build --outDir "$OUT" --emptyOutDir --bypass-lock
     VITE_BASE_PATH=/rozdelmudro/ npx vite preview --outDir "$OUT" --host 127.0.0.1 --port <free-port> --strictPort --bypass-lock
     ```
     Open `http://127.0.0.1:<free-port>/rozdelmudro/` in a fresh browser context.
   - **Auth, onboarding, invite, or admin UI changes:** Test against the local Docker Firebase Emulator (`http://localhost:5173/` per `.agents/skills/firebase-emulator-testing/SKILL.md`, since `npm run dev:emulator` binds `localhost`/IPv6 on Linux) rather than a local-only build where account flows are disabled.
3. **Ephemeral server & temp-dir teardown:** Stop any short-lived `127.0.0.1` preview server immediately after the pass, remove only the created `"$OUT"` temp directory (`rm -rf "$OUT"`), and confirm zero leftover preview processes remain.
4. **Evidence verification & verdict ownership:** Cite only origins, measurements, and screenshots verified in host facts / tool output. The `browser` subagent (`Model: "flash"`) gathers measurements and screenshots; the main orchestrator inspects the key screenshots directly via `read_file` before signing off Lenses 1–6.

---

## 2. Viewport, Mode & Interaction Matrix

### Mandatory Baseline (Every Live Pass)

*(If the host OS defaults to Dark mode and the app boots Dark under `Color theme: System`, switch `Color theme` to `Light` in `Profile & Settings` before capturing the Light baseline below.)*

1. **Narrow Mobile (`344×882`, Light):** Galaxy Z Fold Cover stress width — catches narrow wrapping, button vertical-padding collapse, missing `min-width: 0` on flex/grid children (`<select>`, long strings), and `position: absolute` `.sr-only` horizontal bleed.
2. **Desktop (`1440×900`, Light):** Standard desktop viewport — verifies multi-column tables, split/diff panes, sticky topbars, alignment, and scan paths.
3. **Interactive Human Traversal (both viewports):**
   - Navigate primary tabs, view switches, and filters/chips (including active/inactive toggles and reset/`Show all`).
   - Type into search/filter inputs, verify results update cleanly, and test `Escape` / Clear behavior.
   - Open and dismiss modals, drawers, disclosures, dropdowns, and zoom/overlay controls (checking for shrink loops, sticky-header height ratchets, or trapped focus).
   - Check keyboard focus visibility (`Tab` / `Shift+Tab` / `Escape`) on changed interactive controls.
4. **DOM & Runtime Invariants (both viewports):**
   - **Verify viewport width & zero overflow at every measurement:** At rest **and** after opening changed tabs/filters/modals, re-assert requested width (`344` / `1440`) and zero horizontal overflow — in Playwright/DevTools via `window.innerWidth === 344` / `1440` and `document.documentElement.scrollWidth <= document.documentElement.clientWidth`, or in Antigravity's `webview_browser` (which does not expose `page.evaluate`) via `viewportSize()` + `html`/`body`/`main` `boundingBox()` widths (`<= clientWidth`, accounting for the 15 px Linux vertical scrollbar) + visual horizontal-scrollbar check in screenshots. If the requested width failed to apply or horizontal overflow occurs, mark that viewport `FAIL`.
   - Confirm zero uncaught `console.error`, `pageerror`, or failed local asset requests (`404`/broken images) — in `webview_browser`, inspect HUD `ConsoleErrors` and `page.networkRequests()`.
5. **Orchestrator Visual Screenshot Inspection:** Main orchestrator inspects the captured `344×882` and `1440×900` screenshots against [SKILL.md](../SKILL.md) Lenses 1–6 (Mild Daltonism non-color cues, WCAG contrast, touch-target padding, alignment, and Gestalt grouping).

### Optional Extended Sweeps (When Touched Surfaces Warrant)

Run these additional checks when theme tokens, CSS variables, high-contrast rules, or responsive mobile breakpoints changed:
- **Additional viewports:** `393×852` (iPhone 15 Pro) and `744×1133` (iPad Mini inline header switch at `680px`).
- **Dark mode (app only — `prefers-color-scheme: dark` / app theme toggle):** Verify `--rm-*` token contrast (`>= 4.5:1` text, `>= 3.0:1` interactive borders) and zero hardcoded light-only surfaces. *(Do not run Dark mode against `visual-gallery/index.html`, which is intentionally Light-only via `color-scheme: light`.)*
- **Forced-colors (`forced-colors: active`):** Verify focus outlines, active chips/tabs, and table/card dividers remain unmistakable without background fills (applies to both the app and the visual workbench).
- **Reduced motion (`prefers-reduced-motion: reduce`):** Verify busy buttons swap to static 3-dot SVGs and decorative animations disable cleanly.

---

## 3. Temporary Showcase-Diff Preview Recipe (Visual-Harness-Only PRs)

When a branch modifies **only** visual-review harness or workbench code (`scripts/generate-visual-gallery.mjs`, `scripts/run-visual-diff.mjs`, `scripts/visual-diff-regions.mjs`, `scripts/build-visual-coverage.mjs`, `e2e-visual/**`) with zero `src/` edits, a clean `visual:diff` reports `0 changed` (`identicalBundle: true`), which sets `CAN_COMPARE = false` and hides comparison toggles, bounding boxes, and non-zero `coverageDelta` rows.

To review those states live **during interactive development** (strictly *before* running the read-only `/pre-merge-gate` Phase 2 gate or committing):

1. **Start from a clean `src/` tree (or note exact throwaway target):** Confirm `git status --short --untracked-files=all src/` is empty so the revert step is unambiguous. If non-UI paths (e.g., `src/__tests__/`) already hold uncommitted edits, restrict throwaway edits to explicit component file path(s) and revert **only** those exact paths in Step 5 (never `src/` wholesale).
2. **Apply a small, throwaway UI + structural diff in `src/`:** Introduce 1–3 synthetic, non-PII edits — include **at least one executable line or branch change** in a covered `src/components/**` file (copy-only or spacing-only tweaks trigger pixel diffs but can leave executed line/branch counts unchanged at `0` changed coverage files) plus a visible UI change.
3. **Generate the live showcase workbench:**
   - Run **unfiltered** `npm run visual:diff -- --with-coverage` to populate `visual-gallery/index.html` with genuine `changed` scenarios and non-zero `coverageDelta` rows (exit code `2` is the expected success outcome here).
   - For fast **pixel-diff-only** iteration, use `npm run visual:diff -- --scenarios=<ID1,ID2>` or `npm run visual:diff -- --flows=<num-or-slug>` (without `--with-coverage`, `coverageDelta` is `null`; filtered runs that add `--with-coverage` report `coverageDelta.status = "partial"` and suppress Before/After deltas).
4. **Run the Section 2 live browser sweep:** Serve `visual-gallery/` via the short-lived `127.0.0.1` `http.server` from §1.2 and inspect `http://127.0.0.1:<free-port>/index.html` across mandatory `344×882` + `1440×900` Light (plus optional `forced-colors` if workbench CSS changed; workbench is Light-only), exercising the real workbench controls: Diff / Coverage tabs, `Before` | `After` | `Side-by-Side` | `Pixel Diff` toggles, `Grid` / `Focus` views, bounding-box highlights, Zoom controls, search, and row expansion. Tear down the temporary server immediately afterward, and record `git hash-object` for each touched workbench script in the evidence block so `/pre-merge-gate` Phase 3 can verify the showcase evidence matches the current workbench code when clean Phase 2 produces `identicalBundle: true`.
5. **Mandatory clean revert before gate/commit:**
   - Revert both staged and unstaged throwaway edits via `git restore --source=HEAD --staged --worktree -- src/` (or `-- <exact-throwaway-file>` if non-UI `src/__tests__/` files have intentional uncommitted changes).
   - Check untracked files under `src/` via `git status --short --untracked-files=all src/` (or preview with `git clean -nd -- src/`) and delete any untracked throwaway files you created.
   - Confirm `git status --short --untracked-files=all src/` is completely empty before running `/pre-merge-gate` or committing.
   - Note that gitignored `visual-gallery/` and `coverage-visual/diff/` retain `-dirty` showcase artifacts until overwritten by clean Phase 2 step 6 (or removed via `rm -rf visual-gallery coverage-visual/diff`) — never cite showcase output as clean Phase 2 gate evidence.

---

## 4. Reporting Format

Return a concise evidence block (fed into UX cold-review briefs and Phase 4 Pre-Merge Scorecard):
- **Target & Mode:** App local-only preview, local emulator (`http://localhost:5173/`), or `visual-gallery/index.html` (for workbench PRs with clean `identicalBundle: true`, cite pre-gate showcase evidence with matching `git hash-object` hashes for the touched workbench scripts, or report `PARTIAL (diff states not exercised)`).
- **Viewports & Verified Widths:** Mandatory (`344×882` Light, `1440×900` Light) + any optional modes run, with verified viewport width and zero horizontal overflow (`window.innerWidth`/`clientWidth`/`scrollWidth`, or `viewportSize()` + `html`/`body` `boundingBox()` in `webview_browser`) at rest and after interaction.
- **Runtime & Teardown:** Interactive flows exercised, `console.error` / `pageerror` / failed-request count, and confirmation that temporary servers and the created `mktemp` preview dir (`"$OUT"`) were cleaned up (`0` leftover processes).
- **Orchestrator Visual Findings:** `P0`–`P3` + `INFO` items from direct screenshot inspection with reproduction steps and verified screenshot references (or explicit `0 live UX issues found`).
