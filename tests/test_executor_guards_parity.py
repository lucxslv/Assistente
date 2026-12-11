"""E0: o executor do Desktop (Rust) e o motor Python aplicam as mesmas proteções.

Os testes do lado Rust estão em desktop/src-tauri/src/guards.rs e rodam no CI
(workflow Desktop Rust). Aqui ficam o lado Python e a checagem de que as listas batem.
"""

import re
from pathlib import Path

import pytest

from tools.file_explorer import SENSITIVE_DIRS, SENSITIVE_PATTERNS, is_blocked_path
from tools.system_control import validate_system_command

ROOT = Path(__file__).resolve().parents[1]
GUARDS = (ROOT / "desktop/src-tauri/src/guards.rs").read_text(encoding="utf-8")


def _rust_list(const_name: str) -> set[str]:
    block = re.search(rf"const {const_name}: &\[&str\] = &\[(.*?)\];", GUARDS, re.S)
    assert block, const_name
    return set(re.findall(r'"([^"]+)"', block.group(1)))


def test_rust_and_python_protect_the_same_names_and_folders():
    assert _rust_list("SENSITIVE_NAME_PATTERNS") == set(SENSITIVE_PATTERNS)
    assert _rust_list("SENSITIVE_DIRS") == SENSITIVE_DIRS


@pytest.mark.parametrize("path", [
    "C:/Users/a/.ssh/config",
    "C:/Users/a/.aws/config",
    "C:/Users/a/projeto/.git/HEAD",
    "C:/Users/a/.ssh/id_rsa",
    "C:/Users/a/.gnupg",
    "C:/Users/a/.aws",
])
def test_python_blocks_everything_inside_sensitive_folders(path):
    blocked, _ = is_blocked_path(Path(path))
    assert blocked


def test_python_still_allows_normal_files():
    blocked, _ = is_blocked_path(Path("C:/Users/a/Documents/relatorio.md"))
    assert not blocked


@pytest.mark.parametrize("cmd", [
    "rmdir /s /q C:\\", "format C: /y", "Remove-Item -Path C:\\ -Recurse -Force",
    "rm -rf C:/Users", "Stop-Computer -Force", "diskpart", "vssadmin delete shadows /all",
])
def test_rust_rule_set_covers_python_blocked_examples(cmd):
    """Os exemplos bloqueados no Python também estão nos testes do Rust."""
    assert validate_system_command(cmd)[0] is False
    assert cmd.replace("\\", "\\\\") in GUARDS


def test_power_actions_match_the_registry_contract():
    lib = (ROOT / "desktop/src-tauri/src/lib.rs").read_text(encoding="utf-8")
    for action in ("lock", "sleep", "shutdown", "restart"):
        assert f'"{action}" =>' in lib
    executor = (ROOT / "desktop/src/services/deviceExecutor.ts").read_text(encoding="utf-8")
    assert '"system_power_action_native"' in executor
    assert 'name === "system_power_action") {' in executor


def test_python_log_tail_keeps_only_the_requested_lines(tmp_path, monkeypatch):
    import tools.background_process as bp

    monkeypatch.setattr(bp, "LOGS_DIR", tmp_path)
    (tmp_path / "proc_teste01.log").write_text("".join(f"linha {i}\n" for i in range(1, 5001)), encoding="utf-8")
    out = bp.get_background_process_logs("proc_teste01", max_lines=3)
    assert out.endswith("linha 4998\nlinha 4999\nlinha 5000\n")
    assert "linha 4997" not in out


def test_desktop_log_tail_reads_from_the_end():
    source = (ROOT / "desktop/src-tauri/src/background.rs").read_text(encoding="utf-8")
    assert "fn tail_lines(" in source and "SeekFrom::Start(pos)" in source
    assert "TAIL_MAX_BYTES" in source
    assert "std::fs::read(path)" not in source  # o log inteiro não vai mais para a memória
