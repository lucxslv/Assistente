import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { dismissToast, subscribeToasts, ToastItem } from "../../services/toast";

/** Toasts fixos no canto inferior direito: fora do fluxo do layout (sem layout shift). */
export const Toaster: React.FC = () => {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => subscribeToasts(setItems), []);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-5 right-5 z-[80] flex flex-col items-end gap-2"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role={t.variant === "error" ? "alert" : "status"}
          className="pointer-events-auto flex items-center gap-3 min-w-[260px] max-w-[420px] pl-3 pr-1.5 py-1.5 rounded-[12px] bg-[var(--ink-3)]/95 backdrop-blur-md border border-[var(--hairline-strong)] shadow-[0_18px_48px_-12px_rgba(0,0,0,0.7)] text-[12.5px] text-[var(--text-primary)] animate-pop"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              t.variant === "error"
                ? "bg-[var(--danger)]"
                : t.variant === "success"
                ? "bg-[var(--success)]"
                : "bg-[var(--signal)]"
            }`}
          />
          <span className="flex-1 min-w-0 py-1.5 leading-snug">{t.message}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action?.onClick();
                dismissToast(t.id);
              }}
              className="shrink-0 h-7 px-2.5 rounded-[8px] bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white transition-colors cursor-pointer"
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="shrink-0 w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            aria-label="Fechar notificação"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
