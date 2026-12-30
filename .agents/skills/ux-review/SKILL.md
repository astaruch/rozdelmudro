---
name: ux-review
description: >-
  Runs a comprehensive 6-lens UI, UX, Mild Daltonism (Deuteranomaly / Protanomaly),
  CSS contrast & 344px-to-4K responsive layout, SK/CS/EN localization, Android
  & iOS mobile PWA accessibility, Gestalt visual hierarchy & perceptual grouping,
  and live interactive browser UX (app & visual workbench) audit on RozdelMúdro v3
  changes. Activate this skill before committing or merging UI, copy, theme,
  visual-workbench, or onboarding/payment flow changes, or whenever the user asks
  for a UX, CSS, daltonism, Gestalt, live browser UX, or design review.
---

# UX, Mild Daltonism, Gestalt & Localization Review Protocol (L0)

Use this **Pure L0 rubric** to review UI, theme, localization, or user-journey changes in **RozdelMúdro v3**. For onboarding, authentication, invite-link, or in-app webview changes, also apply [references/onboarding.md](references/onboarding.md). For async buttons, loading indicators, ref locks, or background refresh UX, also apply [references/async-feedback.md](references/async-feedback.md). For live interactive browser UX passes (including visual-workbench reviews and throwaway showcase-diff previews), also apply [references/live-browser.md](references/live-browser.md). **Leaf-reviewer / orchestrator boundary:** When loaded by an orchestrator (`pre-merge-gate`, `dual-model-cold-audit`, or `cold-review`) **or when acting as a leaf reviewer** (internal or external handover), apply this rubric only — never launch sub-reviewers or emit handovers. When invoked standalone by the user on non-trivial (T1/T2) UI/UX changes, delegate orchestration to `.agents/skills/dual-model-cold-audit/SKILL.md` using the UX handover path `/tmp/external-ux-review-<repo>-<ref-slug>-r<N>.md` (inheriting its blind-isolation, exact-path archive, and `Done`/`Skipped` rules), then present reconciled findings and options before editing or committing.

---

## Lens 1 — User Journey, State Transitions & Destructive-Action Safety

1. **Zero dead-end states:** Every gate, empty state, or warning banner (`Stage 1–3`, empty `ExpensesView`, missing payment profile, `InviteJoinView`, `Demo Trip`) must provide a clear 1-tap next step or escape hatch.
2. **Navigation symmetry:** When jumping from a multi-step flow to another screen (e.g., `+ Nový výlet` → `Účet`, `Vyrovnanie` → `Výlet`), verify the user has an obvious nearby return action (`← Pokračovať…` or context-aware `← Späť…`) restoring their exact flow state.
3. **Destructive & irreversible actions:** Actions that permanently reject a request, rotate an active invite link (invalidating shared chat links), self-demote admin status, merge members, or archive unsettled trips must use an inline 2-step confirmation (never `window.confirm()`). Keep 3-second in-place Undo where supported (e.g., `Mark as Paid` settlements).
4. **Offline, async feedback & external-app roundtrips:** Verify behavior when `isOnline === false`, when returning to the tab after clicking an email verification link or banking app (`focus` / `visibilitychange`), and when async controls enter loading states (follow [references/async-feedback.md](references/async-feedback.md) for Apple HIG / NN/g thresholds, focus-retaining `aria-disabled` busy buttons, per-action split busy states, synchronous `useRef` locks, persistent `role="status"` live regions, and quiet passive sync).

---

## Lens 2 — Mild Daltonism (`Deuteranomaly 0.6` & `Protanomaly 0.6`)

Red-green color vision deficiency compresses emerald/green, amber, and rose hues toward overlapping yellow-olive/brown tones when saturation or luminance is similar:
1. **Mandatory non-color cues:** Every semantic state must carry an explicit shape, icon, text, or pattern cue alongside color:
   - Positive / Completed / Verified → `✓` SVG (`aria-hidden="true"`) + explicit label or `+` sign.
   - Negative / Error / Declined → `!` triangle or `✕`-circle SVG (`aria-hidden="true"`) + explicit label or `−` (`\u2212`) sign.
   - Pending / Waiting → clock SVG (`aria-hidden="true"`) + explicit badge text.
   - Diffs & secondary chart series → **Ocean Blue** (`--rm-diff-*` with `≠` pill; `--rm-chart-solo` with `.rm-solo-hatch` diagonal stripes) so S-cone contrast remains effortless.
2. **Surface & border separation:** Adjacent cards with different states (e.g., `Pending` vs. `Declined`, active vs. archived) must differ in border weight (`border-l-4`), surface token (`--rm-surface` vs. `--rm-subtle` / `--rm-warn-bg` / `--rm-neg-bg`), and leading icon — never border hue alone.
3. **Zero OS emojis:** Confirm zero Unicode pictographic emojis (`\p{Extended_Pictographic}`) were introduced in `src/` components; all icons must be inline monochrome SVGs (`stroke="currentColor"`, `aria-hidden="true"`).

---

## Lens 3 — CSS Tokens, WCAG 2.2 AA Contrast & `344px`–`4K` Layout

1. **Theme token purity (`src/styles/index.css`):** Verify components use `var(--rm-*)` tokens rather than raw Tailwind palette classes (`bg-white`, `text-gray-500`, `border-green-600`) that break Dark mode.
2. **Text & non-text contrast:**
   - Text on background (`SC 1.4.3`): `>= 4.5:1` (`>= 3.0:1` large bold `>= 18.66px`) in both Light and Dark modes.
   - Interactive control boundaries (`SC 1.4.11`): Outlined secondary buttons, `<input>`, and `<select>` elements must use `border-[var(--rm-input-border)]` (`>= 3.0:1` against `--rm-surface` and `--rm-subtle`), **not** passive `--rm-border` (`~1.9–2.5:1`).
   - Header buttons: Avoid `hover:bg-[var(--rm-header-hover)]` on `--rm-header-active` pills where hover washes out Light contrast or becomes a no-op in Dark mode, and never use `hover:opacity-*` or `hover:brightness-*` (which wash out WCAG 4.5:1 contrast and fail `designAndI18nGuardrails.test.ts`); use `border-2 border-[var(--rm-header-border)]` with a contrast-verified `--rm-header-*` token instead.
3. **Narrow `344px` (Galaxy Z Fold Cover) through `4K` (`3840×2160`):**
   - Multi-word buttons inside padded cards (`~280–312px` inner width at `344px`) will wrap to 2 lines in Slovak/Czech: ensure `min-h-[44px] min-w-[44px] py-2` (never vertical-paddingless `min-h-[44px]` alone) and `flex-wrap gap-2`.
   - User-controlled strings (`tripName`, `nickname`, `email`, `description`, `iban`) must sit inside `min-w-0` flex/grid children with `break-words` / `[overflow-wrap:anywhere]` or `truncate`.
   - Header breakpoint stays at `min-[680px]:` (so `744×1133` iPad Mini gets the inline nav) and main content aligns to `max-w-6xl` (`max-w-2xl` for standalone forms).

---

## Lens 4 — SK / CS / EN Localization & Microcopy

1. **Complete parity:** Verify every new string/error is localized in `sk`, `cs`, and `en` inside `src/i18n/` (`errorMessages.ts` for `SyncEngineError` / backend codes).
2. **Natural Czech & Slovak (zero cross-language calques):**
   - Check Czech strings for Slovakisms (e.g., use Czech `zvací odkaz` instead of `pozvánkový odkaz`, `sdílet`, `smazat`, `schválit`).
   - Check 3-form Slavic plurals (`count === 1`, `count >= 2 && count <= 4`, `5+`).
3. **Plain human language & brand awareness:** Replace database jargon (`Firestore`, `trip documents`, `UID` outside `<details>`) with user-meaningful explanations (`ostatní členovia výletu váš e-mail neuvidia`). Respect dual-brand `brandTitle` (`RozdelMúdro` vs. `FinanceSplit`) instead of hardcoding one brand name inside shared strings.

---

## Lens 5 — Android & iOS Mobile PWA, Deep Links & Screen-Reader Semantics

1. **Android & iOS PWA installability & mobile browser parity:**
   - **Android / Chromium PWA:** Keep 1-tap `beforeinstallprompt` (`PwaInstallBanner.tsx`) non-intrusive and functional, keep `192×192` + `512×512` PNG icons and `display: "standalone"` + `theme_color` intact across `/rozdelmudro/` and `/financesplit/` manifests, preserve `platform: 'android'` FCM Web Push + standalone `notificationclick` focus/open behavior, and always pair `navigator.share` with a clean clipboard fallback.
   - **iOS / iPadOS Safari & Home Screen PWA:** Every `<input>`, `<select>`, and `<textarea>` must compute to `>= 16px` font size (`text-base`) to prevent auto-zoom; modals must use `dvh`-safe scrolling; preserve `apple-touch-icon.png` (`180×180`), the optional 2-step `Share → Add to Home Screen` banner, and `PwaInstallGuideModal`'s optional illustrated guide (keeping its Apple Add-to-Home-Screen in-app webview tip intact) while keeping Invite Step 1 guest entry 1-tap with zero pre-join iOS/webview walls, Safari 7-day notes, or post-join iOS guest storage scare banners (see [references/onboarding.md](references/onboarding.md)).
2. **ARIA & keyboard focus:**
   - Disclosure toggles carry `aria-expanded`; active tabs carry `aria-current="page"`; live feedback uses `role="status"` (polite) or `role="alert"` (errors) outside collapsed `<details>`.
   - Repeated row actions (`Approve`, `Decline`, `Cancel request`, `Remind`) include `<span className="sr-only"> ({itemName})</span>` so screen-reader rotor lists distinguish rows.
3. **Service Worker deep links:** Any new notification `deepLink` target in `functions/src/pushTrigger.ts` must be allowlisted in `src/sw.ts` (`isValidNotificationDeepLink` / `sanitizePushDeepLink`) and handled in `src/App.tsx` (`parseServiceWorkerDeepLinkMessage` + cold-load hash check).

---

## Lens 6 — Visual Hierarchy & Gestalt Perceptual Grouping

Audit screens and components against all 9 core Gestalt principles (`gestaltprinciples.com`) so users instantly see what belongs together, what matters most, and what acts together:

1. **Common Region (Enclosure & Card Boundaries):** Sibling paths belonging to the **same step** (e.g., `Log in | Sign up` tabs + `Continue as guest` on Landing/Invite Step 1, or picking an available member + `+ Not in the list` on Invite Step 2) live inside **one shared container** with internal dividers (`border-t border-[var(--rm-border)]`), rather than split into disconnected top-level cards. Keep **distinct sequential decisions** (authentication vs. trip identity selection) in separate steps rather than cramming them into one overloaded card, and guard equally against **false grouping / over-boxing** (stuffing unrelated workflows into one card, e.g., App Install inside Push Notifications, or double-nesting bordered cards). Unrelated global escapes belong outside task cards or in the top bar.
2. **Proximity (Spatial Grouping, Gap Ratio & Feedback Distance):** Maintain a clear inner-vs-outer spacing rhythm (`inner-group gap < outer-group gap`, e.g., label closer to its own input than to the preceding field) and keep feedback (`Copied ✓`, `Undo`, validation) adjacent to its triggering control rather than off-screen on mobile. Never park a global navigation/back button tightly beside a scoped form submit button, or stack two identically labeled `Cancel` buttons from different scopes right next to each other.
3. **Similarity (Consistent Visual Roles & CTA Hierarchy):** Elements that share identical styling must share the same semantic weight and role. As a heuristic (not a hard cap), reserve solid primary fills (`bg-[var(--rm-primary)]`) for 1–2 true primary CTAs per viewport/card — avoid rendering selectable lists, segmented tabs, or passive badges as solid primary buttons, and never stack duplicate competing banners/CTAs with identical prominence on the same screen (e.g., global PWA banner directly above an invite-specific install callout).
4. **Figure-Ground (Focal Clarity & Layer Separation):** Establish unmistakable separation between the primary foreground task/modal/sheet (including pinned headers/close actions), passive container surfaces, and page background (see Lens 2.2 for adjacent state-card border/surface separation). Restrain callout and badge density so alerts support rather than drown out the main workflow.
5. **Continuity (Predictable Scan Paths & Flow Alignment):** Maintain clean vertical scan lines along a shared left reading edge and uninterrupted visual/DOM progressions across lists, tables, and forms — disclosure panels must open in matching DOM order relative to their triggers (see Lens 3.3 for `344px`–`4K` wrap and overflow mechanics).
6. **Symmetry & Order (Balanced Layout & Slot Rhythm):** Align sibling columns/baselines, maintain consistent icon/label/metadata/action slot ordering across repeated rows and sibling cards, preserve consistent Create/Edit action placement, and use asymmetry intentionally only to highlight a primary focal point.
7. **Closure (Complete Boundaries & Perceived Whole):** Inline sub-flows (e.g., PIN prompts, paste-invite panels, inline 2-step confirmations) must close cleanly within their parent region with clear framing — replacing or visually binding to their triggering control rather than appearing detached or half-open.
8. **Common Fate (Coherent State Transitions & Synchronized Feedback):** Elements that expand, collapse, load, or submit together must visually bind and transition as one coherent unit — disclosure triggers stay visually anchored to their expanded body, and async transitions hold an explicit in-place loading state instead of flashing an unrelated fallback screen (see Lens 1.4 for per-action busy labels and offline roundtrips).
9. **Prägnanz (Good Figure & Simplicity):** Reduce complex screens to the simplest clear structure — avoid cramming 3–4 independent workflows into one long card, favor one clear default plus progressive disclosure (`InlineDisclosure`) over walls of always-open options, and pair a quick squint + grayscale pass with Lens 2 so grouping holds without color.

---

## Verification Commands

Always pair manual/subagent review with the automated checks:
1. `npm test -- --run src/__tests__/designAndI18nGuardrails.test.ts src/__tests__/asyncFeedbackContract.test.tsx`
2. `VITE_BASE_PATH=/rozdelmudro/ npm run build && VITE_BASE_PATH=/rozdelmudro/ npm run test:e2e:all`
3. **Live Browser Human UX & Gestalt pass *(orchestrator or standalone main chat only; text-only leaf reviewers skip this and cite supplied evidence)*:** For UI/CSS/workbench changes, follow [references/live-browser.md](references/live-browser.md) via the `browser` subagent (`Model: "flash"`) — mandatory `344×882` + `1440×900` Light sweep with verified `window.innerWidth` and `scrollWidth <= clientWidth` at every measurement, interactive traversal, zero `console.error`/`pageerror`, orchestrator screenshot inspection, and clean server teardown (plus optional `393×852`, `744×1133`, app Dark, `forced-colors`, and reduced-motion sweeps when theme/CSS changed), since automated Vitest/`axe` checks cannot catch perceptual grouping, CTA-inflation, or live workbench cascade bugs.
