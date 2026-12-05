"""Pastas do usuário segundo o próprio Windows (Known Folders).

O Windows guarda onde ficam Documentos, Área de Trabalho, Downloads etc. Elas podem
estar no OneDrive, em outro disco ou com nome em outro idioma: só a API
SHGetKnownFolderPath dá a resposta certa em qualquer máquina. Fora do Windows (ou se a
API falhar) devolve None, e quem chama decide o que fazer.
"""

from __future__ import annotations

import platform
import uuid
from pathlib import Path
from typing import Optional

# GUIDs oficiais (KNOWNFOLDERID) das pastas que o assistente manipula.
KNOWN_FOLDER_IDS: dict[str, str] = {
    "documents": "FDD39AD0-238F-46AF-ADB4-6C85480369C7",
    "desktop": "B4BFCC3A-DB2C-424C-B029-7FE99A87C641",
    "downloads": "374DE290-123F-4565-9164-39C4925E467B",
    "pictures": "33E28130-4E1E-4676-835A-98395C3BC3BB",
    "music": "4BD8D571-6D19-48D3-BE97-422220080E43",
    "videos": "18989B1D-99B5-455B-841C-AB7C74E4DDFC",
    "profile": "5E6C858F-0E22-4760-9AFE-EA3317B67173",
}


def known_folder(name: str) -> Optional[Path]:
    """Caminho real da pasta `name` (chave de KNOWN_FOLDER_IDS) no Windows, ou None."""
    folder_id = KNOWN_FOLDER_IDS.get(name)
    if not folder_id or platform.system() != "Windows":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        guid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID(folder_id).bytes_le)
        path_ptr = ctypes.c_wchar_p()
        shell32 = ctypes.windll.shell32
        shell32.SHGetKnownFolderPath.argtypes = [
            ctypes.c_void_p,
            wintypes.DWORD,
            wintypes.HANDLE,
            ctypes.POINTER(ctypes.c_wchar_p),
        ]
        hresult = shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(path_ptr))
        try:
            if hresult != 0 or not path_ptr.value:
                return None
            return Path(path_ptr.value)
        finally:
            if path_ptr:
                ctypes.windll.ole32.CoTaskMemFree(path_ptr)
    except Exception:
        return None


def all_known_folders() -> dict[str, Optional[Path]]:
    return {name: known_folder(name) for name in KNOWN_FOLDER_IDS}
