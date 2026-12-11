"""Desktops conectados a ESTE motor local (plano E4).

O motor local e a nuvem usam o mesmo banco, então a lista de hosts online da conta
inclui os Charlie Desktop de outros PCs. Para o motor local, "o Desktop desta
máquina" é o que fala com este processo: manda heartbeat ou consulta a fila aqui.
"""

from __future__ import annotations

import threading
import time

# O Desktop manda heartbeat a cada 15 s e consulta a fila a cada 2 s.
LOCAL_PRESENCE_SECONDS = 30.0

_seen: dict[str, float] = {}
_lock = threading.Lock()


def mark_seen(host_id: str | None) -> None:
    if host_id:
        with _lock:
            _seen[str(host_id)] = time.time()


def recent_local_hosts(window: float = LOCAL_PRESENCE_SECONDS) -> list[str]:
    """Hosts vistos por este processo dentro da janela, do mais recente ao mais antigo."""
    cutoff = time.time() - window
    with _lock:
        recent = [(seen, host) for host, seen in _seen.items() if seen >= cutoff]
    return [host for _, host in sorted(recent, reverse=True)]


def clear() -> None:
    with _lock:
        _seen.clear()
