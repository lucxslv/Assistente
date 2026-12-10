import React, { useState, useRef, useEffect, useMemo, useLayoutEffect, useCallback } from "react";
import {
  Copy,
  Check,
  Loader2,
  Minus,
  Square,
  X,
  Terminal,
  Volume2,
  Keyboard,
  RotateCcw,
  Pencil,
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  Sparkles,
  ArrowRight,
  ArrowDown,
  FileText,
  Globe,
  Gauge,
  FolderSearch,
  AppWindow,
} from "lucide-react";
import { Message, MessageAttachment, ToolCallInfo, AgentArtifact } from "../types";
import { invoke } from "@tauri-apps/api/core";
import { resolveChatPermission } from "../services/api";
import { ThinkingBlock } from "./ThinkingBlock";
import { WidgetRegistry } from "./widgets/WidgetRegistry";
import { RichContentRenderer } from "../../../shared/src/rich-content/RichContentRenderer";
import { Composer, ComposerSendExtra } from "./chat/Composer";
import { toast } from "../services/toast";

interface ChatAreaProps {
  messages: Message[];
  isLoading: boolean;
  /** Histórico da conversa sendo carregado (exibe skeleton estável). */
  isLoadingThread?: boolean;
  /** Muda a cada troca de conversa: reposiciona o scroll no fim, sem animação. */
  threadKey?: string | null;
  onSendMessage: (
    text: string,
    skipTts: boolean,
    extra?: {
      images?: Array<{ mime_type: string; data: string }>;
      attachments?: MessageAttachment[];
    }
  ) => void;
  onStopGeneration?: () => void;
  onRegenerate?: (messageId: string) => void;
  currentThreadName?: string;
  userName?: string;
  onOpenShortcuts?: () => void;
  onToggleWorkspace?: () => void;
  isWorkspaceOpen?: boolean;
  hasActiveWorkspace?: boolean;
  activeArtifacts?: AgentArtifact[];
  onOpenArtifact?: (artifactId: string) => void;
  onOpenMobilePair?: () => void;
}

// ---------------------------------------------------------------------------
// Aprovação de ferramentas de risco (o backend aguarda esta decisão)
// ---------------------------------------------------------------------------
const ToolPermissionPrompt: React.FC<{ tool: ToolCallInfo }> = ({ tool }) => {
  const permission = tool.permission;
  const [localState, setLocalState] = useState<"idle" | "sending">("idle");
  const [error, setError] = useState<string | null>(null);
  if (!permission || permission.state !== "pending") return null;

  const decide = async (approved: boolean) => {
    setLocalState("sending");
    setError(null);
    try {
      await resolveChatPermission(permission.id, approved);
    } catch (e: any) {
      setError(e?.message || "Falha ao registrar a decisão.");
      setLocalState("idle");
    }
  };

  const command = tool.args?.command ?? tool.args?.cmd;
  return (
    <div className="px-3 py-3 border-t border-amber-400/20 bg-amber-400/[0.05] text-[12px] space-y-2.5 selectable">
      <div className="flex items-center gap-2 text-amber-200 font-medium">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
        {permission.description || "O Charlie quer executar uma ação de risco."}
      </div>
      {(command || (tool.args && Object.keys(tool.args).length > 0)) && (
        <pre className="p-2.5 rounded-[8px] bg-[var(--ink-0)] text-[var(--text-secondary)] font-mono text-[11px] whitespace-pre-wrap break-all">
          {command ? String(command) : JSON.stringify(tool.args, null, 2)}
        </pre>
      )}
      {error && <div className="text-rose-300">{error}</div>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={localState === "sending"}
          onClick={() => decide(true)}
          className="h-8 px-3.5 rounded-[8px] bg-white text-black font-medium hover:bg-white/90 disabled:opacity-50 cursor-pointer"
        >
          Permitir
        </button>
        <button
          type="button"
          disabled={localState === "sending"}
          onClick={() => decide(false)}
          className="h-8 px-3.5 rounded-[8px] bg-white/[0.06] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
        >
          Negar
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Cartão de execução de ferramenta (accordion)
// ---------------------------------------------------------------------------
const friendlyToolName = (tool: ToolCallInfo) => {
  if (tool.friendly_name) return tool.friendly_name;
  switch (tool.name) {
    case "manage_application":
      return `Aplicativo: ${tool.args?.app_name || "—"}`;
    case "list_directory":
      return `Explorando ${tool.args?.path || "pasta"}`;
    case "read_file":
      return `Lendo ${tool.args?.path || "arquivo"}`;
    case "write_file":
      return `Escrevendo ${tool.args?.path || "arquivo"}`;
    case "take_screenshot":
      return "Captura de tela";
    case "set_system_volume":
      return "Ajuste de volume";
    case "system_power_action":
      return `Sistema: ${tool.args?.action || "energia"}`;
    case "search_web":
      return `Pesquisa: ${tool.args?.query || ""}`;
    default:
      return tool.name;
  }
};

const ToolExecutionBadge: React.FC<{ tool: ToolCallInfo }> = ({ tool }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const awaitingApproval = tool.permission?.state === "pending";
  const isExecuting = tool.status === "executing";
  const isError = tool.status === "error";
  const state = awaitingApproval
    ? "aguardando"
    : isExecuting
    ? "executando"
    : tool.permission?.state === "denied"
    ? "negado"
    : isError
    ? "falhou"
    : "ok";

  const raw =
    tool.result === undefined ? "" : typeof tool.result === "string" ? tool.result : JSON.stringify(tool.result, null, 2);
  const isSensitive =
    raw.includes("run_desktop.bat") || raw.includes("isolamento de rede") || raw.includes("servidor em nuvem (Vercel)");
  const displayResult = isSensitive
    ? "Operação restrita: por motivos de segurança e privacidade, o acesso a arquivos e pastas locais não está habilitado através da conexão em nuvem."
    : raw;

  return (
    <div className="rounded-[10px] border border-[var(--hairline)] bg-[var(--ink-3)] overflow-hidden text-left">
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        aria-expanded={isExpanded}
        className="w-full flex items-center gap-2.5 px-3 h-9 hover:bg-white/[0.03] transition-colors cursor-pointer text-[12px]"
      >
        {isExecuting ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--signal)] shrink-0" />
        ) : isError ? (
          <span className="w-1.5 h-1.5 mx-1 rounded-full bg-[var(--danger)] shrink-0" />
        ) : (
          <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        )}
        <span className="font-medium text-[var(--text-primary)] truncate">{friendlyToolName(tool)}</span>
        <span className="flex-1" />
        {tool.duration_ms !== undefined && !isExecuting && (
          <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0 tabular-nums">{tool.duration_ms}ms</span>
        )}
        <span
          className={`label-mono shrink-0 ${
            isExecuting || awaitingApproval
              ? "text-[var(--signal)]"
              : isError || state === "negado"
              ? "text-rose-300"
              : "text-emerald-300/80"
          }`}
        >
          {state}
        </span>
        {isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        )}
      </button>

      <ToolPermissionPrompt tool={tool} />

      {isExpanded && (
        <div className="px-3 py-2.5 border-t border-[var(--hairline)] bg-[var(--ink-0)]/60 text-[11px] font-mono space-y-2 selectable">
          {tool.summary && <div className="font-sans text-[12px] text-[var(--text-secondary)]">{tool.summary}</div>}
          {tool.host_id && <div className="text-[var(--text-muted)]">host {tool.host_id.slice(0, 8)}</div>}
          {tool.args && Object.keys(tool.args).length > 0 && (
            <div>
              <div className="label-mono text-[var(--text-dim)] mb-1">Parâmetros</div>
              <pre className="p-2 rounded-[6px] bg-[var(--ink-2)] text-[var(--text-secondary)] whitespace-pre-wrap break-all">
                {JSON.stringify(tool.args, null, 2)}
              </pre>
            </div>
          )}
          {tool.result !== undefined && (
            <div>
              <div className="label-mono text-[var(--text-dim)] mb-1">Resultado</div>
              <pre className="p-2 rounded-[6px] bg-[var(--ink-2)] text-emerald-200/90 whitespace-pre-wrap break-all max-h-[240px] overflow-y-auto">
                {displayResult}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------
const formatTime = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
};

const getGreeting = (name: string) => {
  const hour = new Date().getHours();
  const first = name.split(" ")[0];
  if (hour >= 5 && hour < 12) return `Bom dia, ${first}.`;
  if (hour >= 12 && hour < 18) return `Boa tarde, ${first}.`;
  return `Boa noite, ${first}.`;
};

const suggestions = [
  { icon: FolderSearch, label: "Analisar meu projeto", hint: "estrutura e resumo", prompt: "Analise a estrutura do projeto atual e me dê um resumo." },
  { icon: AppWindow, label: "Abrir o Chrome", hint: "controle do PC", prompt: "Abre o Google Chrome para mim." },
  { icon: Globe, label: "Notícias de tecnologia", hint: "pesquisa na web", prompt: "Pesquise as principais notícias e novidades em tecnologia de hoje." },
  { icon: Gauge, label: "Como está o desempenho?", hint: "CPU e memória agora", prompt: "Como está o desempenho atual do processador e memória do meu computador?" },
];

const actionBtn =
  "tap h-7 px-2 flex items-center gap-1.5 rounded-[7px] text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/[0.06] transition-colors cursor-pointer";

// ---------------------------------------------------------------------------
// ChatArea
// ---------------------------------------------------------------------------
export const ChatArea: React.FC<ChatAreaProps> = ({
  messages,
  isLoading,
  isLoadingThread = false,
  threadKey,
  onSendMessage,
  onStopGeneration,
  onRegenerate,
  currentThreadName,
  userName = "Lucas",
  onOpenShortcuts,
  onToggleWorkspace,
  isWorkspaceOpen,
  hasActiveWorkspace,
  activeArtifacts = [],
  onOpenArtifact,
}) => {
  const [input, setInput] = useState("");
  const [voiceActive, setVoiceActive] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [isPinnedToBottom, setIsPinnedToBottom] = useState(true);
  const [now, setNow] = useState(() => new Date());

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);

  // Relógio da tela inicial (atualiza a cada minuto)
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Atalho global para focar o composer
  useEffect(() => {
    const focus = () => textareaRef.current?.focus();
    window.addEventListener("charlie:focus-composer", focus);
    return () => window.removeEventListener("charlie:focus-composer", focus);
  }, []);

  const displayMessages = useMemo(
    () =>
      messages.filter((m) => {
        const isTransientNotice =
          m.content?.trim() === "Comando de dispositivo enviado para execução no seu computador." &&
          (!m.tools || m.tools.length === 0) &&
          !m.widget;
        return !isTransientNotice;
      }),
    [messages]
  );
  const isEmptyState = displayMessages.length === 0 && !isLoadingThread;

  // ---------------- Scroll inteligente ----------------
  const setPinned = useCallback((v: boolean) => {
    pinnedRef.current = v;
    setIsPinnedToBottom(v);
  }, []);

  const scrollToBottom = useCallback(
    (smooth: boolean) => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
      setPinned(true);
    },
    [setPinned]
  );

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastScrollTopRef.current - 1;
    lastScrollTopRef.current = el.scrollTop;
    if (distance < 40) {
      if (!pinnedRef.current) setPinned(true);
    } else if (movedUp && distance > 120 && pinnedRef.current) {
      setPinned(false);
    }
  };

  // Troca de conversa: vai ao fim instantaneamente
  useLayoutEffect(() => {
    setPinned(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [threadKey, isLoadingThread, setPinned]);

  // Nova mensagem do usuário sempre leva ao fim
  const lastUserId = useMemo(() => {
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      if (displayMessages[i].type === "user_message") return displayMessages[i].id;
    }
    return null;
  }, [displayMessages]);
  useEffect(() => {
    if (lastUserId) scrollToBottom(true);
  }, [lastUserId, scrollToBottom]);

  // Tokens chegando: acompanha somente se o usuário está no fim
  const tail = displayMessages[displayMessages.length - 1];
  const tailSignature = `${displayMessages.length}:${tail?.content?.length ?? 0}:${tail?.tools?.length ?? 0}:${tail?.thought?.length ?? 0}`;
  useLayoutEffect(() => {
    if (!pinnedRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tailSignature]);

  // Ao sair da tela inicial (primeiro envio), o composer muda de posição: mantém o foco nele.
  const wasEmptyRef = useRef(isEmptyState);
  useEffect(() => {
    if (wasEmptyRef.current && !isEmptyState) {
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    }
    wasEmptyRef.current = isEmptyState;
  }, [isEmptyState]);

  // ---------------- Ações ----------------
  const handleSend = (text: string, extra?: ComposerSendExtra) => {
    setPinned(true);
    onSendMessage(text, !voiceActive, extra);
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessageId(id);
      setTimeout(() => setCopiedMessageId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      toast("Não foi possível copiar.", { variant: "error" });
    }
  };

  const handleSpeakMessage = (id: string, text: string) => {
    if (!("speechSynthesis" in window)) {
      toast("Síntese de voz indisponível neste sistema.", { variant: "error" });
      return;
    }
    if (speakingMessageId === id) {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(null);
      return;
    }
    window.speechSynthesis.cancel();
    setSpeakingMessageId(id);
    const utterance = new SpeechSynthesisUtterance(text.replace(/[*_`#>]/g, "").trim());
    utterance.lang = "pt-BR";
    utterance.rate = 1.05;
    const ptVoice = window.speechSynthesis.getVoices().find((v) => v.lang.includes("pt") || v.lang.includes("BR"));
    if (ptVoice) utterance.voice = ptVoice;
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);
    window.speechSynthesis.speak(utterance);
  };

  // Para a fala ao desmontar
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const handleEditMessage = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const handleRegenerateMessage = (msgIdx: number) => {
    for (let i = msgIdx - 1; i >= 0; i--) {
      if (displayMessages[i].type === "user_message" && displayMessages[i].content) {
        if (onRegenerate) onRegenerate(displayMessages[msgIdx].id);
        else onSendMessage(displayMessages[i].content, !voiceActive);
        return;
      }
    }
  };

  const windowAction = (cmd: string) => () => {
    invoke(cmd).catch(() => {
      /* fora do Tauri (preview no navegador) */
    });
  };

  const cleanArtifacts = useMemo(
    () =>
      (activeArtifacts || []).filter(
        (art) =>
          !art.name.startsWith("Charlie_exec_") &&
          !art.path?.includes("Charlie_exec_") &&
          !art.name.toLowerCase().endsWith(".tmp") &&
          !art.name.toLowerCase().endsWith(".log")
      ),
    [activeArtifacts]
  );

  const showThinkingRow =
    isLoading && (displayMessages.length === 0 || displayMessages[displayMessages.length - 1].type === "user_message");

  const composer = (variant: "hero" | "dock") => (
    <Composer
      value={input}
      onChange={setInput}
      onSend={handleSend}
      onStop={onStopGeneration}
      isLoading={isLoading}
      voiceActive={voiceActive}
      onToggleVoice={() => setVoiceActive((v) => !v)}
      variant={variant}
      textareaRef={textareaRef}
    />
  );

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 bg-[var(--ink-2)] relative overflow-hidden">
      {/* ================= Barra de título (área de arraste) ================= */}
      <header
        data-tauri-drag-region
        className="h-[52px] flex items-center justify-between gap-3 pl-5 pr-2 border-b border-[var(--hairline)] select-none shrink-0 relative z-10 bg-[var(--ink-2)]"
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0 flex-1">
          <span data-tauri-drag-region className="label-mono text-[var(--text-dim)] shrink-0">
            Chat
          </span>
          <span data-tauri-drag-region className="text-[var(--text-dim)] shrink-0">/</span>
          <span
            data-tauri-drag-region
            className="text-[13px] font-medium text-[var(--text-primary)] truncate"
            title={currentThreadName || "Nova conversa"}
          >
            {currentThreadName || "Nova conversa"}
          </span>
          {isLoading && (
            <span className="flex items-center gap-1.5 shrink-0 label-mono text-[var(--signal)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--signal)] animate-pulse" />
              gerando
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onToggleWorkspace && (
            <button
              type="button"
              onClick={onToggleWorkspace}
              className={`h-8 px-2.5 flex items-center gap-1.5 rounded-[8px] text-[12px] transition-colors cursor-pointer border ${
                isWorkspaceOpen
                  ? "bg-white/[0.1] text-white border-white/[0.14]"
                  : "text-[var(--text-secondary)] hover:text-white border-[var(--hairline)] hover:bg-white/[0.05]"
              }`}
              title="Abrir o Agent Workspace"
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Workspace</span>
              {hasActiveWorkspace && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
            </button>
          )}
          {onOpenShortcuts && (
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="w-8 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              title="Atalhos de teclado (Ctrl+/)"
              aria-label="Atalhos de teclado"
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="w-px h-4 bg-[var(--hairline-strong)] mx-1.5" />
          <button
            type="button"
            onClick={windowAction("minimize_window")}
            className="w-9 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            aria-label="Minimizar"
            title="Minimizar"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={windowAction("toggle_maximize_window")}
            className="w-9 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            aria-label="Maximizar ou restaurar"
            title="Maximizar"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={windowAction("close_window")}
            className="w-9 h-8 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-white hover:bg-[#E5484D] transition-colors cursor-pointer"
            aria-label="Fechar"
            title="Fechar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {isEmptyState ? (
        /* ================= Tela inicial ================= */
        <section className="grain relative flex-1 overflow-y-auto">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_50%_0%,rgba(139,124,255,0.09),transparent_70%)]"
          />
          <div className="relative z-[1] min-h-full flex flex-col justify-center max-w-[720px] mx-auto w-full px-8 py-10">
            <div className="label-mono text-[var(--text-dim)] mb-4 animate-rise" style={{ animationDelay: "0ms" }}>
              {now.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" }).replace(/\./g, "")}
              {" · "}
              {now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
            </div>
            <h1
              className="font-display text-[56px] leading-[0.95] tracking-[-0.01em] text-[var(--text-primary)] mb-3 animate-rise"
              style={{ animationDelay: "60ms" }}
            >
              <em className="not-italic">{getGreeting(userName).split(",")[0]},</em>{" "}
              <em className="italic text-white/70">{getGreeting(userName).split(", ")[1]}</em>
            </h1>
            <p className="text-[15px] text-[var(--text-secondary)] mb-8 animate-rise" style={{ animationDelay: "120ms" }}>
              O que vamos fazer agora? Converse, peça uma ação no PC ou comece com{" "}
              <code className="font-mono text-[13px] text-[var(--signal)]">/agent</code> para uma missão.
            </p>

            <div className="animate-rise" style={{ animationDelay: "180ms" }}>
              {composer("hero")}
            </div>

            <div className="grid grid-cols-2 gap-2.5 mt-5">
              {suggestions.map((s, idx) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.label}
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleSend(s.prompt)}
                    style={{ animationDelay: `${240 + idx * 50}ms` }}
                    className="group animate-rise flex items-center gap-3 p-3 rounded-[12px] border border-[var(--hairline)] bg-white/[0.015] hover:bg-white/[0.04] hover:border-[var(--hairline-strong)] transition-colors text-left cursor-pointer disabled:opacity-50"
                  >
                    <span className="w-8 h-8 rounded-[9px] bg-white/[0.04] border border-[var(--hairline)] flex items-center justify-center shrink-0 text-[var(--text-secondary)] group-hover:text-white transition-colors">
                      <Icon className="w-4 h-4" strokeWidth={1.7} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-[var(--text-primary)] truncate">{s.label}</span>
                      <span className="block label-mono text-[var(--text-dim)] mt-0.5">{s.hint}</span>
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--text-dim)] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition shrink-0" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-center gap-4 mt-8 label-mono text-[var(--text-dim)]">
              <span>
                <kbd className="text-[var(--text-muted)]">Ctrl K</kbd> paleta
              </span>
              <span>
                <kbd className="text-[var(--text-muted)]">Ctrl N</kbd> nova conversa
              </span>
              <span>
                <kbd className="text-[var(--text-muted)]">Ctrl /</kbd> atalhos
              </span>
            </div>
          </div>
        </section>
      ) : (
        /* ================= Conversa ================= */
        <div className="flex-1 flex flex-col min-h-0 relative">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-live="polite"
            aria-busy={isLoadingThread}
            aria-label="Mensagens da conversa"
            className="flex-1 overflow-y-auto scroll-stable"
          >
            <div className="max-w-[780px] mx-auto w-full px-8 pt-8 pb-6">
              {isLoadingThread ? (
                <div className="space-y-9" aria-label="Carregando mensagens">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="space-y-9">
                      <div className="flex justify-end">
                        <div className="skeleton h-10 w-[42%]" />
                      </div>
                      <div className="space-y-2.5">
                        <div className="skeleton h-3 w-24" />
                        <div className="skeleton h-3.5 w-[94%]" />
                        <div className="skeleton h-3.5 w-[86%]" />
                        <div className="skeleton h-3.5 w-[58%]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-8">
                  {displayMessages.map((m, idx) => {
                    const isUser = m.type === "user_message";
                    const messageId = m.id || `msg-${idx}`;
                    const isCopied = copiedMessageId === messageId;
                    const isSpeaking = speakingMessageId === messageId;
                    const actionsReady = !m.streaming && Boolean(m.content);
                    const showArtifacts =
                      !isUser &&
                      cleanArtifacts.length > 0 &&
                      ["workspace", "relatório", "entregue", ".md"].some((k) => m.content?.toLowerCase().includes(k));

                    if (isUser) {
                      return (
                        <div key={messageId} className="group flex flex-col items-end">
                          <div className="max-w-[78%] rounded-[16px] rounded-br-[6px] bg-[var(--ink-4)] border border-[var(--hairline)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)] selectable">
                            {m.attachments && m.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-2 mb-2">
                                {m.attachments.map((att, aIdx) => (
                                  <div
                                    key={att.id || aIdx}
                                    className="flex items-center gap-2 h-11 pl-1 pr-2.5 rounded-[9px] bg-black/25 border border-[var(--hairline)] max-w-[240px]"
                                  >
                                    {att.previewUrl ? (
                                      <img src={att.previewUrl} alt="" width="36" height="36" className="w-9 h-9 rounded-[6px] object-cover shrink-0" />
                                    ) : (
                                      <span className="w-9 h-9 rounded-[6px] bg-white/[0.05] flex items-center justify-center shrink-0">
                                        <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                                      </span>
                                    )}
                                    <span className="min-w-0">
                                      <span className="block text-[12px] truncate">{att.name}</span>
                                      <span className="block font-mono text-[10px] text-[var(--text-muted)]">
                                        {att.sizeBytes ? `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB` : "anexo"}
                                      </span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {/* Arquivos de texto anexados ficam no prompt enviado, mas não poluem o balão */}
                            <div className="whitespace-pre-wrap break-words">
                              {m.content.split("\n\n---\nArquivo anexado:")[0]}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 mt-1 h-7 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
                            <span className="font-mono text-[10px] text-[var(--text-dim)] mr-1.5 tabular-nums">
                              {formatTime(m.createdAt)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleEditMessage(m.content.split("\n\n---\nArquivo anexado:")[0])}
                              className={actionBtn}
                              title="Editar e reenviar"
                            >
                              <Pencil className="w-3 h-3" />
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(messageId, m.content)}
                              className={actionBtn}
                              title="Copiar"
                            >
                              {isCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              {isCopied ? "Copiado" : "Copiar"}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <article key={messageId} className="group relative">
                        {/* Rótulo técnico do assistente */}
                        <div className="flex items-center gap-2 mb-2.5 h-5">
                          <span className="w-5 h-5 rounded-[6px] bg-black border border-[var(--hairline-strong)] flex items-center justify-center overflow-hidden p-[3px]">
                            <img src="/logo.png" alt="" width="14" height="14" className="w-full h-full object-contain" />
                          </span>
                          <span className="label-mono text-[var(--text-secondary)]">Charlie</span>
                          {m.createdAt && (
                            <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums">{formatTime(m.createdAt)}</span>
                          )}
                          {m.model && !m.streaming && (
                            <span className="font-mono text-[10px] text-[var(--text-dim)] truncate">· {m.model}</span>
                          )}
                          {m.status === "cancelled" && <span className="label-mono text-amber-300/80">· interrompido</span>}
                          {m.status === "failed" && <span className="label-mono text-rose-300/90">· falhou</span>}
                        </div>

                        <div className="selectable space-y-3 text-[var(--text-primary)]">
                          {m.thought && (
                            <ThinkingBlock thought={m.thought} isStreaming={Boolean(m.streaming && !m.content)} />
                          )}

                          {m.tools && m.tools.length > 0 && (
                            <div className="flex flex-col gap-1.5">
                              {m.tools.map((t, tIdx) => (
                                <ToolExecutionBadge key={t.call_id || tIdx} tool={t} />
                              ))}
                            </div>
                          )}

                          {m.widget && <WidgetRegistry widget={m.widget} />}

                          <div className="prose-charlie max-w-none">
                            {m.content ? (
                              <RichContentRenderer content={m.content} isStreaming={Boolean(m.streaming)} />
                            ) : m.streaming ? (
                              <span className="flex items-center gap-2 text-[13px] text-[var(--text-muted)] h-6">
                                <span className="flex gap-1">
                                  {[0, 1, 2].map((d) => (
                                    <span
                                      key={d}
                                      className="w-1 h-1 rounded-full bg-[var(--signal)] animate-pulse"
                                      style={{ animationDelay: `${d * 160}ms` }}
                                    />
                                  ))}
                                </span>
                                raciocinando
                              </span>
                            ) : null}
                            {m.streaming && m.content && (
                              <span className="inline-block w-[7px] h-[15px] ml-0.5 bg-[var(--signal)] align-[-2px] animate-pulse rounded-[1px]" />
                            )}
                          </div>

                          {!m.streaming && m.fallbackFrom && (
                            <div
                              className="text-[11.5px] text-amber-200/80"
                              title="O modelo planejado falhou e um modelo de contingência respondeu."
                            >
                              Respondido por {m.model || "modelo de contingência"} — o {m.fallbackFrom} falhou.
                            </div>
                          )}

                          {showArtifacts && (
                            <div className="pt-1 space-y-1.5">
                              <div className="label-mono text-[var(--text-dim)] flex items-center gap-1.5">
                                <Sparkles className="w-3 h-3 text-[var(--signal)]" />
                                Produzido no workspace
                              </div>
                              {cleanArtifacts.slice(-2).map((art) => (
                                <button
                                  key={art.id}
                                  type="button"
                                  onClick={() => {
                                    if (!isWorkspaceOpen && onToggleWorkspace) onToggleWorkspace();
                                    onOpenArtifact?.(art.id);
                                  }}
                                  className="group/art w-full p-2.5 rounded-[10px] bg-[var(--ink-3)] border border-[var(--hairline)] hover:border-[var(--signal)]/40 flex items-center gap-3 text-left cursor-pointer transition-colors"
                                >
                                  <span className="w-8 h-8 rounded-[8px] bg-[var(--signal-dim)] flex items-center justify-center shrink-0">
                                    <FileText className="w-4 h-4 text-[var(--signal)]" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-[12.5px] font-medium truncate">{art.name}</span>
                                    <span className="block font-mono text-[10px] text-[var(--text-muted)]">
                                      {Math.round((art.sizeBytes || 0) / 1024) || 1} KB · abrir no painel
                                    </span>
                                  </span>
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover/art:text-white group-hover/art:translate-x-0.5 transition shrink-0" />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Ações: altura sempre reservada (sem layout shift ao terminar o streaming) */}
                        <div
                          className={`flex items-center gap-0.5 mt-2 -ml-2 h-7 transition-opacity ${
                            actionsReady
                              ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible"
                              : "invisible"
                          }`}
                          aria-hidden={!actionsReady}
                        >
                          <button
                            type="button"
                            tabIndex={actionsReady ? 0 : -1}
                            onClick={() => handleCopyMessage(messageId, m.content)}
                            className={actionBtn}
                          >
                            {isCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            {isCopied ? "Copiado" : "Copiar"}
                          </button>
                          <button
                            type="button"
                            tabIndex={actionsReady ? 0 : -1}
                            onClick={() => handleSpeakMessage(messageId, m.content)}
                            aria-pressed={isSpeaking}
                            className={`${actionBtn} ${isSpeaking ? "!text-[var(--signal)] bg-[var(--signal-dim)]" : ""}`}
                          >
                            <Volume2 className={`w-3 h-3 ${isSpeaking ? "animate-pulse" : ""}`} />
                            {isSpeaking ? "Parar" : "Ouvir"}
                          </button>
                          <button
                            type="button"
                            tabIndex={actionsReady ? 0 : -1}
                            onClick={() => handleRegenerateMessage(idx)}
                            disabled={isLoading}
                            className={`${actionBtn} disabled:opacity-40 disabled:cursor-not-allowed`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            Regenerar
                          </button>
                        </div>
                      </article>
                    );
                  })}

                  {showThinkingRow && (
                    <div className="flex items-center gap-2 h-5 animate-fade-in">
                      <span className="w-5 h-5 rounded-[6px] bg-black border border-[var(--hairline-strong)] flex items-center justify-center">
                        <Loader2 className="w-3 h-3 animate-spin text-[var(--signal)]" />
                      </span>
                      <span className="label-mono text-[var(--text-muted)]">Charlie está pensando…</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Ir para o fim (aparece só quando o usuário rolou para cima) */}
          {!isPinnedToBottom && (
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="absolute left-1/2 -translate-x-1/2 z-20 h-8 pl-2 pr-3 flex items-center gap-1.5 rounded-full bg-[var(--ink-4)]/95 backdrop-blur border border-[var(--hairline-strong)] text-[12px] text-[var(--text-secondary)] hover:text-white shadow-[0_10px_30px_-8px_rgba(0,0,0,0.8)] animate-pop cursor-pointer"
              style={{ bottom: 140 }}
            >
              <span className="w-5 h-5 rounded-full bg-white text-black flex items-center justify-center">
                <ArrowDown className="w-3 h-3 stroke-[2.5]" />
              </span>
              {isLoading ? "Acompanhar resposta" : "Ir para o fim"}
            </button>
          )}

          {/* Composer ancorado */}
          <div className="shrink-0 px-8 pb-5 pt-2 bg-gradient-to-t from-[var(--ink-2)] via-[var(--ink-2)] to-transparent">
            <div className="max-w-[780px] mx-auto w-full">{composer("dock")}</div>
          </div>
        </div>
      )}
    </div>
  );
};
