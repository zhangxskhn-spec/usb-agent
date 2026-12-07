import {
  CheckCircle,
  Desktop,
  DownloadSimple,
  Drop,
  Image as ImageIcon,
  Moon,
  SpinnerGap,
  Sun,
  Trash,
  XCircle,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { getRules, importLegacyKeys, saveConfig, saveRules, testProvider } from '@/api';
import { ModelBrandIcon } from '@/components/brand/ModelBrandIcon';
import { DEFAULT_AQUA_SETTINGS, useAquaSettings } from '@/plugins/aqua/aqua-settings';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PermissionMode, PublicConfig } from '@/types';

type ColorScheme = 'system' | 'light' | 'dark';

interface SettingsDialogProps {
  open: boolean;
  config: PublicConfig | null;
  onConfigUpdated: (cfg: PublicConfig) => void;
  onClose: () => void;
}

function readStoredScheme(): ColorScheme {
  try {
    const v = localStorage.getItem('xz-color-scheme');
    if (v === 'light' || v === 'dark') return v;
  } catch { /* ignore */ }
  return 'system';
}

function applyScheme(scheme: ColorScheme) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const root = document.documentElement;
  if (scheme === 'system') {
    try { localStorage.removeItem('xz-color-scheme'); } catch { /* ignore */ }
    if (meta) meta.content = 'light dark';
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.classList.toggle('dark', isDark);
  } else {
    try { localStorage.setItem('xz-color-scheme', scheme); } catch { /* ignore */ }
    if (meta) meta.content = scheme;
    root.classList.toggle('dark', scheme === 'dark');
  }
}

export function SettingsDialog({ open, config, onConfigUpdated, onClose }: SettingsDialogProps) {
  const [tab, setTab] = useState<'models' | 'rules' | 'appearance'>('models');
  const [dsKey, setDsKey] = useState('');
  const [dsUrl, setDsUrl] = useState('');
  const [mimoKey, setMimoKey] = useState('');
  const [mimoUrl, setMimoUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('deepseek-flash');
  const [defaultPerm, setDefaultPerm] = useState<PermissionMode>('auto');
  const [autoFallback, setAutoFallback] = useState(true);
  const [enableThinking, setEnableThinking] = useState(true);
  const [privacyDefault, setPrivacyDefault] = useState(false);

  const [rulesText, setRulesText] = useState('');
  const [scheme, setScheme] = useState<ColorScheme>(readStoredScheme);
  const [aqua, updateAqua] = useAquaSettings();
  const wallpaperInputRef = useRef<HTMLInputElement>(null);

  const handlePickWallpaper = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxSide = 1920;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
          updateAqua({ background: 'wallpaper', wallpaper: dataUrl, enabled: true });
          setToast('已应用自定义壁纸');
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  const [testing, setTesting] = useState<'deepseek' | 'mimo' | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; latencyMs: number; message: string }>>({});

  useEffect(() => {
    if (!open) return;
    setToast('');
    setDsKey('');
    setMimoKey('');
    setScheme(readStoredScheme());
    if (config) {
      setDsUrl(config.deepseekBaseUrl);
      setMimoUrl(config.mimoBaseUrl);
      setDefaultModel(config.defaultModel);
      setDefaultPerm(config.defaultPermissionMode);
      setAutoFallback(config.autoFallbackToMimo);
      setEnableThinking(config.enableThinking);
      setPrivacyDefault(config.privacyModeDefault);
    }
    getRules().then((r) => setRulesText(r.text)).catch(() => {});
  }, [open, config]);

  const handleSave = async () => {
    setSaving(true);
    setToast('');
    try {
      const patch: Record<string, unknown> = {
        deepseekBaseUrl: dsUrl,
        mimoBaseUrl: mimoUrl,
        defaultModel,
        defaultPermissionMode: defaultPerm,
        autoFallbackToMimo: autoFallback,
        enableThinking,
        privacyModeDefault: privacyDefault,
      };
      if (dsKey.trim()) patch.deepseekApiKey = dsKey.trim();
      if (mimoKey.trim()) patch.mimoApiKey = mimoKey.trim();
      const updated = await saveConfig(patch);
      await saveRules(rulesText);
      onConfigUpdated(updated);
      setDsKey('');
      setMimoKey('');
      setToast('已保存到 U 盘 data/config.json');
    } catch (e) {
      setToast(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleImportLegacy = async () => {
    setToast('');
    const res = await importLegacyKeys();
    if (res.ok) {
      onConfigUpdated(res.data);
      setToast('已成功从旧版 U盘AI助手 导入密钥');
    } else {
      setToast(res.result?.reason || '导入失败');
    }
  };

  const handleTest = async (provider: 'deepseek' | 'mimo') => {
    if ((provider === 'deepseek' && dsKey.trim()) || (provider === 'mimo' && mimoKey.trim())) {
      await handleSave();
    }
    setTesting(provider);
    try {
      const r = await testProvider(provider);
      setTestResults((prev) => ({ ...prev, [provider]: r }));
    } catch (e) {
      setTestResults((prev) => ({
        ...prev,
        [provider]: { ok: false, latencyMs: 0, message: e instanceof Error ? e.message : '测活失败' },
      }));
    } finally {
      setTesting(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl rounded-2xl p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 border-b border-border">
          <DialogTitle className="text-[15.5px]">设置与密钥</DialogTitle>
        </DialogHeader>

        {/* 分段导航 */}
        <div className="flex items-center gap-1 border-b border-border px-5 pt-2">
          {([
            ['models', '模型与密钥'],
            ['rules', '全局规则'],
            ['appearance', '外观与便携'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'px-3 py-2 text-xs border-0 border-b-2 bg-transparent cursor-pointer transition-colors',
                tab === key
                  ? 'border-foreground text-foreground font-medium'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 py-4 space-y-4">
          {tab === 'models' && (
            <>
              {config?.legacyKeysAvailable && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
                  <span className="text-xs text-muted-foreground">
                    检测到 U 盘同级目录存在旧版「U盘AI助手」密钥，可直接复用。
                  </span>
                  <Button type="button" size="xs" className="shrink-0 cursor-pointer" onClick={handleImportLegacy}>
                    <DownloadSimple size={13} />
                    <span>一键导入</span>
                  </Button>
                </div>
              )}

              {/* DeepSeek */}
              <div className="rounded-xl border border-border p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                      <ModelBrandIcon provider="deepseek" size={15} />
                      <span>DeepSeek</span>
                    </div>
                    <div className="text-[11.5px] text-muted-foreground mt-0.5">
                      {config?.deepseekKeySet ? `已配置（${config.deepseekKeyMask}）` : '未配置'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={testing === 'deepseek'}
                    onClick={() => handleTest('deepseek')}
                    className="cursor-pointer"
                  >
                    {testing === 'deepseek' && <SpinnerGap size={12} className="animate-spin" />}
                    <span>测试连通</span>
                  </Button>
                </div>
                <Input
                  type="password"
                  value={dsKey}
                  onChange={(e) => setDsKey(e.target.value)}
                  placeholder={config?.deepseekKeySet ? '已保存，留空保持不变；输入新 Key 将覆盖' : '粘贴 DeepSeek API Key (sk-...)'}
                  className="h-8 text-xs rounded-xl"
                />
                <Input
                  type="text"
                  value={dsUrl}
                  onChange={(e) => setDsUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/anthropic"
                  className="h-8 font-mono text-xs text-muted-foreground rounded-xl"
                />
                {testResults.deepseek && (
                  <div
                    className={cn(
                      'flex items-center gap-1.5 text-xs',
                      testResults.deepseek.ok ? 'text-status-success-foreground' : 'text-status-error-foreground',
                    )}
                  >
                    {testResults.deepseek.ok ? <CheckCircle size={14} /> : <XCircle size={14} />}
                    <span>
                      {testResults.deepseek.message}
                      {testResults.deepseek.latencyMs > 0 ? ` · ${testResults.deepseek.latencyMs}ms` : ''}
                    </span>
                  </div>
                )}
              </div>

              {/* MiMo */}
              <div className="rounded-xl border border-border p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                      <ModelBrandIcon provider="mimo" size={15} />
                      <span>MiMo</span>
                    </div>
                    <div className="text-[11.5px] text-muted-foreground mt-0.5">
                      {config?.mimoKeySet ? `已配置（${config.mimoKeyMask}）` : '未配置（可选）'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={testing === 'mimo'}
                    onClick={() => handleTest('mimo')}
                    className="cursor-pointer"
                  >
                    {testing === 'mimo' && <SpinnerGap size={12} className="animate-spin" />}
                    <span>测试连通</span>
                  </Button>
                </div>
                <Input
                  type="password"
                  value={mimoKey}
                  onChange={(e) => setMimoKey(e.target.value)}
                  placeholder={config?.mimoKeySet ? '已保存，留空保持不变' : '粘贴 MiMo API Key（可选）'}
                  className="h-8 text-xs rounded-xl"
                />
                <Input
                  type="text"
                  value={mimoUrl}
                  onChange={(e) => setMimoUrl(e.target.value)}
                  placeholder="https://api.xiaomimimo.com/anthropic"
                  className="h-8 font-mono text-xs text-muted-foreground rounded-xl"
                />
                {testResults.mimo && (
                  <div
                    className={cn(
                      'flex items-center gap-1.5 text-xs',
                      testResults.mimo.ok ? 'text-status-success-foreground' : 'text-status-error-foreground',
                    )}
                  >
                    {testResults.mimo.ok ? <CheckCircle size={14} /> : <XCircle size={14} />}
                    <span>
                      {testResults.mimo.message}
                      {testResults.mimo.latencyMs > 0 ? ` · ${testResults.mimo.latencyMs}ms` : ''}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">新对话默认模型</span>
                  <select
                    value={defaultModel}
                    onChange={(e) => setDefaultModel(e.target.value)}
                    className="w-full h-8 rounded-xl border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    {(config?.models || []).map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">默认权限模式</span>
                  <select
                    value={defaultPerm}
                    onChange={(e) => setDefaultPerm(e.target.value as PermissionMode)}
                    className="w-full h-8 rounded-xl border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="manual">请求批准（改文件与命令都确认）</option>
                    <option value="auto">自动改文件（推荐，命令仍确认）</option>
                    <option value="allow_all">全部允许（高危命令仍拦截）</option>
                  </select>
                </label>
              </div>

              <div className="space-y-2 pt-1 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={enableThinking} onChange={(e) => setEnableThinking(e.target.checked)} />
                  <span>展示模型简体中文思考过程</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={autoFallback} onChange={(e) => setAutoFallback(e.target.checked)} />
                  <span>DeepSeek 临时不可用时，自动回退 MiMo Flash</span>
                </label>
              </div>
            </>
          )}

          {tab === 'rules' && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground m-0">
                保存在 U 盘 <code>data/rules.md</code>，每次对话都会附带给 AI。
              </p>
              <textarea
                value={rulesText}
                onChange={(e) => setRulesText(e.target.value)}
                rows={12}
                className="w-full rounded-xl border border-input bg-muted/30 p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus:border-ring"
              />
            </div>
          )}

          {tab === 'appearance' && (
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium text-foreground mb-2">主题外观</div>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    ['system', '跟随系统', Desktop],
                    ['light', '浅色模式', Sun],
                    ['dark', '深色模式', Moon],
                  ] as const).map(([val, label, Icon]) => (
                    <Button
                      key={val}
                      type="button"
                      variant={scheme === val ? 'default' : 'outline'}
                      size="sm"
                      className="rounded-xl cursor-pointer text-xs"
                      onClick={() => { setScheme(val); applyScheme(val); }}
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                    </Button>
                  ))}
                </div>
              </div>

              {/* Aqua 透明玻璃主题插件（适配自 DSH-Transparent-UI-Plugin） */}
              <div className="rounded-xl border border-border p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Drop size={16} weight={aqua.enabled ? 'fill' : 'regular'} className="text-foreground/80 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-foreground">Aqua 透明玻璃主题</div>
                      <div className="text-[11px] text-muted-foreground">
                        适配自 DSH-Transparent-UI-Plugin，关闭即还原原生界面
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant={aqua.enabled ? 'default' : 'outline'}
                    className="shrink-0 cursor-pointer rounded-lg"
                    onClick={() => updateAqua({ enabled: !aqua.enabled })}
                  >
                    {aqua.enabled ? '已开启' : '已关闭'}
                  </Button>
                </div>

                {aqua.enabled && (
                  <div className="space-y-3 pt-2 border-t border-border/60 text-xs">
                    {/* 玻璃模糊度 & 磨砂度 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <div className="flex justify-between text-[11.5px] text-muted-foreground">
                          <span>玻璃模糊度</span>
                          <span className="tabular-nums">{aqua.blur}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={36}
                          value={aqua.blur}
                          onChange={(e) => updateAqua({ blur: Number(e.target.value) })}
                          className="w-full accent-foreground cursor-pointer"
                        />
                      </label>
                      <label className="block space-y-1">
                        <div className="flex justify-between text-[11.5px] text-muted-foreground">
                          <span>磨砂不透明度</span>
                          <span className="tabular-nums">{aqua.frost}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={aqua.frost}
                          onChange={(e) => updateAqua({ frost: Number(e.target.value) })}
                          className="w-full accent-foreground cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* 背景源切换：流体画布 vs 自定义壁纸 */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] text-muted-foreground">背景来源</span>
                      <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
                        <button
                          type="button"
                          onClick={() => updateAqua({ background: 'fluid' })}
                          className={cn(
                            'rounded-md px-2.5 py-1 text-[11.5px] border-0 cursor-pointer transition-colors',
                            aqua.background === 'fluid'
                              ? 'bg-background text-foreground shadow-xs font-medium'
                              : 'bg-transparent text-muted-foreground hover:text-foreground',
                          )}
                        >
                          动态流体
                        </button>
                        <button
                          type="button"
                          onClick={() => updateAqua({ background: 'wallpaper' })}
                          className={cn(
                            'rounded-md px-2.5 py-1 text-[11.5px] border-0 cursor-pointer transition-colors',
                            aqua.background === 'wallpaper'
                              ? 'bg-background text-foreground shadow-xs font-medium'
                              : 'bg-transparent text-muted-foreground hover:text-foreground',
                          )}
                        >
                          自定义壁纸
                        </button>
                      </div>
                    </div>

                    {aqua.background === 'fluid' ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11.5px] text-muted-foreground">
                              <span>流体色相</span>
                              <span className="tabular-nums">{aqua.fluidHue}°</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={360}
                              value={aqua.fluidHue}
                              onChange={(e) => updateAqua({ fluidHue: Number(e.target.value) })}
                              className="w-full accent-foreground cursor-pointer"
                            />
                          </label>
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11.5px] text-muted-foreground">
                              <span>流体色深</span>
                              <span className="tabular-nums">{aqua.fluidDepth}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={aqua.fluidDepth}
                              onChange={(e) => updateAqua({ fluidDepth: Number(e.target.value) })}
                              className="w-full accent-foreground cursor-pointer"
                            />
                          </label>
                        </div>
                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11.5px] text-muted-foreground">
                            <span>背景亮度（50 为原样）</span>
                            <span className="tabular-nums">{aqua.bgBrightness}</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={aqua.bgBrightness}
                            onChange={(e) => updateAqua({ bgBrightness: Number(e.target.value) })}
                            className="w-full accent-foreground cursor-pointer"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <input
                          ref={wallpaperInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handlePickWallpaper(f);
                            e.target.value = '';
                          }}
                        />
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="cursor-pointer rounded-lg"
                            onClick={() => wallpaperInputRef.current?.click()}
                          >
                            <ImageIcon size={13} />
                            <span>{aqua.wallpaper ? '更换壁纸图片' : '选择本地壁纸图片'}</span>
                          </Button>
                          {aqua.wallpaper && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="cursor-pointer rounded-lg text-destructive hover:text-destructive"
                              onClick={() => updateAqua({ wallpaper: '', background: 'fluid' })}
                            >
                              <Trash size={13} />
                              <span>清除壁纸</span>
                            </Button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11.5px] text-muted-foreground">
                              <span>壁纸模糊</span>
                              <span className="tabular-nums">{aqua.wallpaperBlur}px</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={24}
                              value={aqua.wallpaperBlur}
                              onChange={(e) => updateAqua({ wallpaperBlur: Number(e.target.value) })}
                              className="w-full accent-foreground cursor-pointer"
                            />
                          </label>
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11.5px] text-muted-foreground">
                              <span>壁纸柔光遮罩</span>
                              <span className="tabular-nums">{aqua.wallpaperFrost}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={75}
                              value={aqua.wallpaperFrost}
                              onChange={(e) => updateAqua({ wallpaperFrost: Number(e.target.value) })}
                              className="w-full accent-foreground cursor-pointer"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {/* 粒子鲸鱼开关 + 重置默认 */}
                    <div className="flex items-center justify-between pt-1">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={aqua.whale}
                          onChange={(e) => updateAqua({ whale: e.target.checked })}
                        />
                        <span>主区居中粒子鲸鱼特效</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => updateAqua({ ...DEFAULT_AQUA_SETTINGS, wallpaper: aqua.wallpaper })}
                        className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2 cursor-pointer bg-transparent border-0"
                      >
                        恢复推荐参数
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={privacyDefault} onChange={(e) => setPrivacyDefault(e.target.checked)} />
                <span>启动时默认开启「隐私模式」（隐藏历史记录，适合经常在他人电脑前打开）</span>
              </label>

              {config && (
                <div className="rounded-xl border border-border bg-muted/35 p-3 font-mono text-[11.5px] text-muted-foreground space-y-1">
                  <div>当前主机：{config.hostName}</div>
                  <div>U 盘目录：{config.usbRoot}</div>
                  <div>随身工作区：{config.workspaceDir}</div>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-border sm:items-center sm:justify-between">
          <span className="text-xs text-muted-foreground truncate">{toast}</span>
          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="outline" size="sm" className="cursor-pointer" onClick={onClose}>
              关闭
            </Button>
            <Button type="button" size="sm" disabled={saving} className="cursor-pointer" onClick={handleSave}>
              {saving ? '保存中…' : '保存设置'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
