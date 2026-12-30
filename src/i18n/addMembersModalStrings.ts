/**
 * src/i18n/addMembersModalStrings.ts
 *
 * Canonical SK / CS / EN localization for the shared batched `AddTripMembersModal`,
 * Expense Form add-member triggers, participant-cap errors, and Trip Members trigger.
 * Follows strict `vykanie` in SK/CS, unified `člen` / `member` terminology,
 * grammatical accusative plurals, and gender-neutral status notices.
 */
import type { Locale } from '../domain/types';

export interface AddMembersModalStrings {
  modalTitle: string;
  modalSubtitleExpense: string;
  modalSubtitleTripSettings: string;
  namesInputLabel: string;
  namesInputHint: string;
  namesInputPlaceholder: string;
  existingRosterHeading: (count: number) => string;
  showMoreMembersBtn: (remaining: number) => string;
  showLessMembersBtn: string;
  chipAlreadyInTripExpense: string;
  chipAlreadyInTripSettings: string;
  chipDuplicateInput: string;
  chipTooLong: string;
  tooLongWarning: (count: number) => string;
  includeInExpenseLabel: string;
  setAsPayerLabel: (name: string) => string;
  participantCapIncludeBlockedWarning: (cap: number) => string;
  participantCapLocalOnlyBlockedWarning: (cap: number) => string;
  expenseParticipantCapError: (selectedCount: number, cap: number) => string;
  capReachedWarning: string;
  capExceededWarning: (remainingSlots: number, requestedNew: number) => string;
  offlineTitle: string;
  offlineBodyTripSettings: string;
  offlineBodyExpense: string;
  largeBatchConfirmTitle: (count: number) => string;
  largeBatchConfirmBody: string;
  largeBatchConfirmBtn: (count: number) => string;
  largeBatchEditListBtn: string;
  submitBtn: (count: number) => string;
  submitUseExistingBtn: string;
  submitBusyLabel: string;
  cancelBtn: string;
  closeModalAriaLabel: string;
  triggerExpenseParticipantsBtn: string;
  triggerExpensePayerBtn: string;
  triggerTripSettingsBtn: string;
  tripSettingsHelperNote: string;
  archivedMemberSuffix: string;
  successAddedTripOnlyNotice: (names: string) => string;
  successAddedIncludedNotice: (names: string) => string;
  successAddedMixedNotice: (added: string, matched: string) => string;
  successMatchedOnlyNotice: (names: string, count: number) => string;
  successPayerSetNotice: (name: string) => string;
  zeroShareExactHint: (names: string) => string;
  zeroSharePercentageHint: (names: string) => string;
  dismissNoticeAriaLabel: string;
  submitErrorFallback: string;
}

export const ADD_MEMBERS_MODAL_STRINGS: Record<Locale, AddMembersModalStrings> = {
  sk: {
    modalTitle: 'Pridať členov do výletu',
    modalSubtitleExpense:
      'Môžete pridať jedného alebo viacerých členov naraz — profil si neskôr prevezmú cez pozývací odkaz.',
    modalSubtitleTripSettings:
      'Pridajte chýbajúcich členov naraz — profil si neskôr prevezmú cez pozývací odkaz.',
    namesInputLabel: 'Mená nových členov',
    namesInputHint: 'Zadajte jedno alebo viac mien oddelených čiarkou alebo novým riadkom.',
    namesInputPlaceholder: 'napr. Lucia, Martin, Petra',
    existingRosterHeading: (count) => `Členovia výletu (${count})`,
    showMoreMembersBtn: (remaining) =>
      remaining === 1
        ? '+1 ďalší'
        : remaining >= 2 && remaining <= 4
          ? `+${remaining} ďalší`
          : `+${remaining} ďalších`,
    showLessMembersBtn: 'Zobraziť menej',
    chipAlreadyInTripExpense: 'už v zozname',
    chipAlreadyInTripSettings: 'už v zozname',
    chipDuplicateInput: 'zadané viackrát',
    chipTooLong: 'príliš dlhé (max. 40 znakov)',
    tooLongWarning: (count) =>
      count === 1
        ? '1 meno je príliš dlhé — skráťte ho najviac na 40 znakov.'
        : count >= 2 && count <= 4
          ? `${count} mená sú príliš dlhé — skráťte ich najviac na 40 znakov.`
          : `${count} mien je príliš dlhých — skráťte ich najviac na 40 znakov.`,
    includeInExpenseLabel: 'Zahrnúť do tohto výdavku',
    setAsPayerLabel: (name) => `Nastaviť ako platiteľa: ${name}`,
    participantCapIncludeBlockedWarning: (cap) =>
      `V tomto režime rozdelenia môže byť vo výdavku najviac ${cap} členov — noví členovia sa pridajú len do výletu.`,
    participantCapLocalOnlyBlockedWarning: (cap) =>
      `V tomto režime rozdelenia môže byť vo výdavku najviac ${cap} členov — ďalších členov už nemožno pridať do tohto výdavku.`,
    expenseParticipantCapError: (selectedCount, cap) =>
      `V tomto režime rozdelenia môže byť vo výdavku najviac ${cap} členov (vybratých: ${selectedCount}). Odznačte niekoľko členov a skúste uložiť znova.`,
    capReachedWarning:
      'Výlet dosiahol maximálny povolený počet členov. Ďalších členov už nie je možné pridať.',
    capExceededWarning: (remainingSlots, requestedNew) =>
      `Voľné miesta vo výlete: ${remainingSlots}. Nové mená: ${requestedNew}. Zatiaľ nebol nikto pridaný — odoberte niektoré mená.`,
    offlineTitle: 'Ste offline',
    offlineBodyTripSettings:
      'Na pridanie nových členov potrebujete internetové pripojenie. Zadané mená tu zostanú.',
    offlineBodyExpense:
      'Na pridanie nových členov potrebujete internetové pripojenie. Zadané mená zostanú v okne, kým výdavok neuložíte. Výdavok môžete uložiť offline pre existujúcich členov a upraviť ho neskôr.',
    largeBatchConfirmTitle: (count) =>
      count === 1 ? 'Pridať 1 člena naraz?' : `Pridať ${count} členov naraz?`,
    largeBatchConfirmBody:
      'Pridaných členov nie je možné neskôr natrvalo vymazať — skontrolujte prosím, či zoznam obsahuje iba mená členov.',
    largeBatchConfirmBtn: (count) =>
      count === 1 ? 'Potvrdiť pridanie 1 člena' : `Potvrdiť pridanie ${count} členov`,
    largeBatchEditListBtn: 'Upraviť zoznam',
    submitBtn: (count) =>
      count <= 0
        ? 'Pridať členov'
        : count === 1
          ? 'Pridať 1 člena'
          : `Pridať ${count} členov`,
    submitUseExistingBtn: 'Použiť vo výdavku',
    submitBusyLabel: 'Pridávam…',
    cancelBtn: 'Zrušiť',
    closeModalAriaLabel: 'Zavrieť okno',
    triggerExpenseParticipantsBtn: 'Pridať členov do výletu',
    triggerExpensePayerBtn: 'Pridať člena',
    triggerTripSettingsBtn: 'Pridať členov do výletu',
    tripSettingsHelperNote:
      'Noví členovia si svoje profily prevezmú neskôr cez pozývací odkaz.',
    archivedMemberSuffix: 'v archíve',
    successAddedTripOnlyNotice: (names) => `Pridané do výletu: ${names}.`,
    successAddedIncludedNotice: (names) => `Pridané do výletu a zahrnuté do výdavku: ${names}.`,
    successAddedMixedNotice: (added, matched) =>
      `Pridané do výletu: ${added}. Už v zozname (bez duplikátu): ${matched}.`,
    successMatchedOnlyNotice: (names, count) =>
      count === 1
        ? `Už v zozname (bez duplikátu): ${names} — použil sa existujúci profil.`
        : `Už v zozname (bez duplikátu): ${names} — použili sa existujúce profily.`,
    successPayerSetNotice: (name) => `Platiteľ nastavený: ${name}.`,
    zeroShareExactHint: (names) =>
      `Zatiaľ s nulovým podielom: ${names}. Doplňte sumu v rozdelení.`,
    zeroSharePercentageHint: (names) =>
      `Zatiaľ s nulovým podielom: ${names}. Doplňte percentá v rozdelení.`,
    dismissNoticeAriaLabel: 'Zavrieť oznámenie',
    submitErrorFallback: 'Členov sa nepodarilo pridať. Skúste to znova o chvíľu.',
  },
  cs: {
    modalTitle: 'Přidat členy do výletu',
    modalSubtitleExpense:
      'Můžete přidat jednoho nebo více členů najednou — profil si později převezmou přes zvací odkaz.',
    modalSubtitleTripSettings:
      'Přidejte chybějící členy najednou — profil si později převezmou přes zvací odkaz.',
    namesInputLabel: 'Jména nových členů',
    namesInputHint: 'Zadejte jedno nebo více jmen oddělených čárkou nebo novým řádkem.',
    namesInputPlaceholder: 'např. Lucie, Martin, Petra',
    existingRosterHeading: (count) => `Členové výletu (${count})`,
    showMoreMembersBtn: (remaining) =>
      remaining === 1
        ? '+1 další'
        : remaining >= 2 && remaining <= 4
          ? `+${remaining} další`
          : `+${remaining} dalších`,
    showLessMembersBtn: 'Zobrazit méně',
    chipAlreadyInTripExpense: 'už v seznamu',
    chipAlreadyInTripSettings: 'už v seznamu',
    chipDuplicateInput: 'zadáno vícekrát',
    chipTooLong: 'příliš dlouhé (max. 40 znaků)',
    tooLongWarning: (count) =>
      count === 1
        ? '1 jméno je příliš dlouhé — zkraťte jej nejvýše na 40 znaků.'
        : count >= 2 && count <= 4
          ? `${count} jména jsou příliš dlouhá — zkraťte je nejvýše na 40 znaků.`
          : `${count} jmen je příliš dlouhých — zkraťte je nejvýše na 40 znaků.`,
    includeInExpenseLabel: 'Zahrnout do tohoto výdaje',
    setAsPayerLabel: (name) => `Nastavit jako plátce: ${name}`,
    participantCapIncludeBlockedWarning: (cap) =>
      `V tomto režimu rozdělení může být ve výdaji nejvýše ${cap} členů — noví členové se přidají jen do výletu.`,
    participantCapLocalOnlyBlockedWarning: (cap) =>
      `V tomto režimu rozdělení může být ve výdaji nejvýše ${cap} členů — další členy už nelze přidat do tohoto výdaje.`,
    expenseParticipantCapError: (selectedCount, cap) =>
      `V tomto režimu rozdělení může být ve výdaji nejvýše ${cap} členů (vybráno: ${selectedCount}). Odznačte několik členů a zkuste uložit znovu.`,
    capReachedWarning:
      'Výlet dosáhl maximálního povoleného počtu členů. Další členy už nelze přidat.',
    capExceededWarning: (remainingSlots, requestedNew) =>
      `Volná místa ve výletu: ${remainingSlots}. Nová jména: ${requestedNew}. Zatím nikdo nebyl přidán — některá jména odeberte.`,
    offlineTitle: 'Jste offline',
    offlineBodyTripSettings:
      'Pro přidání nových členů potřebujete připojení k internetu. Zadaná jména tu zůstanou.',
    offlineBodyExpense:
      'Pro přidání nových členů potřebujete připojení k internetu. Zadaná jména zůstanou v okně, dokud výdaj neuložíte. Výdaj můžete uložit offline pro stávající členy a upravit jej později.',
    largeBatchConfirmTitle: (count) =>
      count === 1
        ? 'Přidat 1 člena najednou?'
        : count >= 2 && count <= 4
          ? `Přidat ${count} členy najednou?`
          : `Přidat ${count} členů najednou?`,
    largeBatchConfirmBody:
      'Přidané členy nelze později trvale smazat — zkontrolujte prosím, že seznam obsahuje pouze jména členů.',
    largeBatchConfirmBtn: (count) =>
      count === 1
        ? 'Potvrdit přidání 1 člena'
        : count >= 2 && count <= 4
          ? `Potvrdit přidání ${count} členů`
          : `Potvrdit přidání ${count} členů`,
    largeBatchEditListBtn: 'Upravit seznam',
    submitBtn: (count) =>
      count <= 0
        ? 'Přidat členy'
        : count === 1
          ? 'Přidat 1 člena'
          : count >= 2 && count <= 4
            ? `Přidat ${count} členy`
            : `Přidat ${count} členů`,
    submitUseExistingBtn: 'Použít ve výdaji',
    submitBusyLabel: 'Přidávám…',
    cancelBtn: 'Zrušit',
    closeModalAriaLabel: 'Zavřít okno',
    triggerExpenseParticipantsBtn: 'Přidat členy do výletu',
    triggerExpensePayerBtn: 'Přidat člena',
    triggerTripSettingsBtn: 'Přidat členy do výletu',
    tripSettingsHelperNote:
      'Noví členové si své profily převezmou později přes zvací odkaz.',
    archivedMemberSuffix: 'v archivu',
    successAddedTripOnlyNotice: (names) => `Přidáno do výletu: ${names}.`,
    successAddedIncludedNotice: (names) => `Přidáno do výletu a zahrnuto do výdaje: ${names}.`,
    successAddedMixedNotice: (added, matched) =>
      `Přidáno do výletu: ${added}. Už v seznamu (bez duplikátu): ${matched}.`,
    successMatchedOnlyNotice: (names, count) =>
      count === 1
        ? `Už v seznamu (bez duplikátu): ${names} — použit stávající profil.`
        : `Už v seznamu (bez duplikátu): ${names} — použity stávající profily.`,
    successPayerSetNotice: (name) => `Plátce nastaven: ${name}.`,
    zeroShareExactHint: (names) =>
      `Zatím s nulovým podílem: ${names}. Doplňte částku v rozdělení.`,
    zeroSharePercentageHint: (names) =>
      `Zatím s nulovým podílem: ${names}. Doplňte procenta v rozdělení.`,
    dismissNoticeAriaLabel: 'Zavřít oznámení',
    submitErrorFallback: 'Členy se nepodařilo přidat. Zkuste to znovu za chvíli.',
  },
  en: {
    modalTitle: 'Add members to trip',
    modalSubtitleExpense:
      'Add one or more members at once — they can claim their profile later via the invite link.',
    modalSubtitleTripSettings:
      'Add missing members at once — they can claim their profile later via the invite link.',
    namesInputLabel: 'New member names',
    namesInputHint: 'Enter one or more names separated by commas or new lines.',
    namesInputPlaceholder: 'e.g. Lucy, Sam, Alex',
    existingRosterHeading: (count) => `Trip members (${count})`,
    showMoreMembersBtn: (remaining) => `+${remaining} more`,
    showLessMembersBtn: 'Show fewer',
    chipAlreadyInTripExpense: 'already in trip',
    chipAlreadyInTripSettings: 'already in trip',
    chipDuplicateInput: 'entered more than once',
    chipTooLong: 'too long (max 40 chars)',
    tooLongWarning: (count) =>
      count === 1
        ? '1 name is too long — shorten it to at most 40 characters.'
        : `${count} names are too long — shorten them to at most 40 characters.`,
    includeInExpenseLabel: 'Include in this expense',
    setAsPayerLabel: (name) => `Set as payer: ${name}`,
    participantCapIncludeBlockedWarning: (cap) =>
      `This split mode supports at most ${cap} members per expense — new members will be added to the trip only.`,
    participantCapLocalOnlyBlockedWarning: (cap) =>
      `This split mode supports at most ${cap} members per expense — no additional members can be added to this expense.`,
    expenseParticipantCapError: (selectedCount, cap) =>
      `This split mode supports at most ${cap} members per expense (currently selected: ${selectedCount}). Uncheck some members and try saving again.`,
    capReachedWarning:
      'This trip has reached the maximum number of members. No more members can be added.',
    capExceededWarning: (remainingSlots, requestedNew) =>
      `Open spots in this trip: ${remainingSlots}. New names: ${requestedNew}. No one has been added yet — remove some names.`,
    offlineTitle: 'You’re offline',
    offlineBodyTripSettings:
      'You need an internet connection to add new members. The names you entered will stay here.',
    offlineBodyExpense:
      'You need an internet connection to add new members. Entered names stay here until you save the expense. You can still save the expense offline for existing members and edit it later.',
    largeBatchConfirmTitle: (count) =>
      count === 1 ? 'Add 1 member at once?' : `Add ${count} members at once?`,
    largeBatchConfirmBody:
      'Added members cannot be permanently deleted later — please double-check that the list contains only member names.',
    largeBatchConfirmBtn: (count) =>
      count === 1 ? 'Confirm adding 1 member' : `Confirm adding ${count} members`,
    largeBatchEditListBtn: 'Edit list',
    submitBtn: (count) =>
      count <= 0 ? 'Add members' : count === 1 ? 'Add 1 member' : `Add ${count} members`,
    submitUseExistingBtn: 'Use in this expense',
    submitBusyLabel: 'Adding…',
    cancelBtn: 'Cancel',
    closeModalAriaLabel: 'Close dialog',
    triggerExpenseParticipantsBtn: 'Add members to trip',
    triggerExpensePayerBtn: 'Add member',
    triggerTripSettingsBtn: 'Add members to trip',
    tripSettingsHelperNote: 'New members can claim their profiles later via the invite link.',
    archivedMemberSuffix: 'archived',
    successAddedTripOnlyNotice: (names) => `Added to trip: ${names}.`,
    successAddedIncludedNotice: (names) => `Added to trip and included in expense: ${names}.`,
    successAddedMixedNotice: (added, matched) =>
      `Added to trip: ${added}. Already on the list (no duplicate): ${matched}.`,
    successMatchedOnlyNotice: (names, count) =>
      count === 1
        ? `Already on the list (no duplicate): ${names} — existing profile selected.`
        : `Already on the list (no duplicate): ${names} — existing profiles selected.`,
    successPayerSetNotice: (name) => `Payer set: ${name}.`,
    zeroShareExactHint: (names) => `No share yet: ${names}. Enter an amount in the split.`,
    zeroSharePercentageHint: (names) => `No share yet: ${names}. Enter a percentage in the split.`,
    dismissNoticeAriaLabel: 'Dismiss notice',
    submitErrorFallback: 'Could not add members. Try again in a moment.',
  },
};

export function getAddMembersModalStrings(locale: Locale): AddMembersModalStrings {
  return ADD_MEMBERS_MODAL_STRINGS[locale] ?? ADD_MEMBERS_MODAL_STRINGS.sk;
}
