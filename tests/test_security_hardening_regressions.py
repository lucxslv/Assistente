"""Regressões de segurança: cadastro sem posse de e-mail, tokens estáticos,
aprovação de ferramentas de risco no chat e admin sem e-mail fixo no código."""

import asyncio
import json
import urllib.error
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api.main import app
from api.routes import auth as auth_module
from api.routes.auth import RegisterRequest, register, verify_supabase_token
from brain.agent.governance import permission_gate
from core.execution.contracts import ToolResult
from providers.base import ToolCall as ProviderToolCall


class _HttpResponse:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return None

    def read(self):
        return json.dumps(self.payload).encode()


def _supabase_config(**extra):
    return MagicMock(supabase_url="https://project.supabase.co", supabase_key="key", **extra)


# ---------------------------------------------------------------- cadastro


@pytest.mark.asyncio
async def test_register_without_supabase_session_never_issues_local_session():
    """Com confirmação de e-mail, o Supabase devolve um usuário ofuscado (id falso)
    até para e-mails já cadastrados. Isso não pode virar sessão local nem admin."""
    email = "dono@example.com"

    def fake_urlopen(request, timeout=0):
        if request.full_url.endswith("/signup"):
            return _HttpResponse({"id": "fake-obfuscated-id", "email": email})
        raise urllib.error.HTTPError(request.full_url, 400, "Email not confirmed", {}, None)

    sessions_before = dict(auth_module._local_issued_sessions)
    with (
        patch("api.routes.auth.config", _supabase_config()),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("urllib.request.urlopen", fake_urlopen),
        patch("api.routes.auth._upsert_user_profile_record", AsyncMock(return_value={})) as upsert,
        patch.dict("os.environ", {"ADMIN_EMAIL": email}),
    ):
        with pytest.raises(HTTPException) as exc_info:
            await register(
                RegisterRequest(name="Atacante", email=email, password="senha-do-atacante"),
                request=MagicMock(),
                response=MagicMock(),
            )

    assert exc_info.value.status_code == 403
    assert "confirma" in exc_info.value.detail.lower()
    assert upsert.await_count == 0
    assert dict(auth_module._local_issued_sessions) == sessions_before


@pytest.mark.asyncio
async def test_supabase_register_does_not_store_local_password_hash():
    """A senha de contas Supabase fica só no Supabase: um hash local permitiria login paralelo."""
    responses = iter([
        _HttpResponse({"access_token": "sb-token", "user": {"id": "uuid-real"}}),
    ])

    with (
        patch("api.routes.auth.config", _supabase_config()),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("urllib.request.urlopen", lambda request, timeout=0: next(responses)),
        patch("api.routes.auth._upsert_user_profile_record", AsyncMock(return_value={})) as upsert,
    ):
        result = await register(
            RegisterRequest(name="Pessoa", email="pessoa@example.com", password="senha-forte"),
            request=MagicMock(),
            response=MagicMock(),
        )

    # O cliente recebe a sessão do Charlie (30 dias), não o JWT de 1 h do Supabase.
    assert result.token.startswith("charlie_sess_")
    assert upsert.await_count == 1
    assert upsert.await_args.kwargs.get("password_hash") is None


@pytest.mark.asyncio
async def test_local_mode_register_cannot_claim_admin_email():
    """Sem Supabase não há verificação de e-mail: o cadastro não pode reivindicar o e-mail admin."""
    with (
        patch("api.routes.auth.config", MagicMock(supabase_url="", supabase_key="")),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("api.routes.auth._local_profile_email_exists", AsyncMock(return_value=False)),
        patch("api.routes.auth._upsert_user_profile_record", AsyncMock(return_value={})) as upsert,
        patch.dict("os.environ", {"ADMIN_EMAIL": "admin@charlie.test"}),
    ):
        with pytest.raises(HTTPException) as exc_info:
            await register(
                RegisterRequest(name="X", email="admin@charlie.test", password="senha-forte"),
                request=MagicMock(),
                response=MagicMock(),
            )

    assert exc_info.value.status_code == 400
    assert upsert.await_count == 0


@pytest.mark.asyncio
async def test_local_mode_register_rejects_email_already_in_database():
    """O cache em memória some a cada restart; a checagem de duplicidade precisa olhar o banco."""
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(return_value={"?column?": 1})

    class _Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *args):
            return None

    pool = MagicMock()
    pool.acquire.return_value = _Scope()

    with (
        patch("api.routes.auth.config", MagicMock(supabase_url="", supabase_key="")),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=pool)),
        patch("api.routes.auth._upsert_user_profile_record", AsyncMock(return_value={})) as upsert,
    ):
        with pytest.raises(HTTPException) as exc_info:
            await register(
                RegisterRequest(name="Y", email="existente@example.com", password="senha-forte"),
                request=MagicMock(),
                response=MagicMock(),
            )

    assert exc_info.value.status_code == 400
    assert upsert.await_count == 0


# ---------------------------------------------------------------- tokens estáticos


@pytest.mark.asyncio
@pytest.mark.parametrize("token", ["charlie_guest_token", "charlie_local_token", "charlie_admin_local_token"])
async def test_static_tokens_are_always_rejected(token):
    assert await verify_supabase_token(f"Bearer {token}") is None


def test_guest_endpoint_is_gone():
    client = TestClient(app)
    res = client.post("/api/auth/guest")
    assert res.status_code == 410


def test_static_guest_token_cannot_read_user_data():
    client = TestClient(app)
    res = client.get("/api/auth/me", headers={"Authorization": "Bearer charlie_guest_token"})
    assert res.status_code == 401


# ---------------------------------------------------------------- admin


def test_admin_requires_configured_email(monkeypatch):
    """Nenhum e-mail fixo no código pode conceder admin."""
    from api.routes import admin as admin_module

    monkeypatch.setenv("ADMIN_EMAIL", "")
    monkeypatch.setattr(admin_module, "config", MagicMock(admin_email=""))
    assert admin_module.is_admin_email("lucassilvacosta060@gmail.com") is False

    monkeypatch.setenv("ADMIN_EMAIL", "a@x.test, b@x.test")
    assert admin_module.is_admin_email("b@x.test") is True


# ---------------------------------------------------------------- aprovação no chat


class _Chunk:
    def __init__(self, text=None, tool_calls=None):
        self.text = text
        self.tool_calls = tool_calls or []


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


async def _run_chat_with_command(monkeypatch, decide):
    import core.execution.transport as transport_module
    import core.pipeline as pipeline_module

    transport = MagicMock()
    transport.execute = AsyncMock(return_value=ToolResult(
        call_id="call-cmd", status="success", output="ok", host_id=None, duration_ms=1,
    ))
    monkeypatch.setattr(transport_module, "get_transport", lambda: transport)

    registry_exec = AsyncMock(return_value={"status": "success", "output": "ok", "duration_ms": 1})

    calls = {"count": 0}

    def chat_stream(*args, **kwargs):
        calls["count"] += 1
        if calls["count"] == 1:
            return _Stream([_Chunk(tool_calls=[ProviderToolCall(
                id="call-cmd", name="execute_command", arguments={"command": "whoami"},
            )])])
        return _Stream([_Chunk(text="Pronto.")])

    pipeline = pipeline_module.AssistantPipeline()
    pipeline.llm = MagicMock(chat_stream=chat_stream)
    pipeline._persist_turn_state = AsyncMock()
    pipeline.tools.execute_structured = registry_exec

    events = []
    resolver = None
    async for event in pipeline.run_pipeline_stream(
        "rode whoami", thread_id="thread-perm", user_id="user-perm-1",
    ):
        events.append(event)
        if event.type == "permission_request":
            perm_id = event.data["permission_id"]

            async def _resolve():
                while permission_gate.get_request(perm_id) is None:
                    await asyncio.sleep(0.01)
                decide(perm_id)

            resolver = asyncio.create_task(_resolve())

    if resolver:
        await resolver
    executed = transport.execute.await_count + registry_exec.await_count
    return events, executed


@pytest.mark.asyncio
async def test_chat_high_risk_tool_does_not_run_when_denied(monkeypatch):
    events, executed = await _run_chat_with_command(
        monkeypatch,
        lambda pid: permission_gate.resolve_permission(pid, approved=False, user_id="user-perm-1"),
    )
    types = [e.type for e in events]
    assert "permission_request" in types
    assert executed == 0
    end = next(e for e in events if e.type == "tool_end")
    assert end.data["status"] == "denied"


@pytest.mark.asyncio
async def test_chat_high_risk_tool_runs_after_owner_approval(monkeypatch):
    events, executed = await _run_chat_with_command(
        monkeypatch,
        lambda pid: permission_gate.resolve_permission(pid, approved=True, user_id="user-perm-1"),
    )
    assert executed == 1
    resolved = next(e for e in events if e.type == "permission_resolved")
    assert resolved.data["approved"] is True


@pytest.mark.asyncio
async def test_chat_permission_cannot_be_approved_by_another_user(monkeypatch):
    def other_user_then_timeout(pid):
        assert permission_gate.resolve_permission(pid, approved=True, user_id="intruso") is False
        permission_gate.cancel_permission(pid, "encerrado no teste")

    events, executed = await _run_chat_with_command(monkeypatch, other_user_then_timeout)
    assert executed == 0


# ---------------------------------------------------------------- sessões entre instâncias


class _FakeAuthDb:
    """Banco mínimo em memória para auth_sessions / revoked_tokens (simula instâncias serverless)."""

    def __init__(self):
        self.sessions = {}
        self.revoked = set()

    async def execute(self, query, *args):
        q = " ".join(query.split())
        if q.startswith("INSERT INTO public.auth_sessions"):
            self.sessions.setdefault(args[0], {"user_info": args[2], "revoked": False})
        elif q.startswith("INSERT INTO public.revoked_tokens"):
            self.revoked.add(args[0])
        elif q.startswith("UPDATE public.auth_sessions SET revoked_at = NOW() WHERE token_hash"):
            if args[0] in self.sessions:
                self.sessions[args[0]]["revoked"] = True

    async def fetchrow(self, query, *args):
        q = " ".join(query.split())
        if "FROM public.revoked_tokens" in q:
            return {"?": 1} if args[0] in self.revoked else None
        if "FROM public.auth_sessions" in q:
            row = self.sessions.get(args[0])
            if row and not row["revoked"]:
                return {"user_info": row["user_info"]}
        return None


def _pool_for(conn):
    class _Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *args):
            return None

    pool = MagicMock()
    pool.acquire.side_effect = lambda: _Scope()
    return pool


def _forget_instance_memory():
    """Simula a próxima requisição caindo em outra instância (memória vazia)."""
    auth_module._local_issued_sessions.clear()
    auth_module._token_cache.clear()
    auth_module._revoked_token_hashes.clear()


@pytest.mark.asyncio
async def test_local_session_survives_another_instance_and_logout_reaches_all():
    db = _FakeAuthDb()
    pool = _pool_for(db)
    user = {"id": "u-sess-1", "email": "s@example.com", "name": "S", "is_admin": False, "role": "user"}

    with patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=pool)):
        token = await auth_module._issue_session(user)

        _forget_instance_memory()
        assert (await verify_supabase_token(token))["id"] == "u-sess-1"

        _forget_instance_memory()
        auth_module._revoke_token(token)
        await auth_module._persist_revocation(token)

        _forget_instance_memory()
        assert await verify_supabase_token(token) is None


@pytest.mark.asyncio
async def test_revoked_supabase_jwt_is_rejected_on_other_instances():
    db = _FakeAuthDb()
    jwt = "eyJhbGciOiJIUzI1NiJ9.revogado.em.outra.instancia"
    db.revoked.add(auth_module._hash_token(jwt))
    with patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=_pool_for(db))):
        _forget_instance_memory()
        assert await verify_supabase_token(jwt) is None


# ---------------------------------------------------------------- IP do cliente


def _req(headers, host="198.51.100.7"):
    from starlette.requests import Request

    return Request({
        "type": "http",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": (host, 1234),
    })


def test_client_ip_ignores_forged_forwarded_header_without_proxy(monkeypatch):
    from api.security.rate_limiter import extract_client_ip

    for var in ("VERCEL", "RAILWAY_ENVIRONMENT", "RENDER", "TRUSTED_PROXY_HOPS"):
        monkeypatch.delenv(var, raising=False)
    assert extract_client_ip(_req({"X-Forwarded-For": "1.2.3.4"})) == "198.51.100.7"


def test_client_ip_uses_entry_added_by_trusted_proxy(monkeypatch):
    from api.security.rate_limiter import extract_client_ip

    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setenv("TRUSTED_PROXY_HOPS", "1")
    # O cliente forjou "1.2.3.4"; o proxy acrescentou o IP real no fim.
    assert extract_client_ip(_req({"X-Forwarded-For": "1.2.3.4, 203.0.113.5"})) == "203.0.113.5"


def test_client_ip_on_vercel_prefers_edge_header(monkeypatch):
    from api.security.rate_limiter import extract_client_ip

    monkeypatch.setenv("VERCEL", "1")
    req = _req({"X-Forwarded-For": "1.2.3.4", "X-Vercel-Forwarded-For": "203.0.113.9"})
    assert extract_client_ip(req) == "203.0.113.9"


# ---------------------------------------------------------------- CORS


def test_cors_rejects_lookalike_vercel_projects(monkeypatch):
    import re
    from api.main import _build_origin_regex

    monkeypatch.delenv("VERCEL_TEAM_SLUG", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    regex = _build_origin_regex()
    assert not re.fullmatch(regex, "https://assistente-evil.vercel.app")
    assert not re.fullmatch(regex, "http://192.168.0.10:5173")
    assert re.fullmatch(regex, "http://localhost:5173")

    monkeypatch.setenv("VERCEL_TEAM_SLUG", "meu-time")
    regex = _build_origin_regex()
    assert re.fullmatch(regex, "https://web-charlie-abc123-meu-time.vercel.app")
    assert not re.fullmatch(regex, "https://web-charlie-abc123-outro-time.vercel.app")


# ---------------------------------------------------------------- lições do agente


def test_learned_lessons_do_not_leak_between_users(tmp_path):
    from brain.agent.experience_memory import ExperienceMemory

    mem = ExperienceMemory(storage_path=tmp_path / "lessons.json")
    mem.record_lesson(
        intent_pattern="backup do banco financeiro secreto",
        root_cause_error="erro",
        successful_correction="correção",
        tags=["financeiro"],
        user_id="user-a",
    )
    goal = "faça backup do banco financeiro"
    assert any(l.owner_id == "user-a" for l in mem.get_relevant_lessons(goal, user_id="user-a"))
    assert all(l.owner_id is None for l in mem.get_relevant_lessons(goal, user_id="user-b"))
