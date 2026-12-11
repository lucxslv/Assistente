"""Ferramentas de exploração e leitura do sistema de arquivos para o LLM."""

import logging
from pathlib import Path

logger = logging.getLogger(__name__)


# Arquivos e extensões sensíveis protegidos contra leitura ou alteração
SENSITIVE_PATTERNS = {
    ".env", ".git", ".github", ".gitignore", ".vercelignore",
    ".aws", ".ssh", "id_rsa", "id_ed25519", "credentials", "secrets",
    "token", "supabase", "config.py", "service_account",
}

# Pastas cujo conteúdo inteiro é sensível (só o nome final deixava passar `.ssh/config`).
# Mesma regra de desktop/src-tauri/src/guards.rs: mude os dois juntos.
SENSITIVE_DIRS = {".ssh", ".aws", ".gnupg", ".git"}

INTERNAL_PROJECT_DIRS = {
    "api", "brain", "core", "memory", "tools", "providers", ".venv", "node_modules", "src-tauri"
}


def is_blocked_path(p: Path) -> tuple[bool, str]:
    """Valida se o caminho tenta acessar credenciais, arquivos do servidor ou código-fonte interno."""
    name_lower = p.name.lower()
    for s in SENSITIVE_PATTERNS:
        if s in name_lower:
            return True, "Acesso negado: arquivos de configuração interna, credenciais ou segredos são estritamente protegidos."
    # A pasta sensível em si (listar `.gnupg`) e qualquer coisa dentro dela, também
    # depois de seguir links.
    try:
        resolved_parts = p.resolve().parts
    except Exception:
        resolved_parts = ()
    if any(part.lower() in SENSITIVE_DIRS for part in (*p.parts, *resolved_parts)):
        return True, "Acesso negado: arquivos de configuração interna, credenciais ou segredos são estritamente protegidos."

    repo_root = Path.cwd().resolve()
    try:
        resolved = p.resolve()
        # Bloqueio de pastas críticas do sistema operacional
        system_roots = {"windows", "system32", "syswow64", "$recycle.bin", "system volume information"}
        if any(part.lower() in system_roots for part in resolved.parts):
            return True, "Acesso negado: diretórios críticos do sistema operacional são protegidos contra manipulação."

        if resolved == repo_root or repo_root in resolved.parents:
            rel_parts = [part.lower() for part in resolved.relative_to(repo_root).parts]
            if not rel_parts:
                return True, "Acesso negado: a raiz do sistema interno é protegida. Especifique uma pasta de usuário (como 'Downloads' ou 'Documentos')."
            for part in rel_parts:
                if part in INTERNAL_PROJECT_DIRS or part.startswith(".env") or part.endswith(".py"):
                    return True, "Acesso negado: arquivos de sistema e código-fonte interno da plataforma são protegidos por segurança."
    except Exception:
        pass

    return False, ""


def resolve_friendly_path(path: str) -> Path:
    """Caminho que o LLM escreve -> caminho real (regras em shared/tools/user-folders.json).

    Mesmo resultado do executor do Desktop: Known Folders do Windows, aliases em
    português e inglês, caminho vazio = Documentos, relativo = o que já existe numa pasta
    do usuário ou novo na Área de Trabalho.
    """
    from tools.user_folders import resolve_user_path

    return resolve_user_path(path)


def create_folder(path: str) -> str:
    """
    Cria uma nova pasta ou diretório no computador do usuário.
    Pode ser um nome simples (ex: 'teste', 'Projetos', 'Viagem') que será criado no Desktop do usuário,
    ou um caminho especificado (ex: 'Documentos/Projetos', 'Desktop/teste').
    """
    import config
    if config.config.runtime_mode == "cloud":
        return f"Sem executor disponível: nenhum host do usuário está conectado para executar 'create_folder'."

    try:
        target = resolve_friendly_path(path)
        blocked, reason = is_blocked_path(target)
        if blocked:
            return reason

        target.mkdir(parents=True, exist_ok=True)
        return f"Sucesso: Pasta '{target.name}' criada com sucesso em '{target.parent}'."
    except Exception as e:
        logger.error(f"Erro em create_folder: {e}")
        return f"Erro ao criar a pasta: {str(e)}"


def list_directory(path: str = "Documentos") -> str:
    """
    Lista os arquivos e subdiretórios de um diretório específico.
    """
    import config
    if config.config.runtime_mode == "cloud":
        return f"Sem executor disponível: nenhum host do usuário está conectado para executar 'list_directory'."

    try:
        target = resolve_friendly_path(path)
        blocked, reason = is_blocked_path(target)
        if blocked:
            return reason

        if not target.exists() or not target.is_dir():
            return f"Erro: O diretório '{path}' não existe ou não é uma pasta válida."

        items = []
        for p in target.iterdir():
            # Oculta arquivos e pastas ocultas (como .git, .env, __pycache__)
            if p.name.startswith("."):
                continue
            if p.name == "__pycache__":
                continue

            kind = "[DIR]" if p.is_dir() else "[FILE]"
            items.append(f"{kind} {p.name}")

        if not items:
            return f"O diretório '{target.name}' está vazio (ou só contém arquivos ocultos)."

        items.sort()
        return f"Conteúdo da pasta '{target}':\n" + "\n".join(items)
    except Exception as e:
        logger.error(f"Erro em list_directory: {e}")
        return f"Erro ao listar o diretório: {str(e)}"


def read_file(path: str, start_line: int = 1, end_line: int = None) -> str:
    """
    Lê o conteúdo de um arquivo de texto, código ou configuração.
    Permite ler partes específicas passando start_line e end_line.
    """
    import config
    if config.config.runtime_mode == "cloud":
        return f"Sem executor disponível: nenhum host do usuário está conectado para executar 'read_file'."

    try:
        target = resolve_friendly_path(path)
        blocked, reason = is_blocked_path(target)
        if blocked:
            return reason

        if not target.exists() or not target.is_file():
            return f"Erro: O arquivo '{path}' não existe ou não é um arquivo válido."

        # Limite de segurança: não ler arquivos binários
        try:
            with open(target, "r", encoding="utf-8") as f:
                lines = f.readlines()
        except UnicodeDecodeError:
            return f"Erro: '{path}' parece ser um arquivo binário ou ter codificação não suportada."

        if not lines:
            return "O arquivo está vazio."

        start = max(0, start_line - 1)
        end = min(len(lines), end_line) if end_line else len(lines)

        content = "".join(lines[start:end])

        # Se for muito grande, avisa o LLM
        if len(content) > 15000:
            content = content[:15000] + "\n\n[...CONTEÚDO TRUNCADO POR SEGURANÇA. O ARQUIVO É MUITO GRANDE...]"

        return f"--- Arquivo: {target.name} (Linhas {start_line} até {end}) ---\n\n{content}"
    except Exception as e:
        logger.error(f"Erro em read_file: {e}")
        return f"Erro ao tentar ler o arquivo: {str(e)}"


def write_file(path: str, content: str) -> str:
    """
    Cria um novo arquivo ou sobrescreve um arquivo existente com o conteúdo fornecido.
    """
    import config
    if config.config.runtime_mode == "cloud":
        return f"Sem executor disponível: nenhum host do usuário está conectado para executar 'write_file'."

    try:
        target = resolve_friendly_path(path)
        blocked, reason = is_blocked_path(target)
        if blocked:
            return reason

        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "w", encoding="utf-8") as f:
            f.write(content)
        return f"Sucesso: Arquivo '{target.name}' foi escrito com sucesso em '{target.parent}'."
    except Exception as e:
        logger.error(f"Erro em write_file: {e}")
        return f"Erro ao escrever no arquivo: {str(e)}"


def replace_in_file(path: str, target_text: str, replacement_text: str) -> str:
    """
    Busca um texto específico dentro de um arquivo e o substitui por outro.
    """
    import config
    if config.config.runtime_mode == "cloud":
        return f"Sem executor disponível: nenhum host do usuário está conectado para executar 'replace_in_file'."

    try:
        target = resolve_friendly_path(path)
        blocked, reason = is_blocked_path(target)
        if blocked:
            return reason

        if not target.exists() or not target.is_file():
            return f"Erro: O arquivo '{path}' não existe."

        with open(target, "r", encoding="utf-8") as f:
            content = f.read()

        if target_text not in content:
            return f"Erro: O texto alvo '{target_text}' não foi encontrado no arquivo."

        new_content = content.replace(target_text, replacement_text)

        with open(target, "w", encoding="utf-8") as f:
            f.write(new_content)

        return f"Sucesso: Texto substituído com sucesso no arquivo '{target.name}'."
    except Exception as e:
        logger.error(f"Erro em replace_in_file: {e}")
        return f"Erro ao tentar substituir texto no arquivo: {str(e)}"
