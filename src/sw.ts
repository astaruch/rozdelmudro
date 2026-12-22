/**
 * src/sw.ts
 *
 * Bundled Zero-CDN Service Worker for RozdelMúdro v3 / FinanceSplit:
 *  - Offline precaching & cache cleanup via locally bundled `workbox-precaching`
 *    (zero `importScripts`, 100% compliant with `worker-src 'self'` CSP).
 *  - Detailed-by-default Web Push (`push` event) handler with strict control/bidi scrubbing
 *    and defensive `?k=` invite-secret stripping.
 *  - Open-redirect-proof `notificationclick` deep-link router (`RM_NAVIGATE_DEEP_LINK`).
 *
 * Note: Typed via a dedicated `ServiceWorkerSelf` contract rather than `/// <reference lib="webworker" />`
 * so `tsconfig.app.json` (`DOM` lib) and `vite build` both compile cleanly with zero global clashes.
 */
import { cleanupOutdatedCaches, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { markInboxPointersReadByDeepLink, upsertInboxPointers } from './storage/inboxStore';

declare global {
  interface Window {
    __WB_MANIFEST?: Array<PrecacheEntry | string>;
  }
}

export interface SwNotificationShowOptions {
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: {
    deepLink?: string;
    tripId?: string;
    expenseId?: string;
    requestId?: string;
  };
}

export interface SwPushManager {
  getSubscription?(): Promise<unknown | null>;
}

export interface SwRegistration {
  readonly scope: string;
  readonly pushManager?: SwPushManager;
  showNotification(title: string, options?: SwNotificationShowOptions): Promise<void>;
}

export interface SwWindowClient {
  readonly url: string;
  readonly focused?: boolean;
  readonly visibilityState?: string;
  focus(): Promise<SwWindowClient>;
  postMessage(message: unknown): void;
}

export interface SwClients {
  matchAll(options?: {
    type?: 'window' | 'worker' | 'sharedworker' | 'all';
    includeUncontrolled?: boolean;
  }): Promise<SwWindowClient[]>;
  openWindow(url: string): Promise<SwWindowClient | null>;
  claim(): Promise<void>;
}

export interface SwExtendableEvent {
  waitUntil(promise: Promise<unknown>): void;
}

export interface SwPushMessageData {
  json(): unknown;
  text(): string;
}

export interface SwPushEvent extends SwExtendableEvent {
  readonly data?: SwPushMessageData | null;
}

export interface SwNotification {
  readonly data?: unknown;
  readonly tag?: string;
  close(): void;
}

export interface SwNotificationClickEvent extends SwExtendableEvent {
  readonly notification: SwNotification;
  readonly action?: string;
}

export interface SwMessageEvent {
  readonly data?: unknown;
  readonly source?: { readonly url?: string } | null;
  waitUntil?(promise: Promise<unknown>): void;
}

export interface ServiceWorkerSelf {
  __WB_MANIFEST?: Array<PrecacheEntry | string>;
  readonly registration: SwRegistration;
  readonly clients: SwClients;
  readonly location: {
    readonly origin: string;
    readonly href: string;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install', listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'activate', listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'push', listener: (event: SwPushEvent) => void): void;
  addEventListener(
    type: 'notificationclick',
    listener: (event: SwNotificationClickEvent) => void,
  ): void;
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void;
}

export const NOTIFICATION_ICON_PATH = 'pwa-192x192.png';

/**
 * Strict allowlist pattern for in-app hash deep links:
 * `#/t/<tripId>` or `#/t/<tripId>/e/<expenseId>` with zero query params and zero scheme/host.
 */
export const VALID_PUSH_DEEP_LINK_REGEX =
  /^#\/t\/([A-Za-z0-9_-]{1,128})(?:\/e\/([A-Za-z0-9_-]{1,128}))?$/;

const SAFE_ENTITY_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeEntityId(val: unknown): val is string {
  return typeof val === 'string' && SAFE_ENTITY_ID_REGEX.test(val) && !FORBIDDEN_KEYS.has(val);
}

function cleanNotificationText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return (
    raw
      .replace(/[\t\r\n]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen)
  );
}

/**
 * Validates that a candidate deep link strictly matches `#/account` or
 * `^#\/t\/[A-Za-z0-9_-]{1,128}(\/e\/[A-Za-z0-9_-]{1,128})?$` and contains no prototype keys.
 */
export function isValidNotificationDeepLink(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  if (candidate === '#/account') return true;
  const match = VALID_PUSH_DEEP_LINK_REGEX.exec(candidate);
  if (!match) return false;
  const tripId = match[1];
  const expenseId = match[2];
  if (!isSafeEntityId(tripId)) return false;
  if (expenseId !== undefined && !isSafeEntityId(expenseId)) return false;
  return true;
}

/**
 * Strips any `?k=<secret>` or query string from a candidate deep link (or same-app URL hash)
 * and returns a validated `#/account` or `#/t/<tripId>[/e/<expenseId>]` string, or `undefined` if invalid.
 */
export function sanitizePushDeepLink(
  rawDeepLink: unknown,
  fallbackTripId?: string,
  fallbackExpenseId?: string,
): string | undefined {
  if (typeof rawDeepLink === 'string' && rawDeepLink.trim().length > 0) {
    const trimmed = rawDeepLink.trim();
    let hashCandidate = '';
    if (trimmed.startsWith('#')) {
      hashCandidate = trimmed;
    } else {
      const tripHashIdx = trimmed.indexOf('#/t/');
      const accountHashIdx = trimmed.indexOf('#/account');
      if (tripHashIdx >= 0) {
        hashCandidate = trimmed.slice(tripHashIdx);
      } else if (accountHashIdx >= 0) {
        hashCandidate = trimmed.slice(accountHashIdx);
      }
    }

    if (hashCandidate) {
      const queryIdx = hashCandidate.indexOf('?');
      const withoutQuery = queryIdx >= 0 ? hashCandidate.slice(0, queryIdx) : hashCandidate;
      if (isValidNotificationDeepLink(withoutQuery)) {
        return withoutQuery;
      }
    }
  }

  if (isSafeEntityId(fallbackTripId)) {
    const built = isSafeEntityId(fallbackExpenseId)
      ? `#/t/${fallbackTripId}/e/${fallbackExpenseId}`
      : `#/t/${fallbackTripId}`;
    if (isValidNotificationDeepLink(built)) {
      return built;
    }
  }

  return undefined;
}

export interface ParsedPushNotification {
  title: string;
  options: SwNotificationShowOptions;
}

function defaultBrandTitle(scopeUrl?: string): string {
  if (typeof scopeUrl === 'string' && scopeUrl.toLowerCase().includes('financesplit')) {
    return 'FinanceSplit';
  }
  return 'RozdelMúdro';
}

function defaultNotificationBody(scopeUrl?: string): string {
  if (typeof scopeUrl === 'string' && scopeUrl.toLowerCase().includes('financesplit')) {
    return 'New trip activity';
  }
  return 'Nová aktivita vo výlete';
}

/**
 * Parses an incoming Web Push / FCM JSON payload (`notification` + `data`) into safe,
 * bounded `showNotification` arguments with zero invite-secret leakage.
 */
export function parsePushPayload(rawInput: unknown, scopeUrl?: string): ParsedPushNotification {
  const root =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};

  const fcmMsg =
    root.FCM_MSG && typeof root.FCM_MSG === 'object' && !Array.isArray(root.FCM_MSG)
      ? (root.FCM_MSG as Record<string, unknown>)
      : null;

  const notifObj =
    root.notification && typeof root.notification === 'object' && !Array.isArray(root.notification)
      ? (root.notification as Record<string, unknown>)
      : fcmMsg?.notification &&
          typeof fcmMsg.notification === 'object' &&
          !Array.isArray(fcmMsg.notification)
        ? (fcmMsg.notification as Record<string, unknown>)
        : {};

  const dataObj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : fcmMsg?.data && typeof fcmMsg.data === 'object' && !Array.isArray(fcmMsg.data)
        ? (fcmMsg.data as Record<string, unknown>)
        : {};

  const fcmOptionsObj =
    root.fcmOptions && typeof root.fcmOptions === 'object' && !Array.isArray(root.fcmOptions)
      ? (root.fcmOptions as Record<string, unknown>)
      : {};

  const tripId = isSafeEntityId(dataObj.tripId) ? dataObj.tripId : undefined;
  const expenseId = isSafeEntityId(dataObj.expenseId) ? dataObj.expenseId : undefined;
  const requestId = isSafeEntityId(dataObj.requestId) ? dataObj.requestId : undefined;
  const deepLink = sanitizePushDeepLink(
    dataObj.deepLink ?? fcmOptionsObj.link,
    tripId,
    expenseId,
  );

  const title =
    cleanNotificationText(notifObj.title ?? dataObj.title, 120) || defaultBrandTitle(scopeUrl);
  const body =
    cleanNotificationText(notifObj.body ?? dataObj.body, 280) || defaultNotificationBody(scopeUrl);

  const rawTag = cleanNotificationText(notifObj.tag ?? dataObj.tag, 128);
  const fallbackTag =
    tripId && expenseId ? `rm-${tripId}-${expenseId}` : tripId ? `rm-${tripId}` : 'rm-push';
  const tag = rawTag || fallbackTag;

  return {
    title,
    options: {
      body,
      icon: NOTIFICATION_ICON_PATH,
      badge: NOTIFICATION_ICON_PATH,
      tag,
      data: {
        ...(deepLink ? { deepLink } : {}),
        ...(tripId ? { tripId } : {}),
        ...(expenseId ? { expenseId } : {}),
        ...(requestId ? { requestId } : {}),
      },
    },
  };
}

function extractRawPushData(event: SwPushEvent): unknown {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch {
    try {
      const text = event.data.text();
      if (!text) return {};
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return { notification: { body: text } };
      }
    } catch {
      return {};
    }
  }
}

async function persistPushPointerAndNotifyClients(
  sw: Pick<ServiceWorkerSelf, 'registration'> &
    Partial<Pick<ServiceWorkerSelf, 'clients' | 'location'>>,
  parsed: ParsedPushNotification,
): Promise<void> {
  try {
    if (typeof sw.registration?.pushManager?.getSubscription === 'function') {
      const activeSub = await sw.registration.pushManager.getSubscription().catch(() => null);
      if (!activeSub) {
        return;
      }
    }

    const data = parsed.options.data ?? {};
    const deepLink = data.deepLink;
    if (!isValidNotificationDeepLink(deepLink)) {
      return;
    }

    const isAdminQueuePush = deepLink === '#/account';
    if (data.tripId && data.expenseId) {
      await upsertInboxPointers([
        {
          kind: 'expense',
          tripId: data.tripId,
          expenseId: data.expenseId,
          deepLink,
          scope: 'push',
        },
      ]);
    } else if (data.tripId && !data.expenseId) {
      await upsertInboxPointers([
        {
          kind: 'trip_approved',
          tripId: data.tripId,
          ...(data.requestId ? { requestId: data.requestId } : {}),
          deepLink,
          scope: 'push',
        },
      ]);
    }

    if (sw.clients && sw.location) {
      const origin = sw.location.origin;
      const scopeUrl = normalizeScopeUrl(sw.registration.scope, origin);
      const windowClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const safeHintTripId = !isAdminQueuePush && isSafeEntityId(data.tripId) ? data.tripId : undefined;
      for (const client of windowClients) {
        if (isWithinServiceWorkerScope(client.url, scopeUrl, origin)) {
          client.postMessage({
            type: 'RM_INBOX_UPDATED',
            ...(safeHintTripId ? { tripId: safeHintTripId } : {}),
            ...(isAdminQueuePush ? { refreshAdmin: true } : {}),
          });
        }
      }
    }
  } catch {
    // Non-fatal: never block OS Web Push display on local IndexedDB or client messaging errors
  }
}

export async function handleServiceWorkerPush(
  sw: Pick<ServiceWorkerSelf, 'registration'> &
    Partial<Pick<ServiceWorkerSelf, 'clients' | 'location'>>,
  event: SwPushEvent,
): Promise<void> {
  const rawPayload = extractRawPushData(event);
  const parsed = parsePushPayload(rawPayload, sw.registration?.scope);
  const [showOutcome] = await Promise.allSettled([
    sw.registration.showNotification(parsed.title, parsed.options),
    persistPushPointerAndNotifyClients(sw, parsed),
  ]);
  if (showOutcome.status === 'rejected') {
    throw showOutcome.reason;
  }
}

function normalizeScopeUrl(scope: string, origin: string): string {
  try {
    const parsed = new URL(scope || '/', origin);
    if (parsed.origin !== origin) {
      return `${origin}/`;
    }
    const href = parsed.href;
    return href.endsWith('/') ? href : `${href}/`;
  } catch {
    const base = origin.endsWith('/') ? origin : `${origin}/`;
    return base;
  }
}

function isSameOriginUrl(candidateUrl: string, expectedOrigin: string): boolean {
  try {
    return new URL(candidateUrl).origin === expectedOrigin;
  } catch {
    return false;
  }
}

function isWithinServiceWorkerScope(
  candidateUrl: string,
  scopeUrl: string,
  expectedOrigin: string,
): boolean {
  if (!isSameOriginUrl(candidateUrl, expectedOrigin)) {
    return false;
  }
  if (candidateUrl.startsWith(scopeUrl)) {
    return true;
  }
  const bareScopeUrl = scopeUrl.replace(/\/$/, '');
  return (
    candidateUrl === bareScopeUrl ||
    candidateUrl.startsWith(`${bareScopeUrl}?`) ||
    candidateUrl.startsWith(`${bareScopeUrl}#`)
  );
}

export async function handleServiceWorkerNotificationClick(
  sw: Pick<ServiceWorkerSelf, 'registration' | 'clients' | 'location'>,
  event: SwNotificationClickEvent,
): Promise<void> {
  event.notification.close();

  const notifData =
    event.notification.data &&
    typeof event.notification.data === 'object' &&
    !Array.isArray(event.notification.data)
      ? (event.notification.data as Record<string, unknown>)
      : {};

  const deepLink = notifData.deepLink;
  if (!isValidNotificationDeepLink(deepLink)) {
    return;
  }

  await markInboxPointersReadByDeepLink(deepLink).catch(() => undefined);

  const origin = sw.location.origin;
  const scopeUrl = normalizeScopeUrl(sw.registration.scope, origin);
  const windowClients = await sw.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });

  const sameScopeClient = windowClients.find((c) =>
    isWithinServiceWorkerScope(c.url, scopeUrl, origin),
  );

  if (sameScopeClient) {
    try {
      await sameScopeClient.focus();
    } catch {
      // Focus may fail on backgrounded mobile tabs; still deliver deep-link postMessage
    }
    sameScopeClient.postMessage({
      type: 'RM_NAVIGATE_DEEP_LINK',
      deepLink,
    });
    return;
  }

  await sw.clients.openWindow(`${scopeUrl}${deepLink}`);
}

export function attachServiceWorkerListeners(sw: ServiceWorkerSelf): void {
  sw.addEventListener('install', (event) => {
    event.waitUntil(sw.skipWaiting());
  });

  sw.addEventListener('activate', (event) => {
    event.waitUntil(sw.clients.claim());
  });

  sw.addEventListener('message', (event) => {
    const msg = event.data as { type?: unknown } | null | undefined;
    if (msg && msg.type === 'SKIP_WAITING') {
      const sourceUrl = event.source?.url;
      if (typeof sourceUrl !== 'string' || sourceUrl.length === 0) {
        return;
      }
      const origin = sw.location.origin;
      const scopeUrl = normalizeScopeUrl(sw.registration.scope, origin);
      if (!isWithinServiceWorkerScope(sourceUrl, scopeUrl, origin)) {
        return;
      }
      const skipPromise = sw.skipWaiting();
      if (typeof event.waitUntil === 'function') {
        event.waitUntil(skipPromise);
      } else {
        void skipPromise;
      }
    }
  });

  sw.addEventListener('push', (event) => {
    event.waitUntil(handleServiceWorkerPush(sw, event));
  });

  sw.addEventListener('notificationclick', (event) => {
    event.waitUntil(handleServiceWorkerNotificationClick(sw, event));
  });
}

const swSelf = globalThis as unknown as ServiceWorkerSelf;

/** Ignore all query parameters when Workbox matches precached static SPA files (`index.html` never varies server-side by query param, while `buildCleanProbeUrl` still strips `?k=`). */
export const PRECACHE_IGNORE_URL_PARAMS: RegExp[] = [/.*/];

// Workbox `injectManifest` replaces `self.__WB_MANIFEST` at build time with precache entries.
const wbManifest = self.__WB_MANIFEST;
if (Array.isArray(wbManifest)) {
  cleanupOutdatedCaches();
  precacheAndRoute(wbManifest, {
    ignoreURLParametersMatching: PRECACHE_IGNORE_URL_PARAMS,
  });
}

if (
  'ServiceWorkerGlobalScope' in globalThis ||
  (typeof swSelf.skipWaiting === 'function' && Boolean(swSelf.registration))
) {
  attachServiceWorkerListeners(swSelf);
}
