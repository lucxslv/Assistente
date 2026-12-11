import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/api", () => ({}));
vi.mock("../services/agentRuntimeStore", () => ({ agentRuntimeStore: {} }));
vi.mock("../services/toast", () => ({ toast: vi.fn() }));

const { panelActions, selectPanelOpen, workspace, workspaceStore } = await import("./workspaceStore");

const reset = (mode: "chat" | "work", threadId: string | null = "t1") =>
  workspaceStore.set((s) => ({
    mode,
    activeThreadId: threadId,
    panel: { ...s.panel, open: { chat: false, work: false }, tool: null, dismissed: [] },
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
