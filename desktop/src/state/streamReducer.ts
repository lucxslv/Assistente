import { Message, StreamEvent, ToolCallInfo } from "../types";
import { humanizeErrorMessage } from "../services/api";

/**
 * Aplica um evento SSE do /chat/stream à mensagem do assistente em andamento.
 * Função pura, compartilhada pelos modos Chat e Work: o que muda entre eles é só
 * a renderização e os efeitos colaterais (ver workBridge.ts).
 */
export function applyStreamEvent(m: Message, ev: StreamEvent): Message {
  const d = ev.data ?? {};
  switch (ev.type) {
    case "token": {
      const token = typeof d === "string" ? d : d.token ?? d.text ?? "";
      return token ? { ...m, content: m.content + token } : m;
    }
    case "reset_and_fallback":
      return { ...m, content: "", tools: [] };
    case "thought":
      return { ...m, thought: (m.thought || "") + (d.thought || d.text || "") };
    case "widget":
      return { ...m, widget: d };
    case "tool_start": {
      const tool: ToolCallInfo = {
        call_id: d.call_id,
        name: d.name || "ferramenta",
        friendly_name: d.friendly_name,
        args: d.args || {},
        status: "executing",
      };
      return { ...m, tools: [...(m.tools || []), tool] };
    }
    case "tool_end": {
      const isErr = d.ok === false || ["error", "denied", "blocked"].includes(d.status);
      let matched = false;
      const tools = (m.tools || []).map((t) => {
        const hit =
          !matched &&
          ((d.call_id && t.call_id === d.call_id) || (!d.call_id && t.name === d.name && t.status === "executing"));
        if (!hit) return t;
        matched = true;
        return {
          ...t,
          friendly_name: d.friendly_name || t.friendly_name,
          result: d.result,
          summary: d.summary,
          duration_ms: d.duration_ms,
          error_category: d.error_category,
          status: (isErr ? "error" : "completed") as ToolCallInfo["status"],
        };
      });
      // Ferramenta executada no dispositivo sem tool_start correspondente
      if (!matched && d.name) {
        tools.push({
          call_id: d.call_id,
          name: d.name,
          friendly_name: d.friendly_name,
          result: d.result,
          status: isErr ? "error" : "completed",
        });
      }
      return { ...m, tools };
    }
    case "permission_request":
    case "permission_resolved": {
      if (!d.call_id) return m;
      const isRequest = ev.type === "permission_request";
      const tools = (m.tools || []).map((t) => {
        if (t.call_id !== d.call_id) return t;
        if (isRequest) {
          return {
            ...t,
            permission: {
              id: d.permission_id,
              risk_level: d.risk_level,
              description: d.description,
              state: "pending" as const,
            },
          };
        }
        if (!t.permission) return t;
        return {
          ...t,
          permission: {
            ...t.permission,
            state: (d.approved ? "approved" : "denied") as "approved" | "denied",
            reason: d.reason,
          },
        };
      });
      return { ...m, tools };
    }
    case "done":
      return {
        ...m,
        content: d.reply || m.content,
        streaming: false,
        status: "completed",
        model: d.model || m.model,
        fallbackFrom: d.fallback_used ? d.fallback_from || "modelo principal" : null,
        widget: d.widget || m.widget,
        thought:
          d.thought || (Array.isArray(d.internal_thoughts) ? d.internal_thoughts.join("\n\n") : m.thought),
      };
    case "cancelled":
      return {
        ...m,
        content: d.reply || m.content || "Geração interrompida pelo usuário.",
        streaming: false,
        status: "cancelled",
      };
    case "error": {
      const err = typeof d === "string" ? d : d.error;
      return {
        ...m,
        content: m.content ? `${m.content}\n\n*(${humanizeErrorMessage(err)})*` : humanizeErrorMessage(err),
        streaming: false,
        status: "failed",
      };
    }
    default:
      return m;
  }
}

/** Fecha uma mensagem que ainda estava em streaming (abortada ou com erro de rede). */
export function finalizeStreaming(m: Message, status: "cancelled" | "failed", fallback: string): Message {
  if (!m.streaming) return m;
  return {
    ...m,
    content: m.content || fallback,
    streaming: false,
    status,
    tools: (m.tools || []).map((t) =>
      t.status === "executing" ? { ...t, status: "error" as const, summary: t.summary || "Interrompido" } : t
    ),
  };
}
