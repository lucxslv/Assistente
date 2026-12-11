import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Command,
  Keyboard,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Smartphone,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { Mode, Thread } from "../../types";
import { threadMode, useWorkspace, workspace } from "../../state/workspaceStore";
import { appActions, useApp } from "../../state/appStore";

type Filter = "all" | Mode;

const clampPct = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

const groupThreads = (threads: Thread[]) => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: Array<{ title: string; from: number; threads: Thread[] }> = [
    { title: "Hoje", from: today, threads: [] },
    { title: "Ontem", from: today - 86400000, threads: [] },
    { title: "Últimos 7 dias", from: today - 7 * 86400000, threads: [] },
    { title: "Anteriores", from: -Infinity, threads: [] },
  ];
  threads.forEach((t) => {
    const raw = t.updatedAt || t.createdAt;
    const ts = raw ? new Date(raw).getTime() : now.getTime();
    (buckets.find((b) => ts >= b.from) || buckets[3]).threads.push(t);
  });
  return buckets.filter((b) => b.threads.length > 0);
};

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "chat", label: "Chat" },
  { id: "work", label: "Work" },
];

const ModeIcon: React.FC<{ mode: Mode; className?: string }> = ({ mode, className }) =>
  mode === "work" ? (
    <SquareTerminal className={className} strokeWidth={1.8} aria-label="Work" />
  ) : (
    <MessageSquare className={className} strokeWidth={1.8} aria-label="Chat" />
  );

// ---------------------------------------------------------------------------
// Status e telemetria (lêem só o que precisam do appStore)
// ---------------------------------------------------------------------------
const BrandStatus: React.FC = () => {
  const { isConnected, status, tool } = useApp((s) => ({
    isConnected: s.isConnected,
    status: s.systemStatus?.status,
    tool: s.systemStatus?.active_tool,
  }));
  const busy = isConnected && ["executing_tool", "thinking", "speaking"].includes(status || "");
  const text = !isConnected
    ? "offline"
    : status === "executing_tool"
    ? tool || "executando"
    : status === "thinking"
    ? "pensando"
    : status === "speaking"
    ? "falando"
    : "online";
  return (
    <div className="flex items-center gap-1.5 mt-1">
      <span className={`w-1.5 h-1.5 rounded-full ${!isConnected ? "bg-zinc-600" : busy ? "bg-white animate-pulse" : "bg-emerald-400"}`} />
      <span className="label-mono text-[var(--text-muted)] truncate max-w-[150px]">{text}</span>
    </div>
  );
};

const Telemetry: React.FC = () => {
  const m = useApp((s) => {
    const host = s.systemStatus?.host;
    const lm = s.localMetrics;
    return {
      cpu: clampPct(lm?.cpu_percent ?? host?.cpu_percent ?? 0),
      ramUsed: (lm?.memory_used_gb ?? (host?.memory_used_mb ?? 0) / 1024).toFixed(1),
      ramTotal: (lm?.memory_total_gb ?? (host?.memory_total_mb ?? 0) / 1024).toFixed(1),
      ram: clampPct(lm?.memory_percent ?? host?.memory_percent ?? 0),
    };
  });
  return (
    <div className="px-4 py-3 border-t border-[var(--hairline)] grid grid-cols-2 gap-3 shrink-0" aria-label="Uso do computador">
      {[
        { label: "CPU", value: `${m.cpu}%`, pct: m.cpu },
        { label: "RAM", value: `${m.ramUsed}/${m.ramTotal}G`, pct: m.ram },
      ].map((x) => (
        <div key={x.label}>
          <div className="flex items-baseline justify-between mb-1.5">
            <span className="label-mono text-[var(--text-dim)]">{x.label}</span>
            <span className="font-mono text-[10.5px] text-[var(--text-secondary)] tabular-nums">{x.value}</span>
          </div>
          <div className="h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-700 ease-out ${
                x.pct > 85 ? "bg-rose-400" : x.pct > 65 ? "bg-amber-300" : "bg-white/50"
              }`}
              style={{ width: `${x.pct}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

const Profile: React.FC = () => {
  const user = useApp((s) => s.user);
  return (
    <div className="px-2 pb-2 pt-1 space-y-0.5 shrink-0">
      <button
        type="button"
        onClick={appActions.openMobilePair}
        className="w-full h-9 px-2.5 flex items-center gap-2.5 rounded-[9px] text-[12.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.035] transition-colors cursor-pointer"
        title="Conectar o app do celular (Ctrl+Shift+M)"
      >
        <Smartphone className="w-3.5 h-3.5" />
        <span className="flex-1 text-left">Parear celular</span>
        <span className="label-mono text-[var(--text-dim)]">QR · PIN</span>
      </button>
      {user && (
        <button
          type="button"
          onClick={() => appActions.openSettings("account")}
          className="group w-full p-1.5 pr-2 flex items-center gap-2.5 rounded-[10px] hover:bg-white/[0.035] transition-colors text-left cursor-pointer"
          title="Perfil e configurações (Ctrl+,)"
        >
          <span className="w-7 h-7 rounded-full bg-[var(--ink-4)] border border-[var(--hairline-strong)] flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
            {user.name.charAt(0).toUpperCase()}
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[12.5px] font-medium text-white truncate">{user.name}</span>
            <span className="block label-mono text-[var(--text-dim)]">configurações</span>
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-dim)] group-hover:text-white transition-colors" />
        </button>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Linha de conversa
// ---------------------------------------------------------------------------
const ThreadRow: React.FC<{
  thread: Thread;
  isActive: boolean;
  onRename: (t: Thread) => void;
}> = React.memo(({ thread: t, isActive, onRename }) => {
  const name = t.name || "Conversa sem título";
  const mode = threadMode(t);
  return (
    <div
      data-thread-row
      role="button"
      tabIndex={0}
      aria-current={isActive ? "true" : undefined}
      onClick={() => workspace.selectThread(t.id)}
      onDoubleClick={() => onRename(t)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          workspace.selectThread(t.id);
        } else if (e.key === "F2") {
          e.preventDefault();
          onRename(t);
        } else if (e.key === "Delete") {
          e.preventDefault();
          workspace.deleteThread(t.id);
        }
      }}
      title={`${name} · ${mode === "work" ? "Work" : "Chat"}\nDuplo clique ou F2 para renomear · Del para excluir`}
      className={`group relative flex items-center gap-2 h-9 pl-3 pr-1.5 rounded-[9px] text-[12.5px] cursor-pointer transition-colors ${
        isActive ? "bg-[var(--ink-3)] text-white" : "text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.035]"
      }`}
    >
      {isActive && <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-white/80" aria-hidden="true" />}
      <ModeIcon mode={mode} className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-[var(--text-secondary)]" : "text-[var(--text-dim)]"}`} />
      <span className="flex-1 truncate pr-1">{name}</span>
      <span className="flex items-center gap-px opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRename(t);
          }}
          className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          title="Renomear (F2)"
          aria-label={`Renomear ${name}`}
        >
          <Pencil className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            workspace.deleteThread(t.id);
          }}
          className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
          title="Excluir (Del) — pode ser desfeito"
          aria-label={`Excluir ${name}`}
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </span>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
export const FOCUS_SEARCH_EVENT = "charlie:focus-thread-search";

/** Histórico único de Chat e Work: cada conversa mostra o seu modo. */
export const Sidebar: React.FC = () => {
  const threads = useWorkspace((s) => s.threads);
  const activeThreadId = useWorkspace((s) => s.activeThreadId);
  const mode = useWorkspace((s) => s.mode);
  const threadsLoaded = useWorkspace((s) => s.threadsLoaded);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Ctrl+F (disparado pelo App) foca a busca
  useEffect(() => {
    const focus = () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener(FOCUS_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus);
  }, []);

  const counts = useMemo(() => {
    const work = threads.filter((t) => threadMode(t) === "work").length;
    return { all: threads.length, work, chat: threads.length - work };
  }, [threads]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return threads.filter(
      (t) =>
        (filter === "all" || threadMode(t) === filter) &&
        (!q || (t.name || "Conversa sem título").toLowerCase().includes(q))
    );
  }, [threads, query, filter]);
  const groups = useMemo(() => groupThreads(filtered), [filtered]);

  const startRename = React.useCallback((t: Thread) => {
    setEditingId(t.id);
    setEditingName(t.name || "Nova conversa");
  }, []);
  const commitRename = (id: string) => {
    const name = editingName.trim();
    const current = threads.find((t) => t.id === id)?.name;
    if (name && name !== current) workspace.renameThread(id, name);
    setEditingId(null);
  };

  const focusRow = (offset: number) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") || []);
    const idx = rows.findIndex((r) => r === document.activeElement);
    rows[Math.max(0, Math.min(rows.length - 1, idx + offset))]?.focus();
  };

  return (
    <aside className="w-[272px] lg:w-[288px] shrink-0 h-full flex flex-col bg-[var(--ink-1)] border-r border-[var(--hairline)] select-none">
      {/* Marca + status (área de arraste) */}
      <div data-tauri-drag-region className="h-[52px] px-4 flex items-center justify-between gap-2 shrink-0">
        <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-[8px] bg-black border border-[var(--hairline-strong)] flex items-center justify-center p-1 shrink-0">
            <img src="/logo.png" alt="" width="20" height="20" className="w-full h-full object-contain" />
          </span>
          <div data-tauri-drag-region className="min-w-0 leading-none">
            <div className="text-[13px] font-semibold tracking-tight text-white">Charlie</div>
            <BrandStatus />
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => appActions.setPaletteOpen(true)}
            className="w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Paleta de comandos (Ctrl+K)"
            aria-label="Paleta de comandos"
          >
            <Command className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => appActions.setShortcutsOpen(true)}
            className="w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Atalhos (Ctrl+/)"
            aria-label="Atalhos de teclado"
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="px-3 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => workspace.startNew(mode)}
          className="w-full h-9 px-3 flex items-center justify-between rounded-[10px] bg-[var(--text-primary)] text-[var(--ink-0)] hover:bg-white transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 text-[12.5px] font-semibold">
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            {mode === "work" ? "Nova sessão Work" : "Nova conversa"}
          </span>
          <kbd className="font-mono text-[10px] text-black/50">Ctrl N</kbd>
        </button>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)] pointer-events-none" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setQuery("");
                e.currentTarget.blur();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.querySelector<HTMLElement>("[data-thread-row]")?.focus();
              } else if (e.key === "Enter" && filtered[0]) {
                workspace.selectThread(filtered[0].id);
              }
            }}
            placeholder="Buscar conversas"
            aria-label="Buscar conversas"
            className="w-full h-9 pl-8 pr-14 rounded-[10px] bg-black/25 border border-[var(--hairline)] focus:border-white/[0.16] text-[12.5px] text-white placeholder:text-[var(--text-dim)] outline-none transition-colors [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
              aria-label="Limpar busca"
            >
              <X className="w-3 h-3" />
            </button>
          ) : (
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[10px] text-[var(--text-dim)] pointer-events-none">
              Ctrl F
            </kbd>
          )}
        </div>

        {/* Filtro por modo */}
        <div role="radiogroup" aria-label="Filtrar por modo" className="flex items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`h-6 px-2 flex items-center gap-1.5 rounded-[6px] text-[11px] transition-colors cursor-pointer ${
                filter === f.id
                  ? "bg-white/[0.08] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-white/[0.03]"
              }`}
            >
              {f.label}
              <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Lista */}
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-y-auto scroll-stable px-2 pt-2 pb-2"
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).dataset.threadRow === undefined) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            focusRow(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            focusRow(-1);
          }
        }}
      >
        {!threadsLoaded ? (
          <div className="space-y-1.5 px-1 pt-2" aria-label="Carregando conversas">
            {[70, 85, 60, 78, 66].map((w, i) => (
              <div key={i} className="skeleton h-7" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              {query ? "Nada encontrado" : filter === "work" ? "Nenhuma sessão Work ainda" : "Nenhuma conversa ainda"}
            </p>
            <p className="label-mono text-[var(--text-dim)] mt-1.5">
              {query ? "tente outro termo" : filter === "work" ? "Ctrl 2 para abrir o Work" : "Ctrl N para começar"}
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.title} className="mb-3">
              <div className="label-mono text-[var(--text-dim)] px-2.5 pb-1.5 pt-1">{group.title}</div>
              <div className="space-y-px">
                {group.threads.map((t) =>
                  editingId === t.id ? (
                    <form
                      key={t.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitRename(t.id);
                      }}
                      className="flex items-center gap-1 h-9 px-1.5 rounded-[9px] bg-[var(--ink-3)] border border-white/[0.16]"
                    >
                      <input
                        autoFocus
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={() => commitRename(t.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            setEditingId(null);
                          }
                        }}
                        maxLength={80}
                        aria-label="Novo nome da conversa"
                        className="flex-1 min-w-0 bg-transparent px-1.5 text-[12.5px] text-white outline-none"
                      />
                      <span className="label-mono text-[var(--text-dim)] pr-1">↵</span>
                    </form>
                  ) : (
                    <ThreadRow key={t.id} thread={t} isActive={t.id === activeThreadId} onRename={startRename} />
                  )
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <Telemetry />
      <Profile />
    </aside>
  );
};
