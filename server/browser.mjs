import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getRealUserProfile, ROOT } from './config.mjs';

/** 前端编译与 CSS 降级后的最低可用 Chromium 内核主版本 */
export const MIN_CHROMIUM_MAJOR = 87;

function hostEnv() {
  const real = getRealUserProfile();
  const env = { ...process.env };
  if (real) {
    env.USERPROFILE = real;
    env.HOME = real;
    env.LOCALAPPDATA = path.join(real, 'AppData', 'Local');
    env.APPDATA = path.join(real, 'AppData', 'Roaming');
    env.TEMP = path.join(real, 'AppData', 'Local', 'Temp');
    env.TMP = env.TEMP;
  }
  return env;
}

/** 扫描 U 盘便携浏览器（最高优先级：若用户放入 runtime/browser 即可完全无视宿主机老浏览器） */
function findPortableBrowser() {
  const candidates = [
    path.join(ROOT, 'runtime', 'browser', 'chrome.exe'),
    path.join(ROOT, 'runtime', 'browser', 'chromium.exe'),
    path.join(ROOT, 'runtime', 'browser', 'msedge.exe'),
    path.join(ROOT, 'runtime', 'browser', 'App', 'Chrome-bin', 'chrome.exe'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch { /* ignore */ }
  }
  return '';
}

function collectHostBrowserCandidates() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const real = getRealUserProfile();
  const localAppData = real ? path.join(real, 'AppData', 'Local') : (process.env.LOCALAPPDATA || '');

  const raw = [
    { name: 'Edge', path: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
    { name: 'Edge', path: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
    localAppData && { name: 'Edge', path: path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
    { name: 'Chrome', path: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Chrome', path: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    localAppData && { name: 'Chrome', path: path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Brave', path: path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
    localAppData && { name: 'Brave', path: path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
  ].filter(Boolean);

  const seen = new Set();
  const found = [];
  for (const item of raw) {
    const norm = item.path.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    try {
      if (fs.existsSync(item.path)) found.push(item);
    } catch { /* ignore */ }
  }
  return found;
}

/**
 * 批量读取候选浏览器 exe 的真实 ProductVersion / FileVersion 主版本号。
 * 若宿主机禁用 PowerShell，则从同级版本子目录名（如 131.0.6778.86）兜底提取，零依赖、极快。
 */
function readExeMajorVersions(candidates) {
  const result = new Map();
  if (!candidates.length) return result;

  // 1) 优先尝试从同级目录版本号提取（Edge/Chrome/Brave 的 Application 目录下均存在 <major.minor.build.patch> 目录，毫秒级且不受 PS 禁用影响）
  for (const c of candidates) {
    try {
      const dir = path.dirname(c.path);
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      let best = 0;
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const m = ent.name.match(/^(\d+)\.\d+\.\d+\.\d+$/);
        if (m) best = Math.max(best, Number(m[1]));
      }
      if (best > 0) result.set(c.path, best);
    } catch { /* ignore */ }
  }

  // 2) 对未通过目录识别到的候选，补用 PowerShell 读 FileVersionInfo
  const missing = candidates.filter((c) => !result.has(c.path));
  if (missing.length) {
    try {
      const script = missing
        .map((c) => {
          const esc = c.path.replace(/'/g, "''");
          return `Write-Output ('${esc}|' + (Get-Item -LiteralPath '${esc}').VersionInfo.ProductVersion)`;
        })
        .join('; ');
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 2500, encoding: 'utf8', windowsHide: true },
      );
      for (const line of out.split(/\r?\n/)) {
        const sep = line.lastIndexOf('|');
        if (sep < 0) continue;
        const p = line.slice(0, sep).trim();
        const ver = line.slice(sep + 1).trim();
        const m = ver.match(/^(\d+)\./);
        if (m) result.set(p, Number(m[1]));
      }
    } catch { /* ignore */ }
  }

  return result;
}

/**
 * 检测本机最佳可用现代浏览器：
 * - 优先 U 盘自带 runtime/browser/*
 * - 其次宿主机最高版本的 Edge/Chrome/Brave（要求主版本 >= MIN_CHROMIUM_MAJOR）
 */
export function detectBestBrowser() {
  const portable = findPortableBrowser();
  if (portable) {
    return {
      ok: true,
      source: 'portable',
      name: '便携 Chromium',
      browser: portable,
      major: 999,
      bestFound: null,
    };
  }

  const candidates = collectHostBrowserCandidates();
  const versions = readExeMajorVersions(candidates);
  const scored = candidates
    .map((c) => ({ ...c, major: versions.get(c.path) || 0 }))
    .sort((a, b) => b.major - a.major);

  const bestModern = scored.find((c) => c.major >= MIN_CHROMIUM_MAJOR);
  if (bestModern) {
    return {
      ok: true,
      source: 'host',
      name: bestModern.name,
      browser: bestModern.path,
      major: bestModern.major,
      bestFound: bestModern,
    };
  }

  // 若存在候选但拿不到版本号（major === 0），仍乐观尝试；若拿到了明确过老版本（如 Chrome 49），则判定不合格
  const unknownVer = scored.find((c) => c.major === 0);
  if (unknownVer && !scored.some((c) => c.major > 0)) {
    return {
      ok: true,
      source: 'host',
      name: unknownVer.name,
      browser: unknownVer.path,
      major: 0,
      bestFound: unknownVer,
    };
  }

  return {
    ok: false,
    source: 'none',
    name: '',
    browser: '',
    major: scored[0]?.major || 0,
    bestFound: scored[0] || null,
  };
}

export function getTempProfileDir() {
  const real = getRealUserProfile();
  const tempRoot = real ? path.join(real, 'AppData', 'Local', 'Temp') : os.tmpdir();
  return path.join(tempRoot, 'xiaozhang-agent-browser');
}

export function openAppWindow(url) {
  const detected = detectBestBrowser();
  const profileDir = getTempProfileDir();

  if (detected.ok && detected.browser) {
    try {
      fs.mkdirSync(profileDir, { recursive: true });
    } catch { /* ignore */ }
    const child = spawn(
      detected.browser,
      [
        `--user-data-dir=${profileDir}`,
        `--app=${url}`,
        '--window-size=1220,820',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-mode',
        '--disable-features=msEdgeSidebarV2',
      ],
      {
        cwd: os.tmpdir(),
        detached: false,
        stdio: 'ignore',
        env: hostEnv(),
      },
    );
    child.unref();
    return { ok: true, browser: detected.browser, major: detected.major, profileDir, child };
  }

  // 无现代浏览器（如 Chrome 49 / 旧 EdgeHTML），不再盲目打开注定白屏的旧内核
  return {
    ok: false,
    browser: '',
    major: detected.major,
    bestFound: detected.bestFound,
    profileDir: '',
    child: null,
  };
}

export function cleanupTempProfile() {
  const dir = getTempProfileDir();
  // 精准结束以本临时目录启动的 Edge/Chrome 多进程（不影响宿主机用户自己的浏览器）
  try {
    const escaped = dir.replace(/'/g, "''");
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${escaped}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      ],
      { cwd: os.tmpdir(), timeout: 2500, stdio: 'ignore', windowsHide: true },
    );
  } catch { /* ignore */ }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch { /* ignore */ }
}

// 供启动脚本快速探测：node server/browser.mjs --probe
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--probe')) {
  const info = detectBestBrowser();
  if (info.ok) {
    const tag = info.source === 'portable' ? 'U盘便携浏览器' : `${info.name}${info.major ? ` ${info.major}` : ''}`;
    console.log(`[浏览器检测通过] ${tag}`);
    process.exit(0);
  } else {
    const foundDesc = info.bestFound
      ? `本机最高仅检测到 ${info.bestFound.name} ${info.bestFound.major}`
      : '本机未检测到 Chromium 内核 Edge/Chrome';
    console.log(`[老电脑降级] ${foundDesc}（网页界面需 >= ${MIN_CHROMIUM_MAJOR}），自动切换为轻量终端模式。`);
    process.exit(2);
  }
}
