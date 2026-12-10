import { useState, useEffect, useCallback, useRef } from "react";
import { Sidebar } from "./components/Sidebar";
import { ChatArea } from "./components/ChatArea";
import { SettingsModal, TabType } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { MobilePairModal } from "./components/MobilePairModal";
import { AuthGatekeeper } from "./components/AuthGatekeeper";
import { Message, MessageAttachment, Settings, Thread, ToolCallInfo } from "./types";
import { listen } from "@tauri-apps/api/event";
import {
  checkHealth,
  connectSystemWebSocket,
  createThread,
  deleteThread,
  renameThread,
  fetchSettings,
  fetchSystemStatus,
  fetchThreads,
  fetchThreadSteps,
  getStoredToken,
  getApiBase,
  sendChatMessageStream,
  cancelChatStream,
  SystemStatus,
  fetchLocalHardwareMetrics,
  humanizeErrorMessage,
  LocalSystemMetrics,
  UserProfile,
  fetchCurrentUser,
  getStoredUser,
  logoutUser,
} from "./services/api";
import { executeDeviceTool } from "./services/deviceExecutor";
import { AgentEnvironment } from "./components/agent/AgentEnvironment";
import { ApiTargetBanner } from "./components/ApiTargetBanner";
import { useAgentRuntime, agentRuntimeStore } from "./services/agentRuntimeStore";
import { startDeviceHeartbeat, stopDeviceHeartbeat } from "./services/deviceHeartbeat";
import { toast } from "./services/toast";
import { Toaster } from "./components/ui/Toaster";

const DELETE_UNDO_MS = 5000;

export function App() {
  const [activeView, setActiveView] = useState<"chat" | "agent">("chat");
  const {
    session: agentSession,
    pendingPermissions,
    resolveChangeReview,
    resolvePermission,
  } = useAgentRuntime();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<TabType>("account");
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isMobilePairOpen, setIsMobilePairOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser());
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  // Conversa recém-criada: não há o que buscar, evita piscar o skeleton.
  const skipFetchThreadRef = useRef<string | null>(null);
  const pendingDeletesRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [settings, setSettings] = useState<Settings | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [localMetrics, setLocalMetrics] = useState<LocalSystemMetrics | undefined>();
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeStreamRequestIdRef = useRef<string | null>(null);

  const handleOpenSettings = useCallback((tab: TabType = "account") => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  }, []);

  const handleOpenMobilePair = useCallback(() => {
    setSettingsTab("pairing");
    setIsSettingsOpen(true);
  }, []);

  const showToast = useCallback((msg: string) => {
    toast(msg);
  }, []);

  // Telemetria do hardware local do computador (Tauri / Win32)
  useEffect(() => {
    let isMounted = true;
    const updateMetrics = async () => {
      try {
        const data = await fetchLocalHardwareMetrics();
        if (isMounted) setLocalMetrics(data);
      } catch {
        // ignora fallback
      }
    };
    updateMetrics();
    const interval = setInterval(updateMetrics, 2000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  // Daemon de presença do PC: reinicia com a identidade autenticada e para no logout.
  useEffect(() => {
    if (!currentUser) {
      stopDeviceHeartbeat();
      return;
    }

    let cancelled = false;
    let stopHeartbeat: (() => void) | null = null;
    const token = getStoredToken();
    if (!token) {
      stopDeviceHeartbeat();
      return;
    }
    const apiBase = getApiBase();
    startDeviceHeartbeat(apiBase, token).then(stopFn => {
      if (cancelled) {
        stopFn();
      } else {
        stopHeartbeat = stopFn;
      }
    }).catch(err => {
      console.error("[HostService] Failed to initialize:", err);
    });

    return () => {
      cancelled = true;
      stopHeartbeat?.();
      stopDeviceHeartbeat();
    };
  }, [currentUser?.id]);

  // Listener do evento emitido pelo atalho global do Windows (Ctrl + Alt + Espaço)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen("open-spotlight", () => {
      if (currentUser) {
        setIsCommandPaletteOpen(true);
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        // Fallback em caso de ambiente não-Tauri
      });

    return () => {
      unlisten?.();
    };
  }, [currentUser]);

  const hasInitializedRef = useRef(false);

  // Observa artefatos produzidos pelo agente
  const prevArtifactsCountRef = useRef(agentSession?.artifacts?.length || 0);
  useEffect(() => {
    const currentCount = agentSession?.artifacts?.length || 0;
    if (currentCount > prevArtifactsCountRef.current) {
      showToast("Novo artefato produzido pelo Agente!");
    }
    prevArtifactsCountRef.current = currentCount;
  }, [agentSession?.artifacts, showToast]);

  // Carrega lista de conversas
  const loadThreads = useCallback(async () => {
    try {
      const data = await fetchThreads();
      const pending = pendingDeletesRef.current;
      setThreads(pending.size ? data.filter((t) => !pending.has(t.id)) : data);
      if (!hasInitializedRef.current) {
        hasInitializedRef.current = true;
        // Sessão limpa e vazia por padrão ao inicializar. As conversas anteriores
        // ficam preservadas no histórico da barra lateral para seleção manual.
      }
    } catch (err) {
      console.error("Erro ao carregar conversas:", err);
    }
  }, []);

  // Carrega status da API e telemetria do sistema
  const loadStatus = useCallback(async () => {
    try {
      const health = await checkHealth();
      setIsConnected(health.status === "ok");
      const statusData = await fetchSystemStatus();
      setSystemStatus(statusData);
    } catch {
      setIsConnected(false);
      setSystemStatus(null);
    }
  }, []);

  // Carrega configurações
  const loadSettingsData = useCallback(async () => {
    try {
      const s = await fetchSettings();
      setSettings(s);
    } catch (err) {
      console.error("Erro ao carregar configurações:", err);
    }
  }, []);

  // Verifica sessão do usuário ao iniciar o aplicativo
  useEffect(() => {
    fetchCurrentUser()
      .then((u) => {
        if (u) {
          setCurrentUser(u);
        } else {
          setCurrentUser(null);
        }
      })
      .catch(() => {});
  }, []);

  // Polling e WebSocket de telemetria em tempo real (ativo continuamente)
  useEffect(() => {
    loadStatus();

    if (currentUser) {
      loadThreads();
      loadSettingsData();
    }

    // Conexão WebSocket para telemetria em tempo real e broker de dispositivo
    const unsubscribeWs = connectSystemWebSocket((liveStatus) => {
      setSystemStatus(liveStatus);
      setIsConnected(liveStatus.is_online);
    });

    const interval = setInterval(() => {
      loadStatus();
      if (currentUser) {
        setThreads((current) => {
          if (current.length === 0) {
            loadThreads();
          }
          return current;
        });
      }
    }, 4000);

    return () => {
      clearInterval(interval);
      unsubscribeWs();
    };
  }, [currentUser, loadStatus, loadThreads, loadSettingsData]);

  // Carrega mensagens ao trocar de conversa
  useEffect(() => {
    if (!activeThreadId) {
      setMessages([]);
      setIsLoadingThread(false);
      return;
    }

    if (skipFetchThreadRef.current === activeThreadId) {
      skipFetchThreadRef.current = null;
      setIsLoadingThread(false);
      return;
    }

    let isMounted = true;
    setIsLoadingThread(true);
    fetchThreadSteps(activeThreadId)
      .then((steps) => {
        if (isMounted) setMessages(steps);
      })
      .catch((err) => {
        console.error("Erro ao carregar mensagens:", err);
        if (isMounted) toast("Não foi possível carregar esta conversa", { variant: "error" });
      })
      .finally(() => {
        if (isMounted) setIsLoadingThread(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activeThreadId]);

  // Ações fundamentais
  const handleNewThread = useCallback(async () => {
    // Se a conversa atual já está vazia e sem mensagens, mantemos o foco nela
    if (messages.length === 0 && activeThreadId) {
      const active = threads.find((t) => t.id === activeThreadId);
      if (active?.name === "Nova conversa" || active?.name === "Novo Chat") {
        return;
      }
    }

    try {
      setIsLoading(true);
      const newThread = await createThread("Nova conversa");
      setThreads((prev) => [newThread, ...prev.filter((t) => t.id !== newThread.id)]);
      skipFetchThreadRef.current = newThread.id;
      setActiveThreadId(newThread.id);
      setMessages([]);
      showToast("Nova conversa iniciada");
    } catch (err) {
      console.error("Erro ao criar nova conversa no servidor:", err);
      setActiveThreadId(null);
      setMessages([]);
      showToast("Nova conversa iniciada");
    } finally {
      setIsLoading(false);
    }
  }, [messages.length, activeThreadId, threads, showToast]);

  const handleAuthSuccess = (user: UserProfile) => {
    hasInitializedRef.current = false;
    setCurrentUser(user);
    showToast(`Bem-vindo, ${user.name}!`);
    loadThreads();
  };

  const handleLogout = () => {
    hasInitializedRef.current = false;
    logoutUser().catch(() => {});
    setCurrentUser(null);
    setIsSettingsOpen(false);
    setIsCommandPaletteOpen(false);
    setIsShortcutsOpen(false);
    setThreads([]);
    setMessages([]);
    setActiveThreadId(null);
    showToast("Sessão encerrada com sucesso");
  };

  // Atalhos de Teclado Globais do App
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!currentUser) return;

      // Esc: Fechar janelas modais ativas
      if (e.key === "Escape") {
        if (isShortcutsOpen) {
          e.preventDefault();
          setIsShortcutsOpen(false);
          return;
        }
        if (isCommandPaletteOpen) {
          e.preventDefault();
          setIsCommandPaletteOpen(false);
          return;
        }
        if (isSettingsOpen) {
          e.preventDefault();
          setIsSettingsOpen(false);
          return;
        }
        return;
      }

      // Ctrl + / ou ?: Abrir Central de Atalhos
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key === "/" || e.key === "?" || e.code === "Slash")
      ) {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        return;
      }

      // Ctrl + N: Nova Conversa (na aba Chat) ou Nova Missão (na aba Agente)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (activeView === "agent") {
          agentRuntimeStore.clearSession();
          showToast("Nova missão do agente pronta!");
        } else {
          handleNewThread();
        }
        return;
      }

      // Ctrl + ,: Preferências
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setIsSettingsOpen((prev) => !prev);
        return;
      }

      // Ctrl + K ou Ctrl + Alt + Espaço: Paleta de Comandos
      const isSpotlight =
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
        (e.ctrlKey && e.altKey && (e.code === "Space" || e.key === " "));

      if (isSpotlight) {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      // Ctrl + L: Limpar mensagens da tela
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        if (messages.length === 0) return;
        const snapshot = messages;
        const threadAtClear = activeThreadId;
        setMessages([]);
        toast("Mensagens removidas da tela", {
          action: {
            label: "Desfazer",
            onClick: () => {
              setActiveThreadId((current) => {
                if (current === threadAtClear) setMessages(snapshot);
                return current;
              });
            },
          },
        });
        return;
      }

      // Ctrl + Shift + C: Copiar última resposta do Charlie
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
        const lastAssistant = [...messages]
          .reverse()
          .find((m) => m.type !== "user_message" && m.name !== "Usuário" && m.content);
        if (lastAssistant?.content) {
          e.preventDefault();
          navigator.clipboard.writeText(lastAssistant.content);
          showToast("Resposta copiada para a área de transferência!");
        }
        return;
      }

      // Ctrl + Shift + S: Captura de tela rápida
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        showToast("Abrindo ferramenta de captura...");
        executeDeviceTool("manage_application", {
          app_name: "snippingtool",
          action: "open",
        }).catch(() => {});
        return;
      }

      // Ctrl + Shift + L: Bloquear estação de trabalho
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        showToast("Bloqueando sessão do computador...");
        executeDeviceTool("system_power_action", { action: "lock" }).catch(() => {});
        return;
      }

      // Ctrl + Shift + M: Abrir Pareamento Mobile
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        handleOpenMobilePair();
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    currentUser,
    isSettingsOpen,
    isCommandPaletteOpen,
    isShortcutsOpen,
    messages,
    activeThreadId,
    activeView,
    handleNewThread,
    handleOpenMobilePair,
    showToast,
  ]);

  const handleRenameThread = async (id: string, newName: string) => {
    const previous = threads.find((t) => t.id === id)?.name;
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, name: newName } : t)));
    try {
      await renameThread(id, newName);
    } catch (err) {
      console.error("Erro ao renomear conversa:", err);
      setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, name: previous ?? t.name } : t)));
      toast("Não foi possível renomear a conversa", { variant: "error" });
    }
  };

  // Exclusão otimista: some da lista na hora e só é confirmada no servidor
  // depois da janela de "Desfazer".
  const commitDelete = useCallback(async (thread: Thread, index: number) => {
    pendingDeletesRef.current.delete(thread.id);
    try {
      await deleteThread(thread.id);
    } catch (err) {
      console.error("Erro ao excluir conversa:", err);
      setThreads((prev) => {
        if (prev.some((t) => t.id === thread.id)) return prev;
        const next = [...prev];
        next.splice(Math.min(index, next.length), 0, thread);
        return next;
      });
      toast("Não foi possível excluir a conversa", { variant: "error" });
    }
  }, []);

  const handleDeleteThread = (id: string) => {
    const index = threads.findIndex((t) => t.id === id);
    if (index < 0 || pendingDeletesRef.current.has(id)) return;
    const thread = threads[index];
    const wasActive = activeThreadId === id;

    setThreads((prev) => prev.filter((t) => t.id !== id));
    if (wasActive) {
      setActiveThreadId(null);
      setMessages([]);
    }

    const timer = setTimeout(() => commitDelete(thread, index), DELETE_UNDO_MS);
    pendingDeletesRef.current.set(id, timer);

    toast(`"${thread.name || "Conversa"}" excluída`, {
      duration: DELETE_UNDO_MS,
      action: {
        label: "Desfazer",
        onClick: () => {
          const pending = pendingDeletesRef.current.get(id);
          if (!pending) return;
          clearTimeout(pending);
          pendingDeletesRef.current.delete(id);
          setThreads((prev) => {
            if (prev.some((t) => t.id === id)) return prev;
            const next = [...prev];
            next.splice(Math.min(index, next.length), 0, thread);
            return next;
          });
          if (wasActive) setActiveThreadId(id);
        },
      },
    });
  };

  // Se a janela fechar durante a janela de "Desfazer", confirma as exclusões.
  useEffect(() => {
    const flush = () => {
      pendingDeletesRef.current.forEach((timer, id) => {
        clearTimeout(timer);
        deleteThread(id).catch(() => {});
      });
      pendingDeletesRef.current.clear();
    };
    window.addEventListener("beforeunload", flush);
    return () => window.removeEventListener("beforeunload", flush);
  }, []);

  const handleSelectThread = useCallback(
    (id: string) => {
      if (id === activeThreadId) return;
      setMessages([]);
      setIsLoadingThread(true);
      setActiveThreadId(id);
    },
    [activeThreadId]
  );

  const handleStopGeneration = useCallback(async () => {
    abortControllerRef.current?.abort();
    await cancelChatStream(activeStreamRequestIdRef.current, activeThreadId);
    setIsLoading(false);
    setMessages((prev) =>
      prev.map((m) =>
        m.streaming
          ? {
              ...m,
              content: m.content || "Geração interrompida pelo usuário.",
              streaming: false,
              status: "cancelled",
            }
          : m
      )
    );
  }, [activeThreadId]);

  const handleSendMessage = async (
    text: string,
    skipTts: boolean,
    extra?: {
      images?: Array<{ mime_type: string; data: string }>;
      attachments?: MessageAttachment[];
    }
  ) => {
    if ((!text.trim() && (!extra?.attachments || extra.attachments.length === 0)) || isLoading) return;

    // Ativação do Agent Runtime somente quando explicitamente invocado pelo prefixo /agent ou agente:
    const lower = text.trim().toLowerCase();
    const isAgenticTurn = lower.startsWith("/agent ") || lower.startsWith("agente: ");

    if (isAgenticTurn) {
      const cleanGoal = text.replace(/^(\/agent|agente:)\s*/i, "").trim();
      agentRuntimeStore.ensureConversationalSession(cleanGoal, "Charlie");
    }

    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    activeStreamRequestIdRef.current = requestId;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    // Adiciona otimisticamente a mensagem do usuário na tela
    const tempUserMsg: Message = {
      id: "temp-" + Date.now(),
      name: "Usuário",
      type: "user_message",
      content: text,
      attachments: extra?.attachments,
      request_id: requestId,
      createdAt: new Date().toISOString(),
    };

    const assistantMsgId = "asst-" + Date.now();
    const tempAssistantMsg: Message = {
      id: assistantMsgId,
      name: "Charlie",
      type: "assistant_message",
      content: "",
      createdAt: new Date().toISOString(),
      streaming: true,
      status: "in_progress",
      request_id: requestId,
      tools: [],
    };

    setMessages((prev) => [...prev, tempUserMsg, tempAssistantMsg]);
    setIsLoading(true);

    try {
      await sendChatMessageStream(
        text,
        activeThreadId,
        (ev) => {
          if (ev.type === "token") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + ev.data.token } : m
              )
            );
          } else if (ev.type === "reset_and_fallback") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: "", tools: [] } : m
              )
            );
          } else if (ev.type === "tool_start") {
            agentRuntimeStore.addLog("TOOL", `Invocando ${ev.data.friendly_name || ev.data.name}`, ev.data.args);
            if (ev.data.args?.path) {
              const p = String(ev.data.args.path);
              const fName = p.split(/[/\\]/).pop() || p;
              if (
                !fName.startsWith("Charlie_exec_") &&
                !p.includes("Charlie_exec_") &&
                !fName.toLowerCase().endsWith(".tmp") &&
                !fName.toLowerCase().endsWith(".log")
              ) {
                agentRuntimeStore.recordFile({
                  path: p,
                  name: fName,
                  category: "analyzed",
                  size: 1024,
                });
              }
            }

            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                const newTool: ToolCallInfo = {
                  call_id: ev.data.call_id,
                  name: ev.data.name,
                  friendly_name: ev.data.friendly_name,
                  args: ev.data.args,
                  status: "executing",
                };
                return { ...m, tools: [...(m.tools || []), newTool] };
              })
            );
          } else if (ev.type === "tool_end") {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                const isErr =
                  ev.data.ok === false || ["error", "denied", "blocked"].includes(ev.data.status);
                const updatedTools = (m.tools || []).map((t) =>
                  (ev.data.call_id && t.call_id === ev.data.call_id) ||
                  (t.name === ev.data.name && t.status === "executing")
                    ? {
                        ...t,
                        friendly_name: ev.data.friendly_name || t.friendly_name,
                        result: ev.data.result,
                        summary: ev.data.summary,
                        duration_ms: ev.data.duration_ms,
                        error_category: ev.data.error_category,
                        status: (isErr ? "error" : "completed") as "error" | "completed",
                      }
                    : t
                );
                return { ...m, tools: updatedTools };
              })
            );
          } else if (ev.type === "permission_request" || ev.type === "permission_resolved") {
            const isRequest = ev.type === "permission_request";
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                const updatedTools = (m.tools || []).map((t) => {
                  if (!ev.data.call_id || t.call_id !== ev.data.call_id) return t;
                  if (isRequest) {
                    return {
                      ...t,
                      permission: {
                        id: ev.data.permission_id,
                        risk_level: ev.data.risk_level,
                        description: ev.data.description,
                        state: "pending" as const,
                      },
                    };
                  }
                  if (!t.permission) return t;
                  return {
                    ...t,
                    permission: {
                      ...t.permission,
                      state: (ev.data.approved ? "approved" : "denied") as "approved" | "denied",
                      reason: ev.data.reason,
                    },
                  };
                });
                return { ...m, tools: updatedTools };
              })
            );
          } else if (ev.type === "thought") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, thought: (m.thought || "") + (ev.data.thought || ev.data.text || "") }
                  : m
              )
            );
          } else if (ev.type === "widget") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, widget: ev.data } : m
              )
            );
          } else if (ev.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: ev.data.reply || m.content,
                      streaming: false,
                      status: "completed",
                      model: ev.data.model || m.model,
                      fallbackFrom: ev.data.fallback_used ? ev.data.fallback_from || "modelo principal" : null,
                      widget: ev.data.widget || m.widget,
                      thought:
                        ev.data.thought ||
                        (Array.isArray(ev.data.internal_thoughts)
                          ? ev.data.internal_thoughts.join("\n\n")
                          : m.thought),
                    }
                  : m
              )
            );
            if (!activeThreadId || activeThreadId !== ev.data.thread_id) {
              setActiveThreadId(ev.data.thread_id);
            }
            loadThreads();
            loadStatus();
          } else if (ev.type === "cancelled") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: ev.data?.reply || m.content || "Geração interrompida pelo usuário.",
                      streaming: false,
                      status: "cancelled",
                    }
                  : m
              )
            );
            if (ev.data?.thread_id && (!activeThreadId || activeThreadId !== ev.data.thread_id)) {
              setActiveThreadId(ev.data.thread_id);
            }
            loadThreads();
          } else if (ev.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: m.content
                        ? `${m.content}\n\n*(${humanizeErrorMessage(ev.data.error)})*`
                        : humanizeErrorMessage(ev.data.error),
                      streaming: false,
                      status: "failed",
                    }
                  : m
              )
            );
          }
        },
        skipTts,
        undefined,
        {
          signal: abortController.signal,
          requestId,
          attachments: extra?.attachments as any,
          images: extra?.images,
        }
      );
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: m.content || "Geração interrompida pelo usuário.",
                  streaming: false,
                  status: "cancelled",
                }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: m.content || humanizeErrorMessage(err),
                  streaming: false,
                  status: "failed",
                }
              : m
          )
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegenerate = useCallback(
    (messageId: string) => {
      const msgIdx = messages.findIndex((m) => m.id === messageId);
      if (msgIdx >= 0) {
        for (let i = msgIdx - 1; i >= 0; i--) {
          if (messages[i].type === "user_message" && messages[i].content) {
            handleSendMessage(messages[i].content, false);
            return;
          }
        }
      }
    },
    [messages]
  );

  if (!currentUser) {
    return (
      <div className="flex h-screen w-screen bg-black text-[#F2F3F5] font-sans select-none overflow-hidden">
        <ApiTargetBanner />
        <AuthGatekeeper onSuccess={handleAuthSuccess} />
        <Toaster />
      </div>
    );
  }

  const activeThread = threads.find((t) => t.id === activeThreadId);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#161618] text-[#F2F3F5] font-sans">
      <ApiTargetBanner />
      {/* Barra Lateral com Histórico, Navegação e Telemetria */}
      <Sidebar
        threads={threads}
        activeThreadId={activeThreadId}
        onSelectThread={handleSelectThread}
        onNewThread={() => {
          handleNewThread();
        }}
        onDeleteThread={handleDeleteThread}
        onRenameThread={handleRenameThread}
        onOpenSettings={() => handleOpenSettings("account")}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        user={currentUser}
        onOpenAuth={() => handleOpenSettings("account")}
        onOpenMobilePair={handleOpenMobilePair}
        isConnected={isConnected}
        systemStatus={systemStatus}
        localMetrics={localMetrics}
        activeView={activeView}
        onSelectView={setActiveView}
        isAgentActive={
          agentSession?.status === "running" ||
          agentSession?.status === "waiting_permission"
        }
        onNewAgentMission={() => {
          agentRuntimeStore.clearSession();
          setActiveView("agent");
          showToast("Nova missão do agente pronta!");
        }}
      />

      {/* Área Central: Aba de Chat OU Aba de Agente (Experiência Antigravity com Chat + Painel Lateral) */}
      <main className="flex-1 flex flex-col h-full overflow-hidden relative">
        {activeView === "chat" ? (
          <div className="flex-1 flex h-full overflow-hidden">
            <ChatArea
              messages={messages}
              isLoading={isLoading}
              isLoadingThread={isLoadingThread && messages.length === 0}
              threadKey={activeThreadId}
              onSendMessage={handleSendMessage}
              onStopGeneration={handleStopGeneration}
              onRegenerate={handleRegenerate}
              currentThreadName={activeThread?.name}
              userName={currentUser?.name || "Lucas"}
              onOpenShortcuts={() => setIsShortcutsOpen(true)}
              onToggleWorkspace={() => setActiveView("agent")}
              isWorkspaceOpen={false}
              hasActiveWorkspace={Boolean(agentSession)}
              activeArtifacts={agentSession?.artifacts || []}
              onOpenArtifact={() => {
                setActiveView("agent");
              }}
              onOpenMobilePair={handleOpenMobilePair}
            />
          </div>
        ) : (
          <AgentEnvironment
            session={agentSession}
            pendingPermissions={pendingPermissions}
            onResolvePermission={(reqId, decision) =>
              resolvePermission(reqId, decision)
            }
            onReviewChange={resolveChangeReview}
            onRetryTask={(taskId) => agentRuntimeStore.retryTask(taskId)}
            onNewMission={() => {
              agentRuntimeStore.clearSession();
              showToast("Nova missão do agente iniciada!");
            }}
            userName={currentUser?.name || "Lucas"}
          />
        )}
      </main>

      {/* Modal de Configurações */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        user={currentUser}
        onUserUpdated={(updatedUser) => {
          setCurrentUser(updatedUser);
          showToast("Perfil atualizado com sucesso!");
        }}
        onLogout={handleLogout}
        onOpenMobilePair={handleOpenMobilePair}
        initialTab={settingsTab}
      />

      {/* Modal de Pareamento Mobile (QR Code & PIN) */}
      <MobilePairModal
        isOpen={isMobilePairOpen}
        onClose={() => setIsMobilePairOpen(false)}
      />

      {/* Central de Atalhos (Ctrl + /) */}
      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      {/* Paleta de Comandos Rápidos (Ctrl+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        threads={threads}
        onSelectThread={(id) => {
          handleSelectThread(id);
          setIsCommandPaletteOpen(false);
        }}
        onNewThread={() => {
          handleNewThread();
          setIsCommandPaletteOpen(false);
        }}
        onOpenSettings={() => {
          handleOpenSettings("account");
          setIsCommandPaletteOpen(false);
        }}
        onSendMessage={(text) => {
          handleSendMessage(text, true);
          setIsCommandPaletteOpen(false);
        }}
        onOpenMobilePair={() => {
          handleOpenMobilePair();
          setIsCommandPaletteOpen(false);
        }}
      />
        <Toaster />
    </div>
  );
}

export default App;
