import { parseEngineeringValue } from './solver/valueParser';

export interface StopTimePreset {
  label: string;
  value: number;
}

export interface AcRangePreset {
  label: string;
  startHz: number;
  stopHz: number;
}

export const STOP_TIME_PRESETS: readonly StopTimePreset[] = [
  { label: '1 ns', value: 1e-9 },
  { label: '10 ns', value: 1e-8 },
  { label: '100 ns', value: 1e-7 },
  { label: '1 µs', value: 1e-6 },
  { label: '10 µs', value: 1e-5 },
  { label: '100 µs', value: 1e-4 },
  { label: '0.5 ms', value: 0.0005 },
  { label: '2 ms', value: 0.002 },
  { label: '5 ms', value: 0.005 },
  { label: '20 ms', value: 0.02 },
  { label: '100 ms', value: 0.1 },
  { label: '0.5 s', value: 0.5 },
  { label: '2 s', value: 2 },
  { label: '5 s', value: 5 },
];

export const AC_RANGE_PRESETS: readonly AcRangePreset[] = [
  { label: '0.1 Hz – 100 Hz', startHz: 0.1, stopHz: 100 },
  { label: '1 Hz – 100 kHz', startHz: 1, stopHz: 100_000 },
  { label: '10 Hz – 1 MHz', startHz: 10, stopHz: 1_000_000 },
  { label: '100 Hz – 10 MHz', startHz: 100, stopHz: 10_000_000 },
  { label: '1 kHz – 100 MHz', startHz: 1_000, stopHz: 100_000_000 },
  { label: '10 kHz – 1 GHz', startHz: 10_000, stopHz: 1_000_000_000 },
  { label: '100 kHz – 10 GHz', startHz: 100_000, stopHz: 10_000_000_000 },
];

export interface VoltageYTick {
  value: number;
  isZero: boolean;
}

/**
 * Compute Y-axis ticks for voltage plots, guaranteeing that `0 V` is always labeled
 * whenever `0` lies inside `[yMin, yMax]` without colliding vertically with adjacent labels.
 */
export function computeVoltageYTicks(
  yMin: number,
  yMax: number,
  plotH: number,
  minLabelGapPx = 15,
): VoltageYTick[] {
  const span = yMax - yMin;
  if (!Number.isFinite(span) || span <= 0) {
    return [{ value: 0, isZero: true }];
  }

  const baseCount = plotH >= 145 ? 5 : 3;
  const rawTicks = Array.from({ length: baseCount }, (_, i) => yMax - (span * i) / (baseCount - 1));

  const yPosOf = (v: number) => ((yMax - v) / span) * plotH;
  const zeroInRange = yMin <= 1e-12 && yMax >= -1e-12;

  const result: VoltageYTick[] = [];
  if (zeroInRange) {
    result.push({ value: 0, isZero: true });
  }

  const zeroY = yPosOf(0);
  for (const v of rawTicks) {
    const snapped = Math.abs(v) < span * 1e-6 ? 0 : v;
    if (zeroInRange && snapped === 0) continue;
    const py = yPosOf(snapped);
    if (zeroInRange && Math.abs(py - zeroY) < minLabelGapPx) continue;
    if (result.some((existing) => Math.abs(yPosOf(existing.value) - py) < minLabelGapPx)) {
      continue;
    }
    result.push({ value: snapped, isZero: snapped === 0 });
  }

  // Sort top-to-bottom (descending value)
  result.sort((a, b) => b.value - a.value);
  return result;
}

export interface NumericDraftResult {
  valid: boolean;
  empty: boolean;
  value: number | null;
}

export interface NumericDraftOptions {
  allowEngineering?: boolean;
  min?: number;
  max?: number;
}

export const MAX_TRAN_ZOOM = 200;

/**
 * Choose high-resolution transient step count (~5x-7.5x finer than legacy 240 steps)
 * while keeping nonlinear Newton-Raphson circuits fast and interactive.
 */
export function computeTransientStepCount(hasNonlinear: boolean): number {
  return hasNonlinear ? 1200 : 1800;
}

export interface LeftFixedZoomWindow {
  tStart: number;
  tEnd: number;
  zoom: number;
}

/**
 * Compute left-fixed `[0, stopTime / zoom]` time window for transient waveform zooming.
 */
export function computeLeftFixedZoomWindow(
  stopTime: number,
  zoom: number,
  maxZoom = MAX_TRAN_ZOOM,
): LeftFixedZoomWindow {
  const safeStop = Math.max(1e-12, Number.isFinite(stopTime) ? stopTime : 0.005);
  const safeZoom = Math.max(1, Math.min(maxZoom, Number.isFinite(zoom) ? zoom : 1));
  return {
    tStart: 0,
    tEnd: safeStop / safeZoom,
    zoom: safeZoom,
  };
}

/** Apply a multiplicative pinch/wheel zoom factor clamped to `[minZoom, maxZoom]`. */
export function applyPinchZoomFactor(
  currentZoom: number,
  factor: number,
  minZoom = 1,
  maxZoom = MAX_TRAN_ZOOM,
): number {
  if (!Number.isFinite(factor) || factor <= 0)
    return Math.max(minZoom, Math.min(maxZoom, currentZoom));
  return Math.max(minZoom, Math.min(maxZoom, currentZoom * factor));
}

export interface NormalizedZoomWindow {
  u0: number;
  u1: number;
}

/**
 * Zoom a normalized `[u0, u1] ⊆ [0, 1]` viewport by `factor` around `anchorFrac ∈ [0, 1]`
 * (fraction across the visible plot width), strictly clamped to `[0, 1]`.
 */
export function zoomNormalizedWindow(
  win: NormalizedZoomWindow,
  factor: number,
  anchorFrac = 0.5,
  maxZoom = MAX_TRAN_ZOOM,
): NormalizedZoomWindow {
  const curSpan = Math.max(1 / maxZoom, Math.min(1, win.u1 - win.u0));
  if (!Number.isFinite(factor) || factor <= 0) return win;
  const nextSpan = Math.max(1 / maxZoom, Math.min(1, curSpan / factor));
  if (nextSpan >= 0.99999) return { u0: 0, u1: 1 };
  const clampedAnchor = Math.max(0, Math.min(1, anchorFrac));
  const anchorU = win.u0 + clampedAnchor * curSpan;
  let u0 = anchorU - clampedAnchor * nextSpan;
  let u1 = u0 + nextSpan;
  if (u0 < 0) {
    u0 = 0;
    u1 = nextSpan;
  } else if (u1 > 1) {
    u1 = 1;
    u0 = 1 - nextSpan;
  }
  return { u0, u1 };
}

/** Pan a normalized `[u0, u1] ⊆ [0, 1]` viewport by `deltaU` without changing zoom span. */
export function panNormalizedWindow(
  win: NormalizedZoomWindow,
  deltaU: number,
): NormalizedZoomWindow {
  const span = Math.max(1e-6, Math.min(1, win.u1 - win.u0));
  if (span >= 0.99999 || !Number.isFinite(deltaU)) return { u0: 0, u1: 1 };
  let u0 = win.u0 + deltaU;
  if (u0 < 0) u0 = 0;
  if (u0 + span > 1) u0 = 1 - span;
  return { u0, u1: u0 + span };
}

export interface AcZoomSweepParams {
  startHz: number;
  stopHz: number;
  pointsPerDecade: number;
  minTotalPoints: number;
}

/**
 * Compute re-sampled AC sweep bounds and resolution for a zoomed normalized log-frequency window.
 * Guarantees at least `minTotalPoints` finely spaced points across the visible zoomed span
 * regardless of how narrow the zoomed frequency window becomes.
 */
export function computeAcZoomSweepParams(
  acStartHz: number,
  acStopHz: number,
  win: NormalizedZoomWindow,
  basePointsPerDecade = 120,
  minTotalPoints = 600,
): AcZoomSweepParams {
  const safeStart = Math.max(1e-3, acStartHz);
  const safeStop = Math.max(safeStart * (1 + 1e-6), acStopHz);
  const logMin = Math.log10(safeStart);
  const logMax = Math.log10(safeStop);
  const u0 = Math.max(0, Math.min(1, win.u0));
  const u1 = Math.max(u0 + 1e-6, Math.min(1, win.u1));
  const startHz = Math.pow(10, logMin + u0 * (logMax - logMin));
  const stopHz = Math.pow(10, logMin + u1 * (logMax - logMin));
  return {
    startHz,
    stopHz,
    pointsPerDecade: basePointsPerDecade,
    minTotalPoints,
  };
}

/**
 * Parse a user's live text draft for a numeric input without snapping empty or
 * incomplete strings back to `0` or `1`.
 */
export function parseNumericDraft(
  raw: string,
  options: NumericDraftOptions = {},
): NumericDraftResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, empty: true, value: null };
  }

  let parsed: number | null = null;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) parsed = n;
  } else if (options.allowEngineering) {
    parsed = parseEngineeringValue(trimmed);
  }

  if (parsed === null || !Number.isFinite(parsed)) {
    return { valid: false, empty: false, value: null };
  }
  if (options.min !== undefined && parsed < options.min) {
    return { valid: false, empty: false, value: null };
  }
  if (options.max !== undefined && parsed > options.max) {
    return { valid: false, empty: false, value: null };
  }
  return { valid: true, empty: false, value: parsed };
}
