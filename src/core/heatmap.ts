import { formatEngineeringValue } from './solver';
import type { CanvasTheme } from './types';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface ColorStop {
  norm: number; // -1 .. +1
  hex: string;
  rgb: Rgb;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function buildStops(hexList: readonly [number, string][]): ColorStop[] {
  return hexList.map(([norm, hex]) => ({ norm, hex, rgb: hexToRgb(hex) }));
}

const DARK_STOPS = buildStops([
  [-1, '#3b82f6'], // strong negative blue
  [-0.5, '#38bdf8'], // cool sky
  [0, '#22c55e'], // 0V GND green
  [0.5, '#fbbf24'], // warm amber
  [1, '#f87171'], // strong positive red
]);

const PAPER_STOPS = buildStops([
  [-1, '#2563eb'], // strong negative blue
  [-0.5, '#0284c7'], // deep sky
  [0, '#16a34a'], // 0V GND green
  [0.5, '#d97706'], // warm amber
  [1, '#dc2626'], // strong positive red
]);

/**
 * Smoothly map a node voltage `v` onto the bipolar heatmap scale `[-maxAbs, +maxAbs]`.
 */
export function mapVoltageToColor(v: number, maxAbs: number, theme: CanvasTheme): string {
  const stops = theme === 'paper' ? PAPER_STOPS : DARK_STOPS;
  if (!Number.isFinite(v) || Math.abs(v) < 1e-4) {
    return stops[2].hex;
  }
  const scaleMax = Math.max(0.5, Number.isFinite(maxAbs) ? maxAbs : 5);
  const norm = Math.max(-1, Math.min(1, v / scaleMax));

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (norm >= a.norm && norm <= b.norm) {
      const t = (norm - a.norm) / Math.max(1e-9, b.norm - a.norm);
      return rgbToHex(
        a.rgb.r + (b.rgb.r - a.rgb.r) * t,
        a.rgb.g + (b.rgb.g - a.rgb.g) * t,
        a.rgb.b + (b.rgb.b - a.rgb.b) * t,
      );
    }
  }
  return norm < 0 ? stops[0].hex : stops[stops.length - 1].hex;
}

export interface VoltageHeatmapTick {
  positionPct: number;
  voltage: number;
  label: string;
  color: string;
}

export interface VoltageHeatmapLegend {
  scaleMax: number;
  gradientCss: string;
  ticks: VoltageHeatmapTick[];
}

function formatSignedVoltageTick(v: number): string {
  if (Math.abs(v) < 1e-9) return '0 V';
  const raw = formatEngineeringValue(Math.abs(v), 'V');
  return v > 0 ? `+${raw}` : `-${raw}`;
}

/**
 * Build color-bar gradient CSS and 5-point voltage axis ticks matching `mapVoltageToColor`.
 */
export function buildVoltageHeatmapLegend(
  maxAbsVoltage: number,
  theme: CanvasTheme,
): VoltageHeatmapLegend {
  const scaleMax = Math.max(0.5, Number.isFinite(maxAbsVoltage) ? maxAbsVoltage : 5);
  const stops = theme === 'paper' ? PAPER_STOPS : DARK_STOPS;
  const gradientCss = `linear-gradient(90deg, ${stops
    .map((s) => `${s.hex} ${Math.round(((s.norm + 1) / 2) * 100)}%`)
    .join(', ')})`;

  const fractions = [-1, -0.5, 0, 0.5, 1] as const;
  const ticks: VoltageHeatmapTick[] = fractions.map((f) => {
    const voltage = f * scaleMax;
    return {
      positionPct: Math.round(((f + 1) / 2) * 100),
      voltage,
      label: formatSignedVoltageTick(voltage),
      color: mapVoltageToColor(voltage, scaleMax, theme),
    };
  });

  return { scaleMax, gradientCss, ticks };
}
