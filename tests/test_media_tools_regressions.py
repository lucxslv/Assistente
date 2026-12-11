"""Regressões das tools de mídia no host Tauri e na honestidade dos resultados."""

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_host_advertises_all_music_tools():
    from tools.device_contract import device_tools

    supported = {t["name"] for t in device_tools() if t["desktop"] != "missing"}
    for tool in ("play_music", "pause_music", "resume_music", "stop_music", "set_volume"):
        assert tool in supported


def test_device_executor_delegates_music_and_rejects_unknown_tools():
    source = (ROOT / "desktop/src/services/deviceExecutor.ts").read_text(encoding="utf-8")
    media = (ROOT / "desktop/src/services/mediaExecutor.ts")
    assert media.exists()
    for function in ("playMusic", "pauseMusic", "resumeMusic", "stopMusic", "setMusicVolume"):
        assert function in source
    assert 'return `Erro: Ferramenta' in source
    assert "processado no dispositivo" not in source


def test_media_executor_plays_in_the_app_without_external_programs():
    """Música toca num <audio> do WebView; nada de vlc.exe nem yt-dlp do PATH."""
    source = (ROOT / "desktop/src/services/mediaExecutor.ts").read_text(encoding="utf-8")

    assert 'invoke<MusicTrack>("download_music"' in source
    assert 'invoke<ArrayBuffer>("read_music_file"' in source
    assert "new Audio()" in source
    assert "URL.revokeObjectURL" in source
    for gone in ("vlc.exe", "Start-Process", "execute_system_command", "send_media_key", "set_system_volume"):
        assert gone not in source, gone
    for function in (
        "export async function playMusic",
        "export async function pauseMusic",
        "export async function resumeMusic",
        "export async function stopMusic",
        "export async function setMusicVolume",
    ):
        assert function in source


def test_yt_dlp_is_bundled_and_pinned():
    import json

    conf = json.loads((ROOT / "desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    assert "binaries/yt-dlp" in conf["bundle"]["externalBin"]
    assert "fetch:yt-dlp" in conf["build"]["beforeBuildCommand"]
    assert "fetch:yt-dlp" in conf["build"]["beforeDevCommand"]

    fetch = (ROOT / "desktop/scripts/fetch-yt-dlp.mjs").read_text(encoding="utf-8")
    assert 'const VERSION = "' in fetch and 'const SHA256 = "' in fetch
    assert "TAURI_ENV_TARGET_TRIPLE" in fetch

    music = (ROOT / "desktop/src-tauri/src/music.rs").read_text(encoding="utf-8")
    assert "--max-downloads" in music and "101" in music  # 101 = parou de propósito
    assert "starts_with(&dir)" in music  # read_music_file só lê a pasta de música
    lib = (ROOT / "desktop/src-tauri/src/lib.rs").read_text(encoding="utf-8")
    assert "music::download_music" in lib and "music::read_music_file" in lib


def test_host_marks_textual_tool_failures_as_errors():
    source = (ROOT / "desktop/src/services/hostService.ts").read_text(encoding="utf-8")
    assert "isDeviceToolError" in source
    assert 'status: isError ? "error" : "done"' in source
    assert 'error_type: isError ? "tool_reported_error" : undefined' in source


def test_long_system_commands_do_not_block_tauri_main_thread():
    source = (ROOT / "desktop/src-tauri/src/lib.rs").read_text(encoding="utf-8")
    assert "async fn execute_system_command" in source
    assert "tauri::async_runtime::spawn_blocking" in source
