"""E1: contrato único das ferramentas do PC (shared/tools/device-tools.json).

O mesmo arquivo alimenta o LLM (registry), o risco (governança) e o executor do
Desktop. Estes testes acusam o lado que ficar para trás quando o contrato mudar.
"""

import json
import re
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from brain.agent.governance import PermissionGate, RiskLevel
from core.execution.contracts import ToolCall
from tools.device_contract import CONTRACT_PATH, device_tools, load_device_contract
from tools.registry import ToolRegistry, ToolScope

ROOT = Path(__file__).resolve().parents[1]
EXECUTOR = (ROOT / "desktop/src/services/deviceExecutor.ts").read_text(encoding="utf-8")
HOST = (ROOT / "desktop/src/services/hostService.ts").read_text(encoding="utf-8")


def _handled_in_desktop(name: str) -> bool:
    return f'name === "{name}"' in EXECUTOR


def test_contract_is_well_formed():
    contract = load_device_contract()
    assert contract["version"] == 1
    assert len(contract["tools"]) == 22
    raw = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
    assert [t["name"] for t in raw["tools"]] == [t["name"] for t in device_tools()]


def test_llm_receives_exactly_the_contract():
    registry = ToolRegistry()
    device = {n for n, s in registry._scopes.items() if s == ToolScope.DEVICE}
    assert device == {t["name"] for t in device_tools()}
    for tool in device_tools():
        schema = registry._schemas[tool["name"]]["function"]
        assert schema["description"] == tool["description"]
        assert schema["parameters"] == tool["parameters"]
        assert ToolRegistry.FRIENDLY_TOOL_NAMES[tool["name"]] == tool["friendly_name"]


def test_risk_comes_from_the_contract():
    gate = PermissionGate()
    for tool in device_tools():
        assert gate.TOOL_RISK_MAP[tool["name"]] == RiskLevel(tool["risk"])


@pytest.mark.parametrize("tool", [t for t in json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))["tools"]],
                         ids=lambda t: t["name"])
def test_desktop_support_flag_matches_the_executor(tool):
    """'full'/'partial' precisam de implementação; 'missing' não pode ter (vire o flag ao implementar)."""
    if tool["desktop"] == "missing":
        assert not _handled_in_desktop(tool["name"]), (
            f"{tool['name']} foi implementada no Desktop: mude 'desktop' no contrato para 'full'."
        )
    else:
        assert _handled_in_desktop(tool["name"]), f"{tool['name']} está no contrato sem implementação no Desktop."
    if tool["desktop"] == "partial":
        assert tool.get("desktop_notes"), "ferramenta parcial precisa dizer o que falta"


def test_host_advertises_contract_tools_plus_handled_extras():
    assert "...supportedDeviceTools()," in HOST and "...HOST_EXTRA_TOOLS," in HOST
    assert "DEVICE_CONTRACT_CAPABILITY," in HOST  # marcador: esta lista segue o contrato
    extras = re.search(r"HOST_EXTRA_TOOLS = \[(.*?)\] as const", HOST, re.S).group(1)
    names = {t["name"] for t in device_tools()}
    for extra in re.findall(r'"([a-z_]+)"', extras):
        assert extra not in names, f"{extra} já está no contrato"
        assert _handled_in_desktop(extra), f"{extra} é anunciada sem implementação"


def test_desktop_validates_arguments_against_the_contract():
    assert "validateDeviceToolArgs(name, args || {})" in EXECUTOR
    contract_ts = (ROOT / "desktop/src/services/deviceContract.ts").read_text(encoding="utf-8")
    assert 'from "../../../shared/tools/device-tools.json"' in contract_ts


class _Scope:
    def __init__(self, conn):
        self.conn = conn

    async def __aenter__(self):
        return self.conn

    async def __aexit__(self, *a):
        return None


def _executor(capabilities):
    from core.execution.remote import RemoteHostExecutor

    conn = AsyncMock()
    conn.fetch = AsyncMock(return_value=[{
        "id": "pc", "user_id": "u1", "name": "PC do Lucas", "capabilities": capabilities,
        "telemetry": {}, "last_seen_at": time.time(), "created_at": None,
    }])
    conn.execute = AsyncMock()
    conn.fetchrow = AsyncMock(return_value={"call_id": "c1", "status": "done", "result": {"output": "ok"}, "tool": "x", "args": {}})
    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: _Scope(conn))

    async def instant(_):
        return None

    return RemoteHostExecutor(lambda: pool, sleep_func=instant), conn


MARKER = "device-contract:v1"

# Lista anunciada pelo Desktop 1.0.2 (escrita à mão, sem marcador): omitia run_command,
# que o executor dela tratava como apelido de execute_command.
DESKTOP_1_0_2 = [
    "list_directory", "read_file", "write_file", "replace_in_file", "create_folder", "execute_command",
    "create_local_directory", "system_power_action", "set_system_volume", "take_screenshot",
    "get_process_list", "list_local_directory", "read_local_file", "open_path_or_app",
    "manage_application", "toggle_mute", "send_media_key", "send_media_control", "lock_workstation",
    "minimize_all_windows", "get_local_ip", "start_background_process", "get_background_process_logs",
    "list_background_processes", "kill_background_process", "play_music", "pause_music",
    "resume_music", "stop_music", "set_volume",
]


@pytest.mark.asyncio
async def test_legacy_host_without_marker_keeps_working_with_run_command():
    """Revisão do PR #13: o 1.0.2 executa run_command, mas não o anunciava."""
    executor, conn = _executor(DESKTOP_1_0_2)
    result = await executor.execute(ToolCall(call_id="c1", name="run_command", arguments={"command": "dir"}), user_id="u1")
    assert result.status == "success"
    conn.execute.assert_called()


def test_desktop_marker_matches_the_contract_version():
    contract_ts = (ROOT / "desktop/src/services/deviceContract.ts").read_text(encoding="utf-8")
    assert "`device-contract:v${CONTRACT.version}`" in contract_ts
    assert load_device_contract()["version"] == 1 and MARKER == f"device-contract:v{load_device_contract()['version']}"


@pytest.mark.asyncio
async def test_cloud_refuses_tools_the_host_does_not_support():
    executor, conn = _executor(["list_directory", "read_file", MARKER])
    result = await executor.execute(ToolCall(call_id="c1", name="press_key", arguments={"key": "enter"}), user_id="u1")
    assert result.status == "unavailable" and result.error_type == "unsupported_on_host"
    assert "PC do Lucas" in result.output
    conn.execute.assert_not_called()  # nada vai para a fila


@pytest.mark.asyncio
async def test_cloud_sends_supported_tools_and_old_hosts_without_list():
    for caps in (["list_directory", MARKER], ["list_directory"], []):
        executor, conn = _executor(caps)
        result = await executor.execute(ToolCall(call_id="c1", name="list_directory", arguments={}), user_id="u1")
        assert result.status == "success"
        conn.execute.assert_called()
