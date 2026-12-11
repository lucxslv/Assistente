import React, { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { ToolCallInfo } from "../../types";
import { resolveChatPermission } from "../../services/api";

/** Comando ou argumentos que o usuário está aprovando, em texto. */
export const approvalPreview = (tool: ToolCallInfo) => {
  const command = tool.args?.command ?? tool.args?.cmd;
  if (command) return String(command);
  if (tool.args && Object.keys(tool.args).length > 0) return JSON.stringify(tool.args, null, 2);
  return "";
};

/**
 * Aprovação de uma ferramenta de risco pedida pelo servidor (o turno fica parado
 * até a decisão). Usada inline no Chat e na barra de aprovação do Work.
 */
export const ToolApproval: React.FC<{ tool: ToolCallInfo; compact?: boolean; autoFocus?: boolean }> = ({
  tool,
  compact = false,
  autoFocus = false,
}) => {
  const permission = tool.permission;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!permission || permission.state !== "pending") return null;

  const decide = async (approved: boolean) => {
    setSending(true);
    setError(null);
    try {
      await resolveChatPermission(permission.id, approved);
    } catch (e: any) {
      setError(e?.message || "Falha ao registrar a decisão.");
      setSending(false);
    }
  };

  const preview = approvalPreview(tool);
  return (
    <div
      role="alertdialog"
      aria-label="Aprovação necessária"
      className={`text-[12px] space-y-2.5 selectable ${compact ? "px-3 py-3 border-t border-amber-400/20 bg-amber-400/[0.04]" : ""}`}
    >
      <div className="flex items-start gap-2 text-amber-100">
        <ShieldAlert className="w-3.5 h-3.5 mt-px text-amber-300 shrink-0" />
        <span className="font-medium">{permission.description || "O Charlie quer executar uma ação que precisa da sua aprovação."}</span>
        {permission.risk_level && (
          <span className="ml-auto label-mono text-amber-300/80 shrink-0">risco {String(permission.risk_level).toLowerCase()}</span>
        )}
      </div>
      {preview && (
        <pre className="p-2.5 rounded-[8px] bg-[var(--ink-0)] border border-[var(--hairline)] text-[var(--text-secondary)] font-mono text-[11px] whitespace-pre-wrap break-all max-h-[160px] overflow-y-auto">
          {preview}
        </pre>
      )}
      {error && <div className="text-rose-300">{error}</div>}
      <div className="flex gap-2">
        <button
          type="button"
          autoFocus={autoFocus}
          disabled={sending}
          onClick={() => decide(true)}
          className="h-8 px-3.5 rounded-[8px] bg-white text-black font-medium hover:bg-white/90 disabled:opacity-50 cursor-pointer"
        >
          Permitir
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={() => decide(false)}
          className="h-8 px-3.5 rounded-[8px] bg-white/[0.06] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
        >
          Negar
        </button>
      </div>
    </div>
  );
};
