import {
  ArrowSquareOut,
  ArrowUp,
  CaretDown,
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  LockSimple,
  Plus,
  ShieldCheck,
  ShieldWarning,
  Stop,
  Usb,
  Warning,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { ModelBrandIcon } from '@/components/brand/ModelBrandIcon';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ImageAttachment, ModelInfo, PermissionMode } from '@/types';

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  images: ImageAttachment[];
  onImagesChange: (imgs: ImageAttachment[]) => void;
  models: ModelInfo[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  permissionMode: PermissionMode;
  onSelectPermission: (mode: PermissionMode) => void;
  cwd: string;
  cwdLabel: string;
  quickLinks: Array<{ label: string; path: string; kind: string }>;
  onSelectCwd: (path: string) => void;
  onOpenFolderPicker: () => void;
  onOpenNewFolder: () => void;
  onOpenExplorer: () => void;
  isRunning: boolean;
  centered?: boolean;
  focusKey?: string;
  footerSlot?: React.ReactNode;
  onSend: () => void;
  onStop: () => void;
}

const PERM_OPTIONS: Array<{
  value: PermissionMode;
  label: string;
  desc: string;
}> = [
  { value: 'manual', label: '请求批准', desc: '每次改文件和执行命令前都先向你确认' },
  { value: 'auto', label: '自动改文件', desc: '修改文件直接落盘，运行系统命令仍先确认（推荐）' },
  { value: 'allow_all', label: '全部允许', desc: '普通命令与改文件直接放行；高危命令仍强制拦截' },
];

function fileToImageAttachment(file: File): Promise<ImageAttachment | null> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return resolve(null);
      resolve({
        name: file.name || '截图.png',
        mediaType: file.type || 'image/png',
        base64: dataUrl.slice(comma + 1),
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * 适配自 CodePilot MessageInput + ModelSelectorDropdown + ChatPermissionSelector：
 * 柔光悬浮圆角输入卡（--shadow-diffuse）、真正的 Radix 下拉菜单、
 * 切换「全部允许」二次确认弹窗、非识图模型贴图防呆提醒、IME 安全回车。
 */
export function Composer({
  value,
  onChange,
  images,
  onImagesChange,
  models,
  selectedModel,
  onSelectModel,
  permissionMode,
  onSelectPermission,
  cwd,
  cwdLabel,
  quickLinks,
  onSelectCwd,
  onOpenFolderPicker,
  onOpenNewFolder,
  onOpenExplorer,
  isRunning,
  centered = false,
  focusKey,
  footerSlot,
  onSend,
  onStop,
}: ComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [confirmAllowAll, setConfirmAllowAll] = useState(false);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusKey]);

  // 兼容 Chrome 87-122（尚不支持 CSS field-sizing: content）：自动按内容调整多行输入框高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const supportsFieldSizing =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');
    if (supportsFieldSizing) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  }, [value, centered]);

  const curModel = models.find((m) => m.id === selectedModel) || models[0];
  const visionModel = models.find((m) => m.supportsVision);
  const visionBlocked = images.length > 0 && curModel && !curModel.supportsVision;
  const canSend = !isRunning && !visionBlocked && (value.trim().length > 0 || images.length > 0);

  const dsModels = models.filter((m) => m.provider === 'deepseek');
  const mimoModels = models.filter((m) => m.provider === 'mimo');
  const curPerm = PERM_OPTIONS.find((p) => p.value === permissionMode) || PERM_OPTIONS[1];

  const appendFiles = async (fileList: FileList | File[]) => {
    const added: ImageAttachment[] = [];
    for (const f of Array.from(fileList)) {
      if (images.length + added.length >= 4) break;
      const item = await fileToImageAttachment(f);
      if (item) added.push(item);
    }
    if (added.length) onImagesChange([...images, ...added]);
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items || [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      await appendFiles(files);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (canSend) onSend();
    }
  };

  const handlePickPermission = (mode: PermissionMode) => {
    if (mode === permissionMode) return;
    if (mode === 'allow_all') {
      setConfirmAllowAll(true);
      return;
    }
    onSelectPermission(mode);
  };

  return (
    <>
      <div className={cn('w-full', centered ? 'max-w-[680px] mx-auto px-4' : 'max-w-3xl mx-auto px-4 pb-4 pt-1')}>
        {/* 非识图模型贴图提示 */}
        {visionBlocked && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-status-warning-border bg-status-warning-muted px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Warning size={15} weight="fill" className="shrink-0 text-status-warning-foreground" />
              <span className="truncate text-foreground">
                当前模型「{curModel.label}」不支持识图
              </span>
            </div>
            {visionModel && (
              <Button
                type="button"
                size="xs"
                className="shrink-0 cursor-pointer"
                onClick={() => onSelectModel(visionModel.id)}
              >
                切到 {visionModel.label}
              </Button>
            )}
          </div>
        )}

        {/* CodePilot 同款柔光悬浮圆角输入卡（Aqua 下自动玻璃化） */}
        <form
          data-xz-composer=""
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSend();
          }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) await appendFiles(e.dataTransfer.files);
          }}
          className={cn(
            'rounded-2xl border bg-background transition-all',
            dragOver ? 'border-foreground/40 ring-2 ring-ring/20' : 'border-border/80',
          )}
          style={{ boxShadow: 'var(--shadow-diffuse)' }}
        >
          {/* 图片缩略图条 */}
          {images.length > 0 && (
            <div className="flex flex-wrap gap-2 px-4 pt-3">
              {images.map((img, i) => (
                <div key={i} className="relative group">
                  <img
                    src={`data:${img.mediaType};base64,${img.base64}`}
                    alt={img.name}
                    className="h-14 w-14 rounded-xl border border-border object-cover"
                  />
                  <button
                    type="button"
                    aria-label="移除图片"
                    onClick={() => onImagesChange(images.filter((_, idx) => idx !== i))}
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background shadow cursor-pointer border-0"
                  >
                    <X size={11} weight="bold" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 输入框主体 */}
          <div className="px-4 pt-3.5 pb-1.5">
            <label htmlFor="xz-chat-input" className="sr-only">输入消息</label>
            <textarea
              ref={textareaRef}
              id="xz-chat-input"
              className="xz-composer-textarea text-[14px] placeholder:text-muted-foreground/70"
              placeholder="向小张 Agent 提问或下达任务…"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              rows={centered ? 2 : 1}
            />
          </div>

          {/* 底部极简控制条（完全复刻 CodePilot 布局：[+] [模型 v] [权限 v]  ...  [圆形发送]） */}
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
            <div className="flex items-center gap-0.5 flex-wrap">
              {/* + 上传截图 */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) appendFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn(
                  'h-7 w-7 rounded-full text-muted-foreground hover:text-foreground cursor-pointer',
                  curModel && !curModel.supportsVision && 'opacity-45 hover:opacity-80',
                )}
                onClick={() => fileInputRef.current?.click()}
                title={
                  curModel?.supportsVision
                    ? '添加截图（支持 Ctrl+V 粘贴）'
                    : `当前模型「${curModel?.label || selectedModel}」仅支持文本，添加截图时可一键切回 DeepSeek V4.1 Flash`
                }
              >
                <Plus size={16} />
              </Button>

              {/* 工作目录快捷切换（参考 DeepSeek Harness / Codex / Claude Code，紧邻输入框随时可见） */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground cursor-pointer gap-1.5 max-w-[156px]"
                    title={`当前工作目录：${cwd === '@workspace' ? 'U盘工作区' : cwd}`}
                  >
                    {cwd === '@workspace' ? (
                      <Usb size={14} className="shrink-0 text-muted-foreground" />
                    ) : (
                      <FolderOpen size={14} className="shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate font-medium text-foreground/85">{cwdLabel}</span>
                    <CaretDown size={11} className="text-muted-foreground/60 shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="min-w-[232px] rounded-xl p-1">
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground px-2 py-1">
                    工作目录
                  </DropdownMenuLabel>
                  {quickLinks.map((q) => (
                    <DropdownMenuItem
                      key={q.path}
                      onSelect={() => onSelectCwd(q.path)}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer text-[13px]"
                    >
                      {q.kind === 'workspace' ? (
                        <Usb size={14} className="shrink-0 text-muted-foreground" />
                      ) : (
                        <Folder size={14} className="shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate">{q.label}</span>
                      {cwd === q.path && <Check size={14} className="ml-auto shrink-0 text-foreground" />}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={onOpenNewFolder}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer text-[13px] font-medium text-foreground"
                  >
                    <FolderPlus size={14} className="shrink-0" />
                    <span>新建项目文件夹…</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={onOpenFolderPicker}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer text-[13px]"
                  >
                    <FolderOpen size={14} className="shrink-0 text-muted-foreground" />
                    <span>浏览其他文件夹…</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={onOpenExplorer}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer text-[13px] text-muted-foreground"
                  >
                    <ArrowSquareOut size={14} className="shrink-0" />
                    <span>在资源管理器中打开</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* 模型选择 Radix DropdownMenu（极简一行式 + 官方图标，绝不截断） */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground cursor-pointer gap-1.5"
                  >
                    <ModelBrandIcon provider={curModel?.provider} modelId={selectedModel} size={14} />
                    <span className="font-medium text-foreground/85 whitespace-nowrap">
                      {curModel?.label || selectedModel}
                    </span>
                    <CaretDown size={11} className="text-muted-foreground/60 shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="min-w-[244px] rounded-xl p-1">
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground px-2 py-1">
                    DeepSeek
                  </DropdownMenuLabel>
                  {dsModels.map((m) => (
                    <DropdownMenuItem
                      key={m.id}
                      onSelect={() => onSelectModel(m.id)}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer"
                    >
                      <ModelBrandIcon provider={m.provider} modelId={m.id} size={15} />
                      <span className="text-[13px] font-medium text-foreground whitespace-nowrap">
                        {m.label}
                      </span>
                      {m.id === selectedModel && <Check size={14} className="ml-auto shrink-0 text-foreground" />}
                    </DropdownMenuItem>
                  ))}

                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground px-2 py-1">
                    MiMo
                  </DropdownMenuLabel>
                  {mimoModels.map((m) => (
                    <DropdownMenuItem
                      key={m.id}
                      onSelect={() => onSelectModel(m.id)}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 cursor-pointer"
                    >
                      <ModelBrandIcon provider={m.provider} modelId={m.id} size={15} />
                      <span className="text-[13px] font-medium text-foreground whitespace-nowrap">
                        {m.label}
                      </span>
                      {m.id === selectedModel && <Check size={14} className="ml-auto shrink-0 text-foreground" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              {/* 权限模式 Radix DropdownMenu（对标 CodePilot ChatPermissionSelector） */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className={cn(
                      'h-7 rounded-lg px-2 text-xs font-normal cursor-pointer',
                      permissionMode === 'allow_all'
                        ? 'text-status-error-foreground hover:text-status-error-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {permissionMode === 'allow_all' ? (
                      <ShieldWarning size={14} className="text-status-error-foreground" />
                    ) : permissionMode === 'auto' ? (
                      <ShieldCheck size={14} className="text-status-success" />
                    ) : (
                      <LockSimple size={14} />
                    )}
                    <span>{curPerm.label}</span>
                    <CaretDown size={12} className="opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="w-64 rounded-xl p-1.5">
                  {PERM_OPTIONS.map((opt) => (
                    <DropdownMenuItem
                      key={opt.value}
                      onSelect={() => handlePickPermission(opt.value)}
                      className="flex items-start gap-2 rounded-lg px-2.5 py-2 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            'text-[13px] font-medium',
                            opt.value === 'allow_all' ? 'text-status-error-foreground' : 'text-foreground',
                          )}
                        >
                          {opt.label}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{opt.desc}</p>
                      </div>
                      {opt.value === permissionMode && <Check size={14} className="mt-0.5 shrink-0 text-foreground" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* 圆形发送 / 停止按钮 */}
            {isRunning ? (
              <Button
                type="button"
                variant="destructive"
                size="icon-sm"
                className="size-8 rounded-full cursor-pointer"
                onClick={onStop}
                title="停止生成"
              >
                <Stop size={14} weight="fill" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-sm"
                disabled={!canSend}
                className="size-8 rounded-full cursor-pointer"
                title="发送（Enter）"
              >
                <ArrowUp size={15} weight="bold" />
              </Button>
            )}
          </div>
        </form>

        {/* 输入框下方单行扩展位（DeepSeek 余额与峰谷时段插件） */}
        {footerSlot}
      </div>

      {/* 切换「全部允许」前的风险提示弹窗（对标 CodePilot） */}
      <AlertDialog open={confirmAllowAll} onOpenChange={setConfirmAllowAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确定切换到「全部允许」模式？</AlertDialogTitle>
            <AlertDialogDescription>
              开启后，普通系统命令和文件修改将不再逐条弹窗确认。当前场景经常在他人电脑上操作，请谨慎使用。
              （注：format、diskpart、reg delete、递归强制删除等高危命令仍会强制拦截确认。）
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>保持当前模式</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                onSelectPermission('allow_all');
                setConfirmAllowAll(false);
              }}
            >
              确认开启全部允许
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
