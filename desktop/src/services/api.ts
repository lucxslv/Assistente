import { Message, Mode, Settings, Thread, StreamEvent } from "../types";
import { invoke } from "@tauri-apps/api/core";
import { executeDeviceTool } from "./deviceExecutor";

export interface LocalSystemMetrics {
  cpu_percent: number;
  memory_used_gb: number;
  memory_total_gb: number;
  memory_percent: number;
}

/**
 * Lê diretamente as métricas de hardware da máquina local do usuário via Tauri (Win32).
 */
export async function fetchLocalHardwareMetrics(): Promise<LocalSystemMetrics> {
  try {
    const metrics = await invoke<LocalSystemMetrics>("get_system_metrics");
    if (metrics && typeof metrics.cpu_percent === "number") {
      return metrics;
    }
  } catch {
    // Modo web/browser ou fallback
  }

  return {
    cpu_percent: 0,
    memory_used_gb: 0,
    memory_total_gb: 16,
    memory_percent: 0,
  };
}

/**
 * Converte mensagens de erro de rede/HTTP em mensagens humanas e amigáveis para o usuário.
 */
export function humanizeErrorMessage(error: any): string {
  if (!navigator.onLine) {
    return "Sem conexão com a internet. Verifique sua rede para continuar conversando.";
  }
  const str = String(error?.message || error || "");
  if (str.includes("Failed to fetch") || str.includes("NetworkError") || str.includes("Offline")) {
    return "Sem conexão com a internet ou servidor temporariamente indisponível. Verifique sua conexão para continuar.";
  }
  if (str.includes("500") || str.includes("503") || str.includes("FUNCTION_INVOCATION_FAILED")) {
    return "O assistente está passando por uma breve oscilação. Por favor, tente novamente em instantes.";
  }
  return "Não foi possível completar a ação no momento. Verifique sua conexão e tente novamente.";
}

export const CLOUD_API = "https://assistente-xi.vercel.app/api";
export const LOCAL_API = "http://127.0.0.1:8005/api";

let activeApiBase = LOCAL_API;

/**
 * Por que o app está falando com o servidor atual. "local_unreachable" é o caso que
 * antes era silencioso: o motor local não respondeu e o app passou para a nuvem, o que
 * muda provedor, ferramentas e caminho de execução. A UI mostra um aviso nesse estado.
 */
export type ApiTargetReason = "local" | "cloud_selected" | "custom" | "local_unreachable";
export const API_TARGET_EVENT = "charlie:api-target";
let apiTargetReason: ApiTargetReason = "local";

function setApiTarget(base: string, reason: ApiTargetReason): void {
  activeApiBase = base;
  if (reason === apiTargetReason) return;
  apiTargetReason = reason;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(API_TARGET_EVENT, { detail: reason }));
  }
}

export function getApiTargetReason(): ApiTargetReason {
  return apiTargetReason;
}

export function getServerMode(): "local" | "cloud" | "custom" {
  if (typeof window === "undefined") return "local";
  return (localStorage.getItem("charlie_server_mode") as any) || "local";
}

export function setServerMode(mode: "local" | "cloud" | "custom", customUrl?: string): void {
  if (typeof window === "undefined") return;
  if (mode === "custom" && customUrl && customUrl.trim()) {
    localStorage.setItem("charlie_server_mode", "custom");
    const clean = customUrl.trim().replace(/\/+$/, "");
    const finalUrl = clean.endsWith("/api") ? clean : `${clean}/api`;
    localStorage.setItem("charlie_api_url", finalUrl);
    setApiTarget(finalUrl, "custom");
  } else if (mode === "cloud") {
    localStorage.setItem("charlie_server_mode", "cloud");
    localStorage.removeItem("charlie_api_url");
    setApiTarget(CLOUD_API, "cloud_selected");
  } else {
    localStorage.setItem("charlie_server_mode", "local");
    localStorage.removeItem("charlie_api_url");
    setApiTarget(LOCAL_API, "local");
  }
}

export async function detectApiBase(): Promise<string> {
  const mode = getServerMode();

  if (mode === "custom") {
    const custom = typeof window !== "undefined" ? localStorage.getItem("charlie_api_url") : null;
    if (custom && custom.trim()) {
      const clean = custom.trim().replace(/\/+$/, "");
      setApiTarget(clean.endsWith("/api") ? clean : `${clean}/api`, "custom");
      return activeApiBase;
    }
  }

  if (mode === "cloud") {
    setApiTarget(CLOUD_API, "cloud_selected");
    return CLOUD_API;
  }

  // Modo Local por padrão: tenta o motor local 8005 primeiro
  try {
    const localRes = await fetch(`${LOCAL_API}/health`, {
      signal: AbortSignal.timeout(1200),
    });
    if (localRes.ok) {
      setApiTarget(LOCAL_API, "local");
      return LOCAL_API;
    }
  } catch {
    // Backend local indisponível no momento
  }

  // Fallback para a nuvem se local estiver desligado (sinalizado na UI)
  setApiTarget(CLOUD_API, "local_unreachable");
  return CLOUD_API;
}

if (typeof window !== "undefined") {
  detectApiBase();
  setInterval(detectApiBase, 8000);
}

export function getApiBase(): string {
  const mode = getServerMode();
  if (mode === "custom") {
    const custom = typeof window !== "undefined" ? localStorage.getItem("charlie_api_url") : null;
    if (custom && custom.trim()) {
      const clean = custom.trim().replace(/\/+$/, "");
      return clean.endsWith("/api") ? clean : `${clean}/api`;
    }
  }
  if (mode === "cloud") {
    return CLOUD_API;
  }
  return activeApiBase || LOCAL_API;
}

export function getWsBase(): string {
  const base = getApiBase();
  return base.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
}

export function setCustomApiUrl(url: string): void {
  if (!url || !url.trim()) {
    setServerMode("local");
  } else {
    setServerMode("custom", url);
  }
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  bio?: string;
  website?: string;
  avatar_url?: string;
  banner_url?: string;
  role?: string;
}

export interface AuthResponse {
  user: UserProfile;
  token: string;
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("charlie_auth_token") || null;
}

export function clearInvalidToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem("charlie_auth_token");
}

export function getStoredUser(): UserProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const data = localStorage.getItem("charlie_user");
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(data: AuthResponse): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("charlie_auth_token", data.token);
  localStorage.setItem("charlie_user", JSON.stringify(data.user));
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem("charlie_auth_token");
  localStorage.removeItem("charlie_user");
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Client-Platform": "Windows",
    "X-Client-Type": "desktop",
    "X-Client-Name": "Charlie Desktop",
    ...extraHeaders,
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Executa requisições HTTP com fallback transparente entre motor local (8005) e Vercel Cloud.
 */
export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const currentBase = getApiBase();
  const fullPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${currentBase}${fullPath}`;

  try {
    return await fetch(url, options);
  } catch (err: any) {
    // Se falhou no motor local e a rota não for específica de voz do hardware, tenta a nuvem como fallback
    if (currentBase === LOCAL_API && !path.includes("/voice")) {
      setApiTarget(CLOUD_API, "local_unreachable");
      const fallbackUrl = `${CLOUD_API}${fullPath}`;
      return await fetch(fallbackUrl, options);
    }
    throw err;
  }
}

export async function registerUser(name: string, email: string, password: string): Promise<AuthResponse> {
  const res = await apiFetch("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Falha ao criar conta.");
  }
  saveAuthSession(data);
  return data;
}

export async function loginUser(email: string, password: string): Promise<AuthResponse> {
  const res = await apiFetch("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Falha ao realizar login.");
  }
  saveAuthSession(data);
  return data;
}

export async function logoutUser(): Promise<void> {
  try {
    await apiFetch("/auth/logout", {
      method: "POST",
      headers: getAuthHeaders(),
    });
  } catch {
    // ignora falha de rede no logout
  } finally {
    clearAuthSession();
  }
}

export async function requestPasswordReset(email: string): Promise<{ status: string; message: string; reset_token?: string }> {
  const res = await apiFetch("/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Não foi possível processar a recuperação de senha.");
  }
  return data;
}

export async function confirmPasswordReset(token: string, newPassword: string): Promise<{ status: string; message: string }> {
  const res = await apiFetch("/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, new_password: newPassword }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Código de redefinição inválido ou expirado.");
  }
  return data;
}

export async function updateUserProfile(payload: Partial<UserProfile>): Promise<UserProfile> {
  const res = await apiFetch("/auth/profile", {
    method: "PATCH",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Falha ao atualizar perfil.");
  }
  const updatedUser: UserProfile = data.user || data;
  localStorage.setItem("charlie_user", JSON.stringify(updatedUser));
  return updatedUser;
}

export async function fetchCurrentUser(): Promise<UserProfile | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const res = await apiFetch("/auth/me", {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        clearAuthSession();
        return null;
      }
      return getStoredUser();
    }
    const user: UserProfile = await res.json();
    localStorage.setItem("charlie_user", JSON.stringify(user));
    return user;
  } catch {
    return getStoredUser();
  }
}

export interface SystemStatus {
  assistant_name: string;
  is_online: boolean;
  status: "idle" | "listening" | "thinking" | "executing_tool" | "speaking" | "error";
  is_speaking: boolean;
  is_listening: boolean;
  active_thread_id: string | null;
  active_tool: string | null;
  current_process: string | null;
  uptime_seconds: number;
  database_connected: boolean;
  connected_devices_count?: number;
  host: {
    cpu_percent: number;
    memory_used_mb: number;
    memory_total_mb: number;
    memory_percent: number;
  };
}

export interface ToolsStatus {
  is_executing: boolean;
  active_tool: string | null;
  active_args: Record<string, any> | null;
  current_process: string | null;
}

export async function checkHealth(): Promise<{ status: string; database_connected: boolean }> {
  const res = await apiFetch("/health");
  if (!res.ok) throw new Error("API Offline");
  return res.json();
}

export async function fetchSystemStatus(): Promise<SystemStatus> {
  const res = await apiFetch("/system/status");
  if (!res.ok) throw new Error("Falha ao buscar status do sistema");
  return res.json();
}

export async function fetchToolsStatus(): Promise<ToolsStatus> {
  const res = await apiFetch("/tools/status");
  if (!res.ok) throw new Error("Falha ao buscar status das ferramentas");
  return res.json();
}

export async function fetchThreads(): Promise<Thread[]> {
  try {
    const res = await apiFetch("/threads", {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        console.warn("[Charlie API] Não autorizado ao buscar conversas (401).");
        clearAuthSession();
        return [];
      }
      throw new Error(`Falha ao buscar conversas: HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    console.error("[Charlie API] Erro ao carregar conversas:", err);
    return [];
  }
}

export async function createThread(name: string = "Novo Chat", mode: Mode = "chat"): Promise<Thread> {
  const res = await apiFetch("/threads", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ name, mode }),
  });
  if (!res.ok) throw new Error("Falha ao criar conversa");
  const thread: Thread = await res.json();
  return { ...thread, mode: thread.mode ?? mode };
}

/** Troca o modo de uma conversa existente, preservando o histórico. */
export async function updateThreadMode(threadId: string, mode: Mode): Promise<void> {
  const res = await apiFetch(`/threads/${encodeURIComponent(threadId)}`, {
    method: "PATCH",
    headers: getAuthHeaders(),
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) throw new Error("Falha ao trocar o modo da conversa");
}

export async function fetchThreadSteps(threadId: string): Promise<Message[]> {
  const res = await apiFetch(`/messages?thread_id=${encodeURIComponent(threadId)}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Falha ao buscar mensagens");
  return res.json();
}

export async function deleteThread(threadId: string): Promise<void> {
  const res = await apiFetch(`/threads/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Falha ao excluir conversa");
}

export async function renameThread(threadId: string, name: string): Promise<void> {
  const res = await apiFetch(`/threads/${encodeURIComponent(threadId)}`, {
    method: "PATCH",
    headers: getAuthHeaders(),
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error("Falha ao renomear conversa");
}

export async function sendChatMessage(
  message: string,
  threadId: string | null,
  skipTts: boolean = true
): Promise<{ reply: string; thread_id: string; status: string }> {
  const base = getApiBase();
  const payload = { message, thread_id: threadId, skip_tts: skipTts };

  const res = await fetch(`${base}/chat`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    // Sessão expirada: volta para o login em vez de continuar com outra identidade.
    clearAuthSession();
    throw new Error("Sua sessão expirou. Entre novamente para continuar.");
  }

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new Error(`Falha ao enviar mensagem: HTTP ${res.status} ${errorText}`);
  }
  return res.json();
}

/** Aprova ou nega uma ferramenta de risco alto pedida pelo Charlie no chat. */
export async function resolveChatPermission(permissionId: string, approved: boolean): Promise<void> {
  const res = await apiFetch(`/agent/permissions/${encodeURIComponent(permissionId)}/resolve`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ approved }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Falha ao registrar a decisão (HTTP ${res.status}).`);
  }
}

export async function cancelChatStream(
  requestId?: string | null,
  threadId?: string | null
): Promise<void> {
  try {
    await apiFetch("/chat/cancel", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({
        request_id: requestId || undefined,
        thread_id: threadId || undefined,
      }),
    });
  } catch (err) {
    console.warn("[Charlie API] Aviso ao solicitar cancelamento de stream:", err);
  }
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  requestId?: string;
  attachments?: Array<Record<string, any>>;
  images?: Array<{ mime_type: string; data: string }>;
  skipUserMessageSave?: boolean;
}

/**
 * Envia mensagem via SSE (Server-Sent Events) recebendo tokens e status em tempo real,
 * sem reenviar automaticamente via REST quando cancelado ou interrompido (evitando duplicação).
 */
export async function sendChatMessageStream(
  message: string,
  threadId: string | null,
  onEvent: (event: StreamEvent) => void,
  skipTts: boolean = true,
  toolResults?: Array<{ call_id: string; name: string; result: string }>,
  options?: StreamChatOptions
): Promise<void> {
  const base = getApiBase();
  const payload: any = {
    message,
    thread_id: threadId,
    skip_tts: skipTts,
  };
  if (options?.requestId) {
    payload.request_id = options.requestId;
  }
  if (options?.attachments && options.attachments.length > 0) {
    payload.attachments = options.attachments;
  }
  if (options?.images && options.images.length > 0) {
    payload.images = options.images;
  }
  if (options?.skipUserMessageSave) {
    payload.skip_user_message_save = true;
  }
  if (toolResults && toolResults.length > 0) {
    payload.tool_results = toolResults;
  }

  // Refresh presence on user action so a throttled/transient heartbeat does
  // not make the backend reject the next DEVICE tool as host_offline.
  try {
    const { refreshHostPresence, getActiveHostId } = await import("./hostService");
    await refreshHostPresence();
    // Ferramentas do PC devem rodar neste computador, não em outro PC da mesma conta.
    const hostId = getActiveHostId();
    if (hostId) payload.host_id = hostId;
  } catch {
    // The chat request still handles network failures normally.
  }

  const res = await fetch(`${base}/chat/stream`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (res.status === 401) {
    clearAuthSession();
    throw new Error("Sua sessão expirou. Entre novamente para continuar.");
  }
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha no envio da mensagem (${res.status}): ${errText || res.statusText}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  let clientToolCalls: Array<{ call_id: string; name: string; args: any }> = [];
  let returnedThreadId: string | null = threadId;
  let eventType: StreamEvent["type"] = "token";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";

      for (const part of parts) {
        if (!part.trim()) continue;
        eventType = "token";
        let eventDataStr = "";

        for (const line of part.split("\n")) {
          if (line.startsWith("event: ")) {
            eventType = line.substring(7).trim() as StreamEvent["type"];
          } else if (line.startsWith("data: ")) {
            eventDataStr = line.substring(6).trim();
          }
        }

        if (eventDataStr) {
          try {
            const parsed = JSON.parse(eventDataStr);
            onEvent({ type: eventType, data: parsed });

            if ((eventType as string) === "client_tool_request" || (eventType as string) === "client_tool_call") {
              clientToolCalls = parsed.tools || [];
              if (parsed.thread_id) returnedThreadId = parsed.thread_id;
            }
          } catch (e) {
            console.error("Erro ao fazer parse do evento SSE:", e, eventDataStr);
          }
        }
      }
    }

    if (buffer.trim()) {
      eventType = "token";
      let eventDataStr = "";
      for (const line of buffer.split("\n")) {
        if (line.startsWith("event: ")) eventType = line.substring(7).trim() as StreamEvent["type"];
        else if (line.startsWith("data: ")) eventDataStr = line.substring(6).trim();
      }
      if (eventDataStr) {
        try {
          const parsed = JSON.parse(eventDataStr);
          onEvent({ type: eventType, data: parsed });
          if ((eventType as string) === "client_tool_request" || (eventType as string) === "client_tool_call") {
            clientToolCalls = parsed.tools || [];
            if (parsed.thread_id) returnedThreadId = parsed.thread_id;
          }
        } catch {
          // ignore
        }
      }
    }
  } catch (streamReadErr: any) {
    if (streamReadErr?.name === "AbortError" || options?.signal?.aborted) {
      return;
    }
    throw streamReadErr;
  }

  // Handle turn_suspended event (cloud mode waiting for device execution)
  if (eventType === "turn_suspended") {
    onEvent({ type: "status", data: { status: "awaiting_device", text: "Aguardando execução no dispositivo remoto..." } });
    // The turn is suspended - we wait for tool results to come via host service
    // When host service completes tools, it will call sendChatMessageStream with toolResults
    return;
  }

  // Se o backend solicitou execução física de ferramentas no computador local (Windows)
  if (clientToolCalls.length > 0 && !options?.signal?.aborted) {
    const results: Array<{ call_id: string; name: string; result: string }> = [];

    for (const call of clientToolCalls) {
      if (options?.signal?.aborted) break;
      onEvent({
        type: "status",
        data: { status: "executing", text: `Executando no Windows: ${call.name}...` },
      });
      try {
        const output = await executeDeviceTool(call.name, call.args || {});
        results.push({
          call_id: call.call_id,
          name: call.name,
          result: output,
        });
        onEvent({
          type: "tool_end",
          data: { name: call.name, result: output, ok: true },
        });
      } catch (err: any) {
        const errStr = `Erro ao executar no dispositivo: ${err?.message || err}`;
        results.push({
          call_id: call.call_id,
          name: call.name,
          result: errStr,
        });
        onEvent({
          type: "tool_end",
          data: { name: call.name, result: errStr, ok: false },
        });
      }
    }

    if (!options?.signal?.aborted) {
      return await sendChatMessageStream("", returnedThreadId, onEvent, skipTts, results, options);
    }
  }
}

/**
 * Conecta ao WebSocket do Charlie para telemetria de status em tempo real.
 */
export function connectSystemWebSocket(
  onState: (state: SystemStatus) => void,
  onError?: (err: any) => void
): () => void {
  let ws: WebSocket | null = null;
  let isClosed = false;

  const connect = () => {
    if (isClosed) return;
    const wsUrl = `${getWsBase()}/chat/ws?client_type=desktop`;
    // Vercel serverless não suporta WebSockets persistentes; tenta reconectar quando o motor local subir
    if (wsUrl.includes("vercel.app")) {
      if (!isClosed) {
        setTimeout(connect, 4000);
      }
      return;
    }
    try {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "state" && msg.data) {
            onState(msg.data);
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (!isClosed) {
          setTimeout(connect, 3000);
        }
      };
      ws.onerror = (err) => {
        onError?.(err);
      };
    } catch (e) {
      onError?.(e);
      if (!isClosed) setTimeout(connect, 3000);
    }
  };

  connect();

  return () => {
    isClosed = true;
    if (ws) ws.close();
  };
}

export async function fetchSettings(): Promise<Settings> {
  const res = await apiFetch("/settings", {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Falha ao buscar configurações");
  return res.json();
}

export async function updateSettings(data: Partial<Settings>): Promise<any> {
  const res = await apiFetch("/settings", {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Falha ao atualizar configurações");
  return res.json();
}

export async function testHomeAssistantConnection(url: string, token?: string): Promise<{ status: string; connected: boolean; message: string }> {
  const res = await apiFetch("/settings/test-ha", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ url, token }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Falha ao conectar ao Home Assistant (HTTP ${res.status}).`);
  }
  return data;
}

export async function fetchPairedDevices(): Promise<Array<{ device_id: string; device_name: string; platform: string; paired_at: number }>> {
  try {
    const res = await apiFetch("/pair/devices", {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return [];
  }
}

export async function revokePairedDevice(deviceId: string): Promise<void> {
  const res = await apiFetch(`/pair/devices/${encodeURIComponent(deviceId)}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error("Falha ao desconectar dispositivo pareado.");
  }
}

export async function fetchUserMemories(): Promise<{ facts: string[]; preferences: Record<string, string>; count: number }> {
  try {
    const res = await apiFetch("/settings/memory", {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return { facts: [], preferences: {}, count: 0 };
    return res.json();
  } catch {
    return { facts: [], preferences: {}, count: 0 };
  }
}

export async function clearUserMemories(): Promise<void> {
  const res = await apiFetch("/settings/memory", {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Falha ao limpar memórias");
}

export interface VoiceStatus {
  running: boolean;
  state: "stopped" | "idle" | "listening" | "thinking" | "speaking" | "error";
  wake_word: string;
  wake_word_enabled: boolean;
  tts_provider: string;
  tts_voice: string;
  stt_provider: string;
}

export async function fetchVoiceStatus(): Promise<VoiceStatus> {
  const res = await apiFetch("/voice/status", {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error("Falha ao buscar status de voz");
  return res.json();
}

export async function toggleVoiceService(enabled: boolean): Promise<{ status: string; running: boolean; state: string }> {
  const res = await apiFetch("/voice/toggle", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error("Falha ao alterar serviço de voz");
  return res.json();
}

export async function testVoiceSynthesis(text?: string): Promise<{ status: string; message: string }> {
  const res = await apiFetch("/voice/test", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error("Falha ao disparar áudio de teste");
  return res.json();
}
