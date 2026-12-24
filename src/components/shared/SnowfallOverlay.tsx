/**
 * src/components/shared/SnowfallOverlay.tsx
 *
 * Pure-CSS, behind-cards (`isolate` + `-z-10`) Christmas snowfall layer (Option 2A).
 *
 * Visual & performance invariants:
 * - Branched 6-point monochrome SVG snowflakes ONLY (zero dots, zero OS emojis).
 * - Deterministic hand-picked positions/sizes/delays (zero `Math.random()` flicker).
 * - Capped at 10 flakes on mobile (`< 640px`) and 20 on tablet/desktop (`>= 640px`).
 * - Animates GPU `transform` only (no blur, shadow, or filter) and uses `--rm-snow` token.
 * - `aria-hidden="true"`, `pointer-events-none`, `select-none`, `overflow-hidden`.
 */
import type { CSSProperties } from 'react';

interface SnowflakeDescriptor {
  readonly id: number;
  readonly leftPercent: number;
  readonly sizePx: number;
  readonly durationSec: number;
  readonly delaySec: number;
  readonly swayPx: number;
}

const SNOWFLAKES: readonly SnowflakeDescriptor[] = Object.freeze([
  // Indices 0..9: rendered on all viewports (mobile + desktop)
  { id: 1, leftPercent: 2, sizePx: 18, durationSec: 15, delaySec: -2.0, swayPx: 10 },
  { id: 2, leftPercent: 11, sizePx: 22, durationSec: 18, delaySec: -7.4, swayPx: -12 },
  { id: 3, leftPercent: 22, sizePx: 16, durationSec: 14, delaySec: -4.1, swayPx: 10 },
  { id: 4, leftPercent: 34, sizePx: 20, durationSec: 17, delaySec: -11.2, swayPx: -12 },
  { id: 5, leftPercent: 46, sizePx: 18, durationSec: 15.5, delaySec: -5.6, swayPx: 11 },
  { id: 6, leftPercent: 58, sizePx: 22, durationSec: 19, delaySec: -13.1, swayPx: -11 },
  { id: 7, leftPercent: 70, sizePx: 16, durationSec: 14.5, delaySec: -3.2, swayPx: 10 },
  { id: 8, leftPercent: 81, sizePx: 20, durationSec: 16.5, delaySec: -9.5, swayPx: -10 },
  { id: 9, leftPercent: 86, sizePx: 18, durationSec: 15.2, delaySec: -6.3, swayPx: 8 },
  { id: 10, leftPercent: 91, sizePx: 24, durationSec: 18.5, delaySec: -14.0, swayPx: -8 },
  // Indices 10..19: desktop & tablet (`sm:block`) margin enrichment
  { id: 11, leftPercent: 5, sizePx: 20, durationSec: 16.2, delaySec: -9.8, swayPx: 12 },
  { id: 12, leftPercent: 16, sizePx: 17, durationSec: 13.8, delaySec: -1.4, swayPx: -10 },
  { id: 13, leftPercent: 28, sizePx: 23, durationSec: 19.5, delaySec: -15.2, swayPx: 14 },
  { id: 14, leftPercent: 40, sizePx: 16, durationSec: 14.8, delaySec: -8.3, swayPx: -12 },
  { id: 15, leftPercent: 52, sizePx: 24, durationSec: 17.8, delaySec: -12.0, swayPx: 13 },
  { id: 16, leftPercent: 64, sizePx: 17, durationSec: 15.0, delaySec: -2.8, swayPx: -11 },
  { id: 17, leftPercent: 75, sizePx: 21, durationSec: 18.2, delaySec: -10.6, swayPx: 12 },
  { id: 18, leftPercent: 85, sizePx: 16, durationSec: 13.6, delaySec: -4.9, swayPx: -9 },
  { id: 19, leftPercent: 93, sizePx: 22, durationSec: 17.0, delaySec: -11.7, swayPx: 10 },
  { id: 20, leftPercent: 8, sizePx: 24, durationSec: 20.0, delaySec: -16.4, swayPx: -12 },
]);

type SnowFlakeStyle = CSSProperties & {
  '--rm-snow-dur': string;
  '--rm-snow-delay': string;
  '--rm-snow-sway': string;
};

export function SnowfallOverlay() {
  return (
    <div
      data-testid="christmas-snowfall-overlay"
      aria-hidden="true"
      className="rm-snow-overlay fixed inset-0 -z-10 overflow-hidden pointer-events-none select-none"
    >
      <svg
        width={0}
        height={0}
        className="absolute overflow-hidden pointer-events-none"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <symbol
            id="rm-snow-crystal"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="12" y1="2" x2="12" y2="22" />
            <line x1="3.34" y1="7" x2="20.66" y2="17" />
            <line x1="20.66" y1="7" x2="3.34" y2="17" />
            <polyline points="9 4.8 12 7.8 15 4.8" />
            <polyline points="9 19.2 12 16.2 15 19.2" />
            <polyline points="4.5 10.6 7.8 9.2 7.2 5.7" />
            <polyline points="19.5 13.4 16.2 14.8 16.8 18.3" />
            <polyline points="19.5 10.6 16.2 9.2 16.8 5.7" />
            <polyline points="4.5 13.4 7.8 14.8 7.2 18.3" />
          </symbol>
        </defs>
      </svg>

      {SNOWFLAKES.map((flake, index) => {
        const style: SnowFlakeStyle = {
          left: `${flake.leftPercent}%`,
          width: `${flake.sizePx}px`,
          height: `${flake.sizePx}px`,
          '--rm-snow-dur': `${flake.durationSec}s`,
          '--rm-snow-delay': `${flake.delaySec}s`,
          '--rm-snow-sway': `${flake.swayPx}px`,
        };
        return (
          <span
            key={flake.id}
            style={style}
            className={`rm-snow-flake ${index >= 10 ? 'hidden sm:block' : 'block'}`}
          >
            <svg
              width={flake.sizePx}
              height={flake.sizePx}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              aria-hidden="true"
              focusable="false"
            >
              <use href="#rm-snow-crystal" />
            </svg>
          </span>
        );
      })}
    </div>
  );
}
