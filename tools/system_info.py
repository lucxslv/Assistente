"""Informações de data e métricas do ambiente onde o backend está executando."""

import logging
import os
import platform
from datetime import datetime

logger = logging.getLogger(__name__)


def _runtime_scope() -> tuple[str, str, bool]:
    from config import config

    if config.runtime_mode == "cloud":
        provider = "Vercel" if os.getenv("VERCEL") else "nuvem"
        return "cloud_runtime", f"runtime do servidor na {provider}", True
    return "local_device", "computador local do usuário", False


def get_datetime() -> str:
    now = datetime.now()
    weekdays = [
        "segunda-feira",
        "terça-feira",
        "quarta-feira",
        "quinta-feira",
        "sexta-feira",
        "sábado",
        "domingo",
    ]
    weekday = weekdays[now.weekday()]
    return now.strftime(f"Hoje é {weekday}, %d de %B de %Y, %H:%M.")


def get_system_metrics_dict() -> dict[str, object]:
    """Coleta métricas do processo host, sem substituir dados ausentes por estimativas."""
    source, source_label, is_cloud = _runtime_scope()

    try:
        import psutil

        cpu = float(psutil.cpu_percent(interval=0.15))
        mem = psutil.virtual_memory()
        drive = "C:\\" if platform.system() == "Windows" else "/"
        used_gb = round(mem.used / (1024**3), 1)
        total_gb = round(mem.total / (1024**3), 1)
        mem_percent = float(mem.percent)

        disk_dict = None
        try:
            d = psutil.disk_usage(drive)
            disk_dict = {
                "used_gb": round(d.used / (1024**3), 1),
                "total_gb": round(d.total / (1024**3), 1),
                "percent": float(d.percent),
            }
        except Exception:
            pass

        return {
            "cpu_percent": cpu,
            "ram_percent": mem_percent,
            "ram_used_gb": used_gb,
            "ram_total_gb": total_gb,
            "disk": disk_dict,
            "status": "available",
            "source": source,
            "source_label": source_label,
        }
    except ImportError as exc:
        logger.warning("psutil indisponível para métricas de sistema: %s", exc)
    except Exception as exc:
        logger.warning("Falha ao coletar métricas do runtime: %s", exc)

    if not is_cloud:
        try:
            from api.routes.device import _latest_host_state

            telemetry = (_latest_host_state or {}).get("telemetry")
            if telemetry:
                required = (
                    "cpu_percent",
                    "memory_percent",
                    "memory_used_gb",
                    "memory_total_gb",
                )
                if all(key in telemetry for key in required):
                    return {
                        "cpu_percent": float(telemetry["cpu_percent"]),
                        "ram_percent": float(telemetry["memory_percent"]),
                        "ram_used_gb": float(telemetry["memory_used_gb"]),
                        "ram_total_gb": float(telemetry["memory_total_gb"]),
                        "disk": None,
                        "status": "available",
                        "source": "local_device_telemetry",
                        "source_label": "computador local do usuário",
                    }
                logger.warning("Telemetria do dispositivo local incompleta; métricas ignoradas.")
        except Exception as exc:
            logger.warning("Falha ao ler telemetria do dispositivo local: %s", exc)

    return {
        "cpu_percent": None,
        "ram_percent": None,
        "ram_used_gb": None,
        "ram_total_gb": None,
        "disk": None,
        "status": "unavailable",
        "source": source,
        "source_label": source_label,
    }


def get_system_status() -> str:
    """Retorna métricas disponíveis do runtime ou do dispositivo local, com origem explícita."""
    metrics = get_system_metrics_dict()
    _, source_label, is_cloud = _runtime_scope()
    if metrics["status"] != "available":
        return f"Métricas do {source_label} indisponíveis; nenhum valor estimado foi informado."

    cpu = metrics["cpu_percent"]
    ram_pct = metrics["ram_percent"]
    ram_used = metrics["ram_used_gb"]
    ram_tot = metrics["ram_total_gb"]
    disk_info = ""
    if metrics.get("disk"):
        d = metrics["disk"]
        disk_label = "armazenamento do runtime" if is_cloud else "disco local"
        disk_info = f", {disk_label}: {d['percent']:.0f}% em uso ({d['used_gb']} GB / {d['total_gb']} GB)"

    return (
        f"Origem das métricas: {source_label} ({platform.system()} {platform.release()}). "
        f"CPU: {cpu:.1f}% em uso, Memória RAM: {ram_pct:.1f}% ({ram_used} GB usados de {ram_tot} GB){disk_info}."
    )
