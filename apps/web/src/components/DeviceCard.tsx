import type { CSSProperties } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import type { DeviceInfo } from '@lanshare/shared';
import { DeviceGlyph } from './DeviceIcon';
import { useAppStore } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';

function sourceKey(source: DeviceInfo['source']): TranslationKey {
  switch (source) {
    case 'mdns':
      return 'devices.sourceMdns';
    case 'udp':
      return 'devices.sourceUdp';
    case 'manual':
      return 'devices.sourceManual';
    default:
      return 'devices.sourceSession';
  }
}

export function DeviceCard({
  device,
  isSelf = false,
  onAction,
  actionLabel,
  onRemove,
  index = 0,
}: {
  device: DeviceInfo;
  isSelf?: boolean;
  onAction?: () => void;
  actionLabel?: string;
  onRemove?: () => void;
  index?: number;
}) {
  const { t } = useT();
  const server = useAppStore((state) => state.server);
  let ip = device.ip;
  if (isSelf && (!ip || ip === '127.0.0.1' || ip === '::1') && server?.addresses[0]) {
    ip = server.addresses[0];
  }
  const detail =
    device.kind === 'node'
      ? `${ip}${device.port ? `:${device.port}` : ''} · ${t(sourceKey(device.source))}`
      : [device.os ?? '', ip].filter(Boolean).join(' · ');

  return (
    <div
      className="card card-hover card-in group relative flex items-center gap-3.5 p-4 sm:gap-4 sm:p-5"
      style={{ '--i': index } as CSSProperties}
    >
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-accent/20 bg-accent/[0.08] text-accent transition-colors group-hover:bg-accent/[0.13] sm:h-16 sm:w-16">
        <DeviceGlyph device={device} size={31} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="max-w-full truncate text-[15px] font-bold tracking-tight text-ink sm:text-base">
            {device.name}
          </h3>
          {isSelf && <span className="badge-blue px-2 py-0.5 text-[10px]">{t('common.thisDevice')}</span>}
          {device.kind === 'node' && (
            <span className="badge-muted px-2 py-0.5 text-[10px]">{t('common.nodeTag')}</span>
          )}
        </div>
        <p className="mt-1.5 truncate text-xs text-muted sm:text-[13px]" title={detail}>
          {detail || t('common.unknown')}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-2 self-stretch">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none sm:text-[11px] ${
            device.online
              ? 'border-success/25 bg-success/10 text-success'
              : 'border-line bg-elevated text-muted'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${device.online ? 'online-dot bg-success' : 'bg-muted'}`}
          />
          {device.online ? t('common.online') : t('common.offline')}
        </span>
        <div className="flex items-center gap-1.5">
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-line/80 bg-elevated text-muted transition-colors hover:border-danger/40 hover:text-danger"
              aria-label={t('devices.removeManual')}
              title={t('devices.removeManual')}
            >
              <Trash2 size={14} />
            </button>
          )}
          {onAction && (
            <button
              type="button"
              onClick={onAction}
              aria-label={actionLabel ?? t('common.open')}
              title={actionLabel ?? t('common.open')}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-line/80 bg-elevated text-muted transition-all duration-200 hover:border-accent/50 hover:bg-accent/10 hover:text-accent active:scale-95"
            >
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
