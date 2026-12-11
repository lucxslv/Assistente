"""Diagnóstico do ambiente do Charlie ("doctor").

Responde à pergunta "por que funciona na minha máquina e não na outra?": reúne tudo o
que muda o comportamento do assistente de uma máquina para outra (provedor e modelo de
LLM efetivos, chaves presentes, modo de runtime, idioma e codepages do Windows, pastas
do usuário, PowerShell, versão do código e das dependências) e aponta o que diverge.

`fingerprint` resume os campos que mudam o comportamento, sem caminhos nem nomes de
usuário: duas máquinas com o mesmo fingerprint deveriam se comportar igual.

Uso:  uv run python -m core.doctor            (relatório legível)
      uv run python -m core.doctor --json     (JSON, para colar em issue/comparar)
      uv run python -m core.doctor --probe    (inclui teste do PowerShell, ~1s)
"""

from __future__ import annotations

import hashlib
import json
import locale
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

from config import BASE_DIR, config
from core.known_folders import known_folder

# Provedores que o router sabe mapear para modelos próprios em cada rota.
_ROUTER_MAPPED_PROVIDERS = ("gemini", "openai", "groq")
_PROVIDER_KEY_ATTR = {
    "openai": "openai_api_key",
    "gemini": "gemini_api_key",
    "groq": "groq_api_key",
    "openrouter": "openrouter_api_key",
    "ollama": None,  # local, sem chave
}
_PROVIDER_MODEL_ATTR = {
    "openai": "openai_model",
    "gemini": "gemini_model",
    "groq": "groq_llm_model",
    "openrouter": "openrouter_model",
    "ollama": "ollama_model",
}
# Pastas que o planner e as ferramentas usam por nome amigável.
_FOLDER_ALIASES = {
    "documents": "Documentos",
    "desktop": "Desktop",
    "downloads": "Downloads",
    "pictures": "Imagens",
}


def _short_hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


def _code_version() -> dict[str, Any]:
    commit = os.getenv("VERCEL_GIT_COMMIT_SHA", "")[:12] or None
    if not commit:
        try:
            out = subprocess.run(
                ["git", "rev-parse", "--short=12", "HEAD"],
                cwd=BASE_DIR, capture_output=True, text=True, timeout=3,
            )
            commit = out.stdout.strip() or None
        except Exception:
            commit = None
    lock = BASE_DIR / "uv.lock"
    return {
        "commit": commit,
        "python": platform.python_version(),
        "uv_lock": _short_hash(lock.read_bytes()) if lock.exists() else None,
    }


def _windows_locale() -> dict[str, Any]:
    info: dict[str, Any] = {
        "python_locale": locale.getlocale()[0],
        "preferred_encoding": locale.getpreferredencoding(False),
        "ui_language": None,
        "ansi_codepage": None,
        "oem_codepage": None,
    }
    if platform.system() != "Windows":
        return info
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        lang_id = kernel32.GetUserDefaultUILanguage()
        info["ui_language"] = locale.windows_locale.get(lang_id, hex(lang_id))
        info["ansi_codepage"] = kernel32.GetACP()
        info["oem_codepage"] = kernel32.GetOEMCP()
    except Exception:
        pass
    return info


def _llm_info() -> dict[str, Any]:
    from brain.router.router import LLMRouter

    provider = (config.llm_provider or "").lower()
    keys = {
        name: (bool(getattr(config, attr, "")) if attr else True)
        for name, attr in _PROVIDER_KEY_ATTR.items()
    }
    model_attr = _PROVIDER_MODEL_ATTR.get(provider)
    router = LLMRouter()
    upper = provider.upper()
    route_models = None
    if provider in _ROUTER_MAPPED_PROVIDERS:
        route_models = {
            "fast": getattr(router, f"FAST_{upper}_MODEL", None),
            "reasoning": getattr(router, f"REASONING_{upper}_MODEL", None),
        }
    try:
        decision = router.route("oi", preferred_provider=provider)
        fallback_chain = [f"{p}:{m}" for p, m in router.get_fallback_chain(decision)]
    except Exception as exc:  # provedor inválido etc.
        fallback_chain = [f"erro: {exc}"]
    return {
        "provider": provider,
        "configured_model": getattr(config, model_attr, None) if model_attr else None,
        "route_models": route_models,
        "keys_present": keys,
        "fallback_chain": fallback_chain,
    }


def _device_executor_mode() -> str:
    from core.execution.transport import device_executor_mode

    return device_executor_mode()


def _runtime_info() -> dict[str, Any]:
    return {
        "mode": config.runtime_mode,
        "platform": f"{platform.system()} {platform.release()} ({platform.machine()})",
        "os_version": platform.version(),
        "cloud_markers": [v for v in ("VERCEL", "AWS_LAMBDA_FUNCTION_NAME") if os.getenv(v)],
        "charlie_env": os.getenv("CHARLIE_ENV"),
        "charlie_runtime_mode": os.getenv("CHARLIE_RUNTIME_MODE"),
        "auto_approve": os.getenv("CHARLIE_AUTO_APPROVE") == "1",
        "device_executor": _device_executor_mode(),
        "dotenv_present": (BASE_DIR / ".env").exists(),
    }


def _folders_info() -> dict[str, Any]:
    from tools.file_explorer import resolve_friendly_path

    folders: dict[str, Any] = {}
    for key, alias in _FOLDER_ALIASES.items():
        resolved = resolve_friendly_path(alias)
        real = known_folder(key)
        folders[key] = {
            "alias": alias,
            "resolved": str(resolved),
            "resolved_exists": resolved.exists(),
            "windows_known_folder": str(real) if real else None,
            "matches_windows": (real is None) or _same_path(resolved, real),
        }
    default = resolve_friendly_path("")
    folders["_default_for_empty_path"] = str(default)
    home = Path.home()
    folders["_onedrive_env"] = bool(os.getenv("OneDrive"))
    folders["_onedrive_dir_exists"] = (home / "OneDrive").exists()
    return folders


def _same_path(a: Path, b: Path) -> bool:
    try:
        return os.path.normcase(str(a.resolve())) == os.path.normcase(str(b.resolve()))
    except Exception:
        return os.path.normcase(str(a)) == os.path.normcase(str(b))


def _data_info() -> dict[str, Any]:
    from brain.agent.experience_memory import EXPERIENCE_FILE

    lessons = None
    if EXPERIENCE_FILE.exists():
        try:
            data = json.loads(EXPERIENCE_FILE.read_text(encoding="utf-8"))
            lessons = len(data) if isinstance(data, list) else len(data.get("lessons", []))
        except Exception:
            lessons = "ilegível"
    return {
        "data_dir_env": os.getenv("CHARLIE_DATA_DIR"),
        "experience_file": str(EXPERIENCE_FILE),
        "experience_lessons": lessons,
    }


def _media_info() -> dict[str, Any]:
    """Dependências nativas que mudam de máquina para máquina (instaladas fora do Python)."""
    try:
        from tools.media_player import audio_backend_problem

        problem = audio_backend_problem()
    except Exception as exc:
        problem = str(exc)
    return {"audio_output": problem is None, "audio_problem": problem}


def _probe_powershell() -> dict[str, Any]:
    exe = shutil.which("powershell.exe") or shutil.which("powershell")
    result: dict[str, Any] = {"powershell": exe, "pwsh": shutil.which("pwsh")}
    if not exe:
        return result
    script = (
        "$PSVersionTable.PSVersion.ToString();"
        "[Console]::OutputEncoding.CodePage;"
        "(Get-Culture).Name;"
        "(Get-UICulture).Name;"
        "$ExecutionContext.SessionState.LanguageMode"
    )
    try:
        out = subprocess.run(
            [exe, "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True, timeout=20,
        )
        lines = out.stdout.decode("utf-8", errors="replace").splitlines()
        keys = ("version", "output_codepage", "culture", "ui_culture", "language_mode")
        result.update({k: (lines[i].strip() if i < len(lines) else None) for i, k in enumerate(keys)})
        if out.returncode != 0:
            result["error"] = out.stderr.decode("utf-8", errors="replace")[:300]
    except Exception as exc:
        result["error"] = str(exc)
    return result


def _warnings(report: dict[str, Any]) -> list[dict[str, str]]:
    warnings: list[dict[str, str]] = []

    def add(level: str, code: str, message: str) -> None:
        warnings.append({"level": level, "code": code, "message": message})

    llm = report["llm"]
    provider = llm["provider"]
    if provider not in _PROVIDER_KEY_ATTR:
        add("error", "llm_provider_unknown", f"LLM_PROVIDER='{provider}' não é um provedor conhecido.")
    elif not llm["keys_present"].get(provider):
        add("error", "llm_key_missing",
            f"LLM_PROVIDER={provider}, mas a chave desse provedor não está configurada: toda chamada ao LLM falha ou cai no fallback.")
    if provider in _PROVIDER_KEY_ATTR and provider not in _ROUTER_MAPPED_PROVIDERS:
        add("warning", "router_model_unmapped",
            f"O router não tem modelos para '{provider}' e usa o modelo do Gemini ({config.gemini_model}) com ele.")
    others = [p for p, ok in llm["keys_present"].items() if ok and p not in (provider, "ollama")]
    if not others:
        add("warning", "no_fallback_provider",
            "Só um provedor tem chave: se ele falhar, não há para onde cair.")

    runtime = report["runtime"]
    if runtime["mode"] == "cloud" and not runtime["cloud_markers"]:
        add("warning", "runtime_cloud_locally",
            "O runtime está em modo nuvem nesta máquina: ferramentas do PC (arquivos, comandos) não rodam aqui.")
    if not runtime["dotenv_present"] and not runtime["cloud_markers"]:
        add("warning", "dotenv_missing", "Não há .env na raiz do projeto: valem só as variáveis do sistema e os padrões.")
    if not runtime["cloud_markers"] and not os.getenv("DATABASE_URL", getattr(config, "database_url", "")):
        add("warning", "database_missing",
            "Sem DATABASE_URL: as sessões de login ficam no banco, então um login feito pela nuvem "
            "não vale neste motor local e o app pede login de novo ao alternar entre os dois.")
        if runtime["mode"] == "device" and runtime.get("device_executor") != "local":
            add("warning", "device_executor_python",
                "Sem DATABASE_URL o motor local não tem a fila: as ações no PC rodam pelas funções "
                "Python, não pelo Charlie Desktop como nas outras máquinas.")

    loc = report["locale"]
    if loc.get("oem_codepage") and loc["oem_codepage"] != 65001:
        add("warning", "oem_codepage",
            f"Codepage OEM {loc['oem_codepage']}: a saída do PowerShell é lida como UTF-8 e acentos podem vir corrompidos.")
    ui = loc.get("ui_language") or ""
    if ui and not str(ui).lower().startswith("pt"):
        add("warning", "ui_language",
            f"Windows em '{ui}': prompts e planner assumem nomes de pasta em português.")

    folders = report.get("folders") or {}
    for key, info in folders.items():
        if key.startswith("_"):
            continue
        if not info["matches_windows"]:
            add("error", "folder_mismatch",
                f"'{info['alias']}' resolve para {info['resolved']}, mas o Windows diz {info['windows_known_folder']}.")
        elif not info["resolved_exists"]:
            add("warning", "folder_missing", f"'{info['alias']}' resolve para {info['resolved']}, que não existe.")

    media = report.get("media")
    if media is not None and not media.get("audio_output"):
        add("warning", "audio_output_missing",
            f"Sem saída de áudio ({media.get('audio_problem')}): música e respostas faladas não tocam nesta máquina.")

    ps = report.get("powershell")
    if ps:
        if not ps.get("powershell"):
            add("error", "powershell_missing", "powershell.exe não encontrado: comandos do sistema vão falhar.")
        elif ps.get("error"):
            add("error", "powershell_error", f"PowerShell falhou no teste: {ps['error']}")
        elif ps.get("language_mode") and ps["language_mode"] != "FullLanguage":
            add("warning", "powershell_constrained",
                f"PowerShell em {ps['language_mode']}: scripts do agente podem ser bloqueados por política.")
    return warnings


def _fingerprint(report: dict[str, Any]) -> str:
    """Hash dos campos que mudam o comportamento (sem caminhos nem nomes de usuário)."""
    llm = report["llm"]
    loc = report["locale"]
    folders = report.get("folders") or {}
    stable = {
        "commit": report["code"]["commit"],
        "uv_lock": report["code"]["uv_lock"],
        "python": report["code"]["python"].rsplit(".", 1)[0],
        "os": platform.system(),
        "mode": report["runtime"]["mode"],
        "device_executor": report["runtime"].get("device_executor"),
        "provider": llm["provider"],
        "model": llm["configured_model"],
        "keys": sorted(p for p, ok in llm["keys_present"].items() if ok),
        "ui_language": loc.get("ui_language"),
        "oem_codepage": loc.get("oem_codepage"),
        "onedrive": folders.get("_onedrive_dir_exists"),
        "audio_output": (report.get("media") or {}).get("audio_output"),
        "folders_ok": sorted(
            k for k, v in folders.items() if not k.startswith("_") and v["matches_windows"] and v["resolved_exists"]
        ),
    }
    return _short_hash(json.dumps(stable, sort_keys=True).encode("utf-8"))


def collect_environment(probe: bool = False, include_folders: Optional[bool] = None) -> dict[str, Any]:
    """Relatório completo do ambiente. `probe` executa o PowerShell (~1s, só Windows)."""
    runtime = _runtime_info()
    if include_folders is None:
        include_folders = not runtime["cloud_markers"]
    report: dict[str, Any] = {
        "code": _code_version(),
        "runtime": runtime,
        "llm": _llm_info(),
        "locale": _windows_locale(),
        "folders": _folders_info() if include_folders else None,
        "data": _data_info(),
        "media": _media_info() if not runtime["cloud_markers"] else None,
        "powershell": _probe_powershell() if (probe and platform.system() == "Windows") else None,
    }
    report["warnings"] = _warnings(report)
    report["fingerprint"] = _fingerprint(report)
    return report


def environment_summary() -> dict[str, Any]:
    """Versão curta (sem PowerShell) para registrar no início de cada execução do agente."""
    report = collect_environment(probe=False)
    return {
        "fingerprint": report["fingerprint"],
        "commit": report["code"]["commit"],
        "mode": report["runtime"]["mode"],
        "provider": report["llm"]["provider"],
        "model": report["llm"]["configured_model"],
        "fallback_chain": report["llm"]["fallback_chain"],
        "ui_language": report["locale"].get("ui_language"),
        "warnings": report["warnings"],
    }


def format_report(report: dict[str, Any]) -> str:
    lines: list[str] = []
    code, rt, llm, loc = report["code"], report["runtime"], report["llm"], report["locale"]
    lines.append(f"Charlie doctor  ·  fingerprint {report['fingerprint']}")
    lines.append("")
    lines.append(f"Código       commit {code['commit'] or '?'} · Python {code['python']} · uv.lock {code['uv_lock'] or '-'}")
    lines.append(f"Sistema      {rt['platform']} · modo {rt['mode']}" + (" · .env ausente" if not rt["dotenv_present"] else ""))
    if rt["mode"] == "device":
        lines.append(f"Executor PC  {rt['device_executor']} (CHARLIE_DEVICE_EXECUTOR)")
    lines.append(
        f"Idioma       UI {loc.get('ui_language') or '?'} · ANSI {loc.get('ansi_codepage') or '?'} · OEM {loc.get('oem_codepage') or '?'}"
    )
    keys = ", ".join(p for p, ok in llm["keys_present"].items() if ok and p != "ollama") or "nenhuma"
    lines.append(f"LLM          {llm['provider']} · modelo {llm['configured_model']} · chaves: {keys}")
    if llm["route_models"]:
        lines.append(f"             rotas fast={llm['route_models']['fast']} reasoning={llm['route_models']['reasoning']}")
    lines.append(f"             fallback: {' → '.join(llm['fallback_chain']) or 'nenhum'}")
    folders = report.get("folders")
    if folders:
        lines.append("Pastas")
        for key, info in folders.items():
            if key.startswith("_"):
                continue
            mark = "ok" if info["matches_windows"] and info["resolved_exists"] else "!!"
            lines.append(f"  [{mark}] {info['alias']:<11} {info['resolved']}")
            if not info["matches_windows"]:
                lines.append(f"       Windows diz: {info['windows_known_folder']}")
        lines.append(f"  caminho vazio vira: {folders['_default_for_empty_path']}")
    data = report["data"]
    lines.append(f"Dados        lições: {data['experience_lessons']} em {data['experience_file']}")
    if report.get("media") is not None:
        media = report["media"]
        lines.append(f"Áudio        saída: {'ok' if media['audio_output'] else media['audio_problem']}")
    ps = report.get("powershell")
    if ps:
        lines.append(
            f"PowerShell   {ps.get('version') or '?'} · saída CP {ps.get('output_codepage') or '?'} · "
            f"cultura {ps.get('culture') or '?'} · {ps.get('language_mode') or '?'}"
            + (f" · pwsh: {ps['pwsh']}" if ps.get("pwsh") else "")
        )
    lines.append("")
    if report["warnings"]:
        lines.append("Avisos")
        for w in report["warnings"]:
            lines.append(f"  [{w['level']}] {w['message']}")
    else:
        lines.append("Nenhum aviso.")
    return "\n".join(lines)


def main(argv: Optional[list[str]] = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    report = collect_environment(probe="--probe" in args)
    if "--json" in args:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        try:
            sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except Exception:
            pass
        print(format_report(report))
    return 1 if any(w["level"] == "error" for w in report["warnings"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
