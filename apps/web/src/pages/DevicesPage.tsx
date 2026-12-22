import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Info, Loader2, Plus, QrCode, Radar, Server } from 'lucide-react';
import type { DeviceInfo } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import { DeviceCard } from '../components/DeviceCard';
import { PairingModal } from '../components/PairingModal';
import { Modal } from '../components/Modal';
import { api, apiErrorCode } from '../services/api';
import { errorTranslationKey } from '../utils/errors';

type Scheme = 'http' | 'https';

export function DevicesPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const devices = useAppStore((state) => state.devices);
  const selfId = useAppStore((state) => state.deviceId);
  const role = useAppStore((state) => state.role);
  const wsStatus = useAppStore((state) => state.wsStatus);
  const settings = useAppStore((state) => state.settings);
  const isHost = role === 'host';

  const [pairOpen, setPairOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(settings?.port ?? 3000));
  const [scheme, setScheme] = useState<Scheme>('http');
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const sessions = useMemo(
    () =>
      devices
        .filter((device) => device.kind === 'browser')
        .sort((a, b) => {
          if (a.id === selfId) return -1;
          if (b.id === selfId) return 1;
          return a.name.localeCompare(b.name);
        }),
    [devices, selfId],
  );
  const nodes = useMemo(
    () => devices.filter((device) => device.kind === 'node').sort((a, b) => a.name.localeCompare(b.name)),
    [devices],
  );

  function openAdd() {
    if (!isHost) {
      pushI18nToast('devices.onlyHostCanAdd', 'warning');
      return;
    }
    setHost('');
    setPort(String(settings?.port ?? 3000));
    setScheme('http');
    setFormError(null);
    setAddOpen(true);
  }

  async function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (adding) return;
    const trimmedHost = host.trim();
    const portNumber = Number(port);
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmedHost) || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setFormError('INVALID_PEER_ADDRESS');
      return;
    }
    setAdding(true);
    setFormError(null);
    try {
      const result = await api.addPeer({ host: trimmedHost, port: portNumber, scheme });
      if (result.device) {
        const current = useAppStore.getState().devices;
        if (!current.some((device) => device.id === result.device!.id)) {
          useAppStore.getState().setDevices([...current, result.device]);
        }
      }
      pushI18nToast('devices.addForm.success', 'success', { name: result.device?.name ?? trimmedHost });
      setAddOpen(false);
    } catch (error) {
      setFormError(apiErrorCode(error, 'PEER_UNREACHABLE'));
    } finally {
      setAdding(false);
    }
  }

  async function removeManual(device: DeviceInfo) {
    if (removingId) return;
    setRemovingId(device.id);
    try {
      await api.removePeer(device.id);
      useAppStore.getState().setDevices(useAppStore.getState().devices.filter((entry) => entry.id !== device.id));
      pushI18nToast('devices.removeSuccess', 'success');
    } catch (error) {
      pushI18nToast(errorTranslationKey(apiErrorCode(error, 'unknown')), 'error');
    } finally {
      setRemovingId(null);
    }
  }

  function openNode(device: DeviceInfo) {
    if (device.url) window.open(device.url, '_blank', 'noopener,noreferrer');
    else pushI18nToast('devices.openNodePending', 'warning');
  }

  function openSession(device: DeviceInfo) {
    if (device.id === selfId) return;
    navigate(`/send?device=${encodeURIComponent(device.id)}`);
  }

  return (
    <div className="space-y-7 sm:space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-[28px]">{t('devices.title')}</h1>
          <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-muted sm:text-sm">{t('devices.subtitle')}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button type="button" onClick={openAdd} disabled={!isHost} title={!isHost ? t('devices.onlyHostCanAdd') : undefined} className="btn-secondary min-h-[44px]">
            <Plus size={16} />
            {t('devices.addManual')}
          </button>
          <button
            type="button"
            onClick={() => setPairOpen(true)}
            className="btn-primary min-h-[44px]"
            title={!isHost ? t('pair.hostOnly') : undefined}
          >
            <QrCode size={17} />
            {t('devices.pair')}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="badge-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${wsStatus === 'connected' ? 'bg-success' : 'bg-warning'}`} />
          {t('devices.wsStatusLabel')}: {wsStatus === 'connected' ? t('common.online') : wsStatus === 'disconnected' ? t('common.offline') : t('sidebar.reconnecting')}
        </span>
        <span className={`badge ${settings?.mdnsEnabled ? 'badge-green' : 'badge-muted'}`}>
          {t('settings.mdnsStatus')}: {settings?.mdnsEnabled ? t('common.enabled') : t('common.disabled')}
        </span>
        <span className={`badge ${settings?.udpDiscoveryEnabled ? 'badge-green' : 'badge-muted'}`}>
          {t('settings.udpStatus')}: {settings?.udpDiscoveryEnabled ? t('common.enabled') : t('common.disabled')}
        </span>
      </div>

      <section aria-labelledby="browser-devices-heading">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
            <Server size={18} />
          </div>
          <h2 id="browser-devices-heading" className="section-title">
            {t('devices.connectedHeading')}
            <span className="text-base font-semibold text-muted">({sessions.length})</span>
          </h2>
        </div>
        {sessions.length === 0 ? (
          <div className="card px-4 py-8 text-center text-sm text-muted">{t('devices.connectedEmpty')}</div>
        ) : (
          <div className="stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sessions.map((device, index) => {
              const isSelf = device.id === selfId;
              return (
                <DeviceCard
                  key={device.id}
                  device={device}
                  isSelf={isSelf}
                  index={index}
                  onAction={isSelf ? undefined : () => openSession(device)}
                  actionLabel={isSelf ? undefined : t('home.devices.sendTo', { name: device.name })}
                />
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="nodes-heading">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
            <Radar size={18} />
          </div>
          <h2 id="nodes-heading" className="section-title">
            {t('devices.nodesHeading')}
            <span className="text-base font-semibold text-muted">({nodes.length})</span>
          </h2>
        </div>
        {nodes.length === 0 ? (
          <div className="card px-4 py-8 text-center text-sm text-muted">{t('devices.nodesEmpty')}</div>
        ) : (
          <div className="stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {nodes.map((device, index) => (
              <DeviceCard
                key={device.id}
                device={device}
                index={index}
                onAction={() => openNode(device)}
                actionLabel={t('devices.openNode')}
                onRemove={isHost && device.source === 'manual' && !removingId ? () => void removeManual(device) : undefined}
              />
            ))}
          </div>
        )}
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-line/60 bg-panel/45 px-4 py-3 text-xs leading-relaxed text-muted">
          <Info size={15} className="mt-0.5 shrink-0 text-accent" />
          <span>{t('devices.nodesNote')}</span>
        </div>
      </section>

      <PairingModal open={pairOpen} onClose={() => setPairOpen(false)} />

      <Modal
        open={addOpen}
        onClose={() => {
          if (!adding) setAddOpen(false);
        }}
        dismissible={!adding}
        maxWidth="max-w-md"
        icon={<Plus size={20} />}
        title={t('devices.addForm.title')}
        description={t('devices.addForm.desc')}
      >
        <form onSubmit={submitAdd} className="space-y-4">
          <div>
            <label htmlFor="peer-host" className="label">
              {t('devices.addForm.ip')}
            </label>
            <input
              id="peer-host"
              value={host}
              onChange={(event) => setHost(event.target.value)}
              placeholder={t('devices.addForm.ipPlaceholder')}
              className="input font-mono"
              inputMode="decimal"
              autoComplete="off"
              disabled={adding}
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-3">
            <div>
              <label htmlFor="peer-port" className="label">
                {t('devices.addForm.port')}
              </label>
              <input
                id="peer-port"
                value={port}
                onChange={(event) => setPort(event.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                placeholder={t('devices.addForm.portPlaceholder')}
                className="input font-mono"
                inputMode="numeric"
                disabled={adding}
              />
            </div>
            <div>
              <label htmlFor="peer-scheme" className="label">
                {t('devices.addForm.scheme')}
              </label>
              <select
                id="peer-scheme"
                value={scheme}
                onChange={(event) => setScheme(event.target.value === 'https' ? 'https' : 'http')}
                className="input appearance-none px-3"
                disabled={adding}
              >
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </select>
            </div>
          </div>
          {formError && (
            <div role="alert" className="rounded-xl border border-danger/25 bg-danger/[0.08] px-3.5 py-2.5 text-xs leading-relaxed text-danger">
              {t(errorTranslationKey(formError))}
            </div>
          )}
          <div className="flex justify-end gap-2.5 pt-1">
            <button type="button" onClick={() => setAddOpen(false)} disabled={adding} className="btn-secondary">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={adding || !host.trim()} className="btn-primary">
              {adding ? <Loader2 size={16} className="spin" /> : <Radar size={16} />}
              {adding ? t('devices.addForm.probing') : t('devices.addForm.submit')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
