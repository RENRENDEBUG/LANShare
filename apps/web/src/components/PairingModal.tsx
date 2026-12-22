import { useCallback, useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Link2, Loader2, QrCode, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import type { PairingTokenResponse } from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';
import { useT } from '../hooks/useT';
import { api, apiErrorCode } from '../services/api';
import { errorTranslationKey } from '../utils/errors';
import { copyToClipboard, formatClock } from '../utils/format';
import { Modal } from './Modal';

export function PairingModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, language } = useT();
  const role = useAppStore((state) => state.role);
  const isHost = role === 'host';
  const [token, setToken] = useState<PairingTokenResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const generate = useCallback(async () => {
    if (role !== 'host') return;
    setLoading(true);
    setError(null);
    try {
      const next = await api.createPairToken();
      setToken(next);
      setNow(Date.now());
    } catch (err) {
      setError(apiErrorCode(err, 'PAIRING_FAILED'));
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    if (role === 'host' && (!token || token.expiresAt <= Date.now())) {
      void generate();
    }
    // We only want to regenerate when the modal opens or the role changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, role]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setCopied(null);
    setError(null);
  }, [open]);

  const expired = Boolean(token && token.expiresAt <= now);

  async function copy(value: string, which: 'code' | 'link') {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(which);
      window.setTimeout(() => setCopied((current) => (current === which ? null : current)), 1800);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidth="max-w-xl"
      icon={<QrCode size={20} />}
      title={t('pair.title')}
      description={isHost ? t('pair.modalDesc') : t('pair.hostOnly')}
    >
      {!isHost ? (
        <div className="rounded-2xl border border-warning/25 bg-warning/[0.07] p-4 text-sm leading-relaxed text-muted">
          {t('pair.hostHint')}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
            <div className="mx-auto w-fit">
              <div className="relative rounded-3xl border border-line/70 bg-white p-3 shadow-soft">
                {token ? (
                  <>
                    <div className={expired ? 'opacity-25 grayscale' : ''}>
                      <QRCodeSVG
                        value={token.url}
                        size={188}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#0B1020"
                        marginSize={1}
                        aria-label={t('pair.qrAlt')}
                      />
                    </div>
                    {expired && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-3xl bg-white/40">
                        <span className="rounded-full bg-slate-950/85 px-3 py-1.5 text-xs font-semibold text-white">
                          {t('pair.expired')}
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex h-[212px] w-[212px] items-center justify-center">
                    {loading ? (
                      <Loader2 size={28} className="spin text-accent" />
                    ) : (
                      <QrCode size={40} className="text-slate-300" />
                    )}
                  </div>
                )}
              </div>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] font-medium text-muted">
                <Smartphone size={13} className="text-accent" />
                {t('pair.scanTitle')}
              </p>
            </div>

            <div className="min-w-0 space-y-4">
              {error && (
                <div className="rounded-xl border border-danger/25 bg-danger/10 px-3.5 py-3 text-xs leading-relaxed text-danger">
                  {t(errorTranslationKey(error))}
                </div>
              )}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-muted">{t('pair.codeLabel')}</span>
                  {token && (
                    <span className={`text-[11px] tabular-nums ${expired ? 'text-danger' : 'text-muted'}`}>
                      {expired ? t('pair.expired') : t('pair.expiresAt', { time: formatClock(token.expiresAt, language) })}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-xl border border-dashed border-accent/35 bg-accent/[0.06] px-3.5 py-3 text-center font-mono text-lg font-bold tracking-[0.14em] text-ink sm:text-xl">
                    {token ? token.token : '••••-••••-••••'}
                  </code>
                  <button
                    type="button"
                    disabled={!token || expired}
                    onClick={() => token && void copy(token.token, 'code')}
                    className="icon-btn h-[46px] w-[46px] shrink-0"
                    aria-label={t('pair.copyCode')}
                    title={t('pair.copyCode')}
                  >
                    {copied === 'code' ? <Check size={18} className="text-success" /> : <Copy size={17} />}
                  </button>
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-muted">{t('pair.linkLabel')}</span>
                <div className="flex items-center gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line/70 bg-surface/60 px-3 py-2.5">
                    <Link2 size={14} className="shrink-0 text-muted" />
                    <span className="truncate font-mono text-[11px] text-muted">{token?.url ?? '—'}</span>
                  </div>
                  <button
                    type="button"
                    disabled={!token || expired}
                    onClick={() => token && void copy(token.url, 'link')}
                    className="btn-secondary h-[42px] shrink-0 px-3"
                    aria-label={t('pair.copyLink')}
                    title={t('pair.copyLink')}
                  >
                    {copied === 'link' ? <Check size={17} className="text-success" /> : <Copy size={16} />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-4">
            <p className="flex flex-1 items-start gap-2 text-[11px] leading-relaxed text-muted">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-success" />
              {t('pair.qrHint')}
            </p>
            <button
              type="button"
              onClick={() => void generate()}
              disabled={loading}
              className="btn-secondary min-h-[40px] shrink-0 px-3.5 text-xs"
            >
              {loading ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              {loading ? t('pair.generating') : t('pair.new')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
