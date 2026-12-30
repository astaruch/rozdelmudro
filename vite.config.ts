import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL('./package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.trim() !== ''
      ? parsed.version.trim()
      : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function resolveDefaultRootDir(): string {
  try {
    if (import.meta.url.startsWith('file:')) {
      return fileURLToPath(new URL('.', import.meta.url));
    }
  } catch {
    // Fall back to process.cwd() under jsdom/test environments
  }
  return process.cwd();
}

export function collectStaticBuildInputs(
  manifestConfig: unknown,
  rootDir: string = resolveDefaultRootDir(),
): Record<string, string | Buffer> {
  const inputs: Record<string, string | Buffer> = {
    'pwa-manifest.json': JSON.stringify(manifestConfig ?? {}),
  };

  try {
    inputs['src/sw.ts'] = readFileSync(join(rootDir, 'src', 'sw.ts'));
  } catch {
    // Allow synthetic callers with minimal temp directories
  }

  const publicDir = join(rootDir, 'public');
  const walkPublic = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walkPublic(fullPath);
      } else if (entry.isFile()) {
        const rel = `public/${relative(publicDir, fullPath).split('\\').join('/')}`;
        inputs[rel] = readFileSync(fullPath);
      }
    }
  };
  walkPublic(publicDir);

  return inputs;
}

export function computeBuildIdFromBundle(
  appVersion: string,
  assetFileNames: readonly string[],
  indexHtml: string,
  extraInputs: Readonly<Record<string, string | Buffer>> = {},
): string {
  const normalizedAssets = [...assetFileNames].filter((name) => name !== 'index.html').sort();
  const hasher = createHash('sha256')
    .update(appVersion)
    .update('\n')
    .update(normalizedAssets.join('\n'))
    .update('\n')
    .update(indexHtml);

  const extraKeys = Object.keys(extraInputs).sort();
  for (const key of extraKeys) {
    const val = extraInputs[key];
    if (val === undefined) continue;
    hasher.update('\n');
    hasher.update(key);
    hasher.update('\0');
    hasher.update(val);
  }

  return hasher.digest('hex').slice(0, 12);
}

function injectBuildIdMeta(html: string, buildId: string): string {
  const metaTag = `<meta name="rm-build-id" content="${buildId}" />`;
  if (/<meta\b[^>]*\bname=["']rm-build-id["'][^>]*>/i.test(html)) {
    return html.replace(/<meta\b[^>]*\bname=["']rm-build-id["'][^>]*>/i, metaTag);
  }
  if (html.includes('<meta charset="UTF-8" />')) {
    return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${metaTag}`);
  }
  return html.replace('</head>', `    ${metaTag}\n  </head>`);
}

function buildIdMetaPlugin(appVersion: string, manifestConfig: unknown): Plugin {
  return {
    name: 'rozdelmudro-build-id-meta',
    enforce: 'post',
    transformIndexHtml(html, ctx) {
      if (ctx.server) {
        return injectBuildIdMeta(html, 'dev');
      }
      return html;
    },
    generateBundle(_, bundle) {
      const indexEntry = bundle['index.html'];
      if (!indexEntry || indexEntry.type !== 'asset') {
        return;
      }
      const indexHtml =
        typeof indexEntry.source === 'string'
          ? indexEntry.source
          : Buffer.from(indexEntry.source).toString('utf8');
      const staticInputs = collectStaticBuildInputs(manifestConfig);
      const buildId = computeBuildIdFromBundle(
        appVersion,
        Object.keys(bundle),
        indexHtml,
        staticInputs,
      );
      indexEntry.source = injectBuildIdMeta(indexHtml, buildId);
    },
  };
}

function normalizeBasePath(raw: string | undefined): string {
  if (!raw || raw.trim() === '') return '/';
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);
const defaultLocale =
  process.env.VITE_DEFAULT_LOCALE || (basePath.toLowerCase().includes('financesplit') ? 'en' : 'sk');

export interface PwaAliasMeta {
  basePath: string;
  isFinanceSplit: boolean;
  defaultLocale: string;
  appName: string;
  description: string;
}

export function resolvePwaAliasMeta(
  env: Record<string, string | undefined> = process.env,
): PwaAliasMeta {
  const resolvedBasePath = normalizeBasePath(env.VITE_BASE_PATH);
  const isFinanceSplit = resolvedBasePath.toLowerCase().includes('financesplit');
  const resolvedLocale = env.VITE_DEFAULT_LOCALE?.trim() || (isFinanceSplit ? 'en' : 'sk');
  return {
    basePath: resolvedBasePath,
    isFinanceSplit,
    defaultLocale: resolvedLocale,
    appName: isFinanceSplit ? 'FinanceSplit' : 'RozdelMúdro',
    description: isFinanceSplit
      ? 'Privacy-first offline-capable group expense splitter for trips and friends.'
      : 'Rozdelenie výdavkov pre skupinu priateľov a výlety (funguje aj offline).',
  };
}

export function buildProductionCsp(
  env: Record<string, string | undefined> = process.env,
): string {
  const rawProjectId = env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const projectId = /^[a-z0-9-]+$/i.test(rawProjectId) ? rawProjectId : '';
  const rawRegion = env.VITE_FIREBASE_REGION?.trim() || 'europe-west6';
  const region = /^[a-z0-9-]+$/i.test(rawRegion) ? rawRegion : 'europe-west6';
  const recaptchaSiteKey = env.VITE_RECAPTCHA_SITE_KEY?.trim() ?? '';
  const useEmulator = env.VITE_USE_FIREBASE_EMULATOR?.trim() === 'true';

  const scriptSources = ["'self'"];
  if (recaptchaSiteKey) {
    scriptSources.push(
      'https://www.google.com/recaptcha/',
      'https://www.gstatic.com/recaptcha/',
    );
  }

  const frameSources: string[] = [];
  if (recaptchaSiteKey) {
    frameSources.push('https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/');
  }

  const connectSources = [
    "'self'",
    // Exact Firebase / FCM / App Check Google API endpoints (eliminates wildcard *.googleapis.com exfil surface)
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://firebaseinstallations.googleapis.com',
    'https://fcmregistrations.googleapis.com',
    'https://firebaseappcheck.googleapis.com',
    'https://content-firebaseappcheck.googleapis.com',
    projectId
      ? `https://${region}-${projectId}.cloudfunctions.net`
      : 'https://*.cloudfunctions.net',
    ...(recaptchaSiteKey
      ? ['https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/']
      : []),
    'https://api.frankfurter.dev',
    'https://api.frankfurter.app',
  ];
  if (useEmulator) {
    connectSources.push(
      'http://127.0.0.1:9099',
      'http://127.0.0.1:8080',
      'http://127.0.0.1:5001',
      'ws://127.0.0.1:8080',
    );
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.gstatic.com",
    "font-src 'self'",
    `connect-src ${connectSources.join(' ')}`,
    ...(frameSources.length > 0 ? [`frame-src ${frameSources.join(' ')}`] : []),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ];
  return directives.join('; ');
}

function cspPlugin(productionCsp: string, aliasMeta: PwaAliasMeta): Plugin {
  return {
    name: 'rozdelmudro-csp',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        // Rewrite synchronous public frame-buster path, html lang/default-locale, and alias title
        let transformed = html
          .replace('src="frame-buster.js"', `src="${aliasMeta.basePath}frame-buster.js"`)
          .replace(
            '<html lang="sk">',
            `<html lang="${aliasMeta.defaultLocale}" data-default-locale="${aliasMeta.defaultLocale}">`,
          );
        if (aliasMeta.isFinanceSplit) {
          transformed = transformed.replace(
            '<title>RozdelMúdro</title>',
            `<title>${aliasMeta.appName}</title>`,
          );
        }

        if (ctx.server) {
          // Dev mode: allow Vite HMR inline module preamble while still blocking unsafe-eval, plugins & base hijack
          const devCsp = "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";
          return transformed.replace(
            '<meta charset="UTF-8" />',
            `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${devCsp}" />`,
          );
        }
        return transformed.replace(
          '<meta charset="UTF-8" />',
          `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${productionCsp}" />`,
        );
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), 'VITE_');
  const mergedEnv: Record<string, string | undefined> = { ...fileEnv, ...process.env };
  const resolvedProductionCsp = buildProductionCsp(mergedEnv);
  const appVersion = readPackageVersion();
  const aliasMeta = resolvePwaAliasMeta({
    ...mergedEnv,
    VITE_BASE_PATH: mergedEnv.VITE_BASE_PATH ?? basePath,
    VITE_DEFAULT_LOCALE: mergedEnv.VITE_DEFAULT_LOCALE ?? defaultLocale,
  });
  const pwaManifest = {
    name: aliasMeta.appName,
    short_name: aliasMeta.appName,
    lang: aliasMeta.defaultLocale,
    description: aliasMeta.description,
    theme_color: '#15803D',
    background_color: '#F9FAFB',
    display: 'standalone' as const,
    start_url: aliasMeta.basePath,
    scope: aliasMeta.basePath,
    icons: [
      {
        src: 'pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: 'pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: 'favicon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };

  return {
    base: aliasMeta.basePath,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
    ...(mergedEnv.VITE_ALLOW_DOCKER_HOST === 'true'
      ? { preview: { allowedHosts: ['host.docker.internal'] } }
      : {}),
    build: {
      outDir: mergedEnv.VITE_OUT_DIR?.trim() || 'dist',
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('@firebase/messaging') || id.includes('firebase/messaging')) {
              return 'vendor-fcm';
            }
            if (id.includes('@firebase/firestore') || id.includes('firebase/firestore')) {
              return 'vendor-firestore';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/bysquare') || id.includes('node_modules/qrcode') || id.includes('node_modules/lzma1')) {
              return 'vendor-qr-payments';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      cspPlugin(resolvedProductionCsp, aliasMeta),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        // Option V3 keeps `skipWaiting()` + `clients.claim()` in `src/sw.ts` and owns SW
        // registration (`updateViaCache: 'none'`) in `src/pwa/appUpdateManager.ts` (never
        // pulling in `registerSW.js` or `virtual:pwa-register`).
        registerType: 'autoUpdate',
        injectRegister: false,
        manifest: pwaManifest,
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          // Keep production strictly at Workbox's default 2 MiB precache guard; only unminified
          // visual-coverage builds (`--minify false`) may exceed 2 MiB.
          ...(mergedEnv.VITE_VISUAL_COVERAGE_UNMINIFIED === 'true'
            ? { maximumFileSizeToCacheInBytes: 8 * 1024 * 1024 }
            : {}),
        },
      }),
      buildIdMetaPlugin(appVersion, pwaManifest),
    ],
  };
});
