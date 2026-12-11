import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { FileDiff, FolderTree, Globe, LayoutGrid, ListTree, Loader2, SquareTerminal, X, type LucideIcon } from "lucide-react";
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MIN_WIDTH,
  panelActions,
  PanelTool,
  selectPanelOpen,
  useWorkspace,
} from "../../state/workspaceStore";
import { Kbd } from "./panelKit";
import { DiffViewerPanel } from "./DiffViewerPanel";
import { FileExplorerPanel } from "./FileExplorerPanel";
import { TaskHistoryPanel } from "./TaskHistoryPanel";
import { PreviewPanel } from "./PreviewPanel";

// O xterm é pesado: só carrega quando o terminal é aberto.
const TerminalPanel = lazy(() => import("./TerminalPanel").then((m) => ({ default: m.TerminalPanel })));

export const PANEL_TOOLS: Array<{ id: PanelTool; label: string; icon: LucideIcon; keys: string }> = [
  { id: "changes", label: "Alterações", icon: FileDiff, keys: "Ctrl Shift D" },
  { id: "terminal", label: "Terminal", icon: SquareTerminal, keys: "Ctrl `" },
  { id: "files", label: "Arquivos", icon: FolderTree, keys: "Ctrl Shift F" },
  { id: "preview", label: "Preview / Web", icon: Globe, keys: "Ctrl Shift B" },
  { id: "tasks", label: "Execuções", icon: ListTree, keys: "Ctrl Shift E" },
];

/** Menu de ferramentas: o estado inicial do painel, sem telas vazias. */
export const WorkspaceLauncher: React.FC = () => (
  <nav aria-label="Ferramentas do workspace" className="h-full flex items-center justify-center px-6">
    <ul className="w-full max-w-[260px]">
      {PANEL_TOOLS.map((t, i) => (
        <li key={t.id}>
          <button
            type="button"
            autoFocus={i === 0}
            onClick={() => panelActions.setTool(t.id)}
            className="group w-full h-9 flex items-center gap-3 px-2.5 rounded-[8px] text-left hover:bg-white/[0.05] focus-visible:bg-white/[0.05] cursor-pointer"
          >
            <t.icon className="w-4 h-4 text-[var(--text-muted)] group-hover:text-white shrink-0" strokeWidth={1.7} />
            <span className="flex-1 text-[13px] text-[var(--text-secondary)] group-hover:text-white">{t.label}</span>
            <Kbd>{t.keys}</Kbd>
          </button>
        </li>
      ))}
    </ul>
  </nav>
);

const ToolBody: React.FC<{ tool: PanelTool }> = ({ tool }) => {
  switch (tool) {
    case "changes":
      return <DiffViewerPanel />;
    case "terminal":
      return (
        <Suspense fallback={<Loader2 className="m-4 w-3.5 h-3.5 animate-spin text-[var(--text-dim)]" />}>
          <TerminalPanel />
        </Suspense>
      );
    case "files":
      return <FileExplorerPanel />;
    case "preview":
      return <PreviewPanel />;
    case "tasks":
      return <TaskHistoryPanel />;
  }
};

/** Alça de 1px na borda esquerda: arrastar, setas do teclado, duplo clique volta ao padrão. */
const ResizeHandle: React.FC<{ width: number; onLive: (w: number | null) => void }> = ({ width, onLive }) => {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  const live = useRef(width);

  const clamp = (w: number) => Math.min(Math.max(PANEL_MIN_WIDTH, Math.round(window.innerWidth * 0.6)), Math.max(PANEL_MIN_WIDTH, w));

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Redimensionar painel"
      aria-valuenow={width}
      aria-valuemin={PANEL_MIN_WIDTH}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        live.current = width;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        live.current = clamp(start.current.w + (start.current.x - e.clientX));
        onLive(live.current);
      }}
      onPointerUp={() => {
        if (!start.current) return;
        start.current = null;
        setDragging(false);
        panelActions.setWidth(live.current);
        onLive(null);
      }}
      onDoubleClick={() => panelActions.setWidth(PANEL_DEFAULT_WIDTH)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          panelActions.setWidth(width + (e.key === "ArrowLeft" ? 24 : -24));
        }
      }}
      className="group absolute -left-[3px] top-0 bottom-0 w-[7px] z-10 cursor-col-resize outline-none"
    >
      <span
        className={`absolute left-[3px] top-0 bottom-0 w-px transition-colors ${
          dragging ? "bg-white/40" : "bg-transparent group-hover:bg-white/20 group-focus-visible:bg-white/40"
        }`}
      />
    </div>
  );
};

/**
 * Painel direito do workspace, nos dois modos. Fica fechado no Chat até o usuário pedir;
 * no Work abre sozinho em eventos relevantes (ver usePanelAutoOpen). Abaixo de 1280px vira
 * gaveta sobreposta.
 */
export const WorkspaceDrawer: React.FC = () => {
  const open = useWorkspace(selectPanelOpen);
  const tool = useWorkspace((s) => s.panel.tool);
  const width = useWorkspace((s) => s.panel.width);
  const [liveWidth, setLiveWidth] = useState<number | null>(null);

  if (!open) return null;
  const w = liveWidth ?? width;
  const current = PANEL_TOOLS.find((t) => t.id === tool);

  return (
    <div
      style={{ width: `min(${w}px, 92%)` }}
      className="shrink-0 h-full border-l border-[var(--hairline)] bg-[#0f0f10] absolute right-0 top-0 bottom-0 z-40 shadow-[-24px_0_48px_-24px_rgba(0,0,0,0.85)] xl:relative xl:z-auto xl:shadow-none animate-fade-in"
    >
      <ResizeHandle width={w} onLive={setLiveWidth} />
      <aside aria-label="Workspace" className="h-full flex flex-col text-[var(--text-primary)]">
        <div className="h-10 shrink-0 flex items-center gap-0.5 px-1.5 border-b border-[var(--hairline)]" role="tablist" aria-label="Ferramentas">
          <button
            type="button"
            role="tab"
            aria-selected={tool === null}
            title="Ferramentas"
            aria-label="Menu de ferramentas"
            onClick={() => panelActions.setTool(null)}
            className={`w-7 h-7 flex items-center justify-center rounded-[6px] cursor-pointer ${
              tool === null ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05]"
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.8} />
          </button>
          <span className="w-px h-4 bg-[var(--hairline)] mx-1" aria-hidden="true" />
          {PANEL_TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tool === t.id}
              title={`${t.label} (${t.keys.replace(/ /g, "+")})`}
              aria-label={t.label}
              onClick={() => panelActions.setTool(t.id)}
              className={`w-7 h-7 flex items-center justify-center rounded-[6px] cursor-pointer ${
                tool === t.id ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05]"
              }`}
            >
              <t.icon className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>
          ))}
          <span className="flex-1 px-2 text-[11.5px] text-[var(--text-muted)] truncate text-right">{current?.label}</span>
          <button
            type="button"
            title="Fechar (Ctrl+B)"
            aria-label="Fechar painel"
            onClick={panelActions.close}
            className="w-7 h-7 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex-1 min-h-0" role="tabpanel">
          {tool ? <ToolBody tool={tool} /> : <WorkspaceLauncher />}
        </div>
      </aside>
    </div>
  );
};

/**
 * Abre o painel sozinho no Work quando surge um diff ou uma aprovação pendente,
 * respeitando quem fechou o painel na conversa (panelActions.autoOpen).
 */
export function usePanelAutoOpen() {
  const signal = useWorkspace(
    (s) => {
      if (s.mode !== "work") return { pending: 0, edits: 0, thread: s.activeThreadId };
      let pending = 0;
      let edits = 0;
      for (const m of s.messages) {
        for (const t of m.tools || []) {
          if (t.permission?.state === "pending") pending++;
          if (t.status === "completed" && /(edit|patch|replace|write|create_file|save_file|apply_diff)/i.test(t.name)) edits++;
        }
      }
      return { pending, edits, thread: s.activeThreadId };
    },
    (a, b) => a.pending === b.pending && a.edits === b.edits && a.thread === b.thread
  );
  const prev = useRef(signal);

  useEffect(() => {
    const before = prev.current;
    prev.current = signal;
    if (before.thread !== signal.thread) return; // trocou de conversa: não é evento novo
    if (signal.pending > before.pending) {
      import("./TerminalPanel").then((m) => m.setTerminalMode("line"));
      panelActions.autoOpen("terminal");
    } else if (signal.edits > before.edits) {
      panelActions.autoOpen("changes");
    }
  }, [signal]);
}

