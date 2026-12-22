import { useEffect, useRef, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useAppStore } from './stores/app-store';
import { useT } from './hooks/useT';
import { applyLanguage, applyTheme } from './utils/theme';
import { initializeAuthFlow } from './services/auth-flow';
import { errorTranslationKey } from './utils/errors';
import { Splash } from './components/Splash';
import { PairingGate } from './components/PairingGate';
import { Toasts } from './components/Toasts';
import { LogoMark } from './components/Logo';
import { AppLayout } from './layouts/AppLayout';
import { HomePage } from './pages/HomePage';
import { DevicesPage } from './pages/DevicesPage';
import { SendPage } from './pages/SendPage';
import { InboxPage } from './pages/InboxPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';
import { NotFoundPage } from './pages/NotFoundPage';

function BootError() {
  const { t } = useT();
  const authError = useAppStore((state) => state.authError);
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await initializeAuthFlow();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-canvas px-4 py-10">
      <div className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full bg-danger/10 blur-[100px]" />
      <div className="card relative w-full max-w-md p-6 text-center sm:p-8">
        <div className="mx-auto mb-4 flex items-center justify-center gap-3">
          <LogoMark size={38} />
          <AlertTriangle size={22} className="text-warning" />
        </div>
        <h1 className="text-lg font-extrabold tracking-tight text-ink">{t('misc.loadingApp')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{t(errorTranslationKey(authError))}</p>
        <button type="button" onClick={() => void retry()} disabled={retrying} className="btn-primary mt-6 min-h-[46px]">
          {retrying ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
          {t('common.retry')}
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const authStatus = useAppStore((state) => state.authStatus);
  const theme = useAppStore((state) => state.theme);
  const language = useAppStore((state) => state.language);
  const started = useRef(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyLanguage(language);
  }, [language]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void initializeAuthFlow();
  }, []);

  if (authStatus === 'loading') {
    return <Splash />;
  }

  if (authStatus === 'needs_pairing') {
    return (
      <>
        <PairingGate />
        <Toasts />
      </>
    );
  }

  if (authStatus === 'error') {
    return (
      <>
        <BootError />
        <Toasts />
      </>
    );
  }

  return (
    <>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/devices" element={<DevicesPage />} />
          <Route path="/send" element={<SendPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      <Toasts />
    </>
  );
}
