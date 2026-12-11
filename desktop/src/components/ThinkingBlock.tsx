import React, { useEffect, useState } from "react";
import { ChevronRight, Loader2, Brain } from "lucide-react";

interface ThinkingBlockProps {
  thought: string;
  isStreaming?: boolean;
}

/**
 * Raciocínio do modelo, recolhível. Abre sozinho enquanto o pensamento chega
 * e recolhe quando a resposta começa (o usuário pode reabrir).
 */
export const ThinkingBlock: React.FC<ThinkingBlockProps> = ({ thought, isStreaming = false }) => {
  const [isOpen, setIsOpen] = useState(isStreaming);
  useEffect(() => {
    if (!isStreaming) setIsOpen(false);
  }, [isStreaming]);

  if (!thought && !isStreaming) return null;

  return (
    <div className="rounded-[10px] border border-[var(--hairline)] overflow-hidden text-left">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className="w-full flex items-center gap-2 px-2.5 h-8 hover:bg-white/[0.03] text-[12px] select-none transition-colors cursor-pointer"
      >
        {isStreaming ? (
          <Loader2 className="w-3.5 h-3.5 text-[var(--text-secondary)] animate-spin" />
        ) : (
          <Brain className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.8} />
        )}
        <span className="text-[var(--text-secondary)]">{isStreaming ? "Pensando…" : "Raciocínio"}</span>
        {!isStreaming && thought && (
          <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums">{thought.length} car.</span>
        )}
        <span className="flex-1" />
        <ChevronRight className={`w-3.5 h-3.5 text-[var(--text-dim)] transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`} />
      </button>

      {isOpen && (
        <div className="px-3 py-2.5 text-[12px] font-mono leading-relaxed text-[var(--text-muted)] bg-[var(--ink-0)]/60 border-t border-[var(--hairline)] max-h-[300px] overflow-y-auto whitespace-pre-wrap select-text animate-fade-in">
          {thought || <span className="italic text-[var(--text-dim)]">Analisando o pedido…</span>}
        </div>
      )}
    </div>
  );
};
