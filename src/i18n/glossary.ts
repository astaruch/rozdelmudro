/**
 * src/i18n/glossary.ts
 *
 * Canonical per-locale UI glossary constants reused across dictionaries so standalone
 * buttons, tabs, badges, and headings stay 100% consistent across every screen
 * (changing a label here updates Landing, Guest Home, Invite, Profile, and Install Guide once).
 *
 * Full sentences keep natural Slovak/Czech grammatical declension (e.g. `z režimu hosťa`,
 * `v Profile`, `do výletu`) and are guarded against legacy drift by
 * `src/__tests__/designAndI18nGuardrails.test.ts`.
 */
import type { Locale } from '../domain/types';

export interface LocaleGlossary {
  logIn: string;
  signUp: string;
  logOut: string;
  continueAsGuest: string;
  guestModeBadge: string;
  tripInviteEyebrow: string;
  haveInviteLinkBtn: string;
  openTripViaInviteTitle: string;
  profileDestination: string;
  adminDestination: string;
  visualGuideBtn: string;
}

export const GLOSSARY: Record<Locale, LocaleGlossary> = {
  sk: {
    logIn: 'Prihlásiť sa',
    signUp: 'Vytvoriť účet',
    logOut: 'Odhlásiť sa',
    continueAsGuest: 'Pokračovať bez účtu',
    guestModeBadge: 'Režim hosťa',
    tripInviteEyebrow: 'Pozvánka na výlet',
    haveInviteLinkBtn: 'Mám pozývací odkaz',
    openTripViaInviteTitle: 'Otvoriť výlet cez pozývací odkaz',
    profileDestination: 'Profil',
    adminDestination: 'Admin',
    visualGuideBtn: 'Obrázkový návod',
  },
  cs: {
    logIn: 'Přihlásit se',
    signUp: 'Vytvořit účet',
    logOut: 'Odhlásit se',
    continueAsGuest: 'Pokračovat bez účtu',
    guestModeBadge: 'Režim hosta',
    tripInviteEyebrow: 'Pozvánka na výlet',
    haveInviteLinkBtn: 'Mám zvací odkaz',
    openTripViaInviteTitle: 'Otevřít výlet přes zvací odkaz',
    profileDestination: 'Profil',
    adminDestination: 'Admin',
    visualGuideBtn: 'Obrázkový návod',
  },
  en: {
    logIn: 'Log in',
    signUp: 'Sign up',
    logOut: 'Log out',
    continueAsGuest: 'Continue as guest',
    guestModeBadge: 'Guest mode',
    tripInviteEyebrow: 'Trip invite',
    haveInviteLinkBtn: 'I have an invite link',
    openTripViaInviteTitle: 'Open Trip via Invite Link',
    profileDestination: 'Profile',
    adminDestination: 'Admin',
    visualGuideBtn: 'Visual guide',
  },
};

export function getLocaleGlossary(locale: Locale): LocaleGlossary {
  return GLOSSARY[locale] ?? GLOSSARY.sk;
}
