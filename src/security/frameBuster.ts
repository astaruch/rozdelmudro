/**
 * src/security/frameBuster.ts
 *
 * Static GitHub Pages cannot send `X-Frame-Options` or `CSP: frame-ancestors`
 * HTTP headers, and browsers ignore `frame-ancestors` inside `<meta>` CSP tags.
 * Running this external module prior to mounting React prevents clickjacking
 * without weakening `script-src 'self'` with `'unsafe-inline'`.
 */
export function enforceTopLevelWindow(win: Window = window, doc: Document = document): boolean {
  try {
    if (win.self !== win.top) {
      doc.documentElement.remove();
      return false;
    }
    return true;
  } catch {
    // Cross-origin access to win.top threw SecurityError -> definitely framed
    doc.documentElement.remove();
    return false;
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  enforceTopLevelWindow(window, document);
}
