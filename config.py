"""Carregamento de variáveis e configurações gerais."""

import os
import platform
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Config:
    """Configurações centralizadas da assistente."""

    # LLM
    llm_provider: str = os.getenv("LLM_PROVIDER", "openai")
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    openai_model: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    ollama_base_url: str = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
    ollama_model: str = os.getenv("OLLAMA_MODEL", "llama3.2")
    openrouter_api_key: str = os.getenv("OPENROUTER_API_KEY", "")
    openrouter_model: str = os.getenv("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct")
    groq_api_key: str = os.getenv("GROQ_API_KEY", "")
    groq_llm_model: str = os.getenv("GROQ_LLM_MODEL", "llama-3.3-70b-versatile")

    # Áudio
    stt_provider: str = os.getenv("STT_PROVIDER", "whisper")
    groq_stt_model: str = os.getenv("GROQ_STT_MODEL", "whisper-large-v3-turbo")
    whisper_model: str = os.getenv("WHISPER_MODEL", "base")
    whisper_device: str = os.getenv("WHISPER_DEVICE", "auto")
    whisper_compute_type: str = os.getenv("WHISPER_COMPUTE_TYPE", "default")
    whisper_vad_filter: bool = _bool(os.getenv("WHISPER_VAD_FILTER"), True)
    whisper_beam_size: int = int(os.getenv("WHISPER_BEAM_SIZE", "5"))
    stt_silence_threshold: float = float(os.getenv("STT_SILENCE_THRESHOLD", "0.01"))
    stt_silence_duration: float = float(os.getenv("STT_SILENCE_DURATION", "1.2"))
    stt_max_duration: float = float(os.getenv("STT_MAX_DURATION", "30.0"))
    tts_provider: str = os.getenv("TTS_PROVIDER", "edge")
    tts_voice: str = os.getenv("TTS_VOICE", "pt-BR-FranciscaNeural")
    elevenlabs_api_key: str = os.getenv("ELEVENLABS_API_KEY", "")
    elevenlabs_voice_id: str = os.getenv("ELEVENLABS_VOICE_ID", "")
    elevenlabs_model_id: str = os.getenv("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2")
    chatterbox_api_url: str = os.getenv("CHATTERBOX_API_URL", "")
    chatterbox_model_type: str = os.getenv("CHATTERBOX_MODEL_TYPE", "multilingual")
    chatterbox_exaggeration: float = float(os.getenv("CHATTERBOX_EXAGGERATION", "0.5"))
    wake_word: str = os.getenv("WAKE_WORD", "hey_jarvis")
    wake_word_enabled: bool = _bool(os.getenv("WAKE_WORD_ENABLED"), False)

    # Integrações
    home_assistant_url: str = os.getenv("HOME_ASSISTANT_URL", "")
    home_assistant_token: str = os.getenv("HOME_ASSISTANT_TOKEN", "")
    openweather_api_key: str = os.getenv("OPENWEATHER_API_KEY", "")

    # Geral
    assistant_name: str = os.getenv("ASSISTANT_NAME", "Assistente")
    max_history_messages: int = int(os.getenv("MAX_HISTORY_MESSAGES", "20"))
    language: str = os.getenv("LANGUAGE", "pt-BR")
    max_agent_steps_per_turn: int = 15

    @property
    def runtime_mode(self) -> str:
        """Modo de execução: 'cloud' (Vercel/Lambda/forçado) ou 'device' (Windows local_dev)."""
        charlie_runtime_mode = os.getenv("CHARLIE_RUNTIME_MODE")
        charlie_env = os.getenv("CHARLIE_ENV")

        is_cloud = bool(
            os.getenv("VERCEL")
            or os.getenv("AWS_LAMBDA_FUNCTION_NAME")
            or charlie_runtime_mode == "cloud"
            or (platform.system() != "Windows" and charlie_env != "local_dev")
        )
        return "cloud" if is_cloud else "device"

    # Supabase
    supabase_url: str = os.getenv("SUPABASE_URL", "")
    supabase_key: str = os.getenv("SUPABASE_KEY", "")
    database_url: str = os.getenv("DATABASE_URL", "")

    # Autenticação & Auditoria Secreta
    # Sem defaults: admin só existe quando configurado explicitamente no .env.
    admin_username: str = os.getenv("ADMIN_USERNAME", "admin")
    admin_password: str = os.getenv("ADMIN_PASSWORD", "")
    admin_email: str = os.getenv("ADMIN_EMAIL", "")


config = Config()
