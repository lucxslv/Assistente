import { Message, WorkPhase } from "../../../types";
import { useWorkspace } from "../../../state/workspaceStore";
import { selectSessionForThread, useAgent } from "../../../services/agentRuntimeStore";

/** Estado das ferramentas da resposta em andamento (valores primitivos: seletor barato). */
const liveToolState = (messages: Message[]) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type !== "assistant_message") continue;
    const tools = m.streaming ? m.tools || [] : [];
    return {
      toolPending: tools.some((t) => t.permission?.state === "pending"),
      toolExecuting: tools.some((t) => t.status === "executing"),
    };
  }
  return { toolPending: false, toolExecuting: false };
};

/**
 * Fase visível do Work: awaiting_approval > executing > thinking > idle.
 * Combina o stream do servidor (ferramentas, aprovações) com o runtime local do agente.
 */
export function deriveWorkPhase(args: {
  isStreaming: boolean;
  streamStatus: string | null;
  toolPending: boolean;
  toolExecuting: boolean;
  agentWaitingPermission: boolean;
  pendingLocalPermissions: number;
}): WorkPhase {
  if (args.toolPending || args.agentWaitingPermission || args.pendingLocalPermissions > 0) return "awaiting_approval";
  if (!args.isStreaming) return "idle";
  if (args.toolExecuting || args.streamStatus) return "executing";
  return "thinking";
}

/** Só redesenha quando a fase muda, não a cada token. */
export function useWorkPhase(): WorkPhase {
  const ws = useWorkspace((s) => ({
    isStreaming: s.isStreaming,
    streamStatus: s.streamStatus,
    threadId: s.activeThreadId,
    ...liveToolState(s.messages),
  }));
  const agent = useAgent((a) => {
    const session = selectSessionForThread(a, ws.threadId);
    const isLive = Boolean(session && a.session?.id === session.id);
    return {
      waiting: isLive && session?.status === "waiting_permission",
      pending: isLive ? a.pendingPermissions.length : 0,
    };
  });
  return deriveWorkPhase({
    ...ws,
    agentWaitingPermission: agent.waiting,
    pendingLocalPermissions: agent.pending,
  });
}

export const PHASE_LABEL: Record<WorkPhase, string> = {
  idle: "pronto",
  thinking: "pensando",
  executing: "executando",
  awaiting_approval: "aguardando aprovação",
};
