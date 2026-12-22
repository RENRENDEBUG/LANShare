import { Link } from 'react-router-dom';
import { Compass, Home } from 'lucide-react';
import { useT } from '../hooks/useT';

export function NotFoundPage() {
  const { t } = useT();
  return (
    <div className="flex min-h-[58vh] flex-col items-center justify-center px-4 text-center">
      <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-accent/25 bg-accent/[0.08] text-accent">
        <Compass size={34} />
        <span className="absolute -right-2 -top-2 rounded-full border border-line/70 bg-panel px-2 py-0.5 text-[10px] font-bold text-muted">
          404
        </span>
      </div>
      <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-3xl">{t('misc.notFoundTitle')}</h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">{t('misc.notFoundBody')}</p>
      <Link to="/" className="btn-primary mt-6 min-h-[44px]">
        <Home size={16} />
        {t('misc.backHome')}
      </Link>
    </div>
  );
}
