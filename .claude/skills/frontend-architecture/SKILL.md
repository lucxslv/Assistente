---
name: frontend-architecture
description: Arquitetura e estado do front do Charlie (desktop Tauri e web). Use ao criar ou mudar componentes, stores, fluxos de envio de mensagem, conversas ou a separação entre os modos Chat e Work.
---

# Arquitetura de front e estado

## Camadas (desktop/src)

```
App.tsx                 bootstrap: sessão, conexão, atalhos, modais
state/                  stores e lógica sem React
  store.ts              createStore + useSelector (igualdade rasa)
  workspaceStore.ts     conversas, modo, mensagens, streaming, rascunho
  appStore.ts           usuário, conexão, telemetria, modais
  streamReducer.ts      evento SSE -> mensagem (puro)
  workBridge.ts         efeitos do Work no runtime do agente
components/layout/      AppShell, Header, ModeSwitch, Sidebar (compartilhados)
components/shared/      Composer, peças de mensagem, aprovação, rolagem
components/modes/chat/  só o que é do Chat
components/modes/work/  só o que é do Work
```

## Regras

1. **Estado global vive em store, não em props.** Componentes leem com `useWorkspace(s => …)`, `useApp(s => …)` ou `useAgent(s => …)`. Passe props só para dados locais da árvore.
2. **Seletores pequenos.** Selecione valores primitivos ou objetos rasos. Um seletor que devolve `s.messages` redesenha a cada token: só use onde a lista é renderizada.
3. **Ações são funções do store** (`workspace.sendMessage`, `workspace.setMode`, `appActions.requestMode`). Componentes não chamam a API de conversas direto.
4. **Lógica pura separada de efeitos.** Transformações de mensagem vão em `streamReducer.ts` (testável); efeitos de modo vão em pontes (`workBridge.ts`).
5. **Layout não depende de modo.** `layout/` e `shared/` não importam de `modes/` (exceção documentada: status do Work no `Header`). Um modo não importa do outro.
6. **Tipagem estrita.** `Mode = "chat" | "work"`; nada de `any` novo em props. Tipos de domínio ficam em `types.ts`.
7. **UI otimista com rollback.** Atualize o store antes da API; em falha, restaure e mostre `toast(…, { variant: "error" })`. Exclusões usam "Desfazer" (5 s) e confirmação no `beforeunload`.
8. **Conversa tipada.** Uma conversa nova só é criada no servidor no primeiro envio, já com o `mode` certo (`createThread(name, mode)`). Trocar de modo com conteúdo pergunta "continuar ou nova".

## Checklist ao adicionar algo

- [ ] É estado de uma conversa? `workspaceStore`. Do app? `appStore`. Do motor do Work? `agentRuntimeStore`.
- [ ] O componente é compartilhado ou de um modo só? Coloque na pasta certa.
- [ ] Atualizações rápidas (streaming) não redesenham a barra lateral nem o cabeçalho.
- [ ] `npx tsc --noEmit` e `npm run build` passam em `desktop/` (e `web-chat/` se tocou em `shared/`).
