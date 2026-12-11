import React, { useMemo, useState } from "react";
import { ChevronRight, ClipboardCopy, CornerDownLeft } from "lucide-react";
import { selectActiveThread, useWorkspace } from "../../state/workspaceStore";
import { deriveSessionContext, focusStep, SessionStep, sessionSummaryMarkdown } from "../shared/sessionContext";
import { editPayload, toolResultText } from "../shared/toolInfo";
import { DiffBlock, looksLikeUnifiedDiff } from "../shared/DiffBlock";
import { CommandLogBlock } from "../shared/CommandLogBlock";
import { ToolApproval } from "../shared/ToolApproval";
import { useCopy } from "../shared/MessageParts";
import { formatMs, IconAction, PanelBar, PanelNote } from "./panelKit";

/** Rótulo à direita: duração quando terminou bem; senão o estado em uma palavra. */
function trailing(step: SessionStep, streaming: boolean) {
  if (step.status === "pending") return { text: "Aprovação", cls: "text-amber-300" };
  if (step.status === "failed") return { text: step.tool.permission?.state === "denied" ? "Negado" : "Falhou", cls: "text-rose-300" };
  if (step.status === "running") return streaming ? { text: "Rodando", cls: "text-[var(--text-secondary)]" } : { text: "Parado", cls: "text-[var(--text-dim)]" };
  return { text: formatMs(step.tool.duration_ms) || "ok", cls: "text-[var(--text-dim)]" };
}

const StepLine: React.FC<{ step: SessionStep; streaming: boolean }> = ({ step, streaming }) => {
  const [open, setOpen] = useState(step.status === "pending");
  const t = trailing(step, streaming);
  const result = toolResultText(step.tool);
  const edit = step.info.kind === "edit" || step.info.kind === "write" ? editPayload(step.tool) : null;
  const label = step.info.target ? `${step.info.verb} ${step.info.target}` : step.info.verb;

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className="group flex items-center gap-1.5 h-7 pl-3 pr-1 hover:bg-white/[0.04] cursor-pointer"
        title={label}
      >
        <span className="text-[12px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] truncate min-w-0">
          <span className="text-[var(--text-primary)]">{step.info.verb}</span>
          {step.info.target && <span className="font-mono text-[11px] text-[var(--text-muted)]"> {step.info.target}</span>}
        </span>
        <ChevronRight className={`w-3 h-3 text-[var(--text-dim)] shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex-1" />
        <span className={`font-mono text-[10.5px] tabular-nums shrink-0 group-hover:hidden ${t.cls}`}>{t.text}</span>
        <span className="hidden group-hover:flex">
          <IconAction icon={CornerDownLeft} label="Ver na conversa" onClick={() => focusStep(step.anchor)} />
        </span>
      </div>
      {open && (
        <div className="px-3 pb-2 pt-0.5 space-y-1.5">
          {step.status === "pending" && <ToolApproval tool={step.tool} compact />}
          {step.info.kind === "command" ? (
            <CommandLogBlock command={step.info.target} output={result} running={step.status === "running"} failed={step.status === "failed"} />
          ) : edit ? (
            <DiffBlock path={step.info.target} {...edit} />
          ) : looksLikeUnifiedDiff(result) ? (
            <DiffBlock path={step.info.target} patch={result} />
          ) : result ? (
            <pre className="p-2 rounded-[6px] bg-black/40 border border-[var(--hairline)] font-mono text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-all max-h-[200px] overflow-auto selectable">
              {result}
            </pre>
          ) : (
            <p className="text-[11.5px] text-[var(--text-dim)]">Sem saída.</p>
          )}
        </div>
      )}
    </li>
  );
};

/** Execuções: todos os passos da conversa, um por linha, agrupados por pedido. */
export const TaskHistoryPanel: React.FC = () => {
  const messages = useWorkspace((s) => s.messages);
  const isStreaming = useWorkspace((s) => s.isStreaming);
  const title = useWorkspace((s) => selectActiveThread(s)?.name || "Sessão");
  const ctx = useMemo(() => deriveSessionContext(messages), [messages]);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const { copiedId, copy } = useCopy();
  const issues = ctx.failed.length + ctx.pending.length;

  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        <div role="radiogroup" aria-label="Filtrar passos" className="flex items-center gap-0.5 -ml-1.5">
          {[
            { v: false, label: `Todos ${ctx.steps.length}` },
            { v: true, label: `Problemas ${issues}` },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              role="radio"
              aria-checked={onlyIssues === o.v}
              onClick={() => setOnlyIssues(o.v)}
              className={`h-6 px-2 rounded-[5px] text-[11px] cursor-pointer ${
                onlyIssues === o.v ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {ctx.busyMs > 0 && <span className="font-mono text-[10.5px] text-[var(--text-dim)]">{formatMs(ctx.busyMs)}</span>}
        {ctx.steps.length > 0 && (
          <IconAction
            icon={ClipboardCopy}
            label="Copiar resumo da sessão (Markdown)"
            onClick={() => copy("sum", sessionSummaryMarkdown(title, ctx))}
            active={copiedId === "sum"}
          />
        )}
      </PanelBar>
      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {ctx.steps.length === 0 ? (
          <PanelNote>Nenhuma execução nesta conversa.</PanelNote>
        ) : (
          ctx.turns.map((turn) => {
            const steps = onlyIssues ? turn.steps.filter((s) => s.status === "failed" || s.status === "pending") : turn.steps;
            if (!steps.length) return null;
            return (
              <section key={turn.index} className="mb-1">
                <h3 className="px-3 pt-1.5 pb-0.5 text-[10.5px] text-[var(--text-dim)] truncate" title={turn.prompt}>
                  <span className="font-mono">#{turn.index + 1}</span> {turn.prompt}
                </h3>
                <ol>
                  {steps.map((s) => (
                    <StepLine key={s.anchor} step={s} streaming={isStreaming && turn.streaming} />
                  ))}
                </ol>
              </section>
            );
          })
        )}
        {onlyIssues && issues === 0 && ctx.steps.length > 0 && <PanelNote>Nenhuma falha ou aprovação pendente.</PanelNote>}
      </div>
    </div>
  );
};
