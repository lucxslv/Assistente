use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use reqwest::Client;

pub mod apps;
pub mod audio;
pub mod background;
pub mod folders;
pub mod input;
pub mod guards;
pub mod music;
pub mod pty;
pub mod system;

#[derive(Serialize, Clone, Copy)]
pub struct SystemMetrics {
    pub cpu_percent: f32,
    pub memory_used_gb: f32,
    pub memory_total_gb: f32,
    pub memory_percent: f32,
}

// Host Service types
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct HostConfig {
    pub api_base_url: String,
    pub host_id: Option<String>,
    pub host_token: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct HostRegistration {
    pub host_id: String,
    pub name: String,
    pub capabilities: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct HostHeartbeat {
    pub host_id: String,
    pub capabilities: Vec<String>,
    pub telemetry: serde_json::Value,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ClaimedToolCall {
    pub call_id: String,
    pub tool: String,
    pub args: serde_json::Value,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ToolResultSubmission {
    pub call_id: String,
    pub status: String,
    pub output: serde_json::Value,
    pub duration_ms: u64,
    pub error_type: Option<String>,
    pub is_recoverable: bool,
}

#[cfg(windows)]
#[repr(C)]
struct MEMORYSTATUSEX {
    dw_length: u32,
    dw_memory_load: u32,
    ull_total_phys: u64,
    ull_avail_phys: u64,
    ull_total_page_file: u64,
    ull_avail_page_file: u64,
    ull_total_virtual: u64,
    ull_avail_virtual: u64,
    ull_avail_extended_virtual: u64,
}

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FILETIME {
    dw_low_date_time: u32,
    dw_high_date_time: u32,
}

#[cfg(windows)]
#[repr(C)]
struct POINT {
    x: i32,
    y: i32,
}

#[cfg(windows)]
#[repr(C)]
struct MSG {
    hwnd: *mut std::ffi::c_void,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt: POINT,
}

#[cfg(windows)]
extern "system" {
    fn GlobalMemoryStatusEx(lp_buffer: *mut MEMORYSTATUSEX) -> i32;
    fn GetSystemTimes(
        lp_idle_time: *mut FILETIME,
        lp_kernel_time: *mut FILETIME,
        lp_user_time: *mut FILETIME,
    ) -> i32;
    fn RegisterHotKey(hWnd: *mut std::ffi::c_void, id: i32, fsModifiers: u32, vk: u32) -> i32;
    fn UnregisterHotKey(hWnd: *mut std::ffi::c_void, id: i32) -> i32;
    fn GetMessageW(
        lpMsg: *mut MSG,
        hWnd: *mut std::ffi::c_void,
        wMsgFilterMin: u32,
        wMsgFilterMax: u32,
    ) -> i32;
    fn CreateEventW(lpEventAttributes: *mut std::ffi::c_void, bManualReset: i32, bInitialState: i32, lpName: *const u16) -> *mut std::ffi::c_void;
    fn WaitForSingleObject(hHandle: *mut std::ffi::c_void, dwMilliseconds: u32) -> u32;
    fn CloseHandle(hObject: *mut std::ffi::c_void) -> i32;
}

#[cfg(windows)]
fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dw_high_date_time as u64) << 32) | (ft.dw_low_date_time as u64)
}

struct CpuState {
    last_idle: u64,
    last_kernel: u64,
    last_user: u64,
    last_percent: f32,
}

static CPU_STATE: Mutex<Option<CpuState>> = Mutex::new(None);

#[tauri::command]
fn get_system_metrics() -> SystemMetrics {
    #[cfg(windows)]
    unsafe {
        let mut mem: MEMORYSTATUSEX = std::mem::zeroed();
        mem.dw_length = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        let mut total_gb = 16.0f32;
        let mut used_gb = 4.0f32;
        let mut mem_percent = 25.0f32;

        if GlobalMemoryStatusEx(&mut mem) != 0 {
            let total = mem.ull_total_phys as f32 / (1024.0 * 1024.0 * 1024.0);
            let avail = mem.ull_avail_phys as f32 / (1024.0 * 1024.0 * 1024.0);
            let used = (total - avail).max(0.0);
            total_gb = (total * 10.0).round() / 10.0;
            used_gb = (used * 10.0).round() / 10.0;
            mem_percent = mem.dw_memory_load as f32;
        }

        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let mut cpu_percent = 5.0f32;

        if GetSystemTimes(&mut idle, &mut kernel, &mut user) != 0 {
            let cur_idle = filetime_to_u64(idle);
            let cur_kernel = filetime_to_u64(kernel);
            let cur_user = filetime_to_u64(user);

            let mut state = CPU_STATE.lock().unwrap();
            if let Some(prev) = state.as_mut() {
                let idle_diff = cur_idle.saturating_sub(prev.last_idle);
                let kernel_diff = cur_kernel.saturating_sub(prev.last_kernel);
                let user_diff = cur_user.saturating_sub(prev.last_user);
                let total_diff = kernel_diff + user_diff;

                if total_diff > 0 {
                    let busy = total_diff.saturating_sub(idle_diff);
                    let pct = (busy as f32 / total_diff as f32) * 100.0;
                    cpu_percent = (pct * 10.0).round() / 10.0;
                    prev.last_percent = cpu_percent;
                } else {
                    cpu_percent = prev.last_percent;
                }

                prev.last_idle = cur_idle;
                prev.last_kernel = cur_kernel;
                prev.last_user = cur_user;
            } else {
                *state = Some(CpuState {
                    last_idle: cur_idle,
                    last_kernel: cur_kernel,
                    last_user: cur_user,
                    last_percent: 5.0,
                });
            }
        }

        SystemMetrics {
            cpu_percent: cpu_percent.clamp(0.0, 100.0),
            memory_used_gb: used_gb,
            memory_total_gb: total_gb,
            memory_percent: mem_percent,
        }
    }

    #[cfg(not(windows))]
    {
        SystemMetrics {
            cpu_percent: 0.0,
            memory_used_gb: 0.0,
            memory_total_gb: 0.0,
            memory_percent: 0.0,
        }
    }
}

/// Abre e traz a janela principal completa para a frente
#[tauri::command]
fn open_main_window(app: tauri::AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

/// Oculta a mini paleta Spotlight
#[tauri::command]
fn hide_spotlight(app: tauri::AppHandle) {
    if let Some(spotlight) = app.get_webview_window("spotlight") {
        let _ = spotlight.hide();
    }
}

/// Minimiza a janela que chamou o comando
#[tauri::command]
fn minimize_window(window: tauri::Window) {
    let _ = window.minimize();
}

/// Alterna maximização da janela
#[tauri::command]
fn toggle_maximize_window(window: tauri::Window) {
    if let Ok(is_max) = window.is_maximized() {
        if is_max {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
}

/// Fecha a janela (que respeita o interceptor de bandeja)
#[tauri::command]
fn close_window(window: tauri::Window) {
    let _ = window.close();
}

fn resolve_local_user_path(input_path: &str) -> std::path::PathBuf {
    // Regras únicas com o motor Python (shared/tools/user-folders.json) e pastas reais
    // pelas Known Folders do Windows. Plano E2.
    folders::resolve_user_path(input_path)
}

#[tauri::command]
fn create_local_directory(path: String) -> Result<String, String> {
    let target = resolve_local_user_path(&path);
    guards::check_path(&target)?;
    std::fs::create_dir_all(&target).map_err(|e| format!("Erro ao criar pasta: {}", e))?;
    Ok(format!("Pasta criada com sucesso em: {}", target.display()))
}

#[tauri::command]
fn write_local_file(path: String, content: String) -> Result<String, String> {
    let target = resolve_local_user_path(&path);
    guards::check_path(&target)?;
    if let Some(parent) = target.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&target, content).map_err(|e| format!("Erro ao escrever arquivo: {}", e))?;
    Ok(format!("Arquivo gravado com sucesso em: {}", target.display()))
}

#[tauri::command]
fn system_power_action_native(action: String) -> Result<String, String> {
    let (program, args, message) = power_command(&action)?;
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output().map_err(|e| format!("Falha ao executar a ação {}: {}", action, e))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Falha ao executar a ação {}: {}", action, if detail.is_empty() { "erro desconhecido".into() } else { detail }));
    }
    Ok(message.to_string())
}

const LOCK_ARGS: &[&str] = &["user32.dll,LockWorkStation"];
const SLEEP_ARGS: &[&str] = &["powrprof.dll,SetSuspendState", "0,1,0"];
const SHUTDOWN_ARGS: &[&str] = &["/s", "/t", "60"];
const RESTART_ARGS: &[&str] = &["/r", "/t", "60"];

/// Programa, argumentos e mensagem de cada ação de energia (as mesmas do motor Python:
/// desligar e reiniciar esperam 60 s, para dar tempo de cancelar com `shutdown /a`).
fn power_command(action: &str) -> Result<(&'static str, &'static [&'static str], &'static str), String> {
    match action.trim().to_lowercase().as_str() {
        "lock" => Ok(("rundll32.exe", LOCK_ARGS, "O computador foi bloqueado com sucesso.")),
        "sleep" => Ok(("rundll32.exe", SLEEP_ARGS, "O comando de suspensão foi enviado.")),
        "shutdown" => Ok((
            "shutdown",
            SHUTDOWN_ARGS,
            "Atenção: o computador será desligado em 60 segundos. Para cancelar, rode 'shutdown /a'.",
        )),
        "restart" => Ok((
            "shutdown",
            RESTART_ARGS,
            "Atenção: o computador será reiniciado em 60 segundos. Para cancelar, rode 'shutdown /a'.",
        )),
        other => Err(format!("Ação desconhecida: {}. Use lock, sleep, shutdown ou restart.", other)),
    }
}

#[tauri::command]
fn set_system_volume_native(level: Option<i32>, mute: Option<bool>) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        if let Some(m) = mute {
            unsafe {
                extern "system" {
                    fn keybd_event(bVk: u8, bScan: u8, dwFlags: u32, dwExtraInfo: usize);
                }
                keybd_event(0xAD, 0, 0, 0);
                keybd_event(0xAD, 0, 2, 0);
            }
            return Ok(if m { "Áudio mutado com sucesso." } else { "Áudio desmutado com sucesso." }.into());
        }
        if let Some(lvl) = level {
            let steps = (lvl / 2).max(0).min(50);
            let script = format!(
                "$obj = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object {{ $obj.SendKeys([char]174) }}; 1..{} | ForEach-Object {{ $obj.SendKeys([char]175) }}",
                steps
            );
            let _ = Command::new("powershell")
                .args(&["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
                .creation_flags(0x08000000)
                .spawn();
            return Ok(format!("Volume ajustado para aproximadamente {}%.", lvl));
        }
        Ok("Nenhum parâmetro de volume fornecido.".into())
    }
    #[cfg(not(windows))]
    {
        Ok("Controle de volume não suportado neste OS.".into())
    }
}

#[derive(Serialize)]
pub struct CommandExecutionResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub success: bool,
    pub execution_time_ms: u64,
    /// O comando passou do tempo limite e foi encerrado.
    pub timed_out: bool,
    /// O comando foi recusado pelas proteções (guards::check_command) e não rodou.
    pub blocked: bool,
}

#[derive(Debug, Serialize)]
pub struct LocalFileInfo {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_at: Option<String>,
}

#[derive(Serialize)]
pub struct LocalProcessInfo {
    pub pid: u32,
    pub name: String,
    pub cpu: f32,
    pub memory_mb: f32,
    pub status: String,
}

/// Tempo máximo padrão de um comando (o mesmo do motor Python). O terminal manual do
/// painel lateral pede mais; nenhum pedido passa de `MAX_COMMAND_TIMEOUT_SECS`.
const DEFAULT_COMMAND_TIMEOUT_SECS: u64 = 30;
const MAX_COMMAND_TIMEOUT_SECS: u64 = 3600;

fn spawn_reader<R: std::io::Read + Send + 'static>(
    pipe: Option<R>,
) -> (Arc<Mutex<Vec<u8>>>, std::thread::JoinHandle<()>) {
    let buffer = Arc::new(Mutex::new(Vec::new()));
    let sink = buffer.clone();
    let handle = std::thread::spawn(move || {
        if let Some(mut pipe) = pipe {
            let mut chunk = [0u8; 8192];
            loop {
                match pipe.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => sink.lock().unwrap().extend_from_slice(&chunk[..n]),
                }
            }
        }
    });
    (buffer, handle)
}

/// Encerra o processo e tudo o que ele abriu (o PowerShell pode ter iniciado filhos).
fn kill_process_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Roda o comando com limite de tempo. Ao estourar, encerra a árvore de processos e
/// devolve o que já tinha saído, com `timed_out = true`.
fn run_with_timeout(mut cmd: std::process::Command, timeout: Duration) -> Result<CommandExecutionResult, String> {
    use std::process::Stdio;
    let start = std::time::Instant::now();
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Erro ao executar comando: {}", e))?;
    let (stdout_buf, stdout_reader) = spawn_reader(child.stdout.take());
    let (stderr_buf, stderr_reader) = spawn_reader(child.stderr.take());

    let deadline = start + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if std::time::Instant::now() >= deadline => break None,
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(e) => {
                kill_process_tree(&mut child);
                return Err(format!("Erro ao aguardar o comando: {}", e));
            }
        }
    };
    let timed_out = status.is_none();
    if timed_out {
        kill_process_tree(&mut child);
    }

    // Um processo filho que herdou a saída pode mantê-la aberta: não espera para sempre.
    let grace = std::time::Instant::now() + Duration::from_secs(2);
    for reader in [&stdout_reader, &stderr_reader] {
        while !reader.is_finished() && std::time::Instant::now() < grace {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    let stdout = String::from_utf8_lossy(&stdout_buf.lock().unwrap()).to_string();
    let mut stderr = String::from_utf8_lossy(&stderr_buf.lock().unwrap()).to_string();
    if timed_out {
        if !stderr.is_empty() {
            stderr.push('\n');
        }
        stderr.push_str(&format!(
            "Tempo limite de {} s excedido: o comando foi encerrado.",
            timeout.as_secs()
        ));
    }
    let exit_code = status.and_then(|s| s.code()).unwrap_or(-1);
    Ok(CommandExecutionResult {
        stdout,
        stderr,
        exit_code,
        success: status.map(|s| s.success()).unwrap_or(false),
        execution_time_ms: start.elapsed().as_millis() as u64,
        timed_out,
        blocked: false,
    })
}

fn blocked_result(reason: String) -> CommandExecutionResult {
    CommandExecutionResult {
        stdout: String::new(),
        stderr: reason,
        exit_code: -1,
        success: false,
        execution_time_ms: 0,
        timed_out: false,
        blocked: true,
    }
}

#[tauri::command]
async fn execute_system_command(
    command: String,
    cwd: Option<String>,
    timeout_secs: Option<u64>,
) -> Result<CommandExecutionResult, String> {
    if let Err(reason) = guards::check_command(&command) {
        return Ok(blocked_result(reason));
    }
    let timeout = Duration::from_secs(
        timeout_secs.unwrap_or(DEFAULT_COMMAND_TIMEOUT_SECS).clamp(1, MAX_COMMAND_TIMEOUT_SECS),
    );
    tauri::async_runtime::spawn_blocking(move || {
        // Sem pasta informada, o perfil do usuário (como um terminal novo); antes valia
        // a pasta de onde o app foi aberto, que muda de máquina para máquina.
        let working_dir = Some(match cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            Some(c) => resolve_local_user_path(c),
            None => folders::known_user_folder("profile"),
        });

        #[cfg(windows)]
        let mut cmd = {
            use std::os::windows::process::CommandExt;
            let mut cmd = std::process::Command::new("powershell.exe");
            cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &command]);
            cmd.creation_flags(0x08000000);
            cmd
        };
        #[cfg(not(windows))]
        let mut cmd = {
            let mut cmd = std::process::Command::new("sh");
            cmd.args(["-c", &command]);
            cmd
        };
        if let Some(dir) = working_dir {
            cmd.current_dir(dir);
        }
        run_with_timeout(cmd, timeout)
    })
    .await
    .map_err(|e| format!("Erro na tarefa de execução do comando: {}", e))?
}

/// Trecho de um arquivo de texto (read_file com start_line/end_line).
#[derive(Debug, Serialize)]
pub struct FileLines {
    pub name: String,
    /// Primeira linha devolvida (1 = primeira do arquivo).
    pub start: usize,
    /// Última linha devolvida (já limitada ao fim do arquivo).
    pub end: usize,
    /// Linhas do arquivo inteiro, ou até `end_line` quando a leitura parou antes do fim.
    pub total: usize,
    /// A leitura parou em `end_line` sem chegar ao fim do arquivo.
    pub stopped_early: bool,
    pub content: String,
}

/// Para de juntar conteúdo depois disto (o despachante corta a saída em 15 mil caracteres).
const FILE_LINES_MAX_CONTENT_BYTES: usize = 1024 * 1024;

/// Lê só as linhas pedidas, percorrendo o arquivo linha a linha: o intervalo funciona
/// em qualquer ponto do arquivo, sem carregar tudo nem cortar o arquivo antes de contar.
#[tauri::command]
fn read_local_file_lines(path: String, start_line: Option<usize>, end_line: Option<usize>) -> Result<FileLines, String> {
    use std::io::BufRead;

    let target = resolve_local_user_path(&path);
    guards::check_path(&target)?;
    if !target.exists() {
        return Err(format!("Arquivo não encontrado: {}", target.display()));
    }
    if target.is_dir() {
        return Err(format!("O caminho especificado é um diretório: {}", target.display()));
    }
    let start = start_line.unwrap_or(1).max(1);
    let file = std::fs::File::open(&target).map_err(|e| format!("Erro ao abrir arquivo: {}", e))?;
    let mut reader = std::io::BufReader::new(file);

    let mut total = 0usize;
    let mut content = String::new();
    let mut stopped_early = false;
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line).map_err(|e| format!("Erro ao ler arquivo: {}", e))?;
        if read == 0 {
            break;
        }
        total += 1;
        if total >= start && content.len() < FILE_LINES_MAX_CONTENT_BYTES {
            content.push_str(&String::from_utf8_lossy(&line));
        }
        if let Some(last) = end_line {
            if total >= last {
                // Para aqui: não precisa ler o resto de um arquivo grande.
                stopped_early = reader.fill_buf().map(|b| !b.is_empty()).unwrap_or(false);
                break;
            }
        }
    }
    let end = end_line.map_or(total, |e| e.min(total));
    Ok(FileLines {
        name: target.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.clone()),
        start,
        end,
        total,
        stopped_early,
        content,
    })
}

#[tauri::command]
fn read_local_file(path: String, max_bytes: Option<usize>) -> Result<String, String> {
    let target = resolve_local_user_path(&path);
    guards::check_path(&target)?;
    if !target.exists() {
        return Err(format!("Arquivo não encontrado: {}", target.display()));
    }
    if target.is_dir() {
        return Err(format!("O caminho especificado é um diretório: {}", target.display()));
    }

    let metadata = std::fs::metadata(&target).map_err(|e| format!("Erro ao ler metadados: {}", e))?;
    let limit = max_bytes.unwrap_or(256 * 1024);
    if metadata.len() as usize > limit {
        use std::io::Read;
        let mut file = std::fs::File::open(&target).map_err(|e| format!("Erro ao abrir arquivo: {}", e))?;
        let mut buffer = vec![0; limit];
        let bytes_read = file.read(&mut buffer).map_err(|e| format!("Erro ao ler buffer: {}", e))?;
        let text = String::from_utf8_lossy(&buffer[..bytes_read]).to_string();
        return Ok(format!("{}\n\n[... Truncado em {} KB de {} KB ...]", text, limit / 1024, metadata.len() / 1024));
    }

    let bytes = std::fs::read(&target).map_err(|e| format!("Erro ao ler arquivo: {}", e))?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

#[tauri::command]
fn list_local_directory(path: String) -> Result<Vec<LocalFileInfo>, String> {
    let target = resolve_local_user_path(&path);
    guards::check_path(&target)?;
    if !target.exists() {
        return Err(format!("Diretório não encontrado: {}", target.display()));
    }
    if !target.is_dir() {
        return Err(format!("O caminho não é um diretório: {}", target.display()));
    }

    let mut entries = Vec::new();
    let read_dir = std::fs::read_dir(&target).map_err(|e| format!("Erro ao listar diretório: {}", e))?;

    for entry in read_dir.flatten() {
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let is_dir = entry_path.is_dir();
        let size = if is_dir { 0 } else { entry.metadata().map(|m| m.len()).unwrap_or(0) };
        let modified_at = entry.metadata().ok().and_then(|m| m.modified().ok()).map(|time| {
            let duration = time.duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
            format!("{}", duration.as_secs())
        });

        entries.push(LocalFileInfo {
            name,
            path: entry_path.to_string_lossy().to_string(),
            is_dir,
            size,
            modified_at,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

#[tauri::command]
fn get_process_list() -> Result<Vec<LocalProcessInfo>, String> {
    #[cfg(windows)]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        let script = r#"Get-Process | Where-Object { $_.Id -gt 0 -and $_.ProcessName -ne 'Idle' } | Sort-Object CPU -Descending | Select-Object -First 30 Id, ProcessName, CPU, WorkingSet64 | ForEach-Object { "$($_.Id)|$($_.ProcessName)|$([math]::Round($_.CPU, 1))|$([math]::Round($_.WorkingSet64 / 1MB, 1))" }"#;

        let output = Command::new("powershell.exe")
            .args(&["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(0x08000000)
            .output()
            .map_err(|e| format!("Erro ao obter processos: {}", e))?;

        let text = String::from_utf8_lossy(&output.stdout);
        let mut list = Vec::new();

        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let parts: Vec<&str> = line.split('|').collect();
            if parts.len() >= 4 {
                let pid = parts[0].trim().parse::<u32>().unwrap_or(0);
                let name = parts[1].trim().to_string();
                let cpu = parts[2].trim().parse::<f32>().unwrap_or(0.0);
                let memory_mb = parts[3].trim().parse::<f32>().unwrap_or(0.0);

                list.push(LocalProcessInfo {
                    pid,
                    name,
                    cpu,
                    memory_mb,
                    status: "RUNNING".to_string(),
                });
            }
        }

        Ok(list)
    }

    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
fn start_local_backend() -> Result<String, String> {
    Ok("Servidor em nuvem ativo.".to_string())
}



// ============================================================================
// Host Service (Desktop Agent)
// ============================================================================

static HOST_CONFIG: Mutex<Option<HostConfig>> = Mutex::new(None);
static HTTP_CLIENT: std::sync::OnceLock<Client> = std::sync::OnceLock::new();

fn get_http_client() -> &'static Client {
    HTTP_CLIENT.get_or_init(|| Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap())
}

async fn load_host_config() -> Result<HostConfig, String> {
    let config_guard = HOST_CONFIG.lock().unwrap();
    if let Some(config) = config_guard.as_ref() {
        return Ok(config.clone());
    }
    drop(config_guard);
    
    // Try to load from local config file
    let config_path = std::env::var("USERPROFILE")
        .map(|p| std::path::PathBuf::from(p).join(".charlie").join("host_config.json"))
        .unwrap_or_else(|_| std::path::PathBuf::from(".charlie/host_config.json"));
    
    if config_path.exists() {
        let content = std::fs::read_to_string(&config_path)
            .map_err(|e| format!("Erro ao ler config do host: {}", e))?;
        let config: HostConfig = serde_json::from_str(&content)
            .map_err(|e| format!("Erro ao parsear config do host: {}", e))?;
        
        let mut guard = HOST_CONFIG.lock().unwrap();
        *guard = Some(config.clone());
        Ok(config)
    } else {
        Err("Host não configurado. Execute o pairing primeiro.".to_string())
    }
}

async fn save_host_config(config: &HostConfig) -> Result<(), String> {
    let config_dir = std::env::var("USERPROFILE")
        .map(|p| std::path::PathBuf::from(p).join(".charlie"))
        .unwrap_or_else(|_| std::path::PathBuf::from(".charlie"));
    
    std::fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Erro ao criar diretório de config: {}", e))?;
    
    let config_path = config_dir.join("host_config.json");
    let content = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Erro ao serializar config: {}", e))?;
    
    std::fs::write(&config_path, content)
        .map_err(|e| format!("Erro ao salvar config do host: {}", e))?;
    
    let mut guard = HOST_CONFIG.lock().unwrap();
    *guard = Some(config.clone());
    Ok(())
}

#[tauri::command]
async fn host_register(host_id: String, name: String, api_base_url: String) -> Result<HostRegistration, String> {
    let mut config = load_host_config().await?;
    config.api_base_url = api_base_url;
    
    let client = get_http_client();
    let url = format!("{}/api/host/register", config.api_base_url.trim_end_matches('/'));
    
    let payload = serde_json::json!({
        "host_id": host_id,
        "name": name,
    });
    
    let response = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", config.host_token.as_ref().ok_or("Token não disponível")?))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Erro na requisição: {}", e))?;
    
    if !response.status().is_success() {
        let err = response.text().await.unwrap_or_default();
        return Err(format!("Falha no registro: {}", err));
    }
    
    let registration: HostRegistration = response.json().await
        .map_err(|e| format!("Erro ao parsear resposta: {}", e))?;
    
    // Update config with host_id if not set
    if config.host_id.is_none() {
        config.host_id = Some(registration.host_id.clone());
        save_host_config(&config).await?;
    }
    
    Ok(registration)
}

#[tauri::command]
async fn host_heartbeat() -> Result<(), String> {
    let client = get_http_client();
    let config = load_host_config().await?;
    let host_id = config.host_id.as_ref().ok_or("Host ID não configurado")?;
    
    let telemetry = get_system_metrics_async().await;
    
    let payload = HostHeartbeat {
        host_id: host_id.clone(),
        capabilities: vec![
            "list_directory".to_string(),
            "read_file".to_string(),
            "write_file".to_string(),
            "execute_system_command".to_string(),
            "create_local_directory".to_string(),
            "system_power_action".to_string(),
            "set_system_volume".to_string(),
            "take_screenshot".to_string(),
            "get_process_list".to_string(),
            "list_local_directory".to_string(),
            "read_local_file".to_string(),
        ],
        telemetry: serde_json::to_value(telemetry).unwrap_or(serde_json::json!({})),
    };
    
    let url = format!("{}/api/host/heartbeat", config.api_base_url.trim_end_matches('/'));
    
    let response = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", config.host_token.as_ref().ok_or("Token não disponível")?))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Erro na requisição: {}", e))?;
    
    if !response.status().is_success() {
        let err = response.text().await.unwrap_or_default();
        return Err(format!("Falha no heartbeat: {}", err));
    }
    
    Ok(())
}

#[tauri::command]
async fn host_claim_tools() -> Result<Vec<ClaimedToolCall>, String> {
    let client = get_http_client();
    let config = load_host_config().await?;
    let host_id = config.host_id.as_ref().ok_or("Host ID não configurado")?;
    
    let url = format!("{}/api/host/claim", config.api_base_url.trim_end_matches('/'));
    
    let response = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", config.host_token.as_ref().ok_or("Token não disponível")?))
        .json(&serde_json::json!({ "host_id": host_id }))
        .send()
        .await
        .map_err(|e| format!("Erro na requisição: {}", e))?;
    
    if response.status() == 204 || response.status() == 404 {
        return Ok(vec![]);
    }
    
    if !response.status().is_success() {
        let err = response.text().await.unwrap_or_default();
        return Err(format!("Falha ao reivindicar tools: {}", err));
    }
    
    let tools: Vec<ClaimedToolCall> = response.json().await
        .map_err(|e| format!("Erro ao parsear resposta: {}", e))?;
    
    Ok(tools)
}

#[tauri::command]
async fn host_submit_result(call_id: String, status: String, output: serde_json::Value, duration_ms: u64, error_type: Option<String>, is_recoverable: bool) -> Result<(), String> {
    let client = get_http_client();
    let config = load_host_config().await?;
    let host_id = config.host_id.as_ref().ok_or("Host ID não configurado")?;
    
    let payload = ToolResultSubmission {
        call_id,
        status,
        output,
        duration_ms,
        error_type,
        is_recoverable,
    };
    
    let url = format!("{}/api/host/result", config.api_base_url.trim_end_matches('/'));
    
    let response = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", config.host_token.as_ref().ok_or("Token não disponível")?))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Erro na requisição: {}", e))?;
    
    if !response.status().is_success() {
        let err = response.text().await.unwrap_or_default();
        return Err(format!("Falha ao enviar resultado: {}", err));
    }
    
    Ok(())
}

#[tauri::command]
async fn host_start_polling(app: tauri::AppHandle, _interval_seconds: u64) -> Result<(), String> {
    let app_handle = app.clone();
    
    // Spawn background task for polling
    std::thread::spawn(move || {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async move {
            let mut last_heartbeat = std::time::Instant::now();
            let heartbeat_interval = Duration::from_secs(30);
            
            loop {
                // Heartbeat
                if last_heartbeat.elapsed() >= heartbeat_interval {
                    if let Err(e) = host_heartbeat().await {
                        eprintln!("Host heartbeat error: {}", e);
                    } else {
                        last_heartbeat = std::time::Instant::now();
                    }
                }
                
                // Claim tools
                if let Ok(tools) = host_claim_tools().await {
                    for tool in tools {
                        // Emit event to frontend for tool execution
                        let _ = app_handle.emit("host:tool_claimed", &tool);
                    }
                }
                
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        });
    });
    
    Ok(())
}

// Internal async version of get_system_metrics for heartbeat
async fn get_system_metrics_async() -> SystemMetrics {
    #[cfg(windows)]
    unsafe {
        let mut mem: MEMORYSTATUSEX = std::mem::zeroed();
        mem.dw_length = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        let mut total_gb = 16.0f32;
        let mut used_gb = 4.0f32;
        let mut mem_percent = 25.0f32;

        if GlobalMemoryStatusEx(&mut mem) != 0 {
            let total = mem.ull_total_phys as f32 / (1024.0 * 1024.0 * 1024.0);
            let avail = mem.ull_avail_phys as f32 / (1024.0 * 1024.0 * 1024.0);
            let used = (total - avail).max(0.0);
            total_gb = (total * 10.0).round() / 10.0;
            used_gb = (used * 10.0).round() / 10.0;
            mem_percent = mem.dw_memory_load as f32;
        }

        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let mut cpu_percent = 5.0f32;

        if GetSystemTimes(&mut idle, &mut kernel, &mut user) != 0 {
            let cur_idle = filetime_to_u64(idle);
            let cur_kernel = filetime_to_u64(kernel);
            let cur_user = filetime_to_u64(user);

            let mut state = CPU_STATE.lock().unwrap();
            if let Some(prev) = state.as_mut() {
                let idle_diff = cur_idle.saturating_sub(prev.last_idle);
                let kernel_diff = cur_kernel.saturating_sub(prev.last_kernel);
                let user_diff = cur_user.saturating_sub(prev.last_user);
                let total_diff = kernel_diff + user_diff;

                if total_diff > 0 {
                    let busy = total_diff.saturating_sub(idle_diff);
                    let pct = (busy as f32 / total_diff as f32) * 100.0;
                    cpu_percent = (pct * 10.0).round() / 10.0;
                    prev.last_percent = cpu_percent;
                } else {
                    cpu_percent = prev.last_percent;
                }

                prev.last_idle = cur_idle;
                prev.last_kernel = cur_kernel;
                prev.last_user = cur_user;
            } else {
                *state = Some(CpuState {
                    last_idle: filetime_to_u64(idle),
                    last_kernel: filetime_to_u64(kernel),
                    last_user: filetime_to_u64(user),
                    last_percent: 5.0,
                });
            }
        }

        SystemMetrics {
            cpu_percent: cpu_percent.clamp(0.0, 100.0),
            memory_used_gb: used_gb,
            memory_total_gb: total_gb,
            memory_percent: mem_percent,
        }
    }

    #[cfg(not(windows))]
    {
        SystemMetrics {
            cpu_percent: 0.0,
            memory_used_gb: 0.0,
            memory_total_gb: 0.0,
            memory_percent: 0.0,
        }
    }
}


#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_system_metrics,
            open_main_window,
            hide_spotlight,
            minimize_window,
            toggle_maximize_window,
            close_window,
            create_local_directory,
            write_local_file,
            system_power_action_native,
            set_system_volume_native,
            execute_system_command,
            read_local_file,
            read_local_file_lines,
            list_local_directory,
            get_process_list,
            system::get_system_stats,
            system::set_system_volume,
            system::toggle_mute,
            system::send_media_key,
            system::send_media_control,
            system::lock_workstation,
            system::minimize_all_windows,
            system::take_screenshot,
            system::open_path_or_app,
            system::get_local_ip,
            music::download_music,
            audio::set_audio_volume,
            apps::close_application,
            input::press_key,
            input::type_text,
            background::start_background_process,
            background::get_background_process_logs,
            background::list_background_processes,
            background::kill_background_process,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            music::read_music_file,
            start_local_backend,
            // Host Service
            host_register,
            host_heartbeat,
            host_claim_tools,
            host_submit_result,
            host_start_polling
        ])
        .setup(|app| {
            // Listener de ativação inter-processos (quando o usuário clica no atalho com app já aberto/oculto)
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    unsafe {
                        let event_name: Vec<u16> = "Local\\CharlieShowMainWindowEvent\0".encode_utf16().collect();
                        let event = CreateEventW(std::ptr::null_mut(), 0, 0, event_name.as_ptr());
                        if !event.is_null() {
                            while WaitForSingleObject(event, 0xFFFFFFFF) == 0 {
                                if let Some(window) = handle.get_webview_window("main") {
                                    let _ = window.show();
                                    let _ = window.unminimize();
                                    let _ = window.set_focus();
                                }
                            }
                            CloseHandle(event);
                        }
                    }
                });
            }

            // Cria menu do System Tray (Bandeja)
            let open_item = MenuItem::with_id(app, "open", "Abrir Charlie Completo", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&open_item, &quit_item])?;

            // Cria o ícone na bandeja do Windows
            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&tray_menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            // Registra o Atalho Global do Sistema Operacional (Ctrl + Alt + Espaço)
            // Abre EXCLUSIVAMENTE a mini paleta flutuante (Charlie Spotlight)
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    unsafe {
                        let hotkey_id = 9001;
                        // MOD_ALT (0x0001) | MOD_CONTROL (0x0002) | MOD_NOREPEAT (0x4000)
                        // VK_SPACE = 0x20
                        let mut reg = RegisterHotKey(std::ptr::null_mut(), hotkey_id, 0x0001 | 0x0002 | 0x4000, 0x20);
                        if reg == 0 {
                            reg = RegisterHotKey(std::ptr::null_mut(), hotkey_id, 0x0001 | 0x0002, 0x20);
                        }

                        if reg != 0 {
                            let mut msg: MSG = std::mem::zeroed();
                            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                                if msg.message == 0x0312 { // WM_HOTKEY
                                    if let Some(spotlight) = handle.get_webview_window("spotlight") {
                                        let is_visible = spotlight.is_visible().unwrap_or(false);
                                        let is_focused = spotlight.is_focused().unwrap_or(false);

                                        if is_visible && is_focused {
                                            // Se já está aberta e em foco, alterna e oculta
                                            let _ = spotlight.hide();
                                        } else {
                                            // Mostra apenas a mini paleta flutuante centralizada
                                            let _ = spotlight.center();
                                            let _ = spotlight.show();
                                            let _ = spotlight.unminimize();
                                            let _ = spotlight.set_focus();
                                            let _ = spotlight.emit("open-spotlight", ());
                                        }
                                    }
                                }
                            }
                            UnregisterHotKey(std::ptr::null_mut(), hotkey_id);
                        }
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            // Janela destruída (ex.: a janela própria do painel): encerra os terminais que ela abriu.
            if let WindowEvent::Destroyed = event {
                pty::kill_owned_by(window.label());
            }
            if window.label() == "spotlight" {
                // Ao perder foco (blur), fecha a mini paleta instantaneamente
                if let WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
            } else if window.label() == "main" {
                // Ao fechar a janela principal, minimiza para a bandeja
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}


#[cfg(all(test, windows))]
mod executor_tests {
    use super::*;

    fn powershell(command: &str) -> std::process::Command {
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", command]);
        cmd
    }

    #[test]
    fn command_output_is_captured() {
        let res = run_with_timeout(powershell("Write-Output 'ola'; exit 3"), Duration::from_secs(30)).unwrap();
        assert_eq!(res.stdout.trim(), "ola");
        assert_eq!(res.exit_code, 3);
        assert!(!res.success && !res.timed_out && !res.blocked);
    }

    #[test]
    fn slow_command_is_killed_at_the_timeout() {
        let started = std::time::Instant::now();
        let res = run_with_timeout(
            // Com a saída num pipe, o PowerShell guarda o Write-Output em buffer até o fim;
            // o Flush garante que "antes" saiu antes de o processo ser encerrado.
            // O limite de 10 s dá folga para o PowerShell abrir: no runner do GitHub só a
            // inicialização leva ~2-4 s, e com 2 s o processo morria antes de escrever.
            powershell("[Console]::Out.WriteLine('antes'); [Console]::Out.Flush(); Start-Sleep -Seconds 60; Write-Output 'depois'"),
            Duration::from_secs(10),
        )
        .unwrap();
        assert!(res.timed_out);
        assert!(!res.success);
        assert!(res.stdout.contains("antes"), "saída parcial perdida: {:?}", res.stdout);
        assert!(!res.stdout.contains("depois"));
        assert!(res.stderr.contains("Tempo limite de 10 s"));
        assert!(started.elapsed() < Duration::from_secs(25), "não encerrou no tempo limite");
    }

    #[test]
    fn destructive_command_is_refused_before_running() {
        let res = tauri::async_runtime::block_on(execute_system_command(
            "Remove-Item -Path C:\\ -Recurse -Force".into(),
            None,
            None,
        ))
        .unwrap();
        assert!(res.blocked);
        assert!(res.stderr.starts_with("Segurança:"));
    }

    #[test]
    fn power_actions_map_to_real_commands() {
        assert_eq!(power_command("shutdown").unwrap().1, SHUTDOWN_ARGS);
        assert_eq!(power_command("RESTART").unwrap().1, RESTART_ARGS);
        assert_eq!(power_command("lock").unwrap().0, "rundll32.exe");
        assert!(power_command("sleep").unwrap().1[0].starts_with("powrprof"));
        assert!(power_command("hibernate_everything").is_err());
        assert!(power_command("").is_err());
    }

    fn scratch_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("charlie-exec-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn file_commands_round_trip() {
        let dir = scratch_dir("roundtrip");
        let d = dir.to_string_lossy().to_string();

        assert!(create_local_directory(format!("{}\\Projetos\\landing", d)).unwrap().contains("Pasta criada"));
        let file = format!("{}\\Projetos\\landing\\index.html", d);
        assert!(write_local_file(file.clone(), "<h1>Olá</h1>".into()).unwrap().contains("gravado"));
        assert_eq!(read_local_file(file.clone(), None).unwrap(), "<h1>Olá</h1>");

        // write cria as pastas que faltam
        let nested = format!("{}\\novo\\sub\\notas.txt", d);
        write_local_file(nested.clone(), "x".into()).unwrap();
        assert!(std::path::Path::new(&nested).exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn line_ranges_work_beyond_the_first_megabytes() {
        // Arquivo de ~7 MB: as linhas pedidas ficam depois dos 5 MiB que o read_local_file lia.
        let dir = scratch_dir("lines");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("log-grande.txt");
        let mut text = String::new();
        for i in 1..=150_000 {
            text.push_str(&format!("linha {:06} ................................\n", i));
        }
        std::fs::write(&file, &text).unwrap();
        assert!(text.len() > 5 * 1024 * 1024);
        let path = file.to_string_lossy().to_string();

        let tail = read_local_file_lines(path.clone(), Some(149_998), Some(150_000)).unwrap();
        assert_eq!((tail.start, tail.end, tail.total), (149_998, 150_000, 150_000));
        assert!(tail.content.starts_with("linha 149998"), "{:?}", tail.content);
        assert_eq!(tail.content.lines().count(), 3);

        let middle = read_local_file_lines(path.clone(), Some(10), Some(12)).unwrap();
        assert_eq!(middle.content, "linha 000010 ................................\nlinha 000011 ................................\nlinha 000012 ................................\n");
        assert!(middle.stopped_early);

        let whole = read_local_file_lines(path.clone(), None, None).unwrap();
        assert_eq!((whole.start, whole.end, whole.total), (1, 150_000, 150_000));
        assert!(!whole.stopped_early);

        let beyond = read_local_file_lines(path, Some(200_000), None).unwrap();
        assert_eq!(beyond.total, 150_000);
        assert!(beyond.content.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn line_ranges_keep_the_last_line_without_newline_and_refuse_protected_files() {
        let dir = scratch_dir("lines-small");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("curto.txt");
        std::fs::write(&file, "a\nb\nc").unwrap();
        let out = read_local_file_lines(file.to_string_lossy().to_string(), Some(2), None).unwrap();
        assert_eq!((out.content.as_str(), out.end, out.total), ("b\nc", 3, 3));
        let home = std::env::var("USERPROFILE").unwrap();
        assert!(read_local_file_lines(format!("{}\\.ssh\\id_rsa", home), None, None).is_err());
        assert!(read_local_file_lines(dir.to_string_lossy().to_string(), None, None).unwrap_err().contains("diretório"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_truncates_big_files_and_reports_it() {
        let dir = scratch_dir("truncate");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("grande.txt");
        std::fs::write(&file, "a".repeat(5000)).unwrap();
        let out = read_local_file(file.to_string_lossy().to_string(), Some(1024)).unwrap();
        assert!(out.starts_with(&"a".repeat(1024)));
        assert!(out.contains("Truncado em 1 KB"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_and_list_report_missing_or_wrong_kind() {
        let dir = scratch_dir("errors");
        std::fs::create_dir_all(dir.join("pasta")).unwrap();
        std::fs::write(dir.join("arquivo.txt"), "x").unwrap();
        let d = dir.to_string_lossy().to_string();
        assert!(read_local_file(format!("{}\\nao-existe.txt", d), None).unwrap_err().contains("não encontrado"));
        assert!(read_local_file(format!("{}\\pasta", d), None).unwrap_err().contains("diretório"));
        assert!(list_local_directory(format!("{}\\nao-existe", d)).unwrap_err().contains("não encontrado"));
        assert!(list_local_directory(format!("{}\\arquivo.txt", d)).unwrap_err().contains("não é um diretório"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn listing_puts_folders_first_then_names_ignoring_case() {
        let dir = scratch_dir("list");
        std::fs::create_dir_all(dir.join("zeta")).unwrap();
        std::fs::create_dir_all(dir.join("Alfa")).unwrap();
        std::fs::write(dir.join("b.txt"), "12345").unwrap();
        std::fs::write(dir.join("A.md"), "1").unwrap();
        let entries = list_local_directory(dir.to_string_lossy().to_string()).unwrap();
        let names: Vec<_> = entries.iter().map(|e| (e.name.as_str(), e.is_dir)).collect();
        assert_eq!(names, vec![("Alfa", true), ("zeta", true), ("A.md", false), ("b.txt", false)]);
        assert_eq!(entries.iter().find(|e| e.name == "b.txt").unwrap().size, 5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_resolution_keeps_absolute_paths_and_cleans_natural_language() {
        assert_eq!(resolve_local_user_path("C:\\dados\\x.txt"), std::path::PathBuf::from("C:\\dados\\x.txt"));
        assert_eq!(resolve_local_user_path("  \"C:\\dados\"  "), std::path::PathBuf::from("C:\\dados"));
        assert_eq!(resolve_local_user_path("pasta C:\\dados"), std::path::PathBuf::from("C:\\dados"));
        assert_eq!(resolve_local_user_path("diretório do C:\\dados"), std::path::PathBuf::from("C:\\dados"));
        // Nomes amigáveis e relativos caem nas pastas do usuário (Known Folders do Windows;
        // a tabela completa de casos está em folders.rs / user-folders.test-cases.json).
        let home = std::path::PathBuf::from(std::env::var("USERPROFILE").unwrap());
        assert!(resolve_local_user_path("Downloads").starts_with(&home));
        assert!(resolve_local_user_path("Documentos/relatorio.md").ends_with("relatorio.md"));
        assert!(resolve_local_user_path("relativo.txt").ends_with("relativo.txt"));
    }

    #[test]
    fn file_commands_refuse_protected_paths() {
        let home = std::env::var("USERPROFILE").unwrap();
        let secret = format!("{}\\.ssh\\id_rsa", home);
        assert!(read_local_file(secret.clone(), None).is_err());
        assert!(write_local_file(format!("{}\\.ssh\\config", home), "x".into()).is_err());
        assert!(list_local_directory(format!("{}\\.ssh", home)).is_err());
        assert!(create_local_directory("C:\\Windows\\charlie-teste".into()).is_err());
    }
}
