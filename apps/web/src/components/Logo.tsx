import { useId } from 'react';
import { useT } from '../hooks/useT';

export function LogoMark({ size = 42, className = '', framed = true }: { size?: number; className?: string; framed?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`lg-${id}`} x1="8" y1="6" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop stopColor="#60A5FA" />
          <stop offset="0.55" stopColor="#2563EB" />
          <stop offset="1" stopColor="#1D4ED8" />
        </linearGradient>
      </defs>
      {framed && <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17" fill={`url(#lg-${id})`} />}
      {framed && <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" />}
      <path
        d="M50.7 15.3 12.4 29.9c-2 .8-1.9 3.6.1 4.2l12.6 3.8 4.6 12.5c.7 1.8 3.1 1.9 4 .2l5.5-10 10.2 7.3c1.4 1 3.4.1 3.6-1.6l4.4-28.5c.3-2-1.6-3.5-3.5-2.7Z"
        fill="#fff"
        fillOpacity={framed ? 1 : 0.95}
      />
      <path d="m25 37.9 21.4-15.8-14.6 19.3-.8 8.1-3.7-10-2.3-1.6Z" fill="#BFDBFE" />
    </svg>
  );
}

export function Brand({ compact = false, subtitle = true }: { compact?: boolean; subtitle?: boolean }) {
  const { t } = useT();
  return (
    <div className={`flex min-w-0 items-center ${compact ? 'gap-2.5' : 'gap-3.5'}`}>
      <LogoMark size={compact ? 34 : 44} className="shrink-0 drop-shadow-[0_10px_22px_rgba(37,99,235,0.35)]" />
      <div className="min-w-0">
        <div
          className={`${compact ? 'text-[19px]' : 'text-[22px]'} font-extrabold leading-tight tracking-[-0.02em] text-ink`}
        >
          {t('brand.name')}
        </div>
        {subtitle && (
          <div className={`${compact ? 'hidden' : 'block'} truncate text-[11px] font-medium tracking-wide text-muted`}>
            {t('sidebar.subtitle')}
          </div>
        )}
      </div>
    </div>
  );
}
