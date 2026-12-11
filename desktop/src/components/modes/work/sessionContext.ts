import { Message, ToolCallInfo } from "../../../types";
import { classifyTool, editPayload, ToolInfo, toolResultText } from "../../shared/toolInfo";
import { computeDiff, diffStats, DiffLine, looksLikeUnifiedDiff } from "./DiffBlock";

/**
 * Contexto de uma sessão Work montado só a partir das mensagens da conversa
 * (o que o servidor executou). Função pura: o painel da sessão e os testes usam.
 */

export type StepStatus = "pending" | "running" | "done" | "failed";

export interface SessionStep {
  /** Âncora do passo na linha do tempo (id do elemento na lista de passos). */
  anchor: string;
  turn: number;
  index: number;
  tool: ToolCallInfo;
  info: ToolInfo;
  status: StepStatus;
}

export interface SessionTurn {
  index: number;
  prompt: string;
  steps: SessionStep[];
  streaming: boolean;
  failed: boolean;
}

export interface FileChange {
  path: string;
  /** Criado na sessão ou editado. */
  kind: "created" | "edited";
  add: number;
  del: number;
  lines: DiffLine[];
  steps: SessionStep[];
}

export interface CommandRun {
  step: SessionStep;
  command: string;
  output: string;
}

export interface ContextItem {
  key: string;
  kind: "read" | "list" | "search" | "attachment";
  label: string;
  /** Caminho no disco, quando há. */
  path?: string;
  count: number;
  lastStep?: SessionStep;
}

export interface SessionContext {
  turns: SessionTurn[];
  steps: SessionStep[];
  changes: FileChange[];
  commands: CommandRun[];
  context: ContextItem[];
  pending: SessionStep[];
  failed: SessionStep[];
  running: SessionStep | null;
  totalAdd: number;
  totalDel: number;
  /** Soma das durações informadas pelo servidor. */
  busyMs: number;
  startedAt: string | null;
}

// O diff por LCS é caro; o objeto da ferramenta só muda quando ela muda, então dá para guardar.
const diffCache = new WeakMap<ToolCallInfo, DiffLine[]>();
function toolDiff(tool: ToolCallInfo): DiffLine[] {
  const hit = diffCache.get(tool);
  if (hit) return hit;
  const payload = editPayload(tool);
  const result = toolResultText(tool);
  const lines = payload ? computeDiff(payload) : looksLikeUnifiedDiff(result) ? computeDiff({ patch: result }) : [];
  diffCache.set(tool, lines);
  return lines;
}

export const stepAnchor = (messageId: string, index: number) => `step-${messageId}-${index}`;

export function stepStatus(t: ToolCallInfo): StepStatus {
  if (t.permission?.state === "pending") return "pending";
  if (t.permission?.state === "denied" || t.status === "error") return "failed";
  if (t.status === "executing") return "running";
  return "done";
}

/** Prompt visível do usuário, sem os blocos internos de anexos. */
const cleanPrompt = (s: string) => s.replace(/\n*\[(Arquivo|Imagem)[^\]]*\][\s\S]*$/m, "").trim();

export function deriveSessionContext(messages: Message[]): SessionContext {
  const turns: SessionTurn[] = [];
  const steps: SessionStep[] = [];
  const changeMap = new Map<string, FileChange>();
  const contextMap = new Map<string, ContextItem>();
  const commands: CommandRun[] = [];
  let prompt = "";
  let busyMs = 0;

  const addContext = (item: Omit<ContextItem, "count">) => {
    const prev = contextMap.get(item.key);
    if (prev) {
      prev.count++;
      if (item.lastStep) prev.lastStep = item.lastStep;
    } else contextMap.set(item.key, { ...item, count: 1 });
  };

  for (const m of messages) {
    if (m.type === "user_message") {
      prompt = cleanPrompt(m.content);
      for (const a of m.attachments || []) {
        addContext({ key: `att:${a.name}`, kind: "attachment", label: a.name || "anexo" });
      }
      continue;
    }
    const turn: SessionTurn = {
      index: turns.length,
      prompt,
      steps: [],
      streaming: Boolean(m.streaming),
      failed: m.status === "failed",
    };
    (m.tools || []).forEach((tool, i) => {
      const info = classifyTool(tool);
      const step: SessionStep = { anchor: stepAnchor(m.id, i), turn: turn.index, index: steps.length, tool, info, status: stepStatus(tool) };
      steps.push(step);
      turn.steps.push(step);
      busyMs += tool.duration_ms || 0;

      if (info.kind === "edit" || info.kind === "write") {
        const path = info.target || "arquivo sem nome";
        const lines = toolDiff(tool);
        const stats = diffStats(lines);
        const prev = changeMap.get(path);
        if (step.status === "failed" && !prev) return;
        if (prev) {
          prev.add += stats.add;
          prev.del += stats.del;
          prev.lines = prev.lines.concat(lines.length ? [{ kind: "hunk", text: `@@ passo ${step.index + 1} @@` }, ...lines] : []);
          prev.steps.push(step);
        } else {
          changeMap.set(path, {
            path,
            kind: info.kind === "write" ? "created" : "edited",
            add: stats.add,
            del: stats.del,
            lines,
            steps: [step],
          });
        }
      } else if (info.kind === "command") {
        commands.push({ step, command: info.target, output: toolResultText(tool) });
      } else if (info.kind === "read" || info.kind === "list") {
        if (info.target) addContext({ key: `${info.kind}:${info.target}`, kind: info.kind, label: info.target, path: info.target, lastStep: step });
      } else if (info.kind === "search") {
        if (info.target) addContext({ key: `search:${info.target}`, kind: "search", label: info.target, lastStep: step });
      }
    });
    turns.push(turn);
  }

  const changes = [...changeMap.values()];
  return {
    turns,
    steps,
    changes,
    commands,
    context: [...contextMap.values()],
    pending: steps.filter((s) => s.status === "pending"),
    failed: steps.filter((s) => s.status === "failed"),
    running: [...steps].reverse().find((s) => s.status === "running") || null,
    totalAdd: changes.reduce((n, c) => n + c.add, 0),
    totalDel: changes.reduce((n, c) => n + c.del, 0),
    busyMs,
    startedAt: messages.find((m) => m.createdAt)?.createdAt || null,
  };
}

/** Resumo em Markdown do que a sessão fez, para colar num PR, ticket ou mensagem. */
export function sessionSummaryMarkdown(title: string, ctx: SessionContext): string {
  const out: string[] = [`## ${title}`, ""];
  ctx.turns.forEach((t, i) => {
    if (t.prompt) out.push(`**Pedido ${i + 1}:** ${t.prompt}`);
    for (const s of t.steps) {
      const mark = s.status === "failed" ? "✗" : s.status === "done" ? "✓" : "…";
      out.push(`- ${mark} ${s.info.verb}${s.info.target ? ` \`${s.info.target}\`` : ""}`);
    }
    out.push("");
  });
  if (ctx.changes.length) {
    out.push(`### Arquivos alterados (+${ctx.totalAdd} −${ctx.totalDel})`);
    for (const c of ctx.changes) out.push(`- \`${c.path}\` ${c.kind === "created" ? "(novo) " : ""}+${c.add} −${c.del}`);
    out.push("");
  }
  if (ctx.commands.length) {
    out.push("### Comandos");
    for (const c of ctx.commands) out.push(`- \`${c.command}\`${c.step.status === "failed" ? " (falhou)" : ""}`);
  }
  return out.join("\n").trim() + "\n";
}

/** Pede à linha do tempo que role até um passo, abra e destaque. */
export const FOCUS_STEP_EVENT = "charlie:focus-step";
export function focusStep(anchor: string) {
  window.dispatchEvent(new CustomEvent(FOCUS_STEP_EVENT, { detail: anchor }));
}
