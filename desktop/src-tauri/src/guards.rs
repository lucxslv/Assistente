//! Proteções das ações no PC: comandos destrutivos e caminhos sensíveis.
//!
//! Espelham `validate_system_command` (tools/system_control.py) e `is_blocked_path`
//! (tools/file_explorer.py) do motor Python. Ficam no Rust, onde a ação acontece, para
//! que nenhum caminho (despachante TS, painel lateral, fila da nuvem) consiga contorná-las.
//! Ao mudar uma regra aqui, mude a do Python também, até o executor ser único (plano E7).

use regex::Regex;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

/// Cada regra bloqueia quando TODAS as expressões casam. As do Python usam lookahead
/// e lookbehind, que o crate `regex` não tem; aqui viram conjunções equivalentes.
static BLOCKED_COMMANDS: LazyLock<Vec<(Vec<Regex>, &'static str)>> = LazyLock::new(|| {
    let rule = |patterns: &[&str], reason: &'static str| {
        let compiled = patterns
            .iter()
            .map(|p| Regex::new(&format!("(?i){}", p)).expect("regra de comando inválida"))
            .collect();
        (compiled, reason)
    };
    vec![
        rule(&[r"\b(?:rmdir|rd)\s+/s\b"], "remoção recursiva de diretórios via CMD"),
        rule(&[r"(?:^|[^-\w])format(?:\.exe)?\s+[a-z]:"], "formatação de unidade de disco"),
        rule(&[r"\bdel\s+(?:/[a-z0-9_-]+\s+)*c:"], "exclusão em massa na raiz do disco C:"),
        // Python: \bRemove-Item\b(?=.*(?:-r|-recurse))(?=.*[cC]:)
        rule(
            &[r"\bRemove-Item\b.*(?:-r|-recurse)", r"\bRemove-Item\b.*c:"],
            "exclusão recursiva do PowerShell visando o disco C:",
        ),
        // Python: \brm\b(?=.*-(?:r|rf|fr))(?=.*[cC]:)
        rule(&[r"\brm\b.*-(?:r|rf|fr)", r"\brm\b.*c:"], "exclusão recursiva visando o disco C:"),
        rule(&[r"\bClear-Disk\b"], "limpeza/formatação de disco físico"),
        rule(&[r"\bStop-Computer\b"], "desligamento forçado de máquina via PowerShell"),
        rule(&[r"\bdiskpart\b"], "manipulação de partições em baixo nível"),
        rule(&[r"\bbcdedit\b"], "alteração dos registros de boot do Windows"),
        rule(&[r"\bvssadmin\s+delete\s+shadows\b"], "exclusão de cópias de sombra"),
        rule(&[r"\b(?:rm\s+-rf\s+/|mkfs\b|dd\s+if=)"], "comandos destrutivos de formato/disco"),
    ]
});

/// `Err` com a mensagem para o usuário quando o comando é destrutivo.
pub fn check_command(command: &str) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Ok(());
    }
    for (patterns, reason) in BLOCKED_COMMANDS.iter() {
        if patterns.iter().all(|re| re.is_match(command)) {
            return Err(format!(
                "Segurança: o comando foi bloqueado pelas políticas de proteção do Charlie por conter instruções potencialmente destrutivas ({}).",
                reason
            ));
        }
    }
    Ok(())
}

/// Trechos que, no nome do arquivo, indicam credenciais ou configuração interna.
const SENSITIVE_NAME_PATTERNS: &[&str] = &[
    ".env", ".git", ".github", ".gitignore", ".vercelignore", ".aws", ".ssh", "id_rsa",
    "id_ed25519", "credentials", "secrets", "token", "supabase", "config.py", "service_account",
];

/// Pastas cujo conteúdo inteiro é sensível (o Python só olhava o nome final, e
/// `.ssh/config` passava).
const SENSITIVE_DIRS: &[&str] = &[".ssh", ".aws", ".gnupg", ".git"];

const SYSTEM_DIRS: &[&str] = &["windows", "system32", "syswow64", "$recycle.bin", "system volume information"];

const SENSITIVE_MESSAGE: &str = "Acesso negado: arquivos de configuração interna, credenciais ou segredos são estritamente protegidos.";
const SYSTEM_MESSAGE: &str = "Acesso negado: diretórios críticos do sistema operacional são protegidos contra manipulação.";

/// Resolve `.` e `..` sem tocar no disco (o arquivo pode ainda não existir).
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn check_components(path: &Path) -> Result<(), String> {
    let names: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(name) => Some(name.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect();

    if names.iter().any(|n| SYSTEM_DIRS.contains(&n.as_str())) {
        return Err(SYSTEM_MESSAGE.into());
    }
    // A pasta sensível em si (listar `.gnupg`) e qualquer coisa dentro dela.
    if names.iter().any(|n| SENSITIVE_DIRS.contains(&n.as_str())) {
        return Err(SENSITIVE_MESSAGE.into());
    }
    if let Some(file_name) = names.last() {
        if SENSITIVE_NAME_PATTERNS.iter().any(|p| file_name.contains(p)) {
            return Err(SENSITIVE_MESSAGE.into());
        }
    }
    Ok(())
}

/// Links seguidos no máximo (evita laço entre links).
const MAX_LINK_DEPTH: usize = 16;

/// `Err` com a mensagem para o usuário quando o caminho é sensível ou do sistema.
///
/// Confere o caminho como foi escrito e, componente por componente, o destino de cada
/// link simbólico ou junção, **mesmo quando o destino ainda não existe**. Sem isso, um
/// link quebrado `Documentos/x -> ~/.ssh` passava (o `canonicalize` falha nele) e a
/// escrita criava o arquivo dentro da pasta protegida.
pub fn check_path(path: &Path) -> Result<(), String> {
    check_path_depth(&normalize(path), 0)
}

fn check_path_depth(path: &Path, depth: usize) -> Result<(), String> {
    if depth > MAX_LINK_DEPTH {
        return Err("Acesso negado: links demais no caminho.".into());
    }
    check_components(path)?;

    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component.as_os_str());
        let Ok(meta) = std::fs::symlink_metadata(&current) else {
            break; // daqui em diante nada existe: não há mais links para seguir
        };
        // No Windows, `is_symlink` também vale para junções.
        if meta.file_type().is_symlink() {
            let target = std::fs::read_link(&current).map_err(|_| SENSITIVE_MESSAGE.to_string())?;
            let base = current.parent().map(Path::to_path_buf).unwrap_or_default();
            let resolved = if target.is_absolute() { target } else { base.join(target) };
            let rest = path.strip_prefix(&current).unwrap_or(Path::new(""));
            return check_path_depth(&normalize(&resolved.join(rest)), depth + 1);
        }
    }
    Ok(())
}

// Os caminhos dos testes usam a sintaxe do Windows.
#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn blocks_the_same_commands_as_python() {
        for cmd in [
            "rmdir /s /q C:\\",
            "rd /S C:\\Users",
            "format C: /y",
            "format.exe d:",
            "del /f /q C:\\*",
            "Remove-Item -Path C:\\ -Recurse -Force",
            "Remove-Item C:\\temp -r",
            "rm -rf C:/Users",
            "Clear-Disk -Number 0",
            "Stop-Computer -Force",
            "diskpart",
            "bcdedit /set safeboot",
            "vssadmin delete shadows /all",
            "rm -rf /",
            "dd if=/dev/zero of=/dev/sda",
        ] {
            assert!(check_command(cmd).is_err(), "deveria bloquear: {}", cmd);
        }
    }

    #[test]
    fn allows_ordinary_commands() {
        for cmd in [
            "",
            "Get-ChildItem C:\\Users",
            "dir C:\\Users\\lucas\\Documents",
            "Remove-Item .\\build -Recurse",       // recursivo, mas fora de C:
            "Remove-Item C:\\temp\\arquivo.txt",   // C:, mas não recursivo
            "npm run format -- src",              // 'format' sem unidade
            "Get-Content notas.txt | Format-Table",
            "git status",
        ] {
            assert!(check_command(cmd).is_ok(), "não deveria bloquear: {}", cmd);
        }
    }

    #[test]
    fn blocks_sensitive_files_and_folders() {
        for p in [
            "C:\\Users\\a\\projeto\\.env",
            "C:\\Users\\a\\projeto\\.env.local",
            "C:\\Users\\a\\.ssh\\id_rsa",
            "C:\\Users\\a\\.ssh\\config",
            "C:\\Users\\a\\.aws\\config",
            "C:\\Users\\a\\.gnupg",
            "C:\\Users\\a\\.ssh",
            "C:\\Users\\a\\projeto\\.git\\HEAD",
            "C:\\Users\\a\\Downloads\\credentials.json",
            "C:\\Users\\a\\Documents\\..\\.ssh\\known_hosts",
        ] {
            assert!(check_path(Path::new(p)).is_err(), "deveria bloquear: {}", p);
        }
    }

    #[test]
    fn blocks_system_folders() {
        for p in ["C:\\Windows\\System32\\drivers\\etc\\hosts", "C:\\Windows\\win.ini", "C:\\$Recycle.Bin\\x"] {
            assert!(check_path(Path::new(p)).is_err(), "deveria bloquear: {}", p);
        }
    }

    #[test]
    fn allows_user_files() {
        for p in [
            "C:\\Users\\a\\Documents\\relatorio.md",
            "C:\\Users\\a\\OneDrive\\Área de Trabalho\\landing\\index.html",
            "C:\\Users\\a\\Downloads",
            "C:\\Users\\a\\projeto\\src\\environment.ts",
        ] {
            assert!(check_path(Path::new(p)).is_ok(), "não deveria bloquear: {}", p);
        }
    }

    #[test]
    fn follows_junctions_into_protected_folders() {
        // Uma junção dentro de uma pasta comum que aponta para a pasta do Windows.
        let base = std::env::temp_dir().join(format!("charlie-guard-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let link = base.join("atalho");
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
        let created = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link)
            .arg(&windir)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if created {
            assert!(check_path(&link.join("win.ini")).is_err());
            let _ = std::fs::remove_dir(&link);
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn follows_dangling_links_into_protected_folders() {
        // Junção numa pasta comum apontando para uma `.ssh` que ainda não existe:
        // o canonicalize falha nela, mas o destino é protegido.
        let base = std::env::temp_dir().join(format!("charlie-guard-dangling-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("pasta-comum")).unwrap();
        let link = base.join("pasta-comum").join("atalho");
        let created = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link)
            .arg(base.join(".ssh"))
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        assert!(created, "mklink /J falhou no runner");
        assert!(!base.join(".ssh").exists());
        assert!(check_path(&link.join("new_key")).is_err());
        assert!(check_path(&link).is_err());
        // Um arquivo comum ao lado do link continua permitido.
        assert!(check_path(&base.join("pasta-comum").join("notas.txt")).is_ok());
        let _ = std::fs::remove_dir(&link);
        let _ = std::fs::remove_dir_all(&base);
    }
}
