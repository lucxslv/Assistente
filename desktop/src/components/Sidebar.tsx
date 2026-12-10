import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  Trash2,
  Pencil,
  X,
  Search,
  Keyboard,
  Plus,
  Smartphone,
  MessageSquare,
  Zap,
  ChevronRight,
  Command,
} from "lucide-react";
import { Thread } from "../types";
import { SystemStatus, LocalSystemMetrics, UserProfile } from "../services/api";
import { useAgentRuntime } from "../services/agentRuntimeStore";

interface SidebarProps {
  threads: Thread[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  onOpenMobilePair?: () => void;
  onNewThread: () => void;
  onDeleteThread: (id: string) => void;
  onRenameThread?: (id: string, newName: string) => void;
  onOpenSettings: () => void;
  onOpenShortcuts?: () => void;
  onOpenCommandPalette?: () => void;
  user?: UserProfile | null;
  onOpenAuth?: () => void;
  isConnected: boolean;
  systemStatus: SystemStatus | null;
  localMetrics?: LocalSystemMetrics;
  activeView: "chat" | "agent";
  onSelectView: (view: "chat" | "agent") => void;
  isAgentActive?: boolean;
  onNewAgentMission?: () => void;
}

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
    const ts = t.updatedAt || t.createdAt ? new Date((t.updatedAt || t.createdAt) as string).getTime() : now.getTime();
    (buckets.find((b) => ts >= b.from) || buckets[3]).threads.push(t);
  });
  return buckets.filter((b) => b.threads.length > 0);
};

export const Sidebar: React.FC<SidebarProps> = ({
  threads,
  activeThreadId,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onRenameThread,
  onOpenSettings,
  onOpenShortcuts,
  onOpenCommandPalette,
  user,
  onOpenAuth,
  onOpenMobilePair,
  isConnected,
  systemStatus,
  localMetrics,
  activeView,
  onSelectView,
  isAgentActive = false,
  onNewAgentMission,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const { session: agentSession, history: agentHistory, loadSession, deleteHistorySession } = useAgentRuntime();

  // Ctrl+F foca a busca (antes era só anunciado na interface)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (activeView !== "chat") onSelectView("chat");
        requestAnimationFrame(() => {
          searchRef.current?.focus();
          searchRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeView, onSelectView]);

  const statusText = !isConnected
    ? "offline"
    : systemStatus?.status === "executing_tool"
    ? systemStatus.active_tool || "executando"
    : systemStatus?.status === "thinking"
    ? "pensando"
    : systemStatus?.status === "speaking"
    ? "falando"
    : "online";
  const isBusy = isConnected && ["executing_tool", "thinking", "speaking"].includes(systemStatus?.status || "");

  const cpuPercent = clampPct(localMetrics?.cpu_percent ?? systemStatus?.host?.cpu_percent ?? 0);
  const ramUsedGb = (localMetrics?.memory_used_gb ?? (systemStatus?.host?.memory_used_mb ?? 0) / 1024).toFixed(1);
  const ramTotalGb = (localMetrics?.memory_total_gb ?? (systemStatus?.host?.memory_total_mb ?? 0) / 1024).toFixed(1);
  const ramPercent = clampPct(localMetrics?.memory_percent ?? systemStatus?.host?.memory_percent ?? 0);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => (t.name || "Conversa sem título").toLowerCase().includes(q));
  }, [threads, searchQuery]);
  const groups = useMemo(() => groupThreads(filteredThreads), [filteredThreads]);

  const startRename = (thread: Thread) => {
    if (!onRenameThread) return;
    setEditingThreadId(thread.id);
    setEditingName(thread.name || "Nova conversa");
  };
  const commitRename = (threadId: string) => {
    const name = editingName.trim();
    const current = threads.find((t) => t.id === threadId)?.name;
    if (name && onRenameThread && name !== current) onRenameThread(threadId, name);
    setEditingThreadId(null);
  };

  const focusRow = (offset: number) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") || []);
    const idx = rows.findIndex((r) => r === document.activeElement);
    const next = rows[Math.max(0, Math.min(rows.length - 1, idx + offset))];
    next?.focus();
  };

  const segBtn = (view: "chat" | "agent") =>
    `relative flex-1 h-8 flex items-center justify-center gap-1.5 rounded-[8px] text-[12px] font-medium transition-colors cursor-pointer ${
      activeView === view ? "bg-[var(--ink-4)] text-white shadow-[0_1px_0_rgba(255,255,255,0.06)_inset]" : "text-[var(--text-muted)] hover:text-white"
    }`;

  return (
    <aside className="w-[272px] lg:w-[288px] shrink-0 h-full flex flex-col bg-[var(--ink-1)] border-r border-[var(--hairline)] select-none">
      {/* Marca + status (área de arraste da janela) */}
      <div data-tauri-drag-region className="h-[52px] px-4 flex items-center justify-between gap-2 shrink-0">
        <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-[8px] bg-black border border-[var(--hairline-strong)] flex items-center justify-center p-1 shrink-0">
            <img src="/logo.png" alt="" width="20" height="20" className="w-full h-full object-contain" />
          </span>
          <div data-tauri-drag-region className="min-w-0 leading-none">
            <div className="text-[13px] font-semibold tracking-tight text-white">Charlie</div>
            <div className="flex items-center gap-1.5 mt-1">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  !isConnected ? "bg-zinc-600" : isBusy ? "bg-[var(--signal)] animate-pulse" : "bg-emerald-400"
                }`}
              />
              <span className="label-mono text-[var(--text-muted)] truncate max-w-[150px]">{statusText}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              title="Paleta de comandos (Ctrl+K)"
              aria-label="Paleta de comandos"
            >
              <Command className="w-3.5 h-3.5" />
            </button>
          )}
          {onOpenShortcuts && (
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              title="Atalhos (Ctrl+/)"
              aria-label="Atalhos de teclado"
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Alternância Chat / Agente */}
      <div className="px-3 pb-3 shrink-0">
        <div role="tablist" aria-label="Modo" className="flex gap-1 p-1 rounded-[10px] bg-black/30 border border-[var(--hairline)]">
          <button type="button" role="tab" aria-selected={activeView === "chat"} onClick={() => onSelectView("chat")} className={segBtn("chat")}>
            <MessageSquare className="w-3.5 h-3.5" />
            Chat
          </button>
          <button type="button" role="tab" aria-selected={activeView === "agent"} onClick={() => onSelectView("agent")} className={segBtn("agent")}>
            <Zap className="w-3.5 h-3.5" />
            Agente
            {isAgentActive && <span className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-[var(--signal)] animate-pulse" />}
          </button>
        </div>
      </div>

      {activeView === "chat" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-3 space-y-2 shrink-0">
            <button
              type="button"
              onClick={onNewThread}
              className="group w-full h-9 px-3 flex items-center justify-between rounded-[10px] bg-[var(--text-primary)] text-[var(--ink-0)] hover:bg-white transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[12.5px] font-semibold">
                <Plus className="w-4 h-4" strokeWidth={2.4} />
                Nova conversa
              </span>
              <kbd className="font-mono text-[10px] text-black/50">Ctrl N</kbd>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)] pointer-events-none" />
              <input
                ref={searchRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setSearchQuery("");
                    e.currentTarget.blur();
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    listRef.current?.querySelector<HTMLElement>("[data-thread-row]")?.focus();
                  } else if (e.key === "Enter") {
                    const first = filteredThreads[0];
                    if (first) onSelectThread(first.id);
                  }
                }}
                placeholder="Buscar conversas"
                aria-label="Buscar conversas"
                className="w-full h-9 pl-8 pr-14 rounded-[10px] bg-black/25 border border-[var(--hairline)] focus:border-white/[0.16] text-[12.5px] text-white placeholder:text-[var(--text-dim)] outline-none transition-colors [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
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
          </div>

          {/* Lista de conversas */}
          <div
            ref={listRef}
            className="flex-1 min-h-0 overflow-y-auto scroll-stable px-2 pt-3 pb-2"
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
            {groups.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                  {searchQuery ? "Nada encontrado" : "Nenhuma conversa ainda"}
                </p>
                <p className="label-mono text-[var(--text-dim)] mt-1.5">
                  {searchQuery ? "tente outro termo" : "Ctrl N para começar"}
                </p>
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.title} className="mb-3">
                  <div className="label-mono text-[var(--text-dim)] px-2.5 pb-1.5 pt-1">{group.title}</div>
                  <div className="space-y-px">
                    {group.threads.map((t) => {
                      const isActive = t.id === activeThreadId;
                      const isEditing = editingThreadId === t.id;
                      const name = t.name || "Conversa sem título";

                      if (isEditing) {
                        return (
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
                                  setEditingThreadId(null);
                                }
                              }}
                              maxLength={80}
                              aria-label="Novo nome da conversa"
                              className="flex-1 min-w-0 bg-transparent px-1.5 text-[12.5px] text-white outline-none"
                            />
                            <span className="label-mono text-[var(--text-dim)] pr-1">↵</span>
                          </form>
                        );
                      }

                      return (
                        <div
                          key={t.id}
                          data-thread-row
                          role="button"
                          tabIndex={0}
                          aria-current={isActive ? "true" : undefined}
                          onClick={() => onSelectThread(t.id)}
                          onDoubleClick={() => startRename(t)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectThread(t.id);
                            } else if (e.key === "F2") {
                              e.preventDefault();
                              startRename(t);
                            } else if (e.key === "Delete") {
                              e.preventDefault();
                              onDeleteThread(t.id);
                            }
                          }}
                          title={`${name}\nDuplo clique ou F2 para renomear · Del para excluir`}
                          className={`group relative flex items-center h-9 pl-3 pr-1.5 rounded-[9px] text-[12.5px] cursor-pointer transition-colors ${
                            isActive
                              ? "bg-[var(--ink-3)] text-white"
                              : "text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.035]"
                          }`}
                        >
                          {isActive && (
                            <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[var(--signal)]" aria-hidden="true" />
                          )}
                          <span className="flex-1 truncate pr-1">{name}</span>
                          <span className="flex items-center gap-px opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 touch-visible transition-opacity">
                            {onRenameThread && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startRename(t);
                                }}
                                className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-white hover:bg-white/[0.08] cursor-pointer"
                                title="Renomear (F2)"
                                aria-label={`Renomear ${name}`}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteThread(t.id);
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
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        /* Missões do agente */
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-3 shrink-0">
            <button
              type="button"
              onClick={onNewAgentMission}
              className="w-full h-9 px-3 flex items-center justify-between rounded-[10px] bg-[var(--text-primary)] text-[var(--ink-0)] hover:bg-white transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[12.5px] font-semibold">
                <Plus className="w-4 h-4" strokeWidth={2.4} />
                Nova missão
              </span>
              <kbd className="font-mono text-[10px] text-black/50">Ctrl N</kbd>
            </button>
          </div>

          <div className="flex items-center justify-between px-5 pt-4 pb-1.5 shrink-0">
            <span className="label-mono text-[var(--text-dim)]">Missões</span>
            <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">{agentHistory.length}</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-stable px-2 pb-2 space-y-1">
            {agentHistory.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-[12.5px] text-[var(--text-secondary)]">Nenhuma missão ainda</p>
                <p className="text-[11.5px] text-[var(--text-dim)] mt-1.5 leading-relaxed">
                  Descreva um objetivo no painel do agente para planejar e executar ações.
                </p>
              </div>
            ) : (
              agentHistory.map((sess) => {
                const isActive = agentSession?.id === sess.id;
                const progress = clampPct(sess.progress || 0);
                return (
                  <div
                    key={sess.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => loadSession(sess)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        loadSession(sess);
                      }
                    }}
                    className={`group relative p-2.5 rounded-[10px] border transition-colors cursor-pointer ${
                      isActive
                        ? "bg-[var(--ink-3)] border-[var(--hairline-strong)]"
                        : "border-transparent hover:bg-white/[0.035]"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          sess.status === "running"
                            ? "bg-[var(--signal)] animate-pulse"
                            : sess.status === "completed"
                            ? "bg-emerald-400"
                            : "bg-zinc-600"
                        }`}
                      />
                      <span className="flex-1 text-[12.5px] text-[var(--text-primary)] truncate">
                        {sess.goal || "Missão sem objetivo"}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteHistorySession(sess.id);
                        }}
                        className="w-6 h-6 rounded-[6px] flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 text-[var(--text-muted)] hover:text-rose-300 hover:bg-rose-500/10 transition cursor-pointer"
                        title="Excluir missão"
                        aria-label="Excluir missão"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-500 ${
                          sess.status === "completed" ? "bg-emerald-400/80" : "bg-[var(--signal)]"
                        }`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="flex justify-between mt-1.5 font-mono text-[10px] text-[var(--text-dim)] tabular-nums">
                      <span>{sess.tasks?.length || 0} etapas</span>
                      <span>{progress}%</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Telemetria do host */}
      <div className="px-4 py-3 border-t border-[var(--hairline)] grid grid-cols-2 gap-3 shrink-0" aria-label="Uso do computador">
        {[
          { label: "CPU", value: `${cpuPercent}%`, pct: cpuPercent },
          { label: "RAM", value: `${ramUsedGb}/${ramTotalGb}G`, pct: ramPercent },
        ].map((m) => (
          <div key={m.label}>
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="label-mono text-[var(--text-dim)]">{m.label}</span>
              <span className="font-mono text-[10.5px] text-[var(--text-secondary)] tabular-nums">{m.value}</span>
            </div>
            <div className="h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className={`h-full rounded-full transition-[width] duration-700 ease-out ${
                  m.pct > 85 ? "bg-rose-400" : m.pct > 65 ? "bg-amber-300" : "bg-white/50"
                }`}
                style={{ width: `${m.pct}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Rodapé: celular + perfil */}
      <div className="px-2 pb-2 pt-1 space-y-0.5 shrink-0">
        {onOpenMobilePair && (
          <button
            type="button"
            onClick={onOpenMobilePair}
            className="w-full h-9 px-2.5 flex items-center gap-2.5 rounded-[9px] text-[12.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.035] transition-colors cursor-pointer"
            title="Conectar o app do celular (Ctrl+Shift+M)"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span className="flex-1 text-left">Parear celular</span>
            <span className="label-mono text-[var(--text-dim)]">QR · PIN</span>
          </button>
        )}
        {user ? (
          <button
            type="button"
            onClick={onOpenSettings}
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
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full h-10 px-3 flex items-center justify-between rounded-[10px] bg-[var(--ink-3)] text-[12.5px] text-white hover:bg-[var(--ink-4)] cursor-pointer"
          >
            Entrar ou criar conta
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
};
