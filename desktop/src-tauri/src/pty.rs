//! Terminal interativo (PTY) do painel do app: o usuário digita, o shell responde.
//!
//! Só a interface chama estes comandos, a partir do teclado do usuário. Os comandos que
//! o Charlie executa continuam passando por `execute_system_command` (com `guards` e
//! aprovação); o PTY não é exposto ao executor de ferramentas.
//!
//! Saída: eventos `pty://data` ({ id, data }) e `pty://exit` ({ id, code }).
//!
//! Cada sessão pertence à janela que a abriu: quando ela é destruída (por exemplo a janela
//! própria do painel), `kill_owned_by` encerra os shells dela.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, WebviewWindow};

const MAX_SESSIONS: usize = 8;

struct PtySession {
    /// Rótulo da janela que abriu a sessão.
    owner: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

fn sessions() -> &'static Mutex<HashMap<String, PtySession>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, PtySession>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Clone, Serialize)]
struct PtyData {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct PtyExit {
    id: String,
    code: Option<u32>,
}

#[derive(Serialize)]
pub struct PtyInfo {
    pub id: String,
    pub shell: String,
    pub cwd: String,
}

fn default_shell() -> (String, Vec<String>) {
    #[cfg(windows)]
    {
        // PowerShell 7 quando instalado; senão o Windows PowerShell que sempre existe.
        let pwsh = std::env::var("ProgramFiles")
            .map(|p| std::path::Path::new(&p).join("PowerShell").join("7").join("pwsh.exe"))
            .ok()
            .filter(|p| p.exists());
        match pwsh {
            Some(p) => (p.to_string_lossy().to_string(), vec!["-NoLogo".into()]),
            None => ("powershell.exe".into(), vec!["-NoLogo".into()]),
        }
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
        (shell, vec!["-l".into()])
    }
}

/// Divide bytes em texto UTF-8 válido e uma sobra (caractere cortado no fim do bloco).
fn split_utf8(buf: &[u8]) -> (String, Vec<u8>) {
    match std::str::from_utf8(buf) {
        Ok(s) => (s.to_string(), Vec::new()),
        Err(e) => {
            let valid = e.valid_up_to();
            match e.error_len() {
                // Sequência incompleta no fim: guarda para o próximo bloco.
                None => (String::from_utf8_lossy(&buf[..valid]).to_string(), buf[valid..].to_vec()),
                // Byte inválido no meio: troca por U+FFFD e segue.
                Some(_) => (String::from_utf8_lossy(buf).to_string(), Vec::new()),
            }
        }
    }
}

fn next_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(1);
    format!("pty_{}", N.fetch_add(1, Ordering::Relaxed))
}

#[tauri::command]
pub fn pty_spawn(app: AppHandle, window: WebviewWindow, cwd: Option<String>, cols: Option<u16>, rows: Option<u16>) -> Result<PtyInfo, String> {
    if sessions().lock().map_err(|_| "PTY indisponível")?.len() >= MAX_SESSIONS {
        return Err(format!("Limite de {} terminais abertos.", MAX_SESSIONS));
    }
    let dir = match cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => crate::folders::resolve_user_path(c),
        None => crate::folders::known_user_folder("profile"),
    };
    if !dir.is_dir() {
        return Err(format!("Pasta não encontrada: {}", dir.display()));
    }

    let pair = native_pty_system()
        .openpty(PtySize { rows: rows.unwrap_or(24).max(2), cols: cols.unwrap_or(80).max(10), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| format!("Não foi possível abrir o terminal: {}", e))?;

    let (shell, args) = default_shell();
    let mut cmd = CommandBuilder::new(&shell);
    cmd.args(&args);
    cmd.cwd(&dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair.slave.spawn_command(cmd).map_err(|e| format!("Não foi possível iniciar {}: {}", shell, e))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let id = next_id();
    let owner = window.label().to_string();
    {
        let mut map = sessions().lock().map_err(|_| "PTY indisponível")?;
        map.insert(id.clone(), PtySession { owner, master: pair.master, writer, child });
        // A janela pode ter fechado enquanto o shell subia: aí `kill_owned_by` já rodou sem
        // ver esta sessão. Uma janela destruída responde erro, então o shell é encerrado aqui.
        if window.is_visible().is_err() {
            if let Some(s) = map.get_mut(&id) {
                let _ = s.child.kill();
            }
        }
    }

    let reader_id = id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let (text, rest) = split_utf8(&pending);
                    pending = rest;
                    if !text.is_empty() {
                        let _ = app.emit("pty://data", PtyData { id: reader_id.clone(), data: text });
                    }
                }
            }
        }
        let code = sessions()
            .lock()
            .ok()
            .and_then(|mut s| s.remove(&reader_id))
            .and_then(|mut s| s.child.wait().ok())
            .map(|status| status.exit_code());
        let _ = app.emit("pty://exit", PtyExit { id: reader_id, code });
    });

    Ok(PtyInfo { id, shell, cwd: dir.to_string_lossy().to_string() })
}

#[tauri::command]
pub fn pty_write(id: String, data: String) -> Result<(), String> {
    let mut map = sessions().lock().map_err(|_| "PTY indisponível")?;
    let s = map.get_mut(&id).ok_or("Terminal encerrado.")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(id: String, cols: u16, rows: u16) -> Result<(), String> {
    let map = sessions().lock().map_err(|_| "PTY indisponível")?;
    let s = map.get(&id).ok_or("Terminal encerrado.")?;
    s.master
        .resize(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(id: String) -> Result<(), String> {
    // Matar o processo fecha o PTY; a thread de leitura remove a sessão e emite `pty://exit`.
    let mut map = sessions().lock().map_err(|_| "PTY indisponível")?;
    if let Some(s) = map.get_mut(&id) {
        let _ = s.child.kill();
    }
    Ok(())
}

/// Encerra os shells abertos pela janela `label` (chamado quando ela é destruída).
pub fn kill_owned_by(label: &str) {
    if let Ok(mut map) = sessions().lock() {
        for s in map.values_mut().filter(|s| s.owner == label) {
            let _ = s.child.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::split_utf8;

    #[test]
    fn keeps_incomplete_utf8_for_next_chunk() {
        let bytes = "ação".as_bytes();
        let (text, rest) = split_utf8(&bytes[..2]); // "a" + primeiro byte de "ç"
        assert_eq!(text, "a");
        assert_eq!(rest, vec![bytes[1]]);
        let mut joined = rest;
        joined.extend_from_slice(&bytes[2..]);
        assert_eq!(split_utf8(&joined), ("ção".to_string(), Vec::new()));
    }

    #[test]
    fn replaces_invalid_bytes() {
        let (text, rest) = split_utf8(&[b'a', 0xff, b'b']);
        assert_eq!(text, "a\u{fffd}b");
        assert!(rest.is_empty());
    }
}
