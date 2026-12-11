import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, ClipboardCopy, Copy, FolderOpen, GitBranch, History, Loader2, RefreshCw, AtSign } from "lucide-react";
import { useWorkspace } from "../../state/workspaceStore";
import { computeDiff, DiffLine, toUnifiedText } from "../shared/DiffBlock";
import { deriveSessionContext, focusStep } from "../shared/sessionContext";
import { useCopy } from "../shared/MessageParts";
import { gitFileDiff, GitFileChange, gitSnapshot, GitSnapshot, isTauriApp } from "../../services/git";
import { CodeView } from "./CodeView";
import { IconAction, joinPath, mentionFile, PanelBar, PanelNote, relativeTo, revealInFolder, splitPath } from "./panelKit";

type Kind = "M" | "A" | "D" | "R" | "?";

interface Row {
  key: string;
  path: string;
  /** Caminho absoluto, quando se sabe (para mostrar na pasta). */
  abs?: string;
  kind: Kind;
  add: number | null;
  del: number | null;
  /** Diff já disponível (sessão) ou carregado sob demanda (git). */
  lines?: DiffLine[];
  load?: () => Promise<DiffLine[]>;
  stepAnchor?: string;
}

const BADGE: Record<Kind, { label: string; cls: string; title: string }> = {
  M: { label: "M", cls: "text-amber-300/90", title: "Modificado" },
  A: { label: "A", cls: "text-emerald-300/90", title: "Adicionado" },
  "?": { label: "A", cls: "text-emerald-300/90", title: "Novo (não rastreado)" },
  D: { label: "D", cls: "text-rose-300/90", title: "Apagado" },
  R: { label: "R", cls: "text-sky-300/90", title: "Renomeado" },
};

const FileRow: React.FC<{ row: Row; root: string | null }> = ({ row, root }) => {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<DiffLine[] | undefined>(row.lines);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { copiedId, copy } = useCopy();
  const { dir, name } = splitPath(row.path);

  useEffect(() => setLines(row.lines), [row.lines]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !lines && row.load) {
      setLoading(true);
      setError(null);
      try {
        setLines(await row.load());
      } catch (e: any) {
        setError(String(e?.message || e));
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <li className="border-b border-[var(--hairline)]">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
          }
        }}
        className="group flex items-center gap-2 h-8 pl-2 pr-1 hover:bg-white/[0.03] cursor-pointer"
      >
        <ChevronRight className={`w-3 h-3 text-[var(--text-dim)] shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className={`w-3 font-mono text-[11px] font-semibold shrink-0 ${BADGE[row.kind].cls}`} title={BADGE[row.kind].title}>
          {BADGE[row.kind].label}
        </span>
        <span className="min-w-0 flex-1 flex items-baseline gap-1.5" title={row.path}>
          <span className="text-[12px] text-[var(--text-primary)] truncate shrink-0 max-w-[70%]">{name}</span>
          <span className="font-mono text-[10.5px] text-[var(--text-dim)] truncate" dir="rtl">
            {dir}
          </span>
        </span>
        <span className="font-mono text-[10.5px] tabular-nums shrink-0 group-hover:hidden group-focus-within:hidden">
          {row.add === null ? (
            <span className="text-[var(--text-dim)]">bin</span>
          ) : (
            <>
              <span className="text-emerald-300/90">+{row.add}</span> <span className="text-rose-300/90">−{row.del ?? 0}</span>
            </>
          )}
        </span>
        <span className="hidden group-hover:flex group-focus-within:flex items-center">
          <IconAction icon={AtSign} label="Citar no pedido" onClick={() => mentionFile(relativeTo(root, row.abs || row.path))} />
          <IconAction icon={Copy} label="Copiar caminho" onClick={() => copy("p", row.abs || row.path)} active={copiedId === "p"} />
          {row.abs && <IconAction icon={FolderOpen} label="Mostrar na pasta" onClick={() => revealInFolder(row.abs!)} />}
          {row.stepAnchor && <IconAction icon={History} label="Ver na conversa" onClick={() => focusStep(row.stepAnchor!)} />}
        </span>
      </div>
      {open && (
        <div className="border-t border-[var(--hairline)] bg-[#0c0c0d]">
          {loading ? (
            <div className="px-3 py-2 flex items-center gap-2 text-[11.5px] text-[var(--text-dim)]">
              <Loader2 className="w-3 h-3 animate-spin" /> carregando diff
            </div>
          ) : error ? (
            <PanelNote>{error}</PanelNote>
          ) : lines && lines.length ? (
            <>
              <CodeView path={row.path} diff={lines} />
              <div className="flex justify-end px-1 py-1 border-t border-[var(--hairline)]">
                <button
                  type="button"
                  onClick={() => copy("d", toUnifiedText(row.path, lines))}
                  className="h-6 px-2 inline-flex items-center gap-1.5 rounded-[6px] text-[11px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  {copiedId === "d" ? "Copiado" : "Copiar diff"}
                </button>
              </div>
            </>
          ) : (
            <PanelNote>Sem conteúdo de diff para este arquivo.</PanelNote>
          )}
        </div>
      )}
    </li>
  );
};

/** Alterações: arquivos da sessão (sempre) ou do git da pasta do projeto (no app desktop). */
export const DiffViewerPanel: React.FC = () => {
  const messages = useWorkspace((s) => s.messages);
  const root = useWorkspace((s) => s.panel.projectDir);
  const session = useMemo(() => deriveSessionContext(messages), [messages]);
  const canGit = isTauriApp() && Boolean(root);
  const [source, setSource] = useState<"session" | "git">(canGit ? "git" : "session");
  const [snap, setSnap] = useState<GitSnapshot | null | undefined>(undefined);
  const [gitError, setGitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!canGit || !root) return;
    setLoading(true);
    setGitError(null);
    try {
      setSnap(await gitSnapshot(root));
    } catch (e: any) {
      setGitError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  }, [canGit, root]);

  // Atualiza ao abrir, ao trocar de pasta e quando a sessão altera arquivos.
  useEffect(() => {
    if (source === "git") refresh();
  }, [source, refresh, session.changes.length, session.totalAdd]);

  useEffect(() => {
    if (!canGit && source === "git") setSource("session");
  }, [canGit, source]);

  const rows: Row[] = useMemo(() => {
    if (source === "git" && snap && root) {
      return snap.files.map((f: GitFileChange) => ({
        key: `g:${f.path}`,
        path: f.path,
        abs: joinPath(root, f.path),
        kind: f.kind,
        add: f.kind === "?" ? null : f.add,
        del: f.del,
        load: async () => computeDiff({ patch: await gitFileDiff(root, f) }).filter((l) => !/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename )/.test(l.text) || l.kind !== "ctx"),
      }));
    }
    return session.changes.map((c) => ({
      key: `s:${c.path}`,
      path: c.path,
      abs: /^([a-zA-Z]:[\\/]|\/)/.test(c.path) ? c.path : undefined,
      kind: c.kind === "created" ? "A" : "M",
      add: c.add,
      del: c.del,
      lines: c.lines,
      stepAnchor: c.steps[c.steps.length - 1]?.anchor,
    }));
  }, [source, snap, root, session.changes]);

  const totals = rows.reduce((t, r) => ({ add: t.add + (r.add || 0), del: t.del + (r.del || 0) }), { add: 0, del: 0 });
  const folderName = root ? splitPath(root.replace(/[\\/]+$/, "")).name : null;

  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        {source === "git" && snap ? (
          <>
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <span className="text-[var(--text-secondary)] truncate">{snap.branch || "sem branch"}</span>
            {(snap.ahead > 0 || snap.behind > 0) && (
              <span className="font-mono text-[10px] text-[var(--text-dim)]">
                ↑{snap.ahead} ↓{snap.behind}
              </span>
            )}
            <span className="text-[var(--text-dim)] truncate">· {folderName}</span>
          </>
        ) : (
          <span className="text-[var(--text-secondary)]">{source === "git" ? folderName : "Nesta sessão"}</span>
        )}
        <span className="flex-1" />
        {rows.length > 0 && (
          <span className="font-mono text-[10.5px] tabular-nums shrink-0">
            {rows.length} · <span className="text-emerald-300/90">+{totals.add}</span>{" "}
            <span className="text-rose-300/90">−{totals.del}</span>
          </span>
        )}
        {canGit && (
          <div role="radiogroup" aria-label="Origem das alterações" className="flex items-center ml-1">
            {(["git", "session"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={source === s}
                onClick={() => setSource(s)}
                className={`h-6 px-1.5 rounded-[5px] text-[10.5px] cursor-pointer ${
                  source === s ? "bg-white/[0.08] text-white" : "text-[var(--text-dim)] hover:text-white"
                }`}
              >
                {s === "git" ? "Git" : "Sessão"}
              </button>
            ))}
          </div>
        )}
        {source === "git" && (
          <IconAction icon={loading ? Loader2 : RefreshCw} label="Atualizar" onClick={refresh} className={loading ? "[&_svg]:animate-spin" : ""} />
        )}
      </PanelBar>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {source === "git" && gitError ? (
          <PanelNote>{gitError}</PanelNote>
        ) : source === "git" && snap === null ? (
          <PanelNote>A pasta do projeto não é um repositório git.</PanelNote>
        ) : rows.length === 0 ? (
          <PanelNote>
            {source === "git" ? (snap ? "Nenhuma alteração na árvore de trabalho." : "") : "Nenhum arquivo alterado nesta sessão."}
          </PanelNote>
        ) : (
          <ul>
            {rows.map((r) => (
              <FileRow key={r.key} row={r} root={root} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
