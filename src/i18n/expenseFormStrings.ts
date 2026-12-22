/**
 * src/i18n/expenseFormStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for the Stacked Create / Edit Expense Form (`ExpenseFormView.tsx`).
 * Zero decorative emojis and zero internal/banking jargon.
 */

import type { ExpressionErrorCode } from '../domain/math';
import type { Locale } from '../domain/types';

export interface ExpenseFormDictionary {
  headingCreate: string;
  headingEdit: string;
  noActiveTripNotice: string;
  pinLockReadOnlyTitle: string;
  pinLockReadOnlyBody: (creatorName: string) => string;
  conflictReadOnlyTitle: string;
  conflictReadOnlyBody: string;
  conflictOpenModalBtn: string;
  remoteUpdatedTitle: string;
  remoteUpdatedBody: string;
  reloadLatestBtn: string;

  payerLabel: string;
  descriptionLabel: string;
  descriptionPlaceholder: string;
  amountLabel: string;
  amountPlaceholder: string;
  currencyLabel: string;
  mathBarAriaLabel: string;
  mathTargetMainHint: string;
  mathTargetSplitHint: (memberName: string) => string;
  mathTargetFxBaseHint: string;
  dateLabel: string;

  fxPanelHeading: (fromCurrency: string, toCurrency: string) => string;
  fxModeGroupAriaLabel: string;
  fxModeAutoEcb: string;
  fxModeManualRate: string;
  fxModeManualBase: string;
  fxFetchingStatus: string;
  fxAutoReadyLabel: (fromCurrency: string, rateText: string, toCurrency: string, rateDate: string) => string;
  fxOfflineApproximateNote: (rateDate: string) => string;
  fxOfflineUncachedPrompt: string;
  fxManualRateLabel: (fromCurrency: string, toCurrency: string) => string;
  fxManualRatePlaceholder: string;
  fxManualBaseLabel: (baseCurrency: string) => string;
  fxManualBasePlaceholder: string;
  fxConvertedPreview: (formattedBaseAmount: string) => string;

  participantsLabel: string;
  selectAllBtn: string;
  clearAllBtn: string;
  soloBtn: string;
  addSubgroupToggleBtn: string;
  inlineSubgroupNameLabel: string;
  inlineSubgroupNamePlaceholder: string;
  inlineSubgroupMembersNote: (count: number) => string;
  inlineSubgroupSaveBtn: string;
  inlineSubgroupCancelBtn: string;
  inlineSubgroupErrEmptyName: string;
  inlineSubgroupErrNoMembers: string;

  soloIndicatorText: string;

  splitModeGroupAriaLabel: string;
  splitModeEqual: string;
  splitModeExact: string;
  splitModeShares: string;
  splitModePercentage: string;

  splitExactRemainingBalanced: (formattedZero: string) => string;
  splitExactRemainingLeft: (formattedDiff: string) => string;
  splitExactRemainingOver: (formattedOver: string) => string;
  splitPercentageTotal: (sumText: string) => string;

  memberSplitInputAriaExact: (memberName: string, currency: string) => string;
  memberSplitInputAriaShares: (memberName: string) => string;
  memberSplitInputAriaPercentage: (memberName: string) => string;
  memberUncheckedDash: string;

  saveCreateBtn: string;
  saveAndNextBtn: string;
  saveEditBtn: string;
  savingBtn: string;
  cancelBtn: string;
  doneBatchBtn: string;
  batchSavedTitle: (description: string, formattedAmount: string) => string;
  batchSavedPrefillNote: string;
  batchResetDefaultsBtn: string;
  offlineSaveHint: string;

  errPayerRequired: string;
  errActorProfileRequired: string;
  errDescriptionRequired: string;
  errDescriptionTooLong: string;
  errDateInvalid: string;
  errAmountRequired: string;
  errFxRateInvalid: string;
  errFxBaseAmountInvalid: string;
  errFxUnavailableOffline: string;
  errNoParticipants: string;
  errNegativeSplitInput: string;
  errInvalidSplitInput: string;
  errExactSumMismatch: (enteredFormatted: string, expectedFormatted: string) => string;
  errZeroTotalShares: string;
  errPercentageSumMismatch: (sumText: string) => string;
  errGenericSplitInvalid: string;
  errExpressionByCode: (code: ExpressionErrorCode) => string;
}

const SK_STRINGS: ExpenseFormDictionary = {
  headingCreate: 'Nový výdavok',
  headingEdit: 'Upraviť výdavok',
  noActiveTripNotice: 'Nie je vybraný žiadny aktívny výlet.',
  pinLockReadOnlyTitle: 'Záznam je chránený PIN kódom autora',
  pinLockReadOnlyBody: (creatorName) =>
    `Tento výdavok je chránený PIN kódom (${creatorName}). Upraviť alebo vymazať ho môže iba ${creatorName} alebo správca výletu.`,
  conflictReadOnlyTitle: 'Záznam má nevyriešený konflikt úprav',
  conflictReadOnlyBody:
    'Tento výdavok bol medzičasom upravený aj na inom zariadení. Pred ďalšou úpravou najprv vyberte, ktorú verziu chcete ponechať.',
  conflictOpenModalBtn: 'Vyriešiť konflikt',
  remoteUpdatedTitle: 'Výdavok bol medzitým upravený inde',
  remoteUpdatedBody:
    'Niekto medzitým uložil novšiu verziu tohto výdavku. Vaše rozpracované zmeny ostali zachované — môžete načítať najnovšiu verziu alebo pri uložení porovnať rozdiely.',
  reloadLatestBtn: 'Načítať najnovšiu verziu',

  payerLabel: 'Platil (meno)',
  descriptionLabel: 'Za čo (účel)',
  descriptionPlaceholder: 'napr. Skipass, Večera, Benzín',
  amountLabel: 'Suma',
  amountPlaceholder: 'napr. 54,50 alebo 20+15,50*2',
  currencyLabel: 'Mena',
  mathBarAriaLabel: 'Kalkulačka pre sumu',
  mathTargetMainHint: 'Vkladá operátory do hlavnej sumy',
  mathTargetSplitHint: (memberName) => `Vkladá operátory do sumy pre: ${memberName}`,
  mathTargetFxBaseHint: 'Vkladá operátory do sumy strhnutej z karty',
  dateLabel: 'Dátum',

  fxPanelHeading: (fromCurrency, toCurrency) => `Prepočet meny (${fromCurrency} na ${toCurrency})`,
  fxModeGroupAriaLabel: 'Spôsob prepočtu meny',
  fxModeAutoEcb: 'ECB automaticky',
  fxModeManualRate: 'Vlastný kurz',
  fxModeManualBase: 'Suma strhnutá z karty',
  fxFetchingStatus: 'Načítavam historický kurz ECB…',
  fxAutoReadyLabel: (fromCurrency, rateText, toCurrency, rateDate) =>
    `Kurz ECB (${rateDate}): 1 ${fromCurrency} = ${rateText} ${toCurrency}`,
  fxOfflineApproximateNote: (rateDate) =>
    `Ste offline — použitý posledný uložený kurz ECB zo dňa ${rateDate}.`,
  fxOfflineUncachedPrompt:
    'Historický kurz ECB sa nepodarilo načítať (ste offline a táto mena ešte nie je v pamäti). Zadajte vlastný kurz alebo presnú sumu strhnutú z karty.',
  fxManualRateLabel: (fromCurrency, toCurrency) =>
    `Vlastný kurz (1 ${fromCurrency} v ${toCurrency})`,
  fxManualRatePlaceholder: 'napr. 0,2315',
  fxManualBaseLabel: (baseCurrency) => `Presná suma strhnutá z karty (${baseCurrency})`,
  fxManualBasePlaceholder: 'napr. 23,45',
  fxConvertedPreview: (formattedBaseAmount) =>
    `Započítaná suma v mene výletu: ${formattedBaseAmount}`,

  participantsLabel: 'Pre koho (zahrnutí ľudia)',
  selectAllBtn: 'Vybrať všetkých',
  clearAllBtn: 'Zrušiť výber',
  soloBtn: 'Len ja',
  addSubgroupToggleBtn: '+ Nová skupina',
  inlineSubgroupNameLabel: 'Názov novej skupiny (z aktuálne vybraných ľudí)',
  inlineSubgroupNamePlaceholder: 'napr. Auto 2, Apartmán B',
  inlineSubgroupMembersNote: (count) => `Uloží sa s aktuálne zaškrtnutými členmi (${count}).`,
  inlineSubgroupSaveBtn: 'Uložiť skupinu',
  inlineSubgroupCancelBtn: 'Zrušiť',
  inlineSubgroupErrEmptyName: 'Zadajte názov skupiny (1 až 40 znakov).',
  inlineSubgroupErrNoMembers: 'Pred uložením skupiny zaškrtnite aspoň jedného člena.',

  soloIndicatorText:
    'Len ja — neovplyvní skupinovú bilanciu (započíta sa len do môjho osobného nákladu).',

  splitModeGroupAriaLabel: 'Spôsob rozdelenia výdavku',
  splitModeEqual: 'Rovnako',
  splitModeExact: 'Presné sumy',
  splitModeShares: 'Podiely',
  splitModePercentage: 'Percentá',

  splitExactRemainingBalanced: (formattedZero) =>
    `Zostáva rozdeliť: ${formattedZero} (súčet sedí)`,
  splitExactRemainingLeft: (formattedDiff) => `Zostáva rozdeliť: ${formattedDiff}`,
  splitExactRemainingOver: (formattedOver) => `Prekročené o: ${formattedOver}`,
  splitPercentageTotal: (sumText) => `Súčet: ${sumText}\u00A0% / 100\u00A0%`,

  memberSplitInputAriaExact: (memberName, currency) =>
    `Presná suma pre člena ${memberName} (${currency})`,
  memberSplitInputAriaShares: (memberName) => `Počet podielov pre člena ${memberName}`,
  memberSplitInputAriaPercentage: (memberName) => `Percentuálny podiel pre člena ${memberName} (%)`,
  memberUncheckedDash: 'bez podielu',

  saveCreateBtn: 'Uložiť výdavok',
  saveAndNextBtn: 'Uložiť + ďalší',
  saveEditBtn: 'Uložiť zmeny',
  savingBtn: 'Múdrujem…',
  cancelBtn: 'Zrušiť',
  doneBatchBtn: 'Hotovo',
  batchSavedTitle: (description, formattedAmount) =>
    `Uložené: ${description} (${formattedAmount}).`,
  batchSavedPrefillNote: 'Platiteľ, dátum, mena a osoby ostali predvyplnené.',
  batchResetDefaultsBtn: 'Resetovať',
  offlineSaveHint:
    'Ste offline — výdavok sa uloží v zariadení a odošle sa automaticky po pripojení.',

  errPayerRequired: 'Vyberte člena, ktorý výdavok zaplatil.',
  errActorProfileRequired: 'Najprv si vyberte alebo odomknite svoj profil vo výlete.',
  errDescriptionRequired: 'Zadajte účel výdavku (za čo sa platilo).',
  errDescriptionTooLong: 'Účel výdavku môže mať najviac 160 znakov.',
  errDateInvalid: 'Zadajte platný dátum vo formáte RRRR-MM-DD.',
  errAmountRequired: 'Zadajte kladnú sumu výdavku.',
  errFxRateInvalid: 'Zadajte platný výmenný kurz väčší ako 0.',
  errFxBaseAmountInvalid: 'Zadajte platnú kladnú sumu strhnutú z karty.',
  errFxUnavailableOffline:
    'Kurz ECB nie je k dispozícii. Zvoľte Vlastný kurz alebo Suma strhnutá z karty.',
  errNoParticipants: 'Zaškrtnite aspoň jedného zahrnutého človeka.',
  errNegativeSplitInput: 'Záporné sumy alebo podiely pri rozdelení nie sú povolené.',
  errInvalidSplitInput: 'Skontrolujte zadané hodnoty rozdelenia pri jednotlivých členoch.',
  errExactSumMismatch: (enteredFormatted, expectedFormatted) =>
    `Súčet presných súm (${enteredFormatted}) sa musí rovnať celkovej sume výdavku (${expectedFormatted}).`,
  errZeroTotalShares: 'Aspoň jeden zahrnutý člen musí mať podiel väčší ako 0.',
  errPercentageSumMismatch: (sumText) =>
    `Súčet percent je ${sumText}\u00A0%, ale musí byť presne 100\u00A0%.`,
  errGenericSplitInvalid: 'Rozdelenie výdavku nie je platné. Skontrolujte zadané hodnoty.',
  errExpressionByCode: (code) => {
    switch (code) {
      case 'DIVISION_BY_ZERO':
        return 'Delenie nulou nie je povolené.';
      case 'AMBIGUOUS_NUMBER':
        return 'Nepoužívajte viac oddeľovačov v jednom čísle (napr. píšte 1200,50 namiesto 1.200,50).';
      case 'UNMATCHED_PAREN':
        return 'Vo výraze chýba uzatváracia alebo otváracia zátvorka.';
      case 'TRAILING_OPERATOR':
        return 'Výraz je neúplný — doplňte číslo za znamienkom.';
      case 'NON_POSITIVE_AMOUNT':
        return 'Výsledná suma musí byť väčšia ako nula.';
      case 'AMOUNT_TOO_LARGE':
      case 'OVERFLOW':
        return 'Zadaná suma prekračuje maximálny povolený limit.';
      case 'MAX_LENGTH_EXCEEDED':
      case 'MAX_DEPTH_EXCEEDED':
        return 'Výpočet je príliš dlhý alebo má priveľa vnorených zátvoriek.';
      default:
        return 'Neplatný matematický výraz — skontrolujte čísla a znamienka.';
    }
  },
};

const CS_STRINGS: ExpenseFormDictionary = {
  headingCreate: 'Nový výdaj',
  headingEdit: 'Upravit výdaj',
  noActiveTripNotice: 'Není vybrán žádný aktivní výlet.',
  pinLockReadOnlyTitle: 'Záznam je chráněn PIN kódem autora',
  pinLockReadOnlyBody: (creatorName) =>
    `Tento výdaj je chráněn PIN kódem (${creatorName}). Upravit nebo smazat jej může pouze ${creatorName} nebo správce výletu.`,
  conflictReadOnlyTitle: 'Záznam má nevyřešený konflikt úprav',
  conflictReadOnlyBody:
    'Tento výdaj byl mezitím upraven i na jiném zařízení. Před další úpravou nejprve vyberte, kterou verzi chcete ponechat.',
  conflictOpenModalBtn: 'Vyřešit konflikt',
  remoteUpdatedTitle: 'Výdaj byl mezitím upraven jinde',
  remoteUpdatedBody:
    'Někdo mezitím uložil novější verzi tohoto výdaje. Vaše rozpracované změny zůstaly zachovány — můžete načíst nejnovější verzi nebo při uložení porovnat rozdíly.',
  reloadLatestBtn: 'Načíst nejnovější verzi',

  payerLabel: 'Platil (jméno)',
  descriptionLabel: 'Za co (účel)',
  descriptionPlaceholder: 'např. Skipas, Večeře, Benzín',
  amountLabel: 'Částka',
  amountPlaceholder: 'např. 54,50 nebo 20+15,50*2',
  currencyLabel: 'Měna',
  mathBarAriaLabel: 'Kalkulačka pro částku',
  mathTargetMainHint: 'Vkládá operátory do hlavní částky',
  mathTargetSplitHint: (memberName) => `Vkládá operátory do částky pro: ${memberName}`,
  mathTargetFxBaseHint: 'Vkládá operátory do částky stržené z karty',
  dateLabel: 'Datum',

  fxPanelHeading: (fromCurrency, toCurrency) => `Přepočet měny (${fromCurrency} na ${toCurrency})`,
  fxModeGroupAriaLabel: 'Způsob přepočtu měny',
  fxModeAutoEcb: 'ECB automaticky',
  fxModeManualRate: 'Vlastní kurz',
  fxModeManualBase: 'Částka stržená z karty',
  fxFetchingStatus: 'Načítám historický kurz ECB…',
  fxAutoReadyLabel: (fromCurrency, rateText, toCurrency, rateDate) =>
    `Kurz ECB (${rateDate}): 1 ${fromCurrency} = ${rateText} ${toCurrency}`,
  fxOfflineApproximateNote: (rateDate) =>
    `Jste offline — použit poslední uložený kurz ECB ze dne ${rateDate}.`,
  fxOfflineUncachedPrompt:
    'Historický kurz ECB se nepodařilo načíst (jste offline a tato měna ještě není v paměti). Zadejte vlastní kurz nebo přesnou částku strženou z karty.',
  fxManualRateLabel: (fromCurrency, toCurrency) =>
    `Vlastní kurz (1 ${fromCurrency} v ${toCurrency})`,
  fxManualRatePlaceholder: 'např. 0,2315',
  fxManualBaseLabel: (baseCurrency) => `Přesná částka stržená z karty (${baseCurrency})`,
  fxManualBasePlaceholder: 'např. 23,45',
  fxConvertedPreview: (formattedBaseAmount) =>
    `Započítaná částka v měně výletu: ${formattedBaseAmount}`,

  participantsLabel: 'Pro koho (zahrnutí lidé)',
  selectAllBtn: 'Vybrat všechny',
  clearAllBtn: 'Zrušit výběr',
  soloBtn: 'Jen já',
  addSubgroupToggleBtn: '+ Nová skupina',
  inlineSubgroupNameLabel: 'Název nové skupiny (z aktuálně vybraných lidí)',
  inlineSubgroupNamePlaceholder: 'např. Auto 2, Apartmán B',
  inlineSubgroupMembersNote: (count) => `Uloží se s aktuálně zaškrtnutými členy (${count}).`,
  inlineSubgroupSaveBtn: 'Uložit skupinu',
  inlineSubgroupCancelBtn: 'Zrušit',
  inlineSubgroupErrEmptyName: 'Zadejte název skupiny (1 až 40 znaků).',
  inlineSubgroupErrNoMembers: 'Před uložením skupiny zaškrtněte alespoň jednoho člena.',

  soloIndicatorText:
    'Jen já — neovlivní skupinovou bilanci (započítá se jen do mého osobního nákladu).',

  splitModeGroupAriaLabel: 'Způsob rozdělení výdaje',
  splitModeEqual: 'Rovnoměrně',
  splitModeExact: 'Přesné částky',
  splitModeShares: 'Podíly',
  splitModePercentage: 'Procenta',

  splitExactRemainingBalanced: (formattedZero) =>
    `Zbývá rozdělit: ${formattedZero} (součet sedí)`,
  splitExactRemainingLeft: (formattedDiff) => `Zbývá rozdělit: ${formattedDiff}`,
  splitExactRemainingOver: (formattedOver) => `Překročeno o: ${formattedOver}`,
  splitPercentageTotal: (sumText) => `Součet: ${sumText}\u00A0% / 100\u00A0%`,

  memberSplitInputAriaExact: (memberName, currency) =>
    `Přesná částka pro člena ${memberName} (${currency})`,
  memberSplitInputAriaShares: (memberName) => `Počet podílů pro člena ${memberName}`,
  memberSplitInputAriaPercentage: (memberName) => `Procentní podíl pro člena ${memberName} (%)`,
  memberUncheckedDash: 'bez podílu',

  saveCreateBtn: 'Uložit výdaj',
  saveAndNextBtn: 'Uložit + další',
  saveEditBtn: 'Uložit změny',
  savingBtn: 'Ukládám…',
  cancelBtn: 'Zrušit',
  doneBatchBtn: 'Hotovo',
  batchSavedTitle: (description, formattedAmount) =>
    `Uloženo: ${description} (${formattedAmount}).`,
  batchSavedPrefillNote: 'Plátce, datum, měna a osoby zůstaly předvyplněné.',
  batchResetDefaultsBtn: 'Resetovat',
  offlineSaveHint:
    'Jste offline — výdaj se uloží v zařízení a odešle se automaticky po připojení.',

  errPayerRequired: 'Vyberte člena, který výdaj zaplatil.',
  errActorProfileRequired: 'Nejprve si vyberte nebo odemkněte svůj profil ve výletu.',
  errDescriptionRequired: 'Zadejte účel výdaje (za co se platilo).',
  errDescriptionTooLong: 'Účel výdaje může mít nejvýše 160 znaků.',
  errDateInvalid: 'Zadejte platné datum ve formátu RRRR-MM-DD.',
  errAmountRequired: 'Zadejte kladnou částku výdaje.',
  errFxRateInvalid: 'Zadejte platný směnný kurz větší než 0.',
  errFxBaseAmountInvalid: 'Zadejte platnou kladnou částku strženou z karty.',
  errFxUnavailableOffline:
    'Kurz ECB není k dispozici. Zvolte Vlastní kurz nebo Částka stržená z karty.',
  errNoParticipants: 'Zaškrtněte alespoň jednoho zahrnutého člověka.',
  errNegativeSplitInput: 'Záporné částky nebo podíly při rozdělení nejsou povoleny.',
  errInvalidSplitInput: 'Zkontrolujte zadané hodnoty rozdělení u jednotlivých členů.',
  errExactSumMismatch: (enteredFormatted, expectedFormatted) =>
    `Součet přesných částek (${enteredFormatted}) se musí rovnat celkové částce výdaje (${expectedFormatted}).`,
  errZeroTotalShares: 'Alespoň jeden zahrnutý člen musí mít podíl větší než 0.',
  errPercentageSumMismatch: (sumText) =>
    `Součet procent je ${sumText}\u00A0%, ale musí být přesně 100\u00A0%.`,
  errGenericSplitInvalid: 'Rozdělení výdaje není platné. Zkontrolujte zadané hodnoty.',
  errExpressionByCode: (code) => {
    switch (code) {
      case 'DIVISION_BY_ZERO':
        return 'Dělení nulou není povoleno.';
      case 'AMBIGUOUS_NUMBER':
        return 'Nepoužívejte více oddělovačů v jednom čísle (např. pište 1200,50 místo 1.200,50).';
      case 'UNMATCHED_PAREN':
        return 'Ve výrazu chybí uzavírací nebo otevírací závorka.';
      case 'TRAILING_OPERATOR':
        return 'Výraz je neúplný — doplňte číslo za znaménkem.';
      case 'NON_POSITIVE_AMOUNT':
        return 'Výsledná částka musí být větší než nula.';
      case 'AMOUNT_TOO_LARGE':
      case 'OVERFLOW':
        return 'Zadaná částka překračuje maximální povolený limit.';
      case 'MAX_LENGTH_EXCEEDED':
      case 'MAX_DEPTH_EXCEEDED':
        return 'Výpočet je příliš dlouhý nebo má příliš mnoho vnořených závorek.';
      default:
        return 'Neplatný matematický výraz — zkontrolujte čísla a znaménka.';
    }
  },
};

const EN_STRINGS: ExpenseFormDictionary = {
  headingCreate: 'New expense',
  headingEdit: 'Edit expense',
  noActiveTripNotice: 'No active trip is currently selected.',
  pinLockReadOnlyTitle: 'Entry protected by creator PIN',
  pinLockReadOnlyBody: (creatorName) =>
    `This expense was created by ${creatorName}, whose profile has PIN entry protection enabled. Only the profile owner or a trip admin can edit or delete it.`,
  conflictReadOnlyTitle: 'This expense has an unresolved sync conflict',
  conflictReadOnlyBody:
    'This expense was modified on another device at the same time. Choose which version to keep before saving new edits.',
  conflictOpenModalBtn: 'Resolve conflict',
  remoteUpdatedTitle: 'This expense was updated elsewhere',
  remoteUpdatedBody:
    'A newer version of this expense was saved elsewhere. Your edits are still here — reload the latest version, or save to compare differences.',
  reloadLatestBtn: 'Reload latest',

  payerLabel: 'Paid by',
  descriptionLabel: 'Purpose (what for)',
  descriptionPlaceholder: 'e.g. Ski pass, Dinner, Fuel',
  amountLabel: 'Amount',
  amountPlaceholder: 'e.g. 54.50 or 20+15.50*2',
  currencyLabel: 'Currency',
  mathBarAriaLabel: 'Amount math operators',
  mathTargetMainHint: 'Inserts operators into the main amount',
  mathTargetSplitHint: (memberName) => `Inserts operators into exact share for: ${memberName}`,
  mathTargetFxBaseHint: 'Inserts operators into charged card amount',
  dateLabel: 'Date',

  fxPanelHeading: (fromCurrency, toCurrency) => `Currency conversion (${fromCurrency} to ${toCurrency})`,
  fxModeGroupAriaLabel: 'Currency conversion mode',
  fxModeAutoEcb: 'ECB automatic',
  fxModeManualRate: 'Custom rate',
  fxModeManualBase: 'Charged card amount',
  fxFetchingStatus: 'Fetching historical ECB exchange rate…',
  fxAutoReadyLabel: (fromCurrency, rateText, toCurrency, rateDate) =>
    `ECB rate (${rateDate}): 1 ${fromCurrency} = ${rateText} ${toCurrency}`,
  fxOfflineApproximateNote: (rateDate) =>
    `Offline — using last saved ECB rate from ${rateDate}.`,
  fxOfflineUncachedPrompt:
    'Historical ECB rate could not be loaded (offline and no cached rate for this pair yet). Enter a custom rate or the exact card charge amount.',
  fxManualRateLabel: (fromCurrency, toCurrency) =>
    `Custom rate (1 ${fromCurrency} in ${toCurrency})`,
  fxManualRatePlaceholder: 'e.g. 0.2315',
  fxManualBaseLabel: (baseCurrency) => `Exact amount charged on card (${baseCurrency})`,
  fxManualBasePlaceholder: 'e.g. 23.45',
  fxConvertedPreview: (formattedBaseAmount) =>
    `Converted amount in trip currency: ${formattedBaseAmount}`,

  participantsLabel: 'Included people',
  selectAllBtn: 'Select all',
  clearAllBtn: 'Clear all',
  soloBtn: 'Just me',
  addSubgroupToggleBtn: '+ New group',
  inlineSubgroupNameLabel: 'New group name (from currently checked people)',
  inlineSubgroupNamePlaceholder: 'e.g. Car 2, Apartment B',
  inlineSubgroupMembersNote: (count) => `Saves with currently checked members (${count}).`,
  inlineSubgroupSaveBtn: 'Save group',
  inlineSubgroupCancelBtn: 'Cancel',
  inlineSubgroupErrEmptyName: 'Enter a group name (1 to 40 characters).',
  inlineSubgroupErrNoMembers: 'Check at least one member before saving a group.',

  soloIndicatorText:
    'Just me — does not affect group balances (counted only in my personal trip cost).',

  splitModeGroupAriaLabel: 'Expense split mode',
  splitModeEqual: 'Equal',
  splitModeExact: 'Exact',
  splitModeShares: 'Shares',
  splitModePercentage: 'Percent',

  splitExactRemainingBalanced: (formattedZero) =>
    `Remaining to allocate: ${formattedZero} (balanced)`,
  splitExactRemainingLeft: (formattedDiff) => `Remaining to allocate: ${formattedDiff}`,
  splitExactRemainingOver: (formattedOver) => `Over-allocated by: ${formattedOver}`,
  splitPercentageTotal: (sumText) => `Total: ${sumText}% / 100%`,

  memberSplitInputAriaExact: (memberName, currency) =>
    `Exact amount for ${memberName} (${currency})`,
  memberSplitInputAriaShares: (memberName) => `Share weight for ${memberName}`,
  memberSplitInputAriaPercentage: (memberName) => `Percentage share for ${memberName} (%)`,
  memberUncheckedDash: 'excluded',

  saveCreateBtn: 'Save expense',
  saveAndNextBtn: 'Save + next',
  saveEditBtn: 'Save changes',
  savingBtn: 'Saving…',
  cancelBtn: 'Cancel',
  doneBatchBtn: 'Done',
  batchSavedTitle: (description, formattedAmount) =>
    `Saved: ${description} (${formattedAmount}).`,
  batchSavedPrefillNote: 'Payer, date, currency, and people stayed prefilled.',
  batchResetDefaultsBtn: 'Reset',
  offlineSaveHint:
    'Offline — expense saves on this device and syncs automatically when back online.',

  errPayerRequired: 'Select the member who paid for this expense.',
  errActorProfileRequired: 'Select or unlock your trip profile before saving.',
  errDescriptionRequired: 'Enter a purpose / description for the expense.',
  errDescriptionTooLong: 'Expense description cannot exceed 160 characters.',
  errDateInvalid: 'Enter a valid date formatted as YYYY-MM-DD.',
  errAmountRequired: 'Enter a positive expense amount.',
  errFxRateInvalid: 'Enter a valid exchange rate greater than 0.',
  errFxBaseAmountInvalid: 'Enter a valid positive card charge amount.',
  errFxUnavailableOffline:
    'ECB rate is unavailable offline. Choose Custom rate or Charged card amount.',
  errNoParticipants: 'Check at least one included person.',
  errNegativeSplitInput: 'Negative split amounts or weights are not allowed.',
  errInvalidSplitInput: 'Check the split values entered for included members.',
  errExactSumMismatch: (enteredFormatted, expectedFormatted) =>
    `Exact split amounts (${enteredFormatted}) must add up to the total amount (${expectedFormatted}).`,
  errZeroTotalShares: 'At least one included member must have a share weight greater than 0.',
  errPercentageSumMismatch: (sumText) =>
    `Percentages add up to ${sumText}%, but must equal 100%.`,
  errGenericSplitInvalid: 'Invalid expense split. Please check the entered values.',
  errExpressionByCode: (code) => {
    switch (code) {
      case 'DIVISION_BY_ZERO':
        return 'Division by zero is not allowed.';
      case 'AMBIGUOUS_NUMBER':
        return 'Do not mix multiple separators in one number (write e.g. 1200.50 instead of 1,200.50).';
      case 'UNMATCHED_PAREN':
        return 'Unmatched opening or closing parenthesis in expression.';
      case 'TRAILING_OPERATOR':
        return 'Incomplete expression — enter a number after the operator.';
      case 'NON_POSITIVE_AMOUNT':
        return 'Evaluated amount must be greater than zero.';
      case 'AMOUNT_TOO_LARGE':
      case 'OVERFLOW':
        return 'Entered amount exceeds the maximum allowed limit.';
      case 'MAX_LENGTH_EXCEEDED':
      case 'MAX_DEPTH_EXCEEDED':
        return 'Expression is too long or has too many nested parentheses.';
      default:
        return 'Invalid math expression — check numbers and operators.';
    }
  },
};

export const EXPENSE_FORM_STRINGS: Record<Locale, ExpenseFormDictionary> = {
  sk: SK_STRINGS,
  cs: CS_STRINGS,
  en: EN_STRINGS,
};

export function getExpenseFormStrings(locale: Locale): ExpenseFormDictionary {
  return EXPENSE_FORM_STRINGS[locale] ?? SK_STRINGS;
}
