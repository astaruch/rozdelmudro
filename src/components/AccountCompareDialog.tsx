import { useId } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { getOnboardingStrings } from '../i18n/onboardingStrings';
import { Button, Callout, CheckIcon, LockIcon, ModalSheet, ShieldCheckIcon, UserIcon } from './ui';

export interface AccountCompareDialogProps {
  open: boolean;
  showIosSevenDayNote?: boolean;
  onClose: () => void;
}

interface CompareRow {
  id: string;
  label: string;
  guest: { included: boolean; text: string };
  guestPin: { included: boolean; text: string };
  account: { included: boolean; text: string };
}

function CellValue({
  included,
  text,
  notIncludedSr,
}: {
  included: boolean;
  text: string;
  notIncludedSr: string;
}) {
  if (!included) {
    return (
      <span className="inline-flex items-center justify-center sm:justify-start text-xs text-[var(--rm-muted)]">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{notIncludedSr}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex max-w-full min-w-0 flex-col items-center gap-0.5 text-center sm:flex-row sm:items-center sm:gap-1.5 sm:text-left text-xs leading-snug font-medium text-[var(--rm-text)]">
      <CheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--rm-primary-text)]" />
      <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">{text}</span>
    </span>
  );
}

export function AccountCompareDialog({
  open,
  showIosSevenDayNote = false,
  onClose,
}: AccountCompareDialogProps) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const titleId = useId();
  const subtitleId = useId();

  if (!open) return null;

  const rows: CompareRow[] = [
    {
      id: 'expenses',
      label: obs.compareRowExpenses,
      guest: { included: true, text: obs.compareValIncluded },
      guestPin: { included: true, text: obs.compareValIncluded },
      account: { included: true, text: obs.compareValIncluded },
    },
    {
      id: 'reopen',
      label: obs.compareRowReopen,
      guest: { included: true, text: obs.compareValViaLink },
      guestPin: { included: true, text: obs.compareValViaLinkPin },
      account: { included: true, text: obs.compareValViaEmail },
    },
    {
      id: 'payments',
      label: obs.compareRowPayments,
      guest: { included: false, text: '' },
      guestPin: { included: true, text: obs.compareValTripIban },
      account: { included: true, text: obs.compareValAllTripsIban },
    },
    {
      id: 'push',
      label: obs.compareRowPush,
      guest: { included: false, text: '' },
      guestPin: { included: true, text: obs.compareValThisDevice },
      account: { included: true, text: obs.compareValAllDevices },
    },
    {
      id: 'admin',
      label: obs.compareRowAdmin,
      guest: { included: false, text: '' },
      guestPin: { included: false, text: '' },
      account: { included: true, text: obs.compareValIncluded },
    },
  ];

  return (
    <ModalSheet
      title={obs.compareTitle}
      subtitle={obs.compareSubtitle}
      titleId={titleId}
      subtitleId={subtitleId}
      closeLabel={obs.compareCloseBtn}
      closeTestId="account-compare-close-btn"
      dialogTestId="account-compare-dialog"
      maxWidthClass="max-w-2xl"
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button
            type="button"
            variant="primary"
            onClick={onClose}
            data-testid="account-compare-done-btn"
          >
            {obs.compareCloseBtn}
          </Button>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Compact responsive comparison table (344px phone -> 4K desktop, zero horizontal overflow) */}
        <div data-testid="account-compare-table">
          <table className="w-full table-fixed border-collapse text-left">
            <caption className="sr-only">{obs.compareTitle}</caption>
            <thead>
              <tr className="border-b border-[var(--rm-border)]">
                <th
                  scope="col"
                  className="w-[31%] py-2 pr-1.5 sm:pr-3 text-xs font-semibold text-[var(--rm-muted)] align-bottom"
                >
                  {obs.compareColFeature}
                </th>
                <th
                  scope="col"
                  className="w-[20%] py-2 px-1 sm:px-2 text-center sm:text-left text-xs leading-tight font-semibold text-[var(--rm-text)] align-bottom"
                >
                  <span className="inline-flex max-w-full min-w-0 flex-col items-center gap-0.5 sm:flex-row sm:items-center sm:gap-1">
                    <UserIcon className="h-3.5 w-3.5 shrink-0 text-[var(--rm-muted)]" />
                    <span className="min-w-0 max-w-full break-words">{obs.compareLevelGuest}</span>
                  </span>
                </th>
                <th
                  scope="col"
                  className="w-[24%] py-2 px-1 sm:px-2 text-center sm:text-left text-xs leading-tight font-semibold text-[var(--rm-text)] align-bottom"
                >
                  <span className="inline-flex max-w-full min-w-0 flex-col items-center gap-0.5 sm:flex-row sm:items-center sm:gap-1">
                    <LockIcon className="h-3.5 w-3.5 shrink-0 text-[var(--rm-primary-text)]" />
                    <span className="min-w-0 max-w-full break-words">{obs.compareLevelGuestPin}</span>
                  </span>
                </th>
                <th
                  scope="col"
                  className="w-[25%] py-2 pl-1 sm:pl-2 text-center sm:text-left text-xs leading-tight font-semibold text-[var(--rm-primary-text)] align-bottom"
                >
                  <span className="inline-flex max-w-full min-w-0 flex-col items-center gap-0.5 sm:flex-row sm:items-center sm:gap-1">
                    <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-[var(--rm-primary-text)]" />
                    <span className="min-w-0 max-w-full break-words">{obs.compareLevelAccount}</span>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border)]">
              {rows.map((row) => (
                <tr key={row.id}>
                  <th
                    scope="row"
                    className="py-2 pr-1.5 sm:py-2.5 sm:pr-3 text-xs leading-snug font-medium text-[var(--rm-text)] align-middle sm:align-top break-words [overflow-wrap:anywhere]"
                  >
                    {row.label}
                  </th>
                  <td className="py-2 px-1 sm:py-2.5 sm:px-2 text-center sm:text-left align-middle sm:align-top">
                    <CellValue
                      included={row.guest.included}
                      text={row.guest.text}
                      notIncludedSr={obs.compareValNotIncluded}
                    />
                  </td>
                  <td className="py-2 px-1 sm:py-2.5 sm:px-2 text-center sm:text-left align-middle sm:align-top">
                    <CellValue
                      included={row.guestPin.included}
                      text={row.guestPin.text}
                      notIncludedSr={obs.compareValNotIncluded}
                    />
                  </td>
                  <td className="py-2 pl-1 sm:py-2.5 sm:pl-2 text-center sm:text-left align-middle sm:align-top">
                    <CellValue
                      included={row.account.included}
                      text={row.account.text}
                      notIncludedSr={obs.compareValNotIncluded}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {showIosSevenDayNote && (
          <Callout variant="neutral" size="xs">
            {obs.guestInfoIosSevenDayNote}
          </Callout>
        )}
      </div>
    </ModalSheet>
  );
}
