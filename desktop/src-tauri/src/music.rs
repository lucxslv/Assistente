//! Música no Desktop sem programas instalados à parte.
//!
//! O `yt-dlp.exe` vai dentro do instalador (sidecar em `bundle.externalBin`) e baixa o
//! áudio para uma pasta temporária; a interface toca o arquivo com um `<audio>` do próprio
//! WebView. Tocar o link do YouTube direto no WebView não funciona: o YouTube responde 403
//! a pedidos sem intervalo de bytes fechado, e o yt-dlp já baixa em pedaços.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// Músicas mais longas que isto ficam de fora da busca (lives e vídeos de horas).
const MAX_DURATION_SECONDS: u32 = 20 * 60;

#[derive(Serialize)]
pub struct MusicTrack {
    pub title: String,
    pub path: String,
    pub mime: String,
}

fn music_dir() -> PathBuf {
    std::env::temp_dir().join("charlie-music")
}

/// O sidecar fica ao lado do executável (o Tauri tira o sufixo do target ao empacotar
/// e copia o binário para `target/<perfil>` no `tauri dev`). Fora disso, usa o PATH.
fn yt_dlp_program() -> PathBuf {
    let name = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
    if let Some(dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf)) {
        let bundled = dir.join(name);
        if bundled.exists() {
            return bundled;
        }
    }
    PathBuf::from(name)
}

fn mime_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("m4a") | Some("mp4") => "audio/mp4",
        Some("webm") => "audio/webm",
        Some("opus") | Some("ogg") => "audio/ogg",
        Some("mp3") => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

fn clear_previous_tracks(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Busca `query` no YouTube e baixa o áudio da primeira música com até 20 minutos.
#[tauri::command]
pub async fn download_music(query: String) -> Result<MusicTrack, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err("Informe a música ou o artista que deseja ouvir.".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let dir = music_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Não foi possível criar a pasta de música: {}", e))?;
        clear_previous_tracks(&dir);

        let template = dir.join("track.%(ext)s");
        let duration_filter = format!("duration < {} & !is_live", MAX_DURATION_SECONDS);
        let mut cmd = std::process::Command::new(yt_dlp_program());
        cmd.args([
            "--no-playlist",
            "--no-warnings",
            "--no-progress",
            "--socket-timeout",
            "20",
            "-f",
            "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
            "--match-filter",
            duration_filter.as_str(),
            "--max-downloads",
            "1",
            // --print desliga o download por padrão; --no-simulate o mantém.
            "--no-simulate",
            "--print",
            "title",
            "--print",
            "after_move:filepath",
            "-o",
        ]);
        cmd.arg(&template);
        cmd.arg(format!("ytsearch5:{}", query));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        let output = cmd.output().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "yt-dlp não encontrado: reinstale o Charlie.".to_string()
            } else {
                format!("Falha ao iniciar o yt-dlp: {}", e)
            }
        })?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let lines: Vec<&str> = stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        // Código 101 = parou de propósito em --max-downloads.
        let code = output.status.code().unwrap_or(-1);
        let path = lines.last().map(PathBuf::from).filter(|p| p.exists());
        match path {
            Some(path) if code == 0 || code == 101 => {
                let title = if lines.len() >= 2 { lines[lines.len() - 2].to_string() } else { query.clone() };
                Ok(MusicTrack {
                    title,
                    mime: mime_for(&path).to_string(),
                    path: path.to_string_lossy().to_string(),
                })
            }
            _ if code == 0 || code == 101 => Err("Não encontrei uma música com até 20 minutos para essa busca.".into()),
            _ => {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let reason = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("erro desconhecido");
                Err(format!("Falha ao baixar a música: {}", reason.trim()))
            }
        }
    })
    .await
    .map_err(|e| format!("Erro interno ao baixar a música: {}", e))?
}

/// Devolve os bytes de uma música baixada por `download_music` (só dessa pasta).
#[tauri::command]
pub fn read_music_file(path: String) -> Result<tauri::ipc::Response, String> {
    let dir = music_dir().canonicalize().map_err(|_| "Nenhuma música baixada.".to_string())?;
    let file = PathBuf::from(path).canonicalize().map_err(|_| "Arquivo de música não encontrado.".to_string())?;
    if !file.starts_with(&dir) {
        return Err("Acesso negado: o arquivo não é uma música baixada pelo Charlie.".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| format!("Falha ao ler a música: {}", e))?;
    Ok(tauri::ipc::Response::new(bytes))
}
