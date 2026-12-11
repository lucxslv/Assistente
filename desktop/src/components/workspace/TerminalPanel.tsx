import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bot, Eraser, History, Loader2, RotateCw, SquareTerminal, TerminalSquare, User } from "lucide-react";
import { createStore, useSelector } from "../../state/store";
import { useWorkspace } from "../../state/workspaceStore";
import { deriveSessionContext, focusStep, SessionStep } from "../shared/sessionContext";
import { ToolApproval } from "../shared/ToolApproval";
import { executeSystemCommand } from "../../services/deviceExecutor";
import { isTauriApp, psQuote } from "../../services/git";
import { ptyTerminal } from "./ptyTerminal";
import { formatMs, IconAction, PanelBar } from "./panelKit";

/* ───────────────────────── estado do terminal ───────────────────────── */

export type TerminalMode = "pty" | "line";

interface UserRun {
  kind: "user";
  id: number;
  command: string;
  cwd: string | null;
  running: boolean;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  ms?: number;
  blocked?: boolean;
}
type Entry = UserRun | { kind: "charlie"; anchor: string };

interface TerminalState {
  mode: TerminalMode;
  entries: Entry[];
  /** Pasta atual do terminal linha a linha (null = perfil do usuário). */
  cwd: string | null;
  history: string[];
}

export const terminalStore = createStore<TerminalState>({ mode: "pty", entries: [], cwd: null, history: [] });
const useTerminal = <T,>(sel: (s: TerminalState) => T) => useSelector(terminalStore.subscribe, terminalStore.get, sel);
export const setTerminalMode = (mode: TerminalMode) => terminalStore.set({ mode });

let runSeq = 1;

async function runLine(command: string, fallbackCwd: string | null) {
  const trimmed = command.trim();
  const st = terminalStore.get();
  terminalStore.set({ history: [...st.history.filter((h) => h !== trimmed), trimmed].slice(-100) });
  if (/^(clear|cls)$/i.test(trimmed)) {
    terminalStore.set((s) => ({ entries: s.entries.filter((e) => e.kind === "charlie") }));
    return;
  }
  const cwd = st.cwd ?? fallbackCwd;
  const id = runSeq++;
  const entry: UserRun = { kind: "user", id, command: trimmed, cwd, running: true };
  terminalStore.set((s) => ({ entries: [...s.entries, entry] }));
  const patch = (p: Partial<UserRun>) =>
    terminalStore.set((s) => ({ entries: s.entries.map((e) => (e.kind === "user" && e.id === id ? { ...e, ...p } : e)) }));

  // `cd` muda a pasta do terminal (cada comando roda num processo novo).
  const cd = trimmed.match(/^(?:cd|set-location|sl|chdir)(?:\s+(.+))?$/i);
  const real = cd ? `Set-Location -LiteralPath ${psQuote((cd[1] || "~").replace(/^["']|["']$/g, ""))}; (Get-Location).Path` : trimmed;
  try {
    const r = await executeSystemCommand(real, cwd ?? undefined, 120);
    if (cd && r.success) {
      const next = r.stdout.trim().split(/\r?\n/).pop() || cwd;
      terminalStore.set({ cwd: next });
      patch({ running: false, stdout: "", exitCode: 0, ms: r.execution_time_ms });
    } else {
      patch({ running: false, stdout: r.stdout, stderr: r.stderr, exitCode: r.exit_code, ms: r.execution_time_ms, blocked: r.blocked });
    }
  } catch (e: any) {
    patch({ running: false, stderr: String(e?.message || e), exitCode: -1 });
  }
}

/* ───────────────────────── PTY ───────────────────────── */

const usePty = () =>
  useSyncExternalStore(
    (fn) => ptyTerminal.subscribe(fn),
    () => `${ptyTerminal.info?.cwd}|${ptyTerminal.exited}|${ptyTerminal.error}|${ptyTerminal.starting}`
  );

const PtyView: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  const projectDir = useWorkspace((s) => s.panel.projectDir);
  usePty();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    ptyTerminal.attach(el, projectDir);
    ptyTerminal.focus();
    const ro = new ResizeObserver(() => ptyTerminal.fitNow());
    ro.observe(el);
    return () => ro.disconnect();
    // A pasta só vale ao iniciar; trocar a pasta não reinicia o shell aberto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ptyTerminal.error && !isTauriApp()) {
    return <p className="px-4 py-3 text-[12px] text-[var(--text-dim)]">{ptyTerminal.error}</p>;
  }
  return <div ref={ref} className="h-full w-full pl-2 pt-1.5 bg-[#0f0f10]" />;
};

/* ───────────────────────── Linha a linha ───────────────────────── */

const Output: React.FC<{ text?: string; error?: boolean }> = ({ text, error }) =>
  text ? (
    <pre
      className={`mt-0.5 whitespace-pre-wrap break-all selectable max-h-[260px] overflow-auto ${error ? "text-rose-300/90" : "text-[#a1a1aa]"}`}
    >
      {text.replace(/\s+$/, "")}
    </pre>
  ) : null;

const CharlieEntry: React.FC<{ step: SessionStep; output: string; onOpenInPty: (cmd: string) => void }> = ({ step, output, onOpenInPty }) => {
  const pending = step.status === "pending";
  return (
    <div className={`group px-3 py-1.5 ${pending ? "bg-amber-300/[0.04]" : ""}`}>
      <div className="flex items-start gap-2">
        <Bot className="w-3 h-3 mt-[3px] text-[var(--text-dim)] shrink-0" aria-label="Charlie" />
        <span className="flex-1 min-w-0 break-all">
          <span className="text-[var(--text-dim)]">$ </span>
          <span className="text-[#e4e4e7]">{step.info.target}</span>
        </span>
        <span
          className={`shrink-0 text-[10px] ${
            pending ? "text-amber-300" : step.status === "failed" ? "text-rose-300" : "text-[var(--text-dim)]"
          }`}
        >
          {pending ? "aprovação" : step.status === "running" ? "rodando" : step.status === "failed" ? "falhou" : formatMs(step.tool.duration_ms)}
        </span>
        <span className="hidden group-hover:flex -my-1">
          <IconAction icon={TerminalSquare} label="Abrir no terminal interativo" onClick={() => onOpenInPty(step.info.target)} />
          <IconAction icon={History} label="Ver na conversa" onClick={() => focusStep(step.anchor)} />
        </span>
      </div>
      {pending && (
        <div className="mt-1.5 pl-5 font-sans">
          <ToolApproval tool={step.tool} compact />
        </div>
      )}
      {step.status === "running" && <Loader2 className="ml-5 mt-1 w-3 h-3 animate-spin text-[var(--text-dim)]" />}
      <div className="pl-5">
        <Output text={output} error={step.status === "failed"} />
      </div>
    </div>
  );
};

const LineView: React.FC<{ onOpenInPty: (cmd: string) => void }> = ({ onOpenInPty }) => {
  const entries = useTerminal((s) => s.entries);
  const cwd = useTerminal((s) => s.cwd);
  const history = useTerminal((s) => s.history);
  const projectDir = useWorkspace((s) => s.panel.projectDir);
  const messages = useWorkspace((s) => s.messages);
  const ctx = useMemo(() => deriveSessionContext(messages), [messages]);
  const [input, setInput] = useState("");
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const desktop = isTauriApp();

  // Comandos do Charlie entram no log na ordem em que aparecem.
  useEffect(() => {
    const known = new Set(terminalStore.get().entries.flatMap((e) => (e.kind === "charlie" ? [e.anchor] : [])));
    const fresh = ctx.commands.filter((c) => !known.has(c.step.anchor));
    if (fresh.length) terminalStore.set((s) => ({ entries: [...s.entries, ...fresh.map((c) => ({ kind: "charlie" as const, anchor: c.step.anchor }))] }));
  }, [ctx.commands]);

  const byAnchor = useMemo(() => new Map(ctx.commands.map((c) => [c.step.anchor, c])), [ctx.commands]);
  const visible = entries.filter((e) => e.kind === "user" || byAnchor.has(e.anchor));

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visible.length, entries]);

  const submit = () => {
    const cmd = input.trim();
    if (!cmd) return;
    setInput("");
    setHistIdx(null);
    runLine(cmd, projectDir);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp" && history.length) {
      e.preventDefault();
      const i = histIdx === null ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(i);
      setInput(history[i]);
    } else if (e.key === "ArrowDown" && histIdx !== null) {
      e.preventDefault();
      const i = histIdx + 1;
      if (i >= history.length) {
        setHistIdx(null);
        setInput("");
      } else {
        setHistIdx(i);
        setInput(history[i]);
      }
    }
  };

  const shownCwd = cwd ?? projectDir ?? "~";

  return (
    <div className="h-full flex flex-col bg-[#0f0f10] font-mono text-[11.5px] leading-[1.55]">
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto py-1" role="log" aria-label="Terminal linha a linha">
        {visible.length === 0 && (
          <p className="px-3 py-2 text-[var(--text-dim)] font-sans text-[12px]">
            Comandos do Charlie e os seus aparecem aqui.
          </p>
        )}
        {visible.map((e) =>
          e.kind === "charlie" ? (
            <CharlieEntry key={e.anchor} step={byAnchor.get(e.anchor)!.step} output={byAnchor.get(e.anchor)!.output} onOpenInPty={onOpenInPty} />
          ) : (
            <div key={e.id} className="group px-3 py-1.5">
              <div className="flex items-start gap-2">
                <User className="w-3 h-3 mt-[3px] text-[var(--text-dim)] shrink-0" aria-label="Você" />
                <span className="flex-1 min-w-0 break-all">
                  <span className="text-[var(--text-dim)]">$ </span>
                  <span className="text-[#e4e4e7]">{e.command}</span>
                </span>
                <span className={`shrink-0 text-[10px] ${e.exitCode && e.exitCode !== 0 ? "text-rose-300" : "text-[var(--text-dim)]"}`}>
                  {e.running ? "rodando" : e.blocked ? "bloqueado" : e.exitCode ? `código ${e.exitCode}` : formatMs(e.ms)}
                </span>
                <span className="hidden group-hover:flex -my-1">
                  <IconAction icon={TerminalSquare} label="Abrir no terminal interativo" onClick={() => onOpenInPty(e.command)} />
                </span>
              </div>
              <div className="pl-5">
                {e.running && <Loader2 className="mt-1 w-3 h-3 animate-spin text-[var(--text-dim)]" />}
                <Output text={e.stdout} />
                <Output text={e.stderr} error />
              </div>
            </div>
          )
        )}
      </div>
      <div className="shrink-0 border-t border-[var(--hairline)] px-3 py-2">
        <div className="text-[10px] text-[var(--text-dim)] truncate mb-1" title={shownCwd}>
          {shownCwd}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[var(--text-dim)]">$</span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            disabled={!desktop}
            spellCheck={false}
            autoComplete="off"
            aria-label="Comando"
            placeholder={desktop ? "comando e Enter · ↑ histórico" : "disponível no app desktop"}
            className="flex-1 bg-transparent outline-none text-[#e4e4e7] placeholder:text-[var(--text-dim)] disabled:cursor-not-allowed"
          />
        </div>
      </div>
    </div>
  );
};

/* ───────────────────────── painel ───────────────────────── */

export const TerminalPanel: React.FC = () => {
  const mode = useTerminal((s) => s.mode);
  const pty = usePty();
  void pty;

  const openInPty = (cmd: string) => {
    setTerminalMode("pty");
    requestAnimationFrame(() => ptyTerminal.paste(cmd));
  };

  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        <div role="tablist" aria-label="Tipo de terminal" className="flex items-center gap-0.5 -ml-1.5">
          {(
            [
              { id: "pty", label: "Interativo", icon: SquareTerminal },
              { id: "line", label: "Linha a linha", icon: Bot },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={mode === t.id}
              onClick={() => setTerminalMode(t.id)}
              className={`h-6 px-2 inline-flex items-center gap-1.5 rounded-[5px] text-[11px] cursor-pointer ${
                mode === t.id ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white"
              }`}
            >
              <t.icon className="w-3 h-3" strokeWidth={1.8} />
              {t.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {mode === "pty" ? (
          <>
            {ptyTerminal.info && (
              <span className="font-mono text-[10px] text-[var(--text-dim)] truncate max-w-[40%]" title={ptyTerminal.info.cwd}>
                {ptyTerminal.info.shell.split(/[\\/]/).pop()}
              </span>
            )}
            <IconAction icon={Eraser} label="Limpar" onClick={() => ptyTerminal.clear()} />
            <IconAction icon={RotateCw} label="Reiniciar shell" onClick={() => ptyTerminal.restart()} />
          </>
        ) : (
          <IconAction
            icon={Eraser}
            label="Limpar"
            onClick={() => terminalStore.set((s) => ({ entries: s.entries.filter((e) => e.kind === "charlie") }))}
          />
        )}
      </PanelBar>
      <div className="flex-1 min-h-0">{mode === "pty" ? <PtyView /> : <LineView onOpenInPty={openInPty} />}</div>
    </div>
  );
};
