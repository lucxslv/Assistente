# Charlie — guia para agentes

Assistente pessoal com motor em Python (FastAPI) e três clientes: desktop (Tauri), web e mobile.

## Mapa do repositório

| Pasta | O que é |
|---|---|
| `api/`, `brain/`, `core/`, `server/` | Motor e API (FastAPI). Rotas em `api/routes/` |
| `desktop/` | App Tauri 2 + React 19 + Vite + Tailwind 3 (porta dev 1420) |
| `web-chat/` | Cliente web React 19 + Vite (porta 3000) |
| `mobile/` | App Expo |
| `shared/` | Componentes usados por desktop e web (`shared/src/rich-content`) |
| `supabase/migrations/` | Migrações SQL; a API também cria colunas na inicialização (`ADD COLUMN IF NOT EXISTS`) |
| `tests/` | `pytest` do motor; rodam sem banco e sem internet |

## Comandos

```powershell
python -m pytest tests -q
npm --prefix desktop run build      # tsc + vite
npm --prefix web-chat run build
npx --prefix desktop tsc --noEmit -p desktop
```

## Desktop: Chat e Work

A área principal tem dois modos que compartilham conversas, histórico e pipeline de envio:

- **Chat** (`components/modes/chat/`): conversa direta, Markdown e ações rápidas na bolha. Ferramentas aparecem só como uma linha compacta.
- **Work** (`components/modes/work/`): execução autônoma. Passos em linha do tempo (`ToolCallBlock`), diffs (`DiffBlock`), terminal (`CommandLogBlock`), barra de aprovação (`ApprovalBar`) e painel da sessão (`SessionPanel`, Ctrl+B). O painel é derivado só das mensagens da conversa (`sessionContext.ts`, função pura); suas ações preenchem o campo de mensagem para o usuário revisar, nunca executam sozinhas.

O nome oficial é **Chat** e **Work** em rótulos, estados e tipos (`Mode = "chat" | "work"`). Não use "agente" na interface.

### Estado

- `src/state/store.ts`: store externo mínimo + `useSelector` (igualdade rasa). Assine só a fatia que o componente usa.
- `src/state/workspaceStore.ts`: modo, conversas tipadas (`Thread.mode`), conversa aberta, mensagens, streaming, rascunho. Todas as ações (`workspace.sendMessage`, `setMode`, `deleteThread`…) ficam aqui.
- `src/state/appStore.ts`: usuário, conexão, telemetria e janelas modais.
- `src/state/streamReducer.ts`: função pura que aplica eventos SSE à mensagem. Os dois modos usam a mesma.
- `src/state/workBridge.ts`: só no Work, espelha eventos no runtime do agente.
- `src/services/agentRuntimeStore.ts`: motor local do Work. Leia com `useAgent(selector)`; `useAgentRuntime()` está obsoleto (redesenha a cada log).

Uma sessão Work é uma conversa normal com `mode: "work"` no servidor (`chat_sessions.mode`). A sessão do agente aponta para ela por `AgentSession.threadId`.

### Regras

- Componentes de layout (`components/layout/`, `components/shared/`) não importam nada de `modes/`, com uma exceção: o `Header` mostra o status do Work.
- Nada de prop drilling para estado global: use os stores.
- Botões sempre com `type="button"` (ou `submit` dentro de `<form>` de propósito).
- Mudanças otimistas com rollback e toast; exclusões com "Desfazer".

Veja também as skills em `.claude/skills/`.
