import React, { useCallback, useMemo, useRef, useState } from "react";
import { FolderSearch, Gauge, HardDrive, FileCode2, ArrowRight, ShieldCheck } from "lucide-react";
import { useWorkspace, workspace } from "../../../state/workspaceStore";
import { appActions, useApp } from "../../../state/appStore";
import { agentRuntimeStore, selectSessionForThread, useAgent } from "../../../services/agentRuntimeStore";
import { Composer } from "../../shared/Composer";
import { useStickToBottom } from "../../shared/useStickToBottom";
import { JumpToLatest, ThreadSkeleton, UserBubble, isTransientNotice, useCopy } from "../../shared/MessageParts";
import { AgentSidePanel } from "../../workspace/AgentSidePanel";
import { WorkTurn } from "./WorkTurn";
import { ApprovalBar } from "./ApprovalBar";
import { TaskProgress } from "./TaskProgress";

const WORK_SUGGESTIONS = [
  { icon: FolderSearch, label: "Organizar Downloads", hint: "arquivos e pastas", prompt: "Organize a minha pasta Downloads por tipo de arquivo e me mostre o que mudou." },
  { icon: Gauge, label: "Diagnosticar lentidão", hint: "processos e memória", prompt: "Investigue por que o computador está lento: processos, memória e disco." },
  { icon: FileCode2, label: "Script de backup", hint: "powershell", prompt: "Crie um script PowerShell que faça backup da pasta Documentos para D:\\Backup." },
  { icon: HardDrive, label: "Liberar espaço", hint: "disco", prompt: "Encontre o que está ocupando mais espaço no disco C: e sugira o que posso apagar." },
];

const WorkEmptyState: React.FC<{ composer: React.ReactNode; disabled: boolean }> = ({ composer, disabled }) => (
  <section className="relative flex-1 overflow-y-auto">
    <div className="min-h-full flex flex-col justify-center max-w-[720px] mx-auto w-full px-8 py-10">
      <div className="label-mono text-[var(--text-dim)] mb-4 animate-rise">work · execução autônoma</div>
      <h1 className="text-[34px] leading-[1.1] tracking-[-0.02em] font-semibold text-[var(--text-primary)] mb-3 animate-rise" style={{ animationDelay: "60ms" }}>
        O que vamos executar?
      </h1>
      <p className="text-[14.5px] text-[var(--text-secondary)] mb-8 max-w-[560px] animate-rise" style={{ animationDelay: "120ms" }}>
        Descreva o objetivo. O Charlie planeja, usa as ferramentas do seu PC e mostra cada passo. Ações de risco esperam a sua aprovação.
      </p>
      <div className="relative z-20 animate-rise" style={{ animationDelay: "180ms" }}>
        {composer}
      </div>
      <div className="grid grid-cols-2 gap-2.5 mt-5">
        {WORK_SUGGESTIONS.map((s, i) => {
          const Icon = s.icon;
          return (
            <button
              key={s.label}
              type="button"
              disabled={disabled}
              onClick={() => workspace.sendMessage(s.prompt)}
              style={{ animationDelay: `${240 + i * 50}ms` }}
              className="group animate-rise flex items-center gap-3 p-3 rounded-[12px] border border-[var(--hairline)] hover:bg-white/[0.03] hover:border-[var(--hairline-strong)] transition-colors text-left cursor-pointer disabled:opacity-50"
            >
              <span className="w-8 h-8 rounded-[9px] bg-white/[0.04] border border-[var(--hairline)] flex items-center justify-center shrink-0 text-[var(--text-secondary)] group-hover:text-white transition-colors">
                <Icon className="w-4 h-4" strokeWidth={1.7} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-[var(--text-primary)] truncate">{s.label}</span>
                <span className="block label-mono text-[var(--text-dim)] mt-0.5">{s.hint}</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[var(--text-dim)] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition shrink-0" />
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-center gap-2 mt-8 label-mono text-[var(--text-dim)]">
        <ShieldCheck className="w-3 h-3" />
        comandos, edições e ações de energia pedem aprovação
      </div>
    </div>
  </section>
);

/** Painel de contexto (arquivos, terminal, revisão de mudanças) da sessão Work aberta. */
const ContextPanel: React.FC = () => {
  const threadId = useWorkspace((s) => s.activeThreadId);
  const session = useAgent((a) => selectSessionForThread(a, threadId));
  const pending = useAgent((a) => (a.session && a.session.id === session?.id ? a.pendingPermissions : []));
  const [wide, setWide] = useState(false);
  return (
    <div
      className={`${wide ? "w-[min(580px,90%)] xl:w-[680px]" : "w-[min(360px,90%)] xl:w-[400px]"} h-full shrink-0 border-l border-[var(--hairline)] bg-[var(--ink-2)] transition-[width] duration-200 absolute right-0 top-0 bottom-0 z-40 shadow-[-24px_0_48px_-24px_rgba(0,0,0,0.8)] xl:static xl:z-auto xl:shadow-none`}
    >
      <AgentSidePanel
        session={session}
        pendingPermissions={pending}
        onResolvePermission={(id, decision) => agentRuntimeStore.resolvePermission(id, decision)}
        onReviewChange={(id, decision) => agentRuntimeStore.resolveChangeReview(id, decision)}
        onRetryTask={(id) => agentRuntimeStore.retryTask(id)}
        onClose={appActions.toggleWorkPanel}
        onToggleWidth={() => setWide((v) => !v)}
        isWide={wide}
      />
    </div>
  );
};

/** Modo Work: execução autônoma com passos, aprovações e painel de contexto. */
export const WorkView: React.FC = () => {
  const rawMessages = useWorkspace((s) => s.messages);
  const threadId = useWorkspace((s) => s.activeThreadId);
  const isLoadingThread = useWorkspace((s) => s.isLoadingThread && s.messages.length === 0);
  const isStreaming = useWorkspace((s) => s.isStreaming);
  const streamStatus = useWorkspace((s) => s.streamStatus);
  const panelOpen = useApp((s) => s.workPanelOpen);

  const input = useWorkspace((s) => s.draft);
  const setInput = workspace.setDraft;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { copiedId, copy } = useCopy();

  const messages = useMemo(() => rawMessages.filter((m) => !isTransientNotice(m)), [rawMessages]);
  const isEmpty = messages.length === 0 && !isLoadingThread;
  const { scrollRef, onScroll, isPinned, scrollToBottom, setPinned } = useStickToBottom(messages, threadId, isLoadingThread);

  const send = useCallback(
    (text: string, extra?: { images?: Array<{ mime_type: string; data: string }>; attachments?: any[] }) => {
      setPinned(true);
      workspace.sendMessage(text, { skipTts: true, ...extra });
    },
    [setPinned]
  );

  const editMessage = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const composer = (variant: "hero" | "dock") => (
    <Composer
      value={input}
      onChange={setInput}
      onSend={send}
      onStop={() => workspace.stopGeneration()}
      isLoading={isStreaming}
      variant={variant}
      textareaRef={textareaRef}
      placeholder="Descreva o objetivo — o Charlie planeja e executa…"
    />
  );

  return (
    <div className="relative flex-1 flex min-h-0">
      <div className="flex-1 flex flex-col min-w-0 relative">
        {isEmpty ? (
          <WorkEmptyState composer={composer("hero")} disabled={isStreaming} />
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={onScroll}
              role="log"
              aria-live="polite"
              aria-busy={isLoadingThread}
              aria-label="Execução da sessão Work"
              className="flex-1 overflow-y-auto scroll-stable"
            >
              <div className="max-w-[820px] mx-auto w-full px-8 pt-6 pb-6">
                <TaskProgress />
                {isLoadingThread ? (
                  <ThreadSkeleton />
                ) : (
                  <div className="space-y-8">
                    {messages.map((m, idx) =>
                      m.type === "user_message" ? (
                        <UserBubble
                          key={m.id || idx}
                          message={m}
                          copied={copiedId === m.id}
                          onCopy={() => copy(m.id, m.content)}
                          onEdit={editMessage}
                        />
                      ) : (
                        <WorkTurn
                          key={m.id || idx}
                          message={m}
                          streamStatus={idx === messages.length - 1 ? streamStatus : null}
                          copied={copiedId === m.id}
                          onCopy={() => copy(m.id, m.content)}
                          onRegenerate={() => workspace.regenerate(m.id)}
                          canRegenerate={!isStreaming}
                        />
                      )
                    )}
                  </div>
                )}
              </div>
            </div>

            {!isPinned && <JumpToLatest streaming={isStreaming} onClick={() => scrollToBottom(true)} />}

            <div className="shrink-0 px-8 pb-5 pt-2 bg-[var(--ink-2)]">
              <div className="max-w-[820px] mx-auto w-full">
                <ApprovalBar />
                {composer("dock")}
              </div>
            </div>
          </>
        )}
      </div>
      {panelOpen && <ContextPanel />}
    </div>
  );
};
