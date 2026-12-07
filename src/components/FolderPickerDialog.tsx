import { ArrowSquareOut, ArrowUp, Folder, FolderPlus, HardDrive, Usb } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { browseFs, createFolder, openInExplorer } from '@/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { FsBrowseData } from '@/types';

interface FolderPickerDialogProps {
  open: boolean;
  currentCwd: string;
  initialCreateMode?: boolean;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export function FolderPickerDialog({
  open,
  currentCwd,
  initialCreateMode = false,
  onSelect,
  onClose,
}: FolderPickerDialogProps) {
  const [data, setData] = useState<FsBrowseData | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submittingMkdir, setSubmittingMkdir] = useState(false);
  const newNameInputRef = useRef<HTMLInputElement>(null);

  const loadDir = async (target: string) => {
    setLoading(true);
    setErr('');
    try {
      const res = await browseFs(target);
      setData(res);
      setPathInput(res.currentPath === '@computer' ? '' : res.currentPath);
      return res;
    } catch (e) {
      setErr(e instanceof Error ? e.message : '读取目录失败');
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setNewName('');
      setErr('');
      return;
    }
    const init = async () => {
      // 若从「新建项目文件夹」直达进入且当前在 U 盘工作区，默认切到桌面或当前目录，方便直接新建
      if (initialCreateMode) {
        if (currentCwd && currentCwd !== '@workspace' && currentCwd !== '@computer') {
          await loadDir(currentCwd);
        } else {
          const root = await loadDir('@computer');
          const desktop = root?.quickLinks.find((q) => q.label === '桌面');
          if (desktop) await loadDir(desktop.path);
          else await loadDir('@workspace');
        }
        setCreating(true);
        setNewName('');
        window.setTimeout(() => newNameInputRef.current?.focus(), 80);
      } else {
        setCreating(false);
        await loadDir(currentCwd && currentCwd !== '@workspace' ? currentCwd : '@computer');
      }
    };
    init();
  }, [open, currentCwd, initialCreateMode]);

  const canCreateHere = Boolean(data && data.currentPath !== '@computer');

  const handleCreate = async (selectImmediately: boolean) => {
    if (!data || !canCreateHere) return;
    const trimmed = newName.trim();
    if (!trimmed) {
      setErr('请输入新文件夹名称');
      return;
    }
    setSubmittingMkdir(true);
    setErr('');
    try {
      const created = await createFolder(data.currentPath, trimmed);
      setCreating(false);
      setNewName('');
      if (selectImmediately) {
        onSelect(created.path);
        onClose();
      } else {
        await loadDir(created.path);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : '创建文件夹失败');
    } finally {
      setSubmittingMkdir(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl rounded-2xl p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 border-b border-border">
          <DialogTitle className="text-[15px]">
            {creating ? '新建项目文件夹 / 选择工作目录' : '选择工作目录'}
          </DialogTitle>
        </DialogHeader>

        <div className="px-5 py-3 space-y-3">
          {/* 快捷入口 + 新建文件夹按钮 */}
          {data && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Button
                  type="button"
                  variant={data.currentPath === '@computer' ? 'secondary' : 'outline'}
                  size="xs"
                  className="cursor-pointer"
                  onClick={() => loadDir('@computer')}
                >
                  <HardDrive size={13} />
                  <span>此电脑</span>
                </Button>
                {data.quickLinks.map((q) => (
                  <Button
                    key={q.path}
                    type="button"
                    variant={data.currentPath === q.path ? 'secondary' : 'outline'}
                    size="xs"
                    className="cursor-pointer"
                    onClick={() => loadDir(q.path)}
                  >
                    {q.kind === 'workspace' ? <Usb size={13} /> : <Folder size={13} />}
                    <span>{q.label}</span>
                  </Button>
                ))}
              </div>

              <Button
                type="button"
                variant={creating ? 'default' : 'outline'}
                size="xs"
                disabled={!canCreateHere}
                title={canCreateHere ? '在当前目录下新建文件夹' : '请先进入某个磁盘或快捷目录再新建'}
                className="cursor-pointer shrink-0"
                onClick={() => {
                  setCreating((v) => !v);
                  setErr('');
                  window.setTimeout(() => newNameInputRef.current?.focus(), 40);
                }}
              >
                <FolderPlus size={13} />
                <span>新建文件夹</span>
              </Button>
            </div>
          )}

          {/* 内联新建文件夹输入条 */}
          {creating && canCreateHere && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCreate(true);
              }}
              className="rounded-xl border border-border bg-muted/40 p-2.5 space-y-2"
            >
              <div className="text-[11.5px] text-muted-foreground truncate">
                新建位置：<span className="font-mono text-foreground/85">{data?.currentPath === '@workspace' ? 'U盘工作区' : data?.currentPath}</span>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  ref={newNameInputRef}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="输入项目/文件夹名称，例如：报销汇总、新网页项目"
                  className="h-8 text-xs rounded-xl bg-background"
                />
                <Button
                  type="submit"
                  size="xs"
                  disabled={submittingMkdir || !newName.trim()}
                  className="h-8 px-3 rounded-xl shrink-0 cursor-pointer"
                >
                  创建并使用
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-8 rounded-xl shrink-0 cursor-pointer"
                  onClick={() => { setCreating(false); setNewName(''); }}
                >
                  取消
                </Button>
              </div>
            </form>
          )}

          {/* 路径直输栏 */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadDir(pathInput.trim() || '@computer');
            }}
            className="flex items-center gap-2"
          >
            {data?.parentPath && (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="rounded-xl shrink-0 cursor-pointer"
                onClick={() => loadDir(data.parentPath!)}
                title="返回上一层"
              >
                <ArrowUp size={15} />
              </Button>
            )}
            <Input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="输入完整路径，如 C:\Users\xxx\Desktop"
              className="h-8 font-mono text-xs rounded-xl"
            />
            <Button type="submit" variant="outline" size="sm" className="h-8 rounded-xl shrink-0 cursor-pointer">
              前往
            </Button>
          </form>

          {err && (
            <div className="rounded-xl border border-status-error-border bg-status-error-muted px-3 py-1.5 text-xs text-status-error-foreground">
              {err}
            </div>
          )}

          {/* 目录列表 */}
          <div className="max-h-60 min-h-[180px] overflow-y-auto space-y-1 pr-1">
            {loading ? (
              <div className="py-12 text-center text-xs text-muted-foreground">读取目录中…</div>
            ) : !data?.entries.length ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                该目录下没有子文件夹，可点击上方「新建文件夹」创建项目目录
              </div>
            ) : (
              data.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => loadDir(entry.path)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px]',
                    'hover:bg-accent transition-colors cursor-pointer bg-transparent border-0 text-foreground',
                  )}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    {data.currentPath === '@computer' ? (
                      <HardDrive size={16} className="shrink-0 text-muted-foreground" />
                    ) : (
                      <Folder size={16} className="shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{entry.name}</span>
                  </span>
                  {typeof entry.freeGb === 'number' && entry.freeGb >= 0 && (
                    <span className="text-[11px] text-muted-foreground shrink-0">可用 {entry.freeGb} GB</span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-border sm:items-center sm:justify-between">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-mono text-muted-foreground truncate">
              {data?.currentPath === '@workspace'
                ? 'U盘工作区（随盘携带）'
                : data?.currentPath === '@computer'
                  ? '请点击进入具体磁盘或文件夹'
                  : data?.currentPath || ''}
            </span>
            {canCreateHere && data && (
              <button
                type="button"
                onClick={() => openInExplorer(data.currentPath).catch(() => {})}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer bg-transparent border-0"
                title="在 Windows 资源管理器中打开此目录"
              >
                <ArrowSquareOut size={13} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="outline" size="sm" className="cursor-pointer" onClick={onClose}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              className="cursor-pointer"
              disabled={!canCreateHere}
              onClick={() => {
                if (data && canCreateHere) {
                  onSelect(data.currentPath);
                  onClose();
                }
              }}
            >
              使用此目录
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
