import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 20, ...props }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    ...props,
  };
}

export function MicIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
      <path d="M8.5 21h7" />
    </svg>
  );
}

export function StopIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SendIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M4.5 12 20 4.5l-4 15.5-4.4-6.2L4.5 12Z" />
      <path d="M11.6 13.8 20 4.5" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="m5 12.5 4.4 4.4L19 7.2" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" />
      <path d="M20 20v-4h-4" />
    </svg>
  );
}

export function VolumeIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
      <path d="M15.5 9a4.3 4.3 0 0 1 0 6" />
      <path d="M18 6.5a7.6 7.6 0 0 1 0 11" />
    </svg>
  );
}

export function VolumeOffIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </svg>
  );
}

export function CalendarIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <rect x="3.5" y="5.5" width="17" height="15" rx="3" />
      <path d="M8 3.5v4M16 3.5v4M3.5 10h17" />
    </svg>
  );
}

export function ArrowRightIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function SparkIcon(props: IconProps) {
  const { size, ...rest } = props;
  return (
    <svg {...base({ size, ...rest })}>
      <path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8L12 3.5Z" />
      <path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
    </svg>
  );
}

export function TiffinMark({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true">
      <rect x="4" y="29" width="48" height="19" rx="9.5" fill="#F5C45E" />
      <rect x="4" y="29" width="48" height="6.5" rx="3.2" fill="#E9A93E" opacity="0.55" />
      <rect x="11" y="16.5" width="34" height="13" rx="6.5" fill="#F08A3C" />
      <rect x="21" y="8" width="14" height="9" rx="4.5" fill="#FFF3DE" />
      <circle cx="28" cy="7.5" r="3.2" fill="#FFF3DE" />
      <path d="M19 22.5h18" stroke="#FFF3DE" strokeWidth="2.2" strokeLinecap="round" opacity="0.6" />
      <circle cx="16" cy="39" r="2" fill="#123D32" opacity="0.18" />
      <circle cx="28" cy="39" r="2" fill="#123D32" opacity="0.18" />
      <circle cx="40" cy="39" r="2" fill="#123D32" opacity="0.18" />
    </svg>
  );
}
