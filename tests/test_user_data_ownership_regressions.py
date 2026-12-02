"""Regressões de titularidade e associação dos dados aos usuários."""

import uuid
from unittest.mock import AsyncMock, MagicMock

import pytest

from api.routes.auth import current_user_email_var, current_user_id_var
from api.services.audit_service import get_audit_users_summary
from api.services.chat_persistence import (
    ensure_session_record,
    get_user_memory_facts,
    get_user_preferences_dict,
    save_user_memory_entry,
    save_user_preference_entry,
)
from memory.database import db as legacy_memory_db
from memory.retrieval.retriever import MemoryRetriever
from tools.registry import ToolRegistry


class _Scope:
    def __init__(self, conn):
        self.conn = conn

    async def __aenter__(self):
        return self.conn

    async def __aexit__(self, *args):
        return None


def _pool_for(conn):
    pool = MagicMock()
    pool.acquire.return_value = _Scope(conn)
    return pool


@pytest.mark.asyncio
async def test_audit_summary_loads_profile_display_name_and_account_state(monkeypatch):
    """O diretório admin não pode perder perfil, suspensão e cotas por coluna SQL inválida."""
    profile = {
        "user_id": "user-1",
        "user_email": "pessoa@example.com",
        "name": "Nome Completo",
        "username": "pessoa",
        "is_suspended": True,
        "suspended_reason": "Revisão",
        "created_at": None,
        "daily_token_limit": 12345,
        "daily_request_limit": 67,
        "monthly_cost_limit_usd": 8.5,
    }
    audit = {
        "user_id": "user-1",
        "user_email": "pessoa@example.com",
        "total_messages": 4,
        "total_sessions": 2,
        "total_cost_usd": 0.25,
        "total_tokens": 100,
        "total_prompt_tokens": 60,
        "total_completion_tokens": 40,
        "last_active": None,
        "ip_address": "127.0.0.1",
    }

    class Conn:
        async def fetch(self, query, *args):
            if "FROM auth.users" in query:
                if "p.name" in query:
                    raise RuntimeError("column p.name does not exist")
                return [profile]
            if "FROM audit_chat_logs" in query:
                return [audit]
            raise AssertionError(f"Query inesperada: {query}")

    import api.db as db_module

    monkeypatch.setattr(
        db_module,
        "get_or_init_db_pool",
        AsyncMock(return_value=_pool_for(Conn())),
    )

    users = await get_audit_users_summary()

    assert len(users) == 1
    assert users[0]["name"] == "Nome Completo"
    assert users[0]["username"] == "pessoa"
    assert users[0]["is_suspended"] is True
    assert users[0]["daily_token_limit"] == 12345
    assert users[0]["daily_request_limit"] == 67
    assert users[0]["monthly_cost_limit_usd"] == 8.5
    assert users[0]["total_messages"] == 4


@pytest.mark.asyncio
async def test_thread_uuid_owner_takes_precedence_over_conflicting_identifier():
    """Um userIdentifier coincidente não pode autorizar acesso ao Thread de outro UUID."""
    session_id = str(uuid.uuid4())
    owner_uuid = uuid.uuid4()
    intruder_uuid = uuid.uuid4()
    conn = AsyncMock()

    async def fetchrow(query, *args):
        if "FROM public.chat_sessions" in query:
            return None
        if 'FROM "Thread"' in query:
            return {
                "id": uuid.UUID(session_id),
                "name": "Conversa protegida",
                "userId": owner_uuid,
                "userIdentifier": "intruder@example.com",
            }
        return None

    conn.fetchrow.side_effect = fetchrow

    with pytest.raises(PermissionError):
        await ensure_session_record(
            _pool_for(conn),
            session_id=session_id,
            user_id=str(intruder_uuid),
            user_email="intruder@example.com",
            prompt="Tentativa de acesso",
        )


@pytest.mark.asyncio
async def test_memory_service_rejects_default_owner_before_touching_db():
    """Memória nova sem identidade real não pode ser gravada no tenant compartilhado default."""
    pool = MagicMock()
    pool.acquire.side_effect = AssertionError("O banco não deveria ser acessado")

    result = await save_user_memory_entry(
        pool,
        user_id="default",
        fact="O usuário mantém o projeto Charlie em Python",
        importance=0.95,
        confidence=0.95,
    )

    assert result == ""
    assert pool.acquire.call_count == 0


@pytest.mark.asyncio
async def test_preference_service_rejects_default_owner_before_touching_db():
    """Preferências também exigem um proprietário explícito."""
    pool = MagicMock()
    pool.acquire.side_effect = AssertionError("O banco não deveria ser acessado")

    result = await save_user_preference_entry(
        pool,
        user_id="default",
        key="tom",
        value="direto",
    )

    assert result == ""
    assert pool.acquire.call_count == 0


@pytest.mark.asyncio
async def test_memory_tool_does_not_report_success_without_authenticated_user(monkeypatch):
    """Sem usuário autenticado, a tool falha honestamente e não chama nenhum fallback."""
    import api.db as db_module

    monkeypatch.setattr(db_module, "get_or_init_db_pool", AsyncMock(return_value=None))
    add_memory = MagicMock()
    monkeypatch.setattr("tools.registry.db.add_memory", add_memory)
    current_user_id_var.set("default")

    result = await ToolRegistry()._wrap_save_user_memory(
        "O usuário mantém o projeto Charlie em Python"
    )

    assert result.startswith("Erro:")
    assert "autenticado" in result
    assert "sucesso" not in result.lower()
    add_memory.assert_not_called()


@pytest.mark.asyncio
async def test_memory_tool_does_not_report_success_when_all_persistence_fails(monkeypatch):
    """Falha dos dois caminhos de persistência deve chegar ao modelo como erro."""
    import api.db as db_module

    monkeypatch.setattr(db_module, "get_or_init_db_pool", AsyncMock(return_value=None))
    monkeypatch.setattr(
        "tools.registry.db.add_memory",
        MagicMock(return_value={"action": "error", "error": "database_unavailable"}),
    )
    current_user_id_var.set("user-valid-123")

    result = await ToolRegistry()._wrap_save_user_memory(
        "O usuário mantém o projeto Charlie em Python"
    )

    assert result.startswith("Erro:")
    assert "sucesso" not in result.lower()


@pytest.mark.asyncio
async def test_memory_tools_pass_authenticated_email_to_persistence(monkeypatch):
    import api.db as db_module
    import api.services.chat_persistence as persistence

    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    pool = MagicMock()
    save_memory = AsyncMock(return_value="memory-id")
    save_preference = AsyncMock(return_value="preference-id")
    monkeypatch.setattr(db_module, "get_or_init_db_pool", AsyncMock(return_value=pool))
    monkeypatch.setattr(persistence, "save_user_memory_entry", save_memory)
    monkeypatch.setattr(persistence, "save_user_preference_entry", save_preference)
    id_token = current_user_id_var.set(user_id)
    email_token = current_user_email_var.set(email)

    try:
        registry = ToolRegistry()
        memory_result = await registry._wrap_save_user_memory(
            "O usuário prefere respostas diretas"
        )
        preference_result = await registry._wrap_save_user_preference("tom", "direto")
    finally:
        current_user_id_var.reset(id_token)
        current_user_email_var.reset(email_token)

    assert "sucesso" in memory_result.lower()
    assert "sucesso" in preference_result.lower()
    assert save_memory.await_args.kwargs["user_email"] == email.lower()
    assert save_preference.await_args.kwargs["user_email"] == email.lower()


@pytest.mark.asyncio
async def test_settings_preference_persistence_uses_memory_database_api(monkeypatch):
    from types import SimpleNamespace
    from api.routes import settings as settings_routes

    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    config = SimpleNamespace(
        assistant_name="Charlie",
        llm_provider="gemini",
        gemini_model="gemini-test",
        groq_llm_model="groq-test",
        tts_provider="edge",
        tts_voice="voice",
        stt_provider="groq",
        wake_word="Charlie",
        wake_word_enabled=True,
        home_assistant_url="",
        home_assistant_token="",
    )
    save_preference = MagicMock(return_value=True)
    monkeypatch.setattr(settings_routes, "config", config)
    monkeypatch.setattr(settings_routes, "_save_persisted_settings", lambda _updates: {})
    monkeypatch.setattr(settings_routes.db, "set_preference", save_preference)

    await settings_routes.update_settings(
        settings_routes.SettingsUpdate(assistant_name="Charlie updated"),
        user={"id": user_id, "email": email},
    )

    save_preference.assert_called_once_with(
        "setting_assistant_name",
        "Charlie updated",
        user_id=user_id,
        user_email=email,
    )


def test_legacy_memory_write_rejects_default_owner_before_connection(monkeypatch):
    """O fallback síncrono não pode contornar a regra e recriar dados em default."""
    get_connection = MagicMock()
    monkeypatch.setattr(legacy_memory_db, "_get_connection", get_connection)

    result = legacy_memory_db.add_or_reinforce_memory(
        content="Fato duradouro sem proprietário",
        user_id="default",
    )

    assert result["action"] == "error"
    assert result["error"] == "user_id_required"
    get_connection.assert_not_called()


def test_legacy_memory_search_matches_email_alias_case_insensitively(monkeypatch):
    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    row = (
        uuid.uuid4(),
        "Memória legada",
        "fact",
        0.9,
        "semantic_fact",
        0.9,
        0.8,
        {},
        None,
    )

    class Cursor:
        def __init__(self):
            self.queries = []
            self.last_params = None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def execute(self, query, params):
            self.queries.append((query, params))
            self.last_params = params

        def fetchall(self):
            return [row] if self.last_params[1] == email.lower() else []

    class Connection:
        def __init__(self):
            self.cursor_instance = Cursor()

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def cursor(self):
            return self.cursor_instance

    connection = Connection()
    monkeypatch.setattr(legacy_memory_db, "_get_connection", lambda: connection)
    monkeypatch.setattr("memory.database.generate_embedding", lambda _query: [0.1] * 768)

    matches = legacy_memory_db.search_memories(
        "projeto", user_id=user_id, user_email=email
    )

    assert matches[0]["content"] == "Memória legada"
    query, params = connection.cursor_instance.queries[1]
    assert "LOWER(user_id) = LOWER(%s)" in query
    assert params[1] == email.lower()


def test_memory_clear_rejects_default_owner_before_connection(monkeypatch):
    get_connection = MagicMock(side_effect=AssertionError("shared tenant must not be deleted"))
    monkeypatch.setattr(legacy_memory_db, "_get_connection", get_connection)

    legacy_memory_db.clear_all_memories(user_id="default")

    get_connection.assert_not_called()


@pytest.mark.asyncio
async def test_memory_and_preferences_load_legacy_email_alias_for_authenticated_uuid():
    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    conn = AsyncMock()
    conn.fetch.side_effect = [
        [{"content": "Memória legada"}],
        [{"key": "tom", "value": "direto"}],
    ]
    pool = _pool_for(conn)

    facts = await get_user_memory_facts(pool, user_id, user_email=email)
    preferences = await get_user_preferences_dict(pool, user_id, user_email=email)

    assert facts == ["Memória legada"]
    assert preferences == {"tom": "direto"}
    assert conn.fetch.await_args_list[0].args[1] == [user_id, email.lower()]
    assert conn.fetch.await_args_list[1].args[1] == [user_id, email.lower()]


@pytest.mark.asyncio
async def test_memory_write_reinforces_and_migrates_legacy_email_record(monkeypatch):
    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    conn = AsyncMock()
    conn.fetchrow.return_value = {
        "id": uuid.uuid4(),
        "confidence": 0.8,
        "importance": 0.8,
        "metadata": {},
        "content": "O usuário prefere respostas diretas",
    }
    monkeypatch.setattr("memory.embeddings.generate_embedding", lambda _text: [0.1] * 768)

    memory_id = await save_user_memory_entry(
        _pool_for(conn),
        user_id=user_id,
        user_email=email,
        fact="O usuário prefere respostas diretas",
        importance=0.9,
        confidence=0.9,
    )

    assert memory_id == str(conn.fetchrow.return_value["id"])
    assert conn.fetchrow.await_args.args[1] == [user_id, email.lower()]
    assert "SET user_id = $1" in conn.execute.await_args.args[0]
    assert conn.execute.await_args.args[1] == user_id


@pytest.mark.asyncio
async def test_preference_write_migrates_legacy_email_record():
    user_id = str(uuid.uuid4())
    email = "Person@example.com"
    conn = AsyncMock()

    saved_id = await save_user_preference_entry(
        _pool_for(conn), user_id=user_id, user_email=email, key="tone", value="direct"
    )

    assert saved_id
    migration_query, *migration_args = conn.execute.await_args_list[0].args
    assert "LOWER(user_id) = $2" in migration_query
    assert migration_args[0:2] == [user_id, email.lower()]


@pytest.mark.asyncio
async def test_memory_retrieval_rejects_default_owner_without_database_access(monkeypatch):
    get_facts = MagicMock(side_effect=AssertionError("shared default tenant must not be queried"))
    get_preferences = MagicMock(side_effect=AssertionError("shared default tenant must not be queried"))
    search = MagicMock(side_effect=AssertionError("shared default tenant must not be queried"))
    monkeypatch.setattr(legacy_memory_db, "get_all_facts", get_facts)
    monkeypatch.setattr(legacy_memory_db, "get_all_preferences", get_preferences)
    monkeypatch.setattr(legacy_memory_db, "search_memories", search)
    id_token = current_user_id_var.set("default")
    email_token = current_user_email_var.set("")

    try:
        result = MemoryRetriever().get_summary_context(query="projeto", user_id="default")
    finally:
        current_user_id_var.reset(id_token)
        current_user_email_var.reset(email_token)

    assert "Nenhuma memória" in result
    get_facts.assert_not_called()
    get_preferences.assert_not_called()
    search.assert_not_called()


def test_memory_retriever_uses_email_only_for_matching_authenticated_uuid(monkeypatch):
    user_id = str(uuid.uuid4())
    email = "person@example.com"
    get_preferences = MagicMock(return_value={})
    search = MagicMock(return_value=[])
    get_facts = MagicMock(return_value=[])
    monkeypatch.setattr(legacy_memory_db, "get_all_preferences", get_preferences)
    monkeypatch.setattr(legacy_memory_db, "search_memories", search)
    monkeypatch.setattr(legacy_memory_db, "get_all_facts", get_facts)
    id_token = current_user_id_var.set(user_id)
    email_token = current_user_email_var.set(email)

    try:
        MemoryRetriever().get_summary_context(query="projeto", user_id=user_id)
    finally:
        current_user_id_var.reset(id_token)
        current_user_email_var.reset(email_token)

    assert get_preferences.call_args.kwargs == {"user_id": user_id, "user_email": email}
    assert search.call_args.kwargs == {
        "limit": 7,
        "threshold": 0.35,
        "user_id": user_id,
        "user_email": email,
    }
    assert get_facts.call_args.kwargs == {"user_id": user_id, "user_email": email}


def test_memory_retriever_does_not_pair_authenticated_email_with_another_uuid(monkeypatch):
    authenticated_id = str(uuid.uuid4())
    requested_id = str(uuid.uuid4())
    get_preferences = MagicMock(return_value={})
    search = MagicMock(return_value=[])
    get_facts = MagicMock(return_value=[])
    monkeypatch.setattr(legacy_memory_db, "get_all_preferences", get_preferences)
    monkeypatch.setattr(legacy_memory_db, "search_memories", search)
    monkeypatch.setattr(legacy_memory_db, "get_all_facts", get_facts)
    id_token = current_user_id_var.set(authenticated_id)
    email_token = current_user_email_var.set("person@example.com")

    try:
        MemoryRetriever().get_summary_context(
            query="projeto",
            user_id=requested_id,
            user_email="person@example.com",
        )
    finally:
        current_user_id_var.reset(id_token)
        current_user_email_var.reset(email_token)

    assert get_preferences.call_args.kwargs == {"user_id": requested_id}
    assert search.call_args.kwargs == {
        "limit": 7,
        "threshold": 0.35,
        "user_id": requested_id,
    }
