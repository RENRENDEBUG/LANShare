import { APP_TAGLINE } from '@lanshare/shared';
import { useT } from '../hooks/useT';
import { LogoMark } from './Logo';

export function Splash() {
  const { t } = useT();
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-canvas px-6 text-center text-ink">
      <div className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full bg-accent/20 blur-[100px]" />
      <div className="pointer-events-none absolute -bottom-40 -left-32 h-[420px] w-[420px] rounded-full bg-brand/15 blur-[110px]" />
      <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-50 [mask-image:radial-gradient(ellipse_at_center,black,transparent_72%)]" />
      <div className="relative flex flex-col items-center">
        <div className="relative mb-5">
          <div className="absolute -inset-5 rounded-[32px] border border-accent/15" />
          <div className="absolute -inset-10 rounded-[42px] border border-accent/[0.07]" />
          <LogoMark size={76} className="float-slow relative drop-shadow-[0_22px_44px_rgba(37,99,235,0.45)]" />
        </div>
        <h1 className="text-[30px] font-extrabold tracking-[-0.04em]">
          <span className="text-ink">LAN</span>
          <span className="text-gradient-blue">Share</span>
        </h1>
        <p className="mt-1.5 text-[11px] font-medium tracking-[0.18em] text-muted/80">{APP_TAGLINE.toUpperCase()}</p>
        <div className="mt-8 flex items-center gap-2.5 text-sm font-medium text-muted">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/70" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent" />
          </span>
          {t('misc.loadingApp')}
        </div>
        <p className="mt-2 text-xs text-muted/70">{t('misc.loadingAppSub')}</p>
      </div>
    </div>
  );
}
