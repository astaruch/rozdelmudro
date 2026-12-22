/**
 * src/i18n/onboardingStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for Onboarding v2:
 * - Welcome Landing (`W1`), Guest Home (`W1b`), Signed-In Empty (`W2`), Degraded Home
 * - Cold denied-link notices, auth-revoked notice, tunneled header controls
 * - Invite Step 1 (`S1-B`), chat webview flow, 3-step iOS `nainštalujete` guide, post-join `iOS-1+` guard
 * - Invite Step 1b (reload-safe merge consent with confirmed-trips gate)
 * - Invite Step 2 (`D6-A` account switch, `isClaimedByMe`, `M1` social proof, `C1` radio, `D2-A` `M2` list)
 *
 * Zero decorative emojis and zero non-synthetic PII.
 */
import type { Locale } from '../domain/types';
import { GLOSSARY } from './glossary';

export interface OnboardingDictionary {
  // Tunneled header & neutral boot
  headerLangAriaLabel: string;
  headerThemeSwitchLightAria: string;
  headerThemeSwitchDarkAria: string;
  headerBackBtn: string;
  bootingTitle: (brandName: string) => string;
  bootingBody: string;

  // Welcome Landing (`W1`) & Paste Invite
  landingTagline: string;
  landingSubtitle: string;
  landingSubtitleAccountOnly: string;
  landingOrDivider: string;
  landingInviteOnlyNote: string;
  authRevokedNotice: string;
  continueAsGuestBtn: string;
  guestInfoAriaLabel: string;
  guestInfoBody: string;
  guestInfoIosSevenDayNote: string;
  compareOptionsBtn: string;
  compareTitle: string;
  compareSubtitle: string;
  compareCloseBtn: string;
  compareColFeature: string;
  compareLevelGuest: string;
  compareLevelGuestPin: string;
  compareLevelAccount: string;
  compareRowExpenses: string;
  compareRowReopen: string;
  compareRowPayments: string;
  compareRowPush: string;
  compareRowAdmin: string;
  compareValIncluded: string;
  compareValNotIncluded: string;
  compareValViaLink: string;
  compareValViaLinkPin: string;
  compareValViaEmail: string;
  compareValTripIban: string;
  compareValAllTripsIban: string;
  compareValThisDevice: string;
  compareValAllDevices: string;
  haveInviteLinkBtn: string;
  standalonePasteTitle: string;
  pasteClearBtn: string;
  pasteOpeningBtn: string;
  demoCardEyebrow: string;
  demoCardSub: string;
  demoCardCta: string;
  demoExitToWelcomeBtn: string;

  // Guest Home (`W1b`)
  guestModeBadge: string;
  guestHomeTitle: string;
  guestHomeSub: string;
  guestHomeBackToLoginBtn: string;

  // Signed-In Empty (`W2`)
  accountLabel: (email: string) => string;
  signedEmptyTitle: string;
  signedEmptySub: string;
  signedEmptyNote: string;
  w2UnverifiedBody: string;
  w2CheckVerifiedBtn: string;
  w2ResendVerifyBtn: string;
  w2AdminCheckFailedNote: string;

  // Degraded Home (Row 8)
  degradedTitle: string;
  degradedBody: string;

  // Cold denied-link notice (`W1` / `W1b` / `W2` / `HomeView`)
  deniedLinkTitle: string;
  deniedLinkBodyGuest: string;
  deniedLinkBodySignedIn: string;

  // Invite Step 1 (`S1-B`), Webview & 3-Step iOS Guide
  inviteEyebrow: string;
  inviteAccountResolvingTitle: string;
  inviteAccountResolvingFailedBody: string;
  invitePreviewRefreshFailedBody: string;
  inviteStep1Title: string;
  inviteStep1TitleAccountOnly: string;
  inviteAccountHelper: string;
  profileNotLoggedInBadge: string;
  profileNotLoggedInDesc: string;
  inviteGuestHelper: string;
  webviewGuestTitle: string;
  webviewGuestBody: string;
  webviewShowLinkBtn: string;
  webviewContinueHereBtn: string;
  iosGuideTitle: string;
  iosGuideBodySafari: string;
  iosGuideBodyOtherBrowser: string;
  iosStep1: string;
  iosStep2Safari: string;
  iosStep2OtherBrowser: string;
  iosStep3: string;
  iosOpenGuideBtn: string;
  iosContinueSafariBtn: string;
  iosContinueBrowserBtn: string;

  // Post-join `iOS-1+` guard (`PwaInstallGuideModal` & `PushAndInstallCard`)
  iosGuestPostJoinWarningTitle: string;
  iosGuestPostJoinWarningBody: string;

  // Invite Step 1b (Reload-safe merge consent)
  mergeStepTag: string;
  mergeTitle: (count: number) => string;
  mergeBody: (email: string, tripName: string, count: number) => string;
  mergeAcceptBtn: (count: number) => string;
  mergeDiscardBtn: string;
  mergeDiscardConfirmTitle: string;
  mergeDiscardConfirmBody: (count: number, tripName: string) => string;
  mergeDiscardConfirmBtn: string;
  mergeTripsLoadingHint: string;
  mergeTripsConfirmFailedBody: string;

  // Invite Step 2 (`D6-A` Switch Account, `isClaimedByMe`, `M1`, `C1`, `D2-A` `M2`)
  step2Tag: string;
  switchAccountBtn: string;
  switchGuestBtn: (name: string) => string;
  switchAccountConfirmTitle: (email: string | null) => string;
  switchAccountConfirmBody: (
    tripName: string,
    isGuest: boolean,
    otherGuestTripsCount?: number,
  ) => string;
  switchAccountConfirmBtn: string;
  switchGuestConfirmBtn: string;
  switchingAccountBody: string;
  step2Title: string;
  socialProof: (names: readonly string[], remainingCount: number) => string;
  alreadyJoinedCardTitle: (name: string) => string;
  alreadyJoinedCardBtn: string;
  availableHeading: (count: number) => string;
  takenHeading: (count: number) => string;
  takenAdminHint: string;
  jumpToTakenLink: string;
  notOnListLabel: string;
  customNameLabel: string;
  customNamePlaceholder: string;
  dupAvailableWarn: (name: string) => string;
  dupAvailableSelectBtn: (name: string) => string;
  dupTakenWarn: (name: string) => string;
  selectRequiredErr: string;
  selectYourNameCta: string;
  continueAsBtn: (name: string) => string;
  continueAsNewBtn: (name: string) => string;
  joiningTripBtn: string;
  pinHint: string;
  pinLabel: string;
  pinConfirmBtn: string;
  takenBadge: string;
  inUseBadge: string;
  accountLockedBadge: string;
  confirmTakeoverTitle: (name: string) => string;
  confirmTakeoverBody: string;
  confirmTakeoverCheckboxLabel: string;
  confirmTakeoverRequiredErr: string;
  showAllTakenBtn: (count: number) => string;
  showLessTakenBtn: string;
}

const SK_ONBOARDING_STRINGS: OnboardingDictionary = {
  headerLangAriaLabel: 'Jazyk aplikácie',
  headerThemeSwitchLightAria: 'Prepnúť na svetlý režim',
  headerThemeSwitchDarkAria: 'Prepnúť na tmavý režim',
  headerBackBtn: '← Späť',
  bootingTitle: (brandName) => brandName,
  bootingBody: 'Načítavam vaše výlety…',

  landingTagline: 'Rozdeľte výdavky z výletu férovo — aj offline.',
  landingSubtitle: 'Prihláste sa, pokračujte bez účtu alebo si prezrite ukážkový výlet.',
  landingSubtitleAccountOnly: 'Prihláste sa, vytvorte si účet alebo si prezrite ukážkový výlet.',
  landingOrDivider: 'alebo',
  landingInviteOnlyNote: 'Výlety zakladá správca výletu — pripojíte sa cez pozývací odkaz.',
  authRevokedNotice: 'Vaša relácia skončila — prihláste sa znova.',
  continueAsGuestBtn: GLOSSARY.sk.continueAsGuest,
  guestInfoAriaLabel: 'Ako funguje používanie bez účtu',
  guestInfoBody:
    'Bez účtu môžete hneď zapisovať výdavky a platiť cez QR. Kedykoľvek v nastaveniach výletu si pridáte 4-miestny PIN alebo si vytvoríte účet na IBAN, notifikácie a synchronizáciu medzi zariadeniami.',
  guestInfoIosSevenDayNote: 'Poznámka pre iOS: Safari vás môže po týždni bez použitia zabudnúť.',
  compareOptionsBtn: 'Porovnať možnosti',
  compareTitle: 'Bez účtu, PIN alebo účet?',
  compareSubtitle: 'Začnite jednoducho bez účtu a úroveň ochrany si kedykoľvek zvýšte.',
  compareCloseBtn: 'Zavrieť',
  compareColFeature: 'Funkcia',
  compareLevelGuest: 'Bez účtu',
  compareLevelGuestPin: 'Bez účtu + PIN',
  compareLevelAccount: 'Účet',
  compareRowExpenses: 'Výdavky, delenie a platby ostatným',
  compareRowReopen: 'Otvorenie na inom telefóne',
  compareRowPayments: 'Vlastný IBAN na príjem platieb',
  compareRowPush: 'Upozornenia',
  compareRowAdmin: 'Zakladanie a správa výletov',
  compareValIncluded: 'Áno',
  compareValNotIncluded: 'Nie je dostupné',
  compareValViaLink: 'Cez odkaz',
  compareValViaLinkPin: 'Odkaz + PIN',
  compareValViaEmail: 'E-mailom',
  compareValTripIban: 'Tento výlet',
  compareValAllTripsIban: 'Všetky výlety',
  compareValThisDevice: 'Toto zariadenie',
  compareValAllDevices: 'Všetky zariadenia',
  haveInviteLinkBtn: GLOSSARY.sk.haveInviteLinkBtn,
  standalonePasteTitle: GLOSSARY.sk.openTripViaInviteTitle,
  pasteClearBtn: 'Vymazať',
  pasteOpeningBtn: 'Overujem pozvánku…',
  demoCardEyebrow: 'Vyskúšajte bez registrácie',
  demoCardSub: 'Prezrite si hotové výdavky, vyrovnanie a QR platby na jedno kliknutie.',
  demoCardCta: 'Pozrieť ukážkový výlet',
  demoExitToWelcomeBtn: '← Späť na úvod',

  guestModeBadge: GLOSSARY.sk.guestModeBadge,
  guestHomeTitle: 'Používate aplikáciu bez účtu',
  guestHomeSub:
    'Vložte pozývací odkaz od priateľov alebo si jedným kliknutím pozrite ukážkový výlet. Účet si môžete vytvoriť kedykoľvek neskôr.',
  guestHomeBackToLoginBtn: 'Prihlásiť sa alebo vytvoriť účet',

  accountLabel: (email) => `Účet: ${email}`,
  signedEmptyTitle: 'Zatiaľ nemáte žiadny výlet',
  signedEmptySub:
    'Vložte pozývací odkaz od priateľov alebo si jedným kliknutím pozrite ukážkový výlet.',
  signedEmptyNote:
    'Nový výlet si môžete vyžiadať, keď budete členom aspoň jedného výletu a overíte si e-mail.',
  w2UnverifiedBody:
    'Na e-mail sme poslali overovací odkaz. Po overení budete môcť žiadať aj o vlastné nové výlety.',
  w2CheckVerifiedBtn: 'Overiť stav',
  w2ResendVerifyBtn: 'Poslať znova',
  w2AdminCheckFailedNote: 'Nepodarilo sa overiť správcovský prístup.',

  degradedTitle: 'Nepodarilo sa načítať vaše výlety',
  degradedBody:
    'Skontrolujte pripojenie a skúste to znova. Aj bez pripojenia si môžete pozrieť ukážkový výlet.',

  deniedLinkTitle: 'K tomuto výletu nemáte prístup',
  deniedLinkBodyGuest:
    'Prihláste sa, ak už do výletu patríte, alebo si z četu skopírujte pozývací odkaz a vložte ho nižšie.',
  deniedLinkBodySignedIn:
    'Tento účet do výletu nepatrí. Vložte pozývací odkaz od priateľov alebo zmeňte účet.',

  inviteEyebrow: GLOSSARY.sk.tripInviteEyebrow,
  inviteAccountResolvingTitle: 'Overujem pozvánku…',
  inviteAccountResolvingFailedBody:
    'Nepodarilo sa overiť stav vášho účtu. Skontrolujte pripojenie a skúste to znova.',
  invitePreviewRefreshFailedBody:
    'Nepodarilo sa aktualizovať pozvánku pre váš účet. Skúste to znova.',
  inviteStep1Title: 'Ako sa chcete pripojiť?',
  inviteStep1TitleAccountOnly: 'Prihláste sa alebo si vytvorte účet',
  inviteAccountHelper: 'Vaše výlety a platobné údaje budú dostupné na každom zariadení.',
  profileNotLoggedInBadge: 'Bez prihlásenia',
  profileNotLoggedInDesc:
    'Prihláste sa alebo si vytvorte účet, aby boli vaše výlety a platobné údaje dostupné na každom zariadení.',
  inviteGuestHelper: 'Bez hesla — PIN alebo účet si môžete pridať kedykoľvek neskôr.',
  webviewGuestTitle: 'Otvorené v četovej aplikácii (WhatsApp, Telegram, Messenger a i.)',
  webviewGuestBody:
    'Prehliadač v čete môže pri zatvorení zabudnúť režim hosťa. Odporúčame vytvoriť si účet vyššie, alebo si odkaz skopírovať a otvoriť v Safari / Chrome.',
  webviewShowLinkBtn: 'Nefunguje kopírovanie? Zobraziť odkaz',
  webviewContinueHereBtn: 'Pokračovať zatiaľ tu',
  iosGuideTitle: 'Odporúčanie pre iOS (iPhone / iPad): nainštalujte si aplikáciu najskôr',
  iosGuideBodySafari:
    'iOS oddeľuje dáta zo Safari a z ikony na ploche. Keď si aplikáciu nainštalujete teraz, váš výlet a meno zostanú priamo v nej.',
  iosGuideBodyOtherBrowser:
    'iOS oddeľuje dáta z prehliadača a z ikony na ploche. Keď si aplikáciu nainštalujete teraz, váš výlet a meno zostanú priamo v nej.',
  iosStep1: 'Skopírujte pozývací odkaz tlačidlom nižšie.',
  iosStep2Safari:
    'V Safari klepnite na Zdieľať → Pridať na plochu (ak treba, otvorte obrázkový návod).',
  iosStep2OtherBrowser:
    'V prehliadači klepnite na Zdieľať → Pridať na plochu (ak treba, otvorte obrázkový návod).',
  iosStep3: `Otvorte aplikáciu z ikony na ploche a vložte odkaz do poľa „${GLOSSARY.sk.openTripViaInviteTitle}“ hneď navrchu.`,
  iosOpenGuideBtn: GLOSSARY.sk.visualGuideBtn,
  iosContinueSafariBtn: 'Pokračovať zatiaľ iba v Safari',
  iosContinueBrowserBtn: 'Pokračovať zatiaľ v prehliadači',

  iosGuestPostJoinWarningTitle: 'Už ste vo výlete bez účtu',
  iosGuestPostJoinWarningBody:
    'iOS oddeľuje pamäť Safari od aplikácie na ploche. Aby ste o výlety neprišli po pridaní na plochu, najprv si v Profile vytvorte účet alebo si v každom výlete nastavte 4-miestny PIN.',

  mergeStepTag: 'Pred výberom mena',
  mergeTitle: (count) =>
    count === 1
      ? 'Na tomto zariadení máte 1 výlet z režimu hosťa'
      : count >= 2 && count <= 4
        ? `Na tomto zariadení máte ${count} výlety z režimu hosťa`
        : `Na tomto zariadení máte ${count} výletov z režimu hosťa`,
  mergeBody: (email, tripName, count) => {
    const tripsPhrase = count === 1 ? 'tento výlet' : 'tieto výlety';
    return email
      ? `Chcete preniesť ${tripsPhrase} do účtu ${email} pred vstupom do výletu ${tripName}?`
      : `Chcete preniesť ${tripsPhrase} do svojho účtu pred vstupom do výletu ${tripName}?`;
  },
  mergeAcceptBtn: (count) =>
    count === 1
      ? 'Preniesť 1 výlet do môjho účtu'
      : count >= 2 && count <= 4
        ? `Preniesť ${count} výlety do môjho účtu`
        : `Preniesť ${count} výletov do môjho účtu`,
  mergeDiscardBtn: 'Zahodiť dáta z režimu hosťa (ponechať len účet)',
  mergeDiscardConfirmTitle: 'Naozaj zahodiť lokálne dáta z režimu hosťa na tomto zariadení?',
  mergeDiscardConfirmBody: (count, tripName) => {
    const tripsPhrase =
      count === 1
        ? '1 výlet'
        : count >= 2 && count <= 4
          ? `${count} výlety`
          : `${count} výletov`;
    return `Lokálne dáta z režimu hosťa (${tripsPhrase}, vrátane neodoslaných zmien) budú z tohto zariadenia natrvalo odstránené bez prenesenia do vášho účtu. Meno bez PIN kódu si neskôr znova otvoríte priamo cez pozývací odkaz (pri mene s PIN kódom budete potrebovať 4-miestny PIN, prípadne vám ho resetuje správca výletu). Potom budete pokračovať na pozvánke na výlet ${tripName}.`;
  },
  mergeDiscardConfirmBtn: 'Áno, zahodiť a pokračovať',
  mergeTripsLoadingHint: 'Overujem výlety vo vašom účte…',
  mergeTripsConfirmFailedBody:
    'Nepodarilo sa overiť výlety vo vašom účte. Skúste to znova pred prenesením alebo zahodením dát z režimu hosťa.',

  step2Tag: 'Krok 2 z 2',
  switchAccountBtn: 'Zmeniť účet',
  switchGuestBtn: (name) => `Nie ste ${name}?`,
  switchAccountConfirmTitle: (email) =>
    email
      ? `Odhlásiť sa z účtu ${email} a vrátiť sa na pozvánku?`
      : 'Vymazať túto reláciu a vrátiť sa na pozvánku?',
  switchAccountConfirmBody: (tripName, isGuest, otherGuestTripsCount = 0) => {
    if (!isGuest) {
      return `Lokálne údaje tohto účtu (vrátane prípadných neodoslaných offline zmien) sa z tohto zariadenia vymažú a zostanete na pozvánke na výlet ${tripName}.`;
    }
    const otherTripsSentence =
      otherGuestTripsCount > 0
        ? otherGuestTripsCount === 1
          ? ' Stratíte tým aj lokálny prístup k 1 ďalšiemu výletu v tomto zariadení.'
          : ` Stratíte tým aj lokálny prístup k ${otherGuestTripsCount} ďalším výletom v tomto zariadení.`
        : '';
    return `Vymaže všetky lokálne dáta z režimu hosťa z tohto prehliadača (vrátane neodoslaných zmien) a zostanete na pozvánke na výlet ${tripName}.${otherTripsSentence} Meno bez PIN kódu si neskôr znova otvoríte priamo cez pozývací odkaz (pri mene s PIN kódom zadajte svoj 4-miestny PIN, prípadne vám ho resetuje správca výletu).`;
  },
  switchAccountConfirmBtn: 'Odhlásiť a zmeniť účet',
  switchGuestConfirmBtn: 'Vymazať reláciu a pokračovať',
  switchingAccountBody: 'Odhlasujem a pripravujem pozvánku…',
  step2Title: 'Ktoré meno je vaše?',
  socialProof: (names, remainingCount) => {
    if (names.length === 0) return '';
    if (remainingCount <= 0) {
      if (names.length === 1) return `Vo výlete už je: ${names[0]}`;
      const head = names.slice(0, -1).join(', ');
      return `Vo výlete už sú: ${head} a ${names[names.length - 1]}`;
    }
    const rest =
      remainingCount === 1
        ? 'a ešte 1 člen'
        : remainingCount >= 2 && remainingCount <= 4
          ? `a ešte ${remainingCount} členovia`
          : `a ešte ${remainingCount} členov`;
    return `Vo výlete už sú: ${names.join(', ')} ${rest}`;
  },
  alreadyJoinedCardTitle: (name) => `V tomto výlete ste už pripojení ako ${name}`,
  alreadyJoinedCardBtn: 'Otvoriť výlet',
  availableHeading: (count) => `Vyberte si meno (${count})`,
  takenHeading: (count) => `Už vo výlete (${count})`,
  takenAdminHint:
    'Mená chránené účtom otvorí len prihlásený vlastník. Mená s PIN kódom odomknete 4-miestnym PIN kódom, prípadne vám prístup resetuje správca výletu.',
  jumpToTakenLink: 'Moje meno už niekto používa ↓',
  notOnListLabel: 'Nie som v zozname',
  customNameLabel: 'Vaše meno vo výlete',
  customNamePlaceholder: 'napr. Lucia',
  dupAvailableWarn: (name) => `Meno „${name}“ je už v zozname vyššie — stačí si ho vybrať.`,
  dupAvailableSelectBtn: (name) => `Vybrať ${name}`,
  dupTakenWarn: (name) =>
    `Meno „${name}“ už vo výlete niekto používa. Ak ste to vy na inom zariadení, použite zoznam „Už vo výlete“ nižšie namiesto vytvárania duplikátu.`,
  selectRequiredErr: 'Vyberte najprv svoje meno zo zoznamu vyššie alebo zadajte nové meno.',
  selectYourNameCta: 'Vyberte svoje meno',
  continueAsBtn: (name) => `Pokračovať ako ${name}`,
  continueAsNewBtn: (name) => `Pokračovať ako ${name} (nové meno)`,
  joiningTripBtn: 'Pripájam do výletu…',
  pinHint: 'Odomknúť 4-miestnym PIN kódom',
  pinLabel: 'Zadajte 4-miestny PIN',
  pinConfirmBtn: 'Odomknúť a vstúpiť',
  takenBadge: 'Už vo výlete',
  inUseBadge: 'V používaní',
  accountLockedBadge: 'Chránené účtom',
  confirmTakeoverTitle: (name) => `Meno „${name}“ už používa iné zariadenie bez účtu`,
  confirmTakeoverBody:
    'Prepojením tohto mena s vaším účtom ho uzamknete len pre seba a odpojíte ostatné neprihlásené zariadenia.',
  confirmTakeoverCheckboxLabel: 'Áno, toto meno je moje — prepojiť s mojím účtom',
  confirmTakeoverRequiredErr: 'Potvrďte najprv, že toto meno patrí vám.',
  showAllTakenBtn: (count) => `Zobraziť všetkých (${count})`,
  showLessTakenBtn: 'Zobraziť menej',
};

const CS_ONBOARDING_STRINGS: OnboardingDictionary = {
  headerLangAriaLabel: 'Jazyk aplikace',
  headerThemeSwitchLightAria: 'Přepnout na světlý režim',
  headerThemeSwitchDarkAria: 'Přepnout na tmavý režim',
  headerBackBtn: '← Zpět',
  bootingTitle: (brandName) => brandName,
  bootingBody: 'Načítám vaše výlety…',

  landingTagline: 'Rozdělte výdaje z výletu férově — i offline.',
  landingSubtitle: 'Přihlaste se, pokračujte bez účtu nebo si prohlédněte ukázkový výlet.',
  landingSubtitleAccountOnly: 'Přihlaste se, vytvořte si účet nebo si prohlédněte ukázkový výlet.',
  landingOrDivider: 'nebo',
  landingInviteOnlyNote: 'Výlety zakládá správce výletu — připojíte se přes zvací odkaz.',
  authRevokedNotice: 'Vaše relace skončila — přihlaste se znovu.',
  continueAsGuestBtn: GLOSSARY.cs.continueAsGuest,
  guestInfoAriaLabel: 'Jak funguje používání bez účtu',
  guestInfoBody:
    'Bez účtu můžete hned zapisovat výdaje a platit přes QR. Kdykoli v nastavení výletu si přidáte 4místný PIN nebo si vytvoříte účet pro IBAN, oznámení a synchronizaci mezi zařízeními.',
  guestInfoIosSevenDayNote: 'Poznámka pro iOS: Safari vás může po týdnu bez použití zapomenout.',
  compareOptionsBtn: 'Porovnat možnosti',
  compareTitle: 'Bez účtu, PIN nebo účet?',
  compareSubtitle: 'Začněte jednoduše bez účtu a úroveň ochrany si kdykoli zvyšte.',
  compareCloseBtn: 'Zavřít',
  compareColFeature: 'Funkce',
  compareLevelGuest: 'Bez účtu',
  compareLevelGuestPin: 'Bez účtu + PIN',
  compareLevelAccount: 'Účet',
  compareRowExpenses: 'Výdaje, dělení a platby ostatním',
  compareRowReopen: 'Otevření na jiném telefonu',
  compareRowPayments: 'Vlastní IBAN pro příjem plateb',
  compareRowPush: 'Oznámení',
  compareRowAdmin: 'Zakládání a správa výletů',
  compareValIncluded: 'Ano',
  compareValNotIncluded: 'Není dostupné',
  compareValViaLink: 'Přes odkaz',
  compareValViaLinkPin: 'Odkaz + PIN',
  compareValViaEmail: 'E-mailem',
  compareValTripIban: 'Tento výlet',
  compareValAllTripsIban: 'Všechny výlety',
  compareValThisDevice: 'Toto zařízení',
  compareValAllDevices: 'Všechna zařízení',
  haveInviteLinkBtn: GLOSSARY.cs.haveInviteLinkBtn,
  standalonePasteTitle: GLOSSARY.cs.openTripViaInviteTitle,
  pasteClearBtn: 'Vymazat',
  pasteOpeningBtn: 'Ověřuji pozvánku…',
  demoCardEyebrow: 'Vyzkoušejte bez registrace',
  demoCardSub: 'Prohlédněte si hotové výdaje, vyrovnání a QR platby na jedno kliknutí.',
  demoCardCta: 'Prohlédnout ukázkový výlet',
  demoExitToWelcomeBtn: '← Zpět na úvod',

  guestModeBadge: GLOSSARY.cs.guestModeBadge,
  guestHomeTitle: 'Používáte aplikaci bez účtu',
  guestHomeSub:
    'Vložte zvací odkaz od přátel nebo si jedním kliknutím prohlédněte ukázkový výlet. Účet si můžete vytvořit kdykoli později.',
  guestHomeBackToLoginBtn: 'Přihlásit se nebo vytvořit účet',

  accountLabel: (email) => `Účet: ${email}`,
  signedEmptyTitle: 'Zatím nemáte žádný výlet',
  signedEmptySub:
    'Vložte zvací odkaz od přátel nebo si jedním kliknutím prohlédněte ukázkový výlet.',
  signedEmptyNote:
    'O nový výlet můžete požádat, až budete členem alespoň jednoho výletu a ověříte si e-mail.',
  w2UnverifiedBody:
    'Na e-mail jsme poslali ověřovací odkaz. Po ověření budete moci žádat i o vlastní nové výlety.',
  w2CheckVerifiedBtn: 'Ověřit stav',
  w2ResendVerifyBtn: 'Poslat znovu',
  w2AdminCheckFailedNote: 'Nepodařilo se ověřit správcovský přístup.',

  degradedTitle: 'Nepodařilo se načíst vaše výlety',
  degradedBody:
    'Zkontrolujte připojení a zkuste to znovu. I bez připojení si můžete prohlédnout ukázkový výlet.',

  deniedLinkTitle: 'K tomuto výletu nemáte přístup',
  deniedLinkBodyGuest:
    'Přihlaste se, pokud už do výletu patříte, nebo si z chatu zkopírujte zvací odkaz a vložte ho níže.',
  deniedLinkBodySignedIn:
    'Tento účet do výletu nepatří. Vložte zvací odkaz od přátel nebo změňte účet.',

  inviteEyebrow: GLOSSARY.cs.tripInviteEyebrow,
  inviteAccountResolvingTitle: 'Ověřuji pozvánku…',
  inviteAccountResolvingFailedBody:
    'Nepodařilo se ověřit stav vašeho účtu. Zkontrolujte připojení a zkuste to znovu.',
  invitePreviewRefreshFailedBody:
    'Nepodařilo se aktualizovat pozvánku pro váš účet. Zkuste to znovu.',
  inviteStep1Title: 'Jak se chcete připojit?',
  inviteStep1TitleAccountOnly: 'Přihlaste se nebo si vytvořte účet',
  inviteAccountHelper: 'Vaše výlety a platební údaje budou dostupné na každém zařízení.',
  profileNotLoggedInBadge: 'Bez přihlášení',
  profileNotLoggedInDesc:
    'Přihlaste se nebo si vytvořte účet, aby byly vaše výlety a platební údaje dostupné na každém zařízení.',
  inviteGuestHelper: 'Bez hesla — PIN nebo účet si můžete přidat kdykoli později.',
  webviewGuestTitle: 'Otevřeno v chatovací aplikaci (WhatsApp, Telegram, Messenger aj.)',
  webviewGuestBody:
    'Prohlížeč v chatu může při zavření zapomenout režim hosta. Doporučujeme vytvořit si účet výše, nebo si odkaz zkopírovat a otevřít v Safari / Chrome.',
  webviewShowLinkBtn: 'Nefunguje kopírování? Zobrazit odkaz',
  webviewContinueHereBtn: 'Pokračovat zatím tady',
  iosGuideTitle: 'Doporučení pro iOS (iPhone / iPad): nainstalujte si aplikaci nejdříve',
  iosGuideBodySafari:
    'iOS odděluje data ze Safari a z ikony na ploše. Když si aplikaci nainstalujete teď, váš výlet a jméno zůstanou přímo v ní.',
  iosGuideBodyOtherBrowser:
    'iOS odděluje data z prohlížeče a z ikony na ploše. Když si aplikaci nainstalujete teď, váš výlet a jméno zůstanou přímo v ní.',
  iosStep1: 'Zkopírujte zvací odkaz tlačítkem níže.',
  iosStep2Safari:
    'V Safari klepněte na Sdílet → Přidat na plochu (pokud je třeba, otevřete obrázkový návod).',
  iosStep2OtherBrowser:
    'V prohlížeči klepněte na Sdílet → Přidat na plochu (pokud je třeba, otevřete obrázkový návod).',
  iosStep3: `Otevřete aplikaci z ikony na ploše a vložte odkaz do pole „${GLOSSARY.cs.openTripViaInviteTitle}“ hned nahoře.`,
  iosOpenGuideBtn: GLOSSARY.cs.visualGuideBtn,
  iosContinueSafariBtn: 'Pokračovat zatím jen v Safari',
  iosContinueBrowserBtn: 'Pokračovat zatím v prohlížeči',

  iosGuestPostJoinWarningTitle: 'Už jste ve výletu bez účtu',
  iosGuestPostJoinWarningBody:
    'iOS odděluje paměť Safari od aplikace na ploše. Abyste o výlety nepřišli po přidání na plochu, nejprve si v Profilu vytvořte účet nebo si v každém výletu nastavte 4místný PIN.',

  mergeStepTag: 'Před výběrem jména',
  mergeTitle: (count) =>
    count === 1
      ? 'Na tomto zařízení máte 1 výlet z režimu hosta'
      : count >= 2 && count <= 4
        ? `Na tomto zařízení máte ${count} výlety z režimu hosta`
        : `Na tomto zařízení máte ${count} výletů z režimu hosta`,
  mergeBody: (email, tripName, count) => {
    const tripsPhrase = count === 1 ? 'tento výlet' : 'tyto výlety';
    return email
      ? `Chcete převést ${tripsPhrase} do účtu ${email} před vstupem do výletu ${tripName}?`
      : `Chcete převést ${tripsPhrase} do svého účtu před vstupem do výletu ${tripName}?`;
  },
  mergeAcceptBtn: (count) =>
    count === 1
      ? 'Převést 1 výlet do mého účtu'
      : count >= 2 && count <= 4
        ? `Převést ${count} výlety do mého účtu`
        : `Převést ${count} výletů do mého účtu`,
  mergeDiscardBtn: 'Zahodit data z režimu hosta (ponechat jen účet)',
  mergeDiscardConfirmTitle: 'Opravdu zahodit lokální data z režimu hosta na tomto zařízení?',
  mergeDiscardConfirmBody: (count, tripName) => {
    const tripsPhrase =
      count === 1
        ? '1 výlet'
        : count >= 2 && count <= 4
          ? `${count} výlety`
          : `${count} výletů`;
    return `Lokální data z režimu hosta (${tripsPhrase}, včetně neodeslaných změn) budou z tohoto zařízení trvale odstraněna bez převedení do vašeho účtu. Ke jménu bez PIN kódu se později vrátíte přímo přes zvací odkaz (u jména s PIN kódem budete potřebovat 4místný PIN nebo reset správcem výletu). Poté budete pokračovat na pozvánce na výlet ${tripName}.`;
  },
  mergeDiscardConfirmBtn: 'Ano, zahodit a pokračovat',
  mergeTripsLoadingHint: 'Ověřuji výlety ve vašem účtu…',
  mergeTripsConfirmFailedBody:
    'Nepodařilo se ověřit výlety ve vašem účtu. Zkuste to znovu před převedením nebo zahozením dat z režimu hosta.',

  step2Tag: 'Krok 2 ze 2',
  switchAccountBtn: 'Změnit účet',
  switchGuestBtn: (name) => `Nejste ${name}?`,
  switchAccountConfirmTitle: (email) =>
    email
      ? `Odhlásit se z účtu ${email} a vrátit se na pozvánku?`
      : 'Vymazat tuto relaci a vrátit se na pozvánku?',
  switchAccountConfirmBody: (tripName, isGuest, otherGuestTripsCount = 0) => {
    if (!isGuest) {
      return `Lokální data tohoto účtu (včetně případných neodeslaných offline změn) se z tohoto zařízení vymažou a zůstanete na pozvánce na výlet ${tripName}.`;
    }
    const otherTripsSentence =
      otherGuestTripsCount > 0
        ? otherGuestTripsCount === 1
          ? ' Ztratíte tím také lokální přístup k 1 dalšímu výletu v tomto zařízení.'
          : ` Ztratíte tím také lokální přístup k ${otherGuestTripsCount} dalším výletům v tomto zařízení.`
        : '';
    return `Vymaže všechna lokální data z režimu hosta z tohoto prohlížeče (včetně neodeslaných změn) a zůstanete na pozvánce na výlet ${tripName}.${otherTripsSentence} Ke jménu bez PIN kódu se později vrátíte přímo přes zvací odkaz (u jména s PIN kódem zadejte svůj 4místný PIN nebo požádejte správce výletu o reset).`;
  },
  switchAccountConfirmBtn: 'Odhlásit a změnit účet',
  switchGuestConfirmBtn: 'Vymazat relaci a pokračovat',
  switchingAccountBody: 'Odhlašuji a připravuji pozvánku…',
  step2Title: 'Které jméno je vaše?',
  socialProof: (names, remainingCount) => {
    if (names.length === 0) return '';
    if (remainingCount <= 0) {
      if (names.length === 1) return `Ve výletu už je: ${names[0]}`;
      const head = names.slice(0, -1).join(', ');
      return `Ve výletu už jsou: ${head} a ${names[names.length - 1]}`;
    }
    const rest =
      remainingCount === 1
        ? 'a další 1 člen'
        : remainingCount >= 2 && remainingCount <= 4
          ? `a další ${remainingCount} členové`
          : `a dalších ${remainingCount} členů`;
    return `Ve výletu už jsou: ${names.join(', ')} ${rest}`;
  },
  alreadyJoinedCardTitle: (name) => `V tomto výletu už jste jako ${name}`,
  alreadyJoinedCardBtn: 'Otevřít výlet',
  availableHeading: (count) => `Vyberte si jméno (${count})`,
  takenHeading: (count) => `Už ve výletu (${count})`,
  takenAdminHint:
    'Jména chráněná účtem otevře jen přihlášený vlastník. Jména s PIN kódem odemknete 4místným PIN kódem, případně vám přístup resetuje správce výletu.',
  jumpToTakenLink: 'Moje jméno už někdo používá ↓',
  notOnListLabel: 'Nejsem v seznamu',
  customNameLabel: 'Vaše jméno ve výletu',
  customNamePlaceholder: 'např. Lucie',
  dupAvailableWarn: (name) => `Jméno „${name}“ je už v seznamu výše — stačí si ho vybrat.`,
  dupAvailableSelectBtn: (name) => `Vybrat ${name}`,
  dupTakenWarn: (name) =>
    `Jméno „${name}“ už ve výletu někdo používá. Pokud jste to vy na jiném zařízení, použijte seznam „Už ve výletu“ níže místo vytváření duplikátu.`,
  selectRequiredErr: 'Vyberte nejprve své jméno ze seznamu výše nebo zadejte nové jméno.',
  selectYourNameCta: 'Vyberte své jméno',
  continueAsBtn: (name) => `Pokračovat jako ${name}`,
  continueAsNewBtn: (name) => `Pokračovat jako ${name} (nové jméno)`,
  joiningTripBtn: 'Připojuji do výletu…',
  pinHint: 'Odemknout 4místným PIN kódem',
  pinLabel: 'Zadejte 4místný PIN',
  pinConfirmBtn: 'Odemknout a vstoupit',
  takenBadge: 'Už ve výletu',
  inUseBadge: 'Používá se',
  accountLockedBadge: 'Chráněno účtem',
  confirmTakeoverTitle: (name) => `Jméno „${name}“ už používá jiné zařízení bez účtu`,
  confirmTakeoverBody:
    'Propojením tohoto jména s vaším účtem ho uzamknete jen pro sebe a odpojíte ostatní nepřihlášená zařízení.',
  confirmTakeoverCheckboxLabel: 'Ano, toto jméno je moje — propojit s mým účtem',
  confirmTakeoverRequiredErr: 'Potvrďte nejprve, že toto jméno patří vám.',
  showAllTakenBtn: (count) => `Zobrazit všechny (${count})`,
  showLessTakenBtn: 'Zobrazit méně',
};

const EN_ONBOARDING_STRINGS: OnboardingDictionary = {
  headerLangAriaLabel: 'App language',
  headerThemeSwitchLightAria: 'Switch to light theme',
  headerThemeSwitchDarkAria: 'Switch to dark theme',
  headerBackBtn: '← Back',
  bootingTitle: (brandName) => brandName,
  bootingBody: 'Loading your trips…',

  landingTagline: 'Split trip expenses fairly — even offline.',
  landingSubtitle: 'Log in, continue as guest, or explore the interactive demo trip.',
  landingSubtitleAccountOnly: 'Log in, sign up, or explore the demo trip.',
  landingOrDivider: 'or',
  landingInviteOnlyNote: 'Trips are started by a trip admin — you join with an invite link.',
  authRevokedNotice: 'Your session ended — please log in again.',
  continueAsGuestBtn: GLOSSARY.en.continueAsGuest,
  guestInfoAriaLabel: 'How guest mode works',
  guestInfoBody:
    'Join right away to add expenses and pay via QR. Add a 4-digit PIN or sign up anytime in trip settings for IBAN payouts, notifications, and multi-device sync.',
  guestInfoIosSevenDayNote: 'iOS note: Safari may forget you after a week without use.',
  compareOptionsBtn: 'Compare options',
  compareTitle: 'Guest, PIN, or Account?',
  compareSubtitle: 'Start friction-free as a guest and upgrade protection anytime.',
  compareCloseBtn: 'Close',
  compareColFeature: 'Feature',
  compareLevelGuest: 'Guest',
  compareLevelGuestPin: 'Guest + PIN',
  compareLevelAccount: 'Account',
  compareRowExpenses: 'Add, split & pay others',
  compareRowReopen: 'Reopen on another phone',
  compareRowPayments: 'Save your IBAN to get paid',
  compareRowPush: 'Notifications',
  compareRowAdmin: 'Create & manage trips',
  compareValIncluded: 'Yes',
  compareValNotIncluded: 'Not available',
  compareValViaLink: 'With link',
  compareValViaLinkPin: 'Link + PIN',
  compareValViaEmail: 'Email log-in',
  compareValTripIban: 'This trip',
  compareValAllTripsIban: 'All trips',
  compareValThisDevice: 'This device',
  compareValAllDevices: 'All devices',
  haveInviteLinkBtn: GLOSSARY.en.haveInviteLinkBtn,
  standalonePasteTitle: GLOSSARY.en.openTripViaInviteTitle,
  pasteClearBtn: 'Clear',
  pasteOpeningBtn: 'Checking invitation…',
  demoCardEyebrow: 'Try without signing up',
  demoCardSub: 'Explore sample expenses, settlement balances, and offline QR payments in one tap.',
  demoCardCta: 'Explore demo trip',
  demoExitToWelcomeBtn: '← Back to welcome',

  guestModeBadge: GLOSSARY.en.guestModeBadge,
  guestHomeTitle: "You're using the app as a guest",
  guestHomeSub:
    'Paste an invite link from friends or explore the interactive demo trip in one tap. You can sign up later anytime.',
  guestHomeBackToLoginBtn: 'Log in or sign up',

  accountLabel: (email) => `Account: ${email}`,
  signedEmptyTitle: "You don't have any trips yet",
  signedEmptySub:
    'Paste an invite link from friends or explore the interactive demo trip in one tap.',
  signedEmptyNote:
    "You can request a new trip once you're on at least one trip and have verified your email.",
  w2UnverifiedBody:
    'We sent a verification link to your email. Once verified, you can also request new trips.',
  w2CheckVerifiedBtn: 'Check status',
  w2ResendVerifyBtn: 'Resend email',
  w2AdminCheckFailedNote: 'Could not verify admin access.',

  degradedTitle: "Couldn't load your trips right now",
  degradedBody: 'Check your connection and try again. Even offline, you can explore the demo trip.',

  deniedLinkTitle: "You don't have access to this trip",
  deniedLinkBodyGuest:
    'Log in if you already belong to this trip, or copy the invite link from chat and paste it below.',
  deniedLinkBodySignedIn:
    "This account isn't a member of this trip. Paste an invite link from friends or switch accounts.",

  inviteEyebrow: GLOSSARY.en.tripInviteEyebrow,
  inviteAccountResolvingTitle: 'Checking invitation…',
  inviteAccountResolvingFailedBody:
    'Could not check your account status right now. Check your connection and try again.',
  invitePreviewRefreshFailedBody: 'Could not refresh this invite for your account. Please try again.',
  inviteStep1Title: 'How would you like to join?',
  inviteStep1TitleAccountOnly: 'Log in or sign up to join',
  inviteAccountHelper: 'Keep your trips and payment details synced across devices.',
  profileNotLoggedInBadge: 'Not logged in',
  profileNotLoggedInDesc:
    'Log in or sign up to keep your trips and payment details synced across all your devices.',
  inviteGuestHelper: 'No password needed — add a PIN or sign up anytime later.',
  webviewGuestTitle: 'Opened inside a chat app (WhatsApp, Telegram, Messenger, etc.)',
  webviewGuestBody:
    'In-app browsers can lose guest mode when closed. Sign up above, or copy the link and open it in Safari / Chrome.',
  webviewShowLinkBtn: "Copy didn't work? Show link",
  webviewContinueHereBtn: 'Continue here anyway',
  iosGuideTitle: 'iOS tip (iPhone / iPad): install the app before continuing',
  iosGuideBodySafari:
    'iOS separates Safari storage from the Home Screen app. If you install the app now, your trip and name stay right inside it.',
  iosGuideBodyOtherBrowser:
    'iOS separates browser storage from the Home Screen app. If you install the app now, your trip and name stay right inside it.',
  iosStep1: 'Copy the invite link with the button below.',
  iosStep2Safari: 'In Safari, tap Share → Add to Home Screen (open visual guide if needed).',
  iosStep2OtherBrowser:
    'In your browser, tap Share → Add to Home Screen (open visual guide if needed).',
  iosStep3: `Open the app from your Home Screen and paste the link into "${GLOSSARY.en.openTripViaInviteTitle}" at the top.`,
  iosOpenGuideBtn: GLOSSARY.en.visualGuideBtn,
  iosContinueSafariBtn: 'Continue in Safari for now',
  iosContinueBrowserBtn: 'Continue in browser for now',

  iosGuestPostJoinWarningTitle: 'You already joined a trip as a guest',
  iosGuestPostJoinWarningBody:
    'iOS separates Safari storage from the Home Screen app. To keep your trips after installing, sign up in Profile first or set a 4-digit PIN in each trip.',

  mergeStepTag: 'Before picking your name',
  mergeTitle: (count) =>
    count === 1
      ? 'You have 1 guest trip on this device'
      : `You have ${count} guest trips on this device`,
  mergeBody: (email, tripName, count) => {
    const tripsPhrase = count === 1 ? 'this trip' : 'these trips';
    return email
      ? `Move ${tripsPhrase} into ${email} before joining trip ${tripName}?`
      : `Move ${tripsPhrase} into your account before joining trip ${tripName}?`;
  },
  mergeAcceptBtn: (count) =>
    count === 1 ? 'Move 1 trip to my account' : `Move ${count} trips to my account`,
  mergeDiscardBtn: 'Discard guest data (keep account only)',
  mergeDiscardConfirmTitle: 'Discard local guest data on this device?',
  mergeDiscardConfirmBody: (count, tripName) => {
    const tripsPhrase = count === 1 ? '1 guest trip' : `${count} guest trips`;
    return `Local guest data (${tripsPhrase}, including any unsent changes) will be permanently removed from this device without moving it into your account. You can reopen a guest name without a PIN anytime with the invite link (PIN-locked names require your 4-digit PIN or a trip admin reset). You will then continue on the ${tripName} invite.`;
  },
  mergeDiscardConfirmBtn: 'Yes, discard & continue',
  mergeTripsLoadingHint: 'Checking your existing trips on this account…',
  mergeTripsConfirmFailedBody:
    'Could not verify your account trips right now. Please try again before moving or discarding guest data.',

  step2Tag: 'Step 2 of 2',
  switchAccountBtn: 'Switch account',
  switchGuestBtn: (name) => `Not ${name}?`,
  switchAccountConfirmTitle: (email) =>
    email
      ? `Log out of ${email} and return to this invite?`
      : 'Clear this session and return to this invite?',
  switchAccountConfirmBody: (tripName, isGuest, otherGuestTripsCount = 0) => {
    if (!isGuest) {
      return `Local data for this account (including any unsent offline changes) will be cleared from this device and you will stay on the ${tripName} invite.`;
    }
    const otherTripsSentence =
      otherGuestTripsCount > 0
        ? otherGuestTripsCount === 1
          ? ' You will also lose local guest access to 1 other trip on this device.'
          : ` You will also lose local guest access to ${otherGuestTripsCount} other trips on this device.`
        : '';
    return `Removes all local guest data from this browser (including any unsent changes) and keeps you on the ${tripName} invite.${otherTripsSentence} You can reopen a guest name without a PIN anytime with the invite link (PIN-locked names require your 4-digit PIN or a trip admin reset).`;
  },
  switchAccountConfirmBtn: `${GLOSSARY.en.logOut} & switch account`,
  switchGuestConfirmBtn: 'Clear session & continue',
  switchingAccountBody: 'Logging out and preparing invite…',
  step2Title: 'Which name is yours?',
  socialProof: (names, remainingCount) => {
    if (names.length === 0) return '';
    if (remainingCount <= 0) {
      if (names.length === 1) return `Already joined: ${names[0]}`;
      const head = names.slice(0, -1).join(', ');
      return `Already joined: ${head} and ${names[names.length - 1]}`;
    }
    const rest = remainingCount === 1 ? 'and 1 other' : `and ${remainingCount} others`;
    return `Already joined: ${names.join(', ')} ${rest}`;
  },
  alreadyJoinedCardTitle: (name) => `You are already on this trip as ${name}`,
  alreadyJoinedCardBtn: 'Open trip',
  availableHeading: (count) => `Choose your name (${count})`,
  takenHeading: (count) => `Already joined (${count})`,
  takenAdminHint:
    'Account-locked names can only be opened by logging in to that account. PIN-locked names unlock with their 4-digit PIN, or ask a trip admin to reset access.',
  jumpToTakenLink: 'My name is already taken ↓',
  notOnListLabel: "I'm not on the list",
  customNameLabel: 'Your name on this trip',
  customNamePlaceholder: 'e.g. Lucy',
  dupAvailableWarn: (name) => `"${name}" is already in the list above — just pick it directly.`,
  dupAvailableSelectBtn: (name) => `Select ${name}`,
  dupTakenWarn: (name) =>
    `"${name}" is already taken on this trip. If this is you on another device, use "Already joined" below instead of creating a duplicate.`,
  selectRequiredErr: 'Please pick your name from the list above or enter a new name first.',
  selectYourNameCta: 'Select your name',
  continueAsBtn: (name) => `Continue as ${name}`,
  continueAsNewBtn: (name) => `Continue as ${name} (new name)`,
  joiningTripBtn: 'Joining trip…',
  pinHint: 'Unlock with 4-digit PIN',
  pinLabel: 'Enter 4-digit PIN',
  pinConfirmBtn: 'Unlock & join',
  takenBadge: 'Already joined',
  inUseBadge: 'In use',
  accountLockedBadge: 'Account locked',
  confirmTakeoverTitle: (name) => `"${name}" is currently used on another guest device`,
  confirmTakeoverBody:
    'Linking this name to your account locks it to you and disconnects other guest devices from it.',
  confirmTakeoverCheckboxLabel: 'Yes, this is my name — link it to my account',
  confirmTakeoverRequiredErr: 'Please confirm that this name belongs to you first.',
  showAllTakenBtn: (count) => `Show all (${count})`,
  showLessTakenBtn: 'Show fewer',
};

export const ONBOARDING_STRINGS: Record<Locale, OnboardingDictionary> = {
  sk: SK_ONBOARDING_STRINGS,
  cs: CS_ONBOARDING_STRINGS,
  en: EN_ONBOARDING_STRINGS,
};

export function getOnboardingStrings(locale: Locale): OnboardingDictionary {
  return ONBOARDING_STRINGS[locale] ?? SK_ONBOARDING_STRINGS;
}
