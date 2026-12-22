/**
 * src/pwa/appVersion.ts
 *
 * Single-source diagnostics version & content-hash build ID helpers.
 * - `APP_VERSION` comes from root `package.json` via Vite/Vitest `define` (`__APP_VERSION__`).
 * - `rm-build-id` lives strictly in `<meta name="rm-build-id" content="..." />` inside `index.html`
 *   (never baked into JS bundles) so docs-only commits keep identical JS hashes while real frontend
 *   or `VITE_*` build changes produce a distinct build ID per brand.
 */

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() !== ''
    ? __APP_VERSION__.trim()
    : '0.0.0-dev';

const VALID_BUILD_ID_RE = /^[a-z0-9_-]{3,64}$/i;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const ATTR_NAME_RE = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const ATTR_CONTENT_RE = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

export function sanitizeBuildId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!VALID_BUILD_ID_RE.test(trimmed)) return null;
  return trimmed;
}

export function extractBuildIdFromHtml(html: string): string | null {
  if (typeof html !== 'string' || html.length === 0) return null;
  const matches = html.match(META_TAG_RE);
  if (!matches) return null;

  for (const tag of matches) {
    const nameMatch = ATTR_NAME_RE.exec(tag);
    const nameVal = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').trim().toLowerCase();
    if (nameVal !== 'rm-build-id') continue;
    const contentMatch = ATTR_CONTENT_RE.exec(tag);
    const contentVal = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '';
    return sanitizeBuildId(contentVal);
  }
  return null;
}

export function readRunningBuildId(doc: Document | null | undefined = typeof document !== 'undefined' ? document : null): string | null {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const meta = doc.querySelector('meta[name="rm-build-id"]');
  return sanitizeBuildId(meta?.getAttribute('content'));
}

export const RUNNING_BUILD_ID: string | null = readRunningBuildId();

export function formatAppVersionDisplay(
  version: string = APP_VERSION,
  buildId: string | null = RUNNING_BUILD_ID,
): string {
  return buildId ? `${version} (${buildId})` : version;
}
