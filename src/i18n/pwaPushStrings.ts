/**
 * src/i18n/pwaPushStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for Push Notifications & Lock-Screen Privacy (`AccountSettingsView.tsx`), the
 * Android / Desktop / iOS PWA Install Banner (`PwaInstallBanner.tsx`), the illustrated
 * offline PWA Install Guide Modal (`PwaInstallGuideModal.tsx`), Invite-Link Paste &
 * iPhone Install-First handoff, Demo Revolut guard, and Offline Mode & Fair-Use Summary.
 * Zero decorative emojis and zero non-synthetic PII.
 */
import type { Locale } from '../domain/types';
import { GLOSSARY } from './glossary';

export interface PwaPushDictionary {
  // Push Notifications & Lock-Screen Privacy Card
  pushHeading: string;
  pushDesc: string;
  pushStatusEnabled: string;
  pushStatusDisabled: string;
  enablePushBtn: string;
  enablingPushBtn: string;
  disablePushBtn: string;
  disablingPushBtn: string;
  pushEnabledNotice: string;
  pushDisabledNotice: string;
  pushPermissionBlockedError: string;
  pushSaveErrorFallback: string;
  pushPrefsSavedNotice: string;
  pushEligibilityHeading: string;
  pushEligibilityReadyBadge: string;
  pushEligibilityMutedBadge: string;
  pushEligibilityNeedsProtectionBadge: string;
  pushEligibilityNeedsProtectionHint: string;
  pushGuestAllOpenNotice: string;

  stateOnLabel: string;
  stateOffLabel: string;

  hideLockScreenLabel: string;
  hideLockScreenDesc: string;
  lockScreenPreviewHeading: string;
  lockScreenPreviewModeDetailed: string;
  lockScreenPreviewModePrivate: string;
  sampleTripFallback: string;
  lockScreenPreviewTitle: (brandName: string, tripName: string) => string;
  lockScreenPreviewDetailedBody: string;
  lockScreenPreviewPrivateBody: string;

  categoriesGroupLabel: string;
  prefAddedLabel: string;
  prefAddedDesc: string;
  prefEditedLabel: string;
  prefEditedDesc: string;
  prefSettledLabel: string;
  prefSettledDesc: string;
  prefAllActivityLabel: string;
  prefAllActivityDesc: string;

  muteCurrentTripDesc: string;

  // PWA Install Banner (Android/Desktop beforeinstallprompt + iOS Safari 2-step guide)
  installBannerAriaLabel: string;
  installBannerTitle: (appName: string) => string;
  installBannerBody: string;
  installAppBtn: string;
  dismissInstallBtn: string;

  iosGuideAriaLabel: string;
  iosGuideTitle: (appName: string) => string;
  iosGuideStep1: string;
  iosGuideStep2: string;

  // Visual Install Guide Entry Points & Account Helpers
  openVisualGuideBtn: string;
  androidGuideAriaLabel: string;
  androidGuideTitle: (appName: string) => string;
  androidGuideBody: string;
  iosPushStandaloneTitle: string;
  iosPushStandaloneBody: (appName: string) => string;
  appInstallCardHeading: string;
  accountInstallHelperTitle: (appName: string) => string;
  accountInstallHelperDesc: string;
  accountInstallAlreadyStandaloneNote: string;

  // Illustrated PWA Install Guide Modal (`PwaInstallGuideModal.tsx`)
  guideModalTitle: (appName: string) => string;
  guideModalSubtitle: string;
  guideCloseBtn: string;
  guideTablistAriaLabel: string;
  guideTabIos: string;
  guideTabAndroid: string;
  guideWebviewWarningTitle: string;
  guideWebviewWarningBody: string;
  guideChatLinkTip: string;

  iosModalReqBadge: string;
  iosModalStep1Title: string;
  iosModalStep1Body: string;
  iosModalStep2Title: string;
  iosModalStep2Body: string;
  iosModalStep2RescueTip: string;
  iosModalStep3Title: (appName: string) => string;
  iosModalStep3Body: string;
  iosSvgShareLabel: string;
  iosSvgAddToHomeLabel: string;
  iosSvgAddConfirmLabel: string;
  iosSvgHomeIconSub: string;

  androidModalBadge: string;
  androidModalStep1Title: string;
  androidModalStep1Body: string;
  androidModalStep2Title: string;
  androidModalStep2Body: string;
  androidModalStep3Title: (appName: string) => string;
  androidModalStep3Body: string;
  androidSvgMenuLabel: string;
  androidSvgInstallRowLabel: string;
  androidSvgOfflineReadyLabel: string;

  // iPhone Install-First Callout on `InviteJoinView` + Trips `Paste Invite Link` Handoff
  inviteIosInstallFirstTitle: string;
  inviteIosInstallFirstBody: (appName: string) => string;
  inviteCopyLinkBtn: string;
  inviteLinkCopiedNotice: string;

  pasteInviteToggleBtn: string;
  pasteInviteFormTitle: string;
  pasteInviteFormHint: string;
  pasteInviteInputLabel: string;
  pasteInvitePlaceholder: (appName: string) => string;
  pasteClipboardBtn: string;
  pasteClipboardUnavailableError: string;
  pasteInviteSubmitBtn: string;
  pasteInviteInvalidError: string;

  // Read-only Demo Trip safe Revolut preview note
  demoRevolutPreviewHint: string;

  // Collapsible Fair-Use, Offline-First & Privacy Summary (`AccountSettingsView.tsx`)
  fairUseSummaryHeading: string;
  fairUseBulletOffline: string;
  fairUseBulletInviteGate: string;
  fairUseBulletCaps: string;
  fairUseBulletPrivacy: string;
}

const SK_PWA_PUSH_STRINGS: PwaPushDictionary = {
  pushHeading: 'Push upozornenia a súkromie na zamknutej obrazovke',
  pushDesc:
    'Okamžité upozornenia na nové výdavky, úpravy a vyrovnania na tomto zariadení (bez čísel účtov či e-mailov).',
  pushStatusEnabled: 'Stav na tomto zariadení: Zapnuté',
  pushStatusDisabled: 'Stav na tomto zariadení: Vypnuté',
  enablePushBtn: 'Zapnúť push upozornenia',
  enablingPushBtn: 'Zapínam upozornenia…',
  disablePushBtn: 'Vypnúť push upozornenia',
  disablingPushBtn: 'Vypínam upozornenia…',
  pushEnabledNotice: 'Push upozornenia boli zapnuté pre toto zariadenie.',
  pushDisabledNotice: 'Push upozornenia boli na tomto zariadení vypnuté.',
  pushPermissionBlockedError:
    'Upozornenia neboli povolené v prehliadači. Povoľte ich v nastaveniach stránky alebo nainštalujte aplikáciu na plochu.',
  pushSaveErrorFallback: 'Nepodarilo sa uložiť nastavenia upozornení.',
  pushPrefsSavedNotice: 'Predvoľby upozornení boli uložené.',
  pushEligibilityHeading: 'Ktoré výlety posielajú upozornenia',
  pushEligibilityReadyBadge: 'Pripravené',
  pushEligibilityMutedBadge: 'Stlmené',
  pushEligibilityNeedsProtectionBadge: 'Vyžaduje PIN alebo účet',
  pushEligibilityNeedsProtectionHint:
    'V nastaveniach tohto výletu pridajte 4-miestny PIN alebo si vyššie vytvorte účet.',
  pushGuestAllOpenNotice:
    'Vaše výlety sú zatiaľ bez PIN kódu a bez účtu. Upozornenia sa aktivujú, keď vo výlete pridáte 4-miestny PIN alebo si vytvoríte účet.',

  stateOnLabel: 'ZAP',
  stateOffLabel: 'VYP',

  hideLockScreenLabel: 'Skryť sumy a podrobnosti na zamknutej obrazovke',
  hideLockScreenDesc:
    'Predvolene vypnuté (zobrazujú sa podrobnosti výdavku a váš podiel). Po zapnutí sa zobrazí len všeobecné upozornenie bez súm.',
  lockScreenPreviewHeading: 'Ukážka na zamknutej obrazovke',
  lockScreenPreviewModeDetailed: 'Podrobné zobrazenie',
  lockScreenPreviewModePrivate: 'Súkromné zobrazenie (bez súm)',
  sampleTripFallback: 'Skitrip Jasná',
  lockScreenPreviewTitle: (brandName, tripName) => `${brandName} · ${tripName}`,
  lockScreenPreviewDetailedBody: "Michal pridal 'Skipass' (240,00 €) — váš podiel: 60,00 €",
  lockScreenPreviewPrivateBody:
    'Nová aktivita vo výlete — otvorte aplikáciu pre zobrazenie podrobností.',

  categoriesGroupLabel: 'Typy upozornení',
  prefAddedLabel: 'Nové výdavky so mnou',
  prefAddedDesc: 'Keď niekto pridá spoločný výdavok zahŕňajúci mňa.',
  prefEditedLabel: 'Upravené alebo zmazané výdavky zahŕňajúce mňa',
  prefEditedDesc: 'Keď sa zmení suma, účastníci alebo sa zmaže výdavok so mnou.',
  prefSettledLabel: 'Vyrovnania so mnou',
  prefSettledDesc: 'Keď člen zaznamená úhradu vyrovnania so mnou.',
  prefAllActivityLabel: 'Všetka aktivita vo výlete',
  prefAllActivityDesc: 'Upozorniť aj na výdavky medzi ostatnými členmi, v ktorých nie som.',

  muteCurrentTripDesc: 'Pozastaví všetky push upozornenia iba pre aktuálne otvorený výlet.',

  installBannerAriaLabel: 'Inštalácia aplikácie',
  installBannerTitle: (appName) => `Nainštalovať ${appName}`,
  installBannerBody:
    'Pridajte si aplikáciu na plochu pre okamžité otvorenie offline a spoľahlivé push upozornenia.',
  installAppBtn: 'Nainštalovať aplikáciu',
  dismissInstallBtn: 'Skryť',

  iosGuideAriaLabel: 'Návod na pridanie na plochu v iOS a iPadOS',
  iosGuideTitle: (appName) => `Pridať ${appName} na plochu (iPhone / iPad)`,
  iosGuideStep1: 'V lište prehliadača klepnite na ••• → Zdieľať (Share) alebo priamo na ikonu Zdieľať.',
  iosGuideStep2:
    'Zvoľte možnosť Pridať na plochu (Add to Home Screen) pre spoľahlivý offline režim a push upozornenia.',

  openVisualGuideBtn: GLOSSARY.sk.visualGuideBtn,
  androidGuideAriaLabel: 'Návod na inštaláciu aplikácie v Androide',
  androidGuideTitle: (appName) => `Pridať ${appName} na plochu (Android)`,
  androidGuideBody:
    'Nainštalujte si aplikáciu na plochu pre spustenie na celú obrazovku offline a spoľahlivé push upozornenia.',
  iosPushStandaloneTitle:
    'V prehliadači na iPhone/iPade upozornenia nefungujú — najprv pridajte aplikáciu na plochu',
  iosPushStandaloneBody: (appName) =>
    `Systém iOS odomkne push upozornenia až po pridaní ${appName} na plochu cez Safari (••• → Zdieľať → Pridať na plochu) a otvorení z novej ikony.`,
  appInstallCardHeading: 'Pridať aplikáciu na plochu',
  accountInstallHelperTitle: (appName) => `Pridať ${appName} na plochu (iPhone / Android)`,
  accountInstallHelperDesc:
    'Obrázkový návod, kam presne klepnúť v Safari alebo Chrome pre aplikáciu na ploche a push upozornenia (dostupný vždy tu, aj keď skryjete hornú lištu).',
  accountInstallAlreadyStandaloneNote:
    'Aplikácia už beží priamo z vašej plochy. Návod nižšie môžete kedykoľvek otvoriť a ukázať priateľom.',

  guideModalTitle: (appName) => `Ako pridať ${appName} na plochu`,
  guideModalSubtitle:
    'Spustenie na celú obrazovku, trvalá offline pamäť bez signálu (automatická synchronizácia po návrate dát) a push upozornenia.',
  guideCloseBtn: 'Zavrieť',
  guideTablistAriaLabel: 'Výber typu telefónu',
  guideTabIos: 'iPhone / iPad (Safari)',
  guideTabAndroid: 'Android (Chrome)',
  guideWebviewWarningTitle: 'Otvorené v četovej aplikácii (WhatsApp, Telegram, Messenger a i.)',
  guideWebviewWarningBody:
    'Vstavané prehliadače blokujú pridanie na plochu aj upozornenia. Skopírujte si pozývací odkaz, klepnite v rohu na ponuku ••• a zvoľte Otvoriť v Safari alebo Otvoriť v Chrome.',
  guideChatLinkTip:
    'Ak ste odkaz otvorili priamo z četu (WhatsApp, Telegram, Messenger a i.), najprv si odkaz skopírujte, potom v rohu klepnite na ••• a zvoľte Otvoriť v Safari / Chrome.',

  iosModalReqBadge: 'Vyžadované na iPhone a iPade pre push upozornenia',
  iosModalStep1Title: 'Otvorte Zdieľať (cez ••• alebo priamo)',
  iosModalStep1Body:
    'V Safari (iOS 26) klepnite vpravo dole na ••• → Zdieľať, v staršom Safari priamo na Zdieľať v spodnej lište (na iPade a v Chrome vpravo hore).',
  iosModalStep2Title: 'Zvoľte Pridať na plochu',
  iosModalStep2Body:
    'Posuňte ponuku nižšie, klepnite na Pridať na plochu (Add to Home Screen) a vpravo hore potvrďte Pridať (Add).',
  iosModalStep2RescueTip:
    'Nevidíte Pridať na plochu? Ste v náhľade četu — klepnite vpravo dole na ikonu kompasu Safari alebo na ••• → Otvoriť v Safari.',
  iosModalStep3Title: (appName) => `Otvorte ${appName} z plochy`,
  iosModalStep3Body: `Spustite aplikáciu z novej ikony na ploche, vložte pozývací odkaz do poľa „${GLOSSARY.sk.openTripViaInviteTitle}“ hneď navrchu a vyberte svoje meno (ak má meno nastavený 4-miestny PIN, zadajte ho). Potom si pre push upozornenia nastavte PIN alebo účet a zapnite upozornenia v Profile.`,
  iosSvgShareLabel: '••• → Zdieľať',
  iosSvgAddToHomeLabel: 'Pridať na plochu',
  iosSvgAddConfirmLabel: 'Pridať',
  iosSvgHomeIconSub: 'Otvoriť z plochy',

  androidModalBadge: 'Odporúčané pre trvalý offline režim a spoľahlivé upozornenia',
  androidModalStep1Title: 'Klepnite na Inštalovať alebo ponuku vpravo hore',
  androidModalStep1Body:
    'Ak vidíte tlačidlo Nainštalovať aplikáciu vyššie, stačí jedno klepnutie. Inak klepnite na tri bodky vpravo hore v Chrome (alebo ≡ vpravo dole v Samsung Internet).',
  androidModalStep2Title: 'Zvoľte Inštalovať aplikáciu',
  androidModalStep2Body:
    'V rozbalenej ponuke klepnite na Inštalovať aplikáciu (Install app) alebo Pridať na plochu a potvrďte inštaláciu.',
  androidModalStep3Title: (appName) => `Spustite ${appName} z plochy`,
  androidModalStep3Body:
    'Aplikácia sa otvorí na celú obrazovku aj úplne offline (zmeny sa odošlú po návrate signálu) a v časti Profil si môžete zapnúť spoľahlivé push upozornenia.',
  androidSvgMenuLabel: 'Ponuka',
  androidSvgInstallRowLabel: 'Inštalovať aplikáciu',
  androidSvgOfflineReadyLabel: 'Offline + Push',

  inviteIosInstallFirstTitle: 'Používate iPhone alebo iPad? Pridajte si aplikáciu na plochu pred výberom mena',
  inviteIosInstallFirstBody: (appName) =>
    `iOS oddeľuje pamäť aplikácie na ploche od Safari. Skopírujte si pozývací odkaz nižšie, pridajte ${appName} na plochu, otvorte ho z novej ikony a odkaz vložte tam — vyhnete sa hláseniu o už obsadenom mene.`,
  inviteCopyLinkBtn: 'Skopírovať pozývací odkaz',
  inviteLinkCopiedNotice: 'Pozývací odkaz bol skopírovaný do schránky.',

  pasteInviteToggleBtn: 'Vložiť pozývací odkaz',
  pasteInviteFormTitle: GLOSSARY.sk.openTripViaInviteTitle,
  pasteInviteFormHint:
    'Skopírujte pôvodný pozývací odkaz zo správy v čete (nie z adresného riadka Safari) a vložte ho sem. Meno bez PIN kódu vyberiete priamo; pri mene so 4-miestnym PIN kódom ho po vložení odkazu odomknite.',
  pasteInviteInputLabel: 'Pozývací odkaz alebo celá správa z četu',
  pasteInvitePlaceholder: (appName) =>
    `https://.../${appName === 'FinanceSplit' ? 'financesplit' : 'rozdelmudro'}/#/t/...?k=...`,
  pasteClipboardBtn: 'Vložiť zo schránky',
  pasteClipboardUnavailableError:
    'Schránku sa nepodarilo prečítať automaticky — podržte prst v poli vyššie a zvoľte Vložiť.',
  pasteInviteSubmitBtn: 'Otvoriť pozvánku',
  pasteInviteInvalidError:
    'Vložený text neobsahuje platný pozývací odkaz s kľúčom výletu. Skopírujte pôvodný odkaz zo správy v čete (nie z adresného riadka prehliadača).',

  demoRevolutPreviewHint:
    'Ukážkový režim: ukážka tlačidla Revolut (otvorenie cudzieho odkazu revolut.me je v ukážke vypnuté).',

  fairUseSummaryHeading: 'Offline režim, súkromie a limity prevádzky',
  fairUseBulletOffline:
    '100 % offline so synchronizáciou po návrate dát: Otvorené výlety zostávajú uložené v zariadení. Výdavky môžete zapisovať aj upravovať na svahu či chate bez signálu a po návrate mobilných dát sa automaticky zosynchronizujú.',
  fairUseBulletInviteGate:
    'Okamžité pripojenie vs. schvaľovanie nových výletov: Cez pozývací odkaz sa pripojíte okamžite bez registrácie. Vytváranie úplne nových výletov vyžaduje členstvo v existujúcom výlete, overený e-mail a schválenie správcom (max. 2 čakajúce žiadosti), aby bezplatná prevádzka bez reklám zostala chránená pred spamom.',
  fairUseBulletCaps:
    'Praktické limity skupín: Najviac 50 členov vo výlete, najviac 10 zariadení s push upozorneniami na účet a čisto textové položky so vzorcami bez fotiek bločkov (prenos je bleskový aj na slabom horskom signáli).',
  fairUseBulletPrivacy:
    'Súkromie a denné limity dopytov: Ostatní členovia výletu nevidia váš e-mail a push upozornenia nikdy neobsahujú IBAN-y ani telefónne čísla. Denné limity dopytov chránia prevádzku pred zneužitím — už otvorené výlety pritom fungujú spoľahlivo offline aj pri dočasnom vyčerpaní denného limitu.',
};

const CS_PWA_PUSH_STRINGS: PwaPushDictionary = {
  pushHeading: 'Push upozornění a soukromí na zamčené obrazovce',
  pushDesc:
    'Okamžitá upozornění na nové výdaje, úpravy a vyrovnání na tomto zařízení (bez čísel účtů či e-mailů).',
  pushStatusEnabled: 'Stav na tomto zařízení: Zapnuto',
  pushStatusDisabled: 'Stav na tomto zařízení: Vypnuto',
  enablePushBtn: 'Zapnout push upozornění',
  enablingPushBtn: 'Zapínám upozornění…',
  disablePushBtn: 'Vypnout push upozornění',
  disablingPushBtn: 'Vypínám upozornění…',
  pushEnabledNotice: 'Push upozornění byla zapnuta pro toto zařízení.',
  pushDisabledNotice: 'Push upozornění byla na tomto zařízení vypnuta.',
  pushPermissionBlockedError:
    'Upozornění nebyla v prohlížeči povolena. Povolte je v nastavení stránky nebo nainstalujte aplikaci na plochu.',
  pushSaveErrorFallback: 'Nepodařilo se uložit nastavení upozornění.',
  pushPrefsSavedNotice: 'Předvolby upozornění byly uloženy.',
  pushEligibilityHeading: 'Které výlety posílají upozornění',
  pushEligibilityReadyBadge: 'Připraveno',
  pushEligibilityMutedBadge: 'Ztlumeno',
  pushEligibilityNeedsProtectionBadge: 'Vyžaduje PIN nebo účet',
  pushEligibilityNeedsProtectionHint:
    'V nastavení tohoto výletu přidejte 4místný PIN nebo si výše vytvořte účet.',
  pushGuestAllOpenNotice:
    'Vaše výlety jsou zatím bez PIN kódu a bez účtu. Upozornění se aktivují, jakmile ve výletu přidáte 4místný PIN nebo si vytvoříte účet.',

  stateOnLabel: 'ZAP',
  stateOffLabel: 'VYP',

  hideLockScreenLabel: 'Skrýt částky a podrobnosti na zamčené obrazovce',
  hideLockScreenDesc:
    'Ve výchozím stavu vypnuto (zobrazují se podrobnosti výdaje a váš podíl). Po zapnutí se zobrazí jen obecné upozornění bez částek.',
  lockScreenPreviewHeading: 'Náhled na zamčené obrazovce',
  lockScreenPreviewModeDetailed: 'Podrobné zobrazení',
  lockScreenPreviewModePrivate: 'Soukromé zobrazení (bez částek)',
  sampleTripFallback: 'Skitrip Krkonoše',
  lockScreenPreviewTitle: (brandName, tripName) => `${brandName} · ${tripName}`,
  lockScreenPreviewDetailedBody: "Michal přidal 'Skipas' (240,00 €) — váš podíl: 60,00 €",
  lockScreenPreviewPrivateBody:
    'Nová aktivita ve výletu — otevřete aplikaci pro zobrazení podrobností.',

  categoriesGroupLabel: 'Typy upozornění',
  prefAddedLabel: 'Nové výdaje se mnou',
  prefAddedDesc: 'Když někdo přidá společný výdaj zahrnující mě.',
  prefEditedLabel: 'Upravené nebo smazané výdaje zahrnující mě',
  prefEditedDesc: 'Když se změní částka, účastníci nebo se smaže výdaj se mnou.',
  prefSettledLabel: 'Vyrovnání se mnou',
  prefSettledDesc: 'Když člen zaznamená úhradu vyrovnání se mnou.',
  prefAllActivityLabel: 'Veškerá aktivita ve výletu',
  prefAllActivityDesc: 'Upozornit i na výdaje mezi ostatními členy, ve kterých nejsem.',

  muteCurrentTripDesc: 'Pozastaví všechna push upozornění pouze pro aktuálně otevřený výlet.',

  installBannerAriaLabel: 'Instalace aplikace',
  installBannerTitle: (appName) => `Nainstalovat ${appName}`,
  installBannerBody:
    'Přidejte si aplikaci na plochu pro okamžité otevření offline a spolehlivá push upozornění.',
  installAppBtn: 'Nainstalovat aplikaci',
  dismissInstallBtn: 'Skrýt',

  iosGuideAriaLabel: 'Návod pro přidání na plochu v iOS a iPadOS',
  iosGuideTitle: (appName) => `Přidat ${appName} na plochu (iPhone / iPad)`,
  iosGuideStep1: 'V liště prohlížeče klepněte na ••• → Sdílet (Share) nebo přímo na ikonu Sdílet.',
  iosGuideStep2:
    'Zvolte možnost Přidat na plochu (Add to Home Screen) pro spolehlivý offline režim a push upozornění.',

  openVisualGuideBtn: GLOSSARY.cs.visualGuideBtn,
  androidGuideAriaLabel: 'Návod k instalaci aplikace v Androidu',
  androidGuideTitle: (appName) => `Přidat ${appName} na plochu (Android)`,
  androidGuideBody:
    'Nainstalujte si aplikaci na plochu pro spuštění na celou obrazovku offline a spolehlivá push upozornění.',
  iosPushStandaloneTitle:
    'V prohlížeči na iPhonu/iPadu upozornění nefungují — nejprve přidejte aplikaci na plochu',
  iosPushStandaloneBody: (appName) =>
    `Systém iOS odemkne push upozornění až po přidání ${appName} na plochu přes Safari (••• → Sdílet → Přidat na plochu) a otevření z nové ikony.`,
  appInstallCardHeading: 'Přidat aplikaci na plochu',
  accountInstallHelperTitle: (appName) => `Přidat ${appName} na plochu (iPhone / Android)`,
  accountInstallHelperDesc:
    'Obrázkový návod, kam přesně klepnout v Safari nebo Chrome pro aplikaci na ploše a push upozornění (dostupný vždy zde, i když skryjete horní lištu).',
  accountInstallAlreadyStandaloneNote:
    'Aplikace již běží přímo z vaší plochy. Návod níže můžete kdykoli otevřít a ukázat přátelům.',

  guideModalTitle: (appName) => `Jak přidat ${appName} na plochu`,
  guideModalSubtitle:
    'Spuštění na celou obrazovku, trvalá offline paměť bez signálu (automatická synchronizace po návratu dat) a push upozornění.',
  guideCloseBtn: 'Zavřít',
  guideTablistAriaLabel: 'Výběr typu telefonu',
  guideTabIos: 'iPhone / iPad (Safari)',
  guideTabAndroid: 'Android (Chrome)',
  guideWebviewWarningTitle: 'Otevřeno v chatovací aplikaci (WhatsApp, Telegram, Messenger aj.)',
  guideWebviewWarningBody:
    'Vestavěné prohlížeče blokují přidání na plochu i upozornění. Zkopírujte si zvací odkaz, klepněte v rohu na nabídku ••• a zvolte Otevřít v Safari nebo Otevřít v Chrome.',
  guideChatLinkTip:
    'Pokud jste odkaz otevřeli přímo z chatu (WhatsApp, Telegram, Messenger aj.), nejprve si odkaz zkopírujte, pak v rohu klepněte na ••• a zvolte Otevřít v Safari / Chrome.',

  iosModalReqBadge: 'Vyžadováno na iPhonu a iPadu pro push upozornění',
  iosModalStep1Title: 'Otevřete Sdílet (přes ••• nebo přímo)',
  iosModalStep1Body:
    'V Safari (iOS 26) klepněte vpravo dole na ••• → Sdílet, ve starším Safari přímo na Sdílet ve spodní liště (na iPadu a v Chrome vpravo nahoře).',
  iosModalStep2Title: 'Zvolte Přidat na plochu',
  iosModalStep2Body:
    'Posuňte nabídku níže, klepněte na Přidat na plochu (Add to Home Screen) a vpravo nahoře potvrďte Přidat (Add).',
  iosModalStep2RescueTip:
    'Nevidíte Přidat na plochu? Jste v náhledu chatu — klepněte vpravo dole na ikonu kompasu Safari nebo na ••• → Otevřít v Safari.',
  iosModalStep3Title: (appName) => `Otevřete ${appName} z plochy`,
  iosModalStep3Body: `Spusťte aplikaci z nové ikony na ploše, vložte zvací odkaz do pole „${GLOSSARY.cs.openTripViaInviteTitle}“ hned nahoře a vyberte své jméno (pokud má jméno nastavený 4místný PIN, zadejte jej). Poté si pro push upozornění nastavte PIN nebo účet a zapněte upozornění v Profilu.`,
  iosSvgShareLabel: '••• → Sdílet',
  iosSvgAddToHomeLabel: 'Přidat na plochu',
  iosSvgAddConfirmLabel: 'Přidat',
  iosSvgHomeIconSub: 'Otevřít z plochy',

  androidModalBadge: 'Doporučeno pro trvalý offline režim a spolehlivá upozornění',
  androidModalStep1Title: 'Klepněte na Instalovat nebo nabídku vpravo nahoře',
  androidModalStep1Body:
    'Pokud vidíte tlačítko Nainstalovat aplikaci výše, stačí jedno klepnutí. Jinak klepněte na tři tečky vpravo nahoře v Chrome (nebo ≡ vpravo dole v Samsung Internet).',
  androidModalStep2Title: 'Zvolte Instalovat aplikaci',
  androidModalStep2Body:
    'V rozbalené nabídce klepněte na Instalovat aplikaci (Install app) nebo Přidat na plochu a potvrďte instalaci.',
  androidModalStep3Title: (appName) => `Spusťte ${appName} z plochy`,
  androidModalStep3Body:
    'Aplikace se otevře na celou obrazovku i zcela offline (změny se odešlou po návratu signálu) a v sekci Profil si můžete zapnout spolehlivá push upozornění.',
  androidSvgMenuLabel: 'Nabídka',
  androidSvgInstallRowLabel: 'Instalovat aplikaci',
  androidSvgOfflineReadyLabel: 'Offline + Push',

  inviteIosInstallFirstTitle: 'Používáte iPhone nebo iPad? Přidejte si aplikaci na plochu před výběrem jména',
  inviteIosInstallFirstBody: (appName) =>
    `iOS odděluje paměť aplikace na ploše od Safari. Zkopírujte si zvací odkaz níže, přidejte ${appName} na plochu, otevřete jej z nové ikony a odkaz vložte tam — vyhnete se hlášení o již obsazeném jménu.`,
  inviteCopyLinkBtn: 'Zkopírovat zvací odkaz',
  inviteLinkCopiedNotice: 'Zvací odkaz byl zkopírován do schránky.',

  pasteInviteToggleBtn: 'Vložit zvací odkaz',
  pasteInviteFormTitle: GLOSSARY.cs.openTripViaInviteTitle,
  pasteInviteFormHint:
    'Zkopírujte původní zvací odkaz ze zprávy v chatu (nikoli z adresního řádku Safari) a vložte jej sem. Jméno bez PIN kódu vyberete přímo; u jména se 4místným PIN kódem jej po vložení odkazu odemkněte.',
  pasteInviteInputLabel: 'Zvací odkaz nebo celá zpráva z chatu',
  pasteInvitePlaceholder: (appName) =>
    `https://.../${appName === 'FinanceSplit' ? 'financesplit' : 'rozdelmudro'}/#/t/...?k=...`,
  pasteClipboardBtn: 'Vložit ze schránky',
  pasteClipboardUnavailableError:
    'Schránku se nepodařilo přečíst automaticky — podržte prst v poli výše a zvolte Vložit.',
  pasteInviteSubmitBtn: 'Otevřít pozvánku',
  pasteInviteInvalidError:
    'Vložený text neobsahuje platný zvací odkaz s klíčem výletu. Zkopírujte původní odkaz ze zprávy v chatu (nikoli z adresního řádku prohlížeče).',

  demoRevolutPreviewHint:
    'Ukázkový režim: náhled tlačítka Revolut (otevření cizího odkazu revolut.me je v ukázce vypnuté).',

  fairUseSummaryHeading: 'Offline režim, soukromí a limity provozu',
  fairUseBulletOffline:
    '100 % offline se synchronizací po návratu dat: Otevřené výlety zůstávají uložené v zařízení. Výdaje můžete zapisovat i upravovat na svahu či chatě bez signálu a po návratu mobilních dat se automaticky zesynchronizují.',
  fairUseBulletInviteGate:
    'Okamžité připojení vs. schvalování nových výletů: Přes zvací odkaz se připojíte okamžitě bez registrace. Vytváření zcela nových výletů vyžaduje členství v existujícím výletu, ověřený e-mail a schválení správcem (max. 2 čekající žádosti), aby bezplatný provoz bez reklam zůstal chráněný před spamem.',
  fairUseBulletCaps:
    'Praktické limity skupin: Nejvýše 50 členů ve výletu, nejvýše 10 zařízení s push upozorněními na účet a čistě textové položky se vzorci bez fotek účtenek (přenos je bleskový i na slabém horském signálu).',
  fairUseBulletPrivacy:
    'Soukromí a denní limity dotazů: Ostatní členové výletu nevidí váš e-mail a push upozornění nikdy neobsahují IBANy ani telefonní čísla. Denní limity dotazů chrání provoz před zneužitím — již otevřené výlety přitom fungují spolehlivě offline i při dočasném vyčerpání denního limitu.',
};

const EN_PWA_PUSH_STRINGS: PwaPushDictionary = {
  pushHeading: 'Push Notifications & Lock-Screen Privacy',
  pushDesc:
    'Instant alerts on this device for new expenses, edits, and settlements (never includes IBANs, phone numbers, or emails).',
  pushStatusEnabled: 'Status on this device: Enabled',
  pushStatusDisabled: 'Status on this device: Disabled',
  enablePushBtn: 'Enable Push Notifications',
  enablingPushBtn: 'Enabling notifications…',
  disablePushBtn: 'Disable Push Notifications',
  disablingPushBtn: 'Disabling notifications…',
  pushEnabledNotice: 'Push notifications enabled for this device.',
  pushDisabledNotice: 'Push notifications disabled on this device.',
  pushPermissionBlockedError:
    'Browser notifications were not granted. Allow notifications in site settings or install the app to your Home Screen.',
  pushSaveErrorFallback: 'Could not save notification preferences.',
  pushPrefsSavedNotice: 'Notification preferences saved.',
  pushEligibilityHeading: 'Which trips send notifications',
  pushEligibilityReadyBadge: 'Ready',
  pushEligibilityMutedBadge: 'Muted',
  pushEligibilityNeedsProtectionBadge: 'Needs PIN or account',
  pushEligibilityNeedsProtectionHint:
    'Add a 4-digit PIN in this trip’s settings, or sign up above.',
  pushGuestAllOpenNotice:
    'Your trips are currently in guest mode without a PIN or account. Notifications activate once you add a 4-digit PIN in a trip or sign up above.',

  stateOnLabel: 'ON',
  stateOffLabel: 'OFF',

  hideLockScreenLabel: 'Hide amounts & details on lock screen',
  hideLockScreenDesc:
    'Off by default (shows rich expense details and your share). Turn on to show generic activity alerts without amounts.',
  lockScreenPreviewHeading: 'Lock-screen notification preview',
  lockScreenPreviewModeDetailed: 'Detailed preview',
  lockScreenPreviewModePrivate: 'Private preview (amounts hidden)',
  sampleTripFallback: 'Skitrip Alps',
  lockScreenPreviewTitle: (brandName, tripName) => `${brandName} · ${tripName}`,
  lockScreenPreviewDetailedBody: "Michal added 'Skipass' (€240.00) — your share: €60.00",
  lockScreenPreviewPrivateBody: 'New trip activity — open the app to view details.',

  categoriesGroupLabel: 'Notification categories',
  prefAddedLabel: 'New expenses involving me',
  prefAddedDesc: 'When someone adds a shared expense that includes me.',
  prefEditedLabel: 'Edited or deleted involving me',
  prefEditedDesc: 'When an expense involving me is edited, restored, or deleted.',
  prefSettledLabel: 'Settled with me',
  prefSettledDesc: 'When a settlement payment involving me is recorded.',
  prefAllActivityLabel: 'All trip activity',
  prefAllActivityDesc: 'Also notify about expenses between other members that do not include me.',

  muteCurrentTripDesc: 'Silence all push notifications for the currently open trip only.',

  installBannerAriaLabel: 'Install application',
  installBannerTitle: (appName) => `Install ${appName}`,
  installBannerBody:
    'Install to your device for 1-tap offline launch and reliable push notifications.',
  installAppBtn: 'Install App',
  dismissInstallBtn: 'Dismiss',

  iosGuideAriaLabel: 'iOS and iPadOS Home Screen installation guide',
  iosGuideTitle: (appName) => `Add ${appName} to Home Screen (iPhone / iPad)`,
  iosGuideStep1: 'In your browser bar, tap ••• → Share (or tap Share directly).',
  iosGuideStep2:
    'Select Add to Home Screen for persistent offline storage and push notifications.',

  openVisualGuideBtn: GLOSSARY.en.visualGuideBtn,
  androidGuideAriaLabel: 'Android Home Screen installation guide',
  androidGuideTitle: (appName) => `Add ${appName} to Home Screen (Android)`,
  androidGuideBody:
    'Install to your Home Screen for full-screen offline launch and reliable push notifications.',
  iosPushStandaloneTitle:
    'Notifications do not work in iPhone/iPad browsers — add the app to your Home Screen first',
  iosPushStandaloneBody: (appName) =>
    `Apple unlocks Push Notifications on iOS only after adding ${appName} to your Home Screen (••• → Share → Add to Home Screen) and opening it from the new Home Screen icon.`,
  appInstallCardHeading: 'Add App to Home Screen',
  accountInstallHelperTitle: (appName) => `Add ${appName} to Home Screen (iPhone / Android)`,
  accountInstallHelperDesc:
    'Visual step-by-step guide showing where to tap in Safari or Chrome for Home Screen launch and push alerts (always available here even after dismissing the top banner).',
  accountInstallAlreadyStandaloneNote:
    'Running directly from your Home Screen. You can still open the visual guide below anytime to help a friend install it.',

  guideModalTitle: (appName) => `How to Add ${appName} to Your Home Screen`,
  guideModalSubtitle:
    'Gives you full-screen launch, persistent offline storage on mountain trips (auto-syncing once data returns), and push alerts.',
  guideCloseBtn: 'Close',
  guideTablistAriaLabel: 'Select phone platform',
  guideTabIos: 'iPhone / iPad (Safari)',
  guideTabAndroid: 'Android (Chrome)',
  guideWebviewWarningTitle: 'Opened inside a chat app (WhatsApp, Telegram, Messenger, etc.)',
  guideWebviewWarningBody:
    'In-app chat browsers block Home Screen installation and push notifications. Copy the invite link, tap the ••• menu in the corner, and choose Open in Safari or Open in Chrome first.',
  guideChatLinkTip:
    'If you tapped the link inside a chat app (WhatsApp, Telegram, Messenger, etc.), first copy the invite link, then tap ••• in the corner and choose Open in Safari / Chrome.',

  iosModalReqBadge: 'Required by Apple on iPhone & iPad for Push Notifications',
  iosModalStep1Title: 'Open Share (via ••• or directly)',
  iosModalStep1Body:
    'In iPhone Safari (iOS 26), tap ••• at the bottom-right → Share; on classic Safari tap Share in the bottom bar (or top-right on iPad and Chrome for iOS).',
  iosModalStep2Title: 'Tap Add to Home Screen',
  iosModalStep2Body:
    'Scroll down the Share menu, tap Add to Home Screen, and tap Add in the top-right corner.',
  iosModalStep2RescueTip:
    "Don't see Add to Home Screen? You're in an in-app preview — tap the Safari compass icon (bottom-right) or ••• → Open in Safari.",
  iosModalStep3Title: (appName) => `Open ${appName} from Home Screen`,
  iosModalStep3Body: `Launch from your new Home Screen icon, paste the invite link into "${GLOSSARY.en.openTripViaInviteTitle}" at the top, and pick your name (enter your 4-digit PIN if you set one). Then add a PIN or account and enable Push Notifications in Profile.`,
  iosSvgShareLabel: '••• → Share',
  iosSvgAddToHomeLabel: 'Add to Home Screen',
  iosSvgAddConfirmLabel: 'Add',
  iosSvgHomeIconSub: 'Open from Home',

  androidModalBadge: 'Recommended for persistent offline storage & reliable push delivery',
  androidModalStep1Title: 'Tap Install or the browser menu',
  androidModalStep1Body:
    'If the Install App button appears above, tap it directly. Otherwise, tap the three-dot menu at the top-right of Chrome (or ≡ at the bottom-right in Samsung Internet).',
  androidModalStep2Title: 'Tap Install app',
  androidModalStep2Body:
    'Choose Install app (or Add to Home screen) from the browser menu and confirm.',
  androidModalStep3Title: (appName) => `Launch ${appName} from Home Screen`,
  androidModalStep3Body:
    'Opens full-screen even with zero signal (syncing automatically once data returns), and you can turn on reliable push notifications in Profile.',
  androidSvgMenuLabel: 'Menu',
  androidSvgInstallRowLabel: 'Install app',
  androidSvgOfflineReadyLabel: 'Offline + Push',

  inviteIosInstallFirstTitle: 'On iPhone or iPad? Add to Home Screen before picking your name',
  inviteIosInstallFirstBody: (appName) =>
    `iOS separates Home Screen app storage from Safari. Copy the invite link below, add ${appName} to your Home Screen, open the new icon, and paste the link there before claiming your name.`,
  inviteCopyLinkBtn: 'Copy invite link',
  inviteLinkCopiedNotice: 'Invite link copied to clipboard.',

  pasteInviteToggleBtn: 'Paste Invite Link',
  pasteInviteFormTitle: GLOSSARY.en.openTripViaInviteTitle,
  pasteInviteFormHint:
    'Copy the original invite link from your chat message (not Safari’s address bar) and paste it here. Guest names without a PIN can be picked directly; if you set a 4-digit PIN, enter it to unlock.',
  pasteInviteInputLabel: 'Invite link or full chat message',
  pasteInvitePlaceholder: (appName) =>
    `https://.../${appName === 'FinanceSplit' ? 'financesplit' : 'rozdelmudro'}/#/t/...?k=...`,
  pasteClipboardBtn: 'Paste from clipboard',
  pasteClipboardUnavailableError:
    'Clipboard access was blocked by the browser — long-press inside the field above and tap Paste.',
  pasteInviteSubmitBtn: 'Open Invitation',
  pasteInviteInvalidError:
    'The pasted text does not contain a valid trip invite link with a secret key. Copy the original link from your chat message (not the browser address bar).',

  demoRevolutPreviewHint:
    'Demo preview only: opening external revolut.me links is disabled in the read-only Demo Trip.',

  fairUseSummaryHeading: 'Offline Mode, Privacy & Fair-Use Limits',
  fairUseBulletOffline:
    '100% offline-first with auto-sync: Opened trips are cached on your device. Add or edit expenses on ski slopes or in mountain huts with zero signal — changes sync automatically as soon as mobile data returns.',
  fairUseBulletInviteGate:
    'Instant invite joining vs. approved new trips: Joining via a friend’s invite link needs zero sign-up. Creating brand-new trips requires membership in an existing trip, a verified email, and manual approval by the maintainer (max 2 open requests) to protect this free, ad-free service from spam.',
  fairUseBulletCaps:
    'Practical group caps: Up to 50 members per trip, up to 10 push-notification devices per account, and text/math-only entries without receipt photo uploads (keeping sync instant on weak mountain reception).',
  fairUseBulletPrivacy:
    'Privacy & daily request caps: Other trip members never see your email address, and push notifications never include IBANs, phone numbers, or invite secrets. Daily request caps prevent surprise cloud bills — while already-opened trips continue working offline even if a daily cap is temporarily reached.',
};

export const PWA_PUSH_STRINGS: Record<Locale, PwaPushDictionary> = {
  sk: SK_PWA_PUSH_STRINGS,
  cs: CS_PWA_PUSH_STRINGS,
  en: EN_PWA_PUSH_STRINGS,
};

export function getPwaPushStrings(locale: Locale): PwaPushDictionary {
  return PWA_PUSH_STRINGS[locale] ?? SK_PWA_PUSH_STRINGS;
}
