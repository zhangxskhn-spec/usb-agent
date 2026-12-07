import { CaretRight, Desktop, FolderOpen } from '@phosphor-icons/react';
import { useMemo } from 'react';
import { MonolithIcon } from '@/components/brand/MonolithIcon';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { PublicConfig } from '@/types';

interface EmptyHomeProps {
  config: PublicConfig | null;
  cwdLabel: string;
  composerSlot: React.ReactNode;
  onQuickCheckup: () => void;
  onOpenFolderPicker: () => void;
  onOpenSettings: () => void;
  onImportLegacy: () => void;
}

function getTimeGreeting() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return '早上好';
  if (h >= 12 && h < 18) return '下午好';
  if (h >= 18 && h < 23) return '晚上好';
  return '夜深了';
}

/**
 * 1:1 复刻 CodePilot 首屏布局（NewChatWelcome + 居中悬浮 Composer + 双横向 EntryCard）：
 * 视觉克制、留白舒展，同时保留面向「帮别人电脑解决问题」的快捷能力。
 */
export function EmptyHome({
  config,
  cwdLabel,
  composerSlot,
  onQuickCheckup,
  onOpenFolderPicker,
  onOpenSettings,
  onImportLegacy,
}: EmptyHomeProps) {
  const greeting = useMemo(() => `${getTimeGreeting()}，想解决什么问题？`, []);
  const needsKey = Boolean(config && !config.deepseekKeySet && !config.mimoKeySet);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-8">
      {/* 居中问候（MonolithIcon + 标题，同 codepilot-zh.webp） */}
      <div className="mb-8 flex items-center justify-center gap-3">
        <MonolithIcon className="h-9 w-9 shrink-0" />
        <h1 className="text-[28px] font-medium tracking-tight text-foreground leading-none m-0">
          {greeting}
        </h1>
      </div>

      {/* 居中的悬浮输入框 */}
      {composerSlot}

      {/* 双入口横向卡片（1:1 复用 CodePilot ChatEntryCard 结构） */}
      <div className="mt-5 w-full max-w-[680px] px-4 space-y-2.5">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            data-xz-entry-card=""
            onClick={onOpenFolderPicker}
            className={cn(
              'group grid min-h-[84px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl',
              'border border-border/60 bg-card px-3.5 py-3 text-left cursor-pointer',
              'transition-[background-color,border-color,transform] duration-150',
              'hover:border-foreground/20 hover:bg-muted/35 active:translate-y-px',
            )}
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted/70 text-foreground/80">
              <FolderOpen size={20} />
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-medium leading-5 text-foreground">
                选择对方文件夹
              </span>
              <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground truncate">
                当前：{cwdLabel} · 打开桌面/日志/项目目录
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5 pl-1 text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-foreground">
              <span className="hidden sm:inline">选择</span>
              <CaretRight size={13} />
            </span>
          </button>

          <button
            type="button"
            data-xz-entry-card=""
            onClick={onQuickCheckup}
            className={cn(
              'group grid min-h-[84px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl',
              'border border-border/60 bg-card px-3.5 py-3 text-left cursor-pointer',
              'transition-[background-color,border-color,transform] duration-150',
              'hover:border-foreground/20 hover:bg-muted/35 active:translate-y-px',
            )}
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted/70 text-foreground/80">
              <Desktop size={20} />
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-medium leading-5 text-foreground">
                一键体检这台电脑
              </span>
              <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground truncate">
                {config?.hostName || '本机'} · 系统、磁盘、网络与工具摸底
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5 pl-1 text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-foreground">
              <span className="hidden sm:inline">开始</span>
              <CaretRight size={13} />
            </span>
          </button>
        </div>

        {/* 未配置 API 密钥时的极简提示行（同 codepilot-zh.webp 底部那一行） */}
        {needsKey && (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 pt-1 text-left">
            <span className="text-xs text-muted-foreground">配置 DeepSeek API 密钥以开始对话</span>
            <Button size="xs" variant="ghost" className="cursor-pointer font-medium" onClick={onOpenSettings}>
              打开设置
            </Button>
            {config?.legacyKeysAvailable && (
              <Button size="xs" variant="outline" className="cursor-pointer" onClick={onImportLegacy}>
                一键从旧版导入
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
