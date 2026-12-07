import {
  Brain,
  CaretRight,
  Check,
  CheckCircle,
  Copy,
  Desktop,
  FileCode,
  FileText,
  FolderOpen,
  MagnifyingGlass,
  SpinnerGap,
  Terminal,
  Wrench,
  XCircle,
} from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Shimmer } from '@/components/ui/shimmer';
import { cn } from '@/lib/utils';
import type { TurnStep } from '@/types';

function formatSec(ms?: number) {
  const n = Number(ms) || 0;
  if (n < 1000) return '<1 秒';
  const s = Math.round(n / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r > 0 ? `${m} 分 ${r} 秒` : `${m} 分钟`;
}

function CopyMini({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch { /* ignore */ }
      }}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer bg-transparent border-0"
    >
      {copied ? <Check size={12} className="text-status-success" /> : <Copy size={12} />}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
}

function StepIcon({ name }: { name?: string }) {
  if (name === 'run_command') return <Terminal size={14} className="shrink-0 text-muted-foreground" />;
  if (name === 'get_system_info') return <Desktop size={14} className="shrink-0 text-muted-foreground" />;
  if (name === 'list_directory') return <FolderOpen size={14} className="shrink-0 text-muted-foreground" />;
  if (name === 'read_file') return <FileText size={14} className="shrink-0 text-muted-foreground" />;
  if (name === 'search_files') return <MagnifyingGlass size={14} className="shrink-0 text-muted-foreground" />;
  if (name === 'write_file' || name === 'edit_file') return <FileCode size={14} className="shrink-0 text-muted-foreground" />;
  return <Wrench size={14} className="shrink-0 text-muted-foreground" />;
}

function getStepTarget(step: TurnStep) {
  const inp = step.input || {};
  if (step.name === 'run_command' && typeof inp.command === 'string') {
    return inp.command.length > 64 ? inp.command.slice(0, 61) + '…' : inp.command;
  }
  if (typeof inp.path === 'string' && inp.path) {
    const parts = inp.path.split(/[\\/]/);
    return parts[parts.length - 1] || inp.path;
  }
  if (typeof inp.query === 'string' && inp.query) return `"${inp.query}"`;
  return step.summary || '';
}

function ThinkingRow({ step }: { step: TurnStep }) {
  const isRunning = step.status === 'running';
  const [expanded, setExpanded] = useState(false);
  const body = (step.text || '').trim();

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 min-h-[28px] text-xs hover:bg-muted/40 transition-colors cursor-pointer bg-transparent border-0 text-left"
      >
        <Brain size={14} className="shrink-0 text-muted-foreground" />
        <span className="truncate flex-1 text-muted-foreground/80">
          {isRunning ? (
            <Shimmer duration={1.6}>正在深度思考…</Shimmer>
          ) : (
            `思考过程${step.durationMs ? ` · ${formatSec(step.durationMs)}` : ''}`
          )}
        </span>
        <CaretRight
          size={12}
          className={cn('shrink-0 text-muted-foreground/60 transition-transform duration-150', expanded && 'rotate-90')}
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && body && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            style={{ overflow: 'hidden' }}
          >
            <div className="ml-5 my-1 rounded-lg border border-border/50 bg-muted/30 px-3 py-2 text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto xz-selectable">
              <div className="flex justify-end mb-1">
                <CopyMini text={body} />
              </div>
              {body}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ToolRow({ step }: { step: TurnStep }) {
  const isRunning = step.status === 'running';
  const isErr = step.status === 'failed' || step.status === 'denied';
  const hasDiff = Boolean(step.diff && step.diff.rows.length > 0);
  const [expanded, setExpanded] = useState(isErr || hasDiff);
  const target = getStepTarget(step);

  // 运行中的命令自动显示滚动尾 5 行（对标 CodePilot ToolActionsGroup）
  const liveTail = isRunning && step.output
    ? step.output.split('\n').slice(-5).join('\n')
    : '';

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 min-h-[28px] text-xs hover:bg-muted/40 transition-colors cursor-pointer bg-transparent border-0 text-left"
      >
        <StepIcon name={step.name} />
        <span className="font-medium text-foreground/85 shrink-0">{step.label || step.name}</span>
        {target && (
          <span className="font-mono text-muted-foreground/75 truncate flex-1">{target}</span>
        )}
        <span className="shrink-0 inline-flex items-center gap-1 ml-auto">
          {step.diff && (
            <span className="font-mono text-[11px] mr-1">
              <span className="text-status-success-foreground">+{step.diff.added}</span>{' '}
              <span className="text-status-error-foreground">-{step.diff.removed}</span>
            </span>
          )}
          {isRunning && <SpinnerGap size={13} className="animate-spin text-muted-foreground" />}
          {step.status === 'done' && <CheckCircle size={13} className="text-status-success" />}
          {isErr && <XCircle size={13} className="text-status-error" />}
          {step.status === 'waiting_approval' && (
            <span className="text-[11px] text-status-warning-foreground">等待确认</span>
          )}
        </span>
      </button>

      {/* 运行中命令的实时滚动预览 */}
      {isRunning && liveTail && !expanded && (
        <div className="ml-6 mt-1 mb-1.5 rounded-lg bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground/80 max-h-28 overflow-auto whitespace-pre-wrap break-all xz-selectable">
          {liveTail}
        </div>
      )}

      {/* 展开详情（Diff / 输入参数 / 完整输出，100% 可自由复制） */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            style={{ overflow: 'hidden' }}
          >
            <div className="ml-5 my-1.5 rounded-xl border border-border/60 bg-muted/30 p-2.5 space-y-2 max-h-80 overflow-auto xz-selectable">
              {step.diff && step.diff.rows.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1.5 px-1">
                    <span className="font-mono truncate">{step.diff.filePath}</span>
                    <CopyMini text={step.diff.rows.map((r) => r.text).join('\n')} />
                  </div>
                  <pre className="m-0 rounded-lg overflow-x-auto text-[11.5px] font-mono leading-relaxed xz-selectable">
                    {step.diff.rows.map((row, idx) => (
                      <div
                        key={idx}
                        className={cn(
                          'px-2',
                          row.kind === 'add'
                            ? 'xz-diff-add'
                            : row.kind === 'remove'
                              ? 'xz-diff-remove'
                              : 'text-muted-foreground',
                        )}
                      >
                        {row.text}
                      </div>
                    ))}
                  </pre>
                </div>
              ) : (
                <>
                  {step.input && Object.keys(step.input).length > 0 && (
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                        <span>{step.name === 'run_command' ? '命令' : '参数'}</span>
                        <CopyMini
                          text={
                            typeof step.input.command === 'string'
                              ? step.input.command
                              : JSON.stringify(step.input, null, 2)
                          }
                        />
                      </div>
                      <pre className="m-0 rounded-lg bg-background/80 border border-border/50 px-2.5 py-1.5 font-mono text-[11.5px] text-foreground/90 whitespace-pre-wrap break-all xz-selectable">
                        {typeof step.input.command === 'string'
                          ? `$ ${step.input.command}`
                          : JSON.stringify(step.input, null, 2)}
                      </pre>
                    </div>
                  )}
                  {step.output && (
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                        <span>输出</span>
                        <CopyMini text={step.output} />
                      </div>
                      <pre
                        className={cn(
                          'm-0 rounded-lg bg-background/80 border border-border/50 px-2.5 py-1.5 font-mono text-[11.5px] whitespace-pre-wrap break-words xz-selectable',
                          isErr ? 'text-status-error-foreground' : 'text-foreground/85',
                        )}
                      >
                        {step.output}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface TurnTimelineProps {
  steps: TurnStep[];
  isRunning: boolean;
  startedAt?: number;
  durationMs?: number;
}

/**
 * 适配自 CodePilot ToolActionsGroup：
 * 进行中默认展开实时展示步骤与滚动输出；工作结束后自动平滑折叠为一行摘要条，随时可点开复盘。
 */
export function TurnTimeline({ steps, isRunning, startedAt, durationMs }: TurnTimelineProps) {
  const [expanded, setExpanded] = useState<boolean>(isRunning);
  const [elapsed, setElapsed] = useState(0);
  const prevRunningRef = useRef(isRunning);

  // 工作状态变化：开始运行时自动展开，工作结束后自动平滑折叠过程，把视觉空间留给正文结果
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    if (isRunning && !wasRunning) {
      setExpanded(true);
    } else if (!isRunning && wasRunning) {
      setExpanded(false);
    }
    prevRunningRef.current = isRunning;
  }, [isRunning]);

  useEffect(() => {
    if (!isRunning || !startedAt) return;
    setElapsed(Date.now() - startedAt);
    const id = window.setInterval(() => setElapsed(Date.now() - startedAt), 1000);
    return () => window.clearInterval(id);
  }, [isRunning, startedAt]);

  if (!steps.length && !isRunning) return null;

  const toolSteps = steps.filter((s) => s.type === 'tool');
  const runningTool = [...toolSteps].reverse().find((s) => s.status === 'running' || s.status === 'waiting_approval');
  const uniqueToolNames = Array.from(new Set(toolSteps.map((s) => s.name).filter(Boolean))).slice(0, 3);

  const editedCount = new Set(
    toolSteps
      .filter((s) => (s.name === 'write_file' || s.name === 'edit_file') && s.status === 'done')
      .map((s) => String(s.input?.path || '')),
  ).size;

  const summaryLabel = isRunning
    ? runningTool
      ? `正在${runningTool.label || runningTool.name} · ${formatSec(elapsed)}`
      : `正在思考 · ${formatSec(elapsed)}`
    : [
        toolSteps.length > 0 ? `已完成 ${toolSteps.length} 步` : '已思考',
        editedCount > 0 ? `修改 ${editedCount} 个文件` : '',
        durationMs ? `用时 ${formatSec(durationMs)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

  return (
    <div className="mb-2.5 w-full">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className={cn(
          'group flex w-full items-center gap-2 rounded-lg px-2 py-1 text-xs transition-colors cursor-pointer bg-transparent border-0 text-left',
          !isRunning && !expanded ? 'hover:bg-muted/50' : 'hover:bg-muted/40',
        )}
      >
        {isRunning ? (
          <span className="inline-flex items-center justify-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground tabular-nums">
            {steps.length || '…'}
          </span>
        ) : (
          <CheckCircle size={14} weight="fill" className="shrink-0 text-status-success/85" />
        )}

        <span className="text-muted-foreground truncate">
          {isRunning ? <Shimmer duration={1.6}>{summaryLabel}</Shimmer> : summaryLabel}
        </span>

        {isRunning && runningTool && (
          <span className="text-muted-foreground/50 text-[11px] font-mono truncate max-w-[40%]">
            {getStepTarget(runningTool)}
          </span>
        )}

        {!isRunning && !expanded && uniqueToolNames.length > 0 && (
          <span className="inline-flex items-center gap-1 opacity-60">
            {uniqueToolNames.map((n) => (
              <StepIcon key={n} name={n} />
            ))}
          </span>
        )}

        <span className="ml-auto inline-flex items-center gap-1 shrink-0 text-[11px] text-muted-foreground/60">
          {!isRunning && (
            <span className="opacity-0 group-hover:opacity-100 transition-opacity">
              {expanded ? '收起过程' : '查看过程'}
            </span>
          )}
          <CaretRight
            size={12}
            className={cn(
              'shrink-0 text-muted-foreground/60 transition-transform duration-200',
              expanded && 'rotate-90',
            )}
          />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {expanded && steps.length > 0 && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            style={{ overflow: 'hidden' }}
          >
            <div className="ml-2 mt-1 border-l-2 border-border/60 pl-2 space-y-0.5">
              {steps.map((step) => {
                if (step.type === 'notice') {
                  return (
                    <div
                      key={step.id}
                      className="my-1 rounded-md bg-status-warning-muted px-2.5 py-1 text-xs text-status-warning-foreground"
                    >
                      {step.text}
                    </div>
                  );
                }
                if (step.type === 'thinking') {
                  return <ThinkingRow key={step.id} step={step} />;
                }
                return <ToolRow key={step.id} step={step} />;
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
