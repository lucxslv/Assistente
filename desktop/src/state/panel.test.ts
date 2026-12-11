import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/api", () => ({}));
vi.mock("../services/agentRuntimeStore", () => ({ agentRuntimeStore: {} }));
vi.mock("../services/toast", () => ({ toast: vi.fn() }));

const { panelActions, selectPanelOpen, setDetachedPanelHandler, workspace, workspaceStore } = await import("./workspaceStore");

const reset = (mode: "chat" | "work", threadId: string | null = "t1") =>
  workspaceStore.set((s) => ({
    mode,
    activeThreadId: threadId,
    panel: {
      ...s.panel,
      open: { chat: false, work: false },
      tool: null,
      dismissed: [],
      dock: "right",
      expanded: false,
      minimized: false,
      detached: false,
    },
  }));

describe("painel de workspace", () => {
  beforeEach(() => reset("work"));

  it("guarda aberto/fechado por modo; o Chat começa fechado", () => {
    reset("chat");
    expect(selectPanelOpen(workspaceStore.get())).toBe(false);
    panelActions.toggle();
    expect(workspaceStore.get().panel.open).toEqual({ chat: true, work: false });
  });

  it("atalho de ferramenta abre nela e, de novo, fecha", () => {
    panelActions.toggleTool("terminal");
    expect(workspaceStore.get().panel).toMatchObject({ tool: "terminal", open: { work: true } });
    panelActions.toggleTool("changes");
    expect(workspaceStore.get().panel).toMatchObject({ tool: "changes", open: { work: true } });
    panelActions.toggleTool("changes");
    expect(workspaceStore.get().panel.open.work).toBe(false);
  });

  it("abre sozinho no Work, mas não depois de o usuário fechar nesta conversa", () => {
    panelActions.autoOpen("changes");
    expect(workspaceStore.get().panel).toMatchObject({ tool: "changes", open: { work: true } });
    panelActions.close();
    panelActions.autoOpen("terminal");
    expect(workspaceStore.get().panel.open.work).toBe(false);
    // Outra conversa: volta a abrir sozinho.
    workspaceStore.set({ activeThreadId: "t2" });
    panelActions.autoOpen("terminal");
    expect(workspaceStore.get().panel.open.work).toBe(true);
  });

  it("nunca abre sozinho no Chat", () => {
    reset("chat");
    panelActions.autoOpen("changes");
    expect(workspaceStore.get().panel.open.chat).toBe(false);
  });

  it("salva ferramenta e pasta do projeto", () => {
    panelActions.open("files");
    panelActions.setProjectDir("  C:\\proj  ");
    const saved = JSON.parse(localStorage.getItem("charlie_workspace_panel_v1")!);
    expect(saved).toMatchObject({ tool: "files", projectDir: "C:\\proj", workOpen: true });
  });
});

describe("painel numa conversa nova (sem id)", () => {
  it("o fechamento manual vale antes de a conversa existir e some com outra conversa nova", () => {
    reset("work", null);
    panelActions.close();
    panelActions.autoOpen("changes");
    expect(workspaceStore.get().panel.open.work).toBe(false);
    workspace.startNew("work");
    panelActions.autoOpen("changes");
    expect(workspaceStore.get().panel.open.work).toBe(true);
  });
});

describe("largura do terminal", () => {
  it("abrir o Terminal alarga o painel até a largura mínima, sem encolher um painel largo", () => {
    reset("work");
    vi.stubGlobal("window", { innerWidth: 1600 });
    workspaceStore.set((s) => ({ panel: { ...s.panel, width: 420 } }));
    panelActions.toggleTool("terminal");
    expect(workspaceStore.get().panel.width).toBe(640);
    workspaceStore.set((s) => ({ panel: { ...s.panel, width: 900 } }));
    panelActions.setTool("changes");
    panelActions.setTool("terminal");
    expect(workspaceStore.get().panel.width).toBe(900);
    vi.unstubAllGlobals();
  });
});

describe("posição, expandir e minimizar", () => {
  beforeEach(() => reset("work"));

  it("mover para outra posição abre o painel e sai de expandido/minimizado", () => {
    panelActions.toggleExpanded();
    expect(workspaceStore.get().panel).toMatchObject({ expanded: true, open: { work: true } });
    panelActions.setDock("bottom");
    expect(workspaceStore.get().panel).toMatchObject({ dock: "bottom", expanded: false, minimized: false });
    const saved = JSON.parse(localStorage.getItem("charlie_workspace_panel_v1")!);
    expect(saved.dock).toBe("bottom");
  });

  it("expandir alterna; minimizar recolhe sem fechar e tira do expandido", () => {
    panelActions.open("changes");
    panelActions.toggleExpanded();
    panelActions.toggleMinimized();
    expect(workspaceStore.get().panel).toMatchObject({ minimized: true, expanded: false, open: { work: true } });
    // Atalho da mesma ferramenta com o painel minimizado restaura em vez de fechar.
    panelActions.toggleTool("changes");
    expect(workspaceStore.get().panel).toMatchObject({ minimized: false, open: { work: true } });
  });

  it("altura e flutuante respeitam os mínimos", () => {
    vi.stubGlobal("window", { innerWidth: 1600, innerHeight: 900 });
    panelActions.setHeight(40);
    expect(workspaceStore.get().panel.height).toBe(160);
    panelActions.setFloat({ x: -20, y: 10.4, width: 100, height: 100 });
    expect(workspaceStore.get().panel.float).toEqual({ x: 0, y: 10, width: 320, height: 160 });
    vi.unstubAllGlobals();
  });

  it("com o painel em janela própria, alternar leva à janela e nada abre sozinho aqui", () => {
    const calls: Array<string | null | undefined> = [];
    setDetachedPanelHandler((tool) => calls.push(tool));
    panelActions.setDetached(true);
    panelActions.toggle();
    panelActions.open("terminal");
    panelActions.autoOpen("changes");
    expect(calls).toEqual([undefined, "terminal"]);
    expect(workspaceStore.get().panel.tool).toBe("terminal");
    panelActions.setDetached(false);
    expect(workspaceStore.get().panel).toMatchObject({ detached: false, open: { work: true } });
    setDetachedPanelHandler(null);
  });
});
