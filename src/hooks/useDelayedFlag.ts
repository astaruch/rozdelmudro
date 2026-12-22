import { useEffect, useState } from 'react';

/**
 * Shared NN/g Doherty-threshold delay constants for non-interactive loading visuals
 * (header progress bar, hydration placeholders, QR loaders, FX fetch notices) so fast
 * local/cache completions do not flash.
 *
 * NEVER pass `useDelayedFlag(...)` into interactive `Button` / `SelectableRow` `busy` props —
 * interactive controls must lock immediately on click via `busy` and synchronous ref locks.
 */
export const ASYNC_BUSY_SHOW_DELAY_MS = 150;
export const ASYNC_BUSY_MIN_VISIBLE_MS = 300;

export function useDelayedFlag(
  active: boolean,
  delayMs: number = ASYNC_BUSY_SHOW_DELAY_MS,
): boolean {
  const [visible, setVisible] = useState<boolean>(() => active && delayMs <= 0);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [active, delayMs]);

  return active && visible;
}
