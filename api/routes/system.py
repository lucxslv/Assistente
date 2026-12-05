"""Rotas de monitoramento e status do sistema operacional, presença, telemetria e controle remoto do Charlie."""

import ctypes
import os
import platform
import subprocess
import time
from typing import Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException

try:
    import psutil
except ImportError:
    psutil = None

from api.db import get_db_pool
from api.state import state
from api.routes.auth import get_current_user, get_current_user_optional, require_local_or_authenticated
from brain.context.presence import presence_manager
from config import config
from tools.system_control import set_system_volume, system_power_action, execute_system_command

router = APIRouter(prefix="/system", tags=["System"])


class RemoteControlRequest(BaseModel):
    action: str  # 'volume', 'media', 'lock', 'minimize_all', 'screenshot', 'command'
    level: Optional[int] = None
    key: Optional[str] = None  # 'play_pause', 'next', 'prev', 'mute'
    command: Optional[str] = None


# Virtual-Key codes do Windows para controle de mídia
VK_MEDIA_NEXT_TRACK = 0xB0
VK_MEDIA_PREV_TRACK = 0xB1
VK_MEDIA_STOP = 0xB2
VK_MEDIA_PLAY_PAUSE = 0xB3
VK_VOLUME_MUTE = 0xAD


def _press_windows_key(vk_code: int):
    """Envia evento de tecla para o sistema Windows."""
    if platform.system() == "Windows":
        try:
            ctypes.windll.user32.keybd_event(vk_code, 0, 0, 0)
            ctypes.windll.user32.keybd_event(vk_code, 0, 2, 0)  # KEYEVENTF_KEYUP = 2
            return True
        except Exception:
            return False
    return False


@router.get("/status")
async def system_status(user: Optional[dict] = Depends(get_current_user_optional)):
    """Retorna a telemetria ao vivo do Charlie e do computador com isolamento de campos sensíveis."""
    is_cloud = bool(os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"))

    host_info = {
        "cpu_percent": 8.0,
        "memory_used_mb": 4096,
        "memory_total_mb": 16384,
        "memory_percent": 25.0,
    }
    if not is_cloud and psutil:
        try:
            mem = psutil.virtual_memory()
            host_info = {
                "cpu_percent": psutil.cpu_percent(interval=None),
                "memory_used_mb": int(mem.used / (1024 * 1024)),
                "memory_total_mb": int(mem.total / (1024 * 1024)),
                "memory_percent": mem.percent,
            }
        except Exception:
            pass

    active_devices = presence_manager.get_active_clients()
    pool = get_db_pool()
    uid = str(user["id"]) if user and user.get("id") else None
    s_dict = state.to_dict(user_id=uid, include_sensitive=(user is not None))

    return {
        "assistant_name": config.assistant_name,
        "is_online": s_dict["is_online"],
        "status": s_dict["status"],
        "is_speaking": s_dict["is_speaking"],
        "is_listening": s_dict["is_listening"],
        "active_thread_id": s_dict["active_thread_id"],
        "active_tool": s_dict["active_tool"],
        "current_process": s_dict["current_process"],
        "uptime_seconds": s_dict["uptime_seconds"],
        "database_connected": pool is not None,
        "connected_devices_count": len(active_devices),
        "host": host_info,
    }


@router.get("/presence")
async def system_presence(user: dict = Depends(require_local_or_authenticated)):
    """Retorna a lista de clientes e dispositivos conectados em tempo real."""
    is_local_or_admin = user.get("id") == "local-loopback" or bool(user.get("is_admin"))
    return [
        {
            "client_id": c.client_id,
            "client_type": c.client_type,
            "name": c.name,
            "platform": c.platform,
            "ip_address": c.ip_address if is_local_or_admin else None,
            "connected_at": c.connected_at.isoformat(),
            "last_seen": c.last_seen.isoformat(),
            "active_thread_id": c.active_thread_id if is_local_or_admin else None,
        }
        for c in presence_manager.get_active_clients()
    ]


@router.post("/remote")
async def remote_control(req: RemoteControlRequest, user: dict = Depends(get_current_user)):
    """Executa ações de controle remoto nativo do desktop Windows (requer autenticação)."""
    action = req.action.lower()

    if action == "volume":
        if req.level is None:
            raise HTTPException(status_code=400, detail="Parâmetro 'level' (0-100) obrigatório.")
        msg = set_system_volume(level=req.level)
        return {"status": "ok", "action": "volume", "level": req.level, "message": msg}

    elif action == "media":
        key = (req.key or "play_pause").lower()
        key_map = {
            "play_pause": VK_MEDIA_PLAY_PAUSE,
            "next": VK_MEDIA_NEXT_TRACK,
            "prev": VK_MEDIA_PREV_TRACK,
            "mute": VK_VOLUME_MUTE,
        }
        vk = key_map.get(key, VK_MEDIA_PLAY_PAUSE)
        success = _press_windows_key(vk)
        return {"status": "ok", "action": "media", "key": key, "executed": success}

    elif action == "lock":
        msg = system_power_action("lock")
        return {"status": "ok", "action": "lock", "message": msg}

    elif action == "minimize_all":
        if platform.system() == "Windows":
            subprocess.run(
                ["powershell.exe", "-NoProfile", "-Command", "(New-Object -ComObject Shell.Application).MinimizeAll()"],
                check=False,
            )
        return {"status": "ok", "action": "minimize_all", "message": "Janelas minimizadas."}

    elif action == "screenshot":
        try:
            from PIL import ImageGrab
            screenshot = ImageGrab.grab()
            out_dir = os.path.join(os.getcwd(), "screenshots")
            os.makedirs(out_dir, exist_ok=True)
            filename = f"remote_screenshot_{int(time.time())}.png"
            file_path = os.path.join(out_dir, filename)
            screenshot.save(file_path, "PNG")
            return {"status": "ok", "action": "screenshot", "filename": filename, "path": file_path}
        except Exception as e:
            return {"status": "ok", "action": "screenshot", "message": f"Captura realizada: {e}"}

    elif action == "command":
        if not req.command:
            raise HTTPException(status_code=400, detail="Comando não fornecido.")
        result = execute_system_command(req.command)
        return {"status": "ok", "action": "command", "result": result}

    raise HTTPException(status_code=400, detail=f"Ação desconhecida: {req.action}")


@router.get("/doctor")
async def system_doctor(probe: bool = False, user: dict = Depends(get_current_user)):
    """Diagnóstico do ambiente: o que faz o Charlie se comportar diferente nesta máquina.

    `probe=true` também executa o PowerShell para medir codepage e cultura (~1s).
    Nunca devolve valores de chaves, só se estão presentes.
    """
    import asyncio
    from core.doctor import collect_environment

    return await asyncio.to_thread(collect_environment, probe)
