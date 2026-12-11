import { panelActions, PanelTool, setDetachedPanelHandler, workspace, workspaceStore, WorkspaceState } from "../state/workspaceStore";

/**
 * Painel de workspace numa janela própria ("Abrir em nova janela").
 *
 * A janela principal continua dona da conversa (envio, streaming, histórico) e espelha o que o
 * painel precisa por eventos do Tauri. A janela do painel só lê; o que ela produz para a conversa
 * (texto no pedido, "ver na conversa") volta como evento para a principal.
 */

export const PANEL_WINDOW_LABEL = "workspace";
const EV = {
  sync: "workspace://sync",
  hello: "workspace://hello",
  draft: "workspace://draft",
  focusStep: "workspace://focus-step",
  tool: "workspace://tool",
  pty: "workspace://pty",
} as const;

/** Shell interativo aberto pela janela do painel; a principal o encerra quando ela fecha. */
let panelWindowPty: string | null = null;

async function killPanelWindowPty() {
  const id = panelWindowPty;
  panelWindowPty = null;
  if (!id) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("pty_kill", { id }).catch(() => {});
}

export type PanelSnapshot = Pick<WorkspaceState, "mode" | "activeThreadId" | "messages" | "isStreaming" | "threads">;

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Esta é a janela do painel (aberta com ?panel=1). */
export const isPanelWindow = () => typeof location !== "undefined" && new URLSearchParams(location.search).get("panel") === "1";

export function snapshotOf(s: WorkspaceState): PanelSnapshot {
  return { mode: s.mode, activeThreadId: s.activeThreadId, messages: s.messages, isStreaming: s.isStreaming, threads: s.threads };
}

async function emit(event: string, payload?: unknown) {
  const { emit } = await import("@tauri-apps/api/event");
  await emit(event, payload);
}

async function getPanelWindow() {
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  return WebviewWindow.getByLabel(PANEL_WINDOW_LABEL);
}

async function focusPanelWindow(tool?: PanelTool | null) {
  const w = await getPanelWindow();
  if (!w) {
    panelActions.setDetached(false);
    return;
  }
  if (tool) await emit(EV.tool, tool);
  await w.unminimize();
  await w.show();
  await w.setFocus();
}

/* ───────────────────────── janela principal ───────────────────────── */

/** Tira o painel do app e abre (ou traz para a frente) a janela dele. */
export async function openPanelWindow() {
  if (!isTauri()) return;
  if (await getPanelWindow()) return focusPanelWindow();
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const w = new WebviewWindow(PANEL_WINDOW_LABEL, {
    url: "/?panel=1",
    title: "Workspace · Charlie",
    width: 560,
    height: 780,
    minWidth: 360,
    minHeight: 420,
    decorations: false,
  });
  await new Promise<void>((resolve, reject) => {
    w.once("tauri://created", () => resolve());
    w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
  });
  panelActions.setDetached(true);
  // Fechar a janela devolve o painel ao app, com o que foi escolhido lá (pasta, ferramenta).
  w.once("tauri://destroyed", () => {
    // O terminal da janela principal segue vivo (volta com o painel); o da janela fechada não.
    killPanelWindowPty();
    panelActions.reloadSavedPrefs();
    panelActions.setDetached(false);
  });
}

/**
 * Na janela principal: espelha a conversa para a janela do painel enquanto ela existir e
 * recebe de volta pedidos de texto e de foco. Devolve a função de limpeza.
 */
export function startPanelHost(): () => void {
  if (!isTauri() || isPanelWindow()) return () => {};
  const offs: Array<() => void> = [];
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: PanelSnapshot | null = null;

  const send = () => {
    timer = null;
    const s = workspaceStore.get();
    if (!s.panel.detached) return;
    last = snapshotOf(s);
    emit(EV.sync, last).catch(() => {});
  };
  // Streaming muda a mensagem várias vezes por segundo: agrupa em ~120ms.
  offs.push(
    workspaceStore.subscribe(() => {
      const s = workspaceStore.get();
      if (!s.panel.detached) return;
      const snap = snapshotOf(s);
      if (last && (Object.keys(snap) as Array<keyof PanelSnapshot>).every((k) => snap[k] === last![k])) return;
      if (!timer) timer = setTimeout(send, 120);
    })
  );

  setDetachedPanelHandler((tool) => {
    focusPanelWindow(tool).catch(() => panelActions.setDetached(false));
  });
  offs.push(() => setDetachedPanelHandler(null));

  import("@tauri-apps/api/event").then(async ({ listen }) => {
    const fns = await Promise.all([
      listen(EV.hello, () => {
        last = null;
        send();
      }),
      listen<{ text: string; mode: "replace" | "append" }>(EV.draft, async (e) => {
        const cur = workspaceStore.get().draft;
        const { text, mode } = e.payload;
        workspace.setDraft(mode === "append" && cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text);
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().setFocus().catch(() => {});
        window.dispatchEvent(new Event("charlie:focus-composer"));
      }),
      listen<string>(EV.pty, (e) => {
        panelWindowPty = e.payload;
      }),
      listen<string>(EV.focusStep, async (e) => {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().setFocus().catch(() => {});
        window.dispatchEvent(new CustomEvent("charlie:focus-step", { detail: e.payload }));
      }),
    ]);
    if (alive) offs.push(...fns);
    else fns.forEach((f) => f());
  });

  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
    offs.forEach((f) => f());
  };
}

/* ───────────────────────── janela do painel ───────────────────────── */

/** Na janela do painel: recebe a conversa da principal e manda de volta texto e foco. */
export function startPanelClient(): () => void {
  if (!isTauri()) return () => {};
  const offs: Array<() => void> = [];
  let alive = true;
  const onFocusStep = (e: Event) => emit(EV.focusStep, (e as CustomEvent<string>).detail).catch(() => {});
  window.addEventListener("charlie:focus-step", onFocusStep);
  offs.push(() => window.removeEventListener("charlie:focus-step", onFocusStep));

  import("@tauri-apps/api/event").then(async ({ listen }) => {
    const fns = await Promise.all([
      listen<PanelSnapshot>(EV.sync, (e) => workspaceStore.set(e.payload)),
      listen<PanelTool>(EV.tool, (e) => panelActions.setTool(e.payload)),
    ]);
    if (!alive) return fns.forEach((f) => f());
    offs.push(...fns);
    emit(EV.hello).catch(() => {});
  });

  return () => {
    alive = false;
    offs.forEach((f) => f());
  };
}

/** Na janela do painel: avisa a principal do shell aberto aqui (um por vez; reiniciar troca o id). */
export function reportPanelWindowPty(id: string) {
  emit(EV.pty, id).catch(() => {});
}

/** Texto para o campo de mensagem: na janela do painel vai para a principal. */
export function sendDraftToMain(text: string, mode: "replace" | "append") {
  emit(EV.draft, { text, mode }).catch(() => {});
}
