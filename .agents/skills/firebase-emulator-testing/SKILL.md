---
name: firebase-emulator-testing
description: >-
  Boots, seeds, and integration-tests RozdelMúdro v3 against the local Dockerized
  Firebase Emulator Suite (Auth :9099, Firestore + CEL rules :8080, Cloud Functions
  v2 Node 22 :5001, and Emulator Web UI :4000) under offline project demo-rozdelmudro
  with zero GCP credentials. Activate this skill whenever the user asks for a live
  preview needing auth, onboarding, invites, or cloud sync, a pre-created/mock group
  or invite link to test locally, iOS/PWA onboarding preview, or when testing
  firestore.rules, functions/, or firebaseRepository.ts end-to-end or debugging
  cloud sync locally.
---

# Local Dockerized Firebase Emulator Runbook (L1)

Use this workflow to run **RozdelMúdro v3** against the real Firebase Web SDK (`src/sync/firebaseRepository.ts`), real CEL `firestore.rules`, and real compiled Node 22 Cloud Functions v2 (`functions/lib/index.js`) with **zero cloud credentials, zero `firebase login`, and 100% loopback isolation**.

---

## 1. Architecture & Loopback Security

- **Offline Demo Project ID:** `demo-rozdelmudro` (`demo-*` prefix keeps `firebase-tools` strictly offline).
- **Read-Only Host Mount:** `docker-compose.emulator.yml` mounts the repository at `/workspace:ro` so the container never writes root-owned files or `node_modules` into your working tree (`functions` production dependencies and the Firestore/UI emulator binaries are pre-cached inside the Docker image).
- **Strict `127.0.0.1` Emulator Host Binding:**
  - `http://127.0.0.1:4000` — Firebase Emulator Web UI (inspect Auth users, Firestore `_secrets`/`trips`/`tripRequests`, and Function logs)
  - `http://127.0.0.1:4400` — Emulator Hub
  - `http://127.0.0.1:5001` — Cloud Functions v2 (`europe-west6`)
  - `http://127.0.0.1:8080` — Cloud Firestore + live `firestore.rules`
  - `http://127.0.0.1:9099` — Firebase Authentication
  - `127.0.0.1:9150` — Firestore Emulator WebSocket port

---

## 2. Mandatory Pre-Flight Parallel-Collision Check

Because `docker-compose.emulator.yml` uses a single fixed container name (`rozdelmudro-firebase-emulator`) and fixed loopback ports (`4000`, `4400`, `5001`, `8080`, `9099`, `9150`) — and sibling git worktrees or other chats share the same host ports (`5173`, `4173`, `4179`) — **run this check with host access (outside read-only sandboxes) BEFORE any command that boots, wipes, or stops the emulator** (`emulator:up`, `emulator:seed`, `test:emulator`, `security:all`, or `emulator:down`):

```bash
docker ps -a --format '{{.Names}} {{.Status}} {{.Label "com.docker.compose.project.working_dir"}}'
ss -ltn '( sport = :5173 or sport = :4173 or sport = :4179 or sport = :4000 or sport = :4400 or sport = :5001 or sport = :8080 or sport = :9099 or sport = :9150 )'
pgrep -af '[r]un-security-suite|[p]laywright|[v]itest|(^|[/ ])[v]ite( |$)|[f]irebase|docker [c]ompose' || true
```

- **Permission / sandbox error ≠ clear:** If `docker ps` or `ss` fails due to sandbox isolation, treat collision status as **unknown** and re-run with host access or ask the user.
- **If anything is already active** (a running or exited `rozdelmudro-firebase-emulator` container — including from another worktree shown in `working_dir` — a listener on `:5173`/`:4173`/`:4179`, or an active `run-security-suite`/`playwright`/`vitest` process): **stop and inform the user immediately** before booting, re-seeding (which wipes Auth & Firestore), running `test:emulator` (which wipes Auth & Firestore before each test), or calling `emulator:down`.

---

## 3. Automated Real-Emulator Integration Test (`npm run test:emulator`)

1. Run the Section 2 pre-flight check, then start (or rebuild) the emulator container:
   ```bash
   npm run emulator:up
   ```
   *(Note: `docker/emulator-entrypoint.sh` copies `firestore.rules`, `firestore.indexes.json`, and `functions/lib` only on container start. After editing `firestore.rules`, `firestore.indexes.json`, or `functions/src/*.ts`, rebuild functions if needed and restart/recreate the container with `docker compose -f docker-compose.emulator.yml up -d --force-recreate` so the new files reload.)*
2. Run the real-SDK + real-`firestore.rules` integration suite (`e2e-emulator/firebaseEmulator.integration.test.ts`):
   ```bash
   npm run test:emulator
   ```
3. Tear down cleanly when finished (only if this session started the emulator):
   ```bash
   npm run emulator:down
   ```

---

## 4. Interactive Browser Testing & Live Preview Cookbook

**Hard rules for agent-driven live previews:**
- **Run Section 2 pre-flight first** (warn the user if another chat, worktree, or gate is already using the emulator or port `:5173`).
- **Always seed via CLI (`npm run emulator:seed`) — NEVER create mock groups manually in the browser UI.**
- **Use `npm run dev:emulator -- --port 5173 --strictPort` and hand off `http://localhost:5173/` links:** On Linux hosts where `localhost` resolves to IPv6 `::1`, `npm run dev:emulator` binds Vite to `[::1]:5173` (so `127.0.0.1:5173` is refused), and `--strictPort` makes Vite fail fast instead of silently shifting to `:5174` while a `curl` check approves a different server on `:5173`.
- **Avoid plain `npm run preview` (`:4173`) for auth/onboarding/invite previews:** By default, `:4173` serves a local-only build (`supportsAccountLinking = false`, skipping Welcome Landing & Invite Step 1 unless `rm_local_approval_gate_v1` is seeded) and may serve a stale Service Worker precache from an older session. *(Exception: because Vite's dev server `:5173` never registers `/sw.js`, previewing Service Worker offline caching, Web Push, or Option V3 update prompts requires building with emulator env vars and serving via `vite preview` — then rebuilding cleanly before Playwright E2E.)*

### Fast 3-Step Launch (~20s once the Docker image is cached; first build takes longer)
1. **Boot & seed the emulator** (creates `admin@example.com`, `user@example.com`, starter group `"Lyžovačka Tatry"` where `Adam` is creator, `Martin` is claimed by `user@example.com`, and **`Eva`** is the open guest slot, plus pending request `"Chata Orava"`, and prints the ready-to-join invite URL):
   ```bash
   npm run emulator:up && npm run emulator:seed
   ```
   *(If `functions/lib` is already built and no `functions/src` changes occurred, `docker compose -f docker-compose.emulator.yml up -d --force-recreate && node scripts/wait-for-emulator.mjs && node scripts/seed-emulator.mjs` reloads `firestore.rules` & `functions/lib` without rebuilding the Docker image.)*
2. **Start Vite wired to the emulator** as a background server/daemon (in Antigravity, set `IsDaemon: true`):
   ```bash
   npm run dev:emulator -- --port 5173 --strictPort
   ```
3. **Verify & hand off bare clickable URLs** (confirm `curl -sf http://localhost:5173/ >/dev/null`; in chat, keep clickable URLs bare without backticks):
   - **Welcome Landing (`W1`):** http://localhost:5173/
   - **Join Pre-Created Group (`Lyžovačka Tatry` — pick `Eva` as open guest):** `http://localhost:5173/#/t/<seededTripId>?k=<seededSecret>` *(substitute exact seeded URL from `emulator:seed` as a bare clickable link in chat)*
   - **Firebase Emulator Web UI:** http://127.0.0.1:4000/

   Seeded synthetic credentials (`scripts/seed-emulator.mjs`):
   - **Platform Admin:** `admin@example.com` / `admin-bezpecne-heslo-14` *(registered in `_secrets/platformAdmin` — sign in and open top-bar **`Admin` → `Approvals` / `Flags`** to test `"Chata Orava"` email lookup, 2-step rejection/approval, and runtime `guestMode` toggles)*
   - **Verified Member:** `user@example.com` / `member-bezpecne-heslo-14` *(claims `Martin` in `"Lyžovačka Tatry"` and owns pending request `"Chata Orava"`)*
   - **Email Verification Helper:** For a newly linked `@example.com` account, run `npm run emulator:verify` (`scripts/verify-emulator-emails.mjs`), then refocus the app tab or click `"E-mail mám potvrdený — skontrolovať"` / `"I verified my email — check now"`.

### Simulating iOS Safari & Chat In-App Webviews in DevTools
- Open DevTools via **Right-click → Inspect** (`Ctrl+Shift+I`):
  - **Recommended (persists across reloads):** Toggle **Device Toolbar** (`Ctrl+Shift+M`), set mobile viewport `393×852` (or an iPhone preset with an iPhone Safari User-Agent), and reload. To also simulate WhatsApp / chat in-app webviews, open **Network conditions** (`Ctrl+Shift+P` → `Show Network conditions`) and set custom User-Agent:
    `Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/25.1`
  - **Where iOS/webview UI appears:** Because `PwaInstallBanner` is intentionally suppressed on `W1`, `Invite`, and `Account` (and pre-join iOS/webview walls are removed), verify post-join iOS/webview install surfaces on **Guest Home (`W1b`)**, inside a **joined trip**, or via **`Profil` → App Install → Visual guide**.
  - **Console globals (fallback, resets on reload):** `window.__RM_FORCE_IOS_INSTALL_GUIDE__ = true` and `window.__RM_FORCE_IN_APP_WEBVIEW__ = true` are plain globals (not React state), so trigger a click/navigation afterward to re-render. If the top banner was already dismissed in that tab, run `localStorage.removeItem('rm_pwa_install_dismissed')`, reload first, then set the flag and navigate.

### Teardown (After User Confirms Done, Before Push / Merge / `security:all`)
Keep the live preview running while the user is testing. Once the user says they are done (and before push, merge, or running `npm run security:all`), stop **only** the background dev server and emulator started by this session (`npm run emulator:down`), then confirm with:
```bash
docker ps -a --filter name=rozdelmudro --format '{{.Names}} {{.Status}}'
```
