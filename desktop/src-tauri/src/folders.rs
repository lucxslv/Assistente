//! Caminho que o LLM escreve -> caminho real no PC do usuário (executor do Desktop).
//!
//! Mesmas regras do motor Python (tools/user_folders.py), lidas de
//! shared/tools/user-folders.json. Onde cada pasta fica vem das Known Folders do
//! Windows (crate `dirs`, que usa SHGetKnownFolderPath): OneDrive, idioma do Windows e
//! pasta movida pelo usuário não mudam mais o resultado.
//! Casos comuns aos dois lados: shared/tools/user-folders.test-cases.json.
//! Plano: docs/plans/2026-12-10-executor-unico.md (E2).

use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

#[derive(Deserialize)]
struct RelativeRules {
    search_existing_in: Vec<String>,
    new_under: String,
}

#[derive(Deserialize)]
struct Rules {
    empty_path: String,
    relative: RelativeRules,
    natural_prefixes: Vec<String>,
    aliases: HashMap<String, Vec<String>>,
}

static RULES: LazyLock<Rules> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../shared/tools/user-folders.json"))
        .expect("shared/tools/user-folders.json inválido")
});

/// alias em minúsculas -> chave da pasta ("documentos" -> "documents").
static ALIAS_INDEX: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    RULES
        .aliases
        .iter()
        .flat_map(|(key, aliases)| aliases.iter().map(move |alias| (alias.to_lowercase(), key.clone())))
        .collect()
});

/// Pasta do usuário segundo o Windows; sem a API, o perfil + nome padrão.
pub fn known_user_folder(key: &str) -> PathBuf {
    let found = match key {
        "desktop" => dirs::desktop_dir(),
        "documents" => dirs::document_dir(),
        "downloads" => dirs::download_dir(),
        "pictures" => dirs::picture_dir(),
        "music" => dirs::audio_dir(),
        "videos" => dirs::video_dir(),
        "profile" => dirs::home_dir(),
        _ => None,
    };
    found.unwrap_or_else(|| {
        let home = dirs::home_dir()
            .or_else(|| std::env::var("USERPROFILE").ok().map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("C:\\"));
        let name = match key {
            "desktop" => "Desktop",
            "documents" => "Documents",
            "downloads" => "Downloads",
            "pictures" => "Pictures",
            "music" => "Music",
            "videos" => "Videos",
            _ => "",
        };
        if name.is_empty() { home } else { home.join(name) }
    })
}

fn strip_quotes(text: &str) -> &str {
    text.trim().trim_matches(|c| c == '\'' || c == '"')
}

fn segments(text: &str) -> Vec<String> {
    text.replace('\\', "/")
        .split('/')
        .filter(|part| !part.is_empty())
        .map(String::from)
        .collect()
}

fn join(base: PathBuf, parts: &[String]) -> PathBuf {
    let mut path = base;
    for part in parts {
        path.push(part);
    }
    path
}

fn alias_path(parts: &[String], folder: &dyn Fn(&str) -> PathBuf) -> Option<PathBuf> {
    let first = parts.first()?;
    let key = ALIAS_INDEX.get(&first.to_lowercase())?;
    Some(join(folder(key), &parts[1..]))
}

fn is_absolute(text: &str) -> bool {
    let bytes = text.as_bytes();
    (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
        || text.starts_with("\\\\")
        || text.starts_with("//")
}

/// Resolve com as pastas e a checagem de existência injetadas (os testes simulam o disco).
pub fn resolve_user_path_with(
    raw: &str,
    folder: &dyn Fn(&str) -> PathBuf,
    exists: &dyn Fn(&Path) -> bool,
) -> PathBuf {
    let mut text: String = strip_quotes(raw).to_string();
    let lower = text.to_lowercase();
    for prefix in &RULES.natural_prefixes {
        if lower.starts_with(prefix.as_str()) {
            text = text.chars().skip(prefix.chars().count()).collect();
            break;
        }
    }
    let text = strip_quotes(&text).to_string();

    if text.is_empty() || text == "." {
        return folder(&RULES.empty_path);
    }

    if let Some(rest) = text.strip_prefix('~') {
        let parts = segments(rest);
        return alias_path(&parts, folder).unwrap_or_else(|| join(folder("profile"), &parts));
    }

    let parts = segments(&text);
    if let Some(path) = alias_path(&parts, folder) {
        return path;
    }

    if is_absolute(&text) {
        // C:\Users\<qualquer>\[OneDrive\]<pasta conhecida>\...: o LLM costuma inventar o
        // usuário ou esquecer o OneDrive; vale a pasta real deste PC.
        if parts.len() >= 3 && parts[1].to_lowercase() == "users" {
            let mut tail = &parts[3..];
            if tail.first().map(|p| p.to_lowercase() == "onedrive").unwrap_or(false) {
                tail = &tail[1..];
            }
            if let Some(path) = alias_path(tail, folder) {
                return path;
            }
        }
        return PathBuf::from(text);
    }

    // Relativo: o que já existe numa pasta do usuário; senão, cria na pasta padrão.
    for key in &RULES.relative.search_existing_in {
        let candidate = join(folder(key), &parts);
        if exists(&candidate) {
            return candidate;
        }
    }
    join(folder(&RULES.relative.new_under), &parts)
}

pub fn resolve_user_path(raw: &str) -> PathBuf {
    resolve_user_path_with(raw, &known_user_folder, &|path: &Path| path.exists())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        input: String,
        folder: Option<String>,
        rest: Option<String>,
        path: Option<String>,
    }

    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
    }

    #[test]
    fn shared_cases_match_python() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../../shared/tools/user-folders.test-cases.json")).unwrap();
        assert!(cases.cases.len() >= 30);
        for case in &cases.cases {
            let expected = match (&case.path, &case.folder) {
                (Some(path), _) => PathBuf::from(path),
                (None, Some(folder)) => join(known_user_folder(folder), &segments(case.rest.as_deref().unwrap_or(""))),
                _ => panic!("caso sem 'path' nem 'folder': {}", case.input),
            };
            assert_eq!(resolve_user_path(&case.input), expected, "entrada: {:?}", case.input);
        }
    }

    fn fake_folder(key: &str) -> PathBuf {
        PathBuf::from(format!("C:\\Fake\\{}", key))
    }

    #[test]
    fn relative_path_prefers_what_already_exists() {
        let exists = |p: &Path| p == Path::new("C:\\Fake\\downloads\\projeto");
        assert_eq!(
            resolve_user_path_with("projeto", &fake_folder, &exists),
            PathBuf::from("C:\\Fake\\downloads\\projeto")
        );
        assert_eq!(
            resolve_user_path_with("novo", &fake_folder, &|_| false),
            PathBuf::from("C:\\Fake\\desktop\\novo")
        );
    }

    #[test]
    fn known_folders_come_from_windows() {
        for key in ["desktop", "documents", "downloads", "pictures", "music", "videos", "profile"] {
            let path = known_user_folder(key);
            assert!(path.is_absolute(), "{} -> {:?}", key, path);
        }
        assert!(known_user_folder("documents").starts_with(known_user_folder("profile"))
            || known_user_folder("documents").exists());
    }

    #[test]
    fn accented_prefix_is_removed_by_characters() {
        assert_eq!(
            resolve_user_path_with("Diretório do Documentos/x", &fake_folder, &|_| false),
            PathBuf::from("C:\\Fake\\documents\\x")
        );
    }
}
