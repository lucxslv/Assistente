import sys
from types import SimpleNamespace

from tools import system_info


def test_system_metrics_report_cloud_runtime_source(monkeypatch):
    memory = SimpleNamespace(used=4 * 1024**3, total=8 * 1024**3, percent=50.0)
    monkeypatch.setattr(
        system_info,
        "_runtime_scope",
        lambda: ("cloud_runtime", "runtime do servidor na Vercel", True),
    )
    monkeypatch.setitem(
        sys.modules,
        "psutil",
        SimpleNamespace(
            cpu_percent=lambda interval: 17.5,
            virtual_memory=lambda: memory,
            disk_usage=lambda drive: SimpleNamespace(used=2 * 1024**3, total=10 * 1024**3, percent=20.0),
        ),
    )

    metrics = system_info.get_system_metrics_dict()

    assert metrics["status"] == "available"
    assert metrics["source"] == "cloud_runtime"
    assert metrics["source_label"] == "runtime do servidor na Vercel"
    assert metrics["cpu_percent"] == 17.5
    assert metrics["ram_total_gb"] == 8.0


def test_cloud_metrics_do_not_fall_back_to_desktop_telemetry_or_estimates(monkeypatch):
    monkeypatch.setattr(
        system_info,
        "_runtime_scope",
        lambda: ("cloud_runtime", "runtime do servidor na Vercel", True),
    )
    monkeypatch.setitem(sys.modules, "psutil", None)

    metrics = system_info.get_system_metrics_dict()

    assert metrics["status"] == "unavailable"
    assert metrics["source"] == "cloud_runtime"
    assert metrics["cpu_percent"] is None
    assert metrics["ram_percent"] is None


def test_unavailable_metrics_are_reported_without_claiming_user_pc_health(monkeypatch):
    monkeypatch.setattr(
        system_info,
        "_runtime_scope",
        lambda: ("cloud_runtime", "runtime do servidor na Vercel", True),
    )
    monkeypatch.setattr(
        system_info,
        "get_system_metrics_dict",
        lambda: {
            "status": "unavailable",
            "source": "cloud_runtime",
            "cpu_percent": None,
            "ram_percent": None,
            "ram_used_gb": None,
            "ram_total_gb": None,
            "disk": None,
        },
    )

    result = system_info.get_system_status()

    assert "runtime do servidor na Vercel" in result
    assert "indisponíveis" in result
    assert "60.0%" not in result
    assert "16.0 GB" not in result
