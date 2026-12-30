import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  SCREENSHOT_CAPTURED_PATTERNS,
  evaluateDocsSyncChanges,
  hasDocsImpactNoneDirective,
  hasScreenshotsImpactNoneDirective,
  isDependencyOnlyPackageJsonDiff,
  isUsesOnlyWorkflowDiff,
  selectComparisonRange,
} from '../../scripts/check-docs-sync.mjs';
import {
  ALLOWED_FEATURE_FLAG_KEYS,
  DEFAULT_BACKEND_FEATURE_FLAGS,
} from '../../functions/src/featureFlags';
import { ADMIN_FLAG_PRESENTATION } from '../components/admin/adminFlagPresentation';
import type { Locale } from '../domain/types';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAG_NAMES,
  FEATURE_FLAG_REGISTRY,
} from '../flags/registry';
import { extractFeatureFlagUrlOverrides } from '../flags/resolver';
import { ADD_MEMBERS_MODAL_STRINGS } from '../i18n/addMembersModalStrings';
import { ADMIN_FLAGS_STRINGS } from '../i18n/adminFlagsStrings';
import { formatLocalizedError } from '../i18n/errorMessages';
import { EXPENSE_FORM_STRINGS } from '../i18n/expenseFormStrings';
import { GLOSSARY } from '../i18n/glossary';
import { ONBOARDING_STRINGS } from '../i18n/onboardingStrings';
import { PAYMENT_STRINGS } from '../i18n/paymentStrings';
import { PWA_PUSH_STRINGS } from '../i18n/pwaPushStrings';
import { STATS_STRINGS } from '../i18n/statsStrings';
import { TRANSLATIONS } from '../i18n/translations';
import { UX_LAYER_STRINGS } from '../i18n/uxLayerStrings';
import { SyncEngineError, type SyncErrorCode } from '../sync/types';

const ROOT_DIR = resolve(process.cwd());

type RgbTuple = [number, number, number];

function parseHexToRgb(hex: string): RgbTuple {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0]! + clean[0]!, 16),
      Number.parseInt(clean[1]! + clean[1]!, 16),
      Number.parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  if (clean.length !== 6) {
    throw new Error(`Unsupported hex color: "${hex}"`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function srgbChannelToLinear(channel255: number): number {
  const c = channel255 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearChannelToSrgb255(linear: number): number {
  const clamped = Math.min(1, Math.max(0, linear));
  const c = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(c * 255);
}

function relativeLuminance(rgb: RgbTuple): number {
  const [r, g, b] = rgb.map(srgbChannelToLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatioRgb(a: RgbTuple, b: RgbTuple): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Machado, Oliveira & Fernandes (2009) physiologically-based CVD matrices at severity 0.6
 * (moderate-mild Protanomaly and Deuteranomaly, applied in linear RGB space).
 */
const MACHADO_PROTANOMALY_06: readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] = [
  [0.38545, 0.769005, -0.154455],
  [0.100526, 0.829802, 0.069673],
  [-0.007442, -0.02219, 1.029632],
];

const MACHADO_DEUTERANOMALY_06: readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] = [
  [0.498864, 0.674741, -0.173604],
  [0.205199, 0.754872, 0.039929],
  [-0.011131, 0.030969, 0.980162],
];

function simulateCvd(
  rgb: RgbTuple,
  matrix: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
): RgbTuple {
  const [lr, lg, lb] = rgb.map(srgbChannelToLinear) as [number, number, number];
  const sr = matrix[0][0] * lr + matrix[0][1] * lg + matrix[0][2] * lb;
  const sg = matrix[1][0] * lr + matrix[1][1] * lg + matrix[1][2] * lb;
  const sb = matrix[2][0] * lr + matrix[2][1] * lg + matrix[2][2] * lb;
  return [linearChannelToSrgb255(sr), linearChannelToSrgb255(sg), linearChannelToSrgb255(sb)];
}

function euclideanRgbDistance(a: RgbTuple, b: RgbTuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function extractThemeHexTokens(cssSource: string, themeSelector: string): Record<string, string> {
  const idx = cssSource.indexOf(themeSelector);
  if (idx < 0) {
    throw new Error(`Missing CSS selector "${themeSelector}" in src/styles/index.css`);
  }
  const openBrace = cssSource.indexOf('{', idx);
  let depth = 0;
  let endBrace = -1;
  for (let i = openBrace; i < cssSource.length; i++) {
    if (cssSource[i] === '{') depth++;
    else if (cssSource[i] === '}') {
      depth--;
      if (depth === 0) {
        endBrace = i;
        break;
      }
    }
  }
  const block = cssSource.slice(openBrace + 1, endBrace);
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/(--rm-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) {
    tokens[match[1]!] = match[2]!;
  }
  return tokens;
}

function walkFiles(dir: string, filterFn: (fullPath: string) => boolean): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'lib') {
        continue;
      }
      results.push(...walkFiles(full, filterFn));
    } else if (filterFn(full)) {
      results.push(full);
    }
  }
  return results;
}

function stripJsComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('Repository Design System, Mild Daltonism, i18n & Docs-Sync Guardrails', () => {
  it('enforces WCAG 2.2 AA text (>= 4.5:1), SC 1.4.11 interactive border (>= 3.0:1), and Mild-Daltonism contrast across Light & Dark themes', () => {
    const css = readFileSync(resolve(ROOT_DIR, 'src/styles/index.css'), 'utf8');
    const light = extractThemeHexTokens(css, ':root[data-theme="light"]');
    const dark = extractThemeHexTokens(css, ':root[data-theme="dark"]');

    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());

    const textPairs: ReadonlyArray<readonly [string, string]> = [
      ['--rm-text', '--rm-bg'],
      ['--rm-text', '--rm-surface'],
      ['--rm-text', '--rm-subtle'],
      ['--rm-text', '--rm-snow'],
      ['--rm-muted', '--rm-bg'],
      ['--rm-muted', '--rm-surface'],
      ['--rm-muted', '--rm-tab-strip'],
      ['--rm-muted', '--rm-snow'],
      ['--rm-header-fg', '--rm-header-bg'],
      ['--rm-header-fg', '--rm-header-active'],
      ['--rm-header-btn-fg', '--rm-header-btn-bg'],
      ['--rm-primary-fg', '--rm-primary'],
      ['--rm-primary-fg', '--rm-neg'],
      ['--rm-primary-text', '--rm-surface'],
      ['--rm-primary-soft-fg', '--rm-primary-soft'],
      ['--rm-pos', '--rm-surface'],
      ['--rm-neg', '--rm-surface'],
      ['--rm-neg', '--rm-neg-bg'],
      ['--rm-warn-fg', '--rm-warn-bg'],
      ['--rm-diff-fg', '--rm-diff-bg'],
      ['--rm-diff-pill-fg', '--rm-diff-pill-bg'],
      ['--rm-chart-solo-text', '--rm-surface'],
    ];

    const nonTextPairs: ReadonlyArray<readonly [string, string]> = [
      ['--rm-input-border', '--rm-surface'],
      ['--rm-input-border', '--rm-subtle'],
      ['--rm-track-border', '--rm-surface'],
      ['--rm-track-border', '--rm-track'],
      ['--rm-header-border', '--rm-header-active'],
      ['--rm-progress-fill', '--rm-progress-track'],
      ['--rm-chart-shared', '--rm-track'],
      ['--rm-chart-solo', '--rm-track'],
    ];

    for (const [themeName, palette] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      for (const [fgKey, bgKey] of textPairs) {
        const fg = parseHexToRgb(palette[fgKey]!);
        const bg = parseHexToRgb(palette[bgKey]!);
        const stdRatio = contrastRatioRgb(fg, bg);
        expect(stdRatio, `${themeName}: ${fgKey} on ${bgKey} (${stdRatio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
          4.5,
        );

        // Verify legibility holds under simulated Protanomaly 0.6 and Deuteranomaly 0.6
        const protanRatio = contrastRatioRgb(
          simulateCvd(fg, MACHADO_PROTANOMALY_06),
          simulateCvd(bg, MACHADO_PROTANOMALY_06),
        );
        const deutanRatio = contrastRatioRgb(
          simulateCvd(fg, MACHADO_DEUTERANOMALY_06),
          simulateCvd(bg, MACHADO_DEUTERANOMALY_06),
        );
        expect(
          protanRatio,
          `${themeName} Protanomaly 0.6: ${fgKey} on ${bgKey} (${protanRatio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(4.0);
        expect(
          deutanRatio,
          `${themeName} Deuteranomaly 0.6: ${fgKey} on ${bgKey} (${deutanRatio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(4.2);
      }

      for (const [borderKey, bgKey] of nonTextPairs) {
        const border = parseHexToRgb(palette[borderKey]!);
        const bg = parseHexToRgb(palette[bgKey]!);
        const ratio = contrastRatioRgb(border, bg);
        expect(
          ratio,
          `${themeName} SC 1.4.11: ${borderKey} on ${bgKey} (${ratio.toFixed(2)}:1)`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Ocean-Blue diff/solo accents must stay clearly separated from amber/red under red-green CVD
      const oceanBlue = parseHexToRgb(palette['--rm-chart-solo']!);
      const warnBorder = parseHexToRgb(palette['--rm-warn-border']!);
      const neg = parseHexToRgb(palette['--rm-neg']!);
      for (const [cvdName, matrix] of [
        ['Protanomaly 0.6', MACHADO_PROTANOMALY_06],
        ['Deuteranomaly 0.6', MACHADO_DEUTERANOMALY_06],
      ] as const) {
        expect(
          euclideanRgbDistance(simulateCvd(oceanBlue, matrix), simulateCvd(warnBorder, matrix)),
          `${themeName} ${cvdName}: --rm-chart-solo vs --rm-warn-border`,
        ).toBeGreaterThanOrEqual(80);
        expect(
          euclideanRgbDistance(simulateCvd(oceanBlue, matrix), simulateCvd(neg, matrix)),
          `${themeName} ${cvdName}: --rm-chart-solo vs --rm-neg`,
        ).toBeGreaterThanOrEqual(80);
      }
    }
  });

  it('bans decorative OS Unicode emojis in production UI source files (requiring monochrome SVGs instead)', () => {
    const prodSourceFiles = walkFiles(resolve(ROOT_DIR, 'src'), (f) => /\.(ts|tsx)$/.test(f));
    const violations: string[] = [];

    for (const filePath of prodSourceFiles) {
      const codeOnly = stripJsComments(readFileSync(filePath, 'utf8'));
      const matches = [...codeOnly.matchAll(/\p{Extended_Pictographic}/gu)];
      if (matches.length > 0) {
        const unique = [...new Set(matches.map((m) => m[0]))].join(' ');
        violations.push(`${filePath.slice(ROOT_DIR.length + 1)}: ${unique}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces complete SK / CS / EN key & function-arity parity, localized SyncErrorCode coverage, and zero Slovak calques in Czech', () => {
    const locales: readonly Locale[] = ['sk', 'cs', 'en'];
    const dictionaries: ReadonlyArray<readonly [string, Record<Locale, object>]> = [
      ['GLOSSARY', GLOSSARY],
      ['TRANSLATIONS', TRANSLATIONS],
      ['UX_LAYER_STRINGS', UX_LAYER_STRINGS],
      ['ONBOARDING_STRINGS', ONBOARDING_STRINGS],
      ['EXPENSE_FORM_STRINGS', EXPENSE_FORM_STRINGS],
      ['PAYMENT_STRINGS', PAYMENT_STRINGS],
      ['STATS_STRINGS', STATS_STRINGS],
      ['PWA_PUSH_STRINGS', PWA_PUSH_STRINGS],
      ['ADMIN_FLAGS_STRINGS', ADMIN_FLAGS_STRINGS],
      ['ADD_MEMBERS_MODAL_STRINGS', ADD_MEMBERS_MODAL_STRINGS],
    ];

    const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value);

    const inspectDictionaryRecords = (
      pathPrefix: string,
      skRecord: Record<string, unknown>,
      csRecord: Record<string, unknown>,
      enRecord: Record<string, unknown>,
    ): void => {
      const skKeys = Object.keys(skRecord).sort();
      expect(Object.keys(csRecord).sort(), `${pathPrefix}.cs keys`).toEqual(skKeys);
      expect(Object.keys(enRecord).sort(), `${pathPrefix}.en keys`).toEqual(skKeys);

      for (const key of skKeys) {
        const skVal = skRecord[key];
        const csVal = csRecord[key];
        const enVal = enRecord[key];
        const byLocale: Record<Locale, unknown> = { sk: skVal, cs: csVal, en: enVal };

        if (isPlainRecord(skVal)) {
          expect(isPlainRecord(csVal), `${pathPrefix}.cs.${key} plain object`).toBe(true);
          expect(isPlainRecord(enVal), `${pathPrefix}.en.${key} plain object`).toBe(true);
          if (isPlainRecord(csVal) && isPlainRecord(enVal)) {
            inspectDictionaryRecords(`${pathPrefix}.${key}`, skVal, csVal, enVal);
          }
          continue;
        }

        for (const loc of locales) {
          const val = byLocale[loc];
          expect(typeof val, `${pathPrefix}.${loc}.${key} type`).toBe(typeof skVal);
          if (typeof val === 'string') {
            expect(val.trim().length, `${pathPrefix}.${loc}.${key} non-empty`).toBeGreaterThan(0);
          } else if (typeof val === 'function' && typeof skVal === 'function') {
            expect(val.length, `${pathPrefix}.${loc}.${key} arity`).toBe(skVal.length);
          }
        }

        // Guard Czech strings & function-valued entries against Slovak calques ("pozvánkový", "na ploche", "hostujíc*", "spolu s osob*", "pozývac*", "zdieľ*")
        const csInspectable =
          typeof csVal === 'string'
            ? csVal.toLowerCase()
            : typeof csVal === 'function'
              ? csVal.toString().toLowerCase()
              : null;
        if (csInspectable !== null) {
          expect(csInspectable, `${pathPrefix}.cs.${key} Slovakism check`).not.toContain('pozvánkov');
          expect(
            csInspectable,
            `${pathPrefix}.cs.${key} Slovakism na ploche check`,
          ).not.toContain('na ploche');
          expect(
            csInspectable,
            `${pathPrefix}.cs.${key} Czech guest-mode phrasing check`,
          ).not.toContain('hostujíc');
          expect(
            csInspectable,
            `${pathPrefix}.cs.${key} Slovakism spolu s osobním check`,
          ).not.toContain('spolu s osobním');
          expect(csInspectable, `${pathPrefix}.cs.${key} Slovakism pozývací check`).not.toContain(
            'pozývac',
          );
          expect(csInspectable, `${pathPrefix}.cs.${key} Slovakism zdieľať check`).not.toContain(
            'zdieľ',
          );
          expect(csInspectable, `${pathPrefix}.cs.${key} Slovakism sneženie check`).not.toContain(
            'snežen',
          );
          expect(csInspectable, `${pathPrefix}.cs.${key} Slovakism vianočný check`).not.toContain(
            'vianoč',
          );
        }

        // Guard destination taxonomy across SK/CS/EN: screen destination is "Profil"/"Profile", never "v Účte"/"v Účtu"/"in Account"
        for (const loc of locales) {
          const locVal = byLocale[loc];
          const locInspectable =
            typeof locVal === 'string'
              ? locVal
              : typeof locVal === 'function'
                ? locVal.toString()
                : null;
          if (locInspectable !== null) {
            expect(
              locInspectable,
              `${pathPrefix}.${loc}.${key} must use Profil/Profile as screen destination`,
            ).not.toMatch(/v Účte|v Účtu|v sekcii Účet|v sekci Účet|\bin Account\b/i);
            expect(
              locInspectable,
              `${pathPrefix}.${loc}.${key} must never expose internal engineering jargon (L1/L2/L3, PWA, Open Guest, account_pin, protectionMode)`,
            ).not.toMatch(/\bL[123]\b|\bPWA\b|Open Guest|account_pin|protectionMode|accountOwnerUid|confirmAccountTakeover/);
          }
        }
      }
    };

    for (const [dictName, dict] of dictionaries) {
      inspectDictionaryRecords(
        dictName,
        dict.sk as Record<string, unknown>,
        dict.cs as Record<string, unknown>,
        dict.en as Record<string, unknown>,
      );
    }

    // Enforce destination taxonomy, Czechism, and Onboarding v2 canonical glossary/legacy-drift guardrails across all i18n files
    const i18nFiles = walkFiles(resolve(ROOT_DIR, 'src/i18n'), (f) => /\.ts$/.test(f));
    for (const filePath of i18nFiles) {
      const rel = filePath.slice(ROOT_DIR.length + 1);
      const code = stripJsComments(readFileSync(filePath, 'utf8'));
      expect(code, `${rel} must use Profil/Profile as screen destination`).not.toMatch(
        /v Účte|v Účtu|v sekcii Účet|v sekci Účet|\bin Account\b/i,
      );
      expect(code.toLowerCase(), `${rel} must not contain Czechism "hostujíc"`).not.toContain(
        'hostujíc',
      );
      expect(
        code.toLowerCase(),
        `${rel} must not contain Czech Slovakism "spolu s osobním"`,
      ).not.toContain('spolu s osobním');
      // Guard unified Režim hosťa / Pozvánka na výlet terminology (D1 / D7)
      expect(
        code,
        `${rel} must use "Režim hosťa" / "z režimu hosťa" (never legacy "Hosťovsk*")`,
      ).not.toMatch(/hosťovsk/i);
      expect(
        code,
        `${rel} must use "Pozvánka na výlet" (never legacy "Pozvánka do výletu/skupiny")`,
      ).not.toMatch(/pozvánk[auy]\s+do\s+(?:výletu|skupiny)/i);

      // Guard standardized EN auth terminology (D5: Log in / Sign up / Log out)
      expect(
        code,
        `${rel} must standardize EN auth on Log in / Sign up / Log out (never Sign in / Sign out / Create account)`,
      ).not.toMatch(
        /\bsign(?:ed|ing|s)?\s+(?:you\s+)?(?:in|into|out)\b|\bsign-in\b|\bsign-out\b|\bcreate\s+(?:backup\s+)?account\b/i,
      );
    }

    // Verify locked canonical per-locale glossary constants (D1 / D5 / D7) & 3-form onboarding plurals
    expect(GLOSSARY.sk.continueAsGuest).toBe('Pokračovať bez účtu');
    expect(GLOSSARY.cs.continueAsGuest).toBe('Pokračovat bez účtu');
    expect(GLOSSARY.en.continueAsGuest).toBe('Continue as guest');
    expect(GLOSSARY.sk.guestModeBadge).toBe('Režim hosťa');
    expect(GLOSSARY.cs.guestModeBadge).toBe('Režim hosta');
    expect(GLOSSARY.en.guestModeBadge).toBe('Guest mode');
    expect(GLOSSARY.sk.tripInviteEyebrow).toBe('Pozvánka na výlet');
    expect(GLOSSARY.cs.tripInviteEyebrow).toBe('Pozvánka na výlet');
    expect(GLOSSARY.en.tripInviteEyebrow).toBe('Trip invite');
    expect(GLOSSARY.en.logIn).toBe('Log in');
    expect(GLOSSARY.en.signUp).toBe('Sign up');
    expect(GLOSSARY.en.logOut).toBe('Log out');
    expect(GLOSSARY.en.openTripViaInviteTitle).toBe('Open Trip via Invite Link');
    // 3-form Slavic & EN plurals for M1 social proof and Step 1b merge consent
    expect(ONBOARDING_STRINGS.sk.socialProof(['Adam'], 0)).toBe('Vo výlete už je: Adam');
    expect(ONBOARDING_STRINGS.sk.socialProof(['Adam', 'Eva'], 0)).toBe(
      'Vo výlete už sú: Adam a Eva',
    );
    expect(ONBOARDING_STRINGS.sk.socialProof(['Adam', 'Eva'], 1)).toBe(
      'Vo výlete už sú: Adam, Eva a ešte 1 člen',
    );
    expect(ONBOARDING_STRINGS.sk.socialProof(['Adam', 'Eva'], 3)).toBe(
      'Vo výlete už sú: Adam, Eva a ešte 3 členovia',
    );
    expect(ONBOARDING_STRINGS.sk.socialProof(['Adam', 'Eva'], 5)).toBe(
      'Vo výlete už sú: Adam, Eva a ešte 5 členov',
    );
    expect(ONBOARDING_STRINGS.cs.socialProof(['Adam', 'Eva'], 3)).toBe(
      'Ve výletu už jsou: Adam, Eva a další 3 členové',
    );
    expect(ONBOARDING_STRINGS.cs.socialProof(['Adam', 'Eva'], 5)).toBe(
      'Ve výletu už jsou: Adam, Eva a dalších 5 členů',
    );
    expect(ONBOARDING_STRINGS.en.socialProof(['Adam', 'Eva'], 5)).toBe(
      'Already joined: Adam, Eva and 5 others',
    );
    // Met-length password cue uses natural character count above minimum (never "(20/14)")
    expect(UX_LAYER_STRINGS.sk.authPasswordLengthMet(20)).toBe('Dĺžka hesla je v poriadku (20 znakov)');
    expect(UX_LAYER_STRINGS.cs.authPasswordLengthMet(20)).toBe('Délka hesla je v pořádku (20 znaků)');
    expect(UX_LAYER_STRINGS.en.authPasswordLengthMet(20)).toBe(
      'Password length looks good (20 characters)',
    );
    expect(ONBOARDING_STRINGS.sk.mergeAcceptBtn(1)).toBe('Preniesť 1 výlet do môjho účtu');
    expect(ONBOARDING_STRINGS.sk.mergeAcceptBtn(3)).toBe('Preniesť 3 výlety do môjho účtu');
    expect(ONBOARDING_STRINGS.sk.mergeAcceptBtn(5)).toBe('Preniesť 5 výletov do môjho účtu');
    expect(ONBOARDING_STRINGS.cs.mergeAcceptBtn(5)).toBe('Převést 5 výletů do mého účtu');
    expect(ONBOARDING_STRINGS.en.mergeAcceptBtn(2)).toBe('Move 2 trips to my account');
    expect(ONBOARDING_STRINGS.sk.mergeBody('user@example.com', 'Taliansko 2026', 1)).toContain(
      'do výletu Taliansko 2026',
    );

    // 3-form Slavic accusative & nominative plurals for AddTripMembersModal
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.submitBtn(0)).toBe('Pridať členov');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.submitBtn(1)).toBe('Pridať 1 člena');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.submitBtn(3)).toBe('Pridať 3 členov');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.submitBtn(5)).toBe('Pridať 5 členov');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.submitBtn(0)).toBe('Přidat členy');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.submitBtn(1)).toBe('Přidat 1 člena');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.submitBtn(3)).toBe('Přidat 3 členy');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.submitBtn(5)).toBe('Přidat 5 členů');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.showMoreMembersBtn(1)).toBe('+1 ďalší');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.showMoreMembersBtn(3)).toBe('+3 ďalší');
    expect(ADD_MEMBERS_MODAL_STRINGS.sk.showMoreMembersBtn(5)).toBe('+5 ďalších');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.showMoreMembersBtn(1)).toBe('+1 další');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.showMoreMembersBtn(3)).toBe('+3 další');
    expect(ADD_MEMBERS_MODAL_STRINGS.cs.showMoreMembersBtn(5)).toBe('+5 dalších');
    expect(ADD_MEMBERS_MODAL_STRINGS.en.submitBtn(0)).toBe('Add members');
    expect(ADD_MEMBERS_MODAL_STRINGS.en.submitBtn(1)).toBe('Add 1 member');
    expect(ADD_MEMBERS_MODAL_STRINGS.en.submitBtn(3)).toBe('Add 3 members');

    const mappedCodes: readonly SyncErrorCode[] = [
      'INVALID_INVITE',
      'INVALID_PIN',
      'PIN_LOCKED_OUT',
      'MEMBER_ALREADY_CLAIMED',
      'PERMISSION_DENIED',
      'NOT_FOUND',
      'MAX_DEVICES_REACHED',
      'MAX_TRIP_MEMBERS_REACHED',
      'EMAIL_LINK_REQUIRED',
      'EMAIL_NOT_VERIFIED',
      'INVITE_MEMBERSHIP_REQUIRED',
      'TOO_MANY_PENDING_REQUESTS',
      'TRANSFER_TOKEN_EXPIRED',
      'TRANSFER_CONSENT_REQUIRED',
      'GUEST_TRIPS_UNVERIFIED',
      'GUEST_TRANSFER_TOKEN_UNAVAILABLE',
      'OUTBOX_SYNCING',
      'FLAGS_REVISION_CONFLICT',
      'SERVER_UPDATE_PENDING',
      'NETWORK_ERROR',
    ];
    for (const code of mappedCodes) {
      for (const loc of locales) {
        const msg = formatLocalizedError(
          new SyncEngineError(code, 'RAW_INTERNAL_MESSAGE'),
          loc,
          'FALLBACK_SENTINEL',
        );
        expect(msg, `${code} (${loc})`).not.toBe('RAW_INTERNAL_MESSAGE');
        expect(msg, `${code} (${loc})`).not.toBe('FALLBACK_SENTINEL');
        expect(msg.trim().length).toBeGreaterThan(5);
      }
    }

    // Revolut error matching must map Revtag validation errors cleanly without hijacking unrelated Revolut errors
    for (const loc of locales) {
      const revtagErr = formatLocalizedError(
        new Error('Invalid Revolut tag: expected 1-32 characters matching [a-zA-Z0-9._-]'),
        loc,
        'FALLBACK_SENTINEL',
      );
      expect(revtagErr, `invalidRevtag (${loc})`).not.toBe('FALLBACK_SENTINEL');

      const genericRevolutErr = formatLocalizedError(
        new Error('Constructed Revolut URL failed safety verification'),
        loc,
        'FALLBACK_SENTINEL',
      );
      expect(genericRevolutErr, `non-revtag revolut error (${loc})`).toBe('FALLBACK_SENTINEL');
    }

    // Every registered feature flag must have complete SK/CS/EN presentation metadata
    for (const name of FEATURE_FLAG_NAMES) {
      const pres = ADMIN_FLAG_PRESENTATION[name];
      expect(pres, `ADMIN_FLAG_PRESENTATION.${name}`).toBeDefined();
      for (const loc of locales) {
        const dict = ADMIN_FLAGS_STRINGS[loc];
        expect(dict[pres.shortTitleKey].trim().length, `${loc}.${pres.shortTitleKey}`).toBeGreaterThan(0);
        expect(dict[pres.flagsTitleKey].trim().length, `${loc}.${pres.flagsTitleKey}`).toBeGreaterThan(0);
        expect(dict[pres.flagsDescKey].trim().length, `${loc}.${pres.flagsDescKey}`).toBeGreaterThan(0);
        expect(dict[pres.linkCaveatKey].trim().length, `${loc}.${pres.linkCaveatKey}`).toBeGreaterThan(0);
        expect(dict[pres.confirmKey](true).trim().length, `${loc}.${pres.confirmKey}(true)`).toBeGreaterThan(5);
        expect(dict[pres.confirmKey](false).trim().length, `${loc}.${pres.confirmKey}(false)`).toBeGreaterThan(5);
      }
    }
  });

  it('enforces feature-flag registry, backend, URL-override, and Admin UI wiring parity', () => {
    const registryKeys = Object.keys(FEATURE_FLAG_REGISTRY);
    expect(registryKeys.length).toBeGreaterThan(0);
    expect([...FEATURE_FLAG_NAMES]).toEqual(registryKeys);
    expect([...ALLOWED_FEATURE_FLAG_KEYS].sort()).toEqual([...registryKeys].sort());
    expect(DEFAULT_BACKEND_FEATURE_FLAGS).toEqual(DEFAULT_FEATURE_FLAGS);
    expect(Object.keys(ADMIN_FLAG_PRESENTATION).sort()).toEqual([...registryKeys].sort());

    const seenUrlKeys = new Set<string>();
    for (const [key, def] of Object.entries(FEATURE_FLAG_REGISTRY)) {
      expect(def.name, `FEATURE_FLAG_REGISTRY.${key}.name`).toBe(key);
      expect(def.urlKey, `FEATURE_FLAG_REGISTRY.${key}.urlKey lowercase`).toMatch(
        /^flag_[a-z0-9_]+$/,
      );
      expect(seenUrlKeys.has(def.urlKey), `duplicate urlKey ${def.urlKey}`).toBe(false);
      seenUrlKeys.add(def.urlKey);
      expect(
        extractFeatureFlagUrlOverrides(`#/?${def.urlKey}=on`).overrides,
        `${key} URL override extraction`,
      ).toEqual(def.allowUrlOverride ? { [key]: true } : {});
    }

    // AdminShareLinksTab and AdminFeatureFlagsTab must stay registry-driven (zero hardcoded per-flag keys)
    const linksTabSource = readFileSync(
      resolve(ROOT_DIR, 'src/components/admin/AdminShareLinksTab.tsx'),
      'utf8',
    );
    expect(linksTabSource).toContain('FEATURE_FLAG_NAMES');
    expect(linksTabSource).toContain('FEATURE_FLAG_REGISTRY');
    expect(linksTabSource).toContain('allowUrlOverride');
    for (const [key, def] of Object.entries(FEATURE_FLAG_REGISTRY)) {
      expect(linksTabSource, `AdminShareLinksTab must not hardcode ${key}`).not.toContain(key);
      expect(linksTabSource, `AdminShareLinksTab must not hardcode ${def.urlKey}`).not.toContain(
        def.urlKey,
      );
    }

    const flagsTabSource = readFileSync(
      resolve(ROOT_DIR, 'src/components/admin/AdminFeatureFlagsTab.tsx'),
      'utf8',
    );
    expect(flagsTabSource).toContain('FEATURE_FLAG_NAMES');
    expect(flagsTabSource).toContain('ADMIN_FLAG_PRESENTATION');
    for (const [key, def] of Object.entries(FEATURE_FLAG_REGISTRY)) {
      expect(flagsTabSource, `AdminFeatureFlagsTab must not hardcode ${key}`).not.toContain(key);
      expect(flagsTabSource, `AdminFeatureFlagsTab must not hardcode ${def.urlKey}`).not.toContain(
        def.urlKey,
      );
    }
  });

  it('verifies AGENTS.md, CLAUDE.md, CONTRIBUTING.md, and .agents/skills frontmatter & size budgets', () => {
    const agentsStat = statSync(resolve(ROOT_DIR, 'AGENTS.md'));
    expect(agentsStat.size).toBeGreaterThan(1000);
    // Antigravity per-file rule cap is 24,000 bytes
    expect(agentsStat.size).toBeLessThan(24_000);

    const agentsMd = readFileSync(resolve(ROOT_DIR, 'AGENTS.md'), 'utf8');
    const claudeMd = readFileSync(resolve(ROOT_DIR, 'CLAUDE.md'), 'utf8');
    expect(claudeMd).toContain('@AGENTS.md');
    expect(claudeMd).not.toContain('security-billing-audit');

    const contributingMd = readFileSync(resolve(ROOT_DIR, 'CONTRIBUTING.md'), 'utf8');
    expect(contributingMd).toContain('npm run check:pii');
    expect(contributingMd).toContain('npm run check:docs');
    for (const retiredSkill of ['security-billing-audit', 'ux-daltonism-review']) {
      expect(claudeMd).not.toContain(retiredSkill);
      expect(contributingMd).not.toContain(retiredSkill);
      expect(agentsMd).not.toContain(retiredSkill);
    }

    const skillsRoot = resolve(ROOT_DIR, '.agents/skills');
    const discoveredSkills = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const requiredSkill of [
      'pre-merge-gate',
      'ux-review',
      'backend-cloud-ops-security-audit',
      'firebase-emulator-testing',
      'dual-model-cold-audit',
    ]) {
      expect(discoveredSkills).toContain(requiredSkill);
    }

    // Helper: recursively collect all Markdown files inside a skill directory
    const collectMarkdownFiles = (dirPath: string): string[] => {
      const results: string[] = [];
      for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
        const fullPath = resolve(dirPath, entry.name);
        if (entry.isDirectory()) {
          results.push(...collectMarkdownFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          results.push(fullPath);
        }
      }
      return results;
    };

    const MAX_SKILL_MD_BYTES = 16_000;
    const allSkillMarkdownFiles: string[] = [];

    for (const skillName of discoveredSkills) {
      // Prevent orphan skills: every discovered skill folder must be referenced in AGENTS.md
      expect(
        agentsMd,
        `Orphan skill ".agents/skills/${skillName}" is not referenced in AGENTS.md`,
      ).toContain(skillName);

      const skillDir = resolve(skillsRoot, skillName);
      const skillPath = resolve(skillDir, 'SKILL.md');
      const skillStat = statSync(skillPath);
      // Size budget tripwire: split bulky L0 rubrics into `references/*.md` once SKILL.md exceeds 16 KB
      expect(
        skillStat.size,
        `${skillName}/SKILL.md (${skillStat.size} B) exceeds ${MAX_SKILL_MD_BYTES} B cap — split bulky sections into references/*.md`,
      ).toBeLessThan(MAX_SKILL_MD_BYTES);

      const content = readFileSync(skillPath, 'utf8');
      expect(content.startsWith('---\n'), `${skillName}/SKILL.md must start with YAML frontmatter`).toBe(true);
      expect(content).toContain(`name: ${skillName}`);
      expect(content).toContain('description:');
      for (const retiredSkill of ['security-billing-audit', 'ux-daltonism-review']) {
        expect(
          content,
          `${skillName}/SKILL.md still references retired skill "${retiredSkill}"`,
        ).not.toContain(retiredSkill);
      }

      if (skillName === 'ux-review') {
        for (const gestaltPrinciple of [
          '**Common Region',
          '**Proximity',
          '**Similarity',
          '**Figure-Ground',
          '**Continuity',
          '**Symmetry & Order',
          '**Closure',
          '**Common Fate',
          '**Prägnanz',
        ]) {
          expect(
            content,
            `ux-review/SKILL.md Lens 6 is missing Gestalt principle check "${gestaltPrinciple}"`,
          ).toContain(gestaltPrinciple);
        }
      }

      const skillMdFiles = collectMarkdownFiles(skillDir);
      allSkillMarkdownFiles.push(...skillMdFiles);

      // If a skill uses `references/*.md`, verify every reference file is linked from SKILL.md (no orphan refs)
      const refsDir = resolve(skillDir, 'references');
      if (existsSync(refsDir)) {
        for (const refFile of collectMarkdownFiles(refsDir)) {
          const relFromSkill = refFile.slice(skillDir.length + 1).replace(/\\/g, '/');
          expect(
            content,
            `${skillName}/SKILL.md does not link reference file "${relFromSkill}"`,
          ).toContain(relFromSkill);
        }
      }
    }

    // Ensure every `.agents/skills/<name>` dir, `.agents/skills/<name>/references/<file>` path, and brace-expanded `references/{a,b}.md` list resolves on disk
    const expandBraceSegment = (segment: string): string[] => {
      const m = segment.match(/^([^{]*)\{([^{}]+)\}(.*)$/);
      if (!m) return [segment];
      const [, prefix, body, suffix] = m;
      return body!
        .split(',')
        .map((part) => `${prefix!}${part.trim()}${suffix!}`)
        .filter(Boolean);
    };

    const allDocsToScanForSkillPaths: Array<[string, string]> = [
      ['AGENTS.md', agentsMd],
      ['CLAUDE.md', claudeMd],
      ['CONTRIBUTING.md', contributingMd],
      ...allSkillMarkdownFiles.map((mdPath): [string, string] => [
        mdPath.slice(ROOT_DIR.length + 1),
        readFileSync(mdPath, 'utf8'),
      ]),
    ];
    for (const [docName, docText] of allDocsToScanForSkillPaths) {
      for (const m of docText.matchAll(/\.agents\/skills\/([^\s/`'")\],;*<>#?]+)/g)) {
        const refSkill = m[1]!.replace(/\.+$/, '');
        if (!refSkill || /[{}<>*]/.test(refSkill)) continue;
        expect(
          discoveredSkills,
          `${docName} references missing skill ".agents/skills/${refSkill}"`,
        ).toContain(refSkill);
      }
      for (const m of docText.matchAll(
        /\.agents\/skills\/([A-Za-z0-9._-]+)\/references\/((?:\{[A-Za-z0-9._,-]+\}[A-Za-z0-9._/-]*|[A-Za-z0-9._/-]+))(?=$|[\s`'")\],;:#?])/g,
      )) {
        const skillName = m[1]!;
        const rawRef = m[2]!.replace(/\.+$/, '');
        for (const expanded of expandBraceSegment(rawRef)) {
          const refRelPath = `.agents/skills/${skillName}/references/${expanded}`;
          expect(
            existsSync(resolve(ROOT_DIR, refRelPath)),
            `${docName} references missing skill reference "${refRelPath}"`,
          ).toBe(true);
        }
      }
      for (const m of docText.matchAll(
        /(?<![A-Za-z0-9._/-])references\/(\{[A-Za-z0-9._,-]+\}\.[A-Za-z0-9_-]+)(?=$|[\s`'")\],;:#?])/g,
      )) {
        const rawBrace = m[1]!;
        for (const expanded of expandBraceSegment(rawBrace)) {
          const existsInAnySkill = discoveredSkills.some((skillName) =>
            existsSync(resolve(skillsRoot, skillName, 'references', expanded)),
          );
          expect(
            existsInAnySkill,
            `${docName} references missing brace-expanded skill reference "references/${expanded}"`,
          ).toBe(true);
        }
      }
    }

    // Ensure every relative Markdown link in root governance docs and `.agents/skills/**/*.md` resolves on disk
    const markdownFilesToCheck = [
      resolve(ROOT_DIR, 'AGENTS.md'),
      resolve(ROOT_DIR, 'CONTRIBUTING.md'),
      resolve(ROOT_DIR, 'README.md'),
      ...allSkillMarkdownFiles,
    ];
    for (const mdPath of markdownFilesToCheck) {
      const mdContent = readFileSync(mdPath, 'utf8').replace(/```[\s\S]*?```/g, '');
      const baseDir = dirname(mdPath);
      const relMdPath = mdPath.slice(ROOT_DIR.length + 1);
      for (const match of mdContent.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
        const rawTarget = match[1]!.trim();
        if (
          !rawTarget ||
          rawTarget.startsWith('#') ||
          /^(?:https?:|mailto:|file:|data:)/i.test(rawTarget)
        ) {
          continue;
        }
        const fileTarget = rawTarget.split('#')[0]!.split('?')[0]!;
        if (!fileTarget) continue;
        const resolvedTarget = resolve(baseDir, fileTarget);
        expect(
          existsSync(resolvedTarget),
          `${relMdPath} contains broken relative link "${rawTarget}" (resolved to ${resolvedTarget})`,
        ).toBe(true);
      }
    }
  });

  it('enforces static parity between Cloud Functions, Firestore rules, env vars, Rule Simulator, and docs/', () => {
    const functionsIndex = readFileSync(resolve(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
    const firestoreRules = readFileSync(resolve(ROOT_DIR, 'firestore.rules'), 'utf8');
    const ruleSimulator = readFileSync(
      resolve(ROOT_DIR, 'src/domain/security/firestoreRuleEvaluator.ts'),
      'utf8',
    );
    const archDoc = readFileSync(resolve(ROOT_DIR, 'docs/ARCHITECTURE.md'), 'utf8');
    const specDoc = readFileSync(resolve(ROOT_DIR, 'docs/SPEC.md'), 'utf8');
    const cloudDoc = readFileSync(resolve(ROOT_DIR, 'docs/CLOUD_SETUP.md'), 'utf8');
    const readmeDoc = readFileSync(resolve(ROOT_DIR, 'README.md'), 'utf8');
    const allSetupDocs = `${cloudDoc}\n${readmeDoc}`;

    // 1. Every exported Cloud Function must be documented in docs/ARCHITECTURE.md and docs/SPEC.md
    const exportedFunctions = [
      ...functionsIndex.matchAll(
        /^export const ([A-Za-z0-9_]+)\s*=\s*(?:definePolicyCallable|definePolicyActionRouter|onDocumentWritten|onMessagePublished)\b/gm,
      ),
    ].map((m) => m[1]!);
    expect(exportedFunctions.length).toBeGreaterThanOrEqual(8);
    for (const fnName of exportedFunctions) {
      expect(archDoc, `Cloud Function "${fnName}" missing from docs/ARCHITECTURE.md`).toContain(
        fnName,
      );
      expect(specDoc, `Cloud Function "${fnName}" missing from docs/SPEC.md`).toContain(fnName);
    }

    // 2. Every Firestore rule collection path must be covered in FirestoreRuleSimulator
    const ruleCollections = [
      ...firestoreRules.matchAll(/^\s*match \/([A-Za-z0-9_]+)\/\{/gm),
    ]
      .map((m) => m[1]!)
      .filter((col) => col !== 'databases');
    expect(ruleCollections.length).toBeGreaterThanOrEqual(8);
    for (const col of new Set(ruleCollections)) {
      expect(
        ruleSimulator,
        `Firestore collection "${col}" missing from src/domain/security/firestoreRuleEvaluator.ts`,
      ).toContain(col);
    }

    // 3. Every custom VITE_* or custom process.env key read in app/functions/vite config must be documented
    const BUILTIN_ENV_ALLOWLIST = new Set(['CI', 'NODE_ENV', 'BASE_URL']);
    const codeFilesToScan = [
      resolve(ROOT_DIR, 'vite.config.ts'),
      ...walkFiles(resolve(ROOT_DIR, 'src'), (f) => /\.(ts|tsx)$/.test(f)),
      ...walkFiles(resolve(ROOT_DIR, 'functions/src'), (f) => /\.ts$/.test(f)),
    ];
    const discoveredEnvVars = new Set<string>();
    for (const file of codeFilesToScan) {
      const content = readFileSync(file, 'utf8');
      for (const m of content.matchAll(/\b(VITE_[A-Z0-9_]+)\b/g)) {
        discoveredEnvVars.add(m[1]!);
      }
      for (const m of content.matchAll(/process\.env(?:\[['"]([A-Z0-9_]+)['"]\]|\.([A-Z0-9_]+))/g)) {
        const key = m[1] || m[2];
        if (key && !BUILTIN_ENV_ALLOWLIST.has(key)) {
          discoveredEnvVars.add(key);
        }
      }
    }

    for (const envKey of discoveredEnvVars) {
      expect(
        allSetupDocs,
        `Environment variable "${envKey}" is used in code but undocumented in docs/CLOUD_SETUP.md or README.md`,
      ).toContain(envKey);
    }

    // 4. Every enforced MAX_* cap constant in functions/src/handlers.ts must stay synced in docs/LIMITS_AND_SCALING.md
    const handlersSource = readFileSync(resolve(ROOT_DIR, 'functions/src/handlers.ts'), 'utf8');
    const limitsDoc = readFileSync(resolve(ROOT_DIR, 'docs/LIMITS_AND_SCALING.md'), 'utf8');
    for (const constName of [
      'MAX_ACTIVE_TRIP_MEMBERS',
      'MAX_TOTAL_TRIP_MEMBERS',
      'MAX_MEMBER_CLAIMED_UIDS',
      'MAX_PIN_CUMULATIVE_STRANGER_FAILURES',
      'MAX_PENDING_TRIP_REQUESTS_PER_USER',
      'MAX_TRIP_REQUESTS_PER_24H',
      'MAX_MERGE_TRANSACTION_WRITES',
    ]) {
      const match = handlersSource.match(
        new RegExp(`export const ${constName}\\s*=\\s*(\\d[\\d_]*)`),
      );
      expect(match, `Missing exported constant ${constName} in functions/src/handlers.ts`).not.toBeNull();
      const numericVal = match![1]!.replace(/_/g, '');
      expect(
        limitsDoc,
        `Constant ${constName} = ${numericVal} must be documented accurately in docs/LIMITS_AND_SCALING.md`,
      ).toContain(`${constName} = ${numericVal}`);
    }
  });

  it('validates check-docs-sync diff rules and the Docs-Impact: none (<reason>) escape hatch', () => {
    // Rule 1: firestore.rules requires BOTH simulator/tests AND security docs
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['firestore.rules'],
      }),
    ).toHaveLength(2);

    // Docs-Impact: none skips doc requirement on pure refactor, but NEVER skips FirestoreRuleSimulator parity
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['firestore.rules'],
        commitMessages: 'refactor(rules): formatting cleanup\n\nDocs-Impact: none (whitespace only)',
      }),
    ).toHaveLength(1);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: [
          'firestore.rules',
          'src/domain/security/firestoreRuleEvaluator.ts',
          'docs/SPEC.md',
        ],
      }),
    ).toEqual([]);

    // Rule 2: Backend / CI changes require docs update unless Docs-Impact: none (<reason>)
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['functions/src/handlers.ts'],
      }),
    ).toHaveLength(1);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['functions/src/handlers.ts'],
        commitMessages: 'refactor(functions): extract helper\n\nDocs-Impact: none (no behavior change)',
      }),
    ).toEqual([]);

    // Rule 3: Pure copy edits in non-screenshot existing views do NOT nag, but adding a new view or changing src/flags/ DOES
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/trip/TripAdminCard.tsx', 'src/i18n/uxLayerStrings.ts'],
        addedOrDeletedFiles: [],
      }),
    ).toEqual([]);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/flags/registry.ts'],
      }),
    ).toHaveLength(1);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/NewFeatureModal.tsx'],
        addedOrDeletedFiles: ['src/components/NewFeatureModal.tsx'],
      }),
    ).toHaveLength(1);

    // Feature subfolder view additions/deletions (including nested subfolders) trigger Rule 3, while src/components/ui/ stays exempt from Rule 3 (triggers Rule 4 unless Screenshots-Impact: none)
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/trip/TripExportCard.tsx'],
        addedOrDeletedFiles: ['src/components/trip/TripExportCard.tsx'],
      }),
    ).toHaveLength(1);
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/trip/export/TripExportCard.tsx'],
        addedOrDeletedFiles: ['src/components/trip/export/TripExportCard.tsx'],
      }),
    ).toHaveLength(1);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/ui/NewPrimitive.tsx'],
        addedOrDeletedFiles: ['src/components/ui/NewPrimitive.tsx'],
        commitMessages: 'feat(ui): add primitive\n\nScreenshots-Impact: none (unused in views yet)',
      }),
    ).toEqual([]);

    // Rule 4: Screenshot-captured UI/style surfaces require refreshed docs/screenshots/*.webp or explicit Screenshots-Impact: none (<reason>)
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/ExpensesView.tsx'],
      }),
    ).toHaveLength(1);
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/ActivityLogPanel.tsx'],
      }),
    ).toHaveLength(1);

    // Every exact-file regex in SCREENSHOT_CAPTURED_PATTERNS must point to a real file on disk
    for (const pattern of SCREENSHOT_CAPTURED_PATTERNS) {
      if (pattern.source.startsWith('^') && pattern.source.endsWith('$')) {
        const literalPath = pattern.source.slice(1, -1).replace(/\\\//g, '/').replace(/\\\./g, '.');
        expect(
          existsSync(resolve(ROOT_DIR, literalPath)),
          `SCREENSHOT_CAPTURED_PATTERNS entry "${literalPath}" must exist on disk`,
        ).toBe(true);
      }
    }

    // Docs-Impact: none does NOT bypass Rule 4 screenshot parity
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/PaymentModal.tsx'],
        commitMessages: 'refactor(payments): cleanup\n\nDocs-Impact: none (internal refactor)',
      }),
    ).toHaveLength(1);

    // Refreshing any docs/screenshots/*.webp satisfies Rule 4
    expect(
      evaluateDocsSyncChanges({
        changedFiles: [
          'src/components/ExpensesView.tsx',
          'docs/screenshots/00-hero-devices.webp',
        ],
      }),
    ).toEqual([]);

    // Explicit Screenshots-Impact: none (<reason>) or bypassScreenshots satisfies Rule 4 for non-visual edits
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/components/ExpensesView.tsx'],
        commitMessages:
          'fix(a11y): add aria-label to filter toggle\n\nScreenshots-Impact: none (non-visual aria-label only)',
      }),
    ).toEqual([]);
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['src/styles/index.css'],
        bypassScreenshots: true,
      }),
    ).toEqual([]);

    expect(hasDocsImpactNoneDirective('Docs-Impact: none (internal test cleanup)')).toBe(true);
    expect(hasDocsImpactNoneDirective('Docs-Impact: none ()')).toBe(false);
    expect(
      hasScreenshotsImpactNoneDirective('Screenshots-Impact: none (non-visual aria-label only)'),
    ).toBe(true);
    expect(hasScreenshotsImpactNoneDirective('Screenshots-Impact: none ()')).toBe(false);

    // Dependabot dependency-only & uses:-only exemptions for Rule 2 (never weakening Rule 1 or non-exempt files)
    expect(
      isDependencyOnlyPackageJsonDiff(
        {
          name: 'rozdel-mudro-functions',
          scripts: { build: 'tsc -p tsconfig.json', 'gcp-build': '' },
          dependencies: { 'firebase-admin': '^13.0.0' },
        },
        {
          name: 'rozdel-mudro-functions',
          dependencies: { 'firebase-admin': '^13.1.0' },
          scripts: { 'gcp-build': '', build: 'tsc -p tsconfig.json' },
        },
      ),
    ).toBe(true);
    expect(
      isDependencyOnlyPackageJsonDiff(
        { scripts: { 'gcp-build': '' }, dependencies: { 'firebase-admin': '^13.0.0' } },
        { scripts: { 'gcp-build': 'tsc' }, dependencies: { 'firebase-admin': '^13.0.0' } },
      ),
    ).toBe(false);
    expect(
      isDependencyOnlyPackageJsonDiff(
        { engines: { node: '22' } },
        { engines: { node: '24' } },
      ),
    ).toBe(false);
    expect(isDependencyOnlyPackageJsonDiff(null, { dependencies: {} })).toBe(false);

    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -23 +23 @@
-        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
+        uses: actions/checkout@1111111111111111111111111111111111111111 # v7.0.2`,
      ),
    ).toBe(true);
    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -23 +23 @@
-        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
+        uses: actions/checkout@1111111111111111111111111111111111111111 # v7.0.2
+        run: echo pwned`,
      ),
    ).toBe(false);
    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -10 +10 @@
-permissions: contents: read
+permissions: contents: write`,
      ),
    ).toBe(false);
    expect(isUsesOnlyWorkflowDiff('')).toBe(false);
    // Reject unpaired - uses: addition, action-owner swap, and SHA-to-tag unpinning
    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -23 +23 @@
+      - uses: actions/checkout@1111111111111111111111111111111111111111 # v7.0.2`,
      ),
    ).toBe(false);
    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -23 +23 @@
-        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
+        uses: evil/checkout@1111111111111111111111111111111111111111 # v7.0.2`,
      ),
    ).toBe(false);
    expect(
      isUsesOnlyWorkflowDiff(
        `--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -23 +23 @@
-        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
+        uses: actions/checkout@v7`,
      ),
    ).toBe(false);

    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['functions/package.json', '.github/workflows/ci.yml'],
        exemptBackendFiles: ['functions/package.json', '.github/workflows/ci.yml'],
      }),
    ).toEqual([]);
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['functions/package.json', 'functions/src/index.ts'],
        exemptBackendFiles: ['functions/package.json'],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      evaluateDocsSyncChanges({
        changedFiles: ['firestore.rules'],
        exemptBackendFiles: ['firestore.rules'],
      }).length,
    ).toBeGreaterThan(0);

    // Dirty working tree sitting on origin/main must NOT fall back to HEAD^1..HEAD (avoids inheriting prior merge trailers)
    expect(
      selectComparisonRange({
        explicitRange: null,
        branchRange: null,
        hasWorkingTreeChanges: true,
        headFallbackRange: 'HEAD^1..HEAD',
      }),
    ).toBeNull();
    // Clean checkout on main (e.g. post-merge push CI) keeps HEAD^1..HEAD fallback
    expect(
      selectComparisonRange({
        explicitRange: null,
        branchRange: null,
        hasWorkingTreeChanges: false,
        headFallbackRange: 'HEAD^1..HEAD',
      }),
    ).toBe('HEAD^1..HEAD');
    // Feature branch range and explicit base ref always take precedence over working-tree state
    expect(
      selectComparisonRange({
        explicitRange: null,
        branchRange: 'abc1234..HEAD',
        hasWorkingTreeChanges: true,
        headFallbackRange: 'HEAD^1..HEAD',
      }),
    ).toBe('abc1234..HEAD');
    expect(
      selectComparisonRange({
        explicitRange: 'def5678..HEAD',
        branchRange: 'abc1234..HEAD',
        hasWorkingTreeChanges: true,
        headFallbackRange: 'HEAD^1..HEAD',
      }),
    ).toBe('def5678..HEAD');
  });

  it('enforces token-only styling, contrast-safe utilities, and >=44px touch targets across src/components/', () => {
    const componentsDir = resolve(ROOT_DIR, 'src/components');
    const uiDir = resolve(ROOT_DIR, 'src/components/ui');
    expect(existsSync(uiDir), 'src/components/ui directory must exist').toBe(true);

    const uiFiles = walkFiles(uiDir, (f) => /\.(ts|tsx)$/.test(f));
    expect(uiFiles.length).toBeGreaterThanOrEqual(8);
    const componentFiles = walkFiles(componentsDir, (f) => /\.(ts|tsx)$/.test(f));

    const hardcodedColorViolations: string[] = [];
    const contrastHazardViolations: string[] = [];
    const hardcodedPaletteRe =
      /\b(?:bg|text|border|ring|fill|stroke|outline|divide|shadow|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;
    const rawBlackWhiteRe =
      /\b(?:bg|text|border|ring|fill|stroke|outline|divide)-(?:white|black)(?:\/\d+)?\b/g;
    // Explicit allowlist: QR codes require a pure white quiet zone; modal backdrop scrim uses bg-black/50
    const allowlistedBlackWhite = new Map<string, Set<string>>([
      ['src/components/PaymentModal.tsx', new Set(['bg-white'])],
      ['src/components/trip/TripInviteCard.tsx', new Set(['bg-white'])],
      ['src/components/ui/ModalSheet.tsx', new Set(['bg-black/50'])],
    ]);
    const rawColorFnRe = /\b(?:rgb|rgba|hsl|hsla|oklch)\(/g;

    for (const filePath of componentFiles) {
      const rel = filePath.slice(ROOT_DIR.length + 1);
      const code = stripJsComments(readFileSync(filePath, 'utf8'));
      const hexMatches = [...code.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
      if (hexMatches.length > 0) {
        hardcodedColorViolations.push(`${rel}: hex ${hexMatches.join(', ')}`);
      }
      const twMatches = [...code.matchAll(hardcodedPaletteRe)].map((m) => m[0]);
      if (twMatches.length > 0) {
        hardcodedColorViolations.push(`${rel}: palette ${[...new Set(twMatches)].join(', ')}`);
      }
      const allowedBw = allowlistedBlackWhite.get(rel);
      const bwMatches = [...code.matchAll(rawBlackWhiteRe)]
        .map((m) => m[0])
        .filter((token) => !allowedBw?.has(token));
      if (bwMatches.length > 0) {
        hardcodedColorViolations.push(`${rel}: raw-bw ${[...new Set(bwMatches)].join(', ')}`);
      }
      const fnMatches = [...code.matchAll(rawColorFnRe)].map((m) => m[0]);
      if (fnMatches.length > 0) {
        hardcodedColorViolations.push(`${rel}: raw-color-fn ${[...new Set(fnMatches)].join(', ')}`);
      }
      // Avoid mid-theme-switch contrast drops (transition / transition-all / transition-colors) and interactive opacity/brightness washouts
      if (/\btransition(?:-all|-colors)?\b(?!-)/.test(code)) {
        contrastHazardViolations.push(
          `${rel}: transition/transition-all/transition-colors breaks instant theme-switch contrast`,
        );
      }
      if (/\b(?:hover|focus|active):(?:opacity|brightness)-(?:\d+|\[[^\]]+\])\b/.test(code)) {
        contrastHazardViolations.push(
          `${rel}: interactive opacity/brightness utility washes out WCAG 4.5:1 contrast`,
        );
      }
    }
    expect(hardcodedColorViolations).toEqual([]);
    expect(contrastHazardViolations).toEqual([]);

    for (const interactivePrimitive of [
      'Button.tsx',
      'SelectableRow.tsx',
      'SegmentedControl.tsx',
      'SwitchRow.tsx',
      'InlineDisclosure.tsx',
    ]) {
      const content = readFileSync(resolve(uiDir, interactivePrimitive), 'utf8');
      expect(content, `${interactivePrimitive} must enforce min-h-[44px]`).toContain(
        'min-h-[44px]',
      );
      expect(content, `${interactivePrimitive} must enforce min-w-[44px]`).toContain(
        'min-w-[44px]',
      );
      expect(content, `${interactivePrimitive} must enforce py-2 mobile wrap padding`).toContain(
        'py-2',
      );
    }

    // Color-Role Map guardrail: Badge must keep Solo iconized and Conflict on solid --rm-diff-pill-bg; Callout must provide neutral onboarding variant
    const badgeSrc = readFileSync(resolve(uiDir, 'Badge.tsx'), 'utf8');
    expect(badgeSrc).toContain('--rm-diff-pill-bg');
    expect(badgeSrc).toContain('UserIcon');
    const calloutSrc = readFileSync(resolve(uiDir, 'Callout.tsx'), 'utf8');
    expect(calloutSrc).toContain("neutral: 'border-[var(--rm-border)] bg-[var(--rm-subtle)]");
  });

  it('enforces async UI feedback contracts, zero self-busy disabled traps, zero raw submit buttons, and raw <button> ratchets', () => {
    const componentsDir = resolve(ROOT_DIR, 'src/components');
    const uiDir = resolve(ROOT_DIR, 'src/components/ui');
    const tsxFiles = walkFiles(componentsDir, (f) => f.endsWith('.tsx'));

    // Per-file raw <button> ratchet outside src/components/ui/ (header chrome, row toggles, custom ARIA checkboxes/tabs).
    // Numbers may ONLY go down as raw buttons migrate to primitives — never up, and no unlisted file may introduce raw <button>.
    const RAW_BUTTON_RATCHET: Record<string, number> = {
      'src/components/ExpenseFormView.tsx': 1,
      'src/components/ExpensesView.tsx': 6,
      'src/components/InviteJoinView.tsx': 3,
      'src/components/NotificationInboxModal.tsx': 1,
      'src/components/auth/InlineAuthForm.tsx': 1,
      'src/components/expense/ParticipantsSplitSection.tsx': 6,
      'src/components/home/AppHeader.tsx': 15,
      'src/components/home/CreateTripPanel.tsx': 8,
      'src/components/home/SyncStatusBar.tsx': 1,
      'src/components/home/WelcomeLandingView.tsx': 1,
      'src/components/trip/TripMySettingsCard.tsx': 1,
      'src/components/trip/TripSubgroupsCard.tsx': 1,
    };

    const rawSubmitViolations: string[] = [];
    const missingBusySubmitViolations: string[] = [];
    const selfBusyDisabledViolations: string[] = [];
    const delayedFlagBusyViolations: string[] = [];
    const bareEllipsisViolations: string[] = [];
    const rawButtonRatchetViolations: string[] = [];

    const BUSY_IDENT_RE =
      /(?:Busy|Saving|Submitting|Creating|Opening|Deleting|Restoring|Loading|Syncing|Installing|Retrying|Checking|Sending|Merging|Discarding|Refreshing|Undoing|Working)$|^(?:is|has)?(?:Busy|Saving|Submitting|Creating|Opening|Deleting|Restoring|Loading|Syncing|Installing|Retrying|Checking|Sending|Merging|Discarding|Refreshing|Undoing)/;

    const getAttrInitializer = (
      attrs: ts.JsxAttributes,
      attrName: string,
    ): ts.JsxAttributeValue | undefined => {
      for (const prop of attrs.properties) {
        if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === attrName) {
          return prop.initializer;
        }
      }
      return undefined;
    };

    const hasAttr = (attrs: ts.JsxAttributes, attrName: string): boolean =>
      attrs.properties.some(
        (prop) => ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === attrName,
      );

    const collectDirectDisjunctExpressions = (expr: ts.Expression): ts.Expression[] => {
      const unwrapped = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
      if (
        ts.isBinaryExpression(unwrapped) &&
        unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken
      ) {
        return [
          ...collectDirectDisjunctExpressions(unwrapped.left),
          ...collectDirectDisjunctExpressions(unwrapped.right),
        ];
      }
      return [unwrapped];
    };

    const containsCallTo = (node: ts.Node, fnName: string): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found) return;
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === fnName) {
          found = true;
          return;
        }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    const collectIdentifiers = (node: ts.Node, out = new Set<string>()): Set<string> => {
      if (ts.isIdentifier(node)) {
        out.add(node.text);
      } else {
        ts.forEachChild(node, (child) => collectIdentifiers(child, out));
      }
      return out;
    };

    for (const filePath of tsxFiles) {
      const rel = filePath.slice(ROOT_DIR.length + 1).replace(/\\/g, '/');
      const rawSource = readFileSync(filePath, 'utf8');
      const strippedSource = stripJsComments(rawSource);
      const isUiPrimitive = rel.startsWith('src/components/ui/');

      // 1. Ban bare JSX ternary `'…'` busy labels (`?\s*['"]…['"]`)
      if (/\?\s*['"]…['"]/.test(strippedSource)) {
        bareEllipsisViolations.push(`${rel}: bare ternary '…' busy label — use localized busyLabel`);
      }

      // 2. Per-file raw `<button` ratchet outside `src/components/ui/`
      if (!isUiPrimitive) {
        const rawBtnCount = (strippedSource.match(/<button\b/g) ?? []).length;
        const maxAllowed = RAW_BUTTON_RATCHET[rel] ?? 0;
        if (rawBtnCount > maxAllowed) {
          rawButtonRatchetViolations.push(
            `${rel}: found ${rawBtnCount} raw <button> elements (ratchet max ${maxAllowed}) — use <Button> / <SelectableRow>`,
          );
        }
      }

      // AST-based precise JSX checks
      const sf = ts.createSourceFile(filePath, rawSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const delayedFlagVars = new Set<string>();
      const collectDelayedVars = (node: ts.Node) => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.initializer &&
          containsCallTo(node.initializer, 'useDelayedFlag')
        ) {
          delayedFlagVars.add(node.name.text);
        }
        ts.forEachChild(node, collectDelayedVars);
      };
      collectDelayedVars(sf);

      const visitJsx = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText(sf);
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

          // 3. Ban raw `<button type="submit">` outside `src/components/ui/`
          if (!isUiPrimitive && tag === 'button') {
            const typeInit = getAttrInitializer(node.attributes, 'type');
            if (typeInit && ts.isStringLiteral(typeInit) && typeInit.text === 'submit') {
              rawSubmitViolations.push(
                `${rel}:${line}: raw <button type="submit"> forbidden outside src/components/ui/ — use <Button type="submit" busy={...}>`,
              );
            }
          }

          // 4. Ban `busy={useDelayedFlag(...)}` or passing a `useDelayedFlag` variable into `busy`
          const busyInit = getAttrInitializer(node.attributes, 'busy');
          if (busyInit && ts.isJsxExpression(busyInit) && busyInit.expression) {
            if (containsCallTo(busyInit.expression, 'useDelayedFlag')) {
              delayedFlagBusyViolations.push(
                `${rel}:${line}: <${tag} busy={useDelayedFlag(...)}> delays interactive locking — use immediate busy state`,
              );
            } else {
              const idents = collectIdentifiers(busyInit.expression);
              for (const v of delayedFlagVars) {
                if (idents.has(v)) {
                  delayedFlagBusyViolations.push(
                    `${rel}:${line}: <${tag} busy={...${v}...}> passes a useDelayedFlag variable into interactive busy`,
                  );
                }
              }
            }
          }

          // 5. Ban `<Button type="submit" disabled={...Busy|Saving|...}>` without `busy=`
          if (tag === 'Button') {
            const typeInit = getAttrInitializer(node.attributes, 'type');
            const isSubmit =
              typeInit && ts.isStringLiteral(typeInit) && typeInit.text === 'submit';
            const disabledInit = getAttrInitializer(node.attributes, 'disabled');
            if (
              isSubmit &&
              !hasAttr(node.attributes, 'busy') &&
              disabledInit &&
              ts.isJsxExpression(disabledInit) &&
              disabledInit.expression
            ) {
              const disabledIdents = [...collectIdentifiers(disabledInit.expression)];
              if (disabledIdents.some((id) => BUSY_IDENT_RE.test(id))) {
                missingBusySubmitViolations.push(
                  `${rel}:${line}: <Button type="submit" disabled={...}> locks on busy state without busy={...}`,
                );
              }
            }
          }

          // 6. Ban duplicate self-busy `<Button busy={X} disabled={...X...}>` (and `<InlineConfirm>`),
          //    plus raw async action `<button disabled={...busyIdent...}>` outside non-action toggles
          if ((tag === 'Button' || tag === 'InlineConfirm') && busyInit && ts.isJsxExpression(busyInit) && busyInit.expression) {
            const disabledInit = getAttrInitializer(node.attributes, 'disabled');
            if (disabledInit && ts.isJsxExpression(disabledInit) && disabledInit.expression) {
              const busyExpr = ts.isParenthesizedExpression(busyInit.expression)
                ? busyInit.expression.expression
                : busyInit.expression;
              const busyText = busyExpr.getText(sf).trim();
              const disabledDisjuncts = collectDirectDisjunctExpressions(disabledInit.expression);
              for (const disjunct of disabledDisjuncts) {
                const disjunctText = disjunct.getText(sf).trim();
                if (disjunctText === busyText) {
                  selfBusyDisabledViolations.push(
                    `${rel}:${line}: <${tag} busy={${busyText}} disabled={...${disjunctText}...}> duplicates self-busy in disabled`,
                  );
                }
              }
            }
          }
          if (tag === 'button') {
            const disabledInit = getAttrInitializer(node.attributes, 'disabled');
            const isNonActionToggle =
              hasAttr(node.attributes, 'aria-expanded') ||
              hasAttr(node.attributes, 'aria-pressed') ||
              (() => {
                const tid = getAttrInitializer(node.attributes, 'data-testid');
                return tid !== undefined && ts.isStringLiteral(tid) && tid.text === 'auth-password-visibility-btn';
              })();
            if (
              !isNonActionToggle &&
              disabledInit &&
              ts.isJsxExpression(disabledInit) &&
              disabledInit.expression
            ) {
              const disabledIdents = [...collectIdentifiers(disabledInit.expression)];
              if (disabledIdents.some((id) => BUSY_IDENT_RE.test(id))) {
                selfBusyDisabledViolations.push(
                  `${rel}:${line}: raw <button disabled={...}> locks on busy state; migrate to focus-retaining <Button busy>`,
                );
              }
            }
          }
        }
        ts.forEachChild(node, visitJsx);
      };
      visitJsx(sf);
    }

    expect(rawSubmitViolations).toEqual([]);
    expect(missingBusySubmitViolations).toEqual([]);
    expect(selfBusyDisabledViolations).toEqual([]);
    expect(delayedFlagBusyViolations).toEqual([]);
    expect(bareEllipsisViolations).toEqual([]);
    expect(rawButtonRatchetViolations).toEqual([]);

    // 7. Primitive ref-lock and D2-A focus-retention structural invariants
    const buttonSrc = readFileSync(resolve(uiDir, 'Button.tsx'), 'utf8');
    expect(buttonSrc).toContain('aria-disabled');
    expect(buttonSrc).toContain('handleKeyDown');
    expect(buttonSrc).toContain('useOptionalI18n');

    const selectableRowSrc = readFileSync(resolve(uiDir, 'SelectableRow.tsx'), 'utf8');
    expect(selectableRowSrc).toContain('aria-disabled');
    expect(selectableRowSrc).toContain('handleKeyDown');
    expect(selectableRowSrc).toContain('useOptionalI18n');

    const inlineConfirmSrc = readFileSync(resolve(uiDir, 'InlineConfirm.tsx'), 'utf8');
    expect(inlineConfirmSrc).toContain('inFlightRef');
    expect(inlineConfirmSrc).toContain('mountedRef');

    const copyButtonSrc = readFileSync(resolve(uiDir, 'CopyButton.tsx'), 'utf8');
    expect(copyButtonSrc).toContain('inFlightRef');
    expect(copyButtonSrc).toContain('mountedRef');

    const useAsyncActionSrc = readFileSync(resolve(ROOT_DIR, 'src/hooks/useAsyncAction.ts'), 'utf8');
    expect(useAsyncActionSrc).toContain('inFlightRef');
    expect(useAsyncActionSrc).toContain('inFlightKeysRef');
    expect(useAsyncActionSrc).toContain('mountedRef');
  });
});
