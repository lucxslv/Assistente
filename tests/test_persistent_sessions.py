"""Login persistente: o cliente recebe uma sessão do Charlie de 30 dias, renovada com o uso.

Antes, o login pela nuvem devolvia o access_token do Supabase (1 h, sem renovação), e o
Desktop e o Web Chat pediam login de novo a cada hora.
"""

import time
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routes import auth as auth_module
from api.routes.auth import LoginRequest, login, verify_supabase_token


class _HttpResponse:
    def __init__(self, payload):
        import json
        self._body = json.dumps(payload).encode()

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _supabase_config():
    cfg = MagicMock()
    cfg.supabase_url = "https://projeto.supabase.co"
    cfg.supabase_key = "anon-key"
    cfg.admin_email = ""
    cfg.admin_password = ""
    return cfg


async def _login(email="pessoa@example.com"):
    response = MagicMock()
    answer = {"access_token": "sb-jwt-1h", "user": {"id": "uuid-1", "email": email, "user_metadata": {"name": "Pessoa"}}}
    with (
        patch("api.routes.auth.config", _supabase_config()),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("urllib.request.urlopen", lambda request, timeout=0: _HttpResponse(answer)),
        patch("api.routes.auth._upsert_user_profile_record", AsyncMock(return_value={})),
    ):
        login_fn = login
        try:
            result = await login_fn(LoginRequest(email=email, password="senha-forte"), request=MagicMock(), response=response)
        except TypeError:
            result = await login_fn(LoginRequest(email=email, password="senha-forte"), MagicMock(), response)
    return result, response


@pytest.mark.asyncio
async def test_login_returns_a_charlie_session_not_the_supabase_jwt():
    result, response = await _login()
    assert result.token.startswith("charlie_sess_")
    assert result.token != "sb-jwt-1h"
    cookie = response.set_cookie.call_args.kwargs
    assert cookie["max_age"] == auth_module.SESSION_TTL_SECONDS == 30 * 86400
    assert cookie["httponly"] is True


@pytest.mark.asyncio
async def test_session_is_valid_without_asking_supabase(monkeypatch):
    """Depois de 1 h o JWT do Supabase já teria expirado; a sessão continua valendo."""
    result, _ = await _login()
    auth_module._token_cache.clear() if hasattr(auth_module._token_cache, "clear") else None

    def _no_network(*a, **k):
        raise AssertionError("não deveria consultar o Supabase para validar a sessão")

    monkeypatch.setattr("urllib.request.urlopen", _no_network)
    user = await verify_supabase_token(result.token)
    assert user and user["id"] == "uuid-1"


@pytest.mark.asyncio
async def test_session_slides_when_used():
    token = auth_module._issue_local_session_token({"id": "u9", "email": "u9@example.com"})
    exp_before, info = auth_module._local_issued_sessions[token]
    auth_module._local_issued_sessions[token] = (time.time() + 3600, info)  # quase vencendo

    assert await auth_module._load_local_session(token)
    exp_after, _ = auth_module._local_issued_sessions[token]
    assert exp_after > time.time() + auth_module.SESSION_TTL_SECONDS - 60


@pytest.mark.asyncio
async def test_expired_session_is_refused():
    token = auth_module._issue_local_session_token({"id": "u8", "email": "u8@example.com"})
    _, info = auth_module._local_issued_sessions[token]
    auth_module._local_issued_sessions[token] = (time.time() - 1, info)
    assert await auth_module._load_local_session(token) is None


@pytest.mark.asyncio
async def test_db_session_renewal_is_bounded_to_once_a_day():
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(return_value={"user_info": {"id": "u7"}})

    class Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *a):
            return None

    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: Scope())
    with patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=pool)):
        assert await auth_module._load_local_session("charlie_sess_x") == {"id": "u7"}

    sql = " ".join(conn.execute.await_args.args[0].split())
    assert "SET expires_at = NOW() + make_interval(secs => $2)" in sql
    assert "expires_at < NOW() + make_interval(secs => $3)" in sql
    ttl, threshold = conn.execute.await_args.args[2:]
    assert ttl == 30 * 86400 and threshold == 29 * 86400


@pytest.mark.asyncio
async def test_long_session_picks_up_suspension_and_admin_changes(monkeypatch):
    """A sessão dura semanas: suspensão e perda de admin valem sem novo login."""
    snapshot = {"id": "u6", "email": "u6@example.com", "is_admin": True, "role": "admin"}

    async def enrich(user):
        return {**user, "is_suspended": True, "suspended_reason": "abuso"}

    monkeypatch.setattr(auth_module, "_enrich_user_with_profile", enrich)
    monkeypatch.setattr(auth_module, "_profile_role", AsyncMock(return_value="user"))
    user = await auth_module._refresh_session_user(snapshot)
    assert user["is_suspended"] is True
    assert user["is_admin"] is False and user["role"] == "user"


def test_doctor_warns_when_local_engine_cannot_see_cloud_sessions(monkeypatch):
    import core.doctor as doctor

    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("AWS_LAMBDA_FUNCTION_NAME", raising=False)
    monkeypatch.setenv("DATABASE_URL", "")
    codes = {w["code"] for w in doctor.collect_environment(include_folders=False)["warnings"]}
    assert "database_missing" in codes
