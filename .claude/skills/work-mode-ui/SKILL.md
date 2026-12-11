---
name: work-mode-ui
description: Padrões da interface do modo Work (estilo Claude Code) no desktop do Charlie — passos de ferramenta, streaming de raciocínio, diffs, terminal, aprovações e estados idle/thinking/executing/awaiting_approval. Use ao mexer em components/modes/work, no runtime do agente ou em eventos de ferramenta do stream.
---

# Modo Work (padrão Claude Code)

## Anatomia de uma resposta (`WorkTurn`)

1. Rótulo do assistente com contagem de passos.
2. **Raciocínio** (`ThinkingBlock`): aberto enquanto chega, recolhido quando a resposta começa.
3. **Passos** (`ToolCallBlock`) em linha do tempo vertical. Cada passo é uma linha: ícone do tipo, verbo (Executar, Editar, Criar, Ler, Listar, Buscar), alvo em mono, duração e estado.
4. Linha de status do servidor ("Executando no Windows…") enquanto há execução.
5. Resultado final em Markdown.

## Blocos recolhíveis

- Fechados por padrão; **abrem sozinhos** quando precisam de atenção (aprovação pendente ou erro).
- Conteúdo por tipo (`classifyTool` em `components/shared/toolInfo.ts`):
  - comando → `CommandLogBlock` (`$ comando` + saída rolável, copiar);
  - edição/criação → `DiffBlock` (antes/depois ou patch unificado, +/− contados);
  - leitura/busca → resultado em `pre` com altura máxima;
  - outros → parâmetros + resultado.
- Nunca mostre mensagens internas sensíveis do servidor: use `toolResultText`.

## Estados (`WorkPhase`)

`awaiting_approval` > `executing` > `thinking` > `idle`, derivados em `workPhase.ts` a partir do stream (ferramentas e permissões) e do runtime local. O `Header` mostra a fase (`role="status"`); a fase só redesenha quando muda, nunca a cada token.

## Aprovação e interrupção

- `ApprovalBar` fica fixa acima do campo de mensagem e reúne tudo que espera o usuário: permissões do servidor (`ToolApproval` → `resolveChatPermission`) e do runtime local (`allow_once`, `allow_for_task`, `deny`).
- Sempre há como interromper: botão na barra, Esc no campo, `workspace.stopGeneration()` (aborta o stream, cancela no servidor e no runtime).

## Streaming

- Eventos SSE passam por `applyStreamEvent` (puro, igual ao Chat) e, só no Work, por `recordWorkEvent` (arquivos tocados, terminais, logs).
- `tool_end` sem `tool_start` (ferramenta executada no dispositivo) vira um passo novo.
- Mensagem que termina sem `done` é fechada como interrompida (nada fica preso em "gerando").

## Contexto

- Painel de workspace (`components/workspace/`, Ctrl+B): é compartilhado com o Chat; veja a seção no CLAUDE.md. No Work ele abre sozinho em diff novo (Alterações) ou aprovação pendente (Terminal, aba Linha a linha), respeitando quem fechou o painel na conversa. Componentes de bloco (`DiffBlock`, `CommandLogBlock`, `sessionContext`) ficam em `components/shared/`.
- Os dados vêm de `deriveSessionContext(messages)` (`sessionContext.ts`), não do runtime local. Para levar a um passo, use `focusStep(anchor)`; cada `ToolCallBlock` tem `id = stepAnchor(messageId, i)`.
- Ações do painel que pedem trabalho ao Charlie (“Desfazer”, “Executar de novo”, sugestões) só preenchem o rascunho e focam o campo; o usuário envia.
- A sessão do agente é ligada à conversa por `threadId`; ao abrir outra conversa Work, mostre a sessão dela do histórico sem interromper a que está rodando.
