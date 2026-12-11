import { createStore, useSelector } from "./store";
import { LocalSystemMetrics, SystemStatus, UserProfile, getStoredUser } from "../services/api";
import { Mode, Settings } from "../types";
import { selectNeedsModeChoice, workspace, workspaceStore } from "./workspaceStore";
import type { TabType } from "../components/SettingsModal";

/**
 * Estado global do aplicativo que não pertence a uma conversa:
 * sessão do usuário, conexão com o motor, telemetria e janelas modais.
 * O App.tsx (bootstrap) escreve aqui; os componentes de layout leem por seletor.
 */
export interface AppState {
  user: UserProfile | null;
  settings: Settings | null;
  isConnected: boolean;
  systemStatus: SystemStatus | null;
  localMetrics: LocalSystemMetrics | undefined;

  settingsOpen: boolean;
  settingsTab: TabType;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  /** Painel de contexto do modo Work (arquivos, terminal, revisão). */
  workPanelOpen: boolean;
  /** Troca de modo pedida com conversa aberta: o seletor pergunta "continuar ou nova". */
  pendingModeChoice: Mode | null;
}

export const appStore = createStore<AppState>({
  user: getStoredUser(),
  settings: null,
  isConnected: false,
  systemStatus: null,
  localMetrics: undefined,

  settingsOpen: false,
  settingsTab: "account",
  paletteOpen: false,
  shortcutsOpen: false,
  // Em janelas estreitas o painel vira gaveta sobreposta: começa fechado.
  workPanelOpen: typeof window === "undefined" || window.innerWidth >= 1280,
  pendingModeChoice: null,
});

export function useApp<T>(selector: (s: AppState) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSelector(appStore.subscribe, appStore.get, selector, isEqual);
}

export const appActions = {
  openSettings(tab: TabType = "account") {
    appStore.set({ settingsOpen: true, settingsTab: tab, paletteOpen: false });
  },
  closeSettings() {
    appStore.set({ settingsOpen: false });
  },
  toggleSettings() {
    appStore.set((s) => ({ settingsOpen: !s.settingsOpen }));
  },
  openMobilePair() {
    appStore.set({ settingsOpen: true, settingsTab: "pairing", paletteOpen: false });
  },
  setPaletteOpen(open: boolean) {
    appStore.set({ paletteOpen: open });
  },
  togglePalette() {
    appStore.set((s) => ({ paletteOpen: !s.paletteOpen }));
  },
  setShortcutsOpen(open: boolean) {
    appStore.set({ shortcutsOpen: open });
  },
  toggleShortcuts() {
    appStore.set((s) => ({ shortcutsOpen: !s.shortcutsOpen }));
  },
  toggleWorkPanel() {
    appStore.set((s) => ({ workPanelOpen: !s.workPanelOpen }));
  },
  /**
   * Pede a troca de modo (seletor, Ctrl+1/Ctrl+2, paleta). Com conversa aberta,
   * abre a escolha "continuar esta conversa" ou "nova sessão"; senão troca direto.
   */
  requestMode(mode: Mode) {
    const ws = workspaceStore.get();
    if (ws.mode === mode) {
      appStore.set({ pendingModeChoice: null });
      return;
    }
    if (selectNeedsModeChoice(ws)) appStore.set({ pendingModeChoice: mode });
    else workspace.setMode(mode);
  },
  resolveModeChoice(carry: "continue" | "new" | null) {
    const mode = appStore.get().pendingModeChoice;
    appStore.set({ pendingModeChoice: null });
    if (mode && carry) workspace.setMode(mode, carry);
  },
  /** Fecha a janela modal do topo. Devolve true se havia alguma aberta. */
  closeTopModal(): boolean {
    const s = appStore.get();
    if (s.pendingModeChoice) return appStore.set({ pendingModeChoice: null }), true;
    if (s.shortcutsOpen) return appStore.set({ shortcutsOpen: false }), true;
    if (s.paletteOpen) return appStore.set({ paletteOpen: false }), true;
    if (s.settingsOpen) return appStore.set({ settingsOpen: false }), true;
    return false;
  },
};
