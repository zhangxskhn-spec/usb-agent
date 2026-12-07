import { ArrowCounterClockwise, Check, Copy, WarningCircle } from '@phosphor-icons/react';
import { useState } from 'react';
import { ModelBrandIcon } from '@/components/brand/ModelBrandIcon';
import { Button } from '@/components/ui/button';
import type { ChatMessage, ModelInfo } from '@/types';
import { MarkdownView } from './MarkdownView';
import { TurnTimeline } from './TurnTimeline';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch { /* ignore */ }
      }}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer bg-transparent border-0"
      title="复制全文"
    >
      {copied ? <Check size={13} className="text-status-success" /> : <Copy size={13} />}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
}

interface MessageListProps {
  messages: ChatMessage[];
  models: ModelInfo[];
  activeRunId: string | null;
  onRetryLast: () => void;
}

export function MessageList({ messages, models, activeRunId, onRetryLast }: MessageListProps) {
  const modelLabel = (id?: string) => models.find((m) => m.id === id)?.label || id || '';

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-6 space-y-6">
      {messages.map((msg, idx) => {
        const isLast = idx === messages.length - 1;

        if (msg.role === 'user') {
          return (
            <div key={msg.id} className="flex justify-end">
              <div
                className="max-w-[82%] rounded-2xl px-4 py-2.5 text-[14px] leading-relaxed xz-selectable shadow-xs"
                style={{
                  background: 'var(--user-bubble)',
                  color: 'var(--user-bubble-foreground)',
                }}
              >
                {msg.images && msg.images.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {msg.images.map((img, i) => (
                      <img
                        key={i}
                        src={`data:${img.mediaType};base64,${img.base64}`}
                        alt={img.name}
                        className="max-h-48 max-w-full rounded-xl border border-white/15 object-contain"
                      />
                    ))}
                  </div>
                )}
                {msg.content && <div className="whitespace-pre-wrap break-words">{msg.content}</div>}
              </div>
            </div>
          );
        }

        const isRunning = msg.status === 'running' && isLast && Boolean(activeRunId);

        return (
          <div key={msg.id} className="space-y-1.5">
            <TurnTimeline
              steps={msg.steps || []}
              isRunning={isRunning}
              startedAt={msg.createdAt}
              durationMs={msg.durationMs}
            />

            {msg.content && <MarkdownView text={msg.content} />}

            {msg.status === 'stopped' && !msg.error && (
              <div className="text-xs text-muted-foreground pt-1">本次生成已手动停止。</div>
            )}

            {msg.error && (
              <div className="mt-2 rounded-2xl border border-status-error-border bg-status-error-muted p-3.5 flex items-start gap-2.5 xz-selectable">
                <WarningCircle size={18} weight="fill" className="shrink-0 mt-0.5 text-status-error-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-status-error-foreground">请求出错</div>
                  <div className="mt-0.5 text-xs text-foreground/90 break-words">{msg.error}</div>
                  {isLast && !activeRunId && (
                    <Button
                      type="button"
                      size="xs"
                      className="mt-2.5 cursor-pointer"
                      onClick={onRetryLast}
                    >
                      <ArrowCounterClockwise size={13} />
                      <span>重试这一次</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {!isRunning && (msg.content || msg.model) && (
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 pt-1 text-[11.5px] text-muted-foreground/80">
                {msg.content && <CopyButton text={msg.content} />}
                {msg.model && (
                  <span className="inline-flex items-center gap-1.5">
                    <ModelBrandIcon modelId={msg.model} size={13} />
                    <span>{modelLabel(msg.model)}</span>
                  </span>
                )}
                {msg.durationMs != null && msg.durationMs > 0 && (
                  <span className="tabular-nums">
                    {msg.durationMs < 1000 ? '<1s' : `${(msg.durationMs / 1000).toFixed(1)}s`}
                  </span>
                )}
                {msg.usage && (msg.usage.inputTokens > 0 || msg.usage.outputTokens > 0) && (
                  <span className="tabular-nums">
                    {(msg.usage.inputTokens + msg.usage.outputTokens).toLocaleString()} tokens
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
