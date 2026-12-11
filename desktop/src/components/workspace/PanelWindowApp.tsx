import React, { useEffect, useState } from "react";
import { Minus, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { selectActiveThread, useWorkspace, DEFAULT_THREAD_NAME } from "../../state/workspaceStore";
import { startPanelClient } from "../../services/panelWindow";
import { Toaster } from "../ui/Toaster";
import { PanelBody, PanelHeader } from "./WorkspaceDrawer";
import { iconBtnCls, PinIcon } from "./PanelLayoutMenu";

const PIN_KEY = "charlie_panel_window_pinned";

const windowCmd = (cmd: string) => () => {
  invoke(cmd).catch(() => {});
};

/**
 * Janela própria do painel ("Abrir em nova janela"). Mostra a conversa aberta na janela
 * principal, espelhada por eventos; fechar devolve o painel ao app.
 */
export const PanelWindowApp: React.FC = () => {
  const title = useWorkspace((s) => selectActiveThread(s)?.name || DEFAULT_THREAD_NAME[s.mode]);
  const [pinned, setPinned] = useState(() => localStorage.getItem(PIN_KEY) === "true");

  useEffect(() => startPanelClient(), []);

  useEffect(() => {
    localStorage.setItem(PIN_KEY, String(pinned));
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setAlwaysOnTop(pinned))
      .catch(() => {});
  }, [pinned]);

  useEffect(() => {
    document.title = `Workspace · ${title}`;
  }, [title]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0f0f10] text-[var(--text-primary)] font-sans">
      <div data-tauri-drag-region className="h-7 shrink-0 flex items-center px-3 border-b border-[var(--hairline)] select-none">
        <span data-tauri-drag-region className="text-[11px] text-[var(--text-dim)] truncate">
          Workspace · <span className="text-[var(--text-secondary)]">{title}</span>
        </span>
      </div>
      <PanelHeader
        dragRegion
        controls={
          <>
            <button
              type="button"
              onClick={() => setPinned((v) => !v)}
              aria-pressed={pinned}
              title={pinned ? "Deixar de ficar sempre no topo" : "Sempre no topo"}
              aria-label="Sempre no topo"
              className={`${iconBtnCls} ${pinned ? "!text-white bg-white/[0.06]" : ""}`}
            >
              <PinIcon active={pinned} />
            </button>
            <button type="button" onClick={windowCmd("minimize_window")} title="Minimizar janela" aria-label="Minimizar janela" className={iconBtnCls}>
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={windowCmd("close_window")}
              title="Devolver ao app"
              aria-label="Fechar e devolver o painel ao app"
              className={`${iconBtnCls} hover:!bg-[#E5484D] hover:!text-white`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />
      <PanelBody />
      <Toaster />
    </div>
  );
};
