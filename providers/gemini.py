"""Provedor Gemini."""

import asyncio
import base64
import json
import logging
import uuid
from typing import Any, Optional

from config import config
from providers.base import BaseLLMProvider, LLMResponse, ProviderAuthenticationError, ToolCall

logger = logging.getLogger(__name__)

class GeminiProvider(BaseLLMProvider):
    def __init__(self) -> None:
        self.last_usage_metadata: Optional[dict[str, Any]] = None

    @staticmethod
    def _is_invalid_api_key_error(error: Exception) -> bool:
        message = str(error).lower()
        return "api_key_invalid" in message or "api key not valid" in message

    @staticmethod
    def _resolve_models_to_try(raw_model: str) -> list[str]:
        # Mapear nomes ANTIGOS/depreciados para NOVOS modelos válidos
        alias_map = {
            "gemini-2.5-flash": "gemini-3.5-flash",
            "gemini-2.5-flash-lite": "gemini-3.5-flash-lite",
            "gemini-2.0-flash": "gemini-3.5-flash",
            "gemini-flash-lite-latest": "gemini-3.5-flash-lite",
            "gemini-3.8-flash": "gemini-3.8-flash",
            "gemini-3.5-flash": "gemini-3.5-flash",
            "gemini-3.5-flash-lite": "gemini-3.5-flash-lite",
            "gemini-3.8-flash-lite": "gemini-3.5-flash-lite",
        }
        target_model = alias_map.get(raw_model, raw_model or "gemini-3.5-flash-lite")
        models_to_try = [target_model]
        for fallback in (
            "gemini-3.8-flash",
            "gemini-3.5-flash",
            "gemini-3.5-flash-lite",
        ):
            if fallback not in models_to_try:
                models_to_try.append(fallback)
        return models_to_try

    @staticmethod
    def _extract_thought_signature(part: Any) -> Optional[str]:
        signature = getattr(part, "thought_signature", None)
        if not signature:
            return None
        if isinstance(signature, str):
            return signature
        return base64.b64encode(signature).decode("ascii")

    async def chat(
        self,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        model_override: Optional[str] = None,
    ) -> LLMResponse:
        raw_model = model_override or config.gemini_model
        models_to_try = self._resolve_models_to_try(raw_model)

        history = self._normalize_messages(messages)
        if not history:
            return LLMResponse(content="Como posso ajudar?")

        self.last_usage_metadata = None
        try:
            try:
                from google import genai
                from google.genai import types
            except (ImportError, AttributeError):
                import importlib
                genai = importlib.import_module("google.genai")
                types = importlib.import_module("google.genai.types")

            client = genai.Client(api_key=config.gemini_api_key)

            gemini_tools = []
            if tools:
                func_decls = []
                for t in tools:
                    func = t.get("function", {})
                    func_decls.append(
                        types.FunctionDeclaration(
                            name=func.get("name"),
                            description=func.get("description"),
                            parameters=func.get("parameters"),
                        )
                    )
                if func_decls:
                    gemini_tools = [types.Tool(function_declarations=func_decls)]

            gen_config = types.GenerateContentConfig(
                system_instruction=system_prompt,
                tools=gemini_tools if gemini_tools else None,
            )

            genai_contents = self._convert_to_genai_contents(history, types)

            for current_model_name in models_to_try:
                try:
                    response = await asyncio.to_thread(
                        client.models.generate_content,
                        model=current_model_name,
                        contents=genai_contents,
                        config=gen_config,
                    )

                    usage = getattr(response, "usage_metadata", None)
                    if usage:
                        self.last_usage_metadata = {
                            "input_tokens": getattr(usage, "prompt_token_count", None) or getattr(usage, "input_tokens", None),
                            "output_tokens": getattr(usage, "candidates_token_count", None) or getattr(usage, "output_tokens", None),
                            "cached_tokens": getattr(usage, "cached_content_token_count", 0) or 0,
                        }

                    tool_calls: list[ToolCall] = []
                    content = ""

                    if response.candidates and response.candidates[0].content and response.candidates[0].content.parts:
                        for part in response.candidates[0].content.parts:
                            if part.function_call:
                                args = dict(part.function_call.args) if part.function_call.args else {}
                                tool_calls.append(
                                    ToolCall(
                                        id=f"call_{part.function_call.name}_{uuid.uuid4().hex[:6]}",
                                        name=part.function_call.name,
                                        arguments=args,
                                        thought_signature=self._extract_thought_signature(part),
                                    )
                                )
                            elif part.text:
                                content += part.text

                    return LLMResponse(content=content.strip(), tool_calls=tool_calls)
                except Exception as model_err:
                    if self._is_invalid_api_key_error(model_err):
                        raise ProviderAuthenticationError(
                            "A chave GEMINI_API_KEY foi rejeitada pelo Google."
                        ) from model_err
                    logger.warning("Falha com modelo %s no google-genai: %s", current_model_name, model_err)
                    if current_model_name == models_to_try[-1]:
                        raise model_err

        except Exception as genai_err:
            if isinstance(genai_err, ProviderAuthenticationError):
                raise
            logger.exception("Erro na API do Gemini (google-genai): %s", genai_err)
            return LLMResponse(content="Ocorreu um erro interno de API do Gemini.")

    async def chat_stream(
        self,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        model_override: Optional[str] = None,
        cancel_event: Optional[Any] = None,
    ):
        import asyncio
        import threading
        import uuid
        from providers.base import StreamChunk

        def _is_cancelled() -> bool:
            return bool(cancel_event and getattr(cancel_event, "is_set", lambda: False)())

        if _is_cancelled():
            return

        raw_model = model_override or config.gemini_model
        models_to_try = self._resolve_models_to_try(raw_model)

        history = self._normalize_messages(messages)
        if not history:
            yield StreamChunk(text="Como posso ajudar?", is_done=True)
            return

        loop = asyncio.get_running_loop()
        self.last_usage_metadata = None

        for current_model_name in models_to_try:
            if _is_cancelled():
                return
            q: asyncio.Queue = asyncio.Queue()

            def worker_modern(m_name=current_model_name):
                try:
                    if _is_cancelled():
                        loop.call_soon_threadsafe(q.put_nowait, ("cancelled", None))
                        return
                    try:
                        from google import genai
                        from google.genai import types
                    except (ImportError, AttributeError):
                        import importlib
                        genai = importlib.import_module("google.genai")
                        types = importlib.import_module("google.genai.types")

                    client = genai.Client(api_key=config.gemini_api_key)

                    gemini_tools = []
                    if tools:
                        func_decls = []
                        for t in tools:
                            func = t.get("function", {})
                            func_decls.append(
                                types.FunctionDeclaration(
                                    name=func.get("name"),
                                    description=func.get("description"),
                                    parameters=func.get("parameters"),
                                )
                            )
                        if func_decls:
                            gemini_tools = [types.Tool(function_declarations=func_decls)]

                    gen_config = types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        tools=gemini_tools if gemini_tools else None,
                    )

                    genai_contents = self._convert_to_genai_contents(history, types)
                    stream_resp = client.models.generate_content_stream(
                        model=m_name,
                        contents=genai_contents,
                        config=gen_config,
                    )

                    for c in stream_resp:
                        if _is_cancelled():
                            loop.call_soon_threadsafe(q.put_nowait, ("cancelled", None))
                            return
                        chunk_tool_calls: list[ToolCall] = []
                        chunk_text = ""

                        # Captura metadados reais de uso da API se disponíveis
                        usage = getattr(c, "usage_metadata", None)
                        if usage:
                            self.last_usage_metadata = {
                                "input_tokens": getattr(usage, "prompt_token_count", None) or getattr(usage, "input_tokens", None),
                                "output_tokens": getattr(usage, "candidates_token_count", None) or getattr(usage, "output_tokens", None),
                                "cached_tokens": getattr(usage, "cached_content_token_count", 0) or 0,
                            }

                        if c.candidates and c.candidates[0].content and c.candidates[0].content.parts:
                            for part in c.candidates[0].content.parts:
                                if part.function_call:
                                    args = dict(part.function_call.args) if part.function_call.args else {}
                                    chunk_tool_calls.append(
                                        ToolCall(
                                            id=f"call_{part.function_call.name}_{uuid.uuid4().hex[:6]}",
                                            name=part.function_call.name,
                                            arguments=args,
                                            thought_signature=self._extract_thought_signature(part),
                                        )
                                    )
                                elif part.text:
                                    chunk_text += part.text

                        if chunk_text or chunk_tool_calls:
                            chunk = StreamChunk(text=chunk_text if chunk_text else None, tool_calls=chunk_tool_calls)
                            loop.call_soon_threadsafe(q.put_nowait, ("chunk", chunk))

                    loop.call_soon_threadsafe(q.put_nowait, ("done", None))
                except Exception as ex:
                    loop.call_soon_threadsafe(q.put_nowait, ("error", ex))

            threading.Thread(target=worker_modern, daemon=True).start()

            got_any_chunk = False
            failed = False
            error_val = None

            while True:
                if _is_cancelled():
                    return
                try:
                    kind, val = await asyncio.wait_for(q.get(), timeout=0.2)
                except asyncio.TimeoutError:
                    continue
                if kind == "cancelled":
                    return
                if kind == "chunk":
                    if _is_cancelled():
                        return
                    got_any_chunk = True
                    yield val
                elif kind == "done":
                    yield StreamChunk(is_done=True)
                    return
                elif kind == "error":
                    logger.warning("Falha no streaming moderno com modelo %s (%s).", current_model_name, val)
                    if isinstance(val, Exception) and self._is_invalid_api_key_error(val):
                        raise ProviderAuthenticationError(
                            "A chave GEMINI_API_KEY foi rejeitada pelo Google."
                        ) from val
                    failed = True
                    error_val = val
                    break

            if failed:
                if got_any_chunk:
                    raise RuntimeError(f"Falha mid-stream no modelo {current_model_name}: {error_val}")
                continue

        raise RuntimeError("Erro ao estabelecer conexão de streaming com os modelos Gemini.")


    @staticmethod
    def _normalize_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        normalized = []
        for msg in messages:
            role = msg.get("role", "user")
            
            if role == "tool":
                # Function response nativa: o modelo relaciona o resultado à chamada anterior.
                func_name = msg.get("name", "unknown")
                content = str(msg.get("content", ""))
                normalized.append({
                    "role": "user",
                    "parts": [{
                        "function_response": {
                            "name": func_name,
                            "response": {"result": content},
                        }
                    }],
                })

            elif role == "assistant":
                parts = []
                content = msg.get("content")
                if content and str(content).strip():
                    clean_content = str(content).strip()
                    if not clean_content.startswith("Chamando ferramenta:"):
                        parts.append(clean_content)

                for tc in msg.get("tool_calls", []):
                    if not isinstance(tc, dict):
                        continue
                    function = tc.get("function", {})
                    fname = function.get("name") or tc.get("name")
                    if not fname:
                        continue
                    args = function.get("arguments", tc.get("arguments", {}))
                    if isinstance(args, str):
                        try:
                            args = json.loads(args)
                        except (TypeError, ValueError):
                            args = {"raw_arguments": args}
                    call_part = {
                        "name": fname,
                        "args": args or {},
                    }
                    if tc.get("thought_signature"):
                        call_part["thought_signature"] = tc["thought_signature"]
                    parts.append({"function_call": call_part})

                if parts:
                    normalized.append({"role": "model", "parts": parts})
                    
            elif role == "user":
                parts = []
                if msg.get("content"):
                    parts.append(str(msg.get("content")))
                if msg.get("images"):
                    for img in msg["images"]:
                        if isinstance(img, dict) and img.get("data"):
                            b64 = img["data"]
                            if "," in b64:
                                b64 = b64.split(",", 1)[1]
                            mime = img.get("mime_type") or "image/png"
                            parts.append({
                                "inline_data": {
                                    "mime_type": mime,
                                    "data": b64,
                                }
                            })
                if parts:
                    normalized.append({"role": "user", "parts": parts})
                    
        # Gemini exige que as respostas venham imediatamente após a chamada.
        # Agrupa múltiplas respostas no mesmo turno e remove órfãs deixadas por truncamento.
        grouped = []
        index = 0
        dropped_orphan = False

        def is_function_response(item):
            parts = item.get("parts", [])
            return (
                item.get("role") == "user"
                and bool(parts)
                and all(isinstance(part, dict) and "function_response" in part for part in parts)
            )

        while index < len(normalized):
            item = normalized[index]
            if not is_function_response(item):
                grouped.append(item)
                index += 1
                continue

            previous = grouped[-1] if grouped else None
            previous_has_call = bool(
                previous
                and previous.get("role") == "model"
                and any(
                    isinstance(part, dict) and "function_call" in part
                    for part in previous.get("parts", [])
                )
            )
            if not previous_has_call:
                dropped_orphan = True
                logger.warning("Removendo function_response órfã do histórico Gemini")
                index += 1
                continue

            response_parts = []
            while index < len(normalized) and is_function_response(normalized[index]):
                response_parts.extend(normalized[index]["parts"])
                index += 1
            grouped.append({"role": "user", "parts": response_parts})

        if dropped_orphan and grouped and grouped[0].get("role") == "model":
            first_parts = grouped[0].get("parts", [])
            if any(isinstance(part, dict) and "function_call" in part for part in first_parts):
                grouped.insert(0, {
                    "role": "user",
                    "parts": [
                        "[Contexto truncado por limite de memória: mensagens anteriores foram omitidas. "
                        "Use apenas o histórico de tools preservado abaixo.]"
                    ],
                })

        return grouped

    @staticmethod
    def _convert_to_genai_contents(history: list[dict[str, Any]], types) -> list[Any]:
        """Converte mensagens normalizadas para a lista de tipos types.Content exigidos pelo SDK google-genai."""
        genai_contents = []
        for item in history:
            role = item.get("role", "user")
            genai_role = "model" if role in ("model", "assistant") else "user"
            parts = []
            for p in item.get("parts", []):
                if isinstance(p, str):
                    parts.append(types.Part.from_text(text=p))
                elif isinstance(p, dict) and "function_call" in p:
                    call = p["function_call"]
                    part = types.Part.from_function_call(
                        name=call["name"],
                        args=call.get("args", {}),
                    )
                    if call.get("thought_signature"):
                        part.thought_signature = base64.b64decode(call["thought_signature"])
                    parts.append(part)
                elif isinstance(p, dict) and "function_response" in p:
                    response = p["function_response"]
                    parts.append(types.Part.from_function_response(
                        name=response["name"],
                        response=response.get("response", {}),
                    ))
                elif isinstance(p, dict) and "inline_data" in p:
                    try:
                        raw_bytes = base64.b64decode(p["inline_data"]["data"])
                        parts.append(types.Part.from_bytes(
                            data=raw_bytes,
                            mime_type=p["inline_data"].get("mime_type", "image/png"),
                        ))
                    except Exception as b64_err:
                        logger.warning(f"Erro ao decodificar imagem base64: {b64_err}")
                else:
                    parts.append(types.Part.from_text(text=str(p)))
            if parts:
                genai_contents.append(types.Content(role=genai_role, parts=parts))
        return genai_contents
