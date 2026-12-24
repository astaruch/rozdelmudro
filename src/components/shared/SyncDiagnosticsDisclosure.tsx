import { useState } from 'react';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { getSyncDiagnosticLines } from '../../sync/syncDiagnostics';
import { CopyButton, InlineDisclosure } from '../ui';

export interface SyncDiagnosticsDisclosureProps {
  /** Optional sanitized error code displayed above the stage timeline and included when copied. */
  diagnosticCode?: string | null;
  detailsTestId: string;
  stagesTestId: string;
  copyBtnTestId: string;
}

/**
 * Unified zero-PII collapsible diagnostics panel shared across DegradedHomeView,
 * InviteJoinView (`hydrate-failed`), and TripHydrationCard (`failed`).
 */
export function SyncDiagnosticsDisclosure({
  diagnosticCode,
  detailsTestId,
  stagesTestId,
  copyBtnTestId,
}: SyncDiagnosticsDisclosureProps) {
  const { locale } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const [diagnosticLines, setDiagnosticLines] = useState<string[]>(() => getSyncDiagnosticLines());

  const normalizedCode = diagnosticCode?.trim() || null;
  const copyLines = [
    ...(normalizedCode ? [`${uxs.tripHydrationErrorCodeLabel} ${normalizedCode}`] : []),
    ...diagnosticLines,
  ];
  const copyPayload = copyLines.join('\n');

  return (
    <InlineDisclosure
      summary={uxs.tripHydrationDiagnosticsSummary}
      testId={detailsTestId}
      onToggle={(open) => {
        if (open) {
          setDiagnosticLines(getSyncDiagnosticLines());
        }
      }}
    >
      <div className="space-y-2 text-xs text-[var(--rm-muted)]">
        {normalizedCode && (
          <p className="font-mono text-[var(--rm-text)] break-words">
            {uxs.tripHydrationErrorCodeLabel} {normalizedCode}
          </p>
        )}
        {diagnosticLines.length > 0 ? (
          <ul
            role="list"
            data-testid={stagesTestId}
            className="space-y-1.5 font-mono text-xs text-[var(--rm-text)]"
          >
            {diagnosticLines.map((line, idx) => (
              <li key={`${idx}-${line}`} className="flex items-start gap-1.5">
                <span aria-hidden="true" className="shrink-0 text-[var(--rm-muted)]">
                  •
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{line}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p data-testid={stagesTestId}>{uxs.diagnosticsEmptyLabel}</p>
        )}
        {copyLines.length > 0 && (
          <CopyButton
            text={copyPayload}
            label={uxs.copyDiagnosticsBtn}
            copiedLabel={uxs.diagnosticsCopiedNotice}
            failedLabel={uxs.copyFailedLabel}
            variant="subtle"
            size="sm"
            testId={copyBtnTestId}
          />
        )}
      </div>
    </InlineDisclosure>
  );
}
