import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  FolderOpen,
  Plus,
  Send,
  Server,
  ShieldCheck,
  UploadCloud,
  Wifi,
  X,
} from 'lucide-react';
import { formatBytes } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { DeviceGlyph } from '../components/DeviceIcon';
import { browserCapabilities } from '../utils/identity';
import { chooseInitialMode } from '../services/scheduler';
import { transferManager } from '../services/transfer-manager';

const MAX_FILES = 50;

function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function SendPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const devices = useAppStore((state) => state.devices);
  const selfId = useAppStore((state) => state.deviceId);
  const settings = useAppStore((state) => state.settings);
  const wsStatus = useAppStore((state) => state.wsStatus);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const targets = useMemo(
    () =>
      devices
        .filter((device) => device.kind === 'browser' && device.addressable && device.online && device.id !== selfId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [devices, selfId],
  );
  const [targetId, setTargetId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    const requested = searchParams.get('device');
    if (requested && targets.some((target) => target.id === requested)) {
      setTargetId(requested);
      return;
    }
    setTargetId((current) => {
      if (targets.some((target) => target.id === current)) return current;
      return targets.length === 1 ? targets[0]!.id : '';
    });
  }, [searchParams, targets]);

  const selectedTarget = targets.find((target) => target.id === targetId) ?? null;
  const localWebrtc = browserCapabilities().webrtc;
  const decision = useMemo(
    () =>
      chooseInitialMode({
        preferP2P: settings?.preferP2P ?? true,
        localWebrtc,
        targetWebrtc: selectedTarget?.capabilities.webrtc === true,
        targetAddressable: Boolean(selectedTarget?.addressable),
      }),
    [selectedTarget, settings?.preferP2P, localWebrtc],
  );
  const maxSize = settings?.maxFileSizeBytes ?? Number.MAX_SAFE_INTEGER;
  const totalSize = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files]);
  const canSend = files.length > 0 && Boolean(selectedTarget) && wsStatus === 'connected';

  const addFiles = useCallback(
    (incoming: FileList | File[] | null) => {
      if (!incoming) return;
      const list = Array.from(incoming);
      if (list.length === 0) return;
      setFiles((current) => {
        const existing = new Set(current.map(fileKey));
        const next = [...current];
        for (const file of list) {
          if (existing.has(fileKey(file))) continue;
          if (file.size > maxSize) {
            pushI18nToast('send.fileTooLarge', 'error', { name: file.name, limit: formatBytes(maxSize) });
            continue;
          }
          if (next.length >= MAX_FILES) {
            pushI18nToast('send.tooManyFiles', 'error', { count: MAX_FILES });
            break;
          }
          existing.add(fileKey(file));
          next.push(file);
        }
        return next;
      });
    },
    [maxSize],
  );

  function openPicker() {
    inputRef.current?.click();
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, i) => i !== index));
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    addFiles(event.dataTransfer.files);
  }

  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  }

  function onDropzoneKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPicker();
    }
  }

  function send() {
    if (!selectedTarget) {
      pushI18nToast('send.noTargetTitle', 'warning');
      return;
    }
    if (files.length === 0) {
      pushI18nToast('errors.NO_FILES', 'warning');
      return;
    }
    if (wsStatus !== 'connected') {
      pushI18nToast('send.connectionRequired', 'warning');
      return;
    }
    const ok = transferManager.sendFiles(files, selectedTarget.id);
    if (ok) {
      setFiles([]);
      navigate('/');
    }
  }

  return (
    <div className="space-y-6 sm:space-y-7">
      <div>
        <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-[28px]">{t('send.title')}</h1>
        <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted sm:text-sm">{t('send.subtitle')}</p>
      </div>

      {!localWebrtc && (
        <div className="flex flex-col gap-3 rounded-2xl border border-warning/25 bg-warning/[0.07] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-warning/25 bg-warning/10 text-warning">
              <CloudOff size={19} />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">{t('send.secureWarningTitle')}</p>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">{t('send.secureWarningBody')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/settings#https')}
            className="btn-secondary min-h-[40px] shrink-0 text-xs"
          >
            <ShieldCheck size={15} />
            {t('send.httpsGuide')}
          </button>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_336px] xl:items-start">
        <div className="min-w-0 space-y-5">
          <section className="card p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                <Send size={17} />
              </div>
              <h2 className="text-base font-bold tracking-tight text-ink sm:text-lg">{t('send.targetLabel')}</h2>
            </div>

            {targets.length === 0 ? (
              <div className="mt-4 flex flex-col items-start gap-3 rounded-2xl border border-dashed border-line bg-surface/40 px-4 py-4 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
                <span>{t('send.noTargets')}</span>
                <button type="button" onClick={() => navigate('/devices')} className="btn-secondary min-h-[40px] shrink-0 text-xs">
                  {t('nav.devices')}
                </button>
              </div>
            ) : (
              <>
                <div className="mt-4 flex items-center gap-3">
                  {selectedTarget && (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
                      <DeviceGlyph device={selectedTarget} size={23} />
                    </div>
                  )}
                  <select
                    value={targetId}
                    onChange={(event) => setTargetId(event.target.value)}
                    aria-label={t('send.targetLabel')}
                    className="input h-12 min-w-0 flex-1 appearance-none truncate pr-8 font-medium"
                  >
                    <option value="" disabled>
                      {t('send.selectTarget')}
                    </option>
                    {targets.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.name} — {[target.os, target.ip].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                </div>
                {selectedTarget && (
                  <p className={`mt-3 flex items-start gap-2 text-xs leading-relaxed ${decision.mode === 'p2p' ? 'text-success' : 'text-muted'}`}>
                    {decision.mode === 'p2p' ? (
                      <Wifi size={14} className="mt-0.5 shrink-0" />
                    ) : (
                      <Server size={14} className="mt-0.5 shrink-0" />
                    )}
                    <span>{decision.mode === 'p2p' ? t('send.targetHintP2P') : t('send.targetHintRelay')}</span>
                  </p>
                )}
              </>
            )}
          </section>

          <section className="card p-5 sm:p-6">
            <div
              role="button"
              tabIndex={0}
              aria-label={t('send.addFilesTitle')}
              onClick={openPicker}
              onKeyDown={onDropzoneKeyDown}
              onDragEnter={onDragEnter}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              className={`group relative flex min-h-[228px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed px-5 py-8 text-center outline-none transition-all duration-300 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25 sm:min-h-[264px] ${
                dragActive
                  ? 'border-accent bg-accent/[0.1] shadow-glow'
                  : 'border-line/90 bg-surface/35 hover:border-accent/50 hover:bg-accent/[0.035]'
              }`}
            >
              <div
                className={`pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-accent/20 blur-3xl transition-opacity ${
                  dragActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-70'
                }`}
              />
              <div
                className={`relative mb-4 flex h-[72px] w-[72px] items-center justify-center rounded-[22px] border transition-all duration-300 ${
                  dragActive
                    ? 'scale-105 border-accent/50 bg-accent/20 text-accent'
                    : 'border-accent/20 bg-gradient-to-br from-brand/15 to-accent/10 text-accent group-hover:scale-105'
                }`}
              >
                <UploadCloud size={33} strokeWidth={1.8} />
              </div>
              <p className="relative text-base font-bold tracking-tight text-ink sm:text-lg">
                {dragActive ? t('send.droppedHere') : t('send.addFilesTitle')}
              </p>
              <p className="relative mt-2 max-w-md text-xs leading-relaxed text-muted sm:text-[13px]">
                {t('send.addFilesSub')}
              </p>
              <span
                role="presentation"
                onClick={(event) => {
                  event.stopPropagation();
                  openPicker();
                }}
                className="btn-primary relative mt-5 min-h-[42px] px-4 text-xs"
              >
                <FolderOpen size={16} />
                {files.length > 0 ? t('send.addMore') : t('send.selectFiles')}
              </span>
              <input
                ref={inputRef}
                id="lanshare-file-input"
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>
          </section>

          {files.length > 0 && (
            <section className="card overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-line/60 px-5 py-4 sm:px-6">
                <h2 className="text-sm font-bold tracking-tight text-ink sm:text-base">
                  {t('send.selected', { count: files.length })}
                </h2>
                <button
                  type="button"
                  onClick={() => setFiles([])}
                  className="text-xs font-semibold text-muted transition-colors hover:text-danger"
                >
                  {t('send.clearAll')}
                </button>
              </div>
              <ul className="max-h-[330px] divide-y divide-line/50 overflow-y-auto px-5 sm:px-6">
                {files.map((file, index) => (
                  <li key={fileKey(file)} className="flex items-center gap-3 py-3">
                    <FileTypeIcon fileName={file.name} mime={file.type} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink" title={file.name}>
                        {file.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">{formatBytes(file.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-danger/10 hover:text-danger"
                      aria-label={t('send.removeFile', { name: file.name })}
                    >
                      <X size={16} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-3 border-t border-line/60 bg-surface/35 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="text-xs text-muted">
                  {t('common.fileCount', { count: files.length })} · {t('common.totalSize', { size: formatBytes(totalSize) })}
                </div>
                <button
                  type="button"
                  onClick={send}
                  disabled={!canSend}
                  title={wsStatus !== 'connected' ? t('send.connectionRequired') : undefined}
                  className="btn-primary min-h-[48px] px-6"
                >
                  <Send size={17} />
                  {t('send.sendButton', { count: files.length })}
                </button>
              </div>
            </section>
          )}

          {files.length === 0 && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-line/50 bg-panel/40 px-4 py-3 text-xs text-muted">
              <Plus size={15} className="shrink-0 text-accent" />
              <span>{t('send.noFiles')}</span>
              <span className="text-muted/40">·</span>
              <span className="truncate">{t('send.browserSaveNote')}</span>
            </div>
          )}
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-24">
          <section className="card p-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                <ShieldCheck size={17} />
              </div>
              <h2 className="text-sm font-bold tracking-tight text-ink">{t('send.smartMode')}</h2>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">{t('send.smartModeDesc')}</p>
            <div className="mt-4 space-y-2.5">
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                  decision.reason === 'preferred'
                    ? 'border-success/25 bg-success/[0.07] text-success'
                    : 'border-line/70 bg-elevated/40 text-muted'
                }`}
              >
                <Wifi size={15} className="mt-0.5 shrink-0" />
                <span>{t('home.transfers.p2pDirect')}</span>
                {decision.reason === 'preferred' && <CheckCircle2 size={15} className="ml-auto shrink-0" />}
              </div>
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                  decision.reason !== 'preferred'
                    ? 'border-accent/25 bg-accent/[0.07] text-accent'
                    : 'border-line/70 bg-elevated/40 text-muted'
                }`}
              >
                <Server size={15} className="mt-0.5 shrink-0" />
                <span>{t('home.transfers.relayMode')}</span>
                {decision.reason !== 'preferred' && <CheckCircle2 size={15} className="ml-auto shrink-0" />}
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              {!selectedTarget
                ? t('send.targetHintRelay')
                : decision.mode === 'p2p'
                  ? t('send.targetHintP2P')
                  : t('send.targetHintRelay')}
            </p>
          </section>

          <section className="card p-5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-muted">{t('send.summaryTitle')}</span>
              <span className={`badge ${files.length > 0 ? 'badge-blue' : 'badge-muted'}`}>
                {files.length > 0 ? t('send.sending') : t('send.ready')}
              </span>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t('send.filesLabel')}</dt>
                <dd className="font-semibold tabular-nums text-ink">{files.length}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t('send.totalLabel')}</dt>
                <dd className="font-semibold tabular-nums text-ink">{formatBytes(totalSize)}</dd>
              </div>
            </dl>
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line/60 bg-elevated/35 p-3 text-[11px] leading-relaxed text-muted">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
              <span>{t('send.browserSaveNote')}</span>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
