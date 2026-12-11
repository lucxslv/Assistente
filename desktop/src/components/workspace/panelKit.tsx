import React from "react";
import { Check, type LucideIcon } from "lucide-react";
import { workspace, workspaceStore } from "../../state/workspaceStore";
import { toast } from "../../services/toast";
import { FOCUS_COMPOSER_EVENT } from "../shared/Composer";
import { isPanelWindow, sendDraftToMain } from "../../services/panelWindow";

/** Peças comuns dos painéis do workspace. */

export const formatMs = (ms?: number) =>
  ms === undefined ? "" : ms >= 60_000 ? `${Math.round(ms / 60_000)}min` : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;

export const splitPath = (p: string) => {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i < 0 ? { dir: "", name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) };
};

export const joinPath = (dir: string, name: string) => {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir.replace(/[\\/]+$/, "")}${sep}${name}`;
};

/** Caminho relativo à pasta do projeto, para citar no pedido. */
export const relativeTo = (root: string | null, path: string) => {
  if (!root) return path;
  const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const r = norm(root);
  const p = path.replace(/\\/g, "/");
  return p.toLowerCase().startsWith(r + "/") ? p.slice(r.length + 1) : path;
};

/** Coloca texto no campo de mensagem (sem enviar) e foca. O usuário revisa e envia. */
export function draftPrompt(text: string, mode: "replace" | "append" = "replace") {
  // Painel em janela própria: o campo de mensagem está na janela principal.
  if (isPanelWindow()) return sendDraftToMain(text, mode);
  const cur = workspaceStore.get().draft;
  workspace.setDraft(mode === "append" && cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text);
  window.dispatchEvent(new Event(FOCUS_COMPOSER_EVENT));
}

/** Insere `@caminho` no pedido. */
export const mentionFile = (path: string) => draftPrompt(`@${path.includes(" ") ? `"${path}"` : path}`, "append");

export async function revealInFolder(path: string) {
  try {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(path);
  } catch {
    toast("Mostrar na pasta só funciona no app desktop.", { variant: "error" });
  }
}

export const IconAction: React.FC<{
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}> = ({ icon: Icon, label, onClick, active, disabled, className = "" }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    title={label}
    aria-label={label}
    className={`tap w-7 h-7 shrink-0 flex items-center justify-center rounded-[6px] transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
      active ? "text-emerald-300" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.07]"
    } ${className}`}
  >
    {active ? <Check className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" strokeWidth={1.8} />}
  </button>
);

/** Linha discreta para "nada aqui ainda": uma frase, sem ilustração. */
export const PanelNote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-4 py-3 text-[12px] text-[var(--text-dim)]">{children}</p>
);

/** Barra fina no topo de cada ferramenta. */
export const PanelBar: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="h-9 shrink-0 flex items-center gap-1.5 pl-3 pr-1.5 border-b border-[var(--hairline)] text-[11.5px] text-[var(--text-muted)]">
    {children}
  </div>
);

export const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="font-mono text-[10.5px] text-[var(--text-dim)] tracking-tight">{children}</kbd>
);
