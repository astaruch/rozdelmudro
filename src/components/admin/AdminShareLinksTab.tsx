import { useId, useMemo, useState } from 'react';
import { buildSiteVariantUrl, useFeatureFlags } from '../../flags';
import { useAsyncAction } from '../../hooks/useAsyncAction';
import { getAdminFlagsStrings } from '../../i18n/adminFlagsStrings';
import { resolveBrandName } from '../../i18n/brandName';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { buildInviteUrl, parsePastedInviteInput } from '../../sync/hashRouter';
import {
  Button,
  Callout,
  Card,
  CopyButton,
  copyTextWithFallback,
  SegmentedControl,
  ShareIcon,
  type CopyActionResult,
} from '../ui';

export interface AdminShareLinksTabProps {
  onSwitchToFlagsTab: () => void;
}

type ShareLinkKind = 'site' | 'invite';
type ShareLinkVariant = 'on' | 'off';

export function AdminShareLinksTab({ onSwitchToFlagsTab }: AdminShareLinksTabProps) {
  const { locale, t } = useI18n();
  const s = getAdminFlagsStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const { allowUrlOverrides } = useFeatureFlags();

  const [linkKind, setLinkKind] = useState<ShareLinkKind>('site');
  const [variant, setVariant] = useState<ShareLinkVariant>('on');
  const [pastedInvite, setPastedInvite] = useState<string>('');
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [lastShareUsedNative, setLastShareUsedNative] = useState<boolean>(false);
  const pasteAction = useAsyncAction();
  const inviteInputId = useId();

  const generated = useMemo(() => {
    const guestOverride = variant === 'on';
    const loc = typeof window !== 'undefined' ? window.location : undefined;
    if (linkKind === 'site') {
      return {
        valid: true,
        empty: false,
        url: buildSiteVariantUrl({ guestMode: guestOverride }, loc),
      };
    }
    const trimmed = pastedInvite.trim();
    if (!trimmed) {
      return { valid: false, empty: true, url: '' };
    }
    const parsed = parsePastedInviteInput(trimmed);
    if (!parsed) {
      return { valid: false, empty: false, url: '' };
    }
    return {
      valid: true,
      empty: false,
      url: buildInviteUrl(parsed.tripId, parsed.inviteSecret, loc, {
        flagOverrides: { guestMode: guestOverride },
      }),
    };
  }, [linkKind, pastedInvite, variant]);

  async function handlePasteClipboard() {
    setClipboardError(null);
    await pasteAction.run(async ({ isCurrent }) => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
          const text = await navigator.clipboard.readText();
          if (!isCurrent()) return;
          if (text && text.trim()) {
            setPastedInvite(text.trim());
            return;
          }
        }
        if (isCurrent()) {
          setClipboardError(s.clipboardFailedErr);
        }
      } catch {
        if (isCurrent()) {
          setClipboardError(s.clipboardFailedErr);
        }
      }
    });
  }

  async function handleCopyGenerated(): Promise<CopyActionResult> {
    if (!generated.valid || !generated.url) return 'failed';
    const ok = await copyTextWithFallback(generated.url);
    return ok ? 'copied' : 'failed';
  }

  async function handleShareGenerated(): Promise<CopyActionResult> {
    if (!generated.valid || !generated.url) return 'failed';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: resolveBrandName(t.appName),
          url: generated.url,
        });
        setLastShareUsedNative(true);
        return 'copied';
      } catch (err: unknown) {
        if (
          typeof err === 'object' &&
          err !== null &&
          (err as { name?: unknown }).name === 'AbortError'
        ) {
          return 'cancelled';
        }
      }
    }
    setLastShareUsedNative(false);
    const ok = await copyTextWithFallback(generated.url);
    return ok ? 'copied' : 'failed';
  }

  return (
    <Card padding="md" data-testid="admin-share-links-panel" className="space-y-4">
      <h3 className="text-sm sm:text-base font-bold text-[var(--rm-text)]">{s.linksHeading}</h3>

      {!allowUrlOverrides && (
        <Callout
          variant="warning"
          size="xs"
          data-testid="admin-links-overrides-disabled-callout"
          actions={
            <Button
              variant="secondary"
              size="xs"
              data-testid="admin-links-enable-flags-btn"
              onClick={onSwitchToFlagsTab}
            >
              {s.enableInFlagsBtn}
            </Button>
          }
        >
          {s.urlDisabledWarn}
        </Callout>
      )}

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldLinkType}</div>
        <SegmentedControl<ShareLinkKind>
          role="radiogroup"
          columns={2}
          size="sm"
          ariaLabel={s.fieldLinkType}
          testId="admin-links-kind-control"
          value={linkKind}
          onChange={(next) => {
            setLinkKind(next);
            setClipboardError(null);
          }}
          options={[
            { value: 'site', label: s.linkSiteOption, testId: 'admin-links-kind-site' },
            { value: 'invite', label: s.linkInviteOption, testId: 'admin-links-kind-invite' },
          ]}
        />
      </div>

      {linkKind === 'invite' && (
        <div className="space-y-2">
          <label
            htmlFor={inviteInputId}
            className="block text-xs font-bold text-[var(--rm-text)]"
          >
            {s.fieldInviteInput}
          </label>
          <input
            id={inviteInputId}
            type="text"
            value={pastedInvite}
            onChange={(e) => {
              setPastedInvite(e.target.value);
              setClipboardError(null);
            }}
            placeholder={s.invitePlaceholder}
            data-testid="admin-links-invite-input"
            className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base font-mono"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              busy={pasteAction.isBusy}
              data-testid="admin-links-paste-btn"
              onClick={() => void handlePasteClipboard()}
            >
              {s.pasteFromClipboardBtn}
            </Button>
            {pastedInvite.length > 0 && (
              <Button
                variant="subtle"
                size="sm"
                disabled={pasteAction.isBusy}
                data-testid="admin-links-clear-btn"
                onClick={() => {
                  setPastedInvite('');
                  setClipboardError(null);
                }}
              >
                {s.clearInputBtn}
              </Button>
            )}
          </div>
          {clipboardError && (
            <Callout variant="danger" size="xs" role="alert" data-testid="admin-links-clipboard-error">
              {clipboardError}
            </Callout>
          )}
          {!generated.valid && !generated.empty && (
            <Callout variant="danger" size="xs" role="alert" data-testid="admin-links-invalid-error">
              {s.invalidInviteErr}
            </Callout>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldVariant}</div>
        <SegmentedControl<ShareLinkVariant>
          role="radiogroup"
          columns={2}
          size="sm"
          ariaLabel={s.fieldVariant}
          testId="admin-links-variant-control"
          value={variant}
          onChange={setVariant}
          options={[
            {
              value: 'on',
              testId: 'admin-links-variant-on',
              label: (
                <span className="block">
                  <span className="block">{s.variantGuestOnLabel}</span>
                  <span className="block font-mono text-[11px] font-normal text-[var(--rm-muted)]">
                    flag_guest=on
                  </span>
                </span>
              ),
            },
            {
              value: 'off',
              testId: 'admin-links-variant-off',
              label: (
                <span className="block">
                  <span className="block">{s.variantAccountOnlyLabel}</span>
                  <span className="block font-mono text-[11px] font-normal text-[var(--rm-muted)]">
                    flag_guest=off
                  </span>
                </span>
              ),
            },
          ]}
        />
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldOutput}</div>
        <div className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-2.5">
          <code
            data-testid="admin-links-generated-url"
            className="block text-xs font-mono text-[var(--rm-text)] break-all"
          >
            {generated.valid ? generated.url : '—'}
          </code>
          <div className="flex flex-wrap gap-2">
            <CopyButton
              onCopy={handleCopyGenerated}
              label={s.copyLinkBtn}
              copiedLabel={s.copiedLinkBtn}
              failedLabel={uxs.copyFailedLabel}
              variant="primary"
              size="sm"
              disabled={!generated.valid}
              testId="admin-links-copy-btn"
            />
            <CopyButton
              onCopy={handleShareGenerated}
              label={s.shareLinkBtn}
              copiedLabel={lastShareUsedNative ? s.sharedLinkBtn : s.copiedLinkBtn}
              failedLabel={uxs.copyFailedLabel}
              variant="secondary"
              size="sm"
              disabled={!generated.valid}
              idleIcon={<ShareIcon className="h-4 w-4 shrink-0" />}
              testId="admin-links-share-btn"
            />
          </div>
        </div>
      </div>
    </Card>
  );
}
