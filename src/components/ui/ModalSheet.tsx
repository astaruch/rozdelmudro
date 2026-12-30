import {
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from 'react';
import { Button } from './Button';
import { CloseIcon } from './icons';

export interface ModalSheetProps {
  title: ReactNode;
  subtitle?: ReactNode;
  subtitleId?: string;
  headerExtra?: ReactNode;
  headerMetaTestId?: string;
  titleIcon?: ReactNode;
  titleBadge?: ReactNode;
  titleId: string;
  closeLabel: string;
  closeButtonText?: string;
  closeDisabled?: boolean;
  closeTestId?: string;
  closeButtonRef?: MutableRefObject<HTMLButtonElement | null>;
  dialogTestId?: string;
  backdropTestId?: string;
  closeOnBackdropClick?: boolean;
  maxWidthClass?: string;
  bodyClassName?: string;
  footerClassName?: string;
  pinnedBanner?: ReactNode;
  footer?: ReactNode;
  headerActions?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  suppressFocusRestoreRef?: MutableRefObject<boolean>;
  onClose: () => void;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  '[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'summary:not([tabindex="-1"])',
  '[contenteditable="true"]:not([tabindex="-1"])',
  'iframe:not([tabindex="-1"])',
  'audio[controls]:not([tabindex="-1"])',
  'video[controls]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const activeModalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

function isFocusableVisible(el: HTMLElement, boundary: HTMLElement | null): boolean {
  if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const closedDetails = el.closest('details:not([open])');
  if (closedDetails) {
    const isDirectSummary = el.tagName === 'SUMMARY' && el.parentElement === closedDetails;
    if (!isDirectSummary) return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    let cur: HTMLElement | null = el;
    while (cur) {
      const style = window.getComputedStyle(cur);
      if (style.display === 'none') return false;
      if (cur === el && style.visibility === 'hidden') return false;
      if (cur === boundary) break;
      cur = cur.parentElement;
    }
  }
  return true;
}

export function ModalSheet({
  title,
  subtitle,
  subtitleId,
  headerExtra,
  headerMetaTestId,
  titleIcon,
  titleBadge,
  titleId,
  closeLabel,
  closeButtonText,
  closeDisabled = false,
  closeTestId,
  closeButtonRef,
  dialogTestId,
  backdropTestId,
  closeOnBackdropClick = true,
  maxWidthClass = 'max-w-lg',
  bodyClassName = 'space-y-4',
  footerClassName = 'bg-[var(--rm-surface)]',
  pinnedBanner,
  footer,
  headerActions,
  initialFocusRef,
  suppressFocusRestoreRef,
  onClose,
  children,
}: ModalSheetProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const internalCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeDisabledRef = useRef(closeDisabled);
  closeDisabledRef.current = closeDisabled;
  const initialFocusRefHolder = useRef(initialFocusRef);
  initialFocusRefHolder.current = initialFocusRef;
  const suppressFocusRestoreRefHolder = useRef(suppressFocusRestoreRef);
  suppressFocusRestoreRefHolder.current = suppressFocusRestoreRef;

  const setCloseButtonRef = (node: HTMLButtonElement | null) => {
    internalCloseBtnRef.current = node;
    if (closeButtonRef) {
      closeButtonRef.current = node;
    }
  };

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const sheetToken = Symbol('ModalSheet');
    if (activeModalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    activeModalStack.push(sheetToken);

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTarget =
      initialFocusRefHolder.current?.current ??
      (closeDisabledRef.current ? dialogRef.current : internalCloseBtnRef.current) ??
      dialogRef.current;
    focusTarget?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeModalStack[activeModalStack.length - 1] !== sheetToken) {
        return;
      }
      if (event.key === 'Escape') {
        if (closeDisabledRef.current) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => isFocusableVisible(el, dialogRef.current));
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const activeEl = document.activeElement;
      if (!activeEl || !dialogRef.current.contains(activeEl)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && (activeEl === first || activeEl === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeEl === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const idx = activeModalStack.lastIndexOf(sheetToken);
      if (idx !== -1) {
        activeModalStack.splice(idx, 1);
      }
      if (activeModalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? '';
        savedBodyOverflow = null;
      }
      if (!suppressFocusRestoreRefHolder.current?.current && previousFocusRef.current?.isConnected) {
        try {
          previousFocusRef.current.focus();
        } catch {
          // Ignore focus restore errors if trigger unmounted
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!closeDisabled || typeof document === 'undefined' || !dialogRef.current) return;
    const activeEl = document.activeElement;
    if (
      !activeEl ||
      activeEl === document.body ||
      (activeEl instanceof HTMLButtonElement && activeEl.disabled)
    ) {
      dialogRef.current.focus();
    }
  }, [closeDisabled]);

  return (
    <div
      data-testid={backdropTestId}
      className="fixed inset-0 z-50 m-0 flex items-end justify-center bg-black/50 p-2 sm:items-center sm:p-4"
      onClick={(event) => {
        if (
          closeOnBackdropClick &&
          !closeDisabledRef.current &&
          event.target === event.currentTarget
        ) {
          onCloseRef.current();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle && subtitleId ? subtitleId : undefined}
        data-testid={dialogTestId}
        className={`flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] shadow-xl focus:outline-none ${maxWidthClass}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[var(--rm-border)] px-4 py-3">
          <div data-testid={headerMetaTestId} className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              {titleIcon}
              <h2
                id={titleId}
                className="min-w-0 break-words text-base font-bold text-[var(--rm-text)] [overflow-wrap:anywhere]"
              >
                {title}
              </h2>
              {titleBadge}
            </div>
            {subtitle ? (
              <p
                id={subtitleId}
                className="text-xs sm:text-sm text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]"
              >
                {subtitle}
              </p>
            ) : null}
            {headerExtra}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            <Button
              ref={setCloseButtonRef}
              variant={closeButtonText ? 'subtle' : 'secondary'}
              size={closeButtonText ? 'xs' : 'icon'}
              disabled={closeDisabled}
              aria-label={closeLabel}
              data-testid={closeTestId}
              onClick={() => onCloseRef.current()}
            >
              {closeButtonText ?? <CloseIcon className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {pinnedBanner ? (
          <div className="shrink-0 border-b border-[var(--rm-border)] px-4 py-2.5">
            {pinnedBanner}
          </div>
        ) : null}

        <div
          tabIndex={0}
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 focus-visible:outline-2 focus-visible:outline-[var(--rm-focus-ring)] focus-visible:outline-offset-[-2px] ${bodyClassName} ${
            footer ? '' : 'pb-[max(1rem,env(safe-area-inset-bottom))]'
          }`}
        >
          {children}
        </div>

        {footer ? (
          <div
            className={`shrink-0 border-t border-[var(--rm-border)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${footerClassName}`}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
