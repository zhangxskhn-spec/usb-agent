/**
 * 适配自开源插件 wzy816/dsh-plugin-deepseek-balance，并扩展支持小米 MiMo 官方余额接口：
 * - DeepSeek：GET /user/balance + 峰谷时段（工作日北京时间 09:00-12:00 / 14:00-18:00 峰时 2×，排除法定节假日）+ 本会话费用估算
 * - MiMo：GET /v1/platform/balance（及 tp- 套餐 /v1/platform/token_plan）+ 闲时优惠时段（北京时间 00:00-08:00 0.8×）+ 本会话用量统计
 */
import { loadConfig } from './config.mjs';
import { getSession } from './storage.mjs';

const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const BALANCE_TTL_MS = 60 * 1000;
const HOLIDAY_TTL_MS = 6 * 3600 * 1000;
const REQUEST_TIMEOUT_MS = 10000;

/** DeepSeek 峰时窗口（UTC 小时）：对应北京时间 09:00-12:00 与 14:00-18:00 */
const DEEPSEEK_PEAK_WINDOWS_UTC = [
  [1, 4],
  [6, 10],
];

const PEAK_MULTIPLIER = 2;

/** DeepSeek 官方谷时基准价（每百万 tokens），峰时 2× */
const DEEPSEEK_MODEL_PRICES = {
  CNY: {
    'deepseek-flash': { input: 1, output: 4 },
    'deepseek-v4-pro': { input: 4.5, output: 13.5 },
  },
  USD: {
    'deepseek-flash': { input: 0.15, output: 0.6 },
    'deepseek-v4-pro': { input: 0.66, output: 1.98 },
  },
};

const state = {
  balances: {
    deepseek: null,
    mimo: null,
  },
  holidayYears: new Map(),
};

export function invalidateBalanceCache() {
  state.balances.deepseek = null;
  state.balances.mimo = null;
}

function pad2(v) {
  return String(v).padStart(2, '0');
}

function utcDayKey(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function isDeepSeekPeakAt(ms, holidays) {
  const d = new Date(ms);
  const weekday = d.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  if (holidays.has(utcDayKey(ms))) return false;
  const h = d.getUTCHours();
  return DEEPSEEK_PEAK_WINDOWS_UTC.some(([s, e]) => h >= s && h < e);
}

function nextDeepSeekSwitchAt(ms, holidays) {
  const current = isDeepSeekPeakAt(ms, holidays);
  const start = new Date(ms);
  const dayStart = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  for (let offset = 0; offset <= 12; offset += 1) {
    for (const hour of [0, 1, 4, 6, 10]) {
      const boundary = dayStart + offset * DAY_MS + hour * HOUR_MS;
      if (boundary <= ms) continue;
      if (isDeepSeekPeakAt(boundary, holidays) !== current) return boundary;
    }
  }
  return null;
}

function describeDeepSeekPeriod(ms, holidays) {
  const d = new Date(ms);
  const weekday = d.getUTCDay();
  const dayKey = utcDayKey(ms);
  const holidayName = holidays.get(dayKey) || null;
  const weekend = weekday === 0 || weekday === 6;
  const peak = isDeepSeekPeakAt(ms, holidays);
  const boundary = nextDeepSeekSwitchAt(ms, holidays);
  let reason = 'off-peak-window';
  if (holidayName !== null) reason = 'holiday';
  else if (weekend) reason = 'weekend';
  else if (peak) reason = 'peak-window';
  return {
    state: peak ? 'peak' : 'off-peak',
    nextSwitchAt: boundary,
    nextState: boundary === null ? null : (isDeepSeekPeakAt(boundary, holidays) ? 'peak' : 'off-peak'),
    utcDate: dayKey,
    isWeekend: weekend,
    holiday: holidayName,
    reason,
  };
}

/**
 * 小米 MiMo 闲时优惠规则：北京时间 00:00–08:00（UTC 16:00–24:00）为 0.8× 闲时优惠，其余时间标准计费
 */
function describeMimoPeriod(ms) {
  const d = new Date(ms);
  const utcH = d.getUTCHours();
  const isDiscount = utcH >= 16; // UTC 16:00-24:00 == CST 00:00-08:00
  const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const nextSwitchAt = isDiscount ? dayStart + DAY_MS : dayStart + 16 * HOUR_MS;
  return {
    state: isDiscount ? 'off-peak' : 'standard',
    nextSwitchAt,
    nextState: isDiscount ? 'standard' : 'off-peak',
    utcDate: utcDayKey(ms),
    isWeekend: false,
    holiday: null,
    reason: isDiscount ? 'mimo-discount-window' : 'mimo-standard-window',
  };
}

async function fetchWithTimeout(url, timeoutMs, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function loadHolidayYear(year, force) {
  const cached = state.holidayYears.get(year);
  if (!force && cached) {
    const age = Date.now() - cached.fetchedAt;
    if (age < HOLIDAY_TTL_MS && (cached.status === 'ready' || age < 60000)) return cached;
  }
  const record = { fetchedAt: Date.now(), status: 'unavailable', days: new Map(), error: null };
  try {
    const resp = await fetchWithTimeout(`https://timor.tech/api/holiday/year/${year}`, 5000, {
      headers: { accept: 'application/json' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    if (!payload || payload.code !== 0 || !payload.holiday) throw new Error('无节假日数据');
    for (const [monthDay, entry] of Object.entries(payload.holiday)) {
      if (!entry || entry.holiday !== true) continue;
      const day = typeof entry.date === 'string' ? entry.date : `${year}-${monthDay}`;
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null;
      record.days.set(day, name);
    }
    record.status = record.days.size > 0 ? 'ready' : 'unavailable';
  } catch (err) {
    record.error = err?.name === 'AbortError' ? '超时' : String(err?.message || err);
  }
  state.holidayYears.set(year, record);
  return record;
}

async function getHolidaySet(nowMs, force) {
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const years = [year];
  if (now.getUTCMonth() === 11 && now.getUTCDate() >= 15) years.push(year + 1);
  const records = await Promise.all(years.map((y) => loadHolidayYear(y, force)));
  const days = new Map();
  for (const r of records) for (const [k, v] of r.days) days.set(k, v);
  const ready = records.filter((r) => r.status === 'ready').length;
  return {
    days,
    status: ready === records.length ? 'ready' : ready === 0 ? 'unavailable' : 'partial',
  };
}

function resolveApiOrigin(baseUrl, fallback) {
  const raw = String(baseUrl || fallback).trim().replace(/\/+$/, '');
  return raw.replace(/\/(anthropic|v1|beta)$/i, '');
}

async function readDeepSeekBalance(force) {
  const cfg = loadConfig();
  const apiKey = String(cfg.deepseekApiKey || '').trim();
  const keyFp = apiKey ? `${apiKey.slice(0, 6)}:${apiKey.length}` : '';

  const cached = state.balances.deepseek;
  if (!force && cached && cached.keyFingerprint === keyFp && Date.now() - cached.fetchedAt < BALANCE_TTL_MS) {
    return cached.value;
  }

  if (!apiKey) {
    const value = { status: 'unconfigured', fetchedAt: null, isAvailable: null, wallets: [], error: null };
    state.balances.deepseek = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  }

  const origin = resolveApiOrigin(cfg.deepseekBaseUrl, 'https://api.deepseek.com');
  try {
    const resp = await fetchWithTimeout(`${origin}/user/balance`, REQUEST_TIMEOUT_MS, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error(`HTTP ${resp.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
    const payload = JSON.parse(text);
    const infos = Array.isArray(payload?.balance_infos) ? payload.balance_infos : [];
    const value = {
      status: 'ready',
      fetchedAt: Date.now(),
      isAvailable: payload?.is_available === true,
      wallets: infos.map((info) => ({
        currency: typeof info.currency === 'string' ? info.currency : 'CNY',
        total: String(info.total_balance ?? ''),
        granted: String(info.granted_balance ?? ''),
        toppedUp: String(info.topped_up_balance ?? ''),
      })),
      error: null,
    };
    state.balances.deepseek = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  } catch (err) {
    const prev = cached?.keyFingerprint === keyFp ? cached.value : null;
    const value = {
      status: 'failed',
      fetchedAt: Date.now(),
      isAvailable: null,
      wallets: prev && Array.isArray(prev.wallets) ? prev.wallets : [],
      error: err?.name === 'AbortError' ? '请求超时' : String(err?.message || err),
    };
    state.balances.deepseek = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  }
}

async function readMimoBalance(force) {
  const cfg = loadConfig();
  const apiKey = String(cfg.mimoApiKey || '').trim();
  const keyFp = apiKey ? `${apiKey.slice(0, 6)}:${apiKey.length}` : '';

  const cached = state.balances.mimo;
  if (!force && cached && cached.keyFingerprint === keyFp && Date.now() - cached.fetchedAt < BALANCE_TTL_MS) {
    return cached.value;
  }

  if (!apiKey) {
    const value = { status: 'unconfigured', fetchedAt: null, isAvailable: null, wallets: [], error: null };
    state.balances.mimo = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  }

  const origin = resolveApiOrigin(cfg.mimoBaseUrl, 'https://api.xiaomimimo.com');
  const isTokenPlan = apiKey.startsWith('tp-');
  const url = `${origin}${isTokenPlan ? '/v1/platform/token_plan' : '/v1/platform/balance'}`;
  try {
    const resp = await fetchWithTimeout(url, REQUEST_TIMEOUT_MS, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'api-key': apiKey,
        Accept: 'application/json',
      },
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error(`HTTP ${resp.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
    const payload = JSON.parse(text);
    const infos = Array.isArray(payload?.balance_infos) ? payload.balance_infos : [];
    const value = {
      status: 'ready',
      fetchedAt: Date.now(),
      isAvailable: payload?.is_available !== false,
      wallets: infos.map((info) => ({
        currency: typeof info.currency === 'string' ? info.currency : 'CNY',
        total: String(info.total_available ?? info.total_balance ?? ''),
        granted: String(info.gift_balance ?? info.granted_balance ?? '0.00'),
        toppedUp: String(info.cash_balance ?? info.topped_up_balance ?? '0.00'),
        frozen: info.frozen_balance != null ? String(info.frozen_balance) : undefined,
        creditAvailable: info.credit_available != null ? String(info.credit_available) : undefined,
      })),
      error: null,
    };
    state.balances.mimo = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  } catch (err) {
    const prev = cached?.keyFingerprint === keyFp ? cached.value : null;
    const value = {
      status: 'failed',
      fetchedAt: Date.now(),
      isAvailable: null,
      wallets: prev && Array.isArray(prev.wallets) ? prev.wallets : [],
      error: err?.name === 'AbortError' ? '请求超时' : String(err?.message || err),
    };
    state.balances.mimo = { fetchedAt: Date.now(), keyFingerprint: keyFp, value };
    return value;
  }
}

function currencyOf(balance) {
  const wallets = Array.isArray(balance?.wallets) ? balance.wallets : [];
  if (wallets.some((w) => w.currency === 'CNY')) return 'CNY';
  if (wallets.some((w) => w.currency === 'USD')) return 'USD';
  return 'CNY';
}

function estimateDeepSeekSessionCost(sessionId, holidays, currency) {
  const session = getSession(sessionId);
  if (!session) return null;
  const code = currency === 'USD' ? 'USD' : 'CNY';
  const table = DEEPSEEK_MODEL_PRICES[code] || DEEPSEEK_MODEL_PRICES.CNY;

  let total = 0;
  let attempts = 0;
  let peakAttempts = 0;
  let offPeakAttempts = 0;
  let peakCost = 0;
  let offPeakCost = 0;
  let excludedAttempts = 0;
  const tokens = { input: 0, output: 0 };
  const modelMap = new Map();

  for (const msg of session.messages || []) {
    if (msg.role !== 'assistant' || !msg.usage) continue;
    const inTok = Number(msg.usage.inputTokens || 0);
    const outTok = Number(msg.usage.outputTokens || 0);
    if (inTok + outTok <= 0) continue;

    const modelId = String(msg.model || '').toLowerCase();
    if (!modelId.startsWith('deepseek')) {
      excludedAttempts += 1;
      continue;
    }

    const pricedKey = modelId === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash';
    const rates = table[pricedKey];
    const ts = Number(msg.createdAt || Date.now());
    const peak = isDeepSeekPeakAt(ts, holidays);
    const factor = peak ? PEAK_MULTIPLIER : 1;
    const cost = factor * ((inTok * rates.input + outTok * rates.output) / 1e6);

    attempts += 1;
    total += cost;
    tokens.input += inTok;
    tokens.output += outTok;
    if (peak) { peakAttempts += 1; peakCost += cost; }
    else { offPeakAttempts += 1; offPeakCost += cost; }

    let entry = modelMap.get(pricedKey);
    if (!entry) {
      entry = { model: pricedKey, attempts: 0, cost: 0, input: 0, output: 0 };
      modelMap.set(pricedKey, entry);
    }
    entry.attempts += 1;
    entry.cost += cost;
    entry.input += inTok;
    entry.output += outTok;
  }

  return {
    status: 'ready',
    currency: code,
    total,
    attempts,
    tokens,
    peakAttempts,
    offPeakAttempts,
    peakCost,
    offPeakCost,
    excludedAttempts,
    models: Array.from(modelMap.values()).sort((a, b) => b.cost - a.cost),
  };
}

function summarizeMimoSessionUsage(sessionId, currency) {
  const session = getSession(sessionId);
  if (!session) return null;
  let attempts = 0;
  let excludedAttempts = 0;
  const tokens = { input: 0, output: 0 };
  const modelMap = new Map();

  for (const msg of session.messages || []) {
    if (msg.role !== 'assistant' || !msg.usage) continue;
    const inTok = Number(msg.usage.inputTokens || 0);
    const outTok = Number(msg.usage.outputTokens || 0);
    if (inTok + outTok <= 0) continue;

    const modelId = String(msg.model || '').toLowerCase();
    if (!modelId.startsWith('mimo')) {
      excludedAttempts += 1;
      continue;
    }

    attempts += 1;
    tokens.input += inTok;
    tokens.output += outTok;
    let entry = modelMap.get(modelId);
    if (!entry) {
      entry = { model: modelId, attempts: 0, cost: 0, input: 0, output: 0 };
      modelMap.set(modelId, entry);
    }
    entry.attempts += 1;
    entry.input += inTok;
    entry.output += outTok;
  }

  return {
    status: 'tokens-only',
    currency,
    total: 0,
    attempts,
    tokens,
    peakAttempts: 0,
    offPeakAttempts: attempts,
    peakCost: 0,
    offPeakCost: 0,
    excludedAttempts,
    models: Array.from(modelMap.values()),
  };
}

export async function getBalanceSnapshot({ provider = 'deepseek', force = false, sessionId = null } = {}) {
  const p = provider === 'mimo' ? 'mimo' : 'deepseek';
  const now = Date.now();

  if (p === 'mimo') {
    const balance = await readMimoBalance(force);
    const pricing = describeMimoPeriod(Date.now());
    const currency = currencyOf(balance);
    const cost = sessionId ? summarizeMimoSessionUsage(sessionId, currency) : null;
    return {
      ok: true,
      provider: 'mimo',
      now: Date.now(),
      balance,
      pricing,
      cost,
      holidayData: { status: 'not-applicable' },
    };
  }

  const [holiday, balance] = await Promise.all([
    getHolidaySet(now, force),
    readDeepSeekBalance(force),
  ]);
  const pricing = describeDeepSeekPeriod(Date.now(), holiday.days);
  const currency = currencyOf(balance);
  const cost = sessionId ? estimateDeepSeekSessionCost(sessionId, holiday.days, currency) : null;

  return {
    ok: true,
    provider: 'deepseek',
    now: Date.now(),
    balance,
    pricing,
    cost,
    holidayData: { status: holiday.status },
  };
}
