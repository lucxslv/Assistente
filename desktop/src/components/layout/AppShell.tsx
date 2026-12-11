import React from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { ApiTargetBanner } from "../ApiTargetBanner";
import { useWorkspace } from "../../state/workspaceStore";
import { ChatView } from "../modes/chat/ChatView";
import { WorkView } from "../modes/work/WorkView";
import { usePanelAutoOpen, WorkspaceDrawer } from "../workspace/WorkspaceDrawer";

/**
 * Layout compartilhado: barra lateral (histórico único), cabeçalho (modo e janela)
 * a área do modo ativo e o painel de workspace à direita. Só a área do modo muda entre Chat e Work.
 */
export const AppShell: React.FC = () => {
  const mode = useWorkspace((s) => s.mode);
  usePanelAutoOpen();
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--ink-2)] text-[var(--text-primary)] font-sans">
      <ApiTargetBanner />
      <Sidebar />
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <Header />
        {/* key: a troca de modo remonta a área com um fade curto (micro-interação) */}
        <div className="relative flex-1 flex min-h-0">
          <div key={mode} className="flex-1 flex flex-col min-w-0 min-h-0 animate-fade-in" data-mode={mode}>
            {mode === "work" ? <WorkView /> : <ChatView />}
          </div>
          {/* Painel de workspace: compartilhado entre os modos (components/workspace) */}
          <WorkspaceDrawer />
        </div>
      </main>
    </div>
  );
};
