//! Processos em segundo plano no PC (plano E3): servidores de desenvolvimento,
//! builds e testes longos que o agente inicia e acompanha pelo log.
//!
//! Espelha tools/background_process.py (mesmos IDs, pasta de logs e mensagens), com
//! duas diferenças para o comportamento ser igual em toda máquina: o comando roda no
//! PowerShell (o mesmo shell do execute_command) e, sem pasta de trabalho, usa o
//! perfil do usuário (antes: a pasta do processo do backend ou do app).
//! Os processos seguem rodando se o Charlie fechar; a lista é desta sessão do app.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

struct BackgroundProcess {
    pid: u32,
    name: String,
    log_path: PathBuf,
    child: Child,
}

static PROCESSES: LazyLock<Mutex<HashMap<String, BackgroundProcess>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static COUNTER: AtomicU64 = AtomicU64::new(0);

fn logs_dir() -> PathBuf {
    std::env::temp_dir().join("charlie_process_logs")
}

fn new_id() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("proc_{:08x}", (nanos ^ n.rotate_left(32) ^ (std::process::id() as u64)) as u32)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn status_of(child: &mut Child) -> Option<i32> {
    child.try_wait().ok().flatten().map(|s| s.code().unwrap_or(-1))
}

/// O máximo lido do fim de um log por consulta: memória fixa, mesmo com logs de GB.
pub(crate) const TAIL_MAX_BYTES: u64 = 1024 * 1024;
const TAIL_CHUNK_BYTES: u64 = 64 * 1024;

/// Começo do log (para o caso de o processo morrer na largada), sem ler o resto.
fn read_head(path: &Path, max_bytes: u64) -> String {
    use std::io::Read;
    let mut head = Vec::new();
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.take(max_bytes).read_to_end(&mut head);
    }
    String::from_utf8_lossy(&head).to_string()
}

/// Últimas `max_lines` linhas do arquivo, lendo de trás para frente em blocos de 64 KiB
/// até cobri-las (no máximo TAIL_MAX_BYTES). Antes o log inteiro ia para a memória a
/// cada consulta.
pub(crate) fn tail_lines(path: &Path, max_lines: usize) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut file) = std::fs::File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut pos = len;
    let mut buf: Vec<u8> = Vec::new();
    let mut newlines = 0usize;
    while pos > 0 && len - pos < TAIL_MAX_BYTES {
        let size = TAIL_CHUNK_BYTES.min(pos).min(TAIL_MAX_BYTES - (len - pos));
        pos -= size;
        let mut chunk = vec![0u8; size as usize];
        if file.seek(SeekFrom::Start(pos)).is_err() || file.read_exact(&mut chunk).is_err() {
            break;
        }
        newlines += chunk.iter().filter(|&&b| b == b'\n').count();
        chunk.extend_from_slice(&buf);
        buf = chunk;
        // max_lines linhas completas + o '\n' da linha anterior a elas.
        if newlines > max_lines {
            break;
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let lines: Vec<&str> = text.lines().collect();
    // Sem chegar ao começo do arquivo, a primeira linha do buffer pode estar cortada.
    let lines = if pos > 0 && lines.len() > 1 { &lines[1..] } else { &lines[..] };
    lines[lines.len().saturating_sub(max_lines)..].join("\n")
}

fn display_name(command: &str, name: Option<String>) -> String {
    name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| {
        let short: String = command.chars().take(30).collect();
        if command.chars().count() > 30 { format!("{}...", short) } else { short }
    })
}

pub fn start(command: &str, working_dir: Option<String>, name: Option<String>) -> Result<String, String> {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Err("Erro: Comando não pode ser vazio.".into());
    }
    crate::guards::check_command(cmd)?;

    let cwd = match working_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(dir) => crate::folders::resolve_user_path(dir),
        None => crate::folders::known_user_folder("profile"),
    };
    crate::guards::check_path(&cwd)?;
    if !cwd.is_dir() {
        return Err(format!("Erro: a pasta de trabalho '{}' não existe.", cwd.display()));
    }

    let id = new_id();
    std::fs::create_dir_all(logs_dir()).map_err(|e| format!("Erro ao criar a pasta de logs: {}", e))?;
    let log_path = logs_dir().join(format!("{}.log", id));
    let log = std::fs::File::create(&log_path).map_err(|e| format!("Erro ao criar o log: {}", e))?;
    let log_err = log.try_clone().map_err(|e| format!("Erro ao preparar o log: {}", e))?;

    let mut process = std::process::Command::new(if cfg!(windows) { "powershell.exe" } else { "sh" });
    if cfg!(windows) {
        process.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd]);
    } else {
        process.args(["-c", cmd]);
    }
    process
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000 | 0x00000200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    }
    let mut child = process.spawn().map_err(|e| format!("Erro ao iniciar processo em background: {}", e))?;
    let pid = child.id();

    // Como no Python: 300 ms para ver se o processo não morreu na largada.
    std::thread::sleep(Duration::from_millis(300));
    if let Some(code) = status_of(&mut child) {
        let output: String = read_head(&log_path, 4096).chars().take(1000).collect();
        let message = format!("Processo encerrou imediatamente com código {}. Log:\n{}", code, output);
        return if code == 0 { Ok(message) } else { Err(format!("Erro: {}", message)) };
    }

    let name = display_name(cmd, name);
    PROCESSES.lock().unwrap().insert(
        id.clone(),
        BackgroundProcess { pid, name: name.clone(), log_path: log_path.clone(), child },
    );
    Ok(format!(
        "Processo em segundo plano iniciado com sucesso!\nID: {}\nPID: {}\nNome: {}\nPasta: {}\nLog: {}",
        id,
        pid,
        name,
        cwd.display(),
        log_path.display()
    ))
}

pub fn logs(process_id: &str, max_lines: Option<usize>) -> Result<String, String> {
    if !valid_id(process_id) {
        return Err(format!("Processo com ID '{}' não encontrado.", process_id));
    }
    let max_lines = max_lines.unwrap_or(40).max(1);
    let (log_path, status) = {
        let mut processes = PROCESSES.lock().unwrap();
        match processes.get_mut(process_id) {
            Some(p) => {
                let status = match status_of(&mut p.child) {
                    Some(code) => format!("Finalizado (código {})", code),
                    None => "Em execução".to_string(),
                };
                (p.log_path.clone(), status)
            }
            None => {
                let path = logs_dir().join(format!("{}.log", process_id));
                if !path.exists() {
                    return Err(format!("Processo com ID '{}' não encontrado.", process_id));
                }
                (path, "Finalizado".to_string())
            }
        }
    };
    Ok(format!("=== Logs de {} [{}] ===\n{}", process_id, status, tail_lines(&log_path, max_lines)))
}

pub fn list() -> String {
    let mut processes = PROCESSES.lock().unwrap();
    if processes.is_empty() {
        return "Nenhum processo em segundo plano ativo no momento.".into();
    }
    let mut ids: Vec<String> = processes.keys().cloned().collect();
    ids.sort();
    let mut lines = vec!["Processos em segundo plano:".to_string()];
    for id in ids {
        let p = processes.get_mut(&id).unwrap();
        let status = match status_of(&mut p.child) {
            Some(code) => format!("FINALIZADO (exit {})", code),
            None => "RODANDO".to_string(),
        };
        lines.push(format!("- ID: {} | PID: {} | {} | Status: {}", id, p.pid, p.name, status));
    }
    lines.join("\n")
}

pub fn kill(process_id: &str) -> Result<String, String> {
    let mut processes = PROCESSES.lock().unwrap();
    let Some(p) = processes.get_mut(process_id) else {
        return Err(format!("Processo '{}' não encontrado na lista de ativos.", process_id));
    };
    if status_of(&mut p.child).is_some() {
        return Ok(format!("O processo {} já havia sido finalizado anteriormente.", process_id));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &p.pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .output();
    }
    let _ = p.child.kill();
    let _ = p.child.wait();
    let pid = p.pid;
    processes.remove(process_id);
    Ok(format!("Processo {} (PID {}) e seus subprocessos foram encerrados com sucesso.", process_id, pid))
}

#[tauri::command]
pub async fn start_background_process(
    command: String,
    working_dir: Option<String>,
    name: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || start(&command, working_dir, name))
        .await
        .map_err(|e| format!("Erro interno ao iniciar o processo: {}", e))?
}

#[tauri::command]
pub fn get_background_process_logs(process_id: String, max_lines: Option<usize>) -> Result<String, String> {
    logs(&process_id, max_lines)
}

#[tauri::command]
pub fn list_background_processes() -> String {
    list()
}

#[tauri::command]
pub async fn kill_background_process(process_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || kill(&process_id))
        .await
        .map_err(|e| format!("Erro interno ao encerrar o processo: {}", e))?
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    fn id_from(started: &str) -> String {
        started
            .lines()
            .find_map(|l| l.strip_prefix("ID: "))
            .expect("saída sem ID")
            .to_string()
    }

    fn wait_for_log(id: &str, needle: &str) -> String {
        let deadline = std::time::Instant::now() + Duration::from_secs(25);
        loop {
            let out = logs(id, None).unwrap();
            if out.contains(needle) || std::time::Instant::now() > deadline {
                return out;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }

    #[test]
    fn start_follow_list_and_kill() {
        let started = start(
            "Write-Output 'servidor-no-ar'; Start-Sleep -Seconds 120",
            None,
            Some("teste-e3".into()),
        )
        .unwrap();
        assert!(started.starts_with("Processo em segundo plano iniciado com sucesso!"), "{}", started);
        let id = id_from(&started);

        let out = wait_for_log(&id, "servidor-no-ar");
        assert!(out.contains("servidor-no-ar"), "{}", out);
        assert!(out.contains("[Em execução]"));
        assert!(list().contains(&format!("- ID: {}", id)));
        assert!(list().contains("teste-e3 | Status: RODANDO"));

        assert!(kill(&id).unwrap().contains("encerrados com sucesso"));
        assert!(!list().contains(&id));
        // O log continua legível depois de encerrado.
        assert!(logs(&id, Some(5)).unwrap().contains("[Finalizado]"));
    }

    #[test]
    fn immediate_failure_is_an_error_with_the_log() {
        // A inicialização do PowerShell pode passar dos 300 ms (no runner do CI, passa):
        // aí ele aparece como iniciado e o código de saída aparece no log.
        match start("Write-Output 'quebrou'; exit 3", None, None) {
            Err(err) => assert!(err.starts_with("Erro: Processo encerrou imediatamente com código 3"), "{}", err),
            Ok(started) => {
                let id = id_from(&started);
                let out = wait_for_log(&id, "código 3");
                assert!(out.contains("[Finalizado (código 3)]"), "{}", out);
                assert!(out.contains("quebrou"), "{}", out);
            }
        }
    }

    #[test]
    fn refuses_destructive_commands_and_missing_folders() {
        assert!(start("diskpart", None, None).unwrap_err().starts_with("Segurança"));
        assert!(start("   ", None, None).unwrap_err().contains("vazio"));
        let missing = start("Write-Output x", Some("C:\\charlie\\pasta\\que\\nao\\existe".into()), None).unwrap_err();
        assert!(missing.contains("não existe"), "{}", missing);
    }

    fn write_log(name: &str, content: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("charlie-tail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn tail_reads_only_the_end_of_big_logs() {
        // ~5 MB de log: o fim tem que sair certo lendo só os últimos blocos.
        let mut log = String::new();
        for i in 1..=120_000 {
            log.push_str(&format!("[build] passo {:06} concluído\n", i));
        }
        let path = write_log("grande.log", log.as_bytes());
        let tail = tail_lines(&path, 40);
        let lines: Vec<&str> = tail.lines().collect();
        assert_eq!(lines.len(), 40);
        assert_eq!(lines[0], "[build] passo 119961 concluído");
        assert_eq!(lines[39], "[build] passo 120000 concluído");
        assert_eq!(tail_lines(&path, 1), "[build] passo 120000 concluído");
    }

    #[test]
    fn tail_handles_short_empty_and_unterminated_logs() {
        assert_eq!(tail_lines(&write_log("curto.log", b"a\nb\n"), 40), "a\nb");
        assert_eq!(tail_lines(&write_log("sem-quebra.log", b"a\nb\nc"), 2), "b\nc");
        assert_eq!(tail_lines(&write_log("vazio.log", b""), 40), "");
        assert_eq!(tail_lines(&std::env::temp_dir().join("charlie-nao-existe.log"), 40), "");
    }

    #[test]
    fn tail_memory_is_capped_for_a_giant_single_line() {
        // Uma "linha" de 3 MB (ex.: barra de progresso sem quebra): lê no máximo 1 MiB.
        let path = write_log("linha-gigante.log", &vec![b'x'; 3 * 1024 * 1024]);
        let tail = tail_lines(&path, 40);
        assert!(tail.len() as u64 <= TAIL_MAX_BYTES, "{}", tail.len());
        assert!(!tail.is_empty());
    }

    #[test]
    fn unknown_ids_are_reported() {
        assert!(logs("proc_naoexiste", None).unwrap_err().contains("não encontrado"));
        assert!(logs("..\\..\\windows", None).unwrap_err().contains("não encontrado"));
        assert!(kill("proc_naoexiste").unwrap_err().contains("não encontrado"));
    }
}
