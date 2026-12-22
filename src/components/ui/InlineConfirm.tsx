import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { Button, type ButtonVariant } from './Button';
import { Callout } from './Callout';

export interface InlineConfirmProps {
  triggerLabel: string;
  triggerVariant?: ButtonVariant;
  triggerTestId?: string;
  /** Screen-reader row context appended to the trigger button label (WCAG disambiguation for repeated rows) */
  triggerSrContext?: string;
  confirmTitle?: string;
  confirmMessage: ReactNode;
  confirmLabel: string;
  confirmBusyLabel?: string;
  confirmVariant?: 'dangerConfirm' | 'primary';
  confirmTestId?: string;
  cancelLabel: string;
  cancelTestId?: string;
  tone?: 'danger' | 'warning';
  busy?: boolean;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  /** Adjacent error text surfaced inside the confirmation callout when onConfirm fails */
  errorMessage?: string | null;
  /** Focus target after a successful confirm (falls back to the trigger button if still mounted) */
  focusAfterConfirmRef?: RefObject<HTMLElement | null>;
  extraTriggerSlot?: ReactNode;
  className?: string;
  /** Optional class override applied to the open Callout (prevents flex shrink-0 overflow) */
  openClassName?: string;
}

export function InlineConfirm({
  triggerLabel,
  triggerVariant = 'danger',
  triggerTestId,
  triggerSrContext,
  confirmTitle,
  confirmMessage,
  confirmLabel,
  confirmBusyLabel,
  confirmVariant = 'dangerConfirm',
  confirmTestId,
  cancelLabel,
  cancelTestId,
  tone = 'danger',
  busy = false,
  disabled = false,
  open,
  onOpenChange,
  onConfirm,
  errorMessage,
  focusAfterConfirmRef,
  extraTriggerSlot,
  className = '',
  openClassName,
}: InlineConfirmProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [internalBusy, setInternalBusy] = useState(false);
  const isOpen = open ?? uncontrolledOpen;
  const isBusy = busy || internalBusy;

  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const prevOpenRef = useRef<boolean>(isOpen);
  const closeReasonRef = useRef<'cancel' | 'confirm' | null>(null);
  const focusAfterConfirmLatestRef = useRef<RefObject<HTMLElement | null> | undefined>(
    focusAfterConfirmRef,
  );
  focusAfterConfirmLatestRef.current = focusAfterConfirmRef;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;
    if (!wasOpen && isOpen) {
      cancelBtnRef.current?.focus();
    } else if (wasOpen && !isOpen) {
      const reason = closeReasonRef.current;
      closeReasonRef.current = null;
      if (reason === 'cancel') {
        triggerBtnRef.current?.focus();
      } else if (reason === 'confirm') {
        if (focusAfterConfirmRef?.current && focusAfterConfirmRef.current.isConnected) {
          focusAfterConfirmRef.current.focus();
        } else if (triggerBtnRef.current && triggerBtnRef.current.isConnected) {
          triggerBtnRef.current.focus();
        }
      }
    }
  }, [focusAfterConfirmRef, isOpen]);

  // Runs in React's passive unmount phase — strictly AFTER newly mounted sibling refs attach in
  // commitLayoutEffects — so mutually exclusive confirm->sibling swaps (e.g. Settle -> Reopen)
  // move focus cleanly without losing the race against React 19 async DefaultLane commits.
  useEffect(() => {
    return () => {
      if (closeReasonRef.current !== 'confirm') return;
      const targetRef = focusAfterConfirmLatestRef.current;
      closeReasonRef.current = null;
      if (!targetRef) return;
      if (targetRef.current && targetRef.current.isConnected) {
        targetRef.current.focus();
      } else {
        setTimeout(() => {
          if (targetRef.current && targetRef.current.isConnected) {
            targetRef.current.focus();
          }
        }, 0);
      }
    };
  }, []);

  const setOpen = (next: boolean) => {
    if (open === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  async function handleConfirmClick() {
    if (inFlightRef.current || isBusy) return;
    inFlightRef.current = true;
    setInternalBusy(true);
    try {
      await onConfirm();
      closeReasonRef.current = 'confirm';
      if (mountedRef.current) {
        if (open === undefined) {
          setUncontrolledOpen(false);
        } else {
          onOpenChange?.(false);
        }
      }
    } catch {
      // Keep confirmation open so caller errorMessage stays visible and focus is not dropped
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setInternalBusy(false);
      }
    }
  }

  if (!isOpen) {
    return (
      <div className={`flex flex-wrap items-center gap-2 ${className}`.trim()}>
        {extraTriggerSlot}
        <Button
          ref={triggerBtnRef}
          variant={triggerVariant}
          size="sm"
          disabled={disabled || isBusy}
          srContext={triggerSrContext}
          data-testid={triggerTestId}
          onClick={() => setOpen(true)}
        >
          {triggerLabel}
        </Button>
      </div>
    );
  }

  return (
    <Callout
      variant={tone}
      role="alert"
      title={confirmTitle}
      className={openClassName ?? className}
      actions={
        <>
          <Button
            variant={confirmVariant}
            size="sm"
            busy={isBusy}
            busyLabel={confirmBusyLabel}
            disabled={disabled}
            data-testid={confirmTestId}
            onClick={() => {
              void handleConfirmClick();
            }}
          >
            {confirmLabel}
          </Button>
          <Button
            ref={cancelBtnRef}
            variant="secondary"
            size="sm"
            disabled={isBusy}
            data-testid={cancelTestId}
            onClick={() => {
              closeReasonRef.current = 'cancel';
              setOpen(false);
            }}
          >
            {cancelLabel}
          </Button>
        </>
      }
    >
      <div>{confirmMessage}</div>
      {errorMessage ? (
        <p className="mt-1.5 text-xs font-semibold text-[var(--rm-neg)] break-words">
          {errorMessage}
        </p>
      ) : null}
    </Callout>
  );
}
