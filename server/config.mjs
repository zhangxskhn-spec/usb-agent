import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
export const WORKSPACE_DIR = path.join(ROOT, 'workspace');
export const PUBLIC_DIR = path.join(ROOT, 'app', 'public');
export const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
export const RULES_FILE = path.join(DATA_DIR, 'rules.md');

export const MODEL_CATALOG = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek V4.1 Flash',
    provider: 'deepseek',
    supportsVision: true,
    thinkingBudget: 2048,
    maxTokens: 8192,
    badge: '主力 · 支持识图',
    description: '响应快、支持粘贴截图识图，适合日常排障、看报错与写脚本',
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro',
    provider: 'deepseek',
    supportsVision: false,
    thinkingBudget: 24576,
    maxTokens: 32768,
    badge: '深度推理',
    description: '更强复杂推理能力，适合疑难排查与长逻辑分析（不支持图片）',
  },
  {
    id: 'mimo-v2.6-flash',
    label: 'MiMo V2.6 Flash',
    provider: 'mimo',
    supportsVision: true,
    thinkingBudget: 2048,
    maxTokens: 8192,
    badge: '快速',
    description: '小米 MiMo 快速模型',
  },
  {
    id: 'mimo-v2.6-pro',
    label: 'MiMo V2.6 Pro',
    provider: 'mimo',
    supportsVision: true,
    thinkingBudget: 24576,
    maxTokens: 32768,
    badge: '深度推理',
    description: '小米 MiMo 深度推理模型',
  },
];

export const DEFAULT_CONFIG = {
  deepseekApiKey: '',
  deepseekBaseUrl: 'https://api.deepseek.com/anthropic',
  mimoApiKey: '',
  mimoBaseUrl: 'https://api.xiaomimimo.com/anthropic',
  defaultModel: 'deepseek-flash',
  defaultPermissionMode: 'auto',
  autoFallbackToMimo: true,
  enableThinking: true,
  privacyModeDefault: false,
};

export function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
}

export function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.writeFileSync(filePath, content, 'utf8');
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

export function loadConfig() {
  ensureDataDirs();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(patch) {
  const cur = loadConfig();
  const next = { ...cur };
  if (typeof patch.deepseekApiKey === 'string') next.deepseekApiKey = patch.deepseekApiKey.trim();
  if (typeof patch.deepseekBaseUrl === 'string' && patch.deepseekBaseUrl.trim()) {
    next.deepseekBaseUrl = patch.deepseekBaseUrl.trim().replace(/\/+$/, '');
  }
  if (typeof patch.mimoApiKey === 'string') next.mimoApiKey = patch.mimoApiKey.trim();
  if (typeof patch.mimoBaseUrl === 'string' && patch.mimoBaseUrl.trim()) {
    next.mimoBaseUrl = patch.mimoBaseUrl.trim().replace(/\/+$/, '');
  }
  if (typeof patch.defaultModel === 'string' && MODEL_CATALOG.some((m) => m.id === patch.defaultModel)) {
    next.defaultModel = patch.defaultModel;
  }
  if (patch.defaultPermissionMode === 'manual' || patch.defaultPermissionMode === 'auto' || patch.defaultPermissionMode === 'allow_all') {
    next.defaultPermissionMode = patch.defaultPermissionMode;
  }
  if (typeof patch.autoFallbackToMimo === 'boolean') next.autoFallbackToMimo = patch.autoFallbackToMimo;
  if (typeof patch.enableThinking === 'boolean') next.enableThinking = patch.enableThinking;
  if (typeof patch.privacyModeDefault === 'boolean') next.privacyModeDefault = patch.privacyModeDefault;
  atomicWriteFile(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n');
  return next;
}

export function maskSecret(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function getPublicConfig() {
  const cfg = loadConfig();
  return {
    deepseekKeySet: Boolean(cfg.deepseekApiKey),
    deepseekKeyMask: maskSecret(cfg.deepseekApiKey),
    deepseekBaseUrl: cfg.deepseekBaseUrl,
    mimoKeySet: Boolean(cfg.mimoApiKey),
    mimoKeyMask: maskSecret(cfg.mimoApiKey),
    mimoBaseUrl: cfg.mimoBaseUrl,
    defaultModel: cfg.defaultModel,
    defaultPermissionMode: cfg.defaultPermissionMode,
    autoFallbackToMimo: cfg.autoFallbackToMimo,
    enableThinking: cfg.enableThinking,
    privacyModeDefault: cfg.privacyModeDefault,
    models: MODEL_CATALOG,
    legacyKeysAvailable: findLegacyEnvFiles().length > 0,
    hostName: os.hostname(),
    osRelease: os.release(),
    totalMemGb: Math.round((os.totalmem() / 1073741824) * 10) / 10,
    usbRoot: ROOT,
    workspaceDir: WORKSPACE_DIR,
  };
}

export function getModelInfo(modelId) {
  return MODEL_CATALOG.find((m) => m.id === modelId) || MODEL_CATALOG[0];
}

export function loadRules() {
  ensureDataDirs();
  try {
    return fs.readFileSync(RULES_FILE, 'utf8');
  } catch {
    return '';
  }
}

export function saveRules(text) {
  ensureDataDirs();
  atomicWriteFile(RULES_FILE, String(text || ''));
}

function parseEnvFile(filePath, out) {
  try {
    const txt = fs.readFileSync(filePath, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      const l = line.trim();
      if (!l || l.startsWith('#')) continue;
      const idx = l.indexOf('=');
      if (idx <= 0) continue;
      const k = l.slice(0, idx).trim();
      const v = l.slice(idx + 1).trim();
      if (v) out[k] = v;
    }
  } catch { /* ignore */ }
}

export function findLegacyEnvFiles() {
  const parent = path.dirname(ROOT);
  const candidates = [
    path.join(parent, 'U盘AI助手', 'config', 'keys.env'),
    path.join(parent, 'U盘AI助手', 'data', 'home', 'keys.env'),
  ];
  return candidates.filter((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });
}

export function importLegacyKeys() {
  const files = findLegacyEnvFiles();
  if (!files.length) return { imported: false, reason: '未在同级目录找到旧版 U盘AI助手 的密钥文件' };
  const kv = {};
  for (const f of files) parseEnvFile(f, kv);
  const patch = {};
  if (kv.DEEPSEEK_API_KEY) patch.deepseekApiKey = kv.DEEPSEEK_API_KEY;
  if (kv.MIMO_API_KEY) patch.mimoApiKey = kv.MIMO_API_KEY;
  if (!patch.deepseekApiKey && !patch.mimoApiKey) {
    return { imported: false, reason: '旧版 keys.env 中未找到有效的 API Key' };
  }
  saveConfig(patch);
  return {
    imported: true,
    deepseekImported: Boolean(patch.deepseekApiKey),
    mimoImported: Boolean(patch.mimoApiKey),
  };
}

export function getRealUserProfile() {
  return String(process.env.XZ_REAL_USERPROFILE || process.env.AI_REAL_USERPROFILE || process.env.USERPROFILE || os.homedir() || '').trim();
}

export function getDesktopPath() {
  const profile = getRealUserProfile();
  if (profile) {
    const d = path.join(profile, 'Desktop');
    if (fs.existsSync(d)) return d;
  }
  return WORKSPACE_DIR;
}
