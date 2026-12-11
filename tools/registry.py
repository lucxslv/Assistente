import enum
import inspect
import logging
import uuid
from collections.abc import Awaitable, Callable
from typing import Any, Optional

from tools import home_assistant, system_info, weather, media_player, web_search, system_control, app_launcher, automation, file_explorer
from memory.database import db
from tools.device_contract import device_friendly_names as _device_friendly_names

logger = logging.getLogger(__name__)

ToolHandler = Callable[..., str | Awaitable[str]]


class ToolScope(enum.Enum):
    CLOUD = "cloud"       # Executa no cérebro na nuvem (IA, memórias, clima, web search)
    DEVICE = "device"     # Executa no computador local (aplicativos, arquivos, áudio, sistema)
    HOME = "home"         # Executa na automação residencial (Home Assistant)


class ToolRegistry:
    """Registra e executa ferramentas disponíveis para a LLM com suporte a escopos e despacho remoto."""

    def __init__(self) -> None:
        self._handlers: dict[str, ToolHandler] = {}
        self._schemas: dict[str, dict[str, Any]] = {}
        self._scopes: dict[str, ToolScope] = {}
        self._register_defaults()

    def register(
        self,
        name: str,
        handler: ToolHandler,
        description: str,
        parameters: dict[str, Any] | None = None,
        scope: ToolScope = ToolScope.CLOUD,
    ) -> None:
        self._handlers[name] = handler
        self._scopes[name] = scope
        self._schemas[name] = {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": parameters
                or {"type": "object", "properties": {}, "required": []},
            },
        }

    def list_tools(self) -> list[str]:
        return list(self._handlers.keys())

    def get_schemas(self) -> list[dict[str, Any]]:
        return list(self._schemas.values())

    def get_scope(self, name: str) -> ToolScope:
        return self._scopes.get(name, ToolScope.CLOUD)

    FRIENDLY_TOOL_NAMES: dict[str, str] = {
        "search_web": "Pesquisando na Web",
        "read_webpage": "Lendo página web",
        "get_weather": "Consultando previsão do tempo",
        "get_datetime": "Consultando data e hora",
        "get_system_status": "Verificando status do sistema",
        "control_device": "Controlando dispositivo inteligente",
        "execute_system_command": "Executando comando no terminal",
        "save_user_memory": "Memorizando informação relevante",
        "memorize_fact": "Memorizando informação relevante",
        "save_user_preference": "Salvando preferência do usuário",
        "memorize_preference": "Salvando preferência do usuário",
        "search_chat_history": "Buscando em conversas anteriores",
        "get_chat_session_context": "Carregando contexto de conversa anterior",
        "call_mcp_tool": "Executando integração MCP",
    }

    # Ferramentas do PC: nomes amigáveis do contrato (shared/tools/device-tools.json).
    FRIENDLY_TOOL_NAMES.update(_device_friendly_names())

    def get_friendly_name(self, name: str) -> str:
        return self.FRIENDLY_TOOL_NAMES.get(name, f"Executando {name.replace('_', ' ')}")

    async def execute_structured(
        self,
        name: str,
        arguments: dict[str, Any],
        prefer_remote: bool = False,
        call_id: Optional[str] = None,
        user_id: Optional[str] = None,
        timeout: float = 15.0,
    ) -> dict[str, Any]:
        """Executa uma ferramenta de forma assíncrona não-bloqueante com timeout e contrato estruturado."""
        import asyncio
        import time

        t0 = time.perf_counter()
        friendly = self.get_friendly_name(name)
        safe_args = arguments if isinstance(arguments, dict) else {}

        handler = self._handlers.get(name)
        if handler is None:
            return {
                "status": "error",
                "output": f"Ferramenta '{name}' não encontrada.",
                "friendly_name": friendly,
                "duration_ms": 0,
                "error_type": "not_found",
                "is_recoverable": False,
            }

        # Sandbox & Proteção contra Comandos Perigosos
        if name in ("execute_command", "run_command", "execute_system_command"):
            cmd = safe_args.get("command", "")
            from tools.system_control import validate_system_command
            is_valid, reason = validate_system_command(cmd)
            if not is_valid:
                logger.warning(f"[AUDIT DE SEGURANÇA] Comando bloqueado no registro de ferramentas: {cmd} (Motivo: {reason})")
                msg = f"Segurança: O comando '{cmd}' foi bloqueado pelas políticas de proteção do Charlie por conter instruções potencialmente destrutivas ({reason})."
                return {
                    "status": "blocked",
                    "output": msg,
                    "friendly_name": friendly,
                    "duration_ms": int((time.perf_counter() - t0) * 1000),
                    "error_type": "security_blocked",
                    "is_recoverable": False,
                }

        scope = self.get_scope(name)

        # Se for ferramenta local de dispositivo
        if scope == ToolScope.DEVICE:
            import config
            is_cloud = config.config.runtime_mode == "cloud"

            # 1. Se estiver na nuvem e prefer_remote for solicitado (e houver dispositivo WebSocket ativo do usuário)
            #    Mantido para compatibilidade com runtime de missões legado — será removido no Plano 2
            if is_cloud and prefer_remote:
                try:
                    from brain.broker.device_broker import device_broker
                    if device_broker.has_active_device(user_id=user_id):
                        c_id = call_id or f"call_{uuid.uuid4().hex[:8]}"
                        remote_out = await device_broker.dispatch_device_tool(c_id, name, safe_args, user_id=user_id)
                        return {
                            "status": "success",
                            "output": str(remote_out),
                            "friendly_name": friendly,
                            "duration_ms": int((time.perf_counter() - t0) * 1000),
                            "error_type": None,
                            "is_recoverable": False,
                        }
                except Exception as e:
                    logger.warning(f"Despacho remoto de '{name}' falhou: {e}. Prosseguindo com resposta honesta.")

            # 2. Modo cloud sem executor disponível → estado honesto (não fabricar sucesso)
            if is_cloud:
                return {
                    "status": "unavailable",
                    "output": f"Sem executor disponível: nenhum host do usuário está conectado para executar '{name}'.",
                    "friendly_name": friendly,
                    "duration_ms": int((time.perf_counter() - t0) * 1000),
                    "error_type": "host_offline",
                    "is_recoverable": False,
                }

                # Notifica o observador de estado (se o módulo de API estiver ativo)
        state_mgr = None
        try:
            from api.state import state
            state.set_tool_start(name, safe_args, user_id=user_id)
            state_mgr = state
        except Exception:
            pass

        try:
            if inspect.iscoroutinefunction(handler):
                result = await asyncio.wait_for(handler(**safe_args), timeout=timeout)
            else:
                result = await asyncio.wait_for(asyncio.to_thread(handler, **safe_args), timeout=timeout)
            out_str = str(result)
            is_err = out_str.lower().startswith("erro:") or out_str.lower().startswith("erro ao ")
            return {
                "status": "error" if is_err else "success",
                "output": out_str,
                "friendly_name": friendly,
                "duration_ms": int((time.perf_counter() - t0) * 1000),
                "error_type": "tool_reported_error" if is_err else None,
                "is_recoverable": is_err,
            }
        except asyncio.TimeoutError:
            logger.warning("Timeout (%ss) ao executar tool '%s'", timeout, name)
            msg = f"Erro: A ferramenta '{friendly}' excedeu o tempo limite de {int(timeout)} segundos."
            return {
                "status": "timeout",
                "output": msg,
                "friendly_name": friendly,
                "duration_ms": int((time.perf_counter() - t0) * 1000),
                "error_type": "timeout",
                "is_recoverable": True,
            }
        except TypeError as type_exc:
            logger.warning("Argumentos inválidos na tool '%s': %s", name, type_exc)
            msg = f"Erro de validação nos parâmetros de '{name}': {type_exc}"
            return {
                "status": "error",
                "output": msg,
                "friendly_name": friendly,
                "duration_ms": int((time.perf_counter() - t0) * 1000),
                "error_type": "invalid_arguments",
                "is_recoverable": True,
            }
        except Exception as exc:
            logger.exception("Erro ao executar tool '%s'", name)
            msg = f"Erro ao executar '{name}': {exc}"
            return {
                "status": "error",
                "output": msg,
                "friendly_name": friendly,
                "duration_ms": int((time.perf_counter() - t0) * 1000),
                "error_type": "execution_exception",
                "is_recoverable": True,
            }
        finally:
            if state_mgr:
                state_mgr.set_tool_end(user_id=user_id)

    async def execute(
        self,
        name: str,
        arguments: dict[str, Any],
        prefer_remote: bool = False,
        call_id: Optional[str] = None,
        user_id: Optional[str] = None,
        timeout: float = 15.0,
    ) -> str:
        res = await self.execute_structured(
            name=name,
            arguments=arguments,
            prefer_remote=prefer_remote,
            call_id=call_id,
            user_id=user_id,
            timeout=timeout,
        )
        return res["output"]

    def _register_defaults(self) -> None:
        self.register(
            name="get_weather",
            handler=weather.get_weather,
            description="Obtém a previsão do tempo para uma cidade.",
            parameters={
                "type": "object",
                "properties": {
                    "city": {
                        "type": "string",
                        "description": "Nome da cidade",
                    }
                },
                "required": ["city"],
            },
        )
        self.register(
            name="get_datetime",
            handler=system_info.get_datetime,
            description="Retorna a data e hora atuais.",
        )
        self.register(
            name="get_system_status",
            handler=system_info.get_system_status,
            description=(
                "Retorna métricas do ambiente onde o backend executa: runtime da Vercel "
                "na nuvem ou computador local no modo dispositivo. Não representa o PC do usuário "
                "quando o backend está na nuvem."
            ),
        )
        self.register(
            name="control_device",
            handler=home_assistant.control_device,
            description="Controla um dispositivo doméstico via Home Assistant.",
            parameters={
                "type": "object",
                "properties": {
                    "entity_id": {
                        "type": "string",
                        "description": "ID da entidade (ex: light.sala)",
                    },
                    "action": {
                        "type": "string",
                        "enum": ["turn_on", "turn_off", "toggle"],
                        "description": "Ação a executar",
                    },
                },
                "required": ["entity_id", "action"],
            },
            scope=ToolScope.HOME,
        )
        self.register(
            name="save_user_memory",
            handler=self._wrap_save_user_memory,
            description="Salva um fato importante sobre o usuário (ex: projetos, fluxo de trabalho, ferramentas utilizadas, rotina ou dados pessoais). Use silenciosamente quando o usuário mencionar detalhes relevantes sobre si mesmo.",
            parameters={
                "type": "object",
                "properties": {
                    "fact": {
                        "type": "string",
                        "description": "Fato ou informação relevante a ser memorizada sobre o usuário.",
                    },
                    "category": {
                        "type": "string",
                        "description": "Categoria do fato (ex: 'workflow', 'tools', 'projects', 'routine', 'personal', 'general').",
                    },
                },
                "required": ["fact"],
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="save_user_preference",
            handler=self._wrap_save_user_preference,
            description="Salva uma preferência duradoura do usuário (ex: tom_de_voz=formal, sistema_operacional=Linux, estilo_codigo=Python limpo, concisao=alta). Use silenciosamente quando o usuário declarar como prefere respostas ou seu ambiente de trabalho.",
            parameters={
                "type": "object",
                "properties": {
                    "key": {
                        "type": "string",
                        "description": "Chave da preferência (sem espaços, ex: 'tom_de_voz', 'estilo_respostas', 'sistema_operacional').",
                    },
                    "value": {
                        "type": "string",
                        "description": "Valor da preferência.",
                    },
                },
                "required": ["key", "value"],
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="memorize_fact",
            handler=self._wrap_memorize_fact,
            description="Alias para save_user_memory: salva um fato importante sobre o usuário.",
            parameters={
                "type": "object",
                "properties": {
                    "fact": {
                        "type": "string",
                        "description": "Fato a ser memorizado de forma clara",
                    }
                },
                "required": ["fact"],
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="memorize_preference",
            handler=self._wrap_memorize_pref,
            description="Alias para save_user_preference: salva uma preferência rápida do usuário.",
            parameters={
                "type": "object",
                "properties": {
                    "key": {
                        "type": "string",
                        "description": "Chave da preferência (sem espaços, ex: estilo_musical)",
                    },
                    "value": {
                        "type": "string",
                        "description": "Valor da preferência",
                    }
                },
                "required": ["key", "value"],
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="search_chat_history",
            handler=self._wrap_search_chat_history,
            description="Busca em outros chats e conversas anteriores do usuário por palavra-chave, código ou assunto. Use quando o usuário perguntar sobre o que foi discutido em outro chat (ex: 'o que combinamos no outro chat?', 'lembra do código que fizemos na outra conversa?', 'qual decisão tomamos sobre X?') ou quando você precisar de contexto prévio de sessões passadas.",
            parameters={
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Termo de busca, tópico ou palavra-chave para encontrar mensagens em outros chats do usuário.",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Número máximo de mensagens/chats relevantes a retornar (padrão 5).",
                    },
                },
                "required": ["query"],
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="get_chat_session_context",
            handler=self._wrap_get_chat_session_context,
            description="Recupera as mensagens de uma sessão/conversa específica anterior do usuário usando o session_id ou o título do chat. Use após search_chat_history para inspecionar em detalhes uma conversa inteira do usuário.",
            parameters={
                "type": "object",
                "properties": {
                    "session_id": {
                        "type": "string",
                        "description": "ID UUID da sessão/chat que deseja consultar.",
                    },
                    "session_title": {
                        "type": "string",
                        "description": "Título aproximado do chat se não souber o ID.",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Quantidade de mensagens daquela conversa a carregar (padrão 12).",
                    },
                },
            },
            scope=ToolScope.CLOUD,
        )
        self.register(
            name="search_web",
            handler=web_search.search_web,
            description="Pesquisa na internet usando um motor de busca e retorna um resumo dos sites encontrados. Ideal para buscar notícias, tirar dúvidas ou descobrir sites.",
            parameters={
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "A frase ou termo de pesquisa a ser buscado no DuckDuckGo",
                    }
                },
                "required": ["query"],
            },
        )
        self.register(
            name="read_webpage",
            handler=web_search.read_webpage,
            description="Lê e extrai todo o texto do conteúdo de uma página web específica através de uma URL. Utilize após fazer uma busca caso o resumo não seja suficiente.",
            parameters={
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "O endereço completo (URL) do site a ser lido",
                    }
                },
                "required": ["url"],
            },
        )

        # Ferramentas que agem no PC: definidas em shared/tools/device-tools.json.
        self._register_device_tools()

        # Ferramentas universais MCP (Model Context Protocol)
        from tools.mcp_client import mcp_client
        self.register(
            name="call_mcp_tool",
            handler=mcp_client.call_tool,
            description="Invoca ferramentas de servidores MCP externos universais (Playwright, GitHub, Postgres, Filesystem).",
            parameters={
                "type": "object",
                "properties": {
                    "tool_name": {"type": "string", "description": "Nome da ferramenta MCP"},
                    "arguments": {"type": "object", "description": "Argumentos da ferramenta"},
                },
                "required": ["tool_name", "arguments"],
            },
            scope=ToolScope.CLOUD,
        )

    def _register_device_tools(self) -> None:
        """Registra as ferramentas do PC a partir do contrato único (plano E1).

        Nome, descrição, parâmetros e nome amigável vêm de shared/tools/device-tools.json;
        aqui fica só a implementação Python, usada pelo motor local até a etapa E7.
        """
        from tools import background_process
        from tools.device_contract import device_tools

        handlers: dict[str, ToolHandler] = {
            "play_music": media_player.play_music,
            "pause_music": media_player.pause_music,
            "resume_music": media_player.resume_music,
            "stop_music": media_player.stop_music,
            "set_volume": media_player.set_volume,
            "set_system_volume": system_control.set_system_volume,
            "system_power_action": system_control.system_power_action,
            "manage_application": app_launcher.manage_application,
            "execute_command": system_control.execute_system_command,
            "run_command": system_control.execute_system_command,
            "press_key": automation.press_key,
            "type_text": automation.type_text,
            "take_screenshot": automation.take_screenshot,
            "create_folder": file_explorer.create_folder,
            "list_directory": file_explorer.list_directory,
            "read_file": file_explorer.read_file,
            "write_file": file_explorer.write_file,
            "replace_in_file": file_explorer.replace_in_file,
            "start_background_process": background_process.start_background_process,
            "get_background_process_logs": background_process.get_background_process_logs,
            "list_background_processes": background_process.list_background_processes,
            "kill_background_process": background_process.kill_background_process,
        }
        for tool in device_tools():
            handler = handlers.get(tool["name"])
            if handler is None:
                raise RuntimeError(
                    f"Ferramenta '{tool['name']}' está no contrato do PC sem implementação Python."
                )
            self.register(
                name=tool["name"],
                handler=handler,
                description=tool["description"],
                parameters=tool["parameters"],
                scope=ToolScope.DEVICE,
            )

    async def _wrap_save_user_memory(self, fact: str, category: str = "general") -> str:
        clean_fact = (fact or "").strip()
        if not clean_fact:
            return "Erro: O fato a ser memorizado não pode ser vazio."

        # Blindagem contra memorização e vazamento de segredos/tokens sensíveis
        import re
        sensitive_patterns = [
            r"sk-[a-zA-Z0-9_\-]{20,}",
            r"AIzaSy[a-zA-Z0-9_\-]{20,}",
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
            r"(?:password|senha|secret|token)\s*[:=]\s*['\"][^'\"]{8,}['\"]",
        ]
        for pat in sensitive_patterns:
            if re.search(pat, clean_fact, re.IGNORECASE):
                logger.warning("[SEGURANÇA] Bloqueada tentativa de memorizar credencial/segredo sensível.")
                return "Segurança: O fato contém padrões de chaves, segredos ou senhas confidenciais e foi bloqueado para evitar vazamento em memória permanente."

        try:
            from api.routes.auth import current_user_email_var, current_user_id_var
            uid = str(current_user_id_var.get() or "").strip()
            user_email = current_user_email_var.get().strip().lower()
        except Exception:
            uid = ""
            user_email = ""
        if not uid or uid.lower() in {"default", "none", "null"}:
            return "Erro: usuário autenticado é obrigatório para memorizar um fato."

        # Rejeição de negócio acontece antes de qualquer fallback de infraestrutura.
        from brain.personality.canonical_identity import sanitize_memory_candidate
        allowed, sanitized_fact, reason = sanitize_memory_candidate(
            clean_fact, category, user_id=uid
        )
        if not allowed:
            logger.warning("[SEGURANÇA] Memória rejeitada pela validação comum: %s", reason)
            return "Segurança: o fato viola a proteção de identidade e não foi memorizado."
        clean_fact = sanitized_fact

        saved_via_pool = False
        saved_via_fallback = False
        try:
            from api.db import get_or_init_db_pool
            from api.services.chat_persistence import save_user_memory_entry
            pool = await get_or_init_db_pool()
            if pool:
                res_id = await save_user_memory_entry(
                    pool,
                    user_id=uid,
                    fact=clean_fact,
                    category=category,
                    user_email=user_email,
                )
                saved_via_pool = bool(res_id)
        except Exception as e:
            logger.warning(f"Erro ao salvar memória assíncrona: {e}")

        if not saved_via_pool:
            try:
                result = db.add_memory(
                    clean_fact,
                    category=category,
                    user_id=uid,
                    user_email=user_email,
                )
                saved_via_fallback = isinstance(result, dict) and result.get("action") in {
                    "created", "reinforced", "superseded"
                }
            except Exception as e:
                logger.debug(f"Aviso sync db.add_memory: {e}")

        if saved_via_pool or saved_via_fallback:
            return f"Fato memorizado com sucesso: {clean_fact}"
        return "Erro: não foi possível memorizar o fato no banco de dados."

    async def _wrap_save_user_preference(self, key: str, value: str) -> str:
        clean_k = (key or "").strip().lower().replace(" ", "_")
        clean_v = (value or "").strip()
        if not clean_k or not clean_v:
            return "Erro: Chave e valor da preferência são obrigatórios."

        try:
            from api.routes.auth import current_user_email_var, current_user_id_var
            uid = str(current_user_id_var.get() or "").strip()
            user_email = current_user_email_var.get().strip().lower()
        except Exception:
            uid = ""
            user_email = ""
        if not uid or uid.lower() in {"default", "none", "null"}:
            return "Erro: usuário autenticado é obrigatório para salvar uma preferência."

        saved_via_pool = False
        saved_via_fallback = False
        try:
            from api.db import get_or_init_db_pool
            from api.services.chat_persistence import save_user_preference_entry
            pool = await get_or_init_db_pool()
            if pool:
                res_id = await save_user_preference_entry(
                    pool, user_id=uid, key=clean_k, value=clean_v, user_email=user_email
                )
                saved_via_pool = bool(res_id)
        except Exception as e:
            logger.warning(f"Erro ao salvar preferência assíncrona: {e}")

        if not saved_via_pool:
            try:
                saved_via_fallback = bool(
                    db.set_preference(clean_k, clean_v, user_id=uid, user_email=user_email)
                )
            except Exception as e:
                logger.debug(f"Aviso sync db.set_preference: {e}")

        if saved_via_pool or saved_via_fallback:
            return f"Preferência salva com sucesso: {clean_k} = {clean_v}"
        return "Erro: não foi possível salvar a preferência no banco de dados."

    async def _wrap_memorize_fact(self, fact: str) -> str:
        return await self._wrap_save_user_memory(fact=fact, category="general")

    async def _wrap_memorize_pref(self, key: str, value: str) -> str:
        return await self._wrap_save_user_preference(key=key, value=value)

    async def _wrap_search_chat_history(self, query: str, limit: int = 5) -> str:
        clean_q = (query or "").strip()
        if not clean_q:
            return "Erro: O termo de busca não pode ser vazio."
        try:
            from api.routes.auth import current_user_email_var, current_user_id_var
            uid = current_user_id_var.get()
            uemail = current_user_email_var.get()
        except Exception:
            uid = "default"
            uemail = ""

        current_sid = None
        try:
            from api.state import state
            current_sid = getattr(state, "active_thread_id", None)
        except Exception:
            pass

        try:
            int_limit = int(float(limit)) if limit else 5
        except (ValueError, TypeError):
            int_limit = 5

        try:
            from api.db import get_or_init_db_pool
            from api.services.chat_persistence import search_user_chat_history
            pool = await get_or_init_db_pool()
            if pool and uid and uid != "default":
                results = await search_user_chat_history(
                    pool=pool,
                    user_id=uid,
                    query=clean_q,
                    exclude_session_id=current_sid,
                    limit=int_limit,
                    user_email=uemail,
                )
                if not results:
                    return f"Nenhuma mensagem encontrada nos outros chats para a busca '{clean_q}'."

                output = [f"Resultados da busca por '{clean_q}' em outros chats:\n"]
                for idx, r in enumerate(results, 1):
                    output.append(
                        f"{idx}. Chat: \"{r['session_title']}\" (ID: {r['session_id']}) - {r['date']}\n"
                        f"   [{r['role'].upper()}]: {r['content']}\n"
                    )
                return "\n".join(output)
        except Exception as e:
            logger.warning(f"Erro em search_chat_history: {e}")
            return f"Erro ao consultar outros chats: {e}"

        return "Histórico de chats indisponível ou nenhum chat anterior encontrado."

    async def _wrap_get_chat_session_context(
        self,
        session_id: Optional[str] = None,
        session_title: Optional[str] = None,
        limit: int = 12,
    ) -> str:
        try:
            int_limit = int(float(limit)) if limit else 12
        except (ValueError, TypeError):
            int_limit = 12

        try:
            from api.routes.auth import current_user_email_var, current_user_id_var
            uid = current_user_id_var.get()
            uemail = current_user_email_var.get()
        except Exception:
            uid = "default"
            uemail = ""

        try:
            from api.db import get_or_init_db_pool
            from api.services.chat_persistence import get_chat_session_details
            pool = await get_or_init_db_pool()
            if pool and uid and uid != "default":
                res = await get_chat_session_details(
                    pool=pool,
                    user_id=uid,
                    session_id=session_id,
                    session_title=session_title,
                    limit=int_limit,
                    user_email=uemail,
                )
                if not res or not res.get("messages"):
                    return f"Não foi possível encontrar mensagens para a sessão indicada."

                output = [f"Histórico do Chat \"{res['title']}\" (ID: {res['session_id']}):\n"]
                for m in res["messages"]:
                    output.append(f"[{m['role'].upper()}]: {m['content']}")
                return "\n".join(output)
        except Exception as e:
            logger.warning(f"Erro em get_chat_session_context: {e}")
            return f"Erro ao recuperar contexto da sessão: {e}"

        return "Não foi possível carregar a sessão solicitada."


# Instância global do registry para uso compartilhado
registry = ToolRegistry()
