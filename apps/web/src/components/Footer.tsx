import { APP_VERSION } from '@lanshare/shared';
import { useAppStore, pushI18nToast } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { TranslationKey } from '../i18n';

export function Footer() {
  const { t } = useT();
  const server = useAppStore((state) => state.server);
  const repo = server?.githubRepoUrl ?? null;

  const links: Array<{ labelKey: TranslationKey; href: string | null }> = [
    { labelKey: 'footer.docs', href: repo ? `${repo}/tree/main/docs` : null },
    { labelKey: 'footer.issues', href: repo ? `${repo}/issues` : null },
    { labelKey: 'footer.support', href: repo ? `${repo}/blob/main/docs/SUPPORT.md` : null },
  ];

  return (
    <footer className="mt-auto border-t border-line/50 px-4 pb-28 pt-4 sm:px-6 lg:pb-4 xl:px-8">
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 text-xs text-muted lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold text-ink">{t('misc.version', { version: APP_VERSION })}</span>
          <span className="hidden h-3 w-px bg-line sm:inline-block" />
          <span>{t('footer.tagline')}</span>
        </div>
        <div className="hidden text-[13px] font-medium tracking-wide text-muted/90 md:block">{t('footer.slogan')}</div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {links.map((link) =>
            link.href ? (
              <a
                key={link.labelKey}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-muted transition-colors hover:text-accent"
              >
                {t(link.labelKey)}
              </a>
            ) : (
              <button
                key={link.labelKey}
                type="button"
                onClick={() => pushI18nToast('github.pendingToast', 'info')}
                title={t('footer.pending')}
                className="cursor-not-allowed font-medium text-muted/55 transition-colors hover:text-muted"
              >
                {t(link.labelKey)}
              </button>
            ),
          )}
        </div>
      </div>
    </footer>
  );
}
