import { describe, expect, it } from "vitest";
import { Message } from "../../../types";
import { deriveSessionContext, sessionSummaryMarkdown, stepAnchor } from "./sessionContext";

const user = (id: string, content: string): Message => ({ id, name: "Você", type: "user_message", content });
const reply = (id: string, tools: Message["tools"], extra: Partial<Message> = {}): Message => ({
  id,
  name: "Charlie",
  type: "assistant_message",
  content: "ok",
  tools,
  ...extra,
});

describe("deriveSessionContext", () => {
  const messages: Message[] = [
    user("u1", "Organize o backup"),
    reply("a1", [
      { name: "list_directory", args: { path: "C:/scripts" }, status: "completed", duration_ms: 40 },
      { name: "read_file", args: { path: "C:/scripts/backup.ps1" }, status: "completed" },
      { name: "edit_file", args: { path: "C:/scripts/backup.ps1", old_string: "a\nb", new_string: "a\nc\nd" }, status: "completed" },
      { name: "run_command", args: { command: "powershell -File backup.ps1" }, status: "completed", result: "ok" },
    ]),
    user("u2", "Agora crie um log"),
    reply("a2", [
      { name: "write_file", args: { path: "C:/scripts/log.txt", content: "x\ny" }, status: "completed" },
      { name: "edit_file", args: { path: "C:/scripts/backup.ps1", old_string: "d", new_string: "e" }, status: "completed" },
      { name: "run_command", args: { command: "rm -rf C:/" }, status: "executing", permission: { id: "p1", risk_level: "high", state: "pending" } },
      { name: "run_command", args: { command: "falha" }, status: "error", result: "erro" },
    ]),
  ];
  const ctx = deriveSessionContext(messages);

  it("agrupa passos por pedido com âncoras estáveis", () => {
    expect(ctx.turns).toHaveLength(2);
    expect(ctx.turns[0].prompt).toBe("Organize o backup");
    expect(ctx.steps).toHaveLength(8);
    expect(ctx.steps[0].anchor).toBe(stepAnchor("a1", 0));
    expect(ctx.steps[5].anchor).toBe(stepAnchor("a2", 1));
  });

  it("junta edições do mesmo arquivo e conta linhas", () => {
    expect(ctx.changes.map((c) => c.path)).toEqual(["C:/scripts/backup.ps1", "C:/scripts/log.txt"]);
    const backup = ctx.changes[0];
    expect(backup.kind).toBe("edited");
    expect(backup.steps).toHaveLength(2);
    expect(backup.add).toBe(3);
    expect(backup.del).toBe(2);
    expect(ctx.changes[1]).toMatchObject({ kind: "created", add: 2, del: 0 });
    expect(ctx.totalAdd).toBe(5);
  });

  it("separa comandos, pendências, falhas e contexto", () => {
    expect(ctx.commands.map((c) => c.command)).toEqual(["powershell -File backup.ps1", "rm -rf C:/", "falha"]);
    expect(ctx.pending).toHaveLength(1);
    expect(ctx.failed).toHaveLength(1);
    expect(ctx.context.map((c) => c.kind).sort()).toEqual(["list", "read"]);
    expect(ctx.busyMs).toBe(40);
  });

  it("gera resumo em Markdown", () => {
    const md = sessionSummaryMarkdown("Backup", ctx);
    expect(md).toContain("## Backup");
    expect(md).toContain("`C:/scripts/log.txt` (novo) +2 −0");
    expect(md).toContain("(falhou)");
  });
});
