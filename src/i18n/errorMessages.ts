/**
 * src/i18n/errorMessages.ts
 *
 * Maps SyncEngineError codes, payment/PIN validator error messages, and Firebase Auth
 * error codes to plain-language Slovak (`sk`), Czech (`cs`), and English (`en`) strings
 * so raw developer/regex messages never leak to end users.
 */
import type { Locale } from '../domain/types';
import { SyncEngineError } from '../sync/types';

interface ErrorCopy {
  invalidIban: string;
  unsupportedIbanCountry: string;
  invalidBic: string;
  invalidRevtag: string;
  invalidTwint: string;
  pinMustBe4Digits: string;
  weakPin: string;
  invalidPin: string;
  pinLockedOut: string;
  pinHardLocked: string;
  inviteInvalid: string;
  memberAlreadyClaimed: string;
  maxDevicesReached: string;
  maxTripMembersReached: string;
  emailLinkRequired: string;
  emailNotVerified: string;
  inviteMembershipRequired: string;
  tooManyPendingRequests: string;
  tripRequestRateLimit: string;
  permissionDenied: string;
  notFound: string;
  emailRequired: string;
  emailInvalid: string;
  emailAlreadyInUse: string;
  invalidCredentials: string;
  authRateLimited: string;
  accountDisabled: string;
  sessionRevoked: string;
  passwordTooShort: string;
  networkError: string;
  nicknameLength: string;
  tripNameLength: string;
  ledgerLimitExceeded: string;
  transferTokenExpired: string;
  transferConsentRequired: string;
  guestTripsUnverified: string;
  guestTransferTokenUnavailable: string;
  outboxSyncing: string;
  flagsRevisionConflict: string;
  serverUpdatePending: string;
  accountLocked: string;
  openSlotConfirmTakeoverRequired: string;
  openSlotConfirmEvictRequired: string;
  accountRequiredForAdmin: string;
  pinRequired: string;
}

const ERROR_COPY: Record<Locale, ErrorCopy> = {
  sk: {
    invalidIban:
      'Zadaný IBAN nie je platný. Skontrolujte predvoľbu krajiny a číslice účtu.',
    unsupportedIbanCountry:
      'Táto krajina IBAN účtu nie je podporovaná. Skontrolujte prvé dve písmená IBAN-u.',
    invalidBic:
      'Kód BIC / SWIFT musí mať 8 alebo 11 znakov (písmená a číslice).',
    invalidRevtag:
      'Revolut používateľské meno môže obsahovať iba písmená, čísla, bodku, podčiarkovník alebo pomlčku (1–32 znakov).',
    invalidTwint:
      'Telefónne číslo pre švajčiarsky TWINT zadajte vo formáte +41XXXXXXXXX.',
    pinMustBe4Digits: 'Zadajte presne 4 číslice PIN kódu (0000–9999).',
    weakPin: 'Zvoľte menej predvídateľný 4-miestny PIN (vyhnite sa napr. 0000, 1111, 1234 či rokom).',
    invalidPin: 'Nesprávny 4-miestny PIN kód.',
    pinLockedOut: 'Príliš veľa neúspešných pokusov o PIN. Skúste to znova o 15 minút.',
    pinHardLocked:
      'Overenie PIN pre nové zariadenia je zablokované po príliš veľa neúspešných pokusoch. Požiadajte vlastníka profilu alebo správcu výletu o reset.',
    inviteInvalid: 'Pozvánka je neplatná alebo jej platnosť vypršala.',
    memberAlreadyClaimed:
      'Toto meno je už priradené inému zariadeniu. Pre pripojenie ďalšieho zariadenia použite 4-miestny PIN alebo prepojený účet.',
    maxDevicesReached: 'Tento profil dosiahol limit maximálne 5 prepojených zariadení.',
    maxTripMembersReached: 'Výlet dosiahol maximálny povolený počet členov.',
    emailLinkRequired:
      'Pre túto akciu si najprv vytvorte alebo prihláste používateľský účet s e-mailom a heslom v Profile.',
    emailNotVerified:
      'Najprv potvrďte svoju e-mailovú adresu kliknutím na overovací odkaz v doručenej pošte.',
    inviteMembershipRequired:
      'Aplikácia funguje na pozvánky — požiadať o nový výlet môžu členovia existujúceho výletu.',
    tooManyPendingRequests:
      'Môžete mať najviac 2 otvorené žiadosti o vytvorenie výletu naraz.',
    tripRequestRateLimit:
      'Dosiahli ste denný limit žiadostí o nový výlet (max. 3 za 24 hodín). Skúste to neskôr.',
    permissionDenied: 'Na túto akciu nemáte oprávnenie.',
    notFound: 'Požadovaný výlet alebo záznam sa nenašiel.',
    emailRequired: 'Zadajte e-mailovú adresu.',
    emailInvalid: 'Zadajte platnú e-mailovú adresu.',
    emailAlreadyInUse: 'Tento e-mail sa už používa pri inom účte.',
    invalidCredentials: 'Nesprávny e-mail alebo heslo.',
    authRateLimited: 'Príliš veľa pokusov za krátky čas. Počkajte chvíľu a skúste to znova.',
    accountDisabled: 'Tento účet je zablokovaný. Kontaktujte správcu aplikácie.',
    sessionRevoked: 'Vaša predchádzajúca relácia vypršala alebo bola zrušená. Prihláste sa prosím znova.',
    passwordTooShort: 'Heslo musí mať aspoň 14 znakov.',
    networkError: 'Nepodarilo sa spojiť so serverom. Skontrolujte internetové pripojenie.',
    nicknameLength: 'Meno musí mať 1 až 40 znakov.',
    tripNameLength: 'Názov výletu musí mať 1 až 80 znakov.',
    ledgerLimitExceeded:
      'Tento výlet prekročil maximálny podporovaný počet 2 000 výdavkov. Zostatky nie je možné bezpečne spočítať — založte nový výlet.',
    transferTokenExpired:
      '15-minútový bezpečnostný limit na pripojenie výletov z režimu hosťa vypršal. Otvorte pozývací odkaz výletu ako prihlásený používateľ, alebo nižšie zahoďte lokálne dáta z režimu hosťa.',
    transferConsentRequired:
      'Najprv rozhodnite, či chcete preniesť alebo zahodiť rozpracované výlety z režimu hosťa, a potom dokončite pripojenie do výletu.',
    guestTripsUnverified:
      'Nepodarilo sa overiť vaše lokálne výlety z režimu hosťa na serveri. Skontrolujte pripojenie a skúste prihlásenie znova, aby sa nestratil prístup k výletom.',
    guestTransferTokenUnavailable:
      'Nepodarilo sa pripraviť bezpečný prenos vašich výletov z režimu hosťa. Skúste prihlásenie znova alebo si výlety najprv otvorte online.',
    outboxSyncing: 'Tento výdavok sa práve synchronizuje. Skúste to znova o chvíľu.',
    flagsRevisionConflict:
      'Nastavenia funkcií boli medzitým uložené v inom okne alebo iným správcom. Načítajte najnovšiu verziu a zmenu zopakujte.',
    serverUpdatePending:
      'Služba sa práve aktualizuje. Skúste to znova o chvíľu alebo obnovte aplikáciu.',
    accountLocked:
      'Toto meno je zamknuté na iný účet. Otvoriť ho môže iba vlastník tohto účtu po prihlásení.',
    openSlotConfirmTakeoverRequired:
      'Toto meno už niekto používa bez účtu. Potvrďte odpojenie ostatných zariadení, aby ste ho zamkli na svoj účet.',
    openSlotConfirmEvictRequired:
      'Toto meno používa viacero zariadení bez účtu. Zaškrtnite potvrdenie o ich odpojení a skúste nastaviť PIN znova.',
    accountRequiredForAdmin:
      'Správcom výletu sa môže stať iba člen prihlásený cez účet s e-mailom a heslom.',
    pinRequired: 'Toto meno je chránené 4-miestnym PIN kódom. Zadajte PIN kód a pokračujte.',
  },
  cs: {
    invalidIban:
      'Zadaný IBAN není platný. Zkontrolujte předvolbu země a číslice účtu.',
    unsupportedIbanCountry:
      'Tato země IBAN účtu není podporována. Zkontrolujte první dvě písmena IBANu.',
    invalidBic:
      'Kód BIC / SWIFT musí mít 8 nebo 11 znaků (písmena a číslice).',
    invalidRevtag:
      'Uživatelské jméno Revolut může obsahovat pouze písmena, čísla, tečku, podtržítko nebo pomlčku (1–32 znaků).',
    invalidTwint:
      'Telefonní číslo pro švýcarský TWINT zadejte ve formátu +41XXXXXXXXX.',
    pinMustBe4Digits: 'Zadejte přesně 4 číslice PIN kódu (0000–9999).',
    weakPin: 'Zvolte méně předvídatelný 4místný PIN (vyhněte se např. 0000, 1111, 1234 či rokům).',
    invalidPin: 'Nesprávný 4místný PIN kód.',
    pinLockedOut: 'Příliš mnoho neúspěšných pokusů o PIN. Zkuste to znovu za 15 minut.',
    pinHardLocked:
      'Ověření PIN pro nová zařízení je zablokováno po příliš mnoha neúspěšných pokusech. Požádejte vlastníka profilu nebo správce výletu o reset.',
    inviteInvalid: 'Pozvánka je neplatná nebo její platnost vypršela.',
    memberAlreadyClaimed:
      'Toto jméno je již přiřazeno jinému zařízení. Pro připojení dalšího zařízení použijte 4místný PIN nebo propojený účet.',
    maxDevicesReached: 'Tento profil dosáhl limitu maximálně 5 propojených zařízení.',
    maxTripMembersReached: 'Výlet dosáhl maximálního povoleného počtu členů.',
    emailLinkRequired:
      'Pro tuto akci si nejprve vytvořte nebo přihlaste uživatelský účet s e-mailem a heslem v Profilu.',
    emailNotVerified:
      'Nejprve potvrďte svou e-mailovou adresu kliknutím na ověřovací odkaz v doručené poště.',
    inviteMembershipRequired:
      'Aplikace funguje na pozvánky — požádat o nový výlet mohou členové existujícího výletu.',
    tooManyPendingRequests:
      'Můžete mít nejvýše 2 otevřené žádosti o vytvoření výletu najednou.',
    tripRequestRateLimit:
      'Dosáhli jste denního limitu žádostí o nový výlet (max. 3 za 24 hodin). Zkuste to později.',
    permissionDenied: 'K této akci nemáte oprávnění.',
    notFound: 'Požadovaný výlet nebo záznam nebyl nalezen.',
    emailRequired: 'Zadejte e-mailovou adresu.',
    emailInvalid: 'Zadejte platnou e-mailovou adresu.',
    emailAlreadyInUse: 'Tento e-mail je již používán u jiného účtu.',
    invalidCredentials: 'Nesprávný e-mail nebo heslo.',
    authRateLimited: 'Příliš mnoho pokusů během krátké doby. Chvíli počkejte a zkuste to znovu.',
    accountDisabled: 'Tento účet je zablokován. Kontaktujte správce aplikace.',
    sessionRevoked: 'Vaše předchozí relace vypršela nebo byla ukončena. Přihlaste se prosím znovu.',
    passwordTooShort: 'Heslo musí mít alespoň 14 znaků.',
    networkError: 'Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu.',
    nicknameLength: 'Jméno musí mít 1 až 40 znaků.',
    tripNameLength: 'Název výletu musí mít 1 až 80 znaků.',
    ledgerLimitExceeded:
      'Tento výlet překročil maximální podporovaný počet 2 000 výdajů. Zůstatky nelze bezpečně spočítat — založte nový výlet.',
    transferTokenExpired:
      '15minutový bezpečnostní limit pro připojení výletů z režimu hosta vypršel. Otevřete zvací odkaz výletu jako přihlášený uživatel, nebo níže zahoďte lokální data režimu hosta.',
    transferConsentRequired:
      'Nejprve rozhodněte, zda chcete převést nebo zahodit výlety z režimu hosta, a poté dokončete připojení do výletu.',
    guestTripsUnverified:
      'Nepodařilo se ověřit vaše lokální výlety z režimu hosta na serveru. Zkontrolujte připojení a zkuste přihlášení znovu, aby nedošlo ke ztrátě přístupu.',
    guestTransferTokenUnavailable:
      'Nepodařilo se připravit bezpečný přenos vašich výletů z režimu hosta. Zkuste přihlášení znovu nebo se připojte online.',
    outboxSyncing: 'Tento výdaj se právě synchronizuje. Zkuste to znovu za chvíli.',
    flagsRevisionConflict:
      'Nastavení funkcí bylo mezitím uloženo v jiném okně nebo jiným správcem. Načtěte nejnovější verzi a změnu zopakujte.',
    serverUpdatePending:
      'Služba se právě aktualizuje. Zkuste to znovu za chvíli nebo obnovte aplikaci.',
    accountLocked:
      'Toto jméno je zamknuté na jiný účet. Otevřít jej může pouze vlastník tohoto účtu po přihlášení.',
    openSlotConfirmTakeoverRequired:
      'Toto jméno už někdo používá bez účtu. Potvrďte odpojení ostatních zařízení, abyste jej zamkli na svůj účet.',
    openSlotConfirmEvictRequired:
      'Toto jméno používá více zařízení bez účtu. Zaškrtněte potvrzení o jejich odpojení a zkuste nastavit PIN znovu.',
    accountRequiredForAdmin:
      'Správcem výletu se může stát pouze člen přihlášený přes účet s e-mailem a heslem.',
    pinRequired: 'Toto jméno je chráněné 4místným PIN kódem. Zadejte PIN kód a pokračujte.',
  },
  en: {
    invalidIban:
      'Invalid IBAN. Please check the country code and account digits.',
    unsupportedIbanCountry:
      'Unsupported IBAN country code. Please check the first two letters.',
    invalidBic:
      'BIC / SWIFT code must be 8 or 11 letters and digits.',
    invalidRevtag:
      'Revolut username can only use letters, numbers, dots, underscores, or hyphens (1–32 characters).',
    invalidTwint:
      'Swiss TWINT phone number must use the +41XXXXXXXXX format.',
    pinMustBe4Digits: 'Enter an exact 4-digit PIN (0000–9999).',
    weakPin: 'Choose a less predictable 4-digit PIN (avoid 0000, 1111, 1234, sequences, or recent years).',
    invalidPin: 'Incorrect 4-digit PIN.',
    pinLockedOut: 'Too many failed PIN attempts. Please try again in 15 minutes.',
    pinHardLocked:
      'PIN verification for new devices is locked after too many failed attempts. Ask the profile owner or a Trip Admin to reset it.',
    inviteInvalid: 'This invite link is invalid or has expired.',
    memberAlreadyClaimed:
      'This profile is already claimed on another device. Use a 4-digit PIN or linked account to connect another device.',
    maxDevicesReached: 'This profile has reached the maximum of 5 linked devices.',
    maxTripMembersReached: 'This trip has reached the maximum number of members.',
    emailLinkRequired:
      'Please sign up or log in with an email and password in Profile to use this feature.',
    emailNotVerified:
      'Please verify your email address via the confirmation link in your inbox first.',
    inviteMembershipRequired:
      'This service works by invite — only members of an existing trip can request creating a new trip.',
    tooManyPendingRequests:
      'You can have at most 2 pending trip creation requests at the same time.',
    tripRequestRateLimit:
      'You have reached the daily limit of 3 trip creation requests per 24 hours. Please try again later.',
    permissionDenied: 'You do not have permission to perform this action.',
    notFound: 'The requested trip or entry could not be found.',
    emailRequired: 'Please enter your email address.',
    emailInvalid: 'Please enter a valid email address.',
    emailAlreadyInUse: 'This email address is already linked to another account.',
    invalidCredentials: 'Incorrect email or password.',
    authRateLimited: 'Too many attempts in a short time. Please wait a moment and try again.',
    accountDisabled: 'This account has been disabled. Please contact the administrator.',
    sessionRevoked: 'Your previous session expired or was revoked. Please log in again.',
    passwordTooShort: 'Password must be at least 14 characters.',
    networkError: 'Could not reach the server. Please check your internet connection.',
    nicknameLength: 'Name must be between 1 and 40 characters.',
    tripNameLength: 'Trip name must be between 1 and 80 characters.',
    ledgerLimitExceeded:
      'This trip exceeds the maximum 2,000 expenses supported per ledger. Balances cannot be safely totaled — please start a new trip.',
    transferTokenExpired:
      'The 15-minute security window to attach guest trips has expired. Re-open each trip invite link while logged in to claim your profile, or discard local guest data below.',
    transferConsentRequired:
      'Please choose whether to attach or discard your guest trips before joining this trip.',
    guestTripsUnverified:
      'Could not verify your guest trips with the server. Check your internet connection and try logging in again so your trips are not left behind.',
    guestTransferTokenUnavailable:
      'Could not prepare the secure transfer for your guest trips. Please check your connection and try logging in again.',
    outboxSyncing: 'This expense is currently syncing. Please try again in a moment.',
    flagsRevisionConflict:
      'Feature settings were updated in another tab or by another admin. Reload the latest version and try saving again.',
    serverUpdatePending:
      'The service is updating. Please try again in a moment or refresh the app.',
    accountLocked:
      'This name is locked to another account. Only the account owner can open it after logging in.',
    openSlotConfirmTakeoverRequired:
      'This name is currently in use on another device. Confirm disconnecting other devices to lock it to your account.',
    openSlotConfirmEvictRequired:
      'This name is currently shared on multiple devices. Tick the confirmation box to disconnect them before enabling a PIN.',
    accountRequiredForAdmin:
      'Only members logged in with an email and password account can be promoted to Trip Admin.',
    pinRequired: 'This name is protected by a 4-digit PIN. Enter the PIN to continue.',
  },
};

export function formatLocalizedError(
  err: unknown,
  locale: Locale,
  fallback: string,
): string {
  const c = ERROR_COPY[locale] ?? ERROR_COPY.sk;
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const lower = rawMessage.toLowerCase();

  if (err instanceof SyncEngineError) {
    switch (err.code) {
      case 'EMAIL_LINK_REQUIRED':
        return c.emailLinkRequired;
      case 'EMAIL_NOT_VERIFIED':
        return c.emailNotVerified;
      case 'EMAIL_ALREADY_IN_USE':
        return c.emailAlreadyInUse;
      case 'INVALID_CREDENTIALS':
        return c.invalidCredentials;
      case 'AUTH_RATE_LIMITED':
        return c.authRateLimited;
      case 'ACCOUNT_DISABLED':
        return c.accountDisabled;
      case 'INVITE_MEMBERSHIP_REQUIRED':
        return c.inviteMembershipRequired;
      case 'TOO_MANY_PENDING_REQUESTS':
        return c.tooManyPendingRequests;
      case 'TRANSFER_TOKEN_EXPIRED':
        return c.transferTokenExpired;
      case 'TRANSFER_CONSENT_REQUIRED':
        return c.transferConsentRequired;
      case 'GUEST_TRIPS_UNVERIFIED':
        return c.guestTripsUnverified;
      case 'GUEST_TRANSFER_TOKEN_UNAVAILABLE':
        return c.guestTransferTokenUnavailable;
      case 'OUTBOX_SYNCING':
        return c.outboxSyncing;
      case 'FLAGS_REVISION_CONFLICT':
        return c.flagsRevisionConflict;
      case 'SERVER_UPDATE_PENDING':
        return c.serverUpdatePending;
      default:
        break;
    }
  }

  if (lower.includes('sync transaction is in flight')) {
    return c.outboxSyncing;
  }
  if (lower.includes('previdtoken') || lower.includes('iat is stale')) {
    return c.transferTokenExpired;
  }

  // Specific field validation messages first (thrown inside VALIDATION_ERROR / INVALID_INPUT)
  if (lower.includes('unsupported iban country')) return c.unsupportedIbanCountry;
  if (lower.includes('iban')) return c.invalidIban;
  if (lower.includes('bic')) return c.invalidBic;
  if (lower.includes('invalid revolut tag') || lower.includes('revolut tag must')) {
    return c.invalidRevtag;
  }
  if (lower.includes('twint')) return c.invalidTwint;
  if (lower.includes('weak_pin')) return c.weakPin;
  if (lower.includes('account_locked')) return c.accountLocked;
  if (lower.includes('open_slot_confirm_takeover_required')) {
    return c.openSlotConfirmTakeoverRequired;
  }
  if (lower.includes('open_slot_confirm_evict_required')) {
    return c.openSlotConfirmEvictRequired;
  }
  if (lower.includes('account_required_for_admin')) {
    return c.accountRequiredForAdmin;
  }
  if (lower.includes('pin_required')) {
    return c.pinRequired;
  }
  if (lower.includes('ledger_limit_exceeded')) return c.ledgerLimitExceeded;
  if (lower.includes('trip_request_rate_limit')) return c.tripRequestRateLimit;
  if (lower.includes('permanently locked')) return c.pinHardLocked;
  if (lower.includes('4 digits') || lower.includes('4-digit pin format') || lower.includes('0000-9999')) {
    return c.pinMustBe4Digits;
  }
  if (lower.includes('nickname must be')) return c.nicknameLength;
  if (lower.includes('trip name must be')) return c.tripNameLength;
  if (lower.includes('email address is required')) return c.emailRequired;
  if (lower.includes('auth/invalid-email') || lower.includes('valid email')) return c.emailInvalid;
  if (
    lower.includes('auth/email-already-in-use') ||
    lower.includes('email-already-in-use') ||
    lower.includes('auth/credential-already-in-use') ||
    lower.includes('credential-already-in-use')
  ) {
    return c.emailAlreadyInUse;
  }
  if (
    lower.includes('auth/invalid-credential') ||
    lower.includes('auth/wrong-password') ||
    lower.includes('auth/user-not-found')
  ) {
    return c.invalidCredentials;
  }
  if (lower.includes('auth/too-many-requests') || lower.includes('too-many-requests')) {
    return c.authRateLimited;
  }
  if (lower.includes('auth/user-disabled') || lower.includes('user-disabled')) {
    return c.accountDisabled;
  }
  if (
    (err instanceof SyncEngineError &&
      err.code === 'AUTH_ERROR' &&
      (lower.includes('session expired') || lower.includes('revoked'))) ||
    lower.includes('previous session expired or was revoked')
  ) {
    return c.sessionRevoked;
  }
  if (lower.includes('auth/network-request-failed') || lower.includes('network-request-failed')) {
    return c.networkError;
  }
  if (lower.includes('14 characters') || lower.includes('auth/weak-password')) {
    return c.passwordTooShort;
  }

  if (err instanceof SyncEngineError) {
    switch (err.code) {
      case 'INVALID_PIN':
        return c.invalidPin;
      case 'PIN_LOCKED_OUT':
        return c.pinLockedOut;
      case 'INVALID_INVITE':
        return c.inviteInvalid;
      case 'MEMBER_ALREADY_CLAIMED':
        return c.memberAlreadyClaimed;
      case 'MAX_DEVICES_REACHED':
        return c.maxDevicesReached;
      case 'MAX_TRIP_MEMBERS_REACHED':
        return c.maxTripMembersReached;
      case 'PERMISSION_DENIED':
        return c.permissionDenied;
      case 'NOT_FOUND':
        return c.notFound;
      case 'NETWORK_ERROR':
        return c.networkError;
      default:
        break;
    }
  }

  if (lower.includes('invalid invite') || lower.includes('expired')) return c.inviteInvalid;
  if (lower.includes('incorrect 4-digit pin') || lower.includes('invalid 4-digit pin')) {
    return c.invalidPin;
  }
  if (lower.includes('network') || lower.includes('offline')) return c.networkError;

  return fallback;
}
