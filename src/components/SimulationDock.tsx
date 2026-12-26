import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Crosshair,
  Eye,
  Gauge,
  Info,
  LineChart,
  Plus,
  Table2,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AC_RANGE_PRESETS,
  applyPinchZoomFactor,
  computeLeftFixedZoomWindow,
  computeVoltageYTicks,
  MAX_TRAN_ZOOM,
  NormalizedZoomWindow,
  panNormalizedWindow,
  STOP_TIME_PRESETS,
  zoomNormalizedWindow,
} from '../core/plotUtils';
import { formatEngineeringValue, SimAnalysisMode, SimDiagnostic } from '../core/solver';
import { AnalogSimulationController } from '../store/useAnalogSimulation';
import { NumericDraftInput } from './NumericDraftInput';

interface SimulationDockProps {
  sim: AnalogSimulationController;
  height: number;
  onStartResize: (e: React.MouseEvent) => void;
}

const DiagnosticsStrip: React.FC<{ diagnostics: SimDiagnostic[] }> = ({ diagnostics }) => {
  if (diagnostics.length === 0) return null;
  return (
    <div className="sim-diagnostics-strip">
      {diagnostics.slice(0, 3).map((d, i) => (
        <div key={i} className={`sim-diag-item ${d.severity}`}>
          {d.severity === 'error' ? (
            <AlertCircle size={13} />
          ) : d.severity === 'warning' ? (
            <AlertTriangle size={13} />
          ) : (
            <Info size={13} />
          )}
          <span>{d.message}</span>
        </div>
      ))}
    </div>
  );
};

/** Measure the plot container's live CSS pixel dimensions synchronously on dock resize so SVG stays crisp 1:1 without wobble */
function usePlotBoxSize(
  ref: React.RefObject<HTMLDivElement | null>,
  dockHeight: number,
  fallbackW = 720,
  fallbackH = 170,
): { width: number; height: number } {
  const [size, setSize] = useState({ width: fallbackW, height: fallbackH });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const nextW = Math.max(240, Math.floor(el.clientWidth));
      const nextH = Math.max(120, Math.floor(el.clientHeight));
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [ref, dockHeight]);

  return size;
}

const TransientPlot: React.FC<{ sim: AnalogSimulationController; dockHeight: number }> = ({
  sim,
  dockHeight,
}) => {
  const { tranResult, probes, stopTime, tranZoom, setTranZoom } = sim;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const boxSize = usePlotBoxSize(wrapRef, dockHeight, 720, 170);

  // Left-fixed pinch/wheel zoom on the transient waveform (keeps t = 0 pinned at left edge)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 0.01) return;
      e.preventDefault();
      e.stopPropagation();
      const sensitivity = e.ctrlKey || e.metaKey ? 0.012 : 0.0028;
      const factor = Math.exp(-delta * sensitivity);
      setTranZoom((prev) => applyPinchZoomFactor(prev, factor));
    };

    let pinchStartDist: number | null = null;
    const touchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist !== null) {
        e.preventDefault();
        const curDist = touchDist(e.touches[0], e.touches[1]);
        if (pinchStartDist > 4 && curDist > 4) {
          const factor = curDist / pinchStartDist;
          pinchStartDist = curDist;
          setTranZoom((prev) => applyPinchZoomFactor(prev, factor));
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [setTranZoom]);

  const series = useMemo(() => {
    if (!tranResult?.ok) return [];
    return probes
      .filter((p) => p.nodeId !== undefined && tranResult.nodeVoltages[p.nodeId])
      .map((p) => ({
        probe: p,
        values: tranResult.nodeVoltages[p.nodeId!],
      }));
  }, [tranResult, probes]);

  if (!tranResult) return null;
  if (!tranResult.ok) {
    return (
      <div className="sim-empty-msg">
        過渡解析を実行できませんでした。上部の診断メッセージを確認してください。
      </div>
    );
  }
  if (series.length === 0) {
    return (
      <div className="sim-empty-msg">
        プローブが選択されていません。「プローブ追加」から観測したいノードを選択してください。
      </div>
    );
  }

  const W = boxSize.width;
  const H = boxSize.height;
  const padL = 62;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(40, W - padL - padR);
  const plotH = Math.max(40, H - padT - padB);

  const times = tranResult.times;
  const zoomWin = computeLeftFixedZoomWindow(stopTime, tranZoom);
  const tMax = zoomWin.tEnd;

  // Find slice upper bound covering [0, tMax] (include 1 sample past tMax for clean right-edge clipping)
  let endSampleIdx = times.length - 1;
  if (times.length > 2 && times[times.length - 1] > tMax) {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < tMax) lo = mid + 1;
      else hi = mid;
    }
    endSampleIdx = Math.min(times.length - 1, lo);
  }

  let yMin = Infinity;
  let yMax = -Infinity;
  for (const s of series) {
    for (let i = 0; i <= endSampleIdx; i++) {
      const v = s.values[i];
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = -1;
    yMax = 1;
  }
  if (Math.abs(yMax - yMin) < 1e-6) {
    const pad = Math.max(0.5, Math.abs(yMax) * 0.2);
    yMin -= pad;
    yMax += pad;
  } else {
    const margin = (yMax - yMin) * 0.1;
    yMin -= margin;
    yMax += margin;
  }

  const xOf = (t: number) => padL + (t / tMax) * plotW;
  const yOf = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH;

  const yTicks = computeVoltageYTicks(yMin, yMax, plotH);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * tMax);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    const targetT = frac * tMax;
    let lo = 0;
    let hi = endSampleIdx;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < targetT) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(times[lo - 1] - targetT) < Math.abs(times[lo] - targetT)) {
      lo -= 1;
    }
    setHoverIdx(lo);
  };

  const safeHoverIdx = hoverIdx !== null && hoverIdx <= endSampleIdx ? hoverIdx : null;

  return (
    <div
      ref={wrapRef}
      className="sim-plot-wrap"
      title="ピンチ／ホイールで時間軸を拡大縮小（左端 0 s 固定）"
    >
      {safeHoverIdx !== null && (
        <div className="sim-cursor-readout">
          <span className="cursor-x">t = {formatEngineeringValue(times[safeHoverIdx], 's')}</span>
          {series.map((s) => (
            <span key={s.probe.id} style={{ color: s.probe.color }}>
              {s.probe.label}: {formatEngineeringValue(s.values[safeHoverIdx], 'V')}
            </span>
          ))}
        </div>
      )}
      <div className="sim-plot-zoom-bar">
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setTranZoom((z) => applyPinchZoomFactor(z, 0.5))}
          disabled={tranZoom <= 1.001}
          title="縮小（時間軸を広げる）"
          aria-label="過渡応答グラフを縮小"
        >
          <ZoomOut size={12} />
        </button>
        <button
          type="button"
          className={`sim-zoom-reset ${tranZoom > 1.01 ? 'zoomed' : ''}`}
          onClick={() => setTranZoom(1)}
          title="クリックで 1× にリセット"
          aria-label="ズームをリセット"
        >
          {tranZoom >= 10 ? `${Math.round(tranZoom)}×` : `${tranZoom.toFixed(1)}×`}
        </button>
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setTranZoom((z) => applyPinchZoomFactor(z, 2))}
          disabled={tranZoom >= MAX_TRAN_ZOOM - 0.01}
          title="拡大（左端 0 s 固定）"
          aria-label="過渡応答グラフを拡大"
        >
          <ZoomIn size={12} />
        </button>
      </div>
      <svg
        ref={svgRef}
        className="sim-plot-svg"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id="tran-plot-clip">
            <rect x={padL} y={padT} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {/* Horizontal grid & Y labels (0 V always labeled when in range) */}
        {yTicks.map((tick, i) => {
          const y = yOf(tick.value);
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                className={tick.isZero ? 'sim-zero-line' : 'sim-grid-line'}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className={tick.isZero ? 'sim-axis-label zero' : 'sim-axis-label'}
              >
                {tick.isZero ? '0 V' : formatEngineeringValue(tick.value, 'V')}
              </text>
            </g>
          );
        })}
        {/* Vertical grid & X labels */}
        {xTicks.map((t, i) => {
          const x = xOf(t);
          return (
            <g key={i}>
              <line x1={x} y1={padT} x2={x} y2={H - padB} className="sim-grid-line" />
              <text x={x} y={H - 8} textAnchor="middle" className="sim-axis-label">
                {formatEngineeringValue(t, 's')}
              </text>
            </g>
          );
        })}
        {/* Waveforms clipped cleanly to plot box */}
        <g clipPath="url(#tran-plot-clip)">
          {series.map((s) => {
            const pts: string[] = [];
            for (let i = 0; i <= endSampleIdx; i++) {
              pts.push(`${xOf(times[i]).toFixed(1)},${yOf(s.values[i]).toFixed(1)}`);
            }
            return (
              <polyline
                key={s.probe.id}
                points={pts.join(' ')}
                fill="none"
                stroke={s.probe.color}
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </g>
        {/* Hover crosshair */}
        {safeHoverIdx !== null && (
          <g>
            <line
              x1={xOf(times[safeHoverIdx])}
              y1={padT}
              x2={xOf(times[safeHoverIdx])}
              y2={H - padB}
              className="sim-cursor-line"
            />
            {series.map((s) => (
              <circle
                key={s.probe.id}
                cx={xOf(times[safeHoverIdx])}
                cy={yOf(s.values[safeHoverIdx])}
                r="3.5"
                fill={s.probe.color}
                stroke="#0f172a"
                strokeWidth="1.2"
              />
            ))}
          </g>
        )}
      </svg>
    </div>
  );
};

/** Shared pinch/wheel zoom & horizontal pan hook for bounded [0, 1] plot viewports (AC Bode & DC Sweep) */
function useBoundedPlotZoom(
  wrapRef: React.RefObject<HTMLDivElement | null>,
  padL: number,
  padR: number,
  setZoomWin: (
    updater: NormalizedZoomWindow | ((prev: NormalizedZoomWindow) => NormalizedZoomWindow),
  ) => void,
) {
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const getAnchorFrac = (clientX: number): number => {
      const rect = el.getBoundingClientRect();
      const plotW = Math.max(40, rect.width - padL - padR);
      return Math.max(0, Math.min(1, (clientX - rect.left - padL) / plotW));
    };

    const onWheel = (e: WheelEvent) => {
      const isPinch = e.ctrlKey || e.metaKey;
      const isHorizPan = !isPinch && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15);
      if (isHorizPan) {
        const dx = Math.abs(e.deltaX) > 0.01 ? e.deltaX : e.deltaY;
        if (Math.abs(dx) < 0.01) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = el.getBoundingClientRect();
        const plotW = Math.max(40, rect.width - padL - padR);
        setZoomWin((prev) => panNormalizedWindow(prev, (dx / plotW) * (prev.u1 - prev.u0)));
        return;
      }
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 0.01) return;
      e.preventDefault();
      e.stopPropagation();
      const sensitivity = isPinch ? 0.012 : 0.0028;
      const factor = Math.exp(-delta * sensitivity);
      const anchor = getAnchorFrac(e.clientX);
      setZoomWin((prev) => zoomNormalizedWindow(prev, factor, anchor));
    };

    let pinchStartDist: number | null = null;
    let panLastX: number | null = null;
    const touchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        panLastX = null;
      } else if (e.touches.length === 1) {
        panLastX = e.touches[0].clientX;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist !== null) {
        e.preventDefault();
        const curDist = touchDist(e.touches[0], e.touches[1]);
        if (pinchStartDist > 4 && curDist > 4) {
          const factor = curDist / pinchStartDist;
          pinchStartDist = curDist;
          const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
          const anchor = getAnchorFrac(midX);
          setZoomWin((prev) => zoomNormalizedWindow(prev, factor, anchor));
        }
      } else if (e.touches.length === 1 && panLastX !== null) {
        const dx = panLastX - e.touches[0].clientX;
        panLastX = e.touches[0].clientX;
        const rect = el.getBoundingClientRect();
        const plotW = Math.max(40, rect.width - padL - padR);
        setZoomWin((prev) => {
          if (prev.u1 - prev.u0 >= 0.999) return prev;
          e.preventDefault();
          return panNormalizedWindow(prev, (dx / plotW) * (prev.u1 - prev.u0));
        });
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = null;
      if (e.touches.length === 0) panLastX = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [wrapRef, padL, padR, setZoomWin]);
}

const BodePlot: React.FC<{ sim: AnalogSimulationController; dockHeight: number }> = ({
  sim,
  dockHeight,
}) => {
  const { acResult, probes, acStartHz, acStopHz, acZoomWin, setAcZoomWin } = sim;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const boxSize = usePlotBoxSize(wrapRef, dockHeight, 720, 186);
  useBoundedPlotZoom(wrapRef, 60, 16, setAcZoomWin);

  const series = useMemo(() => {
    if (!acResult?.ok) return [];
    return probes
      .filter((p) => p.nodeId !== undefined && acResult.nodeMagDb[p.nodeId])
      .map((p) => ({
        probe: p,
        magDb: acResult.nodeMagDb[p.nodeId!],
        phaseDeg: acResult.nodePhaseDeg[p.nodeId!],
      }));
  }, [acResult, probes]);

  if (!acResult) return null;
  if (!acResult.ok) {
    return (
      <div className="sim-empty-msg">
        AC 周波数解析を実行できませんでした。上部の診断メッセージを確認してください。
      </div>
    );
  }
  if (series.length === 0) {
    return (
      <div className="sim-empty-msg">
        プローブが選択されていません。「プローブ追加」から観測したいノードを選択してください。
      </div>
    );
  }

  const W = boxSize.width;
  const H = boxSize.height;
  const padL = 60;
  const padR = 16;
  const padT = 12;
  const gap = 14;
  const padB = 22;
  const plotW = Math.max(40, W - padL - padR);
  const innerH = Math.max(60, H - padT - padB - gap);
  const magH = innerH * 0.56;
  const phTop = padT + magH + gap;
  const phH = innerH * 0.44;

  const freqs = acResult.frequencies;
  const fullLogMin = Math.log10(Math.max(1e-3, acStartHz));
  const fullLogMax = Math.log10(Math.max(acStartHz * (1 + 1e-6), acStopHz));
  const logMin = fullLogMin + acZoomWin.u0 * (fullLogMax - fullLogMin);
  const logMax = fullLogMin + acZoomWin.u1 * (fullLogMax - fullLogMin);
  const logSpan = Math.max(1e-6, logMax - logMin);
  const freqSigDigits = logSpan < 0.08 ? 5 : logSpan < 0.4 ? 4 : 3;
  const acZoom = 1 / Math.max(1 / MAX_TRAN_ZOOM, acZoomWin.u1 - acZoomWin.u0);
  const viewFMin = Math.pow(10, logMin);
  const viewFMax = Math.pow(10, logMax);

  let dbMin = Infinity;
  let dbMax = -Infinity;
  for (const s of series) {
    for (let i = 0; i < freqs.length; i++) {
      if (freqs[i] < viewFMin * 0.99 || freqs[i] > viewFMax * 1.01) continue;
      const clamped = Math.max(-100, Math.min(80, s.magDb[i]));
      if (clamped < dbMin) dbMin = clamped;
      if (clamped > dbMax) dbMax = clamped;
    }
  }
  if (!Number.isFinite(dbMin) || !Number.isFinite(dbMax)) {
    dbMin = -40;
    dbMax = 20;
  }
  if (dbMax - dbMin < 10) {
    dbMin = Math.floor((dbMin - 10) / 10) * 10;
    dbMax = Math.ceil((dbMax + 10) / 10) * 10;
  } else {
    dbMin = Math.floor((dbMin - 4) / 10) * 10;
    dbMax = Math.ceil((dbMax + 4) / 10) * 10;
  }

  const xOf = (f: number) => padL + ((Math.log10(f) - logMin) / (logMax - logMin)) * plotW;
  const yMag = (db: number) => {
    const c = Math.max(dbMin, Math.min(dbMax, db));
    return padT + ((dbMax - c) / (dbMax - dbMin)) * magH;
  };
  const yPh = (deg: number) => phTop + ((180 - deg) / 360) * phH;

  let xTicks: number[] = [];
  for (let exp = Math.ceil(logMin); exp <= Math.floor(logMax); exp++) {
    xTicks.push(Math.pow(10, exp));
  }
  // When zoomed into a narrow frequency band (< 3 decade lines), show 5 evenly spaced log ticks
  if (xTicks.length < 3) {
    xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.pow(10, logMin + t * (logMax - logMin)));
  }

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    const targetLog = logMin + frac * (logMax - logMin);
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < freqs.length; i++) {
      const diff = Math.abs(Math.log10(freqs[i]) - targetLog);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const safeHoverIdx = hoverIdx !== null && hoverIdx < freqs.length ? hoverIdx : null;

  return (
    <div
      ref={wrapRef}
      className="sim-plot-wrap"
      title="ピンチ／ホイールで周波数軸を拡大縮小（設定帯域内）"
    >
      {safeHoverIdx !== null && (
        <div className="sim-cursor-readout">
          <span className="cursor-x">
            f = {formatEngineeringValue(freqs[safeHoverIdx], 'Hz', freqSigDigits)}
          </span>
          {series.map((s) => (
            <span key={s.probe.id} style={{ color: s.probe.color }}>
              {s.probe.label}: {s.magDb[safeHoverIdx].toFixed(2)} dB /{' '}
              {s.phaseDeg[safeHoverIdx].toFixed(1)}°
            </span>
          ))}
        </div>
      )}
      <div className="sim-plot-zoom-bar">
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setAcZoomWin((w) => zoomNormalizedWindow(w, 0.5, 0.5))}
          disabled={acZoom <= 1.001}
          title="縮小（周波数範囲を広げる）"
          aria-label="ボード線図を縮小"
        >
          <ZoomOut size={12} />
        </button>
        <button
          type="button"
          className={`sim-zoom-reset ${acZoom > 1.01 ? 'zoomed' : ''}`}
          onClick={() => setAcZoomWin({ u0: 0, u1: 1 })}
          title="クリックで 1× にリセット"
          aria-label="ボード線図のズームをリセット"
        >
          {acZoom >= 10 ? `${Math.round(acZoom)}×` : `${acZoom.toFixed(1)}×`}
        </button>
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setAcZoomWin((w) => zoomNormalizedWindow(w, 2, 0.5))}
          disabled={acZoom >= MAX_TRAN_ZOOM - 0.01}
          title="拡大（設定帯域内）"
          aria-label="ボード線図を拡大"
        >
          <ZoomIn size={12} />
        </button>
      </div>
      <svg
        ref={svgRef}
        className="sim-plot-svg"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id="bode-mag-clip">
            <rect x={padL} y={padT} width={plotW} height={magH} />
          </clipPath>
          <clipPath id="bode-ph-clip">
            <rect x={padL} y={phTop} width={plotW} height={phH} />
          </clipPath>
        </defs>
        {/* Frequency vertical lines across both panels */}
        {xTicks.map((f, idx) => {
          const x = xOf(f);
          return (
            <g key={`${f}-${idx}`}>
              <line x1={x} y1={padT} x2={x} y2={padT + magH} className="sim-grid-line" />
              <line x1={x} y1={phTop} x2={x} y2={phTop + phH} className="sim-grid-line" />
              <text x={x} y={H - 5} textAnchor="middle" className="sim-axis-label">
                {formatEngineeringValue(f, 'Hz', freqSigDigits)}
              </text>
            </g>
          );
        })}

        {/* Magnitude Y ticks */}
        {[dbMax, (dbMax + dbMin) / 2, dbMin].map((db, i) => (
          <g key={i}>
            <line x1={padL} y1={yMag(db)} x2={W - padR} y2={yMag(db)} className="sim-grid-line" />
            <text x={padL - 6} y={yMag(db) + 3} textAnchor="end" className="sim-axis-label">
              {db.toFixed(0)} dB
            </text>
          </g>
        ))}
        {/* -3 dB reference line */}
        {dbMin < -3 && dbMax > -3 && (
          <line
            x1={padL}
            y1={yMag(-3)}
            x2={W - padR}
            y2={yMag(-3)}
            stroke="rgba(245,158,11,0.45)"
            strokeDasharray="4 3"
          />
        )}

        {/* Phase Y ticks */}
        {[180, 0, -180].map((deg) => (
          <g key={deg}>
            <line x1={padL} y1={yPh(deg)} x2={W - padR} y2={yPh(deg)} className="sim-grid-line" />
            <text x={padL - 6} y={yPh(deg) + 3} textAnchor="end" className="sim-axis-label">
              {deg}°
            </text>
          </g>
        ))}

        {/* Magnitude & Phase Curves */}
        {series.map((s) => {
          const magPts = s.magDb
            .map((db, i) => `${xOf(freqs[i]).toFixed(1)},${yMag(db).toFixed(1)}`)
            .join(' ');
          const phPts = s.phaseDeg
            .map((deg, i) => `${xOf(freqs[i]).toFixed(1)},${yPh(deg).toFixed(1)}`)
            .join(' ');
          return (
            <g key={s.probe.id}>
              <polyline
                points={magPts}
                fill="none"
                stroke={s.probe.color}
                strokeWidth="2"
                clipPath="url(#bode-mag-clip)"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={phPts}
                fill="none"
                stroke={s.probe.color}
                strokeWidth="1.6"
                strokeDasharray="4 2"
                clipPath="url(#bode-ph-clip)"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}

        {safeHoverIdx !== null && (
          <g>
            <line
              x1={xOf(freqs[safeHoverIdx])}
              y1={padT}
              x2={xOf(freqs[safeHoverIdx])}
              y2={phTop + phH}
              className="sim-cursor-line"
            />
            {series.map((s) => (
              <g key={s.probe.id}>
                <circle
                  cx={xOf(freqs[safeHoverIdx])}
                  cy={yMag(s.magDb[safeHoverIdx])}
                  r="3.2"
                  fill={s.probe.color}
                />
                <circle
                  cx={xOf(freqs[safeHoverIdx])}
                  cy={yPh(s.phaseDeg[safeHoverIdx])}
                  r="2.8"
                  fill={s.probe.color}
                />
              </g>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
};

const DcSweepPlot: React.FC<{ sim: AnalogSimulationController; dockHeight: number }> = ({
  sim,
  dockHeight,
}) => {
  const { sweepResult, probes, sweepStart, sweepStop, sweepZoomWin, setSweepZoomWin } = sim;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const boxSize = usePlotBoxSize(wrapRef, dockHeight, 720, 170);
  useBoundedPlotZoom(wrapRef, 62, 16, setSweepZoomWin);

  const series = useMemo(() => {
    if (!sweepResult?.ok) return [];
    return probes
      .filter((p) => p.nodeId !== undefined && sweepResult.nodeVoltages[p.nodeId])
      .map((p) => ({
        probe: p,
        values: sweepResult.nodeVoltages[p.nodeId!],
      }));
  }, [sweepResult, probes]);

  if (!sweepResult) return null;
  if (!sweepResult.ok) {
    return (
      <div className="sim-empty-msg">
        DC スイープを実行できませんでした。上部の診断メッセージを確認してください。
      </div>
    );
  }
  if (series.length === 0) {
    return (
      <div className="sim-empty-msg">
        プローブが選択されていません。「ノード追加」から観測したいノードを選択してください。
      </div>
    );
  }

  const W = boxSize.width;
  const H = boxSize.height;
  const padL = 62;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(40, W - padL - padR);
  const plotH = Math.max(40, H - padT - padB);

  const xs = sweepResult.sweepValues;
  const fullXMin = Math.min(sweepStart, sweepStop);
  const fullXMax = Math.max(sweepStart, sweepStop);
  const fullSpan = Math.max(1e-9, fullXMax - fullXMin);
  const xMin = fullXMin + sweepZoomWin.u0 * fullSpan;
  const xMax = fullXMin + sweepZoomWin.u1 * fullSpan;
  const xSpan = Math.max(1e-9, xMax - xMin);
  const sweepZoom = 1 / Math.max(1 / MAX_TRAN_ZOOM, sweepZoomWin.u1 - sweepZoomWin.u0);

  let yMin = Infinity;
  let yMax = -Infinity;
  for (const s of series) {
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < xMin - xSpan * 0.02 || xs[i] > xMax + xSpan * 0.02) continue;
      const v = s.values[i];
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = 0;
    yMax = 5;
  }
  if (Math.abs(yMax - yMin) < 1e-6) {
    const pad = Math.max(0.5, Math.abs(yMax) * 0.2);
    yMin -= pad;
    yMax += pad;
  } else {
    const margin = (yMax - yMin) * 0.08;
    yMin -= margin;
    yMax += margin;
  }

  const xOf = (v: number) => padL + ((v - xMin) / xSpan) * plotW;
  const yOf = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH;

  const yTicks = computeVoltageYTicks(yMin, yMax, plotH);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => xMin + f * xSpan);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    const targetX = xMin + frac * xSpan;
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < xs.length; i++) {
      const d = Math.abs(xs[i] - targetX);
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const safeHoverIdx = hoverIdx !== null && hoverIdx < xs.length ? hoverIdx : null;

  return (
    <div
      ref={wrapRef}
      className="sim-plot-wrap"
      title="ピンチ／ホイールでスイープ軸を拡大縮小（設定範囲内）"
    >
      {safeHoverIdx !== null && (
        <div className="sim-cursor-readout">
          <span className="cursor-x">
            {sweepResult.sourceLabel} ={' '}
            {formatEngineeringValue(xs[safeHoverIdx], sweepResult.sourceUnit)}
          </span>
          {series.map((s) => (
            <span key={s.probe.id} style={{ color: s.probe.color }}>
              {s.probe.label}: {formatEngineeringValue(s.values[safeHoverIdx], 'V')}
            </span>
          ))}
        </div>
      )}
      <div className="sim-plot-zoom-bar">
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setSweepZoomWin((w) => zoomNormalizedWindow(w, 0.5, 0.5))}
          disabled={sweepZoom <= 1.001}
          title="縮小（スイープ範囲を広げる）"
          aria-label="DCスイープを縮小"
        >
          <ZoomOut size={12} />
        </button>
        <button
          type="button"
          className={`sim-zoom-reset ${sweepZoom > 1.01 ? 'zoomed' : ''}`}
          onClick={() => setSweepZoomWin({ u0: 0, u1: 1 })}
          title="クリックで 1× にリセット"
          aria-label="DCスイープのズームをリセット"
        >
          {sweepZoom >= 10 ? `${Math.round(sweepZoom)}×` : `${sweepZoom.toFixed(1)}×`}
        </button>
        <button
          type="button"
          className="sim-zoom-btn"
          onClick={() => setSweepZoomWin((w) => zoomNormalizedWindow(w, 2, 0.5))}
          disabled={sweepZoom >= MAX_TRAN_ZOOM - 0.01}
          title="拡大（設定範囲内）"
          aria-label="DCスイープを拡大"
        >
          <ZoomIn size={12} />
        </button>
      </div>
      <svg
        ref={svgRef}
        className="sim-plot-svg"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id="sweep-plot-clip">
            <rect x={padL} y={padT} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {yTicks.map((tick, i) => {
          const y = yOf(tick.value);
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                className={tick.isZero ? 'sim-zero-line' : 'sim-grid-line'}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className={tick.isZero ? 'sim-axis-label zero' : 'sim-axis-label'}
              >
                {tick.isZero ? '0 V' : formatEngineeringValue(tick.value, 'V')}
              </text>
            </g>
          );
        })}
        {xTicks.map((val, i) => {
          const x = xOf(val);
          return (
            <g key={i}>
              <line x1={x} y1={padT} x2={x} y2={H - padB} className="sim-grid-line" />
              <text x={x} y={H - 7} textAnchor="middle" className="sim-axis-label">
                {formatEngineeringValue(val, sweepResult.sourceUnit)}
              </text>
            </g>
          );
        })}
        <g clipPath="url(#sweep-plot-clip)">
          {series.map((s) => {
            const pts = s.values.map((v, i) => `${xOf(xs[i]).toFixed(1)},${yOf(v).toFixed(1)}`);
            return (
              <polyline
                key={s.probe.id}
                points={pts.join(' ')}
                fill="none"
                stroke={s.probe.color}
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </g>
        {safeHoverIdx !== null && (
          <g>
            <line
              x1={xOf(xs[safeHoverIdx])}
              y1={padT}
              x2={xOf(xs[safeHoverIdx])}
              y2={H - padB}
              className="sim-cursor-line"
            />
            {series.map((s) => (
              <circle
                key={s.probe.id}
                cx={xOf(xs[safeHoverIdx])}
                cy={yOf(s.values[safeHoverIdx])}
                r="3.5"
                fill={s.probe.color}
                stroke="#0f172a"
                strokeWidth="1.2"
              />
            ))}
          </g>
        )}
      </svg>
    </div>
  );
};

export const SimulationDock: React.FC<SimulationDockProps> = ({ sim, height, onStartResize }) => {
  const {
    analysisMode,
    setAnalysisMode,
    stopTime,
    setStopTime,
    acStartHz,
    acStopHz,
    setAcStartHz,
    setAcStopHz,
    sweepSourceId,
    setSweepSourceId,
    sweepStart,
    setSweepStart,
    sweepStop,
    setSweepStop,
    sweepableSources,
    showVoltageColors,
    setShowVoltageColors,
    showNodeBadges,
    setShowNodeBadges,
    probeToolActive,
    setProbeToolActive,
    probes,
    toggleNodeProbe,
    removeProbe,
    dcResult,
    tranResult,
    acResult,
    sweepResult,
  } = sim;

  const activeDiagnostics =
    analysisMode === 'dc'
      ? (dcResult?.diagnostics ?? [])
      : analysisMode === 'tran'
        ? (tranResult?.diagnostics ?? [])
        : analysisMode === 'ac'
          ? (acResult?.diagnostics ?? [])
          : (sweepResult?.diagnostics ?? []);

  const netlist = dcResult?.netlist ?? null;
  const availableNodes = useMemo(() => {
    if (!netlist) return [];
    const list: Array<{ id: number; label: string }> = [];
    for (let nid = 1; nid <= netlist.nodeCount; nid++) {
      list.push({ id: nid, label: netlist.nodeLabels[nid] ?? `N${nid}` });
    }
    return list;
  }, [netlist]);

  const probedSet = useMemo(
    () => new Set(probes.map((p) => p.nodeId).filter((n): n is number => n !== undefined)),
    [probes],
  );

  const modes: Array<{ id: SimAnalysisMode; label: string; icon: React.ReactNode }> = [
    { id: 'dc', label: 'DC 動作点', icon: <Table2 size={13} /> },
    { id: 'tran', label: '過渡波形 (Tran)', icon: <Activity size={13} /> },
    { id: 'ac', label: 'AC ボード線図', icon: <LineChart size={13} /> },
    { id: 'sweep', label: 'DC スイープ', icon: <TrendingUp size={13} /> },
  ];

  return (
    <section className="sim-dock" style={{ height }} aria-label="回路シミュレーション結果">
      <div
        className="sim-dock-resize-handle"
        onMouseDown={onStartResize}
        title="ドラッグでシミュレーションパネルの高さを調整"
        role="separator"
        aria-orientation="horizontal"
      />

      <div className="sim-dock-toolbar">
        <div className="sim-mode-tabs">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`sim-mode-tab ${analysisMode === m.id ? 'active' : ''}`}
              onClick={() => setAnalysisMode(m.id)}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        <div className="sim-dock-params">
          {analysisMode === 'tran' && (
            <label className="sim-param-ctrl">
              <span>時間幅</span>
              <select
                value={stopTime}
                onChange={(e) => setStopTime(Number(e.target.value))}
                aria-label="過渡解析の終了時間"
              >
                {STOP_TIME_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {analysisMode === 'ac' &&
            (() => {
              const matchedPreset = AC_RANGE_PRESETS.find(
                (p) => p.startHz === acStartHz && p.stopHz === acStopHz,
              );
              return (
                <>
                  <label className="sim-param-ctrl">
                    <span>帯域</span>
                    <select
                      value={
                        matchedPreset
                          ? `${matchedPreset.startHz}-${matchedPreset.stopHz}`
                          : 'custom'
                      }
                      onChange={(e) => {
                        const found = AC_RANGE_PRESETS.find(
                          (p) => `${p.startHz}-${p.stopHz}` === e.target.value,
                        );
                        if (found) {
                          setAcStartHz(found.startHz);
                          setAcStopHz(found.stopHz);
                        }
                      }}
                      aria-label="AC解析の周波数帯域"
                    >
                      {AC_RANGE_PRESETS.map((p) => (
                        <option key={p.label} value={`${p.startHz}-${p.stopHz}`}>
                          {p.label}
                        </option>
                      ))}
                      {!matchedPreset && <option value="custom">カスタム</option>}
                    </select>
                  </label>
                  <span
                    className="sim-param-ctrl sim-ac-custom-inputs"
                    title="例: 100, 10k, 100M, 1G, 10G"
                  >
                    <NumericDraftInput
                      className="sim-num-input wide"
                      value={acStartHz}
                      min={1e-3}
                      max={1e12}
                      allowEngineering
                      formatValue={(v) => formatEngineeringValue(v, '').replace(/\s+/g, '')}
                      ariaLabel="AC開始周波数 (Hz)"
                      placeholder="開始Hz"
                      onCommit={(v) => {
                        setAcStartHz(v);
                        if (acStopHz <= v) setAcStopHz(v * 10);
                      }}
                    />
                    <span>〜</span>
                    <NumericDraftInput
                      className="sim-num-input wide"
                      value={acStopHz}
                      min={Math.max(1e-2, acStartHz * 1.05)}
                      max={1e12}
                      allowEngineering
                      formatValue={(v) => formatEngineeringValue(v, '').replace(/\s+/g, '')}
                      ariaLabel="AC終了周波数 (Hz)"
                      placeholder="終了Hz"
                      onCommit={(v) => setAcStopHz(v)}
                    />
                    <span className="sim-unit-tag">Hz</span>
                  </span>
                </>
              );
            })()}
          {analysisMode === 'sweep' && (
            <>
              <label className="sim-param-ctrl">
                <span>電源</span>
                <select
                  value={sweepSourceId}
                  onChange={(e) => setSweepSourceId(e.target.value)}
                  aria-label="DCスイープ対象電源"
                >
                  {sweepableSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} ({s.unit})
                    </option>
                  ))}
                  {sweepableSources.length === 0 && <option value="">電源なし</option>}
                </select>
              </label>
              <label className="sim-param-ctrl">
                <span>範囲</span>
                <NumericDraftInput
                  className="sim-num-input"
                  value={sweepStart}
                  allowEngineering
                  ariaLabel="スイープ開始値"
                  onCommit={(v) => setSweepStart(v)}
                />
                <span>〜</span>
                <NumericDraftInput
                  className="sim-num-input"
                  value={sweepStop}
                  allowEngineering
                  ariaLabel="スイープ終了値"
                  onCommit={(v) => setSweepStop(v)}
                />
              </label>
            </>
          )}

          <button
            type="button"
            className={`mini-btn ${probeToolActive ? 'active-amber' : ''}`}
            onClick={() => setProbeToolActive(!probeToolActive)}
            title="オンの状態で配線や端子をクリックするとプローブを追加・解除できます"
          >
            <Crosshair size={12} /> プローブ選択
          </button>

          <button
            type="button"
            className={`mini-btn ${showVoltageColors ? 'active-blue' : ''}`}
            onClick={() => setShowVoltageColors(!showVoltageColors)}
            title="配線の電圧ヒートマップ表示切替"
          >
            <Gauge size={12} /> 電圧色
          </button>

          <button
            type="button"
            className={`mini-btn ${showNodeBadges ? 'active-blue' : ''}`}
            onClick={() => setShowNodeBadges(!showNodeBadges)}
            title="キャンバス上のノード電位バッジ表示切替"
          >
            <Eye size={12} /> 値バッジ
          </button>
        </div>
      </div>

      {/* Probe chips row (for Tran / AC) */}
      {analysisMode !== 'dc' && (
        <div className="sim-probe-bar">
          <span className="sim-probe-title">プローブ:</span>
          {probes.map((p) => (
            <span
              key={p.id}
              className="sim-probe-chip"
              style={{ borderColor: p.color, color: p.color }}
            >
              <span className="sim-probe-dot" style={{ background: p.color }} />
              <span>{p.label}</span>
              <button
                type="button"
                className="sim-probe-remove"
                onClick={() => removeProbe(p.id)}
                aria-label={`${p.label} プローブを削除`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          {availableNodes.length > 0 && (
            <label className="sim-add-probe-wrap">
              <Plus size={12} />
              <select
                value=""
                onChange={(e) => {
                  const nid = Number(e.target.value);
                  if (nid > 0) toggleNodeProbe(nid);
                }}
                aria-label="観測ノードを追加"
              >
                <option value="">ノード追加...</option>
                {availableNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {probedSet.has(n.id) ? '✓ ' : ''}
                    {n.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <DiagnosticsStrip diagnostics={activeDiagnostics} />

      <div className="sim-dock-body">
        {analysisMode === 'dc' && dcResult && (
          <div className="sim-dc-grid">
            <div className="sim-table-card">
              <div className="sim-table-head">ノード電位 (対 GND)</div>
              <table className="sim-table">
                <thead>
                  <tr>
                    <th>ノード</th>
                    <th>電位</th>
                    <th>プローブ</th>
                  </tr>
                </thead>
                <tbody>
                  {availableNodes.map((n) => {
                    const v = dcResult.nodeVoltages[n.id] ?? 0;
                    const isProbed = probedSet.has(n.id);
                    return (
                      <tr key={n.id}>
                        <td className="mono">{n.label}</td>
                        <td className="mono">{formatEngineeringValue(v, 'V')}</td>
                        <td>
                          <button
                            type="button"
                            className={`mini-btn ${isProbed ? 'active-blue' : ''}`}
                            onClick={() => toggleNodeProbe(n.id)}
                          >
                            {isProbed ? '観測中' : '+ 追加'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {availableNodes.length === 0 && (
                    <tr>
                      <td colSpan={3} className="muted-cell">
                        解析可能なノードがありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="sim-table-card">
              <div className="sim-table-head">素子 電圧・電流・電力</div>
              <table className="sim-table">
                <thead>
                  <tr>
                    <th>素子</th>
                    <th>電圧</th>
                    <th>電流</th>
                    <th>電力</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.values(dcResult.componentResults).map((r) => (
                    <tr key={r.componentId}>
                      <td className="mono">{r.refDes}</td>
                      <td className="mono">{formatEngineeringValue(r.voltage, 'V')}</td>
                      <td className="mono">{formatEngineeringValue(r.current, 'A')}</td>
                      <td className="mono">{formatEngineeringValue(r.power, 'W')}</td>
                    </tr>
                  ))}
                  {Object.keys(dcResult.componentResults).length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted-cell">
                        解析可能な素子がありません
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {analysisMode === 'tran' && <TransientPlot sim={sim} dockHeight={height} />}
        {analysisMode === 'ac' && <BodePlot sim={sim} dockHeight={height} />}
        {analysisMode === 'sweep' && <DcSweepPlot sim={sim} dockHeight={height} />}
      </div>
    </section>
  );
};
