import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DATA_DIR,
  SESSIONS_DIR,
  WORKSPACE_DIR,
  atomicWriteFile,
  ensureDataDirs,
  loadConfig,
} from './config.mjs';

const INDEX_FILE = path.join(DATA_DIR, 'index.json');

function sessionFilePath(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('Invalid session id');
  return path.join(SESSIONS_DIR, `${safe}.json`);
}

function readIndex() {
  ensureDataDirs();
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (Array.isArray(parsed)) return parsed;
  } catch { /* rebuild below */ }
  return rebuildIndex();
}

function writeIndex(list) {
  const sorted = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  atomicWriteFile(INDEX_FILE, JSON.stringify(sorted, null, 2) + '\n');
  return sorted;
}

function toMeta(session) {
  const msgCount = Array.isArray(session.messages) ? session.messages.length : 0;
  return {
    id: session.id,
    title: session.title || '新对话',
    titleLocked: Boolean(session.titleLocked),
    createdAt: session.createdAt || Date.now(),
    updatedAt: session.updatedAt || Date.now(),
    hostName: session.hostName || os.hostname(),
    cwd: session.cwd || '@workspace',
    model: session.model || 'deepseek-flash',
    permissionMode: session.permissionMode || 'auto',
    messageCount: msgCount,
  };
}

export function rebuildIndex() {
  ensureDataDirs();
  const list = [];
  try {
    for (const file of fs.readdirSync(SESSIONS_DIR)) {
      if (!file.endsWith('.json')) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, file), 'utf8'));
        if (s && s.id) list.push(toMeta(s));
      } catch { /* skip corrupt */ }
    }
  } catch { /* ignore */ }
  return writeIndex(list);
}

export function listSessions(query = '') {
  const q = String(query || '').trim().toLowerCase();
  const list = readIndex();
  if (!q) return list;

  // 支持 1 个汉字的标题与全文搜索
  const matched = [];
  for (const meta of list) {
    if (
      String(meta.title || '').toLowerCase().includes(q) ||
      String(meta.hostName || '').toLowerCase().includes(q) ||
      String(meta.cwd || '').toLowerCase().includes(q)
    ) {
      matched.push({ ...meta, snippet: '' });
      continue;
    }
    const full = getSession(meta.id);
    if (!full || !Array.isArray(full.messages)) continue;
    let snippet = '';
    for (const m of full.messages) {
      const content = String(m.content || '');
      const idx = content.toLowerCase().indexOf(q);
      if (idx >= 0) {
        const start = Math.max(0, idx - 18);
        const end = Math.min(content.length, idx + q.length + 36);
        snippet = (start > 0 ? '…' : '') + content.slice(start, end).replace(/\s+/g, ' ') + (end < content.length ? '…' : '');
        break;
      }
    }
    if (snippet) matched.push({ ...meta, snippet });
  }
  return matched;
}

export function createSession(opts = {}) {
  ensureDataDirs();
  const cfg = loadConfig();
  const now = Date.now();
  const session = {
    id: crypto.randomUUID(),
    title: String(opts.title || '新对话').trim() || '新对话',
    titleLocked: false,
    createdAt: now,
    updatedAt: now,
    hostName: os.hostname(),
    cwd: typeof opts.cwd === 'string' && opts.cwd.trim() ? opts.cwd.trim() : '@workspace',
    model: typeof opts.model === 'string' && opts.model.trim() ? opts.model.trim() : cfg.defaultModel,
    permissionMode: opts.permissionMode || cfg.defaultPermissionMode || 'auto',
    messages: [],
  };
  atomicWriteFile(sessionFilePath(session.id), JSON.stringify(session, null, 2) + '\n');
  const idx = readIndex();
  idx.unshift(toMeta(session));
  writeIndex(idx);
  return session;
}

export function getSession(id) {
  try {
    const raw = fs.readFileSync(sessionFilePath(id), 'utf8');
    const session = JSON.parse(raw);
    if (!session || !session.id) return null;
    return session;
  } catch {
    return null;
  }
}

export function saveSession(session) {
  if (!session || !session.id) throw new Error('Missing session id');
  session.updatedAt = Date.now();
  atomicWriteFile(sessionFilePath(session.id), JSON.stringify(session, null, 2) + '\n');
  const idx = readIndex();
  const meta = toMeta(session);
  const pos = idx.findIndex((item) => item.id === session.id);
  if (pos >= 0) idx[pos] = meta;
  else idx.unshift(meta);
  writeIndex(idx);
  return session;
}

export function updateSessionMeta(id, patch) {
  const session = getSession(id);
  if (!session) return null;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    session.title = patch.title.trim().slice(0, 60);
    if (patch.manual === true) session.titleLocked = true;
  }
  if (typeof patch.cwd === 'string' && patch.cwd.trim()) {
    session.cwd = patch.cwd.trim();
  }
  if (typeof patch.model === 'string' && patch.model.trim()) {
    session.model = patch.model.trim();
  }
  if (patch.permissionMode === 'manual' || patch.permissionMode === 'auto' || patch.permissionMode === 'allow_all') {
    session.permissionMode = patch.permissionMode;
  }
  return saveSession(session);
}

export function deleteSession(id) {
  const fp = sessionFilePath(id);
  try { fs.unlinkSync(fp); } catch { /* already gone */ }
  const idx = readIndex().filter((item) => item.id !== id);
  writeIndex(idx);
  return true;
}

export function resolveSessionCwd(cwd) {
  const raw = String(cwd || '').trim();
  if (!raw || raw === '@workspace') {
    return { path: WORKSPACE_DIR, isWorkspace: true, exists: true, label: 'U盘工作区' };
  }
  let exists = false;
  try { exists = fs.existsSync(raw) && fs.statSync(raw).isDirectory(); } catch { exists = false; }
  return {
    path: exists ? raw : WORKSPACE_DIR,
    originalPath: raw,
    isWorkspace: false,
    exists,
    label: path.basename(raw) || raw,
  };
}

export function exportSessionMarkdown(session) {
  const lines = [];
  lines.push(`# ${session.title || '现场排障记录'}`);
  lines.push('');
  lines.push(`- **时间**：${new Date(session.updatedAt || Date.now()).toLocaleString('zh-CN')}`);
  lines.push(`- **电脑主机**：${session.hostName || '未知'}`);
  lines.push(`- **工作目录**：${session.cwd === '@workspace' ? 'U盘工作区' : session.cwd}`);
  lines.push(`- **使用模型**：${session.model}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const m of session.messages || []) {
    if (m.role === 'user') {
      lines.push('## 需求 / 问题');
      lines.push('');
      lines.push(m.content || '（图片消息）');
      lines.push('');
    } else if (m.role === 'assistant') {
      lines.push('## 处理过程与结论');
      lines.push('');
      const toolSteps = (m.steps || []).filter((s) => s.type === 'tool');
      if (toolSteps.length) {
        lines.push('### 执行步骤');
        lines.push('');
        for (const step of toolSteps) {
          const target = step.input?.command || step.input?.path || step.input?.query || '';
          lines.push(`- **${step.label || step.name}**${target ? `：\`${String(target).slice(0, 120)}\`` : ''}（${step.status === 'done' ? '完成' : step.status === 'denied' ? '已拒绝' : step.status === 'failed' ? '失败' : step.status}）`);
        }
        lines.push('');
      }
      if (m.content) {
        lines.push(m.content);
        lines.push('');
      }
      if (m.error) {
        lines.push(`> 异常：${m.error}`);
        lines.push('');
      }
    }
  }
  return lines.join('\n');
}
