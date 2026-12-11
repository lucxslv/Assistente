import React, { useState } from "react";
import { ChevronRight, Loader2, RotateCcw, SquareTerminal, Volume2 } from "lucide-react";
import { Message } from "../../../types";
import { ThinkingBlock } from "../../ThinkingBlock";
import { WidgetRegistry } from "../../widgets/WidgetRegistry";
import { RichContentRenderer } from "../../../../../shared/src/rich-content/RichContentRenderer";
import { AssistantLabel, Caret, CopyButton, StreamingDots, actionBtn } from "../../shared/MessageParts";
import { ToolApproval } from "../../shared/ToolApproval";
import { friendlyToolName } from "../../shared/toolInfo";
import { appActions } from "../../../state/appStore";

/**
 * Ferramentas no Chat: uma linha discreta ("Usou 2 ferramentas"), que abre uma lista
 * simples. O detalhe completo (diff, terminal) é do modo Work.
 */
const ToolSummary: React.FC<{ message: Message }> = ({ message: m }) => {
  const tools = m.tools || [];
  const [open, setOpen] = useState(false);
  if (tools.length === 0) return null;
  const running = tools.find((t) => t.status === "executing" && t.permission?.state !== "pending");
  const pending = tools.filter((t) => t.permission?.state === "pending");
  const failed = tools.filter((t) => t.status === "error").length;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="h-7 -ml-1 px-1.5 inline-flex items-center gap-1.5 rounded-[7px] text-[12px] text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-white/[0.04] cursor-pointer"
      >
        {running ? <Loader2 className="w-3 h-3 animate-spin" /> : <SquareTerminal className="w-3 h-3" />}
        {running
          ? friendlyToolName(running)
          : `Usou ${tools.length} ${tools.length === 1 ? "ferramenta" : "ferramentas"}${failed ? ` · ${failed} com erro` : ""}`}
        <ChevronRight className={`w-3 h-3 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <ul className="pl-1 space-y-1 animate-fade-in">
          {tools.map((t, i) => (
            <li key={t.call_id || i} className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  t.status === "executing" ? "bg-white animate-pulse" : t.status === "error" ? "bg-rose-400" : "bg-emerald-400/70"
                }`}
              />
              <span className="truncate">{friendlyToolName(t)}</span>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => appActions.requestMode("work")}
              className="mt-1 text-[11.5px] text-[var(--text-muted)] hover:text-white underline-offset-2 hover:underline cursor-pointer"
            >
              Ver passos, diffs e terminal no Work →
            </button>
          </li>
        </ul>
      )}
      {pending.map((t, i) => (
        <div key={t.call_id || i} className="rounded-[10px] border border-amber-300/25 overflow-hidden">
          <ToolApproval tool={t} compact autoFocus={i === 0} />
        </div>
      ))}
    </div>
  );
};

/** Resposta do assistente no Chat: Markdown e ações rápidas da bolha. */
export const ChatMessage: React.FC<{
  message: Message;
  copied: boolean;
  speaking: boolean;
  canRegenerate: boolean;
  onCopy: () => void;
  onSpeak: () => void;
  onRegenerate: () => void;
}> = ({ message: m, copied, speaking, canRegenerate, onCopy, onSpeak, onRegenerate }) => {
  const actionsReady = !m.streaming && Boolean(m.content);
  return (
    <article className="group relative">
      <AssistantLabel message={m} />
      <div className="selectable space-y-3 text-[var(--text-primary)]">
        {m.thought && <ThinkingBlock thought={m.thought} isStreaming={Boolean(m.streaming && !m.content)} />}
        <ToolSummary message={m} />
        {m.widget && <WidgetRegistry widget={m.widget} />}
        <div className="prose-charlie max-w-none">
          {m.content ? (
            <RichContentRenderer content={m.content} isStreaming={Boolean(m.streaming)} />
          ) : m.streaming ? (
            <StreamingDots label="raciocinando" />
          ) : null}
          {m.streaming && m.content && <Caret />}
        </div>
        {!m.streaming && m.fallbackFrom && (
          <div className="text-[11.5px] text-amber-200/80" title="O modelo planejado falhou e um modelo de contingência respondeu.">
            Respondido por {m.model || "modelo de contingência"} — o {m.fallbackFrom} falhou.
          </div>
        )}
      </div>

      {/* Ações rápidas: altura sempre reservada (sem layout shift ao terminar o streaming) */}
      <div
        className={`flex items-center gap-0.5 mt-2 -ml-2 h-7 transition-opacity ${
          actionsReady ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible" : "invisible"
        }`}
        aria-hidden={!actionsReady}
      >
        <CopyButton copied={copied} onClick={onCopy} tabIndex={actionsReady ? 0 : -1} />
        <button
          type="button"
          tabIndex={actionsReady ? 0 : -1}
          onClick={onSpeak}
          aria-pressed={speaking}
          className={`${actionBtn} ${speaking ? "!text-white bg-white/[0.08]" : ""}`}
        >
          <Volume2 className={`w-3 h-3 ${speaking ? "animate-pulse" : ""}`} />
          {speaking ? "Parar" : "Ouvir"}
        </button>
        <button type="button" tabIndex={actionsReady ? 0 : -1} onClick={onRegenerate} disabled={!canRegenerate} className={actionBtn}>
          <RotateCcw className="w-3 h-3" />
          Regenerar
        </button>
      </div>
    </article>
  );
};
