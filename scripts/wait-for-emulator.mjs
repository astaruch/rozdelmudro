#!/usr/bin/env node
/**
 * scripts/wait-for-emulator.mjs
 *
 * Polls the loopback-bound Firebase Emulator endpoints (`:4400` Hub, `:8080` Firestore,
 * `:9099` Auth, `:5001` Functions) until all services respond cleanly.
 */

const ENDPOINTS = [
  { name: 'Emulator Hub', url: 'http://127.0.0.1:4400/emulators' },
  { name: 'Firestore (:8080)', url: 'http://127.0.0.1:8080/' },
  { name: 'Auth (:9099)', url: 'http://127.0.0.1:9099/' },
  { name: 'Functions (:5001)', url: 'http://127.0.0.1:5001/' },
];

const TIMEOUT_MS = Number(process.env.EMULATOR_WAIT_TIMEOUT_MS || 60_000);
const POLL_INTERVAL_MS = 1_000;

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    // Functions root may return 404 once Express is listening, which still proves port readiness
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}

async function areFunctionsMounted() {
  try {
    const res = await fetch(
      'http://127.0.0.1:5001/demo-rozdelmudro/europe-west6/tripCreationGate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(2_000),
      },
    );
    // Unauthenticated call returns 401/400/403 once mounted; 404 means Functions have not loaded yet
    return res.status !== 404 && res.status < 500;
  } catch {
    return false;
  }
}

async function main() {
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    const checks = await Promise.all(
      ENDPOINTS.map(async (ep) => ({ name: ep.name, ok: await isReachable(ep.url) })),
    );
    const fnMounted = await areFunctionsMounted();
    if (checks.every((c) => c.ok) && fnMounted) {
      console.log(
        'Firebase Emulators ready -> UI: http://127.0.0.1:4000 | Auth: :9099 | Firestore: :8080 | Functions (europe-west6): :5001',
      );
      return;
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  console.error(
    `Timed out after ${TIMEOUT_MS}ms waiting for Firebase Emulators on 127.0.0.1. Check 'docker compose -f docker-compose.emulator.yml logs'.`,
  );
  process.exit(1);
}

await main();
