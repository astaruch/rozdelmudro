/**
 * src/sync/cryptoClient.ts
 *
 * Pure Web Crypto (`crypto.subtle` + `crypto.getRandomValues`) helpers for:
 *  - 128-bit+ random IDs (`tripId`, `memberId`, `subgroupId`, `inviteSecret`)
 *  - SHA-256 hex digest (`inviteSecretHash`)
 *  - PBKDF2-SHA256 (`100_000` iterations + 128-bit random salt) 4-digit PIN hashing
 *  - Constant-time byte & hex comparison
 */

export const PIN_PBKDF2_ITERATIONS = 100_000;
const PIN_REGEX = /^\d{4}$/;

export interface HashedPinRecord {
  saltHex: string;
  hashHex: string;
  iterations: number;
}

function getWebCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is required but unavailable in this environment');
}

export function randomBytes(byteLength: number): Uint8Array<ArrayBuffer> {
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength > 1024) {
    throw new RangeError('Invalid byteLength for randomBytes');
  }
  const buf = new ArrayBuffer(byteLength);
  const view = new Uint8Array(buf);
  getWebCrypto().getRandomValues(view);
  return view;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('Invalid hexadecimal string');
  }
  const len = hex.length / 2;
  const buf = new ArrayBuffer(len);
  const out = new Uint8Array(buf);
  for (let i = 0; i < len; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let output = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++] ?? 0;
    const hasB1 = i < bytes.length;
    const b1 = hasB1 ? (bytes[i++] ?? 0) : 0;
    const hasB2 = i < bytes.length;
    const b2 = hasB2 ? (bytes[i++] ?? 0) : 0;

    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += alphabet[(triplet >> 18) & 0x3f];
    output += alphabet[(triplet >> 12) & 0x3f];
    if (hasB1) {
      output += alphabet[(triplet >> 6) & 0x3f];
    }
    if (hasB2) {
      output += alphabet[triplet & 0x3f];
    }
  }
  return output;
}

function encodeUtf8(input: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(input);
  const buf = new ArrayBuffer(encoded.byteLength);
  const copy = new Uint8Array(buf);
  copy.set(encoded);
  return copy;
}

/**
 * Generates a 128-bit (`16`-byte) random hexadecimal ID with an optional safe prefix.
 */
export function generateRandomId(prefix?: string, byteLength = 16): string {
  const hex = bytesToHex(randomBytes(byteLength));
  return prefix ? `${prefix}_${hex}` : hex;
}

/**
 * Generates a URL-safe 192-bit (`24`-byte / 32-char base64url) cryptographic invite secret.
 */
export function generateInviteSecret(): string {
  return bytesToBase64Url(randomBytes(24));
}

/**
 * Computes lowercase SHA-256 hex digest using Web Crypto `crypto.subtle.digest`.
 */
export async function sha256Hex(input: string): Promise<string> {
  const data = encodeUtf8(input);
  const digest = await getWebCrypto().subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Constant-time byte array comparison without early-exit length/value branches on matching-size secrets.
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < a.length ? (a[i] ?? 0) : 0;
    const byteB = i < b.length ? (b[i] ?? 0) : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Constant-time comparison of two hexadecimal digests.
 */
export function constantTimeEqualHex(aHex: string, bHex: string): boolean {
  if (
    typeof aHex !== 'string' ||
    typeof bHex !== 'string' ||
    aHex.length === 0 ||
    bHex.length === 0 ||
    aHex.length % 2 !== 0 ||
    bHex.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(aHex) ||
    !/^[0-9a-fA-F]+$/.test(bHex)
  ) {
    return false;
  }
  return constantTimeEqualBytes(hexToBytes(aHex.toLowerCase()), hexToBytes(bHex.toLowerCase()));
}

/**
 * Validates that a PIN is strictly a 4-digit numeric string (`0000`–`9999`).
 */
export function isValidFourDigitPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_REGEX.test(pin);
}

/**
 * Derives a 256-bit salted PBKDF2-SHA256 hash (`100_000` iterations) for a 4-digit PIN.
 */
export async function hashPinPBKDF2(
  pin: string,
  saltHex?: string,
  iterations = PIN_PBKDF2_ITERATIONS,
): Promise<HashedPinRecord> {
  if (!isValidFourDigitPin(pin)) {
    throw new Error('PIN must be exactly 4 digits (0000-9999)');
  }
  if (!Number.isSafeInteger(iterations) || iterations < 10_000) {
    throw new Error('PBKDF2 iterations must be >= 10000');
  }

  const saltBytes = saltHex ? hexToBytes(saltHex) : randomBytes(16);
  const resolvedSaltHex = bytesToHex(saltBytes);
  const subtle = getWebCrypto().subtle;

  const keyMaterial = await subtle.importKey('raw', encodeUtf8(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes,
      iterations,
    },
    keyMaterial,
    256,
  );

  return {
    saltHex: resolvedSaltHex,
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
    iterations,
  };
}

/**
 * Verifies a 4-digit PIN against a stored PBKDF2-SHA256 record using constant-time byte comparison.
 */
export async function verifyPinPBKDF2(
  pin: string,
  record: { saltHex: string; hashHex: string; iterations?: number },
): Promise<boolean> {
  if (!isValidFourDigitPin(pin)) {
    return false;
  }
  try {
    const candidate = await hashPinPBKDF2(
      pin,
      record.saltHex,
      record.iterations ?? PIN_PBKDF2_ITERATIONS,
    );
    return constantTimeEqualHex(candidate.hashHex, record.hashHex);
  } catch {
    return false;
  }
}
