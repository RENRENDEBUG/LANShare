import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Check,
  Copy,
  Github,
  Globe,
  HardDrive,
  Languages,
  Loader2,
  Lock,
  Moon,
  Network,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { ServerSettings } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';
import { Toggle } from '../components/Toggle';
import { api, apiErrorCode } from '../services/api';
import { ws } from '../services/ws';
import { errorTranslationKey } from '../utils/errors';
import { browserCapabilities, canUseWebRtc } from '../utils/identity';
import { copyToClipboard, formatMegabytes } from '../utils/format';

const MAX_FILE_MB = 102400;
const STUN_RE = /^stuns?:[A-Za-z0-9.:[\]_-]+(?::\d{1,5})?$/;

interface ServerForm {
  serverName: string;
  maxFileSizeMb: string;
  maxConcurrent: string;
  autoAccept: boolean;
  discoveryEnabled: boolean;
  preferP2P: boolean;
  stunText: string;
}

function formFromSettings(settings: ServerSettings): ServerForm {
  return {
    serverName: settings.serverName,
    maxFileSizeMb: formatMegabytes(settings.maxFileSizeBytes),
    maxConcurrent: String(settings.maxConcurrentTransfers),
    autoAccept: settings.autoAccept,
    discoveryEnabled: settings.discoveryEnabled,
    preferP2P: settings.preferP2P,
    stunText: settings.stunServers.join('\n'),
  };
}

function SectionCard({
  icon,
  title,
  badge,
  children,
  id,
}: {
  icon: ReactNode;
  title: string;
  badge?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="card scroll-mt-24 p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
          {icon}
        </div>
        <h2 className="section-title flex-1">{title}</h2>
        {badge}
      </div>
      {children}
    </section>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-line/60 bg-surface/35 p-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">{hint}</p>
      </div>
      <div className="pt-0.5">
        <Toggle checked={checked} onChange={onChange} disabled={disabled} label={label} />
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { t, language } = useT();
  const location = useLocation();
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const setLanguage = useAppStore((state) => state.setLanguage);
  const deviceName = useAppStore((state) => state.deviceName);
  const deviceId = useAppStore((state) => state.deviceId);
  const deviceType = useAppStore((state) => state.deviceType);
  const os = useAppStore((state) => state.os);
  const role = useAppStore((state) => state.role);
  const settings = useAppStore((state) => state.settings);
  const server = useAppStore((state) => state.server);
  const wsStatus = useAppStore((state) => state.wsStatus);
  const isHost = role === 'host';

  const [nameInput, setNameInput] = useState(deviceName);
  const [nameSaving, setNameSaving] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [form, setForm] = useState<ServerForm>(() =>
    settings
      ? formFromSettings(settings)
      : {
          serverName: '',
          maxFileSizeMb: '5120',
          maxConcurrent: '3',
          autoAccept: false,
          discoveryEnabled: true,
          preferP2P: true,
          stunText: '',
        },
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<TranslationKey | null>(null);

  useEffect(() => {
    setNameInput(deviceName);
  }, [deviceName]);

  useEffect(() => {
    if (!settings || dirty) return;
    setForm(formFromSettings(settings));
  }, [settings, dirty]);

  useEffect(() => {
    if (location.hash !== '#https') return;
    const timer = window.setTimeout(() => {
      document.getElementById('https')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [location.hash, location.key]);

  const secureContext = useMemo(() => {
    try {
      return window.isSecureContext === true;
    } catch {
      return false;
    }
  }, []);
  const p2pReady = canUseWebRtc();
  const capabilities = browserCapabilities();

  function updateForm(patch: Partial<ServerForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setDirty(true);
    setFormError(null);
  }

  function saveDeviceName() {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      pushI18nToast('settings.serverNameRequired', 'warning');
      return;
    }
    setNameSaving(true);
    try {
      useAppStore.getState().renameDeviceLocal(trimmed);
      setNameInput(trimmed);
      ws.updateHelloName(trimmed);
      ws.send({ type: 'device:update', name: trimmed });
      pushI18nToast('settings.deviceSaved', 'success');
    } finally {
      setNameSaving(false);
    }
  }

  async function copyDeviceId() {
    const ok = await copyToClipboard(deviceId);
    if (ok) {
      setCopiedId(true);
      pushI18nToast('common.copied', 'success');
      window.setTimeout(() => setCopiedId(false), 1800);
    } else {
      pushI18nToast('toast.copyFailed', 'warning');
    }
  }

  async function saveServerSettings() {
    if (!isHost || saving) return;
    const serverName = form.serverName.trim();
    if (!serverName) {
      setFormError('settings.serverNameRequired');
      return;
    }
    const maxMb = Number(form.maxFileSizeMb);
    if (!Number.isInteger(maxMb) || maxMb < 1 || maxMb > MAX_FILE_MB) {
      setFormError('settings.maxFileSizeRange');
      return;
    }
    const maxConcurrent = Number(form.maxConcurrent);
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 20) {
      setFormError('settings.maxConcurrentRange');
      return;
    }
    const stunServers = form.stunText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (stunServers.length > 8 || stunServers.some((serverUrl) => !STUN_RE.test(serverUrl))) {
      setFormError('settings.invalidStun');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const response = await api.updateSettings({
        serverName,
        maxFileSizeBytes: maxMb * 1024 * 1024,
        maxConcurrentTransfers: maxConcurrent,
        autoAccept: form.autoAccept,
        discoveryEnabled: form.discoveryEnabled,
        preferP2P: form.preferP2P,
        stunServers,
      });
      useAppStore.getState().setSettings(response.settings);
      setForm(formFromSettings(response.settings));
      setDirty(false);
      pushI18nToast('settings.saved', 'success');
    } catch (error) {
      setFormError(errorTranslationKey(apiErrorCode(error, 'INVALID_SETTINGS')));
    } finally {
      setSaving(false);
    }
  }

  const deviceTypeLabel = t(`deviceType.${deviceType}` as TranslationKey);

  return (
    <div className="space-y-6 sm:space-y-7">
      <div>
        <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-[28px]">{t('settings.title')}</h1>
        <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted sm:text-sm">{t('settings.subtitle')}</p>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <SectionCard icon={<SlidersHorizontal size={18} />} title={t('settings.general')}>
          <div className="space-y-5">
            <div>
              <span className="label">{t('settings.theme')}</span>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { value: 'dark', icon: Moon, labelKey: 'settings.themeDark' },
                    { value: 'light', icon: Sun, labelKey: 'settings.themeLight' },
                  ] as const
                ).map((entry) => {
                  const active = theme === entry.value;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      onClick={() => setTheme(entry.value)}
                      aria-pressed={active}
                      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-all ${
                        active
                          ? 'border-accent/50 bg-accent/10 text-accent'
                          : 'border-line/70 bg-surface/40 text-muted hover:border-accent/30 hover:text-ink'
                      }`}
                    >
                      <entry.icon size={16} />
                      {t(entry.labelKey)}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('settings.themeHint')}</p>
            </div>
            <div>
              <span className="label">{t('settings.language')}</span>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { value: 'zh', label: '简体中文' },
                    { value: 'en', label: 'English' },
                  ] as const
                ).map((entry) => {
                  const active = language === entry.value;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      onClick={() => setLanguage(entry.value)}
                      aria-pressed={active}
                      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-all ${
                        active
                          ? 'border-accent/50 bg-accent/10 text-accent'
                          : 'border-line/70 bg-surface/40 text-muted hover:border-accent/30 hover:text-ink'
                      }`}
                    >
                      <Languages size={16} />
                      {entry.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('settings.languageHint')}</p>
            </div>
            <div className="flex items-start gap-2.5 rounded-2xl border border-line/60 bg-surface/35 p-4 text-xs leading-relaxed text-muted">
              <Globe size={15} className="mt-0.5 shrink-0 text-accent" />
              <span>
                {t('settings.pairingRequired')}: {settings?.pairingRequired ? t('settings.pairingOn') : t('settings.pairingOff')}
              </span>
            </div>
          </div>
        </SectionCard>

        <SectionCard icon={<Server size={18} />} title={t('settings.deviceSection')}>
          <div className="space-y-5">
            <div>
              <label htmlFor="device-name" className="label">
                {t('settings.deviceName')}
              </label>
              <div className="flex items-center gap-2.5">
                <input
                  id="device-name"
                  value={nameInput}
                  onChange={(event) => setNameInput(event.target.value.slice(0, 48))}
                  className="input min-w-0 flex-1"
                  maxLength={48}
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={saveDeviceName}
                  disabled={nameSaving || !nameInput.trim() || nameInput.trim() === deviceName}
                  className="btn-primary min-h-[46px] shrink-0 px-4 text-xs"
                >
                  {nameSaving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
                  {t('common.save')}
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('settings.deviceNameHint')}</p>
            </div>
            <div>
              <span className="label">{t('settings.deviceId')}</span>
              <div className="flex items-center gap-2.5">
                <code className="min-w-0 flex-1 truncate rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 font-mono text-xs text-muted">
                  {deviceId}
                </code>
                <button
                  type="button"
                  onClick={() => void copyDeviceId()}
                  className="btn-secondary h-[44px] shrink-0 px-3"
                  aria-label={t('common.copy')}
                  title={t('common.copy')}
                >
                  {copiedId ? <Check size={16} className="text-success" /> : <Copy size={16} />}
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{t('settings.deviceIdHint')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <span className="badge-muted">{os || t('common.unknown')}</span>
              <span className="badge-muted">{deviceTypeLabel}</span>
              <span className={role === 'host' ? 'badge-green' : 'badge-blue'}>
                {role === 'host' ? t('topbar.accountHost') : t('topbar.accountGuest')}
              </span>
              <span className={`badge ${wsStatus === 'connected' ? 'badge-green' : 'badge-muted'}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${wsStatus === 'connected' ? 'bg-success' : 'bg-muted'}`} />
                {wsStatus === 'connected' ? t('common.online') : t('sidebar.reconnecting')}
              </span>
            </div>
          </div>
        </SectionCard>
      </div>

      <SectionCard
        icon={<SlidersHorizontal size={18} />}
        title={t('settings.serverSection')}
        badge={
          <span className={isHost ? 'badge-green' : 'badge-muted'}>
            {isHost ? t('settings.hostBadge') : t('settings.guestBadge')}
          </span>
        }
      >
        {!isHost && (
          <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-warning/25 bg-warning/[0.07] p-4 text-xs leading-relaxed text-muted">
            <Lock size={15} className="mt-0.5 shrink-0 text-warning" />
            <span>{t('settings.hostOnly')}</span>
          </div>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void saveServerSettings();
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="server-name" className="label">
                {t('settings.serverName')}
              </label>
              <input
                id="server-name"
                value={form.serverName}
                onChange={(event) => updateForm({ serverName: event.target.value.slice(0, 64) })}
                disabled={!isHost}
                className="input"
                maxLength={64}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="server-port" className="label">
                {t('settings.port')}
              </label>
              <input id="server-port" value={settings?.port ?? ''} disabled readOnly className="input font-mono" />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('settings.portHint')}</p>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="storage-dir" className="label">
                {t('settings.storageDir')}
              </label>
              <input id="storage-dir" value={settings?.storageDir ?? ''} disabled readOnly className="input font-mono text-xs" />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('settings.storageHint')}</p>
            </div>
            <div>
              <label htmlFor="max-file-size" className="label">
                {t('settings.maxFileSize')}
              </label>
              <input
                id="max-file-size"
                type="number"
                min={1}
                max={MAX_FILE_MB}
                step={1}
                value={form.maxFileSizeMb}
                onChange={(event) => updateForm({ maxFileSizeMb: event.target.value })}
                disabled={!isHost}
                className="input tabular-nums"
                inputMode="numeric"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('settings.maxFileSizeHint')}</p>
            </div>
            <div>
              <label htmlFor="max-concurrent" className="label">
                {t('settings.maxConcurrent')}
              </label>
              <input
                id="max-concurrent"
                type="number"
                min={1}
                max={20}
                step={1}
                value={form.maxConcurrent}
                onChange={(event) => updateForm({ maxConcurrent: event.target.value })}
                disabled={!isHost}
                className="input tabular-nums"
                inputMode="numeric"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('settings.maxConcurrentHint')}</p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            <ToggleRow
              label={t('settings.autoAccept')}
              hint={t('settings.autoAcceptHint')}
              checked={form.autoAccept}
              onChange={(next) => updateForm({ autoAccept: next })}
              disabled={!isHost}
            />
            <ToggleRow
              label={t('settings.discovery')}
              hint={t('settings.discoveryHint')}
              checked={form.discoveryEnabled}
              onChange={(next) => updateForm({ discoveryEnabled: next })}
              disabled={!isHost}
            />
            <ToggleRow
              label={t('settings.preferP2P')}
              hint={t('settings.preferP2PHint')}
              checked={form.preferP2P}
              onChange={(next) => updateForm({ preferP2P: next })}
              disabled={!isHost}
            />
          </div>

          <div className="mt-5">
            <label htmlFor="stun-servers" className="label">
              {t('settings.stun')}
            </label>
            <textarea
              id="stun-servers"
              rows={3}
              value={form.stunText}
              onChange={(event) => updateForm({ stunText: event.target.value })}
              disabled={!isHost}
              spellCheck={false}
              placeholder="stun:stun.l.google.com:19302"
              className="input resize-y font-mono text-xs leading-relaxed"
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{t('settings.stunHint')}</p>
          </div>

          {formError && (
            <div role="alert" className="mt-4 rounded-xl border border-danger/25 bg-danger/[0.08] px-3.5 py-3 text-xs leading-relaxed text-danger">
              {t(formError)}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line/60 pt-5">
            <button
              type="submit"
              disabled={!isHost || saving || !dirty}
              className="btn-primary min-h-[46px]"
            >
              {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
              {saving ? t('common.saving') : t('settings.saveServer')}
            </button>
            {isHost && <span className="text-[11px] text-muted/80">{t('settings.hostBadge')}</span>}
          </div>
        </form>

        <div className="mt-5 grid gap-3 border-t border-line/60 pt-5 text-xs sm:grid-cols-2">
          <div className="rounded-2xl border border-line/60 bg-surface/35 p-4">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <Github size={15} className="text-muted" />
              {t('settings.githubConfig')}
            </p>
            <p className="mt-2 break-all font-mono text-[11px] leading-relaxed text-muted">
              {server?.githubRepoUrl ?? t('github.pendingBody')}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted/75">{t('settings.githubHint')}</p>
          </div>
          <div className="rounded-2xl border border-line/60 bg-surface/35 p-4">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <Network size={15} className="text-muted" />
              {t('settings.discoveryStatus')}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <span className={`badge ${settings?.mdnsEnabled ? 'badge-green' : 'badge-muted'}`}>
                {t('settings.mdnsStatus')}: {settings?.mdnsEnabled ? t('common.enabled') : t('common.disabled')}
              </span>
              <span className={`badge ${settings?.udpDiscoveryEnabled ? 'badge-green' : 'badge-muted'}`}>
                {t('settings.udpStatus')}: {settings?.udpDiscoveryEnabled ? t('common.enabled') : t('common.disabled')}
              </span>
            </div>
            <p className="mt-2.5 break-all font-mono text-[11px] leading-relaxed text-muted">
              {settings?.storageDir ?? ''}
            </p>
          </div>
        </div>
      </SectionCard>

      <SectionCard id="https" icon={<ShieldCheck size={18} />} title={t('settings.webrtcSection')}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className={`rounded-2xl border p-4 ${settings?.httpsEnabled ? 'border-success/25 bg-success/[0.06]' : 'border-line/60 bg-surface/35'}`}>
            <p className="text-[11px] font-medium text-muted">{t('settings.httpsStatus')}</p>
            <p className={`mt-1.5 flex items-center gap-2 text-sm font-semibold ${settings?.httpsEnabled ? 'text-success' : 'text-ink'}`}>
              {settings?.httpsEnabled ? <ShieldCheck size={16} /> : <WifiOff size={16} className="text-warning" />}
              {settings?.httpsEnabled ? t('settings.httpsOn') : t('settings.httpsOff')}
            </p>
          </div>
          <div className={`rounded-2xl border p-4 ${secureContext ? 'border-success/25 bg-success/[0.06]' : 'border-warning/25 bg-warning/[0.06]'}`}>
            <p className="text-[11px] font-medium text-muted">{t('settings.secureContext')}</p>
            <p className={`mt-1.5 flex items-center gap-2 text-sm font-semibold ${secureContext ? 'text-success' : 'text-warning'}`}>
              {secureContext ? <ShieldCheck size={16} /> : <WifiOff size={16} />}
              {secureContext ? t('settings.secureContextOn') : t('settings.secureContextOff')}
            </p>
          </div>
          <div className={`rounded-2xl border p-4 ${p2pReady ? 'border-accent/25 bg-accent/[0.06]' : 'border-line/60 bg-surface/35'}`}>
            <p className="text-[11px] font-medium text-muted">WebRTC</p>
            <p className={`mt-1.5 flex items-center gap-2 text-sm font-semibold ${p2pReady ? 'text-accent' : 'text-muted'}`}>
              {capabilities.webrtc ? <Wifi size={16} /> : <WifiOff size={16} />}
              {p2pReady ? t('settings.p2pLocal') : t('settings.p2pLocalOff')}
            </p>
          </div>
          <div className="rounded-2xl border border-line/60 bg-surface/35 p-4">
            <p className="text-[11px] font-medium text-muted">{t('settings.pairingRequired')}</p>
            <p className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-ink">
              <Lock size={16} className="text-accent" />
              {settings?.pairingRequired ? t('settings.pairingOn') : t('settings.pairingOff')}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-line/60 bg-surface/35 p-4">
          <p className="text-[11px] font-medium text-muted">{t('settings.networkAddresses')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {server?.addresses.length ? (
              server.addresses.map((address) => (
                <span key={address} className="rounded-lg border border-line/60 bg-elevated/60 px-2.5 py-1.5 font-mono text-[11px] text-muted">
                  {address}
                  {server.port ? `:${server.port}` : ''}
                </span>
              ))
            ) : (
              <span className="text-xs text-muted">{t('sidebar.addressUnknown')}</span>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-accent/20 bg-accent/[0.045] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck size={16} className="text-accent" />
            {t('settings.httpsHelpTitle')}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-muted">{t('settings.httpsHelpBody')}</p>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-line/60 bg-surface/70 p-3.5 font-mono text-[11px] leading-relaxed text-muted">
            {t('settings.mkcertExample')}
          </pre>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-muted">
          <HardDrive size={14} className="text-muted" />
          <span className="font-mono">{deviceId}</span>
          <span className="text-muted/50">·</span>
          <span>{role === 'host' ? t('settings.hostBadge') : t('settings.guestBadge')}</span>
        </div>
      </SectionCard>
    </div>
  );
}
