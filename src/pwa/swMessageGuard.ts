/**
 * src/pwa/swMessageGuard.ts
 *
 * Shared Service Worker message origin, controller, and `BASE_URL` scope validation
 * used by both `App.tsx` (`RM_NAVIGATE_DEEP_LINK`) and `SyncContext.tsx` (`RM_INBOX_UPDATED`).
 */
import { normalizeBaseScope } from './appUpdateManager';

export const SAFE_SW_ENTITY_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const FORBIDDEN_SW_ENTITY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeSwEntityId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    SAFE_SW_ENTITY_ID_REGEX.test(value) &&
    !FORBIDDEN_SW_ENTITY_KEYS.has(value)
  );
}

/**
 * Verifies that a Service Worker `message` event comes from the current origin,
 * the active controlling SW (when present), and a script URL inside the app's `BASE_URL` scope.
 */
export function isTrustedServiceWorkerMessageEvent(
  event: MessageEvent,
  options?: { basePath?: string },
): boolean {
  if (typeof window !== 'undefined' && event.origin && event.origin !== window.location.origin) {
    return false;
  }

  const swContainer =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker
      : undefined;

  if (swContainer?.controller && event.source && event.source !== swContainer.controller) {
    return false;
  }

  if (
    typeof window !== 'undefined' &&
    event.source &&
    typeof (event.source as ServiceWorker).scriptURL === 'string' &&
    (event.source as ServiceWorker).scriptURL.length > 0
  ) {
    try {
      const rawBase =
        options?.basePath ??
        (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
          ? import.meta.env.BASE_URL
          : '/');
      const normalizedBase = normalizeBaseScope(rawBase);
      const expectedScopeUrl = new URL(normalizedBase, window.location.origin).href;
      if (!(event.source as ServiceWorker).scriptURL.startsWith(expectedScopeUrl)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

export interface ParsedServiceWorkerInboxUpdatedMessage {
  tripId: string | null;
  refreshAdmin: boolean;
}

/**
 * Parses and validates an `RM_INBOX_UPDATED` message posted from `src/sw.ts`.
 * Strips any untrusted fields and validates optional `tripId` against `SAFE_SW_ENTITY_ID_REGEX`.
 */
export function parseServiceWorkerInboxUpdatedMessage(
  data: unknown,
): ParsedServiceWorkerInboxUpdatedMessage | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const raw = data as { type?: unknown; tripId?: unknown; refreshAdmin?: unknown };
  if (raw.type !== 'RM_INBOX_UPDATED') {
    return null;
  }
  return {
    tripId: isSafeSwEntityId(raw.tripId) ? raw.tripId : null,
    refreshAdmin: raw.refreshAdmin === true,
  };
}
