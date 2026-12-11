"""Transporte de execução - protocolo e fábrica."""

from __future__ import annotations
from typing import List, Protocol, TYPE_CHECKING

from core.execution.contracts import ToolCall, ToolResult, HostInfo

if TYPE_CHECKING:
    from core.execution.local import LocalExecutor

# Importar LocalExecutor em tempo de execução para testes (evita import circular com local.py)
from core.execution.local import LocalExecutor


class ExecutorTransport(Protocol):
    """Protocolo para transportes de execução de ferramentas."""
    
    async def hosts_for(self, user_id: str) -> List[HostInfo]:
        """Retorna lista de hosts disponíveis para o usuário."""
        ...
    
    async def execute(
        self, call: "ToolCall", user_id: str, timeout: float = 15.0, target_host_id: "str | None" = None
    ) -> "ToolResult":
        """Executa uma chamada de ferramenta e retorna o resultado."""
        ...


DEVICE_EXECUTOR_MODES = ("auto", "queue", "local")


def device_executor_mode() -> str:
    """Como o motor local executa ações no PC (CHARLIE_DEVICE_EXECUTOR).

    - auto (padrão): pela fila, no Charlie Desktop desta máquina, quando ele está
      conectado ao motor local; senão, pelas funções Python (com aviso).
    - queue: só pela fila (sem Desktop conectado, a ação falha com aviso).
    - local: só pelas funções Python (comportamento antigo).
    """
    import os

    mode = (os.getenv("CHARLIE_DEVICE_EXECUTOR") or "auto").strip().lower()
    return mode if mode in DEVICE_EXECUTOR_MODES else "auto"


class DeviceTransport:
    """Transporte do motor local (modo device), plano E4.

    O executor das ações no PC passa a ser o mesmo em toda máquina: o Charlie Desktop,
    pela fila. O motor local só cai nas funções Python se o Desktop desta máquina não
    estiver conectado a ele (e só no modo auto); a etapa E7 remove esse caminho.
    """

    def __init__(self, local, remote, mode: str) -> None:
        self.local = local
        self.remote = remote
        self.mode = mode

    async def _desktop_available(self, user_id: str, target_host_id: "str | None") -> bool:
        try:
            hosts = await self.remote.hosts_for(user_id)
        except Exception:
            return False
        if target_host_id:
            return any(h.host_id == target_host_id for h in hosts)
        return bool(hosts)

    async def hosts_for(self, user_id: str) -> List[HostInfo]:
        if self.mode != "local":
            hosts = await self.remote.hosts_for(user_id)
            if hosts or self.mode == "queue":
                return hosts
        return await self.local.hosts_for(user_id)

    async def execute(
        self, call: "ToolCall", user_id: str, timeout: float = 15.0, target_host_id: "str | None" = None
    ) -> "ToolResult":
        if self.mode == "local":
            return await self.local.execute(call, user_id, timeout, target_host_id)
        if self.mode == "queue" or await self._desktop_available(user_id, target_host_id):
            return await self.remote.execute(call, user_id, timeout, target_host_id)
        _warn_python_fallback()
        return await self.local.execute(call, user_id, timeout, target_host_id)


_fallback_warned = False


def _warn_python_fallback() -> None:
    global _fallback_warned
    if not _fallback_warned:
        import logging

        logging.getLogger("charlie.execution").warning(
            "Charlie Desktop não está conectado a este motor local (ou falta DATABASE_URL): "
            "ações no PC estão rodando pelas funções Python, diferente das outras máquinas."
        )
        _fallback_warned = True


def get_transport() -> ExecutorTransport:
    """
    Fábrica de transporte baseada no modo de execução.

    - Modo cloud: RemoteHostExecutor (fila Postgres -> Charlie Desktop do usuário).
    - Modo device (motor local): DeviceTransport, que usa a mesma fila para o Desktop
      desta máquina e só cai nas funções Python no modo auto sem Desktop conectado.
    """
    from config import config
    from tools.registry import registry
    from core.execution.local import LocalExecutor
    from core.execution.remote import RemoteHostExecutor

    if config.runtime_mode == "cloud":
        return RemoteHostExecutor()

    mode = device_executor_mode()
    local = LocalExecutor(registry)
    if mode == "local":
        return local
    return DeviceTransport(local=local, remote=RemoteHostExecutor(), mode=mode)


# Exportar para testes
__all__ = ["ExecutorTransport", "DeviceTransport", "device_executor_mode", "get_transport", "LocalExecutor"]
