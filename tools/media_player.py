"""Reprodução invisível de música: yt-dlp acha o áudio, PyAV decodifica e sounddevice toca.

Substitui o VLC, que precisava estar instalado à parte em cada máquina. PyAV (traz o
FFmpeg dentro do pacote) e sounddevice (traz o PortAudio) vêm completos pelo uv.lock,
então a música funciona igual em qualquer Windows que rode o Charlie. A única exigência
que sobra é ter um dispositivo de saída de áudio.
"""

from __future__ import annotations

import asyncio
import io
import logging
import re
import threading
import urllib.request
from typing import Optional

try:
    import yt_dlp
except Exception:
    yt_dlp = None

logger = logging.getLogger(__name__)

SAMPLE_RATE = 48000
CHANNELS = 2
DUCKING_FACTOR = 0.2  # volume da música enquanto a assistente fala

AUDIO_UNAVAILABLE = (
    "Não consigo tocar música neste computador: não há dispositivo de saída de áudio disponível."
)
NOTHING_PLAYING = "Não há nenhuma música tocando."


def audio_backend_problem() -> Optional[str]:
    """Motivo pelo qual não dá para tocar áudio aqui, ou None se está tudo certo."""
    try:
        import av  # noqa: F401
        import sounddevice as sd
    except Exception as exc:  # pacote ausente ou DLL nativa que não carrega
        return f"biblioteca de áudio indisponível ({type(exc).__name__}: {exc})"
    try:
        sd.query_devices(kind="output")
    except Exception:
        return "nenhum dispositivo de saída de áudio"
    return None


class _RangedHttpStream(io.RawIOBase):
    """Leitura de um stream HTTP em blocos com `Range`, para o PyAV ler como um arquivo.

    O YouTube responde 403 a downloads sem intervalo de bytes (o que o FFmpeg faz por
    padrão) e só serve o áudio em pedaços. Também permite parar no meio de um bloco.
    """

    CHUNK = 1 << 20  # 1 MiB por requisição

    def __init__(self, url: str, headers: dict[str, str], cancel: threading.Event, timeout: float = 20.0):
        super().__init__()
        self.url = url
        self.headers = dict(headers)
        self.cancel = cancel
        self.timeout = timeout
        self.size: Optional[int] = None
        self._pos = 0
        self._buf = b""
        self._buf_start = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            self._pos = offset
        elif whence == io.SEEK_CUR:
            self._pos += offset
        elif whence == io.SEEK_END:
            if self.size is None:
                self._fetch(0)
            self._pos = (self.size or 0) + offset
        self._pos = max(0, self._pos)
        return self._pos

    def _fetch(self, start: int) -> None:
        end = start + self.CHUNK - 1
        last_error: Optional[Exception] = None
        for _ in range(3):
            if self.cancel.is_set():
                raise ConnectionAbortedError("reprodução parada")
            request = urllib.request.Request(self.url, headers={**self.headers, "Range": f"bytes={start}-{end}"})
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    data = response.read()
                    content_range = response.headers.get("Content-Range", "")
                match = re.search(r"/(\d+)$", content_range)
                if match:
                    self.size = int(match.group(1))
                self._buf, self._buf_start = data, start
                return
            except Exception as exc:  # rede instável: tenta de novo
                last_error = exc
        raise ConnectionError(f"falha ao baixar o áudio: {last_error}")

    def readinto(self, buffer) -> int:
        if self.size is not None and self._pos >= self.size:
            return 0
        offset = self._pos - self._buf_start
        if not (0 <= offset < len(self._buf)):
            self._fetch(self._pos)
            offset = 0
            if not self._buf:
                return 0
        n = min(len(buffer), len(self._buf) - offset)
        buffer[:n] = self._buf[offset:offset + n]
        self._pos += n
        return n


class _Playback(threading.Thread):
    """Decodifica um stream e escreve no dispositivo de áudio até acabar ou ser parado."""

    def __init__(self, manager: "MediaManager", url: str, headers: dict[str, str]):
        super().__init__(name="charlie-music", daemon=True)
        self.manager = manager
        self.url = url
        self.headers = headers
        self.stop_event = threading.Event()
        self.paused = threading.Event()
        self.error: Optional[str] = None

    def run(self) -> None:
        import av
        import sounddevice as sd

        try:
            source = _RangedHttpStream(self.url, self.headers, self.stop_event)
            with av.open(source, mode="r") as container:
                stream = container.streams.audio[0]
                resampler = av.AudioResampler(format="flt", layout="stereo", rate=SAMPLE_RATE)
                with sd.OutputStream(samplerate=SAMPLE_RATE, channels=CHANNELS, dtype="float32") as out:
                    for frame in container.decode(stream):
                        if not self._wait_while_paused(out):
                            return
                        for chunk in resampler.resample(frame):
                            self._write(out, chunk)
                    for chunk in resampler.resample(None):
                        self._write(out, chunk)
        except Exception as exc:
            if not self.stop_event.is_set():
                self.error = str(exc)
                logger.warning("Reprodução de música interrompida: %s", exc)

    def _wait_while_paused(self, out) -> bool:
        """Bloqueia enquanto pausado. False quando a reprodução foi parada."""
        if self.paused.is_set():
            out.stop()
            while self.paused.is_set() and not self.stop_event.is_set():
                self.stop_event.wait(0.05)
            if not self.stop_event.is_set():
                out.start()
        return not self.stop_event.is_set()

    def _write(self, out, chunk) -> None:
        if self.stop_event.is_set():
            return
        # "flt" é intercalado: (1, amostras * canais) -> (amostras, canais)
        samples = chunk.to_ndarray().reshape(-1, CHANNELS)
        out.write(samples * self.manager.gain())


class MediaManager:
    """Controla a música em segundo plano (um stream por vez)."""

    def __init__(self) -> None:
        self._user_volume = 100
        self._is_ducking = False
        self._playback: Optional[_Playback] = None
        self._lock = threading.Lock()

    @property
    def available(self) -> bool:
        return audio_backend_problem() is None

    def gain(self) -> float:
        factor = DUCKING_FACTOR if self._is_ducking else 1.0
        return (self._user_volume / 100.0) * factor

    def _active(self) -> Optional[_Playback]:
        playback = self._playback
        return playback if playback and playback.is_alive() else None

    def set_ducking(self, active: bool) -> None:
        """Abaixa o volume da música durante a fala da assistente (vale no próximo bloco de áudio)."""
        self._is_ducking = active

    async def play(self, query: str) -> str:
        """Busca o áudio no YouTube e toca em segundo plano."""
        problem = audio_backend_problem()
        if problem:
            logger.info("Música indisponível: %s", problem)
            return AUDIO_UNAVAILABLE
        if yt_dlp is None:
            return "Não consigo buscar músicas: o yt-dlp não está disponível."

        logger.info("Buscando música: %s", query)
        try:
            stream_url, title, headers = await asyncio.to_thread(_find_audio_stream, query)
        except Exception as exc:
            logger.exception("Erro ao buscar música")
            return f"Erro ao buscar a música: {exc}"
        if not stream_url:
            return "Não encontrei nenhuma música com esse nome."

        with self._lock:
            self._stop_current()
            self._playback = _Playback(self, stream_url, headers or {})
            self._playback.start()
        return f"Tocando agora: {title}"

    def _stop_current(self) -> None:
        playback = self._playback
        if playback:
            playback.stop_event.set()
            playback.paused.clear()
            playback.join(timeout=2.0)
        self._playback = None

    def pause(self) -> str:
        playback = self._active()
        if not playback:
            return NOTHING_PLAYING
        playback.paused.set()
        return "Música pausada."

    def resume(self) -> str:
        playback = self._active()
        if not playback:
            return NOTHING_PLAYING
        playback.paused.clear()
        return "Música retomada."

    def stop(self) -> str:
        with self._lock:
            if not self._active():
                self._playback = None
                return NOTHING_PLAYING
            self._stop_current()
        return "Música parada."

    def set_volume(self, level: int | str) -> str:
        try:
            level = int(level)
        except (ValueError, TypeError):
            level = 100
        level = max(0, min(100, level))
        self._user_volume = level
        return f"Volume ajustado para {level}%."


def _find_audio_stream(query: str) -> tuple[Optional[str], Optional[str], dict]:
    """Primeiro resultado do YouTube para `query`: (url do áudio, título, headers)."""
    ydl_opts = {
        "format": "bestaudio/best",
        "noplaylist": True,
        "quiet": True,
        "default_search": "ytsearch",
        "extract_flat": False,
        # Sem forçar cliente: o "android" passou a devolver só imagens (SABR) e a busca
        # falhava; os clientes padrão do yt-dlp acompanham as mudanças do YouTube.
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f"ytsearch:{query}", download=False)
    entries = (info or {}).get("entries") or []
    if not entries:
        return None, None, {}
    entry = entries[0]
    stream_url = entry.get("url")
    if not stream_url and entry.get("formats"):
        audio_formats = [f for f in entry["formats"] if f.get("acodec") != "none" and f.get("url")]
        if audio_formats:
            audio_formats.sort(key=lambda f: f.get("abr") or f.get("tbr") or 0, reverse=True)
            stream_url = audio_formats[0]["url"]
    return stream_url, entry.get("title"), entry.get("http_headers", {})


# Instância global para acesso pelas funções da ferramenta e pelo engine
media_manager = MediaManager()


# ====== Funções exportadas como Tools para o LLM ======

async def play_music(query: str) -> str:
    """Pesquisa e toca uma música ou artista no YouTube de forma invisível."""
    return await media_manager.play(query)


def pause_music(**kwargs) -> str:
    """Pausa a música que está tocando no momento."""
    return media_manager.pause()


def resume_music(**kwargs) -> str:
    """Retoma a música que estava pausada."""
    return media_manager.resume()


def stop_music(**kwargs) -> str:
    """Para completamente a música que está tocando no momento."""
    return media_manager.stop()


def set_volume(level: int) -> str:
    """Ajusta o volume da música atual.

    Args:
        level: Nível de volume entre 0 e 100.
    """
    return media_manager.set_volume(level)
