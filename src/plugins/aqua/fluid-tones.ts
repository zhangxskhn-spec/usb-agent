/**
 * 移植自 WYH66666666/DSH-Transparent-UI-Plugin (src/client/fluid-tones.ts)
 * 连续 HSL 流体配色引擎：支持色相（0-360°）与色深（0-100）无级平滑插值。
 */

export interface FluidToneColors {
  color1: string;
  color2: string;
  color3: string;
}

function hsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (v: number): string => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** 0/360 对应蓝色基准，320 落在经典的深海青蓝 */
export const HUE_BASE = 217;

export function fluidToneColors(dark: boolean, hue: number, depth: number): FluidToneColors {
  const h = (((hue + HUE_BASE) % 360) + 360) % 360;
  const d = Math.min(1, Math.max(0, depth / 100));
  const ramp = (deep: number, mid: number, pale: number): number =>
    d < 0.5 ? deep + ((mid - deep) * d) / 0.5 : mid + ((pale - mid) * (d - 0.5)) / 0.5;
  if (dark) {
    return {
      color1: hsl(h, 0.85, ramp(0, 0.46, 0.62)),
      color2: hsl(h, 0.9, ramp(0, 0.305, 0.45)),
      color3: hsl(h, 0.5, ramp(0, 0.075, 0.10)),
    };
  }
  return {
    color1: hsl(h, 1, ramp(0.27, 0.45, 0.90)),
    color2: hsl(h, 0.55, 0.86),
    color3: hsl(h, 0.25, 0.955),
  };
}
