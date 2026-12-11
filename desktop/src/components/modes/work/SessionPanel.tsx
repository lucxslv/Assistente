import React, { useDeferredValue, useMemo, useState } from "react";
import {
  AlertTriangle,
  AtSign,
  Check,
  ChevronRight,
  ClipboardCopy,
  Copy,
  CornerDownLeft,
  FileDiff,
  FilePen,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderTree,
  History,
  Layers,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  RotateCcw,
  Search,
  ShieldAlert,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { selectActiveThread, useWorkspace, workspace, workspaceStore } from "../../../state/workspaceStore";
import { appActions } from "../../../state/appStore";
import { toast } from "../../../services/toast";
import { FOCUS_COMPOSER_EVENT } from "../../shared/Composer";
import { useCopy } from "../../shared/MessageParts";
import { ToolKind } from "../../shared/toolInfo";
import { DiffBlock, toUnifiedText } from "./DiffBlock";
import { CommandLogBlock } from "./CommandLogBlock";
import { PHASE_LABEL, useWorkPhase } from "./workPhase";
import {
  CommandRun,
  ContextItem,
  deriveSessionContext,
  FileChange,
  focusStep,
  SessionContext,
  SessionStep,
  sessionSummaryMarkdown,
  StepStatus,
} from "./sessionContext";

type Tab = "activity" | "changes" | "terminal" | "context";

const KIND_ICON: Record<ToolKind, LucideIcon> = {
  command: SquareTerminal,
  edit: FilePen,
  write: FilePlus2,
  read: FileText,
  list: FolderTree,
  search: Search,
  app: Layers,
  other: Wrench,
};

const formatMs = (ms?: number) =>
  ms === undefined ? "" : ms >= 60_000 ? `${Math.round(ms / 60_000)}min` : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;

const splitPath = (p: string) => {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i < 0 ? { dir: "", name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) };
};

/** Coloca um texto no campo de mensagem (sem enviar) e foca. O usuário revisa e envia. */
function draftPrompt(text: string, mode: "replace" | "append" = "replace") {
  const cur = workspaceStore.get().draft;
  workspace.setDraft(mode === "append" && cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text);
  window.dispatchEvent(new Event(FOCUS_COMPOSER_EVENT));
}

async function revealInFolder(path: string) {
  try {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(path);
  } catch {
    toast("Abrir a pasta só funciona no app desktop, com o arquivo nesta máquina.", { variant: "error" });
  }
}

/* ───────────────────────── peças pequenas ───────────────────────── */

const StatusIcon: React.FC<{ status: StepStatus; className?: string }> = ({ status, className = "w-3 h-3" }) =>
  status === "pending" ? (
    <ShieldAlert className={`${className} text-amber-300`} />
  ) : status === "running" ? (
    <Loader2 className={`${className} text-[var(--text-primary)] animate-spin`} />
  ) : status === "failed" ? (
    <X className={`${className} text-rose-300`} />
  ) : (
    <Check className={`${className} text-[var(--text-dim)]`} />
  );

const IconAction: React.FC<{ icon: LucideIcon; label: string; onClick: () => void; active?: boolean }> = ({
  icon: Icon,
  label,
  onClick,
  active,
}) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    title={label}
    aria-label={label}
    className={`tap w-7 h-7 shrink-0 flex items-center justify-center rounded-[7px] transition-colors cursor-pointer ${
      active ? "text-emerald-300" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.07]"
    }`}
  >
    {active ? <Check className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" />}
  </button>
);

const TextAction: React.FC<{ icon: LucideIcon; label: string; onClick: () => void }> = ({ icon: Icon, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="h-7 px-2 inline-flex items-center gap-1.5 rounded-[7px] text-[11.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.06] border border-[var(--hairline)] transition-colors cursor-pointer"
  >
    <Icon className="w-3.5 h-3.5" />
    {label}
  </button>
);

const Empty: React.FC<{ icon: LucideIcon; title: string; hint: string }> = ({ icon: Icon, title, hint }) => (
  <div className="flex flex-col items-center text-center px-6 py-12">
    <span className="w-9 h-9 mb-3 rounded-[10px] border border-[var(--hairline)] flex items-center justify-center text-[var(--text-dim)]">
      <Icon className="w-4 h-4" />
    </span>
    <p className="text-[12.5px] text-[var(--text-secondary)]">{title}</p>
    <p className="mt-1 text-[11.5px] text-[var(--text-dim)] max-w-[240px] leading-relaxed">{hint}</p>
  </div>
);

/* ───────────────────────── Atividade ───────────────────────── */

const StepRow: React.FC<{ step: SessionStep }> = ({ step }) => {
  const Icon = KIND_ICON[step.info.kind];
  return (
    <button
      type="button"
      onClick={() => focusStep(step.anchor)}
      title="Mostrar este passo na linha do tempo"
      className={`group w-full flex items-center gap-2 h-8 pl-2 pr-1.5 rounded-[8px] text-left transition-colors cursor-pointer ${
        step.status === "running"
          ? "bg-white/[0.05]"
          : step.status === "pending"
          ? "bg-amber-300/[0.05]"
          : "hover:bg-white/[0.04]"
      }`}
    >
      <StatusIcon status={step.status} />
      <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
      <span className="text-[12px] text-[var(--text-primary)] shrink-0">{step.info.verb}</span>
      {step.info.target && (
        <span className="font-mono text-[11px] text-[var(--text-muted)] truncate min-w-0">{step.info.target}</span>
      )}
      <span className="flex-1" />
      {step.tool.duration_ms !== undefined && step.status !== "running" && (
        <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums shrink-0">{formatMs(step.tool.duration_ms)}</span>
      )}
      <CornerDownLeft className="w-3 h-3 text-[var(--text-dim)] opacity-0 group-hover:opacity-100 shrink-0" />
    </button>
  );
};

const ActivityTab: React.FC<{ ctx: SessionContext }> = ({ ctx }) => {
  const [onlyIssues, setOnlyIssues] = useState(false);
  if (ctx.steps.length === 0) {
    return (
      <Empty
        icon={ListChecks}
        title="Nenhum passo ainda"
        hint="Cada leitura, edição e comando aparece aqui enquanto o Charlie trabalha. Clique num passo para vê-lo na conversa."
      />
    );
  }
  const issues = ctx.failed.length + ctx.pending.length;
  return (
    <div className="p-3 space-y-4">
      <div className="flex items-center gap-1" role="radiogroup" aria-label="Filtrar passos">
        {[
          { v: false, label: `Tudo · ${ctx.steps.length}` },
          { v: true, label: `Problemas · ${issues}` },
        ].map((o) => (
          <button
            key={String(o.v)}
            type="button"
            role="radio"
            aria-checked={onlyIssues === o.v}
            onClick={() => setOnlyIssues(o.v)}
            className={`h-6 px-2 rounded-[6px] text-[11px] transition-colors cursor-pointer ${
              onlyIssues === o.v ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>

      {ctx.turns.map((turn) => {
        const steps = onlyIssues ? turn.steps.filter((s) => s.status === "failed" || s.status === "pending") : turn.steps;
        if (onlyIssues && steps.length === 0) return null;
        return (
          <section key={turn.index} aria-label={`Pedido ${turn.index + 1}`}>
            <header className="flex items-start gap-2 mb-1.5 px-1">
              <span className="mt-[3px] label-mono text-[var(--text-dim)] shrink-0">#{turn.index + 1}</span>
              <p className="text-[12px] text-[var(--text-secondary)] line-clamp-2 leading-snug">{turn.prompt || "Pedido"}</p>
              {turn.streaming && <Loader2 className="mt-0.5 w-3 h-3 text-[var(--text-muted)] animate-spin shrink-0" />}
            </header>
            {steps.length === 0 ? (
              <p className="pl-7 text-[11.5px] text-[var(--text-dim)]">Respondeu sem usar ferramentas.</p>
            ) : (
              <ol className="space-y-px">
                {steps.map((s) => (
                  <li key={s.anchor}>
                    <StepRow step={s} />
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
      {onlyIssues && issues === 0 && (
        <p className="px-1 text-[12px] text-[var(--text-muted)]">Nenhuma falha ou aprovação pendente.</p>
      )}
    </div>
  );
};

/* ───────────────────────── Alterações ───────────────────────── */

const ChangeRow: React.FC<{ change: FileChange }> = ({ change }) => {
  const [open, setOpen] = useState(false);
  const { copiedId, copy } = useCopy();
  const { dir, name } = splitPath(change.path);
  const Icon = change.kind === "created" ? FilePlus2 : FilePen;
  const lastStep = change.steps[change.steps.length - 1];
  return (
    <li className="rounded-[10px] border border-[var(--hairline)] overflow-hidden">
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
        className="group flex items-center gap-2 h-10 pl-2.5 pr-1.5 hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <ChevronRight
          className={`w-3.5 h-3.5 text-[var(--text-dim)] shrink-0 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
        />
        <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
        <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
          <span className="text-[12.5px] text-[var(--text-primary)] truncate shrink-0 max-w-[70%]">{name}</span>
          <span className="font-mono text-[10.5px] text-[var(--text-dim)] truncate" dir="rtl">
            {dir}
          </span>
        </span>
        {change.kind === "created" && (
          <span className="label-mono text-[9.5px] px-1.5 py-px rounded-[4px] bg-emerald-400/10 text-emerald-300/90 shrink-0">novo</span>
        )}
        <span className="font-mono text-[10.5px] tabular-nums shrink-0">
          <span className="text-emerald-300/90">+{change.add}</span> <span className="text-rose-300/90">−{change.del}</span>
        </span>
        <span className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
          <IconAction icon={Copy} label="Copiar caminho" onClick={() => copy("path", change.path)} active={copiedId === "path"} />
          <IconAction icon={FolderOpen} label="Mostrar na pasta" onClick={() => revealInFolder(change.path)} />
        </span>
      </div>
      {open && (
        <div className="border-t border-[var(--hairline)] p-2 space-y-2 animate-fade-in">
          {change.lines.length > 0 ? (
            <DiffBlock path={change.path} lines={change.lines} limit={400} bare />
          ) : (
            <p className="px-1 text-[11.5px] text-[var(--text-dim)]">O servidor não enviou o conteúdo desta alteração.</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <TextAction icon={History} label={change.steps.length > 1 ? `Ver passos (${change.steps.length})` : "Ver passo"} onClick={() => focusStep(lastStep.anchor)} />
            {change.lines.length > 0 && (
              <TextAction
                icon={copiedId === "diff" ? Check : ClipboardCopy}
                label="Copiar diff"
                onClick={() => copy("diff", toUnifiedText(change.path, change.lines))}
              />
            )}
            <TextAction icon={AtSign} label="Pedir ajuste" onClick={() => draftPrompt(`No arquivo \`${change.path}\`, `)} />
            <TextAction
              icon={RotateCcw}
              label="Desfazer"
              onClick={() =>
                draftPrompt(
                  change.kind === "created"
                    ? `Apague o arquivo \`${change.path}\` que você criou nesta sessão.`
                    : `Desfaça as alterações que você fez em \`${change.path}\` nesta sessão, voltando ao conteúdo original.`
                )
              }
            />
          </div>
        </div>
      )}
    </li>
  );
};

const ChangesTab: React.FC<{ ctx: SessionContext }> = ({ ctx }) => {
  const { copiedId, copy } = useCopy();
  if (ctx.changes.length === 0) {
    return (
      <Empty
        icon={FileDiff}
        title="Nenhum arquivo alterado"
        hint="Arquivos criados ou editados nesta sessão aparecem aqui, com o diff de cada um para revisar."
      />
    );
  }
  const allDiffs = ctx.changes.filter((c) => c.lines.length).map((c) => toUnifiedText(c.path, c.lines)).join("\n");
  return (
    <div className="p-3 space-y-2.5">
      <div className="flex items-center gap-2 px-1">
        <span className="text-[12px] text-[var(--text-secondary)]">
          {ctx.changes.length} {ctx.changes.length === 1 ? "arquivo" : "arquivos"}
        </span>
        <span className="font-mono text-[11px] tabular-nums">
          <span className="text-emerald-300/90">+{ctx.totalAdd}</span> <span className="text-rose-300/90">−{ctx.totalDel}</span>
        </span>
        <span className="flex-1" />
        {allDiffs && (
          <TextAction icon={copiedId === "all" ? Check : ClipboardCopy} label="Copiar tudo" onClick={() => copy("all", allDiffs)} />
        )}
      </div>
      <ul className="space-y-1.5">
        {ctx.changes.map((c) => (
          <ChangeRow key={c.path} change={c} />
        ))}
      </ul>
    </div>
  );
};

/* ───────────────────────── Terminal ───────────────────────── */

const CommandRow: React.FC<{ run: CommandRun }> = ({ run }) => {
  const [open, setOpen] = useState(run.step.status === "failed");
  const { copiedId, copy } = useCopy();
  return (
    <li className="rounded-[10px] border border-[var(--hairline)] overflow-hidden">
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
        className="group flex items-center gap-2 h-9 pl-2.5 pr-1.5 hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <StatusIcon status={run.step.status} />
        <span className="font-mono text-[11.5px] text-[var(--text-primary)] truncate min-w-0 flex-1">
          <span className="text-[var(--text-dim)]">$ </span>
          {run.command}
        </span>
        {run.step.tool.duration_ms !== undefined && (
          <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums shrink-0">{formatMs(run.step.tool.duration_ms)}</span>
        )}
        <span className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
          <IconAction icon={Copy} label="Copiar comando" onClick={() => copy("cmd", run.command)} active={copiedId === "cmd"} />
          <IconAction icon={History} label="Mostrar na linha do tempo" onClick={() => focusStep(run.step.anchor)} />
        </span>
      </div>
      {open && (
        <div className="border-t border-[var(--hairline)] p-2 space-y-2 animate-fade-in">
          <CommandLogBlock
            command={run.command}
            output={run.output}
            running={run.step.status === "running"}
            failed={run.step.status === "failed"}
            cwd={run.step.tool.args?.cwd}
          />
          <div className="flex flex-wrap gap-1.5">
            <TextAction
              icon={RotateCcw}
              label="Executar de novo"
              onClick={() => draftPrompt(`Execute de novo o comando \`${run.command}\` e me mostre a saída.`)}
            />
            {run.step.status === "failed" && (
              <TextAction
                icon={AlertTriangle}
                label="Investigar falha"
                onClick={() =>
                  draftPrompt(`O comando \`${run.command}\` falhou. Investigue a causa pela saída e corrija.`)
                }
              />
            )}
          </div>
        </div>
      )}
    </li>
  );
};

const TerminalTab: React.FC<{ ctx: SessionContext }> = ({ ctx }) =>
  ctx.commands.length === 0 ? (
    <Empty
      icon={SquareTerminal}
      title="Nenhum comando executado"
      hint="Comandos rodados no seu PC aparecem aqui com a saída completa. Os de risco pedem sua aprovação antes."
    />
  ) : (
    <ul className="p-3 space-y-1.5">
      {ctx.commands.map((r) => (
        <CommandRow key={r.step.anchor} run={r} />
      ))}
    </ul>
  );

/* ───────────────────────── Contexto ───────────────────────── */

const CONTEXT_GROUPS: Array<{ kind: ContextItem["kind"]; title: string; icon: LucideIcon }> = [
  { kind: "read", title: "Arquivos lidos", icon: FileText },
  { kind: "list", title: "Pastas exploradas", icon: FolderTree },
  { kind: "search", title: "Buscas", icon: Search },
  { kind: "attachment", title: "Anexos enviados", icon: Paperclip },
];

const ContextTab: React.FC<{ ctx: SessionContext }> = ({ ctx }) => {
  const { copiedId, copy } = useCopy();
  if (ctx.context.length === 0) {
    return (
      <Empty
        icon={Layers}
        title="Nada consultado ainda"
        hint="Arquivos lidos, pastas exploradas, buscas e anexos ficam aqui. Use @ para citá-los no próximo pedido."
      />
    );
  }
  return (
    <div className="p-3 space-y-4">
      {CONTEXT_GROUPS.map(({ kind, title, icon: Icon }) => {
        const items = ctx.context.filter((c) => c.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind}>
            <h3 className="label-mono text-[var(--text-dim)] px-1 mb-1">
              {title} · {items.length}
            </h3>
            <ul className="space-y-px">
              {items.map((item) => {
                const { dir, name } = splitPath(item.label);
                return (
                  <li
                    key={item.key}
                    className="group flex items-center gap-2 h-8 pl-2 pr-1 rounded-[8px] hover:bg-white/[0.04] transition-colors"
                  >
                    <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
                    <span className="min-w-0 flex-1 flex items-baseline gap-1.5" title={item.label}>
                      <span className="text-[12px] text-[var(--text-primary)] truncate shrink-0 max-w-[75%]">{name || item.label}</span>
                      {item.path && (
                        <span className="font-mono text-[10.5px] text-[var(--text-dim)] truncate" dir="rtl">
                          {dir}
                        </span>
                      )}
                    </span>
                    {item.count > 1 && <span className="font-mono text-[10px] text-[var(--text-dim)] shrink-0">×{item.count}</span>}
                    <span className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch-visible transition-opacity">
                      <IconAction
                        icon={AtSign}
                        label="Citar no pedido"
                        onClick={() => draftPrompt(item.path ? `\`${item.path}\`` : `"${item.label}"`, "append")}
                      />
                      <IconAction icon={Copy} label="Copiar" onClick={() => copy(item.key, item.label)} active={copiedId === item.key} />
                      {item.path && <IconAction icon={FolderOpen} label="Mostrar na pasta" onClick={() => revealInFolder(item.path!)} />}
                      {item.lastStep && <IconAction icon={History} label="Ver passo" onClick={() => focusStep(item.lastStep!.anchor)} />}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
};

/* ───────────────────────── Painel ───────────────────────── */

const TABS: Array<{ id: Tab; label: string; icon: LucideIcon }> = [
  { id: "activity", label: "Atividade", icon: ListChecks },
  { id: "changes", label: "Alterações", icon: FileDiff },
  { id: "terminal", label: "Terminal", icon: SquareTerminal },
  { id: "context", label: "Contexto", icon: Layers },
];

const PHASE_DOT: Record<string, string> = {
  idle: "bg-[var(--text-dim)]",
  thinking: "bg-sky-300 animate-pulse",
  executing: "bg-white animate-pulse",
  awaiting_approval: "bg-amber-300",
};

/**
 * Painel da sessão Work: o que foi feito (atividade), o que mudou (alterações com
 * diff), o que rodou (terminal) e o que foi consultado (contexto). Tudo vem das
 * mensagens da conversa; as ações preenchem o campo de mensagem para o usuário
 * revisar e enviar, nunca executam sozinhas.
 */
export const SessionPanel: React.FC<{ wide: boolean; onToggleWide: () => void }> = ({ wide, onToggleWide }) => {
  const rawMessages = useWorkspace((s) => s.messages);
  const title = useWorkspace((s) => selectActiveThread(s)?.name || "Sessão Work");
  const messages = useDeferredValue(rawMessages);
  const ctx = useMemo(() => deriveSessionContext(messages), [messages]);
  const phase = useWorkPhase();
  const [tab, setTab] = useState<Tab>("activity");
  const { copiedId, copy } = useCopy();

  const counts: Record<Tab, number> = {
    activity: ctx.steps.length,
    changes: ctx.changes.length,
    terminal: ctx.commands.length,
    context: ctx.context.length,
  };

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    setTab(next.id);
    document.getElementById(`session-tab-${next.id}`)?.focus();
  };

  const suggestions = useMemo(() => {
    const out: Array<{ label: string; prompt: string }> = [];
    const lastFail = ctx.failed[ctx.failed.length - 1];
    if (lastFail) {
      out.push({
        label: "Corrigir a falha",
        prompt: `O passo "${lastFail.info.verb} ${lastFail.info.target}" falhou. Descubra a causa e corrija.`,
      });
    }
    if (ctx.changes.length) out.push({ label: "Revisar alterações", prompt: "Revise as alterações feitas nesta sessão e aponte riscos ou erros." });
    if (ctx.steps.length) out.push({ label: "Resumir sessão", prompt: "Resuma o que foi feito nesta sessão e o que ainda falta." });
    return out.slice(0, 3);
  }, [ctx]);

  return (
    <aside aria-label="Painel da sessão" className="h-full flex flex-col bg-[var(--ink-1)] text-[var(--text-primary)]">
      {/* Cabeçalho */}
      <div className="h-11 shrink-0 flex items-center gap-2 pl-3.5 pr-1.5 border-b border-[var(--hairline)]">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${PHASE_DOT[phase]}`} title={PHASE_LABEL[phase]} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-medium truncate">{title}</span>
        </span>
        <span className="sr-only" role="status">
          {PHASE_LABEL[phase]}
        </span>
        <IconAction icon={wide ? Minimize2 : Maximize2} label={wide ? "Estreitar painel" : "Alargar painel"} onClick={onToggleWide} />
        <IconAction icon={X} label="Fechar painel (Ctrl+B)" onClick={appActions.toggleWorkPanel} />
      </div>

      {/* Resumo em números: cada um leva à aba correspondente */}
      <div className="shrink-0 grid grid-cols-3 gap-px bg-[var(--hairline)] border-b border-[var(--hairline)]">
        {[
          { label: "passos", value: ctx.steps.length, sub: ctx.busyMs ? formatMs(ctx.busyMs) : "", tab: "activity" as Tab },
          {
            label: "arquivos",
            value: ctx.changes.length,
            sub: ctx.changes.length ? `+${ctx.totalAdd} −${ctx.totalDel}` : "",
            tab: "changes" as Tab,
          },
          { label: "comandos", value: ctx.commands.length, sub: ctx.failed.length ? `${ctx.failed.length} falha(s)` : "", tab: "terminal" as Tab },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => setTab(s.tab)}
            className="bg-[var(--ink-1)] px-3 py-2.5 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
          >
            <span className="block text-[17px] leading-none font-semibold tabular-nums">{s.value}</span>
            <span className="mt-1 flex items-center gap-1.5">
              <span className="label-mono text-[var(--text-dim)]">{s.label}</span>
              {s.sub && <span className="font-mono text-[10px] text-[var(--text-muted)] truncate">{s.sub}</span>}
            </span>
          </button>
        ))}
      </div>

      {/* O que precisa de você */}
      {ctx.pending.length > 0 && (
        <button
          type="button"
          onClick={() => focusStep(ctx.pending[0].anchor)}
          className="shrink-0 mx-3 mt-3 flex items-center gap-2 px-3 h-9 rounded-[10px] border border-amber-300/25 bg-amber-300/[0.06] text-left hover:bg-amber-300/[0.1] transition-colors cursor-pointer"
        >
          <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="text-[12px] text-amber-100 flex-1 truncate">
            {ctx.pending.length === 1 ? "1 ação aguarda sua aprovação" : `${ctx.pending.length} ações aguardam sua aprovação`}
          </span>
          <span className="label-mono text-amber-300/80">ver</span>
        </button>
      )}
      {ctx.running && ctx.pending.length === 0 && (
        <button
          type="button"
          onClick={() => focusStep(ctx.running!.anchor)}
          className="shrink-0 mx-3 mt-3 flex items-center gap-2 px-3 h-9 rounded-[10px] border border-[var(--hairline)] bg-white/[0.02] text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-secondary)] shrink-0" />
          <span className="text-[12px] text-[var(--text-secondary)] shrink-0">{ctx.running.info.verb}</span>
          <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">{ctx.running.info.target}</span>
        </button>
      )}

      {/* Abas */}
      <div role="tablist" aria-label="Seções da sessão" className="shrink-0 flex items-center px-1.5 pt-1.5 border-b border-[var(--hairline)]">
        {TABS.map((t, i) => {
          const selected = tab === t.id;
          return (
            <button
              key={t.id}
              id={`session-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="session-tabpanel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
              className={`relative flex-1 min-w-0 h-9 px-1 flex items-center justify-center gap-1.5 text-[11.5px] transition-colors cursor-pointer ${
                selected ? "text-white" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              <t.icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
              <span className="truncate">{t.label}</span>
              {counts[t.id] > 0 && <span className="font-mono text-[10px] text-[var(--text-dim)] tabular-nums">{counts[t.id]}</span>}
              {selected && <span className="absolute left-2 right-2 -bottom-px h-px bg-white" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div
        id="session-tabpanel"
        role="tabpanel"
        aria-labelledby={`session-tab-${tab}`}
        className="flex-1 min-h-0 overflow-y-auto scroll-stable"
      >
        {tab === "activity" && <ActivityTab ctx={ctx} />}
        {tab === "changes" && <ChangesTab ctx={ctx} />}
        {tab === "terminal" && <TerminalTab ctx={ctx} />}
        {tab === "context" && <ContextTab ctx={ctx} />}
      </div>

      {/* Próximos passos: preenchem o pedido, o usuário revisa e envia */}
      {(suggestions.length > 0 || ctx.steps.length > 0) && (
        <div className="shrink-0 border-t border-[var(--hairline)] p-2.5 space-y-2">
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => draftPrompt(s.prompt)}
                  title="Preenche o campo de mensagem para você revisar e enviar"
                  className="h-7 px-2.5 rounded-full text-[11.5px] text-[var(--text-secondary)] border border-[var(--hairline-strong)] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => copy("summary", sessionSummaryMarkdown(title, ctx))}
            className="w-full h-8 flex items-center justify-center gap-1.5 rounded-[8px] text-[11.5px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            {copiedId === "summary" ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
            {copiedId === "summary" ? "Resumo copiado" : "Copiar resumo da sessão (Markdown)"}
          </button>
        </div>
      )}
    </aside>
  );
};
