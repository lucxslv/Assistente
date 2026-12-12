"""Aplicação FastAPI Principal do Charlie."""

import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.db import close_db_pool, init_db_pool
from api.routes import auth, chat, messages, settings, system, threads, tools, agent, admin, pair, device, voice, host

logger = logging.getLogger("charlie.api")
logging.basicConfig(level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Inicializando Charlie Modular API Server...")
    # Inicializa pool com PostgreSQL / Supabase
    try:
        await init_db_pool()
    except Exception as e:
        logger.error(f"Aviso: Não foi possível conectar ao banco de dados: {e}")

    # Inicializa pipeline de IA
    try:
        chat.get_pipeline()
    except Exception as e:
        logger.error(f"Aviso: Não foi possível pré-carregar o pipeline no lifespan: {e}")

    # Registra o ambiente efetivo: é o que se compara quando algo roda diferente em outra máquina.
    try:
        from core.doctor import environment_summary

        env = environment_summary()
        logger.info(
            "Ambiente: fingerprint=%s commit=%s modo=%s provedor=%s modelo=%s fallback=%s",
            env["fingerprint"], env["commit"], env["mode"], env["provider"], env["model"],
            env["fallback_chain"] or "nenhum",
        )
        for warning in env["warnings"]:
            logger.warning("Ambiente [%s]: %s", warning["code"], warning["message"])
    except Exception as e:
        logger.warning(f"Não foi possível coletar o diagnóstico do ambiente: {e}")

    yield

    await close_db_pool()
    logger.info("Charlie Modular API Server finalizado.")


app = FastAPI(
    title="Charlie API",
    version="2.0.0",
    description="API Modular e Reativa do Assistente Charlie",
    lifespan=lifespan,
)

# CORS seguro e restrito para desktop Tauri, localhost e domínios oficiais na Vercel
ALLOWED_ORIGINS = [
    # Web Dev & Vite / React
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:8005",
    "http://127.0.0.1:8005",
    # Mobile Dev (Expo / React Native)
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:19006",
    "http://127.0.0.1:19006",
    # Tauri Desktop Local Schemes
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    # Ambientes de Produção Oficiais
    "https://web-charlie.vercel.app",
    "https://assistente-xi.vercel.app",
    # Domínio próprio: site (web-charlie) na raiz e no www, API (assistente) em api.
    "https://iamcharlie.cv",
    "https://www.iamcharlie.cv",
    "https://api.iamcharlie.cv",
]

def _build_origin_regex() -> str:
    """Origens aceitas por padrão de URL.

    - localhost sempre (desenvolvimento local, inclusive contra a nuvem);
    - rede local (192.168/10/172.16-31) só quando a API roda no PC: na nuvem,
      qualquer página aberta num dispositivo da LAN poderia usar a API com credenciais;
    - previews da Vercel só do seu time (VERCEL_TEAM_SLUG). Um curinga como
      "assistente-*.vercel.app" aceitaria um projeto de qualquer pessoa com esse nome.
    """
    import os
    import re

    patterns = [r"^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$", r"^tauri://localhost$"]

    is_cloud = bool(os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME") or os.getenv("ENV") == "production")
    if not is_cloud:
        patterns.append(
            r"^https?://(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?$"
        )

    team_slug = (os.getenv("VERCEL_TEAM_SLUG") or "").strip().lower()
    if team_slug and re.fullmatch(r"[a-z0-9-]+", team_slug):
        patterns.append(rf"^https://(?:assistente|web-charlie)-[a-z0-9-]+-{re.escape(team_slug)}\.vercel\.app$")

    return "|".join(patterns)


ALLOWED_ORIGIN_REGEX = _build_origin_regex()

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["*"],
    max_age=86400,
)

# Registro Modular de Rotas
app.include_router(auth.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(threads.router, prefix="/api")
app.include_router(messages.router, prefix="/api")
app.include_router(tools.router, prefix="/api")
app.include_router(system.router, prefix="/api")
app.include_router(settings.router, prefix="/api")
app.include_router(agent.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(pair.router, prefix="/api")
app.include_router(device.router, prefix="/api")
app.include_router(voice.router, prefix="/api")
app.include_router(host.router, prefix="/api")


@app.get("/")
async def root():
    """Rota raiz da API do Charlie Cloud Brain."""
    return {
        "status": "online",
        "service": "Charlie Cloud Brain API",
        "version": "2.0.0",
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/health")
@app.get("/api/health")
async def health_check():
    """Healthcheck rápido e diagnóstico público seguro (sem vazar erros internos de infraestrutura)."""
    from api.db import get_or_init_db_pool
    pool = await get_or_init_db_pool()
    return {
        "status": "ok",
        "service": "charlie-api",
        "version": "2.0.0",
        "database_connected": pool is not None,
        "database_status": "connected" if pool is not None else "unavailable",
    }


if __name__ == "__main__":
    import os
    import uvicorn

    port = int(os.getenv("PORT", "8005"))
    host = os.getenv("HOST", "0.0.0.0")
    reload = os.getenv("ENV") != "production" and not os.getenv("PORT")
    uvicorn.run("api.main:app", host=host, port=port, reload=reload)
