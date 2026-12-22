import { useEffect, useState } from 'react';
import { Check, Inbox, Loader2, ShieldCheck, X } from 'lucide-react';
import { formatBytes } from '@lanshare/shared';
import { useTransferStore } from '../stores/transfer-store';
import { useAppStore } from '../stores/app-store';
import { useT } from '../hooks/useT';
import { Modal } from './Modal';
import { FileTypeIcon } from './FileTypeIcon';
import { DeviceGlyph } from './DeviceIcon';
import { transferManager } from '../services/transfer-manager';

export function IncomingRequestModal() {
  const { t } = useT();
  const incoming = useTransferStore((state) => state.incoming);
  const autoAccept = useAppStore((state) => state.settings?.autoAccept === true);
  const request = incoming[0];
  const [pendingAction, setPendingAction] = useState<'accept' | 'reject' | null>(null);
  const batchId = request?.batchId;

  useEffect(() => {
    setPendingAction(null);
  }, [batchId]);

  useEffect(() => {
    if (request && !request.busy) setPendingAction(null);
  }, [request]);

  if (!request) return null;
  const busy = request.busy === true;
  const total = request.transfers.reduce((sum, record) => sum + record.fileSize, 0);

  return (
    <Modal
      open={Boolean(request)}
      onClose={() => undefined}
      dismissible={false}
      maxWidth="max-w-xl"
      icon={<Inbox size={20} />}
      title={t('incoming.from', { name: request.from.name })}
      description={t('incoming.fromMeta', { name: request.from.name, ip: request.from.ip || 'LAN' })}
      footer={
        <div className="flex flex-col gap-2.5">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingAction('reject');
                transferManager.rejectRequest(request.batchId);
              }}
              className="btn-secondary min-h-[48px]"
            >
              {pendingAction === 'reject' && busy ? <Loader2 size={17} className="spin" /> : <X size={17} />}
              {pendingAction === 'reject' && busy ? t('incoming.rejecting') : t('common.reject')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingAction('accept');
                transferManager.acceptRequest(request.batchId);
              }}
              className="btn-primary min-h-[48px]"
            >
              {pendingAction === 'accept' && busy ? <Loader2 size={17} className="spin" /> : <Check size={18} />}
              {pendingAction === 'accept' && busy ? t('incoming.accepting') : t('common.accept')}
            </button>
          </div>
          {incoming.length > 1 && (
            <p className="text-center text-xs text-muted">{t('incoming.queued', { count: incoming.length - 1 })}</p>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl border border-line/70 bg-surface/55 p-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
            <DeviceGlyph device={request.from} size={23} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{request.from.name}</p>
            <p className="mt-0.5 truncate text-xs text-muted">
              {request.from.os ? `${request.from.os} · ` : ''}
              {request.from.ip || 'LAN'}
            </p>
          </div>
          <span className="badge-green shrink-0">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            {t('common.online')}
          </span>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-xs text-muted">
            <span className="font-medium uppercase tracking-[0.12em]">{t('incoming.files')}</span>
            <span>
              {t('common.fileCount', { count: request.transfers.length })} · {t('common.totalSize', { size: formatBytes(total) })}
            </span>
          </div>
          <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {request.transfers.map((record) => (
              <li
                key={record.id}
                className="flex items-center gap-3 rounded-xl border border-line/60 bg-elevated/45 px-3 py-2.5"
              >
                <FileTypeIcon fileName={record.fileName} mime={record.fileType} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink" title={record.fileName}>
                    {record.fileName}
                  </p>
                  <p className="text-[11px] text-muted">{formatBytes(record.fileSize)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-accent/20 bg-accent/[0.06] p-3.5 text-xs leading-relaxed text-muted">
          <div className="flex gap-2.5">
            <ShieldCheck size={17} className="mt-0.5 shrink-0 text-accent" />
            <div className="space-y-1.5">
              <p>{t('incoming.note')}</p>
              <p className="text-muted/80">{autoAccept ? t('incoming.autoAcceptNote') : t('incoming.p2pIncoming')}</p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
