/**
 * src/i18n/paymentStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for Payment Setup (`AccountSettingsView.tsx` / `TripGroupView.tsx`) and the Lazy-Loaded
 * Payment Modal (`PaymentModal.tsx`). Zero decorative emojis and zero non-synthetic PII placeholders.
 */

import type { Locale } from '../domain/types';

export interface PaymentDictionary {
  settingsPaymentPrefillBtn: string;
  settingsPaymentPrefilledNotice: string;

  ibanLabel: string;
  ibanPlaceholder: string;
  holderNameLabel: string;
  holderNamePlaceholder: string;
  bicLabel: string;
  bicPlaceholder: string;
  revtagLabel: string;
  revtagPlaceholder: string;
  twintLabel: string;
  twintPlaceholder: string;

  savePaymentBtn: string;
  savingPaymentBtn: string;
  paymentSavedNotice: string;
  paymentClearedNotice: string;
  paymentErrorFallback: string;

  syncNudgeTitle: string;
  syncNudgeBody: string;
  syncNudgeLinkActionBtn: string;
  syncNudgeDismissBtn: string;

  // Payment Modal
  modalTitle: string;
  modalCloseBtn: string;
  modalTransferLabel: (fromName: string, toName: string) => string;
  modalNoteLabel: string;
  modalLoadingEncoders: string;
  defaultMemberFallback: string;
  defaultRecipientFallback: string;
  defaultTripFallback: string;
  paymentHelpersLoadError: string;
  paymentProfileChangedNotice: string;
  refreshQrBtn: string;
  recordSettlementError: string;

  qrSectionHeading: string;
  qrTablistAriaLabel: string;
  qrTabSlovak: string;
  qrTabCzech: string;
  qrTabSepa: string;
  qrStandardSlovakDesc: string;
  qrStandardCzechDesc: string;
  qrStandardSepaDesc: string;
  qrImageAlt: (standardLabel: string, recipientName: string) => string;

  czNonCzkWarning: (currency: string) => string;
  sepaEurOnlyInfo: (currency: string) => string;
  sepaBicRequiredNote: (countryCode: string) => string;
  ibanUnsupportedQrNote: (countryCode: string) => string;

  ibanFieldLabel: string;
  bicFieldLabel: string;
  holderFieldLabel: string;
  copyIbanBtn: string;
  copiedIbanLabel: string;
  copyAmountBtn: (formattedAmount: string) => string;
  copiedAmountLabel: string;
  copyNoteBtn: string;
  copiedNoteLabel: string;
  copiedFeedback: string;

  revolutSectionHeading: string;
  revolutFieldLabel: string;
  revolutOpenLinkBtn: (revtag: string, formattedAmount: string) => string;
  revolutOpenProfileLinkBtn: string;
  revolutCopyBtn: string;
  copiedRevtagLabel: string;
  revolutHint: string;
  revolutTestMyLinkBtn: string;
  opensInNewTabSrOnly: string;

  twintSectionHeading: string;
  twintPhoneLabel: string;
  twintCopyPhoneBtn: string;
  copiedPhoneLabel: string;
  twintCopyAmountBtn: (formattedAmount: string) => string;
  twintFallbackTripCurrencyNote: (currency: string) => string;
  twintConvertedAmountLabel: (formattedChf: string) => string;
  twintApproxCachedEcbLabel: (rateDate: string) => string;
  twintNoCachedRateNote: (baseCurrency: string) => string;

  emptyProfileTitle: (recipientName: string) => string;
  emptyProfileBody: string;
  openMyPaymentDetailsBtn: string;
  invalidTransferAmountError: string;
  invalidPaymentDetailsError: string;

  markAsPaidBtn: string;
  markingAsPaidBtn: string;
}

const SK_PAYMENT_STRINGS: PaymentDictionary = {
  settingsPaymentPrefillBtn: 'Predvyplniť z mojich uložených údajov',
  settingsPaymentPrefilledNotice:
    'Údaje boli predvyplnené z vášho uloženého profilu — potvrďte ich tlačidlom Uložiť.',

  ibanLabel: 'IBAN účtu',
  ibanPlaceholder: 'SK89 1100 0000 0026 1234 5678',
  holderNameLabel: 'Meno majiteľa účtu',
  holderNamePlaceholder: 'napr. Ján Novák',
  bicLabel: 'BIC / SWIFT (voliteľné, povinné pre CH/GB SEPA)',
  bicPlaceholder: 'napr. TATRSKBX',
  revtagLabel: 'Revolut (@meno)',
  revtagPlaceholder: '@jannovak',
  twintLabel: 'Švajčiarsky TWINT (+41XXXXXXXXX)',
  twintPlaceholder: '+41791234567',

  savePaymentBtn: 'Uložiť platobné údaje',
  savingPaymentBtn: 'Ukladám…',
  paymentSavedNotice: 'Platobné údaje boli uložené.',
  paymentClearedNotice: 'Platobné údaje boli vymazané.',
  paymentErrorFallback: 'Nepodarilo sa uložiť platobné údaje. Skontrolujte zadaný formát.',

  syncNudgeTitle: 'Platobné údaje sú zatiaľ len v tomto zariadení',
  syncNudgeBody:
    'Prepojte si účet s e-mailom a heslom, aby ste mali svoje platobné údaje aj výlety zálohované na ďalších zariadeniach.',
  syncNudgeLinkActionBtn: 'Prepojiť e-mail a heslo',
  syncNudgeDismissBtn: 'Skryť upozornenie',

  modalTitle: 'Zaplatiť vyrovnanie',
  modalCloseBtn: 'Zavrieť',
  modalTransferLabel: (fromName, toName) => `${fromName} → ${toName}`,
  modalNoteLabel: 'Správa pre príjemcu',
  modalLoadingEncoders: 'Pripravujem platobný QR kód…',
  defaultMemberFallback: 'Člen',
  defaultRecipientFallback: 'Príjemca',
  defaultTripFallback: 'Výlet',
  paymentHelpersLoadError: 'Nepodarilo sa načítať platobný QR kód.',
  paymentProfileChangedNotice:
    'Platobné údaje príjemcu sa medzitým zmenili. Zobrazený QR kód ostáva nezmenený, kým ho neobnovíte.',
  refreshQrBtn: 'Obnoviť QR',
  recordSettlementError: 'Nepodarilo sa zapísať úhradu.',

  qrSectionHeading: 'Bankový prevod / QR kód',
  qrTablistAriaLabel: 'Výber formátu bankového QR kódu',
  qrTabSlovak: 'PAY by square (SK)',
  qrTabCzech: 'QR Platba (CZ)',
  qrTabSepa: 'SEPA QR (EUR)',
  qrStandardSlovakDesc: 'Slovenský štandard PAY by square pre domáce bankové aplikácie.',
  qrStandardCzechDesc: 'Český štandard QR Platba (SPAYD 1.0) pre české bankové aplikácie.',
  qrStandardSepaDesc: 'Európsky štandard EPC SEPA QR (BCD v002) pre platby v mene EUR.',
  qrImageAlt: (standardLabel, recipientName) =>
    `Platobný QR kód (${standardLabel}) pre člena ${recipientName}`,

  czNonCzkWarning: (currency) =>
    `Upozornenie: Mena výletu je ${currency} (nie CZK). Niektoré české bankové aplikácie vyžadujú pri skenovaní QR Platby účet v mene ${currency} alebo prevod v CZK.`,
  sepaEurOnlyInfo: (currency) =>
    `SEPA EPC QR kód podporuje výhradne platby v mene EUR (mena tohto výletu je ${currency}). Skopírujte IBAN, sumu a správu nižšie pre manuálny bankový prevod.`,
  sepaBicRequiredNote: (countryCode) =>
    `Pre IBAN z krajiny mimo EHP (${countryCode}) vyžaduje štandard SEPA EPC QR vyplnený kód BIC / SWIFT banky príjemcu. Skopírujte IBAN, sumu a správu nižšie alebo požiadajte príjemcu o doplnenie BIC na karte Výlet alebo v Profile.`,
  ibanUnsupportedQrNote: (countryCode) =>
    `IBAN krajiny ${countryCode} je mimo zóny SEPA QR. Skopírujte IBAN, sumu a správu nižšie pre manuálny prevod.`,

  ibanFieldLabel: 'IBAN',
  bicFieldLabel: 'BIC / SWIFT',
  holderFieldLabel: 'Príjemca',
  copyIbanBtn: 'Kopírovať IBAN',
  copiedIbanLabel: 'IBAN skopírovaný',
  copyAmountBtn: (formattedAmount) => `Kopírovať sumu (${formattedAmount})`,
  copiedAmountLabel: 'Suma skopírovaná',
  copyNoteBtn: 'Kopírovať správu',
  copiedNoteLabel: 'Správa skopírovaná',
  copiedFeedback: 'Skopírované do schránky.',

  revolutSectionHeading: 'Revolut',
  revolutFieldLabel: 'Revolut (@Revtag)',
  revolutOpenLinkBtn: (revtag, formattedAmount) =>
    `Zaplatiť cez Revolut (@${revtag} · ${formattedAmount})`,
  revolutOpenProfileLinkBtn: 'Otvoriť profil revolut.me',
  revolutCopyBtn: 'Kopírovať @Revtag',
  copiedRevtagLabel: '@Revtag skopírovaný',
  revolutHint:
    'Otvorí Revolut s predvyplnenou sumou. Pred odoslaním skontrolujte príjemcu aj sumu — ak sa neotvorí alebo nepredvyplní, použite kopírovanie nižšie.',
  revolutTestMyLinkBtn: 'Otestovať môj Revolut odkaz',
  opensInNewTabSrOnly: ' (otvorí sa na novej karte)',

  twintSectionHeading: 'TWINT (+41)',
  twintPhoneLabel: 'Telefónne číslo TWINT',
  twintCopyPhoneBtn: 'Kopírovať číslo +41',
  copiedPhoneLabel: 'Číslo skopírované',
  twintCopyAmountBtn: (formattedAmount) => `Kopírovať sumu (${formattedAmount})`,
  twintFallbackTripCurrencyNote: (currency) =>
    `TWINT prijíma platby v CHF. Skopírovaná suma vyššie je v mene výletu (${currency}) bez prepočtu na CHF.`,
  twintConvertedAmountLabel: (formattedChf) => `Orientačne v CHF: ${formattedChf}`,
  twintApproxCachedEcbLabel: (rateDate) => `Približný uložený kurz ECB (${rateDate})`,
  twintNoCachedRateNote: (baseCurrency) =>
    `Kurz ECB (${baseCurrency} → CHF) zatiaľ nie je uložený v pamäti tohto zariadenia.`,

  emptyProfileTitle: (recipientName) =>
    `${recipientName} zatiaľ nemá vyplnené platobné údaje`,
  emptyProfileBody:
    'Príjemca si môže na karte Výlet alebo v Profile pridať svoj IBAN, Revolut (@meno) alebo švajčiarsky TWINT (+41). Ak ste už vyrovnali hotovosťou alebo inak, môžete prevod rovno označiť ako uhradený.',
  openMyPaymentDetailsBtn: 'Doplniť moje platobné údaje',
  invalidTransferAmountError:
    'Neplatná suma vyrovnania. Prevod musí byť kladná suma v povolenom rozsahu.',
  invalidPaymentDetailsError:
    'Uložené platobné údaje príjemcu majú neplatný formát a nepodarilo sa ich načítať.',

  markAsPaidBtn: 'Označiť ako uhradené',
  markingAsPaidBtn: 'Zapisujem úhradu…',
};

const CS_PAYMENT_STRINGS: PaymentDictionary = {
  settingsPaymentPrefillBtn: 'Předvyplnit z mých uložených údajů',
  settingsPaymentPrefilledNotice:
    'Údaje byly předvyplněny z vašeho uloženého profilu — potvrďte je tlačítkem Uložit.',

  ibanLabel: 'IBAN účtu',
  ibanPlaceholder: 'SK89 1100 0000 0026 1234 5678',
  holderNameLabel: 'Jméno majitele účtu',
  holderNamePlaceholder: 'např. Jan Novák',
  bicLabel: 'BIC / SWIFT (volitelné, povinné pro CH/GB SEPA)',
  bicPlaceholder: 'např. GIBACZPX',
  revtagLabel: 'Revolut (@jmeno)',
  revtagPlaceholder: '@jannovak',
  twintLabel: 'Švýcarský TWINT (+41XXXXXXXXX)',
  twintPlaceholder: '+41791234567',

  savePaymentBtn: 'Uložit platební údaje',
  savingPaymentBtn: 'Ukládám…',
  paymentSavedNotice: 'Platební údaje byly uloženy.',
  paymentClearedNotice: 'Platební údaje byly smazány.',
  paymentErrorFallback: 'Nepodařilo se uložit platební údaje. Zkontrolujte zadaný formát.',

  syncNudgeTitle: 'Platební údaje jsou zatím jen v tomto zařízení',
  syncNudgeBody:
    'Propojte si účet s e-mailem a heslem, abyste měli své platební údaje i výlety zálohované na dalších zařízeních.',
  syncNudgeLinkActionBtn: 'Propojit e-mail a heslo',
  syncNudgeDismissBtn: 'Skrýt upozornění',

  modalTitle: 'Zaplatit vyrovnání',
  modalCloseBtn: 'Zavřít',
  modalTransferLabel: (fromName, toName) => `${fromName} → ${toName}`,
  modalNoteLabel: 'Zpráva pro příjemce',
  modalLoadingEncoders: 'Připravuji platební QR kód…',
  defaultMemberFallback: 'Člen',
  defaultRecipientFallback: 'Příjemce',
  defaultTripFallback: 'Výlet',
  paymentHelpersLoadError: 'Nepodařilo se načíst platební QR kód.',
  paymentProfileChangedNotice:
    'Platební údaje příjemce se mezitím změnily. Zobrazený QR kód zůstává beze změny, dokud jej neobnovíte.',
  refreshQrBtn: 'Obnovit QR',
  recordSettlementError: 'Nepodařilo se zapsat úhradu.',

  qrSectionHeading: 'Bankovní převod / QR kód',
  qrTablistAriaLabel: 'Výběr formátu bankovního QR kódu',
  qrTabSlovak: 'PAY by square (SK)',
  qrTabCzech: 'QR Platba (CZ)',
  qrTabSepa: 'SEPA QR (EUR)',
  qrStandardSlovakDesc: 'Slovenský standard PAY by square pro slovenské bankovní aplikace.',
  qrStandardCzechDesc: 'Český standard QR Platba (SPAYD 1.0) pro české bankovní aplikace.',
  qrStandardSepaDesc: 'Evropský standard EPC SEPA QR (BCD v002) pro platby v měně EUR.',
  qrImageAlt: (standardLabel, recipientName) =>
    `Platební QR kód (${standardLabel}) pro člena ${recipientName}`,

  czNonCzkWarning: (currency) =>
    `Upozornění: Měna výletu je ${currency} (nikoliv CZK). Některé české bankovní aplikace vyžadují při skenování QR Platby účet v měně ${currency} nebo převod v CZK.`,
  sepaEurOnlyInfo: (currency) =>
    `SEPA EPC QR kód podporuje výhradně platby v měně EUR (měna tohoto výletu je ${currency}). Zkopírujte IBAN, částku a zprávu níže pro ruční bankovní převod.`,
  sepaBicRequiredNote: (countryCode) =>
    `Pro IBAN ze země mimo EHP (${countryCode}) vyžaduje standard SEPA EPC QR vyplněný kód BIC / SWIFT banky příjemce. Zkopírujte IBAN, částku a zprávu níže nebo požádejte příjemce o doplnění BIC na kartě Výlet nebo v Profilu.`,
  ibanUnsupportedQrNote: (countryCode) =>
    `IBAN země ${countryCode} je mimo zónu SEPA QR. Zkopírujte IBAN, částku a zprávu níže pro ruční převod.`,

  ibanFieldLabel: 'IBAN',
  bicFieldLabel: 'BIC / SWIFT',
  holderFieldLabel: 'Příjemce',
  copyIbanBtn: 'Kopírovat IBAN',
  copiedIbanLabel: 'IBAN zkopírován',
  copyAmountBtn: (formattedAmount) => `Kopírovat částku (${formattedAmount})`,
  copiedAmountLabel: 'Částka zkopírována',
  copyNoteBtn: 'Kopírovat zprávu',
  copiedNoteLabel: 'Zpráva zkopírována',
  copiedFeedback: 'Zkopírováno do schránky.',

  revolutSectionHeading: 'Revolut',
  revolutFieldLabel: 'Revolut (@Revtag)',
  revolutOpenLinkBtn: (revtag, formattedAmount) =>
    `Zaplatit přes Revolut (@${revtag} · ${formattedAmount})`,
  revolutOpenProfileLinkBtn: 'Otevřít profil revolut.me',
  revolutCopyBtn: 'Kopírovat @Revtag',
  copiedRevtagLabel: '@Revtag zkopírován',
  revolutHint:
    'Otevře Revolut s předvyplněnou částkou. Před odesláním zkontrolujte příjemce i částku — pokud se neotevře nebo nepředvyplní, použijte kopírování níže.',
  revolutTestMyLinkBtn: 'Otestovat můj Revolut odkaz',
  opensInNewTabSrOnly: ' (otevře se na nové kartě)',

  twintSectionHeading: 'TWINT (+41)',
  twintPhoneLabel: 'Telefonní číslo TWINT',
  twintCopyPhoneBtn: 'Kopírovat číslo +41',
  copiedPhoneLabel: 'Číslo zkopírováno',
  twintCopyAmountBtn: (formattedAmount) => `Kopírovat částku (${formattedAmount})`,
  twintFallbackTripCurrencyNote: (currency) =>
    `TWINT přijímá platby v CHF. Zkopírovaná částka výše je v měně výletu (${currency}) bez přepočtu na CHF.`,
  twintConvertedAmountLabel: (formattedChf) => `Orientačně v CHF: ${formattedChf}`,
  twintApproxCachedEcbLabel: (rateDate) => `Přibližný uložený kurz ECB (${rateDate})`,
  twintNoCachedRateNote: (baseCurrency) =>
    `Kurz ECB (${baseCurrency} → CHF) zatím není uložen v paměti tohoto zařízení.`,

  emptyProfileTitle: (recipientName) =>
    `${recipientName} zatím nemá vyplněné platební údaje`,
  emptyProfileBody:
    'Příjemce si může na kartě Výlet nebo v Profilu přidat svůj IBAN, Revolut (@jmeno) nebo švýcarský TWINT (+41). Pokud jste již vyrovnali v hotovosti nebo jinak, můžete převod rovnou označit jako uhrazený.',
  openMyPaymentDetailsBtn: 'Doplnit moje platební údaje',
  invalidTransferAmountError:
    'Neplatná částka vyrovnání. Převod musí být kladná částka v povoleném rozsahu.',
  invalidPaymentDetailsError:
    'Uložené platební údaje příjemce mají neplatný formát a nepodařilo se je načíst.',

  markAsPaidBtn: 'Označit jako uhrazené',
  markingAsPaidBtn: 'Zapisuji úhradu…',
};

const EN_PAYMENT_STRINGS: PaymentDictionary = {
  settingsPaymentPrefillBtn: 'Prefill from my saved details',
  settingsPaymentPrefilledNotice:
    'Prefilled from your saved template — click Save Payment Details to apply.',

  ibanLabel: 'IBAN',
  ibanPlaceholder: 'SK89 1100 0000 0026 1234 5678',
  holderNameLabel: 'Account Holder Name',
  holderNamePlaceholder: 'e.g. Alex Novak',
  bicLabel: 'BIC / SWIFT (optional, required for CH/GB SEPA)',
  bicPlaceholder: 'e.g. TATRSKBX',
  revtagLabel: 'Revolut (@username)',
  revtagPlaceholder: '@alexnovak',
  twintLabel: 'Swiss TWINT (+41XXXXXXXXX)',
  twintPlaceholder: '+41791234567',

  savePaymentBtn: 'Save Payment Details',
  savingPaymentBtn: 'Saving…',
  paymentSavedNotice: 'Payment details saved.',
  paymentClearedNotice: 'Payment details cleared.',
  paymentErrorFallback: 'Could not save payment details. Please check the entered values.',

  syncNudgeTitle: 'Payment details are saved on this device only',
  syncNudgeBody:
    'Link an email and password so your saved payment details and trips stay backed up across devices.',
  syncNudgeLinkActionBtn: 'Link email & password',
  syncNudgeDismissBtn: 'Dismiss',

  modalTitle: 'Pay settlement',
  modalCloseBtn: 'Close',
  modalTransferLabel: (fromName, toName) => `${fromName} → ${toName}`,
  modalNoteLabel: 'Payment note',
  modalLoadingEncoders: 'Preparing payment QR code…',
  defaultMemberFallback: 'Member',
  defaultRecipientFallback: 'Recipient',
  defaultTripFallback: 'Trip',
  paymentHelpersLoadError: 'Failed to load payment QR helpers.',
  paymentProfileChangedNotice:
    'Payment details changed elsewhere. The displayed QR code stays locked until you refresh it.',
  refreshQrBtn: 'Refresh QR',
  recordSettlementError: 'Could not record settlement.',

  qrSectionHeading: 'Bank Transfer / QR Code',
  qrTablistAriaLabel: 'Bank QR code format',
  qrTabSlovak: 'PAY by square (SK)',
  qrTabCzech: 'QR Platba (CZ)',
  qrTabSepa: 'SEPA QR (EUR)',
  qrStandardSlovakDesc: 'Slovak PAY by square standard for domestic banking apps.',
  qrStandardCzechDesc: 'Czech QR Platba (SPAYD 1.0) standard for Czech banking apps.',
  qrStandardSepaDesc: 'European EPC SEPA QR (BCD v002) standard for EUR credit transfers.',
  qrImageAlt: (standardLabel, recipientName) =>
    `${standardLabel} payment QR code for ${recipientName}`,

  czNonCzkWarning: (currency) =>
    `Warning: Trip currency is ${currency} (not CZK). Some Czech banking apps require a matching ${currency} account or CZK conversion when scanning QR Platba.`,
  sepaEurOnlyInfo: (currency) =>
    `EPC SEPA QR strictly supports EUR transfers only (this trip uses ${currency}). Copy the IBAN, amount, and note below for a manual transfer.`,
  sepaBicRequiredNote: (countryCode) =>
    `EPC SEPA QR requires a BIC / SWIFT code for non-EEA SEPA IBANs (${countryCode}). Copy the IBAN, amount, and note below or ask the recipient to add their BIC in the Trip tab or Profile.`,
  ibanUnsupportedQrNote: (countryCode) =>
    `Country ${countryCode} is outside the SEPA QR zone. Copy the IBAN, amount, and note below for a manual transfer.`,

  ibanFieldLabel: 'IBAN',
  bicFieldLabel: 'BIC / SWIFT',
  holderFieldLabel: 'Beneficiary',
  copyIbanBtn: 'Copy IBAN',
  copiedIbanLabel: 'IBAN copied',
  copyAmountBtn: (formattedAmount) => `Copy Amount (${formattedAmount})`,
  copiedAmountLabel: 'Amount copied',
  copyNoteBtn: 'Copy Note',
  copiedNoteLabel: 'Note copied',
  copiedFeedback: 'Copied to clipboard.',

  revolutSectionHeading: 'Revolut',
  revolutFieldLabel: 'Revolut (@Revtag)',
  revolutOpenLinkBtn: (revtag, formattedAmount) =>
    `Pay via Revolut (@${revtag} · ${formattedAmount})`,
  revolutOpenProfileLinkBtn: 'Open revolut.me profile',
  revolutCopyBtn: 'Copy @Revtag',
  copiedRevtagLabel: '@Revtag copied',
  revolutHint:
    'Opens Revolut with the amount prefilled. Verify the recipient and amount before sending — if it does not open or prefill, copy the details below.',
  revolutTestMyLinkBtn: 'Test my Revolut link',
  opensInNewTabSrOnly: ' (opens in a new tab)',

  twintSectionHeading: 'Swiss TWINT (+41)',
  twintPhoneLabel: 'TWINT Phone Number',
  twintCopyPhoneBtn: 'Copy +41 Phone',
  copiedPhoneLabel: 'Phone copied',
  twintCopyAmountBtn: (formattedAmount) => `Copy Amount (${formattedAmount})`,
  twintFallbackTripCurrencyNote: (currency) =>
    `TWINT settles in CHF. The copied amount above is in the trip currency (${currency}) without CHF conversion.`,
  twintConvertedAmountLabel: (formattedChf) => `Converted CHF preview: ${formattedChf}`,
  twintApproxCachedEcbLabel: (rateDate) => `Approx. cached ECB rate (${rateDate})`,
  twintNoCachedRateNote: (baseCurrency) =>
    `No cached ECB ${baseCurrency} → CHF rate stored on this device yet.`,

  emptyProfileTitle: (recipientName) =>
    `${recipientName} has not added payment details yet`,
  emptyProfileBody:
    'The recipient can add their IBAN, Revolut (@username), or Swiss TWINT (+41) in the Trip tab or Profile. If you have already settled in cash or externally, you can mark this transfer as paid right away.',
  openMyPaymentDetailsBtn: 'Add my payment details',
  invalidTransferAmountError:
    'Invalid settlement amount. Transfer amount must be a positive value within the supported limit.',
  invalidPaymentDetailsError:
    'The saved payment details for this recipient have an invalid format and could not be loaded.',

  markAsPaidBtn: 'Mark as Paid',
  markingAsPaidBtn: 'Recording settlement…',
};

export const PAYMENT_STRINGS: Record<Locale, PaymentDictionary> = {
  sk: SK_PAYMENT_STRINGS,
  cs: CS_PAYMENT_STRINGS,
  en: EN_PAYMENT_STRINGS,
};

export function getPaymentStrings(locale: Locale): PaymentDictionary {
  return PAYMENT_STRINGS[locale] ?? SK_PAYMENT_STRINGS;
}
