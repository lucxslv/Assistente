import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Camera,
  Cpu,
  FileText,
  Paperclip,
  Plus,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { MessageAttachment } from "../../types";
import { executeDeviceTool } from "../../services/deviceExecutor";
import { toast } from "../../services/toast";

/** Evento global para focar o campo de mensagem (atalhos, troca de conversa). */
export const FOCUS_COMPOSER_EVENT = "charlie:focus-composer";

export interface ComposerSendExtra {
  images?: Array<{ mime_type: string; data: string }>;
  attachments?: MessageAttachment[];
}

interface PendingFile {
  id: string;
  file: File;
  kind: "image" | "text";
  name: string;
  sizeBytes: number;
  previewUrl?: string;
}

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string, extra?: ComposerSendExtra) => void;
  onStop?: () => void;
  isLoading: boolean;
  /** Sem `onToggleVoice` o botão de voz não aparece (o modo Work não fala respostas). */
  voiceActive?: boolean;
  onToggleVoice?: () => void;
  /** Texto de ajuda do campo; cada modo tem o seu. */
  placeholder?: string;
  variant?: "hero" | "dock";
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

const MAX_FILES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 200 * 1024;
const TEXT_EXT = /\.(txt|md|json|py|ts|tsx|js|jsx|csv|log|yml|yaml|toml|rs|html|css|sql|sh|ps1|bat|ini|xml)$/i;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Campo de mensagem compartilhado pelos modos Chat e Work (layout comum).
 * - O campo continua editável enquanto o Charlie responde (só o envio é bloqueado).
 * - Imagens viram entrada multimodal; arquivos de texto têm o conteúdo anexado de verdade.
 * - Menu "+" fecha com Esc ou clique fora; arrastar e soltar não pisca ao passar por filhos.
 */
export const Composer: React.FC<ComposerProps> = ({
  value,
  onChange,
  onSend,
  onStop,
  isLoading,
  voiceActive = false,
  onToggleVoice,
  placeholder = "Pergunte, peça uma ação ou arraste um arquivo…",
  variant = "dock",
  textareaRef: externalRef,
}) => {
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [dragDepth, setDragDepth] = useState(0);
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = externalRef ?? internalRef;

  useEffect(() => {
    const focus = () => textareaRef.current?.focus();
    window.addEventListener(FOCUS_COMPOSER_EVENT, focus);
    return () => window.removeEventListener(FOCUS_COMPOSER_EVENT, focus);
  }, [textareaRef]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isHero = variant === "hero";

  // Auto-ajuste de altura
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = isHero ? 220 : 200;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [value, isHero, textareaRef]);

  // Libera URLs de preview ao desmontar
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl)), []);

  // Menu "+": fecha com clique fora / Esc
  useEffect(() => {
    if (!isMenuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setIsMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [isMenuOpen]);

  const addFiles = useCallback((list: FileList | File[]) => {
    const incoming = Array.from(list);
    setFiles((prev) => {
      const next = [...prev];
      for (const file of incoming) {
        if (next.length >= MAX_FILES) {
          toast(`Limite de ${MAX_FILES} anexos por mensagem.`, { variant: "error" });
          break;
        }
        const isImage = file.type.startsWith("image/");
        const isText = file.type.startsWith("text/") || TEXT_EXT.test(file.name) || file.type === "application/json";
        if (!isImage && !isText) {
          toast(`"${file.name}" não é suportado. Use imagens ou arquivos de texto/código.`, { variant: "error" });
          continue;
        }
        if (isImage && file.size > MAX_IMAGE_BYTES) {
          toast(`"${file.name}" excede 10 MB.`, { variant: "error" });
          continue;
        }
        if (isText && file.size > MAX_TEXT_BYTES) {
          toast(`"${file.name}" excede 200 KB de texto.`, { variant: "error" });
          continue;
        }
        next.push({
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind: isImage ? "image" : "text",
          name: file.name,
          sizeBytes: file.size,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        });
      }
      return next;
    });
  }, []);

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
    textareaRef.current?.focus();
  };

  const canSend = (value.trim().length > 0 || files.length > 0) && !isLoading;

  const handleSend = async (override?: string) => {
    const raw = (override ?? value).trim();
    if (isLoading) return;
    if (!raw && files.length === 0) return;

    let text = raw;
    const images: Array<{ mime_type: string; data: string }> = [];
    const attachments: MessageAttachment[] = [];

    for (const f of files) {
      try {
        if (f.kind === "image") {
          const data = await fileToBase64(f.file);
          images.push({ mime_type: f.file.type || "image/png", data });
          attachments.push({
            name: f.name,
            type: "image",
            mimeType: f.file.type || "image/png",
            sizeBytes: f.sizeBytes,
            previewUrl: f.previewUrl,
          });
        } else {
          const content = (await f.file.text()).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
          const ext = f.name.split(".").pop() || "";
          text += `\n\n---\nArquivo anexado: ${f.name}\n\`\`\`${ext}\n${content}\n\`\`\``;
          attachments.push({ name: f.name, type: "document", mimeType: f.file.type, sizeBytes: f.sizeBytes });
        }
      } catch {
        toast(`Não foi possível ler "${f.name}".`, { variant: "error" });
      }
    }
    if (!raw && images.length > 0 && !text.trim()) text = "Analise esta imagem em detalhes.";
    if (!text.trim()) return;

    onSend(text, attachments.length ? { images: images.length ? images : undefined, attachments } : undefined);
    // As URLs de preview passam a pertencer à mensagem enviada; não revogamos aqui.
    setFiles([]);
    onChange("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && isLoading && onStop) {
      e.preventDefault();
      onStop();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (isLoading) return; // mantém o rascunho; usuário pode enviar quando terminar
      handleSend();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData?.files || []);
    if (pasted.length > 0) {
      e.preventDefault();
      addFiles(pasted);
    }
  };

  const isDragging = dragDepth > 0;

  const menuItem =
    "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[12.5px] text-[var(--text-secondary)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer text-left";

  return (
    <div
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        setDragDepth((d) => d + 1);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragDepth((d) => Math.max(0, d - 1));
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragDepth(0);
        if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
      }}
      className={`relative w-full rounded-[16px] border bg-[var(--ink-3)] transition-[border-color,box-shadow,background-color] duration-200 ${
        isDragging
          ? "border-[var(--signal)] shadow-[0_0_0_4px_var(--signal-dim)]"
          : "border-[var(--hairline-strong)] focus-within:border-white/[0.18] focus-within:shadow-[0_0_0_4px_rgba(255,255,255,0.03)]"
      } ${isHero ? "shadow-[0_24px_60px_-28px_rgba(0,0,0,0.9)]" : ""}`}
    >
      {isDragging && (
        <div className="absolute inset-0 z-10 rounded-[16px] bg-[var(--ink-3)]/90 flex items-center justify-center pointer-events-none">
          <span className="label-mono text-[var(--signal)]">Solte para anexar</span>
        </div>
      )}

      {/* Anexos pendentes — altura fixa por linha, sem empurrões ao remover */}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-3">
          {files.map((f) => (
            <div
              key={f.id}
              className="group/file flex items-center gap-2 h-12 pl-1.5 pr-1 rounded-[10px] bg-[var(--ink-2)] border border-[var(--hairline)] max-w-[240px] animate-pop"
            >
              {f.previewUrl ? (
                <img src={f.previewUrl} alt="" width="36" height="36" className="w-9 h-9 rounded-[7px] object-cover shrink-0" />
              ) : (
                <span className="w-9 h-9 rounded-[7px] bg-white/[0.05] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                </span>
              )}
              <span className="min-w-0">
                <span className="block text-[12px] font-medium text-[var(--text-primary)] truncate">{f.name}</span>
                <span className="block font-mono text-[10px] text-[var(--text-muted)]">
                  {f.kind === "image" ? "imagem" : "texto"} · {formatSize(f.sizeBytes)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => removeFile(f.id)}
                className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0"
                aria-label={`Remover ${f.name}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder={
          isLoading ? "O Charlie está respondendo — você já pode escrever a próxima…" : placeholder
        }
        aria-label="Mensagem para o Charlie"
        className={`selectable block w-full bg-transparent resize-none outline-none text-[var(--text-primary)] placeholder:text-white/30 leading-relaxed ${
          isHero ? "px-5 pt-4 pb-2 text-[15.5px] min-h-[64px]" : "px-4 pt-3.5 pb-1.5 text-[14px] min-h-[48px]"
        }`}
      />

      <div className={`flex items-center justify-between gap-2 ${isHero ? "px-3 pb-3" : "px-2.5 pb-2.5"}`}>
        <div className="flex items-center gap-0.5" ref={menuRef}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen((v) => !v)}
              className={`tap w-8 h-8 flex items-center justify-center rounded-[9px] transition-colors cursor-pointer ${
                isMenuOpen ? "bg-white/[0.08] text-white" : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06]"
              }`}
              title="Ações rápidas"
              aria-label="Ações rápidas"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
            >
              <Plus className={`w-4 h-4 transition-transform duration-200 ${isMenuOpen ? "rotate-45" : ""}`} />
            </button>
            {isMenuOpen && (
              <div
                role="menu"
                className={`absolute left-0 z-30 w-[232px] p-1.5 rounded-[12px] bg-[var(--ink-4)] border border-[var(--hairline-strong)] shadow-[0_18px_48px_-12px_rgba(0,0,0,0.8)] animate-pop ${
                  isHero ? "top-10" : "bottom-10"
                }`}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => {
                    setIsMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span className="flex-1">Anexar imagem ou arquivo</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => {
                    setIsMenuOpen(false);
                    executeDeviceTool("manage_application", { app_name: "snippingtool", action: "open" })
                      .then(() => toast("Ferramenta de captura aberta. Cole a imagem aqui com Ctrl+V."))
                      .catch(() => toast("Não foi possível abrir a ferramenta de captura.", { variant: "error" }));
                  }}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="flex-1">Capturar tela</span>
                  <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl⇧S</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  disabled={isLoading}
                  onClick={() => {
                    setIsMenuOpen(false);
                    handleSend("Como está o desempenho e a telemetria atual do meu computador?");
                  }}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span className="flex-1">Diagnosticar sistema</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="tap w-8 h-8 flex items-center justify-center rounded-[9px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Anexar imagem ou arquivo (ou cole com Ctrl+V)"
            aria-label="Anexar imagem ou arquivo"
          >
            <Paperclip className="w-3.5 h-3.5" />
          </button>
          {onToggleVoice && (
          <button
            type="button"
            onClick={onToggleVoice}
            aria-pressed={voiceActive}
            className={`tap h-8 px-2 flex items-center gap-1.5 rounded-[9px] transition-colors cursor-pointer ${
              voiceActive
                ? "text-[var(--signal)] bg-[var(--signal-dim)]"
                : "text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06]"
            }`}
            title={voiceActive ? "Respostas faladas: ligado" : "Respostas faladas: desligado"}
          >
            {voiceActive ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="text-[11.5px] hidden sm:inline">{voiceActive ? "Voz" : "Texto"}</span>
          </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden md:inline label-mono text-[var(--text-dim)] select-none">
            {isLoading ? "gerando…" : "↵ enviar · ⇧↵ linha"}
          </span>
          {isLoading && onStop ? (
            <button
              type="button"
              onClick={onStop}
              className="tap h-8 pl-2.5 pr-3 flex items-center gap-1.5 rounded-[9px] bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] font-medium transition-colors cursor-pointer"
              title="Interromper geração (Esc)"
            >
              <Square className="w-3 h-3 fill-current" />
              Parar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!canSend}
              className="tap w-8 h-8 flex items-center justify-center rounded-[9px] bg-[var(--text-primary)] text-[var(--ink-0)] hover:bg-white transition-[background-color,opacity,transform] active:scale-95 disabled:opacity-25 disabled:active:scale-100 cursor-pointer disabled:cursor-not-allowed"
              title="Enviar (Enter)"
              aria-label="Enviar mensagem"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.txt,.md,.json,.py,.ts,.tsx,.js,.jsx,.csv,.log,.yml,.yaml,.toml,.rs,.html,.css,.sql,.sh,.ps1,.bat,.xml"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) addFiles(e.target.files);
          e.target.value = "";
          textareaRef.current?.focus();
        }}
      />
    </div>
  );
};
