import os from 'node:os';
import { getModelInfo, loadConfig, loadRules } from './config.mjs';
import { TOOL_DEFINITIONS } from './tools.mjs';

async function fetchWithTimeout(url, timeoutMs, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function resolveProvider(modelId, cfg = loadConfig()) {
  const info = getModelInfo(modelId);
  if (info.provider === 'mimo') {
    return {
      provider: 'mimo',
      name: 'MiMo',
      baseUrl: cfg.mimoBaseUrl || 'https://api.xiaomimimo.com/anthropic',
      apiKey: cfg.mimoApiKey || '',
      model: info,
    };
  }
  return {
    provider: 'deepseek',
    name: 'DeepSeek',
    baseUrl: cfg.deepseekBaseUrl || 'https://api.deepseek.com/anthropic',
    apiKey: cfg.deepseekApiKey || '',
    model: info,
  };
}

export function buildSystemPrompt({ cwd, hostName, cwdExists, originalCwd }) {
  const customRules = loadRules().trim();
  const lines = [
    '你是「小张 Agent」，运行在 Windows 下的本地智能体，由 DeepSeek 内核驱动。',
    '【核心工作方式】',
    '1. 你的内部思考过程（Thinking）与全部回答必须严格使用简体中文，简洁清晰，不堆砌废话。',
    '2. 你正在帮别人解决电脑、办公文件、系统排障或编程问题：',
    '   - 优先用只读工具（get_system_info / list_directory / read_file / search_files）了解现场情况；',
    '   - 涉及修改文件或执行命令时，动作尽量最小、可逆，并向用户交代做了什么；',
    '   - 排查结束后给出简明结论与验证建议。',
    `3. 当前电脑主机名：${hostName}（Windows ${os.release()}）；当前工作目录：${cwd}${!cwdExists && originalCwd ? `（注：本会话原先绑定的是另一台电脑的目录 ${originalCwd}，在当前电脑不存在，已回退到 U 盘工作区）` : ''}。编写 PowerShell 命令时请兼容 Windows PowerShell 5.1（勿使用仅 PowerShell 7 支持的 && / ?? 语法）。`,
  ];
  if (customRules) {
    lines.push('', '【用户自定义规则】', customRules);
  }
  return lines.join('\n');
}

/**
 * 流式调用 DeepSeek / MiMo（Anthropic Messages API 兼容协议）
 * 统一解析 thinking_delta / text_delta / tool_use / input_json_delta
 */
export async function streamModelTurn({
  modelId,
  system,
  messages,
  tools = TOOL_DEFINITIONS,
  signal,
  onThinkingDelta,
  onTextDelta,
}) {
  const cfg = loadConfig();
  const target = resolveProvider(modelId, cfg);
  if (!target.apiKey) {
    throw new Error(`还没有配置 ${target.name} API Key，请点击左下角「设置」填写密钥（或一键从旧版导入）。`);
  }

  const useThinking = cfg.enableThinking !== false;
  const body = {
    model: target.model.id,
    max_tokens: target.model.maxTokens || 8192,
    system,
    messages,
    stream: true,
  };
  if (tools && tools.length) body.tools = tools;
  if (useThinking && target.model.thinkingBudget > 0) {
    body.thinking = { type: 'enabled', budget_tokens: target.model.thinkingBudget };
    if (body.max_tokens <= target.model.thinkingBudget) {
      body.max_tokens = target.model.thinkingBudget + 4096;
    }
  }

  const url = `${target.baseUrl.replace(/\/+$/, '')}/v1/messages`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${target.apiKey}`,
      'x-api-key': target.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!resp.ok) {
    let errMsg = `HTTP ${resp.status}`;
    try {
      const text = await resp.text();
      try {
        const j = JSON.parse(text);
        errMsg = j?.error?.message || j?.message || errMsg;
      } catch {
        if (text) errMsg = `${errMsg}: ${text.slice(0, 220)}`;
      }
    } catch { /* ignore */ }
    const err = new Error(`${target.name} 返回错误：${errMsg}`);
    err.status = resp.status;
    err.retryable = resp.status === 429 || resp.status >= 500;
    throw err;
  }

  if (!resp.body) throw new Error('上游未返回流式响应体');

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const blocks = new Map(); // index -> block state
  let stopReason = '';
  let usage = { inputTokens: 0, outputTokens: 0 };

  function handleEvent(rawChunk) {
    let eventName = '';
    const dataLines = [];
    for (const line of rawChunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const dataStr = dataLines.join('\n');
    if (!dataStr || dataStr === '[DONE]') return;
    let payload;
    try { payload = JSON.parse(dataStr); } catch { return; }

    const type = payload.type || eventName;
    if (type === 'error') {
      const msg = payload?.error?.message || payload?.message || '上游流式返回错误';
      throw new Error(`${target.name} 错误：${msg}`);
    }
    if (type === 'message_start' && payload.message?.usage) {
      usage.inputTokens = Number(payload.message.usage.input_tokens || 0);
    } else if (type === 'content_block_start') {
      const idx = payload.index ?? blocks.size;
      const b = payload.content_block || {};
      if (b.type === 'thinking') {
        const item = { type: 'thinking', thinking: String(b.thinking || ''), signature: b.signature || '' };
        blocks.set(idx, item);
        if (item.thinking && onThinkingDelta) onThinkingDelta(item.thinking);
      } else if (b.type === 'text') {
        const item = { type: 'text', text: String(b.text || '') };
        blocks.set(idx, item);
        if (item.text && onTextDelta) onTextDelta(item.text);
      } else if (b.type === 'tool_use') {
        blocks.set(idx, {
          type: 'tool_use',
          id: b.id || `tool_${idx}_${Date.now()}`,
          name: b.name || '',
          inputJson: '',
          input: b.input && typeof b.input === 'object' && Object.keys(b.input).length ? b.input : null,
        });
      }
    } else if (type === 'content_block_delta') {
      const idx = payload.index;
      const item = blocks.get(idx);
      const d = payload.delta || {};
      if (!item) return;
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
        item.thinking += d.thinking;
        if (onThinkingDelta) onThinkingDelta(d.thinking);
      } else if (d.type === 'signature_delta' && typeof d.signature === 'string') {
        item.signature = (item.signature || '') + d.signature;
      } else if (d.type === 'text_delta' && typeof d.text === 'string') {
        item.text += d.text;
        if (onTextDelta) onTextDelta(d.text);
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        item.inputJson += d.partial_json;
      }
    } else if (type === 'message_delta') {
      if (payload.delta?.stop_reason) stopReason = payload.delta.stop_reason;
      if (payload.usage?.output_tokens != null) usage.outputTokens = Number(payload.usage.output_tokens || 0);
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      for (const p of parts) {
        if (p.trim()) handleEvent(p);
      }
    }
    if (buffer.trim()) handleEvent(buffer);
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }

  const ordered = Array.from(blocks.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => {
      if (b.type === 'tool_use') {
        let parsed = b.input || {};
        if (b.inputJson) {
          try { parsed = JSON.parse(b.inputJson); } catch { parsed = { _raw: b.inputJson }; }
        }
        return { type: 'tool_use', id: b.id, name: b.name, input: parsed };
      }
      return b;
    });

  return { contentBlocks: ordered, stopReason, usage, model: target.model.id };
}

export async function testProviderConnection(providerName) {
  const cfg = loadConfig();
  const modelId = providerName === 'mimo' ? 'mimo-v2.6-flash' : 'deepseek-flash';
  const target = resolveProvider(modelId, cfg);
  if (!target.apiKey) {
    return { ok: false, latencyMs: 0, message: `未填写 ${target.name} API Key` };
  }
  const startedAt = Date.now();
  try {
    const resp = await fetchWithTimeout(`${target.baseUrl.replace(/\/+$/, '')}/v1/messages`, 12000, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${target.apiKey}`,
        'x-api-key': target.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: 16,
        messages: [{ role: 'user', content: '回复OK' }],
      }),
    });
    const latencyMs = Date.now() - startedAt;
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, latencyMs, message: `HTTP ${resp.status}${txt ? `: ${txt.slice(0, 120)}` : ''}` };
    }
    return { ok: true, latencyMs, message: `连通正常（${modelId}）` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : '连接超时或网络不可用',
    };
  }
}

/**
 * 结合用户问题 + 工具执行情况 + 助手回复，生成精准的简体中文短标题（6-14 字）
 * 兼顾单字符串调用兼容与完整上下文摘要。
 */
export async function generateSessionTitle(input) {
  const payload =
    typeof input === 'string'
      ? { userText: input, assistantText: '', toolSummary: '' }
      : (input || {});

  const userClean = String(payload.userText || '').replace(/\s+/g, ' ').trim();
  const assistantClean = String(payload.assistantText || '').replace(/\s+/g, ' ').trim();
  const toolClean = String(payload.toolSummary || '').replace(/\s+/g, ' ').trim();

  if (!userClean && !assistantClean) return '图片排查';

  const promptParts = [];
  if (userClean) promptParts.push(`用户需求：${userClean.slice(0, 320)}`);
  if (toolClean) promptParts.push(`执行操作：${toolClean.slice(0, 200)}`);
  if (assistantClean) promptParts.push(`结果摘要：${assistantClean.slice(0, 360)}`);
  const contextText = promptParts.join('\n');

  const cfg = loadConfig();
  const candidates = [];
  if (cfg.deepseekApiKey) candidates.push('deepseek-flash');
  if (cfg.mimoApiKey) candidates.push('mimo-v2.6-flash');

  for (const modelId of candidates) {
    const target = resolveProvider(modelId, cfg);
    try {
      const resp = await fetchWithTimeout(`${target.baseUrl.replace(/\/+$/, '')}/v1/messages`, 5500, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${target.apiKey}`,
          'x-api-key': target.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 64,
          system:
            '你是侧栏对话标题生成器。请结合用户需求与处理结果，提炼一个精准、自然的简体中文短标题（6到14个字，例如“桌面生成A4文档”“排查C盘空间不足”“修复WiFi断连问题”）。只输出标题本身，不要引号、序号、标点或解释。',
          messages: [{ role: 'user', content: contextText }],
        }),
      });
      if (!resp.ok) continue;
      const j = await resp.json();
      const t = (j?.content || [])
        .filter((c) => c && c.type === 'text')
        .map((c) => c.text || '')
        .join(' ')
        .split(/\r?\n/)[0]
        .trim()
        .replace(/[*#"'「」『』《》【】。.!！?？：:；;]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 18);
      if (t && t !== '新对话') return t;
    } catch { /* try fallback */ }
  }

  const fallback = userClean || assistantClean;
  return fallback.length <= 16 ? fallback : fallback.slice(0, 15) + '…';
}
