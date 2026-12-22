/**
 * src/components/PwaInstallGuideModal.tsx
 *
 * Accessible, offline-ready, mild-daltonism-safe illustrated popup modal showing
 * step-by-step Home Screen PWA installation on iPhone / iPad (iOS 26 compact `••• → Share`
 * as well as classic Safari / iPad / Chrome iOS) and Android (Chrome / Samsung Internet),
 * including embedded chat-webview detection and Ocean Blue (`--rm-diff-*`) visual
 * spotlight cues. Zero external network assets and zero Unicode emojis.
 */
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { getOnboardingStrings } from '../i18n/onboardingStrings';
import { getPwaPushStrings } from '../i18n/pwaPushStrings';
import { Button, Callout, ModalSheet, SegmentedControl } from './ui';

export type PwaGuidePlatform = 'ios' | 'android';

export interface PwaInstallGuideModalProps {
  open: boolean;
  initialPlatform: PwaGuidePlatform;
  brandName: string;
  inAppWebview: boolean;
  canInstallPrompt: boolean;
  installing: boolean;
  showIosGuestInstallGuard?: boolean;
  onTriggerInstallPrompt: () => Promise<void>;
  onClose: () => void;
}

function IosStep1ShareSvg({ shareLabel }: { shareLabel: string }) {
  return (
    <svg
      viewBox="0 0 240 132"
      aria-hidden="true"
      focusable="false"
      className="w-full h-auto rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)]"
    >
      {/* Phone frame */}
      <rect
        x="22"
        y="8"
        width="196"
        height="116"
        rx="12"
        fill="var(--rm-surface)"
        stroke="var(--rm-input-border)"
        strokeWidth="1.75"
      />
      {/* App header strip */}
      <rect x="24" y="10" width="192" height="20" rx="10" fill="var(--rm-header-bg)" />
      <rect x="24" y="20" width="192" height="10" fill="var(--rm-header-bg)" />
      <rect x="36" y="16" width="68" height="5.5" rx="2.75" fill="var(--rm-header-fg)" opacity="0.9" />

      {/* Callout badge + arrows to both classic Share [↑] and iOS 26 compact ••• */}
      <rect x="52" y="42" width="136" height="22" rx="11" fill="var(--rm-diff-pill-bg)" />
      <text
        x="120"
        y="56.5"
        textAnchor="middle"
        fontSize="10.2"
        fontWeight="700"
        fill="var(--rm-diff-pill-fg)"
      >
        1. {shareLabel}
      </text>
      {/* Left branch arrow -> Share [↑] */}
      <path
        d="M104 64v22m-3.5-3.5 3.5 3.5 3.5-3.5"
        fill="none"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Right branch arrow -> iOS 26 compact ••• */}
      <path
        d="M156 64l24 22m-4.5.3 4.8-.1-.3-4.8"
        fill="none"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Safari compact / bottom bar */}
      <rect
        x="32"
        y="90"
        width="176"
        height="27"
        rx="13.5"
        fill="var(--rm-subtle)"
        stroke="var(--rm-border)"
        strokeWidth="1.25"
      />
      <path
        d="M48 100l-4 3.5 4 3.5"
        fill="none"
        stroke="var(--rm-muted)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="58" y="100.5" width="26" height="5.5" rx="2.75" fill="var(--rm-muted)" opacity="0.5" />

      {/* Spotlight 1: Share [↑] icon */}
      <rect
        x="90"
        y="92"
        width="28"
        height="23"
        rx="7"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2"
      />
      <path
        d="M99 104v5.5a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V104"
        fill="none"
        stroke="var(--rm-diff-fg)"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M104 106.5v-8.5m-2.8 2.8 2.8-2.8 2.8 2.8"
        fill="none"
        stroke="var(--rm-diff-fg)"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Spotlight 2: iOS 26 compact ••• menu button */}
      <rect
        x="170"
        y="92"
        width="34"
        height="23"
        rx="10"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2"
      />
      <circle cx="181" cy="103.5" r="1.9" fill="var(--rm-diff-fg)" />
      <circle cx="187" cy="103.5" r="1.9" fill="var(--rm-diff-fg)" />
      <circle cx="193" cy="103.5" r="1.9" fill="var(--rm-diff-fg)" />
    </svg>
  );
}

function IosStep2AddToHomeSvg({
  addToHomeLabel,
  addConfirmLabel,
}: {
  addToHomeLabel: string;
  addConfirmLabel: string;
}) {
  return (
    <svg
      viewBox="0 0 240 132"
      aria-hidden="true"
      focusable="false"
      className="w-full h-auto rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)]"
    >
      {/* Share sheet frame */}
      <rect
        x="20"
        y="8"
        width="200"
        height="116"
        rx="12"
        fill="var(--rm-surface)"
        stroke="var(--rm-input-border)"
        strokeWidth="1.75"
      />
      {/* Drag handle + Top-right Add confirm badge */}
      <rect x="104" y="14" width="32" height="4" rx="2" fill="var(--rm-border)" />
      <rect
        x="154"
        y="16"
        width="56"
        height="20"
        rx="6"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="1.75"
      />
      <text
        x="182"
        y="29.5"
        textAnchor="middle"
        fontSize="10"
        fontWeight="700"
        fill="var(--rm-diff-fg)"
      >
        {addConfirmLabel}
      </text>

      {/* Unselected sheet row above */}
      <rect x="30" y="42" width="180" height="22" rx="6" fill="var(--rm-subtle)" />
      <rect x="38" y="50" width="76" height="6" rx="3" fill="var(--rm-border)" opacity="0.65" />

      {/* Highlighted "Add to Home Screen" row with [+] square icon */}
      <rect
        x="26"
        y="70"
        width="188"
        height="34"
        rx="8"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.25"
      />
      <text x="35" y="90.5" fontSize="10" fontWeight="700" fill="var(--rm-diff-fg)">
        2. {addToHomeLabel}
      </text>
      <rect
        x="188"
        y="78"
        width="18"
        height="18"
        rx="4"
        fill="var(--rm-surface)"
        stroke="var(--rm-diff-fg)"
        strokeWidth="1.8"
      />
      <path
        d="M197 82.5v9M192.5 87h9"
        fill="none"
        stroke="var(--rm-diff-fg)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IosStep3HomeIconSvg({
  brandName,
  subLabel,
}: {
  brandName: string;
  subLabel: string;
}) {
  const shortBrand = brandName.length > 13 ? `${brandName.slice(0, 12)}…` : brandName;
  return (
    <svg
      viewBox="0 0 240 132"
      aria-hidden="true"
      focusable="false"
      className="w-full h-auto rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)]"
    >
      {/* Home screen frame */}
      <rect
        x="24"
        y="8"
        width="192"
        height="116"
        rx="12"
        fill="var(--rm-surface)"
        stroke="var(--rm-input-border)"
        strokeWidth="1.75"
      />
      {/* Neighbor muted app icons */}
      <rect
        x="44"
        y="24"
        width="32"
        height="32"
        rx="8"
        fill="var(--rm-subtle)"
        stroke="var(--rm-border)"
        strokeWidth="1.2"
      />
      <rect
        x="164"
        y="24"
        width="32"
        height="32"
        rx="8"
        fill="var(--rm-subtle)"
        stroke="var(--rm-border)"
        strokeWidth="1.2"
      />

      {/* Spotlight around new Home Screen app icon */}
      <rect
        x="96"
        y="16"
        width="48"
        height="48"
        rx="12"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.25"
      />
      <rect x="103" y="23" width="34" height="34" rx="8" fill="var(--rm-header-bg)" />
      <path
        d="M112.5 40.5l5 5 10-11"
        fill="none"
        stroke="var(--rm-header-fg)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Notification bell badge */}
      <circle
        cx="138"
        cy="22"
        r="8.5"
        fill="var(--rm-diff-pill-bg)"
        stroke="var(--rm-surface)"
        strokeWidth="1.5"
      />
      <path
        d="M138 17.8a2.8 2.8 0 0 1 2.8 2.8v1.8l1 1.2h-7.6l1-1.2v-1.8a2.8 2.8 0 0 1 2.8-2.8Z"
        fill="var(--rm-diff-pill-fg)"
      />

      <text
        x="120"
        y="79"
        textAnchor="middle"
        fontSize="10.5"
        fontWeight="700"
        fill="var(--rm-text)"
      >
        {shortBrand}
      </text>

      <rect x="46" y="89" width="148" height="22" rx="11" fill="var(--rm-diff-pill-bg)" />
      <text
        x="120"
        y="103.5"
        textAnchor="middle"
        fontSize="10"
        fontWeight="700"
        fill="var(--rm-diff-pill-fg)"
      >
        3. {subLabel}
      </text>
    </svg>
  );
}

function AndroidStep1MenuSvg({ menuLabel }: { menuLabel: string }) {
  return (
    <svg
      viewBox="0 0 240 132"
      aria-hidden="true"
      focusable="false"
      className="w-full h-auto rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)]"
    >
      {/* Phone frame */}
      <rect
        x="24"
        y="8"
        width="192"
        height="116"
        rx="12"
        fill="var(--rm-surface)"
        stroke="var(--rm-input-border)"
        strokeWidth="1.75"
      />
      {/* Chrome top bar */}
      <rect
        x="34"
        y="18"
        width="136"
        height="24"
        rx="12"
        fill="var(--rm-subtle)"
        stroke="var(--rm-border)"
        strokeWidth="1.25"
      />
      <rect x="46" y="27" width="84" height="6" rx="3" fill="var(--rm-muted)" opacity="0.65" />

      {/* Highlighted top-right 3-dot menu button */}
      <rect
        x="176"
        y="15"
        width="30"
        height="30"
        rx="8"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.25"
      />
      <circle cx="191" cy="24" r="2" fill="var(--rm-diff-fg)" />
      <circle cx="191" cy="30" r="2" fill="var(--rm-diff-fg)" />
      <circle cx="191" cy="36" r="2" fill="var(--rm-diff-fg)" />

      {/* Pointer arrow up to 3-dot button */}
      <path
        d="M191 63V49m-4 4 4-4 4 4"
        fill="none"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="112" y="65" width="94" height="22" rx="11" fill="var(--rm-diff-pill-bg)" />
      <text
        x="159"
        y="79.5"
        textAnchor="middle"
        fontSize="10.5"
        fontWeight="700"
        fill="var(--rm-diff-pill-fg)"
      >
        1. {menuLabel}
      </text>

      {/* Content skeleton */}
      <rect x="36" y="56" width="68" height="7" rx="3.5" fill="var(--rm-header-bg)" opacity="0.85" />
      <rect x="36" y="70" width="64" height="6" rx="3" fill="var(--rm-border)" opacity="0.5" />
      <rect x="36" y="96" width="168" height="16" rx="5" fill="var(--rm-subtle)" />
    </svg>
  );
}

function AndroidStep2InstallRowSvg({ installRowLabel }: { installRowLabel: string }) {
  return (
    <svg
      viewBox="0 0 240 132"
      aria-hidden="true"
      focusable="false"
      className="w-full h-auto rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)]"
    >
      {/* Dropdown menu card */}
      <rect
        x="20"
        y="8"
        width="200"
        height="116"
        rx="12"
        fill="var(--rm-surface)"
        stroke="var(--rm-input-border)"
        strokeWidth="1.75"
      />
      {/* Muted menu rows */}
      <rect x="32" y="20" width="176" height="20" rx="5" fill="var(--rm-subtle)" />
      <rect x="42" y="27" width="82" height="6" rx="3" fill="var(--rm-border)" opacity="0.65" />

      {/* Highlighted "Install app" row (widened so SK/CS text fits with breathing room) */}
      <rect
        x="28"
        y="48"
        width="184"
        height="36"
        rx="8"
        fill="var(--rm-diff-bg)"
        stroke="var(--rm-diff-border)"
        strokeWidth="2.25"
      />
      <rect
        x="36"
        y="56"
        width="14"
        height="20"
        rx="2.5"
        fill="var(--rm-surface)"
        stroke="var(--rm-diff-fg)"
        strokeWidth="1.75"
      />
      <path
        d="M43 61v7m-2.5-2.5L43 68l2.5-2.5"
        fill="none"
        stroke="var(--rm-diff-fg)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="57" y="69.5" fontSize="10" fontWeight="700" fill="var(--rm-diff-fg)">
        2. {installRowLabel}
      </text>

      {/* Muted bottom row */}
      <rect x="32" y="92" width="176" height="20" rx="5" fill="var(--rm-subtle)" />
      <rect x="42" y="99" width="98" height="6" rx="3" fill="var(--rm-border)" opacity="0.55" />
    </svg>
  );
}

export function PwaInstallGuideModal({
  open,
  initialPlatform,
  brandName,
  inAppWebview,
  canInstallPrompt,
  installing,
  showIosGuestInstallGuard = false,
  onTriggerInstallPrompt,
  onClose,
}: PwaInstallGuideModalProps) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const pws = getPwaPushStrings(locale);

  const [activeTab, setActiveTab] = useState<PwaGuidePlatform>(initialPlatform);

  useEffect(() => {
    if (open) {
      setActiveTab(initialPlatform);
    }
  }, [initialPlatform, open]);

  if (!open) {
    return null;
  }

  return (
    <ModalSheet
      title={pws.guideModalTitle(brandName)}
      subtitle={pws.guideModalSubtitle}
      titleId="pwa-guide-modal-title"
      subtitleId="pwa-guide-modal-subtitle"
      closeLabel={pws.guideCloseBtn}
      closeButtonText={pws.guideCloseBtn}
      closeTestId="pwa-guide-close-btn"
      dialogTestId="pwa-install-guide-modal"
      backdropTestId="pwa-install-guide-backdrop"
      maxWidthClass="max-w-3xl"
      onClose={onClose}
    >

        {/* Step 0: Embedded chat-app webview warning (or concise tip) */}
        {inAppWebview ? (
          <div
            role="alert"
            data-testid="pwa-guide-webview-warning"
            className="p-3 rounded border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-1"
          >
            <div className="text-xs sm:text-sm font-bold flex items-center gap-1.5 break-words">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-4 h-4 shrink-0"
              >
                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
              </svg>
              <span>{pws.guideWebviewWarningTitle}</span>
            </div>
            <p className="text-xs sm:text-sm break-words">{pws.guideWebviewWarningBody}</p>
          </div>
        ) : (
          <div className="p-2.5 rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-xs sm:text-sm text-[var(--rm-muted)] flex items-start gap-2 break-words">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="w-4 h-4 shrink-0 mt-0.5 text-[var(--rm-text)]"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
            <span className="min-w-0 flex-1">{pws.guideChatLinkTip}</span>
          </div>
        )}

        {/* Platform Switcher Tabs */}
        <SegmentedControl
          role="tablist"
          columns={2}
          ariaLabel={pws.guideTablistAriaLabel}
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'ios',
              id: 'pwa-guide-tab-ios',
              label: pws.guideTabIos,
              testId: 'pwa-guide-tab-ios',
              ...(activeTab === 'ios' ? { ariaControls: 'pwa-guide-panel-ios' } : {}),
            },
            {
              value: 'android',
              id: 'pwa-guide-tab-android',
              label: pws.guideTabAndroid,
              testId: 'pwa-guide-tab-android',
              ...(activeTab === 'android' ? { ariaControls: 'pwa-guide-panel-android' } : {}),
            },
          ]}
        />

        {/* Tab Panels */}
        {activeTab === 'ios' ? (
          <div
            id="pwa-guide-panel-ios"
            role="tabpanel"
            aria-labelledby="pwa-guide-tab-ios"
            data-testid="pwa-guide-panel-ios"
            className="space-y-3.5"
          >
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-l-4 border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)] text-xs font-bold break-words">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0"
              >
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              <span>{pws.iosModalReqBadge}</span>
            </div>

            {showIosGuestInstallGuard && (
              <Callout
                variant="warning"
                size="xs"
                title={obs.iosGuestPostJoinWarningTitle}
                data-testid="pwa-guide-ios-guest-guard"
              >
                {obs.iosGuestPostJoinWarningBody}
              </Callout>
            )}

            <ol
              role="list"
              data-testid="pwa-guide-steps-ios"
              className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none p-0 m-0"
            >
              {/* Step 1 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    1
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.iosModalStep1Title}
                  </h3>
                </div>
                <IosStep1ShareSvg shareLabel={pws.iosSvgShareLabel} />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.iosModalStep1Body}
                </p>
              </li>

              {/* Step 2 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    2
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.iosModalStep2Title}
                  </h3>
                </div>
                <IosStep2AddToHomeSvg
                  addToHomeLabel={pws.iosSvgAddToHomeLabel}
                  addConfirmLabel={pws.iosSvgAddConfirmLabel}
                />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.iosModalStep2Body}
                </p>
                <p className="p-2 rounded bg-[var(--rm-subtle)] border border-[var(--rm-border)] text-xs text-[var(--rm-text)] leading-snug break-words">
                  {pws.iosModalStep2RescueTip}
                </p>
              </li>

              {/* Step 3 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    3
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.iosModalStep3Title(brandName)}
                  </h3>
                </div>
                <IosStep3HomeIconSvg brandName={brandName} subLabel={pws.iosSvgHomeIconSub} />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.iosModalStep3Body}
                </p>
              </li>
            </ol>
          </div>
        ) : (
          <div
            id="pwa-guide-panel-android"
            role="tabpanel"
            aria-labelledby="pwa-guide-tab-android"
            data-testid="pwa-guide-panel-android"
            className="space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-l-4 border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)] text-xs font-bold break-words">
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0"
                >
                  <path d="m4.5 10.5 3.5 3.5 7.5-8" />
                </svg>
                <span>{pws.androidModalBadge}</span>
              </div>

              {canInstallPrompt && (
                <Button
                  variant="primary"
                  size="sm"
                  busy={installing}
                  data-testid="pwa-guide-direct-install-btn"
                  onClick={() => void onTriggerInstallPrompt()}
                >
                  {pws.installAppBtn}
                </Button>
              )}
            </div>

            <ol
              role="list"
              data-testid="pwa-guide-steps-android"
              className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none p-0 m-0"
            >
              {/* Step 1 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    1
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.androidModalStep1Title}
                  </h3>
                </div>
                <AndroidStep1MenuSvg menuLabel={pws.androidSvgMenuLabel} />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.androidModalStep1Body}
                </p>
              </li>

              {/* Step 2 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    2
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.androidModalStep2Title}
                  </h3>
                </div>
                <AndroidStep2InstallRowSvg installRowLabel={pws.androidSvgInstallRowLabel} />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.androidModalStep2Body}
                </p>
              </li>

              {/* Step 3 */}
              <li className="border border-[var(--rm-border)] rounded bg-[var(--rm-surface)] p-3 space-y-2.5 flex flex-col">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)] text-xs font-bold shrink-0"
                  >
                    3
                  </span>
                  <h3 className="text-sm font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                    {pws.androidModalStep3Title(brandName)}
                  </h3>
                </div>
                <IosStep3HomeIconSvg
                  brandName={brandName}
                  subLabel={pws.androidSvgOfflineReadyLabel}
                />
                <p className="text-sm text-[var(--rm-muted)] leading-snug break-words">
                  {pws.androidModalStep3Body}
                </p>
              </li>
            </ol>
          </div>
        )}
    </ModalSheet>
  );
}
