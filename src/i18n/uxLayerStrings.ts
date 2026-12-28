/**
 * src/i18n/uxLayerStrings.ts
 *
 * Complete Slovak (`sk`), Czech (`cs`), and English (`en`) localization dictionary
 * for the Option A 2-Layer Settings UX:
 * - `AccountSettingsView.tsx` (`Profil` — Global Profile & App Settings)
 * - `TripGroupView.tsx` (`Výlet` — Per-Trip Setup & Administration)
 *
 * Destination & Identity Glossary (enforced by `designAndI18nGuardrails.test.ts`):
 * - Destination screen & links: `Profil` (`Profil a nastavenia` / `Profil a nastavení` / `Profile & Settings`)
 * - Authentication entity: `používateľský účet` / `uživatelský účet` / `user account`
 * - Per-trip settings: `Výlet › Moje nastavenia` / `Výlet › Moje nastavení` / `Trip › My Settings`
 *
 * Zero decorative emojis and zero non-synthetic PII placeholders.
 */
import type { Locale } from '../domain/types';
import { GLOSSARY } from './glossary';

export interface UxLayerDictionary {
  // AccountSettingsView (`Profil` — Global Profile & App Defaults)
  backToTripBtn: (tripName: string) => string;
  backToTripsHomeBtn: string;
  backToInviteBtn: string;
  accountPageTitle: string;
  accountPageDesc: string;

  defaultProfileHeading: string;
  defaultProfileDesc: string;
  defaultProfileLabel: string;
  defaultProfilePlaceholder: string;
  defaultProfileSaveBtn: string;
  defaultProfileSavedNotice: string;

  globalPaymentsHeading: string;
  globalPaymentsDesc: string;
  saveGlobalPaymentsBtn: string;
  savingGlobalPaymentsBtn: string;
  clearGlobalPaymentsBtn: string;
  globalPaymentsSavedNotice: string;
  globalPaymentsSavedAndSyncedNotice: (updatedCount: number) => string;
  globalPaymentsPreservedCustomNotice: (updatedCount: number, preservedCount: number) => string;
  globalPaymentsSkippedUnprotectedSuffix: (skippedCount: number) => string;
  globalPaymentsClearedNotice: string;
  overwriteCustomTripsBtn: (count: number) => string;
  overwriteCustomTripsConfirmPrompt: (count: number) => string;
  applyingToActiveTripsBtn: string;
  appliedToActiveTripsNotice: (count: number) => string;

  appearanceHeading: string;
  snowSwitchLabel: string;
  snowSwitchDesc: string;
  snowReducedMotionDesc: string;
  snowForcedColorsDesc: string;
  snowNoticeAriaLabel: string;
  snowNoticeBody: (appearanceTitle: string) => string;
  snowNoticeTurnOffBtn: string;
  snowNoticeKeepOnBtn: string;
  snowTurnedOffAnnouncement: string;
  snowKeptOnAnnouncement: string;
  accountSyncSafetyHeading: string;
  deviceSafetyIntroDesc: string;
  authTablistAriaLabel: string;

  // TripGroupView (`Výlet` — Per-Trip Setup & Administration)
  roleAdminBadge: string;
  roleMemberBadge: string;
  currentAdminsLabel: (names: string) => string;

  inviteCardHeading: string;
  inviteCardDesc: string;
  shareInviteBtn: string;
  confirmRotateLinkPrompt: string;
  confirmRotateLinkBtn: string;
  inviteLinkRotatedNotice: string;

  membersCardHeading: string;
  membersCardDesc: (count: number) => string;
  badgeYou: string;
  badgeAdmin: string;
  badgeJoined: string;
  badgeUnjoined: string;
  badgePin: string;
  badgeAccount: string;

  makeAdminBtn: string;
  removeAdminBtn: string;
  unjoinedAdminHint: string;
  guestAdminHint: string;
  confirmSelfDemotePrompt: string;
  confirmSelfDemoteBtn: string;
  adminPromotedNotice: (name: string) => string;
  adminRemovedNotice: (name: string) => string;

  addMemberLabel: string;
  addMemberPlaceholder: string;
  addMemberBtn: string;
  addingMemberBtn: string;
  memberAddedNotice: (name: string) => string;
  memberAddErrorFallback: string;

  advancedAdminSummary: string;
  confirmMergeMembersPrompt: (sourceName: string, targetName: string) => string;
  confirmMergeMembersBtn: string;
  releaseClaimHeading: string;
  releaseClaimDesc: string;
  releaseClaimBtn: string;
  confirmReleaseClaimPrompt: (memberName: string) => string;
  confirmReleaseClaimBtn: string;
  releaseClaimDoneNotice: (memberName: string) => string;

  newSubgroupBtn: string;

  myTripSettingsHeading: string;
  myTripSettingsUnclaimedNotice: string;
  myTripNicknameLabel: string;
  myTripNicknameDesc: string;

  tripProtectionHeading: string;
  tripProtectionGuestLabel: string;
  tripProtectionGuestPinLabel: string;
  tripProtectionAccountLabel: string;
  tripProtectionAccountPinLabel: string;
  tripProtectionGuestDesc: string;
  tripProtectionGuestPinDesc: string;
  tripProtectionAccountDesc: string;
  tripProtectionAccountPinDesc: string;
  tripProtectionTempPinGuestDesc: string;
  tripProtectionUpgradeAccountBtn: string;
  tripLockAccountBtn: string;
  tripLockAccountBusy: string;
  tripLockAccountConfirmLabel: string;
  tripLockAccountConfirmErr: string;
  tripLockAccountSuccess: string;
  tripLockAccountSharedPinNote: string;
  tripLockAccountOwnedByOtherErr: string;
  tripLockAccountDisconnectedErr: string;
  tripIbanLockedTitle: string;
  tripIbanLockedBody: string;
  tripIbanOwnerOnlyBody: string;
  tripIbanJumpToPinBtn: string;
  pinConfirmEvictLabel: string;
  pinConfirmEvictRequiredErr: string;
  pinDisableClearsIbanHint: string;
  pinAccountOwnerNoCurrentPinHint: string;
  pinAccountOwnerUpdateBtn: string;

  tripPaymentsHeading: string;
  tripPaymentsDesc: string;
  tripPaymentsFirstTimeHint: string;
  saveAlsoGlobalCheckboxLabel: string;
  tripPaymentsModeAriaLabel: string;
  tripPaymentsModeGlobal: string;
  tripPaymentsModeCustom: string;
  tripPaymentsGlobalEmptyBody: string;
  tripPaymentsSetupGlobalCta: string;
  tripPaymentsEditGlobalLink: string;
  tripPaymentsSyncedBadge: string;
  tripPaymentsUnsyncedHint: string;
  tripPaymentsCustomStillActiveWarning: string;
  tripPaymentsApplyGlobalBtn: string;
  tripPaymentsOverwriteWithGlobalBtn: string;
  tripPaymentsCustomHint: string;
  tripPaymentsClearForTripBtn: string;
  tripPaymentsAppliedGlobalNotice: string;
  walletAccountRequiredTitle: string;
  walletAccountRequiredBody: string;

  tripMuteHeading: string;
  tripMuteSwitchLabel: string;

  tripAdminCardHeading: string;
  renameTripLabel: string;
  renameTripBtn: string;
  renamingTripBtn: string;
  tripRenamedNotice: string;
  tripSettleSectionHeading: string;
  tripSettleSectionDesc: string;
  confirmSettleUnsettledPrompt: (transferCount: number) => string;
  confirmSettleTripBtn: string;
  tripSettledNotice: string;
  tripReopenedNotice: string;

  globalAccountShortcutTitle: string;
  globalAccountShortcutDesc: string;
  globalAccountShortcutBtn: string;

  // Compact Splitwise-style Expenses Feed (`ExpensesView`)
  expensesCountHeading: (count: number) => string;
  expensesFilterToggleBtn: string;
  expensesMoreToolsBtn: string;
  expensesFilterOnlyMine: string;
  expensesClearFiltersBtn: string;
  expensesDayTotalLabel: (amount: string) => string;
  expensesYouPaidSubtitle: (amount: string) => string;
  expensesMemberPaidSubtitle: (name: string, amount: string) => string;
  expensesGroupSummaryAll: (count: number) => string;
  expensesGroupSummaryPeople: (count: number) => string;
  expensesImpactOwedToYou: string;
  expensesImpactYourShare: string;
  expensesImpactNotInvolved: string;
  expensesImpactSettlement: string;
  expensesOriginalFxLabel: (amount: string) => string;
  expensesDuplicateBtn: string;
  expenseDuplicateDraftNotice: string;

  // Post-Trip Settlements role grouping & receiver reminder (`BalancesView`)
  settlementsGroupYouOwe: string;
  settlementsGroupOwedToYou: string;
  settlementsGroupOthers: string;
  settlementRemindBtn: string;
  settlementRemindCopiedShort: string;
  settlementRemindMessage: (
    fromName: string,
    toName: string,
    amount: string,
    tripName: string,
    url: string,
  ) => string;
  settlementRemindCopiedNotice: (fromName: string) => string;

  // Missing Banking / Payment Details Workflow & Settlement Undo
  missingPaymentBannerTitle: (amount: string) => string;
  missingPaymentBannerBody: string;
  missingPaymentBannerCta: string;
  missingPaymentBannerDismissBtn: string;

  requestPaymentDetailsBtn: (name: string) => string;
  requestPaymentDetailsMessageJoined: (
    toName: string,
    amount: string,
    tripName: string,
    url: string,
  ) => string;
  requestPaymentDetailsMessageUnjoined: (
    toName: string,
    amount: string,
    tripName: string,
    inviteUrl?: string,
  ) => string;
  requestPaymentDetailsCopiedNotice: (toName: string) => string;

  actionUndoBtn: string;
  settlementInPlaceDoneBadge: string;
  settlementInPlaceUndoBtn: string;
  settlementRecordedSubtitle: string;
  settlementUndoBtn: string;
  settlementUndoneNotice: string;
  settlementLockedPartyHint: string;

  // Read-only In-Memory Demo Trip (`demo-skitrip-tatry`)
  demoHomeSectionHeading: string;
  demoHomeBadge: string;
  demoHomeCardSubtitle: string;
  demoHomeOpenBtn: string;
  demoReadOnlyBannerTitle: string;
  demoReadOnlyBannerBody: string;
  demoCreateOwnTripBtn: string;
  demoGroupReadOnlyNote: string;
  demoPaymentQrPreviewNote: string;
  demoReadOnlyError: string;

  // Invite-Only Trust Chain + Email Verification + Platform Admin Approval
  headerAdminRequestsBtn: (count: number) => string;
  homeEmptyInviteOnly: string;
  inviteOnlyStageTitle: (appName: string) => string;
  inviteOnlyStageBody: string;
  inviteOnlyTryDemoCta: string;
  inviteOnlySignInHint: string;
  inviteOnlySignInCta: string;
  stageCloseBtn: string;

  requestGateChecklistTitle: string;
  requestGateStepMemberDone: string;
  requestGateStepEmailLinkPending: string;
  requestGateStepEmailLinkDesc: string;
  requestGateLinkEmailCta: string;
  requestGateStepVerifyFuture: string;

  requestGateStepEmailLinkedDone: string;
  requestGateStepVerifyPending: string;
  requestGateVerifyDesc: string;
  resendVerificationEmailBtn: string;
  checkEmailVerifiedBtn: string;
  verificationEmailSentNotice: string;
  emailStillUnverifiedNotice: string;
  emailVerifiedSuccessNotice: string;

  requestGateCapReachedTitle: string;
  requestGateCapReachedBody: string;

  requestTripFormTitle: string;
  requestTripAdminTransparencyNote: string;
  requestTripSubmitBtn: string;
  requestTripSubmittingBtn: string;
  requestTripSubmittedBanner: (tripName: string) => string;

  myRequestsSectionHeading: string;
  myRequestPendingBadge: string;
  myRequestRejectedBadge: string;
  myRequestPendingDesc: string;
  myRequestRejectedDesc: string;
  cancelTripRequestBtn: string;
  cancelTripRequestConfirmPrompt: (tripName: string) => string;
  dismissRejectedRequestBtn: string;

  accountEmailVerifiedBadge: string;
  accountEmailUnverifiedBadge: string;
  accountEmailLinkedSentNotice: string;
  accountEmailSignedInVerifiedNotice: string;
  accountEmailSignedInUnverifiedNotice: string;
  accountEmailSignInOrLinkHint: string;
  continueToTripRequestBtn: string;
  accountDiagnosticsSummary: string;
  appVersionLabel: string;
  accountIdLabel: string;
  copyAccountIdBtn: string;
  accountIdCopiedNotice: string;
  wipeBlockedDbsLabel: string;
  inviteSwitchContinueBtn: string;
  busyClearingLabel: string;
  busyLoggingOutLabel: string;

  adminPanelHeading: (count: number) => string;
  adminPanelDesc: string;
  adminRefreshBtn: string;
  adminRefreshingBtn: string;
  adminPanelEmpty: string;
  adminRequesterLabel: string;
  adminContextTripLabel: (tripName: string) => string;
  adminMembersPreviewLabel: (names: string) => string;
  adminApproveBtn: string;
  adminRejectBtn: string;
  adminConfirmRejectPrompt: (tripName: string) => string;
  adminConfirmRejectBtn: string;
  adminApprovedNotice: (tripName: string) => string;
  adminRejectedNotice: (tripName: string) => string;

  emptyTripInviteCalloutTitle: string;
  emptyTripInviteCalloutBody: string;
  emptyTripInviteCalloutCta: string;
  generateInitialInviteDesc: string;
  generateInitialInviteBtn: string;
  generatingInitialInviteBtn: string;
  initialInviteLinkReadyNotice: string;
  inviteAskAdminHint: string;

  // Profile Pill, Zero-CLS Manual Sync, Zero-PII Inbox, Split Auth & Wallet Summary
  profilePillDefaultLabel: string;
  profilePillAriaLabel: (displayName: string, unverified: boolean) => string;
  manualSyncBtnLabel: string;
  manualSyncBtnAriaLabel: string;
  statusOnlineCompact: (hhmm: string) => string;
  statusLastSyncedAt: (hhmm: string) => string;
  statusNotSyncedYet: string;
  statusOfflineUnsynced: string;
  manualSyncUpdatedAt: (hhmm: string) => string;
  manualSyncJustUpdated: string;
  manualSyncFailed: string;
  passiveSyncUpdatedCue: string;

  homeReturningUserHint: string;
  homeReturningUserSignInBtn: string;
  inviteSignInExistingHint: string;
  inviteSignInExistingBtn: string;
  autoReturnedSignedInBanner: string;

  inboxModalTitle: string;
  inboxButtonAriaLabel: (unreadTotal: number) => string;
  inboxMarkAllReadBtn: string;
  inboxClearHistoryBtn: string;
  inboxConfirmClearPrompt: string;
  inboxConfirmClearBtn: string;
  inboxDiscardDraftPrompt: string;
  inboxDiscardDraftConfirmBtn: string;
  inboxEmptyTitle: string;
  inboxEmptyBody: string;
  inboxEnablePushHint: string;
  inboxEnablePushCta: string;
  inboxPinnedAdminHeading: (count: number) => string;
  inboxPinnedAdminOpenCta: string;
  inboxUnreadBadge: string;
  inboxTripApprovedTitle: (tripName: string) => string;
  inboxTripApprovedGeneric: string;
  inboxExpenseGenericActivity: (tripName: string) => string;
  inboxExpenseDeletedLabel: (tripName: string) => string;
  inboxTripUnavailableNotice: string;
  inboxItemExpenseAdded: (actor: string, desc: string, amount: string) => string;
  inboxItemExpenseUpdated: (actor: string, desc: string, amount: string) => string;
  inboxItemExpenseRestored: (actor: string, desc: string, amount: string) => string;
  inboxItemSettlementRecorded: (actor: string, amount: string) => string;
  inboxItemFallbackExpense: (desc: string, amount: string) => string;

  profileHeroGuestBadge: string;
  profileHeroGuestDesc: string;
  profileEditNameBtn: string;
  profileUnnamedPlaceholder: string;
  authTabSignIn: string;
  authTabCreateAccount: string;
  authOpenSignInBtn: string;
  authOpenCreateBtn: string;
  authSignInDesc: (appName: string) => string;
  authCreateDesc: string;
  authSignInSubmitBtn: string;
  authSigningInBtn: string;
  authCreateSubmitBtn: string;
  authCreatingBtn: string;
  authShowPasswordAria: string;
  authHidePasswordAria: string;
  authPasswordLengthProgress: (len: number) => string;
  authPasswordLengthMet: (len: number) => string;
  authSwitchToSignInCallout: string;
  authSwitchToSignInBtn: string;

  mergeConsentHeading: (count: number) => string;
  mergeConsentBody: string;
  mergeConsentExpiredNotice: string;
  mergeConsentAcceptBtn: (count: number) => string;
  mergeConsentDiscardBtn: string;

  walletSummaryReadyBadge: string;
  walletCopyIbanBtn: string;
  walletIbanCopiedNotice: string;
  walletEditPaymentsBtn: string;
  walletSetupPaymentsBtn: string;
  walletConfirmClearPrompt: string;
  walletConfirmClearBtn: string;

  pushAdvancedDisclosureSummary: string;
  logOutBtn: string;
  logoutConfirmTitle: (email: string) => string;
  logoutConfirmTitleNoEmail: string;
  logoutConfirmBody: string;
  logoutConfirmDirtyBody: string;
  logoutPushOffNote: string;
  logoutOfflineNote: string;
  logoutUnsavedDraftNote: string;
  logoutPendingMergeNote: (count: number) => string;
  logoutConfirmDiscardBtn: string;
  wipeSignedInBtn: string;
  wipeGuestBtn: string;
  wipeConfirmSignedInCleanPrompt: string;
  wipeConfirmGuestCleanPrompt: string;
  wipeConfirmDirtyOutboxPrompt: (unsentCount: number, conflictCount: number) => string;
  wipeSyncFirstBtn: (count: number) => string;
  wipeReviewConflictsFirstBtn: (count: number) => string;
  wipeConfirmProceedCleanBtn: string;
  wipeConfirmForceDiscardBtn: string;

  // Two-phase invite hydration & generic trip workspace loading/error cards
  tripHydrationLoadingTitle: (tripName?: string | null) => string;
  tripHydrationLoadingBody: string;
  inviteHydratingBody: string;
  inviteHydrateFailedBody: string;
  tripHydrateFailedBody: string;
  tripHydrateAccessDeniedBody: string;
  tripHydrationRetryBtn: string;
  tripHydrationRetryingBtn: string;
  tripHydrationDiagnosticsSummary: string;
  tripHydrationErrorCodeLabel: string;
  diagnosticsEmptyLabel: string;
  copyDiagnosticsBtn: string;
  diagnosticsCopiedNotice: string;
  profileNoSessionHint: string;
  defaultProfileSaveErrorFallback: string;

  // Step 3 Onboarding, Guest Welcome Strip, Profile & Group Copy
  inviteGuestVsAccountNote: string;
  inviteConfirmClaimPrompt: (name: string) => string;
  inviteConfirmClaimBtn: (name: string) => string;
  inviteClaimedByOtherUnlockedSubtitle: string;
  guestWelcomeStripBody: (name: string) => string;
  guestWelcomeStripOpenProfileBtn: string;
  guestWelcomeStripLaterBtn: string;
  adminConfirmResetPinPrompt: (name: string) => string;
  adminConfirmResetPinAccountPrompt: (name: string) => string;
  copyFailedLabel: string;
  backToBalancesBtn: string;
  confirmDeleteSubgroupPrompt: (name: string) => string;
  confirmClearTripPaymentsPrompt: string;
  mergeConsentMergedNotice: string;
  mergeConsentDiscardedNotice: string;

  // Option V3: Lazy QR/payment chunk recovery & calm app-update banner
  qrLoadingLabel: string;
  qrLoadFailedError: string;
  qrOfflineHint: string;
  retryActionBtn: string;
  reloadAppBtn: string;
  paymentHelpersFallbackHint: string;
  appUpdateReadyBanner: string;
  appUpdateActionBtn: string;
  appUpdateLaterBtn: string;
  appUpdateDraftConfirmPrompt: string;
  appUpdateDraftConfirmBtn: string;
  reloadAppDraftConfirmPrompt: string;
  reloadAppDraftConfirmBtn: string;
  remoteFieldUpdatedNotice: string;
  loadLatestBtn: string;
  swDeepLinkDraftBannerPrompt: (destinationLabel: string) => string;
  unsavedNavDraftBannerPrompt: (destinationLabel: string) => string;
  swDeepLinkStayBtn: string;
  swDeepLinkProceedBtn: string;
  swDeepLinkDefaultTripLabel: string;
  swDeepLinkAccountLabel: string;
  swDeepLinkAdminLabel: string;
}

const SK_UX_LAYER_STRINGS: UxLayerDictionary = {
  backToTripBtn: (tripName) => `← Späť do výletu ${tripName}`,
  backToTripsHomeBtn: '← Späť na výlety',
  backToInviteBtn: '← Späť na pozvánku',
  accountPageTitle: 'Profil a nastavenia',
  accountPageDesc:
    'Globálne nastavenia aplikácie a predvolené údaje, ktoré sa automaticky použijú pri nových výletoch.',

  defaultProfileHeading: 'Môj predvolený profil',
  defaultProfileDesc:
    'Toto predvolené meno sa automaticky vyplní pri vytváraní nového výletu (vo vnútri výletu si ho môžete upraviť nezávisle).',
  defaultProfileLabel: 'Predvolené meno',
  defaultProfilePlaceholder: 'napr. Ján',
  defaultProfileSaveBtn: 'Uložiť predvolené meno',
  defaultProfileSavedNotice: 'Predvolené meno bolo uložené.',

  globalPaymentsHeading: 'Predvolené platobné údaje',
  globalPaymentsDesc:
    'Uložte si svoj IBAN, Revolut alebo švajčiarsky TWINT na jednom mieste. Pri vytvorení alebo pripojení do výletu sa nastavia automaticky.',
  saveGlobalPaymentsBtn: 'Uložiť predvolené platby',
  savingGlobalPaymentsBtn: 'Ukladám…',
  clearGlobalPaymentsBtn: 'Vymazať predvolené platby',
  globalPaymentsSavedNotice: 'Predvolené platobné údaje boli uložené.',
  globalPaymentsSavedAndSyncedNotice: (count) =>
    count === 1
      ? 'Predvolené platobné údaje boli uložené a aktualizované v 1 aktívnom výlete.'
      : `Predvolené platobné údaje boli uložené a aktualizované v aktívnych výletoch (${count}).`,
  globalPaymentsPreservedCustomNotice: (updated, preserved) =>
    updated > 0
      ? `Predvolené platobné údaje boli uložené a aktualizované v aktívnych výletoch (${updated}). Výlety s vlastnými údajmi (${preserved}) zostali zachované.`
      : `Predvolené platobné údaje boli uložené. Výlety s vlastnými platobnými údajmi (${preserved}) zostali zachované bez zmeny.`,
  globalPaymentsSkippedUnprotectedSuffix: (count) =>
    count === 1
      ? '1 výlet bez zamknutého mena nebol aktualizovaný — zamknite si v ňom meno na účet alebo PIN a potom v ňom použite svoje platobné údaje.'
      : count >= 2 && count <= 4
        ? `${count} výlety bez zamknutého mena neboli aktualizované — zamknite si v nich meno na účet alebo PIN a potom v nich použite svoje platobné údaje.`
        : `${count} výletov bez zamknutého mena nebolo aktualizovaných — zamknite si v nich meno na účet alebo PIN a potom v nich použite svoje platobné údaje.`,
  globalPaymentsClearedNotice: 'Predvolené platobné údaje boli vymazané.',
  overwriteCustomTripsBtn: (count) =>
    count === 1
      ? 'Prepísať aj vlastné údaje v 1 výlete'
      : `Prepísať aj vlastné údaje vo všetkých výletoch (${count})`,
  overwriteCustomTripsConfirmPrompt: (count) =>
    count === 1
      ? 'Nahradiť vlastné platobné údaje v 1 aktívnom výlete vašimi predvolenými údajmi z Profilu?'
      : count >= 2 && count <= 4
        ? `Nahradiť vlastné platobné údaje v ${count} aktívnych výletoch vašimi predvolenými údajmi z Profilu?`
        : `Nahradiť vlastné platobné údaje v ${count} aktívnych výletoch vašimi predvolenými údajmi z Profilu?`,
  applyingToActiveTripsBtn: 'Aktualizujem aktívne výlety…',
  appliedToActiveTripsNotice: (count) =>
    count === 1
      ? 'Predvolené platobné údaje boli použité v 1 aktívnom výlete.'
      : `Predvolené platobné údaje boli použité v aktívnych výletoch (${count}).`,

  appearanceHeading: 'Vzhľad a jazyk',
  snowSwitchLabel: 'Sneženie',
  snowSwitchDesc: 'Jemné vločky na pozadí aplikácie. Platí len pre toto zariadenie.',
  snowReducedMotionDesc:
    'Sneženie je vypnuté, pretože máte v zariadení zapnuté obmedzenie pohybu.',
  snowForcedColorsDesc:
    'Sneženie je vypnuté v režime vysokého kontrastu (forced colors).',
  snowNoticeAriaLabel: 'Oznámenie o snežení',
  snowNoticeBody: (appearanceTitle) =>
    `Sneží! Sneženie môžete kedykoľvek vypnúť aj v časti ${GLOSSARY.sk.profileDestination} → ${appearanceTitle}.`,
  snowNoticeTurnOffBtn: 'Vypnúť sneženie',
  snowNoticeKeepOnBtn: 'Nechať snežiť',
  snowTurnedOffAnnouncement: 'Sneženie je vypnuté.',
  snowKeptOnAnnouncement: 'Sneženie zostáva zapnuté.',
  accountSyncSafetyHeading: 'Dáta v tomto zariadení',
  deviceSafetyIntroDesc:
    'Aplikáciu používate bez účtu, takže prístup k výletom je uložený len v tomto zariadení.',
  authTablistAriaLabel: 'Prihlásenie alebo vytvorenie používateľského účtu',

  roleAdminBadge: 'Ste správca tohto výletu',
  roleMemberBadge: 'Člen výletu',
  currentAdminsLabel: (names) => `Správcovia výletu: ${names}`,

  inviteCardHeading: 'Pozvať do výletu',
  inviteCardDesc: 'Pošlite odkaz alebo ukážte QR kód priateľom pre okamžité pripojenie do výletu.',
  shareInviteBtn: 'Zdieľať odkaz',
  confirmRotateLinkPrompt:
    'Vygenerovaním nového odkazu okamžite prestane platiť doterajší pozývací odkaz aj QR kód zdieľaný v chate. Existujúci členovia zostanú vo výlete.',
  confirmRotateLinkBtn: 'Potvrdiť nový odkaz',
  inviteLinkRotatedNotice: 'Nový pozývací odkaz bol vygenerovaný. Predchádzajúci odkaz už neplatí.',

  membersCardHeading: 'Členovia a správcovia',
  membersCardDesc: (count) => `Aktívni členovia tohto výletu (${count}).`,
  badgeYou: 'ja',
  badgeAdmin: 'Správca',
  badgeJoined: 'Vo výlete',
  badgeUnjoined: 'Čaká na pripojenie',
  badgePin: 'PIN',
  badgeAccount: 'Účet',

  makeAdminBtn: 'Nastaviť za správcu',
  removeAdminBtn: 'Odobrať správcu',
  unjoinedAdminHint: 'Správcom sa môže stať po pripojení cez pozvánku',
  guestAdminHint: 'Na rolu správcu potrebuje účet',
  confirmSelfDemotePrompt: 'Naozaj sa chcete vzdať správcovských práv v tomto výlete?',
  confirmSelfDemoteBtn: 'Potvrdiť odobratie',
  adminPromotedNotice: (name) => `${name} je teraz správcom tohto výletu.`,
  adminRemovedNotice: (name) => `Správcovské práva pre člena ${name} boli odobraté.`,

  addMemberLabel: 'Nový člen výletu (môže si profil prevziať cez pozvánku)',
  addMemberPlaceholder: 'napr. Martin',
  addMemberBtn: '+ Pridať člena do výletu',
  addingMemberBtn: 'Pridávam…',
  memberAddedNotice: (name) => `Člen ${name} bol pridaný do výletu.`,
  memberAddErrorFallback: 'Nepodarilo sa pridať člena do výletu.',

  advancedAdminSummary:
    'Pokročilé nástroje správcu (zlúčenie duplikátov, uvoľnenie profilu a zrušenie PIN kódu)',
  confirmMergeMembersPrompt: (src, dst) =>
    `Naozaj chcete zlúčiť člena ${src} do člena ${dst}? Všetky výdavky a podiely sa prevedú na ${dst} a duplikát ${src} sa archivuje.`,
  confirmMergeMembersBtn: 'Potvrdiť zlúčenie',
  releaseClaimHeading: 'Uvoľniť prevzatý profil člena',
  releaseClaimDesc:
    'Ak profil omylom prevzal iný účastník alebo nesprávne zariadenie, uvoľnením sa zruší priradenie účtu, PIN zámok aj platobné údaje tohto profilu. Pôvodný člen si ho potom môže prevziať cez pozvánku.',
  releaseClaimBtn: 'Uvoľniť profil',
  confirmReleaseClaimPrompt: (memberName) =>
    `Naozaj chcete uvoľniť profil člena ${memberName}? Aktuálne pripojené zariadenie stratí prístup k celému výletu a jeho PIN aj platobné údaje sa vymažú. Ak išlo o neoprávnené pripojenie, potom v sekcii Pozvať vygenerujte aj nový pozývací odkaz.`,
  confirmReleaseClaimBtn: 'Potvrdiť uvoľnenie',
  releaseClaimDoneNotice: (memberName) =>
    `Profil člena ${memberName} bol uvoľnený a je pripravený na opätovné prevzatie cez pozvánku.`,

  newSubgroupBtn: '+ Nová podskupina',

  myTripSettingsHeading: 'Moje nastavenia v tomto výlete',
  myTripSettingsUnclaimedNotice:
    'V tomto výlete zatiaľ nemáte prevzatý vlastný profil člena. Otvorte pozvánku skupiny pre prevzatie svojho mena.',
  myTripNicknameLabel: 'Moja prezývka v tomto výlete',
  myTripNicknameDesc:
    'Prepíše vaše meno spätne vo všetkých záznamoch tohto výletu bez zmeny ostatných výletov.',

  tripProtectionHeading: 'Ochrana môjho mena',
  tripProtectionGuestLabel: 'Bez účtu',
  tripProtectionGuestPinLabel: 'Bez účtu + PIN',
  tripProtectionAccountLabel: 'Účet',
  tripProtectionAccountPinLabel: 'Účet + PIN',
  tripProtectionGuestDesc:
    'Meno je otvorené cez pozývací odkaz. Pridajte 4-miestny PIN alebo si vytvorte účet pre IBAN, upozornenia a ochranu výdavkov.',
  tripProtectionGuestPinDesc:
    'Chránené 4-miestnym PIN kódom. Môžete uložiť IBAN pre tento výlet a zapnúť upozornenia na tomto zariadení.',
  tripProtectionAccountDesc:
    'Chránené vaším účtom. Výdavky, IBAN aj upozornenia zostanú synchronizované na všetkých vašich zariadeniach.',
  tripProtectionAccountPinDesc:
    'Chránené vaším účtom s dočasným PIN prístupom pre ďalšie zariadenia. Platobné údaje a PIN spravuje len vlastník účtu.',
  tripProtectionTempPinGuestDesc:
    'Pripojení ste dočasným PIN kódom. Úprava mena, platobných údajov a PIN kódu patrí vlastníkovi účtu.',
  tripProtectionUpgradeAccountBtn: 'Vytvoriť účet v Profile →',
  tripLockAccountBtn: 'Zamknúť toto meno na môj účet',
  tripLockAccountBusy: 'Zamykám na účet…',
  tripLockAccountConfirmLabel:
    'Rozumiem, že ostatné neprihlásené zariadenia na tomto mene budú odpojené',
  tripLockAccountConfirmErr: 'Najprv potvrďte odpojenie ostatných zariadení.',
  tripLockAccountSuccess: 'Meno je teraz zamknuté na váš účet.',
  tripLockAccountSharedPinNote:
    'Toto meno chráni zdieľaný PIN nastavený na inom zariadení. Ak poznáte aktuálny PIN, najprv ho nižšie vypnite a potom meno zamknite na účet (vypnutie vymaže uložené platobné údaje tohto výletu) — alebo požiadajte správcu výletu o reset PINu.',
  tripLockAccountOwnedByOtherErr: 'Toto meno je už zamknuté na iný účet.',
  tripLockAccountDisconnectedErr:
    'Toto meno už nie je prepojené s týmto zariadením. Otvorte výlet znova cez pozývací odkaz.',
  tripIbanLockedTitle: 'Na uloženie IBAN pridajte PIN alebo účet',
  tripIbanLockedBody:
    'Keďže používate meno bez účtu, nastavte si nižšie 4-miestny PIN alebo si vytvorte účet v Profile. Vaše platobné údaje tak bude môcť upravovať len vlastník profilu.',
  tripIbanOwnerOnlyBody: 'Platobné údaje tohto profilu môže upravovať len prihlásený vlastník účtu.',
  tripIbanJumpToPinBtn: 'Nastaviť 4-miestny PIN nižšie',
  pinConfirmEvictLabel: 'Odpojiť ostatné neprihlásené zariadenia z tohto mena',
  pinConfirmEvictRequiredErr: 'Potvrďte najprv odpojenie ostatných zariadení.',
  pinDisableClearsIbanHint:
    'Vypnutím PIN kódu bez účtu sa odstránia aj vaše platobné údaje (IBAN) v tomto výlete.',
  pinAccountOwnerNoCurrentPinHint:
    'Ako vlastník účtu môžete PIN zmeniť alebo vypnúť priamo bez pôvodného PIN kódu. Dočasné PIN zariadenia sa odpoja a váš IBAN zostane zachovaný.',
  pinAccountOwnerUpdateBtn: 'Uložiť nový PIN',

  tripPaymentsHeading: 'Platobné údaje pre tento výlet',
  tripPaymentsDesc:
    'Vyberte, či sa majú v tomto výlete zobraziť vaše globálne platobné údaje z Profilu alebo vlastné údaje len pre tento výlet.',
  tripPaymentsFirstTimeHint:
    'Zadajte svoj IBAN, Revolut alebo švajčiarsky TWINT. Ostatní členovia výletu uvidia platobný QR kód pri tlačidle Zaplatiť.',
  saveAlsoGlobalCheckboxLabel: 'Uložiť aj ako predvolené v Profile pre ďalšie výlety',
  tripPaymentsModeAriaLabel: 'Režim platobných údajov pre tento výlet',
  tripPaymentsModeGlobal: 'Použiť moje globálne platobné údaje',
  tripPaymentsModeCustom: 'Vlastné údaje len pre tento výlet',
  tripPaymentsGlobalEmptyBody:
    'V Profile zatiaľ nemáte uložené predvolené platobné údaje. Nastavte si ich raz a použijú sa vo všetkých výletoch.',
  tripPaymentsSetupGlobalCta: 'Nastaviť globálne platobné údaje v Profile →',
  tripPaymentsEditGlobalLink: 'Upraviť globálne údaje v Profile →',
  tripPaymentsSyncedBadge: 'Aktívne v tomto výlete',
  tripPaymentsUnsyncedHint:
    'Vaše globálne platobné údaje zatiaľ nie sú zapísané v tomto výlete.',
  tripPaymentsCustomStillActiveWarning:
    'V tomto výlete zatiaľ zostávajú aktívne vaše vlastné platobné údaje, kým nepoužijete globálne údaje.',
  tripPaymentsApplyGlobalBtn: 'Použiť globálne údaje v tomto výlete',
  tripPaymentsOverwriteWithGlobalBtn: 'Prepísať a použiť globálne údaje',
  tripPaymentsCustomHint:
    'Tieto údaje platia výhradne pre tento výlet a neprepíšu vaše predvolené platobné údaje v Profile.',
  tripPaymentsClearForTripBtn: 'Nezdieľať v tomto výlete',
  tripPaymentsAppliedGlobalNotice: 'Globálne platobné údaje boli použité pre tento výlet.',
  walletAccountRequiredTitle: 'Globálne platobné údaje vyžadujú účet',
  walletAccountRequiredBody:
    'Vytvorte si účet vyššie, aby sa váš IBAN dal použiť vo všetkých výletoch. Pre jeden výlet bez účtu stačí nastaviť 4-miestny PIN v nastaveniach výletu.',

  tripMuteHeading: 'Upozornenia pre tento výlet',
  tripMuteSwitchLabel: 'Stlmiť upozornenia pre tento výlet',

  tripAdminCardHeading: 'Správa výletu',
  renameTripLabel: 'Názov výletu alebo skupiny',
  renameTripBtn: 'Uložiť názov výletu',
  renamingTripBtn: 'Ukladám…',
  tripRenamedNotice: 'Názov výletu bol aktualizovaný.',
  tripSettleSectionHeading: 'Archivácia výletu',
  tripSettleSectionDesc:
    'Archivovaný výlet sa presunie na úvodnej obrazovke medzi Archivované výlety. Kedykoľvek ho môžete znova obnoviť medzi aktívne.',
  confirmSettleUnsettledPrompt: (count) => {
    const phrase =
      count === 1
        ? 'zostáva 1 nevyrovnaný prevod'
        : count >= 2 && count <= 4
          ? `zostávajú ${count} nevyrovnané prevody`
          : `zostáva ${count} nevyrovnaných prevodov`;
    return `V tomto výlete ešte ${phrase}. Naozaj chcete výlet archivovať?`;
  },
  confirmSettleTripBtn: 'Archivovať aj tak',
  tripSettledNotice: 'Výlet bol archivovaný.',
  tripReopenedNotice: 'Výlet bol obnovený medzi aktívne výlety.',

  globalAccountShortcutTitle: 'Globálne nastavenia a Profil',
  globalAccountShortcutDesc:
    'Jazyk, farebný režim, záloha účtu, upozornenia a predvolené platobné údaje.',
  globalAccountShortcutBtn: 'Otvoriť Profil →',

  expensesCountHeading: (count) => `Výdavky (${count})`,
  expensesFilterToggleBtn: 'Filtrovať',
  expensesMoreToolsBtn: 'Export a história',
  expensesFilterOnlyMine: 'Len výdavky so mnou',
  expensesClearFiltersBtn: 'Zrušiť filtre',
  expensesDayTotalLabel: (amount) => `Spolu ${amount}`,
  expensesYouPaidSubtitle: (amount) => `Zaplatili ste ${amount}`,
  expensesMemberPaidSubtitle: (name, amount) => `Platil: ${name} · ${amount}`,
  expensesGroupSummaryAll: (count) => `Všetci (${count})`,
  expensesGroupSummaryPeople: (count) =>
    count === 1
      ? '1 osoba'
      : count >= 2 && count <= 4
        ? `${count} ľudia`
        : `${count} ľudí`,
  expensesImpactOwedToYou: 'vrátia vám',
  expensesImpactYourShare: 'váš podiel',
  expensesImpactNotInvolved: 'mimo vás',
  expensesImpactSettlement: 'vyrovnanie',
  expensesOriginalFxLabel: (amount) => `Pôvodná suma: ${amount}`,
  expensesDuplicateBtn: 'Duplikovať',
  expenseDuplicateDraftNotice:
    'Kópia výdavku — upravte potrebné údaje a uložte ako nový záznam.',

  settlementsGroupYouOwe: 'Máte zaplatiť',
  settlementsGroupOwedToYou: 'Majú vám poslať',
  settlementsGroupOthers: 'Ostatné prevody vo výlete',
  settlementRemindBtn: 'Pripomenúť',
  settlementRemindCopiedShort: 'Pripomienka skopírovaná',
  settlementRemindMessage: (fromName, toName, amount, tripName, url) =>
    `Ahoj ${fromName}, vyrovnanie za ${tripName}: ${amount} → ${toName} (QR kód a platobné údaje nájdeš tu): ${url}`,
  settlementRemindCopiedNotice: (fromName) =>
    `Pripomienka k platbe pre člena ${fromName} (s odkazom) bola skopírovaná do schránky.`,

  missingPaymentBannerTitle: (amount) =>
    `Ostatní vám majú poslať ${amount} — doplňte si platobné údaje`,
  missingPaymentBannerBody:
    'Pridajte si IBAN, Revolut alebo švajčiarsky TWINT na karte Výlet, aby vám členovia mohli jednoducho zaplatiť.',
  missingPaymentBannerCta: 'Doplniť platobné údaje →',
  missingPaymentBannerDismissBtn: 'Neskôr',

  requestPaymentDetailsBtn: (_name) => 'Požiadať o platobné údaje',
  requestPaymentDetailsMessageJoined: (toName, amount, tripName, url) =>
    `Ahoj ${toName}, doplň si prosím platobné údaje (IBAN, Revolut alebo TWINT) vo výlete ${tripName}, nech ti môžem poslať ${amount}: ${url}`,
  requestPaymentDetailsMessageUnjoined: (toName, amount, tripName, inviteUrl) =>
    inviteUrl
      ? `Ahoj ${toName}, pripoj sa prosím do výletu ${tripName} a doplň si platobné údaje (IBAN, Revolut alebo TWINT), nech ti môžem poslať ${amount}: ${inviteUrl}`
      : `Ahoj ${toName}, otvor prosím pozvánku na výlet ${tripName} a doplň si platobné údaje (IBAN, Revolut alebo TWINT), nech ti môžem poslať ${amount}.`,
  requestPaymentDetailsCopiedNotice: (toName) =>
    `Správa so žiadosťou o platobné údaje pre člena ${toName} bola skopírovaná do schránky.`,

  actionUndoBtn: 'Vrátiť späť',
  settlementInPlaceDoneBadge: 'Uhradené',
  settlementInPlaceUndoBtn: 'Späť',
  settlementRecordedSubtitle: 'Zaznamenaná úhrada',
  settlementUndoBtn: 'Zrušiť vyrovnanie',
  settlementUndoneNotice: 'Vyrovnanie bolo zrušené.',
  settlementLockedPartyHint:
    'Zrušiť vyrovnanie môže iba platiteľ, príjemca alebo správca výletu.',

  demoHomeSectionHeading: 'Ukážkový výlet',
  demoHomeBadge: 'Iba na čítanie',
  demoHomeCardSubtitle: '10 členov (A–J) · 18 výdavkov (EUR, CHF, CZK) · QR náhľady',
  demoHomeOpenBtn: 'Otvoriť ukážku →',
  demoReadOnlyBannerTitle:
    'Prezeráte si ukážkový výlet (iba na čítanie — zmeny sa nikam neukladajú)',
  demoReadOnlyBannerBody:
    'Pohľad člena Adam: rozkliknite výdavky, vyskúšajte QR platbu na karte Vyrovnanie alebo grafy v Štatistikách.',
  demoCreateOwnTripBtn: '+ Vytvoriť vlastný výlet',
  demoGroupReadOnlyNote:
    'Toto je ukážkový výlet iba na čítanie. Úpravy členov, skupín a nastavení výletu sú vypnuté.',
  demoPaymentQrPreviewNote:
    'Ukážkový režim: QR kód je vygenerovaný zo syntetického testovacieho IBAN-u — neskenujte ho na reálnu platbu.',
  demoReadOnlyError: 'Ukážkový výlet je iba na čítanie.',

  headerAdminRequestsBtn: (count) => `Žiadosti (${count})`,
  homeEmptyInviteOnly:
    'Zatiaľ nemáte žiadny aktívny výlet. Otvorte pozývací odkaz od priateľov alebo si nižšie prezrite ukážkový výlet.',
  inviteOnlyStageTitle: (appName) => `${appName} funguje na pozvánky`,
  inviteOnlyStageBody:
    'Vytváranie nových výletov je dostupné pre členov existujúcich výletov s overeným e-mailom, aby zostala služba chránená pred spamom. Otvorte pozývací odkaz od priateľov alebo si jedným kliknutím vyskúšajte ukážkový výlet.',
  inviteOnlyTryDemoCta: 'Vyskúšať ukážkový výlet →',
  inviteOnlySignInHint: 'Už máte prepojený účet z iného zariadenia?',
  inviteOnlySignInCta: 'Prihlásiť sa k existujúcemu účtu →',
  stageCloseBtn: 'Zavrieť',

  requestGateChecklistTitle: 'Pred požiadaním o nový výlet',
  requestGateStepMemberDone: '1. Ste členom existujúceho výletu',
  requestGateStepEmailLinkPending: '2. Prepojte si účet s e-mailom a heslom',
  requestGateStepEmailLinkDesc:
    'Prepojený a overený e-mail jednoznačne identifikuje vašu žiadosť pri schválení správcom a zálohuje vaše výlety.',
  requestGateLinkEmailCta: 'Prepojiť e-mail v Profile →',
  requestGateStepVerifyFuture: '3. Potvrďte e-mail odkazom a odošlite žiadosť',

  requestGateStepEmailLinkedDone: '2. Účet je prepojený s e-mailom',
  requestGateStepVerifyPending: '3. Potvrďte svoju e-mailovú adresu',
  requestGateVerifyDesc:
    'Otvorte overovací e-mail vo svojej schránke a kliknite na potvrdzovací odkaz. Po návrate do aplikácie sa overenie skontroluje automaticky alebo kliknite nižšie.',
  resendVerificationEmailBtn: 'Znova odoslať overovací e-mail',
  checkEmailVerifiedBtn: 'E-mail mám potvrdený — skontrolovať',
  verificationEmailSentNotice:
    'Overovací e-mail bol znova odoslaný. Skontrolujte doručenú poštu aj priečinok Spam.',
  emailStillUnverifiedNotice:
    'E-mail zatiaľ nie je potvrdený. Kliknite na odkaz v overovacom e-maile a skúste to znova.',
  emailVerifiedSuccessNotice:
    'E-mail bol úspešne overený. Teraz môžete požiadať o vytvorenie nového výletu.',

  requestGateCapReachedTitle: 'Máte 2 otvorené žiadosti čakajúce na schválenie',
  requestGateCapReachedBody:
    'Naraz môžete mať najviac 2 čakajúce žiadosti o vytvorenie výletu. Po schválení alebo zrušení jednej z nich môžete požiadať o ďalší výlet.',

  requestTripFormTitle: 'Požiadať o vytvorenie nového výletu',
  requestTripAdminTransparencyNote:
    'Nové výlety manuálne schvaľuje správca platformy. Pri posúdení žiadosti uvidí vaše meno, overený e-mail a názov výletu (ostatní členovia výletu váš e-mail neuvidia).',
  requestTripSubmitBtn: 'Požiadať o vytvorenie výletu',
  requestTripSubmittingBtn: 'Odosielam žiadosť…',
  requestTripSubmittedBanner: (tripName) =>
    `Žiadosť o výlet „${tripName}“ bola odoslaná na schválenie.`,

  myRequestsSectionHeading: 'Žiadosti o vytvorenie výletu',
  myRequestPendingBadge: 'Čaká na schválenie',
  myRequestRejectedBadge: 'Zamietnuté',
  myRequestPendingDesc:
    'Po schválení správcom sa výlet automaticky zobrazí medzi vašimi aktívnymi výletmi.',
  myRequestRejectedDesc: 'Táto žiadosť o vytvorenie výletu nebola schválená.',
  cancelTripRequestBtn: 'Zrušiť žiadosť',
  cancelTripRequestConfirmPrompt: (tripName) => `Zrušiť žiadosť o výlet „${tripName}“?`,
  dismissRejectedRequestBtn: 'Skryť',

  accountEmailVerifiedBadge: 'Overený e-mail',
  accountEmailUnverifiedBadge: 'Čaká na overenie e-mailu',
  accountEmailLinkedSentNotice:
    'Účet bol prepojený. Na váš e-mail sme odoslali overovací odkaz — potvrďte ho pre možnosť žiadať o nové výlety.',
  accountEmailSignedInVerifiedNotice:
    'Účet bol úspešne prihlásený a e-mail je už overený.',
  accountEmailSignedInUnverifiedNotice:
    'Prihlásenie prebehlo úspešne. Váš e-mail ešte čaká na overenie — potvrďte odkaz v doručenej pošte alebo si ho nižšie nechajte poslať znova.',
  accountEmailSignInOrLinkHint:
    'Zadajte e-mail a heslo pre zálohovanie nového účtu alebo pre prihlásenie k existujúcemu účtu z iného zariadenia.',
  continueToTripRequestBtn: '← Pokračovať k žiadosti o výlet',
  accountDiagnosticsSummary: 'Technické údaje',
  appVersionLabel: 'Verzia aplikácie',
  accountIdLabel: 'ID účtu (UID)',
  copyAccountIdBtn: 'Kopírovať ID',
  accountIdCopiedNotice: 'ID účtu bolo skopírované do schránky.',
  wipeBlockedDbsLabel: 'Nevymazané lokálne databázy',
  inviteSwitchContinueBtn: 'Pokračovať aj tak',
  busyClearingLabel: 'Vymazávam…',
  busyLoggingOutLabel: 'Odhlasujem…',

  adminPanelHeading: (count) => `Schvaľovanie nových výletov (${count})`,
  adminPanelDesc:
    'Manuálne schválenie vytvorí výlet pre žiadateľa bez vášho pridania medzi členov výletu.',
  adminRefreshBtn: 'Obnoviť',
  adminRefreshingBtn: 'Obnovujem…',
  adminPanelEmpty: 'Momentálne nečakajú žiadne nové žiadosti o vytvorenie výletu.',
  adminRequesterLabel: 'Žiadateľ',
  adminContextTripLabel: (tripName) => `Člen výletu: ${tripName}`,
  adminMembersPreviewLabel: (names) => `Členovia pri štarte: ${names}`,
  adminApproveBtn: 'Schváliť výlet',
  adminRejectBtn: 'Zamietnuť',
  adminConfirmRejectPrompt: (tripName) =>
    `Naozaj chcete zamietnuť žiadosť o vytvorenie výletu „${tripName}“?`,
  adminConfirmRejectBtn: 'Potvrdiť zamietnutie',
  adminApprovedNotice: (tripName) => `Výlet „${tripName}“ bol schválený a vytvorený.`,
  adminRejectedNotice: (tripName) => `Žiadosť o výlet „${tripName}“ bola zamietnutá.`,

  emptyTripInviteCalloutTitle: 'Pozvite priateľov do tohto výletu',
  emptyTripInviteCalloutBody:
    'Zdieľajte pozývací odkaz alebo QR kód na karte Výlet, aby sa ostatní členovia mohli pripojiť a zapisovať spoločné výdavky.',
  emptyTripInviteCalloutCta: 'Pozvať priateľov →',
  generateInitialInviteDesc:
    'Vygenerujte pozývací odkaz jedným kliknutím a zdieľajte ho s priateľmi.',
  generateInitialInviteBtn: 'Vygenerovať pozývací odkaz',
  generatingInitialInviteBtn: 'Generujem odkaz…',
  initialInviteLinkReadyNotice: 'Pozývací odkaz je pripravený na zdieľanie.',
  inviteAskAdminHint: 'O pozývací odkaz alebo QR kód požiadajte správcu tohto výletu.',

  profilePillDefaultLabel: GLOSSARY.sk.profileDestination,
  profilePillAriaLabel: (displayName, unverified) => {
    const base = displayName ? `${displayName} · Profil` : 'Profil a nastavenia';
    return unverified ? `${base} — čaká na overenie e-mailu` : base;
  },
  manualSyncBtnLabel: 'Obnoviť',
  manualSyncBtnAriaLabel: 'Obnoviť · skontrolovať nové zmeny',
  statusOnlineCompact: (hhmm) => `Synchronizované · ${hhmm}`,
  statusLastSyncedAt: (hhmm) => `Posledná synchronizácia ${hhmm}`,
  statusNotSyncedYet: 'Zatiaľ nesynchronizované',
  statusOfflineUnsynced: 'Ste offline',
  manualSyncUpdatedAt: (hhmm) => `Aktualizované · ${hhmm}`,
  manualSyncJustUpdated: 'Práve aktualizované',
  manualSyncFailed: 'Nepodarilo sa aktualizovať',
  passiveSyncUpdatedCue: 'Výlet bol aktualizovaný',

  homeReturningUserHint: 'Máte už výlety na inom zariadení?',
  homeReturningUserSignInBtn: 'Prihlásiť sa k účtu',
  inviteSignInExistingHint: 'Už máte používateľský účet? Prihláste sa a výlety sa spoja.',
  inviteSignInExistingBtn: 'Prihlásiť sa k existujúcemu účtu',
  autoReturnedSignedInBanner: 'Prihlásenie prebehlo úspešne. Vaše výlety boli načítané.',

  inboxModalTitle: 'Upozornenia',
  inboxButtonAriaLabel: (count) => {
    if (count <= 0) return 'Upozornenia';
    const badge = count > 99 ? '99+' : String(count);
    if (count === 1) return `Upozornenia · ${badge} neprečítané`;
    if (count >= 2 && count <= 4) return `Upozornenia · ${badge} neprečítané`;
    return `Upozornenia · ${badge} neprečítaných`;
  },
  inboxMarkAllReadBtn: 'Označiť všetko ako prečítané',
  inboxClearHistoryBtn: 'Vymazať históriu',
  inboxConfirmClearPrompt: 'Naozaj chcete vymazať celú históriu upozornení v tomto zariadení?',
  inboxConfirmClearBtn: 'Potvrdiť vymazanie',
  inboxDiscardDraftPrompt:
    'Máte rozpísaný neuložený výdavok. Chcete ho zahodiť a prejsť na vybrané upozornenie?',
  inboxDiscardDraftConfirmBtn: 'Zahodiť rozpísaný výdavok',
  inboxEmptyTitle: 'Žiadne nové upozornenia',
  inboxEmptyBody: 'Tu sa zobrazia nové výdavky, vyrovnania a schválenia vašich výletov.',
  inboxEnablePushHint: 'Chcete dostávať upozornenia aj pri zatvorenej aplikácii?',
  inboxEnablePushCta: 'Nastaviť push upozornenia v Profile →',
  inboxPinnedAdminHeading: (count) => `Čaká na schválenie (${count})`,
  inboxPinnedAdminOpenCta: 'Posúdiť v Admin paneli →',
  inboxUnreadBadge: 'Nové',
  inboxTripApprovedTitle: (tripName) => `Výlet „${tripName}“ bol schválený`,
  inboxTripApprovedGeneric: 'Vaša žiadosť o výlet bola schválená',
  inboxExpenseGenericActivity: (tripName) =>
    tripName ? `Nová aktivita vo výlete ${tripName}` : 'Nová aktivita vo výlete',
  inboxExpenseDeletedLabel: (tripName) =>
    tripName ? `Výdavok bol odstránený (${tripName})` : 'Výdavok bol odstránený',
  inboxTripUnavailableNotice: 'Tento výlet už v tomto účte nie je dostupný.',
  inboxItemExpenseAdded: (actor, desc, amount) => `Nový výdavok: ${desc} · ${amount} (${actor})`,
  inboxItemExpenseUpdated: (actor, desc, amount) =>
    `Upravený výdavok: ${desc} · ${amount} (${actor})`,
  inboxItemExpenseRestored: (actor, desc, amount) =>
    `Obnovený výdavok: ${desc} · ${amount} (${actor})`,
  inboxItemSettlementRecorded: (actor, amount) => `Zaznamenaná úhrada · ${amount} (${actor})`,
  inboxItemFallbackExpense: (desc, amount) => `${desc} · ${amount}`,

  profileHeroGuestBadge: `${GLOSSARY.sk.guestModeBadge} v tomto zariadení`,
  profileHeroGuestDesc:
    'Aplikáciu môžete používať bez účtu. Voliteľné prihlásenie zálohuje vaše výlety pre prípad straty telefónu alebo prechodu na iné zariadenie.',
  profileEditNameBtn: 'Upraviť meno',
  profileUnnamedPlaceholder: 'Nepomenovaný profil',
  authTabSignIn: GLOSSARY.sk.logIn,
  authTabCreateAccount: GLOSSARY.sk.signUp,
  authOpenSignInBtn: GLOSSARY.sk.logIn,
  authOpenCreateBtn: GLOSSARY.sk.signUp,
  authSignInDesc: (appName) => `Zadajte e-mail a heslo svojho existujúceho účtu ${appName}.`,
  authCreateDesc: 'Prepojí vaše aktuálne výlety s novým e-mailom a heslom (min. 14 znakov).',
  authSignInSubmitBtn: GLOSSARY.sk.logIn,
  authSigningInBtn: 'Prihlasujem…',
  authCreateSubmitBtn: GLOSSARY.sk.signUp,
  authCreatingBtn: 'Vytváram účet…',
  authShowPasswordAria: 'Zobraziť heslo',
  authHidePasswordAria: 'Skryť heslo',
  authPasswordLengthProgress: (len) => `Minimálne 14 znakov (${len}/14)`,
  authPasswordLengthMet: (len) => `Dĺžka hesla je v poriadku (${len} znakov)`,
  authSwitchToSignInCallout:
    'Tento e-mail už má vytvorený účet. Prepnite sa na prihlásenie jedným kliknutím.',
  authSwitchToSignInBtn: `Prepnúť na ${GLOSSARY.sk.logIn} →`,

  mergeConsentHeading: (count) =>
    count === 1
      ? 'Našli sme 1 rozpracovaný výlet v tomto prehliadači'
      : count >= 2 && count <= 4
        ? `Našli sme ${count} rozpracované výlety v tomto prehliadači`
        : `Našli sme ${count} rozpracovaných výletov v tomto prehliadači`,
  mergeConsentBody:
    'V tomto prehliadači sme našli rozpracované lokálne výlety z režimu hosťa. Chcete ich pripojiť k svojmu účtu, alebo ide o cudzie zariadenie?',
  mergeConsentExpiredNotice:
    '15-minútový bezpečnostný limit na automatické pripojenie vypršal (alebo bola stránka obnovená). Otvorte pozývací odkaz výletu ako prihlásený používateľ pre priradenie svojho mena, alebo nižšie zahoďte lokálne dáta z režimu hosťa.',
  mergeConsentAcceptBtn: (count) => `Pripojiť k môjmu účtu (${count})`,
  mergeConsentDiscardBtn: 'Nie, cudzie zariadenie — zahodiť lokálne dáta',

  walletSummaryReadyBadge: 'Pripravené na QR platby',
  walletCopyIbanBtn: 'Kopírovať IBAN',
  walletIbanCopiedNotice: 'IBAN bol skopírovaný do schránky.',
  walletEditPaymentsBtn: 'Upraviť údaje',
  walletSetupPaymentsBtn: '+ Nastaviť platobné údaje',
  walletConfirmClearPrompt: 'Naozaj chcete vymazať svoje uložené predvolené platobné údaje?',
  walletConfirmClearBtn: 'Potvrdiť vymazanie údajov',

  pushAdvancedDisclosureSummary: 'Náhľad zamknutej obrazovky a kategórie upozornení',
  logOutBtn: GLOSSARY.sk.logOut,
  logoutConfirmTitle: (email) => `Odhlásiť sa z účtu ${email}?`,
  logoutConfirmTitleNoEmail: 'Odhlásiť sa z účtu?',
  logoutConfirmBody:
    'Vaše výlety zostanú uložené vo vašom účte. Jazyk a farebný režim na tomto zariadení zostanú zachované.',
  logoutConfirmDirtyBody:
    'Synchronizované výlety zostanú vo vašom účte, ale neodoslané zmeny na tomto zariadení sa stratia.',
  logoutPushOffNote: 'Upozornenia na tomto zariadení sa vypnú.',
  logoutOfflineNote: 'Ste offline. Na opätovné prihlásenie budete potrebovať pripojenie.',
  logoutUnsavedDraftNote: 'Máte rozpísaný neuložený formulár — pokračovaním ho zahodíte.',
  logoutPendingMergeNote: (count) =>
    count === 1
      ? 'Máte 1 výlet z režimu hosťa, ktorý ešte nie je prepojený s účtom. Odhlásením ho zahodíte.'
      : count >= 2 && count <= 4
        ? `Máte ${count} výlety z režimu hosťa, ktoré ešte nie sú prepojené s účtom. Odhlásením ich zahodíte.`
        : `Máte ${count} výletov z režimu hosťa, ktoré ešte nie sú prepojené s účtom. Odhlásením ich zahodíte.`,
  logoutConfirmDiscardBtn: 'Zahodiť a odhlásiť sa',
  wipeSignedInBtn: `${GLOSSARY.sk.logOut} a vymazať dáta z tohto zariadenia`,
  wipeGuestBtn: 'Vymazať lokálne dáta z tohto zariadenia',
  wipeConfirmSignedInCleanPrompt:
    'Odhlási vás a vymaže údaje z tohto zariadenia. Synchronizované výlety zostanú vo vašom používateľskom účte; neodoslané zmeny sa stratia.',
  wipeConfirmGuestCleanPrompt:
    'Vymaže všetky údaje tejto aplikácie z tohto prehliadača vrátane neodoslaných zmien. Bez prepojeného používateľského účtu sa k svojmu menu vo výletoch vrátite len cez pozývací odkaz a 4-miestny PIN (ak ste si ho nastavili), inak vám meno musí uvoľniť správca výletu.',
  wipeConfirmDirtyOutboxPrompt: (unsentCount, conflictCount) => {
    const total = unsentCount + conflictCount;
    if (total === 1) {
      return 'V tomto zariadení zostáva 1 neodoslaná zmena v niektorom z výletov. Odporúčame ju najprv odoslať, inak bude natrvalo zahodená.';
    }
    if (total >= 2 && total <= 4) {
      return `V tomto zariadení zostávajú ${total} neodoslané zmeny v niektorom z výletov. Odporúčame ich najprv odoslať, inak budú natrvalo zahodené.`;
    }
    return `V tomto zariadení zostáva ${total} neodoslaných zmien v niektorom z výletov. Odporúčame ich najprv odoslať, inak budú natrvalo zahodené.`;
  },
  wipeSyncFirstBtn: (count) => `Najprv odoslať (${count})`,
  wipeReviewConflictsFirstBtn: (count) => `Vyriešiť konflikty (${count})`,
  wipeConfirmProceedCleanBtn: 'Potvrdiť a vymazať zariadenie',
  wipeConfirmForceDiscardBtn: 'Zahodiť neodoslané zmeny a vymazať',

  tripHydrationLoadingTitle: (tripName) =>
    tripName ? `Otváram výlet ${tripName}…` : 'Otváram výlet…',
  tripHydrationLoadingBody: 'Načítavam výdavky a členov výletu…',
  inviteHydratingBody: 'Pripojenie prebehlo úspešne. Načítavam výdavky a členov výletu…',
  inviteHydrateFailedBody:
    'Výlet bol pridaný k vášmu zariadeniu, ale nepodarilo sa načítať jeho obsah. Skúste to znova.',
  tripHydrateFailedBody:
    'Nepodarilo sa načítať obsah výletu. Skontrolujte pripojenie a skúste to znova.',
  tripHydrateAccessDeniedBody:
    'K tomuto výletu už nemáte prístup alebo bol odstránený. Požiadajte správcu výletu o nový pozývací odkaz.',
  tripHydrationRetryBtn: 'Skúsiť znova',
  tripHydrationRetryingBtn: 'Načítavam…',
  tripHydrationDiagnosticsSummary: 'Technické podrobnosti',
  tripHydrationErrorCodeLabel: 'Kód chyby:',
  diagnosticsEmptyLabel: 'Zatiaľ bez zaznamenaných krokov',
  copyDiagnosticsBtn: 'Kopírovať podrobnosti',
  diagnosticsCopiedNotice: 'Skopírované',
  profileNoSessionHint:
    'Predvolené meno a nastavenia si môžete uložiť, keď vytvoríte výlet, pripojíte sa k výletu alebo sa prihlásite.',
  defaultProfileSaveErrorFallback: 'Predvolené meno sa nepodarilo uložiť.',

  inviteGuestVsAccountNote:
    'Funguje hneď bez registrácie (v tomto zariadení). Neskôr si môžete v Profile pridať predvolený IBAN alebo prepojiť e-mail a vytvoriť používateľský účet na zálohu výletov.',
  inviteConfirmClaimPrompt: (name) => `Pripojiť sa do výletu ako „${name}“?`,
  inviteConfirmClaimBtn: (name) => `Áno, pripojiť sa ako ${name}`,
  inviteClaimedByOtherUnlockedSubtitle:
    'Meno už používa iné zariadenie. Požiadajte správcu výletu o uvoľnenie.',
  guestWelcomeStripBody: (name) =>
    `Používate aplikáciu ako hosť (${name}). V Profile si môžete kedykoľvek vytvoriť používateľský účet pre uložený IBAN vo všetkých výletoch, upozornenia a synchronizáciu medzi zariadeniami.`,
  guestWelcomeStripOpenProfileBtn: 'Otvoriť Profil',
  guestWelcomeStripLaterBtn: 'Neskôr',
  adminConfirmResetPinPrompt: (name) =>
    `Zrušiť PIN zámok člena „${name}“? Zámok sa odstráni a platobné údaje (IBAN) tohto profilu v tomto výlete sa vymažú.`,
  adminConfirmResetPinAccountPrompt: (name) =>
    `Zrušiť dočasný PIN člena „${name}“? Odpoja sa dočasné PIN zariadenia, no účet vlastníka a jeho IBAN zostanú zachované.`,
  copyFailedLabel: 'Kopírovanie zlyhalo',
  backToBalancesBtn: '← Späť na Vyrovnanie',
  confirmDeleteSubgroupPrompt: (name) => `Zmazať podskupinu „${name}“?`,
  confirmClearTripPaymentsPrompt:
    'Vymazať vaše platobné údaje v tomto výlete? Predvolené údaje v Profile zostanú zachované.',
  mergeConsentMergedNotice: 'Výlety z režimu hosťa v tomto zariadení boli pripojené k vášmu účtu.',
  mergeConsentDiscardedNotice: 'Lokálne dáta z režimu hosťa v tomto zariadení boli zahodené.',

  qrLoadingLabel: 'Pripravujem QR kód…',
  qrLoadFailedError: 'QR kód sa nepodarilo načítať.',
  qrOfflineHint: 'QR kód sa načíta po pripojení k internetu.',
  retryActionBtn: 'Skúsiť znova',
  reloadAppBtn: 'Znova načítať aplikáciu',
  paymentHelpersFallbackHint:
    'Platobný QR kód sa nepodarilo načítať, ale platobné údaje nižšie môžete skopírovať ručne.',
  appUpdateReadyBanner: 'Je pripravená nová verzia aplikácie.',
  appUpdateActionBtn: 'Aktualizovať',
  appUpdateLaterBtn: 'Neskôr',
  appUpdateDraftConfirmPrompt:
    'Máte neuložené zmeny vo formulári. Po aktualizácii aplikácie sa neuložené zmeny stratia.',
  appUpdateDraftConfirmBtn: 'Aktualizovať aj tak',
  reloadAppDraftConfirmPrompt:
    'Máte neuložené zmeny vo formulári. Po znovunačítaní aplikácie sa neuložené zmeny stratia.',
  reloadAppDraftConfirmBtn: 'Znova načítať aj tak',
  remoteFieldUpdatedNotice:
    'Údaje boli medzitým upravené inde. Vaše rozpracované zmeny ostali zachované.',
  loadLatestBtn: 'Načítať najnovšie',
  swDeepLinkDraftBannerPrompt: (destinationLabel) =>
    `Máte neuložené zmeny vo formulári. Otvorením cieľa „${destinationLabel}“ z upozornenia ich stratíte.`,
  unsavedNavDraftBannerPrompt: (destinationLabel) =>
    `Máte neuložené zmeny. Prechod na „${destinationLabel}“ ich zahodí.`,
  swDeepLinkStayBtn: 'Zostať tu',
  swDeepLinkProceedBtn: 'Zahodiť zmeny a prejsť',
  swDeepLinkDefaultTripLabel: 'Výlet',
  swDeepLinkAccountLabel: 'Profil',
  swDeepLinkAdminLabel: GLOSSARY.sk.adminDestination,
};

const CS_UX_LAYER_STRINGS: UxLayerDictionary = {
  backToTripBtn: (tripName) => `← Zpět do výletu ${tripName}`,
  backToTripsHomeBtn: '← Zpět na výlety',
  backToInviteBtn: '← Zpět na pozvánku',
  accountPageTitle: 'Profil a nastavení',
  accountPageDesc:
    'Globální nastavení aplikace a výchozí údaje, které se automaticky použijí v nových výletech.',

  defaultProfileHeading: 'Můj výchozí profil',
  defaultProfileDesc:
    'Toto výchozí jméno se automaticky předvyplní při vytváření nového výletu (uvnitř výletu si jej můžete upravit nezávisle).',
  defaultProfileLabel: 'Výchozí jméno',
  defaultProfilePlaceholder: 'např. Jan',
  defaultProfileSaveBtn: 'Uložit výchozí jméno',
  defaultProfileSavedNotice: 'Výchozí jméno bylo uloženo.',

  globalPaymentsHeading: 'Výchozí platební údaje',
  globalPaymentsDesc:
    'Uložte si svůj IBAN, Revolut nebo švýcarský TWINT na jednom místě. Při vytvoření nebo připojení do výletu se nastaví automaticky.',
  saveGlobalPaymentsBtn: 'Uložit výchozí platby',
  savingGlobalPaymentsBtn: 'Ukládám…',
  clearGlobalPaymentsBtn: 'Smazat výchozí platby',
  globalPaymentsSavedNotice: 'Výchozí platební údaje byly uloženy.',
  globalPaymentsSavedAndSyncedNotice: (count) =>
    count === 1
      ? 'Výchozí platební údaje byly uloženy a aktualizovány v 1 aktivním výletu.'
      : `Výchozí platební údaje byly uloženy a aktualizovány v aktivních výletech (${count}).`,
  globalPaymentsPreservedCustomNotice: (updated, preserved) =>
    updated > 0
      ? `Výchozí platební údaje byly uloženy a aktualizovány v aktivních výletech (${updated}). Výlety s vlastními údaji (${preserved}) zůstaly zachovány.`
      : `Výchozí platební údaje byly uloženy. Výlety s vlastními platebními údaji (${preserved}) zůstaly zachovány beze změny.`,
  globalPaymentsSkippedUnprotectedSuffix: (count) =>
    count === 1
      ? '1 výlet bez zamknutého jména nebyl aktualizován — zamkněte si v něm jméno na účet nebo PIN a pak v něm použijte své platební údaje.'
      : count >= 2 && count <= 4
        ? `${count} výlety bez zamknutého jména nebyly aktualizovány — zamkněte si v nich jméno na účet nebo PIN a pak v nich použijte své platební údaje.`
        : `${count} výletů bez zamknutého jména nebylo aktualizováno — zamkněte si v nich jméno na účet nebo PIN a pak v nich použijte své platební údaje.`,
  globalPaymentsClearedNotice: 'Výchozí platební údaje byly smazány.',
  overwriteCustomTripsBtn: (count) =>
    count === 1
      ? 'Přepsat i vlastní údaje v 1 výletu'
      : `Přepsat i vlastní údaje ve všech výletech (${count})`,
  overwriteCustomTripsConfirmPrompt: (count) =>
    count === 1
      ? 'Nahradit vlastní platební údaje v 1 aktivním výletu vašimi výchozími údaji z Profilu?'
      : count >= 2 && count <= 4
        ? `Nahradit vlastní platební údaje ve ${count} aktivních výletech vašimi výchozími údaji z Profilu?`
        : `Nahradit vlastní platební údaje v ${count} aktivních výletech vašimi výchozími údaji z Profilu?`,
  applyingToActiveTripsBtn: 'Aktualizuji aktivní výlety…',
  appliedToActiveTripsNotice: (count) =>
    count === 1
      ? 'Výchozí platební údaje byly použity v 1 aktivním výletu.'
      : `Výchozí platební údaje byly použity v aktivních výletech (${count}).`,

  appearanceHeading: 'Vzhled a jazyk',
  snowSwitchLabel: 'Sněžení',
  snowSwitchDesc: 'Jemné vločky na pozadí aplikace. Platí jen pro toto zařízení.',
  snowReducedMotionDesc:
    'Sněžení je vypnuté, protože máte v zařízení zapnuté omezení pohybu.',
  snowForcedColorsDesc:
    'Sněžení je vypnuté v režimu vysokého kontrastu (forced colors).',
  snowNoticeAriaLabel: 'Oznámení o sněžení',
  snowNoticeBody: (appearanceTitle) =>
    `Sněží! Sněžení můžete kdykoli vypnout také v části ${GLOSSARY.cs.profileDestination} → ${appearanceTitle}.`,
  snowNoticeTurnOffBtn: 'Vypnout sněžení',
  snowNoticeKeepOnBtn: 'Nechat sněžit',
  snowTurnedOffAnnouncement: 'Sněžení je vypnuté.',
  snowKeptOnAnnouncement: 'Sněžení zůstává zapnuté.',
  accountSyncSafetyHeading: 'Data v tomto zařízení',
  deviceSafetyIntroDesc:
    'Aplikaci používáte bez účtu, takže přístup k výletům je uložený jen v tomto zařízení.',
  authTablistAriaLabel: 'Přihlášení nebo vytvoření uživatelského účtu',

  roleAdminBadge: 'Jste správce tohoto výletu',
  roleMemberBadge: 'Člen výletu',
  currentAdminsLabel: (names) => `Správci výletu: ${names}`,

  inviteCardHeading: 'Pozvat do výletu',
  inviteCardDesc: 'Pošlete odkaz nebo ukažte QR kód přátelům pro okamžité připojení do výletu.',
  shareInviteBtn: 'Sdílet odkaz',
  confirmRotateLinkPrompt:
    'Vygenerováním nového odkazu okamžitě přestane platit dosavadní zvací odkaz i QR kód sdílený v chatu. Stávající členové zůstanou ve výletu.',
  confirmRotateLinkBtn: 'Potvrdit nový odkaz',
  inviteLinkRotatedNotice: 'Nový zvací odkaz byl vygenerován. Předchozí odkaz již neplatí.',

  membersCardHeading: 'Členové a správci',
  membersCardDesc: (count) => `Aktivní členové tohoto výletu (${count}).`,
  badgeYou: 'já',
  badgeAdmin: 'Správce',
  badgeJoined: 'Ve výletu',
  badgeUnjoined: 'Čeká na připojení',
  badgePin: 'PIN',
  badgeAccount: 'Účet',

  makeAdminBtn: 'Nastavit jako správce',
  removeAdminBtn: 'Odebrat správce',
  unjoinedAdminHint: 'Správcem se může stát po připojení přes pozvánku',
  guestAdminHint: 'Pro roli správce potřebuje účet',
  confirmSelfDemotePrompt: 'Opravdu se chcete vzdát správcovských práv v tomto výletu?',
  confirmSelfDemoteBtn: 'Potvrdit odebrání',
  adminPromotedNotice: (name) => `${name} je nyní správcem tohoto výletu.`,
  adminRemovedNotice: (name) => `Správcovská práva pro člena ${name} byla odebrána.`,

  addMemberLabel: 'Nový člen výletu (může si profil převzít přes pozvánku)',
  addMemberPlaceholder: 'např. Martin',
  addMemberBtn: '+ Přidat člena do výletu',
  addingMemberBtn: 'Přidávám…',
  memberAddedNotice: (name) => `Člen ${name} byl přidán do výletu.`,
  memberAddErrorFallback: 'Nepodařilo se přidat člena do výletu.',

  advancedAdminSummary:
    'Pokročilé nástroje správce (sloučení duplikátů, uvolnění profilu a zrušení PIN kódu)',
  confirmMergeMembersPrompt: (src, dst) =>
    `Opravdu chcete sloučit člena ${src} do člena ${dst}? Všechny výdaje a podíly se převedou na ${dst} a duplikát ${src} se archivuje.`,
  confirmMergeMembersBtn: 'Potvrdit sloučení',
  releaseClaimHeading: 'Uvolnit převzatý profil člena',
  releaseClaimDesc:
    'Pokud profil omylem převzal jiný účastník nebo špatné zařízení, uvolněním se zruší přiřazení účtu, PIN zámek i platební údaje tohoto profilu. Správný člen si jej pak může převzít přes pozvánku.',
  releaseClaimBtn: 'Uvolnit profil',
  confirmReleaseClaimPrompt: (memberName) =>
    `Opravdu chcete uvolnit profil člena ${memberName}? Aktuálně připojené zařízení ztratí přístup k celému výletu a jeho PIN i platební údaje budou smazány. Pokud šlo o neoprávněné připojení, poté v sekci Pozvat vygenerujte také nový zvací odkaz.`,
  confirmReleaseClaimBtn: 'Potvrdit uvolnění',
  releaseClaimDoneNotice: (memberName) =>
    `Profil člena ${memberName} byl uvolněn a je připraven k novému převzetí přes pozvánku.`,

  newSubgroupBtn: '+ Nová podskupina',

  myTripSettingsHeading: 'Moje nastavení v tomto výletu',
  myTripSettingsUnclaimedNotice:
    'V tomto výletu zatím nemáte převzatý vlastní profil člena. Otevřete pozvánku skupiny pro převzetí svého jména.',
  myTripNicknameLabel: 'Moje přezdívka v tomto výletu',
  myTripNicknameDesc:
    'Přepíše vaše jméno zpětně ve všech záznamech tohoto výletu beze změny ostatních výletů.',

  tripProtectionHeading: 'Ochrana mého jména',
  tripProtectionGuestLabel: 'Bez účtu',
  tripProtectionGuestPinLabel: 'Bez účtu + PIN',
  tripProtectionAccountLabel: 'Účet',
  tripProtectionAccountPinLabel: 'Účet + PIN',
  tripProtectionGuestDesc:
    'Jméno je otevřené přes zvací odkaz. Přidejte 4místný PIN nebo si vytvořte účet pro IBAN, upozornění a ochranu výdajů.',
  tripProtectionGuestPinDesc:
    'Chráněno 4místným PIN kódem. Můžete uložit IBAN pro tento výlet a zapnout upozornění na tomto zařízení.',
  tripProtectionAccountDesc:
    'Chráněno vaším účtem. Výdaje, IBAN i upozornění zůstanou synchronizované na všech vašich zařízeních.',
  tripProtectionAccountPinDesc:
    'Chráněno vaším účtem s dočasným PIN přístupem pro další zařízení. Platební údaje a PIN spravuje jen vlastník účtu.',
  tripProtectionTempPinGuestDesc:
    'Jste připojeni dočasným PIN kódem. Úprava jména, platebních údajů a PIN kódu patří vlastníkovi účtu.',
  tripProtectionUpgradeAccountBtn: 'Vytvořit účet v Profilu →',
  tripLockAccountBtn: 'Zamknout toto jméno na můj účet',
  tripLockAccountBusy: 'Zamykám na účet…',
  tripLockAccountConfirmLabel:
    'Rozumím, že ostatní nepřihlášená zařízení na tomto jméně budou odpojena',
  tripLockAccountConfirmErr: 'Nejprve potvrďte odpojení ostatních zařízení.',
  tripLockAccountSuccess: 'Jméno je nyní zamknuté na váš účet.',
  tripLockAccountSharedPinNote:
    'Toto jméno chrání sdílený PIN nastavený na jiném zařízení. Pokud znáte aktuální PIN, nejprve jej níže vypněte a pak jméno zamkněte na účet (vypnutí smaže uložené platební údaje tohoto výletu) — nebo požádejte správce výletu o reset PINu.',
  tripLockAccountOwnedByOtherErr: 'Toto jméno je už zamknuté na jiný účet.',
  tripLockAccountDisconnectedErr:
    'Toto jméno už není propojeno s tímto zařízením. Otevřete výlet znovu přes zvací odkaz.',
  tripIbanLockedTitle: 'Pro uložení IBAN přidejte PIN nebo účet',
  tripIbanLockedBody:
    'Protože používáte jméno bez účtu, nastavte si níže 4místný PIN nebo si vytvořte účet v Profilu. Vaše platební údaje tak bude moci upravovat jen vlastník profilu.',
  tripIbanOwnerOnlyBody: 'Platební údaje tohoto profilu může upravovat jen přihlášený vlastník účtu.',
  tripIbanJumpToPinBtn: 'Nastavit 4místný PIN níže',
  pinConfirmEvictLabel: 'Odpojit ostatní nepřihlášená zařízení od tohoto jména',
  pinConfirmEvictRequiredErr: 'Potvrďte nejprve odpojení ostatních zařízení.',
  pinDisableClearsIbanHint:
    'Vypnutím PIN kódu bez účtu se smažou také vaše platební údaje (IBAN) v tomto výletu.',
  pinAccountOwnerNoCurrentPinHint:
    'Jako vlastník účtu můžete PIN změnit nebo vypnout přímo bez původního PIN kódu. Dočasná PIN zařízení se odpojí a váš IBAN zůstane zachován.',
  pinAccountOwnerUpdateBtn: 'Uložit nový PIN',

  tripPaymentsHeading: 'Platební údaje pro tento výlet',
  tripPaymentsDesc:
    'Vyberte, zda se mají v tomto výletu zobrazit vaše globální platební údaje z Profilu nebo vlastní údaje jen pro tento výlet.',
  tripPaymentsFirstTimeHint:
    'Zadejte svůj IBAN, Revolut nebo švýcarský TWINT. Ostatní členové výletu uvidí platební QR kód u tlačítka Zaplatit.',
  saveAlsoGlobalCheckboxLabel: 'Uložit i jako výchozí v Profilu pro další výlety',
  tripPaymentsModeAriaLabel: 'Režim platebních údajů pro tento výlet',
  tripPaymentsModeGlobal: 'Použít moje globální platební údaje',
  tripPaymentsModeCustom: 'Vlastní údaje jen pro tento výlet',
  tripPaymentsGlobalEmptyBody:
    'V Profilu zatím nemáte uložené výchozí platební údaje. Nastavte si je jednou a použijí se ve všech výletech.',
  tripPaymentsSetupGlobalCta: 'Nastavit globální platební údaje v Profilu →',
  tripPaymentsEditGlobalLink: 'Upravit globální údaje v Profilu →',
  tripPaymentsSyncedBadge: 'Aktivní v tomto výletu',
  tripPaymentsUnsyncedHint:
    'Vaše globální platební údaje zatím nejsou zapsány v tomto výletu.',
  tripPaymentsCustomStillActiveWarning:
    'V tomto výletu zatím zůstávají aktivní vaše vlastní platební údaje, dokud nepoužijete globální údaje.',
  tripPaymentsApplyGlobalBtn: 'Použít globální údaje v tomto výletu',
  tripPaymentsOverwriteWithGlobalBtn: 'Přepsat a použít globální údaje',
  tripPaymentsCustomHint:
    'Tyto údaje platí výhradně pro tento výlet a nepřepíší vaše výchozí platební údaje v Profilu.',
  tripPaymentsClearForTripBtn: 'Nesdílet v tomto výletu',
  tripPaymentsAppliedGlobalNotice: 'Globální platební údaje byly použity pro tento výlet.',
  walletAccountRequiredTitle: 'Globální platební údaje vyžadují účet',
  walletAccountRequiredBody:
    'Vytvořte si účet výše, aby se váš IBAN dal použít ve všech výletech. Pro jeden výlet bez účtu stačí nastavit 4místný PIN v nastavení výletu.',

  tripMuteHeading: 'Upozornění pro tento výlet',
  tripMuteSwitchLabel: 'Ztlumit upozornění pro tento výlet',

  tripAdminCardHeading: 'Správa výletu',
  renameTripLabel: 'Název výletu nebo skupiny',
  renameTripBtn: 'Uložit název výletu',
  renamingTripBtn: 'Ukládám…',
  tripRenamedNotice: 'Název výletu byl aktualizován.',
  tripSettleSectionHeading: 'Archivace výletu',
  tripSettleSectionDesc:
    'Archivovaný výlet se přesune na úvodní obrazovce mezi Archivované výlety. Kdykoliv jej můžete znovu obnovit mezi aktivní.',
  confirmSettleUnsettledPrompt: (count) => {
    const phrase =
      count === 1
        ? 'zbývá 1 nevyrovnaný převod'
        : count >= 2 && count <= 4
          ? `zbývají ${count} nevyrovnané převody`
          : `zbývá ${count} nevyrovnaných převodů`;
    return `V tomto výletu ještě ${phrase}. Opravdu chcete výlet archivovat?`;
  },
  confirmSettleTripBtn: 'Archivovat i tak',
  tripSettledNotice: 'Výlet byl archivován.',
  tripReopenedNotice: 'Výlet byl obnoven mezi aktivní výlety.',

  globalAccountShortcutTitle: 'Globální nastavení a Profil',
  globalAccountShortcutDesc:
    'Jazyk, barevný režim, záloha účtu, upozornění a výchozí platební údaje.',
  globalAccountShortcutBtn: 'Otevřít Profil →',

  expensesCountHeading: (count) => `Výdaje (${count})`,
  expensesFilterToggleBtn: 'Filtrovat',
  expensesMoreToolsBtn: 'Export a historie',
  expensesFilterOnlyMine: 'Jen výdaje se mnou',
  expensesClearFiltersBtn: 'Zrušit filtry',
  expensesDayTotalLabel: (amount) => `Celkem ${amount}`,
  expensesYouPaidSubtitle: (amount) => `Zaplatili jste ${amount}`,
  expensesMemberPaidSubtitle: (name, amount) => `Platil: ${name} · ${amount}`,
  expensesGroupSummaryAll: (count) => `Všichni (${count})`,
  expensesGroupSummaryPeople: (count) =>
    count === 1
      ? '1 osoba'
      : count >= 2 && count <= 4
        ? `${count} lidé`
        : `${count} lidí`,
  expensesImpactOwedToYou: 'vrátí vám',
  expensesImpactYourShare: 'váš podíl',
  expensesImpactNotInvolved: 'mimo vás',
  expensesImpactSettlement: 'vyrovnání',
  expensesOriginalFxLabel: (amount) => `Původní částka: ${amount}`,
  expensesDuplicateBtn: 'Duplikovat',
  expenseDuplicateDraftNotice:
    'Kopie výdaje — upravte potřebné údaje a uložte jako nový záznam.',

  settlementsGroupYouOwe: 'Máte zaplatit',
  settlementsGroupOwedToYou: 'Mají vám poslat',
  settlementsGroupOthers: 'Ostatní převody ve výletu',
  settlementRemindBtn: 'Připomenout',
  settlementRemindCopiedShort: 'Připomínka zkopírována',
  settlementRemindMessage: (fromName, toName, amount, tripName, url) =>
    `Ahoj ${fromName}, vyrovnání za ${tripName}: ${amount} → ${toName} (QR kód a platební údaje najdeš zde): ${url}`,
  settlementRemindCopiedNotice: (fromName) =>
    `Připomínka k platbě pro člena ${fromName} (s odkazem) byla zkopírována do schránky.`,

  missingPaymentBannerTitle: (amount) =>
    `Ostatní vám mají poslat ${amount} — doplňte si platební údaje`,
  missingPaymentBannerBody:
    'Přidejte si IBAN, Revolut nebo švýcarský TWINT na kartě Výlet, aby vám členové mohli snadno zaplatit.',
  missingPaymentBannerCta: 'Doplnit platební údaje →',
  missingPaymentBannerDismissBtn: 'Později',

  requestPaymentDetailsBtn: (_name) => 'Požádat o platební údaje',
  requestPaymentDetailsMessageJoined: (toName, amount, tripName, url) =>
    `Ahoj ${toName}, doplň si prosím platební údaje (IBAN, Revolut nebo TWINT) ve výletu ${tripName}, ať ti mohu poslat ${amount}: ${url}`,
  requestPaymentDetailsMessageUnjoined: (toName, amount, tripName, inviteUrl) =>
    inviteUrl
      ? `Ahoj ${toName}, připoj se prosím do výletu ${tripName} a doplň si platební údaje (IBAN, Revolut nebo TWINT), ať ti mohu poslat ${amount}: ${inviteUrl}`
      : `Ahoj ${toName}, otevři prosím pozvánku na výlet ${tripName} a doplň si platební údaje (IBAN, Revolut nebo TWINT), ať ti mohu poslat ${amount}.`,
  requestPaymentDetailsCopiedNotice: (toName) =>
    `Zpráva s žádostí o platební údaje pro člena ${toName} byla zkopírována do schránky.`,

  actionUndoBtn: 'Vrátit zpět',
  settlementInPlaceDoneBadge: 'Uhrazeno',
  settlementInPlaceUndoBtn: 'Zpět',
  settlementRecordedSubtitle: 'Zaznamenaná úhrada',
  settlementUndoBtn: 'Zrušit vyrovnání',
  settlementUndoneNotice: 'Vyrovnání bylo zrušeno.',
  settlementLockedPartyHint:
    'Zrušit vyrovnání může pouze plátce, příjemce nebo správce výletu.',

  demoHomeSectionHeading: 'Ukázkový výlet',
  demoHomeBadge: 'Pouze pro čtení',
  demoHomeCardSubtitle: '10 členů (A–J) · 18 výdajů (EUR, CHF, CZK) · QR náhledy',
  demoHomeOpenBtn: 'Otevřít ukázku →',
  demoReadOnlyBannerTitle:
    'Prohlížíte si ukázkový výlet (pouze pro čtení — změny se nikam neukládají)',
  demoReadOnlyBannerBody:
    'Pohled člena Adam: rozklikněte výdaje, vyzkoušejte QR platbu na kartě Vyrovnání nebo grafy ve Statistikách.',
  demoCreateOwnTripBtn: '+ Vytvořit vlastní výlet',
  demoGroupReadOnlyNote:
    'Toto je ukázkový výlet pouze pro čtení. Úpravy členů, skupin a nastavení výletu jsou vypnuté.',
  demoPaymentQrPreviewNote:
    'Ukázkový režim: QR kód je vygenerován ze syntetického testovacího IBANu — neskenujte jej pro reálnou platbu.',
  demoReadOnlyError: 'Ukázkový výlet je pouze pro čtení.',

  headerAdminRequestsBtn: (count) => `Žádosti (${count})`,
  homeEmptyInviteOnly:
    'Zatím nemáte žádný aktivní výlet. Otevřete zvací odkaz od přátel nebo si níže prohlédněte ukázkový výlet.',
  inviteOnlyStageTitle: (appName) => `${appName} funguje na pozvánky`,
  inviteOnlyStageBody:
    'Vytváření nových výletů je dostupné pro členy existujících výletů s ověřeným e-mailem, aby zůstala služba chráněna před spamem. Otevřete zvací odkaz od přátel nebo si jedním kliknutím vyzkoušejte ukázkový výlet.',
  inviteOnlyTryDemoCta: 'Vyzkoušet ukázkový výlet →',
  inviteOnlySignInHint: 'Už máte propojený účet z jiného zařízení?',
  inviteOnlySignInCta: 'Přihlásit se k existujícímu účtu →',
  stageCloseBtn: 'Zavřít',

  requestGateChecklistTitle: 'Před požádáním o nový výlet',
  requestGateStepMemberDone: '1. Jste členem existujícího výletu',
  requestGateStepEmailLinkPending: '2. Propojte si účet s e-mailem a heslem',
  requestGateStepEmailLinkDesc:
    'Propojený a ověřený e-mail jednoznačně identifikuje vaši žádost při schválení správcem a zálohuje vaše výlety.',
  requestGateLinkEmailCta: 'Propojit e-mail v Profilu →',
  requestGateStepVerifyFuture: '3. Potvrďte e-mail odkazem a odešlete žádost',

  requestGateStepEmailLinkedDone: '2. Účet je propojený s e-mailem',
  requestGateStepVerifyPending: '3. Potvrďte svou e-mailovou adresu',
  requestGateVerifyDesc:
    'Otevřete ověřovací e-mail ve své schránce a klikněte na potvrzovací odkaz. Po návratu do aplikace se ověření zkontroluje automaticky nebo klikněte níže.',
  resendVerificationEmailBtn: 'Znovu odeslat ověřovací e-mail',
  checkEmailVerifiedBtn: 'E-mail mám potvrzený — zkontrolovat',
  verificationEmailSentNotice:
    'Ověřovací e-mail byl znovu odeslán. Zkontrolujte doručenou poštu i složku Spam.',
  emailStillUnverifiedNotice:
    'E-mail zatím není potvrzen. Klikněte na odkaz v ověřovacím e-mailu a zkuste to znovu.',
  emailVerifiedSuccessNotice:
    'E-mail byl úspěšně ověřen. Nyní můžete požádat o vytvoření nového výletu.',

  requestGateCapReachedTitle: 'Máte 2 otevřené žádosti čekající na schválení',
  requestGateCapReachedBody:
    'Najednou můžete mít nejvýše 2 čekající žádosti o vytvoření výletu. Po schválení nebo zrušení jedné z nich můžete požádat o další výlet.',

  requestTripFormTitle: 'Požádat o vytvoření nového výletu',
  requestTripAdminTransparencyNote:
    'Nové výlety ručně schvaluje správce platformy. Při posouzení žádosti uvidí vaše jméno, ověřený e-mail a název výletu (ostatní členové výletu váš e-mail neuvidí).',
  requestTripSubmitBtn: 'Požádat o vytvoření výletu',
  requestTripSubmittingBtn: 'Odesílám žádost…',
  requestTripSubmittedBanner: (tripName) =>
    `Žádost o výlet „${tripName}“ byla odeslána ke schválení.`,

  myRequestsSectionHeading: 'Žádosti o vytvoření výletu',
  myRequestPendingBadge: 'Čeká na schválení',
  myRequestRejectedBadge: 'Zamítnuto',
  myRequestPendingDesc:
    'Po schválení správcem se výlet automaticky zobrazí mezi vašimi aktivními výlety.',
  myRequestRejectedDesc: 'Tato žádost o vytvoření výletu nebyla schválena.',
  cancelTripRequestBtn: 'Zrušit žádost',
  cancelTripRequestConfirmPrompt: (tripName) => `Zrušit žádost o výlet „${tripName}“?`,
  dismissRejectedRequestBtn: 'Skrýt',

  accountEmailVerifiedBadge: 'Ověřený e-mail',
  accountEmailUnverifiedBadge: 'Čeká na ověření e-mailu',
  accountEmailLinkedSentNotice:
    'Účet byl propojen. Na váš e-mail jsme odeslali ověřovací odkaz — potvrďte jej pro možnost žádat o nové výlety.',
  accountEmailSignedInVerifiedNotice:
    'Účet byl úspěšně přihlášen a e-mail je již ověřený.',
  accountEmailSignedInUnverifiedNotice:
    'Přihlášení proběhlo úspěšně. Váš e-mail ještě čeká na ověření — potvrďte odkaz v doručené poště nebo si jej níže nechte poslat znovu.',
  accountEmailSignInOrLinkHint:
    'Zadejte e-mail a heslo pro zálohování nového účtu nebo pro přihlášení k existujícímu účtu z jiného zařízení.',
  continueToTripRequestBtn: '← Pokračovat k žádosti o výlet',
  accountDiagnosticsSummary: 'Technické údaje',
  appVersionLabel: 'Verze aplikace',
  accountIdLabel: 'ID účtu (UID)',
  copyAccountIdBtn: 'Kopírovat ID',
  accountIdCopiedNotice: 'ID účtu bylo zkopírováno do schránky.',
  wipeBlockedDbsLabel: 'Nevymazané lokální databáze',
  inviteSwitchContinueBtn: 'Pokračovat i tak',
  busyClearingLabel: 'Mažu…',
  busyLoggingOutLabel: 'Odhlašuji…',

  adminPanelHeading: (count) => `Schvalování nových výletů (${count})`,
  adminPanelDesc:
    'Ruční schválení vytvoří výlet pro žadatele bez vašeho přidání mezi členy výletu.',
  adminRefreshBtn: 'Obnovit',
  adminRefreshingBtn: 'Obnovuji…',
  adminPanelEmpty: 'Momentálně nečekají žádné nové žádosti o vytvoření výletu.',
  adminRequesterLabel: 'Žadatel',
  adminContextTripLabel: (tripName) => `Člen výletu: ${tripName}`,
  adminMembersPreviewLabel: (names) => `Členové při startu: ${names}`,
  adminApproveBtn: 'Schválit výlet',
  adminRejectBtn: 'Zamítnout',
  adminConfirmRejectPrompt: (tripName) =>
    `Opravdu chcete zamítnout žádost o vytvoření výletu „${tripName}“?`,
  adminConfirmRejectBtn: 'Potvrdit zamítnutí',
  adminApprovedNotice: (tripName) => `Výlet „${tripName}“ byl schválen a vytvořen.`,
  adminRejectedNotice: (tripName) => `Žádost o výlet „${tripName}“ byla zamítnuta.`,

  emptyTripInviteCalloutTitle: 'Pozvěte přátele do tohoto výletu',
  emptyTripInviteCalloutBody:
    'Sdílejte zvací odkaz nebo QR kód na kartě Výlet, aby se ostatní členové mohli připojit a zapisovat společné výdaje.',
  emptyTripInviteCalloutCta: 'Pozvat přátele →',
  generateInitialInviteDesc:
    'Vygenerujte zvací odkaz jedním kliknutím a sdílejte jej s přáteli.',
  generateInitialInviteBtn: 'Vygenerovat zvací odkaz',
  generatingInitialInviteBtn: 'Generuji odkaz…',
  initialInviteLinkReadyNotice: 'Zvací odkaz je připraven ke sdílení.',
  inviteAskAdminHint: 'O zvací odkaz nebo QR kód požádejte správce tohoto výletu.',

  profilePillDefaultLabel: GLOSSARY.cs.profileDestination,
  profilePillAriaLabel: (displayName, unverified) => {
    const base = displayName ? `${displayName} · Profil` : 'Profil a nastavení';
    return unverified ? `${base} — čeká na ověření e-mailu` : base;
  },
  manualSyncBtnLabel: 'Obnovit',
  manualSyncBtnAriaLabel: 'Obnovit · zkontrolovat nové změny',
  statusOnlineCompact: (hhmm) => `Synchronizováno · ${hhmm}`,
  statusLastSyncedAt: (hhmm) => `Poslední synchronizace ${hhmm}`,
  statusNotSyncedYet: 'Zatím nesynchronizováno',
  statusOfflineUnsynced: 'Jste offline',
  manualSyncUpdatedAt: (hhmm) => `Aktualizováno · ${hhmm}`,
  manualSyncJustUpdated: 'Právě aktualizováno',
  manualSyncFailed: 'Nepodařilo se aktualizovat',
  passiveSyncUpdatedCue: 'Výlet byl aktualizován',

  homeReturningUserHint: 'Máte již výlety na jiném zařízení?',
  homeReturningUserSignInBtn: 'Přihlásit se k účtu',
  inviteSignInExistingHint: 'Už máte uživatelský účet? Přihlaste se a výlety se propojí.',
  inviteSignInExistingBtn: 'Přihlásit se k existujícímu účtu',
  autoReturnedSignedInBanner: 'Přihlášení proběhlo úspěšně. Vaše výlety byly načteny.',

  inboxModalTitle: 'Upozornění',
  inboxButtonAriaLabel: (count) => {
    if (count <= 0) return 'Upozornění';
    const badge = count > 99 ? '99+' : String(count);
    if (count === 1) return `Upozornění · ${badge} nepřečtené`;
    if (count >= 2 && count <= 4) return `Upozornění · ${badge} nepřečtená`;
    return `Upozornění · ${badge} nepřečtených`;
  },
  inboxMarkAllReadBtn: 'Označit vše jako přečtené',
  inboxClearHistoryBtn: 'Smazat historii',
  inboxConfirmClearPrompt: 'Opravdu chcete smazat celou historii upozornění v tomto zařízení?',
  inboxConfirmClearBtn: 'Potvrdit smazání',
  inboxDiscardDraftPrompt:
    'Máte rozepsaný neuložený výdaj. Chcete jej zahodit a přejít na vybrané upozornění?',
  inboxDiscardDraftConfirmBtn: 'Zahodit rozepsaný výdaj',
  inboxEmptyTitle: 'Žádná nová upozornění',
  inboxEmptyBody: 'Zde se zobrazí nové výdaje, vyrovnání a schválení vašich výletů.',
  inboxEnablePushHint: 'Chcete dostávat upozornění i při zavřené aplikaci?',
  inboxEnablePushCta: 'Nastavit push upozornění v Profilu →',
  inboxPinnedAdminHeading: (count) => `Čeká na schválení (${count})`,
  inboxPinnedAdminOpenCta: 'Posoudit v Admin panelu →',
  inboxUnreadBadge: 'Nové',
  inboxTripApprovedTitle: (tripName) => `Výlet „${tripName}“ byl schválen`,
  inboxTripApprovedGeneric: 'Vaše žádost o výlet byla schválena',
  inboxExpenseGenericActivity: (tripName) =>
    tripName ? `Nová aktivita ve výletu ${tripName}` : 'Nová aktivita ve výletu',
  inboxExpenseDeletedLabel: (tripName) =>
    tripName ? `Výdaj byl odstraněn (${tripName})` : 'Výdaj byl odstraněn',
  inboxTripUnavailableNotice: 'Tento výlet již v tomto účtu není dostupný.',
  inboxItemExpenseAdded: (actor, desc, amount) => `Nový výdaj: ${desc} · ${amount} (${actor})`,
  inboxItemExpenseUpdated: (actor, desc, amount) =>
    `Upravený výdaj: ${desc} · ${amount} (${actor})`,
  inboxItemExpenseRestored: (actor, desc, amount) =>
    `Obnovený výdaj: ${desc} · ${amount} (${actor})`,
  inboxItemSettlementRecorded: (actor, amount) => `Zaznamenaná úhrada · ${amount} (${actor})`,
  inboxItemFallbackExpense: (desc, amount) => `${desc} · ${amount}`,

  profileHeroGuestBadge: `${GLOSSARY.cs.guestModeBadge} v tomto zařízení`,
  profileHeroGuestDesc:
    'Aplikaci můžete používat bez účtu. Volitelné přihlášení zálohuje vaše výlety pro případ ztráty telefonu nebo přechodu na jiné zařízení.',
  profileEditNameBtn: 'Upravit jméno',
  profileUnnamedPlaceholder: 'Nepojmenovaný profil',
  authTabSignIn: GLOSSARY.cs.logIn,
  authTabCreateAccount: GLOSSARY.cs.signUp,
  authOpenSignInBtn: GLOSSARY.cs.logIn,
  authOpenCreateBtn: GLOSSARY.cs.signUp,
  authSignInDesc: (appName) => `Zadejte e-mail a heslo svého stávajícího účtu ${appName}.`,
  authCreateDesc: 'Propojí vaše aktuální výlety s novým e-mailem a heslem (min. 14 znaků).',
  authSignInSubmitBtn: GLOSSARY.cs.logIn,
  authSigningInBtn: 'Přihlašuji…',
  authCreateSubmitBtn: GLOSSARY.cs.signUp,
  authCreatingBtn: 'Vytvářím účet…',
  authShowPasswordAria: 'Zobrazit heslo',
  authHidePasswordAria: 'Skrýt heslo',
  authPasswordLengthProgress: (len) => `Minimálně 14 znaků (${len}/14)`,
  authPasswordLengthMet: (len) => `Délka hesla je v pořádku (${len} znaků)`,
  authSwitchToSignInCallout:
    'Tento e-mail již má vytvořený účet. Přepněte se na přihlášení jedním kliknutím.',
  authSwitchToSignInBtn: `Přepnout na ${GLOSSARY.cs.logIn} →`,

  mergeConsentHeading: (count) =>
    count === 1
      ? 'Našli jsme 1 rozpracovaný výlet v tomto prohlížeči'
      : count >= 2 && count <= 4
        ? `Našli jsme ${count} rozpracované výlety v tomto prohlížeči`
        : `Našli jsme ${count} rozpracovaných výletů v tomto prohlížeči`,
  mergeConsentBody:
    'V tomto prohlížeči jsme našli rozpracované lokální výlety z režimu hosta. Chcete je připojit ke svému účtu, nebo jde o cizí zařízení?',
  mergeConsentExpiredNotice:
    '15minutový bezpečnostní limit pro automatické připojení vypršel (nebo byla stránka obnovena). Otevřete zvací odkaz výletu jako přihlášený uživatel pro přiřazení svého jména, nebo níže zahoďte lokální data režimu hosta.',
  mergeConsentAcceptBtn: (count) => `Připojit k mému účtu (${count})`,
  mergeConsentDiscardBtn: 'Ne, cizí zařízení — zahodit lokální data',

  walletSummaryReadyBadge: 'Připraveno pro QR platby',
  walletCopyIbanBtn: 'Kopírovat IBAN',
  walletIbanCopiedNotice: 'IBAN byl zkopírován do schránky.',
  walletEditPaymentsBtn: 'Upravit údaje',
  walletSetupPaymentsBtn: '+ Nastavit platební údaje',
  walletConfirmClearPrompt: 'Opravdu chcete smazat své uložené výchozí platební údaje?',
  walletConfirmClearBtn: 'Potvrdit smazání údajů',

  pushAdvancedDisclosureSummary: 'Náhled zamčené obrazovky a kategorie upozornění',
  logOutBtn: GLOSSARY.cs.logOut,
  logoutConfirmTitle: (email) => `Odhlásit se z účtu ${email}?`,
  logoutConfirmTitleNoEmail: 'Odhlásit se z účtu?',
  logoutConfirmBody:
    'Vaše výlety zůstanou uložené ve vašem účtu. Jazyk a barevný režim na tomto zařízení zůstanou zachovány.',
  logoutConfirmDirtyBody:
    'Synchronizované výlety zůstanou ve vašem účtu, ale neodeslané změny na tomto zařízení se ztratí.',
  logoutPushOffNote: 'Upozornění na tomto zařízení se vypnou.',
  logoutOfflineNote: 'Jste offline. K opětovnému přihlášení budete potřebovat připojení.',
  logoutUnsavedDraftNote: 'Máte rozepsaný neuložený formulář — pokračováním jej zahodíte.',
  logoutPendingMergeNote: (count) =>
    count === 1
      ? 'Máte 1 výlet z režimu hosta, který ještě není propojený s účtem. Odhlášením ho zahodíte.'
      : count >= 2 && count <= 4
        ? `Máte ${count} výlety z režimu hosta, které ještě nejsou propojené s účtem. Odhlášením je zahodíte.`
        : `Máte ${count} výletů z režimu hosta, které ještě nejsou propojené s účtem. Odhlášením je zahodíte.`,
  logoutConfirmDiscardBtn: 'Zahodit a odhlásit se',
  wipeSignedInBtn: `${GLOSSARY.cs.logOut} a smazat data z tohoto zařízení`,
  wipeGuestBtn: 'Smazat lokální data z tohoto zařízení',
  wipeConfirmSignedInCleanPrompt:
    'Odhlásí vás a vymaže data z tohoto zařízení. Synchronizované výlety zůstanou ve vašem uživatelském účtu; neodeslané změny se ztratí.',
  wipeConfirmGuestCleanPrompt:
    'Vymaže všechna data této aplikace z tohoto prohlížeče včetně neodeslaných změn. Bez propojeného uživatelského účtu se ke svému jménu ve výletech vrátíte jen přes zvací odkaz a 4místný PIN (pokud jste si jej nastavili), jinak vám jméno musí uvolnit správce výletu.',
  wipeConfirmDirtyOutboxPrompt: (unsentCount, conflictCount) => {
    const total = unsentCount + conflictCount;
    if (total === 1) {
      return 'V tomto zařízení zůstává 1 neodeslaná změna v některém z výletů. Doporučujeme ji nejprve odeslat, jinak bude trvale zahozena.';
    }
    if (total >= 2 && total <= 4) {
      return `V tomto zařízení zůstávají ${total} neodeslané změny v některém z výletů. Doporučujeme je nejprve odeslat, jinak budou trvale zahozeny.`;
    }
    return `V tomto zařízení zůstává ${total} neodeslaných změn v některém z výletů. Doporučujeme je nejprve odeslat, jinak budou trvale zahozeny.`;
  },
  wipeSyncFirstBtn: (count) => `Nejprve odeslat (${count})`,
  wipeReviewConflictsFirstBtn: (count) => `Vyřešit konflikty (${count})`,
  wipeConfirmProceedCleanBtn: 'Potvrdit a vymazat zařízení',
  wipeConfirmForceDiscardBtn: 'Zahodit neodeslané změny a vymazat',

  tripHydrationLoadingTitle: (tripName) =>
    tripName ? `Otevírám výlet ${tripName}…` : 'Otevírám výlet…',
  tripHydrationLoadingBody: 'Načítám výdaje a členy výletu…',
  inviteHydratingBody: 'Připojení proběhlo úspěšně. Načítám výdaje a členy výletu…',
  inviteHydrateFailedBody:
    'Výlet byl přidán k vašemu zařízení, ale nepodařilo se načíst jeho obsah. Zkuste to znovu.',
  tripHydrateFailedBody:
    'Nepodařilo se načíst obsah výletu. Zkontrolujte připojení a zkuste to znovu.',
  tripHydrateAccessDeniedBody:
    'K tomuto výletu už nemáte přístup nebo byl smazán. Požádejte správce výletu o nový zvací odkaz.',
  tripHydrationRetryBtn: 'Zkusit znovu',
  tripHydrationRetryingBtn: 'Načítám…',
  tripHydrationDiagnosticsSummary: 'Technické podrobnosti',
  tripHydrationErrorCodeLabel: 'Kód chyby:',
  diagnosticsEmptyLabel: 'Zatím bez zaznamenaných kroků',
  copyDiagnosticsBtn: 'Kopírovat podrobnosti',
  diagnosticsCopiedNotice: 'Zkopírováno',
  profileNoSessionHint:
    'Výchozí jméno a nastavení si můžete uložit, až vytvoříte výlet, připojíte se k výletu nebo se přihlásíte.',
  defaultProfileSaveErrorFallback: 'Výchozí jméno se nepodařilo uložit.',

  inviteGuestVsAccountNote:
    'Funguje hned bez registrace (v tomto zařízení). Později si můžete v Profilu přidat výchozí IBAN nebo propojit e-mail a vytvořit uživatelský účet pro zálohu výletů.',
  inviteConfirmClaimPrompt: (name) => `Připojit se k výletu jako „${name}“?`,
  inviteConfirmClaimBtn: (name) => `Ano, připojit se jako ${name}`,
  inviteClaimedByOtherUnlockedSubtitle:
    'Jméno už používá jiné zařízení. Požádejte správce výletu o uvolnění.',
  guestWelcomeStripBody: (name) =>
    `Používáte aplikaci jako host (${name}). V Profilu si můžete kdykoli vytvořit uživatelský účet pro uložený IBAN ve všech výletech, upozornění a synchronizaci mezi zařízeními.`,
  guestWelcomeStripOpenProfileBtn: 'Otevřít Profil',
  guestWelcomeStripLaterBtn: 'Později',
  adminConfirmResetPinPrompt: (name) =>
    `Zrušit PIN zámek člena „${name}“? Zámek se odstraní a platební údaje (IBAN) tohoto profilu v tomto výletu budou smazány.`,
  adminConfirmResetPinAccountPrompt: (name) =>
    `Zrušit dočasný PIN člena „${name}“? Odpojí se dočasná PIN zařízení, ale účet vlastníka a jeho IBAN zůstanou zachovány.`,
  copyFailedLabel: 'Kopírování selhalo',
  backToBalancesBtn: '← Zpět na Vyrovnání',
  confirmDeleteSubgroupPrompt: (name) => `Smazat podskupinu „${name}“?`,
  confirmClearTripPaymentsPrompt:
    'Smazat vaše platební údaje v tomto výletu? Výchozí údaje v Profilu zůstanou zachovány.',
  mergeConsentMergedNotice: 'Výlety z režimu hosta v tomto zařízení byly připojeny k vašemu účtu.',
  mergeConsentDiscardedNotice: 'Lokální data z režimu hosta v tomto zařízení byla zahozena.',

  qrLoadingLabel: 'Připravuji QR kód…',
  qrLoadFailedError: 'QR kód se nepodařilo načíst.',
  qrOfflineHint: 'QR kód se načte po připojení k internetu.',
  retryActionBtn: 'Zkusit znovu',
  reloadAppBtn: 'Znovu načíst aplikaci',
  paymentHelpersFallbackHint:
    'Platební QR kód se nepodařilo načíst, ale platební údaje níže můžete zkopírovat ručně.',
  appUpdateReadyBanner: 'Je připravena nová verze aplikace.',
  appUpdateActionBtn: 'Aktualizovat',
  appUpdateLaterBtn: 'Později',
  appUpdateDraftConfirmPrompt:
    'Máte neuložené změny ve formuláři. Po aktualizaci aplikace se neuložené změny ztratí.',
  appUpdateDraftConfirmBtn: 'Aktualizovat i tak',
  reloadAppDraftConfirmPrompt:
    'Máte neuložené změny ve formuláři. Po znovunačtení aplikace se neuložené změny ztratí.',
  reloadAppDraftConfirmBtn: 'Znovu načíst i tak',
  remoteFieldUpdatedNotice:
    'Údaje byly mezitím upraveny jinde. Vaše rozpracované změny zůstaly zachovány.',
  loadLatestBtn: 'Načíst nejnovější',
  swDeepLinkDraftBannerPrompt: (destinationLabel) =>
    `Máte neuložené změny ve formuláři. Otevřením cíle „${destinationLabel}“ z oznámení je ztratíte.`,
  unsavedNavDraftBannerPrompt: (destinationLabel) =>
    `Máte neuložené změny. Přechod na „${destinationLabel}“ je zahodí.`,
  swDeepLinkStayBtn: 'Zůstat zde',
  swDeepLinkProceedBtn: 'Zahodit změny a přejít',
  swDeepLinkDefaultTripLabel: 'Výlet',
  swDeepLinkAccountLabel: 'Profil',
  swDeepLinkAdminLabel: GLOSSARY.cs.adminDestination,
};

const EN_UX_LAYER_STRINGS: UxLayerDictionary = {
  backToTripBtn: (tripName) => `← Back to ${tripName}`,
  backToTripsHomeBtn: '← Back to Trips',
  backToInviteBtn: '← Back to Invite',
  accountPageTitle: 'Profile & Settings',
  accountPageDesc:
    'Global app preferences and default details automatically applied when you create or join trips.',

  defaultProfileHeading: 'My Default Profile',
  defaultProfileDesc:
    'New trips use this name automatically (you can still customize your nickname inside any individual trip).',
  defaultProfileLabel: 'Default display name',
  defaultProfilePlaceholder: 'e.g. Alex',
  defaultProfileSaveBtn: 'Save Default Name',
  defaultProfileSavedNotice: 'Default display name saved.',

  globalPaymentsHeading: 'Default Payment Details',
  globalPaymentsDesc:
    'Save your IBAN, Revolut, or Swiss TWINT once here. New trips you create or join apply them automatically.',
  saveGlobalPaymentsBtn: 'Save Default Payments',
  savingGlobalPaymentsBtn: 'Saving…',
  clearGlobalPaymentsBtn: 'Clear Default Payments',
  globalPaymentsSavedNotice: 'Default payment details saved.',
  globalPaymentsSavedAndSyncedNotice: (count) =>
    count === 1
      ? 'Default payment details saved and updated in 1 active trip.'
      : `Default payment details saved and updated in active trips (${count}).`,
  globalPaymentsPreservedCustomNotice: (updated, preserved) =>
    updated > 0
      ? `Default payment details saved and updated in active trips (${updated}). Trips with custom payment details (${preserved}) were kept unchanged.`
      : `Default payment details saved. Trips with custom payment details (${preserved}) were kept unchanged.`,
  globalPaymentsSkippedUnprotectedSuffix: (count) =>
    count === 1
      ? '1 trip without a locked name was skipped — lock your name there, then apply your payment details.'
      : `${count} trips without a locked name were skipped — lock your name in those trips, then apply your payment details.`,
  globalPaymentsClearedNotice: 'Default payment details cleared.',
  overwriteCustomTripsBtn: (count) =>
    count === 1
      ? 'Overwrite custom details in 1 trip'
      : `Overwrite custom details in all trips (${count})`,
  overwriteCustomTripsConfirmPrompt: (count) =>
    count === 1
      ? 'Replace the custom payment details in 1 active trip with your default details from Profile?'
      : `Replace the custom payment details in ${count} active trips with your default details from Profile?`,
  applyingToActiveTripsBtn: 'Applying to active trips…',
  appliedToActiveTripsNotice: (count) =>
    count === 1
      ? 'Default payment details applied to 1 active trip.'
      : `Default payment details applied to active trips (${count}).`,

  appearanceHeading: 'Appearance & Language',
  snowSwitchLabel: 'Snowfall',
  snowSwitchDesc: 'Gentle snowflakes behind the app. Applies to this device only.',
  snowReducedMotionDesc: 'Snow is off because your device is set to reduce motion.',
  snowForcedColorsDesc: 'Snow is off while high-contrast (forced colors) mode is active.',
  snowNoticeAriaLabel: 'Snowfall notice',
  snowNoticeBody: (appearanceTitle) =>
    `It’s snowing! You can also turn it off any time in ${GLOSSARY.en.profileDestination} → ${appearanceTitle}.`,
  snowNoticeTurnOffBtn: 'Turn off snow',
  snowNoticeKeepOnBtn: 'Keep it snowing',
  snowTurnedOffAnnouncement: 'Snow is off.',
  snowKeptOnAnnouncement: 'Snow stays on.',
  accountSyncSafetyHeading: 'Data on this device',
  deviceSafetyIntroDesc:
    'You’re using the app without an account, so access to your trips is stored only on this device.',
  authTablistAriaLabel: `${GLOSSARY.en.logIn} or ${GLOSSARY.en.signUp.toLowerCase()}`,

  roleAdminBadge: 'You are a Trip Admin',
  roleMemberBadge: 'Trip Member',
  currentAdminsLabel: (names) => `Trip admins: ${names}`,

  inviteCardHeading: 'Invite Friends',
  inviteCardDesc: 'Share the invite link or show the offline QR code so friends can join.',
  shareInviteBtn: 'Share Link',
  confirmRotateLinkPrompt:
    'Resetting the invite link immediately invalidates the previous link and QR code shared in chat. Existing members stay in the trip.',
  confirmRotateLinkBtn: 'Confirm Reset Link',
  inviteLinkRotatedNotice: 'New invite link generated. The previous link is no longer valid.',

  membersCardHeading: 'Members & Admins',
  membersCardDesc: (count) => `Active members in this trip (${count}).`,
  badgeYou: 'me',
  badgeAdmin: 'Admin',
  badgeJoined: 'Joined',
  badgeUnjoined: 'Not joined yet',
  badgePin: 'PIN',
  badgeAccount: 'Account',

  makeAdminBtn: 'Make Admin',
  removeAdminBtn: 'Remove Admin',
  unjoinedAdminHint: 'Can become admin once joined via invite link',
  guestAdminHint: 'Needs an account to become an admin',
  confirmSelfDemotePrompt: 'Are you sure you want to remove your own admin access in this trip?',
  confirmSelfDemoteBtn: 'Confirm Removal',
  adminPromotedNotice: (name) => `${name} is now a trip admin.`,
  adminRemovedNotice: (name) => `Removed admin permissions for ${name}.`,

  addMemberLabel: 'Add member to trip (can claim later via invite link)',
  addMemberPlaceholder: 'e.g. Sam',
  addMemberBtn: '+ Add Member',
  addingMemberBtn: 'Adding…',
  memberAddedNotice: (name) => `${name} was added to the trip.`,
  memberAddErrorFallback: 'Could not add member to the trip.',

  advancedAdminSummary:
    'Advanced Admin Tools (Merge Duplicates, Release Claim & Emergency PIN Reset)',
  confirmMergeMembersPrompt: (src, dst) =>
    `Merge ${src} into ${dst}? All expenses and shares will transfer to ${dst} and ${src} will be archived.`,
  confirmMergeMembersBtn: 'Confirm Merge',
  releaseClaimHeading: 'Release claimed member profile',
  releaseClaimDesc:
    'If someone claimed the wrong name by mistake, releasing it unlinks that account, clears its PIN lock and trip payment details, and makes the name claimable again via the invite link.',
  releaseClaimBtn: 'Release profile',
  confirmReleaseClaimPrompt: (memberName) =>
    `Release ${memberName}'s claimed profile? The currently linked account will lose access to this trip and its PIN lock and payment details will be cleared. If someone joined without permission, also reset the invite link afterwards.`,
  confirmReleaseClaimBtn: 'Confirm release',
  releaseClaimDoneNotice: (memberName) =>
    `${memberName}'s profile was released and can be claimed again via the invite link.`,

  newSubgroupBtn: '+ New Sub-group',

  myTripSettingsHeading: 'My Settings in This Trip',
  myTripSettingsUnclaimedNotice:
    'You have not claimed a member profile in this trip yet. Use the group invite link to claim your name.',
  myTripNicknameLabel: 'My nickname in this trip',
  myTripNicknameDesc:
    'Updates your name across all expenses in this trip without changing other trips.',

  tripProtectionHeading: 'My name protection',
  tripProtectionGuestLabel: 'Guest',
  tripProtectionGuestPinLabel: 'Guest + PIN',
  tripProtectionAccountLabel: 'Account',
  tripProtectionAccountPinLabel: 'Account + PIN',
  tripProtectionGuestDesc:
    'Reopenable with the invite link. Add a 4-digit PIN or sign up for IBAN payouts, notifications, and expense protection.',
  tripProtectionGuestPinDesc:
    'Protected by a 4-digit PIN. You can save an IBAN for this trip and enable notifications on this device.',
  tripProtectionAccountDesc:
    'Protected by your account. Expenses, IBAN, and notifications stay synced across your devices.',
  tripProtectionAccountPinDesc:
    'Protected by your account with temporary PIN access for other devices. Only the account owner can edit IBAN and PIN.',
  tripProtectionTempPinGuestDesc:
    'Connected via temporary PIN. Only the linked account owner can edit nickname, IBAN, or PIN settings.',
  tripProtectionUpgradeAccountBtn: 'Sign up in Profile →',
  tripLockAccountBtn: 'Lock this name to my account',
  tripLockAccountBusy: 'Locking to account…',
  tripLockAccountConfirmLabel:
    'I understand other guest devices on this name will be disconnected',
  tripLockAccountConfirmErr: 'Please confirm disconnecting other devices first.',
  tripLockAccountSuccess: 'This name is now locked to your account.',
  tripLockAccountSharedPinNote:
    'This name is protected by a shared PIN set on another device. If you know the current PIN, disable the PIN lock below first and then lock this name to your account (disabling clears any saved payment details for this trip) — or ask a trip admin to reset the PIN.',
  tripLockAccountOwnedByOtherErr: 'This name is already locked to another account.',
  tripLockAccountDisconnectedErr:
    'This name is no longer connected to this device. Open the trip again with the invite link.',
  tripIbanLockedTitle: 'Add a PIN or sign up to save your IBAN',
  tripIbanLockedBody:
    'Since this name is in guest mode, set a 4-digit PIN below or sign up in Profile so only the profile owner can manage payment details.',
  tripIbanOwnerOnlyBody: 'Only the linked account owner can edit payment details on this profile.',
  tripIbanJumpToPinBtn: 'Set 4-digit PIN below',
  pinConfirmEvictLabel: 'Disconnect other guest devices from this name',
  pinConfirmEvictRequiredErr: 'Confirm disconnecting other devices first.',
  pinDisableClearsIbanHint:
    'Disabling PIN without an account also clears your saved IBAN for this trip.',
  pinAccountOwnerNoCurrentPinHint:
    'As the account owner, you can update or disable the PIN directly without entering the current PIN. Temporary PIN devices will be disconnected while your IBAN stays intact.',
  pinAccountOwnerUpdateBtn: 'Save new PIN',

  tripPaymentsHeading: 'Payment Details for This Trip',
  tripPaymentsDesc:
    'Choose whether fellow trip members see your global default payment details or custom details for this trip only.',
  tripPaymentsFirstTimeHint:
    'Enter your IBAN, Revolut, or Swiss TWINT. Fellow trip members will see a payment QR code when paying you.',
  saveAlsoGlobalCheckboxLabel: 'Also save as default in Profile for future trips',
  tripPaymentsModeAriaLabel: 'Payment details mode for this trip',
  tripPaymentsModeGlobal: 'Use my global payment details',
  tripPaymentsModeCustom: 'Custom details for this trip only',
  tripPaymentsGlobalEmptyBody:
    'No default payment details saved in Profile yet. Set them once to reuse across trips.',
  tripPaymentsSetupGlobalCta: 'Set global payment details in Profile →',
  tripPaymentsEditGlobalLink: 'Edit global details in Profile →',
  tripPaymentsSyncedBadge: 'Active in this trip',
  tripPaymentsUnsyncedHint: 'Your global payment details are not applied to this trip yet.',
  tripPaymentsCustomStillActiveWarning:
    'Your custom payment details remain active in this trip until you apply global details.',
  tripPaymentsApplyGlobalBtn: 'Apply global details to this trip',
  tripPaymentsOverwriteWithGlobalBtn: 'Overwrite and use global details',
  tripPaymentsCustomHint:
    'Applies to this trip only and will not overwrite your global payment details in Profile.',
  tripPaymentsClearForTripBtn: "Don't share in this trip",
  tripPaymentsAppliedGlobalNotice: 'Global payment details applied to this trip.',
  walletAccountRequiredTitle: 'Reusable payment details require an account',
  walletAccountRequiredBody:
    'Sign up above to reuse your IBAN across trips. For a single trip without an account, add a 4-digit PIN in that trip’s settings instead.',

  tripMuteHeading: 'Notifications for This Trip',
  tripMuteSwitchLabel: 'Mute notifications for this trip',

  tripAdminCardHeading: 'Trip Administration',
  renameTripLabel: 'Trip or group name',
  renameTripBtn: 'Rename Trip',
  renamingTripBtn: 'Saving…',
  tripRenamedNotice: 'Trip name updated.',
  tripSettleSectionHeading: 'Archive Trip',
  tripSettleSectionDesc:
    'Archived trips move to Archived Trips on the home screen and can be restored to active trips anytime.',
  confirmSettleUnsettledPrompt: (count) =>
    count === 1
      ? 'This trip still has 1 unsettled transfer. Archive this trip anyway?'
      : `This trip still has ${count} unsettled transfers. Archive this trip anyway?`,
  confirmSettleTripBtn: 'Archive anyway',
  tripSettledNotice: 'Trip archived.',
  tripReopenedNotice: 'Trip restored to active trips.',

  globalAccountShortcutTitle: 'Global Profile & App Settings',
  globalAccountShortcutDesc:
    'Language, color theme, email sync, lock-screen push privacy, and default payment details.',
  globalAccountShortcutBtn: 'Open Profile →',

  expensesCountHeading: (count) => `Expenses (${count})`,
  expensesFilterToggleBtn: 'Filter',
  expensesMoreToolsBtn: 'Export & history',
  expensesFilterOnlyMine: 'Involving me only',
  expensesClearFiltersBtn: 'Clear filters',
  expensesDayTotalLabel: (amount) => `Total ${amount}`,
  expensesYouPaidSubtitle: (amount) => `You paid ${amount}`,
  expensesMemberPaidSubtitle: (name, amount) => `${name} paid ${amount}`,
  expensesGroupSummaryAll: (count) => `Everyone (${count})`,
  expensesGroupSummaryPeople: (count) => (count === 1 ? '1 person' : `${count} people`),
  expensesImpactOwedToYou: "you're owed",
  expensesImpactYourShare: 'your share',
  expensesImpactNotInvolved: 'not involved',
  expensesImpactSettlement: 'settlement',
  expensesOriginalFxLabel: (amount) => `Original amount: ${amount}`,
  expensesDuplicateBtn: 'Duplicate',
  expenseDuplicateDraftNotice:
    'Duplicated draft — adjust any fields and save as a new expense.',

  settlementsGroupYouOwe: 'You owe',
  settlementsGroupOwedToYou: 'Owed to you',
  settlementsGroupOthers: 'Other transfers in trip',
  settlementRemindBtn: 'Remind',
  settlementRemindCopiedShort: 'Reminder copied',
  settlementRemindMessage: (fromName, toName, amount, tripName, url) =>
    `Hi ${fromName}, settlement for ${tripName}: ${amount} → ${toName} (QR code & payment details inside): ${url}`,
  settlementRemindCopiedNotice: (fromName) =>
    `Payment reminder & link for ${fromName} copied to clipboard.`,

  missingPaymentBannerTitle: (amount) =>
    `Friends owe you ${amount} — add your payment details`,
  missingPaymentBannerBody:
    'Add your IBAN, Revolut, or Swiss TWINT in the Trip tab so friends can pay you easily.',
  missingPaymentBannerCta: 'Add payment details →',
  missingPaymentBannerDismissBtn: 'Later',

  requestPaymentDetailsBtn: (_name) => 'Request payment details',
  requestPaymentDetailsMessageJoined: (toName, amount, tripName, url) =>
    `Hi ${toName}, please add your payment details (IBAN, Revolut, or TWINT) in ${tripName} so I can send you ${amount}: ${url}`,
  requestPaymentDetailsMessageUnjoined: (toName, amount, tripName, inviteUrl) =>
    inviteUrl
      ? `Hi ${toName}, please join ${tripName} and add your payment details (IBAN, Revolut, or TWINT) so I can send you ${amount}: ${inviteUrl}`
      : `Hi ${toName}, please open the invite link for ${tripName} and add your payment details (IBAN, Revolut, or TWINT) so I can send you ${amount}.`,
  requestPaymentDetailsCopiedNotice: (toName) =>
    `Request for ${toName} to add payment details copied to clipboard.`,

  actionUndoBtn: 'Undo',
  settlementInPlaceDoneBadge: 'Marked as paid',
  settlementInPlaceUndoBtn: 'Undo',
  settlementRecordedSubtitle: 'Recorded settlement',
  settlementUndoBtn: 'Undo settlement',
  settlementUndoneNotice: 'Settlement undone.',
  settlementLockedPartyHint:
    'Only the payer, recipient, or a trip admin can undo this settlement.',

  demoHomeSectionHeading: 'Example Trip',
  demoHomeBadge: 'Read-only',
  demoHomeCardSubtitle: '10 members (A–J) · 18 expenses (EUR, CHF, CZK) · QR previews',
  demoHomeOpenBtn: 'Open demo →',
  demoReadOnlyBannerTitle:
    'Viewing read-only example trip (no changes are saved to any database)',
  demoReadOnlyBannerBody:
    'Viewing as Adam: expand expenses, preview QR payments in Balances, or explore Stats.',
  demoCreateOwnTripBtn: '+ Create your own trip',
  demoGroupReadOnlyNote:
    'This is a read-only example trip. Editing members, subgroups, and trip settings is disabled.',
  demoPaymentQrPreviewNote:
    'Demo mode: QR code generated from a synthetic test IBAN — do not scan to send real money.',
  demoReadOnlyError: 'The example trip is read-only.',

  headerAdminRequestsBtn: (count) => `Requests (${count})`,
  homeEmptyInviteOnly:
    'You do not have any active trips yet. Open an invite link from friends or explore the read-only example trip below.',
  inviteOnlyStageTitle: (appName) => `${appName} works by invite`,
  inviteOnlyStageBody:
    'Creating new trips is available to members of existing trips with a verified email address to keep the service free of spam. Open an invite link from a friend or try the read-only example trip in one tap.',
  inviteOnlyTryDemoCta: 'Explore example trip →',
  inviteOnlySignInHint: 'Already linked an account on another device?',
  inviteOnlySignInCta: `${GLOSSARY.en.logIn} to existing account →`,
  stageCloseBtn: 'Close',

  requestGateChecklistTitle: 'Before requesting a new trip',
  requestGateStepMemberDone: '1. Member of an existing trip',
  requestGateStepEmailLinkPending: '2. Link your account with email & password',
  requestGateStepEmailLinkDesc:
    'A linked, verified email uniquely identifies your request during admin review and backs up your trips across devices.',
  requestGateLinkEmailCta: 'Link email in Profile →',
  requestGateStepVerifyFuture: '3. Confirm email via link and submit request',

  requestGateStepEmailLinkedDone: '2. Account linked with email',
  requestGateStepVerifyPending: '3. Verify your email address',
  requestGateVerifyDesc:
    'Open the verification email in your inbox and click the confirmation link. Verification updates automatically when you return to the app, or check below.',
  resendVerificationEmailBtn: 'Resend verification email',
  checkEmailVerifiedBtn: 'I verified my email — check now',
  verificationEmailSentNotice:
    'Verification email sent again. Please check your inbox (and Spam folder).',
  emailStillUnverifiedNotice:
    'Your email is not confirmed yet. Click the link in the verification email and try again.',
  emailVerifiedSuccessNotice:
    'Email verified! You can now submit a new trip request.',

  requestGateCapReachedTitle: 'You have 2 open trip requests awaiting approval',
  requestGateCapReachedBody:
    'You can have up to 2 pending trip creation requests at a time. Once one is approved or cancelled, you can request another trip.',

  requestTripFormTitle: 'Request a new trip',
  requestTripAdminTransparencyNote:
    'New trips are manually approved by the platform admin. During review, the admin sees your name, verified email, and requested trip name (other trip members never see your email).',
  requestTripSubmitBtn: 'Request trip creation',
  requestTripSubmittingBtn: 'Submitting request…',
  requestTripSubmittedBanner: (tripName) =>
    `Trip request "${tripName}" has been submitted for approval.`,

  myRequestsSectionHeading: 'Trip Creation Requests',
  myRequestPendingBadge: 'Pending approval',
  myRequestRejectedBadge: 'Declined',
  myRequestPendingDesc:
    'Once approved by the admin, this trip will appear automatically under your Active Trips.',
  myRequestRejectedDesc: 'This trip creation request was not approved.',
  cancelTripRequestBtn: 'Cancel request',
  cancelTripRequestConfirmPrompt: (tripName) => `Cancel trip request "${tripName}"?`,
  dismissRejectedRequestBtn: 'Dismiss',

  accountEmailVerifiedBadge: 'Verified email',
  accountEmailUnverifiedBadge: 'Awaiting email verification',
  accountEmailLinkedSentNotice:
    'Account linked. We sent a verification link to your email — confirm it to unlock requesting new trips.',
  accountEmailSignedInVerifiedNotice:
    'Logged in successfully — your email is already verified.',
  accountEmailSignedInUnverifiedNotice:
    'Logged in. Your email is still awaiting verification — confirm the link in your inbox or resend it below.',
  accountEmailSignInOrLinkHint:
    'Enter an email and password to back up this account or to log into an existing account from another device.',
  continueToTripRequestBtn: '← Continue to trip request',
  accountDiagnosticsSummary: 'Technical diagnostics',
  appVersionLabel: 'App version',
  accountIdLabel: 'Account ID (UID)',
  copyAccountIdBtn: 'Copy ID',
  accountIdCopiedNotice: 'Account ID copied to clipboard.',
  wipeBlockedDbsLabel: 'Local databases not fully cleared',
  inviteSwitchContinueBtn: 'Continue anyway',
  busyClearingLabel: 'Clearing…',
  busyLoggingOutLabel: 'Logging out…',

  adminPanelHeading: (count) => `Pending Trip Approvals (${count})`,
  adminPanelDesc:
    'Approving creates the trip for the requester without adding you to the trip members.',
  adminRefreshBtn: 'Refresh',
  adminRefreshingBtn: 'Refreshing…',
  adminPanelEmpty: 'There are currently no pending trip creation requests.',
  adminRequesterLabel: 'Requester',
  adminContextTripLabel: (tripName) => `Member of: ${tripName}`,
  adminMembersPreviewLabel: (names) => `Initial members: ${names}`,
  adminApproveBtn: 'Approve trip',
  adminRejectBtn: 'Decline',
  adminConfirmRejectPrompt: (tripName) =>
    `Decline the request to create trip "${tripName}"?`,
  adminConfirmRejectBtn: 'Confirm decline',
  adminApprovedNotice: (tripName) => `Trip "${tripName}" was approved and created.`,
  adminRejectedNotice: (tripName) => `Trip request "${tripName}" was declined.`,

  emptyTripInviteCalloutTitle: 'Invite friends to this trip',
  emptyTripInviteCalloutBody:
    'Share the invite link or QR code from the Trip tab so everyone can join and add shared expenses.',
  emptyTripInviteCalloutCta: 'Invite friends →',
  generateInitialInviteDesc:
    'Generate the invite link in a single tap and share it with friends.',
  generateInitialInviteBtn: 'Generate invite link',
  generatingInitialInviteBtn: 'Generating link…',
  initialInviteLinkReadyNotice: 'Invite link is ready to share.',
  inviteAskAdminHint: 'Ask a trip admin for the invite link or QR code to this trip.',

  profilePillDefaultLabel: GLOSSARY.en.profileDestination,
  profilePillAriaLabel: (displayName, unverified) => {
    const base = displayName ? `${displayName} · Profile` : 'Profile & Settings';
    return unverified ? `${base} — awaiting email verification` : base;
  },
  manualSyncBtnLabel: 'Refresh',
  manualSyncBtnAriaLabel: 'Refresh · check for updates',
  statusOnlineCompact: (hhmm) => `Synced · ${hhmm}`,
  statusLastSyncedAt: (hhmm) => `Last synced ${hhmm}`,
  statusNotSyncedYet: 'Not synced yet',
  statusOfflineUnsynced: 'Offline',
  manualSyncUpdatedAt: (hhmm) => `Updated · ${hhmm}`,
  manualSyncJustUpdated: 'Just updated',
  manualSyncFailed: 'Could not refresh',
  passiveSyncUpdatedCue: 'Trip updated',

  homeReturningUserHint: 'Already have trips on another device?',
  homeReturningUserSignInBtn: `${GLOSSARY.en.logIn} to account`,
  inviteSignInExistingHint: 'Already have a user account? Log in to sync your trips.',
  inviteSignInExistingBtn: `${GLOSSARY.en.logIn} to existing account`,
  autoReturnedSignedInBanner: 'Logged in. Your trips are ready.',

  inboxModalTitle: 'Notifications',
  inboxButtonAriaLabel: (count) => {
    if (count <= 0) return 'Notifications';
    const badge = count > 99 ? '99+' : String(count);
    return `Notifications · ${badge} unread`;
  },
  inboxMarkAllReadBtn: 'Mark all as read',
  inboxClearHistoryBtn: 'Clear history',
  inboxConfirmClearPrompt: 'Clear all notification history on this device?',
  inboxConfirmClearBtn: 'Confirm clear',
  inboxDiscardDraftPrompt:
    'You have an unsaved expense in progress. Discard your draft and open this notification?',
  inboxDiscardDraftConfirmBtn: 'Discard draft & open',
  inboxEmptyTitle: 'No notifications yet',
  inboxEmptyBody: 'New shared expenses, settlements, and trip approvals will appear here.',
  inboxEnablePushHint: 'Want alerts even when the app is closed?',
  inboxEnablePushCta: 'Configure push alerts in Profile →',
  inboxPinnedAdminHeading: (count) => `Pending approval (${count})`,
  inboxPinnedAdminOpenCta: 'Review in Admin →',
  inboxUnreadBadge: 'New',
  inboxTripApprovedTitle: (tripName) => `Trip "${tripName}" was approved`,
  inboxTripApprovedGeneric: 'Your trip request was approved',
  inboxExpenseGenericActivity: (tripName) =>
    tripName ? `New activity in ${tripName}` : 'New trip activity',
  inboxExpenseDeletedLabel: (tripName) =>
    tripName ? `Expense was deleted (${tripName})` : 'Expense was deleted',
  inboxTripUnavailableNotice: 'This trip is no longer available in this account.',
  inboxItemExpenseAdded: (actor, desc, amount) => `${actor} added ${desc} · ${amount}`,
  inboxItemExpenseUpdated: (actor, desc, amount) => `${actor} edited ${desc} · ${amount}`,
  inboxItemExpenseRestored: (actor, desc, amount) => `${actor} restored ${desc} · ${amount}`,
  inboxItemSettlementRecorded: (actor, amount) => `${actor} recorded a settlement · ${amount}`,
  inboxItemFallbackExpense: (desc, amount) => `${desc} · ${amount}`,

  profileHeroGuestBadge: `${GLOSSARY.en.guestModeBadge} on this device`,
  profileHeroGuestDesc:
    'Use every trip feature without an account. Optional login backs up your trips across phones and computers.',
  profileEditNameBtn: 'Edit name',
  profileUnnamedPlaceholder: 'Unnamed profile',
  authTabSignIn: GLOSSARY.en.logIn,
  authTabCreateAccount: GLOSSARY.en.signUp,
  authOpenSignInBtn: GLOSSARY.en.logIn,
  authOpenCreateBtn: GLOSSARY.en.signUp,
  authSignInDesc: (appName) => `Enter the email and password of your existing ${appName} account.`,
  authCreateDesc:
    'Backs up your current trips with an email and password (at least 14 characters).',
  authSignInSubmitBtn: GLOSSARY.en.logIn,
  authSigningInBtn: 'Logging in…',
  authCreateSubmitBtn: GLOSSARY.en.signUp,
  authCreatingBtn: 'Signing up…',
  authShowPasswordAria: 'Show password',
  authHidePasswordAria: 'Hide password',
  authPasswordLengthProgress: (len) => `At least 14 characters (${len}/14)`,
  authPasswordLengthMet: (len) => `Password length looks good (${len} characters)`,
  authSwitchToSignInCallout:
    'An account with this email already exists. Switch to log in in one tap.',
  authSwitchToSignInBtn: `Switch to ${GLOSSARY.en.logIn} →`,

  mergeConsentHeading: (count) =>
    count === 1
      ? 'Found 1 guest trip saved in this browser'
      : `Found ${count} guest trips saved in this browser`,
  mergeConsentBody:
    'We found guest trips saved in this browser before you logged in. Do you want to attach them to your account, or is this a shared device?',
  mergeConsentExpiredNotice:
    'The 15-minute security window to attach guest trips has expired (or the page was reloaded). Re-open each trip invite link while logged in to claim your profile, or discard local guest data below.',
  mergeConsentAcceptBtn: (count) => `Attach to my account (${count})`,
  mergeConsentDiscardBtn: 'No, shared device — discard local data',

  walletSummaryReadyBadge: 'Ready for QR payments',
  walletCopyIbanBtn: 'Copy IBAN',
  walletIbanCopiedNotice: 'IBAN copied to clipboard.',
  walletEditPaymentsBtn: 'Edit details',
  walletSetupPaymentsBtn: '+ Add payment details',
  walletConfirmClearPrompt: 'Clear your saved default payment details?',
  walletConfirmClearBtn: 'Confirm clear details',

  pushAdvancedDisclosureSummary: 'Lock-screen preview & notification categories',
  logOutBtn: GLOSSARY.en.logOut,
  logoutConfirmTitle: (email) => `${GLOSSARY.en.logOut} of ${email}?`,
  logoutConfirmTitleNoEmail: `${GLOSSARY.en.logOut}?`,
  logoutConfirmBody:
    'Your trips stay safely in your account. Language and theme stay as set on this device.',
  logoutConfirmDirtyBody:
    'Synced trips stay in your account, but unsent changes on this device will be lost.',
  logoutPushOffNote: 'Notifications on this device will be turned off.',
  logoutOfflineNote: 'You’re offline. You’ll need an internet connection to log in again.',
  logoutUnsavedDraftNote: 'You have an unsaved draft — continuing will discard it.',
  logoutPendingMergeNote: (count) =>
    count === 1
      ? '1 guest trip on this device is not attached to your account yet. Logging out will discard it.'
      : `${count} guest trips on this device are not attached to your account yet. Logging out will discard them.`,
  logoutConfirmDiscardBtn: 'Discard & log out',
  wipeSignedInBtn: `${GLOSSARY.en.logOut} & clear data on this device`,
  wipeGuestBtn: 'Clear local data on this device',
  wipeConfirmSignedInCleanPrompt:
    'Logs you out and removes data from this device. Synced trips stay in your user account; unsent changes will be lost.',
  wipeConfirmGuestCleanPrompt:
    "Removes all of this app's data from this browser, including unsent changes. Without a linked user account, you can only return to your name in a trip with the invite link and your 4-digit PIN (if set); otherwise a trip admin must release it.",
  wipeConfirmDirtyOutboxPrompt: (unsentCount, conflictCount) => {
    const total = unsentCount + conflictCount;
    const phrase = total === 1 ? '1 unsent change' : `${total} unsent changes`;
    return `This device still has ${phrase} across your trips. Send them first, or they will be permanently discarded.`;
  },
  wipeSyncFirstBtn: (count) => `Send pending changes first (${count})`,
  wipeReviewConflictsFirstBtn: (count) => `Review conflicts (${count})`,
  wipeConfirmProceedCleanBtn: 'Confirm & clear device',
  wipeConfirmForceDiscardBtn: 'Discard unsent changes & clear',

  tripHydrationLoadingTitle: (tripName) =>
    tripName ? `Opening trip ${tripName}…` : 'Opening trip…',
  tripHydrationLoadingBody: 'Loading trip expenses and members…',
  inviteHydratingBody: "You're in. Loading trip expenses and members…",
  inviteHydrateFailedBody:
    "You joined the trip, but we couldn't load its contents yet. Please try again.",
  tripHydrateFailedBody: 'Could not load trip contents. Check your connection and try again.',
  tripHydrateAccessDeniedBody:
    'You no longer have access to this trip or it was removed. Ask a trip admin for a new invite link.',
  tripHydrationRetryBtn: 'Try again',
  tripHydrationRetryingBtn: 'Loading…',
  tripHydrationDiagnosticsSummary: 'Technical details',
  tripHydrationErrorCodeLabel: 'Error code:',
  diagnosticsEmptyLabel: 'No steps recorded yet',
  copyDiagnosticsBtn: 'Copy details',
  diagnosticsCopiedNotice: 'Copied',
  profileNoSessionHint:
    'You can save your default name and settings once you create or join a trip, or log in.',
  defaultProfileSaveErrorFallback: 'Could not save default display name.',

  inviteGuestVsAccountNote:
    'Works right away without signing up (on this device). You can add a default IBAN or link an email in Profile anytime to create a user account and back up your trips.',
  inviteConfirmClaimPrompt: (name) => `Join this trip as "${name}"?`,
  inviteConfirmClaimBtn: (name) => `Yes, join as ${name}`,
  inviteClaimedByOtherUnlockedSubtitle:
    'This name is used on another device. Ask a trip admin to release it.',
  guestWelcomeStripBody: (name) =>
    `Using the app as a guest (${name}). Open Profile anytime to sign up for saved IBAN across trips, notifications, and multi-device sync.`,
  guestWelcomeStripOpenProfileBtn: 'Open Profile',
  guestWelcomeStripLaterBtn: 'Later',
  adminConfirmResetPinPrompt: (name) =>
    `Remove PIN lock for "${name}"? This removes the lock and clears their trip payment details (IBAN).`,
  adminConfirmResetPinAccountPrompt: (name) =>
    `Remove temporary PIN for "${name}"? Temporary PIN devices will be disconnected while the owner's account and IBAN remain intact.`,
  copyFailedLabel: 'Copy failed',
  backToBalancesBtn: '← Back to Balances',
  confirmDeleteSubgroupPrompt: (name) => `Delete subgroup "${name}"?`,
  confirmClearTripPaymentsPrompt:
    'Remove your payment details from this trip? Your default details in Profile will remain unchanged.',
  mergeConsentMergedNotice: 'Guest trips from this browser were attached to your account.',
  mergeConsentDiscardedNotice: 'Local guest data from this browser was discarded.',

  qrLoadingLabel: 'Preparing QR code…',
  qrLoadFailedError: 'The QR code could not be loaded.',
  qrOfflineHint: 'The QR code will load once you are online.',
  retryActionBtn: 'Try again',
  reloadAppBtn: 'Reload app',
  paymentHelpersFallbackHint:
    'The payment QR helper could not be loaded, but you can still copy the payment details below manually.',
  appUpdateReadyBanner: 'A new version of the app is ready.',
  appUpdateActionBtn: 'Update',
  appUpdateLaterBtn: 'Later',
  appUpdateDraftConfirmPrompt:
    'You have unsaved form changes. Updating the app now will discard unsaved changes.',
  appUpdateDraftConfirmBtn: 'Update anyway',
  reloadAppDraftConfirmPrompt:
    'You have unsaved form changes. Reloading the app now will discard unsaved changes.',
  reloadAppDraftConfirmBtn: 'Reload anyway',
  remoteFieldUpdatedNotice: 'Updated elsewhere. Your unsaved changes are still here.',
  loadLatestBtn: 'Load latest',
  swDeepLinkDraftBannerPrompt: (destinationLabel) =>
    `You have unsaved changes. Opening "${destinationLabel}" from the notification will discard them.`,
  unsavedNavDraftBannerPrompt: (destinationLabel) =>
    `You have unsaved changes. Going to "${destinationLabel}" will discard them.`,
  swDeepLinkStayBtn: 'Stay',
  swDeepLinkProceedBtn: 'Discard & open',
  swDeepLinkDefaultTripLabel: 'Trip',
  swDeepLinkAccountLabel: 'Profile',
  swDeepLinkAdminLabel: GLOSSARY.en.adminDestination,
};

export const UX_LAYER_STRINGS: Record<Locale, UxLayerDictionary> = {
  sk: SK_UX_LAYER_STRINGS,
  cs: CS_UX_LAYER_STRINGS,
  en: EN_UX_LAYER_STRINGS,
};

export function getUxLayerStrings(locale: Locale): UxLayerDictionary {
  return UX_LAYER_STRINGS[locale] ?? SK_UX_LAYER_STRINGS;
}
