import type { Locale, ThemePreference } from '../../domain/types';
import { useFeatureFlags } from '../../flags';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import {
  useForcedColors,
  usePrefersReducedMotion,
  useSnowPreference,
} from '../../theme/snowPreference';
import { useTheme } from '../../theme/ThemeContext';
import { Card, SegmentedControl, SnowflakeIcon, SwitchRow } from '../ui';

const LOCALE_OPTIONS: ReadonlyArray<{ code: Locale; shortLabel: string; fullName: string }> = [
  { code: 'sk', shortLabel: 'SK', fullName: 'Slovenčina' },
  { code: 'cs', shortLabel: 'CS', fullName: 'Čeština' },
  { code: 'en', shortLabel: 'EN', fullName: 'English' },
];

export function AppearanceCard() {
  const { locale, setLocale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const { preference, setPreference } = useTheme();
  const { flags } = useFeatureFlags();
  const [snowPref, setSnowPref] = useSnowPreference();
  const prefersReducedMotion = usePrefersReducedMotion();
  const forcedColorsActive = useForcedColors();
  const snowSuppressedBySystem = prefersReducedMotion || forcedColorsActive;
  const snowSwitchChecked = !snowSuppressedBySystem && snowPref !== 'off';

  return (
    <Card data-testid="appearance-settings-card" padding="md" className="space-y-4">
      <h3 className="text-sm sm:text-base font-semibold">{uxs.appearanceHeading}</h3>

      <div>
        <span id="locale-group-label" className="block text-sm font-medium mb-1.5">
          {t.settingsLanguageLabel}
        </span>
        <SegmentedControl<Locale>
          role="radiogroup"
          columns={3}
          size="sm"
          ariaLabel={t.settingsLanguageLabel}
          value={locale}
          onChange={setLocale}
          options={LOCALE_OPTIONS.map((item) => ({
            value: item.code,
            testId: `locale-btn-${item.code}`,
            label: (
              <>
                <span>{item.shortLabel}</span>
                <span lang={item.code} className="sr-only min-[480px]:not-sr-only">
                  {' '}
                  · {item.fullName}
                </span>
              </>
            ),
          }))}
        />
      </div>

      <div>
        <span id="theme-group-label" className="block text-sm font-medium mb-1.5">
          {t.settingsThemeLabel}
        </span>
        <SegmentedControl<ThemePreference>
          role="radiogroup"
          columns={3}
          size="sm"
          ariaLabel={t.settingsThemeLabel}
          value={preference}
          onChange={setPreference}
          options={[
            {
              value: 'light',
              label: t.themeLight,
              ariaLabel: t.themeLight,
              testId: 'theme-btn-light',
            },
            {
              value: 'dark',
              label: t.themeDark,
              ariaLabel: t.themeDark,
              testId: 'theme-btn-dark',
            },
            {
              value: 'system',
              label: t.themeSystem,
              ariaLabel: t.themeSystem,
              testId: 'theme-btn-system',
            },
          ]}
        />
      </div>

      {flags.christmasSnow && (
        <div className="pt-3 border-t border-[var(--rm-border)]">
          <SwitchRow
            testId="appearance-christmas-snow-switch"
            checked={snowSwitchChecked}
            disabled={snowSuppressedBySystem}
            onChange={(next) => setSnowPref(next ? 'on' : 'off')}
            label={
              <span className="inline-flex items-center gap-1.5">
                <SnowflakeIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)]" />
                <span>{uxs.snowSwitchLabel}</span>
              </span>
            }
            description={
              prefersReducedMotion
                ? uxs.snowReducedMotionDesc
                : forcedColorsActive
                  ? uxs.snowForcedColorsDesc
                  : uxs.snowSwitchDesc
            }
          />
        </div>
      )}
    </Card>
  );
}
