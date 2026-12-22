import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  History,
  Loader2,
  RefreshCw,
  Server,
  Trash2,
  Wifi,
} from 'lucide-react';
import { formatBytes } from '@lanshare/shared';
import type { TransferRecord, TransferStatus } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { Modal } from '../components/Modal';
import { api, apiErrorCode } from '../services/api';
import { errorTranslationKey } from '../utils/errors';
import { formatDateTime, formatFullDateTime } from '../utils/format';
import type { TranslationKey } from '../i18n';

type DirectionFilter = 'all' | 'sent' | 'received';

function isTerminal(status: TransferStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'rejected' || status === 'expired';
}

function statusKey(status: TransferStatus): TranslationKey {
  switch (status) {
    case 'pending':
      return 'status.pending';
    case 'accepted':
      return 'status.accepted';
    case 'uploading':
      return 'status.uploading';
    case 'ready':
      return 'status.ready';
    case 'completed':
      return 'status.completed';
    case 'failed':
      return 'status.failed';
    case 'cancelled':
      return 'status.cancelled';
    case 'rejected':
      return 'status.rejected';
    case 'expired':
      return 'status.expired';
    default:
      return 'status.failed';
  }
}

function badgeClass(status: TransferStatus): string {
  if (status === 'completed') return 'border-success/25 bg-success/10 text-success';
  if (status === 'ready') return 'border-accent/25 bg-accent/10 text-accent';
  if (status === 'failed' || status === 'rejected' || status === 'expired') {
    return 'border-danger/20 bg-danger/[0.07] text-danger/90';
  }
  if (status === 'pending' || status === 'accepted' || status === 'uploading') {
    return 'border-warning/25 bg-warning/10 text-warning';
  }
  return 'border-line bg-elevated text-muted';
}

function ModeBadge({ mode }: { mode: TransferRecord['mode'] }) {
  const { t } = useT();
  if (mode === 'p2p') {
    return (
      <span className="badge-blue whitespace-nowrap px-2 py-0.5 text-[10px]">
        <Wifi size={11} />
        {t('history.modeP2P')}
      </span>
    );
  }
  if (mode === 'relay') {
    return (
      <span className="badge-muted whitespace-nowrap px-2 py-0.5 text-[10px]">
        <Server size={11} />
        {t('history.modeRelay')}
      </span>
    );
  }
  return <span className="badge-muted whitespace-nowrap px-2 py-0.5 text-[10px]">{t('history.modeUnset')}</span>;
}

function DirectionBadge({ direction }: { direction: 'sent' | 'received' }) {
  const { t } = useT();
  return direction === 'sent' ? (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-accent">
      <ArrowUpRight size={14} />
      {t('history.sent')}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-success">
      <ArrowDownLeft size={14} />
      {t('history.received')}
    </span>
  );
}

export function HistoryPage() {
  const { t, language } = useT();
  const selfId = useAppStore((state) => state.deviceId);
  const wsStatus = useAppStore((state) => state.wsStatus);
  const [records, setRecords] = useState<TransferRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [filter, setFilter] = useState<DirectionFilter>('all');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const connected = wsStatus === 'connected';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.listTransfers(500);
      setRecords(response.transfers);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, connected]);

  const filtered = useMemo(() => {
    return records.filter((record) => {
      if (filter === 'all') return true;
      const direction = record.direction ?? (record.senderId === selfId ? 'sent' : 'received');
      return direction === filter;
    });
  }, [records, filter, selfId]);

  const terminalCount = useMemo(() => records.filter((record) => isTerminal(record.status)).length, [records]);

  async function clearHistory() {
    if (clearing) return;
    setClearing(true);
    try {
      const result = await api.clearHistory();
      pushI18nToast('history.clearSuccess', 'success', { count: result.removed });
      setClearOpen(false);
      await load();
    } catch (error) {
      pushI18nToast(errorTranslationKey(apiErrorCode(error, 'unknown')), 'error');
    } finally {
      setClearing(false);
    }
  }

  async function deleteRecord(record: TransferRecord) {
    if (deletingId) return;
    setDeletingId(record.id);
    try {
      await api.deleteTransfer(record.id);
      setRecords((current) => current.filter((entry) => entry.id !== record.id));
      pushI18nToast('history.deleteSuccess', 'success');
    } catch (error) {
      pushI18nToast(errorTranslationKey(apiErrorCode(error, 'unknown')), 'error');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6 sm:space-y-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-[28px]">{t('history.title')}</h1>
          <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted sm:text-sm">{t('history.subtitle')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button type="button" onClick={() => void load()} disabled={loading} className="btn-secondary min-h-[42px] text-xs">
            {loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
            {t('common.refresh')}
          </button>
          <button
            type="button"
            onClick={() => setClearOpen(true)}
            disabled={terminalCount === 0 || loading}
            className="btn-danger min-h-[42px] text-xs"
          >
            <Trash2 size={15} />
            {t('history.clear')}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { value: 'all', labelKey: 'history.filterAll' },
            { value: 'sent', labelKey: 'history.filterSent' },
            { value: 'received', labelKey: 'history.filterReceived' },
          ] as Array<{ value: DirectionFilter; labelKey: TranslationKey }>
        ).map((entry) => (
          <button
            key={entry.value}
            type="button"
            onClick={() => setFilter(entry.value)}
            className={`rounded-full border px-4 py-2 text-xs font-semibold transition-all ${
              filter === entry.value
                ? 'border-accent/40 bg-accent/10 text-accent'
                : 'border-line/70 bg-panel/50 text-muted hover:border-accent/30 hover:text-ink'
            }`}
            aria-pressed={filter === entry.value}
          >
            {t(entry.labelKey)}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted">{t('common.fileCount', { count: filtered.length })}</span>
      </div>

      {loadError && (
        <div className="rounded-2xl border border-danger/25 bg-danger/[0.07] px-4 py-3 text-xs text-danger">
          {t('history.loadFailed')}
        </div>
      )}

      <section className="card overflow-hidden">
        {loading && records.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-muted">
            <Loader2 size={26} className="spin text-accent" />
            <span className="text-sm">{t('common.loading')}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-accent/20 bg-accent/[0.07] text-accent">
              <History size={27} />
            </div>
            <p className="text-base font-bold tracking-tight text-ink">{t('history.emptyTitle')}</p>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted">{t('history.emptyBody')}</p>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[880px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line/60 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted/80">
                    <th className="px-5 py-3.5 font-semibold xl:px-6">{t('history.col.file')}</th>
                    <th className="px-4 py-3.5 font-semibold">{t('history.col.peer')}</th>
                    <th className="px-4 py-3.5 font-semibold">{t('history.col.direction')}</th>
                    <th className="px-4 py-3.5 font-semibold">{t('history.col.mode')}</th>
                    <th className="px-4 py-3.5 font-semibold">{t('history.col.status')}</th>
                    <th className="px-4 py-3.5 font-semibold">{t('history.col.time')}</th>
                    <th className="px-4 py-3.5 text-right font-semibold xl:px-6">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/45">
                  {filtered.map((record) => {
                    const direction = record.direction ?? (record.senderId === selfId ? 'sent' : 'received');
                    const peerName = direction === 'sent' ? record.receiverName : record.senderName;
                    const terminal = isTerminal(record.status);
                    return (
                      <tr key={record.id} className="group transition-colors hover:bg-elevated/25">
                        <td className="px-5 py-4 xl:px-6">
                          <div className="flex min-w-0 items-center gap-3">
                            <FileTypeIcon fileName={record.fileName} mime={record.fileType} size="md" />
                            <div className="min-w-0">
                              <p className="max-w-[230px] truncate text-[13px] font-semibold text-ink" title={record.fileName}>
                                {record.fileName}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted">{formatBytes(record.fileSize)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          <p className="max-w-[150px] truncate text-[13px] font-medium text-ink" title={peerName}>
                            {peerName}
                          </p>
                          <p className="mt-0.5 max-w-[160px] truncate text-[11px] text-muted/80">
                            {record.senderName} → {record.receiverName}
                          </p>
                        </td>
                        <td className="px-4 py-4">
                          <DirectionBadge direction={direction} />
                        </td>
                        <td className="px-4 py-4">
                          <ModeBadge mode={record.mode} />
                        </td>
                        <td className="px-4 py-4">
                          <span className={`badge whitespace-nowrap ${badgeClass(record.status)}`}>
                            {t(statusKey(record.status))}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 text-xs text-muted" title={formatFullDateTime(record.createdAt, language)}>
                          {formatDateTime(record.createdAt, language)}
                        </td>
                        <td className="px-4 py-4 text-right xl:px-6">
                          {terminal ? (
                            <button
                              type="button"
                              disabled={deletingId === record.id}
                              onClick={() => void deleteRecord(record)}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-elevated text-muted transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50"
                              aria-label={t('history.deleteOne')}
                              title={t('history.deleteOne')}
                            >
                              {deletingId === record.id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                            </button>
                          ) : (
                            <span className="text-[11px] text-muted/50">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-line/50 md:hidden">
              {filtered.map((record) => {
                const direction = record.direction ?? (record.senderId === selfId ? 'sent' : 'received');
                const terminal = isTerminal(record.status);
                return (
                  <li key={record.id} className="p-4">
                    <div className="flex items-start gap-3">
                      <FileTypeIcon fileName={record.fileName} mime={record.fileType} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink" title={record.fileName}>
                          {record.fileName}
                        </p>
                        <p className="mt-1 text-[11px] text-muted">
                          {formatBytes(record.fileSize)} · {formatDateTime(record.createdAt, language)}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <DirectionBadge direction={direction} />
                          <ModeBadge mode={record.mode} />
                          <span className={`badge ${badgeClass(record.status)}`}>{t(statusKey(record.status))}</span>
                        </div>
                        <p className="mt-2 truncate text-[11px] text-muted/85">
                          {record.senderName} → {record.receiverName}
                        </p>
                      </div>
                      {terminal && (
                        <button
                          type="button"
                          disabled={deletingId === record.id}
                          onClick={() => void deleteRecord(record)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line/70 bg-elevated text-muted transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-50"
                          aria-label={t('history.deleteOne')}
                          title={t('history.deleteOne')}
                        >
                          {deletingId === record.id ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <Modal
        open={clearOpen}
        onClose={() => {
          if (!clearing) setClearOpen(false);
        }}
        dismissible={!clearing}
        maxWidth="max-w-md"
        icon={<AlertTriangle size={20} />}
        title={t('history.clearConfirmTitle')}
        footer={
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={() => setClearOpen(false)} disabled={clearing} className="btn-secondary">
              {t('common.cancel')}
            </button>
            <button type="button" onClick={() => void clearHistory()} disabled={clearing} className="btn-primary !from-danger !to-danger">
              {clearing ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}
              {t('history.clear')}
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-muted">{t('history.clearConfirmBody')}</p>
        <p className="mt-3 text-xs font-medium text-muted/80">
          {t('common.fileCount', { count: terminalCount })}
        </p>
      </Modal>
    </div>
  );
}
