"""Sistema de Governança, Níveis de Risco e Human-in-the-Loop (HITL) para o Charlie Agent Runtime."""

from __future__ import annotations
import asyncio
import enum
import logging
import os
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

logger = logging.getLogger("charlie.agent.governance")


class RiskLevel(str, enum.Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


@dataclass
class PermissionRequest:
    id: str
    task_id: str
    tool: str
    arguments: Dict[str, Any]
    risk_level: RiskLevel
    description: str
    user_id: Optional[str] = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    resolved: bool = False
    approved: Optional[bool] = None
    resolved_by: Optional[str] = None
    reason: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "taskId": self.task_id,
            "tool": self.tool,
            "arguments": self.arguments,
            "riskLevel": self.risk_level.value,
            "description": self.description,
            "userId": self.user_id,
            "createdAt": self.created_at,
            "resolved": self.resolved,
            "approved": self.approved,
            "resolvedBy": self.resolved_by,
            "reason": self.reason,
        }


def new_permission_id() -> str:
    """Id de aprovação com 128 bits aleatórios: um id repetido faria um pedido novo
    herdar a decisão de um pedido antigo no banco."""
    return f"perm_{uuid.uuid4().hex}"


# Intervalo com que a instância que espera a aprovação consulta o banco.
PERMISSION_POLL_SECONDS = 0.5


class PermissionStore:
    """Onde as aprovações pendentes ficam visíveis para todas as instâncias.

    Na Vercel cada requisição pode cair numa instância diferente: o chat que espera a
    aprovação roda numa, e o clique em "Permitir" chega em outra, que não tem a
    aprovação na memória. Com o store, quem espera grava o pedido e consulta o
    resultado; quem recebe o clique resolve no store.
    """

    async def insert(self, req: "PermissionRequest", timeout_seconds: float) -> bool:
        return False

    async def fetch_resolution(self, permission_id: str) -> Optional[tuple[bool, str]]:
        return None

    async def resolve(
        self, permission_id: str, approved: bool, user_id: Optional[str], resolved_by: str, reason: str
    ) -> bool:
        return False

    async def finalize(self, permission_id: str, status: str, reason: str) -> None:
        return None


class PostgresPermissionStore(PermissionStore):
    """Store em `public.permission_requests` (DDL em api/db.py e supabase/migrations)."""

    def __init__(self, pool_factory=None) -> None:
        self._pool_factory = pool_factory

    async def _pool(self):
        try:
            if self._pool_factory is not None:
                pool = self._pool_factory()
                return await pool if asyncio.iscoroutine(pool) else pool
            from api.db import get_or_init_db_pool

            return await get_or_init_db_pool()
        except Exception as exc:
            logger.debug("PermissionStore: sem banco (%s); aprovações só na memória.", exc)
            return None

    async def insert(self, req: "PermissionRequest", timeout_seconds: float) -> bool:
        pool = await self._pool()
        if not pool:
            return False
        import json

        try:
            async with pool.acquire() as conn:
                created = await conn.fetchrow(
                    """
                    INSERT INTO public.permission_requests
                        (id, user_id, tool, arguments, risk_level, description, status, expires_at)
                    VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'pending',
                            NOW() + make_interval(secs => $7))
                    ON CONFLICT (id) DO NOTHING
                    RETURNING id
                    """,
                    req.id, req.user_id, req.tool, json.dumps(req.arguments, default=str),
                    req.risk_level.value, req.description, float(timeout_seconds),
                )
            if created is None:
                # O id já existia: a linha é de outro pedido (talvez já aprovado). Não
                # compartilhar, senão este pedido herdaria aquela decisão.
                logger.error("PermissionStore: id %s já existe no banco; aprovação só nesta instância.", req.id)
                return False
            return True
        except Exception as exc:
            logger.warning("PermissionStore: não gravou %s (%s); aprovação só nesta instância.", req.id, exc)
            return False

    async def fetch_resolution(self, permission_id: str) -> Optional[tuple[bool, str]]:
        pool = await self._pool()
        if not pool:
            return None
        try:
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    "SELECT status, reason FROM public.permission_requests WHERE id = $1", permission_id
                )
        except Exception:
            return None
        if not row or row["status"] not in ("approved", "denied"):
            return None
        return row["status"] == "approved", row["reason"] or ""

    async def resolve(
        self, permission_id: str, approved: bool, user_id: Optional[str], resolved_by: str, reason: str
    ) -> bool:
        pool = await self._pool()
        if not pool:
            return False
        try:
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    """
                    UPDATE public.permission_requests
                    SET status = $2, reason = $3, resolved_by = $4, resolved_at = NOW()
                    WHERE id = $1
                      AND status = 'pending'
                      AND expires_at > NOW()
                      AND ($5::text IS NULL OR user_id IS NULL OR user_id = $5)
                    RETURNING id
                    """,
                    permission_id, "approved" if approved else "denied", reason, resolved_by, user_id,
                )
        except Exception as exc:
            logger.warning("PermissionStore: falha ao resolver %s (%s).", permission_id, exc)
            return False
        return row is not None

    async def finalize(self, permission_id: str, status: str, reason: str) -> None:
        pool = await self._pool()
        if not pool:
            return
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    UPDATE public.permission_requests
                    SET status = $2, reason = $3, resolved_at = NOW()
                    WHERE id = $1 AND status = 'pending'
                    """,
                    permission_id, status, reason,
                )
        except Exception:
            pass


class PermissionGate:
    """Controlador assíncrono de permissões e bloqueios para ações com risco de modificação do sistema."""

    # Mapeamento padrão de ferramentas para níveis de risco
    TOOL_RISK_MAP = {
        # LOW: leitura, status, buscas silenciosas
        "read_file": RiskLevel.LOW,
        "read_local_file": RiskLevel.LOW,
        "list_directory": RiskLevel.LOW,
        "list_local_directory": RiskLevel.LOW,
        "get_process_list": RiskLevel.LOW,
        "get_weather": RiskLevel.LOW,
        "search_web": RiskLevel.LOW,
        "get_system_status": RiskLevel.LOW,
        "get_system_metrics": RiskLevel.LOW,
        "get_local_ip": RiskLevel.LOW,
        "read_resource": RiskLevel.LOW,
        "get_background_process_logs": RiskLevel.LOW,

        # MEDIUM: escrita de arquivos, pastas, visualização de janelas
        "write_file": RiskLevel.MEDIUM,
        "write_local_file": RiskLevel.MEDIUM,
        "create_folder": RiskLevel.MEDIUM,
        "create_local_directory": RiskLevel.MEDIUM,
        "manage_application": RiskLevel.MEDIUM,
        "send_media_key": RiskLevel.MEDIUM,
        "set_system_volume": RiskLevel.MEDIUM,
        "set_system_volume_native": RiskLevel.MEDIUM,

        # HIGH / CRITICAL: execução de comandos de terminal, processos em background, energia
        "execute_command": RiskLevel.HIGH,
        "execute_system_command": RiskLevel.HIGH,
        "run_command": RiskLevel.HIGH,
        "call_mcp_tool": RiskLevel.HIGH,
        "start_background_process": RiskLevel.HIGH,
        "kill_background_process": RiskLevel.HIGH,
        "system_power_action": RiskLevel.CRITICAL,
        "system_power_action_native": RiskLevel.CRITICAL,
        "lock_workstation": RiskLevel.MEDIUM,
        "minimize_all_windows": RiskLevel.LOW,
    }

    # Padrões perigosos em comandos executáveis que elevam automaticamente para CRITICAL
    CRITICAL_COMMAND_PATTERNS = [
        "rmdir /s", "rm -rf", "del /f", "format ", "diskpart",
        "reg delete", "shutdown", "stop-computer", "restart-computer",
        "drop table", "truncate table", "drop database"
    ]

    def __init__(self, require_medium_approval: bool = False, store: Optional[PermissionStore] = None) -> None:
        self.require_medium_approval = require_medium_approval
        self._pending: Dict[str, PermissionRequest] = {}
        self._events: Dict[str, asyncio.Event] = {}
        self.store: PermissionStore = store if store is not None else PostgresPermissionStore()

    def assess_risk(self, tool: str, arguments: Dict[str, Any]) -> RiskLevel:
        """Avalia dinamicamente o nível de risco de uma chamada de ferramenta."""
        base_risk = self.TOOL_RISK_MAP.get(tool, RiskLevel.MEDIUM)

        # Se for comando de terminal, verifica padrões de alto risco
        if tool in ("execute_command", "execute_system_command", "run_command"):
            cmd = str(arguments.get("command", "")).lower()
            if any(pattern in cmd for pattern in self.CRITICAL_COMMAND_PATTERNS):
                return RiskLevel.CRITICAL
            return RiskLevel.HIGH

        return base_risk

    def needs_approval(self, risk: RiskLevel) -> bool:
        """Determina se o risco avaliado exige aprovação explícita do usuário."""
        if risk == RiskLevel.CRITICAL:
            return True
        if risk == RiskLevel.HIGH:
            return True
        if risk == RiskLevel.MEDIUM and self.require_medium_approval:
            return True
        return False

    async def request_permission(
        self,
        task_id: str,
        tool: str,
        arguments: Dict[str, Any],
        description: str,
        timeout_seconds: float = 300.0,
        permission_id: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> tuple[bool, str]:
        """
        Registra uma requisição de permissão e bloqueia assincronamente até resposta do usuário ou timeout.
        Retorna (approved: bool, reason: str).
        """
        risk = self.assess_risk(tool, arguments)
        if os.getenv("CHARLIE_AUTO_APPROVE") == "1":
            logger.info(f"PermissionGate: Auto-aprovado ({tool}) via CHARLIE_AUTO_APPROVE.")
            return True, "Auto-aprovado para ambiente de teste / automação."

        perm_id = permission_id or new_permission_id()

        req = PermissionRequest(
            id=perm_id,
            task_id=task_id,
            tool=tool,
            arguments=arguments,
            risk_level=risk,
            description=description or f"Execução de ferramenta '{tool}' requer autorização.",
            user_id=user_id,
        )

        event = asyncio.Event()
        self._pending[perm_id] = req
        self._events[perm_id] = event

        logger.info(f"PermissionGate: Bloqueio ativado para permissão {perm_id} ({tool}, risco {risk.value})")
        shared = await self.store.insert(req, timeout_seconds)

        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout_seconds
        final_status = "expired"
        try:
            while True:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    req.resolved = True
                    req.approved = False
                    req.reason = "Tempo limite de autorização esgotado (timeout)."
                    logger.warning(f"PermissionGate: Permissão {perm_id} expirou por timeout.")
                    return False, req.reason
                wait = min(PERMISSION_POLL_SECONDS, remaining) if shared else remaining
                try:
                    # Resolvida nesta instância (clique chegou aqui, cancelamento ou timeout local).
                    await asyncio.wait_for(event.wait(), timeout=wait)
                    approved = bool(req.approved)
                    reason = req.reason or ("Aprovado pelo usuário" if approved else "Rejeitado pelo usuário")
                    final_status = "approved" if approved else "denied"
                    return approved, reason
                except asyncio.TimeoutError:
                    if not shared:
                        continue
                # Resolvida por outra instância (o clique caiu em outro servidor).
                resolution = await self.store.fetch_resolution(perm_id)
                if resolution is not None:
                    approved, reason = resolution
                    req.resolved, req.approved = True, approved
                    req.reason = reason or ("Aprovado pelo usuário" if approved else "Rejeitado pelo usuário")
                    final_status = "approved" if approved else "denied"
                    logger.info(f"PermissionGate: Permissão {perm_id} resolvida em outra instância: {approved}")
                    return approved, req.reason
        finally:
            self._pending.pop(perm_id, None)
            self._events.pop(perm_id, None)
            if shared:
                # Deixa o registro coerente para quem tentar resolver depois.
                await self.store.finalize(perm_id, final_status, req.reason or final_status)

    def resolve_permission(
        self,
        permission_id: str,
        approved: bool,
        user_name: Optional[str] = None,
        user_id: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> bool:
        """Resolve uma permissão pendente, liberando a trava do asyncio.Event."""
        req = self._pending.get(permission_id)
        event = self._events.get(permission_id)

        if not req or not event:
            logger.warning(f"PermissionGate: Tentativa de resolver permissão inexistente ou expirada: {permission_id}")
            return False

        # Proteção contra dupla aprovação (Double Approval Race Condition)
        if req.resolved:
            logger.warning(f"PermissionGate: Permissão {permission_id} já resolvida previamente.")
            return False

        # Proteção contra aprovação cross-user
        if req.user_id and user_id and req.user_id != user_id:
            logger.warning(f"PermissionGate: Bloqueio de segurança: Usuário '{user_id}' tentou autorizar ação de '{req.user_id}'.")
            return False

        req.resolved = True
        req.approved = approved
        req.resolved_by = user_name or user_id or "user"
        req.reason = reason or ("Aprovado pelo usuário" if approved else "Rejeitado pelo usuário")

        event.set()
        logger.info(f"PermissionGate: Permissão {permission_id} resolvida como {approved} por {req.resolved_by}")
        return True

    async def resolve_permission_anywhere(
        self,
        permission_id: str,
        approved: bool,
        user_name: Optional[str] = None,
        user_id: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> bool:
        """Resolve uma permissão esteja ela nesta instância ou em outra (via store)."""
        if permission_id in self._pending:
            return self.resolve_permission(
                permission_id, approved, user_name=user_name, user_id=user_id, reason=reason
            )
        final_reason = reason or ("Aprovado pelo usuário" if approved else "Rejeitado pelo usuário")
        ok = await self.store.resolve(
            permission_id, approved, user_id, user_name or user_id or "user", final_reason
        )
        if not ok:
            logger.warning(f"PermissionGate: Permissão {permission_id} não encontrada nesta instância nem no banco.")
        return ok

    def cancel_permission(self, permission_id: str, reason: str = "Operação cancelada pelo usuário") -> bool:
        """Cancela uma requisição pendente de permissão imediatamente."""
        req = self._pending.get(permission_id)
        event = self._events.get(permission_id)
        if not req or not event:
            return False
        req.resolved = True
        req.approved = False
        req.reason = reason
        event.set()
        return True

    def clear_for_user(self, user_id: Optional[str]) -> None:
        """Cancela somente as permissões do usuário dono do runtime."""
        uid = str(user_id or "default")
        for perm_id, req in list(self._pending.items()):
            owns = (
                req.user_id in (None, "", "default")
                if uid == "default"
                else str(req.user_id) == uid
            )
            if not owns:
                continue
            req.resolved = True
            req.approved = False
            req.reason = "Operação cancelada pelo usuário."
            event = self._events.get(perm_id)
            if event:
                event.set()
            self._pending.pop(perm_id, None)
            self._events.pop(perm_id, None)

    def clear(self) -> None:
        """Limpa todas as permissões pendentes (útil para teardown de testes)."""
        for event in self._events.values():
            event.set()
        self._pending.clear()
        self._events.clear()

    def get_pending_requests(self, user_id: Optional[str] = None) -> List[Dict[str, Any]]:
        """Retorna lista de permissões aguardando resposta (filtrada por user_id quando informado)."""
        results = []
        for r in self._pending.values():
            if r.resolved:
                continue
            if user_id and r.user_id and r.user_id not in ("default", str(user_id)):
                continue
            results.append(r.to_dict())
        return results

    def get_request(self, permission_id: str) -> Optional[PermissionRequest]:
        return self._pending.get(permission_id)


# Instância global singleton do Permission Gate
permission_gate = PermissionGate()
