import React from "react";
import { ShieldAlert, Square } from "lucide-react";
import { ToolCallInfo } from "../../../types";
import { useWorkspace, workspace } from "../../../state/workspaceStore";
import { agentRuntimeStore, selectSessionForThread, useAgent } from "../../../services/agentRuntimeStore";
import { ToolApproval } from "../../shared/ToolApproval";

/** Ferramentas da resposta em andamento que esperam aprovação do servidor. */
const pendingServerTools = (tools: ToolCallInfo[] | undefined) =>
  (tools || []).filter((t) => t.permission?.state === "pending");

/**
 * Barra de aprovação do Work, fixa acima do campo de mensagem: concentra o que
 * está parado esperando o usuário (servidor e runtime local) e o botão de interromper.
 */
export const ApprovalBar: React.FC = () => {
  const { tools, threadId, isStreaming } = useWorkspace((s) => {
    const last = s.messages[s.messages.length - 1];
    return {
      tools: last?.type === "assistant_message" && last.streaming ? pendingServerTools(last.tools) : [],
      threadId: s.activeThreadId,
      isStreaming: s.isStreaming,
    };
  }, (a, b) => a.threadId === b.threadId && a.isStreaming === b.isStreaming && a.tools.length === b.tools.length && a.tools.every((t, i) => t === b.tools[i]));

  const local = useAgent((a) => {
    const session = selectSessionForThread(a, threadId);
    return session && a.session?.id === session.id ? a.pendingPermissions : [];
  });

  if (tools.length === 0 && local.length === 0) return null;

  return (
    <div
      className="mb-2 rounded-[14px] border border-amber-300/25 bg-[var(--ink-3)] shadow-[0_12px_40px_-16px_rgba(0,0,0,0.9)] animate-rise overflow-hidden"
      aria-live="assertive"
    >
      <div className="flex items-center gap-2 px-3.5 h-9 border-b border-amber-300/15 bg-amber-300/[0.04]">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse" />
        <span className="label-mono text-amber-200">aguardando aprovação</span>
        <span className="font-mono text-[10.5px] text-[var(--text-dim)] tabular-nums">{tools.length + local.length}</span>
        <span className="flex-1" />
        {isStreaming && (
          <button
            type="button"
            onClick={() => workspace.stopGeneration()}
            className="h-6 px-2 flex items-center gap-1.5 rounded-[6px] text-[11.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            title="Interromper a execução (Esc)"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            Interromper
          </button>
        )}
      </div>

      <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--hairline)]">
        {tools.map((t, i) => (
          <div key={t.call_id || i} className="px-3.5 py-3">
            <ToolApproval tool={t} autoFocus={i === 0} />
          </div>
        ))}
        {local.map((p) => (
          <div key={p.id} className="px-3.5 py-3 text-[12px] space-y-2.5">
            <div className="flex items-start gap-2 text-amber-100">
              <ShieldAlert className="w-3.5 h-3.5 mt-px text-amber-300 shrink-0" />
              <span className="font-medium">{p.reason || `Executar ${p.tool}`}</span>
              <span className="ml-auto label-mono text-amber-300/80 shrink-0">risco {p.risk.toLowerCase()}</span>
            </div>
            {p.command && (
              <pre className="p-2.5 rounded-[8px] bg-[var(--ink-0)] border border-[var(--hairline)] text-[var(--text-secondary)] font-mono text-[11px] whitespace-pre-wrap break-all">
                {p.command}
              </pre>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => agentRuntimeStore.resolvePermission(p.id, "allow_once")}
                className="h-8 px-3.5 rounded-[8px] bg-white text-black font-medium hover:bg-white/90 cursor-pointer"
              >
                Permitir uma vez
              </button>
              <button
                type="button"
                onClick={() => agentRuntimeStore.resolvePermission(p.id, "allow_for_task")}
                className="h-8 px-3.5 rounded-[8px] bg-white/[0.08] text-white hover:bg-white/[0.12] cursor-pointer"
              >
                Permitir nesta tarefa
              </button>
              <button
                type="button"
                onClick={() => agentRuntimeStore.resolvePermission(p.id, "deny")}
                className="h-8 px-3.5 rounded-[8px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                Negar
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
