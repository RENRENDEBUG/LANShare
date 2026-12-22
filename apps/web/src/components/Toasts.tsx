import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../stores/app-store';
import { useT } from '../hooks/useT';
import type { AppToast } from '../types';

const TONE_STYLES: Record<AppToast['tone'], { ring: string; icon: typeof Info; iconClass: string }> = {
  info: { ring: 'border-accent/25', icon: Info, iconClass: 'text-accent' },
  success: { ring: 'border-success/30', icon: CheckCircle2, iconClass: 'text-success' },
  warning: { ring: 'border-warning/30', icon: AlertTriangle, iconClass: 'text-warning' },
  error: { ring: 'border-danger/30', icon: AlertCircle, iconClass: 'text-danger' },
};

export function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  const dismiss = useAppStore((state) => state.dismissToast);
  const { t } = useT();

  return (
    <div
      className="pointer-events-none fixed bottom-24 right-4 z-[90] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5 lg:bottom-6 lg:right-6"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const style = TONE_STYLES[toast.tone];
        const Icon = style.icon;
        return (
          <div
            key={toast.id}
            role="status"
            className={`pop-in pointer-events-auto flex items-start gap-3 rounded-2xl border ${style.ring} bg-panel/95 p-3.5 shadow-card backdrop-blur-xl`}
          >
            <Icon size={18} className={`mt-0.5 shrink-0 ${style.iconClass}`} />
            <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-ink">
              {t(toast.messageKey, toast.params)}
            </p>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="shrink-0 rounded-md p-0.5 text-muted transition-colors hover:text-ink"
              aria-label={t('common.close')}
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
