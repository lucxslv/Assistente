import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../utils/cn';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal acessível.
 * - Mobile: bottom-sheet ancorado no rodapé (respeita safe-area), sem empurrar o layout.
 * - Desktop: diálogo centralizado.
 * - Foco preso dentro do diálogo enquanto aberto e devolvido ao elemento de origem ao fechar.
 */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  maxWidth = 'md',
  className,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Foca o primeiro campo (ou o diálogo) sem rolar a página.
    const raf = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const preferred = dialog.querySelector<HTMLElement>('[autofocus], input, textarea');
      (preferred || dialog).focus({ preventScroll: true });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', handleKeyDown, true);
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const maxWidths = {
    sm: 'sm:max-w-sm',
    md: 'sm:max-w-md',
    lg: 'sm:max-w-lg',
    xl: 'sm:max-w-xl',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in overscroll-contain">
      <div className="fixed inset-0 -z-10" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'w-full max-h-[calc(var(--app-height,100dvh)-24px)] bg-[#161618] border border-white/[0.08] shadow-2xl overflow-hidden flex flex-col',
          'rounded-t-[20px] sm:rounded-[18px] animate-sheet-up sm:animate-slide-up',
          'pb-[env(safe-area-inset-bottom,0px)] sm:pb-0',
          maxWidths[maxWidth],
          className
        )}
      >
        {/* Alça do bottom-sheet (somente mobile) */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-white/15" />
        </div>
        {(title || description) && (
          <div className="flex items-start justify-between gap-3 px-5 pt-2 sm:pt-4 pb-3 border-b border-white/[0.06] shrink-0">
            <div className="min-w-0 pt-1.5">
              {title && (
                <h3 id={titleId} className="text-base font-semibold text-[#F3F4F6] leading-tight">
                  {title}
                </h3>
              )}
              {description && (
                <p id={descId} className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="tap -mr-2 w-9 h-9 shrink-0 flex items-center justify-center rounded-[10px] text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.06] transition-colors cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="p-5 overflow-y-auto min-h-0">{children}</div>
      </div>
    </div>
  );
};
