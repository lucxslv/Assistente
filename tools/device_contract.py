"""Contrato único das ferramentas que agem no PC do usuário (escopo DEVICE).

O arquivo `shared/tools/device-tools.json` é a fonte da verdade para:
- o que o LLM recebe (nome, descrição e parâmetros, via tools/registry.py);
- o nível de risco de cada ação (brain/agent/governance.py);
- o que o executor do Desktop anuncia e valida (desktop/src/services/deviceContract.ts).

Mudou uma ferramenta? Mude o JSON: os três lados acompanham e os testes de cobertura
(tests/test_device_contract.py) acusam o lado que ficou para trás.
Plano: docs/plans/2026-12-10-executor-unico.md (etapa E1).
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

CONTRACT_PATH = Path(__file__).resolve().parents[1] / "shared" / "tools" / "device-tools.json"

RISK_LEVELS = ("low", "medium", "high", "critical")
DESKTOP_SUPPORT = ("full", "partial", "missing")

# Marcador que o Desktop anuncia nas capacidades quando a lista segue o contrato.
# Só hosts com ele são filtrados pela nuvem (os antigos omitiam ferramentas que
# executavam, ex.: run_command na 1.0.2).
CONTRACT_CAPABILITY_PREFIX = "device-contract:v"


def host_follows_contract(capabilities: list[str] | None) -> bool:
    return any(str(c).startswith(CONTRACT_CAPABILITY_PREFIX) for c in capabilities or [])


@lru_cache(maxsize=1)
def load_device_contract() -> dict[str, Any]:
    with CONTRACT_PATH.open(encoding="utf-8") as fh:
        contract = json.load(fh)
    _validate(contract)
    return contract


def device_tools() -> list[dict[str, Any]]:
    return list(load_device_contract()["tools"])


def device_tool_names() -> set[str]:
    return {tool["name"] for tool in device_tools()}


def device_risk_levels() -> dict[str, str]:
    return {tool["name"]: tool["risk"] for tool in device_tools()}


# Espera padrão pela resposta do host na fila; o contrato pode aumentar por ferramenta.
DEFAULT_TIMEOUT_SECONDS = 15.0


def device_timeout(name: str) -> float:
    """Quanto esperar o Desktop executar `name` (execute_command tem 30 s de limite no
    Rust; com 15 s fixos a fila desistia antes do comando terminar)."""
    for tool in device_tools():
        if tool["name"] == name:
            return float(tool.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)
    return DEFAULT_TIMEOUT_SECONDS


def device_friendly_names() -> dict[str, str]:
    return {tool["name"]: tool["friendly_name"] for tool in device_tools()}


def _validate(contract: dict[str, Any]) -> None:
    """Falha cedo (no import) se o contrato estiver malformado."""
    tools = contract.get("tools")
    if not isinstance(tools, list) or not tools:
        raise ValueError("device-tools.json: 'tools' precisa ser uma lista não vazia.")
    seen: set[str] = set()
    for tool in tools:
        name = tool.get("name")
        if not name or name in seen:
            raise ValueError(f"device-tools.json: nome ausente ou repetido: {name!r}")
        seen.add(name)
        if tool.get("risk") not in RISK_LEVELS:
            raise ValueError(f"device-tools.json: risco inválido em {name}: {tool.get('risk')!r}")
        if tool.get("desktop") not in DESKTOP_SUPPORT:
            raise ValueError(f"device-tools.json: suporte do Desktop inválido em {name}: {tool.get('desktop')!r}")
        params = tool.get("parameters")
        if not isinstance(params, dict) or params.get("type") != "object":
            raise ValueError(f"device-tools.json: 'parameters' de {name} precisa ser um JSON Schema de objeto.")
        missing = set(params.get("required", [])) - set(params.get("properties", {}))
        if missing:
            raise ValueError(f"device-tools.json: {name} exige parâmetros não declarados: {sorted(missing)}")
        timeout = tool.get("timeout_seconds")
        if timeout is not None and (not isinstance(timeout, (int, float)) or not 1 <= timeout <= 600):
            raise ValueError(f"device-tools.json: timeout_seconds inválido em {name}: {timeout!r}")
        for key in ("description", "friendly_name"):
            if not tool.get(key):
                raise ValueError(f"device-tools.json: {name} sem '{key}'.")
