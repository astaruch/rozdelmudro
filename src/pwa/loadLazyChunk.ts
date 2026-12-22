/**
 * src/pwa/loadLazyChunk.ts
 *
 * Explicit wrapper around Vite dynamic `import()` calls:
 * 1. Awaits ONLY the dynamic import (never chaining `.then(encode)` inside the importer),
 *    so Vite 8's `__vitePreload` boundary cannot fold non-network encoder errors into chunk
 *    errors or swallow rejections before callers observe them.
 * 2. Defensively rejects `undefined` / invalid modules (Vite 8.4.0 resolves a prevented
 *    `vite:preloadError` to `undefined` instead of rejecting).
 * 3. Broadcasts real chunk-load failures to subscribers (e.g. `appUpdateManager`) so the app
 *    triggers an immediate background update check without ever auto-reloading.
 */

export class LazyChunkLoadError extends Error {
  readonly isLazyChunkLoadError = true;

  constructor(message = 'Failed to load application module chunk.', cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'LazyChunkLoadError';
  }
}

export function isLazyChunkLoadError(err: unknown): err is LazyChunkLoadError {
  return (
    err instanceof LazyChunkLoadError ||
    (typeof err === 'object' &&
      err !== null &&
      'isLazyChunkLoadError' in err &&
      (err as { isLazyChunkLoadError?: unknown }).isLazyChunkLoadError === true)
  );
}

type ChunkErrorListener = (err: LazyChunkLoadError) => void;
const chunkErrorListeners = new Set<ChunkErrorListener>();

export function onLazyChunkLoadError(listener: ChunkErrorListener): () => void {
  chunkErrorListeners.add(listener);
  return () => {
    chunkErrorListeners.delete(listener);
  };
}

function notifyChunkLoadError(err: LazyChunkLoadError): void {
  for (const listener of chunkErrorListeners) {
    try {
      listener(err);
    } catch {
      // Never let a listener failure mask the original chunk error
    }
  }
}

export async function loadLazyChunk<T>(
  importer: () => Promise<T>,
  validate?: (mod: T) => boolean,
): Promise<T> {
  let mod: T;
  try {
    mod = await importer();
  } catch (err: unknown) {
    const chunkErr = new LazyChunkLoadError('Failed to import lazy chunk.', err);
    notifyChunkLoadError(chunkErr);
    throw chunkErr;
  }

  if (mod == null || (validate && !validate(mod))) {
    const chunkErr = new LazyChunkLoadError('Lazy chunk resolved without expected exports.');
    notifyChunkLoadError(chunkErr);
    throw chunkErr;
  }

  return mod;
}

type IdleCapableWindow = Window & {
  requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

let paymentWarmupScheduled = false;

/**
 * Warms `src/domain/payments` (which pulls in `encoders` and `vendor-qr-payments`) once on
 * browser idle after first paint so open tabs keep QR & payment helpers resident in memory
 * even if a newer Service Worker activates while the device later goes offline.
 */
export function warmPaymentChunksOnIdle(): () => void {
  if (paymentWarmupScheduled || typeof window === 'undefined') {
    return () => {};
  }
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { connection?: { saveData?: boolean } })
    : undefined;
  if (nav?.connection?.saveData === true) {
    return () => {};
  }

  paymentWarmupScheduled = true;
  let cancelled = false;

  const runWarmup = () => {
    if (cancelled) return;
    void loadLazyChunk(
      () => import('../domain/payments'),
      (mod) => Boolean(mod && typeof mod.renderQrSvgDataUrl === 'function'),
    ).catch(() => {
      // Passive best-effort warm-up; call sites handle explicit loading/error states
    });
  };

  const win = window as IdleCapableWindow;
  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(runWarmup, { timeout: 4000 });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(id);
    };
  }

  const timer = window.setTimeout(runWarmup, 1500);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

/** Test-only reset helper for unit tests. */
export function __resetLazyChunkLoaderForTests(): void {
  paymentWarmupScheduled = false;
  chunkErrorListeners.clear();
}
