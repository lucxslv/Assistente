import { ToolCallInfo } from "../../types";

export type ToolKind = "command" | "edit" | "write" | "read" | "list" | "search" | "app" | "other";

export interface ToolInfo {
  kind: ToolKind;
  /** Verbo curto do passo ("Executar", "Editar"…). */
  verb: string;
  /** Alvo do passo: caminho, comando, busca. */
  target: string;
}

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/** Classifica a ferramenta pelo nome e argumentos (o servidor não manda um tipo explícito). */
export function classifyTool(tool: ToolCallInfo): ToolInfo {
  const n = tool.name.toLowerCase();
  const a = tool.args || {};
  const path = str(a.path ?? a.file_path ?? a.filename ?? a.target);
  if (/(exec|run|shell|command|powershell|terminal)/.test(n) || a.command || a.cmd) {
    return { kind: "command", verb: "Executar", target: str(a.command ?? a.cmd ?? a.script) || tool.friendly_name || n };
  }
  if (/(edit|patch|replace|str_replace|apply_diff)/.test(n)) return { kind: "edit", verb: "Editar", target: path };
  if (/(write|create_file|save_file)/.test(n)) return { kind: "write", verb: "Criar", target: path };
  if (/(read|open_file|view_file|cat)/.test(n)) return { kind: "read", verb: "Ler", target: path };
  if (/(list|dir|tree|glob)/.test(n)) return { kind: "list", verb: "Listar", target: path || str(a.pattern) };
  if (/(search|grep|find|web)/.test(n)) return { kind: "search", verb: "Buscar", target: str(a.query ?? a.pattern ?? a.q) };
  if (/(application|app|window|process)/.test(n)) {
    return { kind: "app", verb: "Aplicativo", target: str(a.app_name ?? a.name ?? a.action) };
  }
  return { kind: "other", verb: tool.friendly_name || tool.name, target: "" };
}

/** Nome legível de uma ferramenta, para a linha compacta do Chat. */
export function friendlyToolName(tool: ToolCallInfo) {
  if (tool.friendly_name) return tool.friendly_name;
  const info = classifyTool(tool);
  return info.target ? `${info.verb} ${info.target}` : info.verb;
}

/** Resultado como texto, escondendo mensagens internas sensíveis do servidor. */
export function toolResultText(tool: ToolCallInfo): string {
  const raw =
    tool.result === undefined ? "" : typeof tool.result === "string" ? tool.result : JSON.stringify(tool.result, null, 2);
  const sensitive =
    raw.includes("run_desktop.bat") || raw.includes("isolamento de rede") || raw.includes("servidor em nuvem (Vercel)");
  return sensitive
    ? "Operação restrita: por segurança, o acesso a arquivos e pastas locais não está habilitado pela conexão em nuvem."
    : raw;
}

/** Antes/depois de uma edição, quando os argumentos trazem isso. */
export function editPayload(tool: ToolCallInfo): { before?: string; after?: string; patch?: string } | null {
  const a = tool.args || {};
  const patch = a.diff ?? a.patch ?? a.unified_diff;
  if (typeof patch === "string" && patch.trim()) return { patch };
  const before = a.old_string ?? a.old_str ?? a.search ?? a.old_text ?? a.original;
  const after = a.new_string ?? a.new_str ?? a.replace ?? a.new_text ?? a.replacement;
  if (typeof before === "string" || typeof after === "string") return { before: str(before), after: str(after) };
  const content = a.content ?? a.text ?? a.data;
  if (typeof content === "string") return { before: "", after: content };
  return null;
}
