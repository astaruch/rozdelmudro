# Async Feedback, Loading States & Passive Sync Rubric (`ux-review` Reference)

Companion checklist for `.agents/skills/ux-review/SKILL.md` grounded in **Apple Human Interface Guidelines (*Feedback*, *Loading*, *Progress Indicators*)** and **Nielsen Norman Group response-time thresholds (`0.1s` / `1s` / `10s`)**. Apply whenever adding or modifying async buttons, forms, confirmations, loading placeholders, or background sync indicators.

---

## 1. Latency Thresholds & Visual Feedback (NN/g + Apple HIG)

1. **`< 150ms` (Instant / Doherty threshold):**
   - Local or cache-backed non-interactive loads (hydration cards, QR generation, auto-FX fetch, header progress bar) **must not flash** a spinner below `150ms`. Gate visual spinners with `useDelayedFlag(active, ASYNC_BUSY_SHOW_DELAY_MS)` (`150ms` show delay; `300ms` min visible window on the header bar).
   - **Hard rule:** **Never** pass `useDelayedFlag(...)` (or any delayed variable) into an interactive control's `busy` prop. Interactive controls must lock immediately on the first click/keypress.
2. **`150ms – 1s+` (Perceptible cloud / async operations):**
   - Every user-initiated async mutation or network action (`Save`, `Delete`, `Restore`, `Approve`, `Reject`, `Merge`, `Discard`, `Verify`, `Refresh`, `Install`, `Sync now`) must show **immediate in-place feedback** on the triggering control via `<Button busy={...} busyLabel={...}>`, `<SelectableRow busy={...}>`, or `<InlineConfirm busy={...}>`.
   - Use concise, verb-specific, 3-locale (`sk` / `cs` / `en`) `busyLabel` copy (`Ukladám…` / `Ukládám…` / `Saving…`, `Schvaľujem…` / `Schvaluji…` / `Approving…`) — **never** bare `'…'` or raw engineering jargon.
3. **Calm reduced motion & Mild Daltonism:**
   - Under `@media (prefers-reduced-motion: reduce)`, `<SpinnerIcon />` swaps the rotating arc for a static monochrome 3-dot SVG (`.rm-spinner-dots`) instead of freezing a broken ¾ circle.
   - Busy states must never rely on color alone: pair spinner/3-dot cue + `busyLabel` (or localized `sr-only` busy fallback via `useOptionalI18n()`) + `aria-busy="true"` + `aria-disabled="true"`.

---

## 2. Focus Retention, Stable Width & Anti-Double-Tap Safety (`D2-A`)

1. **Focus retention (`aria-disabled` over native `disabled` while busy):**
   - `<Button busy>` and `<SelectableRow busy>` retain keyboard/VoiceOver focus by setting `aria-disabled="true"` (with `busy` winning over `disabled`), suppressing `click`, `Enter`, and `Space` while allowing `Tab`/`Escape` navigation.
   - **Zero duplicate self-busy `disabled` traps:** Never pass `disabled={isSaving}` alongside `busy={isSaving}` on `<Button>` or `<InlineConfirm>` — reserve `disabled` for validation guards and **sibling** actions while another action in the same group is in flight.
2. **Per-action split busy states & sibling disabling:**
   - Never share one coarse boolean across multiple peer buttons (`Accept`/`Discard`, `Check`/`Resend`, `Save`/`Clear`, `Approve`/`Reject`). Track a discriminated union (`'merge' | 'discard' | null`) or keyed `Set` (`useKeyedAsyncAction<TKey>`) so **only the clicked button spins** while mutually exclusive sibling buttons use native `disabled`.
   - Repeated list rows (`ExpensesView`, `BalancesView`, `AdminApprovalQueueCard`, `TripMembersCard`, `TripSubgroupsCard`, `NotificationInboxModal`, `HomeView`) must lock per item (via `useKeyedAsyncAction` or per-row busy ID) so independent rows never clobber each other's lock and sibling actions disable cleanly where mutually exclusive.
3. **Synchronous `useRef` re-entry locks:**
   - React state alone cannot stop same-tick double-taps or rapid `Enter` key repeats before the next render. Every async submit/mutation/navigation handler must guard re-entry with a synchronous `inFlightRef` (or `useAsyncAction` / `useKeyedAsyncAction` / `InlineConfirm` / `CopyButton`), reset in `finally`, and guard post-unmount state updates via `mountedRef`.
4. **Zero width jump & `size="icon"` parity:**
   - `<Button busy>` overlays the spinner/busyLabel via a busy-only CSS grid stack (`invisible aria-hidden="true"` ghost slot) so buttons never jump horizontally at `344px` and idle buttons never suffer width inflation.
   - `size="icon"` buttons swap the icon in-place with the centered spinner (never rendering spinner + icon side-by-side inside `44×44px`), and `<SelectableRow showChevron busy>` swaps the trailing chevron to a spinner (zero title shift).
   - Never use raw `<button type="submit">` outside `src/components/ui/`.

---

## 3. Persistent Live Regions & Draft-Safe Passive Auto-Refresh (`D4-A`, `D5-A`)

1. **Persistent pre-mounted `role="status"` containers:**
   - Keep `role="status" aria-live="polite"` containers mounted **before** dynamic loading text arrives (`TripHydrationCard`, `InviteJoinView`, `TripInviteCard`, `PaymentModal`, `FxOverridePanel`) so VoiceOver/TalkBack/NVDA announce transitions reliably. Render `role="alert"` errors as siblings, never nested inside `role="status"`.
2. **Strict passive vs. active sync separation:**
   - Background / passive refreshes (`visibilitychange`, `focus`, push refresh hints, visible single-doc trip listener) are **strictly read-only** and isolated from `isSyncing`, `trackAsyncOp`, `<HeaderAsyncProgressBar>`, `<main aria-busy>`, and `canReloadSafelyNow()`.
   - Unchanged passive probes must be **100% invisible** (zero spinner, zero toast, zero `aria-live` chatter). When a remote change actually lands, update the idle timestamp quietly outside `aria-live` and emit a single concise polite `sr-only` cue in `SyncStatusBar`.
3. **Never clobber active drafts or active QR codes:**
   - Background refreshes must never overwrite dirty form inputs (`ExpenseFormView`, `GlobalPaymentCard`, `ProfileIdentityCard`, `TripAdminCard`, `TripMySettingsCard`), bypass conflict detection (`anchorExpense` frozen at mount), swap a displayed `PaymentModal` QR code mid-scan, or unmount an active form on a passive error. Surface a calm Ocean Blue (`--rm-diff-*`) `"Updated elsewhere"` banner with an explicit `"Load latest"` / `"Refresh QR"` action instead.

---

## 4. Verification

1. `npm test -- --run src/__tests__/asyncFeedbackContract.test.tsx src/__tests__/designAndI18nGuardrails.test.ts`
2. Verify focus retention (`Tab` + `Enter`), reduced motion (`emulateMedia({ reducedMotion: 'reduce' })`), and `344px` button wrapping visually before merge.
