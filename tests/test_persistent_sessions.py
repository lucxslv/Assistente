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
    assert "NOW() + make_interval(secs => $2)" in sql
    assert "created_at + make_interval(secs => $4)" in sql  # teto absoluto
    assert "expires_at < NOW() + make_interval(secs => $3)" in sql
    ttl, threshold, max_age = conn.execute.await_args.args[2:]
    assert ttl == 30 * 86400 and threshold == 29 * 86400 and max_age == 90 * 86400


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



# ---- Conta removida ou banida no Supabase (revisão do PR #12) ----

import datetime as _dt


class _FakeConn:
    """auth_sessions + auth.users do Postgres do Supabase."""

    def __init__(self, session_row, account_row=None, account_error=None):
        self.session_row = session_row
        self.account_row = account_row
        self.account_error = account_error
        self.executed = []
        self.account_queries = 0

    async def fetchrow(self, sql, *args):
        if "auth.users" in sql:
            self.account_queries += 1
            if self.account_error:
                raise self.account_error
            return self.account_row
        return self.session_row

    async def execute(self, sql, *args):
        self.executed.append((" ".join(sql.split()), args))


def _pool_for(conn):
    class Scope:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *a):
            return None

    pool = MagicMock()
    pool.acquire = MagicMock(side_effect=lambda: Scope())
    return pool


def _supabase_session(due=True):
    return {"user_id": "uuid-1", "user_info": {"id": "uuid-1"}, "auth_provider": "supabase", "upstream_due": due}


async def _load_with(conn):
    with patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=_pool_for(conn))):
        return await auth_module._load_local_session("charlie_sess_y")


@pytest.mark.asyncio
async def test_deleted_supabase_account_revokes_all_its_sessions():
    conn = _FakeConn(_supabase_session(), account_row=None)  # sumiu de auth.users
    assert await _load_with(conn) is None
    revoke = [sql for sql, args in conn.executed if "SET revoked_at = NOW()" in sql]
    assert revoke and "WHERE user_id = $1" in revoke[0]


@pytest.mark.asyncio
async def test_soft_deleted_or_banned_account_is_gone():
    future = _dt.datetime.now(_dt.timezone.utc) + _dt.timedelta(days=3)
    for account in ({"deleted_at": _dt.datetime.now(_dt.timezone.utc), "banned_until": None},
                    {"deleted_at": None, "banned_until": future}):
        assert await _load_with(_FakeConn(_supabase_session(), account_row=account)) is None


@pytest.mark.asyncio
async def test_active_account_is_rechecked_and_session_continues():
    past = _dt.datetime.now(_dt.timezone.utc) - _dt.timedelta(days=1)
    conn = _FakeConn(_supabase_session(), account_row={"deleted_at": None, "banned_until": past})
    assert await _load_with(conn) == {"id": "uuid-1"}
    assert any("SET upstream_checked_at = NOW()" in sql for sql, _ in conn.executed)
    assert not any("revoked_at" in sql for sql, _ in conn.executed)


@pytest.mark.asyncio
async def test_account_is_only_rechecked_once_an_hour():
    conn = _FakeConn(_supabase_session(due=False), account_row=None)
    assert await _load_with(conn) == {"id": "uuid-1"}
    assert conn.account_queries == 0


@pytest.mark.asyncio
async def test_check_failure_keeps_session_but_absolute_cap_still_applies():
    conn = _FakeConn(_supabase_session(), account_error=RuntimeError("permission denied for schema auth"))
    assert await _load_with(conn) == {"id": "uuid-1"}
    assert not any("revoked_at" in sql for sql, _ in conn.executed)
    assert not any("upstream_checked_at" in sql for sql, _ in conn.executed)  # tenta de novo depois
    renewal = [sql for sql, _ in conn.executed if "LEAST(" in sql]
    assert renewal and "created_at + make_interval(secs => $4)" in renewal[0]


@pytest.mark.asyncio
async def test_local_sessions_do_not_query_supabase():
    conn = _FakeConn({"user_id": "u", "user_info": {"id": "u"}, "auth_provider": "local", "upstream_due": True})
    assert await _load_with(conn) == {"id": "u"}
    assert conn.account_queries == 0


@pytest.mark.asyncio
async def test_memory_session_respects_absolute_cap():
    token = auth_module._issue_local_session_token({"id": "u5"})
    _, info = auth_module._local_issued_sessions[token]
    long_ago = time.time() - auth_module.SESSION_MAX_AGE_SECONDS + 60
    auth_module._local_session_created[token] = long_ago
    auth_module._local_issued_sessions[token] = (time.time() + 30, info)
    assert await auth_module._load_local_session(token)
    exp, _ = auth_module._local_issued_sessions[token]
    assert exp <= long_ago + auth_module.SESSION_MAX_AGE_SECONDS + 1


@pytest.mark.asyncio
async def test_supabase_login_marks_session_for_upstream_checks():
    issued = AsyncMock(return_value="charlie_sess_z")
    with patch("api.routes.auth._issue_session", issued):
        await _login()
    assert issued.await_args.kwargs.get("provider") == "supabase"


async def _login_with_profile(profile, email="dono@example.com", user_metadata=None, app_metadata=None):
    """Login Supabase com um perfil já gravado (memória) para o e-mail."""
    upsert = AsyncMock(return_value={})
    user = {"id": "uuid-1", "email": email, "user_metadata": {"name": "Dono", **(user_metadata or {})}}
    if app_metadata is not None:
        user["app_metadata"] = app_metadata
    answer = {"access_token": "sb-jwt-1h", "user": user}
    with (
        patch.dict("os.environ", {"ADMIN_EMAIL": ""}),
        patch("api.routes.admin.config", _supabase_config()),
        patch("api.routes.auth.config", _supabase_config()),
        patch("api.routes.auth.rate_limiter.enforce", AsyncMock()),
        patch("api.routes.auth.get_or_init_db_pool", AsyncMock(return_value=None)),
        patch("urllib.request.urlopen", lambda request, timeout=0: _HttpResponse(answer)),
        patch("api.routes.auth._upsert_user_profile_record", upsert),
        patch.dict(auth_module._in_memory_profiles, {email: profile}),
    ):
        result = await login(LoginRequest(email=email, password="senha-forte"), request=MagicMock(), response=MagicMock())
    return result, upsert


@pytest.mark.asyncio
async def test_login_keeps_the_admin_role_already_in_the_profile():
    """Sem ADMIN_EMAIL reconhecendo o e-mail, o login regravava o perfil como 'user'."""
    result, upsert = await _login_with_profile({"user_id": "uuid-1", "role": "admin"})
    assert result.user.is_admin is True
    assert upsert.await_args.kwargs["role"] == "admin"


@pytest.mark.asyncio
async def test_admin_profile_of_another_account_does_not_grant_admin():
    result, upsert = await _login_with_profile({"user_id": "uuid-outro", "role": "admin"})
    assert result.user.is_admin is False
    assert upsert.await_args.kwargs["role"] == "user"


@pytest.mark.asyncio
async def test_user_metadata_is_admin_does_not_grant_admin_on_login():
    """user_metadata é editável pelo próprio usuário (auth.updateUser com a chave anon)."""
    result, upsert = await _login_with_profile(
        {"user_id": "uuid-1", "role": "user"},
        email="invasor@example.com",
        user_metadata={"is_admin": True},
    )
    assert result.user.is_admin is False
    assert upsert.await_args.kwargs["role"] == "user"


@pytest.mark.asyncio
async def test_app_metadata_admin_role_still_grants_admin_on_login():
    result, upsert = await _login_with_profile(
        {"user_id": "uuid-1", "role": "user"},
        app_metadata={"role": "admin"},
    )
    assert result.user.is_admin is True
    assert upsert.await_args.kwargs["role"] == "admin"


async def _verify_supabase_jwt(answer, profile_role=None):
    """Valida um JWT do Supabase cuja resposta de /auth/v1/user é `answer`."""
    auth_module._token_cache.clear()

    async def same_user(user):
        return user

    role_lookup = AsyncMock(return_value=profile_role)
    with (
        patch.dict("os.environ", {"ADMIN_EMAIL": ""}),
        patch("api.routes.admin.config", _supabase_config()),
        patch("api.routes.auth.config", _supabase_config()),
        patch("api.routes.auth._is_token_revoked_in_db", AsyncMock(return_value=False)),
        patch("api.routes.auth._enrich_user_with_profile", same_user),
        patch("api.routes.auth._profile_role", role_lookup),
        patch("urllib.request.urlopen", lambda request, timeout=0: _HttpResponse(answer)),
    ):
        user = await verify_supabase_token("eyJ.supabase.jwt-de-teste")
    auth_module._token_cache.clear()
    return user, role_lookup


@pytest.mark.asyncio
async def test_user_metadata_is_admin_does_not_grant_admin_on_supabase_jwt():
    user, _ = await _verify_supabase_jwt(
        {"id": "uuid-9", "email": "invasor@example.com", "user_metadata": {"name": "Invasor", "is_admin": True}},
        profile_role="user",
    )
    assert user["id"] == "uuid-9"
    assert user["is_admin"] is False
    assert user["role"] == "user"


@pytest.mark.asyncio
async def test_admin_role_in_the_profile_still_grants_admin_on_supabase_jwt():
    """O papel gravado no perfil vale como no login e em _refresh_session_user."""
    user, role_lookup = await _verify_supabase_jwt(
        {"id": "uuid-7", "email": "dono@example.com", "user_metadata": {"name": "Dono"}},
        profile_role="admin",
    )
    role_lookup.assert_awaited_with("uuid-7")
    assert user["is_admin"] is True
    assert user["role"] == "admin"
