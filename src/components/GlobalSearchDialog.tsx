import { ChatText, Laptop, MagnifyingGlass } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { listSessions } from '@/api';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { SessionMeta } from '@/types';

interface GlobalSearchDialogProps {
  open: boolean;
  currentHostName: string;
  onOpenChange: (open: boolean) => void;
  onSelectSession: (id: string) => void;
}

/**
 * 适配自 CodePilot GlobalSearchDialog（Ctrl+K 全局搜索）：
 * 支持 1 个汉字即时全文搜索，点击或回车直达会话。
 */
export function GlobalSearchDialog({
  open,
  currentHostName,
  onOpenChange,
  onSelectSession,
}: GlobalSearchDialogProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SessionMeta[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const t = window.setTimeout(() => {
      listSessions(query)
        .then(setResults)
        .catch(() => setResults([]))
        .finally(() => setLoading(false));
    }, 120);
    return () => window.clearTimeout(t);
  }, [open, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="p-0 gap-0 overflow-hidden sm:max-w-lg rounded-2xl">
        <DialogHeader className="sr-only">
          <DialogTitle>搜索历史会话</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <MagnifyingGlass size={16} className="shrink-0 text-muted-foreground" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索历史对话标题或内容（1 字即可搜）…"
            className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {loading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">搜索中…</div>
          ) : results.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              {query ? '没有找到匹配的会话' : '暂无历史会话'}
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onSelectSession(s.id);
                    onOpenChange(false);
                  }}
                  className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-accent transition-colors cursor-pointer bg-transparent border-0"
                >
                  <ChatText size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-foreground truncate">{s.title}</span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground shrink-0">
                        <Laptop size={11} />
                        {s.hostName === currentHostName ? '本机' : s.hostName}
                      </span>
                    </div>
                    {s.snippet && (
                      <p className="mt-0.5 text-xs text-muted-foreground truncate m-0">{s.snippet}</p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
