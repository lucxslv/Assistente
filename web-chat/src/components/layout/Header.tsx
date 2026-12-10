import React, { useState, useRef, useEffect } from 'react';
import {
  Menu,
  MoreVertical,
  Pencil,
  Trash2,
  Download,
  RotateCcw,
  FileCode,
  Shield,
  SquarePen,
  PanelLeftClose,
  PanelLeft,
  Search,
  ChevronRight,
} from 'lucide-react';
import { ConnectionStatus, CharlieAIStatus, Thread, Message } from '../../types/chat';
import { User } from '../../types/auth';
import { Badge } from '../ui/Badge';
import { RenameThreadModal } from './RenameThreadModal';
import { hapticFeedback } from '../../utils/haptics';
import { FOCUS_THREAD_SEARCH_EVENT } from './Sidebar';

interface HeaderProps {
  activeThread: Thread | null;
  connectionStatus: ConnectionStatus;
  charlieStatus: CharlieAIStatus;
  messages: Message[];
  user: User | null;
  isSidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenSidebar?: () => void;
  onNewThread: () => void;
  onRenameThread: (newName: string) => void;
  onDeleteThread: () => void;
  onClearChat: () => void;
  onOpenProfile?: () => void;
  onOpenAudit?: () => void;
  isAdmin?: boolean;
}

const iconBtn =
  'w-11 h-11 md:w-8 md:h-8 shrink-0 flex items-center justify-center transition-colors cursor-pointer active:scale-95';

export const Header: React.FC<HeaderProps> = ({
  activeThread,
  connectionStatus,
  charlieStatus,
  messages,
  user,
  isSidebarCollapsed,
  onToggleSidebar,
  onOpenSidebar,
  onNewThread,
  onRenameThread,
  onDeleteThread,
  onClearChat,
  onOpenProfile,
  onOpenAudit,
  isAdmin = false,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Fecha o menu ao tocar fora (pointerdown cobre mouse e toque) ou com Esc.
  useEffect(() => {
    if (!isMenuOpen) return;
    const handlePointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setIsMenuOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    // Move o foco para o primeiro item (navegação por teclado)
    requestAnimationFrame(() => menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isMenuOpen]);

  const download = (content: string, type: string, ext: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeThread?.name || 'conversa'}.${ext}`;
    a.click();
    // Revoga depois do clique para não abortar o download em alguns navegadores.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setIsMenuOpen(false);
  };

  const exportAsMarkdown = () => {
    if (messages.length === 0) return;
    const content = messages
      .map((m) => `### ${m.role === 'user' ? 'Usuário' : 'Charlie'} (${m.createdAt})\n\n${m.content}\n\n---`)
      .join('\n\n');
    download(content, 'text/markdown;charset=utf-8', 'md');
  };
  const exportAsJson = () => {
    if (messages.length === 0) return;
    download(JSON.stringify(messages, null, 2), 'application/json', 'json');
  };

  const openThreadSearch = () => {
    hapticFeedback.light();
    if (window.innerWidth < 768) onOpenSidebar?.();
    window.dispatchEvent(new CustomEvent(FOCUS_THREAD_SEARCH_EVENT));
  };

  const menuItem =
    'w-full min-h-[44px] md:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 text-left cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:bg-white/[0.06]';

  return (
    <header className="relative z-30 w-full min-h-[calc(56px+env(safe-area-inset-top,0px))] md:min-h-[56px] border-b border-white/[0.06] bg-[#161618] pl-1.5 pr-2 sm:px-5 pt-[env(safe-area-inset-top,0px)] md:pt-0 flex items-center justify-between gap-2 sm:gap-3 select-none shrink-0">
      {/* Esquerda: alternar barra + breadcrumbs */}
      <div className="flex items-center gap-1 sm:gap-2.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={() => {
            hapticFeedback.light();
            onToggleSidebar();
          }}
          className={`hidden md:flex ${iconBtn} rounded-lg border border-white/[0.07] bg-white/[0.03] text-white/60 hover:text-white hover:bg-white/[0.06]`}
          title={isSidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          aria-label="Alternar barra lateral"
          aria-expanded={!isSidebarCollapsed}
        >
          {isSidebarCollapsed ? <PanelLeft className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={() => {
            hapticFeedback.light();
            onToggleSidebar();
          }}
          className={`md:hidden ${iconBtn} rounded-[12px] text-white/60 hover:text-white active:bg-white/[0.06]`}
          aria-label="Abrir menu de conversas"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav className="hidden sm:flex items-center gap-1.5 min-w-0 text-[13px]" aria-label="Navegação">
          <span className="text-white/35 hidden lg:inline">Workspace</span>
          <ChevronRight className="w-3 h-3 text-white/20 shrink-0 hidden lg:block" />
          <span className="text-white/35">Conversas</span>
          <span className="text-white/20 mx-1">/</span>
          <button
            type="button"
            onClick={() => {
              hapticFeedback.light();
              setIsRenameModalOpen(true);
            }}
            disabled={!activeThread}
            className="group/title flex items-center gap-1.5 min-w-0 text-white font-[550] hover:text-white/90 text-left cursor-pointer disabled:cursor-default"
            title={activeThread ? 'Clique para renomear' : undefined}
          >
            <span className="truncate max-w-[220px] lg:max-w-[320px]">{activeThread?.name || 'Nova conversa'}</span>
            {activeThread && (
              <Pencil className="w-3 h-3 text-white/25 group-hover/title:text-white/60 shrink-0 transition-colors" />
            )}
          </button>
        </nav>

        {/* Título no mobile */}
        <div className="flex sm:hidden items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              hapticFeedback.light();
              if (activeThread) setIsRenameModalOpen(true);
            }}
            className="min-h-[44px] text-[14px] font-semibold text-white truncate text-left cursor-pointer"
          >
            {activeThread?.name || 'Nova conversa'}
          </button>
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${connectionStatus === 'online' ? 'bg-emerald-400' : 'bg-red-400'}`}
            role="img"
            aria-label={connectionStatus === 'online' ? 'Conectado' : 'Sem conexão'}
          />
        </div>

        {/* Status com largura fixa: o texto troca sem empurrar o título */}
        <span className="hidden lg:inline-flex w-[88px] text-[11px] font-mono text-white/40 ml-1" aria-live="polite">
          {charlieStatus === 'thinking' ? (
            <span className="animate-pulse">pensando…</span>
          ) : charlieStatus === 'speaking' ? (
            <span className="animate-pulse">respondendo…</span>
          ) : null}
        </span>
      </div>

      {/* Direita */}
      <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={openThreadSearch}
          className={`sm:hidden ${iconBtn} rounded-[12px] text-white/60 hover:text-white active:bg-white/[0.06]`}
          aria-label="Buscar conversas"
        >
          <Search className="w-[18px] h-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => {
            hapticFeedback.light();
            onNewThread();
          }}
          className="md:hidden w-11 h-11 flex items-center justify-center cursor-pointer active:scale-95"
          title="Nova conversa"
          aria-label="Nova conversa"
        >
          <span className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center">
            <SquarePen className="w-4 h-4" />
          </span>
        </button>

        {/* Badges com espaço reservado (sem deslocamento ao alternar) */}
        <div className="hidden xl:flex w-[112px] justify-end">
          {charlieStatus === 'thinking' && <Badge variant="info" dot className="text-[11px]">Pensando</Badge>}
          {charlieStatus === 'speaking' && <Badge variant="success" dot className="text-[11px]">Transmitindo</Badge>}
          {charlieStatus === 'error' && <Badge variant="danger" dot className="text-[11px]">Erro</Badge>}
        </div>

        {/* Busca: atalho para a busca de conversas da barra lateral */}
        <button
          type="button"
          onClick={openThreadSearch}
          className="hidden sm:flex items-center gap-2 h-9 px-3.5 rounded-full bg-[#1E1E20] border border-white/[0.06] hover:border-white/[0.12] text-[13px] text-white/40 hover:text-white/60 min-w-[180px] max-w-[260px] transition-colors cursor-pointer"
          aria-label="Buscar conversas"
        >
          <Search className="w-3.5 h-3.5 text-white/30 shrink-0" />
          <span className="flex-1 text-left">Buscar conversas</span>
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-white/30">/</kbd>
        </button>

        <button
          type="button"
          onClick={() => onOpenProfile?.()}
          className="hidden sm:flex w-8 h-8 rounded-full bg-white border border-white/10 items-center justify-center overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-white/20 transition"
          title="Perfil e configurações"
          aria-label="Abrir perfil"
        >
          {user?.avatar_url ? (
            <img src={user.avatar_url} alt="" width="32" height="32" className="w-full h-full object-cover" />
          ) : (
            <span className="text-[11px] font-bold text-black">{(user?.name || 'CH').slice(0, 2).toUpperCase()}</span>
          )}
        </button>

        <div className="relative" ref={menuRef}>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setIsMenuOpen((v) => !v)}
            className={`${iconBtn} rounded-[12px] md:rounded-full md:border md:border-white/[0.07] md:bg-white/[0.03] text-white/60 hover:text-white hover:bg-white/[0.06]`}
            title="Mais opções"
            aria-label="Mais opções"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {isMenuOpen && (
            <div
              role="menu"
              aria-label="Opções da conversa"
              className="absolute right-0 top-full mt-2 w-60 max-w-[calc(100vw-16px)] rounded-xl bg-[#1A1A1E] border border-white/[0.08] shadow-2xl py-1.5 z-50 animate-slide-up text-[13px]"
            >
              {isAdmin && onOpenAudit && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenAudit();
                      setIsMenuOpen(false);
                    }}
                    className={`${menuItem} text-white hover:bg-white/[0.06]`}
                  >
                    <Shield className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="font-medium text-emerald-300">Vault de Auditoria</span>
                  </button>
                  <div className="my-1 border-t border-white/[0.06]" />
                </>
              )}
              <button
                type="button"
                role="menuitem"
                disabled={!activeThread}
                onClick={() => {
                  hapticFeedback.light();
                  setIsRenameModalOpen(true);
                  setIsMenuOpen(false);
                }}
                className={`${menuItem} text-white/70 hover:text-white hover:bg-white/[0.06]`}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Renomear conversa</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={exportAsMarkdown}
                disabled={messages.length === 0}
                className={`${menuItem} text-white/70 hover:text-white hover:bg-white/[0.06]`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar Markdown</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={exportAsJson}
                disabled={messages.length === 0}
                className={`${menuItem} text-white/70 hover:text-white hover:bg-white/[0.06]`}
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>Exportar JSON</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  hapticFeedback.warning();
                  onClearChat();
                  setIsMenuOpen(false);
                }}
                disabled={messages.length === 0}
                className={`${menuItem} text-white/70 hover:text-white hover:bg-white/[0.06]`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar mensagens da tela</span>
              </button>
              {activeThread && (
                <>
                  <div className="my-1 border-t border-white/[0.06]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      hapticFeedback.warning();
                      onDeleteThread();
                      setIsMenuOpen(false);
                    }}
                    className={`${menuItem} text-red-300 hover:text-red-200 hover:bg-red-500/10`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir conversa</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <RenameThreadModal
        isOpen={isRenameModalOpen}
        initialName={activeThread?.name || 'Nova Conversa'}
        onClose={() => setIsRenameModalOpen(false)}
        onSave={(newName) => onRenameThread(newName)}
      />
    </header>
  );
};
