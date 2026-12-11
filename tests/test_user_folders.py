"""E2: resolvedor de pastas único (shared/tools/user-folders.json).

O motor Python e o executor do Desktop (Rust, folders.rs) leem as mesmas regras e
rodam os mesmos casos (shared/tools/user-folders.test-cases.json); as pastas reais vêm
das Known Folders do Windows.
"""

import json
import os
import platform
from pathlib import Path

import pytest

from tools.user_folders import RULES_PATH, known_user_folder, load_rules, resolve_user_path

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "shared/tools/user-folders.test-cases.json").read_text(encoding="utf-8"))["cases"]

windows_only = pytest.mark.skipif(platform.system() != "Windows", reason="caminhos e Known Folders do Windows")


def _expected(case):
    if "path" in case:
        return Path(case["path"])
    rest = [s for s in case["rest"].split("/") if s]
    return known_user_folder(case["folder"]).joinpath(*rest)


@windows_only
@pytest.mark.parametrize("case", CASES, ids=lambda c: repr(c["input"]))
def test_shared_cases(case):
    assert resolve_user_path(case["input"]) == _expected(case)


@windows_only
def test_folders_come_from_windows_known_folders():
    from core.known_folders import known_folder

    for key in ("desktop", "documents", "downloads", "pictures", "music", "videos", "profile"):
        assert known_user_folder(key) == known_folder(key), key


def _fake(key):
    return Path("C:/Fake") / key


def test_relative_prefers_existing_then_new_on_desktop():
    exists = lambda p: p == Path("C:/Fake/downloads/projeto")  # noqa: E731
    assert resolve_user_path("projeto", folder=_fake, exists=exists) == Path("C:/Fake/downloads/projeto")
    assert resolve_user_path("novo/sub", folder=_fake, exists=lambda p: False) == Path("C:/Fake/desktop/novo/sub")


def test_relative_never_uses_the_backend_process_folder(tmp_path, monkeypatch):
    """Antes, 'tools' resolvia para a pasta do repositório se o backend rodasse nela."""
    (tmp_path / "tools").mkdir()
    monkeypatch.chdir(tmp_path)
    resolved = resolve_user_path("tools", folder=_fake, exists=lambda p: False)
    assert resolved == Path("C:/Fake/desktop/tools")


def test_empty_path_is_documents_on_both_sides():
    assert load_rules()["empty_path"] == "documents"
    assert resolve_user_path("", folder=_fake) == Path("C:/Fake/documents")


def test_accented_natural_prefix():
    assert resolve_user_path("Diretório do Documentos/x", folder=_fake) == Path("C:/Fake/documents/x")


def test_rules_reference_only_known_folder_keys():
    rules = load_rules()
    keys = set(rules["aliases"])
    assert keys == {"desktop", "documents", "downloads", "pictures", "music", "videos", "profile"}
    aliases = [a for group in rules["aliases"].values() for a in group]
    assert len(aliases) == len(set(a.lower() for a in aliases)), "alias repetido entre pastas"


def test_rust_reads_the_same_rules_and_cases():
    folders_rs = (ROOT / "desktop/src-tauri/src/folders.rs").read_text(encoding="utf-8")
    assert 'include_str!("../../../shared/tools/user-folders.json")' in folders_rs
    assert 'include_str!("../../../shared/tools/user-folders.test-cases.json")' in folders_rs
    lib = (ROOT / "desktop/src-tauri/src/lib.rs").read_text(encoding="utf-8")
    assert "folders::resolve_user_path(input_path)" in lib
    assert RULES_PATH == ROOT / "shared/tools/user-folders.json"


def test_python_file_tools_use_the_shared_resolver():
    from tools.file_explorer import resolve_friendly_path

    assert resolve_friendly_path("Documentos/x") == resolve_user_path("Documentos/x")
