import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileDiff, FolderTree, Globe, LayoutGrid, ListTree, Loader2, SquareTerminal, X, type LucideIcon } from "lucide-react";
import {
  PANEL_DEFAULT_HEIGHT,
  PANEL_DEFAULT_WIDTH,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  panelActions,
  PanelDock,
  PanelRect,
  PanelTool,
  selectPanelOpen,
  useWorkspace,
} from "../../state/workspaceStore";
import { Kbd } from "./panelKit";
import { DockIcon, iconBtnCls, MinimizeIcon, PanelLayoutMenu } from "./PanelLayoutMenu";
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

/* ───────────────────────── alças de redimensionar ───────────────────────── */

type Edge = "left" | "right" | "top";

/**
 * Alça de 1px numa borda: arrastar, setas do teclado, duplo clique volta ao padrão.
 * `value` é a largura (bordas laterais) ou a altura (borda de cima).
 */
const ResizeHandle: React.FC<{
  edge: Edge;
  value: number;
  min: number;
  max: () => number;
  onLive: (v: number | null) => void;
  onCommit: (v: number) => void;
  onReset: () => void;
}> = ({ edge, value, min, max, onLive, onCommit, onReset }) => {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ p: number; v: number } | null>(null);
  const live = useRef(value);
  const vertical = edge !== "top";
  const clamp = (v: number) => Math.min(Math.max(min, max()), Math.max(min, Math.round(v)));
  // Quanto o ponteiro andou "para dentro da conversa" aumenta o painel.
  const delta = (pt: { clientX: number; clientY: number }) => {
    const s = start.current!;
    if (edge === "left") return s.p - pt.clientX;
    if (edge === "right") return pt.clientX - s.p;
    return s.p - pt.clientY;
  };
  const grow = edge === "right" ? "ArrowRight" : edge === "left" ? "ArrowLeft" : "ArrowUp";
  const shrink = edge === "right" ? "ArrowLeft" : edge === "left" ? "ArrowRight" : "ArrowDown";

  return (
    <div
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label="Redimensionar painel"
      aria-valuenow={value}
      aria-valuemin={min}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { p: vertical ? e.clientX : e.clientY, v: value };
        live.current = value;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        live.current = clamp(start.current.v + delta(e));
        onLive(live.current);
      }}
      onPointerUp={() => {
        if (!start.current) return;
        start.current = null;
        setDragging(false);
        onCommit(live.current);
        onLive(null);
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === grow || e.key === shrink) {
          e.preventDefault();
          onCommit(clamp(value + (e.key === grow ? 24 : -24)));
        }
      }}
      className={`group absolute z-10 outline-none ${
        edge === "left"
          ? "-left-[3px] top-0 bottom-0 w-[7px] cursor-col-resize"
          : edge === "right"
            ? "-right-[3px] top-0 bottom-0 w-[7px] cursor-col-resize"
            : "-top-[3px] left-0 right-0 h-[7px] cursor-row-resize"
      }`}
    >
      <span
        className={`absolute transition-colors ${vertical ? "left-[3px] top-0 bottom-0 w-px" : "top-[3px] left-0 right-0 h-px"} ${
          dragging ? "bg-white/40" : "bg-transparent group-hover:bg-white/20 group-focus-visible:bg-white/40"
        }`}
      />
    </div>
  );
};

/* ───────────────────────── cabeçalho e faixa ───────────────────────── */

const tabCls = (active: boolean) =>
  `w-7 h-7 shrink-0 flex items-center justify-center rounded-[6px] cursor-pointer ${
    active ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05]"
  }`;

/** Abas das ferramentas + controles do painel. `extra` substitui os controles (janela própria). */
export const PanelHeader: React.FC<{
  onDragStart?: (e: React.PointerEvent<HTMLDivElement>) => void;
  controls?: React.ReactNode;
  dragRegion?: boolean;
}> = ({ onDragStart, controls, dragRegion }) => {
  const tool = useWorkspace((s) => s.panel.tool);
  const current = PANEL_TOOLS.find((t) => t.id === tool);
  return (
    <div
      className={`h-10 shrink-0 flex items-center gap-0.5 px-1.5 border-b border-[var(--hairline)] select-none ${onDragStart ? "cursor-grab active:cursor-grabbing" : ""}`}
      onPointerDown={(e) => {
        if (onDragStart && !(e.target as HTMLElement).closest("button,[role=menu]")) onDragStart(e);
      }}
      {...(dragRegion ? { "data-tauri-drag-region": true } : {})}
    >
      <div role="tablist" aria-label="Ferramentas" className="flex items-center gap-0.5 min-w-0">
        <button type="button" role="tab" aria-selected={tool === null} title="Ferramentas" aria-label="Menu de ferramentas" onClick={() => panelActions.setTool(null)} className={tabCls(tool === null)}>
          <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.8} />
        </button>
        <span className="w-px h-4 bg-[var(--hairline)] mx-1 shrink-0" aria-hidden="true" />
        {PANEL_TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tool === t.id}
            title={`${t.label} (${t.keys.replace(/ /g, "+")})`}
            aria-label={t.label}
            onClick={() => panelActions.setTool(t.id)}
            className={tabCls(tool === t.id)}
          >
            <t.icon className="w-3.5 h-3.5" strokeWidth={1.8} />
          </button>
        ))}
      </div>
      <span {...(dragRegion ? { "data-tauri-drag-region": true } : {})} className="flex-1 min-w-0 px-2 text-[11.5px] text-[var(--text-muted)] truncate text-right">
        {current?.label}
      </span>
      {controls ?? (
        <>
          <PanelLayoutMenu />
          <button type="button" title="Minimizar" aria-label="Minimizar painel" onClick={panelActions.toggleMinimized} className={iconBtnCls}>
            <MinimizeIcon />
          </button>
          <button type="button" title="Fechar (Ctrl+B)" aria-label="Fechar painel" onClick={panelActions.close} className={iconBtnCls}>
            <X className="w-3.5 h-3.5" />
          </button>
        </>
      )}
    </div>
  );
};

export const PanelBody: React.FC = () => {
  const tool = useWorkspace((s) => s.panel.tool);
  return (
    <div className="flex-1 min-h-0" role="tabpanel">
      {tool ? <ToolBody tool={tool} /> : <WorkspaceLauncher />}
    </div>
  );
};

/** Painel minimizado: faixa de ícones na mesma borda. Um clique restaura (já na ferramenta). */
const PanelRail: React.FC<{ dock: PanelDock; float: PanelRect | null }> = ({ dock, float }) => {
  const tool = useWorkspace((s) => s.panel.tool);
  const horizontal = dock === "bottom" || dock === "float";
  const restore = (t?: PanelTool) => {
    if (t) panelActions.setTool(t);
    panelActions.toggleMinimized();
  };
  const box =
    dock === "right"
      ? "h-full w-11 border-l flex-col py-1.5"
      : dock === "left"
        ? "h-full w-11 border-r flex-col py-1.5"
        : dock === "bottom"
          ? "w-full h-10 border-t px-1.5"
          : "absolute z-40 h-10 px-1.5 rounded-[10px] border shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)]";
  return (
    <div
      role="toolbar"
      aria-label="Workspace minimizado"
      aria-orientation={horizontal ? "horizontal" : "vertical"}
      style={dock === "float" && float ? { left: `clamp(0px, ${float.x}px, calc(100% - 260px))`, top: `clamp(0px, ${float.y}px, calc(100% - 40px))` } : undefined}
      className={`shrink-0 flex items-center gap-1 bg-[#0f0f10] border-[var(--hairline)] animate-fade-in ${box}`}
    >
      <button type="button" title="Restaurar painel" aria-label="Restaurar painel" onClick={() => restore()} className={iconBtnCls}>
        <DockIcon dock={dock} className="w-3.5 h-3.5" />
      </button>
      <span className={horizontal ? "w-px h-4 bg-[var(--hairline)] mx-0.5" : "h-px w-4 bg-[var(--hairline)] my-0.5"} aria-hidden="true" />
      {PANEL_TOOLS.map((t) => (
        <button key={t.id} type="button" title={t.label} aria-label={t.label} onClick={() => restore(t.id)} className={tabCls(tool === t.id)}>
          <t.icon className="w-3.5 h-3.5" strokeWidth={1.8} />
        </button>
      ))}
      <span className="flex-1" />
      <button type="button" title="Fechar (Ctrl+B)" aria-label="Fechar painel" onClick={panelActions.close} className={iconBtnCls}>
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

/* ───────────────────────── painel ───────────────────────── */

const FLOAT_DEFAULT = { width: 460, height: 560 };
/** A conversa nunca fica mais estreita que isso ao lado do painel. */
const CHAT_MIN_WIDTH = 380;

/**
 * Painel de workspace nos dois modos. Fica fechado no Chat até o usuário pedir; no Work abre
 * sozinho em eventos relevantes (ver usePanelAutoOpen). Posições: direita/esquerda (divide o
 * espaço com a conversa, que nunca fica com menos de 380px; sem esse espaço na área principal vira gaveta),
 * embaixo, flutuante, expandido (ocupa a área toda), minimizado (faixa de ícones) ou numa
 * janela própria (services/panelWindow).
 */
export const WorkspaceDrawer: React.FC = () => {
  const open = useWorkspace(selectPanelOpen);
  const { dock, width, height, float, expanded, minimized, detached } = useWorkspace(
    (s) => ({
      dock: s.panel.dock,
      width: s.panel.width,
      height: s.panel.height,
      float: s.panel.float,
      expanded: s.panel.expanded,
      minimized: s.panel.minimized,
      detached: s.panel.detached,
    })
  );
  const [live, setLive] = useState<number | null>(null);
  const [liveFloat, setLiveFloat] = useState<PanelRect | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Largura da área principal (conversa + painel). A tela inteira não serve: a barra lateral
  // come parte dela, e com a janela no mínimo a conversa ficaria abaixo de 380px.
  const [areaWidth, setAreaWidth] = useState(Infinity);
  const sideDocked = open && !detached && !minimized && !expanded && (dock === "right" || dock === "left");
  useLayoutEffect(() => {
    const parent = sideDocked ? boxRef.current?.parentElement : null;
    if (!parent) return;
    setAreaWidth(parent.clientWidth);
    const ro = new ResizeObserver(() => setAreaWidth(parent.clientWidth));
    ro.observe(parent);
    return () => ro.disconnect();
  }, [sideDocked]);

  // Primeira vez flutuante: canto superior direito da área da conversa.
  useLayoutEffect(() => {
    if (!open || detached || dock !== "float" || float) return;
    const parent = boxRef.current?.parentElement;
    if (!parent) return;
    const r = parent.getBoundingClientRect();
    panelActions.setFloat({
      x: Math.max(0, r.width - FLOAT_DEFAULT.width - 16),
      y: 16,
      width: Math.min(FLOAT_DEFAULT.width, r.width - 32),
      height: Math.min(FLOAT_DEFAULT.height, r.height - 32),
    });
  }, [open, detached, dock, float]);

  if (!open || detached) return null;
  if (minimized) return <PanelRail dock={dock} float={float} />;

  const content = (
    <aside aria-label="Workspace" className="h-full flex flex-col text-[var(--text-primary)]">
      <PanelHeader onDragStart={dock === "float" && !expanded ? (e) => startFloatDrag(e, "move") : undefined} />
      <PanelBody />
    </aside>
  );

  /** Arrastar o flutuante (pelo cabeçalho) ou redimensionar (pelo canto). */
  function startFloatDrag(e: React.PointerEvent, kind: "move" | "resize") {
    const parent = boxRef.current?.parentElement;
    if (!parent || !float) return;
    e.preventDefault();
    const bounds = parent.getBoundingClientRect();
    const origin = { x: e.clientX, y: e.clientY, rect: { ...float } };
    let latest = origin.rect;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - origin.x;
      const dy = ev.clientY - origin.y;
      latest =
        kind === "move"
          ? {
              ...origin.rect,
              x: Math.min(Math.max(0, origin.rect.x + dx), bounds.width - origin.rect.width),
              y: Math.min(Math.max(0, origin.rect.y + dy), bounds.height - 40),
            }
          : {
              ...origin.rect,
              width: Math.min(Math.max(PANEL_MIN_WIDTH, origin.rect.width + dx), bounds.width - origin.rect.x),
              height: Math.min(Math.max(PANEL_MIN_HEIGHT, origin.rect.height + dy), bounds.height - origin.rect.y),
            };
      setLiveFloat(latest);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      panelActions.setFloat(latest);
      setLiveFloat(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  if (expanded) {
    return (
      <div ref={boxRef} className="flex-1 min-w-0 min-h-0 h-full bg-[#0f0f10] animate-fade-in">
        {content}
      </div>
    );
  }

  if (dock === "bottom") {
    const h = live ?? height;
    return (
      <div
        ref={boxRef}
        style={{ "--panel-h": `${h}px` } as React.CSSProperties}
        className="relative shrink-0 w-full h-[min(var(--panel-h),calc(100%_-_160px))] border-t border-[var(--hairline)] bg-[#0f0f10] animate-fade-in"
      >
        <ResizeHandle
          edge="top"
          value={h}
          min={PANEL_MIN_HEIGHT}
          max={() => Math.round(window.innerHeight * 0.75)}
          onLive={setLive}
          onCommit={panelActions.setHeight}
          onReset={() => panelActions.setHeight(PANEL_DEFAULT_HEIGHT)}
        />
        {content}
      </div>
    );
  }

  if (dock === "float") {
    const r = liveFloat ?? float;
    if (!r) return <div ref={boxRef} className="hidden" />;
    return (
      <div
        ref={boxRef}
        style={{
          left: `clamp(0px, ${r.x}px, calc(100% - ${Math.min(r.width, 320)}px))`,
          top: `clamp(0px, ${r.y}px, calc(100% - 40px))`,
          width: `min(${r.width}px, calc(100% - 16px))`,
          height: `min(${r.height}px, calc(100% - 16px))`,
        }}
        className="absolute z-40 rounded-[10px] border border-[var(--hairline-strong)] bg-[#0f0f10] overflow-hidden shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)] animate-fade-in"
      >
        {content}
        <div
          role="separator"
          aria-label="Redimensionar painel"
          onPointerDown={(e) => startFloatDrag(e, "resize")}
          className="absolute right-0 bottom-0 w-3.5 h-3.5 cursor-nwse-resize z-10"
        >
          <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 text-[var(--text-dim)]" aria-hidden="true">
            <path d="M12 6 6 12M12 10l-2 2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </div>
      </div>
    );
  }

  // Direita ou esquerda: divide o espaço enquanto sobram 380px para a conversa; senão vira gaveta sobreposta.
  const w = live ?? width;
  const left = dock === "left";
  const overlay = areaWidth < PANEL_MIN_WIDTH + CHAT_MIN_WIDTH;
  return (
    <div
      ref={boxRef}
      style={{ "--panel-w": `${w}px` } as React.CSSProperties}
      data-overlay={overlay || undefined}
      className={`shrink-0 h-full bg-[#0f0f10] animate-fade-in ${left ? "border-r" : "border-l"} border-[var(--hairline)] ${
        overlay
          ? `absolute top-0 bottom-0 z-40 w-[min(var(--panel-w),92%)] ${
              left ? "left-0 shadow-[24px_0_48px_-24px_rgba(0,0,0,0.85)]" : "right-0 shadow-[-24px_0_48px_-24px_rgba(0,0,0,0.85)]"
            }`
          : "relative w-[min(var(--panel-w),calc(100%_-_380px))]"
      }`}
    >
      <ResizeHandle
        edge={left ? "right" : "left"}
        value={w}
        min={PANEL_MIN_WIDTH}
        max={() => Math.round(window.innerWidth * 0.6)}
        onLive={setLive}
        onCommit={panelActions.setWidth}
        onReset={() => panelActions.setWidth(PANEL_DEFAULT_WIDTH)}
      />
      {content}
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

