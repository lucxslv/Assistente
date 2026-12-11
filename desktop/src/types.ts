/** Modo de trabalho da área principal e de cada conversa. */
export type Mode = "chat" | "work";

/**
 * Fase visível do modo Work, derivada do estado do agente e do streaming:
 * idle → thinking → executing → (awaiting_approval) → idle.
 */
export type WorkPhase = "idle" | "thinking" | "executing" | "awaiting_approval";

export interface Thread {
  id: string;
  name: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** Conversas antigas (sem o campo) são tratadas como "chat". */
  mode?: Mode;
  is_pinned?: boolean;
  is_archived?: boolean;
}

export interface ToolCallInfo {
  call_id?: string;
  name: string;
  friendly_name?: string;
  args?: Record<string, any>;
  result?: any;
  summary?: string;
  duration_ms?: number;
  error_category?: string | null;
  status: "executing" | "completed" | "error";
  host_id?: string; // Host ID where tool executed (for cloud mode)
  permission?: ToolPermissionInfo;
}

/** Aprovação exigida pelo backend antes de ferramentas de risco alto (shell, processos, energia). */
export interface ToolPermissionInfo {
  id: string;
  risk_level: string;
  description?: string;
  state: "pending" | "sending" | "approved" | "denied";
  reason?: string;
}

export interface ServerHealthWidgetData {
  title?: string;
  status?: "healthy" | "degraded" | "offline";
  cpuPercent: number;
  ramPercent: number;
  database: "healthy" | "degraded" | "offline" | "unknown" | boolean;
  webSocket: "connected" | "disconnected" | "unknown" | boolean;
  sse?: "connected" | "disconnected" | "unknown" | boolean;
  actionLabel?: string;
}

export interface StorageWidgetData {
  title?: string;
  usedPercent: number;
  usedLabel: string;
  totalLabel: string;
}

export interface UnavailableWidgetData {
  originalKind?: string;
  reason?: string;
}

export interface WidgetPayload<T = Record<string, any>> {
  id?: string;
  type: string;
  version?: number;
  data: T;
  fallbackText: string;
}

export interface MessageAttachment {
  id?: string;
  name: string;
  type: "image" | "document" | "code" | "file" | string;
  mimeType?: string;
  sizeBytes?: number;
  previewUrl?: string;
  extractedText?: string;
}

export interface Message {
  id: string;
  name: string;
  type: "user_message" | "assistant_message";
  content: string;
  createdAt?: string | null;
  streaming?: boolean;
  status?: "in_progress" | "completed" | "cancelled" | "interrupted" | "failed" | "unknown";
  request_id?: string | null;
  is_edited?: boolean;
  version?: number;
  attachments?: MessageAttachment[];
  feedback?: number | null;
  tools?: ToolCallInfo[];
  widget?: WidgetPayload;
  thought?: string;
  /** Modelo que respondeu, e o planejado quando houve fallback (antes era invisível). */
  model?: string;
  fallbackFrom?: string | null;
}

export interface StreamEvent {
  type:
    | "token"
    | "thought"
    | "widget"
    | "tool_start"
    | "tool_end"
    | "status"
    | "done"
    | "cancelled"
    | "error"
    | "reset_and_fallback"
    | "permission_request"
    | "permission_resolved"
    | "client_tool_request"
    | "client_tool_call"
    | "turn_suspended";
  data: any;
}

export interface Settings {
  assistant_name: string;
  llm_provider: string;
  gemini_model: string;
  groq_model: string;
  tts_provider?: string;
  tts_voice: string;
  stt_provider?: string;
  elevenlabs_api_key?: string;
  elevenlabs_voice_id?: string;
  wake_word: string;
  wake_word_enabled: boolean;
  wake_word_sensitivity?: number;
  home_assistant_url: string;
  home_assistant_token?: string;
  home_assistant_configured: boolean;
  knowledge_dirs?: string[];
  auto_extract_memories?: boolean;
  global_shortcut?: string;
}

// ================= Charlie Agentic Runtime Types =================

export type AgentStatus =
  | "idle"
  | "planning"
  | "running"
  | "waiting_permission"
  | "verifying"
  | "paused"
  | "completed"
  | "failed";

export type AgentTaskStatus =
  | "pending"
  | "running"
  | "success"
  | "failure"
  | "waiting_permission"
  | "verifying"
  | "skipped";

export interface AgentTaskEvidence {
  type: "code" | "file" | "system" | "visual";
  summary: string;
  details?: string;
  verifiedAt: string;
  passed: boolean;
}

export interface AgentTask {
  id: string;
  title: string;
  description?: string;
  status: AgentTaskStatus;
  dependencies: string[];
  tool?: string;
  command?: string;
  args?: Record<string, any>;
  risk?: RiskLevel;
  attempts: number;
  maxAttempts: number;
  result?: string;
  evidence?: AgentTaskEvidence;
  error?: string;
  startedAt?: string;
  completedAt?: string;
}


// ==========================================
// Charlie Agent Workspace 1.0 Data Models
// ==========================================

export type ArtifactType =
  | "markdown"
  | "json"
  | "csv"
  | "txt"
  | "html"
  | "pdf"
  | "image"
  | "code"
  | "diff"
  | "diagram"
  | "report"
  | "patch";

export interface AgentArtifact {
  id: string;
  sessionId: string;
  name: string;
  type: ArtifactType;
  path?: string;
  content: string;
  sizeBytes?: number;
  createdAt: string;
  updatedAt?: string;
  metadata?: Record<string, any>;
  sections?: { title: string; content?: string }[];
}

export interface AgentTerminal {
  id: string;
  sessionId: string;
  name: string;
  shell: "powershell" | "cmd" | "bash";
  command: string;
  cwd?: string;
  output: string;
  exitCode?: number;
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt?: string;
}

export type AgentFileCategory =
  | "analyzed"
  | "created"
  | "modified"
  | "deleted"
  | "referenced"
  | "uploaded"
  | "generated";

export interface AgentFile {
  id: string;
  sessionId: string;
  path: string;
  name: string;
  category: AgentFileCategory;
  size?: number;
  extension?: string;
  lastModified?: string;
  taskId?: string;
  contentPreview?: string;
}

export type AgentChangeType = "M" | "A" | "D";
export type ChangeReviewStatus = "pending_review" | "approved" | "rejected" | "applied" | "reverted";

export interface AgentChange {
  id: string;
  sessionId: string;
  path: string;
  type: AgentChangeType;
  oldContent?: string;
  newContent?: string;
  diff?: string;
  status: ChangeReviewStatus;
  reviewedAt?: string;
  reviewedBy?: string;
  changeSetId?: string;
}

export interface AgentChangeSet {
  id: string;
  sessionId: string;
  title: string;
  goal?: string;
  changes: AgentChange[];
  status: ChangeReviewStatus;
  verifications: { name: string; passed: boolean; details?: string }[];
  createdAt: string;
}

export interface AgentBackgroundTask {
  id: string;
  sessionId: string;
  name: string;
  description?: string;
  progress: number;
  status: "running" | "completed" | "failed" | "permission_required" | "paused";
  startedAt: string;
  completedAt?: string;
  logs?: string[];
  permissionReqId?: string;
}

export interface AgentUpload {
  id: string;
  sessionId: string;
  filename: string;
  sizeBytes: number;
  type: string;
  source: "local" | "user" | "external";
  uploadedAt: string;
  usedByTaskId?: string;
  path?: string;
}

export interface AgentMedia {
  id: string;
  sessionId: string;
  name: string;
  type: "image" | "diagram" | "video" | "screenshot";
  url?: string;
  base64?: string;
  description?: string;
  createdAt: string;
}

export interface AgentSubagent {
  id: string;
  sessionId: string;
  role: "Planner" | "Coding Agent" | "Research Agent" | "Testing Agent" | "Reviewer" | string;
  goal: string;
  status: "running" | "completed" | "waiting" | "failed";
  currentTask?: string;
  toolsUsed: string[];
  artifacts: string[];
  result?: string;
  errors?: string[];
  startedAt: string;
  completedAt?: string;
}

export interface AgentEvidenceItem {
  id: string;
  sessionId: string;
  taskId?: string;
  title: string;
  type: "command" | "output" | "exit_code" | "file" | "test" | "screenshot" | "observation";
  command?: string;
  output?: string;
  exitCode?: number;
  filePath?: string;
  passed: boolean;
  timestamp: string;
  details?: string;
}

export interface AgentSession {
  id: string;
  goal: string;
  project?: string;
  status: AgentStatus;
  progress: number; // 0 to 100
  currentTaskId?: string;
  tasks: AgentTask[];
  startedAt: string;
  updatedAt: string;
  summary?: string;
  /** Avisos do servidor que mudam o resultado (plano reserva, ambiente com problema). */
  warnings?: string[];
  /** Conversa (thread) do modo Work à qual esta sessão pertence. */
  threadId?: string;
  // Agent Workspace 1.0 properties
  artifacts: AgentArtifact[];
  terminals: AgentTerminal[];
  files: AgentFile[];
  changes: AgentChange[];
  changeSets?: AgentChangeSet[];
  backgroundTasks: AgentBackgroundTask[];
  uploads: AgentUpload[];
  media: AgentMedia[];
  subagents: AgentSubagent[];
  evidence: AgentEvidenceItem[];
}

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type PermissionDecision =
  | "allow_once"
  | "allow_for_task"
  | "trust_in_project"
  | "deny";

export interface PermissionRequest {
  id: string;
  taskId?: string;
  tool: string;
  command?: string;
  project?: string;
  risk: RiskLevel;
  reason: string;
  status: "pending" | PermissionDecision;
  requestedAt: string;
}

export type AgentLogCategory =
  | "SYSTEM"
  | "AGENT"
  | "TOOL"
  | "PERMISSION"
  | "VERIFIER"
  | "REPLANNER"
  | "ERROR";

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  category: AgentLogCategory;
  message: string;
  details?: any;
}

export interface AgentProcess {
  pid: number;
  name: string;
  cpu: number;
  status: "RUNNING" | "TERMINATED" | "FAILED";
  startedAt: string;
}

export interface AgentEvent {
  type:
    | "agent.started"
    | "agent.paused"
    | "agent.resumed"
    | "agent.completed"
    | "agent.failed"
    | "agent.plan_fallback"
    | "task.created"
    | "task.started"
    | "task.updated"
    | "task.completed"
    | "task.failed"
    | "tool.started"
    | "tool.completed"
    | "tool.failed"
    | "permission.requested"
    | "permission.resolved"
    | "verification.started"
    | "verification.completed"
    | "replan.started"
    | "replan.completed";
  data: any;
  timestamp: string;
}
