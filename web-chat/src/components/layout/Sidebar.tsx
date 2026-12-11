import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Plus,
  Search,
  MessageSquare,
  Pencil,
  Trash2,
  X,
  User as UserIcon,
  LogOut,
  Shield,
  Pin,
  PinOff,
  Archive,
  ArchiveRestore,
  Settings,
  ChevronRight,
  ChevronDown,
  PanelLeft,
} from 'lucide-react';
import { Thread, ConnectionStatus } from '../../types/chat';
import { User } from '../../types/auth';
import { groupThreadsByPeriod } from '../../utils/formatters';
import { hapticFeedback } from '../../utils/haptics';
import { RenameThreadModal } from './RenameThreadModal';

interface SidebarProps {
  isOpen: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onClose: () => void;
  threads: Thread[];
  activeThreadId: string | null;
  connectionStatus: ConnectionStatus;
  user: User | null;
  onSelectThread: (threadId: string) => void;
  onNewThread: () => void;
  onRenameThread: (threadId: string, newName: string) => void;
  onDeleteThread: (threadId: string) => void;
  onTogglePinThread?: (threadId: string) => void;
  onToggleArchiveThread?: (threadId: string) => void;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onOpenAudit?: () => void;
  isAdmin?: boolean;
}

type NavId = 'chats' | 'pinned' | 'archived';

type NavItem = {
  id: NavId;
  label: string;
  icon: React.ElementType;
  badge?: number;
};

const isMobileViewport = () => typeof window !== 'undefined' && window.innerWidth < 768;

/** Evento global para focar a busca de conversas (usado pelo campo de busca do Header). */
export const FOCUS_THREAD_SEARCH_EVENT = 'charlie:focus-thread-search';

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  isCollapsed,
  onToggleCollapse,
  onClose,
  threads,
  activeThreadId,
  connectionStatus,
  user,
  onSelectThread,
  onNewThread,
  onRenameThread,
  onDeleteThread,
  onTogglePinThread,
  onToggleArchiveThread,
  onOpenProfile,
  onLogout,
  onOpenAudit,
  isAdmin = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeNav, setActiveNav] = useState<NavId>('chats');
  const [threadToRename, setThreadToRename] = useState<Thread | null>(null);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [drawerDragX, setDrawerDragX] = useState<number | null>(null);
  const drawerTouchRef = useRef<{ startX: number; startY: number } | null>(null);
  const isDraggingDrawer = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const showArchived = activeNav === 'archived';
  const pinnedViewActive = activeNav === 'pinned';

  // Atalho N (nova conversa) — ignorado quando há input focado ou modal aberto
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const isInput = el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable;
      const modalOpen = !!document.querySelector('[role="dialog"]');
      if (isInput || modalOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        onNewThread();
      } else if (e.key === '/') {
        // "/" foca a busca de conversas
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onNewThread]);

  // Busca disparada a partir do Header
  useEffect(() => {
    const handleFocusSearch = (e: Event) => {
      const query = (e as CustomEvent<{ query?: string }>).detail?.query;
      if (typeof query === 'string') setSearchQuery(query);
      if (isCollapsed) onToggleCollapse();
      requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener(FOCUS_THREAD_SEARCH_EVENT, handleFocusSearch);
    return () => window.removeEventListener(FOCUS_THREAD_SEARCH_EVENT, handleFocusSearch);
  }, [isCollapsed, onToggleCollapse]);

  // Fecha qualquer linha com ações abertas ao fechar o drawer
  useEffect(() => {
    if (!isOpen) setOpenSwipeId(null);
  }, [isOpen]);

  const counts = useMemo(
    () => ({
      chats: threads.filter((t) => !t.isArchived).length,
      pinned: threads.filter((t) => t.isPinned && !t.isArchived).length,
      archived: threads.filter((t) => Boolean(t.isArchived)).length,
    }),
    [threads]
  );

  const filteredThreads = useMemo(() => {
    const base = threads.filter((t) => (showArchived ? Boolean(t.isArchived) : !t.isArchived));
    if (!searchQuery.trim()) return base;
    const q = searchQuery.toLowerCase();
    return base.filter(
      (t) => (t.name || '').toLowerCase().includes(q) || (t.preview && t.preview.toLowerCase().includes(q))
    );
  }, [threads, searchQuery, showArchived]);

  const pinnedThreads = useMemo(
    () => (showArchived || pinnedViewActive ? [] : filteredThreads.filter((t) => Boolean(t.isPinned))),
    [filteredThreads, showArchived, pinnedViewActive]
  );
  const listThreads = useMemo(() => {
    if (pinnedViewActive) return filteredThreads.filter((t) => Boolean(t.isPinned));
    if (showArchived) return filteredThreads;
    return filteredThreads.filter((t) => !t.isPinned);
  }, [filteredThreads, showArchived, pinnedViewActive]);
  const groupedThreads = useMemo(() => groupThreadsByPeriod(listThreads), [listThreads]);

  const selectNav = useCallback(
    (id: NavId) => {
      hapticFeedback.light();
      setActiveNav((current) => (current === id && id !== 'chats' ? 'chats' : id));
      setOpenSwipeId(null);
      if (isCollapsed) onToggleCollapse();
    },
    [isCollapsed, onToggleCollapse]
  );

  // ---------- Gesto de fechar o drawer (mobile) ----------
  const handleDrawerTouchStart = (e: React.TouchEvent) => {
    if (!isMobileViewport()) return;
    const touch = e.touches[0];
    drawerTouchRef.current = { startX: touch.clientX, startY: touch.clientY };
    isDraggingDrawer.current = false;
  };
  const handleDrawerTouchMove = (e: React.TouchEvent) => {
    if (!drawerTouchRef.current || !isMobileViewport() || openSwipeId) return;
    const touch = e.touches[0];
    const diffX = touch.clientX - drawerTouchRef.current.startX;
    const diffY = touch.clientY - drawerTouchRef.current.startY;
    if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 10) {
      isDraggingDrawer.current = true;
      setDrawerDragX(diffX < 0 ? diffX : diffX * 0.15);
    }
  };
  const handleDrawerTouchEnd = () => {
    if (drawerTouchRef.current && isDraggingDrawer.current && drawerDragX !== null && drawerDragX < -60) {
      hapticFeedback.light();
      onClose();
    }
    drawerTouchRef.current = null;
    isDraggingDrawer.current = false;
    setDrawerDragX(null);
  };

  const closeOnMobile = () => {
    if (isMobileViewport()) onClose();
  };

  const renderThread = (thread: Thread) => (
    <SidebarThreadItem
      key={thread.id}
      thread={thread}
      isActive={activeThreadId === thread.id}
      isActionsOpen={openSwipeId === thread.id}
      onActionsOpenChange={(open) => setOpenSwipeId(open ? thread.id : null)}
      onSelect={() => {
        hapticFeedback.select();
        onSelectThread(thread.id);
        closeOnMobile();
      }}
      onRename={() => {
        setOpenSwipeId(null);
        setThreadToRename(thread);
      }}
      onTogglePin={
        onTogglePinThread
          ? () => {
              hapticFeedback.light();
              setOpenSwipeId(null);
              onTogglePinThread(thread.id);
            }
          : undefined
      }
      onToggleArchive={
        onToggleArchiveThread
          ? () => {
              hapticFeedback.light();
              setOpenSwipeId(null);
              onToggleArchiveThread(thread.id);
            }
          : undefined
      }
      onDelete={() => {
        hapticFeedback.warning();
        setOpenSwipeId(null);
        onDeleteThread(thread.id);
      }}
    />
  );

  const primaryNav: NavItem[] = [
    { id: 'chats', label: 'Conversas', icon: MessageSquare, badge: counts.chats || undefined },
    { id: 'pinned', label: 'Fixadas', icon: Pin, badge: counts.pinned || undefined },
    { id: 'archived', label: 'Arquivadas', icon: Archive, badge: counts.archived || undefined },
  ];

  const emptyLabel = searchQuery
    ? 'Nenhuma conversa encontrada.'
    : showArchived
    ? 'Nenhuma conversa arquivada.'
    : pinnedViewActive
    ? 'Nenhuma conversa fixada.'
    : 'Nenhuma conversa ainda.';

  return (
    <>
      {/* Overlay sempre montado no mobile: transição por opacidade, sem montar/desmontar nós */}
      <div
        className={`fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden transition-opacity duration-200 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={() => {
          hapticFeedback.light();
          onClose();
        }}
        aria-hidden="true"
        style={
          isOpen && drawerDragX !== null && drawerDragX < 0
            ? { opacity: Math.max(0, 1 + drawerDragX / 280) }
            : undefined
        }
      />

      <aside
        onTouchStart={handleDrawerTouchStart}
        onTouchMove={handleDrawerTouchMove}
        onTouchEnd={handleDrawerTouchEnd}
        aria-label="Conversas"
        style={{
          transform: drawerDragX !== null ? `translateX(${Math.min(0, drawerDragX)}px)` : undefined,
          transition: drawerDragX !== null ? 'none' : undefined,
        }}
        className={`fixed md:static top-0 bottom-0 left-0 z-40 flex flex-col select-none border-r border-white/[0.06] bg-[#121214] transition-[transform,width] duration-200 ease-out overscroll-contain
          ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
          ${isCollapsed ? 'md:w-[72px] md:min-w-[72px]' : 'w-[min(320px,86vw)] md:w-[280px] lg:w-[320px] md:min-w-[280px] lg:min-w-[320px]'}
          md:rounded-l-[18px] overflow-hidden`}
      >
        {/* Header */}
        <div
          className={`pt-[max(14px,env(safe-area-inset-top,0px))] pb-3 flex items-center gap-2 shrink-0 ${
            isCollapsed ? 'md:px-0 md:justify-center px-4 justify-between' : 'px-4 justify-between'
          }`}
        >
          <button
            type="button"
            onClick={() => onOpenProfile?.()}
            className="tap flex items-center gap-3 min-w-0 text-left group flex-1 cursor-pointer rounded-[12px] md:flex-initial"
            title="Perfil e configurações"
          >
            <div className="relative w-9 h-9 rounded-[10px] bg-white flex items-center justify-center shrink-0 overflow-hidden p-1.5">
              <img src="/logo-dark.png" alt="" className="w-full h-full object-contain object-center" width="36" height="36" />
              <span
                className={`absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${
                  connectionStatus === 'online' ? 'bg-emerald-500' : 'bg-red-500'
                }`}
                title={connectionStatus === 'online' ? 'Conectado' : 'Sem conexão'}
              />
            </div>
            {!isCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-semibold tracking-tight text-white leading-none truncate">Charlie</span>
                  <ChevronDown className="w-3.5 h-3.5 text-white/40 group-hover:text-white/70 transition-colors shrink-0" />
                </div>
                <span className="text-[11px] text-white/45 leading-none truncate block mt-1">
                  {user?.name || 'Workspace'}
                </span>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              hapticFeedback.light();
              onClose();
            }}
            className="md:hidden w-11 h-11 -mr-2 rounded-[12px] text-white/50 hover:text-white active:bg-white/[0.06] flex items-center justify-center cursor-pointer"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!isCollapsed ? (
          <>
            {/* Nova Conversa */}
            <div className="px-3 pb-3">
              <button
                type="button"
                onClick={() => {
                  hapticFeedback.select();
                  setActiveNav('chats');
                  onNewThread();
                  closeOnMobile();
                }}
                className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between px-3 py-2.5 rounded-xl bg-white text-black hover:bg-white/90 active:scale-[0.99] transition cursor-pointer"
              >
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <Plus className="w-4 h-4" />
                  Nova conversa
                </span>
                <kbd className="hidden md:inline-flex px-1.5 py-0.5 rounded bg-black/10 text-[10px] font-mono">N</kbd>
              </button>
            </div>

            {/* Busca */}
            <div className="px-3 pb-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-white/35 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchQuery('');
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder={showArchived ? 'Buscar nas arquivadas' : 'Buscar conversas'}
                  aria-label="Buscar conversas"
                  className="w-full min-h-[44px] md:min-h-0 bg-[#1A1A1E] border border-white/[0.06] rounded-full pl-9 pr-10 py-2 text-base md:text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/15 transition-colors [&::-webkit-search-cancel-button]:hidden"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 md:w-7 md:h-7 rounded-full flex items-center justify-center text-white/40 hover:text-white cursor-pointer"
                    aria-label="Limpar busca"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <kbd className="hidden md:inline-flex absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-white/30 pointer-events-none">
                    /
                  </kbd>
                )}
              </div>
            </div>

            {/* Navegação: filtros de lista */}
            <nav className="px-3 pb-2" aria-label="Filtros de conversa">
              <p className="px-2 pb-2 text-[10px] font-semibold tracking-[0.14em] text-white/30 uppercase">Navegação</p>
              <div className="space-y-0.5">
                {primaryNav.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeNav === item.id;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => selectNav(item.id)}
                      aria-pressed={isActive}
                      className={`w-full min-h-[44px] md:min-h-0 flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors cursor-pointer text-left ${
                        isActive ? 'bg-white/[0.08] text-white' : 'text-white/55 hover:text-white hover:bg-white/[0.04]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0 stroke-[1.7]" />
                      <span className="flex-1 truncate font-[450]">{item.label}</span>
                      {item.badge !== undefined && (
                        <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#1E1E20] border border-white/[0.06] text-[11px] font-medium text-white/70 flex items-center justify-center tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="mx-3 my-2 h-px bg-white/[0.06]" />

            {/* Lista de conversas */}
            <div className="flex-1 overflow-y-auto scroll-stable px-2 py-1 space-y-4 min-h-0 overscroll-contain">
              {(showArchived || pinnedViewActive) && (
                <div className="mx-1 pl-3 pr-1 py-1 flex items-center justify-between rounded-xl bg-white/[0.04] border border-white/[0.06]">
                  <span className="text-[11px] font-semibold tracking-wide text-white/60 uppercase">
                    {showArchived ? 'Arquivadas' : 'Fixadas'}
                  </span>
                  <button
                    type="button"
                    onClick={() => selectNav('chats')}
                    className="tap px-3 min-h-[32px] rounded-lg text-[11px] text-white/60 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                  >
                    Ver todas
                  </button>
                </div>
              )}

              {pinnedThreads.length > 0 && (
                <div className="space-y-1">
                  <p className="px-3 py-1 text-[10px] font-semibold tracking-[0.14em] text-white/30 uppercase flex items-center gap-1.5">
                    <Pin className="w-3 h-3" /> Fixadas
                  </p>
                  {pinnedThreads.map(renderThread)}
                </div>
              )}

              {Object.keys(groupedThreads).length === 0 && pinnedThreads.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-white/30">{emptyLabel}</div>
              ) : (
                Object.entries(groupedThreads).map(([period, list]) => (
                  <div key={period} className="space-y-1">
                    <p className="px-3 py-1 text-[10px] font-semibold tracking-[0.14em] text-white/30 uppercase">{period}</p>
                    {list.map(renderThread)}
                  </div>
                ))
              )}
            </div>

            {isAdmin && onOpenAudit && (
              <div className="px-3 pb-2">
                <button
                  type="button"
                  onClick={() => {
                    onOpenAudit();
                    onClose();
                  }}
                  className="w-full min-h-[44px] md:min-h-0 flex items-center justify-between px-3 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.06] text-[13px] text-white/70 hover:text-white transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-emerald-400" /> Auditoria
                  </span>
                  <span className="text-[10px] font-mono bg-white text-black px-1.5 py-0.5 rounded-full">USD</span>
                </button>
              </div>
            )}

            {/* Rodapé */}
            <div className="px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom,0px))] border-t border-white/[0.06] space-y-1 shrink-0">
              <button
                type="button"
                onClick={() => onOpenProfile?.()}
                className="w-full min-h-[44px] md:min-h-0 flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] text-white/55 hover:text-white hover:bg-white/[0.04] transition-colors text-left cursor-pointer"
              >
                <Settings className="w-4 h-4 stroke-[1.7]" />
                <span className="flex-1 truncate">Configurações</span>
                <ChevronRight className="w-3.5 h-3.5 text-white/30" />
              </button>
              <div className="flex items-center gap-2 px-1 pt-1">
                <div className="w-7 h-7 rounded-full bg-white flex items-center justify-center shrink-0 overflow-hidden">
                  {user?.avatar_url ? (
                    <img src={user.avatar_url} alt="" width="28" height="28" className="w-full h-full object-cover" />
                  ) : user?.name ? (
                    <span className="text-[11px] font-bold text-black">{user.name.slice(0, 2).toUpperCase()}</span>
                  ) : (
                    <UserIcon className="w-3.5 h-3.5 text-black" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-medium text-white truncate leading-none">{user?.name || 'Usuário'}</p>
                  <p className="text-[11px] text-white/40 truncate mt-1">{user?.email || ''}</p>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="tap w-9 h-9 rounded-lg flex items-center justify-center text-white/40 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                  title="Sair"
                  aria-label="Sair"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        ) : (
          /* Trilho recolhido (desktop): ícones expandem a barra no filtro escolhido */
          <div className="flex flex-col items-center gap-2 p-2 pt-1 flex-1">
            <button
              type="button"
              onClick={onNewThread}
              className="w-10 h-10 rounded-xl bg-white text-black flex items-center justify-center hover:bg-white/90 cursor-pointer"
              title="Nova conversa (N)"
              aria-label="Nova conversa"
            >
              <Plus className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(FOCUS_THREAD_SEARCH_EVENT))}
              className="w-10 h-10 rounded-xl text-white/45 hover:text-white hover:bg-white/[0.04] flex items-center justify-center cursor-pointer"
              title="Buscar conversas (/)"
              aria-label="Buscar conversas"
            >
              <Search className="w-4 h-4" />
            </button>
            <div className="w-8 h-px bg-white/[0.06] my-1" />
            {primaryNav.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => selectNav(item.id)}
                  className={`relative w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
                    activeNav === item.id ? 'bg-white/[0.08] text-white' : 'text-white/45 hover:text-white hover:bg-white/[0.04]'
                  }`}
                  title={item.label}
                  aria-label={item.label}
                >
                  <Icon className="w-4 h-4" />
                  {item.badge !== undefined && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-black text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>
              );
            })}
            <div className="flex-1" />
            <button
              type="button"
              onClick={onToggleCollapse}
              className="w-10 h-10 rounded-xl text-white/40 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
              title="Expandir barra lateral"
              aria-label="Expandir barra lateral"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-10 h-10 mb-1 rounded-xl text-white/40 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
              title="Sair"
              aria-label="Sair"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}

        <RenameThreadModal
          isOpen={Boolean(threadToRename)}
          initialName={threadToRename?.name || 'Nova Conversa'}
          onClose={() => setThreadToRename(null)}
          onSave={(newName) => {
            if (threadToRename && newName.trim()) {
              onRenameThread(threadToRename.id, newName.trim());
              hapticFeedback.light();
            }
            setThreadToRename(null);
          }}
        />
      </aside>
    </>
  );
};

// ======================================================================
// Linha de conversa: toque seleciona; arrastar para a esquerda (ou toque
// longo) revela a bandeja de ações com alvos de 44px. No desktop, as ações
// aparecem no hover ou quando a linha recebe foco pelo teclado.
// ======================================================================

const ACTION_SIZE = 44;

interface SidebarThreadItemProps {
  thread: Thread;
  isActive: boolean;
  isActionsOpen: boolean;
  onActionsOpenChange: (open: boolean) => void;
  onSelect: () => void;
  onRename: () => void;
  onTogglePin?: () => void;
  onToggleArchive?: () => void;
  onDelete: () => void;
}

const SidebarThreadItem: React.FC<SidebarThreadItemProps> = ({
  thread,
  isActive,
  isActionsOpen,
  onActionsOpenChange,
  onSelect,
  onRename,
  onTogglePin,
  onToggleArchive,
  onDelete,
}) => {
  const actionCount = 2 + (onTogglePin ? 1 : 0) + (onToggleArchive ? 1 : 0);
  const trayWidth = actionCount * ACTION_SIZE + 8;

  const [dragX, setDragX] = useState<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; base: number } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const axisRef = useRef<'x' | 'y' | null>(null);
  const suppressClickRef = useRef(false);

  const offset = dragX !== null ? dragX : isActionsOpen ? -trayWidth : 0;

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, base: isActionsOpen ? -trayWidth : 0 };
    axisRef.current = null;
    longPressTimerRef.current = setTimeout(() => {
      hapticFeedback.select();
      suppressClickRef.current = true;
      onActionsOpenChange(true);
    }, 450);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start) return;
    const touch = e.touches[0];
    const diffX = touch.clientX - start.x;
    const diffY = touch.clientY - start.y;
    if (Math.abs(diffX) > 8 || Math.abs(diffY) > 8) clearLongPress();
    if (!axisRef.current && (Math.abs(diffX) > 8 || Math.abs(diffY) > 8)) {
      axisRef.current = Math.abs(diffX) > Math.abs(diffY) ? 'x' : 'y';
    }
    if (axisRef.current === 'x') {
      // Impede que o gesto do drawer (pai) também feche a barra lateral.
      e.stopPropagation();
      setDragX(Math.max(-trayWidth - 16, Math.min(0, start.base + diffX)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    clearLongPress();
    if (axisRef.current === 'x') {
      e.stopPropagation();
      suppressClickRef.current = true;
      const finalX = dragX ?? 0;
      const open = finalX < -trayWidth / 3;
      if (open !== isActionsOpen) hapticFeedback.light();
      onActionsOpenChange(open);
    }
    setDragX(null);
    touchStartRef.current = null;
    axisRef.current = null;
  };

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (isActionsOpen) {
      onActionsOpenChange(false);
      return;
    }
    onSelect();
  };

  const trayButton =
    'w-11 h-11 rounded-[12px] flex items-center justify-center transition-colors cursor-pointer active:scale-95';

  return (
    <div className="relative overflow-hidden rounded-xl">
      {/* Bandeja de ações por trás da linha (revelada pelo swipe/toque longo) */}
      <div
        className="absolute inset-y-0 right-0 flex items-center justify-end gap-0 pr-1 md:hidden"
        style={{ width: trayWidth }}
        aria-hidden={!isActionsOpen}
      >
        {onTogglePin && (
          <button
            type="button"
            tabIndex={isActionsOpen ? 0 : -1}
            onClick={onTogglePin}
            className={`${trayButton} text-white/80 bg-white/[0.06]`}
            aria-label={thread.isPinned ? 'Desafixar conversa' : 'Fixar conversa'}
          >
            {thread.isPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
          </button>
        )}
        {onToggleArchive && (
          <button
            type="button"
            tabIndex={isActionsOpen ? 0 : -1}
            onClick={onToggleArchive}
            className={`${trayButton} text-white/80 bg-white/[0.06] ml-0`}
            aria-label={thread.isArchived ? 'Desarquivar conversa' : 'Arquivar conversa'}
          >
            {thread.isArchived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
          </button>
        )}
        <button
          type="button"
          tabIndex={isActionsOpen ? 0 : -1}
          onClick={onRename}
          className={`${trayButton} text-white/80 bg-white/[0.06]`}
          aria-label="Renomear conversa"
        >
          <Pencil className="w-4 h-4" />
        </button>
        <button
          type="button"
          tabIndex={isActionsOpen ? 0 : -1}
          onClick={onDelete}
          className={`${trayButton} text-red-300 bg-red-500/15`}
          aria-label="Excluir conversa"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-current={isActive ? 'true' : undefined}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={handleClick}
        onContextMenu={(e) => {
          // Toque longo no Android dispara contextmenu: usamos para abrir as ações.
          if (window.matchMedia('(pointer: coarse)').matches) {
            e.preventDefault();
            onActionsOpenChange(true);
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          } else if (e.key === 'F2') {
            e.preventDefault();
            onRename();
          } else if (e.key === 'Delete') {
            e.preventDefault();
            onDelete();
          }
        }}
        style={{
          transform: `translateX(${offset}px)`,
          transition: dragX !== null ? 'none' : 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        className={`group relative flex items-center justify-between min-h-[44px] md:min-h-0 px-3 py-2.5 rounded-xl text-[13px] cursor-pointer select-none border touch-pan-y ${
          isActive
            ? 'bg-[#232326] text-white border-white/[0.08]'
            : 'bg-[#121214] text-white/55 hover:text-white hover:bg-[#18181B] border-transparent'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-1">
          {thread.isPinned ? (
            <Pin className="w-3.5 h-3.5 shrink-0 text-white/70" />
          ) : (
            <MessageSquare className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white/70' : 'text-white/30'}`} />
          )}
          <span className="truncate font-[450]" title={thread.name || 'Nova Conversa'}>
            {thread.name || 'Nova Conversa'}
          </span>
          {thread.mode === 'work' && (
            <span
              className="shrink-0 h-[18px] px-1.5 flex items-center rounded-[5px] border border-white/[0.12] text-[10px] font-mono uppercase tracking-wider text-white/50"
              title="Sessão Work, criada no app desktop (execução autônoma)"
            >
              Work
            </span>
          )}
        </div>

        {/* Ações no desktop (hover / foco de teclado) */}
        <div className="hidden md:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity">
          {onTogglePin && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin();
              }}
              className={`p-1.5 rounded-lg hover:bg-white/[0.06] cursor-pointer ${thread.isPinned ? 'text-white' : 'text-white/40 hover:text-white'}`}
              title={thread.isPinned ? 'Desafixar' : 'Fixar'}
              aria-label={thread.isPinned ? 'Desafixar conversa' : 'Fixar conversa'}
            >
              <Pin className="w-3 h-3" />
            </button>
          )}
          {onToggleArchive && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleArchive();
              }}
              className={`p-1.5 rounded-lg hover:bg-white/[0.06] cursor-pointer ${thread.isArchived ? 'text-amber-300' : 'text-white/40 hover:text-white'}`}
              title={thread.isArchived ? 'Desarquivar' : 'Arquivar'}
              aria-label={thread.isArchived ? 'Desarquivar conversa' : 'Arquivar conversa'}
            >
              <Archive className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRename();
            }}
            className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            title="Renomear (F2)"
            aria-label="Renomear conversa"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="p-1.5 rounded-lg text-white/40 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
            title="Excluir (Del) — pode ser desfeito"
            aria-label="Excluir conversa"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
