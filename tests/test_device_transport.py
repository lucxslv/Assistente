"""E4: o motor local usa a mesma fila que a nuvem para agir no PC.

Com o Charlie Desktop desta máquina conectado ao motor local, as ações no PC vão
para ele (o mesmo executor de toda máquina). Sem ele, o modo auto cai nas funções
Python; o modo queue falha com aviso; o modo local é o comportamento antigo.
"""

import time
from unittest.mock import AsyncMock

import pytest

from core.execution.contracts import HostInfo, ToolCall, ToolResult
from core.execution.transport import DeviceTransport, device_executor_mode

CALL = ToolCall(call_id="c1", name="list_directory", arguments={"path": "Documentos"})


def _host(host_id):
    return HostInfo(host_id=host_id, name=host_id, capabilities=[], last_seen_at=time.time(), online=True)


def _transport(mode, hosts):
    local = AsyncMock()
    local.execute = AsyncMock(return_value=ToolResult(call_id="c1", status="success", output="python", host_id="local"))
    local.hosts_for = AsyncMock(return_value=[_host("local")])
    remote = AsyncMock()
    remote.execute = AsyncMock(return_value=ToolResult(call_id="c1", status="success", output="desktop", host_id="pc"))
    remote.hosts_for = AsyncMock(return_value=hosts)
    return DeviceTransport(local=local, remote=remote, mode=mode), local, remote


@pytest.mark.asyncio
async def test_auto_sends_to_this_machines_desktop_when_connected():
    transport, local, remote = _transport("auto", [_host("pc")])
    result = await transport.execute(CALL, "u1", target_host_id="pc")
    assert result.output == "desktop"
    local.execute.assert_not_called()


@pytest.mark.asyncio
async def test_auto_falls_back_to_python_without_desktop():
    transport, local, remote = _transport("auto", [])
    result = await transport.execute(CALL, "u1")
    assert result.output == "python" and result.host_id == "local"
    remote.execute.assert_not_called()


@pytest.mark.asyncio
async def test_auto_falls_back_when_the_origin_desktop_is_not_connected():
    transport, local, remote = _transport("auto", [_host("outro-pc")])
    assert (await transport.execute(CALL, "u1", target_host_id="pc")).output == "python"


@pytest.mark.asyncio
async def test_queue_mode_never_uses_python():
    transport, local, remote = _transport("queue", [])
    await transport.execute(CALL, "u1")
    remote.execute.assert_awaited_once()
    local.execute.assert_not_called()


@pytest.mark.asyncio
async def test_queue_check_failure_falls_back_safely():
    transport, local, remote = _transport("auto", [])
    remote.hosts_for = AsyncMock(side_effect=RuntimeError("sem banco"))
    assert (await transport.execute(CALL, "u1")).output == "python"


@pytest.mark.parametrize("value,expected", [(None, "auto"), ("queue", "queue"), ("LOCAL", "local"), ("xpto", "auto")])
def test_mode_from_env(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("CHARLIE_DEVICE_EXECUTOR", raising=False)
    else:
        monkeypatch.setenv("CHARLIE_DEVICE_EXECUTOR", value)
    assert device_executor_mode() == expected


def test_contract_gives_slow_tools_more_time_in_the_queue():
    from tools.device_contract import DEFAULT_TIMEOUT_SECONDS, device_timeout

    # execute_command tem 30 s de limite no Desktop: a fila precisa esperar mais que isso.
    assert device_timeout("execute_command") > 30
    assert device_timeout("run_command") > 30
    assert device_timeout("play_music") >= 60
    assert device_timeout("list_directory") == DEFAULT_TIMEOUT_SECONDS
    assert device_timeout("nao_existe") == DEFAULT_TIMEOUT_SECONDS


@pytest.mark.asyncio
async def test_remote_executor_waits_the_contract_timeout(monkeypatch):
    """Com 15 s fixos, a fila desistia antes de um comando de 20 s terminar."""
    from core.execution.remote import RemoteHostExecutor

    class Scope:
        def __init__(self, conn):
            self.conn = conn

        async def __aenter__(self):
            return self.conn

        async def __aexit__(self, *a):
            return None

    conn = AsyncMock()
    conn.fetch = AsyncMock(return_value=[{
        "id": "pc", "user_id": "u1", "name": "PC", "capabilities": [], "telemetry": {},
        "last_seen_at": time.time(), "created_at": None,
    }])
    conn.execute = AsyncMock()
    conn.fetchrow = AsyncMock(return_value={"call_id": "c1", "status": "queued", "result": None, "tool": "x", "args": {}})
    pool = AsyncMock()
    pool.acquire = lambda: Scope(conn)

    clock = {"now": 1000.0}
    monkeypatch.setattr("core.execution.remote.time.time", lambda: clock["now"])

    async def advance(seconds):
        clock["now"] += 5  # cada consulta à fila "passa" 5 s

    executor = RemoteHostExecutor(lambda: pool, sleep_func=advance)
    result = await executor.execute(ToolCall(call_id="c1", name="execute_command", arguments={"command": "x"}), "u1")
    assert result.status == "timeout"
    # 45 s do contrato: ~9 consultas de 5 s, não 3 (15 s).
    assert conn.fetchrow.await_count >= 8


def test_doctor_shows_executor_and_warns_without_queue(monkeypatch):
    import core.doctor as doctor

    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("AWS_LAMBDA_FUNCTION_NAME", raising=False)
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("CHARLIE_DEVICE_EXECUTOR", "auto")
    report = doctor.collect_environment(include_folders=False)
    assert report["runtime"]["device_executor"] == "auto"
    if report["runtime"]["mode"] == "device":
        assert "device_executor_python" in {w["code"] for w in report["warnings"]}
        assert "Executor PC  auto" in doctor.format_report(report)
