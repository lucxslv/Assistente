"""Caminho que o LLM escreve -> caminho real no PC do usuário (motor Python).

Mesmas regras do executor do Desktop (desktop/src-tauri/src/folders.rs), lidas de
shared/tools/user-folders.json. Onde cada pasta fica vem das Known Folders do Windows
(core/known_folders.py): OneDrive, idioma e pasta movida não mudam mais o resultado.
Casos comuns aos dois lados: shared/tools/user-folders.test-cases.json.
Plano: docs/plans/2026-12-10-executor-unico.md (E2).
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Callable, Optional

RULES_PATH = Path(__file__).resolve().parents[1] / "shared" / "tools" / "user-folders.json"

# Nome da pasta dentro do perfil quando a API do Windows não responde (ex.: Linux no CI).
_FALLBACK_NAMES = {
    "desktop": "Desktop",
    "documents": "Documents",
    "downloads": "Downloads",
    "pictures": "Pictures",
    "music": "Music",
    "videos": "Videos",
    "profile": "",
}

_DRIVE = re.compile(r"^[a-zA-Z]:")

FolderLookup = Callable[[str], Path]
ExistsCheck = Callable[[Path], bool]


@lru_cache(maxsize=1)
def load_rules() -> dict:
    with RULES_PATH.open(encoding="utf-8") as fh:
        rules = json.load(fh)
    keys = set(rules["aliases"])
    for key in [rules["empty_path"], rules["relative"]["new_under"], *rules["relative"]["search_existing_in"]]:
        if key not in keys:
            raise ValueError(f"user-folders.json: pasta desconhecida {key!r}")
    return rules


def known_user_folder(key: str) -> Path:
    """Pasta do usuário segundo o Windows; sem a API, o perfil + nome padrão."""
    from core.known_folders import known_folder

    real = known_folder(key)
    if real is not None:
        return real
    home = Path.home()
    name = _FALLBACK_NAMES[key]
    return home / name if name else home


def _alias_index() -> dict[str, str]:
    return {alias: key for key, aliases in load_rules()["aliases"].items() for alias in aliases}


def _segments(text: str) -> list[str]:
    return [part for part in text.replace("\\", "/").split("/") if part]


def _join(base: Path, segments: list[str]) -> Path:
    return base.joinpath(*segments) if segments else base


def _alias_path(segments: list[str], folder: FolderLookup) -> Optional[Path]:
    if not segments:
        return None
    key = _alias_index().get(segments[0].lower())
    return _join(folder(key), segments[1:]) if key else None


def _is_absolute(text: str) -> bool:
    return bool(_DRIVE.match(text)) or text.startswith("\\\\") or text.startswith("//")


def resolve_user_path(
    raw: str,
    folder: FolderLookup = known_user_folder,
    exists: ExistsCheck = Path.exists,
) -> Path:
    rules = load_rules()
    text = (raw or "").strip().strip("'\"")
    lower = text.lower()
    for prefix in rules["natural_prefixes"]:
        if lower.startswith(prefix):
            text = text[len(prefix):]
            break
    text = text.strip().strip("'\"")

    if text in ("", "."):
        return folder(rules["empty_path"])

    if text.startswith("~"):
        rest = _segments(text[1:])
        return _alias_path(rest, folder) or _join(folder("profile"), rest)

    segments = _segments(text)
    by_alias = _alias_path(segments, folder)
    if by_alias is not None:
        return by_alias

    if _is_absolute(text):
        # C:\Users\<qualquer>\[OneDrive\]<pasta conhecida>\...: o LLM costuma inventar o
        # usuário ou esquecer o OneDrive; vale a pasta real deste PC.
        if len(segments) >= 3 and segments[1].lower() == "users":
            tail = segments[3:]
            if tail and tail[0].lower() == "onedrive":
                tail = tail[1:]
            remapped = _alias_path(tail, folder)
            if remapped is not None:
                return remapped
        return Path(text)

    # Relativo: o que já existe numa pasta do usuário; senão, cria na pasta padrão.
    # (Antes o Python tentava também a pasta do processo do backend, que muda de máquina.)
    for key in rules["relative"]["search_existing_in"]:
        candidate = _join(folder(key), segments)
        if exists(candidate):
            return candidate
    return _join(folder(rules["relative"]["new_under"]), segments)
