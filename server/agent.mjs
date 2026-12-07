import crypto from 'node:crypto';
import os from 'node:os';
import { getModelInfo, loadConfig } from './config.mjs';
import { buildSystemPrompt, generateSessionTitle, streamModelTurn } from './llm.mjs';
import { getSession, resolveSessionCwd, saveSession } from './storage.mjs';
import { needsApproval, runTool, TOOL_META } from './tools.mjs';

// 活跃运行实例表：支持中断停止 & 挂起等待用户审批
const activeRuns = new Map();

export function getActiveRun(runId) {
  return activeRuns.get(runId) || null;
}

export function stopRun(runId) {
  const run = activeRuns.get(runId);
  if (!run) return false;
  run.aborted = true;
  // 若正在等待审批，立即解除挂起
  for (const [, waiter] of run.approvals) {
    waiter.resolve({ approved: false, reason: '用户停止了任务' });
  }
  run.approvals.clear();
  try { run.abortController.abort(); } catch { /* ignore */ }
  return true;
}

export function resolveApproval(runId, approvalId, approved) {
  const run = activeRuns.get(runId);
  if (!run) return false;
  const waiter = run.approvals.get(approvalId);
  if (!waiter) return false;
  run.approvals.delete(approvalId);
  waiter.resolve({ approved: Boolean(approved) });
  return true;
}

export function stopAllRuns() {
  for (const runId of activeRuns.keys()) stopRun(runId);
}

/**
 * 把持久化的会话消息历史转为 Anthropic Messages API 格式
 * 非 supportsVision 模型跳过图片块，避免上游 400 报错
 */
function buildApiMessages(sessionMessages, supportsVision) {
  const apiMessages = [];
  for (const msg of sessionMessages) {
    if (msg.role === 'user') {
      const blocks = [];
      if (Array.isArray(msg.images) && msg.images.length) {
        if (supportsVision) {
          for (const img of msg.images) {
            if (img?.base64 && img?.mediaType) {
              blocks.push({
                type: 'image',
                source: { type: 'base64', media_type: img.mediaType, data: img.base64 },
              });
            }
          }
        } else {
          blocks.push({ type: 'text', text: `[用户附带了 ${msg.images.length} 张图片，但当前模型不支持识图，已跳过图片内容]` });
        }
      }
      if (msg.content) blocks.push({ type: 'text', text: msg.content });
      if (!blocks.length) blocks.push({ type: 'text', text: '请查看以上内容' });
      apiMessages.push({ role: 'user', content: blocks });
    } else if (msg.role === 'assistant') {
      // 历史助手消息仅保留最终正文摘要（避免把过长的历史 tool_result 撑爆上下文）
      const textParts = [];
      const toolSteps = (msg.steps || []).filter((s) => s.type === 'tool');
      if (toolSteps.length) {
        const brief = toolSteps
          .map((s) => `[曾调用 ${s.name}: ${s.summary || s.status}]`)
          .join(' ');
        textParts.push(brief);
      }
      if (msg.content) textParts.push(msg.content);
      const joined = textParts.join('\n').trim();
      if (joined) {
        apiMessages.push({ role: 'assistant', content: joined });
      }
    }
  }
  return apiMessages;
}

export async function executeChatTurn({
  sessionId,
  content,
  images = [],
  modelId,
  permissionMode,
  cwd,
  sendEvent,
}) {
  const session = getSession(sessionId);
  if (!session) throw new Error('会话不存在');

  const cfg = loadConfig();
  const chosenModelId = modelId || session.model || cfg.defaultModel || 'deepseek-flash';
  const modelInfo = getModelInfo(chosenModelId);
  const chosenPermission = permissionMode || session.permissionMode || cfg.defaultPermissionMode || 'auto';
  if (cwd && typeof cwd === 'string') session.cwd = cwd;
  session.model = modelInfo.id;
  session.permissionMode = chosenPermission;

  // 若携带图片但选择了不支持识图的模型（例如 DeepSeek V4 Pro），明确拦截提示
  if (images.length > 0 && !modelInfo.supportsVision) {
    throw new Error(`当前模型「${modelInfo.label}」不支持识图，请切换为支持识图的模型后再发送图片。`);
  }

  const cwdInfo = resolveSessionCwd(session.cwd);
  const userMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: String(content || '').trim(),
    images: images.map((img) => ({
      name: img.name || '截图.png',
      mediaType: img.mediaType || 'image/png',
      base64: img.base64,
    })),
    createdAt: Date.now(),
  };

  const assistantMessage = {
    id: crypto.randomUUID(),
    role: 'assistant',
    model: modelInfo.id,
    content: '',
    steps: [],
    status: 'running',
    error: '',
    createdAt: Date.now(),
    durationMs: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
  };

  const isFirstTurn = session.messages.length === 0;
  session.messages.push(userMessage, assistantMessage);
  saveSession(session);

  const runId = crypto.randomUUID();
  const abortController = new AbortController();
  const runState = {
    runId,
    sessionId,
    abortController,
    aborted: false,
    approvals: new Map(),
  };
  activeRuns.set(runId, runState);

  sendEvent('turn_start', {
    runId,
    sessionId,
    userMessage,
    assistantMessageId: assistantMessage.id,
    model: modelInfo.id,
    cwdInfo,
  });

  // 判断本轮是否需要结合内容自动命名（未手动锁定且当前仍为默认“新对话”）
  const shouldAutoTitle = !session.titleLocked && (isFirstTurn || !session.title || session.title === '新对话');

  const startedAt = Date.now();
  const system = buildSystemPrompt({
    cwd: cwdInfo.path,
    hostName: os.hostname(),
    cwdExists: cwdInfo.exists,
    originalCwd: cwdInfo.originalPath,
  });

  // 当前对话上下文（本回合内包含完整 tool_use / tool_result）
  const apiMessages = buildApiMessages(session.messages.slice(0, -1), modelInfo.supportsVision);
  const MAX_ROUNDS = 24;
  let activeModelId = modelInfo.id;

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (runState.aborted) break;

      let thinkingStep = null;
      let roundText = '';

      const callModel = async (targetModelId) => {
        return await streamModelTurn({
          modelId: targetModelId,
          system,
          messages: apiMessages,
          signal: abortController.signal,
          onThinkingDelta: (delta) => {
            if (!thinkingStep) {
              thinkingStep = {
                id: crypto.randomUUID(),
                type: 'thinking',
                text: '',
                status: 'running',
                startedAt: Date.now(),
              };
              assistantMessage.steps.push(thinkingStep);
            }
            thinkingStep.text += delta;
            sendEvent('thinking_delta', { stepId: thinkingStep.id, delta });
          },
          onTextDelta: (delta) => {
            if (thinkingStep && thinkingStep.status === 'running') {
              thinkingStep.status = 'done';
              thinkingStep.durationMs = Date.now() - thinkingStep.startedAt;
              sendEvent('thinking_done', { stepId: thinkingStep.id, durationMs: thinkingStep.durationMs });
            }
            roundText += delta;
            assistantMessage.content += delta;
            sendEvent('text_delta', { delta });
          },
        });
      };

      let result;
      try {
        result = await callModel(activeModelId);
      } catch (err) {
        // 如果 DeepSeek 临时故障、配置了 MiMo 密钥且开启自动回退 -> 切 MiMo 备用通道继续
        const canFallback =
          !runState.aborted &&
          round === 0 &&
          err?.retryable &&
          cfg.autoFallbackToMimo &&
          activeModelId.startsWith('deepseek') &&
          Boolean(cfg.mimoApiKey);

        if (canFallback) {
          activeModelId = 'mimo-v2.6-flash';
          assistantMessage.model = activeModelId;
          const noticeStep = {
            id: crypto.randomUUID(),
            type: 'notice',
            text: `DeepSeek 暂时不可用（${err.message}），已自动切换备用通道 MiMo V2.6 Flash`,
            status: 'done',
          };
          assistantMessage.steps.push(noticeStep);
          sendEvent('notice', noticeStep);
          result = await callModel(activeModelId);
        } else {
          throw err;
        }
      }

      if (thinkingStep && thinkingStep.status === 'running') {
        thinkingStep.status = 'done';
        thinkingStep.durationMs = Date.now() - thinkingStep.startedAt;
        sendEvent('thinking_done', { stepId: thinkingStep.id, durationMs: thinkingStep.durationMs });
      }

      assistantMessage.usage.inputTokens += result.usage.inputTokens || 0;
      assistantMessage.usage.outputTokens += result.usage.outputTokens || 0;

      const toolUses = result.contentBlocks.filter((b) => b.type === 'tool_use');
      if (!toolUses.length) {
        break;
      }

      // 还有后续工具调用：如果这一轮输出了过渡文字，记录分隔并把完整 assistant blocks 放进消息链
      if (roundText.trim()) {
        assistantMessage.content += '\n\n';
        sendEvent('text_delta', { delta: '\n\n' });
      }

      apiMessages.push({
        role: 'assistant',
        content: result.contentBlocks.map((b) => {
          if (b.type === 'thinking') {
            const obj = { type: 'thinking', thinking: b.thinking };
            if (b.signature) obj.signature = b.signature;
            return obj;
          }
          if (b.type === 'text') return { type: 'text', text: b.text };
          return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
        }),
      });

      const toolResultBlocks = [];

      for (const tu of toolUses) {
        if (runState.aborted) break;

        const meta = TOOL_META[tu.name] || { label: tu.name, category: 'command' };
        const approvalCheck = needsApproval(tu.name, tu.input, chosenPermission);

        const step = {
          id: tu.id,
          type: 'tool',
          name: tu.name,
          label: meta.label,
          category: meta.category,
          input: tu.input || {},
          output: '',
          summary: '',
          diff: null,
          risk: approvalCheck.risk,
          status: approvalCheck.required ? 'waiting_approval' : 'running',
          startedAt: Date.now(),
          durationMs: 0,
        };
        assistantMessage.steps.push(step);
        sendEvent('tool_start', { step });

        let approved = true;
        if (approvalCheck.required) {
          const approvalId = tu.id;
          sendEvent('tool_approval_required', {
            runId,
            approvalId,
            stepId: step.id,
            toolName: tu.name,
            label: meta.label,
            input: tu.input,
            risk: approvalCheck.risk,
          });
          const decision = await new Promise((resolve) => {
            runState.approvals.set(approvalId, { resolve });
          });
          approved = decision.approved;
          sendEvent('tool_approval_resolved', {
            approvalId,
            stepId: step.id,
            approved,
          });
        }

        if (!approved || runState.aborted) {
          step.status = runState.aborted ? 'stopped' : 'denied';
          step.summary = runState.aborted ? '已停止' : '用户已拒绝';
          step.output = runState.aborted ? '用户停止了本次执行。' : '用户拒绝执行此操作。';
          step.durationMs = Date.now() - step.startedAt;
          sendEvent('tool_result', { step });
          toolResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            is_error: true,
            content: step.output,
          });
          continue;
        }

        step.status = 'running';
        try {
          const toolOut = await runTool(tu.name, tu.input, {
            cwd: cwdInfo.path,
            signal: abortController.signal,
            onOutput: (chunk) => {
              step.output += chunk;
              sendEvent('tool_output_delta', { stepId: step.id, delta: chunk });
            },
          });
          step.output = toolOut.text || step.output;
          step.summary = toolOut.summary || '已完成';
          step.diff = toolOut.diff || null;
          step.status = toolOut.isError ? 'failed' : 'done';
          step.durationMs = Date.now() - step.startedAt;
          sendEvent('tool_result', { step });
          toolResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            is_error: Boolean(toolOut.isError),
            content: String(toolOut.text || '').slice(0, 32000),
          });
        } catch (toolErr) {
          const msg = toolErr instanceof Error ? toolErr.message : String(toolErr);
          step.status = 'failed';
          step.summary = '执行出错';
          step.output = msg;
          step.durationMs = Date.now() - step.startedAt;
          sendEvent('tool_result', { step });
          toolResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            is_error: true,
            content: `工具执行失败：${msg}`,
          });
        }
        saveSession(session);
      }

      apiMessages.push({ role: 'user', content: toolResultBlocks });
    }

    assistantMessage.content = assistantMessage.content.trim();
    assistantMessage.status = runState.aborted ? 'stopped' : 'done';
    assistantMessage.durationMs = Date.now() - startedAt;

    // 同步检查磁盘上的 titleLocked，避免覆盖用户刚刚手动改过的名字
    const latestMeta = getSession(sessionId);
    if (latestMeta?.titleLocked) {
      session.title = latestMeta.title;
      session.titleLocked = true;
    } else if (shouldAutoTitle && !runState.aborted) {
      try {
        const toolSummary = (assistantMessage.steps || [])
          .filter((s) => s.type === 'tool')
          .map((s) => `${s.label || s.name}(${s.summary || s.status})`)
          .slice(0, 5)
          .join('，');
        const newTitle = await generateSessionTitle({
          userText: userMessage.content,
          assistantText: assistantMessage.content,
          toolSummary,
        });
        if (newTitle && !getSession(sessionId)?.titleLocked) {
          session.title = newTitle;
          sendEvent('session_titled', { sessionId, title: newTitle });
        }
      } catch { /* ignore */ }
    }

    saveSession(session);
    sendEvent('turn_complete', {
      runId,
      sessionId,
      message: assistantMessage,
    });
  } catch (err) {
    const isAbort = runState.aborted || err?.name === 'AbortError';
    assistantMessage.status = isAbort ? 'stopped' : 'failed';
    assistantMessage.error = isAbort ? '' : (err instanceof Error ? err.message : String(err));
    assistantMessage.durationMs = Date.now() - startedAt;
    const latestMeta = getSession(sessionId);
    if (latestMeta?.titleLocked) {
      session.title = latestMeta.title;
      session.titleLocked = true;
    }
    saveSession(session);
    if (isAbort) {
      sendEvent('turn_complete', { runId, sessionId, message: assistantMessage });
    } else {
      sendEvent('turn_error', {
        runId,
        sessionId,
        error: assistantMessage.error,
        message: assistantMessage,
      });
    }
  } finally {
    activeRuns.delete(runId);
  }
}
