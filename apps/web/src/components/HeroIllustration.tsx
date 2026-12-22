import { useId } from 'react';
import { useT } from '../hooks/useT';

/**
 * Hand-built SVG hero illustration (no external assets): laptop + phone connected
 * by an orbital LAN ring, with floating file/image/folder/wifi glyphs. Drawn with
 * CSS-variable-aware blues so it sits naturally on both dark and light themes.
 */
export function HeroIllustration({ className = '' }: { className?: string }) {
  const { t } = useT();
  const rawId = useId().replace(/:/g, '');
  const id = (name: string) => `${rawId}-${name}`;
  return (
    <svg
      viewBox="0 0 760 390"
      role="img"
      aria-label={t('hero.illustrationAlt')}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={id('screen')} x1="110" y1="30" x2="430" y2="250" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1E3A8A" />
          <stop offset="0.55" stopColor="#172554" />
          <stop offset="1" stopColor="#0B1226" />
        </linearGradient>
        <linearGradient id={id('phone')} x1="530" y1="130" x2="650" y2="370" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1D4ED8" />
          <stop offset="0.6" stopColor="#172554" />
          <stop offset="1" stopColor="#0B1226" />
        </linearGradient>
        <linearGradient id={id('deck')} x1="40" y1="250" x2="540" y2="330" gradientUnits="userSpaceOnUse">
          <stop stopColor="#334155" />
          <stop offset="0.5" stopColor="#1E293B" />
          <stop offset="1" stopColor="#0F172A" />
        </linearGradient>
        <linearGradient id={id('bluecard')} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#60A5FA" />
          <stop offset="1" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id={id('orbit')} x1="100" y1="80" x2="660" y2="330" gradientUnits="userSpaceOnUse">
          <stop stopColor="#60A5FA" stopOpacity="0.05" />
          <stop offset="0.5" stopColor="#60A5FA" stopOpacity="0.7" />
          <stop offset="1" stopColor="#2563EB" stopOpacity="0.1" />
        </linearGradient>
        <radialGradient id={id('halo')} cx="50%" cy="50%" r="50%">
          <stop stopColor="#3B82F6" stopOpacity="0.5" />
          <stop offset="0.55" stopColor="#2563EB" stopOpacity="0.18" />
          <stop offset="1" stopColor="#2563EB" stopOpacity="0" />
        </radialGradient>
        <filter id={id('blur')} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="26" />
        </filter>
        <filter id={id('cardShadow')} x="-30%" y="-30%" width="160%" height="170%">
          <feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#020617" floodOpacity="0.45" />
        </filter>
        <filter id={id('soft')} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="8" stdDeviation="10" floodColor="#020617" floodOpacity="0.35" />
        </filter>
      </defs>

      {/* ambient halo & orbit */}
      <ellipse cx="420" cy="208" rx="340" ry="168" fill={`url(#${id('halo')})`} />
      <ellipse cx="420" cy="214" rx="352" ry="130" fill="none" stroke={`url(#${id('orbit')})`} strokeWidth="1.5" transform="rotate(-8 420 214)" />
      <ellipse cx="420" cy="218" rx="310" ry="100" fill="none" stroke="#60A5FA" strokeOpacity="0.16" strokeWidth="1" strokeDasharray="3 9" transform="rotate(-8 420 218)" />
      <ellipse cx="420" cy="222" rx="256" ry="76" fill="none" stroke="#3B82F6" strokeOpacity="0.18" strokeWidth="1" transform="rotate(-8 420 222)" />
      <g fill="#93C5FD">
        <circle cx="124" cy="176" r="2.2" opacity="0.8" />
        <circle cx="662" cy="152" r="2.6" opacity="0.6" />
        <circle cx="598" cy="306" r="2" opacity="0.55" />
        <circle cx="222" cy="52" r="2.5" opacity="0.5" />
        <circle cx="712" cy="92" r="1.6" opacity="0.6" />
        <circle cx="84" cy="284" r="1.8" opacity="0.45" />
      </g>

      {/* wifi arcs */}
      <g transform="translate(524 24)" fill="none" stroke="#60A5FA" strokeLinecap="round" opacity="0.9">
        <path d="M4 26c20-20 52-20 72 0" strokeWidth="4.5" strokeOpacity="0.55" />
        <path d="M15 38c14-14 36-14 50 0" strokeWidth="4.5" strokeOpacity="0.75" />
        <path d="M27 50c7-7 17-7 24 0" strokeWidth="4.5" />
        <circle cx="39" cy="61" r="4" fill="#60A5FA" stroke="none" />
      </g>

      {/* floating folder card */}
      <g filter={`url(#${id('soft')})`} className="float-slow">
        <rect x="44" y="96" width="70" height="58" rx="15" fill="#1D4ED8" stroke="#93C5FD" strokeOpacity="0.35" />
        <path d="M58 108h16l5 6h21v27H58z" fill="#DBEAFE" fillOpacity="0.92" />
        <path d="M66 122h24M66 130h17" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* floating image card */}
      <g filter={`url(#${id('soft')})`} transform="translate(668 94)" className="float-slow" style={{ animationDelay: '1.4s' }}>
        <rect width="62" height="62" rx="16" fill={`url(#${id('bluecard')})`} stroke="#BFDBFE" strokeOpacity="0.4" />
        <circle cx="20" cy="20" r="5.5" fill="#FDE68A" />
        <path d="M9 48 24 32l10 10 8-8 11 14H9Z" fill="#EFF6FF" />
      </g>

      {/* floating document card */}
      <g filter={`url(#${id('soft')})`} transform="translate(662 248)" className="float-slow" style={{ animationDelay: '0.7s' }}>
        <rect width="54" height="68" rx="14" fill="#1E40AF" stroke="#93C5FD" strokeOpacity="0.35" />
        <path d="M15 20h24M15 30h24M15 40h17" stroke="#DBEAFE" strokeWidth="3.2" strokeLinecap="round" strokeOpacity="0.9" />
        <path d="M36 54h6M39 51v6" stroke="#93C5FD" strokeWidth="2.6" strokeLinecap="round" />
      </g>

      {/* floating cloud-ish card bottom-left */}
      <g filter={`url(#${id('soft')})`} transform="translate(30 250)" className="float-slow" style={{ animationDelay: '2s' }}>
        <rect width="84" height="54" rx="16" fill="#0F2A5F" stroke="#60A5FA" strokeOpacity="0.35" />
        <path d="M22 35a8 8 0 0 1 2-15.8 11 11 0 0 1 20.8-5.3A9 9 0 0 1 61 35H22Z" fill="#60A5FA" fillOpacity="0.9" />
        <path d="M39 33V25m0 0-5 5m5-5 5 5" stroke="#EFF6FF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* laptop */}
      <g filter={`url(#${id('cardShadow')})`} transform="translate(118 54) rotate(-5 250 170)">
        <ellipse cx="268" cy="302" rx="225" ry="20" fill="#020617" fillOpacity="0.5" filter={`url(#${id('blur')})`} />
        <rect x="96" y="14" width="344" height="226" rx="20" fill="#0B1226" stroke="#60A5FA" strokeOpacity="0.4" strokeWidth="1.5" />
        <rect x="108" y="26" width="320" height="196" rx="13" fill={`url(#${id('screen')})`} />
        <path d="M108 39c0-7.2 5.8-13 13-13h294c7.2 0 13 5.8 13 13v9H108v-9Z" fill="#fff" fillOpacity="0.035" />
        <g stroke="#60A5FA" strokeOpacity="0.09" strokeWidth="1">
          <path d="M108 96h320M108 140h320M108 184h320" />
          <path d="M188 26v196M268 26v196M348 26v196" />
        </g>
        {/* glowing blue core behind paper plane */}
        <circle cx="268" cy="126" r="73" fill="#3B82F6" fillOpacity="0.16" />
        <circle cx="268" cy="126" r="52" fill="#60A5FA" fillOpacity="0.14" />
        <g transform="translate(206 72) scale(1.95)">
          <path d="M50.7 15.3 12.4 29.9c-2 .8-1.9 3.6.1 4.2l12.6 3.8 4.6 12.5c.7 1.8 3.1 1.9 4 .2l5.5-10 10.2 7.3c1.4 1 3.4.1 3.6-1.6l4.4-28.5c.3-2-1.6-3.5-3.5-2.7Z" fill="#F8FAFC" />
          <path d="m25 37.9 21.4-15.8-14.6 19.3-.8 8.1-3.7-10-2.3-1.6Z" fill="#93C5FD" />
        </g>
        {/* progress-like UI lines at bottom of screen */}
        <rect x="128" y="192" width="138" height="7" rx="3.5" fill="#93C5FD" fillOpacity="0.35" />
        <rect x="128" y="192" width="72" height="7" rx="3.5" fill="#60A5FA" />
        <circle cx="402" cy="195" r="8" fill="#1D4ED8" stroke="#93C5FD" strokeOpacity="0.5" />
        <path d="M399 195h6m-3-3v6" stroke="#DBEAFE" strokeWidth="1.6" strokeLinecap="round" />
        {/* base */}
        <rect x="84" y="240" width="368" height="14" rx="7" fill="#1E3A8A" />
        <path d="M64 254h408l34 30c4 3.5 1.6 10-3.6 10H33.6c-5.2 0-7.6-6.5-3.6-10l34-30Z" fill={`url(#${id('deck')})`} stroke="#60A5FA" strokeOpacity="0.3" />
        <path d="M44 266h448" stroke="#fff" strokeOpacity="0.07" />
        <rect x="228" y="266" width="80" height="17" rx="6" fill="#0F172A" stroke="#60A5FA" strokeOpacity="0.22" />
        <g fill="#64748B" fillOpacity="0.7">
          <rect x="92" y="259" width="114" height="5" rx="2.5" />
          <rect x="330" y="259" width="114" height="5" rx="2.5" />
        </g>
      </g>

      {/* phone */}
      <g filter={`url(#${id('cardShadow')})`} transform="translate(508 128) rotate(7 74 120)">
        <ellipse cx="86" cy="250" rx="70" ry="12" fill="#020617" fillOpacity="0.5" filter={`url(#${id('blur')})`} />
        <rect x="18" y="4" width="124" height="238" rx="26" fill="#0B1226" stroke="#60A5FA" strokeOpacity="0.55" strokeWidth="1.6" />
        <rect x="24" y="10" width="112" height="226" rx="21" fill="#020617" />
        <rect x="29" y="17" width="102" height="212" rx="17" fill={`url(#${id('phone')})`} />
        <rect x="63" y="22" width="34" height="6" rx="3" fill="#0B1226" fillOpacity="0.85" />
        <circle cx="106" cy="25" r="2" fill="#60A5FA" fillOpacity="0.7" />
        <circle cx="80" cy="110" r="43" fill="#60A5FA" fillOpacity="0.15" />
        <g transform="translate(53 84) scale(0.88)">
          <path d="M50.7 15.3 12.4 29.9c-2 .8-1.9 3.6.1 4.2l12.6 3.8 4.6 12.5c.7 1.8 3.1 1.9 4 .2l5.5-10 10.2 7.3c1.4 1 3.4.1 3.6-1.6l4.4-28.5c.3-2-1.6-3.5-3.5-2.7Z" fill="#F8FAFC" />
          <path d="m25 37.9 21.4-15.8-14.6 19.3-.8 8.1-3.7-10-2.3-1.6Z" fill="#93C5FD" />
        </g>
        <rect x="48" y="160" width="64" height="5" rx="2.5" fill="#DBEAFE" fillOpacity="0.5" />
        <rect x="48" y="173" width="44" height="5" rx="2.5" fill="#DBEAFE" fillOpacity="0.28" />
        <rect x="48" y="190" width="64" height="18" rx="9" fill="#60A5FA" fillOpacity="0.85" />
        <path d="M76 199h8m-3-3 3 3-3 3" stroke="#0B1226" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M65 228h32" stroke="#DBEAFE" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  );
}
