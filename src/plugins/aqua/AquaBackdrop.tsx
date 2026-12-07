import { useEffect, useMemo, useRef } from 'react';
import { type AquaSettings } from './aqua-settings';
import { attachFluidShader, SITE_FLUID_PARAMS, type FluidShaderHandle } from './fluid-shader';
import { fluidToneColors } from './fluid-tones';
import { mountWhale, type WhaleHandle } from './whale';

/** 检测硬件 WebGL2 能力：遇到老旧集显软件渲染器（SwiftShader/Basic Render Driver）自动退回纯 CSS 渐变防卡顿 */
function detectHardwareWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { powerPreference: 'low-power' });
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (/swiftshader|microsoft basic render|llvmpipe|software/i.test(renderer)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

interface AquaBackdropProps {
  settings: AquaSettings;
  isDark: boolean;
}

/**
 * 适配自 DSH-Transparent-UI-Plugin (Aqua)：
 * 负责在 <html> 挂载 data-xz-aqua 属性与玻璃/亮度 CSS 变量，并驱动 WebGL2 流体背景、
 * 自定义壁纸以及 deepseek.com/harness 同款 2D 粒子鲸鱼。关闭总开关即完全卸载零残留。
 */
export function AquaBackdrop({ settings, isDark }: AquaBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ambientRef = useRef<HTMLDivElement>(null);
  const fluidHandleRef = useRef<FluidShaderHandle | null>(null);
  const whaleHandleRef = useRef<WhaleHandle | null>(null);
  const canUseHardwareFluid = useMemo(() => detectHardwareWebGL2(), []);

  // 同步 HTML 属性与实时可调 CSS 变量
  useEffect(() => {
    const root = document.documentElement;
    if (!settings.enabled) {
      root.removeAttribute('data-xz-aqua');
      return;
    }
    root.setAttribute('data-xz-aqua', 'true');
    root.style.setProperty('--xz-aqua-blur', `${Math.max(0, Math.min(40, settings.blur))}px`);
    // frost 0-100 映射为 0.25 ~ 1.85 倍玻璃磨砂系数，保证既通透又可读
    const frostScale = (0.25 + (Math.max(0, Math.min(100, settings.frost)) / 100) * 1.6).toFixed(3);
    root.style.setProperty('--xz-aqua-frost', frostScale);

    // 亮度旋钮：50 原样；深色模式 0-50 压暗，浅色模式 50-100 提亮
    const b = Math.max(0, Math.min(100, settings.bgBrightness));
    const darkVeil = isDark && b < 50 ? ((50 - b) / 50) * 0.72 : 0;
    const lightVeil = !isDark && b > 50 ? ((b - 50) / 50) * 0.72 : 0;
    root.style.setProperty('--xz-aqua-brightness-black', darkVeil.toFixed(3));
    root.style.setProperty('--xz-aqua-brightness-white', lightVeil.toFixed(3));
    root.style.setProperty('--xz-aqua-wallpaper-blur', `${Math.max(0, settings.wallpaperBlur)}px`);
    root.style.setProperty('--xz-aqua-wallpaper-frost', (Math.max(0, Math.min(85, settings.wallpaperFrost)) / 100).toFixed(3));

    return () => {
      root.removeAttribute('data-xz-aqua');
    };
  }, [
    settings.enabled,
    settings.blur,
    settings.frost,
    settings.bgBrightness,
    settings.wallpaperBlur,
    settings.wallpaperFrost,
    isDark,
  ]);

  const useWallpaper = settings.enabled && settings.background === 'wallpaper' && Boolean(settings.wallpaper);
  const useFluid = settings.enabled && !useWallpaper && canUseHardwareFluid;

  // WebGL2 流体背景生命周期
  useEffect(() => {
    if (!useFluid || !canvasRef.current) {
      fluidHandleRef.current?.dispose();
      fluidHandleRef.current = null;
      return;
    }
    const tones = fluidToneColors(isDark, settings.fluidHue, settings.fluidDepth);
    const handle = attachFluidShader(canvasRef.current, { ...SITE_FLUID_PARAMS, ...tones });
    fluidHandleRef.current = handle;
    return () => {
      handle.dispose();
      fluidHandleRef.current = null;
    };
  }, [useFluid]);

  // 实时更新流体色相 / 色深 / 深浅模式（无需重建 WebGL 上下文）
  useEffect(() => {
    if (!useFluid || !fluidHandleRef.current) return;
    const tones = fluidToneColors(isDark, settings.fluidHue, settings.fluidDepth);
    fluidHandleRef.current.setParams({ ...SITE_FLUID_PARAMS, ...tones });
  }, [useFluid, isDark, settings.fluidHue, settings.fluidDepth]);

  // 2D 粒子鲸鱼生命周期（弱显卡软渲染下自动跳过以节省 CPU）
  useEffect(() => {
    if (!settings.enabled || !settings.whale || !canUseHardwareFluid || !ambientRef.current) {
      whaleHandleRef.current?.dispose();
      whaleHandleRef.current = null;
      return;
    }
    const handle = mountWhale(ambientRef.current, isDark);
    whaleHandleRef.current = handle;
    return () => {
      handle.dispose();
      whaleHandleRef.current = null;
    };
  }, [settings.enabled, settings.whale, canUseHardwareFluid]);

  useEffect(() => {
    whaleHandleRef.current?.setDark(isDark);
  }, [isDark]);

  if (!settings.enabled) return null;

  return (
    <div
      ref={ambientRef}
      data-xz-aqua-ambient=""
      aria-hidden="true"
      className="fixed inset-0 -z-10 pointer-events-none overflow-hidden"
    >
      {useWallpaper ? (
        <div data-xz-aqua-wallpaper="" className="absolute inset-0 overflow-hidden">
          <img
            src={settings.wallpaper}
            alt=""
            data-xz-aqua-wallpaper-img=""
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          data-xz-aqua-fluid-canvas=""
          className="absolute inset-0 h-full w-full"
        />
      )}
    </div>
  );
}
