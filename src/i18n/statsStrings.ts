/**
 * src/i18n/statsStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for Phase 4 "Štatistiky pre fajnšmekrov" / Expert Statistics (`StatsView.tsx`).
 * Zero decorative emojis and zero internal/banking jargon.
 */

import type { Locale } from '../domain/types';

export interface StatsDictionary {
  heading: string;
  subheading: string;
  noActiveTripNotice: string;

  emptyTitle: string;
  emptyBody: string;
  emptyAddExpenseCta: string;
  onlySoloExcludedNotice: string;

  controlsAriaLabel: string;
  perspectiveLabel: string;
  meSuffix: string;
  archivedSuffix: string;

  includeSoloLabel: string;
  includeSoloHintOn: string;
  includeSoloHintOff: string;
  switchStateOn: string;
  switchStateOff: string;

  kpiSectionAriaLabel: string;
  kpiNoneDash: string;

  kpiGroupSpendTitle: string;
  kpiGroupSpendDailyAvg: (formattedAvg: string, activeDays: number) => string;
  kpiGroupSpendWithSoloNote: (formattedIncludedTotal: string) => string;

  kpiMyCostTitle: (memberName: string, isMe: boolean) => string;
  kpiMyCostBreakdown: (sharedFmt: string, soloFmt: string, includeSolo: boolean) => string;
  kpiMyCostDailyAvg: (formattedAvg: string) => string;

  kpiTopPayerTitle: string;
  kpiTopPayerDetail: (formattedAmount: string, formattedPercent: string) => string;
  kpiTopPayerEmptyHint: string;

  kpiHighestConsumerTitle: string;
  kpiHighestConsumerAmount: (formattedSpent: string) => string;
  kpiLargestExpenseLine: (description: string, formattedAmount: string) => string;
  kpiHighestConsumerEmptyHint: string;

  paidVsSpentHeading: string;
  paidVsSpentDesc: string;
  paidLabel: string;
  spentLabel: string;
  spentSharedAndSoloDetail: (sharedFmt: string, soloFmt: string) => string;

  dailyTimelineHeading: string;
  dailyTimelineDesc: (memberName: string, isMe: boolean) => string;
  dailyGroupSpendLabel: string;
  dailyMyShareLabel: (memberName: string, isMe: boolean) => string;
  dailyExpenseCountLabel: (count: number) => string;

  topExpensesSectionAriaLabel: string;
  topExpensesHeading: string;
  topExpensesDesc: string;
  payerSharesHeading: string;
  payerSharesDesc: string;
  paidByPrefix: string;
  soloBadge: string;
  shareOfTotalSuffix: string;
}

function pluralizeSkDays(days: number): string {
  if (days === 1) return 'aktívny deň';
  if (days >= 2 && days <= 4) return 'aktívne dni';
  return 'aktívnych dní';
}

function pluralizeCsDays(days: number): string {
  if (days === 1) return 'aktivní den';
  if (days >= 2 && days <= 4) return 'aktivní dny';
  return 'aktivních dní';
}

function pluralizeSkItems(count: number): string {
  if (count === 1) return '1 položka';
  if (count >= 2 && count <= 4) return `${count} položky`;
  return `${count} položiek`;
}

function pluralizeCsItems(count: number): string {
  if (count === 1) return '1 položka';
  if (count >= 2 && count <= 4) return `${count} položky`;
  return `${count} položek`;
}

const SK_STATS_STRINGS: StatsDictionary = {
  heading: 'Štatistiky výletu',
  subheading: 'Prehľad skupinových aj osobných výdavkov bez vyrovnávacích prevodov',
  noActiveTripNotice: 'Nie je vybraný žiadny aktívny výlet.',

  emptyTitle: 'Zatiaľ žiadne výdavky na štatistiku',
  emptyBody:
    'Pridajte prvý výdavok výletu a okamžite tu uvidíte denný priemer, Bankára výletu aj porovnanie nákladov jednotlivých členov.',
  emptyAddExpenseCta: '+ Pridať výdavok',
  onlySoloExcludedNotice:
    'V tomto výlete sú zatiaľ len osobné výdavky (Len ja). Zapnite prepínač osobných výdavkov vyššie pre zobrazenie grafov.',

  controlsAriaLabel: 'Nastavenia zobrazenia štatistík',
  perspectiveLabel: 'Pohľad člena',
  meSuffix: 'ja',
  archivedSuffix: 'v archíve',

  includeSoloLabel: 'Zahrnúť osobné výdavky (Len ja)',
  includeSoloHintOn: 'Osobné položky sú započítané v náklade a grafoch',
  includeSoloHintOff: 'Zobrazené iba spoločné skupinové výdavky',
  switchStateOn: 'Zapnuté',
  switchStateOff: 'Vypnuté',

  kpiSectionAriaLabel: 'Hlavné ukazovatele výletu',
  kpiNoneDash: '—',

  kpiGroupSpendTitle: 'Spoločné výdavky skupiny',
  kpiGroupSpendDailyAvg: (formattedAvg, activeDays) =>
    `Denný priemer: ${formattedAvg} (${activeDays} ${pluralizeSkDays(activeDays)})`,
  kpiGroupSpendWithSoloNote: (formattedIncludedTotal) =>
    `Spolu s osobnými položkami: ${formattedIncludedTotal}`,

  kpiMyCostTitle: (memberName, isMe) =>
    isMe ? 'Môj celkový náklad' : `Celkový náklad: ${memberName}`,
  kpiMyCostBreakdown: (sharedFmt, soloFmt, includeSolo) =>
    includeSolo
      ? `Spoločné: ${sharedFmt} · Len ja: ${soloFmt}`
      : `Spoločné: ${sharedFmt} (Len ja nezapočítané)`,
  kpiMyCostDailyAvg: (formattedAvg) => `Denný priemer: ${formattedAvg}`,

  kpiTopPayerTitle: 'Bankár výletu',
  kpiTopPayerDetail: (formattedAmount, formattedPercent) =>
    `Zaplatené ${formattedAmount} (${formattedPercent} platieb)`,
  kpiTopPayerEmptyHint: 'Zatiaľ žiadne zaplatené výdavky',

  kpiHighestConsumerTitle: 'Najväčšia spotreba',
  kpiHighestConsumerAmount: (formattedSpent) => ` Osobný náklad: ${formattedSpent}`.trim(),
  kpiLargestExpenseLine: (description, formattedAmount) =>
    `Najväčší výdavok: ${description} (${formattedAmount})`,
  kpiHighestConsumerEmptyHint: 'Zatiaľ žiadne zahrnuté položky',

  paidVsSpentHeading: 'Zaplatené z vrecka vs. osobný náklad',
  paidVsSpentDesc:
    'Porovnanie súm, ktoré člen reálne zaplatil za nákupy, voči jeho skutočnej spotrebe',
  paidLabel: 'Zaplatené',
  spentLabel: 'Náklad',
  spentSharedAndSoloDetail: (sharedFmt, soloFmt) => `spoločné ${sharedFmt} + len ja ${soloFmt}`,

  dailyTimelineHeading: 'Denný prehľad výdavkov',
  dailyTimelineDesc: (memberName, isMe) =>
    isMe
      ? 'Výdavky za jednotlivé dni výletu — celková útrata oproti môjmu podielu'
      : `Výdavky za jednotlivé dni výletu — celková útrata oproti podielu člena ${memberName}`,
  dailyGroupSpendLabel: 'Skupina spolu',
  dailyMyShareLabel: (memberName, isMe) => (isMe ? 'Môj podiel' : `Podiel (${memberName})`),
  dailyExpenseCountLabel: pluralizeSkItems,

  topExpensesSectionAriaLabel: 'Najväčšie výdavky a podiel platiteľov',
  topExpensesHeading: 'Najväčšie položky výletu',
  topExpensesDesc: 'Top 5 najvyšších výdavkov zoradených podľa prepočítanej sumy',
  payerSharesHeading: 'Podiel platiteľov na výdavkoch',
  payerSharesDesc: 'Kto koľko peňazí reálne vytiahol z karty alebo peňaženky',
  paidByPrefix: 'Platil',
  soloBadge: 'Len ja',
  shareOfTotalSuffix: 'z celku',
};

const CS_STATS_STRINGS: StatsDictionary = {
  heading: 'Statistiky výletu',
  subheading: 'Přehled skupinových i osobních výdajů bez vyrovnávacích převodů',
  noActiveTripNotice: 'Není vybrán žádný aktivní výlet.',

  emptyTitle: 'Zatím žádné výdaje ke statistice',
  emptyBody:
    'Přidejte první výdaj výletu a okamžitě zde uvidíte denní průměr, Bankéře výletu i porovnání nákladů jednotlivých členů.',
  emptyAddExpenseCta: '+ Přidat výdaj',
  onlySoloExcludedNotice:
    'V tomto výletu jsou zatím jen osobní výdaje (Jen já). Zapněte přepínač osobních výdajů výše pro zobrazení grafů.',

  controlsAriaLabel: 'Nastavení zobrazení statistik',
  perspectiveLabel: 'Pohled člena',
  meSuffix: 'já',
  archivedSuffix: 'v archivu',

  includeSoloLabel: 'Zahrnout osobní výdaje (Jen já)',
  includeSoloHintOn: 'Osobní položky jsou započítány v nákladu a grafech',
  includeSoloHintOff: 'Zobrazeny pouze společné skupinové výdaje',
  switchStateOn: 'Zapnuto',
  switchStateOff: 'Vypnuto',

  kpiSectionAriaLabel: 'Hlavní ukazatele výletu',
  kpiNoneDash: '—',

  kpiGroupSpendTitle: 'Společné výdaje skupiny',
  kpiGroupSpendDailyAvg: (formattedAvg, activeDays) =>
    `Denní průměr: ${formattedAvg} (${activeDays} ${pluralizeCsDays(activeDays)})`,
  kpiGroupSpendWithSoloNote: (formattedIncludedTotal) =>
    `Celkem s osobními položkami: ${formattedIncludedTotal}`,

  kpiMyCostTitle: (memberName, isMe) =>
    isMe ? 'Můj celkový náklad' : `Celkový náklad: ${memberName}`,
  kpiMyCostBreakdown: (sharedFmt, soloFmt, includeSolo) =>
    includeSolo
      ? `Společné: ${sharedFmt} · Jen já: ${soloFmt}`
      : `Společné: ${sharedFmt} (Jen já nezapočítáno)`,
  kpiMyCostDailyAvg: (formattedAvg) => `Denní průměr: ${formattedAvg}`,

  kpiTopPayerTitle: 'Bankéř výletu',
  kpiTopPayerDetail: (formattedAmount, formattedPercent) =>
    `Zaplaceno ${formattedAmount} (${formattedPercent} plateb)`,
  kpiTopPayerEmptyHint: 'Zatím žádné zaplacené výdaje',

  kpiHighestConsumerTitle: 'Největší spotřeba',
  kpiHighestConsumerAmount: (formattedSpent) => `Osobní náklad: ${formattedSpent}`,
  kpiLargestExpenseLine: (description, formattedAmount) =>
    `Největší výdaj: ${description} (${formattedAmount})`,
  kpiHighestConsumerEmptyHint: 'Zatím žádné zahrnuté položky',

  paidVsSpentHeading: 'Zaplaceno z kapsy vs. osobní náklad',
  paidVsSpentDesc:
    'Porovnání částek, které člen reálně zaplatil za nákupy, vůči jeho skutečné spotřebě',
  paidLabel: 'Zaplaceno',
  spentLabel: 'Náklad',
  spentSharedAndSoloDetail: (sharedFmt, soloFmt) => `společné ${sharedFmt} + jen já ${soloFmt}`,

  dailyTimelineHeading: 'Denní přehled výdajů',
  dailyTimelineDesc: (memberName, isMe) =>
    isMe
      ? 'Výdaje za jednotlivé dny výletu — celková útrata oproti mému podílu'
      : `Výdaje za jednotlivé dny výletu — celková útrata oproti podílu člena ${memberName}`,
  dailyGroupSpendLabel: 'Skupina celkem',
  dailyMyShareLabel: (memberName, isMe) => (isMe ? 'Můj podíl' : `Podíl (${memberName})`),
  dailyExpenseCountLabel: pluralizeCsItems,

  topExpensesSectionAriaLabel: 'Největší výdaje a podíl plátců',
  topExpensesHeading: 'Největší položky výletu',
  topExpensesDesc: 'Top 5 nejvyšších výdajů seřazených podle přepočtené částky',
  payerSharesHeading: 'Podíl plátců na výdajích',
  payerSharesDesc: 'Kdo kolik peněz reálně vytáhl z karty nebo peněženky',
  paidByPrefix: 'Platil',
  soloBadge: 'Jen já',
  shareOfTotalSuffix: 'z celku',
};

const EN_STATS_STRINGS: StatsDictionary = {
  heading: 'Trip Statistics',
  subheading: 'Shared and personal trip spending breakdown, excluding settlement transfers',
  noActiveTripNotice: 'No active trip selected.',

  emptyTitle: 'No expenses to analyze yet',
  emptyBody:
    'Add your first trip expense to see daily spending averages, the Trip Banker, and per-member cost comparisons.',
  emptyAddExpenseCta: '+ Add Expense',
  onlySoloExcludedNotice:
    'This trip currently only contains personal (Just me) expenses. Turn on the personal expenses switch above to view charts.',

  controlsAriaLabel: 'Statistics display controls',
  perspectiveLabel: 'Member perspective',
  meSuffix: 'me',
  archivedSuffix: 'archived',

  includeSoloLabel: 'Include personal expenses (Just me)',
  includeSoloHintOn: 'Personal solo items are included in totals and charts',
  includeSoloHintOff: 'Showing shared group expenses only',
  switchStateOn: 'On',
  switchStateOff: 'Off',

  kpiSectionAriaLabel: 'Key trip metrics',
  kpiNoneDash: '—',

  kpiGroupSpendTitle: 'Total Shared Group Spend',
  kpiGroupSpendDailyAvg: (formattedAvg, activeDays) =>
    `Daily avg: ${formattedAvg} (${activeDays} active ${activeDays === 1 ? 'day' : 'days'})`,
  kpiGroupSpendWithSoloNote: (formattedIncludedTotal) =>
    `Including personal items: ${formattedIncludedTotal}`,

  kpiMyCostTitle: (memberName, isMe) =>
    isMe ? 'My Total Cost' : `Total Cost: ${memberName}`,
  kpiMyCostBreakdown: (sharedFmt, soloFmt, includeSolo) =>
    includeSolo
      ? `Shared: ${sharedFmt} · Solo: ${soloFmt}`
      : `Shared: ${sharedFmt} (Solo excluded)`,
  kpiMyCostDailyAvg: (formattedAvg) => `Daily avg: ${formattedAvg}`,

  kpiTopPayerTitle: 'Trip Banker',
  kpiTopPayerDetail: (formattedAmount, formattedPercent) =>
    `Fronted ${formattedAmount} (${formattedPercent} of payments)`,
  kpiTopPayerEmptyHint: 'No paid expenses yet',

  kpiHighestConsumerTitle: 'Highest Consumption',
  kpiHighestConsumerAmount: (formattedSpent) => `Spent: ${formattedSpent}`,
  kpiLargestExpenseLine: (description, formattedAmount) =>
    `Largest expense: ${description} (${formattedAmount})`,
  kpiHighestConsumerEmptyHint: 'No included items yet',

  paidVsSpentHeading: 'Paid Out-of-Pocket vs. Personal Cost',
  paidVsSpentDesc:
    'Out-of-pocket payments fronted at checkout compared against actual personal consumption',
  paidLabel: 'Paid',
  spentLabel: 'Spent',
  spentSharedAndSoloDetail: (sharedFmt, soloFmt) => `shared ${sharedFmt} + solo ${soloFmt}`,

  dailyTimelineHeading: 'Daily Spending Timeline',
  dailyTimelineDesc: (memberName, isMe) =>
    isMe
      ? 'Chronological daily spending — Group Spend compared with My Share'
      : `Chronological daily spending — Group Spend compared with ${memberName}'s Share`,
  dailyGroupSpendLabel: 'Group Spend',
  dailyMyShareLabel: (memberName, isMe) => (isMe ? 'My Share' : `${memberName}'s Share`),
  dailyExpenseCountLabel: (count) => (count === 1 ? '1 item' : `${count} items`),

  topExpensesSectionAriaLabel: 'Top largest expenses and payer share',
  topExpensesHeading: 'Top Largest Expenses',
  topExpensesDesc: 'Top 5 largest trip expenses ranked by converted base amount',
  payerSharesHeading: 'Payer Share',
  payerSharesDesc: 'Share of out-of-pocket payments fronted by each member',
  paidByPrefix: 'Paid by',
  soloBadge: 'Solo',
  shareOfTotalSuffix: 'of total',
};

export const STATS_STRINGS: Record<Locale, StatsDictionary> = {
  sk: SK_STATS_STRINGS,
  cs: CS_STATS_STRINGS,
  en: EN_STATS_STRINGS,
};

export function getStatsStrings(locale: Locale): StatsDictionary {
  return STATS_STRINGS[locale] ?? SK_STATS_STRINGS;
}
