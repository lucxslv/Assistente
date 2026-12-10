"""Configuração e fixtures globais para os testes do Charlie Agent Runtime."""

import asyncio
import os
import shutil
import tempfile
from pathlib import Path
import pytest

# Dados de execução (ex.: lições do agente) vão para uma pasta temporária durante os testes,
# nunca para ~/.charlie nem para o repositório. Precisa vir antes dos imports do runtime.
os.environ.setdefault("CHARLIE_DATA_DIR", tempfile.mkdtemp(prefix="charlie_test_data_"))

# Os testes nunca usam o banco real do .env de quem roda (e assim rodam igual no CI,
# que não tem .env). Vazio antes do load_dotenv do config: ele não sobrescreve.
# Testes que precisam de banco de verdade usam CHARLIE_TEST_LIVE_DB=1.
if os.getenv("CHARLIE_TEST_LIVE_DB") != "1":
    os.environ["DATABASE_URL"] = ""

from brain.agent.runtime import AgentRuntime
from brain.agent.governance import permission_gate
from tests.torture.framework import global_safety_monitor


class _OfflineDDGS:
    """Substitui o cliente do DuckDuckGo nos testes com um resultado fixo."""

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def text(self, query, max_results=5):
        return [{"title": f"Resultado para {query}", "href": "https://example.com", "body": "Resumo de teste."}]


@pytest.fixture(autouse=True)
def setup_test_environment(monkeypatch):
    """Garante que variáveis de ambiente estejam isoladas e seguras para testes."""
    monkeypatch.setenv("CHARLIE_ENV", "test")
    monkeypatch.setenv("CHARLIE_AUTO_APPROVE", "0")
    monkeypatch.setenv("CHARLIE_RUNTIME_MODE", "device")
    permission_gate.clear()
    global_safety_monitor.reset()
    # Pesquisa web falsa: um teste não pode depender da internet nem do DuckDuckGo.
    import tools.web_search as web_search
    monkeypatch.setattr(web_search, "DDGS", _OfflineDDGS)
    yield
    permission_gate.clear()
    global_safety_monitor.reset()


@pytest.fixture
def temp_workspace():
    """Diretório temporário isolado para operações de arquivo."""
    tmp_dir = tempfile.mkdtemp(prefix="charlie_test_ws_")
    yield Path(tmp_dir)
    shutil.rmtree(tmp_dir, ignore_errors=True)


@pytest.fixture
def fresh_runtime():
    """Instância limpa e isolada do AgentRuntime."""
    rt = AgentRuntime()
    return rt
