import { useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Github,
  Network,
  QrCode,
  Send,
  Star,
} from 'lucide-react';
import type { DeviceInfo } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useTransferStore } from '../stores/transfer-store';
import { isTaskActive } from '../types';
import { useT } from '../hooks/useT';
import { LogoMark } from '../components/Logo';
import { HeroIllustration } from '../components/HeroIllustration';
import { DeviceCard } from '../components/DeviceCard';
import { ActiveTransferItem } from '../components/ActiveTransferItem';
import { PairingModal } from '../components/PairingModal';

function sortHomeDevices(devices: DeviceInfo[], selfId: string): DeviceInfo[] {
  return [...devices].sort((a, b) => {
    const score = (device: DeviceInfo) =>
      (device.id === selfId ? 100 : 0) + (device.kind === 'browser' ? 20 : 0) + (device.online ? 5 : 0);
    return score(b) - score(a) || a.name.localeCompare(b.name);
  });
}

function HomeEmptyTransfers() {
  const { t } = useT();
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-2 text-center">
      <div className="relative mb-2.5 flex h-11 w-11 items-center justify-center rounded-xl border border-accent/20 bg-accent/[0.08] text-accent">
        <ArrowLeftRight size={20} />
        <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-panel bg-accent/60" />
      </div>
      <p className="text-sm font-semibold text-ink">{t('home.transfers.emptyTitle')}</p>
      <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">{t('home.transfers.emptyBody')}</p>
    </div>
  );
}

function GitHubCard() {
  const { t } = useT();
  const repo = useAppStore((state) => state.server?.githubRepoUrl ?? null);
  const pending = !repo;
  const content = (
    <>
      <div className="pointer-events-none absolute -right-10 -top-14 h-48 w-48 rounded-full bg-accent/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-16 h-48 w-48 rounded-full bg-brand/25 blur-3xl" />
      <div className="pointer-events-none absolute -right-7 bottom-[-18px] opacity-90">
        <div className="absolute inset-0 -m-5 rounded-full border border-blue-300/10" />
        <div className="absolute -inset-2 rounded-full border border-blue-300/[0.07]" />
        <div className="flex h-[154px] w-[154px] items-center justify-center rounded-full border border-blue-200/10 bg-[#0A1733]/60">
          <Github size={82} className="text-white/[0.16]" />
        </div>
      </div>
      <div className="relative flex h-full flex-col">
        <div className="flex items-center gap-2.5">
          <Github size={21} className="text-white" />
          <span className="text-[13px] font-semibold tracking-[0.02em] text-blue-100/85">{t('github.openSourceLabel')}</span>
          <span className="badge-green border-success/30 bg-success/15 text-[10px] text-emerald-200">
            <Star size={10} className="fill-current" />
            {t('github.badge')}
          </span>
        </div>
        <h2 className="mt-4 max-w-[260px] text-[25px] font-extrabold leading-[1.12] tracking-[-0.025em] text-white sm:text-[27px]">
          {t('github.title')}
        </h2>
        <p className="mt-1.5 text-[13px] text-blue-100/70">{t('github.subtitle')}</p>
        <div className="mt-auto pt-4">
          <span
            className={`inline-flex min-h-[46px] items-center gap-2 rounded-xl border px-4 py-2.5 text-[13px] font-semibold transition-all duration-200 ${
              pending
                ? 'border-amber-300/25 bg-amber-400/10 text-amber-100'
                : 'border-white/15 bg-white/[0.09] text-white shadow-[0_12px_26px_-14px_rgba(0,0,0,0.8)] group-hover:border-white/30 group-hover:bg-white/[0.16]'
            }`}
          >
            {pending ? <AlertCircle size={15} /> : <Star size={15} className="fill-current" />}
            {pending ? t('github.pendingButton') : t('github.button')}
            {!pending && <ArrowRight size={15} />}
          </span>
          {pending && (
            <p className="mt-2.5 max-w-[270px] text-[11px] leading-relaxed text-amber-100/75">
              {t('github.pendingBody')}
            </p>
          )}
        </div>
      </div>
    </>
  );

  const className =
    'group relative flex min-h-[236px] flex-col overflow-hidden rounded-2xl border border-accent/20 bg-[linear-gradient(135deg,#0A1734_0%,#0D2150_52%,#123677_100%)] p-5 text-left shadow-card transition-all duration-300 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-glow';

  if (repo) {
    return (
      <a
        href={repo}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('github.openAria')}
        className={className}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={() => pushI18nToast('github.pendingToast', 'info')}
      className={className}
    >
      {content}
    </button>
  );
}

export function HomePage() {
  const { t } = useT();
  const navigate = useNavigate();
  const devices = useAppStore((state) => state.devices);
  const selfId = useAppStore((state) => state.deviceId);
  const role = useAppStore((state) => state.role);
  const tasks = useTransferStore((state) => state.tasks);
  const [pairOpen, setPairOpen] = useState(false);

  const sortedDevices = useMemo(() => sortHomeDevices(devices, selfId), [devices, selfId]);
  const visibleDevices = sortedDevices.slice(0, 3);
  const activeTasks = useMemo(
    () =>
      Object.values(tasks)
        .filter((task) => isTaskActive(task.status) || (task.status === 'failed' && task.retryable))
        .sort((a, b) => b.createdAt - a.createdAt),
    [tasks],
  );
  const showInvite = role === 'host' && visibleDevices.length < 3;
  const deviceCount = devices.length;

  function openDevice(device: DeviceInfo) {
    if (device.kind === 'node') {
      if (device.url) window.open(device.url, '_blank', 'noopener,noreferrer');
      else pushI18nToast('devices.openNodePending', 'warning');
      return;
    }
    if (device.id === selfId) {
      navigate('/settings');
      return;
    }
    navigate(`/send?device=${encodeURIComponent(device.id)}`);
  }

  function actionLabelFor(device: DeviceInfo): string {
    if (device.kind === 'node') return t('home.devices.openNode', { name: device.name });
    if (device.id === selfId) return t('devices.selfActions');
    return t('home.devices.sendTo', { name: device.name });
  }

  return (
    <div className="space-y-7 sm:space-y-8">
      <section className="card relative overflow-hidden border-accent/15 bg-[linear-gradient(118deg,var(--hero-from)_0%,var(--hero-via)_46%,var(--hero-to)_100%)]">
        <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-50 [mask-image:linear-gradient(90deg,transparent_35%,black_78%)]" />
        <div className="pointer-events-none absolute -right-16 top-1/2 h-[330px] w-[330px] -translate-y-1/2 rounded-full bg-accent/25 blur-[100px]" />
        <div className="relative grid items-center gap-2 px-5 pb-6 pt-7 sm:px-8 sm:pb-8 sm:pt-8 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,1fr)] lg:gap-0 lg:px-10 lg:py-6 xl:px-12">
          <div className="min-w-0 max-w-[600px]">
            <div className="flex items-center gap-4 sm:gap-5">
              <LogoMark size={84} className="shrink-0 drop-shadow-[0_18px_36px_rgba(37,99,235,0.45)]" />
              <h1 className="text-[40px] font-extrabold leading-none tracking-[-0.045em] sm:text-[54px] lg:text-[60px] 2xl:text-[66px]">
                <span className="text-ink">LAN</span>
                <span className="text-gradient-blue">Share</span>
              </h1>
            </div>
            <p className="mt-4 text-lg font-semibold tracking-tight text-ink/90 sm:text-[22px]">
              {t('brand.tagline')}
            </p>
            <p className="mt-2 max-w-lg text-[13px] leading-relaxed text-muted sm:text-[15px]">
              {t('brand.subtitle')}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/send')}
                className="btn-primary btn-lg min-w-[198px] shadow-[0_20px_38px_-18px_rgba(37,99,235,0.95)]"
              >
                <Send size={18} />
                {t('hero.cta')}
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
          <div className="relative hidden min-w-0 sm:block lg:-my-6">
            <HeroIllustration className="mx-auto w-full max-w-[640px]" />
          </div>
        </div>
      </section>

      <section aria-labelledby="nearby-heading">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <Network size={18} />
            </div>
            <h2 id="nearby-heading" className="section-title min-w-0">
              <span className="truncate">{t('home.devices.title')}</span>
              <span className="shrink-0 text-base font-semibold text-muted">{t('home.devices.count', { count: deviceCount })}</span>
            </h2>
          </div>
          <Link
            to="/devices"
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-accent transition-colors hover:text-accent/80"
          >
            {t('home.devices.viewAll')}
            <ArrowRight size={16} />
          </Link>
        </div>

        {visibleDevices.length === 0 && !showInvite ? (
          <div className="card flex flex-col items-center gap-2 px-4 py-10 text-center">
            <Network size={26} className="text-muted/60" />
            <p className="text-sm font-semibold text-ink">{t('home.devices.emptyTitle')}</p>
            <p className="max-w-sm text-xs leading-relaxed text-muted">{t('home.devices.emptyBody')}</p>
          </div>
        ) : (
          <div className="stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleDevices.map((device, index) => (
              <DeviceCard
                key={device.id}
                device={device}
                isSelf={device.id === selfId}
                index={index}
                onAction={() => openDevice(device)}
                actionLabel={actionLabelFor(device)}
              />
            ))}
            {showInvite && (
              <button
                type="button"
                onClick={() => setPairOpen(true)}
                style={{ '--i': visibleDevices.length } as CSSProperties}
                className="group flex min-h-[116px] items-center gap-3.5 rounded-2xl border border-dashed border-accent/30 bg-accent/[0.035] p-4 text-left transition-all duration-300 hover:border-accent/60 hover:bg-accent/[0.08] sm:gap-4 sm:p-5"
              >
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-dashed border-accent/35 text-accent transition-colors group-hover:bg-accent/10 sm:h-16 sm:w-16">
                  <QrCode size={26} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold tracking-tight text-ink sm:text-base">{t('home.devices.inviteTitle')}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted sm:text-[13px]">{t('home.devices.inviteBody')}</p>
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-accent">
                    {t('home.devices.inviteAction')}
                    <ArrowRight size={13} />
                  </span>
                </div>
              </button>
            )}
          </div>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.56fr)_minmax(0,1fr)]">
        <section aria-labelledby="active-heading" className="card flex min-h-[236px] flex-col p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
              <ArrowLeftRight size={18} />
            </div>
            <h2 id="active-heading" className="section-title">
              {t('home.transfers.title')}
              <span className="text-base font-semibold text-muted">{t('home.transfers.count', { count: activeTasks.length })}</span>
            </h2>
          </div>
          {activeTasks.length === 0 ? (
            <HomeEmptyTransfers />
          ) : (
            <div className="mt-2 divide-y divide-line/50">
              {activeTasks.slice(0, 8).map((task) => (
                <ActiveTransferItem key={task.key} task={task} />
              ))}
            </div>
          )}
        </section>
        <GitHubCard />
      </div>

      <PairingModal open={pairOpen} onClose={() => setPairOpen(false)} />
    </div>
  );
}
