import React from "react";
import { Keyboard, Minus, PanelRight, Square, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ModeSwitch } from "./ModeSwitch";
import { selectActiveThread, useWorkspace, DEFAULT_THREAD_NAME } from "../../state/workspaceStore";
import { appActions, useApp } from "../../state/appStore";
import { PHASE_LABEL, useWorkPhase } from "../modes/work/workPhase";
import { WorkPhase } from "../../types";

const windowAction = (cmd: string) => () => {
  invoke(cmd).catch(() => {
    /* fora do Tauri (preview no navegador) */
  });
};

const iconBtn =
  "w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer";

const PHASE_DOT: Record<WorkPhase, string> = {
  idle: "bg-zinc-500",
  thinking: "bg-white animate-pulse",
  executing: "bg-sky-300 animate-pulse",
  awaiting_approval: "bg-amber-300 animate-pulse",
};

/** Fase do Work no cabeçalho (idle, thinking, executing, awaiting_approval). */
const WorkStatusPill: React.FC = () => {
  const phase = useWorkPhase();
  return (
    <span
      role="status"
      aria-live="polite"
      className={`h-7 px-2.5 flex items-center gap-1.5 rounded-full border label-mono ${
        phase === "awaiting_approval"
          ? "border-amber-300/30 text-amber-200 bg-amber-300/[0.06]"
          : "border-[var(--hairline)] text-[var(--text-secondary)]"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${PHASE_DOT[phase]}`} />
      {PHASE_LABEL[phase]}
    </span>
  );
};

/** Cabeçalho compartilhado: modo, conversa atual, estado e controles da janela (área de arraste). */
export const Header: React.FC = () => {
  const mode = useWorkspace((s) => s.mode);
  const title = useWorkspace((s) => selectActiveThread(s)?.name || DEFAULT_THREAD_NAME[s.mode]);
  const isStreaming = useWorkspace((s) => s.isStreaming);
  const workPanelOpen = useApp((s) => s.workPanelOpen);

  return (
    <header
      data-tauri-drag-region
      className="h-[52px] flex items-center gap-3 pl-4 pr-2 border-b border-[var(--hairline)] select-none shrink-0 relative z-30 bg-[var(--ink-2)]"
    >
      <ModeSwitch />

      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 flex-1">
        <span data-tauri-drag-region className="text-[var(--text-dim)] shrink-0">/</span>
        <span
          data-tauri-drag-region
          className="text-[13px] font-medium text-[var(--text-primary)] truncate"
          title={title}
        >
          {title}
        </span>
        {mode === "chat" && isStreaming && (
          <span className="flex items-center gap-1.5 shrink-0 label-mono text-[var(--text-secondary)]">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            gerando
          </span>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {mode === "work" && (
          <>
            <WorkStatusPill />
            <button
              type="button"
              onClick={appActions.toggleWorkPanel}
              aria-pressed={workPanelOpen}
              className={`${iconBtn} ${workPanelOpen ? "!text-white bg-white/[0.06]" : ""}`}
              title="Painel de contexto: arquivos, terminal e revisão (Ctrl+B)"
              aria-label="Alternar painel de contexto"
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={appActions.toggleShortcuts}
          className={iconBtn}
          title="Atalhos de teclado (Ctrl+/)"
          aria-label="Atalhos de teclado"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-[var(--hairline-strong)] mx-1.5" />
        <button type="button" onClick={windowAction("minimize_window")} className={`${iconBtn} w-9`} aria-label="Minimizar" title="Minimizar">
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={windowAction("toggle_maximize_window")}
          className={`${iconBtn} w-9`}
          aria-label="Maximizar ou restaurar"
          title="Maximizar"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={windowAction("close_window")}
          className={`${iconBtn} w-9 hover:!bg-[#E5484D]`}
          aria-label="Fechar"
          title="Fechar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
