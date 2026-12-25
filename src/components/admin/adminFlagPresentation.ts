/**
 * src/components/admin/adminFlagPresentation.ts
 *
 * Compile-time-complete presentation registry mapping every `FeatureFlagName` to its
 * flat `AdminFlagsDictionary` keys, stable DOM test IDs, and optional icon kind.
 * Kept under `src/components/admin/` so `src/flags/registry.ts` stays free of UI/i18n imports.
 */
import type { FeatureFlagName } from '../../flags';
import type { AdminFlagsDictionary } from '../../i18n/adminFlagsStrings';

export type AdminFlagsStringKey = {
  [K in keyof AdminFlagsDictionary]: AdminFlagsDictionary[K] extends string ? K : never;
}[keyof AdminFlagsDictionary];

export type AdminFlagsConfirmKey = {
  [K in keyof AdminFlagsDictionary]: AdminFlagsDictionary[K] extends (nextOn: boolean) => string
    ? K
    : never;
}[keyof AdminFlagsDictionary];

export interface AdminFlagPresentation {
  readonly shortTitleKey: AdminFlagsStringKey;
  readonly flagsTitleKey: AdminFlagsStringKey;
  readonly flagsDescKey: AdminFlagsStringKey;
  readonly linkCaveatKey: AdminFlagsStringKey;
  readonly inviteOnHintKey?: AdminFlagsStringKey;
  readonly confirmKey: AdminFlagsConfirmKey;
  readonly switchTestId: string;
  readonly badgeTestId: string;
  readonly iconKind?: 'snowflake';
}

export const ADMIN_FLAG_PRESENTATION: Readonly<Record<FeatureFlagName, AdminFlagPresentation>> =
  Object.freeze({
    guestMode: Object.freeze({
      shortTitleKey: 'linkGuestTitle',
      flagsTitleKey: 'guestFlagTitle',
      flagsDescKey: 'guestFlagDesc',
      linkCaveatKey: 'linkGuestCaveat',
      confirmKey: 'confirmGuestOnly',
      switchTestId: 'admin-flag-guest-mode-switch',
      badgeTestId: 'admin-flag-guest-mode-badge',
    }),
    christmasSnow: Object.freeze({
      shortTitleKey: 'linkSnowTitle',
      flagsTitleKey: 'snowFlagTitle',
      flagsDescKey: 'snowFlagDesc',
      linkCaveatKey: 'linkSnowCaveat',
      inviteOnHintKey: 'testingInviteSnowHint',
      confirmKey: 'confirmSnowOnly',
      switchTestId: 'admin-flag-christmas-snow-switch',
      badgeTestId: 'admin-flag-christmas-snow-badge',
      iconKind: 'snowflake',
    }),
  });
