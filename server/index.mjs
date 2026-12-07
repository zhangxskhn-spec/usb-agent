import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  PUBLIC_DIR,
  WORKSPACE_DIR,
  ensureDataDirs,
  getDesktopPath,
  getPublicConfig,
  getRealUserProfile,
  importLegacyKeys,
  loadRules,
  saveConfig,
  saveRules,
} from './config.mjs';
import {
  createSession,
  deleteSession,
  exportSessionMarkdown,
  getSession,
  listSessions,
  resolveSessionCwd,
  updateSessionMeta,
} from './storage.mjs';
import { testProviderConnection } from './llm.mjs';
import { getBalanceSnapshot, invalidateBalanceCache } from './balance.mjs';
import { executeChatTurn, resolveApproval, stopAllRuns, stopRun } from './agent.mjs';
import { killAllActiveChildren, listWindowsDrives } from './tools.mjs';
import { cleanupTempProfile, openAppWindow } from './browser.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体超过限制（最大 25MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function findFreePort(startPort) {
  return new Promise((resolve) => {
    let port = startPort;
    function tryPort() {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', () => {
        port += 1;
        tryPort();
      });
      srv.listen(port, '127.0.0.1', () => {
        const chosen = srv.address().port;
        srv.close(() => resolve(chosen));
      });
    }
    tryPort();
  });
}

async function handleBrowseFs(targetPath) {
  const profile = getRealUserProfile();
  const quickLinks = [
    { label: 'U盘工作区', path: '@workspace', kind: 'workspace' },
  ];
  if (profile) {
    for (const [label, sub] of [['桌面', 'Desktop'], ['文档', 'Documents'], ['下载', 'Downloads']]) {
      const full = path.join(profile, sub);
      if (fs.existsSync(full)) quickLinks.push({ label, path: full, kind: 'shortcut' });
    }
  }
  const drives = await listWindowsDrives();

  if (!targetPath || targetPath === '@computer') {
    return {
      currentPath: '@computer',
      parentPath: null,
      quickLinks,
      drives,
      entries: drives.map((d) => ({
        name: `${d.drive}${d.label ? ` (${d.label})` : ''}`,
        path: d.path,
        isDirectory: true,
        freeGb: d.freeGb,
      })),
    };
  }

  const realDir = targetPath === '@workspace' ? WORKSPACE_DIR : path.normalize(targetPath);
  if (!fs.existsSync(realDir) || !fs.statSync(realDir).isDirectory()) {
    throw new Error(`目录不存在：${realDir}`);
  }
  const parent = path.dirname(realDir);
  const parentPath = parent === realDir ? '@computer' : parent;
  const items = fs.readdirSync(realDir, { withFileTypes: true })
    .filter((ent) => ent.isDirectory() && !ent.name.startsWith('$') && ent.name !== 'System Volume Information')
    .map((ent) => ({
      name: ent.name,
      path: path.join(realDir, ent.name),
      isDirectory: true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  return {
    currentPath: targetPath === '@workspace' ? '@workspace' : realDir,
    realPath: realDir,
    parentPath,
    quickLinks,
    drives,
    entries: items.slice(0, 300),
  };
}

let serverRef = null;
let browserRef = null;

function performShutdown() {
  stopAllRuns();
  killAllActiveChildren();
  setTimeout(() => {
    try { if (serverRef) serverRef.close(); } catch { /* ignore */ }
    try { if (browserRef && browserRef.child && browserRef.child.pid) browserRef.child.kill(); } catch { /* ignore */ }
    setTimeout(() => {
      cleanupTempProfile();
      process.exit(0);
    }, 300);
  }, 150);
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch { /* ignore */ }
  const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let target = safePath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(PUBLIC_DIR, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px"><h2>前端尚未构建</h2><p>请先运行 <code>npm run build</code> 构建前端产物。</p></body>');
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const isAsset = pathname.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const { pathname, searchParams } = urlObj;
  const method = req.method || 'GET';

  try {
    // ── 健康检查与配置 ──────────────────────────────────────────
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, hostName: os.hostname(), pid: process.pid });
    }
    if (method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, { ok: true, data: getPublicConfig() });
    }
    if (method === 'PUT' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      saveConfig(body);
      invalidateBalanceCache();
      return sendJson(res, 200, { ok: true, data: getPublicConfig() });
    }
    if (method === 'POST' && pathname === '/api/config/import-legacy') {
      const result = importLegacyKeys();
      invalidateBalanceCache();
      return sendJson(res, 200, { ok: result.imported, result, data: getPublicConfig() });
    }
    if (method === 'GET' && pathname === '/api/balance') {
      const provider = searchParams.get('provider') === 'mimo' ? 'mimo' : 'deepseek';
      const force = searchParams.get('refresh') === '1';
      const sid = searchParams.get('session') || null;
      const snap = await getBalanceSnapshot({ provider, force, sessionId: sid });
      return sendJson(res, 200, snap);
    }
    if (method === 'POST' && pathname === '/api/config/test') {
      const body = await readJsonBody(req);
      const result = await testProviderConnection(body.provider || 'deepseek');
      return sendJson(res, 200, { ok: true, data: result });
    }
    if (method === 'GET' && pathname === '/api/rules') {
      return sendJson(res, 200, { ok: true, data: { text: loadRules() } });
    }
    if (method === 'PUT' && pathname === '/api/rules') {
      const body = await readJsonBody(req);
      saveRules(body.text || '');
      return sendJson(res, 200, { ok: true });
    }

    // ── 文件夹浏览 / 新建文件夹 / 在资源管理器打开 ───────────────
    if (method === 'GET' && pathname === '/api/fs/browse') {
      const data = await handleBrowseFs(searchParams.get('path') || '@computer');
      return sendJson(res, 200, { ok: true, data });
    }
    if (method === 'POST' && pathname === '/api/fs/mkdir') {
      const body = await readJsonBody(req);
      const rawParent = String(body.parentPath || '').trim();
      const rawName = String(body.name || '').trim();
      if (!rawName || rawName === '.' || rawName === '..' || /[\\/:*?"<>|]/.test(rawName)) {
        return sendJson(res, 400, { ok: false, error: '文件夹名称不合法，不能包含 \\ / : * ? " < > |' });
      }
      if (!rawParent || rawParent === '@computer') {
        return sendJson(res, 400, { ok: false, error: '请先进入某个磁盘或目录（如桌面、D盘或 U盘工作区）再新建文件夹' });
      }
      const parentReal = rawParent === '@workspace' ? WORKSPACE_DIR : path.normalize(rawParent);
      if (!fs.existsSync(parentReal) || !fs.statSync(parentReal).isDirectory()) {
        return sendJson(res, 400, { ok: false, error: `父目录不存在：${parentReal}` });
      }
      const nextReal = path.join(parentReal, rawName);
      if (fs.existsSync(nextReal)) {
        return sendJson(res, 409, { ok: false, error: `文件夹「${rawName}」已存在` });
      }
      fs.mkdirSync(nextReal);
      return sendJson(res, 200, { ok: true, data: { path: nextReal, name: rawName } });
    }
    if (method === 'POST' && pathname === '/api/fs/open-explorer') {
      const body = await readJsonBody(req);
      const target = String(body.targetPath || '@workspace').trim();
      const realDir = target === '@workspace' || target === '@computer' ? WORKSPACE_DIR : path.normalize(target);
      if (!fs.existsSync(realDir)) {
        return sendJson(res, 400, { ok: false, error: `目录不存在：${realDir}` });
      }
      const child = spawn('explorer.exe', [realDir], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return sendJson(res, 200, { ok: true, data: { path: realDir } });
    }

    // ── 会话管理 ───────────────────────────────────────────────
    if (method === 'GET' && pathname === '/api/sessions') {
      const q = searchParams.get('q') || '';
      return sendJson(res, 200, { ok: true, data: listSessions(q) });
    }
    if (method === 'POST' && pathname === '/api/sessions') {
      const body = await readJsonBody(req);
      const session = createSession(body);
      return sendJson(res, 200, { ok: true, data: { ...session, cwdInfo: resolveSessionCwd(session.cwd) } });
    }

    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (sessionMatch) {
      const sid = decodeURIComponent(sessionMatch[1]);
      if (method === 'GET') {
        const session = getSession(sid);
        if (!session) return sendJson(res, 404, { ok: false, error: '会话不存在' });
        return sendJson(res, 200, { ok: true, data: { ...session, cwdInfo: resolveSessionCwd(session.cwd) } });
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const updated = updateSessionMeta(sid, body);
        if (!updated) return sendJson(res, 404, { ok: false, error: '会话不存在' });
        return sendJson(res, 200, { ok: true, data: { ...updated, cwdInfo: resolveSessionCwd(updated.cwd) } });
      }
      if (method === 'DELETE') {
        deleteSession(sid);
        return sendJson(res, 200, { ok: true });
      }
    }

    const exportMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/export$/);
    if (exportMatch && method === 'POST') {
      const sid = decodeURIComponent(exportMatch[1]);
      const session = getSession(sid);
      if (!session) return sendJson(res, 404, { ok: false, error: '会话不存在' });
      const body = await readJsonBody(req);
      const md = exportSessionMarkdown(session);
      if (body.saveToDesktop) {
        const desktop = getDesktopPath();
        const safeTitle = String(session.title || '排障记录').replace(/[\\/:*?"<>|]/g, '_').slice(0, 32);
        const stamp = new Date().toISOString().slice(0, 10);
        const filePath = path.join(desktop, `${safeTitle}_${stamp}.md`);
        fs.writeFileSync(filePath, md, 'utf8');
        return sendJson(res, 200, { ok: true, data: { filePath, markdown: md } });
      }
      return sendJson(res, 200, { ok: true, data: { markdown: md } });
    }

    // ── 对话流式执行（SSE）────────────────────────────────────
    const chatMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/chat$/);
    if (chatMatch && method === 'POST') {
      const sid = decodeURIComponent(chatMatch[1]);
      const body = await readJsonBody(req);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const sendEvent = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch { /* client closed */ }
      };
      try {
        await executeChatTurn({
          sessionId: sid,
          content: body.content || '',
          images: Array.isArray(body.images) ? body.images : [],
          modelId: body.model,
          permissionMode: body.permissionMode,
          cwd: body.cwd,
          sendEvent,
        });
      } catch (err) {
        sendEvent('turn_error', { error: err instanceof Error ? err.message : String(err) });
      } finally {
        if (!res.writableEnded) res.end();
      }
      return;
    }

    // ── 运行控制：审批 / 停止 ──────────────────────────────────
    const approveMatch = pathname.match(/^\/api\/runs\/([^/]+)\/approve$/);
    if (approveMatch && method === 'POST') {
      const runId = decodeURIComponent(approveMatch[1]);
      const body = await readJsonBody(req);
      const ok = resolveApproval(runId, body.approvalId, body.approved);
      return sendJson(res, ok ? 200 : 404, { ok });
    }
    const stopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/);
    if (stopMatch && method === 'POST') {
      const runId = decodeURIComponent(stopMatch[1]);
      const ok = stopRun(runId);
      return sendJson(res, 200, { ok });
    }

    // ── 系统安全退出（清理子进程，准备拔 U 盘）─────────────────
    if (method === 'POST' && pathname === '/api/system/shutdown') {
      sendJson(res, 200, { ok: true, message: '正在安全退出并释放 U 盘占用…' });
      performShutdown();
      return;
    }

    // ── 静态资源（前端 SPA）────────────────────────────────────
    if (method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

ensureDataDirs();
serverRef = server;

const startPort = Number(process.env.XZ_PORT || 4680);
const shouldOpen = process.argv.includes('--open');

findFreePort(startPort).then((port) => {
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`[小张 Agent] 服务已启动 -> ${url} (主机: ${os.hostname()})`);
    if (shouldOpen) {
      browserRef = openAppWindow(url);
      if (!browserRef.ok) {
        const desc = browserRef.bestFound
          ? `本机最高仅检测到 ${browserRef.bestFound.name} ${browserRef.bestFound.major}`
          : '本机未检测到可用现代浏览器';
        console.log(`[小张 Agent] ${desc}（网页界面需 Chrome/Edge >= 87）。`);
        console.log(`[小张 Agent] 请双击「终端模式启动.bat」使用轻量终端模式，或用现代浏览器访问 ${url}`);
      }
    }
  });
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => performShutdown());
}
