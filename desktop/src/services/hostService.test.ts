/**
 * E6: o laço do host (o que roda nos outros computadores quando o Charlie usa a nuvem):
 * registra, pega na fila só as calls deste host, executa e devolve o resultado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: vi.fn(), openUrl: vi.fn() }));
vi.mock("./mediaExecutor", () => ({
  playMusic: vi.fn(),
  pauseMusic: vi.fn(),
  resumeMusic: vi.fn(),
  stopMusic: vi.fn(),
  setMusicVolume: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { HOST_CAPABILITIES, HOST_EXTRA_TOOLS, getActiveHostId, startHostService, stopHostService } from "./hostService";
import { DEVICE_CONTRACT_CAPABILITY, DEVICE_TOOLS } from "./deviceContract";

type Call = { url: string; method: string; body: any };

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

let calls: Call[];
let queue: unknown[];

beforeEach(() => {
  calls = [];
  queue = [
    { call_id: "c1", tool: "list_directory", args: { path: "Documentos" } },
    { call_id: "c2", tool: "press_key", args: { key: "enter" } },
    { call_id: "c3", tool: "execute_command", args: {} },
  ];
  localStorage.clear();
  localStorage.setItem("charlie_host_token", "host-token");
  vi.mocked(invoke).mockImplementation(async (command: string) =>
    command === "list_local_directory" ? [{ name: "Relatorios", path: "x", is_dir: true, size: 0 }] : "ok",
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method || "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes("/host/heartbeat")) return jsonResponse({ host_id: "host-vm", poll_interval_ms: 2000 });
      if (url.includes("/host/pending-calls")) {
        const pending = queue;
        queue = [];
        return jsonResponse({ calls: pending });
      }
      if (url.includes("/host/tool-results")) return jsonResponse({ status: "ok" });
      return jsonResponse({}, 404);
    }),
  );
});

afterEach(() => {
  stopHostService();
  vi.unstubAllGlobals();
});

async function runOneCycle() {
  await startHostService({
    apiBaseUrl: "https://api.teste/api",
    token: "user-token",
    userToken: "user-token",
    hostId: "host-vm",
    name: "VM de teste",
    pollIntervalMs: 60_000,
  } as any);
  // startHostService dispara a primeira consulta sem esperar: aguarda os resultados.
  await vi.waitFor(() => expect(calls.filter((c) => c.url.includes("/host/tool-results"))).toHaveLength(3));
}

describe("laço do host", () => {
  it("anuncia o contrato e só o que executa", async () => {
    await runOneCycle();
    const heartbeat = calls.find((c) => c.url.includes("/host/heartbeat"))!;
    const caps: string[] = heartbeat.body.capabilities;
    expect(caps).toContain(DEVICE_CONTRACT_CAPABILITY);
    for (const tool of DEVICE_TOOLS) {
      expect(caps.includes(tool.name)).toBe(tool.desktop !== "missing");
    }
    for (const extra of HOST_EXTRA_TOOLS) expect(caps).toContain(extra);
    expect([...HOST_CAPABILITIES].sort()).toEqual([...caps].sort());
  });

  it("pega na fila só as calls deste host", async () => {
    await runOneCycle();
    const claim = calls.find((c) => c.url.includes("/host/pending-calls"))!;
    expect(claim.url).toContain("host_id=host-vm");
    expect(claim.method).toBe("GET");
    expect(getActiveHostId()).toBe("host-vm");
  });

  it("devolve cada resultado com o status certo", async () => {
    await runOneCycle();
    const results = Object.fromEntries(
      calls.filter((c) => c.url.includes("/host/tool-results")).map((c) => [c.body.call_id, c.body]),
    );
    expect(results.c1).toMatchObject({ status: "done", output: "[DIR] Relatorios (0 B)" });
    // Ferramenta que este Desktop ainda não tem: erro honesto, sem chamar o Rust.
    expect(results.c2).toMatchObject({ status: "error", error_type: "tool_reported_error" });
    expect(results.c2.output).toContain("ainda não está disponível");
    // Argumento obrigatório ausente: barrado pelo contrato.
    expect(results.c3).toMatchObject({ status: "error" });
    expect(results.c3.output).toContain("obrigatório 'command'");
    expect(vi.mocked(invoke)).toHaveBeenCalledTimes(1);
  });

  it("autentica com a credencial do host", async () => {
    await runOneCycle();
    for (const call of calls) {
      expect(call.url.startsWith("https://api.teste/api/host/")).toBe(true);
    }
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer host-token");
  });
});
