import React, { useState } from "react";
import { ArrowDown, Check, Copy, FileText, Pencil } from "lucide-react";
import { Message } from "../../types";
import { toast } from "../../services/toast";

// Peças de mensagem usadas pelos dois modos (Chat e Work).

export const formatTime = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
};

/** Texto do usuário sem o conteúdo de arquivos anexados (vai ao modelo, não ao balão). */
export const visibleUserText = (content: string) => content.split("\n\n---\nArquivo anexado:")[0];

/** Some com o aviso técnico que o servidor manda quando delega ao dispositivo. */
export const isTransientNotice = (m: Message) =>
  m.content?.trim() === "Comando de dispositivo enviado para execução no seu computador." &&
  (!m.tools || m.tools.length === 0) &&
  !m.widget;

export const actionBtn =
  "tap h-7 px-2 flex items-center gap-1.5 rounded-[7px] text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

export function useCopy() {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      toast("Não foi possível copiar.", { variant: "error" });
    }
  };
  return { copiedId, copy };
}

export const CopyButton: React.FC<{ copied: boolean; onClick: () => void; tabIndex?: number }> = ({
  copied,
  onClick,
  tabIndex,
}) => (
  <button type="button" tabIndex={tabIndex} onClick={onClick} className={actionBtn}>
    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
    {copied ? "Copiado" : "Copiar"}
  </button>
);

/** Balão do usuário com anexos e ações (editar, copiar). Igual nos dois modos. */
export const UserBubble: React.FC<{
  message: Message;
  copied: boolean;
  onCopy: () => void;
  onEdit: (text: string) => void;
}> = ({ message: m, copied, onCopy, onEdit }) => {
  const text = visibleUserText(m.content);
  return (
    <div className="group flex flex-col items-end">
      <div className="max-w-[78%] rounded-[16px] rounded-br-[6px] bg-[var(--ink-4)] border border-[var(--hairline)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)] selectable">
        {m.attachments && m.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {m.attachments.map((att, i) => (
              <div
                key={att.id || i}
                className="flex items-center gap-2 h-11 pl-1 pr-2.5 rounded-[9px] bg-black/25 border border-[var(--hairline)] max-w-[240px]"
              >
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt="" width="36" height="36" className="w-9 h-9 rounded-[6px] object-cover shrink-0" />
                ) : (
                  <span className="w-9 h-9 rounded-[6px] bg-white/[0.05] flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block text-[12px] truncate">{att.name}</span>
                  <span className="block font-mono text-[10px] text-[var(--text-muted)]">
                    {att.sizeBytes ? `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB` : "anexo"}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="whitespace-pre-wrap break-words">{text}</div>
      </div>
      <div className="flex items-center gap-0.5 mt-1 h-7 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
        <span className="font-mono text-[10px] text-[var(--text-dim)] mr-1.5 tabular-nums">{formatTime(m.createdAt)}</span>
        <button type="button" onClick={() => onEdit(text)} className={actionBtn} title="Editar e reenviar">
          <Pencil className="w-3 h-3" />
          Editar
        </button>
        <CopyButton copied={copied} onClick={onCopy} />
      </div>
    </div>
  );
};

/** Rótulo técnico do assistente: logo, nome, hora, modelo e estado final. */
export const AssistantLabel: React.FC<{ message: Message; suffix?: React.ReactNode }> = ({ message: m, suffix }) => (
  <div className="flex items-center gap-2 mb-2.5 h-5">
    <span className="w-5 h-5 rounded-[6px] bg-black border border-[var(--hairline-strong)] flex items-center justify-center overflow-hidden p-[3px]">
      <img src="/logo.png" alt="" width="14" height="14" className="w-full h-full object-contain" />
    </span>
    <span className="label-mono text-[var(--text-secondary)]">Charlie</span>
    {m.createdAt && <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums">{formatTime(m.createdAt)}</span>}
    {m.model && !m.streaming && <span className="font-mono text-[10px] text-[var(--text-dim)] truncate">· {m.model}</span>}
    {m.status === "cancelled" && <span className="label-mono text-amber-300/80">· interrompido</span>}
    {m.status === "failed" && <span className="label-mono text-rose-300/90">· falhou</span>}
    {suffix}
  </div>
);

export const StreamingDots: React.FC<{ label: string }> = ({ label }) => (
  <span className="flex items-center gap-2 text-[13px] text-[var(--text-muted)] h-6">
    <span className="flex gap-1" aria-hidden="true">
      {[0, 1, 2].map((d) => (
        <span
          key={d}
          className="w-1 h-1 rounded-full bg-[var(--text-secondary)] animate-pulse"
          style={{ animationDelay: `${d * 160}ms` }}
        />
      ))}
    </span>
    {label}
  </span>
);

export const Caret = () => (
  <span className="inline-block w-[7px] h-[15px] ml-0.5 bg-[var(--text-secondary)] align-[-2px] animate-pulse rounded-[1px]" />
);

/** Esqueleto de altura estável enquanto o histórico carrega (sem layout shift). */
export const ThreadSkeleton = () => (
  <div className="space-y-9" aria-label="Carregando mensagens">
    {[0, 1, 2].map((i) => (
      <div key={i} className="space-y-9">
        <div className="flex justify-end">
          <div className="skeleton h-10 w-[42%]" />
        </div>
        <div className="space-y-2.5">
          <div className="skeleton h-3 w-24" />
          <div className="skeleton h-3.5 w-[94%]" />
          <div className="skeleton h-3.5 w-[86%]" />
          <div className="skeleton h-3.5 w-[58%]" />
        </div>
      </div>
    ))}
  </div>
);

export const JumpToLatest: React.FC<{ streaming: boolean; onClick: () => void }> = ({ streaming, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="absolute left-1/2 -translate-x-1/2 z-20 h-8 pl-2 pr-3 flex items-center gap-1.5 rounded-full bg-[var(--ink-4)]/95 backdrop-blur border border-[var(--hairline-strong)] text-[12px] text-[var(--text-secondary)] hover:text-white shadow-[0_10px_30px_-8px_rgba(0,0,0,0.8)] animate-pop cursor-pointer"
    style={{ bottom: 140 }}
  >
    <span className="w-5 h-5 rounded-full bg-white text-black flex items-center justify-center">
      <ArrowDown className="w-3 h-3 stroke-[2.5]" />
    </span>
    {streaming ? "Acompanhar resposta" : "Ir para o fim"}
  </button>
);
