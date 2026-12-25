/**
 * src/i18n/adminFlagsStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for the Option 1 Top-Bar Platform Admin Console (`Approvals | Flags | Links`),
 * Feature Flags controls, and registry-driven Shareable Links generator (Spec v2.3).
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
  liveNotLoadedBadge: string;
  liveSnowOnBadge: string;
  unsavedBadge: string;
  flagsLoadingText: string;
  flagsLoadErrorText: string;
  flagsRetryBtn: string;
  guestFlagTitle: string;
  guestFlagDesc: string;
  snowFlagTitle: string;
  snowFlagDesc: string;
  allowUrlTitle: string;
  allowUrlDesc: string;
  createInLinksBtn: string;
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
  fieldFlagOverrides: string;
  fieldOutput: string;
  linkSiteOption: string;
  linkInviteOption: string;
  invitePlaceholder: string;
  pasteFromClipboardBtn: string;
  busyPastingLabel: string;
  clearInputBtn: string;
  clipboardFailedErr: string;
  clipboardEmptyErr: string;
  invalidInviteErr: string;
  invalidInviteOutputHint: string;
  linkGuestTitle: string;
  linkSnowTitle: string;
  linkGuestCaveat: string;
  linkSnowCaveat: string;
  overrideGlobalOption: string;
  overrideGlobalOptionAria: (isOn: boolean | null) => string;
  globalIsOnText: string;
  globalIsOffText: string;
  globalNotLoadedText: string;
  noOverridesSummary: string;
  overridesCountSummary: (count: number) => string;
  overridesCountDisabledSummary: (count: number) => string;
  resetOverridesBtn: string;
  emptyInviteOutputHint: string;
  pastedOverridesLoadedNotice: (flags: string) => string;
  pastedOverridesKeptNotice: (flags: string) => string;
  loadPastedOverridesBtn: string;
  testingHint: string;
  testingInviteSnowHint: string;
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
  liveNotLoadedBadge: 'Aktívne: Nenačítané',
  liveSnowOnBadge: 'Sneženie: ZAP',
  unsavedBadge: 'Neuložené zmeny',
  flagsLoadingText: 'Načítavam nastavenia funkcií…',
  flagsLoadErrorText: 'Nepodarilo sa načítať aktuálne nastavenia funkcií zo servera.',
  flagsRetryBtn: 'Skúsiť znova',
  guestFlagTitle: `${GLOSSARY.sk.guestModeBadge} („${GLOSSARY.sk.continueAsGuest}“)`,
  guestFlagDesc:
    'Návštevníci môžu pokračovať bez účtu. Po vypnutí je potrebný účet; existujúci hostia nestratia prístup.',
  snowFlagTitle: 'Vianočné sneženie',
  snowFlagDesc:
    'Jemne sneží na pozadí. Každý si sneženie môže vypnúť v časti Profil; pri obmedzení pohybu sa nezobrazí.',
  allowUrlTitle: 'Povoliť prepísanie cez odkazy (flag_*)',
  allowUrlDesc:
    'Odkaz s parametrom flag_* má v danej karte prednosť pred globálnym nastavením. Mení len zobrazenie, nie prístupové práva k výletom.',
  createInLinksBtn: 'Vytvoriť odkaz v záložke Odkazy →',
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
      ? 'Povoliť prepísanie cez odkazy (flag_*)?'
      : 'Zakázať prepísanie cez odkazy (flag_*)? Zdieľané odkazy sa budú riadiť globálnym nastavením.',
  confirmBothTitle: 'Potvrdiť tieto globálne zmeny?',
  casConflictNotice:
    'Nastavenie bolo medzitým uložené v inom okne alebo iným správcom. Načítajte najnovšiu verziu a zmenu zopakujte.',
  reloadLatestBtn: 'Načítať najnovšie nastavenie',
  versionMeta: (revision) => `Verzia nastavenia: ${revision}`,
  savedRevNotice: (revision) => `Globálne nastavenie uložené (verzia ${revision})`,
  offlineSaveHint: 'Na uloženie globálnych zmien potrebujete internetové pripojenie.',
  linksHeading: 'Generátor odkazov',
  fieldLinkType: 'Typ odkazu',
  fieldInviteInput: 'Pozývací odkaz výletu',
  fieldFlagOverrides: 'Funkcie v odkaze',
  fieldOutput: 'Odkaz na zdieľanie',
  linkSiteOption: 'Hlavná stránka',
  linkInviteOption: 'Pozývací odkaz',
  invitePlaceholder: 'Vložte pozývací odkaz výletu…',
  pasteFromClipboardBtn: 'Vložiť zo schránky',
  busyPastingLabel: 'Vkladám…',
  clearInputBtn: 'Vymazať',
  clipboardFailedErr: 'Nepodarilo sa prečítať schránku. Vložte odkaz manuálne.',
  clipboardEmptyErr: 'Schránka je prázdna. Vložte odkaz manuálne.',
  invalidInviteErr: 'Vložte platný pozývací odkaz obsahujúci #/t/<výlet>?k=<kľúč>.',
  invalidInviteOutputHint: 'Odkaz sa vytvorí po vložení platného pozývacieho odkazu.',
  linkGuestTitle: GLOSSARY.sk.guestModeBadge,
  linkSnowTitle: 'Vianočné sneženie',
  linkGuestCaveat: 'Pri VYP je potrebný účet.',
  linkSnowCaveat:
    'Nezobrazí sa, ak má príjemca sneženie vypnuté v časti Profil alebo má zapnuté obmedzenie pohybu.',
  overrideGlobalOption: 'Globálne',
  overrideGlobalOptionAria: (isOn) =>
    isOn === null
      ? 'Globálne (nenačítané)'
      : `Globálne (aktuálne ${isOn ? 'ZAP' : 'VYP'})`,
  globalIsOnText: 'Globálne je ZAP.',
  globalIsOffText: 'Globálne je VYP.',
  globalNotLoadedText: 'Globálne nastavenie nie je načítané.',
  noOverridesSummary: 'Bez prepísaní — odkaz sa riadi globálnym nastavením.',
  overridesCountSummary: (count) => `Prepísania v odkaze: ${count}`,
  overridesCountDisabledSummary: (count) => `Prepísania v odkaze: ${count} — teraz sa nepoužijú`,
  resetOverridesBtn: 'Všetko na globálne',
  emptyInviteOutputHint: 'Najprv vložte pozývací odkaz.',
  pastedOverridesLoadedNotice: (flags) => `Prevzaté z vloženého odkazu: ${flags}`,
  pastedOverridesKeptNotice: (flags) =>
    `Vložený odkaz obsahoval iné prepísania (${flags}). Vaše voľby nižšie zostali zachované.`,
  loadPastedOverridesBtn: 'Nahradiť voľbami z odkazu',
  testingHint:
    'Na vyskúšanie otvorte odkaz v novom súkromnom okne. Prepísanie platí v karte, kým ju nezatvoríte.',
  testingInviteSnowHint: 'Sneženie sa zobrazí až po vstupe do výletu.',
  copyLinkBtn: 'Skopírovať odkaz',
  copiedLinkBtn: 'Skopírované!',
  shareLinkBtn: 'Zdieľať',
  sharedLinkBtn: 'Zdieľanie otvorené!',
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
  liveNotLoadedBadge: 'Aktivní: Nenačteno',
  liveSnowOnBadge: 'Sněžení: ZAP',
  unsavedBadge: 'Neuložené změny',
  flagsLoadingText: 'Načítám nastavení funkcí…',
  flagsLoadErrorText: 'Nepodařilo se načíst aktuální nastavení funkcí ze serveru.',
  flagsRetryBtn: 'Zkusit znovu',
  guestFlagTitle: `${GLOSSARY.cs.guestModeBadge} („${GLOSSARY.cs.continueAsGuest}“)`,
  guestFlagDesc:
    'Návštěvníci mohou pokračovat bez účtu. Po vypnutí je potřeba účet; stávající hosté neztratí přístup.',
  snowFlagTitle: 'Vánoční sněžení',
  snowFlagDesc:
    'Jemně sněží na pozadí. Každý si sněžení může vypnout v části Profil; při omezení pohybu se nezobrazí.',
  allowUrlTitle: 'Povolit přepsání přes odkazy (flag_*)',
  allowUrlDesc:
    'Odkaz s parametrem flag_* má v dané kartě přednost před globálním nastavením. Mění jen zobrazení, ne přístupová práva k výletům.',
  createInLinksBtn: 'Vytvořit odkaz v záložce Odkazy →',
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
      ? 'Povolit přepsání přes odkazy (flag_*)?'
      : 'Zakázat přepsání přes odkazy (flag_*)? Sdílené odkazy se budou řídit globálním nastavením.',
  confirmBothTitle: 'Potvrdit tyto globální změny?',
  casConflictNotice:
    'Nastavení bylo mezitím uloženo v jiném okně nebo jiným správcem. Načtěte nejnovější verzi a změnu zopakujte.',
  reloadLatestBtn: 'Načíst nejnovější nastavení',
  versionMeta: (revision) => `Verze nastavení: ${revision}`,
  savedRevNotice: (revision) => `Globální nastavení uloženo (verze ${revision})`,
  offlineSaveHint: 'Pro uložení globálních změn potřebujete připojení k internetu.',
  linksHeading: 'Generátor odkazů',
  fieldLinkType: 'Typ odkazu',
  fieldInviteInput: 'Zvací odkaz výletu',
  fieldFlagOverrides: 'Funkce v odkazu',
  fieldOutput: 'Odkaz ke sdílení',
  linkSiteOption: 'Hlavní stránka',
  linkInviteOption: 'Zvací odkaz',
  invitePlaceholder: 'Vložte zvací odkaz výletu…',
  pasteFromClipboardBtn: 'Vložit ze schránky',
  busyPastingLabel: 'Vkládám…',
  clearInputBtn: 'Vymazat',
  clipboardFailedErr: 'Nepodařilo se přečíst schránku. Vložte odkaz ručně.',
  clipboardEmptyErr: 'Schránka je prázdná. Vložte odkaz ručně.',
  invalidInviteErr: 'Vložte platný zvací odkaz obsahující #/t/<výlet>?k=<klíč>.',
  invalidInviteOutputHint: 'Odkaz se vytvoří po vložení platného zvacího odkazu.',
  linkGuestTitle: GLOSSARY.cs.guestModeBadge,
  linkSnowTitle: 'Vánoční sněžení',
  linkGuestCaveat: 'Při VYP je potřeba účet.',
  linkSnowCaveat:
    'Nezobrazí se, pokud má příjemce sněžení vypnuté v části Profil nebo má zapnuté omezení pohybu.',
  overrideGlobalOption: 'Globální',
  overrideGlobalOptionAria: (isOn) =>
    isOn === null
      ? 'Globální (nenačteno)'
      : `Globální (aktuálně ${isOn ? 'ZAP' : 'VYP'})`,
  globalIsOnText: 'Globálně je ZAP.',
  globalIsOffText: 'Globálně je VYP.',
  globalNotLoadedText: 'Globální nastavení není načteno.',
  noOverridesSummary: 'Bez přepsání — odkaz se řídí globálním nastavením.',
  overridesCountSummary: (count) => `Přepsání v odkazu: ${count}`,
  overridesCountDisabledSummary: (count) => `Přepsání v odkazu: ${count} — teď se nepoužijí`,
  resetOverridesBtn: 'Vše na globální',
  emptyInviteOutputHint: 'Nejprve vložte zvací odkaz.',
  pastedOverridesLoadedNotice: (flags) => `Převzato z vloženého odkazu: ${flags}`,
  pastedOverridesKeptNotice: (flags) =>
    `Vložený odkaz obsahoval jiná přepsání (${flags}). Vaše volby níže zůstaly zachovány.`,
  loadPastedOverridesBtn: 'Nahradit volbami z odkazu',
  testingHint:
    'Pro vyzkoušení otevřete odkaz v novém soukromém okně. Přepsání platí v kartě, dokud ji nezavřete.',
  testingInviteSnowHint: 'Sněžení se zobrazí až po vstupu do výletu.',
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
  liveNotLoadedBadge: 'Live: Not loaded',
  liveSnowOnBadge: 'Snow: ON',
  unsavedBadge: 'Unsaved changes',
  flagsLoadingText: 'Loading feature settings…',
  flagsLoadErrorText: 'Could not load current feature settings from the server.',
  flagsRetryBtn: 'Retry',
  guestFlagTitle: `${GLOSSARY.en.guestModeBadge} (“${GLOSSARY.en.continueAsGuest}”)`,
  guestFlagDesc:
    'Visitors can continue without an account. When off, an account is required; existing guests keep access.',
  snowFlagTitle: 'Christmas snowfall',
  snowFlagDesc:
    'Gentle snow falls in the background. Anyone can turn it off in Profile; it stays hidden with reduced motion.',
  allowUrlTitle: 'Allow link overrides (flag_*)',
  allowUrlDesc:
    'A link with a flag_* parameter overrides the global setting in that browser tab. It changes display only, not trip access.',
  createInLinksBtn: 'Create a link in Links →',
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
      : 'Disable link overrides (flag_*) globally? Shared links will follow the global setting instead.',
  confirmBothTitle: 'Confirm these global changes?',
  casConflictNotice:
    'Settings were updated in another tab or by another admin. Reload the latest version before saving again.',
  reloadLatestBtn: 'Reload latest settings',
  versionMeta: (revision) => `Config version: ${revision}`,
  savedRevNotice: (revision) => `Global settings saved (version ${revision})`,
  offlineSaveHint: 'An internet connection is required to save global settings.',
  linksHeading: 'Link generator',
  fieldLinkType: 'Link type',
  fieldInviteInput: 'Trip invite link',
  fieldFlagOverrides: 'Features in this link',
  fieldOutput: 'Shareable link',
  linkSiteOption: 'Main website',
  linkInviteOption: 'Trip invite',
  invitePlaceholder: 'Paste a trip invite link…',
  pasteFromClipboardBtn: 'Paste from clipboard',
  busyPastingLabel: 'Pasting…',
  clearInputBtn: 'Clear',
  clipboardFailedErr: 'Could not read the clipboard. Please paste the link manually.',
  clipboardEmptyErr: 'Clipboard is empty. Please paste the link manually.',
  invalidInviteErr: 'Paste a valid trip invite link containing #/t/<trip>?k=<secret>.',
  invalidInviteOutputHint: 'Enter a valid invite link above to generate a link.',
  linkGuestTitle: GLOSSARY.en.guestModeBadge,
  linkSnowTitle: 'Christmas snowfall',
  linkGuestCaveat: 'OFF requires an account.',
  linkSnowCaveat: 'Hidden if the recipient turned snow off in Profile or uses reduced motion.',
  overrideGlobalOption: 'Global',
  overrideGlobalOptionAria: (isOn) =>
    isOn === null ? 'Global (not loaded)' : `Global (currently ${isOn ? 'ON' : 'OFF'})`,
  globalIsOnText: 'Global is ON.',
  globalIsOffText: 'Global is OFF.',
  globalNotLoadedText: 'Global setting not loaded.',
  noOverridesSummary: 'No overrides — the link follows the global settings.',
  overridesCountSummary: (count) => `Overrides in this link: ${count}`,
  overridesCountDisabledSummary: (count) => `Overrides in this link: ${count} — not applied right now`,
  resetOverridesBtn: 'Reset all to global',
  emptyInviteOutputHint: 'Paste an invite link first.',
  pastedOverridesLoadedNotice: (flags) => `Taken from the pasted link: ${flags}`,
  pastedOverridesKeptNotice: (flags) =>
    `Pasted link included different overrides (${flags}). Your selections below were kept.`,
  loadPastedOverridesBtn: 'Replace with link’s flags',
  testingHint:
    'To test, open the link in a new private window. An override stays active in that tab until you close it.',
  testingInviteSnowHint: 'Snow appears only after joining the trip.',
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
