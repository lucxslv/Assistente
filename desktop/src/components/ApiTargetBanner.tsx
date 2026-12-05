import React, { useEffect, useState } from "react";
import {
  API_TARGET_EVENT,
  ApiTargetReason,
  detectApiBase,
  getApiTargetReason,
  setServerMode,
} from "../services/api";

/**
 * Aviso quando o motor local não responde e o app passou a usar a nuvem.
 * Antes isso acontecia em silêncio e mudava provedor, ferramentas e caminho de execução.
 */
export const ApiTargetBanner: React.FC = () => {
  const [reason, setReason] = useState<ApiTargetReason>(getApiTargetReason());
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const onChange = (ev: Event) => {
      const next = (ev as CustomEvent<ApiTargetReason>).detail;
      setReason(next);
      if (next !== "local_unreachable") setDismissed(false);
    };
    window.addEventListener(API_TARGET_EVENT, onChange);
    setReason(getApiTargetReason());
    return () => window.removeEventListener(API_TARGET_EVENT, onChange);
  }, []);

  if (reason !== "local_unreachable" || dismissed) return null;

  const retry = async () => {
    setChecking(true);
    try {
      await detectApiBase();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="status"
      className="fixed top-11 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] flex items-center gap-3 px-3 py-2 rounded-lg bg-amber-950/90 border border-amber-500/40 text-amber-100 text-xs shadow-lg backdrop-blur"
    >
      <span>
        ⚠ Motor local (127.0.0.1:8005) não respondeu. Usando a nuvem: o comportamento pode diferir desta máquina.
      </span>
      <button
        type="button"
        onClick={retry}
        disabled={checking}
        className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 cursor-pointer disabled:opacity-60"
      >
        {checking ? "Verificando..." : "Tentar local"}
      </button>
      <button
        type="button"
        onClick={() => {
          setServerMode("cloud");
          setDismissed(true);
        }}
        className="px-2 py-0.5 rounded hover:bg-amber-500/20 cursor-pointer"
        title="Usar sempre a nuvem (pode ser mudado nas configurações)"
      >
        Usar nuvem
      </button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Fechar aviso"
        className="px-1 text-amber-300/80 hover:text-amber-100 cursor-pointer"
      >
        ×
      </button>
    </div>
  );
};
