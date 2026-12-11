import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Globe, RotateCw } from "lucide-react";
import { panelActions, useWorkspace } from "../../state/workspaceStore";
import { IconAction, PanelBar } from "./panelKit";

const normalizeUrl = (raw: string) => {
  const v = raw.trim();
  if (!v) return "";
  if (/^\d+$/.test(v)) return `http://localhost:${v}`;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(v)) return `http://${v}`;
  return /^[a-z]+:\/\//i.test(v) ? v : `https://${v}`;
};

/** Pré-visualização de uma página (ideal para o servidor de desenvolvimento em localhost). */
export const PreviewPanel: React.FC = () => {
  const saved = useWorkspace((s) => s.panel.previewUrl);
  const [input, setInput] = useState(saved);
  const [url, setUrl] = useState(saved);
  const [nonce, setNonce] = useState(0);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => setInput(saved), [saved]);

  const go = () => {
    const next = normalizeUrl(input);
    if (!next) return;
    setInput(next);
    setUrl(next);
    setNonce((n) => n + 1);
    panelActions.setPreviewUrl(next);
  };

  const openExternal = async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener");
    }
  };

  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        <Globe className="w-3.5 h-3.5 shrink-0" />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go()}
          onFocus={(e) => e.currentTarget.select()}
          spellCheck={false}
          aria-label="Endereço"
          placeholder="localhost:3000"
          className="flex-1 min-w-0 h-6 px-1.5 rounded-[5px] bg-transparent hover:bg-white/[0.03] focus:bg-black/30 outline-none font-mono text-[11px] text-[var(--text-secondary)] focus:text-white"
        />
        <IconAction icon={RotateCw} label="Recarregar" onClick={() => setNonce((n) => n + 1)} />
        <IconAction icon={ArrowUpRight} label="Abrir no navegador" onClick={openExternal} />
      </PanelBar>
      <div className="flex-1 min-h-0 bg-white">
        {url && (
          <iframe
            key={`${url}#${nonce}`}
            ref={frameRef}
            src={url}
            title="Pré-visualização"
            className="w-full h-full border-0"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          />
        )}
      </div>
      <p className="shrink-0 px-3 py-1 text-[10.5px] text-[var(--text-dim)] border-t border-[var(--hairline)]">
        Sites externos podem bloquear a exibição aqui; use “Abrir no navegador”.
      </p>
    </div>
  );
};
