import type { SVGProps } from 'react';

export interface IconProps extends SVGProps<SVGSVGElement> {
  className?: string;
}

const BASE_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
  focusable: 'false' as const,
};

export function CheckIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function CloseIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function AlertTriangleIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function InfoCircleIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

export function ErrorCircleIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  );
}

export function LockIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function CopyIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

export function ChevronRightIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

export function ChevronDownIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function RefreshIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

export function SpinnerIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={`rm-spin ${className}`} {...rest}>
      <path className="rm-spinner-arc" d="M21 12a9 9 0 1 1-6.219-8.56" />
      <g className="rm-spinner-dots" fill="currentColor" stroke="none">
        <circle cx="4" cy="12" r="2.2" opacity="0.45" />
        <circle cx="12" cy="12" r="2.2" opacity="0.75" />
        <circle cx="20" cy="12" r="2.2" />
      </g>
    </svg>
  );
}

export function BellIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function UserIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <circle cx="12" cy="8" r="4" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </svg>
  );
}

export function PlusIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  );
}

export function DeviceIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
      <path d="M12 18h.01" />
    </svg>
  );
}

export function ShieldCheckIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export function ShareIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  );
}

export function SnowflakeIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <line x1="12" y1="2" x2="12" y2="22" />
      <line x1="3.34" y1="7" x2="20.66" y2="17" />
      <line x1="20.66" y1="7" x2="3.34" y2="17" />
      <polyline points="9 4.8 12 7.8 15 4.8" />
      <polyline points="9 19.2 12 16.2 15 19.2" />
      <polyline points="4.5 10.6 7.8 9.2 7.2 5.7" />
      <polyline points="19.5 13.4 16.2 14.8 16.8 18.3" />
      <polyline points="19.5 10.6 16.2 9.2 16.8 5.7" />
      <polyline points="4.5 13.4 7.8 14.8 7.2 18.3" />
    </svg>
  );
}

export function ClockIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15.5 14" />
    </svg>
  );
}

export function LogOutIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

export function ExternalLinkIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

export function UserPlusIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  );
}

export function WifiOffIcon({ className = 'h-4 w-4 shrink-0', ...rest }: IconProps) {
  return (
    <svg {...BASE_PROPS} className={className} {...rest}>
      <path d="M12 20h.01" />
      <path d="M8.5 16.429a5 5 0 0 1 7 0" />
      <path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
      <path d="M19 12.859a10 10 0 0 0-2.007-1.523" />
      <path d="M2 8.82a15 15 0 0 1 4.177-2.643" />
      <path d="M22 8.82a15 15 0 0 0-11.288-3.764" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}
