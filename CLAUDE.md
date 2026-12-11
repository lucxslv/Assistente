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
- **Work** (`components/modes/work/`): execução autônoma. Passos em linha do tempo (`ToolCallBlock`), diffs (`DiffBlock`), terminal (`CommandLogBlock`) e barra de aprovação (`ApprovalBar`).

### Painel de workspace (`components/workspace/`)

Painel de ferramentas dos dois modos (`WorkspaceDrawer`). No Chat começa fechado; no Work abre sozinho quando surge um diff ou uma aprovação (`usePanelAutoOpen`), a não ser que o usuário tenha fechado o painel naquela conversa. Ctrl+B ou Ctrl+\ alterna; largura (alça de 1px), ferramenta, pasta do projeto e URL do preview ficam em `workspaceStore.panel` (`panelActions`, salvo no localStorage).

- Sem ferramenta escolhida mostra o `WorkspaceLauncher`. Ferramentas: Alterações (`DiffViewerPanel`, Ctrl+Shift+D: sessão ou `git` da pasta do projeto), Terminal (`TerminalPanel`, Ctrl+`), Arquivos (`FileExplorerPanel`, Ctrl+Shift+F), Preview (`PreviewPanel`, Ctrl+Shift+B) e Execuções (`TaskHistoryPanel`, Ctrl+Shift+E).
- Terminal tem duas abas. **Interativo**: PTY real (`src-tauri/src/pty.rs`, eventos `pty://data`/`pty://exit`, xterm em `ptyTerminal.ts`), só o usuário digita; o executor do Charlie nunca usa o PTY. **Linha a linha**: comandos do Charlie com aprovação na linha e comandos avulsos do usuário via `execute_system_command` (guardas do Rust).
- Barra do painel: "Layout do painel" (`PanelLayoutMenu`) e Minimizar. Posições (`panel.dock`): direita e esquerda dividem o espaço com a conversa (mínimo de 380px para ela; se a área principal não comporta isso, viram gaveta sobreposta), embaixo (altura ajustável) e flutuante (arrasta pelo cabeçalho, redimensiona pelo canto). Expandir (Ctrl+Shift+\) ocupa a área principal; minimizar recolhe numa faixa de ícones sem fechar. Ao abrir o Terminal na direita ou esquerda, o painel cresce para 640px.
- "Abrir em nova janela" (`services/panelWindow.ts`): o painel vai para a janela `workspace` (`?panel=1`, `PanelWindowApp`). A janela principal continua dona da conversa e espelha mensagens por eventos `workspace://*`; texto para o pedido e "ver na conversa" voltam para ela. Fechar a janela devolve o painel ao app e encerra o shell que ela abriu; o terminal da janela principal continua.

- Dados da conversa vêm de `deriveSessionContext(messages)` (`components/shared/sessionContext.ts`, função pura). Ações que escrevem no pedido só preenchem o campo de mensagem, nunca enviam.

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
