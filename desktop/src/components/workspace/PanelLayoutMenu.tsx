import React, { useEffect, useRef, useState } from "react";
import { panelActions, PanelDock, useWorkspace } from "../../state/workspaceStore";
import { isPanelWindow, openPanelWindow } from "../../services/panelWindow";
import { toast } from "../../services/toast";

/* ───────────────────────── ícones (SVG próprios) ───────────────────────── */

const Frame: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = "w-4 h-4" }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" className={className} aria-hidden="true">
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" />
    {children}
  </svg>
);

const DOCK_FILL: Record<PanelDock, React.ReactNode> = {
  left: <rect x="3" y="4" width="4.5" height="8" rx="0.75" fill="currentColor" stroke="none" />,
  right: <rect x="8.5" y="4" width="4.5" height="8" rx="0.75" fill="currentColor" stroke="none" />,
  bottom: <rect x="3" y="8.5" width="10" height="3.5" rx="0.75" fill="currentColor" stroke="none" />,
  float: <rect x="6.5" y="5.5" width="5.5" height="4.5" rx="0.75" fill="currentColor" stroke="none" />,
};

export const DockIcon: React.FC<{ dock: PanelDock; className?: string }> = ({ dock, className }) => (
  <Frame className={className}>{DOCK_FILL[dock]}</Frame>
);

/** Painel recolhido numa faixa: moldura com uma barra fina na borda. */
export const MinimizeIcon: React.FC = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="w-3.5 h-3.5" aria-hidden="true" strokeLinecap="round">
    <path d="M3.5 12.5h9" />
  </svg>
);

const ExpandIcon: React.FC<{ restore?: boolean }> = ({ restore }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="w-3.5 h-3.5" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
    {restore ? <path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" /> : <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />}
  </svg>
);

const WindowsIcon: React.FC = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" className="w-3.5 h-3.5" aria-hidden="true">
    <rect x="1.75" y="5.25" width="9" height="8" rx="1.5" />
    <path d="M5.25 5.25V3.75c0-.83.67-1.5 1.5-1.5h6c.83 0 1.5.67 1.5 1.5v5.5c0 .83-.67 1.5-1.5 1.5h-2.5" />
  </svg>
);

export const PinIcon: React.FC<{ active?: boolean }> = ({ active }) => (
  <svg viewBox="0 0 16 16" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" className="w-3.5 h-3.5" aria-hidden="true" strokeLinejoin="round">
    <path d="M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2z" />
    <path d="M8 9.5v4" fill="none" />
  </svg>
);

/* ───────────────────────── menu ───────────────────────── */

const DOCKS: Array<{ dock: PanelDock; label: string }> = [
  { dock: "left", label: "À esquerda" },
  { dock: "right", label: "À direita" },
  { dock: "bottom", label: "Embaixo" },
  { dock: "float", label: "Flutuante" },
];

const rowBtn =
  "w-full h-8 px-2 flex items-center gap-2.5 rounded-[6px] text-[12.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.05] focus-visible:bg-white/[0.05] cursor-pointer";

export const iconBtnCls =
  "w-7 h-7 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05] cursor-pointer";

/** "Layout do painel": posição, expandir e abrir numa janela própria. */
export const PanelLayoutMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dock = useWorkspace((s) => s.panel.dock);
  const expanded = useWorkspace((s) => s.panel.expanded);
  const inPanelWindow = isPanelWindow();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const run = (fn: () => unknown) => {
    setOpen(false);
    fn();
  };

  const onDockKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const btns = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(i + (e.key === "ArrowRight" ? 1 : btns.length - 1)) % btns.length]?.focus();
    e.preventDefault();
  };

  if (inPanelWindow) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${iconBtnCls} ${open ? "!text-white bg-white/[0.06]" : ""}`}
        title="Layout do painel"
        aria-label="Layout do painel"
      >
        <DockIcon dock={dock} className="w-3.5 h-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Layout do painel"
          className="absolute right-0 top-full mt-1.5 w-[236px] p-1.5 rounded-[10px] bg-[#141416] border border-[var(--hairline-strong)] shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)] z-50 animate-fade-in"
        >
          <div className="px-2 pt-1 pb-1.5 text-[11px] text-[var(--text-dim)]">Mover para</div>
          <div className="flex items-center gap-1 px-1 pb-1.5" onKeyDown={onDockKeys}>
            {DOCKS.map((d) => {
              const active = !expanded && dock === d.dock;
              return (
                <button
                  key={d.dock}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  autoFocus={active}
                  title={d.label}
                  aria-label={d.label}
                  onClick={() => run(() => panelActions.setDock(d.dock))}
                  className={`flex-1 h-9 flex items-center justify-center rounded-[7px] border cursor-pointer transition-colors ${
                    active
                      ? "border-[#2a2a2e] bg-white/[0.06] text-white"
                      : "border-transparent text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05]"
                  }`}
                >
                  <DockIcon dock={d.dock} />
                </button>
              );
            })}
          </div>
          <div className="h-px bg-[var(--hairline)] mx-1 my-1" />
          <button type="button" role="menuitem" className={rowBtn} onClick={() => run(panelActions.toggleExpanded)}>
            <ExpandIcon restore={expanded} />
            <span className="flex-1 text-left">{expanded ? "Restaurar" : "Expandir"}</span>
            <kbd className="font-mono text-[10px] text-[var(--text-dim)]">Ctrl+Shift+\</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className={rowBtn}
            onClick={() =>
              run(() =>
                openPanelWindow().catch((err: unknown) => {
                  console.error("[painel]", err);
                  toast("Não foi possível abrir a janela do painel.", { variant: "error" });
                })
              )
            }
          >
            <WindowsIcon />
            <span className="flex-1 text-left">Abrir em nova janela</span>
          </button>
        </div>
      )}
    </div>
  );
};
