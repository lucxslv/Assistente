"""Diagnóstico do ambiente (doctor) e visibilidade do plano reserva do agente."""

import asyncio
import dataclasses
import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

import core.doctor as doctor
from api.main import app
from api.routes.auth import get_current_user
from brain.agent.planner import AgentPlanner
from brain.agent.runtime import AgentRuntime
from brain.agent.task_graph import TaskGraph, TaskNode


def _with_config(monkeypatch, **changes):
    monkeypatch.setattr(doctor, "config", dataclasses.replace(doctor.config, **changes))


def test_report_says_which_keys_exist_without_leaking_them(monkeypatch):
    _with_config(monkeypatch, llm_provider="openai", openai_api_key="sk-segredo-123", gemini_api_key="")

    report = doctor.collect_environment()

    assert report["llm"]["keys_present"]["openai"] is True
    assert report["llm"]["keys_present"]["gemini"] is False
    assert "sk-segredo-123" not in json.dumps(report, default=str)


def test_missing_key_for_selected_provider_is_an_error(monkeypatch):
    _with_config(monkeypatch, llm_provider="gemini", gemini_api_key="")

    codes = {w["code"]: w["level"] for w in doctor.collect_environment()["warnings"]}

    assert codes.get("llm_key_missing") == "error"


def test_provider_without_router_models_is_flagged(monkeypatch):
    _with_config(monkeypatch, llm_provider="ollama")

    codes = {w["code"] for w in doctor.collect_environment()["warnings"]}

    assert "router_model_unmapped" in codes


def test_folder_that_disagrees_with_windows_is_an_error(monkeypatch, tmp_path):
    real = tmp_path / "PastaRealDoWindows"
    real.mkdir()
    monkeypatch.setattr(doctor, "known_folder", lambda name: real if name == "documents" else None)

    report = doctor.collect_environment(include_folders=True)

    assert report["folders"]["documents"]["matches_windows"] is False
    assert any(w["code"] == "folder_mismatch" for w in report["warnings"])


def test_folders_matching_windows_are_ok(monkeypatch):
    from tools.file_explorer import resolve_friendly_path

    resolved = resolve_friendly_path("Documentos")
    monkeypatch.setattr(doctor, "known_folder", lambda name: resolved if name == "documents" else None)

    report = doctor.collect_environment(include_folders=True)

    assert report["folders"]["documents"]["matches_windows"] is True
    assert not any(w["code"] == "folder_mismatch" for w in report["warnings"])


def test_fingerprint_is_stable_and_tracks_behavior_changes(monkeypatch):
    _with_config(monkeypatch, llm_provider="gemini", gemini_api_key="x")
    first = doctor.collect_environment()["fingerprint"]
    assert doctor.collect_environment()["fingerprint"] == first

    _with_config(monkeypatch, llm_provider="openai", openai_api_key="x")
    assert doctor.collect_environment()["fingerprint"] != first
    # Sem caminhos no fingerprint: ele é só um hash curto.
    assert len(first) == 12 and str(Path.home()) not in first


def test_doctor_endpoint_requires_login():
    client = TestClient(app)
    assert client.get("/api/system/doctor").status_code == 401


def test_doctor_endpoint_returns_report_for_logged_user():
    app.dependency_overrides[get_current_user] = lambda: {"id": "u1", "email": "u1@example.com"}
    try:
        res = TestClient(app).get("/api/system/doctor")
    finally:
        app.dependency_overrides.pop(get_current_user, None)

    assert res.status_code == 200
    body = res.json()
    assert {"fingerprint", "llm", "runtime", "warnings"} <= body.keys()


class _FakePipeline:
    response = None

    def __init__(self):
        self.llm = type("LLM", (), {})()
        self.llm.generate = AsyncMock(side_effect=self._generate)

    async def _generate(self, prompt, system_instruction=None, temperature=None):
        value = type(self).response
        if isinstance(value, Exception):
            raise value
        return type("Resp", (), {"content": value})()


@pytest.mark.asyncio
async def test_planner_marks_plan_as_fallback_when_llm_fails(monkeypatch):
    import core.pipeline

    _FakePipeline.response = RuntimeError("rate limit")
    monkeypatch.setattr(core.pipeline, "AssistantPipeline", _FakePipeline)

    graph = await AgentPlanner.create_plan("crie uma pasta chamada relatorios")

    assert graph.plan_source == "deterministic_fallback"
    assert "rate limit" in graph.plan_fallback_reason
    assert graph.parsed_goal["source"] == "deterministic_fallback"
    assert graph.to_dict()["planSource"] == "deterministic_fallback"


@pytest.mark.asyncio
async def test_invalid_llm_task_does_not_mix_with_fallback_plan(monkeypatch):
    import core.pipeline

    plan = {"tasks": [
        {"id": "llm_ok", "title": "Tarefa boa", "tool": "list_directory", "arguments": {}},
        {"title": "Tarefa sem id"},
    ]}
    _FakePipeline.response = json.dumps(plan)
    monkeypatch.setattr(core.pipeline, "AssistantPipeline", _FakePipeline)

    graph = await AgentPlanner.create_plan("crie uma pasta chamada relatorios")

    assert graph.plan_source == "deterministic_fallback"
    assert "llm_ok" not in graph.nodes


@pytest.mark.asyncio
async def test_planner_marks_llm_plan_as_llm(monkeypatch):
    import core.pipeline

    plan = {"tasks": [{"id": "t1", "title": "Listar", "tool": "list_directory", "arguments": {"path": "Downloads"}}]}
    _FakePipeline.response = json.dumps(plan)
    monkeypatch.setattr(core.pipeline, "AssistantPipeline", _FakePipeline)

    graph = await AgentPlanner.create_plan("liste meus downloads")

    assert graph.plan_source == "llm"
    assert list(graph.nodes) == ["t1"]


@pytest.mark.asyncio
async def test_runtime_announces_environment_and_plan_fallback(monkeypatch):
    graph = TaskGraph(goal="meta")
    graph.add_task(TaskNode(id="t1", title="x"))
    graph.parsed_goal = {"intent": "meta", "source": "deterministic_fallback", "fallback_reason": "sem chave"}
    graph.plan_source = "deterministic_fallback"
    graph.plan_fallback_reason = "sem chave"
    monkeypatch.setattr(AgentPlanner, "create_plan", AsyncMock(return_value=graph))
    monkeypatch.setattr(AgentRuntime, "_execution_loop", AsyncMock())

    runtime = AgentRuntime()
    events: asyncio.Queue = asyncio.Queue()
    runtime.register_listener(events)
    await runtime.start_session("meta", user_id="u1")
    await asyncio.sleep(0)

    seen = {}
    while not events.empty():
        ev = events.get_nowait()
        seen[ev["type"]] = ev["data"]

    assert seen["agent.started"]["environment"]["fingerprint"]
    assert seen["agent.plan_fallback"]["reason"] == "sem chave"
    assert "plano reserva" in seen["agent.plan_fallback"]["message"]


def test_empty_database_url_fails_fast_instead_of_trying_localhost(monkeypatch):
    """psycopg.connect("") tentaria localhost:5432 e travaria em máquinas sem Postgres."""
    import psycopg
    from api.db import DatabaseNotConfigured, open_sync_connection

    def _should_not_connect(*args, **kwargs):
        raise AssertionError("não deveria tentar conectar sem DATABASE_URL")

    monkeypatch.setattr(psycopg, "connect", _should_not_connect)
    with pytest.raises(DatabaseNotConfigured):
        open_sync_connection("")


def test_music_tools_answer_honestly_without_vlc(monkeypatch):
    """Sem VLC (como no runner do CI), o player avisa em vez de quebrar."""
    from tools.media_player import VLC_UNAVAILABLE, media_manager

    monkeypatch.setattr(media_manager, "player", None)
    media_manager.set_ducking(True)  # não pode lançar AttributeError
    media_manager.set_ducking(False)

    assert media_manager.pause() == VLC_UNAVAILABLE
    assert media_manager.set_volume(40) == VLC_UNAVAILABLE
    assert asyncio.run(media_manager.play("qualquer")) == VLC_UNAVAILABLE

    monkeypatch.setattr(doctor, "_media_info", lambda: {"vlc": False})
    codes = {w["code"] for w in doctor.collect_environment(include_folders=False)["warnings"]}
    assert "vlc_missing" in codes
