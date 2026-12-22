import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { AlertTriangleIcon, CheckIcon, CopyIcon } from './icons';

export type CopyActionResult = 'copied' | 'failed' | 'cancelled';

export interface CopyButtonProps {
  text?: string;
  onCopy?: () => boolean | CopyActionResult | void | Promise<boolean | CopyActionResult | void>;
  label: string;
  copiedLabel: string;
  failedLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  disabled?: boolean;
  testId?: string;
  srContext?: string;
  className?: string;
  idleIcon?: ReactNode;
  feedbackDurationMs?: number;
}

export function tryExecCommandCopy(value: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    return false;
  }
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let ta: HTMLTextAreaElement | null = null;
  try {
    ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    // >= 16px prevents iOS Safari from auto-zooming when focus/select touches the temporary textarea
    ta.style.fontSize = '16px';
    document.body.appendChild(ta);
    ta.select();
    return document.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    if (ta && ta.parentNode) {
      ta.parentNode.removeChild(ta);
    }
    if (previouslyFocused && previouslyFocused.isConnected) {
      try {
        previouslyFocused.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors
      }
    }
  }
}

export async function copyTextWithFallback(value: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    // Synchronous execCommand copy preserves WebKit user activation in insecure/restricted contexts
    return tryExecCommandCopy(value);
  }
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return tryExecCommandCopy(value);
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export function CopyButton({
  text,
  onCopy,
  label,
  copiedLabel,
  failedLabel,
  variant = 'secondary',
  size = 'sm',
  fullWidth = false,
  disabled = false,
  testId,
  srContext,
  className = '',
  idleIcon,
  feedbackDurationMs = 2200,
}: CopyButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  function scheduleReset() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current) {
        setStatus('idle');
      }
    }, feedbackDurationMs);
  }

  async function handleClick() {
    if (inFlightRef.current || disabled) return;
    inFlightRef.current = true;
    try {
      let outcome: CopyActionResult = 'failed';

      if (onCopy) {
        try {
          const result = await onCopy();
          if (result === 'copied' || result === 'failed' || result === 'cancelled') {
            outcome = result;
          } else {
            outcome = result === false ? 'failed' : 'copied';
          }
        } catch (err: unknown) {
          outcome = isAbortError(err) ? 'cancelled' : 'failed';
        }
      } else if (text !== undefined) {
        outcome = (await copyTextWithFallback(text)) ? 'copied' : 'failed';
      }

      if (!mountedRef.current) return;

      if (outcome === 'cancelled') {
        return;
      }
      if (outcome === 'failed') {
        if (failedLabel) {
          setStatus('failed');
          scheduleReset();
        }
        return;
      }

      setStatus('copied');
      scheduleReset();
    } finally {
      inFlightRef.current = false;
    }
  }

  const isCopied = status === 'copied';
  const isFailed = status === 'failed' && Boolean(failedLabel);

  return (
    <>
      <Button
        variant={isCopied ? 'soft' : isFailed ? 'danger' : variant}
        size={size}
        fullWidth={fullWidth}
        disabled={disabled}
        data-testid={testId}
        srContext={srContext}
        className={className}
        leftIcon={
          isCopied ? (
            <CheckIcon />
          ) : isFailed ? (
            <AlertTriangleIcon />
          ) : (
            (idleIcon ?? <CopyIcon />)
          )
        }
        onClick={() => {
          void handleClick();
        }}
      >
        {isCopied ? copiedLabel : isFailed ? failedLabel : label}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {isCopied ? copiedLabel : isFailed ? failedLabel : ''}
      </span>
    </>
  );
}
