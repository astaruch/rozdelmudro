# RozdelMúdro v3 (FinanceSplit)

**Offline-first, privacy-focused group expense splitter for trips, ski weekends, and friends — with instant QR / Revolut / TWINT settlements and zero sign-up required to join.**

- **Live App (Slovak default):** [https://astaruch.github.io/rozdelmudro/](https://astaruch.github.io/rozdelmudro/)
- **Live App (English alias):** [https://astaruch.github.io/financesplit/](https://astaruch.github.io/financesplit/)
- **Free · No ads · No account needed to join** · **Languages:** Slovak (`SK`), Czech (`CS`), English (`EN`) · **Themes:** `Light`, `Dark`, `System`
- **Try without an account:** Open either link above and tap the built-in **10-member Read-Only Demo Trip** to explore multi-currency expenses, charts, and QR settlement sheets immediately.

<p align="center">
  <img src="./docs/screenshots/00-hero-devices.webp" alt="RozdelMúdro v3 across laptop, 4K desktop monitor, folded smartphone, compact tablet, and smartphone layouts" width="100%" />
</p>

---

## How It Works

1. **Join in Two Taps (Optional Account, 3 Progressive Protection Levels):**
   A trip organizer shares a secret invite link (or QR code). Friends open the link, optionally **Sign up / Log in** (or compare options in one tap) or tap **Continue as guest**, pick their name, and start logging expenses immediately—reopening an open guest name on another phone anytime with the invite link, or adding a **4-digit PIN** / **Account** later in Trip settings for IBAN payouts, push notifications, and multi-device sync.

<p align="center">
  <img src="./docs/screenshots/02-onboarding-invite.webp" alt="Two-step trip invite onboarding showing optional account or guest entry alongside member name picker and PIN-protected profiles" width="740" />
</p>

2. **Works 100% Offline — Auto-Syncs When Mobile Data Returns:**
   Once you open a trip, the entire ledger is cached locally on your device. Add or edit expenses with inline math (`24 + 18.50 + 12`) on ski slopes, in mountain huts, or abroad with mobile data turned off — changes stay queued on your phone and **sync automatically** the moment your connection returns (with a side-by-side Conflict Review screen if two friends edited the exact same item while offline).

<p align="center">
  <img src="./docs/screenshots/01-galaxy-fold-offline-math.webp" alt="Inline math expense entry and offline ski-slope outbox mode on a folded phone" width="720" />
</p>

3. **Save Your Payment Details Once — Settle Up in One Tap (Direct Bank-to-Bank):**
   Members with a **linked Account** save their **IBAN**, **Revolut (`@username`)**, and/or **Swiss `TWINT` (`+41` phone)** once in **Profile** to reuse across all trips (guests can also save trip-local payment details after adding a **4-digit PIN** in Trip settings — strictly editable only by the profile owner). At the end of the trip, RozdelMúdro minimizes the number of transfers and generates ready-to-scan **Slovak `PAY by square`**, **Czech `QR Platba` (`SPAYD`)**, and **European `SEPA EPC` QR** codes, pre-filled **`revolut.me`** links, and **`TWINT`** quick-copy helpers *(Slovak UI shown below)*.

<p align="center">
  <img src="./docs/screenshots/05-iphone18pro-payments-qr.webp" alt="One-time payment profile setup and PAY by square QR, Revolut, and TWINT settlement modal" width="740" />
</p>

4. **Built for Real Group Trips:**
   - **iOS & Android push notifications + in-app Notification Inbox:** Install to your Home Screen to receive instant alerts for new expenses, edits, and recorded payments — review recent updates anytime from the top-bar **Notifications (`Bell`)** inbox, or send 1-tap shareable payment reminders.
   - **Optional cross-device account backup (never required):** Use the app immediately in guest mode, or optionally create a backup account / log in from **Profile** to carry trips across devices (with explicit Shared-PC merge confirmation so borrowed computers never mix guest trips).
   - **On-demand refresh & instant offline feedback:** Tap **Refresh** right next to the status bar's last-checked timestamp to check for new cloud updates immediately.
   - **Inline receipt calculator:** Type `24 + 18.50 + 12` directly into the amount field (or exact-split inputs) without switching to a calculator app.
   - **Reusable subgroups & Solo expenses:** Save `Car 1`, `Car 2`, or `Skiers` once for 1-tap participant selection, or mark personal purchases as **`Just me` (`Len ja`)** so your personal trip budget stays accurate without billing the group.
   - **Multi-currency & 4 split modes:** `EUR`, `CHF`, `CZK`, `PLN`, `HUF`, `GBP`, `USD`, and `JPY` with historical ECB exchange rates (plus manual Revolut rate override) and `Equal`, `Exact`, `Shares`, or `Percentage` splits.
   - **Spreadsheet export & full audit history:** **1-click Copy for Google Sheets** (or formula-safe `.csv` download) and a complete edit/settlement Activity History with Undo.
   - **Wide device support:** Tested across 5 responsive layouts from narrow folded phone screens and compact tablets up to laptops and 4K UHD desktops.

---

## Install on Your Phone (iOS & Android PWA) & Enable Push Notifications

RozdelMúdro is an installable **Progressive Web App (PWA)** — no App Store or Google Play download required. Adding it to your phone's Home Screen gives you:
- **Instant full-screen offline launch** (works like a native app even in airplane mode or on mountain slopes).
- **Push notifications for new expenses, edits, and settlements** (with an optional lock-screen privacy switch in **Profile** to hide currency amounts).

> [!IMPORTANT]
> - **Required on iPhone & iPad (`iOS 16.4+`):** Apple unlocks Push Notifications only after adding the app to your Home Screen and opening it from the new Home Screen icon. On **Android**, installing is also recommended so background alerts aren't delayed by browser tab power-saving.
> - **Opened the link inside WhatsApp, Messenger, Instagram, or Telegram?** In-app chat previews hide `Add to Home Screen`. Tap **`•••`** in the corner (or the Safari compass icon) and choose **Open in Safari** or **Open in Chrome** first. *(You can also open this visual guide anytime inside the app via **Profile → Step-by-step visual guide**.)*

### iPhone & iPad (`Safari` or `Chrome for iOS`)

1. Open the link in **Safari** and tap **`•••` → Share** (on classic Safari tap **Share `[↑]`** in the bottom bar; top-right on iPad or Chrome).
2. Scroll down the menu, tap **Add to Home Screen (`Pridať na plochu`)**, and tap **Add (`Pridať`)** in the top-right corner.
3. Open RozdelMúdro from your **new Home Screen icon** and turn on **Push Notifications** inside **Profile**.
   - *Opening a trip from your Home Screen icon:* Paste the original invite link from your chat message into **Open Trip via Invite Link** right at the top of the home screen (or log in if you created an account). Open guest names can be selected directly; if you locked your name with a 4-digit PIN, enter that PIN to unlock it.

<p align="center">
  <img src="./docs/screenshots/06a-pwa-ios-safari.webp" alt="Step-by-step iPhone and iPad Safari Add to Home Screen visual guide" width="760" />
</p>

### Android (`Chrome`, `Edge`, `Brave`, `Samsung Internet`)

1. Tap the green **Install App (`Nainštalovať aplikáciu`)** button on the top banner (or inside **Profile**) — **or** tap Chrome's **`⋮` three-dot menu** in the top-right corner (`≡` at the bottom-right in Samsung Internet).
2. Tap **Install app** (or **Add to Home screen**) and confirm.
3. Launch RozdelMúdro from your Home Screen and turn on **Push Notifications** inside **Profile**.

<p align="center">
  <img src="./docs/screenshots/06b-pwa-android-chrome.webp" alt="Step-by-step Android Chrome Install App visual guide" width="760" />
</p>

---

## Privacy & Fair-Use Limits

RozdelMúdro runs as a free, ad-free personal project with clear privacy boundaries and fair-use limits to keep hosting safe and predictable:

- **Privacy & 3-level protection (Guest → PIN → Account):**
  Other trip members never see your email address, and push notifications never include IBANs, phone numbers, or invite secrets (when you tap a recipient's optional `revolut.me` settlement link, the recipient's Revtag, currency, amount, and a note with your trip nickname and trip name — max 40 characters — are passed as `revolut.me` query parameters so the recipient knows who paid). Adding a **4-digit PIN** or linking an **Email/Password account** protects your expenses from edits by others, unlocks IBAN payment profiles, and activates push notifications (with a per-trip readiness checklist right inside **Profile**).
- **Instant invite joining vs. approved new trips:**
  Anyone with a friend's invite link can join a trip immediately without an account. Creating a *brand-new* trip requires being a member of at least one existing trip, linking & verifying your email (`14+` character password), and quick manual approval by the maintainer (up to `2` open requests at a time) to prevent spam.
- **Group, device & text-only caps:**
  Up to **50 members** per trip, up to **10 push-notification devices** per account, and text/math-only entries without receipt photo uploads — keeping storage tiny and syncing fast even over weak mountain reception.
- **Daily request caps (with offline fallback):**
  Daily cloud request caps protect against surprise hosting bills. Because opened trips are cached on your device, they continue working offline on your phone even if a daily cap were ever temporarily reached, syncing automatically later.

---

## History & Credits

- **v1 (Google Form + Google Sheets):** Created by **Michal Krajčovič** — original zero-friction form + spreadsheet prototype with transitive debt simplification and reusable car/apartment groups.
- **v2 ([`m-krajcovic/RozdelMudro`](https://github.com/m-krajcovic/RozdelMudro)):** Also by **Michal Krajčovič**, introducing a clean web UI, the signature green RozdelMúdro visual style, and automatic Google Sheet backend management.
- **v3 ([`astaruch/rozdelmudro`](https://github.com/astaruch/rozdelmudro)):** Standalone offline-first PWA adding uneven/percentage/share splits, inline math, historical FX, SK/CZ/SEPA QR + Revolut + TWINT settlement helpers, Web Push notifications + in-app notification inbox, optional PIN locks, and multi-trip management.

---

## Developer Guide & Technical Documentation

[![CI](https://github.com/astaruch/rozdelmudro/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/astaruch/rozdelmudro/actions/workflows/ci.yml)

- [`AGENTS.md`](./AGENTS.md) & [`CONTRIBUTING.md`](./CONTRIBUTING.md) — Engineering, zero-PII, CSS, SK/CS/EN localization, and docs-sync guardrails.
- [`docs/SPEC.md`](./docs/SPEC.md) — Complete audited product & technical specification.
- [`docs/CLOUD_SETUP.md`](./docs/CLOUD_SETUP.md) — Cloud setup, App Check, API key restrictions, quotas, maintainer bootstrap, and keyless GitHub Actions OIDC setup.
- [`docs/LIMITS_AND_SCALING.md`](./docs/LIMITS_AND_SCALING.md) — Enforced app, security, and free-tier scaling limits.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — System topology, offline Outbox state machine, security boundaries, and deterministic Hamilton split math.
- [`docs/IMPLEMENTATION_STATUS.md`](./docs/IMPLEMENTATION_STATUS.md) — Phase-by-phase build, test, and security/UX audit ledger.

```bash
# Install dependencies & start local dev server (works out of the box via local IndexedDB mode)
npm install
npm run dev

# Regenerate hardware-framed showcase & PWA guide screenshots in docs/screenshots/
npm run screenshots

# Bump root client SemVer when shipped client inputs changed (idempotent; skips docs/test/CI-only branches)
npm run version:bump

# Run PII/secret check, docs/rules sync, version guard, TypeScript, ESLint, Vitest, and Playwright E2E suite
npm run check:pii
npm run check:docs
npm run check:version
npm run typecheck
npm run lint
npm test
VITE_BASE_PATH=/rozdelmudro/ npm run build
VITE_BASE_PATH=/rozdelmudro/ npm run test:e2e:all
```

---

## License

MIT License — see [`LICENSE`](./LICENSE).
