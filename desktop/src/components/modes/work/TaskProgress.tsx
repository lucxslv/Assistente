import React, { useState } from "react";
import { Check, ChevronDown, Circle, Loader2, ShieldAlert, X } from "lucide-react";
import { AgentTaskStatus } from "../../../types";
import { selectSessionForThread, useAgent } from "../../../services/agentRuntimeStore";
import { useWorkspace } from "../../../state/workspaceStore";

const TASK_ICON: Record<AgentTaskStatus, React.ReactNode> = {
  pending: <Circle className="w-3 h-3 text-[var(--text-dim)]" />,
  running: <Loader2 className="w-3 h-3 animate-spin text-white" />,
  verifying: <Loader2 className="w-3 h-3 animate-spin text-sky-300" />,
  waiting_permission: <ShieldAlert className="w-3 h-3 text-amber-300" />,
  success: <Check className="w-3 h-3 text-emerald-300" />,
  failure: <X className="w-3 h-3 text-rose-300" />,
  skipped: <Circle className="w-3 h-3 text-[var(--text-dim)] opacity-50" />,
};

/** Plano da sessão Work: progresso e tarefas em tempo real, recolhido por padrão. */
export const TaskProgress: React.FC = () => {
  const threadId = useWorkspace((s) => s.activeThreadId);
  const plan = useAgent((a) => {
    const s = selectSessionForThread(a, threadId);
    return s
      ? { goal: s.goal, progress: s.progress, status: s.status, tasks: s.tasks, currentTaskId: s.currentTaskId }
      : null;
  });
  const [open, setOpen] = useState(false);

  if (!plan || plan.tasks.length === 0) return null;
  const done = plan.tasks.filter((t) => t.status === "success").length;
  const current = plan.tasks.find((t) => t.id === plan.currentTaskId) || plan.tasks.find((t) => t.status === "running");

  return (
    <div className="mb-6 rounded-[12px] border border-[var(--hairline)] bg-white/[0.015]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-3.5 h-10 text-left cursor-pointer hover:bg-white/[0.02] rounded-[12px]"
      >
        <span className="label-mono text-[var(--text-dim)] shrink-0">plano</span>
        <span className="text-[12.5px] text-[var(--text-primary)] truncate min-w-0 flex-1">
          {plan.status === "completed" ? plan.goal : current?.title || plan.goal}
        </span>
        <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums shrink-0">
          {done}/{plan.tasks.length}
        </span>
        <span className="w-16 h-[3px] rounded-full bg-white/[0.06] overflow-hidden shrink-0" aria-hidden="true">
          <span
            className={`block h-full rounded-full transition-[width] duration-500 ${
              plan.status === "failed" ? "bg-rose-400/80" : plan.status === "completed" ? "bg-emerald-400/80" : "bg-white/70"
            }`}
            style={{ width: `${Math.min(100, Math.max(0, plan.progress))}%` }}
          />
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-[var(--text-dim)] shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ol className="px-3.5 pb-3 pt-0.5 space-y-1.5 animate-fade-in">
          {plan.tasks.map((t) => (
            <li key={t.id} className="flex items-start gap-2.5 text-[12px]">
              <span className="mt-[3px] shrink-0">{TASK_ICON[t.status]}</span>
              <span className={t.status === "success" ? "text-[var(--text-muted)]" : "text-[var(--text-secondary)]"}>
                {t.title}
                {t.error && <span className="block text-rose-300/80 text-[11px] mt-0.5">{t.error}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
