import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Message } from "../../types";

/**
 * Rolagem que acompanha o streaming sem brigar com o usuário (Chat e Work):
 * - ao trocar de conversa, vai ao fim sem animação;
 * - mensagem nova do usuário sempre leva ao fim;
 * - tokens/passos novos só puxam a tela se o usuário já está no fim;
 * - só considera "rolou para cima" quando o scrollTop diminui (o scroll suave não conta).
 */
export function useStickToBottom(messages: Message[], threadKey: string | null, isLoadingThread: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastTopRef = useRef(0);
  const [isPinned, setIsPinned] = useState(true);

  const setPinned = useCallback((v: boolean) => {
    pinnedRef.current = v;
    setIsPinned(v);
  }, []);

  const scrollToBottom = useCallback(
    (smooth: boolean) => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
      setPinned(true);
    },
    [setPinned]
  );

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastTopRef.current - 1;
    lastTopRef.current = el.scrollTop;
    if (distance < 40) {
      if (!pinnedRef.current) setPinned(true);
    } else if (movedUp && distance > 120 && pinnedRef.current) {
      setPinned(false);
    }
  }, [setPinned]);

  useLayoutEffect(() => {
    setPinned(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [threadKey, isLoadingThread, setPinned]);

  const lastUserId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].type === "user_message") return messages[i].id;
    return null;
  }, [messages]);
  useEffect(() => {
    if (lastUserId) scrollToBottom(true);
  }, [lastUserId, scrollToBottom]);

  const tail = messages[messages.length - 1];
  const tailSignature = `${messages.length}:${tail?.content?.length ?? 0}:${tail?.tools?.length ?? 0}:${
    tail?.tools?.filter((t) => t.status !== "executing").length ?? 0
  }:${tail?.thought?.length ?? 0}`;
  useLayoutEffect(() => {
    if (!pinnedRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tailSignature]);

  return { scrollRef, onScroll, isPinned, scrollToBottom, setPinned };
}
