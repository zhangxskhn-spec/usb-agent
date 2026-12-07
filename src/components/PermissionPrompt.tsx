import { CaretDown, CaretUp, ShieldWarning, TerminalWindow, Wrench } from '@phosphor-icons/react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { PendingApproval } from '@/types';

const MAX_INPUT_LINES = 7;
const MAX_INPUT_CHARS = 420;

interface PermissionPromptProps {
  pendingApproval: PendingApproval | null;
  onApprove: (runId: string, approvalId: string, approved: boolean) => void;
}

/**
 * 适配自 CodePilot PermissionPrompt：
 * 固定停靠在底部输入框正上方（而非埋在滚动消息流里），
 * 视觉克制、高危操作醒目标红、长命令自动折叠可展开。
 */
export function PermissionPrompt({ pendingApproval, onApprove }: PermissionPromptProps) {
  const [expanded, setExpanded] = useState(false);

  if (!pendingApproval) return null;

  const isHighRisk = pendingApproval.risk.level === 'high';
  const rawDisplay =
    typeof pendingApproval.input?.command === 'string'
      ? `$ ${pendingApproval.input.command}`
      : JSON.stringify(pendingApproval.input, null, 2);

  const lines = rawDisplay.split('\n');
  const isTruncated = lines.length > MAX_INPUT_LINES || rawDisplay.length > MAX_INPUT_CHARS;
  const displayText =
    !expanded && isTruncated
      ? lines.slice(0, MAX_INPUT_LINES).join('\n').slice(0, MAX_INPUT_CHARS) + '\n…'
      : rawDisplay;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-2 pt-1">
      <Alert
        data-xz-permission-prompt=""
        className={cn(
          'flex flex-col gap-2.5 rounded-2xl border px-4 py-3 shadow-sm xz-selectable',
          isHighRisk
            ? 'border-status-error-border bg-status-error-muted'
            : 'border-border bg-card',
        )}
      >
        {/* 标题行 */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isHighRisk ? (
              <ShieldWarning size={16} weight="fill" className="shrink-0 text-status-error-foreground" />
            ) : pendingApproval.toolName === 'run_command' ? (
              <TerminalWindow size={16} className="shrink-0 text-muted-foreground" />
            ) : (
              <Wrench size={16} className="shrink-0 text-muted-foreground" />
            )}
            <AlertDescription className="flex items-center gap-2 flex-wrap text-[13px] text-foreground">
              <span className={cn('font-medium', isHighRisk && 'text-status-error-foreground')}>
                {isHighRisk ? '高危操作拦截 · 请核对后再放行' : `请求执行：${pendingApproval.label}`}
              </span>
              <span
                className={cn(
                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-normal',
                  isHighRisk
                    ? 'bg-status-error/15 text-status-error-foreground'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {pendingApproval.risk.reason}
              </span>
            </AlertDescription>
          </div>
        </div>

        {/* 命令/参数预览（可自由选中复制） */}
        <div className="overflow-hidden rounded-xl border border-border/60 bg-muted/45">
          <pre
            className={cn(
              'm-0 overflow-x-auto whitespace-pre-wrap break-all px-3 py-2 font-mono text-xs text-foreground/90 xz-selectable',
              !expanded && 'max-h-36',
            )}
          >
            {displayText}
          </pre>
          {isTruncated && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex w-full items-center justify-center gap-1 border-t border-border/50 py-1 text-[11px] text-muted-foreground hover:bg-muted/80 transition-colors cursor-pointer bg-transparent"
            >
              {expanded ? <CaretUp size={12} /> : <CaretDown size={12} />}
              <span>{expanded ? '收起' : '展开全部'}</span>
            </button>
          )}
        </div>

        {/* 操作按钮（右侧对齐，CodePilot 胶囊按钮风格） */}
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs cursor-pointer"
            onClick={() => onApprove(pendingApproval.runId, pendingApproval.approvalId, false)}
          >
            拒绝
          </Button>
          <Button
            type="button"
            variant={isHighRisk ? 'destructive' : 'default'}
            size="sm"
            className="h-8 text-xs cursor-pointer"
            onClick={() => onApprove(pendingApproval.runId, pendingApproval.approvalId, true)}
          >
            {isHighRisk ? '确认风险，允许这一次' : '允许执行'}
          </Button>
        </div>
      </Alert>
    </div>
  );
}
