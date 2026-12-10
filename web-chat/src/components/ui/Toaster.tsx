import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { dismissToast, subscribeToasts, ToastItem } from '../../utils/toast';

/**
 * Toasts em camada fixa (position: fixed), fora do fluxo do layout:
 * aparecem/somem sem empurrar nenhum elemento (CLS zero).
 * No mobile ficam centralizados acima do composer; no desktop, canto inferior direito.
 */
export const Toaster: React.FC = () => {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setItems), []);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-3 bottom-[calc(env(safe-area-inset-bottom,0px)+104px)] md:inset-x-auto md:right-6 md:bottom-6 md:items-end md:px-0"
    >
      {items.map((t) => {
        const Icon = t.variant === 'success' ? CheckCircle2 : t.variant === 'error' ? AlertCircle : Info;
        return (
          <div
            key={t.id}
            role={t.variant === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto w-full max-w-[420px] md:w-auto md:min-w-[280px] flex items-center gap-3 pl-3.5 pr-1.5 py-1.5 rounded-[14px] bg-[#1E1E20]/95 backdrop-blur-md border border-white/[0.08] shadow-card text-[13px] text-white animate-slide-up"
          >
            <Icon
              className={`w-4 h-4 shrink-0 ${
                t.variant === 'success' ? 'text-emerald-400' : t.variant === 'error' ? 'text-red-400' : 'text-white/50'
              }`}
            />
            <span className="flex-1 min-w-0 py-2 leading-snug">{t.message}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  t.action?.onClick();
                  dismissToast(t.id);
                }}
                className="shrink-0 min-h-[36px] px-3 rounded-[10px] bg-white text-black text-[12px] font-semibold hover:bg-white/90 active:scale-[0.97] transition cursor-pointer"
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="shrink-0 w-9 h-9 rounded-[10px] flex items-center justify-center text-white/40 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              aria-label="Fechar notificação"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
