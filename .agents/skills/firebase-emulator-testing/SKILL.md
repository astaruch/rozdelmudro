---
name: firebase-emulator-testing
description: >-
  Boots, seeds, and integration-tests RozdelMúdro v3 against the local Dockerized
  Firebase Emulator Suite (Auth :9099, Firestore + CEL rules :8080, Cloud Functions
  v2 Node 22 :5001, and Emulator Web UI :4000) under offline project demo-rozdelmudro
  with zero GCP credentials. Activate this skill when testing firestore.rules,
  functions/, or firebaseRepository.ts end-to-end or debugging cloud sync locally.
---

# Local Dockerized Firebase Emulator Runbook

Use this workflow to run **RozdelMúdro v3** against the real Firebase Web SDK (`src/sync/firebaseRepository.ts`), real CEL `firestore.rules`, and real compiled Node 22 Cloud Functions v2 (`functions/lib/index.js`) with **zero cloud credentials, zero `firebase login`, and 100% `127.0.0.1` loopback isolation**.

---

## 1. Architecture & Loopback Security

- **Offline Demo Project ID:** `demo-rozdelmudro` (`demo-*` prefix keeps `firebase-tools` strictly offline).
- **Read-Only Host Mount:** `docker-compose.emulator.yml` mounts the repository at `/workspace:ro` so the container never writes root-owned files or `node_modules` into your working tree (`functions` production dependencies and the Firestore/UI emulator binaries are pre-cached inside the Docker image).
- **Strict `127.0.0.1` Host Binding:**
  - `http://127.0.0.1:4000` — Firebase Emulator Web UI (inspect Auth users, Firestore `_secrets`/`trips`/`tripRequests`, and Function logs)
  - `http://127.0.0.1:4400` — Emulator Hub
  - `http://127.0.0.1:5001` — Cloud Functions v2 (`europe-west6`)
  - `http://127.0.0.1:8080` — Cloud Firestore + live `firestore.rules`
  - `http://127.0.0.1:9099` — Firebase Authentication

---

## 2. Automated Real-Emulator Integration Test (`npm run test:emulator`)

1. Start (or rebuild) the emulator container:
   ```bash
   npm run emulator:up
   ```
   *(Note: After editing `functions/src/*.ts`, re-run `npm --prefix functions run build` and `docker compose -f docker-compose.emulator.yml restart` so `/workspace/functions/lib` reloads.)*
2. Run the real-SDK + real-`firestore.rules` integration suite (`e2e-emulator/firebaseEmulator.integration.test.ts`):
   ```bash
   npm run test:emulator
   ```
3. Tear down cleanly when finished:
   ```bash
   npm run emulator:down
   ```

---

## 3. Interactive Browser Testing Against the Real Firebase Stack

1. Boot and seed synthetic accounts + starter trip + pending request:
   ```bash
   npm run emulator:up
   npm run emulator:seed
   ```
   Seeded synthetic credentials (`scripts/seed-emulator.mjs`):
   - **Platform Admin:** `admin@example.com` / `admin-bezpecne-heslo-14` *(registered in `_secrets/platformAdmin`)*
   - **Verified Member:** `user@example.com` / `member-bezpecne-heslo-14` *(member of `"Lyžovačka Tatry"` with open pending request `"Chata Orava"`)*
2. Launch Vite wired to the local Firebase Emulator (`firebaseRepository.ts` mode):
   ```bash
   npm run dev:emulator
   ```
3. Open `http://127.0.0.1:5173/` (and `http://127.0.0.1:4000/` for the Emulator Web UI):
   - Sign in as `admin@example.com` inside **`⚙ Účet`** to test live pending-request email enrichment, 2-step rejection, and approval.
   - When testing email verification (`sendEmailVerification`) for a newly linked `@example.com` user, run `npm run emulator:verify` (`scripts/verify-emulator-emails.mjs`) to confirm all pending `VERIFY_EMAIL` OOB links in one command, then refocus the app tab or click *"Už som potvrdil e-mail"*.
