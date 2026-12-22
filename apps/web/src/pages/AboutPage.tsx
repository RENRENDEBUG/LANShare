import type { CSSProperties, ReactNode } from 'react';
import {
  ArrowDown,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  Github,
  Heart,
  Layers,
  MonitorSmartphone,
  Server,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { APP_VERSION } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';
import { LogoMark } from '../components/Logo';
import { HeroIllustration } from '../components/HeroIllustration';

const FEATURES: TranslationKey[] = [
  'about.feature1',
  'about.feature2',
  'about.feature3',
  'about.feature4',
  'about.feature5',
  'about.feature6',
];

const STACK = [
  'React',
  'TypeScript',
  'Vite',
  'Tailwind CSS',
  'Zustand',
  'Node.js',
  'Fastify',
  'WebSocket',
  'SQLite',
  'WebRTC',
  'mDNS',
  'UDP broadcast',
  'Docker',
];

function ArchNode({ icon, title, accent = false }: { icon: ReactNode; title: string; accent?: boolean }) {
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${
        accent ? 'border-accent/30 bg-accent/[0.08]' : 'border-line/70 bg-surface/40'
      }`}
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${accent ? 'bg-accent/15 text-accent' : 'bg-elevated text-muted'}`}>
        {icon}
      </span>
      <span className="text-xs font-semibold text-ink sm:text-[13px]">{title}</span>
    </div>
  );
}

export function AboutPage() {
  const { t } = useT();
  const repo = useAppStore((state) => state.server?.githubRepoUrl ?? null);
  const server = useAppStore((state) => state.server);

  const primaryLinks = repo
    ? [
        { label: t('about.docs'), href: `${repo}/tree/main/docs`, icon: BookOpen },
        { label: t('about.issues'), href: `${repo}/issues`, icon: ExternalLink },
        { label: t('github.title'), href: repo, icon: Github },
      ]
    : [];

  return (
    <div className="space-y-6 sm:space-y-7">
      <section className="card relative overflow-hidden border-accent/15 bg-[linear-gradient(118deg,var(--hero-from)_0%,var(--hero-via)_48%,var(--hero-to)_100%)]">
        <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-50" />
        <div className="pointer-events-none absolute -right-16 top-1/2 h-72 w-72 -translate-y-1/2 rounded-full bg-accent/25 blur-[90px]" />
        <div className="relative grid items-center gap-4 px-5 py-7 sm:px-8 sm:py-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:px-10">
          <div className="min-w-0">
            <div className="flex items-center gap-4">
              <LogoMark size={56} className="shrink-0 drop-shadow-[0_16px_32px_rgba(37,99,235,0.4)]" />
              <div className="min-w-0">
                <h1 className="text-3xl font-extrabold tracking-[-0.04em] text-ink sm:text-[38px]">{t('about.title')}</h1>
                <p className="mt-1 text-sm font-semibold tracking-wide text-accent sm:text-base">{t('about.slogan')}</p>
              </div>
            </div>
            <p className="mt-5 max-w-xl text-sm leading-relaxed text-muted sm:text-[15px]">{t('about.subtitle')}</p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <span className="badge-blue">
                {t('about.versionLabel')} {APP_VERSION}
              </span>
              <span className="badge-green">{t('about.licenseValue')}</span>
              <span className="badge-muted">{server?.name ?? 'LANShare'}</span>
            </div>
          </div>
          <HeroIllustration className="mx-auto hidden w-full max-w-[460px] md:block" />
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {(
          [
            { labelKey: 'about.versionLabel', value: `v${APP_VERSION}`, icon: Layers },
            { labelKey: 'about.licenseLabel', value: t('about.licenseValue'), icon: Code2 },
            { labelKey: 'about.modeLabel', value: t('about.modeValue'), icon: Wifi },
            { labelKey: 'about.storageLabel', value: t('about.storageValue'), icon: Server },
          ] as Array<{ labelKey: TranslationKey; value: string; icon: typeof Layers }>
        ).map((item, index) => (
          <div key={item.labelKey} className="card p-4 sm:p-5" style={{ '--i': index } as CSSProperties}>
            <div className="flex items-center gap-2 text-[11px] font-medium text-muted">
              <item.icon size={14} className="text-accent" />
              {t(item.labelKey)}
            </div>
            <p className="mt-2 text-[13px] font-semibold leading-relaxed text-ink">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] xl:items-start">
        <section className="card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <CheckCircle2 size={18} />
            </div>
            <h2 className="section-title">{t('about.featuresHeading')}</h2>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {FEATURES.map((key) => (
              <li key={key} className="flex items-start gap-2.5 rounded-2xl border border-line/60 bg-surface/30 p-3.5">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
                <span className="text-xs leading-relaxed text-muted">{t(key)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <MonitorSmartphone size={18} />
            </div>
            <h2 className="section-title">{t('about.architectureHeading')}</h2>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-muted">{t('about.architectureLine1')}</p>
          <div className="space-y-2">
            <ArchNode icon={<Code2 size={16} />} title={t('about.archWeb')} />
            <div className="flex justify-center text-muted/50">
              <ArrowDown size={15} />
            </div>
            <ArchNode icon={<MonitorSmartphone size={16} />} title={t('about.archDiscovery')} />
            <div className="flex justify-center text-muted/50">
              <ArrowDown size={15} />
            </div>
            <ArchNode icon={<Cpu size={16} />} title={t('about.archScheduler')} accent />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-3.5">
              <p className="flex items-center gap-2 text-xs font-bold text-accent">
                <Wifi size={15} />
                {t('about.archP2P')}
              </p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('about.archP2PNote')}</p>
            </div>
            <div className="rounded-2xl border border-line/70 bg-surface/35 p-3.5">
              <p className="flex items-center gap-2 text-xs font-bold text-ink">
                <Server size={15} className="text-muted" />
                {t('about.archRelay')}
              </p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('about.archRelayNote')}</p>
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-line/60 bg-elevated/35 px-3.5 py-3 text-[11px] leading-relaxed text-muted">
            {t('about.architectureLine2')}
          </div>
        </section>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] xl:items-start">
        <section className="card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <Layers size={18} />
            </div>
            <h2 className="section-title">{t('about.stackHeading')}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {STACK.map((item) => (
              <span key={item} className="rounded-xl border border-line/70 bg-elevated/55 px-3 py-1.5 text-xs font-medium text-muted">
                {item}
              </span>
            ))}
          </div>
          <div className="mt-5 grid gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-2xl border border-line/60 bg-surface/35 p-3.5">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <ShieldCheck size={15} className="text-success" />
                {t('about.openSourceHeading')}
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('about.openSourceBody')}</p>
            </div>
            <div className="rounded-2xl border border-line/60 bg-surface/35 p-3.5">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <Heart size={15} className="text-accent" />
                {t('about.privacyHeading')}
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('about.privacyBody')}</p>
            </div>
          </div>
        </section>

        <section className="card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <Github size={18} />
            </div>
            <h2 className="section-title">{t('about.linksHeading')}</h2>
          </div>
          {repo ? (
            <>
              <p className="break-all rounded-2xl border border-line/60 bg-surface/40 px-4 py-3 font-mono text-xs text-muted">{repo}</p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                {primaryLinks.map((link) => (
                  <a
                    key={link.label}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary min-h-[42px] text-xs"
                  >
                    <link.icon size={15} />
                    {link.label}
                    <ExternalLink size={13} className="text-muted" />
                  </a>
                ))}
              </div>
            </>
          ) : (
            <div className="flex items-start gap-2.5 rounded-2xl border border-warning/25 bg-warning/[0.07] p-4 text-xs leading-relaxed text-muted">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-warning" />
              <div>
                <p className="font-semibold text-ink">{t('github.pendingTitle')}</p>
                <p className="mt-1">{t('about.pendingRepo')}</p>
                <button
                  type="button"
                  onClick={() => pushI18nToast('github.pendingToast', 'info')}
                  className="btn-secondary mt-3 min-h-[38px] text-xs"
                >
                  <Github size={14} />
                  {t('github.pendingButton')}
                </button>
              </div>
            </div>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-muted/80">{t('about.privacyBody')}</p>
        </section>
      </div>
    </div>
  );
}
