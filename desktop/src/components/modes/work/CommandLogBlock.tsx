import React from "react";
import { Check, Copy } from "lucide-react";
import { useCopy } from "../../shared/MessageParts";

/** Comando executado e sua saída, como num terminal. A saída rola dentro do bloco. */
export const CommandLogBlock: React.FC<{
  command?: string;
  output?: string;
  running?: boolean;
  failed?: boolean;
  cwd?: string;
}> = ({ command, output, running, failed, cwd }) => {
  const { copiedId, copy } = useCopy();
  const text = `${command ? `$ ${command}\n` : ""}${output ?? ""}`;
  return (
    <div className="rounded-[8px] border border-[var(--hairline)] bg-[var(--ink-0)] overflow-hidden">
      <div className="flex items-center gap-2 px-2.5 h-7 border-b border-[var(--hairline)] bg-white/[0.02]">
        <span className="label-mono text-[var(--text-dim)]">terminal</span>
        {cwd && <span className="font-mono text-[10.5px] text-[var(--text-dim)] truncate">{cwd}</span>}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => copy("cmd", text)}
          className="h-5 px-1.5 flex items-center gap-1 rounded-[5px] text-[10.5px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
          aria-label="Copiar comando e saída"
        >
          {copiedId === "cmd" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
        </button>
      </div>
      <pre className="px-3 py-2 max-h-[280px] overflow-auto font-mono text-[11px] leading-[1.55] whitespace-pre-wrap break-all selectable">
        {command && (
          <div className="text-[var(--text-primary)]">
            <span className="text-[var(--text-dim)] select-none">$ </span>
            {command}
          </div>
        )}
        {output ? (
          <div className={failed ? "text-rose-200/90" : "text-[var(--text-secondary)]"}>{output}</div>
        ) : running ? (
          <div className="text-[var(--text-dim)] animate-pulse">executando…</div>
        ) : null}
      </pre>
    </div>
  );
};
