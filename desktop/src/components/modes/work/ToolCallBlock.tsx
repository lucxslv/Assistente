import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  FilePen,
  FilePlus2,
  FileText,
  FolderTree,
  Loader2,
  Search,
  SquareTerminal,
  AppWindow,
  Wrench,
  X,
  ShieldAlert,
} from "lucide-react";
import { ToolCallInfo } from "../../../types";
import { classifyTool, editPayload, ToolKind, toolResultText } from "../../shared/toolInfo";
import { DiffBlock, looksLikeUnifiedDiff } from "../../shared/DiffBlock";
import { CommandLogBlock } from "../../shared/CommandLogBlock";
import { FOCUS_STEP_EVENT } from "../../shared/sessionContext";

const KIND_ICON: Record<ToolKind, typeof Wrench> = {
  command: SquareTerminal,
  edit: FilePen,
  write: FilePlus2,
  read: FileText,
  list: FolderTree,
  search: Search,
  app: AppWindow,
  other: Wrench,
};

const formatMs = (ms?: number) => (ms === undefined ? "" : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

/**
 * Um passo de execução no estilo Claude Code: linha de resumo (verbo + alvo + estado)
 * que abre para mostrar diff, terminal ou resultado. Abre sozinho quando precisa de
 * atenção (aprovação ou erro).
 */
export const ToolCallBlock: React.FC<{ tool: ToolCallInfo; isLast?: boolean; anchor?: string }> = ({ tool, isLast, anchor }) => {
  const info = classifyTool(tool);
  const pending = tool.permission?.state === "pending";
  const denied = tool.permission?.state === "denied";
  const running = tool.status === "executing" && !pending;
  const failed = tool.status === "error" || denied;
  const needsAttention = pending || failed;
  const [open, setOpen] = useState(needsAttention);

  useEffect(() => {
    if (needsAttention) setOpen(true);
  }, [needsAttention]);

  // Painel da sessão pede para mostrar este passo: abre, rola até ele e destaca.
  const rootRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!anchor) return;
    const onFocus = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== anchor) return;
      setOpen(true);
      setFlash(true);
      requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
      window.setTimeout(() => setFlash(false), 1400);
    };
    window.addEventListener(FOCUS_STEP_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_STEP_EVENT, onFocus);
  }, [anchor]);

  const Icon = KIND_ICON[info.kind];
  const result = toolResultText(tool);
  const edit = info.kind === "edit" || info.kind === "write" ? editPayload(tool) : null;

  const stateLabel = pending ? "aprovação" : running ? "executando" : denied ? "negado" : failed ? "falhou" : "concluído";

  return (
    <div ref={rootRef} id={anchor} className="relative pl-6 scroll-mt-24">
      {/* Linha do tempo */}
      <span aria-hidden="true" className={`absolute left-[9px] top-6 w-px bg-[var(--hairline)] ${isLast ? "h-0" : "bottom-[-6px]"}`} />
      <span
        aria-hidden="true"
        className={`absolute left-0 top-[5px] w-[19px] h-[19px] rounded-full border flex items-center justify-center bg-[var(--ink-2)] ${
          pending
            ? "border-amber-300/50 text-amber-300"
            : running
            ? "border-white/30 text-white"
            : failed
            ? "border-rose-400/40 text-rose-300"
            : "border-[var(--hairline-strong)] text-[var(--text-muted)]"
        }`}
      >
        {pending ? (
          <ShieldAlert className="w-2.5 h-2.5" />
        ) : running ? (
          <Loader2 className="w-2.5 h-2.5 animate-spin" />
        ) : failed ? (
          <X className="w-2.5 h-2.5" />
        ) : (
          <Check className="w-2.5 h-2.5" />
        )}
      </span>

      <div
        className={`rounded-[10px] border transition-colors ${
          flash
            ? "border-white/25 bg-white/[0.05]"
            : pending
            ? "border-amber-300/25 bg-amber-300/[0.03]"
            : open
            ? "border-[var(--hairline)] bg-white/[0.015]"
            : "border-transparent"
        } duration-500`}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="w-full flex items-center gap-2 h-8 px-2 rounded-[10px] text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
        >
          <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
          <span className="text-[12.5px] font-medium text-[var(--text-primary)] shrink-0">{info.verb}</span>
          {info.target && (
            <span className="font-mono text-[11.5px] text-[var(--text-secondary)] truncate min-w-0">{info.target}</span>
          )}
          <span className="flex-1" />
          {tool.duration_ms !== undefined && !running && (
            <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums shrink-0">{formatMs(tool.duration_ms)}</span>
          )}
          <span
            className={`label-mono shrink-0 ${
              pending ? "text-amber-300" : running ? "text-[var(--text-primary)]" : failed ? "text-rose-300" : "text-[var(--text-dim)]"
            }`}
          >
            {stateLabel}
          </span>
          <ChevronRight
            className={`w-3.5 h-3.5 text-[var(--text-dim)] shrink-0 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          />
        </button>

        {open && (
          <div className="px-2 pb-2 space-y-2 animate-fade-in">
            {pending && (
              <p className="px-1 pt-0.5 text-[12px] text-amber-200/90">
                {tool.permission?.description || "Esta ação precisa da sua aprovação."}{" "}
                <span className="text-[var(--text-muted)]">Decida na barra de aprovação, acima do campo de mensagem.</span>
              </p>
            )}
            {tool.summary && <p className="px-1 text-[12px] text-[var(--text-secondary)]">{tool.summary}</p>}

            {info.kind === "command" ? (
              <CommandLogBlock command={info.target} output={result} running={running} failed={failed} cwd={tool.args?.cwd} />
            ) : edit ? (
              <DiffBlock path={info.target} {...edit} />
            ) : looksLikeUnifiedDiff(result) ? (
              <DiffBlock path={info.target} patch={result} />
            ) : (
              <>
                {info.kind === "other" && tool.args && Object.keys(tool.args).length > 0 && (
                  <pre className="p-2.5 rounded-[8px] bg-[var(--ink-0)] border border-[var(--hairline)] font-mono text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-all max-h-[200px] overflow-auto selectable">
                    {JSON.stringify(tool.args, null, 2)}
                  </pre>
                )}
                {result ? (
                  <pre className="p-2.5 rounded-[8px] bg-[var(--ink-0)] border border-[var(--hairline)] font-mono text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-all max-h-[260px] overflow-auto selectable">
                    {result}
                  </pre>
                ) : running ? (
                  <div className="px-1 label-mono text-[var(--text-dim)] animate-pulse">aguardando resultado…</div>
                ) : null}
              </>
            )}
            {edit && result && (
              <pre className="p-2 rounded-[8px] bg-[var(--ink-0)] border border-[var(--hairline)] font-mono text-[10.5px] text-[var(--text-muted)] whitespace-pre-wrap break-all max-h-[120px] overflow-auto selectable">
                {result}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
