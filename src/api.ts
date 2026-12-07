import type {
  BalanceSnapshot,
  FsBrowseData,
  ImageAttachment,
  PermissionMode,
  PublicConfig,
  SessionDetail,
  SessionMeta,
} from './types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const json = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
  if (!resp.ok || json?.ok === false) {
    throw new Error(json?.error || json?.result?.reason || `请求失败（HTTP ${resp.status}）`);
  }
  return json.data as T;
}

export function getConfig() {
  return apiJson<PublicConfig>('/api/config');
}

export function saveConfig(patch: Record<string, unknown>) {
  return apiJson<PublicConfig>('/api/config', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function importLegacyKeys() {
  const resp = await fetch('/api/config/import-legacy', { method: 'POST' });
  const json = await resp.json();
  return json as {
    ok: boolean;
    result: { imported: boolean; deepseekImported?: boolean; mimoImported?: boolean; reason?: string };
    data: PublicConfig;
  };
}

export function testProvider(provider: 'deepseek' | 'mimo') {
  return apiJson<{ ok: boolean; latencyMs: number; message: string }>('/api/config/test', {
    method: 'POST',
    body: JSON.stringify({ provider }),
  });
}

export function getRules() {
  return apiJson<{ text: string }>('/api/rules');
}

export function saveRules(text: string) {
  return fetch('/api/rules', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  }).then((r) => {
    if (!r.ok) throw new Error(`保存规则失败（HTTP ${r.status}）`);
  });
}

export function listSessions(query = '') {
  const q = query ? `?q=${encodeURIComponent(query)}` : '';
  return apiJson<SessionMeta[]>(`/api/sessions${q}`);
}

export function createSession(opts: { cwd?: string; model?: string; permissionMode?: PermissionMode; title?: string } = {}) {
  return apiJson<SessionDetail>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

export function getSession(id: string) {
  return apiJson<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`);
}

export function updateSession(
  id: string,
  patch: { title?: string; manual?: boolean; cwd?: string; model?: string; permissionMode?: PermissionMode },
) {
  return apiJson<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteSession(id: string) {
  return fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => {
    if (!r.ok) throw new Error(`删除失败（HTTP ${r.status}）`);
  });
}

export function exportSession(id: string, saveToDesktop = false) {
  return apiJson<{ filePath?: string; markdown: string }>(`/api/sessions/${encodeURIComponent(id)}/export`, {
    method: 'POST',
    body: JSON.stringify({ saveToDesktop }),
  });
}

export function browseFs(targetPath = '@computer') {
  return apiJson<FsBrowseData>(`/api/fs/browse?path=${encodeURIComponent(targetPath)}`);
}

export function createFolder(parentPath: string, name: string) {
  return apiJson<{ path: string; name: string }>('/api/fs/mkdir', {
    method: 'POST',
    body: JSON.stringify({ parentPath, name }),
  });
}

export function openInExplorer(targetPath: string) {
  return apiJson<{ path: string }>('/api/fs/open-explorer', {
    method: 'POST',
    body: JSON.stringify({ targetPath }),
  });
}

export function approveTool(runId: string, approvalId: string, approved: boolean) {
  return fetch(`/api/runs/${encodeURIComponent(runId)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approvalId, approved }),
  });
}

export function stopRun(runId: string) {
  return fetch(`/api/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST' });
}

export function shutdownSystem() {
  return fetch('/api/system/shutdown', { method: 'POST' });
}

export async function getBalance(
  provider: 'deepseek' | 'mimo' = 'deepseek',
  sessionId?: string | null,
  refresh = false,
): Promise<BalanceSnapshot> {
  const qs = new URLSearchParams();
  qs.set('provider', provider);
  if (sessionId) qs.set('session', sessionId);
  if (refresh) qs.set('refresh', '1');
  const res = await fetch(`/api/balance?${qs.toString()}`, { cache: 'no-store' });
  const json = await res.json();
  if (!res.ok || json.ok === false) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  return json as BalanceSnapshot;
}

export async function streamChatTurn(
  sessionId: string,
  payload: {
    content: string;
    images: ImageAttachment[];
    model: string;
    permissionMode: PermissionMode;
    cwd: string;
  },
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  const resp = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!resp.ok || !resp.body) {
    throw new Error(`无法建立对话流（HTTP ${resp.status}）`);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatch = (chunk: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const raw = dataLines.join('\n');
    if (!raw) return;
    try {
      onEvent(eventName, JSON.parse(raw));
    } catch { /* ignore malformed */ }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || '';
    for (const part of parts) {
      if (part.trim()) dispatch(part);
    }
  }
  if (buffer.trim()) dispatch(buffer);
}
