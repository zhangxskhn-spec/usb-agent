import {
  ChatText,
  DotsThree,
  Eye,
  EyeSlash,
  Gear,
  Laptop,
  MagnifyingGlass,
  PencilSimple,
  Power,
  Trash,
} from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { SessionMeta } from '@/types';

interface SidebarProps {
  sessions: SessionMeta[];
  activeSessionId: string | null;
  runningSessionId?: string | null;
  currentHostName: string;
  privacyMode: boolean;
  onTogglePrivacy: () => void;
  onOpenSearch: () => void;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onDeleteSession: (id: string, title: string) => void;
  onOpenSettings: () => void;
  onSafeExit: () => void;
  needsKeyWarning: boolean;
}

function dayBucket(ts: number): '今天' | '昨天' | '更早' {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const d = new Date(ts);
  const dStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (dStart === todayStart) return '今天';
  if (dStart === todayStart - 86400000) return '昨天';
  return '更早';
}

/**
 * 1:1 适配 CodePilot ChatListPanel 的极简导航列表：
 * 顶部统一动作项（新对话 / 搜索会话 ⌘K / 隐私模式），
 * 中部按时间分组的清爽会话行（hover 显示三点菜单），底部设置与安全退出。
 */
export function Sidebar({
  sessions,
  activeSessionId,
  runningSessionId,
  currentHostName,
  privacyMode,
  onTogglePrivacy,
  onOpenSearch,
  onNewChat,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onOpenSettings,
  onSafeExit,
  needsKeyWarning,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState('');

  const grouped = useMemo(() => {
    const map: Record<'今天' | '昨天' | '更早', SessionMeta[]> = { 今天: [], 昨天: [], 更早: [] };
    for (const s of sessions) {
      map[dayBucket(s.updatedAt || s.createdAt)].push(s);
    }
    return (['今天', '昨天', '更早'] as const)
      .map((label) => ({ label, items: map[label] }))
      .filter((g) => g.items.length > 0);
  }, [sessions]);

  const commitRename = (id: string) => {
    const next = editVal.trim();
    setEditingId(null);
    if (next) onRenameSession(id, next);
  };

  return (
    <div className="flex h-full w-full flex-col select-none">
      {/* 顶部极简导航动作区（完全复刻 codepilot-zh.webp 左侧上方） */}
      <div className="p-2">
        <div className="flex flex-col gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2.5 h-9 px-3 rounded-xl text-[13px] font-normal text-sidebar-foreground cursor-pointer"
            onClick={onNewChat}
          >
            <ChatText size={16} className="text-muted-foreground" />
            <span>新对话</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className="group w-full justify-start gap-2.5 h-9 px-3 rounded-xl text-[13px] font-normal text-sidebar-foreground cursor-pointer"
            onClick={onOpenSearch}
          >
            <MagnifyingGlass size={16} className="text-muted-foreground" />
            <span>搜索会话…</span>
            <kbd className="ml-auto inline-flex items-center rounded bg-muted/80 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground opacity-65 group-hover:opacity-100 transition-opacity">
              Ctrl K
            </kbd>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className={cn(
              'w-full justify-start gap-2.5 h-9 px-3 rounded-xl text-[13px] font-normal cursor-pointer',
              privacyMode
                ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                : 'text-sidebar-foreground',
            )}
            onClick={onTogglePrivacy}
            title="在别人电脑前操作时，一键隐藏历史记录"
          >
            {privacyMode ? (
              <EyeSlash size={16} className="text-foreground" />
            ) : (
              <Eye size={16} className="text-muted-foreground" />
            )}
            <span>{privacyMode ? '隐私模式（已隐藏）' : '隐私模式'}</span>
          </Button>
        </div>
      </div>

      {/* 中部会话历史列表 */}
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {privacyMode ? (
          <div className="mt-10 px-4 text-center space-y-2">
            <EyeSlash size={24} className="mx-auto text-muted-foreground/50" />
            <div className="text-xs font-medium text-foreground/80">历史会话已隐藏</div>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground m-0">
              避免在他人电脑前露出之前的排查记录。再次点击上方「隐私模式」即可恢复显示。
            </p>
          </div>
        ) : grouped.length === 0 ? (
          <div className="px-3 py-6 text-xs text-muted-foreground/70">暂无会话</div>
        ) : (
          <div className="space-y-3 pt-1">
            {grouped.map((group) => (
              <div key={group.label}>
                <div className="px-3 py-1 text-[11px] font-medium text-muted-foreground/75">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((s) => {
                    const isActive = s.id === activeSessionId;
                    const isOtherPc = Boolean(s.hostName && currentHostName && s.hostName !== currentHostName);
                    const isEditing = editingId === s.id;

                    return (
                      <div
                        key={s.id}
                        className={cn(
                          'group relative rounded-xl transition-colors',
                          isActive
                            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                            : 'hover:bg-sidebar-accent/60 text-sidebar-foreground',
                        )}
                      >
                        {isEditing ? (
                          <div className="p-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={editVal}
                              onChange={(e) => setEditVal(e.target.value)}
                              onBlur={() => commitRename(s.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingId(null);
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                  commitRename(s.id);
                                }
                              }}
                              className="w-full rounded-lg border border-ring/40 bg-background px-2.5 py-1 text-[12.5px] text-foreground outline-none"
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectSession(s.id)}
                            className="w-full text-left px-3 py-1.5 pr-8 rounded-xl bg-transparent border-0 cursor-pointer flex flex-col gap-0.5"
                          >
                            <span className="flex items-center gap-1.5 w-full min-w-0">
                              {runningSessionId === s.id && (
                                <span
                                  className="size-1.5 shrink-0 rounded-full bg-status-success animate-pulse"
                                  title="任务运行中"
                                />
                              )}
                              <span
                                className={cn(
                                  'text-[13px] truncate block flex-1',
                                  isActive ? 'font-medium text-foreground' : 'font-normal text-sidebar-foreground',
                                )}
                                title={s.title}
                              >
                                {s.title}
                              </span>
                            </span>
                            {isOtherPc && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground/75 truncate">
                                <Laptop size={11} className="shrink-0" />
                                <span className="truncate">{s.hostName}</span>
                              </span>
                            )}
                          </button>
                        )}

                        {!isEditing && (
                          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  aria-label="会话操作"
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex size-6 items-center justify-center rounded-lg text-muted-foreground hover:bg-background/80 hover:text-foreground border-0 bg-transparent cursor-pointer"
                                >
                                  <DotsThree size={16} weight="bold" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-36 rounded-xl">
                                <DropdownMenuItem
                                  onSelect={() => {
                                    setEditingId(s.id);
                                    setEditVal(s.title);
                                  }}
                                  className="rounded-lg cursor-pointer text-xs"
                                >
                                  <PencilSimple size={14} />
                                  <span>重命名</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => onDeleteSession(s.id, s.title)}
                                  className="rounded-lg cursor-pointer text-xs"
                                >
                                  <Trash size={14} />
                                  <span>删除对话</span>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 底部极简入口：设置 + 安全退出并拔盘 */}
      <div className="p-2 border-t border-sidebar-border/70 flex flex-col gap-0.5">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2.5 h-9 px-3 rounded-xl text-[13px] font-normal text-sidebar-foreground cursor-pointer"
          onClick={onOpenSettings}
        >
          <Gear size={16} className="text-muted-foreground" />
          <span>设置</span>
          {needsKeyWarning && (
            <span className="ml-auto size-2 rounded-full bg-destructive" title="未配置 API Key" />
          )}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2.5 h-9 px-3 rounded-xl text-[13px] font-normal text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
          onClick={onSafeExit}
          title="结束全部任务与本地服务，准备安全拔出 U 盘"
        >
          <Power size={16} />
          <span>安全退出并拔盘</span>
        </Button>
      </div>
    </div>
  );
}
