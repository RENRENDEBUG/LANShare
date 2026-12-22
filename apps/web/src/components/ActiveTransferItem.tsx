import {
  Activity,
  Download,
  Pause,
  Play,
  RotateCcw,
  Server,
  Wifi,
  X,
} from 'lucide-react';
import { formatBytes, formatDuration, formatSpeed } from '@lanshare/shared';
import type { LocalTask, LocalTaskStatus } from '../types';
import { isTaskActive } from '../types';
import { useT } from '../hooks/useT';
import { FileTypeIcon } from './FileTypeIcon';
import { ProgressBar } from './ProgressBar';
import { transferManager } from '../services/transfer-manager';
import type { TranslationKey } from '../i18n';

function statusLabelKey(task: LocalTask): TranslationKey {
  switch (task.status) {
    case 'waiting_accept':
      return 'home.transfers.waitingAccept';
    case 'connecting':
      return task.mode === 'p2p' ? 'home.transfers.p2pConnecting' : 'home.transfers.connecting';
    case 'p2p_connecting':
      return 'home.transfers.p2pConnecting';
    case 'transferring':
      return task.mode === 'p2p' ? 'home.transfers.p2pTransferring' : 'home.transfers.transferring';
    case 'uploading':
      return 'home.transfers.uploading';
    case 'paused':
      return 'home.transfers.paused';
    case 'waiting_download':
      if (task.direction === 'received') {
        return task.bytesTransferred >= task.fileSize
          ? 'home.transfers.waitingSave'
          : 'home.transfers.receiving';
      }
      return 'home.transfers.waitingDownload';
    case 'waiting_save':
      return 'home.transfers.waitingSave';
    case 'completed':
      return 'home.transfers.completed';
    case 'failed':
      return 'home.transfers.failed';
    case 'cancelled':
      return 'home.transfers.cancelled';
    case 'rejected':
      return 'home.transfers.rejected';
    case 'expired':
      return 'home.transfers.expired';
    default:
      return 'home.transfers.connecting';
  }
}

const PAUSABLE: LocalTaskStatus[] = ['uploading', 'transferring', 'p2p_connecting', 'paused'];

export function ActiveTransferItem({ task, showMode = true }: { task: LocalTask; showMode?: boolean }) {
  const { t } = useT();
  const progress = task.fileSize > 0 ? Math.min(100, (task.bytesTransferred / task.fileSize) * 100) : 0;
  const active = isTaskActive(task.status);
  const paused = task.status === 'paused';
  const statusKey = statusLabelKey(task);
  const canPause = task.direction === 'sent' && PAUSABLE.includes(task.status);
  const canCancel =
    task.direction === 'sent' &&
    (['uploading', 'transferring', 'p2p_connecting', 'paused', 'waiting_accept', 'connecting'].includes(task.status) ||
      (task.status === 'failed' && task.retryable));
  const canRetry = task.direction === 'sent' && task.status === 'failed' && task.retryable;
  const canSaveBlob = task.direction === 'received' && Boolean(task.blobUrl);
  const canDownloadRelay =
    task.direction === 'received' &&
    !task.blobUrl &&
    Boolean(task.transferId) &&
    task.mode === 'relay' &&
    (task.status === 'waiting_download' || task.status === 'completed') &&
    (task.bytesTransferred >= task.fileSize || Boolean(task.downloadUrl));

  const showSpeed = task.speed > 0 && active && !paused;
  const eta = showSpeed && task.etaSeconds != null && task.etaSeconds > 0 ? formatDuration(task.etaSeconds) : null;

  return (
    <div className="flex items-start gap-3 py-4 sm:gap-4">
      <FileTypeIcon fileName={task.fileName} mime={task.fileType} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 max-w-full truncate text-sm font-semibold text-ink sm:text-[15px]" title={task.fileName}>
            {task.fileName}
          </p>
          {showMode && task.mode === 'p2p' && (
            <span className="badge-blue shrink-0 px-2 py-0.5 text-[10px]">
              <Wifi size={11} />
              {t('home.transfers.p2pDirect')}
            </span>
          )}
          {showMode && task.mode === 'relay' && (
            <span className="badge-muted shrink-0 px-2 py-0.5 text-[10px]">
              <Server size={11} />
              {t('home.transfers.relayMode')}
            </span>
          )}
        </div>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
          <span className="tabular-nums">
            {formatBytes(task.bytesTransferred)} / {formatBytes(task.fileSize)}
          </span>
          <span className="text-muted/40">·</span>
          <span>{t(statusKey)}</span>
          {eta && (
            <>
              <span className="text-muted/40">·</span>
              <span className="tabular-nums">{t('home.transfers.eta', { eta })}</span>
            </>
          )}
        </p>
        <ProgressBar value={progress} paused={paused} active={active} className="mt-3" />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        {showSpeed && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-accent tabular-nums">
            <Activity size={12} />
            {formatSpeed(task.speed)}
          </span>
        )}
        <div className="flex items-center gap-1.5">
          {canPause &&
            (paused ? (
              <button
                type="button"
                onClick={() => transferManager.resumeTransfer(task.batchId)}
                aria-label={t('home.transfers.resume')}
                title={t('home.transfers.resume')}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent transition-all hover:bg-accent/20 active:scale-95"
              >
                <Play size={15} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => transferManager.pauseTransfer(task.batchId)}
                aria-label={t('home.transfers.pause')}
                title={t('home.transfers.pause')}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line/80 bg-elevated text-muted transition-all hover:border-accent/40 hover:text-accent active:scale-95"
              >
                <Pause size={15} />
              </button>
            ))}
          {canCancel && (
            <button
              type="button"
              onClick={() => transferManager.cancelTransfer(task.batchId)}
              aria-label={t('home.transfers.cancel')}
              title={t('home.transfers.cancel')}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line/80 bg-elevated text-muted transition-all hover:border-danger/40 hover:bg-danger/10 hover:text-danger active:scale-95"
            >
              <X size={16} />
            </button>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={() => transferManager.retryTransfer(task.batchId)}
              aria-label={t('home.transfers.retry')}
              title={t('home.transfers.retry')}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-warning/35 bg-warning/10 text-warning transition-all hover:bg-warning/20 active:scale-95"
            >
              <RotateCcw size={15} />
            </button>
          )}
          {canSaveBlob && (
            <button
              type="button"
              onClick={() => transferManager.saveBlobTask(task.key)}
              aria-label={t('home.transfers.save')}
              title={t('home.transfers.save')}
              className="flex h-9 w-9 items-center justify-center rounded-full border-transparent bg-gradient-to-r from-brand to-accent text-white shadow-button transition-all hover:brightness-110 active:scale-95"
            >
              <Download size={16} />
            </button>
          )}
          {canDownloadRelay && (
            <button
              type="button"
              onClick={() => void transferManager.downloadTask(task.key)}
              aria-label={t('home.transfers.download')}
              title={t('home.transfers.download')}
              className="flex h-9 w-9 items-center justify-center rounded-full border-transparent bg-gradient-to-r from-brand to-accent text-white shadow-button transition-all hover:brightness-110 active:scale-95"
            >
              <Download size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
