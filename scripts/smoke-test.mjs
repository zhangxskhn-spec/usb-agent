import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessCommandRisk, needsApproval, runTool } from '../server/tools.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 4789;
const BASE = `http://127.0.0.1:${PORT}`;

// 1) 单元测试：高危命令拦截（即使 allow_all 也必须强制确认）
for (const cmd of ['format D: /q', 'diskpart', 'reg delete HKCU\\Software\\Test /f', 'del /s /q C:\\temp', 'Remove-Item C:\\foo -Recurse -Force']) {
  const risk = assessCommandRisk(cmd);
  assert.equal(risk.level, 'high', `应判定高危: ${cmd}`);
  const check = needsApproval('run_command', { command: cmd }, 'allow_all');
  assert.equal(check.required, true, `allow_all 模式下高危命令仍必须确认: ${cmd}`);
}
assert.equal(needsApproval('run_command', { command: 'ipconfig' }, 'auto').required, false, '安全只读诊断命令应自动放行');
assert.equal(needsApproval('run_command', { command: 'ipconfig && del foo' }, 'auto').required, true, '带命令拼接不应视为只读');
console.log('[OK] 风险拦截与权限策略校验通过');

// 2) 单元测试：get_system_info 原生工具
const sysOut = await runTool('get_system_info', {}, {});
assert.ok(sysOut.text.includes('主机名') && sysOut.text.includes('磁盘列表'), '系统体检工具应返回结构化环境信息');
console.log('[OK] Windows 原生工具 get_system_info 通过 ->', sysOut.summary);

// 3) 启动真实服务做全链路 API 冒烟测试
const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, XZ_PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitReady() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to start');
}

try {
  await waitReady();

  // 静态首页
  const html = await (await fetch(`${BASE}/`)).text();
  assert.ok(html.includes('小张 Agent') && html.includes('color-scheme'), '首页 HTML 应正确托管');
  console.log('[OK] 前端静态产物托管正常');

  // 配置与模型目录校验
  const cfgJson = await (await fetch(`${BASE}/api/config`)).json();
  assert.equal(cfgJson.ok, true);
  const models = cfgJson.data.models;
  const dsFlash = models.find((m) => m.id === 'deepseek-flash');
  const dsPro = models.find((m) => m.id === 'deepseek-v4-pro');
  const mimoFlash = models.find((m) => m.id === 'mimo-v2.6-flash');
  const mimoPro = models.find((m) => m.id === 'mimo-v2.6-pro');
  assert.equal(dsFlash?.supportsVision, true, 'DeepSeek Flash 应支持识图');
  assert.equal(dsPro?.supportsVision, false, 'DeepSeek V4 Pro 不支持识图');
  assert.equal(mimoFlash?.supportsVision, true, 'MiMo Flash 应支持识图');
  assert.equal(mimoPro?.supportsVision, true, 'MiMo Pro 应支持识图');
  console.log('[OK] 模型目录与识图能力校验通过（DeepSeek Flash / MiMo 均支持识图）');

  // 文件夹浏览
  const fsJson = await (await fetch(`${BASE}/api/fs/browse?path=@computer`)).json();
  assert.equal(fsJson.ok, true);
  assert.ok(fsJson.data.drives.length > 0, '应能列出 Windows 盘符');
  console.log('[OK] 目录浏览通过 -> 检测到', fsJson.data.drives.length, '个盘符');

  // 会话 CRUD + 手动改名锁定 + 单字中文搜索
  const created = await (await fetch(`${BASE}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '测试单字搜索' }),
  })).json();
  const sid = created.data.id;
  assert.ok(sid);

  const renamed = await (await fetch(`${BASE}/api/sessions/${sid}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '打印机驱动修复', manual: true }),
  })).json();
  assert.equal(renamed.data.title, '打印机驱动修复');
  assert.equal(renamed.data.titleLocked, true, '手动重命名必须打上锁定标记');

  const searched = await (await fetch(`${BASE}/api/sessions?q=${encodeURIComponent('印')}`)).json();
  assert.ok(searched.data.some((s) => s.id === sid), '单字中文搜索必须能命中');

  // 校验非识图模型（DeepSeek V4 Pro）携带图片时后端拦截
  const sseResp = await fetch(`${BASE}/api/sessions/${sid}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: '帮我看图',
      images: [{ name: 'a.png', mediaType: 'image/png', base64: 'iVBORw0KGgo=' }],
      model: 'deepseek-v4-pro',
      permissionMode: 'auto',
      cwd: '@workspace',
    }),
  });
  const sseText = await sseResp.text();
  assert.ok(sseText.includes('不支持识图'), '后端必须拒绝非识图模型的图片请求');

  // 清理测试会话
  await fetch(`${BASE}/api/sessions/${sid}`, { method: 'DELETE' });
  console.log('[OK] 会话 CRUD / 手动改名锁定 / 单字中文搜索 / 识图拦截全部通过');
} finally {
  srv.kill();
}
