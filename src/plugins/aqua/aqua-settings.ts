import { useEffect, useState } from 'react';

export interface AquaSettings {
  enabled: boolean;
  blur: number;          // 0 - 36 px
  frost: number;         // 0 - 100
  background: 'fluid' | 'wallpaper';
  fluidHue: number;      // 0 - 360 deg
  fluidDepth: number;    // 0 - 100
  bgBrightness: number;  // 0 - 100 (50 = 原样)
  whale: boolean;
  wallpaper: string;     // Data URL
  wallpaperBlur: number; // 0 - 24 px
  wallpaperFrost: number;// 0 - 80
}

export const DEFAULT_AQUA_SETTINGS: AquaSettings = {
  enabled: true,
  blur: 20,
  frost: 22,
  background: 'fluid',
  fluidHue: 320,
  fluidDepth: 25,
  bgBrightness: 50,
  whale: true,
  wallpaper: '',
  wallpaperBlur: 0,
  wallpaperFrost: 15,
};

const STORAGE_KEY = 'xz-aqua-settings-v1';
const EVENT_NAME = 'xz-aqua-settings-change';

export function hasUserAquaPreference(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

export function readAquaSettings(): AquaSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AQUA_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_AQUA_SETTINGS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_AQUA_SETTINGS };
  }
}

export function writeAquaSettings(patch: Partial<AquaSettings>): AquaSettings {
  const next = { ...readAquaSettings(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 若超大壁纸触发 localStorage 配额，忽略壁纸重试写入其余设置
    if (patch.wallpaper) {
      const fallback = { ...next, wallpaper: '' };
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback)); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: fallback }));
      return fallback;
    }
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: next }));
  return next;
}

export function useAquaSettings(): [AquaSettings, (patch: Partial<AquaSettings>) => void] {
  const [settings, setSettings] = useState<AquaSettings>(readAquaSettings);

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<AquaSettings>).detail;
      setSettings(detail || readAquaSettings());
    };
    window.addEventListener(EVENT_NAME, onChange);
    return () => window.removeEventListener(EVENT_NAME, onChange);
  }, []);

  const update = (patch: Partial<AquaSettings>) => {
    const next = writeAquaSettings(patch);
    setSettings(next);
  };

  return [settings, update];
}
