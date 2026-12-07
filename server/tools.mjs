import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDesktopPath, getRealUserProfile, WORKSPACE_DIR } from './config.mjs';

export const TOOL_DEFINITIONS = [
  {
    name: 'get_system_info',
    description: '获取当前 Windows 电脑的基础环境信息（操作系统、主机名、各磁盘盘符与剩余空间、网络与常用工具版本），用于现场排障开局摸底。',
    input_schema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_directory',
    description: '列出指定目录中的文件和子文件夹（名称、类型、大小、修改时间）。不传 path 时列出当前工作目录。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '要查看的目录路径（绝对路径或相对当前工作目录）' },
        max_entries: { type: 'number', description: '最多返回条目数，默认 100' },
      },
    },
  },
  {
    name: 'read_file',
    description: '读取文本文件内容（带行号），自动兼容 UTF-8 与 Windows 中文 GBK/GB18030 编码，适合看日志、配置、脚本和代码。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径' },
        start_line: { type: 'number', description: '起始行号（从 1 开始），默认 1' },
        end_line: { type: 'number', description: '结束行号，默认读取前 250 行' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_files',
    description: '在指定目录中递归搜索文件名或文本内容关键字（自动忽略 node_modules、.git 等目录）。',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜索的关键字（不区分大小写）' },
        path: { type: 'string', description: '搜索根目录，默认当前工作目录' },
        mode: { type: 'string', enum: ['content', 'filename'], description: 'content 按文件内容搜索，filename 按文件名搜索，默认 content' },
      },
      required: ['query'],
    },
  },
  {
    name: 'write_file',
    description: '创建新文件或覆写已有文本文件。会返回变更 Diff。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标文件路径' },
        content: { type: 'string', description: '完整文件内容' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description: '对已有文件做精确局部文本替换，返回统一 Diff。old_string 必须与原文唯一匹配。',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标文件路径' },
        old_string: { type: 'string', description: '要被替换的原文片段' },
        new_string: { type: 'string', description: '替换后的新片段' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'run_command',
    description: '在当前 Windows 电脑上执行 PowerShell 或 CMD 命令，用于诊断系统、测试脚本、安装修复或自动化操作。高危命令会强制拦截并要求用户确认。',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令' },
        shell: { type: 'string', enum: ['powershell', 'cmd'], description: '默认 powershell' },
        cwd: { type: 'string', description: '可选工作目录，默认当前会话工作目录' },
        timeout_sec: { type: 'number', description: '超时秒数，默认 60，最大 180' },
      },
      required: ['command'],
    },
  },
];

export const TOOL_META = {
  get_system_info: { label: '体检本机环境', category: 'read' },
  list_directory: { label: '查看目录', category: 'read' },
  read_file: { label: '读取文件', category: 'read' },
  search_files: { label: '搜索文件', category: 'read' },
  write_file: { label: '写入文件', category: 'write' },
  edit_file: { label: '修改文件', category: 'write' },
  run_command: { label: '运行命令', category: 'command' },
};

// 高危命令规则：在别人电脑上现场排障时，任何权限档位都必须人工二次确认
const HIGH_RISK_RULES = [
  { re: /\bformat(?:\.com)?\s+[a-z]:/i, reason: '格式化磁盘分区' },
  { re: /\bdiskpart\b/i, reason: '磁盘分区管理（高风险）' },
  { re: /\bclear-disk\b|\binitialize-disk\b|\bremove-partition\b/i, reason: '擦除或修改磁盘分区' },
  { re: /\breg\s+delete\b|\bremove-itemproperty\b.*hk(lm|cu|cr):/i, reason: '删除 Windows 注册表项' },
  { re: /\bbcdedit\b/i, reason: '修改系统启动项配置' },
  { re: /\bdel\b[^\n]*\/[sqf]/i, reason: '强制批量删除文件' },
  { re: /\b(?:rd|rmdir)\b[^\n]*\/s/i, reason: '递归删除整个目录' },
  { re: /\bremove-item\b[^\n]*-recurse|\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/i, reason: '递归强制删除目录或文件' },
  { re: /\bshutdown\b|\brestart-computer\b|\bstop-computer\b/i, reason: '关机或重启电脑' },
  { re: /\bnet\s+user\b|\bnet\s+localgroup\b/i, reason: '修改系统用户或权限组' },
  { re: /\bcipher\s+\/w/i, reason: '擦除磁盘可用空间' },
  { re: /\btakeown\b|\bicacls\b[^\n]*\/reset/i, reason: '批量重置系统文件权限' },
];

// 纯只读诊断命令白名单（严格禁止管道、分号、重定向、子表达式拼接）
const SAFE_READONLY_CMD_RE = /^(?:dir|ls|pwd|whoami|hostname|ver|systeminfo|ipconfig|tasklist|netstat|where|arp|route\s+print|nslookup|tracert|ping|get-childitem|get-content|get-process|get-service|get-psdrive|get-netipaddress|get-computerinfo|git\s+(?:status|log|diff|branch)|node\s+-v|python\s+--version|py\s+--version)\b/i;
const SHELL_CHAIN_RE = /[;&|><`]|(?:\$\()/;

export function assessCommandRisk(command) {
  const cmd = String(command || '').trim();
  for (const rule of HIGH_RISK_RULES) {
    if (rule.re.test(cmd)) {
      return { level: 'high', reason: rule.reason, isSafeReadOnly: false };
    }
  }
  const isSafeReadOnly = !SHELL_CHAIN_RE.test(cmd) && SAFE_READONLY_CMD_RE.test(cmd);
  if (isSafeReadOnly) {
    return { level: 'safe', reason: '只读诊断命令', isSafeReadOnly: true };
  }
  return { level: 'normal', reason: '系统命令执行', isSafeReadOnly: false };
}

export function needsApproval(toolName, input, permissionMode) {
  const meta = TOOL_META[toolName] || { category: 'command' };
  if (meta.category === 'read') return { required: false, risk: { level: 'safe', reason: '只读操作' } };

  if (meta.category === 'write') {
    if (permissionMode === 'manual') {
      return { required: true, risk: { level: 'normal', reason: '修改本地文件' } };
    }
    return { required: false, risk: { level: 'normal', reason: '自动模式允许修改文件' } };
  }

  // command
  const risk = assessCommandRisk(input?.command || '');
  if (risk.level === 'high') {
    // 无论哪种权限模式，高危命令永远要求用户显式确认！
    return { required: true, risk };
  }
  if (risk.isSafeReadOnly) {
    return { required: false, risk };
  }
  if (permissionMode === 'allow_all') {
    return { required: false, risk };
  }
  return { required: true, risk };
}

function resolveTargetPath(rawPath, cwd) {
  const base = cwd || WORKSPACE_DIR;
  if (!rawPath) return base;
  let p = String(rawPath).trim();
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
    p = path.join(getRealUserProfile() || os.homedir(), p.slice(1));
  }
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(base, p);
}

function decodeTextBuffer(buf) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    try {
      return { text: new TextDecoder('gb18030').decode(buf), encoding: 'gb18030' };
    } catch {
      return { text: buf.toString('utf8'), encoding: 'utf-8-lossy' };
    }
  }
}

export function buildUnifiedDiff(oldText, newText) {
  const before = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const after = String(newText || '').replace(/\r\n/g, '\n').split('\n');
  if (before.length === 1 && before[0] === '') before.length = 0;
  if (after.length === 1 && after[0] === '') after.length = 0;

  const rows = [];
  let added = 0;
  let removed = 0;

  if (before.length * after.length <= 200000) {
    const dp = Array.from({ length: before.length + 1 }, () => new Int32Array(after.length + 1));
    for (let i = before.length - 1; i >= 0; i--) {
      for (let j = after.length - 1; j >= 0; j--) {
        dp[i][j] = before[i] === after[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < before.length || j < after.length) {
      if (i < before.length && j < after.length && before[i] === after[j]) {
        rows.push({ kind: 'context', text: `  ${before[i]}` });
        i++;
        j++;
      } else if (j < after.length && (i >= before.length || dp[i][j + 1] >= dp[i + 1][j])) {
        rows.push({ kind: 'add', text: `+ ${after[j++]}` });
        added++;
      } else {
        rows.push({ kind: 'remove', text: `- ${before[i++]}` });
        removed++;
      }
    }
  } else {
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < before.length - prefix &&
      suffix < after.length - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
    ) suffix++;
    for (let k = 0; k < prefix; k++) rows.push({ kind: 'context', text: `  ${before[k]}` });
    for (let k = prefix; k < before.length - suffix; k++) { rows.push({ kind: 'remove', text: `- ${before[k]}` }); removed++; }
    for (let k = prefix; k < after.length - suffix; k++) { rows.push({ kind: 'add', text: `+ ${after[k]}` }); added++; }
    for (let k = before.length - suffix; k < before.length; k++) rows.push({ kind: 'context', text: `  ${before[k]}` });
  }

  const changed = [];
  rows.forEach((r, idx) => { if (r.kind !== 'context') changed.push(idx); });
  if (!changed.length) return { rows: rows.slice(0, 6), added: 0, removed: 0 };

  const keep = new Set();
  for (const idx of changed) {
    for (let k = Math.max(0, idx - 2); k <= Math.min(rows.length - 1, idx + 2); k++) keep.add(k);
  }
  const compact = [];
  let skipping = false;
  rows.forEach((r, idx) => {
    if (keep.has(idx)) {
      if (skipping) compact.push({ kind: 'context', text: '  …' });
      skipping = false;
      compact.push(r);
    } else {
      skipping = true;
    }
  });
  return { rows: compact.slice(0, 120), added, removed };
}

// 追踪活跃子进程，退出时可一键全清
const activeChildren = new Set();

export function killAllActiveChildren() {
  for (const child of activeChildren) {
    try {
      if (process.platform === 'win32' && child.pid) {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
    } catch { /* ignore */ }
  }
  activeChildren.clear();
}

function execPsQuick(script, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${script}`],
      { timeout, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => resolve(err ? '' : String(stdout || '').trim()),
    );
  });
}

export async function listWindowsDrives() {
  const raw = await execPsQuick(
    `Get-PSDrive -PSProvider FileSystem | ForEach-Object { $free = if ($_.Free -ne $null) { [math]::Round($_.Free/1GB, 1) } else { -1 }; "$($_.Name):|$($_.Description)|$free" }`,
  );
  const drives = [];
  for (const line of raw.split(/\r?\n/)) {
    const parts = line.split('|');
    if (parts[0] && /^[A-Z]:$/i.test(parts[0].trim())) {
      drives.push({
        drive: parts[0].trim().toUpperCase(),
        path: `${parts[0].trim().toUpperCase()}\\`,
        label: parts[1]?.trim() || '',
        freeGb: Number(parts[2] ?? -1),
      });
    }
  }
  if (!drives.length) {
    // PowerShell 受限或极老系统兜底：直接用 Node 原生探测常见盘符
    for (let code = 67; code <= 90; code++) {
      const letter = String.fromCharCode(code);
      const p = `${letter}:\\`;
      try {
        if (fs.existsSync(p)) drives.push({ drive: `${letter}:`, path: p, label: '', freeGb: -1 });
      } catch { /* ignore */ }
    }
  }
  return drives;
}

export async function runTool(toolName, input = {}, ctx = {}) {
  const cwd = ctx.cwd || WORKSPACE_DIR;
  const onOutput = typeof ctx.onOutput === 'function' ? ctx.onOutput : () => {};
  const signal = ctx.signal;

  if (toolName === 'get_system_info') {
    const drives = await listWindowsDrives();
    const osCaption = await execPsQuick('(Get-CimInstance Win32_OperatingSystem).Caption');
    const toolsCheck = await execPsQuick(
      `foreach($c in @('python','node','git','java','pip','code')){ $p=Get-Command $c -ErrorAction SilentlyContinue; if($p){ "$c=已安装" } }`,
    );
    const ipList = Object.entries(os.networkInterfaces())
      .flatMap(([name, addrs]) =>
        (addrs || [])
          .filter((a) => a.family === 'IPv4' && !a.internal)
          .map((a) => `${name}: ${a.address}`),
      );
    const info = {
      主机名: os.hostname(),
      用户名: os.userInfo().username,
      系统: osCaption || `${os.type()} ${os.release()}`,
      架构: `${os.arch()} · ${os.cpus().length} 核 · 内存 ${(os.totalmem() / 1073741824).toFixed(1)} GB（可用 ${(os.freemem() / 1073741824).toFixed(1)} GB）`,
      桌面路径: getDesktopPath(),
      当前工作目录: cwd,
      磁盘列表: drives.map((d) => `${d.drive} ${d.label ? `(${d.label}) ` : ''}剩余 ${d.freeGb >= 0 ? `${d.freeGb} GB` : '未知'}`),
      本机IP: ipList.length ? ipList : ['未检测到局域网 IP'],
      常用工具: toolsCheck ? toolsCheck.split(/\r?\n/).filter(Boolean) : ['未检测到常见开发工具'],
    };
    return {
      text: JSON.stringify(info, null, 2),
      summary: `${info.主机名} · ${drives.length} 个磁盘`,
    };
  }

  if (toolName === 'list_directory') {
    const target = resolveTargetPath(input.path, cwd);
    const maxEntries = Math.min(300, Math.max(10, Number(input.max_entries) || 100));
    const entries = fs.readdirSync(target, { withFileTypes: true });
    const rows = entries.slice(0, maxEntries).map((ent) => {
      const full = path.join(target, ent.name);
      let size = '';
      let mtime = '';
      try {
        const st = fs.statSync(full);
        if (!ent.isDirectory()) {
          size = st.size < 1024 ? `${st.size} B` : st.size < 1048576 ? `${(st.size / 1024).toFixed(1)} KB` : `${(st.size / 1048576).toFixed(1)} MB`;
        }
        mtime = st.mtime.toISOString().slice(0, 16).replace('T', ' ');
      } catch { /* ignore */ }
      return `${ent.isDirectory() ? '[目录]' : '[文件]'} ${ent.name}${size ? ` (${size})` : ''}${mtime ? ` · ${mtime}` : ''}`;
    });
    const suffix = entries.length > maxEntries ? `\n… 还有 ${entries.length - maxEntries} 项未显示` : '';
    return {
      text: `目录：${target}\n共 ${entries.length} 项：\n${rows.join('\n')}${suffix}`,
      summary: `${path.basename(target) || target}（${entries.length} 项）`,
    };
  }

  if (toolName === 'read_file') {
    const target = resolveTargetPath(input.path, cwd);
    const st = fs.statSync(target);
    if (st.isDirectory()) throw new Error(`这是一个目录，请改用 list_directory：${target}`);
    if (st.size > 4 * 1024 * 1024) throw new Error(`文件过大（${(st.size / 1048576).toFixed(1)} MB），请用命令按需查看部分内容`);
    const buf = fs.readFileSync(target);
    const { text, encoding } = decodeTextBuffer(buf);
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const start = Math.max(1, Number(input.start_line) || 1);
    const end = Math.min(lines.length, Number(input.end_line) || start + 249);
    const slice = lines.slice(start - 1, end).map((l, idx) => `${start + idx} | ${l}`).join('\n');
    return {
      text: `文件：${target}（编码：${encoding}，共 ${lines.length} 行，显示 ${start}-${end} 行）\n${slice}`,
      summary: `${path.basename(target)}（${start}-${end}/${lines.length} 行）`,
    };
  }

  if (toolName === 'search_files') {
    const target = resolveTargetPath(input.path, cwd);
    const query = String(input.query || '').trim();
    if (!query) throw new Error('搜索关键字不能为空');
    const qLower = query.toLowerCase();
    const mode = input.mode === 'filename' ? 'filename' : 'content';
    const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.venv', '__pycache__', '$RECYCLE.BIN', 'System Volume Information']);
    const hits = [];
    let scanned = 0;

    function walk(dir, depth) {
      if (depth > 8 || hits.length >= 60 || scanned > 2500) return;
      let items;
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const ent of items) {
        if (hits.length >= 60 || scanned > 2500) return;
        if (SKIP.has(ent.name)) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (mode === 'filename' && ent.name.toLowerCase().includes(qLower)) {
            hits.push(`[目录] ${full}`);
          }
          walk(full, depth + 1);
        } else {
          scanned++;
          if (mode === 'filename') {
            if (ent.name.toLowerCase().includes(qLower)) hits.push(full);
          } else {
            try {
              const st = fs.statSync(full);
              if (st.size > 512 * 1024) continue;
              const { text } = decodeTextBuffer(fs.readFileSync(full));
              if (!text.toLowerCase().includes(qLower)) continue;
              const lines = text.replace(/\r\n/g, '\n').split('\n');
              for (let i = 0; i < lines.length && hits.length < 60; i++) {
                if (lines[i].toLowerCase().includes(qLower)) {
                  hits.push(`${path.relative(target, full) || ent.name}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
                }
              }
            } catch { /* ignore unreadable */ }
          }
        }
      }
    }
    walk(target, 0);
    return {
      text: hits.length ? `在 ${target} 中找到 ${hits.length} 处匹配：\n${hits.join('\n')}` : `在 ${target} 中未找到包含「${query}」的匹配项（已扫描 ${scanned} 个文件）。`,
      summary: `找到 ${hits.length} 处匹配`,
    };
  }

  if (toolName === 'write_file') {
    const target = resolveTargetPath(input.path, cwd);
    const nextContent = String(input.content ?? '');
    let prevContent = '';
    let existed = false;
    try {
      if (fs.existsSync(target)) {
        existed = true;
        prevContent = decodeTextBuffer(fs.readFileSync(target)).text;
      }
    } catch { /* ignore */ }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, nextContent, 'utf8');
    const diff = buildUnifiedDiff(prevContent, nextContent);
    return {
      text: `${existed ? '已更新' : '已创建'}文件：${target}（+${diff.added} / -${diff.removed} 行）`,
      summary: `${path.basename(target)} (+${diff.added} -${diff.removed})`,
      diff: { filePath: target, ...diff },
    };
  }

  if (toolName === 'edit_file') {
    const target = resolveTargetPath(input.path, cwd);
    const oldStr = String(input.old_string ?? '');
    const newStr = String(input.new_string ?? '');
    if (!oldStr) throw new Error('old_string 不能为空');
    const prevContent = decodeTextBuffer(fs.readFileSync(target)).text;
    const first = prevContent.indexOf(oldStr);
    if (first < 0) throw new Error(`未在 ${target} 中找到要替换的原文片段，请先 read_file 核对内容。`);
    const second = prevContent.indexOf(oldStr, first + oldStr.length);
    if (second >= 0) throw new Error(`在 ${target} 中找到多处相同片段，请提供更长一点的上下文确保唯一匹配。`);
    const nextContent = prevContent.slice(0, first) + newStr + prevContent.slice(first + oldStr.length);
    fs.writeFileSync(target, nextContent, 'utf8');
    const diff = buildUnifiedDiff(prevContent, nextContent);
    return {
      text: `已修改文件：${target}（+${diff.added} / -${diff.removed} 行）`,
      summary: `${path.basename(target)} (+${diff.added} -${diff.removed})`,
      diff: { filePath: target, ...diff },
    };
  }

  if (toolName === 'run_command') {
    const command = String(input.command || '').trim();
    if (!command) throw new Error('command 不能为空');
    const shell = input.shell === 'cmd' ? 'cmd' : 'powershell';
    const runCwd = resolveTargetPath(input.cwd, cwd);
    const timeoutMs = Math.min(180, Math.max(5, Number(input.timeout_sec) || 60)) * 1000;

    return await new Promise((resolve, reject) => {
      const exe = shell === 'cmd' ? 'cmd.exe' : 'powershell.exe';
      const args = shell === 'cmd'
        ? ['/d', '/s', '/c', `chcp 65001 >nul && ${command}`]
        : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`];

      const child = spawn(exe, args, {
        cwd: fs.existsSync(runCwd) ? runCwd : WORKSPACE_DIR,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      activeChildren.add(child);

      let output = '';
      let killedReason = '';

      const append = (chunk) => {
        const s = decodeTextBuffer(chunk).text;
        output += s;
        if (output.length > 64000) output = output.slice(0, 64000) + '\n…（输出超过 64KB 已截断）';
        onOutput(s);
      };
      child.stdout.on('data', append);
      child.stderr.on('data', append);

      const killTree = () => {
        try {
          if (child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          else child.kill('SIGKILL');
        } catch { /* ignore */ }
      };

      const timer = setTimeout(() => {
        killedReason = `命令执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`;
        killTree();
      }, timeoutMs);

      const onAbort = () => {
        killedReason = '已被用户停止';
        killTree();
      };
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }

      child.on('error', (err) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        if (signal) signal.removeEventListener('abort', onAbort);
        const body = output.trim() || '（命令无输出）';
        if (killedReason) {
          resolve({
            text: `${killedReason}\n退出码：${code ?? -1}\n${body}`,
            summary: killedReason,
            isError: true,
            exitCode: code ?? -1,
          });
        } else {
          resolve({
            text: `退出码：${code ?? 0}\n${body}`,
            summary: code === 0 ? '执行成功' : `退出码 ${code}`,
            isError: code !== 0,
            exitCode: code ?? 0,
          });
        }
      });
    });
  }

  throw new Error(`未知工具：${toolName}`);
}
