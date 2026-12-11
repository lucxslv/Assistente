import { createStore, useSelector } from "./store";
import { applyStreamEvent, finalizeStreaming } from "./streamReducer";
import { recordWorkEvent } from "./workBridge";
import { Message, MessageAttachment, Mode, Thread } from "../types";
import {
  cancelChatStream,
  createThread,
  deleteThread as apiDeleteThread,
  fetchThreadSteps,
  fetchThreads,
  humanizeErrorMessage,
  renameThread as apiRenameThread,
  sendChatMessageStream,
  updateThreadMode,
} from "../services/api";
import { agentRuntimeStore } from "../services/agentRuntimeStore";
import { toast } from "../services/toast";

/**
 * Estado compartilhado entre Chat e Work.
 *
 * Os dois modos usam as mesmas conversas, o mesmo histórico e o mesmo pipeline
 * de envio (sendMessage → applyStreamEvent). O que muda por modo:
 *  - a renderização (modes/chat vs modes/work);
 *  - no Work, os eventos também alimentam o runtime do agente (workBridge).
 */
export interface WorkspaceState {
  /** Modo da área principal. Ao abrir uma conversa, segue o modo dela. */
  mode: Mode;
  threads: Thread[];
  threadsLoaded: boolean;
  activeThreadId: string | null;
  /** Mensagens da conversa aberta. */
  messages: Message[];
  isLoadingThread: boolean;
  isStreaming: boolean;
  /** Texto de status enviado pelo servidor durante a execução (ex.: "Executando no Windows…"). */
  streamStatus: string | null;
  /** Rascunho do campo de mensagem: sobrevive à troca de modo. */
  draft: string;
  /** Painel direito (workspace): ferramentas do lado da conversa. */
  panel: PanelState;
}

export type PanelTool = "changes" | "terminal" | "files" | "preview" | "tasks";
/** Onde o painel fica: ao lado da conversa (direita/esquerda), embaixo ou flutuando sobre ela. */
export type PanelDock = "right" | "left" | "bottom" | "float";

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PanelState {
  /** Aberto por modo. O Chat sempre começa fechado. */
  open: Record<Mode, boolean>;
  /** Ferramenta ativa; null mostra o menu de ferramentas. */
  tool: PanelTool | null;
  /** Largura nas posições direita/esquerda. */
  width: number;
  dock: PanelDock;
  /** Altura na posição de baixo. */
  height: number;
  /** Posição e tamanho do painel flutuante (relativos à área da conversa); null = ainda não posicionado. */
  float: PanelRect | null;
  /** Ocupa toda a área principal (a conversa some até restaurar). */
  expanded: boolean;
  /** Recolhido numa faixa de ícones, sem fechar. */
  minimized: boolean;
  /** Aberto numa janela própria (só nesta execução; não é salvo). */
  detached: boolean;
  /** Pasta do projeto: base de Arquivos, Terminal e Alterações (git). */
  projectDir: string | null;
  previewUrl: string;
  /** Conversas Work em que o usuário fechou o painel: não abre sozinho de novo nelas. */
  dismissed: string[];
}

export const PANEL_MIN_WIDTH = 320;
export const PANEL_DEFAULT_WIDTH = 420;
export const PANEL_MIN_HEIGHT = 160;
export const PANEL_DEFAULT_HEIGHT = 300;
const DOCKS: PanelDock[] = ["right", "left", "bottom", "float"];
const PANEL_STORAGE_KEY = "charlie_workspace_panel_v1";
/** Conversa nova, ainda sem id: o fechamento manual vale para ela e passa ao id criado. */
const NEW_THREAD_KEY = "__new__";

function loadPanel(): PanelState {
  const base: PanelState = {
    open: { chat: false, work: false },
    tool: null,
    width: PANEL_DEFAULT_WIDTH,
    dock: "right",
    height: PANEL_DEFAULT_HEIGHT,
    float: null,
    expanded: false,
    minimized: false,
    detached: false,
    projectDir: null,
    previewUrl: "http://localhost:3000",
    dismissed: [],
  };
  try {
    const saved = JSON.parse(localStorage.getItem(PANEL_STORAGE_KEY) || "{}");
    return {
      ...base,
      open: { chat: false, work: Boolean(saved.workOpen) },
      tool: saved.tool ?? null,
      width: typeof saved.width === "number" ? saved.width : base.width,
      dock: DOCKS.includes(saved.dock) ? saved.dock : base.dock,
      height: typeof saved.height === "number" ? saved.height : base.height,
      float: saved.float && typeof saved.float.width === "number" ? saved.float : null,
      expanded: Boolean(saved.expanded),
      minimized: Boolean(saved.minimized),
      projectDir: saved.projectDir ?? null,
      previewUrl: saved.previewUrl || base.previewUrl,
    };
  } catch {
    return base;
  }
}

function savePanel(p: PanelState) {
  try {
    localStorage.setItem(
      PANEL_STORAGE_KEY,
      JSON.stringify({
        workOpen: p.open.work,
        tool: p.tool,
        width: p.width,
        dock: p.dock,
        height: p.height,
        float: p.float,
        expanded: p.expanded,
        minimized: p.minimized,
        projectDir: p.projectDir,
        previewUrl: p.previewUrl,
      })
    );
  } catch {
    /* armazenamento cheio ou bloqueado: segue só em memória */
  }
}

export const workspaceStore = createStore<WorkspaceState>({
  mode: "chat",
  threads: [],
  threadsLoaded: false,
  activeThreadId: null,
  messages: [],
  isLoadingThread: false,
  isStreaming: false,
  streamStatus: null,
  draft: "",
  panel: loadPanel(),
});

export function useWorkspace<T>(selector: (s: WorkspaceState) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSelector(workspaceStore.subscribe, workspaceStore.get, selector, isEqual);
}

// ---------------------------------------------------------------------------
// Seletores
// ---------------------------------------------------------------------------
export const threadMode = (t: Thread | undefined | null): Mode => (t?.mode === "work" ? "work" : "chat");

export const selectActiveThread = (s: WorkspaceState) =>
  s.activeThreadId ? s.threads.find((t) => t.id === s.activeThreadId) ?? null : null;

/** Há conversa com conteúdo aberta: trocar de modo precisa de uma escolha (continuar ou nova). */
export const selectNeedsModeChoice = (s: WorkspaceState) => Boolean(s.activeThreadId) && s.messages.length > 0;

export const selectPanelOpen = (s: WorkspaceState) => s.panel.open[s.mode];

export const DEFAULT_THREAD_NAME: Record<Mode, string> = {
  chat: "Nova conversa",
  work: "Nova sessão Work",
};

// ---------------------------------------------------------------------------
// Internos
// ---------------------------------------------------------------------------
const DELETE_UNDO_MS = 5000;
const pendingDeletes = new Map<string, ReturnType<typeof setTimeout>>();
/** Conversa recém-criada: não há o que buscar (evita piscar o skeleton). */
let skipFetchFor: string | null = null;
/** Ignora respostas de carregamento atrasadas quando o usuário já trocou de conversa. */
let loadToken = 0;
let abortController: AbortController | null = null;
let activeRequestId: string | null = null;

const set = workspaceStore.set;
const get = workspaceStore.get;

const patchMessages = (threadId: string | null, fn: (msgs: Message[]) => Message[]) => {
  // Atualizações do stream só valem para a conversa que está aberta.
  if (get().activeThreadId !== threadId) return;
  set((s) => ({ messages: fn(s.messages) }));
};

const updateThread = (id: string, patch: Partial<Thread>) =>
  set((s) => ({ threads: s.threads.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

const insertThreadAt = (thread: Thread, index: number) =>
  set((s) => {
    if (s.threads.some((t) => t.id === thread.id)) return {};
    const next = [...s.threads];
    next.splice(Math.min(index, next.length), 0, thread);
    return { threads: next };
  });

async function loadMessages(threadId: string) {
  const token = ++loadToken;
  set({ isLoadingThread: true });
  try {
    const steps = await fetchThreadSteps(threadId);
    if (token !== loadToken || get().activeThreadId !== threadId) return;
    set({ messages: steps, isLoadingThread: false });
  } catch (err) {
    console.error("Erro ao carregar mensagens:", err);
    if (token !== loadToken) return;
    set({ isLoadingThread: false });
    toast("Não foi possível carregar esta conversa", { variant: "error" });
  }
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------
export const workspace = {
  setDraft(draft: string) {
    set({ draft });
  },

  async loadThreads() {
    try {
      const data = await fetchThreads();
      const local = get().threads;
      const next = data
        .filter((t) => !pendingDeletes.has(t.id))
        .map((t) => {
          // Servidor antigo (sem o campo): preserva o modo conhecido localmente.
          const known = local.find((l) => l.id === t.id);
          return { ...t, mode: t.mode ?? known?.mode ?? "chat" };
        });
      set({ threads: next, threadsLoaded: true });
    } catch (err) {
      console.error("Erro ao carregar conversas:", err);
    }
  },

  selectThread(id: string) {
    const s = get();
    if (id === s.activeThreadId) return;
    const thread = s.threads.find((t) => t.id === id);
    set({
      activeThreadId: id,
      mode: threadMode(thread),
      messages: [],
      streamStatus: null,
    });
    if (skipFetchFor === id) {
      skipFetchFor = null;
      set({ isLoadingThread: false });
      return;
    }
    loadMessages(id);
  },

  /** Nova conversa em rascunho: só é criada no servidor no primeiro envio. */
  startNew(mode: Mode = get().mode) {
    loadToken++;
    set((s) => ({
      activeThreadId: null,
      messages: [],
      mode,
      isLoadingThread: false,
      streamStatus: null,
      panel: { ...s.panel, dismissed: s.panel.dismissed.filter((d) => d !== NEW_THREAD_KEY) },
    }));
  },

  /**
   * Troca o modo da área principal.
   * - Sem conversa aberta (ou vazia): muda o modo do rascunho / da conversa vazia.
   * - Com conteúdo: `carry = "continue"` leva a mesma conversa (e o histórico) para o
   *   outro modo; `carry = "new"` abre um rascunho novo no modo escolhido.
   */
  async setMode(mode: Mode, carry: "continue" | "new" = "continue") {
    const s = get();
    if (s.mode === mode && carry === "continue") return;
    const active = selectActiveThread(s);

    if (!active || carry === "new") {
      workspace.startNew(mode);
      return;
    }

    const previous = threadMode(active);
    set({ mode });
    if (previous === mode) return;
    updateThread(active.id, { mode });
    try {
      await updateThreadMode(active.id, mode);
    } catch (err) {
      console.error("Erro ao trocar o modo:", err);
      updateThread(active.id, { mode: previous });
      if (get().activeThreadId === active.id) set({ mode: previous });
      toast("Não foi possível mover a conversa para o outro modo", { variant: "error" });
    }
  },

  async sendMessage(
    rawText: string,
    opts: {
      skipTts?: boolean;
      images?: Array<{ mime_type: string; data: string }>;
      attachments?: MessageAttachment[];
    } = {}
  ) {
    let text = rawText;
    if ((!text.trim() && !opts.attachments?.length) || get().isStreaming) return;

    // "/work objetivo" (ou o antigo "/agent") no Chat abre uma sessão Work com o objetivo.
    const slash = text.trim().match(/^\/(work|agent)\s+([\s\S]+)/i) || text.trim().match(/^agente:\s*([\s\S]+)/i);
    if (slash) {
      text = (slash[2] ?? slash[1]).trim();
      if (get().mode !== "work") workspace.startNew("work");
    }

    const mode = get().mode;
    set({ isStreaming: true, streamStatus: null });

    // 1. Garante a conversa (criada com o modo certo no primeiro envio)
    let threadId = get().activeThreadId;
    if (!threadId) {
      try {
        const created = await createThread(DEFAULT_THREAD_NAME[mode], mode);
        threadId = created.id;
        skipFetchFor = null;
        set((s) => ({
          threads: [{ ...created, mode }, ...s.threads.filter((t) => t.id !== created.id)],
          activeThreadId: created.id,
          // Quem fechou o painel antes do primeiro envio continua com ele fechado.
          panel: s.panel.dismissed.includes(NEW_THREAD_KEY)
            ? { ...s.panel, dismissed: s.panel.dismissed.map((d) => (d === NEW_THREAD_KEY ? created.id : d)) }
            : s.panel,
        }));
      } catch (err) {
        console.error("Erro ao criar conversa:", err);
        set({ isStreaming: false });
        toast("Não foi possível iniciar a conversa. Verifique a conexão.", { variant: "error" });
        return;
      }
    }

    if (mode === "work") {
      agentRuntimeStore.ensureConversationalSession(text, "Charlie", threadId);
    }

    // 2. Mensagens otimistas
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const assistantId = `asst-${Date.now()}`;
    const now = new Date().toISOString();
    patchMessages(threadId, (msgs) => [
      ...msgs,
      {
        id: `temp-${Date.now()}`,
        name: "Usuário",
        type: "user_message",
        content: text,
        attachments: opts.attachments,
        request_id: requestId,
        createdAt: now,
      },
      {
        id: assistantId,
        name: "Charlie",
        type: "assistant_message",
        content: "",
        createdAt: now,
        streaming: true,
        status: "in_progress",
        request_id: requestId,
        tools: [],
      },
    ]);

    // 3. Stream
    activeRequestId = requestId;
    abortController = new AbortController();
    const tid = threadId;
    let reply = "";
    let failed = false;
    try {
      await sendChatMessageStream(
        text,
        tid,
        (ev) => {
          if (ev.type === "status") {
            const st = typeof ev.data === "string" ? ev.data : ev.data?.text || ev.data?.status || null;
            if (get().activeThreadId === tid) set({ streamStatus: st });
            return;
          }
          if (ev.type === "done") reply = ev.data?.reply || "";
          if (ev.type === "error") failed = true;
          patchMessages(tid, (msgs) => msgs.map((m) => (m.id === assistantId ? applyStreamEvent(m, ev) : m)));
          if (mode === "work") recordWorkEvent(ev);
        },
        opts.skipTts ?? true,
        undefined,
        {
          signal: abortController.signal,
          requestId,
          attachments: opts.attachments as any,
          images: opts.images,
        }
      );
    } catch (err: any) {
      const aborted = err?.name === "AbortError";
      failed = !aborted;
      patchMessages(tid, (msgs) =>
        msgs.map((m) =>
          m.id === assistantId
            ? finalizeStreaming(m, aborted ? "cancelled" : "failed", aborted ? "Geração interrompida pelo usuário." : humanizeErrorMessage(err))
            : m
        )
      );
    } finally {
      // Stream terminou sem evento "done": não deixa a mensagem presa em "gerando".
      patchMessages(tid, (msgs) =>
        msgs.map((m) => (m.id === assistantId ? finalizeStreaming(m, "cancelled", "Resposta interrompida.") : m))
      );
      if (activeRequestId === requestId) {
        activeRequestId = null;
        abortController = null;
      }
      set({ isStreaming: false, streamStatus: null });
      if (mode === "work") {
        const session = agentRuntimeStore.getSession();
        if (session?.threadId === tid && session.status !== "failed") {
          if (failed) agentRuntimeStore.setStatus("failed");
          else agentRuntimeStore.completeConversationalSession(reply || "Execução concluída.");
        }
      }
      // Títulos automáticos e ordem por atividade vêm do servidor
      workspace.loadThreads();
    }
  },

  async stopGeneration() {
    const tid = get().activeThreadId;
    abortController?.abort();
    await cancelChatStream(activeRequestId, tid);
    set({ isStreaming: false, streamStatus: null });
    patchMessages(tid, (msgs) => msgs.map((m) => finalizeStreaming(m, "cancelled", "Geração interrompida pelo usuário.")));
    if (get().mode === "work" && agentRuntimeStore.getSession()?.threadId === tid) {
      agentRuntimeStore.cancelAgent();
    }
  },

  /** Reenvia o pedido do usuário que originou a resposta `messageId`. */
  regenerate(messageId: string) {
    const msgs = get().messages;
    const idx = msgs.findIndex((m) => m.id === messageId);
    for (let i = idx - 1; i >= 0; i--) {
      if (msgs[i].type === "user_message" && msgs[i].content) {
        workspace.sendMessage(msgs[i].content);
        return;
      }
    }
  },

  async renameThread(id: string, name: string) {
    const previous = get().threads.find((t) => t.id === id)?.name;
    updateThread(id, { name });
    try {
      await apiRenameThread(id, name);
    } catch (err) {
      console.error("Erro ao renomear conversa:", err);
      if (previous !== undefined) updateThread(id, { name: previous });
      toast("Não foi possível renomear a conversa", { variant: "error" });
    }
  },

  /** Exclusão otimista: some na hora e só vai ao servidor depois da janela de "Desfazer". */
  deleteThread(id: string) {
    const s = get();
    const index = s.threads.findIndex((t) => t.id === id);
    if (index < 0 || pendingDeletes.has(id)) return;
    const thread = s.threads[index];
    const wasActive = s.activeThreadId === id;

    set((st) => ({ threads: st.threads.filter((t) => t.id !== id) }));
    if (wasActive) workspace.startNew(threadMode(thread));

    const commit = async () => {
      pendingDeletes.delete(id);
      try {
        await apiDeleteThread(id);
      } catch (err) {
        console.error("Erro ao excluir conversa:", err);
        insertThreadAt(thread, index);
        toast("Não foi possível excluir a conversa", { variant: "error" });
      }
    };
    pendingDeletes.set(id, setTimeout(commit, DELETE_UNDO_MS));

    toast(`"${thread.name || "Conversa"}" excluída`, {
      duration: DELETE_UNDO_MS,
      action: {
        label: "Desfazer",
        onClick: () => {
          const timer = pendingDeletes.get(id);
          if (!timer) return;
          clearTimeout(timer);
          pendingDeletes.delete(id);
          insertThreadAt(thread, index);
          if (wasActive) workspace.selectThread(id);
        },
      },
    });
  },

  /** Confirma exclusões pendentes (a janela vai fechar). */
  flushPendingDeletes() {
    pendingDeletes.forEach((timer, id) => {
      clearTimeout(timer);
      apiDeleteThread(id).catch(() => {});
    });
    pendingDeletes.clear();
  },

  /** Limpa as mensagens da tela (não apaga no servidor), com "Desfazer". */
  clearScreen() {
    const { messages, activeThreadId } = get();
    if (messages.length === 0) return;
    set({ messages: [] });
    toast("Mensagens removidas da tela", {
      action: {
        label: "Desfazer",
        onClick: () => {
          if (get().activeThreadId === activeThreadId) set({ messages });
        },
      },
    });
  },

  /** Sessão encerrada: volta ao estado inicial. */
  reset() {
    loadToken++;
    abortController?.abort();
    set({
      mode: "chat",
      threads: [],
      threadsLoaded: false,
      activeThreadId: null,
      messages: [],
      isLoadingThread: false,
      isStreaming: false,
      streamStatus: null,
      draft: "",
    });
  },
};

// ---------------------------------------------------------------------------
// Painel direito
// ---------------------------------------------------------------------------
/**
 * Com menos de ~85 colunas as tabelas do PowerShell quebram o nome letra por letra
 * (e o que já saiu não se reorganiza). Ao abrir o Terminal o painel cresce até aqui.
 */
export const TERMINAL_MIN_WIDTH = 640;

const widthFor = (tool: PanelTool | null, width: number, dock: PanelDock) => {
  if (tool !== "terminal" || (dock !== "right" && dock !== "left") || width >= TERMINAL_MIN_WIDTH) return width;
  const max = typeof window === "undefined" ? TERMINAL_MIN_WIDTH : Math.round(window.innerWidth * 0.6);
  return Math.max(width, Math.min(TERMINAL_MIN_WIDTH, max));
};

const setPanel = (fn: (p: PanelState, s: WorkspaceState) => Partial<PanelState>) =>
  set((s) => {
    const next = { ...s.panel, ...fn(s.panel, s) };
    const panel = next.tool !== s.panel.tool || (next.open[s.mode] && !s.panel.open[s.mode])
      ? { ...next, width: next.open[s.mode] ? widthFor(next.tool, next.width, next.dock) : next.width }
      : next;
    savePanel(panel);
    return { panel };
  });

/**
 * Com o painel numa janela própria, abrir/alternar aqui leva a essa janela (registrado por
 * services/panelWindow.ts). Mantém o store sem dependência da API de janelas.
 */
let detachedHandler: ((tool?: PanelTool | null) => void) | null = null;
export const setDetachedPanelHandler = (fn: typeof detachedHandler) => {
  detachedHandler = fn;
};

export const panelActions = {
  /** Abre ou fecha no modo atual. Fechar à mão no Work impede a abertura automática nesta conversa. */
  toggle() {
    const { mode, panel } = get();
    if (panel.detached && detachedHandler) return detachedHandler();
    if (panel.open[mode]) panelActions.close();
    else panelActions.open();
  },
  open(tool?: PanelTool | null) {
    if (get().panel.detached && detachedHandler) {
      if (tool !== undefined) setPanel(() => ({ tool }));
      return detachedHandler(tool);
    }
    setPanel((p, s) => ({ open: { ...p.open, [s.mode]: true }, minimized: false, ...(tool !== undefined ? { tool } : {}) }));
  },
  close() {
    setPanel((p, s) => {
      const key = s.activeThreadId ?? NEW_THREAD_KEY;
      return {
        open: { ...p.open, [s.mode]: false },
        dismissed: s.mode === "work" && !p.dismissed.includes(key) ? [...p.dismissed, key] : p.dismissed,
      };
    });
  },
  /** Atalho de ferramenta: abre nela; se já está nela, fecha. */
  toggleTool(tool: PanelTool) {
    const { mode, panel } = get();
    if (panel.open[mode] && panel.tool === tool && !panel.minimized && !panel.detached) panelActions.close();
    else panelActions.open(tool);
  },
  setTool(tool: PanelTool | null) {
    setPanel(() => ({ tool }));
  },
  setWidth(width: number) {
    const max = Math.max(PANEL_MIN_WIDTH, Math.round(window.innerWidth * 0.6));
    setPanel(() => ({ width: Math.min(max, Math.max(PANEL_MIN_WIDTH, Math.round(width))) }));
  },
  setHeight(height: number) {
    const max = Math.max(PANEL_MIN_HEIGHT, Math.round(window.innerHeight * 0.75));
    setPanel(() => ({ height: Math.min(max, Math.max(PANEL_MIN_HEIGHT, Math.round(height))) }));
  },
  setFloat(float: PanelRect) {
    setPanel(() => ({
      float: {
        x: Math.max(0, Math.round(float.x)),
        y: Math.max(0, Math.round(float.y)),
        width: Math.max(PANEL_MIN_WIDTH, Math.round(float.width)),
        height: Math.max(PANEL_MIN_HEIGHT, Math.round(float.height)),
      },
    }));
  },
  /** "Mover para": troca a posição e volta ao tamanho normal (sai de expandido e minimizado). */
  setDock(dock: PanelDock) {
    setPanel((p, s) => ({ dock, expanded: false, minimized: false, open: { ...p.open, [s.mode]: true } }));
  },
  /** Ctrl+Shift+\: ocupa a área principal ou volta à posição anterior. Abre o painel se estiver fechado. */
  toggleExpanded() {
    const { mode, panel } = get();
    if (panel.detached && detachedHandler) return detachedHandler();
    if (!panel.open[mode]) {
      setPanel((p) => ({ open: { ...p.open, [mode]: true }, expanded: true, minimized: false }));
      return;
    }
    setPanel((p) => ({ expanded: !p.expanded, minimized: false }));
  },
  /** Recolhe numa faixa de ícones na mesma borda, ou restaura. */
  toggleMinimized() {
    setPanel((p) => ({ minimized: !p.minimized, expanded: false }));
  },
  /** Releitura do que a janela do painel salvou (pasta, URL, ferramenta) ao devolvê-lo ao app. */
  reloadSavedPrefs() {
    const saved = loadPanel();
    setPanel(() => ({ projectDir: saved.projectDir, previewUrl: saved.previewUrl, tool: saved.tool }));
  },
  setDetached(detached: boolean) {
    setPanel((p, s) => (detached ? { detached } : { detached, open: { ...p.open, [s.mode]: true }, minimized: false }));
  },
  setProjectDir(projectDir: string | null) {
    setPanel(() => ({ projectDir: projectDir?.trim() || null }));
  },
  setPreviewUrl(previewUrl: string) {
    setPanel(() => ({ previewUrl }));
  },
  /**
   * Abertura automática (diff gerado, aprovação pendente). Só no Work, só se fechado e
   * se o usuário não fechou o painel nesta conversa.
   */
  autoOpen(tool: PanelTool) {
    const { mode, panel, activeThreadId } = get();
    if (mode !== "work" || panel.open.work || panel.detached) return;
    if (panel.dismissed.includes(activeThreadId ?? NEW_THREAD_KEY)) return;
    panelActions.open(tool);
  },
};
