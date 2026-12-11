import { StreamEvent } from "../types";
import { agentRuntimeStore } from "../services/agentRuntimeStore";

const COMMAND_TOOLS = new Set(["exec_command", "execute_command", "run_command", "run_shell", "powershell"]);
const WRITE_HINTS = ["write", "edit", "create", "patch", "replace"];

const isScratchFile = (path: string) => {
  const name = path.split(/[/\\]/).pop() || path;
  const lower = name.toLowerCase();
  return path.includes("Charlie_exec_") || lower.endsWith(".tmp") || lower.endsWith(".log");
};

/**
 * Efeitos do modo Work: espelha os eventos do stream no runtime do agente
 * (logs, arquivos tocados, terminais), que alimenta o painel de contexto.
 * O modo Chat não chama esta função.
 */
export function recordWorkEvent(ev: StreamEvent) {
  const d = ev.data ?? {};
  try {
    if (ev.type === "tool_start") {
      const name: string = d.name || "";
      agentRuntimeStore.addLog("TOOL", `Invocando ${d.friendly_name || name}`, d.args);
      const path = d.args?.path || d.args?.file_path;
      if (path && !isScratchFile(String(path))) {
        const p = String(path);
        agentRuntimeStore.recordFile({
          path: p,
          name: p.split(/[/\\]/).pop() || p,
          category: WRITE_HINTS.some((h) => name.includes(h)) ? "modified" : "analyzed",
        });
      }
    } else if (ev.type === "tool_end") {
      const name: string = d.name || "";
      if (COMMAND_TOOLS.has(name) && d.result !== undefined) {
        agentRuntimeStore.addTerminal({
          name: "Comando concluído",
          shell: "powershell",
          command: "PowerShell",
          output: typeof d.result === "string" ? d.result : JSON.stringify(d.result),
          status: d.ok === false ? "failed" : "completed",
        });
      }
    } else if (ev.type === "permission_request") {
      agentRuntimeStore.addLog("PERMISSION", d.description || "Aprovação solicitada", d);
    }
  } catch (err) {
    console.warn("[Work] Falha ao registrar evento no runtime:", err);
  }
}
