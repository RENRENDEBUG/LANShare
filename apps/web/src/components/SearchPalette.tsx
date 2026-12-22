import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FileSearch, Search, X } from 'lucide-react';
import type { DeviceInfo, TransferRecord } from '@lanshare/shared';
import { formatBytes } from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';
import { useTransferStore } from '../stores/transfer-store';
import { isTaskActive } from '../types';
import { useT } from '../hooks/useT';
import { api } from '../services/api';
import { DeviceGlyph } from './DeviceIcon';
import { FileTypeIcon } from './FileTypeIcon';

interface ResultItem {
  key: string;
  kind: 'device' | 'task' | 'history';
  title: string;
  subtitle: string;
  device?: DeviceInfo;
  direction?: 'sent' | 'received';
  url?: string | null;
  fileName?: string;
  fileType?: string;
}

export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  const navigate = useNavigate();
  const devices = useAppStore((state) => state.devices);
  const selfId = useAppStore((state) => state.deviceId);
  const tasks = useTransferStore((state) => state.tasks);
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<TransferRecord[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    let cancelled = false;
    api
      .listTransfers(200)
      .then((response) => {
        if (!cancelled) setHistory(response.transfers);
      })
      .catch(() => undefined);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open]);

  const needle = query.trim().toLowerCase();
  const items = useMemo<ResultItem[]>(() => {
    if (!open) return [];
    const result: ResultItem[] = [];

    const deviceMatches = devices
      .filter((device) => {
        if (!needle) return device.kind === 'browser' ? device.id !== selfId : true;
        return (
          device.name.toLowerCase().includes(needle) ||
          device.ip.toLowerCase().includes(needle) ||
          (device.os ?? '').toLowerCase().includes(needle)
        );
      })
      .slice(0, 5);
    for (const device of deviceMatches) {
      result.push({
        key: `device:${device.id}`,
        kind: 'device',
        title: device.name,
        subtitle: device.kind === 'node' ? `${device.ip}${device.port ? `:${device.port}` : ''}` : `${device.os ?? ''} · ${device.ip}`,
        device,
        url: device.url,
      });
    }

    const taskMatches = Object.values(tasks)
      .filter((task) => {
        if (!isTaskActive(task.status) && !(task.status === 'failed' && task.retryable)) return false;
        return !needle || task.fileName.toLowerCase().includes(needle) || task.peerName.toLowerCase().includes(needle);
      })
      .slice(0, 4);
    for (const task of taskMatches) {
      result.push({
        key: `task:${task.key}`,
        kind: 'task',
        title: task.fileName,
        subtitle: `${formatBytes(task.fileSize)} · ${task.peerName}`,
        direction: task.direction,
        fileName: task.fileName,
        fileType: task.fileType,
      });
    }

    if (needle) {
      const historyMatches = history
        .filter(
          (record) =>
            record.fileName.toLowerCase().includes(needle) ||
            record.senderName.toLowerCase().includes(needle) ||
            record.receiverName.toLowerCase().includes(needle),
        )
        .slice(0, 5);
      for (const record of historyMatches) {
        result.push({
          key: `history:${record.id}`,
          kind: 'history',
          title: record.fileName,
          subtitle: `${formatBytes(record.fileSize)} · ${record.senderName} → ${record.receiverName}`,
          fileName: record.fileName,
          fileType: record.fileType,
        });
      }
    }
    return result;
  }, [open, devices, tasks, history, needle, selfId]);

  useEffect(() => {
    setActiveIndex(0);
  }, [needle, open]);

  if (!open) return null;

  function activate(item: ResultItem | undefined) {
    if (!item) return;
    onClose();
    if (item.kind === 'device' && item.device) {
      const device = item.device;
      if (device.kind === 'node') {
        if (device.url) window.open(device.url, '_blank', 'noopener,noreferrer');
        else navigate('/devices');
        return;
      }
      if (device.id === selfId) navigate('/settings');
      else navigate(`/send?device=${encodeURIComponent(device.id)}`);
      return;
    }
    if (item.kind === 'task') {
      navigate(item.direction === 'sent' ? '/' : '/inbox');
      return;
    }
    navigate('/history');
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (items.length ? (index + 1) % items.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      activate(items[activeIndex]);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[75] flex items-start justify-center px-4 pt-[10vh] sm:pt-[14vh]">
      <button
        type="button"
        aria-label={t('common.close')}
        className="absolute inset-0 cursor-default bg-slate-950/65 backdrop-blur-[3px] fade-in"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('search.title')}
        className="pop-in relative z-10 w-full max-w-2xl overflow-hidden rounded-3xl border border-line/70 bg-panel shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-line/60 px-4 py-3.5 sm:px-5">
          <Search size={19} className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t('search.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/65"
            aria-label={t('search.title')}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded-lg p-1.5 text-muted transition-colors hover:text-ink"
              aria-label={t('search.clear')}
            >
              <X size={16} />
            </button>
          )}
          <kbd className="hidden rounded-lg border border-line/80 bg-elevated px-2 py-1 text-[10px] font-semibold text-muted sm:inline-block">
            Esc
          </kbd>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <FileSearch size={30} className="text-muted/50" />
              <p className="text-sm text-muted">{t('search.noResults')}</p>
            </div>
          ) : (
            <ul role="listbox" aria-label={t('search.title')} className="space-y-0.5">
              {items.map((item, index) => (
                <li key={item.key} role="option" aria-selected={index === activeIndex}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => activate(item)}
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors ${
                      index === activeIndex ? 'bg-accent/10' : 'hover:bg-elevated/70'
                    }`}
                  >
                    {item.kind === 'device' && item.device ? (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                        <DeviceGlyph device={item.device} size={18} />
                      </div>
                    ) : (
                      <FileTypeIcon fileName={item.title} mime={item.fileType ?? ''} size="sm" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted">{item.subtitle}</p>
                    </div>
                    <span className="hidden shrink-0 text-[10px] font-medium uppercase tracking-wider text-muted/60 sm:block">
                      {item.kind === 'device'
                        ? t('search.devices')
                        : item.kind === 'task'
                          ? t('search.transfers')
                          : t('search.history')}
                    </span>
                    <ArrowRight size={15} className="shrink-0 text-muted/60" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t border-line/60 bg-surface/40 px-5 py-3 text-[11px] text-muted/80">
          {t('search.hint')}
        </div>
      </div>
    </div>,
    document.body,
  );
}
