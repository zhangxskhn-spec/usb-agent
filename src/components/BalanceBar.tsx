import { ArrowsClockwise, Warning } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getBalance } from '@/api';
import { ModelBrandIcon } from '@/components/brand/ModelBrandIcon';
import { cn } from '@/lib/utils';
import type { BalanceSnapshot, BalanceWallet } from '@/types';

const SYMBOLS: Record<string, string> = { CNY: '¥', USD: '$' };

function pad2(v: number) {
  return String(v).padStart(2, '0');
}

function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const clock = `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
  return days > 0 ? `${days}天 ${clock}` : clock;
}

function money(amount: string, currency: string) {
  const sym = SYMBOLS[currency];
  const val = amount === '' ? '—' : amount;
  if (sym) return `${sym}${val}`;
  return currency ? `${val} ${currency}` : val;
}

function formatCost(value: number, currency: string) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return money('0', currency);
  const dec = value >= 1 ? 2 : value >= 0.01 ? 4 : 6;
  return money(value.toFixed(dec), currency);
}

function walletTotal(w: BalanceWallet) {
  if (w.total !== '' && Number.isFinite(Number(w.total))) return Number(w.total).toFixed(2);
  const g = Number(w.granted);
  const t = Number(w.toppedUp);
  if (Number.isFinite(g) && Number.isFinite(t)) return (g + t).toFixed(2);
  return w.total;
}

function pickPrimaryWallet(wallets: BalanceWallet[]): BalanceWallet | null {
  if (!wallets.length) return null;
  return wallets.find((w) => w.currency === 'CNY') || wallets.find((w) => w.currency === 'USD') || wallets[0];
}

function reasonText(pricing: BalanceSnapshot['pricing']) {
  if (pricing.reason === 'holiday') return pricing.holiday ? `法定节假日（${pricing.holiday}）` : '中国法定节假日';
  if (pricing.reason === 'weekend') return '周末（全天谷时）';
  if (pricing.reason === 'peak-window') return '工作日峰时窗口内（2×）';
  if (pricing.reason === 'mimo-discount-window') return '闲时优惠时段（北京时间 00:00–08:00，0.8×）';
  if (pricing.reason === 'mimo-standard-window') return '标准计费时段（00:00–08:00 享 0.8×）';
  return '峰时窗口外（标准谷时）';
}

function periodShortLabel(provider: 'deepseek' | 'mimo', state: BalanceSnapshot['pricing']['state']) {
  if (provider === 'mimo') {
    return state === 'off-peak' ? '闲时优惠' : '标准';
  }
  return state === 'peak' ? '峰时' : '谷时';
}

function periodFullLabel(provider: 'deepseek' | 'mimo', state: BalanceSnapshot['pricing']['state']) {
  if (provider === 'mimo') {
    return state === 'off-peak' ? '闲时优惠（0.8×）' : '标准计费（1×）';
  }
  return state === 'peak' ? '峰时（2×）' : '谷时（标准）';
}

interface BalanceBarProps {
  provider: 'deepseek' | 'mimo';
  sessionId?: string | null;
  refreshSignal?: number;
  centered?: boolean;
}

/**
 * 适配自开源插件 wzy816/dsh-plugin-deepseek-balance，并原生联动小米 MiMo 官方余额接口：
 * 切到 DeepSeek 模型显示 DeepSeek 余额与峰谷时段，切到 MiMo 模型自动切换显示 MiMo 余额与闲时优惠。
 */
export function BalanceBar({ provider, sessionId = null, refreshSignal = 0, centered = false }: BalanceBarProps) {
  const [snap, setSnap] = useState<BalanceSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const offsetRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const reqSeqRef = useRef(0);

  const load = useCallback(
    async (force = false) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      try {
        const data = await getBalance(provider, sessionId, force);
        if (seq !== reqSeqRef.current) return;
        if (Number.isFinite(data.now)) offsetRef.current = data.now - Date.now();
        setSnap(data);
        setError(null);
      } catch (e) {
        if (seq !== reqSeqRef.current) return;
        setError(e instanceof Error ? e.message : '读取失败');
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [provider, sessionId],
  );

  // 切换模型厂商时立刻重置旧厂商快照并拉取新厂商余额
  useEffect(() => {
    setSnap((prev) => (prev && prev.provider !== provider ? null : prev));
    load(false);
  }, [load, provider, refreshSignal]);

  useEffect(() => {
    const poll = window.setInterval(() => load(false), 60000);
    const tick = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const activeSnap = snap && (!snap.provider || snap.provider === provider) ? snap : null;
  const balance = activeSnap?.balance;
  const pricing = activeSnap?.pricing;
  const cost = activeSnap?.cost;
  const wallet = pickPrimaryWallet(balance?.wallets || []);
  const now = Date.now() + offsetRef.current;
  const remaining = pricing?.nextSwitchAt ? Math.max(0, pricing.nextSwitchAt - now) : null;

  useEffect(() => {
    if (remaining !== 0) return;
    const t = window.setTimeout(() => load(true), 1500);
    return () => window.clearTimeout(t);
  }, [remaining, load]);

  const providerName = provider === 'mimo' ? 'MiMo' : 'DeepSeek';
  const balanceReading = wallet
    ? money(walletTotal(wallet), wallet.currency)
    : balance?.status === 'unconfigured'
      ? '未配密钥'
      : balance?.status === 'failed' || error
        ? '读取失败'
        : '读取中…';

  const isPeak = pricing?.state === 'peak';
  const isDiscount = pricing?.state === 'off-peak';
  const showDeepSeekCost = Boolean(provider === 'deepseek' && sessionId && cost && cost.attempts > 0);
  const showMimoUsage = Boolean(provider === 'mimo' && sessionId && cost && cost.attempts > 0);
  const hasWarn = Boolean(error || balance?.status === 'failed');

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative flex items-center mt-1.5 select-none',
        centered ? 'justify-center' : 'justify-end',
      )}
    >
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) load(true);
        }}
        aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-lg px-2 py-0.5 text-[11.5px] tabular-nums text-muted-foreground/85 hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer bg-transparent border-0"
        title={`点击查看 ${providerName} 余额明细与计费时段`}
      >
        <ModelBrandIcon provider={provider} size={12} className="opacity-85" />

        {showDeepSeekCost && cost && (
          <>
            <span>费用 {formatCost(cost.total, cost.currency)}</span>
            <span className="opacity-45">·</span>
          </>
        )}

        <span className="inline-flex items-center gap-1">
          <span>{providerName} 余额</span>
          <span className={cn('font-medium', wallet ? 'text-foreground/85' : '')}>{balanceReading}</span>
        </span>

        {pricing && (
          <>
            <span className="opacity-45">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  'size-1.5 rounded-full shrink-0',
                  isPeak
                    ? 'bg-status-warning'
                    : isDiscount
                      ? 'bg-status-success'
                      : 'bg-muted-foreground/60',
                )}
              />
              <span>{periodShortLabel(provider, pricing.state)}</span>
              {remaining !== null && pricing.nextState && (
                <span className="text-muted-foreground/75 hidden sm:inline">
                  {formatDuration(remaining)} 后转{periodShortLabel(provider, pricing.nextState)}
                </span>
              )}
            </span>
          </>
        )}

        {hasWarn && <Warning size={12} className="text-status-error shrink-0" />}
      </button>

      {/* 点击展开的详情弹层 */}
      {open && (
        <div
          data-xz-glass-popover=""
          className={cn(
            'absolute bottom-full mb-2 z-50 w-[min(350px,calc(100vw-2rem))] rounded-2xl border border-border/80 bg-popover text-popover-foreground p-4 shadow-xl text-xs space-y-3.5',
            centered ? 'left-1/2 -translate-x-1/2' : 'right-0',
          )}
        >
          {/* 头部 */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
            <div className="flex items-center gap-1.5 font-medium text-[13px] text-foreground">
              <ModelBrandIcon provider={provider} size={15} />
              <span>{providerName} 余额与时段</span>
            </div>
            <button
              type="button"
              onClick={() => load(true)}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer bg-transparent border-0"
              title="立即刷新余额"
            >
              <ArrowsClockwise size={12} className={loading ? 'animate-spin' : ''} />
              <span>刷新</span>
            </button>
          </div>

          {/* 钱包明细 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-medium text-foreground">
              <span>{provider === 'mimo' ? '总可用余额' : '总余额'}</span>
              <span className="tabular-nums text-[13px]">{balanceReading}</span>
            </div>
            {(balance?.wallets || []).map((w) => (
              <div key={w.currency} className="grid grid-cols-2 gap-y-1 text-[11.5px] text-muted-foreground pt-0.5">
                <span>{provider === 'mimo' ? '现金余额' : '充值余额'}</span>
                <span className="text-right tabular-nums text-foreground/85">{money(w.toppedUp, w.currency)}</span>
                <span>{provider === 'mimo' ? '赠金余额' : '赠送余额'}</span>
                <span className="text-right tabular-nums text-foreground/85">{money(w.granted, w.currency)}</span>
                {w.frozen != null && Number(w.frozen) > 0 && (
                  <>
                    <span>冻结金额</span>
                    <span className="text-right tabular-nums text-foreground/85">{money(w.frozen, w.currency)}</span>
                  </>
                )}
                {w.creditAvailable != null && Number(w.creditAvailable) > 0 && (
                  <>
                    <span>可用授信</span>
                    <span className="text-right tabular-nums text-foreground/85">
                      {money(w.creditAvailable, w.currency)}
                    </span>
                  </>
                )}
              </div>
            ))}
            {balance?.status === 'unconfigured' && (
              <p className="text-[11px] text-muted-foreground m-0">
                请先在左下角「设置」中填入 {providerName} API Key。
              </p>
            )}
            {(balance?.error || error) && (
              <p className="text-[11px] text-status-error-foreground m-0 break-words">
                ⚠ {balance?.error || error}
              </p>
            )}
          </div>

          {/* 峰谷 / 闲时时段 */}
          {pricing && (
            <div className="space-y-1.5 pt-2.5 border-t border-border/60">
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>当前计费时段</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      'size-2 rounded-full',
                      isPeak
                        ? 'bg-status-warning'
                        : isDiscount
                          ? 'bg-status-success'
                          : 'bg-muted-foreground/60',
                    )}
                  />
                  <span>{periodFullLabel(provider, pricing.state)}</span>
                </span>
              </div>
              <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                <span>判定原因</span>
                <span className="text-right text-foreground/85">{reasonText(pricing)}</span>
                {pricing.nextSwitchAt && pricing.nextState && (
                  <>
                    <span>下次切换</span>
                    <span className="text-right tabular-nums text-foreground/85">
                      {new Date(pricing.nextSwitchAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      转{periodShortLabel(provider, pricing.nextState)}
                    </span>
                  </>
                )}
              </div>
              <p className="text-[10.5px] leading-relaxed text-muted-foreground/80 m-0">
                {provider === 'mimo'
                  ? '小米 MiMo 闲时优惠：每日北京时间 00:00–08:00 享 0.8× 折扣。'
                  : `峰时：周一至周五 北京时间 09:00–12:00、14:00–18:00（法定节假日除外）。${
                      activeSnap?.holidayData?.status === 'ready' ? '节假日数据已同步。' : '当前离线，仅按星期判断。'
                    }`}
              </p>
            </div>
          )}

          {/* 本会话 DeepSeek 费用估算 */}
          {showDeepSeekCost && cost && (
            <div className="space-y-1.5 pt-2.5 border-t border-border/60">
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>本会话 DeepSeek 估算费用</span>
                <span className="tabular-nums">{formatCost(cost.total, cost.currency)}</span>
              </div>
              <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                {cost.models.map((m) => (
                  <div key={m.model} className="contents">
                    <span className="font-mono text-[11px]">{m.model}</span>
                    <span className="text-right tabular-nums text-foreground/85">
                      {formatCost(m.cost, cost.currency)} · {m.attempts} 次
                    </span>
                  </div>
                ))}
                <span>输入 / 输出</span>
                <span className="text-right tabular-nums text-foreground/85">
                  {cost.tokens.input.toLocaleString()} / {cost.tokens.output.toLocaleString()} tokens
                </span>
              </div>
              {cost.excludedAttempts > 0 && (
                <p className="text-[10.5px] text-muted-foreground/80 m-0">
                  已排除本会话内 {cost.excludedAttempts} 次 MiMo 请求。
                </p>
              )}
            </div>
          )}

          {/* 本会话 MiMo 用量统计 */}
          {showMimoUsage && cost && (
            <div className="space-y-1.5 pt-2.5 border-t border-border/60">
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>本会话 MiMo 用量</span>
                <span className="tabular-nums">{cost.attempts} 次调用</span>
              </div>
              <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
                <span>输入 / 输出</span>
                <span className="text-right tabular-nums text-foreground/85">
                  {cost.tokens.input.toLocaleString()} / {cost.tokens.output.toLocaleString()} tokens
                </span>
              </div>
            </div>
          )}

          {/* 底部更新时间戳 */}
          <div className="flex items-center justify-between pt-2 border-t border-border/60 text-[10.5px] text-muted-foreground/75 tabular-nums">
            <span>
              {balance?.fetchedAt ? `更新于 ${new Date(balance.fetchedAt).toLocaleTimeString('zh-CN')}` : '自动同步中'}
            </span>
            <span>每 60s 自动刷新</span>
          </div>
        </div>
      )}
    </div>
  );
}
