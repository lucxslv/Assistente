import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, ArrowRight, FolderSearch, Gauge, Globe, Loader2 } from "lucide-react";
import { useWorkspace, workspace } from "../../../state/workspaceStore";
import { useApp } from "../../../state/appStore";
import { toast } from "../../../services/toast";
import { Composer, ComposerSendExtra } from "../../shared/Composer";
import { useStickToBottom } from "../../shared/useStickToBottom";
import { JumpToLatest, ThreadSkeleton, UserBubble, isTransientNotice, useCopy } from "../../shared/MessageParts";
import { ChatMessage } from "./ChatMessage";

const SUGGESTIONS = [
  { icon: FolderSearch, label: "Resumir um texto", hint: "cole ou anexe", prompt: "Vou colar um texto: me dê um resumo em tópicos." },
  { icon: Globe, label: "Notícias de tecnologia", hint: "pesquisa na web", prompt: "Quais as principais notícias de tecnologia de hoje?" },
  { icon: AppWindow, label: "Ideias para um projeto", hint: "brainstorm", prompt: "Me ajude a fazer um brainstorm de ideias para um projeto pessoal de fim de semana." },
  { icon: Gauge, label: "Como está o desempenho?", hint: "CPU e memória", prompt: "Como está o desempenho atual do processador e da memória do meu computador?" },
];

const greeting = (name: string) => {
  const h = new Date().getHours();
  const first = (name || "").split(" ")[0] || "você";
  return { hello: h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite", first };
};

/** Fala a resposta (síntese local), com um único item tocando por vez. */
function useSpeech() {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  const speak = (id: string, text: string) => {
    if (!("speechSynthesis" in window)) {
      toast("Síntese de voz indisponível neste sistema.", { variant: "error" });
      return;
    }
    window.speechSynthesis.cancel();
    if (speakingId === id) {
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    const u = new SpeechSynthesisUtterance(text.replace(/[*_`#>]/g, "").trim());
    u.lang = "pt-BR";
    u.rate = 1.05;
    const pt = window.speechSynthesis.getVoices().find((v) => v.lang.includes("pt"));
    if (pt) u.voice = pt;
    u.onend = u.onerror = () => setSpeakingId(null);
    window.speechSynthesis.speak(u);
  };
  return { speakingId, speak };
}

/** Modo Chat: conversa direta, Markdown e ações rápidas. */
export const ChatView: React.FC = () => {
  const rawMessages = useWorkspace((s) => s.messages);
  const threadId = useWorkspace((s) => s.activeThreadId);
  const isLoadingThread = useWorkspace((s) => s.isLoadingThread && s.messages.length === 0);
  const isStreaming = useWorkspace((s) => s.isStreaming);
  const userName = useApp((s) => s.user?.name || "");

  const input = useWorkspace((s) => s.draft);
  const setInput = workspace.setDraft;
  const [voice, setVoice] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { copiedId, copy } = useCopy();
  const { speakingId, speak } = useSpeech();

  const messages = useMemo(() => rawMessages.filter((m) => !isTransientNotice(m)), [rawMessages]);
  const isEmpty = messages.length === 0 && !isLoadingThread;
  const { scrollRef, onScroll, isPinned, scrollToBottom, setPinned } = useStickToBottom(messages, threadId, isLoadingThread);

  // Ao sair da tela inicial o campo muda de lugar: mantém o foco nele
  const wasEmpty = useRef(isEmpty);
  useEffect(() => {
    if (wasEmpty.current && !isEmpty) requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    wasEmpty.current = isEmpty;
  }, [isEmpty]);

  const send = useCallback(
    (text: string, extra?: ComposerSendExtra) => {
      setPinned(true);
      workspace.sendMessage(text, { skipTts: !voice, ...extra });
    },
    [setPinned, voice]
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
      voiceActive={voice}
      onToggleVoice={() => setVoice((v) => !v)}
      variant={variant}
      textareaRef={textareaRef}
      placeholder="Pergunte qualquer coisa — /work para executar uma tarefa…"
    />
  );

  const showThinkingRow = isStreaming && messages[messages.length - 1]?.type === "user_message";

  if (isEmpty) {
    const g = greeting(userName);
    return (
      <section className="grain relative flex-1 overflow-y-auto">
        <div className="relative z-[1] min-h-full flex flex-col justify-center max-w-[720px] mx-auto w-full px-8 py-10">
          <h1 className="font-display text-[56px] leading-[0.95] tracking-[-0.01em] text-[var(--text-primary)] mb-3 animate-rise">
            {g.hello}, <em className="italic text-white/60">{g.first}.</em>
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mb-8 animate-rise" style={{ animationDelay: "60ms" }}>
            Pergunte, peça uma ideia ou uma resposta rápida. Para executar algo no PC, use o{" "}
            <kbd className="font-mono text-[12.5px] text-white">Work</kbd> (Ctrl 2).
          </p>
          <div className="relative z-20 animate-rise" style={{ animationDelay: "120ms" }}>
            {composer("hero")}
          </div>
          <div className="grid grid-cols-2 gap-2.5 mt-5">
            {SUGGESTIONS.map((s, i) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.label}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => send(s.prompt)}
                  style={{ animationDelay: `${180 + i * 50}ms` }}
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
          <div className="flex items-center justify-center gap-4 mt-8 label-mono text-[var(--text-dim)]">
            <span>
              <kbd className="text-[var(--text-muted)]">Ctrl K</kbd> paleta
            </span>
            <span>
              <kbd className="text-[var(--text-muted)]">Ctrl 1/2</kbd> chat · work
            </span>
            <span>
              <kbd className="text-[var(--text-muted)]">Ctrl /</kbd> atalhos
            </span>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 relative">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-busy={isLoadingThread}
        aria-label="Mensagens da conversa"
        className="flex-1 overflow-y-auto scroll-stable"
      >
        <div className="max-w-[760px] mx-auto w-full px-8 pt-8 pb-6">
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
                  <ChatMessage
                    key={m.id || idx}
                    message={m}
                    copied={copiedId === m.id}
                    speaking={speakingId === m.id}
                    canRegenerate={!isStreaming}
                    onCopy={() => copy(m.id, m.content)}
                    onSpeak={() => speak(m.id, m.content)}
                    onRegenerate={() => workspace.regenerate(m.id)}
                  />
                )
              )}
              {showThinkingRow && (
                <div className="flex items-center gap-2 h-5 animate-fade-in">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-secondary)]" />
                  <span className="label-mono text-[var(--text-muted)]">Charlie está pensando…</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!isPinned && <JumpToLatest streaming={isStreaming} onClick={() => scrollToBottom(true)} />}

      <div className="shrink-0 px-8 pb-5 pt-2 bg-[var(--ink-2)]">
        <div className="max-w-[760px] mx-auto w-full">{composer("dock")}</div>
      </div>
    </div>
  );
};
