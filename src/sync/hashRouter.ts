/**
 * src/sync/hashRouter.ts
 *
 * Hash deep-link router for RozdelMúdro v3:
 *  - `#/` -> Home (`Domov / Moje výlety`)
 *  - `#/t/<tripId>?k=<inviteSecret>` -> Invite Join (`Pozvánka`)
 *  - `#/t/<tripId>` -> Trip Workspace
 *  - `#/t/<tripId>/e/<expenseId>` -> Shareable Expense Permalink
 *
 * Security invariant (`docs/SPEC.md` §2):
 *  Whenever `?k=<inviteSecret>` is present in `window.location.hash` OR `window.location.search`,
 *  it is immediately stripped from the browser URL bar via `window.history.replaceState`
 *  while returning `inviteSecret` in memory to the caller so screenshots, shoulder-surfing,
 *  and copied URLs never leak the invite secret.
 */
import { isForbiddenObjectKey } from '../domain/math';
import {
  extractFeatureFlagUrlOverrides,
  formatFlagOverridesQuery,
  stripFlagParamsFromSearchParams,
  writeSessionFlagOverrides,
  type FeatureFlagOverrides,
} from '../flags';

export const PENDING_EXPENSE_SESSION_KEY = 'pendingExpenseId';
export const PENDING_EXPENSE_META_SESSION_KEY = 'rm_pending_expense';
export const PENDING_INVITE_SESSION_KEY = 'rm_pending_invite_v1';
export const INVITE_GUEST_STEP1_SESSION_KEY = 'rm_invite_guest_step1_v1';

const SAFE_ROUTE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_SECRET_REGEX = /^[A-Za-z0-9._~-]{6,256}$/;

export type ParsedHashRoute =
  | { kind: 'home' }
  | { kind: 'invite'; tripId: string; inviteSecret: string }
  | { kind: 'trip'; tripId: string }
  | { kind: 'expense'; tripId: string; expenseId: string };

export interface PendingExpenseDeepLink {
  tripId: string | null;
  expenseId: string;
}

export interface PendingInviteSession {
  tripId: string;
  inviteSecret: string;
}

export function isValidRouteEntityId(id: string | undefined | null): id is string {
  return (
    typeof id === 'string' &&
    SAFE_ROUTE_ID_REGEX.test(id) &&
    !isForbiddenObjectKey(id)
  );
}

function isValidSecretToken(secret: string | undefined | null): secret is string {
  return typeof secret === 'string' && SAFE_SECRET_REGEX.test(secret.trim());
}

function stripSecretAndFlagsFromQuery(rawSearchOrQuery: string): {
  extractedSecret: string | null;
  hadFlagParams: boolean;
  remainingQuery: string;
} {
  const cleanRaw = rawSearchOrQuery.startsWith('?')
    ? rawSearchOrQuery.slice(1)
    : rawSearchOrQuery;
  if (!cleanRaw) {
    return { extractedSecret: null, hadFlagParams: false, remainingQuery: '' };
  }
  const params = new URLSearchParams(cleanRaw);
  const extractedSecret = params.get('k');
  if (extractedSecret !== null) {
    params.delete('k');
  }
  const hadFlagParams = stripFlagParamsFromSearchParams(params);
  return {
    extractedSecret,
    hadFlagParams,
    remainingQuery: params.toString(),
  };
}

/**
 * Pure parser for hash + search strings (without mutating `history`).
 */
export function parseHashAndSearch(hash: string, search = ''): {
  route: ParsedHashRoute;
  pendingExpenseId?: string;
  hadSecretInUrl: boolean;
  hadFlagParamsInUrl: boolean;
  flagOverrides: FeatureFlagOverrides;
  sanitizedSearch: string;
  sanitizedHash: string;
} {
  const extractedFlags = extractFeatureFlagUrlOverrides(hash, search);
  const searchCheck = stripSecretAndFlagsFromQuery(search);
  const rawHashBody = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashQueryIdx = rawHashBody.indexOf('?');

  const rawHashPath = hashQueryIdx >= 0 ? rawHashBody.slice(0, hashQueryIdx) : rawHashBody;
  const rawHashQuery = hashQueryIdx >= 0 ? rawHashBody.slice(hashQueryIdx + 1) : '';
  const hashCheck = stripSecretAndFlagsFromQuery(rawHashQuery);

  const hadSecretInUrl =
    searchCheck.extractedSecret !== null || hashCheck.extractedSecret !== null;
  const hadFlagParamsInUrl =
    extractedFlags.hadFlagParamsInUrl || searchCheck.hadFlagParams || hashCheck.hadFlagParams;
  const candidateSecret = (hashCheck.extractedSecret ?? searchCheck.extractedSecret)?.trim() ?? null;

  const sanitizedSearch = searchCheck.remainingQuery ? `?${searchCheck.remainingQuery}` : '';
  const hashQuerySuffix = hashCheck.remainingQuery ? `?${hashCheck.remainingQuery}` : '';

  const segments = rawHashPath
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return '';
      }
    });

  // Match `/t/<tripId>/e/<expenseId>` or `/t/<tripId>`
  if (segments[0] === 't' && isValidRouteEntityId(segments[1])) {
    const tripId = segments[1];

    if (segments.length === 4 && segments[2] === 'e' && isValidRouteEntityId(segments[3])) {
      const expenseId = segments[3];
      const cleanHash = `#/t/${encodeURIComponent(tripId)}/e/${encodeURIComponent(expenseId)}${hashQuerySuffix}`;
      if (isValidSecretToken(candidateSecret)) {
        // Persist deep-link expense intent while stripping ?k= secret from the URL bar
        return {
          route: { kind: 'invite', tripId, inviteSecret: candidateSecret },
          pendingExpenseId: expenseId,
          hadSecretInUrl: true,
          hadFlagParamsInUrl,
          flagOverrides: extractedFlags.overrides,
          sanitizedSearch,
          sanitizedHash: `#/t/${encodeURIComponent(tripId)}${hashQuerySuffix}`,
        };
      }
      return {
        route: { kind: 'expense', tripId, expenseId },
        hadSecretInUrl,
        hadFlagParamsInUrl,
        flagOverrides: extractedFlags.overrides,
        sanitizedSearch,
        sanitizedHash: cleanHash,
      };
    }

    if (segments.length === 2) {
      const cleanTripHash = `#/t/${encodeURIComponent(tripId)}${hashQuerySuffix}`;
      if (isValidSecretToken(candidateSecret)) {
        return {
          route: { kind: 'invite', tripId, inviteSecret: candidateSecret },
          hadSecretInUrl: true,
          hadFlagParamsInUrl,
          flagOverrides: extractedFlags.overrides,
          sanitizedSearch,
          sanitizedHash: cleanTripHash,
        };
      }
      return {
        route: { kind: 'trip', tripId },
        hadSecretInUrl,
        hadFlagParamsInUrl,
        flagOverrides: extractedFlags.overrides,
        sanitizedSearch,
        sanitizedHash: cleanTripHash,
      };
    }
  }

  const fallbackHash = rawHashPath ? `#/${segments.filter(Boolean).join('/')}${hashQuerySuffix}` : '';
  const shouldSanitize = hadSecretInUrl || hadFlagParamsInUrl;
  return {
    route: { kind: 'home' },
    hadSecretInUrl,
    hadFlagParamsInUrl,
    flagOverrides: extractedFlags.overrides,
    sanitizedSearch,
    sanitizedHash: shouldSanitize ? (fallbackHash === '#/' ? '' : fallbackHash) : hash,
  };
}

/**
 * Reads `win.location`, persists any `flag_*` overrides and pending invite secret first
 * (idempotent under React `<StrictMode>`), immediately strips `?k=<inviteSecret>` and all
 * `flag_*` parameters from the URL bar via `win.history.replaceState`, and returns the parsed route.
 */
export function consumeLocationRoute(win: Window = window): ParsedHashRoute {
  const { pathname, search, hash } = win.location;
  const parsed = parseHashAndSearch(hash, search);

  if (Object.keys(parsed.flagOverrides).length > 0) {
    writeSessionFlagOverrides(parsed.flagOverrides, win.sessionStorage);
  }

  if (parsed.route.kind === 'invite') {
    savePendingInviteSession(
      parsed.route.tripId,
      parsed.route.inviteSecret,
      win.sessionStorage,
    );
    if (parsed.pendingExpenseId) {
      savePendingExpenseDeepLink(
        parsed.route.tripId,
        parsed.pendingExpenseId,
        win.sessionStorage,
      );
    }
  }

  if (parsed.hadSecretInUrl || parsed.hadFlagParamsInUrl) {
    const nextUrl = `${pathname}${parsed.sanitizedSearch}${parsed.sanitizedHash}`;
    try {
      win.history.replaceState(win.history.state, '', nextUrl);
    } catch {
      // Ignore replaceState errors in synthetic non-browser mocks
    }
  }

  return parsed.route;
}

/**
 * Persists an unjoined `{ tripId, inviteSecret }` in tab-scoped `sessionStorage` after
 * stripping `?k=` from `window.location`, so `F5` refreshes and React `<StrictMode>`
 * double-mounts keep the Group Invitation screen alive until joined, cancelled, or wiped.
 * Feature flag overrides live solely in `rm_flag_url_overrides_v1` (single source of truth).
 */
export function savePendingInviteSession(
  tripId: string,
  inviteSecret: string,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): void {
  if (!storage || !isValidRouteEntityId(tripId) || !isValidSecretToken(inviteSecret)) {
    return;
  }
  try {
    const payload: PendingInviteSession = {
      tripId,
      inviteSecret: inviteSecret.trim(),
    };
    storage.setItem(PENDING_INVITE_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}

/**
 * Reads any saved pending invite session from `sessionStorage` without clearing it.
 */
export function readPendingInviteSession(
  expectedTripId?: string,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): PendingInviteSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_INVITE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      tripId?: unknown;
      inviteSecret?: unknown;
    };
    if (
      typeof parsed.tripId === 'string' &&
      typeof parsed.inviteSecret === 'string' &&
      isValidRouteEntityId(parsed.tripId) &&
      isValidSecretToken(parsed.inviteSecret)
    ) {
      if (expectedTripId && parsed.tripId !== expectedTripId) {
        return null;
      }
      return {
        tripId: parsed.tripId,
        inviteSecret: parsed.inviteSecret.trim(),
      };
    }
  } catch {
    // Ignore malformed JSON or storage errors
  }
  return null;
}

/**
 * Clears any stashed pending invite secret from tab `sessionStorage`.
 */
export function clearPendingInviteSession(
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): void {
  if (!storage) return;
  try {
    storage.removeItem(PENDING_INVITE_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Persists `pendingExpenseId` (and `{ tripId, expenseId }` in `rm_pending_expense`) in
 * `sessionStorage` when an unjoined/unauthenticated visitor opens `#/t/<tripId>/e/<expenseId>`.
 */
export function savePendingExpenseDeepLink(
  tripId: string,
  expenseId: string,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): void {
  if (!storage || !isValidRouteEntityId(tripId) || !isValidRouteEntityId(expenseId)) {
    return;
  }
  try {
    storage.setItem(PENDING_EXPENSE_SESSION_KEY, expenseId);
    storage.setItem(PENDING_EXPENSE_META_SESSION_KEY, JSON.stringify({ tripId, expenseId }));
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}

/**
 * Reads any saved pending expense deep link from `sessionStorage` without clearing it.
 */
export function readPendingExpenseDeepLink(
  expectedTripId?: string,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): PendingExpenseDeepLink | null {
  if (!storage) return null;
  try {
    const rawMeta = storage.getItem(PENDING_EXPENSE_META_SESSION_KEY);
    if (rawMeta) {
      const parsed = JSON.parse(rawMeta) as { tripId?: unknown; expenseId?: unknown };
      if (
        typeof parsed.tripId === 'string' &&
        typeof parsed.expenseId === 'string' &&
        isValidRouteEntityId(parsed.tripId) &&
        isValidRouteEntityId(parsed.expenseId)
      ) {
        if (expectedTripId && parsed.tripId !== expectedTripId) {
          return null;
        }
        return { tripId: parsed.tripId, expenseId: parsed.expenseId };
      }
    }

    const legacyExpenseId = storage.getItem(PENDING_EXPENSE_SESSION_KEY);
    if (isValidRouteEntityId(legacyExpenseId)) {
      return { tripId: expectedTripId ?? null, expenseId: legacyExpenseId };
    }
  } catch {
    // Ignore malformed JSON or storage errors
  }
  return null;
}

/**
 * Consumes (reads and deletes) the saved `pendingExpenseId` once the user enters the target trip.
 */
export function consumePendingExpenseDeepLink(
  expectedTripId?: string,
  storage: Storage | undefined = typeof window !== 'undefined' ? window.sessionStorage : undefined,
): string | null {
  const found = readPendingExpenseDeepLink(expectedTripId, storage);
  if (!found || !storage) {
    return null;
  }
  try {
    storage.removeItem(PENDING_EXPENSE_SESSION_KEY);
    storage.removeItem(PENDING_EXPENSE_META_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
  return found.expenseId;
}

export interface BuildInviteUrlOptions {
  flagOverrides?: FeatureFlagOverrides;
  expenseId?: string;
}

/**
 * Builds a full shareable Invite Link
 * (`<origin><pathname>#/t/<tripId>[/e/<expenseId>]?k=<inviteSecret>[&flag_...=on|off]`).
 */
export function buildInviteUrl(
  tripId: string,
  inviteSecret: string,
  loc: Pick<Location, 'origin' | 'pathname'> | undefined = typeof window !== 'undefined'
    ? window.location
    : undefined,
  options?: BuildInviteUrlOptions,
): string {
  const origin = loc?.origin && loc.origin !== 'null' ? loc.origin : 'https://astaruch.github.io';
  const pathname = loc?.pathname || '/';
  const expenseSuffix = isValidRouteEntityId(options?.expenseId)
    ? `/e/${encodeURIComponent(options.expenseId)}`
    : '';
  const flagQuery = formatFlagOverridesQuery(options?.flagOverrides);
  const flagSuffix = flagQuery ? `&${flagQuery}` : '';
  return `${origin}${pathname}#/t/${encodeURIComponent(tripId)}${expenseSuffix}?k=${encodeURIComponent(inviteSecret)}${flagSuffix}`;
}

/**
 * Builds a shareable Expense Permalink (`<origin><pathname>#/t/<tripId>/e/<expenseId>`) with ZERO invite secret.
 */
export function buildExpensePermalink(
  tripId: string,
  expenseId: string,
  loc: Pick<Location, 'origin' | 'pathname'> | undefined = typeof window !== 'undefined'
    ? window.location
    : undefined,
): string {
  const origin = loc?.origin && loc.origin !== 'null' ? loc.origin : 'https://astaruch.github.io';
  const pathname = loc?.pathname || '/';
  return `${origin}${pathname}#/t/${encodeURIComponent(tripId)}/e/${encodeURIComponent(expenseId)}`;
}

let pendingAccountHashStrip = false;
let accountHashEchoCleanupScheduled = false;
let accountHashEchoFallbackTimer: ReturnType<typeof setTimeout> | null = null;

function clearAccountHashFallbackTimer(): void {
  if (accountHashEchoFallbackTimer !== null) {
    clearTimeout(accountHashEchoFallbackTimer);
    accountHashEchoFallbackTimer = null;
  }
}

/**
 * Consumes a `#/account` hash route once by stripping the hash cleanly (without leaving
 * persistent flags on `history.state` that would later block Browser Back). Sets a
 * consume-once guard so either a sibling `hashchange` listener in the same event dispatch
 * or a browser-queued macrotask `hashchange` echo from `location.hash = '#/account'`
 * ignores the stripped empty hash exactly once, and auto-disarms via a short fallback timer
 * when `history.replaceState` produces no empty-hash `hashchange` echo.
 */
export function consumeAccountHashRoute(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win) {
    return false;
  }
  const rawHashBody = win.location.hash.startsWith('#')
    ? win.location.hash.slice(1)
    : win.location.hash;
  const hashQueryIdx = rawHashBody.indexOf('?');
  const rawHashPath = hashQueryIdx >= 0 ? rawHashBody.slice(0, hashQueryIdx) : rawHashBody;
  if (rawHashPath !== '/account') {
    return false;
  }

  const extractedFlags = extractFeatureFlagUrlOverrides(win.location.hash, win.location.search);
  if (Object.keys(extractedFlags.overrides).length > 0) {
    writeSessionFlagOverrides(extractedFlags.overrides, win.sessionStorage);
  }
  const searchCheck = stripSecretAndFlagsFromQuery(win.location.search);
  const sanitizedSearch = searchCheck.remainingQuery ? `?${searchCheck.remainingQuery}` : '';

  clearAccountHashFallbackTimer();
  pendingAccountHashStrip = true;
  accountHashEchoCleanupScheduled = false;
  try {
    win.history.replaceState(
      win.history.state,
      '',
      `${win.location.pathname}${sanitizedSearch}`,
    );
  } catch {
    // Ignore replaceState errors in restricted environments
  }
  accountHashEchoFallbackTimer = setTimeout(() => {
    accountHashEchoFallbackTimer = null;
    pendingAccountHashStrip = false;
    accountHashEchoCleanupScheduled = false;
  }, 50);
  return true;
}

/**
 * Returns true if the current empty-hash `hashchange` event is the single echo of a
 * `#/account` strip, and schedules clearing the guard immediately after the current
 * synchronous event dispatch completes (so both `App` and `SyncContext` listeners see it,
 * while any subsequent Browser Back navigation is processed normally).
 */
export function consumeAccountHashStripEcho(): boolean {
  if (!pendingAccountHashStrip) {
    return false;
  }
  if (!accountHashEchoCleanupScheduled) {
    accountHashEchoCleanupScheduled = true;
    clearAccountHashFallbackTimer();
    queueMicrotask(() => {
      pendingAccountHashStrip = false;
      accountHashEchoCleanupScheduled = false;
    });
  }
  return true;
}

export function clearConsumedAccountHashGuard(): void {
  clearAccountHashFallbackTimer();
  pendingAccountHashStrip = false;
  accountHashEchoCleanupScheduled = false;
}

const KNOWN_APP_BASE_PATHS = ['/rozdelmudro/', '/financesplit/'] as const;
export type KnownAppBasePath = (typeof KNOWN_APP_BASE_PATHS)[number];

/**
 * Extracts a known RozdelMúdro / FinanceSplit base pathname (`/rozdelmudro/` or `/financesplit/`)
 * from a pasted full invite URL so Admin → Links can preserve the original brand base path.
 */
export function extractKnownBrandBasePath(rawInput: string): KnownAppBasePath | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  const stripTrailingPunct = (token: string): string => token.replace(/[.,;:!?)\]}>'"]+$/u, '');
  const urlMatches = trimmed.match(/https?:\/\/[^\s<>"']+/gi);
  if (!urlMatches) return null;
  for (const rawMatch of urlMatches) {
    const candidate = stripTrailingPunct(rawMatch);
    try {
      const parsedUrl = new URL(candidate);
      const parsed = parseHashAndSearch(parsedUrl.hash, parsedUrl.search);
      if (parsed.route.kind !== 'invite') continue;
      const normalizedPath = parsedUrl.pathname.endsWith('/')
        ? parsedUrl.pathname
        : `${parsedUrl.pathname}/`;
      for (const known of KNOWN_APP_BASE_PATHS) {
        if (normalizedPath === known) {
          return known;
        }
      }
      // Bind strictly to the first valid invite URL (same URL parsePastedInviteInput selects)
      return null;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Pure in-memory parser for user-pasted invite links or chat messages (e.g. on iOS/iPadOS
 * standalone Home Screen PWAs where Safari storage is isolated and there is no URL bar).
 * Extracts `{ tripId, inviteSecret, pendingExpenseId?, flagOverrides? }` without ever placing `?k=` into `window.location`.
 */
export function parsePastedInviteInput(rawInput: string): {
  tripId: string;
  inviteSecret: string;
  pendingExpenseId?: string;
  flagOverrides?: FeatureFlagOverrides;
} | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 4096) return null;

  const stripTrailingPunct = (token: string): string => token.replace(/[.,;:!?)\]}>'"]+$/u, '');

  const candidates: string[] = [];
  const urlMatches = trimmed.match(/https?:\/\/[^\s<>"']+/gi);
  if (urlMatches) {
    for (const match of urlMatches) {
      candidates.push(stripTrailingPunct(match));
    }
  }
  const hashMatches = trimmed.match(/#\/t\/[^\s<>"']+/gi);
  if (hashMatches) {
    for (const match of hashMatches) {
      candidates.push(stripTrailingPunct(match));
    }
  }
  candidates.push(stripTrailingPunct(trimmed));

  for (const candidate of candidates) {
    if (!candidate) continue;
    let hash: string;
    let search = '';

    if (/^https?:\/\//i.test(candidate)) {
      try {
        const parsedUrl = new URL(candidate);
        hash = parsedUrl.hash;
        search = parsedUrl.search;
      } catch {
        continue;
      }
    } else if (candidate.startsWith('#')) {
      hash = candidate;
    } else if (candidate.startsWith('/t/') || candidate.startsWith('t/')) {
      hash = candidate.startsWith('/') ? `#${candidate}` : `#/${candidate}`;
    } else {
      continue;
    }

    const parsed = parseHashAndSearch(hash, search);
    if (parsed.route.kind === 'invite') {
      const hasFlagOverrides = Object.keys(parsed.flagOverrides).length > 0;
      return {
        tripId: parsed.route.tripId,
        inviteSecret: parsed.route.inviteSecret,
        ...(parsed.pendingExpenseId ? { pendingExpenseId: parsed.pendingExpenseId } : {}),
        ...(hasFlagOverrides ? { flagOverrides: parsed.flagOverrides } : {}),
      };
    }
  }

  return null;
}

/**
 * Updates browser hash to `#/t/<tripId>` (or `#/t/<tripId>/e/<expenseId>`) cleanly via `replaceState`.
 */
export function setBrowserTripHash(
  tripId: string | null,
  expenseId?: string | null,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): void {
  clearConsumedAccountHashGuard();
  if (!win) return;
  const hashPart = !tripId
    ? '#/'
    : expenseId
      ? `#/t/${encodeURIComponent(tripId)}/e/${encodeURIComponent(expenseId)}`
      : `#/t/${encodeURIComponent(tripId)}`;
  const cleanUrl = `${win.location.pathname}${hashPart}`;
  try {
    win.history.replaceState(win.history.state, '', cleanUrl);
  } catch {
    // Ignore replaceState errors
  }
}

export function readInviteGuestStep1TripId(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): string | null {
  if (!win) return null;
  try {
    const raw = win.sessionStorage?.getItem(INVITE_GUEST_STEP1_SESSION_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveInviteGuestStep1TripId(
  tripId: string,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): void {
  if (!win || !tripId.trim()) return;
  try {
    win.sessionStorage?.setItem(INVITE_GUEST_STEP1_SESSION_KEY, tripId.trim());
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearInviteGuestStep1Session(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): void {
  if (!win) return;
  try {
    win.sessionStorage?.removeItem(INVITE_GUEST_STEP1_SESSION_KEY);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}
