import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { AppShell } from "./components/layout/AppShell";
import { FOCUS_SEARCH_EVENT } from "./components/layout/Sidebar";
import { FOCUS_COMPOSER_EVENT } from "./components/shared/Composer";
import { SettingsModal } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { AuthGatekeeper } from "./components/AuthGatekeeper";
import { ApiTargetBanner } from "./components/ApiTargetBanner";
import { Toaster } from "./components/ui/Toaster";
import {
  checkHealth,
  connectSystemWebSocket,
  fetchCurrentUser,
  fetchLocalHardwareMetrics,
  fetchSettings,
  fetchSystemStatus,
  getApiBase,
  getStoredToken,
  logoutUser,
  UserProfile,
} from "./services/api";
import { executeDeviceTool } from "./services/deviceExecutor";
import { startDeviceHeartbeat, stopDeviceHeartbeat } from "./services/deviceHeartbeat";
import { useAgent } from "./services/agentRuntimeStore";
import { toast } from "./services/toast";
import { appActions, appStore, useApp } from "./state/appStore";
import { panelActions, workspace, workspaceStore, useWorkspace } from "./state/workspaceStore";

/**
 * Bootstrap do aplicativo: sessão do usuário, conexão com o motor, telemetria,
 * atalhos globais e janelas modais. O layout e os modos ficam em AppShell; o estado
 * compartilhado entre Chat e Work fica em state/workspaceStore.
 */
export function App() {
  const user = useApp((s) => s.user);

  // Sessão salva: confirma com o servidor ao abrir
  useEffect(() => {
    fetchCurrentUser()
      .then((u) => appStore.set({ user: u || null }))
      .catch(() => {});
  }, []);

  // Telemetria local (Tauri / Win32)
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const data = await fetchLocalHardwareMetrics();
        if (alive) appStore.set({ localMetrics: data });
      } catch {
        // fora do Tauri
      }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // Presença do PC: reinicia com a identidade autenticada e para no logout
  useEffect(() => {
    const token = getStoredToken();
    if (!user || !token) {
      stopDeviceHeartbeat();
      return;
    }
    let cancelled = false;
    let stop: (() => void) | null = null;
    startDeviceHeartbeat(getApiBase(), token)
      .then((fn) => (cancelled ? fn() : (stop = fn)))
      .catch((err) => console.error("[HostService] Failed to initialize:", err));
    return () => {
      cancelled = true;
      stop?.();
      stopDeviceHeartbeat();
    };
  }, [user?.id]);

  // Atalho global do Windows (Ctrl + Alt + Espaço) abre a paleta
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen("open-spotlight", () => {
      if (appStore.get().user) appActions.setPaletteOpen(true);
    })
      .then((fn) => (unlisten = fn))
      .catch(() => {});
    return () => unlisten?.();
  }, []);

  // Status do motor, conversas e configurações (WebSocket + polling de segurança)
  useEffect(() => {
    const loadStatus = async () => {
      try {
        const health = await checkHealth();
        const systemStatus = await fetchSystemStatus();
        appStore.set({ isConnected: health.status === "ok", systemStatus });
      } catch {
        appStore.set({ isConnected: false, systemStatus: null });
      }
    };
    loadStatus();
    if (user) {
      workspace.loadThreads();
      fetchSettings()
        .then((settings) => appStore.set({ settings }))
        .catch((err) => console.error("Erro ao carregar configurações:", err));
    }
    const unsubscribeWs = connectSystemWebSocket((live) => {
      appStore.set({ systemStatus: live, isConnected: live.is_online });
    });
    const id = setInterval(() => {
      loadStatus();
      const ws = workspaceStore.get();
      if (user && (!ws.threadsLoaded || ws.threads.length === 0)) workspace.loadThreads();
    }, 4000);
    return () => {
      clearInterval(id);
      unsubscribeWs();
    };
  }, [user?.id]);

  // Exclusões com "Desfazer" pendentes são confirmadas se a janela fechar
  useEffect(() => {
    const flush = () => workspace.flushPendingDeletes();
    window.addEventListener("beforeunload", flush);
    return () => window.removeEventListener("beforeunload", flush);
  }, []);

  // Avisa quando o Work produz um artefato novo
  const artifactCount = useAgent((a) => a.session?.artifacts.length ?? 0);
  const prevArtifacts = useRef(artifactCount);
  useEffect(() => {
    if (artifactCount > prevArtifacts.current) toast("Novo artefato produzido no Work");
    prevArtifacts.current = artifactCount;
  }, [artifactCount]);

  // Atalhos globais
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!appStore.get().user) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === "Escape") {
        if (appActions.closeTopModal()) e.preventDefault();
        return;
      }
      if (!mod) return;

      // Painel de workspace. Ctrl+` e Ctrl+\\ valem até dentro do terminal; o resto
      // das teclas com Ctrl vai para o shell quando o foco está nele.
      const inTerminal = (e.target as HTMLElement | null)?.closest?.(".xterm");
      if (!e.shiftKey && !e.altKey && (e.code === "Backquote" || e.key === "`")) {
        e.preventDefault();
        panelActions.toggleTool("terminal");
        return;
      }
      // Ctrl+Shift+\: expandir o painel ou voltar à posição anterior
      if (e.shiftKey && !e.altKey && (e.code === "Backslash" || e.code === "IntlBackslash" || e.key === "|" || e.key === "\\")) {
        e.preventDefault();
        panelActions.toggleExpanded();
        return;
      }
      if (!e.shiftKey && !e.altKey && (e.code === "Backslash" || e.code === "IntlBackslash" || e.key === "\\")) {
        e.preventDefault();
        panelActions.toggle();
        return;
      }
      if (inTerminal) return;
      if (e.shiftKey && !e.altKey) {
        const tool = ({ d: "changes", f: "files", b: "preview", e: "tasks" } as const)[key as "d" | "f" | "b" | "e"];
        if (tool) {
          e.preventDefault();
          panelActions.toggleTool(tool);
          return;
        }
      }

      // Ctrl+1 / Ctrl+2: Chat / Work
      if (!e.shiftKey && !e.altKey && (e.key === "1" || e.key === "2")) {
        e.preventDefault();
        appActions.requestMode(e.key === "1" ? "chat" : "work");
        return;
      }
      if (e.key === "/" || e.key === "?" || e.code === "Slash") {
        e.preventDefault();
        appActions.toggleShortcuts();
        return;
      }
      if (!e.shiftKey && key === "n") {
        e.preventDefault();
        workspace.startNew();
        requestAnimationFrame(() => window.dispatchEvent(new Event(FOCUS_COMPOSER_EVENT)));
        return;
      }
      if (!e.shiftKey && key === "f") {
        e.preventDefault();
        window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
        return;
      }
      if (!e.shiftKey && key === "b") {
        e.preventDefault();
        panelActions.toggle();
        return;
      }
      if (e.key === ",") {
        e.preventDefault();
        appActions.toggleSettings();
        return;
      }
      if (key === "k" || (e.ctrlKey && e.altKey && (e.code === "Space" || e.key === " "))) {
        e.preventDefault();
        appActions.togglePalette();
        return;
      }
      if (e.shiftKey && key === "c") {
        const last = [...workspaceStore.get().messages].reverse().find((m) => m.type === "assistant_message" && m.content);
        if (last) {
          e.preventDefault();
          navigator.clipboard.writeText(last.content).then(() => toast("Resposta copiada"));
        }
        return;
      }
      if (e.shiftKey && key === "s") {
        e.preventDefault();
        toast("Abrindo ferramenta de captura…");
        executeDeviceTool("manage_application", { app_name: "snippingtool", action: "open" }).catch(() => {});
        return;
      }
      if (e.shiftKey && key === "l") {
        e.preventDefault();
        toast("Bloqueando a sessão do computador…");
        executeDeviceTool("system_power_action", { action: "lock" }).catch(() => {});
        return;
      }
      if (!e.shiftKey && key === "l") {
        e.preventDefault();
        workspace.clearScreen();
        return;
      }
      if (e.shiftKey && key === "m") {
        e.preventDefault();
        appActions.openMobilePair();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleAuthSuccess = (u: UserProfile) => {
    appStore.set({ user: u });
    toast(`Bem-vindo, ${u.name}!`);
  };

  if (!user) {
    return (
      <div className="flex h-screen w-screen bg-black text-[#F2F3F5] font-sans select-none overflow-hidden">
        <ApiTargetBanner />
        <AuthGatekeeper onSuccess={handleAuthSuccess} />
        <Toaster />
      </div>
    );
  }

  return (
    <>
      <AppShell />
      <Modals />
      <Toaster />
    </>
  );
}

/** Janelas modais lidas do appStore (sem estado no App). */
function Modals() {
  const { settingsOpen, settingsTab, paletteOpen, shortcutsOpen, settings, user } = useApp((s) => ({
    settingsOpen: s.settingsOpen,
    settingsTab: s.settingsTab,
    paletteOpen: s.paletteOpen,
    shortcutsOpen: s.shortcutsOpen,
    settings: s.settings,
    user: s.user,
  }));
  const threads = useWorkspace((s) => s.threads);
  const mode = useWorkspace((s) => s.mode);

  const logout = () => {
    logoutUser().catch(() => {});
    workspace.reset();
    appStore.set({ user: null, settingsOpen: false, paletteOpen: false, shortcutsOpen: false });
    toast("Sessão encerrada");
  };

  return (
    <>
      <SettingsModal
        isOpen={settingsOpen}
        onClose={appActions.closeSettings}
        settings={settings}
        user={user}
        onUserUpdated={(u) => {
          appStore.set({ user: u });
          toast("Perfil atualizado");
        }}
        onLogout={logout}
        onOpenMobilePair={appActions.openMobilePair}
        initialTab={settingsTab}
      />
      <ShortcutsModal isOpen={shortcutsOpen} onClose={() => appActions.setShortcutsOpen(false)} />
      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => appActions.setPaletteOpen(false)}
        threads={threads}
        mode={mode}
        onSwitchMode={appActions.requestMode}
        onSelectThread={(id) => {
          workspace.selectThread(id);
          appActions.setPaletteOpen(false);
        }}
        onNewThread={() => {
          workspace.startNew();
          appActions.setPaletteOpen(false);
        }}
        onOpenSettings={() => appActions.openSettings("account")}
        onSendMessage={(text) => {
          workspace.sendMessage(text);
          appActions.setPaletteOpen(false);
        }}
        onOpenMobilePair={appActions.openMobilePair}
      />
    </>
  );
}

export default App;
