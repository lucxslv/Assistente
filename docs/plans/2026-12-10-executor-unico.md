# Executor único das ações no PC

**Data:** 2026-12-10 · **Status:** proposta para aprovação

## Objetivo

O cérebro (LLM, chaves, memória, banco, agente, permissões) fica na nuvem. Toda ação no
computador do usuário (arquivos, comandos, música, volume, processos) passa por **um único
executor**, que vai dentro do app Desktop e é o mesmo em toda máquina, inclusive no ambiente
de desenvolvimento.

Hoje o que se testa na máquina de quem desenvolve (motor local em Python) não é o que roda
para os usuários (host em TypeScript/Rust). Essa duplicação é a principal causa do
"funciona na minha máquina e não na outra".

## Situação atual

Uma ação no PC pode seguir quatro caminhos diferentes:

| Caminho | Quando | Quem executa |
|---|---|---|
| Motor local | API Python rodando no PC (`127.0.0.1:8005`) | `LocalExecutor` → funções Python em `tools/` |
| Nuvem + host | Desktop sem motor local, Web, celular | Fila `agent_tool_calls` → Desktop (`deviceExecutor.ts` → comandos Rust) |
| `device_broker` (legado) | Missões na nuvem com `prefer_remote` | WebSocket para um dispositivo |
| Aba Agente (cliente) | `agentRuntimeStore.ts`, 1.702 linhas | Loop e permissões próprios no Desktop |

O LLM sempre recebe as ferramentas do registro Python (`tools/registry.py`). O Desktop
anuncia as dele em `HOST_CAPABILITIES` (`hostService.ts`) e as executa em `deviceExecutor.ts`.

## Inventário

O LLM conhece 22 ferramentas de escopo `DEVICE`. Como cada lado as implementa:

| Ferramenta | Python (motor local) | Desktop (host) | Divergência |
|---|---|---|---|
| `list_directory` | `file_explorer.list_directory` | Rust `list_local_directory` | Formato de saída diferente. Caminho vazio: Python usa **Documentos**, Rust usa **Área de Trabalho** |
| `read_file` | com `start_line`/`end_line` | Rust `read_local_file` (até 256 KB) | **Ignora o intervalo de linhas** |
| `write_file` | `file_explorer.write_file` | Rust `write_local_file` | Rust **sem a lista de caminhos protegidos** (`.env`, `.ssh`, código do projeto) |
| `replace_in_file` | `file_explorer.replace_in_file` | TS: lê, troca, grava | Mesma falta de proteção |
| `create_folder` | `file_explorer.create_folder` | Rust `create_local_directory` | Resolvedores de pasta diferentes (OneDrive, idioma) |
| `execute_command` / `run_command` | `system_control`, **timeout de 30 s** | Rust `execute_system_command` | Rust **sem timeout**: um comando travado prende o host |
| `manage_application` | abrir e fechar | só **abrir** | Fechar devolve "não suportada" |
| `system_power_action` | bloquear, suspender, desligar, reiniciar | sempre **bloqueia a tela** | **Bug:** pedir para desligar ou reiniciar bloqueia a tela e responde como se tivesse feito |
| `set_system_volume` | `level` e `mute` | Rust `set_system_volume` | **Ignora `mute`** |
| `take_screenshot` | `automation` (pyautogui) | Rust `take_screenshot` | Formatos de retorno diferentes |
| `press_key` | `automation` (pyautogui) | — | **Falta no Desktop** |
| `type_text` | `automation` (pyautogui) | — | **Falta no Desktop** |
| `start_background_process` | `background_process` | anunciada, **não implementada** | O host diz que sabe executar e devolve erro |
| `get_background_process_logs` | `background_process` | anunciada, não implementada | Idem |
| `list_background_processes` | `background_process` | anunciada, não implementada | Idem |
| `kill_background_process` | `background_process` | anunciada, não implementada | Idem |
| `play_music` | PyAV + sounddevice | `<audio>` + yt-dlp embutido | Implementações diferentes da mesma ideia |
| `pause_music`, `resume_music`, `stop_music`, `set_volume` | PyAV + sounddevice | `<audio>` | Idem |

O Desktop também tem ferramentas que o LLM não conhece, porque não estão no registro Python:
`toggle_mute`, `send_media_key`, `minimize_all_windows`, `open_path_or_app`,
`lock_workstation` e `get_process_list`. Elas só são alcançáveis por apelidos ou pelo
controle remoto.

### Problemas que valem correção mesmo antes da migração

1. **`system_power_action` sempre bloqueia a tela** e responde como se tivesse feito a ação pedida.
2. **Sem proteção de caminhos no Rust:** pela nuvem, o LLM pode ler e escrever `.env`, `.ssh` e
   arquivos de credenciais que o motor Python bloqueia.
3. **Comandos sem timeout no Rust:** um comando que não termina deixa a ferramenta sem resposta
   (a nuvem desiste em 15 s, mas o processo continua rodando).
4. **Ferramentas anunciadas e não implementadas:** os processos em segundo plano.

## Arquitetura alvo

```
Cérebro (nuvem, ou motor local para desenvolver)
  │  monta o pedido a partir do CONTRATO e aplica o permission gate
  ▼
Fila agent_tool_calls  (pedido endereçado ao host de origem)
  ▼
Executor do Desktop
  ├─ despachante TS: valida pelo CONTRATO e chama o comando Rust
  └─ comandos Rust: implementação real, com proteções (caminhos, timeout, resolvedor de pastas)
```

- **Contrato único** (`shared/tools/device-tools.json`): nome, descrição, parâmetros (JSON
  Schema) e nível de risco de cada ação.
  - O registro Python o lê para montar o que o LLM recebe e para classificar o risco.
  - O executor o lê para validar argumentos e anunciar as capacidades.
  - Um teste no CI falha se alguma ferramenta do contrato não tiver implementação, ou o contrário.
- **As proteções ficam no Rust**, não no TS. Lista de caminhos protegidos, timeout de comandos
  e o resolvedor de pastas pelas Known Folders do Windows (Fase B) ficam no mesmo lugar onde a
  ação acontece, e o despachante não consegue contorná-las.
- **O motor local também usa a fila.** Em desenvolvimento, as ações no PC vão para o Desktop da
  própria máquina. O motor local continua útil para depurar o cérebro, mas deixa de executar
  ações no PC sozinho. Requisito: o `.env` de desenvolvimento precisa de `DATABASE_URL`, porque a
  fila fica no Postgres.
- **Fila mais rápida:** trocar a consulta a cada 2 s por long polling, para a ação começar quase
  na hora.

## Plano em etapas

Cada etapa é um PR pequeno e entregável sozinho.

| # | Etapa | Entrega | Depende de | Status |
|---|---|---|---|---|
| E0 | **Correções urgentes no executor atual** | `system_power_action` com as quatro ações do contrato (`lock`, `sleep`, `shutdown`, `restart`) e erro honesto para qualquer outra; timeout nos comandos Rust; lista de caminhos protegidos no Rust | — | ✅ PR #10 |
| E1 | **Contrato único** | `device-tools.json`; registro Python e `hostService` lendo dele; teste de cobertura no CI | — | ✅ PR #13 |
| E2 | **Resolvedor de pastas único (Rust)** | Known Folders do Windows; caminho vazio com o mesmo padrão; o Python deixa de resolver pastas para ações no PC | E1 | ✅ PR #15 |
| E3 | **Completar o executor** | Processos em segundo plano, `press_key`, `type_text`, fechar aplicativo, intervalo de linhas no `read_file`, `mute` | E1 | ✅ PR #16 |
| E4 | **Motor local usa a fila** | Transporte remoto também em modo `device`, com o host da própria máquina | E3 | ✅ este PR |
| E5 | **Fila rápida** | Long polling em `/host/pending-calls` | — | — |
| E6 | **Testes do executor no CI Windows** | `cargo test` dos comandos Rust e testes do despachante TS num runner limpo | E1 | ✅ PR #14 |
| E7 | **Remover os caminhos duplicados** | Funções Python de `DEVICE`, `device_broker` legado; decisão sobre o loop da aba Agente | E4, E6 | — |

E0, E1 e E5 podem andar em paralelo. A ordem sugerida é **E0 → E1 → E6 → E2 → E3 → E4 → E5 → E7**:
primeiro tirar os riscos de hoje, depois criar a rede de testes, e só então migrar.

## Riscos e decisões em aberto

- **O Desktop precisa estar aberto** para as ações no PC, inclusive em desenvolvimento.
- **`press_key` e `type_text`** dependem do pyautogui. No Rust, isso pede `SendInput` do Win32
  (ou o crate `enigo`). Decidir se entram ou ficam de fora.
- **Processos em segundo plano** precisam sobreviver ao fechamento da janela? Hoje, no Python,
  vivem enquanto o motor vive.
- **Aba Agente (`agentRuntimeStore.ts`):** tem loop e permissões próprios. A spec do runtime
  agêntico já prevê unificar. Decidir se entra em E7 ou num plano separado.
- **Web e celular sem host online:** continuam recebendo o erro honesto de hoje.
