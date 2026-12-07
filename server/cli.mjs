/**
 * 小张 Agent · 现代终端工作台（TUI，零依赖，仅占约 50MB 内存）
 * 对标 Claude Code CLI / Codex CLI 体验：
 * - 底部常驻状态栏（实时显示当前模型、权限档位、工作目录、DeepSeek/MiMo 实时余额与峰谷时段）
 * - 完整快捷键：Alt+V / Ctrl+V 粘贴剪贴板截图（显示 [图片 #1] 徽章）、Alt+X 清除图片、
 *   Ctrl+M 快速切换模型、Shift+Tab 切换权限模式、Tab 指令补全、↑/↓ 历史记录、
 *   Esc 随时中断生成、Ctrl+L 清屏、括号粘贴保护多行文本不误发
 * - 完整指令：/history 恢复历史会话、/mkdir 新建项目文件夹、/open 打开资源管理器、
 *   /export 存到桌面、/cwd、/model、/perm、/balance、/paste、/img、/new、/exit
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { executeChatTurn, resolveApproval, stopAllRuns, stopRun } from './agent.mjs';
import { getBalanceSnapshot } from './balance.mjs';
import {
  ensureDataDirs,
  getDesktopPath,
  getModelInfo,
  getPublicConfig,
  getRealUserProfile,
  importLegacyKeys,
  MODEL_CATALOG,
  WORKSPACE_DIR,
} from './config.mjs';
import {
  createSession,
  exportSessionMarkdown,
  getSession,
  listSessions,
  resolveSessionCwd,
  updateSessionMeta,
} from './storage.mjs';
import { killAllActiveChildren, listWindowsDrives } from './tools.mjs';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  blue: '\x1b[34m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m',
  bgChip: '\x1b[48;5;238m\x1b[97m',
};

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const PERM_CYCLE = ['manual', 'auto', 'allow_all'];
const PERM_LABELS = {
  manual: { text: '请求批准', color: C.yellow },
  auto: { text: '自动改文件', color: C.green },
  allow_all: { text: '全部允许', color: C.red },
};

const SLASH_COMMANDS = [
  { cmd: '/paste', desc: '粘贴剪贴板截图（同 Alt+V）' },
  { cmd: '/img', desc: '添加本地图片路径' },
  { cmd: '/model', desc: '选择或切换模型（同 Alt+M / Ctrl+T）' },
  { cmd: '/perm', desc: '切换权限模式（同 Shift+Tab）' },
  { cmd: '/cwd', desc: '切换工作目录（同 Alt+D，或直接拖文件夹）' },
  { cmd: '/mkdir', desc: '新建项目文件夹并切入' },
  { cmd: '/open', desc: '在资源管理器中打开当前目录' },
  { cmd: '/balance', desc: '刷新并查看当前模型余额与时段' },
  { cmd: '/history', desc: '查看并恢复历史会话' },
  { cmd: '/export', desc: '导出当前会话 Markdown 到桌面' },
  { cmd: '/new', desc: '开启新对话' },
  { cmd: '/clear', desc: '清屏（同 Ctrl+L）' },
  { cmd: '/import', desc: '从旧版 U盘AI助手 导入密钥' },
  { cmd: '/help', desc: '显示全部快捷键与命令' },
  { cmd: '/exit', desc: '安全退出并清理全部子进程' },
];

function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
}

/** 计算字符串在终端中的显示列宽（汉字/全角计 2 列） */
function charWidth(ch) {
  const cp = ch.codePointAt(0) || 0;
  if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp >= 0x1f300
  ) {
    return 2;
  }
  return 1;
}

function displayWidth(str) {
  let w = 0;
  for (const ch of stripAnsi(str)) w += charWidth(ch);
  return w;
}

function truncateCols(str, maxCols) {
  let w = 0;
  let out = '';
  for (const ch of str) {
    const cw = charWidth(ch);
    if (w + cw > maxCols) return out + '…';
    out += ch;
    w += cw;
  }
  return out;
}

function labelForCwd(cwd) {
  if (!cwd || cwd === '@workspace') return 'U盘工作区';
  const norm = cwd.replace(/[\\/]+$/, '');
  const parts = norm.split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

function readLocalImageFile(rawPath) {
  const cleaned = String(rawPath || '').trim().replace(/^["']+|["']+$/g, '');
  if (!cleaned) throw new Error('图片路径不能为空');
  const resolved = path.resolve(cleaned);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`找不到图片文件：${resolved}`);
  }
  const ext = path.extname(resolved).toLowerCase();
  const mediaType = IMAGE_MIME_BY_EXT[ext];
  if (!mediaType) {
    throw new Error(`暂不支持该图片格式（${ext || '未知'}），请用 PNG / JPG / WebP / GIF`);
  }
  const stat = fs.statSync(resolved);
  if (stat.size > 10 * 1024 * 1024) throw new Error('图片超过 10MB 上限');
  return {
    name: path.basename(resolved),
    mediaType,
    base64: fs.readFileSync(resolved).toString('base64'),
    sizeKb: Math.max(1, Math.round(stat.size / 1024)),
  };
}

/**
 * 读取 Windows 剪贴板：优先图片（Win+Shift+S / 微信截图 / 复制的图片文件），
 * 若无图片且 allowText=true，返回剪贴板文本（用于 Ctrl+V 统一处理文本与图片！）。
 */
function readWindowsClipboard(allowText = false) {
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    'Add-Type -AssemblyName System.Drawing;',
    '$img = [System.Windows.Forms.Clipboard]::GetImage();',
    'if ($null -ne $img) {',
    '  $ms = New-Object System.IO.MemoryStream;',
    '  $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png);',
    '  [Console]::Out.Write("IMG:" + [Convert]::ToBase64String($ms.ToArray()));',
    '  exit 0;',
    '}',
    '$files = [System.Windows.Forms.Clipboard]::GetFileDropList();',
    'if ($null -ne $files -and $files.Count -gt 0) {',
    '  [Console]::Out.Write("FILE:" + $files[0]);',
    '  exit 0;',
    '}',
    allowText
      ? 'if ([System.Windows.Forms.Clipboard]::ContainsText()) { [Console]::Out.Write("TXT:" + [System.Windows.Forms.Clipboard]::GetText()); exit 0; }'
      : '',
    'exit 2;',
  ].join(' ');

  try {
    const out = execFileSync(
      'powershell.exe',
      ['-STA', '-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 6000, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, windowsHide: true },
    );

    if (out.startsWith('IMG:')) {
      const base64 = out.slice(4).trim();
      if (!base64) return { kind: 'empty' };
      return {
        kind: 'image',
        image: {
          name: '剪贴板截图.png',
          mediaType: 'image/png',
          base64,
          sizeKb: Math.max(1, Math.round((base64.length * 3) / 4 / 1024)),
        },
      };
    }
    if (out.startsWith('FILE:')) {
      const f = out.slice(5).trim();
      const ext = path.extname(f).toLowerCase();
      if (IMAGE_MIME_BY_EXT[ext]) {
        return { kind: 'image', image: readLocalImageFile(f) };
      }
      if (allowText) return { kind: 'text', text: f };
      return { kind: 'error', message: `剪贴板里的文件不是图片：${path.basename(f)}` };
    }
    if (out.startsWith('TXT:')) {
      return { kind: 'text', text: out.slice(4) };
    }
    return { kind: 'empty' };
  } catch (err) {
    if (err && err.status === 2) return { kind: 'empty' };
    return { kind: 'error', message: err instanceof Error ? err.message : '读取剪贴板失败' };
  }
}

function tryDirFromPath(raw) {
  const cleaned = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
  if (!cleaned) return null;
  if (/^[a-zA-Z]:$/.test(cleaned)) {
    const driveRoot = `${cleaned.toUpperCase()}\\`;
    try {
      if (fs.existsSync(driveRoot) && fs.statSync(driveRoot).isDirectory()) return driveRoot;
    } catch { /* ignore */ }
    return null;
  }
  if (!/^[a-zA-Z]:[\\/]/.test(cleaned)) return null;
  try {
    const resolved = path.normalize(cleaned);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
  } catch { /* ignore */ }
  return null;
}

function resolveCwdAlias(raw, currentCwd) {
  const s = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
  const low = s.toLowerCase();
  if (low === 'u' || low === 'u盘' || low === 'workspace' || low === '@workspace') return '@workspace';
  const profile = getRealUserProfile();
  if (low === '桌面' || low === 'desktop') return getDesktopPath();
  if (profile && (low === '文档' || low === 'documents' || low === 'docs')) return path.join(profile, 'Documents');
  if (profile && (low === '下载' || low === 'downloads')) return path.join(profile, 'Downloads');
  if (s === '..') {
    const curReal = currentCwd === '@workspace' ? WORKSPACE_DIR : path.normalize(currentCwd);
    return path.dirname(curReal);
  }
  if (/^[a-zA-Z]:$/.test(s)) return `${s.toUpperCase()}\\`;
  return s;
}

function tryImageFromPath(raw) {
  const cleaned = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
  if (!cleaned) return null;
  const ext = path.extname(cleaned).toLowerCase();
  if (!IMAGE_MIME_BY_EXT[ext]) return null;
  try {
    if (fs.existsSync(cleaned) && fs.statSync(cleaned).isFile()) {
      return readLocalImageFile(cleaned);
    }
  } catch { /* ignore */ }
  return null;
}

function parseImagePathAndPrompt(rawText) {
  const s = rawText.trim();
  if (!s) return null;
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    if (end > 1) return { filePath: s.slice(1, end), prompt: s.slice(end + 1).trim() };
  }
  const m = s.match(/^(.+?\.(?:png|jpe?g|webp|gif))(?:\s+([\s\S]*))?$/i);
  if (m) return { filePath: m[1].trim(), prompt: (m[2] || '').trim() };
  const sp = s.indexOf(' ');
  if (sp > 0) return { filePath: s.slice(0, sp), prompt: s.slice(sp + 1).trim() };
  return { filePath: s, prompt: '' };
}

function formatSec(ms) {
  const n = Number(ms) || 0;
  if (n < 1000) return '<1s';
  return `${(n / 1000).toFixed(1)}s`;
}

function renderBanner({ cfg, modelLabel, cwd, balanceText }) {
  const cols = Math.max(54, Math.min(82, (process.stdout.columns || 80) - 2));
  const inner = cols - 2;
  const line = (content) => {
    const vis = displayWidth(content);
    const pad = Math.max(0, inner - vis);
    return `${C.cyan}│${C.reset}${content}${' '.repeat(pad)}${C.cyan}│${C.reset}`;
  };
  console.log(`${C.cyan}╭${'─'.repeat(inner)}╮${C.reset}`);
  console.log(line(`  ${C.bold}小张 Agent${C.reset} ${C.dim}· 终端工作台（仅占约 50MB 内存）${C.reset}`));
  console.log(line(`  ${C.dim}主机${C.reset} ${os.hostname()} (${cfg.totalMemGb}GB)  ${C.dim}·  目录${C.reset} ${truncateCols(labelForCwd(cwd), 24)}`));
  console.log(line(`  ${C.dim}模型${C.reset} ${C.bold}${modelLabel}${C.reset}  ${C.dim}·${C.reset}  ${balanceText}`));
  console.log(`${C.cyan}╰${'─'.repeat(inner)}╯${C.reset}`);
  console.log('');
}

function printHelp() {
  console.log(`
${C.bold}${C.cyan}快捷键（输入时随时可用）：${C.reset}
  ${C.bold}Alt + V${C.reset} / ${C.bold}Ctrl + V${C.reset}   粘贴剪贴板截图（显示 [图片 #1] 徽章，支持连贴多张）
  ${C.bold}Alt + X${C.reset}              移除最后一张已附加的图片
  ${C.bold}Alt + M${C.reset} / ${C.bold}Ctrl + T${C.reset}   快速切换模型（DeepSeek / MiMo，自动同步对应余额）
  ${C.bold}Alt + D${C.reset}              切换工作目录 / 新建项目文件夹（也可直接拖文件夹进窗口）
  ${C.bold}Shift + Tab${C.reset}          快速切换权限模式（请求批准 → 自动改文件 → 全部允许）
  ${C.bold}Tab${C.reset}                  输入 / 开头时自动补全指令
  ${C.bold}↑ / ↓${C.reset}                翻找历史输入
  ${C.bold}Esc${C.reset}                  AI 执行过程中随时中断停止；输入时清空当前行
  ${C.bold}Ctrl + L${C.reset}             清屏并重绘顶部卡片

${C.bold}${C.cyan}斜杠指令：${C.reset}
${SLASH_COMMANDS.map((c) => `  ${C.bold}${c.cmd.padEnd(11)}${C.reset} ${C.dim}${c.desc}${C.reset}`).join('\n')}

${C.dim}提示：Windows Terminal 下 Ctrl+V 被终端接管为纯文本粘贴，截完图请按 Alt+V（与 Claude Code CLI 一致）；
      也可以直接把桌面图片文件拖进窗口，会自动识别成 [图片 #1] 徽章。${C.reset}
`);
}

export async function startCliMode() {
  ensureDataDirs();
  let cfg = getPublicConfig();

  if (!cfg.deepseekKeySet && !cfg.mimoKeySet && cfg.legacyKeysAvailable) {
    const imported = importLegacyKeys();
    if (imported.imported) {
      cfg = getPublicConfig();
      console.log(`${C.green}[已自动复用旧版 U盘AI助手 密钥]${C.reset}`);
    }
  }

  let selectedModel = cfg.defaultModel || 'deepseek-flash';
  let permissionMode = cfg.defaultPermissionMode || 'auto';
  let cwd = '@workspace';
  let session = createSession({ cwd, model: selectedModel, permissionMode });
  let pendingImages = [];
  let balanceSummary = `${C.dim}余额读取中…${C.reset}`;
  let balanceShort = '余额…';
  let inputHistory = [];

  const refreshBalance = async (force = false) => {
    const provider = String(selectedModel || '').toLowerCase().startsWith('mimo') ? 'mimo' : 'deepseek';
    const name = provider === 'mimo' ? 'MiMo' : 'DeepSeek';
    try {
      const snap = await getBalanceSnapshot({ provider, force, sessionId: session.id });
      const w = snap.balance?.wallets?.[0];
      const bal = w
        ? `${w.currency === 'USD' ? '$' : '¥'}${w.total}`
        : snap.balance?.status === 'unconfigured'
          ? '未配密钥'
          : '读取失败';
      const isPeak = snap.pricing?.state === 'peak';
      const isDiscount = snap.pricing?.state === 'off-peak';
      const dot = isPeak ? `${C.yellow}●${C.reset}` : isDiscount ? `${C.green}●${C.reset}` : `${C.gray}●${C.reset}`;
      const period =
        provider === 'mimo'
          ? (isDiscount ? '闲时优惠' : '标准')
          : (isPeak ? '峰时' : '谷时');
      balanceSummary = `${name} ${C.bold}${bal}${C.reset} ${dot} ${period}`;
      balanceShort = `${bal} ${dot} ${period}`;
    } catch {
      balanceSummary = `${name} 余额读取失败`;
      balanceShort = '余额失败';
    }
  };

  await refreshBalance(false);

  // 非 TTY（例如自动化管道测试）走简洁逐行模式
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    renderBanner({ cfg, modelLabel: getModelInfo(selectedModel).label, cwd, balanceText: balanceSummary });
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    for await (const raw of rl) {
      const line = raw.trim();
      if (!line) continue;
      if (line === '/exit' || line === '/quit') break;
      if (line === '/help') { printHelp(); continue; }
      if (line === '/balance') { await refreshBalance(true); console.log(balanceSummary); continue; }
    }
    rl.close();
    return;
  }

  // ── 交互式 TTY 现代工作台（Raw Mode + 括号粘贴 + 常驻状态栏 + 快捷键）────
  const stdout = process.stdout;
  const stdin = process.stdin;
  readline.emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  // 开启括号粘贴模式（防止多行粘贴误触发回车）
  stdout.write('\x1b[?2004h');

  const restoreTerminal = () => {
    try { stdout.write('\x1b[?2004l\x1b[?25h'); } catch { /* ignore */ }
    try { if (stdin.isTTY) stdin.setRawMode(false); } catch { /* ignore */ }
  };

  const cleanupAndExit = () => {
    stopAllRuns();
    killAllActiveChildren();
    restoreTerminal();
    console.log(`\n${C.green}已安全退出小张 Agent，现在可以放心拔出 U 盘。${C.reset}`);
    process.exit(0);
  };

  process.on('SIGINT', cleanupAndExit);
  process.on('exit', restoreTerminal);

  renderBanner({ cfg, modelLabel: getModelInfo(selectedModel).label, cwd, balanceText: balanceSummary });

  /**
   * 交互式底部输入框（带实时重绘状态栏、图片徽章、斜杠补全、Alt+V/Ctrl+V/Ctrl+M/Shift+Tab）
   */
  function readInteractiveTurn() {
    return new Promise((resolve) => {
      let buf = '';
      let cursor = 0; // 字符索引（按 Array.from 拆码点）
      let histIdx = inputHistory.length;
      let histDraft = '';
      let notice = '';
      let noticeTimer = null;
      let lastCtrlCAt = 0;
      let renderedLines = 0;
      let cursorRowOffset = 0;
      let inBracketPaste = false;
      let pasteBuf = '';

      const setNotice = (msg, ms = 3200) => {
        notice = msg;
        if (noticeTimer) clearTimeout(noticeTimer);
        if (msg && ms > 0) {
          noticeTimer = setTimeout(() => {
            notice = '';
            render();
          }, ms);
        }
      };

      const clearPromptBlock = () => {
        if (renderedLines <= 0) return;
        // 从当前光标行回到渲染块首行，再清除下方全部
        if (cursorRowOffset > 0) stdout.write(`\x1b[${cursorRowOffset}A`);
        stdout.write('\r\x1b[J');
        renderedLines = 0;
        cursorRowOffset = 0;
      };

      const render = () => {
        clearPromptBlock();
        const cols = Math.max(50, stdout.columns || 80);
        const rule = `${C.gray}${'─'.repeat(Math.min(cols - 1, 96))}${C.reset}`;
        const lines = [];

        // 1) 临时提示行（如贴图成功/切模型反馈）
        if (notice) {
          lines.push(`  ${notice}`);
        }

        // 2) 已附加图片徽章行（类似 Claude Code 的 [Image #1] 芯片）
        if (pendingImages.length > 0) {
          const chips = pendingImages
            .map((im, idx) => `${C.bgChip} 图片 #${idx + 1} · ${im.name} (${im.sizeKb}KB) ${C.reset}`)
            .join(' ');
          lines.push(`  ${C.cyan}📎${C.reset} ${chips} ${C.dim}(Alt+X 删最后一张)${C.reset}`);
        }

        // 3) 斜杠命令自动联想提示
        if (buf.startsWith('/') && !buf.includes(' ')) {
          const matches = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(buf.toLowerCase())).slice(0, 5);
          if (matches.length > 0) {
            const preview = matches.map((m) => `${C.cyan}${m.cmd}${C.reset} ${C.dim}${m.desc}${C.reset}`).join('   ');
            lines.push(`  ${truncateCols(stripAnsi(preview), cols - 4) === stripAnsi(preview) ? preview : matches.map((m) => `${C.cyan}${m.cmd}${C.reset}`).join('  ')}`);
          }
        }

        // 4) 输入框顶边线
        lines.push(rule);

        // 5) 输入行（把多行粘贴的换行显示为 ↵，保持单行稳态编辑不花屏）
        const promptRowIndex = lines.length;
        const prefix = `${C.cyan}${C.bold}❯ ${C.reset}`;
        const prefixCols = 2;
        const chars = Array.from(buf);
        const shownChars = chars.map((ch) => (ch === '\n' || ch === '\r' ? '↵' : ch));
        const maxInputCols = Math.max(20, cols - prefixCols - 2);

        // 计算水平滚动窗口，确保光标始终可见
        let cursorColFromStart = 0;
        for (let i = 0; i < cursor; i++) cursorColFromStart += charWidth(shownChars[i]);
        let startIdx = 0;
        let skipCols = 0;
        if (cursorColFromStart > maxInputCols) {
          const targetSkip = cursorColFromStart - maxInputCols + 4;
          while (startIdx < cursor && skipCols < targetSkip) {
            skipCols += charWidth(shownChars[startIdx]);
            startIdx++;
          }
        }
        let visibleText = '';
        let visCols = 0;
        for (let i = startIdx; i < shownChars.length; i++) {
          const cw = charWidth(shownChars[i]);
          if (visCols + cw > maxInputCols) break;
          visibleText += shownChars[i];
          visCols += cw;
        }
        const placeholder =
          buf.length === 0
            ? `${C.dim}输入问题或 /指令（Alt+V 贴截图，拖图自动识别）${C.reset}`
            : visibleText;
        lines.push(`${prefix}${placeholder}`);

        // 6) 输入框底边线
        lines.push(rule);

        // 7) 底部常驻状态栏（模型 · 权限 · 目录 · 实时余额）
        const modelInfo = getModelInfo(selectedModel);
        const permInfo = PERM_LABELS[permissionMode] || PERM_LABELS.auto;
        const statusParts = [
          `${C.bold}${modelInfo.label}${C.reset}`,
          `${permInfo.color}${permInfo.text}${C.reset}`,
          `${C.dim}📁 ${truncateCols(labelForCwd(cwd), 18)}${C.reset}`,
          balanceShort,
        ].join(` ${C.gray}·${C.reset} `);
        lines.push(`  ${statusParts}`);

        // 8) 快捷键提示行
        lines.push(
          `  ${C.dim}Alt+V 贴图 · Alt+M 切模型 · Alt+D 切目录 · Shift+Tab 切权限 · Tab 补全 · /help 帮助${C.reset}`,
        );

        stdout.write(lines.join('\n'));
        renderedLines = lines.length;

        // 把终端真实光标移回输入行的准确列位置
        const linesBelowPrompt = lines.length - 1 - promptRowIndex;
        if (linesBelowPrompt > 0) stdout.write(`\x1b[${linesBelowPrompt}A`);
        const cursorCol = prefixCols + Math.max(0, cursorColFromStart - skipCols);
        stdout.write(`\r${cursorCol > 0 ? `\x1b[${cursorCol}C` : ''}`);
        cursorRowOffset = promptRowIndex;
      };

      const insertText = (txt) => {
        const clean = String(txt || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        // 如果粘贴进来的是单行本地图片路径（例如拖图进窗口或复制图片路径），直接识别成图片徽章！
        const maybeImg = !clean.includes('\n') ? tryImageFromPath(clean) : null;
        if (maybeImg) {
          if (pendingImages.length >= 4) {
            setNotice(`${C.yellow}最多附加 4 张图片${C.reset}`);
          } else {
            pendingImages.push(maybeImg);
            setNotice(`${C.green}✓ 已自动识别图片：${maybeImg.name} (${maybeImg.sizeKb}KB)${C.reset}`);
          }
          render();
          return;
        }
        const chars = Array.from(buf);
        const ins = Array.from(clean);
        chars.splice(cursor, 0, ...ins);
        buf = chars.join('');
        cursor += ins.length;
        render();
      };

      const handleClipboardPaste = (allowText) => {
        setNotice(`${C.dim}正在读取剪贴板…${C.reset}`, 0);
        render();
        const res = readWindowsClipboard(allowText);
        if (res.kind === 'image' && res.image) {
          if (pendingImages.length >= 4) {
            setNotice(`${C.yellow}最多附加 4 张图片${C.reset}`);
          } else {
            pendingImages.push(res.image);
            setNotice(`${C.green}✓ 已粘贴图片：${res.image.name} (${res.image.sizeKb}KB)${C.reset}`);
          }
        } else if (res.kind === 'text' && res.text) {
          setNotice('');
          insertText(res.text);
          return;
        } else if (res.kind === 'error') {
          setNotice(`${C.red}✗ ${res.message}${C.reset}`);
        } else {
          setNotice(`${C.yellow}剪贴板里没有检测到截图（请先 Win+Shift+S 或微信截图，再按 Alt+V）${C.reset}`);
        }
        render();
      };

      const finish = (value) => {
        if (noticeTimer) clearTimeout(noticeTimer);
        stdin.removeListener('data', onData);
        clearPromptBlock();
        resolve(value);
      };

      const onData = (chunk) => {
        const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');

        // 处理括号粘贴流 \x1b[200~ ... \x1b[201~
        if (inBracketPaste || str.includes('\x1b[200~')) {
          let work = str;
          if (!inBracketPaste) {
            const idx = work.indexOf('\x1b[200~');
            inBracketPaste = true;
            pasteBuf = '';
            work = work.slice(idx + 6);
          }
          const endIdx = work.indexOf('\x1b[201~');
          if (endIdx >= 0) {
            pasteBuf += work.slice(0, endIdx);
            inBracketPaste = false;
            const pasted = pasteBuf;
            pasteBuf = '';
            insertText(pasted);
          } else {
            pasteBuf += work;
          }
          return;
        }

        // 常见特殊键 & 快捷键（兼容 Windows Terminal 与经典 conhost）
        if (str === '\r' || str === '\n') {
          const submitted = buf.trim();
          if (!submitted && pendingImages.length === 0) return;
          if (submitted && inputHistory[inputHistory.length - 1] !== submitted) {
            inputHistory.push(submitted);
            if (inputHistory.length > 60) inputHistory.shift();
          }
          finish({ type: 'submit', text: submitted });
          return;
        }

        // Ctrl+C：有输入或图片先清空；连续两次退出
        if (str === '\x03') {
          if (buf.length > 0 || pendingImages.length > 0) {
            buf = '';
            cursor = 0;
            pendingImages = [];
            setNotice(`${C.dim}已清空当前输入与已附加图片（再按一次 Ctrl+C 退出）${C.reset}`);
            lastCtrlCAt = Date.now();
            render();
            return;
          }
          if (Date.now() - lastCtrlCAt < 1800) {
            cleanupAndExit();
            return;
          }
          lastCtrlCAt = Date.now();
          setNotice(`${C.yellow}再按一次 Ctrl+C 或输入 /exit 安全退出${C.reset}`);
          render();
          return;
        }

        // Alt+V (\x1bv / \x1bV) 或 Ctrl+V (\x16)：读取剪贴板截图（Ctrl+V 同步兼容纯文本）
        if (str === '\x1bv' || str === '\x1bV') {
          handleClipboardPaste(false);
          return;
        }
        if (str === '\x16') {
          handleClipboardPaste(true);
          return;
        }

        // Alt+X：删除最后一张附加图片
        if (str === '\x1bx' || str === '\x1bX') {
          if (pendingImages.length > 0) {
            const removed = pendingImages.pop();
            setNotice(`${C.dim}已移除 ${removed.name}${C.reset}`);
            render();
          }
          return;
        }

        // Ctrl+M (\x0d 在终端等同回车，因此用 Ctrl+O \x0f 或 Alt+M \x1bm 切换模型！Wait: \r IS 0x0d!)
        // 关键细节：ASCII Ctrl+M 就是 0x0D (Enter)！所以切换模型用 Alt+M (\x1bm) 和 Ctrl+T (\x14)！
        if (str === '\x1bm' || str === '\x1bM' || str === '\x14') {
          const curIdx = MODEL_CATALOG.findIndex((m) => m.id === selectedModel);
          const nextModel = MODEL_CATALOG[(curIdx + 1) % MODEL_CATALOG.length];
          selectedModel = nextModel.id;
          setNotice(`${C.cyan}已切换模型 -> ${nextModel.label}${C.reset}`);
          render();
          refreshBalance(false).then(() => render());
          return;
        }

        // Alt+D：快速弹出工作目录切换菜单（D = Directory）
        if (str === '\x1bd' || str === '\x1bD') {
          finish({ type: 'submit', text: '/cwd' });
          return;
        }

        // Shift+Tab (\x1b[Z)：循环切换权限模式（对标 Claude Code CLI）
        if (str === '\x1b[Z') {
          const curIdx = PERM_CYCLE.indexOf(permissionMode);
          permissionMode = PERM_CYCLE[(curIdx + 1) % PERM_CYCLE.length];
          const pInfo = PERM_LABELS[permissionMode];
          setNotice(`权限模式已切换 -> ${pInfo.color}${pInfo.text}${C.reset}`);
          render();
          return;
        }

        // Ctrl+L：清屏重绘
        if (str === '\x0c') {
          clearPromptBlock();
          stdout.write('\x1b[2J\x1b[H');
          renderBanner({ cfg, modelLabel: getModelInfo(selectedModel).label, cwd, balanceText: balanceSummary });
          render();
          return;
        }

        // Esc：清空当前行
        if (str === '\x1b') {
          if (buf.length > 0) {
            buf = '';
            cursor = 0;
            render();
          }
          return;
        }

        // Tab：斜杠指令自动补全
        if (str === '\t') {
          if (buf.startsWith('/') && !buf.includes(' ')) {
            const matches = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(buf.toLowerCase()));
            if (matches.length >= 1) {
              buf = matches[0].cmd + (matches.length === 1 ? ' ' : '');
              cursor = Array.from(buf).length;
              render();
            }
          }
          return;
        }

        // Backspace
        if (str === '\x7f' || str === '\b') {
          if (cursor > 0) {
            const chars = Array.from(buf);
            chars.splice(cursor - 1, 1);
            buf = chars.join('');
            cursor -= 1;
            render();
          }
          return;
        }

        // Delete (\x1b[3~)
        if (str === '\x1b[3~') {
          const chars = Array.from(buf);
          if (cursor < chars.length) {
            chars.splice(cursor, 1);
            buf = chars.join('');
            render();
          }
          return;
        }

        // 方向键 & Home/End
        if (str === '\x1b[D') { // Left
          if (cursor > 0) { cursor -= 1; render(); }
          return;
        }
        if (str === '\x1b[C') { // Right
          const len = Array.from(buf).length;
          if (cursor < len) { cursor += 1; render(); }
          return;
        }
        if (str === '\x1b[H' || str === '\x01') { // Home / Ctrl+A
          cursor = 0; render(); return;
        }
        if (str === '\x1b[F' || str === '\x05') { // End / Ctrl+E
          cursor = Array.from(buf).length; render(); return;
        }
        if (str === '\x1b[A') { // Up history
          if (inputHistory.length > 0 && histIdx > 0) {
            if (histIdx === inputHistory.length) histDraft = buf;
            histIdx -= 1;
            buf = inputHistory[histIdx];
            cursor = Array.from(buf).length;
            render();
          }
          return;
        }
        if (str === '\x1b[B') { // Down history
          if (histIdx < inputHistory.length) {
            histIdx += 1;
            buf = histIdx === inputHistory.length ? histDraft : inputHistory[histIdx];
            cursor = Array.from(buf).length;
            render();
          }
          return;
        }

        // 忽略未识别的 ANSI 转义序列
        if (str.startsWith('\x1b')) return;

        // 过滤控制字符，插入普通可打印文字（含中文输入法一次送入多个汉字！）
        const printable = str.replace(/[\x00-\x1f\x7f]/g, '');
        if (printable) insertText(printable);
      };

      stdin.on('data', onData);
      render();
    });
  }

  /** 简单单行确认问答（用于审批 / 选择模型 / 选择历史） */
  function askQuick(promptText) {
    return new Promise((resolve) => {
      stdout.write(promptText);
      let ans = '';
      const onData = (chunk) => {
        const s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        if (s === '\x03') {
          stdin.removeListener('data', onData);
          stdout.write('\n');
          resolve('');
          return;
        }
        if (s === '\r' || s === '\n') {
          stdin.removeListener('data', onData);
          stdout.write('\n');
          resolve(ans.trim());
          return;
        }
        if (s === '\x7f' || s === '\b') {
          if (ans.length > 0) {
            const arr = Array.from(ans);
            const removed = arr.pop();
            ans = arr.join('');
            const w = charWidth(removed);
            stdout.write('\b'.repeat(w) + ' '.repeat(w) + '\b'.repeat(w));
          }
          return;
        }
        if (s.startsWith('\x1b')) return;
        const p = s.replace(/[\x00-\x1f\x7f]/g, '');
        if (p) {
          ans += p;
          stdout.write(p);
        }
      };
      stdin.on('data', onData);
    });
  }

  // 把快捷键提示里的 Ctrl+M 修正为准确的 Alt+M / Ctrl+T（因为终端里 Ctrl+M == Enter！）
  // 上面 render 里的文案同步调整为清晰无歧义的快捷键说明。
  while (true) {
    const turn = await readInteractiveTurn();
    if (!turn || turn.type !== 'submit') continue;
    const line = turn.text;

    // ── 处理斜杠命令 ────────────────────────────────────────────
    if (line === '/exit' || line === '/quit' || line === 'exit') {
      cleanupAndExit();
      return;
    }
    if (line === '/help' || line === '/?') {
      printHelp();
      continue;
    }
    if (line === '/clear') {
      stdout.write('\x1b[2J\x1b[H');
      renderBanner({ cfg, modelLabel: getModelInfo(selectedModel).label, cwd, balanceText: balanceSummary });
      continue;
    }
    if (line === '/new') {
      session = createSession({ cwd, model: selectedModel, permissionMode });
      pendingImages = [];
      console.log(`${C.green}✓ 已开启新对话。${C.reset}\n`);
      continue;
    }
    if (line === '/balance') {
      await refreshBalance(true);
      console.log(`${C.cyan}[余额]${C.reset} ${balanceSummary}\n`);
      continue;
    }
    if (line === '/import') {
      const res = importLegacyKeys();
      cfg = getPublicConfig();
      console.log(res.imported ? `${C.green}✓ 已导入旧版密钥。${C.reset}\n` : `${C.yellow}未找到旧版密钥文件。${C.reset}\n`);
      await refreshBalance(true);
      continue;
    }
    if (line === '/open') {
      const realDir = cwd === '@workspace' ? WORKSPACE_DIR : path.normalize(cwd);
      try {
        const child = spawn('explorer.exe', [realDir], { cwd: os.tmpdir(), detached: true, stdio: 'ignore' });
        child.unref();
        console.log(`${C.green}✓ 已在资源管理器打开：${realDir}${C.reset}\n`);
      } catch (e) {
        console.log(`${C.red}打开失败：${e instanceof Error ? e.message : String(e)}${C.reset}\n`);
      }
      continue;
    }
    if (line === '/export') {
      const latest = getSession(session.id) || session;
      const md = exportSessionMarkdown(latest);
      const desktop = getDesktopPath();
      const safeTitle = String(latest.title || '排障记录').replace(/[\\/:*?"<>|]/g, '_').slice(0, 32);
      const stamp = new Date().toISOString().slice(0, 10);
      const outPath = path.join(desktop, `${safeTitle}_${stamp}.md`);
      fs.writeFileSync(outPath, md, 'utf8');
      console.log(`${C.green}✓ 已导出到桌面：${outPath}${C.reset}\n`);
      continue;
    }
    if (line === '/history') {
      const list = listSessions('').slice(0, 12);
      if (!list.length) {
        console.log(`${C.dim}暂无历史会话。${C.reset}\n`);
        continue;
      }
      console.log(`${C.bold}最近历史会话（与图形版互通）：${C.reset}`);
      list.forEach((s, idx) => {
        const mark = s.id === session.id ? `${C.cyan}*${C.reset}` : ' ';
        console.log(`  ${mark} ${idx + 1}. ${s.title} ${C.dim}(${s.hostName || '本机'} · ${s.messageCount || 0} 条)${C.reset}`);
      });
      const pick = await askQuick('输入编号恢复（回车取消）> ');
      const num = Number(pick);
      if (num >= 1 && num <= list.length) {
        const loaded = getSession(list[num - 1].id);
        if (loaded) {
          session = loaded;
          cwd = loaded.cwd || '@workspace';
          if (loaded.model) selectedModel = loaded.model;
          console.log(`${C.green}✓ 已恢复会话「${loaded.title}」（目录：${labelForCwd(cwd)}）${C.reset}\n`);
          await refreshBalance(false);
        }
      }
      continue;
    }
    if (line.startsWith('/mkdir')) {
      const name = line.slice(6).trim().replace(/^["']+|["']+$/g, '');
      if (!name || /[\\/:*?"<>|]/.test(name)) {
        console.log(`${C.yellow}用法：/mkdir <项目文件夹名>（不能包含非法字符）${C.reset}\n`);
        continue;
      }
      const parentReal = cwd === '@workspace' ? getDesktopPath() : path.normalize(cwd);
      const nextDir = path.join(parentReal, name);
      try {
        if (!fs.existsSync(nextDir)) fs.mkdirSync(nextDir, { recursive: true });
        cwd = nextDir;
        updateSessionMeta(session.id, { cwd });
        console.log(`${C.green}✓ 已创建并切入项目文件夹：${nextDir}${C.reset}\n`);
      } catch (e) {
        console.log(`${C.red}创建失败：${e instanceof Error ? e.message : String(e)}${C.reset}\n`);
      }
      continue;
    }
    if (line === '/cwd' || line.startsWith('/cwd ')) {
      const arg = line.slice(4).trim();
      if (!arg) {
        // 交互式工作目录菜单：快捷目录 + 本机磁盘 + 拖目录/输路径 + 新建文件夹
        const options = [{ label: 'U盘工作区', path: '@workspace', hint: WORKSPACE_DIR }];
        const profile = getRealUserProfile();
        if (profile) {
          for (const [label, sub] of [['桌面', 'Desktop'], ['文档', 'Documents'], ['下载', 'Downloads']]) {
            const p = path.join(profile, sub);
            if (fs.existsSync(p)) options.push({ label, path: p, hint: p });
          }
        }
        const drives = await listWindowsDrives();
        for (const d of drives) {
          options.push({
            label: `${d.drive}${d.label ? ` (${d.label})` : ''}`,
            path: d.path,
            hint: d.freeGb >= 0 ? `可用 ${d.freeGb} GB` : d.path,
          });
        }
        console.log(`${C.bold}当前工作目录：${C.cyan}${cwd === '@workspace' ? WORKSPACE_DIR : cwd}${C.reset}`);
        console.log(`${C.dim}选择快捷位置（输入编号、直接拖入任意文件夹、输入路径，或输入 n 新建项目文件夹）：${C.reset}`);
        options.forEach((opt, idx) => {
          const mark = opt.path === cwd ? `${C.cyan}*${C.reset}` : ' ';
          console.log(`  ${mark} ${idx + 1}. ${opt.label.padEnd(14)} ${C.dim}${opt.hint}${C.reset}`);
        });
        console.log(`    ${C.cyan}n${C.reset}. 新建项目文件夹并切入`);
        const pick = await askQuick('请选择（回车取消）> ');
        if (!pick) { console.log(''); continue; }
        if (pick.toLowerCase() === 'n') {
          const name = (await askQuick('输入新项目文件夹名 > ')).replace(/^["']+|["']+$/g, '');
          if (name && !/[\\/:*?"<>|]/.test(name)) {
            const parentReal = cwd === '@workspace' ? getDesktopPath() : path.normalize(cwd);
            const nextDir = path.join(parentReal, name);
            try {
              if (!fs.existsSync(nextDir)) fs.mkdirSync(nextDir, { recursive: true });
              cwd = nextDir;
              updateSessionMeta(session.id, { cwd });
              console.log(`${C.green}✓ 已创建并切入：${nextDir}${C.reset}\n`);
            } catch (e) {
              console.log(`${C.red}创建失败：${e instanceof Error ? e.message : String(e)}${C.reset}\n`);
            }
          }
          continue;
        }
        const num = Number(pick);
        const target = num >= 1 && num <= options.length ? options[num - 1].path : resolveCwdAlias(pick, cwd);
        const check = resolveSessionCwd(target);
        if (!check.exists && target !== '@workspace') {
          console.log(`${C.red}目录不存在：${target}${C.reset}\n`);
        } else {
          cwd = target;
          updateSessionMeta(session.id, { cwd });
          console.log(`${C.green}✓ 已切换工作目录 -> ${cwd === '@workspace' ? 'U盘工作区' : cwd}${C.reset}\n`);
        }
      } else {
        const target = resolveCwdAlias(arg, cwd);
        const check = resolveSessionCwd(target);
        if (!check.exists && target !== '@workspace') {
          console.log(`${C.red}目录不存在：${target}${C.reset}\n`);
        } else {
          cwd = target;
          updateSessionMeta(session.id, { cwd });
          console.log(`${C.green}✓ 已切换工作目录 -> ${cwd === '@workspace' ? 'U盘工作区' : cwd}${C.reset}\n`);
        }
      }
      continue;
    }
    if (line.startsWith('/perm')) {
      const next = line.slice(5).trim();
      if (PERM_CYCLE.includes(next)) {
        permissionMode = next;
        console.log(`${C.green}✓ 权限模式 -> ${PERM_LABELS[permissionMode].text}${C.reset}\n`);
      } else {
        console.log(`当前权限：${PERM_LABELS[permissionMode].text}（可选 manual / auto / allow_all，或直接按 Shift+Tab 切换）\n`);
      }
      continue;
    }
    if (line.startsWith('/model')) {
      const arg = line.slice(6).trim();
      if (arg && MODEL_CATALOG.some((m) => m.id === arg)) {
        selectedModel = arg;
        console.log(`${C.green}✓ 模型 -> ${getModelInfo(selectedModel).label}${C.reset}\n`);
        await refreshBalance(false);
      } else {
        console.log(`${C.bold}可选模型（输入编号，或直接按 Alt+M / Ctrl+T 快速轮换）：${C.reset}`);
        MODEL_CATALOG.forEach((m, idx) => {
          const mark = m.id === selectedModel ? `${C.cyan}*${C.reset}` : ' ';
          console.log(`  ${mark} ${idx + 1}. ${m.label} ${C.dim}(${m.id})${C.reset}`);
        });
        const pick = await askQuick('选择编号（回车取消）> ');
        const num = Number(pick);
        if (num >= 1 && num <= MODEL_CATALOG.length) {
          selectedModel = MODEL_CATALOG[num - 1].id;
          console.log(`${C.green}✓ 模型 -> ${getModelInfo(selectedModel).label}${C.reset}\n`);
          await refreshBalance(false);
        }
      }
      continue;
    }

    // 若用户直接把文件夹拖进黑框回车，自动识别并切换工作目录！
    if (!line.startsWith('/') && pendingImages.length === 0) {
      const draggedDir = tryDirFromPath(line);
      if (draggedDir) {
        cwd = draggedDir;
        updateSessionMeta(session.id, { cwd });
        console.log(`${C.green}✓ 已识别拖入文件夹，切换工作目录 -> ${draggedDir}${C.reset}\n`);
        continue;
      }
    }

    // 处理 /paste [问题] 与 /img <路径> [问题]
    let promptContent = line;
    if (line === '/paste' || line.startsWith('/paste ')) {
      const clip = readWindowsClipboard(false);
      if (clip.kind !== 'image' || !clip.image) {
        console.log(`${C.yellow}${clip.kind === 'error' ? clip.message : '剪贴板里没有图片（请先 Win+Shift+S 截图后再试）'}${C.reset}\n`);
        continue;
      }
      pendingImages.push(clip.image);
      promptContent = line.slice(6).trim();
      console.log(`${C.green}✓ 已附带剪贴板截图：${clip.image.name} (${clip.image.sizeKb}KB)${C.reset}`);
    } else if (line === '/img' || line.startsWith('/img ')) {
      const parsed = parseImagePathAndPrompt(line.slice(4));
      if (!parsed || !parsed.filePath) {
        console.log(`${C.yellow}用法：/img <图片路径> [问题]，或直接把图片拖进窗口。${C.reset}\n`);
        continue;
      }
      try {
        const img = readLocalImageFile(parsed.filePath);
        pendingImages.push(img);
        promptContent = parsed.prompt;
        console.log(`${C.green}✓ 已附带图片：${img.name} (${img.sizeKb}KB)${C.reset}`);
      } catch (e) {
        console.log(`${C.red}${e instanceof Error ? e.message : String(e)}${C.reset}\n`);
        continue;
      }
    }

    const imagesToSend = [...pendingImages];
    if (!promptContent && imagesToSend.length > 0) {
      promptContent = '请帮我分析图片里的内容或报错。';
    }

    // 非识图模型（仅 DeepSeek V4 Pro）温和提示
    if (imagesToSend.length > 0 && !getModelInfo(selectedModel).supportsVision) {
      const curLabel = getModelInfo(selectedModel).label;
      const ans = (await askQuick(`${C.yellow}当前模型「${curLabel}」不支持识图，是否切回 DeepSeek V4.1 Flash 发送？(Y/n) > ${C.reset}`)).toLowerCase();
      if (ans === 'n' || ans === 'no') {
        console.log(`${C.dim}已取消发送。${C.reset}\n`);
        continue;
      }
      selectedModel = 'deepseek-flash';
      console.log(`${C.green}✓ 已切换至 DeepSeek V4.1 Flash${C.reset}`);
      await refreshBalance(false);
    }

    // 确认发送：清空待发队列，回显用户气泡
    pendingImages = [];
    const imgBadges = imagesToSend.map((im, i) => `${C.bgChip} 图片 #${i + 1} ${C.reset}`).join(' ');
    console.log(`${C.cyan}${C.bold}❯${C.reset} ${imgBadges ? `${imgBadges} ` : ''}${promptContent}`);

    // 运行期：支持按 Esc 实时停止当前生成 + 动态微旋转状态指示
    let activeRunId = '';
    let printedText = false;
    let toolCount = 0;
    let waitingApproval = false;
    let approvalChain = Promise.resolve();
    const spinFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let spinIdx = 0;
    let spinText = '正在连接模型…';
    let spinTimer = null;
    const turnStartedAt = Date.now();

    const stopSpinner = () => {
      if (spinTimer) {
        clearInterval(spinTimer);
        spinTimer = null;
        stdout.write('\r\x1b[2K');
      }
    };
    const startSpinner = (label) => {
      spinText = label;
      if (spinTimer) return;
      spinTimer = setInterval(() => {
        if (waitingApproval || printedText) return;
        const sec = formatSec(Date.now() - turnStartedAt);
        stdout.write(`\r\x1b[2K${C.cyan}${spinFrames[spinIdx++ % spinFrames.length]}${C.reset} ${C.dim}${spinText} · ${sec}（按 Esc 停止）${C.reset}`);
      }, 100);
    };

    const onRunKey = (chunk) => {
      if (waitingApproval) return;
      const s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (s === '\x1b' || s === '\x03') {
        if (activeRunId) {
          stopSpinner();
          console.log(`\n${C.yellow}■ 正在停止当前任务…${C.reset}`);
          stopRun(activeRunId);
        }
      }
    };
    stdin.on('data', onRunKey);
    startSpinner('正在思考…');

    try {
      await executeChatTurn({
        sessionId: session.id,
        content: promptContent,
        images: imagesToSend,
        modelId: selectedModel,
        permissionMode,
        cwd,
        sendEvent: (event, data) => {
          if (event === 'turn_start') {
            activeRunId = String(data.runId || '');
          } else if (event === 'thinking_delta') {
            spinText = '正在深度思考…';
          } else if (event === 'tool_start') {
            toolCount += 1;
            const st = data.step;
            const target = st?.input?.command || st?.input?.path || st?.input?.query || '';
            stopSpinner();
            console.log(`${C.dim}  ▸ ${st?.label || st?.name}${target ? `  ${truncateCols(String(target), 64)}` : ''}${C.reset}`);
            startSpinner(`正在${st?.label || st?.name}…`);
          } else if (event === 'tool_approval_required') {
            approvalChain = approvalChain.then(async () => {
              waitingApproval = true;
              stopSpinner();
              const isHigh = data.risk?.level === 'high';
              const col = isHigh ? C.red : C.yellow;
              const cmd = data.input?.command || data.input?.path || JSON.stringify(data.input || {});
              console.log(`\n${col}${C.bold}${isHigh ? '⚠ [高危命令拦截]' : '◆ [请求操作确认]'} ${data.label}（${data.risk?.reason || ''}）${C.reset}`);
              console.log(`${col}  ${String(cmd).slice(0, 260)}${C.reset}`);
              const ans = (await askQuick(`${col}是否允许执行？(y/N) > ${C.reset}`)).toLowerCase();
              waitingApproval = false;
              resolveApproval(data.runId, data.approvalId, ans === 'y' || ans === 'yes');
              if (ans === 'y' || ans === 'yes') startSpinner(`正在执行 ${data.label}…`);
            });
          } else if (event === 'tool_result') {
            const st = data.step;
            stopSpinner();
            const mark = st?.status === 'done' ? `${C.green}✓${C.reset}` : `${C.red}✗${C.reset}`;
            console.log(`  ${mark} ${C.dim}${st?.label || st?.name} · ${st?.summary || st?.status}${C.reset}`);
            startSpinner('正在整理结果…');
          } else if (event === 'text_delta') {
            if (!printedText) {
              stopSpinner();
              if (toolCount > 0) {
                console.log(`${C.green}✓${C.reset} ${C.dim}已完成 ${toolCount} 步 · 用时 ${formatSec(Date.now() - turnStartedAt)}${C.reset}\n`);
              } else {
                stdout.write('\n');
              }
              printedText = true;
            }
            stdout.write(String(data.delta || ''));
          } else if (event === 'session_titled') {
            if (data.title) session.title = String(data.title);
          } else if (event === 'turn_complete') {
            stopSpinner();
            const msg = data.message;
            const totalTok = (msg?.usage?.inputTokens || 0) + (msg?.usage?.outputTokens || 0);
            stdout.write(printedText ? '\n\n' : '\n');
            console.log(
              `${C.dim}── ${getModelInfo(msg?.model || selectedModel).label} · ${formatSec(msg?.durationMs)}${totalTok > 0 ? ` · ${totalTok.toLocaleString()} tokens` : ''} ──${C.reset}\n`,
            );
          } else if (event === 'turn_error') {
            stopSpinner();
            console.log(`\n${C.red}[出错] ${data.error || '请求失败'}${C.reset}\n`);
          }
        },
      });
      await approvalChain;
    } catch (err) {
      stopSpinner();
      console.log(`\n${C.red}[出错] ${err instanceof Error ? err.message : String(err)}${C.reset}\n`);
    } finally {
      stopSpinner();
      stdin.removeListener('data', onRunKey);
    }

    await refreshBalance(false);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startCliMode();
}
