"""Aprovação de ferramenta de risco com várias instâncias (Vercel).

Regressão: o chat esperava a aprovação numa instância e o clique em "Permitir" caía
em outra, que respondia 404 "Permissão não encontrada, expirada ou pertencente a
outro usuário". As duas instâncias são simuladas por dois PermissionGate que
compartilham o mesmo store (o banco).
"""

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

import brain.agent.governance as governance
from brain.agent.governance import PermissionGate, PermissionStore, PostgresPermissionStore


class SharedStore(PermissionStore):
    """Faz o papel da tabela public.permission_requests."""

    def __init__(self):
        self.rows = {}

    async def insert(self, req, timeout_seconds):
        self.rows[req.id] = {"user_id": req.user_id, "status": "pending", "reason": None}
        return True

    async def fetch_resolution(self, permission_id):
        row = self.rows.get(permission_id)
        if not row or row["status"] not in ("approved", "denied"):
            return None
        return row["status"] == "approved", row["reason"]

    async def resolve(self, permission_id, approved, user_id, resolved_by, reason):
        row = self.rows.get(permission_id)
        if not row or row["status"] != "pending":
            return False
        if user_id and row["user_id"] and row["user_id"] != user_id:
            return False
        row.update(status="approved" if approved else "denied", reason=reason)
        return True

    async def finalize(self, permission_id, status, reason):
        row = self.rows.get(permission_id)
        if row and row["status"] == "pending":
            row.update(status=status, reason=reason)


@pytest.fixture(autouse=True)
def fast_poll(monkeypatch):
    monkeypatch.setattr(governance, "PERMISSION_POLL_SECONDS", 0.02)


def _ask(gate, perm_id="perm_x", user_id="u1", timeout=5.0):
    return asyncio.create_task(gate.request_permission(
        task_id="t", tool="execute_command", arguments={"command": "Get-Process"},
        description="teste", timeout_seconds=timeout, permission_id=perm_id, user_id=user_id,
    ))


@pytest.mark.asyncio
async def test_approval_clicked_on_another_instance_releases_the_chat():
    store = SharedStore()
    instance_chat, instance_click = PermissionGate(store=store), PermissionGate(store=store)

    waiting = _ask(instance_chat)
    await asyncio.sleep(0.05)
    assert instance_click.resolve_permission("perm_x", True) is False  # memória da outra instância: não acha

    assert await instance_click.resolve_permission_anywhere("perm_x", True, user_id="u1") is True
    approved, _ = await asyncio.wait_for(waiting, 2)
    assert approved is True
    assert store.rows["perm_x"]["status"] == "approved"


@pytest.mark.asyncio
async def test_denial_on_another_instance_denies():
    store = SharedStore()
    instance_chat, instance_click = PermissionGate(store=store), PermissionGate(store=store)
    waiting = _ask(instance_chat)
    await asyncio.sleep(0.05)
    assert await instance_click.resolve_permission_anywhere("perm_x", False, user_id="u1") is True
    approved, _ = await asyncio.wait_for(waiting, 2)
    assert approved is False


@pytest.mark.asyncio
async def test_other_user_cannot_approve_from_another_instance():
    store = SharedStore()
    instance_chat, instance_click = PermissionGate(store=store), PermissionGate(store=store)
    waiting = _ask(instance_chat, timeout=0.3)
    await asyncio.sleep(0.05)
    assert await instance_click.resolve_permission_anywhere("perm_x", True, user_id="intruso") is False
    approved, reason = await asyncio.wait_for(waiting, 2)
    assert approved is False and "timeout" in reason
    assert store.rows["perm_x"]["status"] == "expired"


@pytest.mark.asyncio
async def test_expired_request_cannot_be_approved_later():
    store = SharedStore()
    instance_chat, instance_click = PermissionGate(store=store), PermissionGate(store=store)
    approved, _ = await _ask(instance_chat, timeout=0.1)
    assert approved is False
    assert await instance_click.resolve_permission_anywhere("perm_x", True, user_id="u1") is False


@pytest.mark.asyncio
async def test_same_instance_click_still_works_and_updates_the_store():
    store = SharedStore()
    gate = PermissionGate(store=store)
    waiting = _ask(gate)
    await asyncio.sleep(0.05)
    assert await gate.resolve_permission_anywhere("perm_x", True, user_id="u1") is True
    assert (await asyncio.wait_for(waiting, 2))[0] is True
    assert store.rows["perm_x"]["status"] == "approved"


@pytest.mark.asyncio
async def test_without_database_behaves_like_before():
    gate = PermissionGate(store=PermissionStore())
    waiting = _ask(gate)
    await asyncio.sleep(0.05)
    assert gate.resolve_permission("perm_x", True, user_id="u1") is True
    assert (await asyncio.wait_for(waiting, 2))[0] is True
    assert await gate.resolve_permission_anywhere("inexistente", True) is False


@pytest.mark.asyncio
async def test_postgres_resolve_checks_pending_expiry_and_owner():
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(return_value={"id": "perm_x"})

    class Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *a):
            return None

    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: Scope())
    store = PostgresPermissionStore(pool_factory=lambda: pool)

    assert await store.resolve("perm_x", True, "u1", "Lucas", "ok") is True
    sql = " ".join(conn.fetchrow.await_args.args[0].split())
    assert "status = 'pending'" in sql and "expires_at > NOW()" in sql
    assert "user_id = $5" in sql
    assert conn.fetchrow.await_args.args[1:] == ("perm_x", "approved", "ok", "Lucas", "u1")


def test_resolve_route_uses_the_shared_store():
    from pathlib import Path

    route = (Path(__file__).resolve().parents[1] / "api/routes/agent.py").read_text(encoding="utf-8")
    assert "await permission_gate.resolve_permission_anywhere(" in route
    ddl = (Path(__file__).resolve().parents[1] / "api/db.py").read_text(encoding="utf-8")
    assert "CREATE TABLE IF NOT EXISTS public.permission_requests" in ddl


def _pg_store_with(fetchrow_result):
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(return_value=fetchrow_result)

    class Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *a):
            return None

    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: Scope())
    return PostgresPermissionStore(pool_factory=lambda: pool), conn


@pytest.mark.asyncio
async def test_insert_only_counts_when_it_created_the_row():
    """ID repetido: ON CONFLICT DO NOTHING não cria linha, e o pedido não pode compartilhar."""
    from brain.agent.governance import PermissionRequest, RiskLevel

    req = PermissionRequest(
        id="perm_dup", task_id="t", tool="execute_command", arguments={}, risk_level=RiskLevel.HIGH,
        description="d", user_id="u1",
    )
    store, conn = _pg_store_with({"id": "perm_dup"})
    assert await store.insert(req, 10) is True
    assert "RETURNING id" in conn.fetchrow.await_args.args[0]

    store, _ = _pg_store_with(None)  # conflito: nenhuma linha criada
    assert await store.insert(req, 10) is False


@pytest.mark.asyncio
async def test_colliding_id_never_inherits_an_old_approval():
    """Uma linha antiga já aprovada com o mesmo id não pode liberar o pedido novo."""

    class CollidingStore(SharedStore):
        async def insert(self, req, timeout_seconds):
            return False  # o id já existia (como o PostgresPermissionStore devolve agora)

        async def fetch_resolution(self, permission_id):
            return True, "aprovação de um pedido antigo"

    gate = PermissionGate(store=CollidingStore())
    approved, reason = await _ask(gate, timeout=0.2)
    assert approved is False and "timeout" in reason


def test_permission_ids_have_128_random_bits():
    from brain.agent.governance import new_permission_id

    ids = {new_permission_id() for _ in range(2000)}
    assert len(ids) == 2000
    assert all(len(i) == len("perm_") + 32 for i in ids)
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    for path in ("core/pipeline.py", "brain/agent/runtime.py", "brain/agent/governance.py"):
        assert 'f"perm_{uuid.uuid4().hex[:8]}"' not in (root / path).read_text(encoding="utf-8"), path
