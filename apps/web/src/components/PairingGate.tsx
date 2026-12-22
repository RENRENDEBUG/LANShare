import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CloudOff,
  Globe,
  KeyRound,
  Loader2,
  Moon,
  RefreshCw,
  Server,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAppStore } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';
import { Brand } from './Logo';
import { HeroIllustration } from './HeroIllustration';
import { retryFromGate, submitPairingCode } from '../services/auth-flow';
import { errorTranslationKey } from '../utils/errors';

export function PairingGate() {
  const { t, language } = useT();
  const authError = useAppStore((state) => state.authError);
  const publicConfig = useAppStore((state) => state.publicConfig);
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const setLanguage = useAppStore((state) => state.setLanguage);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const server = publicConfig?.server ?? null;
  const serverName = server?.name ?? 'LANShare';
  const networkIssue = !server || authError === 'NETWORK_ERROR';

  let errorKey: TranslationKey | null = null;
  if (networkIssue) errorKey = 'pair.gateNetwork';
  else if (authError === 'PAIRING_CODE_INVALID' || authError === 'PAIRING_FAILED') errorKey = 'pair.gateInvalid';
  else if (authError === 'SESSION_EXPIRED') errorKey = 'errors.SESSION_EXPIRED';
  else if (authError && authError !== 'PAIRING_REQUIRED' && authError !== 'BAD_REQUEST') {
    errorKey = errorTranslationKey(authError);
  }

  useEffect(() => {
    if (networkIssue) {
      // The gate can be reached while the server is temporarily unreachable; try once to refresh config.
      void retryFromGate().catch(() => undefined);
    }
    // Only on mount/when connectivity state flips to unavailable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [networkIssue]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    try {
      await submitPairingCode(code);
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry() {
    if (retrying || busy) return;
    setRetrying(true);
    try {
      await retryFromGate();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-canvas text-ink">
      <div className="pointer-events-none absolute -right-40 -top-48 h-[540px] w-[540px] rounded-full bg-accent/20 blur-[110px]" />
      <div className="pointer-events-none absolute -bottom-56 -left-40 h-[520px] w-[520px] rounded-full bg-brand/15 blur-[120px]" />
      <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-60 [mask-image:radial-gradient(ellipse_at_center,black,transparent_78%)]" />

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-[1480px] flex-col lg:flex-row">
        <section className="flex flex-col justify-between px-6 pb-4 pt-7 sm:px-10 lg:w-[52%] lg:px-14 lg:py-11 xl:px-20">
          <div className="flex items-center justify-between gap-4">
            <Brand />
            <div className="flex items-center gap-2 lg:hidden">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label={theme === 'dark' ? t('topbar.themeLight') : t('topbar.themeDark')}
              >
                {theme === 'dark' ? <Moon size={17} /> : <Sun size={17} />}
              </button>
              <button
                type="button"
                className="flex h-10 items-center gap-1.5 rounded-xl border border-line/70 bg-panel/70 px-3 text-xs font-semibold text-muted transition-colors hover:text-ink"
                onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}
                aria-label={t('topbar.language')}
              >
                <Globe size={15} />
                {language === 'zh' ? '中文' : 'EN'}
              </button>
            </div>
          </div>

          <div className="mt-10 max-w-xl lg:mt-4">
            <span className="badge-blue mb-6 inline-flex px-3 py-1.5">
              <ShieldCheck size={13} />
              {t('pair.secureBadge')}
            </span>
            <h1 className="text-[34px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-5xl xl:text-[56px]">
              {t('brand.tagline')}
            </h1>
            <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-muted sm:text-base">
              {t('brand.subtitle')}
            </p>
            <div className="mt-7 flex flex-wrap gap-2.5">
              {[
                { icon: CloudOff, key: 'hero.badge1' as const },
                { icon: Wifi, key: 'hero.badge2' as const },
                { icon: ShieldCheck, key: 'hero.badge3' as const },
              ].map((item) => (
                <span
                  key={item.key}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line/70 bg-panel/60 px-3 py-1.5 text-[11px] font-medium text-muted backdrop-blur"
                >
                  <item.icon size={13} className="text-accent" />
                  {t(item.key)}
                </span>
              ))}
            </div>
            <HeroIllustration className="mt-8 hidden w-full max-w-[560px] sm:block" />
          </div>

          <div className="mt-8 hidden items-center gap-6 text-[11px] text-muted/80 lg:flex">
            <span className="inline-flex items-center gap-1.5">
              <Check size={13} className="text-success" />
              {t('pair.gateNoAccount')}
            </span>
            <span className="font-mono">v1.0.0</span>
          </div>
        </section>

        <section className="flex flex-1 items-center justify-center px-4 pb-10 pt-2 sm:px-8 lg:px-10 lg:py-12">
          <div className="w-full max-w-[450px] rounded-[28px] border border-line/70 bg-panel/90 p-6 shadow-card backdrop-blur-2xl sm:p-8">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-gradient-to-br from-brand/20 to-accent/10 text-accent">
                <KeyRound size={22} />
              </div>
              <div className="hidden items-center gap-2 lg:flex">
                <button
                  type="button"
                  className="icon-btn h-9 w-9"
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                  aria-label={theme === 'dark' ? t('topbar.themeLight') : t('topbar.themeDark')}
                >
                  {theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
                </button>
                <button
                  type="button"
                  className="flex h-9 items-center gap-1.5 rounded-xl border border-line/70 bg-panel/70 px-2.5 text-xs font-semibold text-muted transition-colors hover:text-ink"
                  onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}
                  aria-label={t('topbar.language')}
                >
                  <Globe size={14} />
                  {language === 'zh' ? '中文' : 'EN'}
                </button>
              </div>
            </div>

            <h2 className="text-2xl font-extrabold tracking-[-0.025em] text-ink">
              {t('pair.gateTitle', { name: serverName })}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-muted">{t('pair.gateSubtitle')}</p>

            {server && (
              <div className="mt-5 rounded-2xl border border-line/60 bg-surface/55 p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                    <Server size={17} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{server.name}</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {t('pair.gateServerLabel')} · LANShare v{server.version}
                    </p>
                  </div>
                  <span
                    className={`badge shrink-0 ${server.httpsEnabled ? 'badge-green' : 'badge-muted'}`}
                  >
                    {server.httpsEnabled ? 'HTTPS' : 'HTTP'}
                  </span>
                </div>
                {server.addresses.length > 0 && (
                  <div className="mt-3 border-t border-line/50 pt-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted/80">
                      {t('pair.gateAddresses')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {server.addresses.slice(0, 4).map((address) => (
                        <span
                          key={address}
                          className="rounded-lg border border-line/60 bg-elevated/60 px-2 py-1 font-mono text-[11px] text-muted"
                        >
                          {address}:{server.port}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                  {server.httpsEnabled ? (
                    <ShieldCheck size={14} className="mt-0.5 shrink-0 text-success" />
                  ) : (
                    <WifiOff size={14} className="mt-0.5 shrink-0 text-warning" />
                  )}
                  <span>{server.httpsEnabled ? t('pair.gateHttpsOn') : t('pair.gateHttpsOff')}</span>
                </div>
              </div>
            )}

            {errorKey && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-2xl border border-danger/25 bg-danger/[0.08] px-3.5 py-3 text-xs leading-relaxed text-danger"
              >
                {networkIssue ? (
                  <WifiOff size={16} className="mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle size={16} className="mt-0.5 shrink-0" />
                )}
                <span>{t(errorKey)}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-3">
              <label htmlFor="pairing-code" className="label">
                {t('pair.gateCode')}
              </label>
              <div className="relative">
                <KeyRound
                  size={17}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted/70"
                />
                <input
                  id="pairing-code"
                  name="pairingCode"
                  autoFocus
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  placeholder={t('pair.gatePlaceholder')}
                  className="input h-[50px] pl-10 pr-4 font-mono text-[15px] tracking-[0.08em] uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case"
                  disabled={busy || retrying}
                />
              </div>
              <button
                type="submit"
                disabled={busy || retrying || code.trim().length === 0}
                className="btn-primary h-[50px] w-full text-[15px]"
              >
                {busy ? <Loader2 size={18} className="spin" /> : <ShieldCheck size={18} />}
                {busy ? t('pair.gateSubmitting') : t('pair.gateSubmit')}
                {!busy && <ArrowRight size={17} />}
              </button>
            </form>

            {networkIssue && (
              <button
                type="button"
                onClick={() => void handleRetry()}
                disabled={retrying || busy}
                className="btn-ghost mt-2 w-full text-xs"
              >
                {retrying ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                {t('pair.gateRetryConfig')}
              </button>
            )}

            <div className="mt-6 rounded-2xl border border-line/60 bg-elevated/40 p-3.5">
              <div className="flex gap-2.5">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" />
                <p className="text-[12px] leading-relaxed text-muted">{t('pair.gateHelp')}</p>
              </div>
            </div>
            <p className="mt-4 text-center text-[11px] text-muted/75">{t('pair.gateNoAccount')}</p>
          </div>
        </section>
      </div>
    </div>
  );
}
