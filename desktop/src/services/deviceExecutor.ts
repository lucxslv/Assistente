import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";
import {
  playMusic,
  pauseMusic,
  resumeMusic,
  stopMusic,
  setMusicVolume,
} from "./mediaExecutor";
import { validateDeviceToolArgs } from "./deviceContract";

export interface CommandExecutionResult {
  stdout: string;
  stderr: string;
  exit_code: number;
  success: boolean;
  execution_time_ms: number;
  /** Passou do tempo limite e foi encerrado (padrão: 30 s). */
  timed_out?: boolean;
  /** Recusado pelas proteções contra comandos destrutivos; não rodou. */
  blocked?: boolean;
}

export interface LocalFileInfo {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified_at?: string;
}

export interface LocalProcessInfo {
  pid: number;
  name: string;
  cpu: number;
  memory_mb: number;
  status: string;
}

// Mapeamento abrangente de aplicativos do Windows para protocolos URI ou executáveis
const APP_PROTOCOLS: Record<string, string> = {
  spotify: "spotify:",
  whatsapp: "whatsapp:",
  calculadora: "calc:",
  calc: "calc:",
  calculator: "calc:",
  "google chrome": "https://google.com",
  chrome: "https://google.com",
  brave: "https://google.com",
  edge: "microsoft-edge:https://google.com",
  msedge: "microsoft-edge:https://google.com",
  discord: "discord:",
  bloco_de_notas: "C:\\Windows\\notepad.exe",
  "bloco de notas": "C:\\Windows\\notepad.exe",
  notepad: "C:\\Windows\\notepad.exe",
  configuracoes: "ms-settings:",
  settings: "ms-settings:",
  cmd: "C:\\Windows\\System32\\cmd.exe",
  terminal: "wt:",
  explorer: "explorer:",
};

export async function executeSystemCommand(
  command: string,
  cwd?: string,
  timeoutSecs?: number
): Promise<CommandExecutionResult> {
  try {
    return await invoke<CommandExecutionResult>("execute_system_command", {
      command,
      cwd: cwd || null,
      timeoutSecs: timeoutSecs ?? null,
    });
  } catch (err: any) {
    return {
      stdout: "",
      stderr: String(err?.message || err),
      exit_code: -1,
      success: false,
      execution_time_ms: 0,
    };
  }
}

export async function readLocalFile(path: string, maxBytes?: number): Promise<string> {
  return await invoke<string>("read_local_file", {
    path,
    maxBytes: maxBytes || null,
  });
}

export async function listLocalDirectory(path: string): Promise<LocalFileInfo[]> {
  return await invoke<LocalFileInfo[]>("list_local_directory", { path });
}

export async function getRunningProcesses(): Promise<LocalProcessInfo[]> {
  try {
    return await invoke<LocalProcessInfo[]>("get_process_list");
  } catch (err) {
    console.warn("[DeviceExecutor] Erro ao buscar processos nativos:", err);
    return [];
  }
}

// Mesmo formato e limite de saída do motor Python (tools/file_explorer.py::read_file).
const READ_FILE_MAX_CHARS = 15000;

interface FileLines {
  name: string;
  start: number;
  end: number;
  total: number;
  stopped_early: boolean;
  content: string;
}

/**
 * O Rust lê só o intervalo pedido, percorrendo o arquivo linha a linha; o limite de
 * saída vale depois. (Antes lia os primeiros 5 MiB e contava linhas só neles: um
 * intervalo além disso voltava vazio.)
 */
async function readFileLines(path: string, startLine?: unknown, endLine?: unknown): Promise<string> {
  const toLine = (value: unknown) => {
    const n = Number(value);
    return value !== undefined && value !== null && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
  };
  const result = await invoke<FileLines>("read_local_file_lines", {
    path,
    startLine: toLine(startLine),
    endLine: toLine(endLine),
  });
  if (result.total === 0) return "O arquivo está vazio.";
  if (result.start > result.total && !result.stopped_early) {
    return `Erro: o arquivo '${result.name}' tem ${result.total} linhas; não existe a linha ${result.start}.`;
  }
  let content = result.content;
  if (content.length > READ_FILE_MAX_CHARS) {
    content = `${content.slice(0, READ_FILE_MAX_CHARS)}\n\n[...CONTEÚDO TRUNCADO POR SEGURANÇA. O ARQUIVO É MUITO GRANDE...]`;
  }
  return `--- Arquivo: ${result.name} (Linhas ${result.start} até ${result.end}) ---\n\n${content}`;
}

export async function executeDeviceTool(name: string, args: Record<string, any>): Promise<string> {
  console.log(`[DeviceExecutor] Executando comando nativo no Windows: ${name}`, args);

  // Argumentos conferidos contra o contrato único (shared/tools/device-tools.json).
  const invalid = validateDeviceToolArgs(name, args || {});
  if (invalid) return invalid;

  // Execução nativa direta no Windows usando capacidades do Tauri e Win32
  try {
    if (name === "create_folder" || name === "create_directory") {
      const folderPath = String(args.path || "Nova Pasta");
      const res = await invoke<string>("create_local_directory", { path: folderPath });
      console.log(`[DeviceExecutor] Pasta criada nativamente:`, res);
      return res;
    }

    if (name === "write_file") {
      const filePath = String(args.path || "arquivo.txt");
      const content = String(args.content || "");
      const res = await invoke<string>("write_local_file", { path: filePath, content });
      console.log(`[DeviceExecutor] Arquivo gravado nativamente:`, res);
      return res;
    }

    if (name === "read_file" || name === "view_file" || name === "cat") {
      return await readFileLines(String(args.path || ""), args.start_line, args.end_line);
    }

    if (name === "list_directory" || name === "file_explorer.list_directory" || name === "ls" || name === "dir") {
      const targetPath = String(args.path || ".");
      const files = await listLocalDirectory(targetPath);
      const summary = files
        .map((f) => `${f.is_dir ? "[DIR]" : "[FILE]"} ${f.name} (${f.size} B)`)
        .join("\n");
      return summary || "Diretório vazio.";
    }

    if (name === "replace_in_file") {
      const filePath = String(args.path || "");
      const targetText = String(args.target_text || "");
      const replacementText = String(args.replacement_text || "");
      const current = await readLocalFile(filePath);
      if (!current.includes(targetText)) {
        return `Erro: Texto alvo '${targetText}' não foi encontrado no arquivo local.`;
      }
      const updated = current.replace(targetText, replacementText);
      await invoke<string>("write_local_file", { path: filePath, content: updated });
      return `Sucesso: Texto substituído com sucesso no arquivo '${filePath}'.`;
    }

    if (
      name === "execute_command" ||
      name === "run_command" ||
      name === "exec_command" ||
      name === "shell_exec" ||
      name === "powershell" ||
      name === "cmd"
    ) {
      const command = String(args.command || args.cmd || "");
      const cwd = args.cwd ? String(args.cwd) : undefined;
      const res = await executeSystemCommand(command, cwd);
      if (res.blocked) return `Erro: ${res.stderr}`;
      const output = [
        res.stdout ? `STDOUT:\n${res.stdout.trim()}` : "",
        res.stderr ? `STDERR:\n${res.stderr.trim()}` : "",
        `[Código de saída: ${res.exit_code} | Tempo: ${res.execution_time_ms}ms]`,
      ]
        .filter(Boolean)
        .join("\n\n");
      // Começa com "Erro" para o host marcar a ferramenta como falha.
      return res.timed_out ? `Erro: o comando excedeu o tempo limite e foi encerrado.\n\n${output}` : output;
    }

    if (name === "get_process_list" || name === "ps") {
      const procs = await getRunningProcesses();
      return procs.map((p) => `PID ${p.pid}: ${p.name} (CPU: ${p.cpu}%, MEM: ${p.memory_mb} MB)`).join("\n");
    }

    if (name === "manage_application") {
      const appName = String(args.app_name || "").toLowerCase().trim();
      const action = String(args.action || "open").toLowerCase().trim();

      if (action === "close") {
        return await invoke<string>("close_application", { appName: String(args.app_name || "") });
      }
      if (action !== "open") {
        return `Erro: Ação desconhecida: ${action}. Use 'open' ou 'close'.`;
      }

      if (action === "open") {
        const target = APP_PROTOCOLS[appName] || `${appName}:`;
        if (target.startsWith("http") || target.endsWith(":")) {
          await openUrl(target);
          return `Aplicativo '${appName}' aberto com sucesso via protocolo do Windows.`;
        } else {
          await openPath(target);
          return `Aplicativo '${appName}' aberto via executável do sistema.`;
        }
      }
    }

    if (name === "take_screenshot" || name === "screenshot") {
      const b64 = await invoke<string>("take_screenshot");
      return b64;
    }

    if (name === "play_music") {
      return await playMusic(String(args.query || ""));
    }

    if (name === "pause_music") return await pauseMusic();
    if (name === "resume_music") return await resumeMusic();
    if (name === "stop_music") return await stopMusic();
    if (name === "set_volume") return await setMusicVolume(Number(args.level ?? 80));

    if (name === "set_system_volume" || name === "volume") {
      // Core Audio no Rust: define o nível e o mudo (antes o mudo só alternava).
      const level = args.level !== undefined && args.level !== null ? Number(args.level) : null;
      const mute = typeof args.mute === "boolean" ? args.mute : null;
      return await invoke<string>("set_audio_volume", { level, mute });
    }

    if (name === "press_key") {
      return await invoke<string>("press_key", { key: String(args.key || "") });
    }

    if (name === "type_text") {
      return await invoke<string>("type_text", { text: String(args.text ?? "") });
    }

    if (name === "start_background_process") {
      return await invoke<string>("start_background_process", {
        command: String(args.command || ""),
        workingDir: args.working_dir ? String(args.working_dir) : null,
        name: args.name ? String(args.name) : null,
      });
    }

    if (name === "get_background_process_logs") {
      return await invoke<string>("get_background_process_logs", {
        processId: String(args.process_id || ""),
        maxLines: args.max_lines !== undefined && args.max_lines !== null ? Number(args.max_lines) : null,
      });
    }

    if (name === "list_background_processes") {
      return await invoke<string>("list_background_processes");
    }

    if (name === "kill_background_process") {
      return await invoke<string>("kill_background_process", { processId: String(args.process_id || "") });
    }

    if (name === "toggle_mute" || name === "mute") {
      const res = await invoke<string>("toggle_mute");
      return res;
    }

    if (name === "send_media_key" || name === "media") {
      const key = String(args.key || "play_pause");
      const res = await invoke<string>("send_media_key", { key });
      return res;
    }

    if (name === "minimize_all" || name === "minimize_all_windows") {
      const res = await invoke<string>("minimize_all_windows");
      return res;
    }

    if (name === "open_path_or_app" || name === "open") {
      const target = String(args.target || args.path || "");
      const res = await invoke<string>("open_path_or_app", { target });
      return res;
    }

    if (name === "system_power_action") {
      // lock, sleep, shutdown ou restart; qualquer outra ação vira erro (antes, tudo bloqueava a tela).
      return await invoke<string>("system_power_action_native", { action: String(args.action || "") });
    }

    if (name === "lock_workstation" || name === "lock") {
      const res = await invoke<string>("lock_workstation");
      return res;
    }
  } catch (err: any) {
    console.warn(`[DeviceExecutor] Erro ao executar ${name} via Tauri:`, err);
    return `Falha ao executar ${name}: ${err?.message || err}`;
  }

  return `Erro: Ferramenta '${name}' não é suportada neste dispositivo.`;
}

export function isDeviceToolError(output: string): boolean {
  return /^(erro\b|falha\b|não encontrei\b|não foi possível\b|sem executor\b)/i.test(output.trim());
}
