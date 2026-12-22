/**
 * functions/src/crypto.ts
 *
 * Pure Node `node:crypto` helpers for server-side invite secret SHA-256 hashing,
 * 4-digit Entry PIN salted PBKDF2-SHA256 (100,000..600,000 iterations) derivation, and
 * constant-time verification (`timingSafeEqual`).
 */

import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

export const PIN_PBKDF2_ITERATIONS = 100_000;
export const MIN_PIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PIN_PBKDF2_ITERATIONS = 600_000;
export const PIN_KEYLEN_BYTES = 32;
export const PIN_SALT_BYTES = 16;
export const PIN_REGEX = /^\d{4}$/;

const SHA256_HEX_REGEX = /^[0-9a-fA-F]{64}$/;
const EVEN_HEX_MIN_16B_REGEX = /^(?:[0-9a-fA-F]{2}){16,64}$/;

/**
 * Generates a cryptographically strong 128-bit (default 16-byte) URL-safe invite secret.
 */
export function generateInviteSecret(byteLength = 16): string {
  if (!Number.isInteger(byteLength) || byteLength < 16 || byteLength > 64) {
    throw new RangeError('Invite secret byteLength must be an integer between 16 and 64.');
  }
  return randomBytes(byteLength).toString('base64url');
}

/**
 * Generates a random prefixed entity identifier (`member_...`, `act_...`).
 */
export function generateEntityId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

/**
 * Computes lowercase hex SHA-256 digest of a non-empty invite secret.
 */
export function hashInviteSecret(secret: string): string {
  if (typeof secret !== 'string' || secret.trim().length === 0) {
    throw new TypeError('Invite secret must be a non-empty string.');
  }
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/**
 * Constant-time verification of a candidate `secret` against a stored 64-char SHA-256 `expectedHex`.
 */
export function verifyInviteSecretConstantTime(secret: string, expectedHex: string): boolean {
  if (
    typeof secret !== 'string' ||
    secret.trim().length === 0 ||
    typeof expectedHex !== 'string' ||
    !SHA256_HEX_REGEX.test(expectedHex)
  ) {
    return false;
  }

  const candidateDigest = createHash('sha256').update(secret, 'utf8').digest();
  const expectedDigest = Buffer.from(expectedHex, 'hex');

  if (candidateDigest.length !== expectedDigest.length) {
    return false;
  }
  return timingSafeEqual(candidateDigest, expectedDigest);
}

export function isValidMemberPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_REGEX.test(pin);
}

export function isValidPinIterations(iterations: unknown): iterations is number {
  return (
    typeof iterations === 'number' &&
    Number.isInteger(iterations) &&
    iterations >= MIN_PIN_PBKDF2_ITERATIONS &&
    iterations <= MAX_PIN_PBKDF2_ITERATIONS
  );
}

export interface HashedMemberPin {
  saltHex: string;
  hashHex: string;
  iterations: number;
}

/**
 * Hashes a 4-digit member PIN (`/^\d{4}$/`) using `PBKDF2-HMAC-SHA256` with bounded iterations
 * (`100_000..600_000`, default `100_000`) and a 16-byte random salt (or caller-supplied valid hex salt).
 */
export function hashMemberPin(
  pin: string,
  saltHex?: string,
  iterations: number = PIN_PBKDF2_ITERATIONS,
): HashedMemberPin {
  if (!isValidMemberPin(pin)) {
    throw new RangeError('Member PIN must be exactly 4 ASCII digits (0000-9999).');
  }
  if (!isValidPinIterations(iterations)) {
    throw new RangeError(
      `PIN PBKDF2 iterations must be an integer between ${MIN_PIN_PBKDF2_ITERATIONS} and ${MAX_PIN_PBKDF2_ITERATIONS}.`,
    );
  }

  let resolvedSaltHex: string;
  if (saltHex !== undefined) {
    if (typeof saltHex !== 'string' || !EVEN_HEX_MIN_16B_REGEX.test(saltHex)) {
      throw new RangeError('Provided saltHex must be valid hex of 16 to 64 bytes.');
    }
    resolvedSaltHex = saltHex.toLowerCase();
  } else {
    resolvedSaltHex = randomBytes(PIN_SALT_BYTES).toString('hex');
  }

  const saltBuf = Buffer.from(resolvedSaltHex, 'hex');
  const derived = pbkdf2Sync(pin, saltBuf, iterations, PIN_KEYLEN_BYTES, 'sha256');

  return {
    saltHex: resolvedSaltHex,
    hashHex: derived.toString('hex'),
    iterations,
  };
}

/**
 * Constant-time verification of a 4-digit PIN against `saltHex`, `hashHex`, and optional
 * `iterations` (validated within `100_000..600_000`, defaulting to `PIN_PBKDF2_ITERATIONS`).
 */
export function verifyMemberPinConstantTime(
  pin: string,
  saltHex: string,
  hashHex: string,
  iterations?: number,
): boolean {
  const resolvedIterations = iterations ?? PIN_PBKDF2_ITERATIONS;
  if (
    !isValidMemberPin(pin) ||
    !isValidPinIterations(resolvedIterations) ||
    typeof saltHex !== 'string' ||
    !EVEN_HEX_MIN_16B_REGEX.test(saltHex) ||
    typeof hashHex !== 'string' ||
    !SHA256_HEX_REGEX.test(hashHex)
  ) {
    return false;
  }

  const saltBuf = Buffer.from(saltHex, 'hex');
  const actualBuf = pbkdf2Sync(pin, saltBuf, resolvedIterations, PIN_KEYLEN_BYTES, 'sha256');
  const expectedBuf = Buffer.from(hashHex, 'hex');

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}
