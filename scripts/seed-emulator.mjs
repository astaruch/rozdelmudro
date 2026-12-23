#!/usr/bin/env node
/**
 * scripts/seed-emulator.mjs
 *
 * Resets and seeds the local Dockerized Firebase Emulator (`demo-rozdelmudro`) with:
 *   1. Platform Admin: `admin@example.com` / `admin-bezpecne-heslo-14` (registered in `_secrets/platformAdmin`)
 *   2. Starter Trip:   "Lyžovačka Tatry" (`EUR`) with a ready-to-use invite URL
 *   3. Verified Member `user@example.com` / `member-bezpecne-heslo-14` + pending request "Chata Orava"
 *
 * Uses strictly synthetic allowlisted `@example.com` accounts and loopback `127.0.0.1` endpoints.
 */
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signOut,
} from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

const PROJECT_ID = 'demo-rozdelmudro';
const REGION = 'europe-west6';
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'admin-bezpecne-heslo-14';
const MEMBER_EMAIL = 'user@example.com';
const MEMBER_PASSWORD = 'member-bezpecne-heslo-14';

async function resetEmulatorData() {
  const endpoints = [
    `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/accounts`,
  ];
  for (const url of endpoints) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(`Failed to reset emulator endpoint ${url}: HTTP ${res.status}`);
    }
  }
}

async function markEmailVerifiedInAuthEmulator(uid) {
  const res = await fetch(
    `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ localId: uid, emailVerified: true }),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to mark ${uid} emailVerified in Auth Emulator: HTTP ${res.status}`);
  }
}

async function writePlatformAdminSecretDoc(adminUid) {
  const res = await fetch(
    `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/_secrets/platformAdmin`,
    {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          adminUids: {
            arrayValue: {
              values: [{ stringValue: adminUid }],
            },
          },
        },
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to seed _secrets/platformAdmin: HTTP ${res.status}`);
  }
}

async function main() {
  await resetEmulatorData();

  const app = initializeApp({
    apiKey: 'demo-emulator-api-key',
    projectId: PROJECT_ID,
    authDomain: `${PROJECT_ID}.firebaseapp.com`,
  });
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const functions = getFunctions(app, REGION);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);

  try {
    // 1. Create & verify Platform Admin, then register UID in server-only `_secrets/platformAdmin`
    const adminCred = await createUserWithEmailAndPassword(auth, ADMIN_EMAIL, ADMIN_PASSWORD);
    const adminUid = adminCred.user.uid;
    await markEmailVerifiedInAuthEmulator(adminUid);
    await adminCred.user.getIdToken(true);
    await writePlatformAdminSecretDoc(adminUid);

    const tripGate = httpsCallable(functions, 'tripCreationGate');
    const createdRes = await tripGate({
      action: 'submit',
      name: 'Lyžovačka Tatry',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin', 'Eva'],
    });
    const seedTripId = createdRes.data.trip.id;
    const inviteSecret = createdRes.data.inviteSecret;
    if (typeof inviteSecret !== 'string' || inviteSecret.length < 16) {
      throw new Error('Expected server-generated inviteSecret from tripCreationGate');
    }

    await signOut(auth);

    // 2. Create & verify Member (`user@example.com`), join "Lyžovačka Tatry", and submit a pending request
    const memberCred = await createUserWithEmailAndPassword(auth, MEMBER_EMAIL, MEMBER_PASSWORD);
    const memberUid = memberCred.user.uid;
    await markEmailVerifiedInAuthEmulator(memberUid);
    await memberCred.user.getIdToken(true);

    const previewInvite = httpsCallable(functions, 'previewInvite');
    const previewRes = await previewInvite({ tripId: seedTripId, inviteSecret });
    const martinSlot = previewRes.data.members.find((m) => m.nickname === 'Martin');

    const joinTrip = httpsCallable(functions, 'joinTrip');
    await joinTrip({
      tripId: seedTripId,
      inviteSecret,
      memberId: martinSlot.id,
    });

    await tripGate({
      action: 'submit',
      name: 'Chata Orava',
      baseCurrency: 'EUR',
      creatorNickname: 'Martin',
      initialMemberNames: ['Eva', 'Filip'],
    });

    await signOut(auth);

    const sampleInviteUrl = `http://localhost:5173/#/t/${seedTripId}?k=${inviteSecret}`;
    console.log('\nLocal Firebase Emulator seeded (`demo-rozdelmudro`):');
    console.log(`  Platform Admin : ${ADMIN_EMAIL}  /  ${ADMIN_PASSWORD}`);
    console.log(`  Verified Member: ${MEMBER_EMAIL}   /  ${MEMBER_PASSWORD}`);
    console.log('  Pending Request: "Chata Orava" (ready to review in top-bar Admin -> Approvals)');
    console.log(`  Sample Invite  : ${sampleInviteUrl}`);
    console.log('  Emulator Web UI: http://127.0.0.1:4000\n');
  } finally {
    await deleteApp(app);
  }
}

await main();
