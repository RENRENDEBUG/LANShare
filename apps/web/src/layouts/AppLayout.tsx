import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ChevronDown,
  Github,
  Globe,
  History,
  Home,
  Inbox,
  Info,
  Loader2,
  Menu,
  MonitorSmartphone,
  Moon,
  MoreHorizontal,
  Search,
  Send,
  Settings,
  Sun,
  Wifi,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';
import { Brand } from '../components/Logo';
import { Footer } from '../components/Footer';
import { SearchPalette } from '../components/SearchPalette';
import { IncomingRequestModal } from '../components/IncomingRequestModal';
import type { Theme } from '../utils/theme';

interface NavItem {
  to: string;
  labelKey: TranslationKey;
  icon: LucideIcon;
  end?: boolean;
}

const PRIMARY_NAV: NavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/devices', labelKey: 'nav.devices', icon: MonitorSmartphone },
  { to: '/send', labelKey: 'nav.send', icon: Send },
  { to: '/inbox', labelKey: 'nav.inbox', icon: Inbox },
  { to: '/history', labelKey: 'nav.history', icon: History },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];

const SECONDARY_NAV: NavItem = { to: '/about', labelKey: 'nav.about', icon: Info };

const MOBILE_NAV: NavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/devices', labelKey: 'nav.devices', icon: MonitorSmartphone },
  { to: '/send', labelKey: 'nav.send', icon: Send },
  { to: '/inbox', labelKey: 'nav.inbox', icon: Inbox },
];

function navLinkClass(active: boolean): string {
  return `group flex min-h-[46px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all duration-200 ${
    active
      ? 'bg-gradient-to-r from-brand to-accent text-white shadow-button'
      : 'text-muted hover:bg-elevated hover:text-ink'
  }`;
}

function NavItems({ onNavigate, includeSecondary = true }: { onNavigate: () => void; includeSecondary?: boolean }) {
  const { t } = useT();
  return (
    <nav aria-label={t('nav.primary')} className="space-y-1">
      {PRIMARY_NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive }) => navLinkClass(isActive)}
        >
          {({ isActive }) => (
            <>
              <item.icon size={19} strokeWidth={2} className={isActive ? 'text-white' : 'text-muted group-hover:text-accent'} />
              <span>{t(item.labelKey)}</span>
            </>
          )}
        </NavLink>
      ))}
      {includeSecondary && (
        <>
          <div className="my-3 h-px bg-line/60" />
          <NavLink to={SECONDARY_NAV.to} onClick={onNavigate} className={({ isActive }) => navLinkClass(isActive)}>
            {({ isActive }) => (
              <>
                <SECONDARY_NAV.icon
                  size={19}
                  strokeWidth={2}
                  className={isActive ? 'text-white' : 'text-muted group-hover:text-accent'}
                />
                <span>{t(SECONDARY_NAV.labelKey)}</span>
              </>
            )}
          </NavLink>
        </>
      )}
    </nav>
  );
}

function ConnectionCard() {
  const { t } = useT();
  const wsStatus = useAppStore((state) => state.wsStatus);
  const server = useAppStore((state) => state.server);
  const connected = wsStatus === 'connected';
  const waiting = wsStatus === 'connecting' || wsStatus === 'reconnecting';
  const label = connected ? t('sidebar.connected') : waiting ? t('sidebar.reconnecting') : t('sidebar.offline');
  const address = server?.addresses[0]
    ? `${server.addresses[0]}${server.port ? `:${server.port}` : ''}`
    : t('sidebar.addressUnknown');
  return (
    <div className="rounded-2xl border border-line/70 bg-panel/70 p-3.5">
      <div className={`flex items-center gap-2 text-xs font-semibold ${connected ? 'text-ink' : waiting ? 'text-warning' : 'text-muted'}`}>
        <span
          className={`h-2 w-2 rounded-full ${
            connected ? 'online-dot bg-success' : waiting ? 'animate-pulse bg-warning' : 'bg-muted'
          }`}
        />
        {label}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
        <Wifi size={12} className={connected ? 'text-success' : 'text-muted'} />
        <span className="truncate font-mono text-[11px]">{address}</span>
      </div>
    </div>
  );
}

function ThemeControl({ compact = false }: { compact?: boolean }) {
  const { t } = useT();
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const options: Array<{ value: Theme; icon: LucideIcon; label: string }> = [
    { value: 'dark', icon: Moon, label: t('settings.themeDark') },
    { value: 'light', icon: Sun, label: t('settings.themeLight') },
  ];
  return (
    <div className={`flex items-center rounded-full border border-line/70 bg-panel/60 ${compact ? 'p-0.5' : 'p-1'}`} role="group" aria-label={t('settings.theme')}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => setTheme(option.value)}
          aria-pressed={theme === option.value}
          aria-label={option.label}
          title={option.label}
          className={`flex items-center justify-center rounded-full transition-all duration-200 ${
            compact ? 'h-8 w-8' : 'h-8 w-9'
          } ${
            theme === option.value
              ? 'bg-elevated text-accent shadow-sm'
              : 'text-muted/70 hover:text-ink'
          }`}
        >
          <option.icon size={15} />
        </button>
      ))}
    </div>
  );
}

function LanguageControl({ full = false }: { full?: boolean }) {
  const { t } = useT();
  const language = useAppStore((state) => state.language);
  const setLanguage = useAppStore((state) => state.setLanguage);
  return (
    <div
      className={`relative flex items-center rounded-xl border border-line/70 bg-panel/60 text-sm font-medium text-ink ${
        full ? 'w-full justify-between px-3 py-2.5' : 'h-10 px-3'
      }`}
    >
      <Globe size={15} className="pointer-events-none absolute left-3 text-muted" />
      <select
        value={language}
        onChange={(event) => setLanguage(event.target.value === 'zh' ? 'zh' : 'en')}
        aria-label={t('topbar.language')}
        className={`appearance-none bg-transparent pl-6 pr-6 text-[13px] font-semibold text-ink outline-none ${
          full ? 'h-6 w-full' : ''
        }`}
      >
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute right-2.5 text-muted" />
    </div>
  );
}

function GitHubButton({ compact = false }: { compact?: boolean }) {
  const { t } = useT();
  const repo = useAppStore((state) => state.server?.githubRepoUrl ?? null);
  const className = `inline-flex shrink-0 items-center justify-center rounded-full border border-line/70 bg-panel/60 text-muted transition-all duration-200 hover:border-accent/40 hover:text-ink active:scale-95 ${
    compact ? 'h-9 w-9' : 'h-10 w-10'
  }`;
  if (repo) {
    return (
      <a
        href={repo}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        aria-label={t('topbar.github')}
        title={t('topbar.github')}
      >
        <Github size={18} />
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-label={t('topbar.githubPending')}
      title={t('topbar.githubPending')}
      onClick={() => pushI18nToast('github.pendingToast', 'info')}
    >
      <Github size={18} />
    </button>
  );
}

export function AppLayout() {
  const { t } = useT();
  const location = useLocation();
  const theme = useAppStore((state) => state.theme);
  const toggleTheme = useAppStore((state) => state.toggleTheme);
  const wsStatus = useAppStore((state) => state.wsStatus);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  const waiting = wsStatus === 'connecting' || wsStatus === 'reconnecting';

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only z-[100] rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {t('misc.skipToContent')}
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[244px] flex-col border-r border-line/60 bg-surface/85 backdrop-blur-2xl lg:flex">
        <div className="px-5 pb-3 pt-6">
          <Brand />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <NavItems onNavigate={() => undefined} />
        </div>
        <div className="px-3.5 pb-4">
          <ConnectionCard />
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col lg:pl-[244px]">
        {/* Desktop top bar */}
        <header className="sticky top-0 z-30 hidden h-[72px] items-center border-b border-line/40 bg-canvas/75 px-6 backdrop-blur-xl lg:flex xl:px-8">
          <div className="mx-auto flex w-full max-w-[1560px] items-center gap-4">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="group flex h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl border border-line/70 bg-panel/55 px-4 text-left text-sm text-muted/80 transition-all duration-200 hover:border-accent/40 hover:bg-panel/85 xl:max-w-[700px]"
              aria-label={t('search.trigger')}
            >
              <Search size={18} className="shrink-0 text-muted group-hover:text-accent" />
              <span className="min-w-0 flex-1 truncate">{t('topbar.searchPlaceholder')}</span>
              <kbd className="hidden shrink-0 items-center rounded-lg border border-line/80 bg-elevated px-2 py-1 text-[10px] font-semibold text-muted sm:inline-flex">
                {t('topbar.searchShortcut')}
              </kbd>
            </button>
            <div className="ml-auto flex shrink-0 items-center gap-2.5">
              <ThemeControl />
              <LanguageControl />
              <GitHubButton />
            </div>
          </div>
        </header>

        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line/50 bg-canvas/85 px-4 backdrop-blur-xl lg:hidden">
          <Brand compact subtitle={false} />
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-panel/60 text-muted transition-colors hover:text-ink"
              aria-label={t('search.trigger')}
            >
              <Search size={17} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-panel/60 text-muted transition-colors hover:text-ink"
              aria-label={theme === 'dark' ? t('topbar.themeLight') : t('topbar.themeDark')}
            >
              {theme === 'dark' ? <Moon size={17} /> : <Sun size={17} />}
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-panel/60 text-muted transition-colors hover:text-ink"
              aria-label={t('nav.menu')}
            >
              <Menu size={18} />
            </button>
          </div>
        </header>

        {!waiting && wsStatus !== 'connected' && (
          <div className="px-4 pt-3 sm:px-6 xl:px-8">
            <div className="mx-auto flex max-w-[1560px] items-center gap-2 rounded-xl border border-danger/25 bg-danger/[0.07] px-3.5 py-2 text-xs text-danger">
              <WifiOff size={14} />
              {t('topbar.disconnected')}
            </div>
          </div>
        )}
        {waiting && (
          <div className="px-4 pt-3 sm:px-6 xl:px-8">
            <div className="mx-auto flex max-w-[1560px] items-center gap-2 rounded-xl border border-warning/25 bg-warning/[0.07] px-3.5 py-2 text-xs text-warning">
              <Loader2 size={14} className="spin" />
              {t('topbar.reconnecting')}
            </div>
          </div>
        )}

        <main id="main" tabIndex={-1} className="w-full flex-1 px-4 pb-5 pt-5 focus:outline-none sm:px-6 xl:px-8">
          <div key={location.pathname} className="page-enter mx-auto w-full max-w-[1560px]">
            <Outlet />
          </div>
        </main>

        <Footer />
      </div>

      {/* Mobile bottom navigation */}
      <nav
        aria-label={t('nav.primary')}
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line/60 bg-surface/95 backdrop-blur-xl lg:hidden"
      >
        {MOBILE_NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 pt-1.5 text-[10px] font-semibold transition-colors ${
                isActive ? 'text-accent' : 'text-muted'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <item.icon size={20} strokeWidth={isActive ? 2.4 : 2} />
                <span className="max-w-full truncate">{t(item.labelKey)}</span>
              </>
            )}
          </NavLink>
        ))}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className={`flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 pt-1.5 text-[10px] font-semibold transition-colors ${
            drawerOpen ? 'text-accent' : 'text-muted'
          }`}
          aria-label={t('nav.menu')}
        >
          <MoreHorizontal size={20} />
          <span className="max-w-full truncate">{t('nav.more')}</span>
        </button>
      </nav>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[65] lg:hidden">
          <button
            type="button"
            className="fade-in absolute inset-0 cursor-default bg-slate-950/65 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
            aria-label={t('nav.close')}
          />
          <aside className="drawer-in absolute inset-y-0 left-0 flex w-[286px] max-w-[86vw] flex-col border-r border-line/70 bg-surface shadow-2xl">
            <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-5">
              <Brand compact />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="icon-btn h-9 w-9"
                aria-label={t('nav.close')}
              >
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              <NavItems onNavigate={() => setDrawerOpen(false)} />
            </div>
            <div className="space-y-3 border-t border-line/60 p-4">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <LanguageControl full />
                </div>
                <ThemeControl compact />
              </div>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ConnectionCard />
                </div>
                <GitHubButton compact />
              </div>
            </div>
          </aside>
        </div>
      )}

      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
      <IncomingRequestModal />
    </div>
  );
}
