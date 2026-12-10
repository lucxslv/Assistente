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
    if let Some((file_name, dirs)) = names.split_last() {
        if SENSITIVE_NAME_PATTERNS.iter().any(|p| file_name.contains(p)) {
            return Err(SENSITIVE_MESSAGE.into());
        }
        if dirs.iter().any(|d| SENSITIVE_DIRS.contains(&d.as_str())) {
            return Err(SENSITIVE_MESSAGE.into());
        }
    }
    Ok(())
}

/// O ancestral mais próximo que existe, resolvido no disco (segue junções e links).
fn canonical_existing(path: &Path) -> Option<PathBuf> {
    let mut current = path;
    loop {
        if let Ok(resolved) = current.canonicalize() {
            let rest = path.strip_prefix(current).ok()?;
            return Some(resolved.join(rest));
        }
        current = current.parent()?;
    }
}

/// `Err` com a mensagem para o usuário quando o caminho é sensível ou do sistema.
pub fn check_path(path: &Path) -> Result<(), String> {
    check_components(&normalize(path))?;
    if let Some(real) = canonical_existing(path) {
        check_components(&normalize(&real))?;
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
}
