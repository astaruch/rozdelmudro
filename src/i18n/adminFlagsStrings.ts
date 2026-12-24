/**
 * src/i18n/adminFlagsStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for the Option 1 Top-Bar Platform Admin Console (`Approvals | Flags | Links`),
 * Feature Flags controls, and Shareable Variant Links generator (Spec v2.3).
 */
import type { Locale } from '../domain/types';
import { GLOSSARY } from './glossary';

export interface AdminFlagsDictionary {
  adminHeaderLabel: string;
  adminPendingAria: (count: number) => string;
  consoleHeading: string;
  consoleTabsAriaLabel: string;
  adminDeepLinkLoading: string;
  tabApprovals: (count: number) => string;
  tabFlags: string;
  tabLinks: string;
  liveGuestOnBadge: string;
  liveGuestOffBadge: string;
  liveSnowOnBadge: string;
  unsavedBadge: string;
  flagsLoadingText: string;
  flagsLoadErrorText: string;
  flagsRetryBtn: string;
  guestFlagTitle: string;
  guestFlagDesc: string;
  snowFlagTitle: string;
  snowFlagDesc: string;
  snowPreviewNotePrefix: string;
  snowPreviewNoteSuffix: string;
  allowUrlTitle: string;
  allowUrlDesc: string;
  badgeOn: string;
  badgeOff: string;
  saveGlobalBtn: string;
  resetDraftBtn: string;
  confirmSaveBtn: string;
  cancelBtn: string;
  confirmGuestOnly: (nextOn: boolean) => string;
  confirmSnowOnly: (nextOn: boolean) => string;
  confirmUrlOnly: (nextOn: boolean) => string;
  confirmBothTitle: string;
  casConflictNotice: string;
  reloadLatestBtn: string;
  versionMeta: (revision: number) => string;
  savedRevNotice: (revision: number) => string;
  offlineSaveHint: string;
  linksHeading: string;
  fieldLinkType: string;
  fieldInviteInput: string;
  fieldVariant: string;
  fieldOutput: string;
  linkSiteOption: string;
  linkInviteOption: string;
  invitePlaceholder: string;
  pasteFromClipboardBtn: string;
  clearInputBtn: string;
  clipboardFailedErr: string;
  invalidInviteErr: string;
  variantGuestOnLabel: string;
  variantAccountOnlyLabel: string;
  copyLinkBtn: string;
  copiedLinkBtn: string;
  shareLinkBtn: string;
  sharedLinkBtn: string;
  urlDisabledWarn: string;
  enableInFlagsBtn: string;
}

const SK_ADMIN_FLAGS_STRINGS: AdminFlagsDictionary = {
  adminHeaderLabel: GLOSSARY.sk.adminDestination,
  adminPendingAria: (count) =>
    count === 1
      ? `${GLOSSARY.sk.adminDestination} — 1 čakajúce schválenie`
      : count >= 2 && count <= 4
        ? `${GLOSSARY.sk.adminDestination} — ${count} čakajúce schválenia`
        : `${GLOSSARY.sk.adminDestination} — ${count} čakajúcich schválení`,
  consoleHeading: 'Správa platformy',
  consoleTabsAriaLabel: 'Sekcie správy platformy',
  adminDeepLinkLoading: 'Overujem správcovský prístup…',
  tabApprovals: (count) => `Schválenia (${count})`,
  tabFlags: 'Funkcie',
  tabLinks: 'Odkazy',
  liveGuestOnBadge: `Aktívne: ${GLOSSARY.sk.guestModeBadge}`,
  liveGuestOffBadge: 'Aktívne: Len s účtom',
  liveSnowOnBadge: 'Sneženie: ZAP',
  unsavedBadge: 'Neuložené zmeny',
  flagsLoadingText: 'Načítavam nastavenia funkcií…',
  flagsLoadErrorText: 'Nepodarilo sa načítať aktuálne nastavenia funkcií zo servera.',
  flagsRetryBtn: 'Skúsiť znova',
  guestFlagTitle: `${GLOSSARY.sk.guestModeBadge} („${GLOSSARY.sk.continueAsGuest}“)`,
  guestFlagDesc:
    'Predvolene zapnuté (režim bez účtu — platí, keď parameter chýba; prepnite na VYP pre režim len s účtom). Existujúci hostia nestratia prístup.',
  snowFlagTitle: 'Vianočné sneženie',
  snowFlagDesc:
    'Predvolene vypnuté. Po zapnutí jemne sneží na pozadí; každý si sneženie môže vypnúť (automaticky vypnuté pri obmedzení pohybu).',
  snowPreviewNotePrefix: 'Náhľad v jednej karte:',
  snowPreviewNoteSuffix:
    '(vyžaduje povolené prepísanie cez odkazy a nezobrazí sa, ak máte sneženie vypnuté v časti Profil).',
  allowUrlTitle: 'Povoliť prepísanie cez odkazy (flag_*)',
  allowUrlDesc:
    'Zdieľaný odkaz s flag_guest alebo flag_snow má prednosť pre danú kartu prehliadača (len pre zobrazenie — prístupové práva výletov zostávajú nezmenené).',
  badgeOn: 'ZAP',
  badgeOff: 'VYP',
  saveGlobalBtn: 'Uložiť globálnu zmenu',
  resetDraftBtn: 'Zrušiť zmeny',
  confirmSaveBtn: 'Potvrdiť a uložiť',
  cancelBtn: 'Zrušiť',
  confirmGuestOnly: (nextOn) =>
    `Prepnúť globálny ${GLOSSARY.sk.guestModeBadge} na ${nextOn ? 'ZAPNUTÉ' : 'VYPNUTÉ'} pre všetkých nových návštevníkov?`,
  confirmSnowOnly: (nextOn) =>
    nextOn
      ? 'Zapnúť vianočné sneženie pre všetkých používateľov?'
      : 'Vypnúť vianočné sneženie pre všetkých používateľov?',
  confirmUrlOnly: (nextOn) =>
    nextOn
      ? 'Povoliť prepisovanie cez odkazy (flag_*)?'
      : 'Zakázať prepisovanie cez odkazy (flag_*)? Zdieľané variantné odkazy sa budú riadiť globálnym nastavením.',
  confirmBothTitle: 'Potvrdiť tieto globálne zmeny?',
  casConflictNotice:
    'Nastavenie bolo medzitým uložené v inom okne alebo iným správcom. Načítajte najnovšiu verziu a zmenu zopakujte.',
  reloadLatestBtn: 'Načítať najnovšie nastavenie',
  versionMeta: (revision) => `Verzia nastavenia: ${revision}`,
  savedRevNotice: (revision) => `Globálne nastavenie uložené (verzia ${revision})`,
  offlineSaveHint: 'Na uloženie globálnych zmien potrebujete internetové pripojenie.',
  linksHeading: 'Generátor testovacích odkazov',
  fieldLinkType: 'Typ odkazu',
  fieldInviteInput: 'Pozývací odkaz výletu',
  fieldVariant: 'Variant',
  fieldOutput: 'Odkaz na zdieľanie',
  linkSiteOption: 'Hlavná stránka',
  linkInviteOption: 'Pozývací odkaz',
  invitePlaceholder: 'Vložte pozývací odkaz výletu…',
  pasteFromClipboardBtn: 'Vložiť zo schránky',
  clearInputBtn: 'Vymazať',
  clipboardFailedErr: 'Nepodarilo sa prečítať schránku. Vložte odkaz manuálne.',
  invalidInviteErr: 'Vložte platný pozývací odkaz obsahujúci #/t/<výlet>?k=<kľúč>.',
  variantGuestOnLabel: `${GLOSSARY.sk.guestModeBadge} ZAP`,
  variantAccountOnlyLabel: 'Len s účtom',
  copyLinkBtn: 'Skopírovať odkaz',
  copiedLinkBtn: 'Skopírované!',
  shareLinkBtn: 'Zdieľať',
  sharedLinkBtn: 'Otvorené zdieľanie!',
  urlDisabledWarn:
    'Prepísanie cez odkaz je momentálne VYPNUTÉ — príjemcovia uvidia globálne nastavenie.',
  enableInFlagsBtn: 'Povoliť v záložke Funkcie →',
};

const CS_ADMIN_FLAGS_STRINGS: AdminFlagsDictionary = {
  adminHeaderLabel: GLOSSARY.cs.adminDestination,
  adminPendingAria: (count) =>
    count === 1
      ? `${GLOSSARY.cs.adminDestination} — 1 čekající schválení`
      : count >= 2 && count <= 4
        ? `${GLOSSARY.cs.adminDestination} — ${count} čekající schválení`
        : `${GLOSSARY.cs.adminDestination} — ${count} čekajících schválení`,
  consoleHeading: 'Správa platformy',
  consoleTabsAriaLabel: 'Sekce správy platformy',
  adminDeepLinkLoading: 'Ověřuji správcovský přístup…',
  tabApprovals: (count) => `Schválení (${count})`,
  tabFlags: 'Funkce',
  tabLinks: 'Odkazy',
  liveGuestOnBadge: `Aktivní: ${GLOSSARY.cs.guestModeBadge}`,
  liveGuestOffBadge: 'Aktivní: Jen s účtem',
  liveSnowOnBadge: 'Sněžení: ZAP',
  unsavedBadge: 'Neuložené změny',
  flagsLoadingText: 'Načítám nastavení funkcí…',
  flagsLoadErrorText: 'Nepodařilo se načíst aktuální nastavení funkcí ze serveru.',
  flagsRetryBtn: 'Zkusit znovu',
  guestFlagTitle: `${GLOSSARY.cs.guestModeBadge} („${GLOSSARY.cs.continueAsGuest}“)`,
  guestFlagDesc:
    'Výchozí zapnuto (režim bez účtu — platí, když parametr chybí; přepněte na VYP pro režim jen s účtem). Stávající hosté neztratí přístup.',
  snowFlagTitle: 'Vánoční sněžení',
  snowFlagDesc:
    'Výchozí vypnuto. Po zapnutí jemně sněží na pozadí; každý si sněžení může vypnout (automaticky vypnuto při omezení pohybu).',
  snowPreviewNotePrefix: 'Náhled v jedné kartě:',
  snowPreviewNoteSuffix:
    '(vyžaduje povolené přepsání přes odkazy a nezobrazí se, pokud máte sněžení vypnuté v části Profil).',
  allowUrlTitle: 'Povolit přepsání přes odkazy (flag_*)',
  allowUrlDesc:
    'Sdílený odkaz s flag_guest nebo flag_snow má přednost pro danou kartu prohlížeče (pouze pro zobrazení — oprávnění výletů zůstávají beze změny).',
  badgeOn: 'ZAP',
  badgeOff: 'VYP',
  saveGlobalBtn: 'Uložit globální změnu',
  resetDraftBtn: 'Zrušit změny',
  confirmSaveBtn: 'Potvrdit a uložit',
  cancelBtn: 'Zrušit',
  confirmGuestOnly: (nextOn) =>
    `Přepnout globální ${GLOSSARY.cs.guestModeBadge} na ${nextOn ? 'ZAPNUTO' : 'VYPNUTO'} pro všechny nové návštěvníky?`,
  confirmSnowOnly: (nextOn) =>
    nextOn
      ? 'Zapnout vánoční sněžení pro všechny uživatele?'
      : 'Vypnout vánoční sněžení pro všechny uživatele?',
  confirmUrlOnly: (nextOn) =>
    nextOn
      ? 'Povolit přepisování přes odkazy (flag_*)?'
      : 'Zakázat přepisování přes odkazy (flag_*)? Sdílené variantní odkazy se budou řídit globálním nastavením.',
  confirmBothTitle: 'Potvrdit tyto globální změny?',
  casConflictNotice:
    'Nastavení bylo mezitím uloženo v jiném okně nebo jiným správcem. Načtěte nejnovější verzi a změnu zopakujte.',
  reloadLatestBtn: 'Načíst nejnovější nastavení',
  versionMeta: (revision) => `Verze nastavení: ${revision}`,
  savedRevNotice: (revision) => `Globální nastavení uloženo (verze ${revision})`,
  offlineSaveHint: 'Pro uložení globálních změn potřebujete připojení k internetu.',
  linksHeading: 'Generátor testovacích odkazů',
  fieldLinkType: 'Typ odkazu',
  fieldInviteInput: 'Zvací odkaz výletu',
  fieldVariant: 'Varianta',
  fieldOutput: 'Odkaz ke sdílení',
  linkSiteOption: 'Hlavní stránka',
  linkInviteOption: 'Zvací odkaz',
  invitePlaceholder: 'Vložte zvací odkaz výletu…',
  pasteFromClipboardBtn: 'Vložit ze schránky',
  clearInputBtn: 'Vymazat',
  clipboardFailedErr: 'Nepodařilo se přečíst schránku. Vložte odkaz ručně.',
  invalidInviteErr: 'Vložte platný zvací odkaz obsahující #/t/<výlet>?k=<klíč>.',
  variantGuestOnLabel: `${GLOSSARY.cs.guestModeBadge} ZAP`,
  variantAccountOnlyLabel: 'Jen s účtem',
  copyLinkBtn: 'Zkopírovat odkaz',
  copiedLinkBtn: 'Zkopírováno!',
  shareLinkBtn: 'Sdílet',
  sharedLinkBtn: 'Sdílení otevřeno!',
  urlDisabledWarn:
    'Přepsání přes odkaz je momentálně VYPNUTO — příjemci uvidí globální nastavení.',
  enableInFlagsBtn: 'Povolit v záložce Funkce →',
};

const EN_ADMIN_FLAGS_STRINGS: AdminFlagsDictionary = {
  adminHeaderLabel: GLOSSARY.en.adminDestination,
  adminPendingAria: (count) =>
    count === 1
      ? `${GLOSSARY.en.adminDestination} — 1 pending approval`
      : `${GLOSSARY.en.adminDestination} — ${count} pending approvals`,
  consoleHeading: 'Platform Admin',
  consoleTabsAriaLabel: 'Platform admin sections',
  adminDeepLinkLoading: 'Checking admin access…',
  tabApprovals: (count) => `Approvals (${count})`,
  tabFlags: 'Flags',
  tabLinks: 'Links',
  liveGuestOnBadge: `Live: ${GLOSSARY.en.guestModeBadge}`,
  liveGuestOffBadge: 'Live: Account-only',
  liveSnowOnBadge: 'Snow: ON',
  unsavedBadge: 'Unsaved changes',
  flagsLoadingText: 'Loading feature settings…',
  flagsLoadErrorText: 'Could not load current feature settings from the server.',
  flagsRetryBtn: 'Retry',
  guestFlagTitle: `${GLOSSARY.en.guestModeBadge} (“${GLOSSARY.en.continueAsGuest}”)`,
  guestFlagDesc:
    'Default ON (guest mode enabled when flag_guest is omitted; toggle OFF for Account-only). Existing guests keep full access.',
  snowFlagTitle: 'Christmas snowfall',
  snowFlagDesc:
    'Default OFF. When on, gentle snow falls in the background; anyone can turn it off (automatically off when reduced motion is enabled).',
  snowPreviewNotePrefix: 'Preview in one tab:',
  snowPreviewNoteSuffix:
    '(requires link overrides ON and stays hidden if turned off in Profile).',
  allowUrlTitle: 'Allow link overrides (flag_*)',
  allowUrlDesc:
    'Lets shared flag_guest or flag_snow links override the global setting for that browser tab (display preference only — trip security rules are unchanged).',
  badgeOn: 'ON',
  badgeOff: 'OFF',
  saveGlobalBtn: 'Save global change',
  resetDraftBtn: 'Reset',
  confirmSaveBtn: 'Confirm & save',
  cancelBtn: 'Cancel',
  confirmGuestOnly: (nextOn) =>
    `Switch global ${GLOSSARY.en.guestModeBadge} to ${nextOn ? 'ON' : 'OFF'} for all new visitors?`,
  confirmSnowOnly: (nextOn) =>
    nextOn
      ? 'Turn Christmas snowfall ON for all users?'
      : 'Turn Christmas snowfall OFF for all users?',
  confirmUrlOnly: (nextOn) =>
    nextOn
      ? 'Enable link overrides (flag_*) globally?'
      : 'Disable link overrides (flag_*) globally? Shared variant links will follow the global setting instead.',
  confirmBothTitle: 'Confirm these global changes?',
  casConflictNotice:
    'Settings were updated in another tab or by another admin. Reload the latest version before saving again.',
  reloadLatestBtn: 'Reload latest settings',
  versionMeta: (revision) => `Config version: ${revision}`,
  savedRevNotice: (revision) => `Global settings saved (version ${revision})`,
  offlineSaveHint: 'An internet connection is required to save global settings.',
  linksHeading: 'Shareable Variant Links',
  fieldLinkType: 'Link type',
  fieldInviteInput: 'Trip invite link',
  fieldVariant: 'Variant',
  fieldOutput: 'Shareable link',
  linkSiteOption: 'Main Website',
  linkInviteOption: 'Trip Invite',
  invitePlaceholder: 'Paste a trip invite link…',
  pasteFromClipboardBtn: 'Paste from clipboard',
  clearInputBtn: 'Clear',
  clipboardFailedErr: 'Could not read the clipboard. Please paste the link manually.',
  invalidInviteErr: 'Paste a valid trip invite link containing #/t/<trip>?k=<secret>.',
  variantGuestOnLabel: `${GLOSSARY.en.guestModeBadge} ON`,
  variantAccountOnlyLabel: 'Account-only',
  copyLinkBtn: 'Copy link',
  copiedLinkBtn: 'Copied!',
  shareLinkBtn: 'Share',
  sharedLinkBtn: 'Share sheet opened!',
  urlDisabledWarn:
    'Link overrides are currently OFF — recipients will follow the global setting instead.',
  enableInFlagsBtn: 'Enable in Flags →',
};

export const ADMIN_FLAGS_STRINGS: Record<Locale, AdminFlagsDictionary> = {
  sk: SK_ADMIN_FLAGS_STRINGS,
  cs: CS_ADMIN_FLAGS_STRINGS,
  en: EN_ADMIN_FLAGS_STRINGS,
};

export function getAdminFlagsStrings(locale: Locale): AdminFlagsDictionary {
  return ADMIN_FLAGS_STRINGS[locale] ?? SK_ADMIN_FLAGS_STRINGS;
}
