"""RemoteHostExecutor — execução de tools via fila Postgres no host remoto."""

from __future__ import annotations
import asyncio
import inspect
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Callable, Optional

from core.execution.contracts import ToolCall, ToolResult, HostInfo
from api.db import get_or_init_db_pool

HOST_ONLINE_WINDOW_SECONDS = 300


def _json_value(value, default):
    if value is None:
        return default
    if isinstance(value, str):
        try:
            return json.loads(value)
        except (TypeError, ValueError):
            return default
    return value


class RemoteHostExecutor:
    """Executor remoto que despacha tools via fila agent_tool_calls e aguarda resultado."""
    
    def __init__(self, pool_factory: Optional[Callable] = None, sleep_func: Optional[Callable] = None):
        self.pool_factory = pool_factory or get_or_init_db_pool
        self._sleep_func = sleep_func or asyncio.sleep

    async def _resolve_pool(self):
        """Aceita factories síncronas (testes) e assíncronas (get_or_init_db_pool)."""
        candidate = self.pool_factory()
        return await candidate if inspect.isawaitable(candidate) else candidate

    async def hosts_for(self, user_id: str) -> list[HostInfo]:
        """Retorna hosts online do usuário (last_seen_at > now - 30s)."""
        return await self._get_online_hosts(user_id)
    
    async def _get_online_hosts(self, user_id: str) -> list[HostInfo]:
        """Busca hosts online do usuário (last_seen_at > now - 30s)."""
        pool = await self._resolve_pool()
        if not pool:
            return []
        
        async with pool.acquire() as conn:
            rows = await conn.fetch("""
                SELECT id, user_id, name, capabilities, telemetry, last_seen_at, created_at
                FROM agent_hosts
                WHERE user_id = $1 AND last_seen_at > $2
                ORDER BY last_seen_at DESC
            """, user_id, time.time() - HOST_ONLINE_WINDOW_SECONDS)
        
        return [
            HostInfo(
                host_id=row["id"],
                name=row["name"],
                capabilities=_json_value(row["capabilities"], []),
                last_seen_at=row["last_seen_at"],
                online=True
            )
            for row in rows
        ]
    
    async def execute(
        self,
        call: "ToolCall",
        user_id: str,
        timeout: float = 15.0,
        target_host_id: Optional[str] = None,
    ) -> ToolResult:
        """Executa tool via fila Postgres e aguarda resultado.

        A espera é o maior entre `timeout` e o `timeout_seconds` da ferramenta no
        contrato (comandos podem levar até 30 s no Desktop).

        `target_host_id` é o computador que pediu a ação (o Desktop manda o próprio id
        junto com a mensagem). Com ele, a call vai só para esse host e nunca cai em outro
        computador da conta. Sem ele (Web, celular, missões), vai para o host visto por
        último.
        """
        start_time = time.time()
        from tools.device_contract import device_timeout

        timeout = max(timeout, device_timeout(call.name))
        
        # 1. Verifica pool
        pool = await self._resolve_pool()
        if not pool:
            return ToolResult(
                call_id=call.call_id,
                status="unavailable",
                output="Executor indisponível: pool de banco não inicializado.",
                error_type="no_executor",
                is_recoverable=False
            )
        
        # 2. Busca hosts online do usuário (mais recente primeiro)
        hosts = await self._get_online_hosts(user_id)
        if target_host_id:
            host = next((h for h in hosts if h.host_id == target_host_id), None)
            if host is None:
                return ToolResult(
                    call_id=call.call_id,
                    status="unavailable",
                    output=(
                        f"Sem executor disponível: este computador não está conectado como host para "
                        f"executar '{call.name}'. A ação não foi enviada para outro computador da conta."
                    ),
                    error_type="host_offline",
                    is_recoverable=False,
                )
        elif not hosts:
            return ToolResult(
                call_id=call.call_id,
                status="unavailable",
                output=f"Sem executor disponível: nenhum host do usuário está conectado para executar '{call.name}'.",
                error_type="host_offline",
                is_recoverable=False
            )
        
        else:
            host = hosts[0]
        host_id = host.host_id

        # O host anuncia o que executa (contrato shared/tools/device-tools.json). Sem
        # isso, a call ia para a fila e só voltava como erro depois da ida e volta.
        # Só para hosts que seguem o contrato: a lista escrita à mão das versões
        # antigas omitia ferramentas que elas executavam (run_command na 1.0.2).
        from tools.device_contract import host_follows_contract

        if host_follows_contract(host.capabilities) and call.name not in host.capabilities:
            return ToolResult(
                call_id=call.call_id,
                status="unavailable",
                output=(
                    f"O Charlie Desktop em '{host.name}' não executa '{call.name}'. "
                    "Atualize o app ou use outra forma de fazer isso."
                ),
                host_id=host_id,
                error_type="unsupported_on_host",
                is_recoverable=False,
            )
        
        # 3. Insere call na fila com status queued
        call_id = call.call_id or f"call_{uuid.uuid4().hex[:8]}"
        now_dt = datetime.now(timezone.utc)
        try:
            async with pool.acquire() as conn:
                await conn.execute("""
                    INSERT INTO agent_tool_calls (call_id, user_id, host_id, tool, args, status, created_at, updated_at)
                    VALUES ($1, $2, $3, $4, $5::jsonb, 'queued', $6, $7)
                """, call_id, user_id, host_id, call.name, json.dumps(call.arguments), now_dt, now_dt)
        except Exception as e:
            return ToolResult(
                call_id=call_id,
                status="error",
                output=f"Erro ao enfileirar call: {e}",
                error_type="enqueue_failed",
                is_recoverable=True
            )
        
        # 4. Poll até status terminal ou timeout
        poll_interval = 0.25
        deadline = time.time() + timeout
        
        while time.time() < deadline:
            await self._sleep_func(poll_interval)
            
            try:
                async with pool.acquire() as conn:
                    row = await conn.fetchrow("""
                        SELECT call_id, status, result, tool, args
                        FROM agent_tool_calls
                        WHERE call_id = $1 AND user_id = $2
                    """, call_id, user_id)
            except Exception:
                continue
            
            if not row:
                continue
            
            status = row["status"]
            if status in ("done", "success"):
                result_data = _json_value(row["result"], {})
                return ToolResult(
                    call_id=call_id,
                    status="success",
                    output=result_data.get("output", ""),
                    host_id=host_id,
                    duration_ms=int((time.time() - start_time) * 1000),
                    error_type=result_data.get("error_type"),
                    is_recoverable=result_data.get("is_recoverable", False)
                )
            elif status in ("failed", "error"):
                result_data = _json_value(row["result"], {})
                return ToolResult(
                    call_id=call_id,
                    status="error",
                    output=result_data.get("output", "Erro na execução remota"),
                    host_id=host_id,
                    duration_ms=int((time.time() - start_time) * 1000),
                    error_type=result_data.get("error_type", "remote_error"),
                    is_recoverable=result_data.get("is_recoverable", True)
                )
            elif status == "timeout":
                return ToolResult(
                    call_id=call_id,
                    status="timeout",
                    output="Timeout na execução remota.",
                    host_id=host_id,
                    duration_ms=int((time.time() - start_time) * 1000),
                    error_type="host_timeout",
                    is_recoverable=True
                )
            # status == "queued" ou "delivered" → continua polling
        
        # 5. Timeout — marca row como timeout
        try:
            async with pool.acquire() as conn:
                await conn.execute("""
                    UPDATE agent_tool_calls
                    SET status = 'timeout', updated_at = $1
                    WHERE call_id = $2 AND user_id = $3
                """, datetime.now(timezone.utc), call_id, user_id)
        except Exception:
            pass
        
        return ToolResult(
            call_id=call_id,
            status="timeout",
            output="Timeout na execução remota (host não respondeu a tempo).",
            host_id=host_id,
            duration_ms=int((time.time() - start_time) * 1000),
            error_type="host_timeout",
            is_recoverable=True
        )
