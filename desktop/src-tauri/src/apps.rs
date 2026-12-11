//! Fechar aplicativos (manage_application action='close', plano E3).
//!
//! Mesma tabela de processos e mesmas mensagens do motor Python
//! (tools/app_launcher.py::COMMON_APPS). Abrir continua no despachante TS.

/// Nome dado pelo usuário -> executável do processo (igual ao COMMON_APPS do Python).
const KNOWN_PROCESSES: &[(&str, &str)] = &[
    ("terminal", "WindowsTerminal.exe"),
    ("windows terminal", "WindowsTerminal.exe"),
    ("wt", "WindowsTerminal.exe"),
    ("powershell", "powershell.exe"),
    ("cmd", "cmd.exe"),
    ("prompt", "cmd.exe"),
    ("prompt de comando", "cmd.exe"),
    ("explorer", "explorer.exe"),
    ("explorador", "explorer.exe"),
    ("explorador de arquivos", "explorer.exe"),
    ("arquivos", "explorer.exe"),
    ("chrome", "chrome.exe"),
    ("google chrome", "chrome.exe"),
    ("brave", "brave.exe"),
    ("vscode", "Code.exe"),
    ("code", "Code.exe"),
    ("visual studio code", "Code.exe"),
    ("spotify", "Spotify.exe"),
    ("calc", "CalculatorApp.exe"),
    ("calculadora", "CalculatorApp.exe"),
    ("notepad", "notepad.exe"),
    ("bloco de notas", "notepad.exe"),
    ("discord", "Discord.exe"),
    ("edge", "msedge.exe"),
    ("microsoft edge", "msedge.exe"),
    ("whatsapp", "WhatsApp.exe"),
];

const FORBIDDEN: &[char] = &['&', '|', ';', '>', '<', '`', '$', '\n', '\r', '"', '\''];

/// Executável a encerrar para `app_name`, ou Err com a mensagem de segurança.
pub fn process_for(app_name: &str) -> Result<String, String> {
    let key = app_name.trim().to_lowercase();
    if key.is_empty() || key.chars().any(|c| FORBIDDEN.contains(&c)) {
        return Err(format!(
            "Segurança: Nome de aplicativo inválido ou contendo caracteres proibidos ({}).",
            app_name
        ));
    }
    Ok(KNOWN_PROCESSES
        .iter()
        .find(|(name, _)| *name == key)
        .map(|(_, process)| process.to_string())
        .unwrap_or_else(|| if key.ends_with(".exe") { key.clone() } else { format!("{}.exe", key) }))
}

#[tauri::command]
pub async fn close_application(app_name: String) -> Result<String, String> {
    let process = process_for(&app_name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/IM", process.as_str(), "/F"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let output = cmd.output().map_err(|e| format!("Erro ao tentar fechar o aplicativo '{}': {}", app_name, e))?;
        if output.status.success() {
            Ok(format!("Aplicativo '{}' ({}) fechado com sucesso.", app_name, process))
        } else {
            Err(format!(
                "Não foi possível fechar '{}'. Pode ser que ele não esteja aberto ou exija permissões de administrador.",
                app_name
            ))
        }
    })
    .await
    .map_err(|e| format!("Erro interno ao fechar o aplicativo: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_names_like_python() {
        assert_eq!(process_for("Spotify").unwrap(), "Spotify.exe");
        assert_eq!(process_for(" Bloco de Notas ").unwrap(), "notepad.exe");
        assert_eq!(process_for("calculadora").unwrap(), "CalculatorApp.exe");
        assert_eq!(process_for("obs64").unwrap(), "obs64.exe");
        assert_eq!(process_for("obs64.exe").unwrap(), "obs64.exe");
    }

    #[test]
    fn refuses_shell_metacharacters() {
        for bad in ["chrome & del C:\\x", "a|b", "x; y", "$(calc)", "`x`", "a\"b", ""] {
            assert!(process_for(bad).unwrap_err().starts_with("Segurança"), "{:?}", bad);
        }
    }

    #[cfg(windows)]
    #[test]
    fn closing_something_not_running_is_an_honest_error() {
        let err = tauri::async_runtime::block_on(close_application("charlie_app_inexistente_xyz".into())).unwrap_err();
        assert!(err.starts_with("Não foi possível fechar"), "{}", err);
    }
}
