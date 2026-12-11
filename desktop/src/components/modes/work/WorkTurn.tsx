import React from "react";
import { RotateCcw } from "lucide-react";
import { Message } from "../../../types";
import { ThinkingBlock } from "../../ThinkingBlock";
import { WidgetRegistry } from "../../widgets/WidgetRegistry";
import { RichContentRenderer } from "../../../../../shared/src/rich-content/RichContentRenderer";
import { AssistantLabel, Caret, CopyButton, StreamingDots, actionBtn } from "../../shared/MessageParts";
import { ToolCallBlock } from "./ToolCallBlock";
import { stepAnchor } from "../../shared/sessionContext";

/**
 * Uma resposta no modo Work: raciocínio (recolhível), passos de execução em linha
 * do tempo e o resultado final em Markdown.
 */
export const WorkTurn: React.FC<{
  message: Message;
  streamStatus: string | null;
  copied: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
  canRegenerate: boolean;
}> = React.memo(({ message: m, streamStatus, copied, onCopy, onRegenerate, canRegenerate }) => {
  const tools = m.tools || [];
  const actionsReady = !m.streaming && Boolean(m.content);
  const stepCount = tools.length;

  return (
    <article className="group relative">
      <AssistantLabel
        message={m}
        suffix={
          stepCount > 0 ? (
            <span className="font-mono text-[10px] text-[var(--text-dim)]">
              · {stepCount} {stepCount === 1 ? "passo" : "passos"}
            </span>
          ) : null
        }
      />

      <div className="selectable space-y-3 text-[var(--text-primary)]">
        {m.thought && <ThinkingBlock thought={m.thought} isStreaming={Boolean(m.streaming && !m.content)} />}

        {stepCount > 0 && (
          <ol className="space-y-1.5" aria-label="Passos de execução">
            {tools.map((t, i) => (
              <li key={t.call_id || i}>
                <ToolCallBlock tool={t} anchor={stepAnchor(m.id, i)} isLast={i === stepCount - 1 && !(m.streaming && streamStatus)} />
              </li>
            ))}
          </ol>
        )}

        {m.streaming && streamStatus && (
          <div className="pl-6 label-mono text-[var(--text-muted)] flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-pulse" />
            {streamStatus}
          </div>
        )}

        {m.widget && <WidgetRegistry widget={m.widget} />}

        {(m.content || (m.streaming && stepCount === 0)) && (
          <div className="prose-charlie max-w-none">
            {m.content ? (
              <RichContentRenderer content={m.content} isStreaming={Boolean(m.streaming)} />
            ) : (
              <StreamingDots label="planejando" />
            )}
            {m.streaming && m.content && <Caret />}
          </div>
        )}

        {!m.streaming && m.fallbackFrom && (
          <div className="text-[11.5px] text-amber-200/80">
            Respondido por {m.model || "modelo de contingência"} — o {m.fallbackFrom} falhou.
          </div>
        )}
      </div>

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
          onClick={onRegenerate}
          disabled={!canRegenerate}
          className={actionBtn}
        >
          <RotateCcw className="w-3 h-3" />
          Refazer
        </button>
      </div>
    </article>
  );
});
