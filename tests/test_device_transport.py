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


@pytest.fixture(autouse=True)
def clean_presence():
    from core.execution import local_hosts

    local_hosts.clear()
    yield
    local_hosts.clear()


def _connect_here(*host_ids, ago=0.0):
    """Simula o Desktop mandando heartbeat / consultando a fila neste motor local."""
    from core.execution import local_hosts

    for host_id in host_ids:
        local_hosts.mark_seen(host_id)
        if ago:
            local_hosts._seen[host_id] = time.time() - ago


def _transport(mode, db_hosts):
    local = AsyncMock()
    local.execute = AsyncMock(return_value=ToolResult(call_id="c1", status="success", output="python", host_id="local"))
    local.hosts_for = AsyncMock(return_value=[_host("local")])
    remote = AsyncMock()
    remote.execute = AsyncMock(return_value=ToolResult(call_id="c1", status="success", output="desktop", host_id="pc"))
    remote.hosts_for = AsyncMock(return_value=[_host(h) for h in db_hosts])
    return DeviceTransport(local=local, remote=remote, mode=mode), local, remote


@pytest.mark.asyncio
async def test_auto_sends_to_this_machines_desktop_when_connected():
    _connect_here("pc")
    transport, local, remote = _transport("auto", ["pc"])
    result = await transport.execute(CALL, "u1", target_host_id="pc")
    assert result.output == "desktop"
    assert remote.execute.await_args.args[3] == "pc"
    local.execute.assert_not_called()


@pytest.mark.asyncio
async def test_targetless_call_goes_to_this_desktop_with_explicit_id():
    """Missões e aba Agente não mandam host_id: vai para o Desktop daqui, com o id explícito."""
    _connect_here("pc-velho", ago=10)
    _connect_here("pc")
    transport, local, remote = _transport("auto", ["pc", "pc-velho", "notebook-do-trabalho"])
    await transport.execute(CALL, "u1")
    assert remote.execute.await_args.args[3] == "pc"


@pytest.mark.asyncio
async def test_other_pcs_of_the_account_are_never_used():
    """Revisão do PR #17: o banco é o mesmo da nuvem e lista os Desktops de outros PCs."""
    transport, local, remote = _transport("auto", ["notebook-do-trabalho"])
    assert (await transport.execute(CALL, "u1")).output == "python"
    remote.execute.assert_not_called()

    transport, local, remote = _transport("queue", ["notebook-do-trabalho"])
    result = await transport.execute(CALL, "u1")
    assert result.status == "unavailable" and "desta máquina" in result.output
    remote.execute.assert_not_called()


@pytest.mark.asyncio
async def test_desktop_silent_for_more_than_30s_is_not_connected():
    """Revisão do PR #17: a janela do banco é de 300 s; aqui vale a presença de 30 s."""
    _connect_here("pc", ago=45)
    transport, local, remote = _transport("auto", ["pc"])
    assert (await transport.execute(CALL, "u1", target_host_id="pc")).output == "python"
    remote.execute.assert_not_called()


@pytest.mark.asyncio
async def test_auto_falls_back_to_python_without_desktop():
    transport, local, remote = _transport("auto", [])
    result = await transport.execute(CALL, "u1")
    assert result.output == "python" and result.host_id == "local"
    remote.execute.assert_not_called()


@pytest.mark.asyncio
async def test_origin_desktop_not_connected_here_falls_back():
    _connect_here("outro-pc")
    transport, local, remote = _transport("auto", ["outro-pc", "pc"])
    assert (await transport.execute(CALL, "u1", target_host_id="pc")).output == "python"


@pytest.mark.asyncio
async def test_hosts_for_lists_only_desktops_connected_here():
    _connect_here("pc")
    transport, _, _ = _transport("auto", ["pc", "notebook-do-trabalho"])
    assert [h.host_id for h in await transport.hosts_for("u1")] == ["pc"]


def test_host_routes_register_local_presence():
    from pathlib import Path

    source = (Path(__file__).resolve().parents[1] / "api/routes/host.py").read_text(encoding="utf-8")
    assert source.count("mark_seen(host_id)") == 2  # heartbeat e consulta à fila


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
