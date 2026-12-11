/**
 * E6: o despachante do Desktop (deviceExecutor.ts) contra o contrato único
 * (shared/tools/device-tools.json). Os comandos Rust são simulados aqui; os testes
 * deles rodam com cargo test (workflow Desktop Rust).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: vi.fn(), openUrl: vi.fn() }));
vi.mock("./mediaExecutor", () => ({
  playMusic: vi.fn(async (q: string) => `Tocando agora: ${q}`),
  pauseMusic: vi.fn(async () => "Música pausada."),
  resumeMusic: vi.fn(async () => "Música retomada."),
  stopMusic: vi.fn(async () => "Música parada."),
  setMusicVolume: vi.fn(async (l: number) => `Volume da música ajustado para ${l}%.`),
}));

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { executeDeviceTool, isDeviceToolError } from "./deviceExecutor";
import { DEVICE_TOOLS, type DeviceToolContract, validateDeviceToolArgs } from "./deviceContract";
import * as media from "./mediaExecutor";

const mockedInvoke = vi.mocked(invoke);

const OK_COMMAND = { stdout: "ok", stderr: "", exit_code: 0, success: true, execution_time_ms: 3 };

/** Resultado do comando Rust read_local_file_lines. */
function lines(name: string, start: number, end: number, total: number, content: string, stopped_early = false) {
  return { name, start, end, total, stopped_early, content };
}

/** Respostas plausíveis dos comandos Rust. */
function rustDefaults(command: string): unknown {
  switch (command) {
    case "list_local_directory":
      return [
        { name: "Projetos", path: "C:/x/Projetos", is_dir: true, size: 0 },
        { name: "notas.txt", path: "C:/x/notas.txt", is_dir: false, size: 12 },
      ];
    case "read_local_file":
      return "linha 1\nlinha 2";
    case "read_local_file_lines":
      return lines("arquivo.txt", 1, 2, 2, "linha 1\nlinha 2");
    case "execute_system_command":
      return OK_COMMAND;
    case "take_screenshot":
      return "iVBORw0KGgo=";
    default:
      return `${command} ok`;
  }
}

/** Argumentos válidos gerados do JSON Schema do contrato. */
function sampleArgs(tool: DeviceToolContract): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const key of tool.parameters.required ?? []) {
    const spec = tool.parameters.properties[key] ?? {};
    if (spec.enum?.length) args[key] = spec.enum[0];
    else if (spec.type === "integer" || spec.type === "number") args[key] = 50;
    else if (spec.type === "boolean") args[key] = false;
    else if (spec.type === "array") args[key] = [];
    else if (spec.type === "object") args[key] = {};
    else if (key === "target_text") args[key] = "linha 1"; // existe no arquivo simulado
    else args[key] = key === "content" ? "conteúdo" : "Documentos/teste";
  }
  return args;
}

beforeEach(() => {
  mockedInvoke.mockReset();
  mockedInvoke.mockImplementation(async (command: string) => rustDefaults(command));
});

describe("cada ferramenta do contrato", () => {
  it.each(DEVICE_TOOLS.map((t) => [t.name, t] as const))("%s", async (_name, tool) => {
    const result = await executeDeviceTool(tool.name, sampleArgs(tool));
    if (tool.desktop === "missing") {
      expect(result).toContain("ainda não está disponível");
      expect(mockedInvoke).not.toHaveBeenCalled();
    } else {
      expect(result).not.toMatch(/não é suportada|ainda não está disponível/);
      expect(isDeviceToolError(result)).toBe(false);
    }
  });
});

describe("mapeamento para os comandos Rust", () => {
  it.each([
    ["create_folder", { path: "Documentos/x" }, "create_local_directory", { path: "Documentos/x" }],
    ["write_file", { path: "a.txt", content: "oi" }, "write_local_file", { path: "a.txt", content: "oi" }],
    ["read_file", { path: "a.txt" }, "read_local_file_lines", { path: "a.txt", startLine: null, endLine: null }],
    ["read_file", { path: "a.txt", start_line: 120000, end_line: "120010" }, "read_local_file_lines",
      { path: "a.txt", startLine: 120000, endLine: 120010 }],
    ["list_directory", { path: "Downloads" }, "list_local_directory", { path: "Downloads" }],
    ["execute_command", { command: "dir" }, "execute_system_command", { command: "dir", cwd: null, timeoutSecs: null }],
    ["run_command", { command: "dir", cwd: "C:/dev" }, "execute_system_command", { command: "dir", cwd: "C:/dev", timeoutSecs: null }],
    ["system_power_action", { action: "shutdown" }, "system_power_action_native", { action: "shutdown" }],
    ["set_system_volume", { level: 30 }, "set_audio_volume", { level: 30, mute: null }],
    ["set_system_volume", { mute: true }, "set_audio_volume", { level: null, mute: true }],
    ["manage_application", { app_name: "Spotify", action: "close" }, "close_application", { appName: "Spotify" }],
    ["press_key", { key: "ctrl+c" }, "press_key", { key: "ctrl+c" }],
    ["type_text", { text: "Olá, ç" }, "type_text", { text: "Olá, ç" }],
    ["start_background_process", { command: "npm run dev", working_dir: "Documentos/app" }, "start_background_process",
      { command: "npm run dev", workingDir: "Documentos/app", name: null }],
    ["start_background_process", { command: "npm test" }, "start_background_process",
      { command: "npm test", workingDir: null, name: null }],
    ["get_background_process_logs", { process_id: "proc_ab12cd34", max_lines: 10 }, "get_background_process_logs",
      { processId: "proc_ab12cd34", maxLines: 10 }],
    ["kill_background_process", { process_id: "proc_ab12cd34" }, "kill_background_process", { processId: "proc_ab12cd34" }],
    ["take_screenshot", {}, "take_screenshot", undefined],
    ["list_background_processes", {}, "list_background_processes", undefined],
  ])("%s → %s", async (name, args, command, expectedArgs) => {
    await executeDeviceTool(name, args);
    if (expectedArgs === undefined) expect(mockedInvoke).toHaveBeenCalledWith(command);
    else expect(mockedInvoke).toHaveBeenCalledWith(command, expectedArgs);
  });

  it("lista o diretório num formato legível", async () => {
    const out = await executeDeviceTool("list_directory", { path: "Downloads" });
    expect(out).toBe("[DIR] Projetos (0 B)\n[FILE] notas.txt (12 B)");
  });

  it("replace_in_file lê, troca e grava", async () => {
    await executeDeviceTool("replace_in_file", { path: "a.txt", target_text: "linha 2", replacement_text: "linha B" });
    expect(mockedInvoke).toHaveBeenCalledWith("write_local_file", { path: "a.txt", content: "linha 1\nlinha B" });
  });

  it("replace_in_file avisa quando o texto não existe", async () => {
    const out = await executeDeviceTool("replace_in_file", { path: "a.txt", target_text: "nada", replacement_text: "x" });
    expect(out).toMatch(/^Erro: Texto alvo/);
    expect(mockedInvoke).not.toHaveBeenCalledWith("write_local_file", expect.anything());
  });

  it("read_file devolve só as linhas pedidas, no formato do Python", async () => {
    mockedInvoke.mockResolvedValueOnce(lines("notas.txt", 2, 3, 3, "dois\ntrês\n", true));
    const out = await executeDeviceTool("read_file", { path: "C:/x/notas.txt", start_line: 2, end_line: 3 });
    expect(out).toBe("--- Arquivo: notas.txt (Linhas 2 até 3) ---\n\ndois\ntrês\n");
  });

  it("read_file pega linhas do fim de um arquivo grande (revisão do PR #16)", async () => {
    mockedInvoke.mockResolvedValueOnce(lines("log.txt", 149998, 150000, 150000, "a\nb\nc\n"));
    const out = await executeDeviceTool("read_file", { path: "log.txt", start_line: 149998, end_line: 150000 });
    expect(out).toBe("--- Arquivo: log.txt (Linhas 149998 até 150000) ---\n\na\nb\nc\n");
  });

  it("read_file avisa quando a linha pedida não existe", async () => {
    mockedInvoke.mockResolvedValueOnce(lines("curto.txt", 50, 3, 3, ""));
    const out = await executeDeviceTool("read_file", { path: "curto.txt", start_line: 50 });
    expect(out).toBe("Erro: o arquivo 'curto.txt' tem 3 linhas; não existe a linha 50.");
    expect(isDeviceToolError(out)).toBe(true);
  });

  it("read_file sem intervalo lê tudo e avisa arquivo vazio", async () => {
    mockedInvoke.mockResolvedValueOnce(lines("x.txt", 1, 2, 2, "a\nb"));
    expect(await executeDeviceTool("read_file", { path: "x.txt" })).toBe("--- Arquivo: x.txt (Linhas 1 até 2) ---\n\na\nb");
    mockedInvoke.mockResolvedValueOnce(lines("vazio.txt", 1, 0, 0, ""));
    expect(await executeDeviceTool("read_file", { path: "vazio.txt" })).toBe("O arquivo está vazio.");
  });

  it("read_file corta conteúdo muito grande como o Python", async () => {
    mockedInvoke.mockResolvedValueOnce(lines("grande.txt", 1, 1, 1, "x".repeat(20000)));
    const out = await executeDeviceTool("read_file", { path: "grande.txt" });
    expect(out).toContain("CONTEÚDO TRUNCADO POR SEGURANÇA");
    expect(out.length).toBeLessThan(15200);
  });

  it("manage_application recusa ação fora do contrato antes de chegar ao Rust", async () => {
    const out = await executeDeviceTool("manage_application", { app_name: "spotify", action: "minimizar" });
    expect(out).toContain("aceita só: open, close");
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("abre aplicativo por protocolo", async () => {
    await executeDeviceTool("manage_application", { app_name: "Spotify", action: "open" });
    expect(openUrl).toHaveBeenCalledWith("spotify:");
  });

  it("música vai para o mediaExecutor", async () => {
    expect(await executeDeviceTool("play_music", { query: "bossa nova" })).toBe("Tocando agora: bossa nova");
    await executeDeviceTool("set_volume", { level: "40" });
    expect(media.setMusicVolume).toHaveBeenCalledWith(40);
  });
});

describe("resultados de comando", () => {
  it("comando bloqueado pelas proteções vira erro", async () => {
    mockedInvoke.mockResolvedValueOnce({ ...OK_COMMAND, stdout: "", stderr: "Segurança: bloqueado", success: false, exit_code: -1, blocked: true });
    const out = await executeDeviceTool("execute_command", { command: "diskpart" });
    expect(out).toBe("Erro: Segurança: bloqueado");
    expect(isDeviceToolError(out)).toBe(true);
  });

  it("tempo limite vira erro com a saída parcial", async () => {
    mockedInvoke.mockResolvedValueOnce({ ...OK_COMMAND, stdout: "parcial", success: false, exit_code: -1, timed_out: true });
    const out = await executeDeviceTool("execute_command", { command: "ping -t x" });
    expect(out).toMatch(/^Erro: o comando excedeu o tempo limite/);
    expect(out).toContain("parcial");
  });

  it("recusa do Rust (caminho protegido) vira falha", async () => {
    mockedInvoke.mockRejectedValueOnce("Acesso negado: arquivos de configuração interna, credenciais ou segredos são estritamente protegidos.");
    const out = await executeDeviceTool("read_file", { path: ".env" });
    expect(out).toMatch(/^Falha ao executar read_file: Acesso negado/);
    expect(isDeviceToolError(out)).toBe(true);
  });
});

describe("validação pelo contrato", () => {
  it("parâmetro obrigatório ausente não chega ao Rust", async () => {
    const out = await executeDeviceTool("execute_command", {});
    expect(out).toContain("obrigatório 'command'");
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it.each([
    ["set_volume", { level: "50" }, null],
    ["set_volume", { level: "alto" }, "deveria ser integer"],
    ["system_power_action", { action: "explodir" }, "aceita só"],
    ["system_power_action", { action: "restart" }, null],
    ["press_key", { key: "enter" }, null],
    ["toggle_mute", {}, null], // nome interno, fora do contrato
  ])("%s %j", (name, args, expected) => {
    const result = validateDeviceToolArgs(name, args);
    if (expected === null) expect(result).toBeNull();
    else expect(result).toContain(expected);
  });

  it("nome desconhecido não executa nada", async () => {
    const out = await executeDeviceTool("formatar_tudo", {});
    expect(out).toMatch(/não é suportada neste dispositivo/);
    expect(mockedInvoke).not.toHaveBeenCalled();
  });
});

describe("isDeviceToolError", () => {
  it.each([
    ["Erro: algo", true],
    ["Falha ao executar x: y", true],
    ["Sem executor disponível: z", true],
    ["Pasta criada com sucesso", false],
    ["STDOUT:\nerro de digitação no arquivo", false],
  ])("%s", (text, expected) => {
    expect(isDeviceToolError(text)).toBe(expected);
  });
});
