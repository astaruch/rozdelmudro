import type { Locale } from '../domain/types';
import { GLOSSARY } from './glossary';

export interface Dictionary {
  appName: string;
  loadingLabel: string;
  busyWorkingLabel: string;
  busySavingLabel: string;
  busyDeletingLabel: string;
  busyRestoringLabel: string;
  busyUndoingLabel: string;
  busyApprovingLabel: string;
  busyRejectingLabel: string;
  busyRefreshingLabel: string;
  busyCheckingLabel: string;
  busySendingLabel: string;
  busyMergingLabel: string;
  busyDiscardingLabel: string;
  busySettlingLabel: string;
  busyInstallingLabel: string;
  navAllTrips: string;
  navExpenses: string;
  navBalances: string;
  navStats: string;
  navGroup: string;
  navAccount: string;
  navAdd: string;
  navAddLong: string;
  tripSectionsAriaLabel: string;
  statusOnline: string;
  statusOffline: string;
  statusQueuedSuffix: string;
  formatQueuedCount: (count: number) => string;
  statusSyncNowBtn: string;
  statusSyncingLabel: string;
  statusConflictPrefix: string;
  statusConflictAction: string;
  syncAccountAction: string;
  homeActiveTrips: string;
  homePastTrips: string;
  homeNewTrip: string;
  homeEmptyActive: string;
  homeCreateTitle: string;
  homeTripNameLabel: string;
  homeTripNamePlaceholder: string;
  homeCurrencyLabel: string;
  homeCreatorNameLabel: string;
  homeCreatorNamePlaceholder: string;
  homeCreatorNameRequiredError: string;
  homeTripNameRequiredError: string;
  homeMembersLabel: string;
  homeMembersPlaceholder: string;
  homeCreateSubmit: string;
  homeCancel: string;
  formatTripMembersCount: (count: number) => string;
  tripMyCost: string;
  tripSettledBadge: string;
  inviteHeading: string;
  inviteSubheading: string;
  inviteInvalidError: string;
  inviteBackHome: string;
  inviteClaimPrefix: string;
  inviteContinuePrefix: string;
  inviteClaimAnotherDevicePrefix: string;
  inviteLockedSuffix: string;
  invitePinPromptLabel: string;
  invitePinConfirmBtn: string;
  inviteNewMemberHeading: string;
  inviteNewMemberLabel: string;
  inviteNewMemberPlaceholder: string;
  inviteNewMemberSubmit: string;
  inviteOpenSettingsBtn: string;
  inviteClaimedUnlockedSuffix: string;
  inviteMemberAlreadyClaimedError: string;
  inviteInvalidPinError: string;
  invitePinLockedOutError: string;
  inviteMaxDevicesError: string;
  settingsProfileNamePlaceholder: string;
  settingsProfileSaveBtn: string;
  settingsProfileSavedNotice: string;
  settingsInviteUrlLabel: string;
  settingsCopyLinkBtn: string;
  settingsCopiedNotice: string;
  settingsShowQrBtn: string;
  settingsHideQrBtn: string;
  settingsQrAlt: string;
  settingsRotateLinkBtn: string;
  settingsMarkSettledBtn: string;
  settingsReopenTripBtn: string;
  settingsSubgroupsHeading: string;
  settingsSubgroupsDesc: string;
  settingsSubgroupsEmpty: string;
  settingsSubgroupNameLabel: string;
  settingsSubgroupNamePlaceholder: string;
  settingsSubgroupMembersLabel: string;
  settingsSubgroupSaveBtn: string;
  settingsSubgroupEditBtn: string;
  settingsSubgroupDeleteBtn: string;
  settingsSubgroupCancelEditBtn: string;
  settingsPinHeading: string;
  settingsPinDesc: string;
  settingsPinStatusLocked: string;
  settingsPinStatusUnlocked: string;
  settingsPinInputLabel: string;
  settingsPinCurrentInputLabel: string;
  settingsPinEnableBtn: string;
  settingsPinDisableBtn: string;
  settingsPinSavedNotice: string;
  settingsPinErrorFallback: string;
  settingsAdminMergeHeading: string;
  settingsAdminMergeDesc: string;
  settingsAdminMergeSourceLabel: string;
  settingsAdminMergeTargetLabel: string;
  settingsAdminMergeBtn: string;
  settingsAdminMergeSameError: string;
  settingsAdminMergeDoneNotice: string;
  settingsAdminResetPinHeading: string;
  settingsAdminResetPinDesc: string;
  settingsAdminResetPinBtn: string;
  settingsAdminResetPinDoneNotice: string;
  settingsAdminActionErrorFallback: string;
  settingsAccountLocalDesc: string;
  settingsAccountCloudAnonDesc: string;
  settingsAccountCloudLinkedDesc: string;
  settingsEmailLinkToggleBtn: string;
  settingsEmailInputLabel: string;
  settingsEmailPlaceholder: string;
  settingsPasswordInputLabel: string;
  settingsPasswordTooShortError: string;
  settingsEmailLinkSubmitBtn: string;
  settingsResetPasswordBtn: string;
  settingsResetPasswordEmailRequired: string;
  settingsResetPasswordSentNotice: string;
  settingsGoogleLinkBtn: string;
  settingsAccountLinkErrorFallback: string;
  settingsGoogleLinkErrorFallback: string;
  settingsWipeHeading: string;
  settingsWipeDesc: string;
  settingsWipeBtn: string;
  settingsWipeDoneNotice: string;
  settingsWipePartialWarning: string;
  settingsLanguageLabel: string;
  settingsThemeLabel: string;
  themeLight: string;
  themeDark: string;
  themeSystem: string;
  aboutHeading: string;
  aboutV2CreditPrefix: string;
  aboutV2LinkLabel: string;
  aboutV3SourceLabel: string;
  aboutRecaptchaPrefix: string;
  aboutRecaptchaPrivacyLabel: string;
  aboutRecaptchaTermsLabel: string;
  conflictModalTitle: string;
  conflictModalDesc: string;
  conflictMineHeading: string;
  conflictServerHeading: string;
  conflictFieldDescription: string;
  conflictFieldAmount: string;
  conflictFieldDate: string;
  conflictFieldPayer: string;
  conflictFieldStatus: string;
  conflictStatusActive: string;
  conflictStatusDeleted: string;
  conflictKeepMineBtn: string;
  conflictKeepServerBtn: string;
  conflictMergeBtn: string;
  conflictMergeSubmitBtn: string;
  conflictCloseBtn: string;
  conflictErrorResolveFailed: string;
  conflictErrorDescriptionRequired: string;
  conflictErrorInvalidAmount: string;
  conflictErrorMergeFailed: string;
  focusedExpenseBannerPrefix: string;
  focusedExpenseDismissBtn: string;
  expensesHeading: string;
  expensesEmptyState: string;
  expensesNoFilterMatches: string;
  expensesSearchLabel: string;
  expensesSearchPlaceholder: string;
  expensesMemberFilterLabel: string;
  expensesMemberFilterAll: string;
  expensesSortLabel: string;
  expensesSortDate: string;
  expensesSortDateOldest: string;
  expensesSortAmount: string;
  expensesSortDescription: string;
  expensesPaidByPrefix: string;
  expensesIncludedPrefix: string;
  expensesIncludedEveryone: string;
  expensesSoloLabel: string;
  expensesSettlementPrefix: string;
  expensesOfflineCompactBadge: string;
  expensesConflictCompactBadge: string;
  expensesOfflineSavedBadge: string;
  expensesEditBtn: string;
  expensesShareLinkBtn: string;
  expensesDeleteBtn: string;
  expensesLockedHint: string;
  expensesLinkCopiedNotice: string;
  expensesDeletedNotice: string;
  expensesRestoredNotice: string;
  expensesDeletedBannerTitle: string;
  expensesRestoreBtn: string;
  expensesExportCsvBtn: string;
  expensesExportTsvBtn: string;
  expensesExportCsvDoneNotice: string;
  expensesExportTsvDoneNotice: string;
  expensesToggleActivityShow: string;
  expensesToggleActivityHide: string;
  expensesErrorFallback: string;
  activityHeading: string;
  activityDesc: string;
  activityEmpty: string;
  activityActionCreated: string;
  activityActionUpdated: string;
  activityActionDeleted: string;
  activityActionRestored: string;
  activityActionSettlement: string;
  activityActionMemberRenamed: string;
  activityActionSubgroupSaved: string;
  activityUndoBtn: string;
  activityUndoDoneNotice: string;
  activityUndoNewerWarningPrefix: string;
  activityUndoNewerWarningQuestion: string;
  activityUndoConfirmBtn: string;
  activityUndoCancelBtn: string;
  balancesHeading: string;
  balancesFilterLabel: string;
  balancesFilterAll: string;
  balancesMeSuffix: string;
  balancesKpiMyBalance: string;
  balancesKpiBalanceOwedToMe: string;
  balancesKpiBalanceIOwe: string;
  balancesKpiBalanceOwedToMember: string;
  balancesKpiBalanceMemberOwes: string;
  balancesKpiBalanceSettled: string;
  balancesKpiMySpent: string;
  balancesKpiSpentBreakdownPrefix: string;
  balancesKpiMyPaid: string;
  balancesKpiPaidSubtitle: string;
  balancesMembersHeading: string;
  balancesColBalance: string;
  balancesColSpent: string;
  balancesColPaid: string;
  balancesSettlementsHeading: string;
  balancesSettlementsDesc: string;
  balancesAllSettledMsg: string;
  balancesMemberSettledMsg: string;
  balancesPayBtn: string;
  balancesSettleUpBtn: string;
  balancesSettlementRecordedNotice: string;
}

export const TRANSLATIONS: Record<Locale, Dictionary> = {
  sk: {
    appName: 'RozdelMúdro',
    loadingLabel: 'Múdrujem…',
    busyWorkingLabel: 'Spracúvam…',
    busySavingLabel: 'Ukladám…',
    busyDeletingLabel: 'Mažem…',
    busyRestoringLabel: 'Obnovujem…',
    busyUndoingLabel: 'Vraciam späť…',
    busyApprovingLabel: 'Schvaľujem…',
    busyRejectingLabel: 'Zamietam…',
    busyRefreshingLabel: 'Obnovujem…',
    busyCheckingLabel: 'Overujem…',
    busySendingLabel: 'Odosielam…',
    busyMergingLabel: 'Pripájam…',
    busyDiscardingLabel: 'Zahadzujem…',
    busySettlingLabel: 'Vyrovnávam…',
    busyInstallingLabel: 'Inštalujem…',
    navAllTrips: 'Výlety',
    navExpenses: 'Výdavky',
    navBalances: 'Vyrovnanie',
    navStats: 'Štatistiky',
    navGroup: 'Výlet',
    navAccount: GLOSSARY.sk.profileDestination,
    navAdd: '+ Výdavok',
    navAddLong: '+ Pridať výdavok',
    tripSectionsAriaLabel: 'Časti výletu',
    statusOnline: 'Synchronizované · posledná kontrola',
    statusOffline: 'Ste offline · posledná synchronizácia',
    statusQueuedSuffix: 'Zmeny sa uložia v zariadení a odošlú sa automaticky po pripojení.',
    formatQueuedCount: (count) =>
      count === 1
        ? '1 zmena čaká na odoslanie'
        : count >= 2 && count <= 4
          ? `${count} zmeny čakajú na odoslanie`
          : `${count} zmien čaká na odoslanie`,
    statusSyncNowBtn: 'Synchronizovať',
    statusSyncingLabel: 'Synchronizujem…',
    statusConflictPrefix: 'Výdavok bol upravený na viacerých miestach naraz',
    statusConflictAction: 'Vyriešiť konflikt',
    syncAccountAction: 'Zálohovať a synchronizovať cez e-mail',
    homeActiveTrips: 'Aktívne skupiny a výlety',
    homePastTrips: 'Archivované výlety',
    homeNewTrip: '+ Nový výlet',
    homeEmptyActive:
      'Zatiaľ nemáte žiadny aktívny výlet. Vytvorte novú skupinu alebo otvorte pozvánku od priateľov.',
    homeCreateTitle: 'Vytvoriť novú skupinu / výlet',
    homeTripNameLabel: 'Názov výletu alebo skupiny',
    homeTripNamePlaceholder: 'napr. Skitrip Jasná 2027',
    homeCurrencyLabel: 'Hlavná mena vyrovnania',
    homeCreatorNameLabel: 'Vaše meno v skupine',
    homeCreatorNamePlaceholder: 'napr. Ján',
    homeCreatorNameRequiredError: 'Zadajte svoje meno v skupine.',
    homeTripNameRequiredError: 'Zadajte názov výletu alebo skupiny.',
    homeMembersLabel: 'Predvyplniť mená členov (oddelené čiarkou)',
    homeMembersPlaceholder: 'napr. Meno 1, Meno 2, Meno 3',
    homeCreateSubmit: 'Vytvoriť výlet',
    homeCancel: 'Zrušiť',
    formatTripMembersCount: (count) =>
      count === 1
        ? '1 člen'
        : count >= 2 && count <= 4
          ? `${count} členovia`
          : `${count} členov`,
    tripMyCost: 'Môj náklad',
    tripSettledBadge: 'Archivované',
    inviteHeading: GLOSSARY.sk.tripInviteEyebrow,
    inviteSubheading: 'Vyberte svoje meno zo zoznamu alebo pridajte nové meno do výletu.',
    inviteInvalidError: 'Pozvánka je neplatná alebo jej platnosť vypršala.',
    inviteBackHome: 'Späť na výlety',
    inviteClaimPrefix: 'To som ja:',
    inviteContinuePrefix: 'Pokračovať ako:',
    inviteClaimAnotherDevicePrefix: 'Pripojiť ďalšie zariadenie:',
    inviteLockedSuffix: '(chránené PIN kódom)',
    invitePinPromptLabel: 'Zadajte 4-miestny PIN pre tento profil',
    invitePinConfirmBtn: 'Potvrdiť PIN a vstúpiť',
    inviteNewMemberHeading: 'Nie ste v zozname?',
    inviteNewMemberLabel: 'Vaše meno vo výlete',
    inviteNewMemberPlaceholder: 'napr. Tomáš',
    inviteNewMemberSubmit: '+ Pridať nové meno',
    inviteOpenSettingsBtn: 'Prepojiť existujúci účet',
    inviteClaimedUnlockedSuffix: '(obsadené)',
    inviteMemberAlreadyClaimedError:
      'Tento profil je už priradený inému zariadeniu. Pre pripojenie ďalšieho zariadenia je potrebný 4-miestny PIN alebo prepojený účet.',
    inviteInvalidPinError: 'Nesprávny 4-miestny PIN kód.',
    invitePinLockedOutError: 'Príliš veľa neúspešných pokusov. Skúste znova o 15 minút.',
    inviteMaxDevicesError: 'Tento profil dosiahol limit maximálne 5 prepojených zariadení.',
    settingsProfileNamePlaceholder: 'napr. Ján',
    settingsProfileSaveBtn: 'Uložiť meno',
    settingsProfileSavedNotice: 'Meno bolo uložené.',
    settingsInviteUrlLabel: 'Odkaz na pozvánku na výlet',
    settingsCopyLinkBtn: 'Kopírovať odkaz',
    settingsCopiedNotice: 'Odkaz bol skopírovaný do schránky.',
    settingsShowQrBtn: 'Zobraziť QR kód',
    settingsHideQrBtn: 'Skryť QR kód',
    settingsQrAlt: 'QR kód pozvánky na výlet',
    settingsRotateLinkBtn: 'Vygenerovať nový odkaz',
    settingsMarkSettledBtn: 'Archivovať výlet',
    settingsReopenTripBtn: 'Obnoviť medzi aktívne výlety',
    settingsSubgroupsHeading: 'Skupiny členov (podskupiny)',
    settingsSubgroupsDesc:
      'Uložte si opakované podskupiny (napr. Auto 1, Auto 2) pre rýchly výber pri zadávaní výdavkov.',
    settingsSubgroupsEmpty: 'Zatiaľ nie sú vytvorené žiadne podskupiny.',
    settingsSubgroupNameLabel: 'Názov podskupiny',
    settingsSubgroupNamePlaceholder: 'napr. Auto 2',
    settingsSubgroupMembersLabel: 'Zahrnutí členovia podskupiny',
    settingsSubgroupSaveBtn: 'Uložiť skupinu',
    settingsSubgroupEditBtn: 'Upraviť',
    settingsSubgroupDeleteBtn: 'Odstrániť',
    settingsSubgroupCancelEditBtn: 'Zrušiť úpravu',
    settingsPinHeading: 'Zámok záznamov (4-miestny PIN)',
    settingsPinDesc:
      'Voliteľný 4-miestny PIN chráni vaše výdavky pred náhodnou úpravou inými členmi.',
    settingsPinStatusLocked: 'Stav: PIN zámok je zapnutý',
    settingsPinStatusUnlocked: 'Stav: PIN zámok je vypnutý',
    settingsPinInputLabel: '4-miestny číselný PIN',
    settingsPinCurrentInputLabel: 'Zadajte súčasný 4-miestny PIN pre vypnutie',
    settingsPinEnableBtn: 'Nastaviť 4-miestny PIN',
    settingsPinDisableBtn: 'Vypnúť PIN zámok',
    settingsPinSavedNotice: 'Nastavenie PIN zámku bolo aktualizované.',
    settingsPinErrorFallback: 'Operácia s PIN kódom zlyhala.',
    settingsAdminMergeHeading: 'Zlúčiť duplicitných členov',
    settingsAdminMergeDesc:
      'Prevedie všetky výdavky a podiely zo zdrojového mena na cieľové meno a duplikát archivuje.',
    settingsAdminMergeSourceLabel: 'Duplicitný člen (bude archivovaný)',
    settingsAdminMergeTargetLabel: 'Cieľový člen (zostane aktívny)',
    settingsAdminMergeBtn: 'Zlúčiť vybraných členov',
    settingsAdminMergeSameError: 'Vyberte dvoch rôznych členov pre zlúčenie.',
    settingsAdminMergeDoneNotice: 'Členovia boli úspešne zlúčení.',
    settingsAdminResetPinHeading: 'Núdzové zrušenie PIN zámku člena',
    settingsAdminResetPinDesc:
      'Odomkne profil člena pri zabudnutom PIN kóde (pri menách bez účtu z bezpečnostných dôvodov vymaže uložený IBAN; pri menách s účtom zostane IBAN zachovaný).',
    settingsAdminResetPinBtn: 'Zrušiť PIN kód',
    settingsAdminResetPinDoneNotice: 'PIN zámok člena bol zrušený.',
    settingsAdminActionErrorFallback: 'Správcovská operácia zlyhala.',
    settingsAccountLocalDesc:
      'Aplikácia beží iba lokálne v tomto prehliadači (bez cloudovej synchronizácie).',
    settingsAccountCloudAnonDesc:
      'Výlety sú zatiaľ uložené iba v tomto prehliadači. Zálohujte a synchronizujte účet cez e-mail pre prístup z ďalších zariadení.',
    settingsAccountCloudLinkedDesc: 'Účet je prepojený a synchronizovaný medzi zariadeniami.',
    settingsEmailLinkToggleBtn: 'Prepojiť pomocou e-mailu a hesla',
    settingsEmailInputLabel: 'E-mailová adresa',
    settingsEmailPlaceholder: 'meno@example.com',
    settingsPasswordInputLabel: 'Heslo (min. 14 znakov)',
    settingsPasswordTooShortError: 'Heslo musí mať aspoň 14 znakov.',
    settingsEmailLinkSubmitBtn: 'Prepojiť e-mailový účet',
    settingsResetPasswordBtn: 'Zabudnuté heslo?',
    settingsResetPasswordEmailRequired: 'Zadajte e-mailovú adresu pre obnovu hesla.',
    settingsResetPasswordSentNotice: 'Odkaz na obnovu hesla bol odoslaný na zadaný e-mail.',
    settingsGoogleLinkBtn: 'Prepojiť cez Google',
    settingsAccountLinkErrorFallback: 'Prepojenie účtu zlyhalo.',
    settingsGoogleLinkErrorFallback: 'Prepojenie cez Google zlyhalo.',
    settingsWipeHeading: 'Zdieľaný počítač a súkromie',
    settingsWipeDesc:
      'Odstráni uložené výlety, prihlásenie a neodoslané zmeny z tohto prehliadača. Výlety v cloude zostanú zachované.',
    settingsWipeBtn: 'Odhlásiť sa a vyčistiť tento prehliadač',
    settingsWipeDoneNotice: 'Dáta z tohto prehliadača boli vymazané.',
    settingsWipePartialWarning:
      'Časť lokálnych dát v prehliadači sa nepodarilo úplne vymazať. Zatvorte ostatné karty alebo okná s touto aplikáciou a skúste to znova.',
    settingsLanguageLabel: 'Jazyk rozhrania',
    settingsThemeLabel: 'Farebný režim',
    themeLight: 'Svetlý',
    themeDark: 'Tmavý',
    themeSystem: 'Podľa systému',
    aboutHeading: 'O aplikácii a poďakovanie',
    aboutV2CreditPrefix: 'Nadväzuje na RozdelMúdro v1 a v2 od Michala Krajčoviča:',
    aboutV2LinkLabel: 'RozdelMúdro v2 (GitHub)',
    aboutV3SourceLabel: 'Zdrojový kód RozdelMúdro v3 (GitHub)',
    aboutRecaptchaPrefix: 'Táto stránka je chránená službou Google reCAPTCHA:',
    aboutRecaptchaPrivacyLabel: 'Zásady ochrany súkromia',
    aboutRecaptchaTermsLabel: 'Zmluvné podmienky',
    conflictModalTitle: 'Ktorú verziu výdavku ponechať?',
    conflictModalDesc:
      'Tento výdavok bol medzitým upravený iným členom skupiny. Porovnajte obe verzie a vyberte výsledok.',
    conflictMineHeading: 'Moja offline úprava',
    conflictServerHeading: 'Verzia od iného člena',
    conflictFieldDescription: 'Popis',
    conflictFieldAmount: 'Suma',
    conflictFieldDate: 'Dátum',
    conflictFieldPayer: 'Platil',
    conflictFieldStatus: 'Stav',
    conflictStatusActive: 'Aktívny záznam',
    conflictStatusDeleted: 'Zmazaný záznam',
    conflictKeepMineBtn: 'Ponechať moju verziu',
    conflictKeepServerBtn: 'Ponechať aktuálnu verziu',
    conflictMergeBtn: 'Upraviť a zlúčiť',
    conflictMergeSubmitBtn: 'Uložiť zlúčenú verziu',
    conflictCloseBtn: 'Zavrieť',
    conflictErrorResolveFailed: 'Vyriešenie konfliktu zlyhalo.',
    conflictErrorDescriptionRequired: 'Zadajte popis výdavku.',
    conflictErrorInvalidAmount: 'Zadajte platnú kladnú sumu.',
    conflictErrorMergeFailed: 'Uloženie zlúčenej verzie zlyhalo.',
    focusedExpenseBannerPrefix: 'Otvorený priamy odkaz na výdavok:',
    focusedExpenseDismissBtn: 'Zavrieť',
    expensesHeading: 'Výdavky',
    expensesEmptyState:
      'Zatiaľ tu nie sú žiadne výdavky. Pridajte prvý tlačidlom + Pridať výdavok.',
    expensesNoFilterMatches: 'Žiadne výdavky nezodpovedajú zvolenému filtru.',
    expensesSearchLabel: 'Hľadať výdavok',
    expensesSearchPlaceholder: 'napr. Skipass, Koliba…',
    expensesMemberFilterLabel: 'Filtrovať podľa člena',
    expensesMemberFilterAll: 'Všetci členovia',
    expensesSortLabel: 'Zoradiť podľa',
    expensesSortDate: 'Dátum (najnovšie)',
    expensesSortDateOldest: 'Dátum (najstaršie)',
    expensesSortAmount: 'Suma (najvyššia)',
    expensesSortDescription: 'Účel (A–Z)',
    expensesPaidByPrefix: 'Platil',
    expensesIncludedPrefix: 'Zahrnutí',
    expensesIncludedEveryone: 'Všetci',
    expensesSoloLabel: 'Len ja',
    expensesSettlementPrefix: 'Vyrovnanie',
    expensesOfflineCompactBadge: 'Offline',
    expensesConflictCompactBadge: 'Konflikt',
    expensesOfflineSavedBadge: 'Uložené v zariadení — odošle sa po pripojení',
    expensesEditBtn: 'Upraviť',
    expensesShareLinkBtn: 'Zdieľať odkaz',
    expensesDeleteBtn: 'Vymazať',
    expensesLockedHint: 'Chránené PIN kódom autora',
    expensesLinkCopiedNotice: 'Priamy odkaz na výdavok bol skopírovaný do schránky.',
    expensesDeletedNotice: 'Výdavok bol vymazaný.',
    expensesRestoredNotice: 'Výdavok bol obnovený.',
    expensesDeletedBannerTitle: 'Tento výdavok bol vymazaný',
    expensesRestoreBtn: 'Obnoviť výdavok',
    expensesExportCsvBtn: 'Stiahnuť CSV',
    expensesExportTsvBtn: 'Kopírovať pre Google Sheets (TSV)',
    expensesExportCsvDoneNotice: 'CSV súbor bol pripravený na stiahnutie.',
    expensesExportTsvDoneNotice:
      'Skopírované pre Google Sheets (TSV) — vložte do tabuľky cez Ctrl+V.',
    expensesToggleActivityShow: 'História zmien',
    expensesToggleActivityHide: 'Skryť históriu zmien',
    expensesErrorFallback: 'Operácia s výdavkom zlyhala.',
    activityHeading: 'História zmien',
    activityDesc: 'Prehľad všetkých úprav vo výlete s možnosťou vrátiť zmeny späť.',
    activityEmpty: 'Zatiaľ neboli zaznamenané žiadne zmeny.',
    activityActionCreated: 'Pridaný výdavok',
    activityActionUpdated: 'Upravený výdavok',
    activityActionDeleted: 'Vymazaný výdavok',
    activityActionRestored: 'Obnovený výdavok',
    activityActionSettlement: 'Zaznamenané vyrovnanie',
    activityActionMemberRenamed: 'Premenovanie / zlúčenie člena',
    activityActionSubgroupSaved: 'Uložená podskupina',
    activityUndoBtn: 'Vrátiť späť',
    activityUndoDoneNotice: 'Zmena bola vrátená späť.',
    activityUndoNewerWarningPrefix: 'Od tejto zmeny pribudli novšie úpravy',
    activityUndoNewerWarningQuestion: 'Naozaj vrátiť späť?',
    activityUndoConfirmBtn: 'Potvrdiť vrátenie',
    activityUndoCancelBtn: 'Zrušiť',
    balancesHeading: 'Prehľad bilancií a vyrovnanie',
    balancesFilterLabel: 'Zobraziť prehľad pre',
    balancesFilterAll: 'Všetci členovia',
    balancesMeSuffix: 'ja',
    balancesKpiMyBalance: 'Moja bilancia',
    balancesKpiBalanceOwedToMe: 'Skupina vám má vrátiť',
    balancesKpiBalanceIOwe: 'Máte doplatiť skupine',
    balancesKpiBalanceOwedToMember: 'Skupina má vrátiť členovi',
    balancesKpiBalanceMemberOwes: 'Člen má doplatiť skupine',
    balancesKpiBalanceSettled: 'Vyrovnané',
    balancesKpiMySpent: 'Môj celkový náklad',
    balancesKpiSpentBreakdownPrefix: 'Spoločné',
    balancesKpiMyPaid: 'Zaplatené zo svojho',
    balancesKpiPaidSubtitle: 'Bez započítania vyrovnaní',
    balancesMembersHeading: 'Bilancia členov skupiny',
    balancesColBalance: 'Bilancia',
    balancesColSpent: 'Osobný náklad',
    balancesColPaid: 'Zaplatené',
    balancesSettlementsHeading: 'Vyrovnanie po výlete',
    balancesSettlementsDesc: 'Minimálny počet prevodov na úplné vyrovnanie skupiny.',
    balancesAllSettledMsg: 'Všetky bilancie skupiny sú vyrovnané',
    balancesMemberSettledMsg: 'Tento člen nemá žiadne otvorené prevody na vyrovnanie',
    balancesPayBtn: 'Zaplatiť',
    balancesSettleUpBtn: 'Označiť uhradené',
    balancesSettlementRecordedNotice: 'Vyrovnanie bolo zaznamenané.',
  },
  cs: {
    appName: 'RozdelMúdro',
    loadingLabel: 'Načítám…',
    busyWorkingLabel: 'Zpracovávám…',
    busySavingLabel: 'Ukládám…',
    busyDeletingLabel: 'Odstraňuji…',
    busyRestoringLabel: 'Obnovuji…',
    busyUndoingLabel: 'Vracím zpět…',
    busyApprovingLabel: 'Schvaluji…',
    busyRejectingLabel: 'Zamítám…',
    busyRefreshingLabel: 'Obnovuji…',
    busyCheckingLabel: 'Ověřuji…',
    busySendingLabel: 'Odesílám…',
    busyMergingLabel: 'Připojuji…',
    busyDiscardingLabel: 'Zahazuji…',
    busySettlingLabel: 'Vyrovnávám…',
    busyInstallingLabel: 'Instaluji…',
    navAllTrips: 'Výlety',
    navExpenses: 'Výdaje',
    navBalances: 'Vyrovnání',
    navStats: 'Statistiky',
    navGroup: 'Výlet',
    navAccount: GLOSSARY.cs.profileDestination,
    navAdd: '+ Výdaj',
    navAddLong: '+ Přidat výdaj',
    tripSectionsAriaLabel: 'Části výletu',
    statusOnline: 'Synchronizováno · poslední kontrola',
    statusOffline: 'Jste offline · poslední synchronizace',
    statusQueuedSuffix: 'Změny se uloží v zařízení a odešlou se automaticky po připojení.',
    formatQueuedCount: (count) =>
      count === 1
        ? '1 změna čeká na odeslání'
        : count >= 2 && count <= 4
          ? `${count} změny čekají na odeslání`
          : `${count} změn čeká na odeslání`,
    statusSyncNowBtn: 'Synchronizovat',
    statusSyncingLabel: 'Synchronizuji…',
    statusConflictPrefix: 'Výdaj byl upraven na více místech naráz',
    statusConflictAction: 'Vyřešit konflikt',
    syncAccountAction: 'Zálohovat a synchronizovat přes e-mail',
    homeActiveTrips: 'Aktivní skupiny a výlety',
    homePastTrips: 'Archivované výlety',
    homeNewTrip: '+ Nový výlet',
    homeEmptyActive:
      'Zatím nemáte žádný aktivní výlet. Vytvořte novou skupinu nebo otevřete pozvánku od přátel.',
    homeCreateTitle: 'Vytvořit novou skupinu / výlet',
    homeTripNameLabel: 'Název výletu nebo skupiny',
    homeTripNamePlaceholder: 'např. Skitrip Krkonoše 2027',
    homeCurrencyLabel: 'Hlavní měna vyrovnání',
    homeCreatorNameLabel: 'Vaše jméno ve skupině',
    homeCreatorNamePlaceholder: 'např. Jan',
    homeCreatorNameRequiredError: 'Zadejte své jméno ve skupině.',
    homeTripNameRequiredError: 'Zadejte název výletu nebo skupiny.',
    homeMembersLabel: 'Předvyplnit jména členů (oddělená čárkou)',
    homeMembersPlaceholder: 'např. Jméno 1, Jméno 2, Jméno 3',
    homeCreateSubmit: 'Vytvořit výlet',
    homeCancel: 'Zrušit',
    formatTripMembersCount: (count) =>
      count === 1
        ? '1 člen'
        : count >= 2 && count <= 4
          ? `${count} členové`
          : `${count} členů`,
    tripMyCost: 'Můj náklad',
    tripSettledBadge: 'Archivováno',
    inviteHeading: GLOSSARY.cs.tripInviteEyebrow,
    inviteSubheading: 'Vyberte své jméno ze seznamu nebo přidejte nové jméno do výletu.',
    inviteInvalidError: 'Pozvánka je neplatná nebo její platnost vypršela.',
    inviteBackHome: 'Zpět na výlety',
    inviteClaimPrefix: 'To jsem já:',
    inviteContinuePrefix: 'Pokračovat jako:',
    inviteClaimAnotherDevicePrefix: 'Připojit další zařízení:',
    inviteLockedSuffix: '(chráněno PIN kódem)',
    invitePinPromptLabel: 'Zadejte 4místný PIN pro tento profil',
    invitePinConfirmBtn: 'Potvrdit PIN a vstoupit',
    inviteNewMemberHeading: 'Nejste v seznamu?',
    inviteNewMemberLabel: 'Vaše jméno ve výletu',
    inviteNewMemberPlaceholder: 'např. Tomáš',
    inviteNewMemberSubmit: '+ Přidat nové jméno',
    inviteOpenSettingsBtn: 'Propojit existující účet',
    inviteClaimedUnlockedSuffix: '(obsazeno)',
    inviteMemberAlreadyClaimedError:
      'Tento profil je již přiřazen jinému zařízení. Pro připojení dalšího zařízení je nutný 4místný PIN nebo propojený účet.',
    inviteInvalidPinError: 'Nesprávný 4místný PIN kód.',
    invitePinLockedOutError: 'Příliš mnoho neúspěšných pokusů. Zkuste to znovu za 15 minut.',
    inviteMaxDevicesError: 'Tento profil dosáhl limitu maximálně 5 propojených zařízení.',
    settingsProfileNamePlaceholder: 'např. Jan',
    settingsProfileSaveBtn: 'Uložit jméno',
    settingsProfileSavedNotice: 'Jméno bylo uloženo.',
    settingsInviteUrlLabel: 'Odkaz na pozvánku na výlet',
    settingsCopyLinkBtn: 'Kopírovat odkaz',
    settingsCopiedNotice: 'Odkaz byl zkopírován do schránky.',
    settingsShowQrBtn: 'Zobrazit QR kód',
    settingsHideQrBtn: 'Skrýt QR kód',
    settingsQrAlt: 'QR kód pozvánky na výlet',
    settingsRotateLinkBtn: 'Vygenerovat nový odkaz',
    settingsMarkSettledBtn: 'Archivovat výlet',
    settingsReopenTripBtn: 'Obnovit mezi aktivní výlety',
    settingsSubgroupsHeading: 'Skupiny členů (podskupiny)',
    settingsSubgroupsDesc:
      'Uložte si opakované podskupiny (např. Auto 1, Auto 2) pro rychlý výběr při zadávání výdajů.',
    settingsSubgroupsEmpty: 'Zatím nejsou vytvořeny žádné podskupiny.',
    settingsSubgroupNameLabel: 'Název podskupiny',
    settingsSubgroupNamePlaceholder: 'např. Auto 2',
    settingsSubgroupMembersLabel: 'Zahrnutí členové podskupiny',
    settingsSubgroupSaveBtn: 'Uložit skupinu',
    settingsSubgroupEditBtn: 'Upravit',
    settingsSubgroupDeleteBtn: 'Odstranit',
    settingsSubgroupCancelEditBtn: 'Zrušit úpravu',
    settingsPinHeading: 'Zámek záznamů (4místný PIN)',
    settingsPinDesc:
      'Volitelný 4místný PIN chrání vaše výdaje před náhodnou úpravou jinými členy.',
    settingsPinStatusLocked: 'Stav: PIN zámek je zapnutý',
    settingsPinStatusUnlocked: 'Stav: PIN zámek je vypnutý',
    settingsPinInputLabel: '4místný číselný PIN',
    settingsPinCurrentInputLabel: 'Zadejte současný 4místný PIN pro vypnutí',
    settingsPinEnableBtn: 'Nastavit 4místný PIN',
    settingsPinDisableBtn: 'Vypnout PIN zámek',
    settingsPinSavedNotice: 'Nastavení PIN zámku bylo aktualizováno.',
    settingsPinErrorFallback: 'Operace s PIN kódem selhala.',
    settingsAdminMergeHeading: 'Sloučit duplicitní členy',
    settingsAdminMergeDesc:
      'Převede všechny výdaje a podíly ze zdrojového jména na cílové jméno a duplikát archivuje.',
    settingsAdminMergeSourceLabel: 'Duplicitní člen (bude archivován)',
    settingsAdminMergeTargetLabel: 'Cílový člen (zůstane aktivní)',
    settingsAdminMergeBtn: 'Sloučit vybrané členy',
    settingsAdminMergeSameError: 'Vyberte dva různé členy pro sloučení.',
    settingsAdminMergeDoneNotice: 'Členové byli úspěšně sloučeni.',
    settingsAdminResetPinHeading: 'Nouzové zrušení PIN zámku člena',
    settingsAdminResetPinDesc:
      'Odemkne profil člena při zapomenutém PIN kódu (u jmen bez účtu z bezpečnostních důvodů vymaže uložený IBAN; u jmen s účtem zůstane IBAN zachován).',
    settingsAdminResetPinBtn: 'Zrušit PIN kód',
    settingsAdminResetPinDoneNotice: 'PIN zámek člena byl zrušen.',
    settingsAdminActionErrorFallback: 'Správcovská operace selhala.',
    settingsAccountLocalDesc:
      'Aplikace běží pouze lokálně v tomto prohlížeči (bez cloudové synchronizace).',
    settingsAccountCloudAnonDesc:
      'Výlety jsou zatím uloženy pouze v tomto prohlížeči. Zálohujte a synchronizujte účet přes e-mail pro přístup z dalších zařízení.',
    settingsAccountCloudLinkedDesc: 'Účet je propojen a synchronizován mezi zařízeními.',
    settingsEmailLinkToggleBtn: 'Propojit pomocí e-mailu a hesla',
    settingsEmailInputLabel: 'E-mailová adresa',
    settingsEmailPlaceholder: 'jmeno@example.com',
    settingsPasswordInputLabel: 'Heslo (min. 14 znaků)',
    settingsPasswordTooShortError: 'Heslo musí mít alespoň 14 znaků.',
    settingsEmailLinkSubmitBtn: 'Propojit e-mailový účet',
    settingsResetPasswordBtn: 'Zapomenuté heslo?',
    settingsResetPasswordEmailRequired: 'Zadejte e-mailovou adresu pro obnovu hesla.',
    settingsResetPasswordSentNotice: 'Odkaz pro obnovu hesla byl odeslán na zadaný e-mail.',
    settingsGoogleLinkBtn: 'Propojit přes Google',
    settingsAccountLinkErrorFallback: 'Propojení účtu selhalo.',
    settingsGoogleLinkErrorFallback: 'Propojení přes Google selhalo.',
    settingsWipeHeading: 'Sdílený počítač a soukromí',
    settingsWipeDesc:
      'Odstraní uložené výlety, přihlášení a neodeslané změny z tohoto prohlížeče. Výlety v cloudu zůstanou zachovány.',
    settingsWipeBtn: 'Odhlásit se a vyčistit tento prohlížeč',
    settingsWipeDoneNotice: 'Data z tohoto prohlížeče byla vymazána.',
    settingsWipePartialWarning:
      'Část lokálních dat v prohlížeči se nepodařilo úplně vymazat. Zavřete ostatní karty nebo okna s touto aplikací a zkuste to znovu.',
    settingsLanguageLabel: 'Jazyk rozhraní',
    settingsThemeLabel: 'Barevný režim',
    themeLight: 'Světlý',
    themeDark: 'Tmavý',
    themeSystem: 'Podle systému',
    aboutHeading: 'O aplikaci a poděkování',
    aboutV2CreditPrefix: 'Navazuje na RozdelMúdro v1 a v2 od Michala Krajčoviče:',
    aboutV2LinkLabel: 'RozdelMúdro v2 (GitHub)',
    aboutV3SourceLabel: 'Zdrojový kód RozdelMúdro v3 (GitHub)',
    aboutRecaptchaPrefix: 'Tato stránka je chráněna službou Google reCAPTCHA:',
    aboutRecaptchaPrivacyLabel: 'Zásady ochrany soukromí',
    aboutRecaptchaTermsLabel: 'Smluvní podmínky',
    conflictModalTitle: 'Kterou verzi výdaje ponechat?',
    conflictModalDesc:
      'Tento výdaj byl mezitím upraven jiným členem skupiny. Porovnejte obě verze a vyberte výsledek.',
    conflictMineHeading: 'Moje offline úprava',
    conflictServerHeading: 'Verze od jiného člena',
    conflictFieldDescription: 'Popis',
    conflictFieldAmount: 'Částka',
    conflictFieldDate: 'Datum',
    conflictFieldPayer: 'Platil',
    conflictFieldStatus: 'Stav',
    conflictStatusActive: 'Aktivní záznam',
    conflictStatusDeleted: 'Smazaný záznam',
    conflictKeepMineBtn: 'Ponechat moji verzi',
    conflictKeepServerBtn: 'Ponechat aktuální verzi',
    conflictMergeBtn: 'Upravit a sloučit',
    conflictMergeSubmitBtn: 'Uložit sloučenou verzi',
    conflictCloseBtn: 'Zavřít',
    conflictErrorResolveFailed: 'Vyřešení konfliktu selhalo.',
    conflictErrorDescriptionRequired: 'Zadejte popis výdaje.',
    conflictErrorInvalidAmount: 'Zadejte platnou kladnou částku.',
    conflictErrorMergeFailed: 'Uložení sloučené verze selhalo.',
    focusedExpenseBannerPrefix: 'Otevřen přímý odkaz na výdaj:',
    focusedExpenseDismissBtn: 'Zavřít',
    expensesHeading: 'Výdaje',
    expensesEmptyState:
      'Zatím zde nejsou žádné výdaje. Přidejte první tlačítkem + Přidat výdaj.',
    expensesNoFilterMatches: 'Žádné výdaje neodpovídají zvolenému filtru.',
    expensesSearchLabel: 'Hledat výdaj',
    expensesSearchPlaceholder: 'např. Skipas, Koliba…',
    expensesMemberFilterLabel: 'Filtrovat podle člena',
    expensesMemberFilterAll: 'Všichni členové',
    expensesSortLabel: 'Seřadit podle',
    expensesSortDate: 'Datum (nejnovější)',
    expensesSortDateOldest: 'Datum (nejstarší)',
    expensesSortAmount: 'Částka (nejvyšší)',
    expensesSortDescription: 'Účel (A–Z)',
    expensesPaidByPrefix: 'Platil',
    expensesIncludedPrefix: 'Zahrnuti',
    expensesIncludedEveryone: 'Všichni',
    expensesSoloLabel: 'Jen já',
    expensesSettlementPrefix: 'Vyrovnání',
    expensesOfflineCompactBadge: 'Offline',
    expensesConflictCompactBadge: 'Konflikt',
    expensesOfflineSavedBadge: 'Uloženo v zařízení — odešle se po připojení',
    expensesEditBtn: 'Upravit',
    expensesShareLinkBtn: 'Sdílet odkaz',
    expensesDeleteBtn: 'Smazat',
    expensesLockedHint: 'Chráněno PIN kódem autora',
    expensesLinkCopiedNotice: 'Přímý odkaz na výdaj byl zkopírován do schránky.',
    expensesDeletedNotice: 'Výdaj byl smazán.',
    expensesRestoredNotice: 'Výdaj byl obnoven.',
    expensesDeletedBannerTitle: 'Tento výdaj byl smazán',
    expensesRestoreBtn: 'Obnovit výdaj',
    expensesExportCsvBtn: 'Stáhnout CSV',
    expensesExportTsvBtn: 'Kopírovat pro Google Sheets (TSV)',
    expensesExportCsvDoneNotice: 'CSV soubor byl připraven ke stažení.',
    expensesExportTsvDoneNotice:
      'Zkopírováno pro Google Sheets (TSV) — vložte do tabulky přes Ctrl+V.',
    expensesToggleActivityShow: 'Historie změn',
    expensesToggleActivityHide: 'Skrýt historii změn',
    expensesErrorFallback: 'Operace s výdajem selhala.',
    activityHeading: 'Historie změn',
    activityDesc: 'Přehled všech úprav ve výletu s možností vrátit změny zpět.',
    activityEmpty: 'Zatím nebyly zaznamenány žádné změny.',
    activityActionCreated: 'Přidaný výdaj',
    activityActionUpdated: 'Upravený výdaj',
    activityActionDeleted: 'Smazaný výdaj',
    activityActionRestored: 'Obnovený výdaj',
    activityActionSettlement: 'Zaznamenáno vyrovnání',
    activityActionMemberRenamed: 'Přejmenování / sloučení člena',
    activityActionSubgroupSaved: 'Uložena podskupina',
    activityUndoBtn: 'Vrátit zpět',
    activityUndoDoneNotice: 'Změna byla vrácena zpět.',
    activityUndoNewerWarningPrefix: 'Od této změny přibyly novější úpravy',
    activityUndoNewerWarningQuestion: 'Opravdu vrátit zpět?',
    activityUndoConfirmBtn: 'Potvrdit vrácení',
    activityUndoCancelBtn: 'Zrušit',
    balancesHeading: 'Přehled bilancí a vyrovnání',
    balancesFilterLabel: 'Zobrazit přehled pro',
    balancesFilterAll: 'Všichni členové',
    balancesMeSuffix: 'já',
    balancesKpiMyBalance: 'Moje bilance',
    balancesKpiBalanceOwedToMe: 'Skupina vám má vrátit',
    balancesKpiBalanceIOwe: 'Máte doplatit skupině',
    balancesKpiBalanceOwedToMember: 'Skupina má vrátit členovi',
    balancesKpiBalanceMemberOwes: 'Člen má doplatit skupině',
    balancesKpiBalanceSettled: 'Vyrovnáno',
    balancesKpiMySpent: 'Můj celkový náklad',
    balancesKpiSpentBreakdownPrefix: 'Společné',
    balancesKpiMyPaid: 'Zaplaceno ze svého',
    balancesKpiPaidSubtitle: 'Bez započtení vyrovnání',
    balancesMembersHeading: 'Bilance členů skupiny',
    balancesColBalance: 'Bilance',
    balancesColSpent: 'Osobní náklad',
    balancesColPaid: 'Zaplaceno',
    balancesSettlementsHeading: 'Vyrovnání po výletu',
    balancesSettlementsDesc: 'Minimální počet převodů pro úplné vyrovnání skupiny.',
    balancesAllSettledMsg: 'Všechny bilance skupiny jsou vyrovnané',
    balancesMemberSettledMsg: 'Tento člen nemá žádné otevřené převody k vyrovnání',
    balancesPayBtn: 'Zaplatit',
    balancesSettleUpBtn: 'Označit uhrazené',
    balancesSettlementRecordedNotice: 'Vyrovnání bylo zaznamenáno.',
  },
  en: {
    appName: 'RozdelMúdro',
    loadingLabel: 'Loading…',
    busyWorkingLabel: 'Working…',
    busySavingLabel: 'Saving…',
    busyDeletingLabel: 'Deleting…',
    busyRestoringLabel: 'Restoring…',
    busyUndoingLabel: 'Undoing…',
    busyApprovingLabel: 'Approving…',
    busyRejectingLabel: 'Rejecting…',
    busyRefreshingLabel: 'Refreshing…',
    busyCheckingLabel: 'Checking…',
    busySendingLabel: 'Sending…',
    busyMergingLabel: 'Merging…',
    busyDiscardingLabel: 'Discarding…',
    busySettlingLabel: 'Recording…',
    busyInstallingLabel: 'Installing…',
    navAllTrips: 'Trips',
    navExpenses: 'Expenses',
    navBalances: 'Balances',
    navStats: 'Stats',
    navGroup: 'Trip',
    navAccount: GLOSSARY.en.profileDestination,
    navAdd: '+ Expense',
    navAddLong: '+ Add expense',
    tripSectionsAriaLabel: 'Trip sections',
    statusOnline: 'Synced · last checked',
    statusOffline: 'Offline · last synced',
    statusQueuedSuffix:
      'Changes save on this device and will sync automatically once back online.',
    formatQueuedCount: (count) =>
      count === 1 ? '1 change waiting to sync' : `${count} changes waiting to sync`,
    statusSyncNowBtn: 'Sync now',
    statusSyncingLabel: 'Syncing…',
    statusConflictPrefix: 'Expense edited in two places at once',
    statusConflictAction: 'Review Conflict',
    syncAccountAction: 'Back up & sync with email',
    homeActiveTrips: 'Active Groups & Trips',
    homePastTrips: 'Archived Trips',
    homeNewTrip: '+ New Trip',
    homeEmptyActive:
      'No active trips yet. Create a new group or open an invite link from friends.',
    homeCreateTitle: 'Create New Group / Trip',
    homeTripNameLabel: 'Trip or group name',
    homeTripNamePlaceholder: 'e.g. Skitrip Alps 2027',
    homeCurrencyLabel: 'Base settlement currency',
    homeCreatorNameLabel: 'Your name in the group',
    homeCreatorNamePlaceholder: 'e.g. Alex',
    homeCreatorNameRequiredError: 'Please enter your name in the group.',
    homeTripNameRequiredError: 'Please enter a trip or group name.',
    homeMembersLabel: 'Pre-fill member names (comma-separated)',
    homeMembersPlaceholder: 'e.g. Member 1, Member 2, Member 3',
    homeCreateSubmit: 'Create Trip',
    homeCancel: 'Cancel',
    formatTripMembersCount: (count) =>
      count === 1 ? '1 member' : `${count} members`,
    tripMyCost: 'My cost',
    tripSettledBadge: 'Archived',
    inviteHeading: GLOSSARY.en.tripInviteEyebrow,
    inviteSubheading: 'Select your name below or add a new name to join the trip.',
    inviteInvalidError: 'This invite link is invalid or has expired.',
    inviteBackHome: 'Back to Trips',
    inviteClaimPrefix: 'I am:',
    inviteContinuePrefix: 'Continue as:',
    inviteClaimAnotherDevicePrefix: 'Link another device:',
    inviteLockedSuffix: '(PIN protected)',
    invitePinPromptLabel: 'Enter 4-digit PIN for this profile',
    invitePinConfirmBtn: 'Verify PIN & Join',
    inviteNewMemberHeading: 'Not on the list?',
    inviteNewMemberLabel: 'Your name in trip',
    inviteNewMemberPlaceholder: 'e.g. Sam',
    inviteNewMemberSubmit: '+ Add New Name',
    inviteOpenSettingsBtn: `${GLOSSARY.en.logIn} to existing account`,
    inviteClaimedUnlockedSuffix: '(already claimed)',
    inviteMemberAlreadyClaimedError:
      'This profile is already claimed on another device. Enable a 4-digit PIN lock or link an account to connect another device.',
    inviteInvalidPinError: 'Incorrect 4-digit PIN.',
    invitePinLockedOutError: 'Too many failed PIN attempts. Please try again in 15 minutes.',
    inviteMaxDevicesError: 'This profile has reached the maximum of 5 linked devices.',
    settingsProfileNamePlaceholder: 'e.g. Alex',
    settingsProfileSaveBtn: 'Save Name',
    settingsProfileSavedNotice: 'Display name saved.',
    settingsInviteUrlLabel: 'Shareable trip invite link',
    settingsCopyLinkBtn: 'Copy Invite Link',
    settingsCopiedNotice: 'Invite link copied to clipboard.',
    settingsShowQrBtn: 'Show QR Code',
    settingsHideQrBtn: 'Hide QR Code',
    settingsQrAlt: 'Trip invite QR code',
    settingsRotateLinkBtn: 'Reset Invite Link',
    settingsMarkSettledBtn: 'Archive Trip',
    settingsReopenTripBtn: 'Restore to Active Trips',
    settingsSubgroupsHeading: 'Member Sub-groups',
    settingsSubgroupsDesc:
      'Save reusable sub-groups (e.g. Car 1, Car 2) for one-tap participant selection.',
    settingsSubgroupsEmpty: 'No sub-groups saved yet.',
    settingsSubgroupNameLabel: 'Sub-group name',
    settingsSubgroupNamePlaceholder: 'e.g. Car 2',
    settingsSubgroupMembersLabel: 'Included members',
    settingsSubgroupSaveBtn: 'Save Sub-group',
    settingsSubgroupEditBtn: 'Edit',
    settingsSubgroupDeleteBtn: 'Delete',
    settingsSubgroupCancelEditBtn: 'Cancel Edit',
    settingsPinHeading: 'Entry PIN Lock (4-digit PIN)',
    settingsPinDesc:
      'Optional 4-digit PIN prevents other members from editing or deleting expenses you created.',
    settingsPinStatusLocked: 'Status: Entry PIN Lock is enabled',
    settingsPinStatusUnlocked: 'Status: Entry PIN Lock is disabled',
    settingsPinInputLabel: '4-digit numeric PIN',
    settingsPinCurrentInputLabel: 'Enter current 4-digit PIN to disable',
    settingsPinEnableBtn: 'Enable 4-Digit PIN',
    settingsPinDisableBtn: 'Disable PIN Lock',
    settingsPinSavedNotice: 'Entry PIN Lock updated.',
    settingsPinErrorFallback: 'PIN operation failed.',
    settingsAdminMergeHeading: 'Merge Duplicate Members',
    settingsAdminMergeDesc:
      'Transfers all expenses and shares from the duplicate member into the target member and archives the duplicate.',
    settingsAdminMergeSourceLabel: 'Duplicate member (source to archive)',
    settingsAdminMergeTargetLabel: 'Target member (kept active)',
    settingsAdminMergeBtn: 'Merge Members',
    settingsAdminMergeSameError: 'Select two distinct members to merge.',
    settingsAdminMergeDoneNotice: 'Members merged successfully.',
    settingsAdminResetPinHeading: 'Emergency Member PIN Reset',
    settingsAdminResetPinDesc:
      'Unlocks a member profile when PIN is forgotten (clears the trip IBAN only for names without a linked account; account owners keep their IBAN).',
    settingsAdminResetPinBtn: 'Reset PIN',
    settingsAdminResetPinDoneNotice: 'Member PIN lock has been reset.',
    settingsAdminActionErrorFallback: 'Admin operation failed.',
    settingsAccountLocalDesc:
      'Running locally in this browser only (cloud sync is not enabled).',
    settingsAccountCloudAnonDesc:
      'Trips are currently saved only in this browser. Back up & sync with email to keep access across devices.',
    settingsAccountCloudLinkedDesc: 'Account linked and synced across devices.',
    settingsEmailLinkToggleBtn: 'Link with Email & Password',
    settingsEmailInputLabel: 'Email address',
    settingsEmailPlaceholder: 'name@example.com',
    settingsPasswordInputLabel: 'Password (min. 14 characters)',
    settingsPasswordTooShortError: 'Password must be at least 14 characters.',
    settingsEmailLinkSubmitBtn: 'Link Email Account',
    settingsResetPasswordBtn: 'Forgot password?',
    settingsResetPasswordEmailRequired: 'Enter your email address to reset password.',
    settingsResetPasswordSentNotice: 'Password reset link sent to your email.',
    settingsGoogleLinkBtn: 'Link with Google',
    settingsAccountLinkErrorFallback: 'Account link failed.',
    settingsGoogleLinkErrorFallback: 'Google account link failed.',
    settingsWipeHeading: 'Shared Computer & Privacy',
    settingsWipeDesc:
      'Removes saved trips, login session, and unsent edits from this browser. Synced cloud trips stay safe.',
    settingsWipeBtn: `${GLOSSARY.en.logOut} & clear this browser`,
    settingsWipeDoneNotice: 'Browser data cleared.',
    settingsWipePartialWarning:
      'Some local browser data could not be fully cleared. Close any other tabs or windows running this app and try again.',
    settingsLanguageLabel: 'Interface language',
    settingsThemeLabel: 'Color theme',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSystem: 'System',
    aboutHeading: 'About & Credits',
    aboutV2CreditPrefix: 'Builds upon RozdelMúdro v1 & v2 by Michal Krajčovič:',
    aboutV2LinkLabel: 'RozdelMúdro v2 (GitHub)',
    aboutV3SourceLabel: 'RozdelMúdro v3 Source Code (GitHub)',
    aboutRecaptchaPrefix: 'This site is protected by Google reCAPTCHA:',
    aboutRecaptchaPrivacyLabel: 'Privacy Policy',
    aboutRecaptchaTermsLabel: 'Terms of Service',
    conflictModalTitle: 'Which version should we keep?',
    conflictModalDesc:
      'Another group member updated this expense while you were editing offline. Compare both versions below.',
    conflictMineHeading: 'My Offline Edit',
    conflictServerHeading: 'Current Saved Version',
    conflictFieldDescription: 'Description',
    conflictFieldAmount: 'Amount',
    conflictFieldDate: 'Date',
    conflictFieldPayer: 'Paid by',
    conflictFieldStatus: 'Status',
    conflictStatusActive: 'Active entry',
    conflictStatusDeleted: 'Deleted entry',
    conflictKeepMineBtn: 'Keep My Version',
    conflictKeepServerBtn: 'Keep Current Version',
    conflictMergeBtn: 'Edit & Merge',
    conflictMergeSubmitBtn: 'Save Merged Version',
    conflictCloseBtn: 'Close',
    conflictErrorResolveFailed: 'Conflict resolution failed.',
    conflictErrorDescriptionRequired: 'Description is required.',
    conflictErrorInvalidAmount: 'Enter a valid positive amount.',
    conflictErrorMergeFailed: 'Failed to save merged version.',
    focusedExpenseBannerPrefix: 'Opened direct expense link:',
    focusedExpenseDismissBtn: 'Dismiss',
    expensesHeading: 'Expenses',
    expensesEmptyState: 'No expenses yet. Tap + Add expense to add the first one.',
    expensesNoFilterMatches: 'No expenses match your current filter.',
    expensesSearchLabel: 'Search expenses',
    expensesSearchPlaceholder: 'e.g. Skipass, Dinner…',
    expensesMemberFilterLabel: 'Filter by member',
    expensesMemberFilterAll: 'All members',
    expensesSortLabel: 'Sort by',
    expensesSortDate: 'Date (newest)',
    expensesSortDateOldest: 'Date (oldest)',
    expensesSortAmount: 'Amount (highest)',
    expensesSortDescription: 'Purpose (A–Z)',
    expensesPaidByPrefix: 'Paid by',
    expensesIncludedPrefix: 'Included',
    expensesIncludedEveryone: 'Everyone',
    expensesSoloLabel: 'Just me',
    expensesSettlementPrefix: 'Settlement',
    expensesOfflineCompactBadge: 'Offline',
    expensesConflictCompactBadge: 'Conflict',
    expensesOfflineSavedBadge: 'Saved on device — syncs when online',
    expensesEditBtn: 'Edit',
    expensesShareLinkBtn: 'Share Link',
    expensesDeleteBtn: 'Delete',
    expensesLockedHint: 'Protected by creator PIN lock',
    expensesLinkCopiedNotice: 'Direct expense link copied to clipboard.',
    expensesDeletedNotice: 'Expense moved to deleted.',
    expensesRestoredNotice: 'Expense restored.',
    expensesDeletedBannerTitle: 'This expense was deleted',
    expensesRestoreBtn: 'Restore Expense',
    expensesExportCsvBtn: 'Download CSV',
    expensesExportTsvBtn: 'Copy for Google Sheets (TSV)',
    expensesExportCsvDoneNotice: 'CSV file downloaded.',
    expensesExportTsvDoneNotice: 'Copied for Google Sheets (TSV) — paste into your sheet.',
    expensesToggleActivityShow: 'Activity History',
    expensesToggleActivityHide: 'Hide Activity History',
    expensesErrorFallback: 'Expense operation failed.',
    activityHeading: 'Activity History',
    activityDesc: 'Complete history of trip edits — you can undo any change.',
    activityEmpty: 'No activity recorded yet.',
    activityActionCreated: 'Added expense',
    activityActionUpdated: 'Updated expense',
    activityActionDeleted: 'Deleted expense',
    activityActionRestored: 'Restored expense',
    activityActionSettlement: 'Recorded settlement',
    activityActionMemberRenamed: 'Renamed / merged member',
    activityActionSubgroupSaved: 'Saved sub-group',
    activityUndoBtn: 'Undo',
    activityUndoDoneNotice: 'Change undone.',
    activityUndoNewerWarningPrefix: 'Newer edits were saved since this change',
    activityUndoNewerWarningQuestion: 'Revert to this state anyway?',
    activityUndoConfirmBtn: 'Confirm Revert',
    activityUndoCancelBtn: 'Cancel',
    balancesHeading: 'Balances & Settlements',
    balancesFilterLabel: 'Show balances for',
    balancesFilterAll: 'All members',
    balancesMeSuffix: 'me',
    balancesKpiMyBalance: 'My Net Balance',
    balancesKpiBalanceOwedToMe: 'Group owes you',
    balancesKpiBalanceIOwe: 'You owe the group',
    balancesKpiBalanceOwedToMember: 'Group owes this member',
    balancesKpiBalanceMemberOwes: 'Member owes the group',
    balancesKpiBalanceSettled: 'All settled',
    balancesKpiMySpent: 'My Total Trip Cost',
    balancesKpiSpentBreakdownPrefix: 'Shared',
    balancesKpiMyPaid: 'Paid Out-of-Pocket',
    balancesKpiPaidSubtitle: 'Excludes settlements',
    balancesMembersHeading: 'Member Summary',
    balancesColBalance: 'Net Balance',
    balancesColSpent: 'Personal Cost',
    balancesColPaid: 'Paid',
    balancesSettlementsHeading: 'Post-Trip Settlements',
    balancesSettlementsDesc: 'Minimum transfers needed to settle all group balances.',
    balancesAllSettledMsg: 'All group balances are settled',
    balancesMemberSettledMsg: 'No open settlement transfers for this member',
    balancesPayBtn: 'Pay',
    balancesSettleUpBtn: 'Mark as paid',
    balancesSettlementRecordedNotice: 'Settlement transfer recorded.',
  },
};
