import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Check,
  Download,
  HardDriveDownload,
  History,
  Inbox,
  Loader2,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react';
import { formatBytes } from '@lanshare/shared';
import type { TransferRecord, TransferStatus } from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';
import { useTransferStore } from '../stores/transfer-store';
import type { LocalTask, LocalTaskStatus } from '../types';
import { useT } from '../hooks/useT';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { api } from '../services/api';
import { transferManager } from '../services/transfer-manager';
import { formatDateTime } from '../utils/format';

function serverStatusKey(status: TransferStatus) {
  switch (status) {
    case 'pending':
      return 'status.pending' as const;
    case 'accepted':
      return 'status.accepted' as const;
    case 'uploading':
      return 'status.uploading' as const;
    case 'ready':
      return 'status.ready' as const;
    case 'completed':
      return 'status.completed' as const;
    case 'failed':
      return 'status.failed' as const;
    case 'cancelled':
      return 'status.cancelled' as const;
    case 'rejected':
      return 'status.rejected' as const;
    case 'expired':
      return 'status.expired' as const;
    default:
      return 'status.failed' as const;
  }
}

function statusBadgeClass(status: TransferStatus | LocalTaskStatus): string {
  if (status === 'completed') return 'border-success/25 bg-success/10 text-success';
  if (status === 'ready' || status === 'waiting_download' || status === 'waiting_save') {
    return 'border-accent/25 bg-accent/10 text-accent';
  }
  if (status === 'failed' || status === 'expired' || status === 'rejected' || status === 'cancelled') {
    return 'border-line bg-elevated text-muted';
  }
  return 'border-warning/25 bg-warning/10 text-warning';
}

function localReadyStatusKey(status: LocalTaskStatus) {
  switch (status) {
    case 'waiting_download':
      return 'status.ready' as const;
    case 'completed':
      return 'status.completed' as const;
    default:
      return 'status.ready' as const;
  }
}

function PendingCard({ request }: { request: ReturnType<typeof useTransferStore.getState>['incoming'][number] }) {
  const { t } = useT();
  const busy = request.busy === true;
  const total = request.transfers.reduce((sum, record) => sum + record.fileSize, 0);
  return (
    <div className="rounded-2xl border border-accent/20 bg-accent/[0.04] p-4 transition-colors hover:border-accent/35">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{request.from.name}</p>
          <p className="mt-0.5 text-[11px] text-muted">
            {request.from.os ? `${request.from.os} · ` : ''}
            {request.from.ip || 'LAN'} · {t('common.fileCount', { count: request.transfers.length })} ·{' '}
            {t('common.totalSize', { size: formatBytes(total) })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => transferManager.rejectRequest(request.batchId)}
            className="btn-secondary min-h-[40px] px-3.5 text-xs"
          >
            <X size={14} />
            {t('common.reject')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => transferManager.acceptRequest(request.batchId)}
            className="btn-primary min-h-[40px] px-3.5 text-xs"
          >
            {busy ? <Loader2 size={14} className="spin" /> : <Check size={15} />}
            {t('common.accept')}
          </button>
        </div>
      </div>
      <ul className="mt-3 space-y-1.5">
        {request.transfers.map((record) => (
          <li key={record.id} className="flex items-center gap-2.5 rounded-xl border border-line/60 bg-panel/50 px-3 py-2">
            <FileTypeIcon fileName={record.fileName} mime={record.fileType} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-ink">{record.fileName}</p>
              <p className="text-[10px] text-muted">{formatBytes(record.fileSize)}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReadyCard({ task }: { task: LocalTask }) {
  const { t, language } = useT();
  const relay = task.mode === 'relay';
  return (
    <div className="rounded-2xl border border-line/70 bg-surface/35 p-4 transition-colors hover:border-accent/35">
      <div className="flex items-start gap-3.5">
        <FileTypeIcon fileName={task.fileName} mime={task.fileType} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 truncate text-sm font-semibold text-ink" title={task.fileName}>
              {task.fileName}
            </p>
            <span className={`badge ${statusBadgeClass(task.status)}`}>{t(localReadyStatusKey(task.status))}</span>
            {relay ? (
              <span className="badge-muted px-2 py-0.5 text-[10px]">
                <Server size={11} />
                {t('home.transfers.relayMode')}
              </span>
            ) : (
              <span className="badge-blue px-2 py-0.5 text-[10px]">
                <Wifi size={11} />
                {t('home.transfers.p2pDirect')}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            {t('home.transfers.fromDevice', { name: task.senderName })} · {formatBytes(task.fileSize)} ·{' '}
            {formatDateTime(task.createdAt, language)}
          </p>
          {task.blobUrl && (
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted/85">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-success" />
              {t('inbox.saveP2PNote')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {task.blobUrl ? (
            <button
              type="button"
              onClick={() => transferManager.saveBlobTask(task.key)}
              className="btn-primary min-h-[40px] px-3.5 text-xs"
            >
              <Save size={15} />
              {task.saved ? t('inbox.saved') : t('common.saveFile')}
            </button>
          ) : (
            <button
              type="button"
              disabled={task.bytesTransferred < task.fileSize && !task.downloadUrl}
              onClick={() => void transferManager.downloadTask(task.key)}
              className="btn-primary min-h-[40px] px-3.5 text-xs"
            >
              <Download size={15} />
              {t('common.download')}
            </button>
          )}
          <span className="text-[10px] text-muted/70">
            {task.blobUrl ? t('inbox.sourceP2P') : t('home.transfers.waitingDownload')}
          </span>
        </div>
      </div>
    </div>
  );
}

function HistoryRow({ record }: { record: TransferRecord }) {
  const { t, language } = useT();
  const canDownload = record.mode === 'relay' && (record.status === 'ready' || record.status === 'completed');
  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-line/60 bg-surface/30 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3.5">
        <FileTypeIcon fileName={record.fileName} mime={record.fileType} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 truncate text-sm font-semibold text-ink" title={record.fileName}>
              {record.fileName}
            </p>
            <span className={`badge ${statusBadgeClass(record.status)}`}>{t(serverStatusKey(record.status))}</span>
            {record.mode === 'p2p' && (
              <span className="badge-blue px-2 py-0.5 text-[10px]">{t('history.modeP2P')}</span>
            )}
            {record.mode === 'relay' && (
              <span className="badge-muted px-2 py-0.5 text-[10px]">{t('history.modeRelay')}</span>
            )}
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            {t('home.transfers.fromDevice', { name: record.senderName })} · {formatBytes(record.fileSize)} ·{' '}
            {formatDateTime(record.createdAt, language)}
          </p>
          {record.status === 'expired' && (
            <p className="mt-1 text-[11px] text-warning/90">{t('inbox.noLongerAvailable')}</p>
          )}
        </div>
      </div>
      {canDownload ? (
        <button
          type="button"
          onClick={() => void transferManager.downloadRecord(record)}
          className="btn-secondary min-h-[40px] shrink-0 px-3.5 text-xs"
        >
          <Download size={15} />
          {t('common.download')}
        </button>
      ) : (
        <span className="hidden shrink-0 text-[11px] text-muted/60 sm:block">
          {record.mode === 'p2p' && record.status === 'completed'
            ? t('inbox.p2pHistoryNote')
            : '—'}
        </span>
      )}
    </li>
  );
}

export function InboxPage() {
  const { t } = useT();
  const wsStatus = useAppStore((state) => state.wsStatus);
  const incoming = useTransferStore((state) => state.incoming);
  const tasks = useTransferStore((state) => state.tasks);
  const [records, setRecords] = useState<TransferRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const receivedTasks = useMemo(
    () => Object.values(tasks).filter((task) => task.direction === 'received'),
    [tasks],
  );
  const readyTasks = useMemo(
    () =>
      receivedTasks
        .filter((task) => Boolean(task.blobUrl) || task.status === 'waiting_download')
        .sort((a, b) => b.createdAt - a.createdAt),
    [receivedTasks],
  );
  const readyIds = useMemo(() => new Set(readyTasks.map((task) => task.transferId).filter(Boolean)), [readyTasks]);
  const terminalSignature = receivedTasks
    .map((task) => `${task.transferId ?? task.key}:${task.status}`)
    .join('|');
  const incomingSignature = incoming.map((entry) => `${entry.batchId}:${entry.busy ? 1 : 0}`).join('|');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.listTransfers(500);
      setRecords(response.transfers.filter((record) => record.direction === 'received'));
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (wsStatus === 'connected') void load();
  }, [load, wsStatus, terminalSignature, incomingSignature]);

  const receivedHistory = useMemo(
    () =>
      records.filter(
        (record) =>
          record.status !== 'pending' &&
          !(readyIds.has(record.id) && (record.status === 'ready' || record.status === 'completed')),
      ),
    [records, readyIds],
  );

  return (
    <div className="space-y-6 sm:space-y-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-[28px]">{t('inbox.title')}</h1>
          <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted sm:text-sm">{t('inbox.subtitle')}</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="btn-secondary min-h-[42px] shrink-0 text-xs">
          {loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          {t('common.refresh')}
        </button>
      </div>

      {loadError && (
        <div className="rounded-2xl border border-danger/25 bg-danger/[0.07] px-4 py-3 text-xs text-danger">
          {t('history.loadFailed')}
        </div>
      )}

      <section className="card p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-warning/25 bg-warning/10 text-warning">
            <Inbox size={18} />
          </div>
          <h2 className="section-title">
            {t('inbox.pendingTitle')}
            <span className="text-base font-semibold text-muted">({incoming.length})</span>
          </h2>
        </div>
        {incoming.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line/70 px-4 py-6 text-center text-xs text-muted">
            {t('inbox.emptyPending')}
          </p>
        ) : (
          <div className="space-y-3">
            {incoming.map((request) => (
              <PendingCard key={request.batchId} request={request} />
            ))}
          </div>
        )}
      </section>

      <section className="card p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
            <HardDriveDownload size={18} />
          </div>
          <h2 className="section-title">
            {t('inbox.readyTitle')}
            <span className="text-base font-semibold text-muted">({readyTasks.length})</span>
          </h2>
        </div>
        {readyTasks.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line/70 px-4 py-6 text-center text-xs text-muted">
            {t('inbox.emptyReady')}
          </p>
        ) : (
          <div className="stagger space-y-3">
            {readyTasks.map((task, index) => (
              <div key={task.key} style={{ '--i': index } as CSSProperties}>
                <ReadyCard task={task} />
              </div>
            ))}
          </div>
        )}
        <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-muted/80">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-muted" />
          {t('send.browserSaveNote')}
        </p>
      </section>

      <section className="card p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
            <History size={18} />
          </div>
          <h2 className="section-title flex-1">
            {t('inbox.historyTitle')}
            <span className="text-base font-semibold text-muted">({receivedHistory.length})</span>
          </h2>
          {loading && <Loader2 size={15} className="spin text-muted" />}
        </div>
        {receivedHistory.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line/70 px-4 py-6 text-center text-xs text-muted">
            {t('inbox.emptyHistory')}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {receivedHistory.map((record) => (
              <HistoryRow key={record.id} record={record} />
            ))}
          </ul>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-muted/75">{t('inbox.historyNote')}</p>
      </section>
    </div>
  );
}
