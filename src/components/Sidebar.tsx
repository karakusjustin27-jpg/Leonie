import {
  Brain,
  Cpu,
  Download,
  HardDrive,
  MessageSquare,
  Plus,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { ActivePanel, ChatThread } from '../types/leonie';
import { formatRelativeDayDe } from '../utils/storage';
import { LeonieAvatar } from './LeonieAvatar';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  threads: ChatThread[];
  activeThreadId: string;
  onSelectThread: (id: string) => void;
  onNewThread: () => void;
  onDeleteThread: (id: string) => void;
  activePanel: ActivePanel;
  onSelectPanel: (panel: ActivePanel) => void;
  memoryCount: number;
  isOnline: boolean;
  hasLocalModel: boolean;
  canInstallPWA: boolean;
  showIOSInstallHint: boolean;
  onInstallPWA: () => void;
}

export function Sidebar({
  open,
  onClose,
  threads,
  activeThreadId,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  activePanel,
  onSelectPanel,
  memoryCount,
  isOnline,
  hasLocalModel,
  canInstallPWA,
  showIOSInstallHint,
  onInstallPWA,
}: SidebarProps) {
  const navItems: Array<{
    id: ActivePanel;
    label: string;
    icon: typeof MessageSquare;
    meta?: string;
  }> = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    {
      id: 'memories',
      label: 'Erinnerungen',
      icon: Brain,
      meta: memoryCount > 0 ? String(memoryCount) : undefined,
    },
    { id: 'brain', label: 'Gehirn', icon: Cpu },
    { id: 'voice', label: 'Stimme & Weckwort', icon: Volume2 },
    { id: 'personality', label: 'Persönlichkeit', icon: SlidersHorizontal },
    { id: 'offline', label: 'Offline & iOS-Plan', icon: HardDrive },
  ];

  const handlePanelClick = (panel: ActivePanel) => {
    onSelectPanel(panel);
    onClose();
  };

  const statusText = isOnline
    ? 'Online'
    : hasLocalModel
      ? 'Lokales Modell aktiv'
      : 'Offline · Kein Modell';

  const content = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#07080B] border-r border-white/[0.06] safe-top pb-[max(8px,env(safe-area-inset-bottom,0px))] lg:pb-[max(12px,env(safe-area-inset-bottom,0px))]">
      {/* Brand header */}
      <div className="shrink-0 flex items-center justify-between px-3.5 py-2 lg:px-4 lg:py-3.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-2.5 lg:gap-3 min-w-0">
          <LeonieAvatar size="sm" />
          <div className="min-w-0">
            <div className="font-display text-[16.5px] lg:text-[17px] font-semibold tracking-tight text-[#F2EFEA] leading-tight">
              Leonie
            </div>
            <div className="text-[11px] lg:text-[11.5px] text-[#7D8390] truncate">{statusText}</div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Menü schließen"
          className="lg:hidden min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center text-[#989DA8] hover:bg-white/[0.06] hover:text-[#F2EFEA] cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* New chat button */}
      <div className="shrink-0 px-3 pt-2 pb-1.5 lg:pt-3.5 lg:pb-2">
        <button
          type="button"
          onClick={() => {
            onNewThread();
            onSelectPanel('chat');
            onClose();
          }}
          className="w-full min-h-[40px] lg:min-h-[44px] rounded-xl bg-[#101218] hover:bg-[#171A23] border border-white/[0.08] hover:border-[#B92531]/35 px-3.5 flex items-center gap-2 text-[13.5px] lg:text-[14px] font-medium text-[#F2EFEA] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="h-4 w-4 text-[#D93848]" />
          Neuer Chat
        </button>
      </div>

      {/* Section navigation */}
      <nav className="shrink-0 px-2 py-1 lg:py-2 space-y-0.5" aria-label="Bereiche">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activePanel === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handlePanelClick(item.id)}
              className={`w-full min-h-[36px] lg:min-h-[42px] rounded-xl px-3 flex items-center justify-between text-[13.5px] lg:text-[14px] transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#A8202B]/16 text-[#F7EEF0] font-medium border border-[#B92531]/25'
                  : 'text-[#989DA8] hover:bg-white/[0.04] hover:text-[#EAE6E1] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-[#E04F5E]' : 'text-[#747A88]'}`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta && (
                <span className="text-[12px] tabular-nums text-[#7D8390]">{item.meta}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Saved conversations */}
      <div className="mt-1 lg:mt-2 flex-1 min-h-0 flex flex-col overflow-hidden border-t border-white/[0.06] pt-2 lg:pt-3">
        <div className="shrink-0 px-4 pb-1.5 lg:pb-2 text-[12px] font-medium text-[#6C727E]">
          Gespräche
        </div>
        <div className="chat-scroll flex-1 min-h-0 touch-pan-y px-2 space-y-0.5 pb-2">
          {threads.map((thread) => {
            const isSelected = thread.id === activeThreadId && activePanel === 'chat';
            return (
              <div
                key={thread.id}
                className={`group flex items-center gap-1 rounded-xl px-2 transition-colors ${
                  isSelected
                    ? 'bg-white/[0.07] text-[#F0ECE6]'
                    : 'text-[#9A9FA9] hover:bg-white/[0.04] hover:text-[#E8E4DE]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectThread(thread.id);
                    onSelectPanel('chat');
                    onClose();
                  }}
                  className="min-w-0 flex-1 py-2.5 px-1 text-left cursor-pointer"
                >
                  <div className="truncate text-[13.5px]">{thread.title}</div>
                  <div className="text-[11px] text-[#6C727E] tabular-nums">
                    {formatRelativeDayDe(thread.updatedAt)} · {thread.messages.length} Nachr.
                  </div>
                </button>
                {threads.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteThread(thread.id)}
                    aria-label={`Gespräch „${thread.title}“ löschen`}
                    title="Löschen"
                    className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center text-[#6C727E] hover:text-[#F29B9B] hover:bg-[#D96B6B]/10 transition-colors cursor-pointer shrink-0 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* In-app PWA install trigger */}
      {(canInstallPWA || showIOSInstallHint) && (
        <div className="shrink-0 border-t border-white/[0.06] px-3 py-2 lg:p-3">
          <button
            type="button"
            onClick={onInstallPWA}
            className="w-full min-h-[36px] lg:min-h-[42px] rounded-xl bg-[#A8202B]/14 hover:bg-[#A8202B]/24 border border-[#B92531]/30 px-3 flex items-center justify-center gap-2 text-[12.5px] lg:text-[13.5px] font-medium text-[#F2B8BE] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 lg:h-4 lg:w-4 shrink-0" />
            {canInstallPWA ? 'App installieren' : 'Auf iPhone installieren'}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop persistent left rail */}
      <aside className="hidden lg:block w-[276px] shrink-0 h-full min-h-0 overflow-hidden">
        {content}
      </aside>

      {/* Mobile slide-over drawer bounded to the active visual-viewport shell */}
      {open && (
        <div className="absolute inset-0 z-50 lg:hidden flex overflow-hidden">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-[2px]"
            onClick={onClose}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[82vw] max-w-[300px] h-full min-h-0 overflow-hidden shadow-2xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
