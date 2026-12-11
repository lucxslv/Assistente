import React, { useEffect, useRef } from "react";
import { MessageSquare, SquareTerminal, ArrowRight, Plus } from "lucide-react";
import { Mode } from "../../types";
import { useWorkspace } from "../../state/workspaceStore";
import { appActions, useApp } from "../../state/appStore";

const MODES: Array<{ id: Mode; label: string; icon: typeof MessageSquare; kbd: string; hint: string }> = [
  { id: "chat", label: "Chat", icon: MessageSquare, kbd: "Ctrl 1", hint: "Conversa direta" },
  { id: "work", label: "Work", icon: SquareTerminal, kbd: "Ctrl 2", hint: "Execução autônoma" },
];

/**
 * Alternador Chat | Work. Com uma conversa aberta, trocar de modo pergunta se a
 * mesma conversa segue no outro modo (histórico preservado) ou se começa uma nova.
 */
export const ModeSwitch: React.FC = () => {
  const mode = useWorkspace((s) => s.mode);
  const pending = useApp((s) => s.pendingModeChoice);
  const popoverRef = useRef<HTMLDivElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);

  // Foco na primeira opção; fecha ao clicar fora
  useEffect(() => {
    if (!pending) return;
    requestAnimationFrame(() => firstOptionRef.current?.focus());
    const onDown = (e: PointerEvent) => {
      if (!popoverRef.current?.contains(e.target as Node)) appActions.resolveModeChoice(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pending]);

  const target = MODES.find((m) => m.id === pending);
  const activeIndex = MODES.findIndex((m) => m.id === mode);

  return (
    <div className="relative" data-no-drag>
      <div
        role="tablist"
        aria-label="Modo de trabalho"
        className="relative flex p-[3px] rounded-[10px] bg-black/40 border border-[var(--hairline)]"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            appActions.requestMode(mode === "chat" ? "work" : "chat");
          }
        }}
      >
        {/* Indicador deslizante (micro-interação da troca) */}
        <span
          aria-hidden="true"
          className="absolute top-[3px] bottom-[3px] w-[calc(50%-3px)] rounded-[7px] bg-[var(--ink-4)] border border-[var(--hairline-strong)] transition-transform duration-200 ease-out motion-reduce:transition-none"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {MODES.map((m) => {
          const Icon = m.icon;
          const selected = m.id === mode;
          return (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => appActions.requestMode(m.id)}
              title={`${m.label} — ${m.hint} (${m.kbd})`}
              className={`relative z-[1] h-7 w-[76px] flex items-center justify-center gap-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer ${
                selected ? "text-white" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.9} />
              {m.label}
            </button>
          );
        })}
      </div>

      {target && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={`Mudar para ${target.label}`}
          className="absolute left-0 top-[calc(100%+8px)] z-50 w-[300px] p-1.5 rounded-[12px] bg-[var(--ink-3)] border border-[var(--hairline-strong)] shadow-[0_18px_50px_-12px_rgba(0,0,0,0.9)] animate-pop"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              appActions.resolveModeChoice(null);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const items = Array.from(popoverRef.current?.querySelectorAll<HTMLButtonElement>("button") || []);
              const i = items.indexOf(document.activeElement as HTMLButtonElement);
              items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
            }
          }}
        >
          <div className="px-2.5 pt-1.5 pb-2 label-mono text-[var(--text-dim)]">Mudar para {target.label}</div>
          <button
            ref={firstOptionRef}
            type="button"
            onClick={() => appActions.resolveModeChoice("continue")}
            className="w-full flex items-start gap-2.5 p-2.5 rounded-[9px] text-left hover:bg-white/[0.05] focus:bg-white/[0.05] outline-none cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5 mt-0.5 text-[var(--text-secondary)] shrink-0" />
            <span>
              <span className="block text-[12.5px] text-white">Continuar esta conversa no {target.label}</span>
              <span className="block text-[11.5px] text-[var(--text-muted)] mt-0.5">
                {target.id === "work"
                  ? "Mesmo histórico, agora com execução e aprovação de ações."
                  : "Mesmo histórico, só com o fluxo de mensagens."}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => appActions.resolveModeChoice("new")}
            className="w-full flex items-start gap-2.5 p-2.5 rounded-[9px] text-left hover:bg-white/[0.05] focus:bg-white/[0.05] outline-none cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 mt-0.5 text-[var(--text-secondary)] shrink-0" />
            <span>
              <span className="block text-[12.5px] text-white">
                {target.id === "work" ? "Nova sessão Work" : "Nova conversa no Chat"}
              </span>
              <span className="block text-[11.5px] text-[var(--text-muted)] mt-0.5">
                A conversa atual continua no histórico.
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
