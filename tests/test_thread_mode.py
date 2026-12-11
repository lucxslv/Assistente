"""Modo da conversa (Chat / Work): criação, listagem e troca de modo preservando a conversa."""

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.routes.auth import get_current_user

USER = {
    "id": "33333333-3333-3333-3333-333333333333",
    "email": "mode_user@charlie.ai",
    "name": "Mode User",
    "is_admin": False,
    "role": "user",
}


@pytest.fixture
def client():
    app.dependency_overrides[get_current_user] = lambda: USER
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def _find(threads, thread_id):
    return next(t for t in threads if t["id"] == thread_id)


def test_thread_defaults_to_chat_mode(client):
    r = client.post("/api/threads", json={"name": "Conversa padrão", "reuse_empty": False})
    assert r.status_code == 200
    assert r.json()["mode"] == "chat"

    listed = client.get("/api/threads").json()
    assert _find(listed, r.json()["id"])["mode"] == "chat"


def test_work_thread_is_typed_and_listed(client):
    r = client.post("/api/threads", json={"name": "Sessão Work", "mode": "work", "reuse_empty": False})
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "work"

    listed = client.get("/api/threads").json()
    assert _find(listed, body["id"])["mode"] == "work"


def test_switching_mode_keeps_the_same_thread(client):
    created = client.post("/api/threads", json={"name": "Levar para o Work", "reuse_empty": False}).json()

    r = client.patch(f"/api/threads/{created['id']}", json={"mode": "work"})
    assert r.status_code == 200
    assert r.json()["mode"] == "work"
    assert r.json()["id"] == created["id"]

    listed = client.get("/api/threads").json()
    item = _find(listed, created["id"])
    assert item["mode"] == "work"
    assert item["name"] == "Levar para o Work"


def test_rename_does_not_reset_mode(client):
    created = client.post("/api/threads", json={"name": "Work fixo", "mode": "work", "reuse_empty": False}).json()
    r = client.patch(f"/api/threads/{created['id']}", json={"name": "Work renomeado"})
    assert r.status_code == 200
    assert r.json()["mode"] == "work"


def test_invalid_mode_is_rejected(client):
    r = client.post("/api/threads", json={"name": "Modo inválido", "mode": "agent"})
    assert r.status_code == 422
