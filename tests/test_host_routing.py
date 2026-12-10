"""Ferramentas do PC rodam no computador que pediu, nunca em outro PC da mesma conta.

Regressão do teste numa VM: com o PC principal e a VM conectados na mesma conta, a VM
pediu "lista a minha pasta Documentos" e recebeu as pastas do PC principal.
"""

import importlib
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from core.execution.contracts import ToolCall, ToolResult
from providers.base import ToolCall as ProviderToolCall

ROOT = Path(__file__).resolve().parents[1]


class _Scope:
    def __init__(self, conn):
        self.conn = conn

    async def __aenter__(self):
        return self.conn

    async def __aexit__(self, *args):
        return None


def _executor_with_hosts(rows):
    from core.execution.remote import RemoteHostExecutor

    conn = AsyncMock()
    conn.fetch = AsyncMock(return_value=rows)
    conn.execute = AsyncMock(return_value=None)
    conn.fetchrow = AsyncMock(return_value={
        "call_id": "c1", "status": "done", "result": {"output": "ok"}, "tool": "list_directory", "args": {},
    })
    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: _Scope(conn))

    async def instant_sleep(_):
        return None

    return RemoteHostExecutor(lambda: pool, sleep_func=instant_sleep), conn


def _host(host_id, seen_ago):
    return {
        "id": host_id, "user_id": "u1", "name": host_id, "capabilities": [], "telemetry": {},
        "last_seen_at": time.time() - seen_ago, "created_at": None,
    }


# O SQL já devolve o host visto por último primeiro: o PC principal.
TWO_HOSTS = [_host("pc-principal", 1), _host("vm", 5)]
CALL = ToolCall(call_id="c1", name="list_directory", arguments={"path": "Documentos"})


@pytest.mark.asyncio
async def test_call_goes_to_the_requesting_host_even_if_another_is_more_recent():
    executor, conn = _executor_with_hosts(TWO_HOSTS)

    result = await executor.execute(CALL, user_id="u1", target_host_id="vm")

    assert result.status == "success"
    assert result.host_id == "vm"
    insert_args = conn.execute.await_args_list[0].args
    assert "INSERT INTO agent_tool_calls" in insert_args[0]
    assert insert_args[3] == "vm"


@pytest.mark.asyncio
async def test_requesting_host_offline_never_falls_back_to_another_pc():
    executor, conn = _executor_with_hosts(TWO_HOSTS)

    result = await executor.execute(CALL, user_id="u1", target_host_id="notebook-desligado")

    assert result.status == "unavailable"
    assert result.error_type == "host_offline"
    assert "não foi enviada para outro computador" in result.output
    conn.execute.assert_not_called()  # nada enfileirado


@pytest.mark.asyncio
async def test_without_origin_uses_most_recently_seen_host():
    executor, conn = _executor_with_hosts(TWO_HOSTS)

    result = await executor.execute(CALL, user_id="u1")

    assert result.host_id == "pc-principal"
    assert "ORDER BY last_seen_at DESC" in conn.fetch.await_args.args[0]


@pytest.mark.asyncio
async def test_pipeline_sends_device_tools_to_the_origin_host(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("CHARLIE_RUNTIME_MODE", raising=False)
    import config as config_module
    importlib.reload(config_module)
    import core.pipeline as pipeline_module
    importlib.reload(pipeline_module)
    import core.execution.transport as transport_module

    transport = MagicMock()
    transport.execute = AsyncMock(return_value=ToolResult(
        call_id="call-ls", status="success", output="Documentos da VM", host_id="vm", duration_ms=5,
    ))
    monkeypatch.setattr(transport_module, "get_transport", lambda: transport)

    turns = {"n": 0}

    class _Stream:
        def __init__(self, chunks):
            self._chunks = iter(chunks)

        def __aiter__(self):
            return self

        async def __anext__(self):
            try:
                return next(self._chunks)
            except StopIteration:
                raise StopAsyncIteration

    def chunk(text=None, tool_calls=None):
        return type("Chunk", (), {"text": text, "tool_calls": tool_calls or []})()

    def chat_stream(*args, **kwargs):
        turns["n"] += 1
        if turns["n"] <= 2:  # duas ferramentas seguidas: a segunda também vai para a VM
            return _Stream([chunk(tool_calls=[ProviderToolCall(
                id=f"call-ls-{turns['n']}", name="list_directory", arguments={"path": "Documentos"},
            )])])
        return _Stream([chunk(text="Pronto.")])

    provider = MagicMock()
    provider.chat_stream = chat_stream
    pipeline = pipeline_module.AssistantPipeline()
    pipeline.llm = provider
    pipeline._persist_turn_state = AsyncMock()

    async for _ in pipeline.run_pipeline_stream(
        "Lista a minha pasta Documentos", thread_id="t1", user_id="u1", origin_host_id="vm",
    ):
        pass

    assert transport.execute.await_count == 2
    for call in transport.execute.await_args_list:
        assert call.kwargs["target_host_id"] == "vm"


def test_chat_route_and_desktop_send_the_origin_host():
    chat = (ROOT / "api/routes/chat.py").read_text(encoding="utf-8")
    assert 'stream_kwargs["origin_host_id"] = req.host_id' in chat
    assert '"origin_host_id": data["host_id"]' in chat  # WebSocket

    api = (ROOT / "desktop/src/services/api.ts").read_text(encoding="utf-8")
    assert "payload.host_id = hostId" in api
    host = (ROOT / "desktop/src/services/hostService.ts").read_text(encoding="utf-8")
    assert "export function getActiveHostId" in host
    assert "host_id=${encodeURIComponent(hostConfig.hostId" in host
