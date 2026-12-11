---
name: dark-minimal-ui
description: Sistema visual escuro e minimalista do Charlie (tokens, tipografia, bordas, micro-interações, atalhos e acessibilidade). Use ao desenhar ou ajustar qualquer tela, componente ou estado visual no desktop ou na web.
---

# UI escura e minimalista

## Princípios

- **Alto contraste, pouca cor.** Hierarquia por luminosidade (`--ink-0` … `--ink-4`) e peso do texto. Cor só para significado: verde = concluído, âmbar = espera aprovação, vermelho = erro, azul-claro = executando.
- **Sem gradientes chamativos, sem brilho.** Bordas de 1 px (`--hairline`, `--hairline-strong`). Sombra só em camadas flutuantes (menus, barra de aprovação).
- **Ícones SVG de traço** (`lucide-react`, `strokeWidth` 1.7–1.9, 14–16 px). Nada de emoji na interface.
- **Tipografia:** Geist (texto), Geist Mono (rótulos técnicos, `.label-mono`, números com `tabular-nums`), Instrument Serif só na saudação do Chat.

## Tokens (desktop/src/index.css)

| Token | Uso |
|---|---|
| `--ink-0` | fundo de código/terminal |
| `--ink-1` | barra lateral |
| `--ink-2` | área principal |
| `--ink-3` | item ativo, popovers |
| `--ink-4` | balão do usuário, indicador do seletor |
| `--text-primary/secondary/muted/dim` | hierarquia de texto |

## Micro-interações

- Troca de modo: indicador deslizante no seletor (200 ms, `ease-out`) e fade da área (`animate-fade-in`).
- Entrada de conteúdo: `animate-rise` escalonado (≤ 300 ms no total). Popovers: `animate-pop`.
- Tudo respeita `prefers-reduced-motion` (`motion-reduce:transition-none`).

## Estabilidade (sem layout shift)

- Esqueletos com altura fixa enquanto carrega.
- Ações de mensagem ocupam espaço mesmo invisíveis durante o streaming.
- `scrollbar-gutter: stable` (`.scroll-stable`) em listas que rolam.

## Teclado e acessibilidade

- Atalhos: Ctrl+1 Chat, Ctrl+2 Work, Ctrl+N nova, Ctrl+K paleta, Ctrl+F busca, Ctrl+B ou Ctrl+\ painel de workspace, Ctrl+Shift+\ expandir o painel, Ctrl+` terminal, Ctrl+Shift+D/F/B/E alterações/arquivos/preview/execuções, Esc fecha/interrompe. Novo atalho vai também no `ShortcutsModal`.
- `role`/`aria-*` corretos: `tablist`/`tab` no seletor de modo, `aria-expanded` em blocos recolhíveis, `role="status"` no estado do Work, `alertdialog` na aprovação.
- Foco visível sempre; menus focam o primeiro item ao abrir e fecham com Esc ou clique fora.
- Alvos de toque de 44 px em `pointer: coarse` (`.tap`).
