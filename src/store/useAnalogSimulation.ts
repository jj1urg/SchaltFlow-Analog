import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeLeftFixedZoomWindow,
  computeTransientStepCount,
  MAX_TRAN_ZOOM,
  NormalizedZoomWindow,
} from '../core/plotUtils';
import {
  AcResult,
  DcResult,
  DcSweepResult,
  formatEngineeringValue,
  SimAnalysisMode,
  SimProbe,
  solveAcAnalysis,
  solveDcOperatingPoint,
  solveDcSweep,
  solveTransientAnalysis,
  TransientResult,
} from '../core/solver';
import { Point, SheetDocument } from '../core/types';

export const PROBE_COLORS = [
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#22c55e', // green
  '#f472b6', // pink
  '#a78bfa', // violet
  '#fb7185', // rose
];

export interface SimOverlayData {
  active: boolean;
  showVoltageColors: boolean;
  showNodeBadges: boolean;
  probeToolActive: boolean;
  nodeVoltages: Record<number, number>;
  wireVoltages: Record<string, number>;
  nodeLabels: Record<number, string>;
  nodePositions: Record<number, Point>;
  wireToNode: Map<string, number>;
  pinToNode: Map<string, number>;
  maxAbsVoltage: number;
  probes: SimProbe[];
}

export interface AnalogSimulationController {
  simActive: boolean;
  setSimActive: (active: boolean) => void;
  toggleSimActive: () => void;
  analysisMode: SimAnalysisMode;
  setAnalysisMode: (mode: SimAnalysisMode) => void;
  stopTime: number;
  setStopTime: (sec: number) => void;
  tranZoom: number;
  setTranZoom: (zoom: number | ((prev: number) => number)) => void;
  acStartHz: number;
  setAcStartHz: (hz: number) => void;
  acStopHz: number;
  setAcStopHz: (hz: number) => void;
  acZoomWin: NormalizedZoomWindow;
  setAcZoomWin: (
    updater: NormalizedZoomWindow | ((prev: NormalizedZoomWindow) => NormalizedZoomWindow),
  ) => void;
  sweepSourceId: string;
  setSweepSourceId: (id: string) => void;
  sweepStart: number;
  setSweepStart: (v: number) => void;
  sweepStop: number;
  setSweepStop: (v: number) => void;
  sweepZoomWin: NormalizedZoomWindow;
  setSweepZoomWin: (
    updater: NormalizedZoomWindow | ((prev: NormalizedZoomWindow) => NormalizedZoomWindow),
  ) => void;
  sweepableSources: Array<{ id: string; label: string; unit: 'V' | 'A' }>;
  showVoltageColors: boolean;
  setShowVoltageColors: (v: boolean) => void;
  showNodeBadges: boolean;
  setShowNodeBadges: (v: boolean) => void;
  probeToolActive: boolean;
  setProbeToolActive: (v: boolean) => void;
  probes: SimProbe[];
  toggleNodeProbe: (nodeId: number) => void;
  removeProbe: (probeId: string) => void;
  clearProbes: () => void;
  dcResult: DcResult | null;
  tranResult: TransientResult | null;
  acResult: AcResult | null;
  sweepResult: DcSweepResult | null;
  overlayData: SimOverlayData | null;
}

export function useAnalogSimulation(activeSheet: SheetDocument | null): AnalogSimulationController {
  const [simActive, setSimActive] = useState(false);
  const [analysisMode, setAnalysisMode] = useState<SimAnalysisMode>('dc');
  const [stopTime, setStopTimeRaw] = useState(0.005); // 5ms
  const [tranZoom, setTranZoomRaw] = useState(1);
  const [settledTranZoom, setSettledTranZoom] = useState(1);
  const [acStartHz, setAcStartHzRaw] = useState(10);
  const [acStopHz, setAcStopHzRaw] = useState(1_000_000);
  const [acZoomWin, setAcZoomWinRaw] = useState<NormalizedZoomWindow>({ u0: 0, u1: 1 });
  const [settledAcWin, setSettledAcWin] = useState<NormalizedZoomWindow>({ u0: 0, u1: 1 });
  const [sweepSourceId, setSweepSourceId] = useState('');
  const [sweepStart, setSweepStartRaw] = useState(0);
  const [sweepStop, setSweepStopRaw] = useState(5);
  const [sweepZoomWin, setSweepZoomWinRaw] = useState<NormalizedZoomWindow>({ u0: 0, u1: 1 });
  const [settledSweepWin, setSettledSweepWin] = useState<NormalizedZoomWindow>({ u0: 0, u1: 1 });

  const setStopTime = useCallback((sec: number) => {
    setStopTimeRaw(sec);
    setTranZoomRaw(1);
    setSettledTranZoom(1);
  }, []);

  const setTranZoom = useCallback((updater: number | ((prev: number) => number)) => {
    setTranZoomRaw((prev) => {
      const nextRaw = typeof updater === 'function' ? updater(prev) : updater;
      const clamped = Math.max(1, Math.min(MAX_TRAN_ZOOM, Number.isFinite(nextRaw) ? nextRaw : 1));
      // When zooming OUT, immediately widen settledTranZoom so the right side never clips
      setSettledTranZoom((prevSettled) => (clamped < prevSettled ? clamped : prevSettled));
      return clamped;
    });
  }, []);

  const setAcStartHz = useCallback((hz: number) => {
    setAcStartHzRaw(hz);
    setAcZoomWinRaw({ u0: 0, u1: 1 });
    setSettledAcWin({ u0: 0, u1: 1 });
  }, []);

  const setAcStopHz = useCallback((hz: number) => {
    setAcStopHzRaw(hz);
    setAcZoomWinRaw({ u0: 0, u1: 1 });
    setSettledAcWin({ u0: 0, u1: 1 });
  }, []);

  const setAcZoomWin = useCallback(
    (updater: NormalizedZoomWindow | ((prev: NormalizedZoomWindow) => NormalizedZoomWindow)) => {
      setAcZoomWinRaw((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        setSettledAcWin((cur) =>
          next.u0 < cur.u0 - 1e-6 || next.u1 > cur.u1 + 1e-6 ? { u0: 0, u1: 1 } : cur,
        );
        return next;
      });
    },
    [],
  );

  const setSweepStart = useCallback((v: number) => {
    setSweepStartRaw(v);
    setSweepZoomWinRaw({ u0: 0, u1: 1 });
    setSettledSweepWin({ u0: 0, u1: 1 });
  }, []);

  const setSweepStop = useCallback((v: number) => {
    setSweepStopRaw(v);
    setSweepZoomWinRaw({ u0: 0, u1: 1 });
    setSettledSweepWin({ u0: 0, u1: 1 });
  }, []);

  const setSweepZoomWin = useCallback(
    (updater: NormalizedZoomWindow | ((prev: NormalizedZoomWindow) => NormalizedZoomWindow)) => {
      setSweepZoomWinRaw((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        setSettledSweepWin((cur) =>
          next.u0 < cur.u0 - 1e-6 || next.u1 > cur.u1 + 1e-6 ? { u0: 0, u1: 1 } : cur,
        );
        return next;
      });
    },
    [],
  );

  // Debounce high-resolution re-solve when zooming IN so pinch gesture stays 60fps
  useEffect(() => {
    if (tranZoom <= settledTranZoom) return;
    const timer = window.setTimeout(() => {
      setSettledTranZoom(tranZoom);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [tranZoom, settledTranZoom]);

  useEffect(() => {
    if (
      Math.abs(acZoomWin.u0 - settledAcWin.u0) < 1e-6 &&
      Math.abs(acZoomWin.u1 - settledAcWin.u1) < 1e-6
    ) {
      return;
    }
    const timer = window.setTimeout(() => setSettledAcWin(acZoomWin), 140);
    return () => window.clearTimeout(timer);
  }, [acZoomWin, settledAcWin]);

  useEffect(() => {
    if (
      Math.abs(sweepZoomWin.u0 - settledSweepWin.u0) < 1e-6 &&
      Math.abs(sweepZoomWin.u1 - settledSweepWin.u1) < 1e-6
    ) {
      return;
    }
    const timer = window.setTimeout(() => setSettledSweepWin(sweepZoomWin), 140);
    return () => window.clearTimeout(timer);
  }, [sweepZoomWin, settledSweepWin]);
  const [showVoltageColors, setShowVoltageColors] = useState(true);
  const [showNodeBadges, setShowNodeBadges] = useState(true);
  const [probeToolActive, setProbeToolActive] = useState(false);
  const [probedNodeIdsBySheet, setProbedNodeIdsBySheet] = useState<Record<string, number[]>>({});

  const sheetId = activeSheet?.id ?? '';

  // Automatically pick control-friendly time/frequency defaults when switching to a control block sheet
  useEffect(() => {
    if (!activeSheet) return;
    const hasControl = activeSheet.components.some((c) => c.type.startsWith('CTRL_'));
    const hasFastAnalog = activeSheet.components.some(
      (c) =>
        c.type === 'CAPACITOR' ||
        c.type === 'CAPACITOR_POL' ||
        c.type === 'INDUCTOR' ||
        c.type === 'INDUCTOR_CORE',
    );
    if (hasControl && !hasFastAnalog) {
      setStopTime(2);
      setAcStartHz(0.1);
      setAcStopHz(100);
    } else {
      setStopTime(0.005);
      setAcStartHz(10);
      setAcStopHz(1_000_000);
    }
  }, [sheetId]);

  const dcResult = useMemo<DcResult | null>(() => {
    if (!simActive || !activeSheet) return null;
    return solveDcOperatingPoint(activeSheet);
  }, [simActive, activeSheet]);

  const tranResult = useMemo<TransientResult | null>(() => {
    if (!simActive || !activeSheet || analysisMode !== 'tran') return null;
    const hasNonlinear = activeSheet.components.some(
      (c) =>
        c.type === 'DIODE' ||
        c.type === 'ZENER_DIODE' ||
        c.type === 'LED' ||
        c.type === 'SCHOTTKY_DIODE' ||
        c.type === 'PHOTODIODE' ||
        c.type === 'BJT_NPN' ||
        c.type === 'BJT_PNP' ||
        c.type === 'MOSFET_N' ||
        c.type === 'MOSFET_P' ||
        c.type === 'OPAMP' ||
        c.type === 'COMPARATOR' ||
        c.type === 'CTRL_SATURATION' ||
        c.type.startsWith('LOGIC_'),
    );
    const win = computeLeftFixedZoomWindow(stopTime, settledTranZoom);
    const steps = computeTransientStepCount(hasNonlinear);
    return solveTransientAnalysis(activeSheet, { stopTime: win.tEnd, steps });
  }, [simActive, activeSheet, analysisMode, stopTime, settledTranZoom]);

  const acResult = useMemo<AcResult | null>(() => {
    if (!simActive || !activeSheet || analysisMode !== 'ac') return null;
    const logMin = Math.log10(Math.max(1e-3, acStartHz));
    const logMax = Math.log10(Math.max(acStartHz * 1.1, acStopHz));
    const effStart = Math.pow(10, logMin + settledAcWin.u0 * (logMax - logMin));
    const effStop = Math.pow(10, logMin + settledAcWin.u1 * (logMax - logMin));
    const spanDecades = Math.max(0.05, Math.log10(effStop / effStart));
    const ppd = Math.min(500, Math.max(120, Math.ceil(240 / spanDecades)));
    return solveAcAnalysis(activeSheet, {
      startHz: effStart,
      stopHz: effStop,
      pointsPerDecade: ppd,
    });
  }, [simActive, activeSheet, analysisMode, acStartHz, acStopHz, settledAcWin]);

  const activeNetlist = dcResult?.netlist ?? null;

  const sweepableSources = useMemo(() => {
    if (!activeNetlist || !activeSheet) return [];
    const compMap = new Map(activeSheet.components.map((c) => [c.id, c]));
    const list: Array<{ id: string; label: string; unit: 'V' | 'A'; priority: number }> = [];
    for (const el of activeNetlist.elements) {
      if ((el.kind === 'vsource' && !el.isAmmeter) || el.kind === 'isource') {
        const comp = compMap.get(el.componentId);
        // Prefer input PORT / independent sources over VCC supply rails as default sweep source
        const priority = comp?.type === 'VCC' ? 1 : 0;
        list.push({
          id: el.componentId,
          label: el.refDes,
          unit: el.kind === 'isource' ? 'A' : 'V',
          priority,
        });
      }
    }
    list.sort((a, b) => a.priority - b.priority);
    return list.map(({ id, label, unit }) => ({ id, label, unit }));
  }, [activeNetlist, activeSheet]);

  const effectiveSweepSourceId = useMemo(() => {
    if (sweepSourceId && sweepableSources.some((s) => s.id === sweepSourceId)) {
      return sweepSourceId;
    }
    return sweepableSources[0]?.id ?? '';
  }, [sweepSourceId, sweepableSources]);

  const sweepResult = useMemo<DcSweepResult | null>(() => {
    if (!simActive || !activeSheet || analysisMode !== 'sweep') return null;
    const effStart = sweepStart + settledSweepWin.u0 * (sweepStop - sweepStart);
    const effStop = sweepStart + settledSweepWin.u1 * (sweepStop - sweepStart);
    return solveDcSweep(activeSheet, {
      sourceId: effectiveSweepSourceId || undefined,
      startValue: effStart,
      stopValue: effStop,
      steps: 400,
    });
  }, [
    simActive,
    activeSheet,
    analysisMode,
    effectiveSweepSourceId,
    sweepStart,
    sweepStop,
    settledSweepWin,
  ]);

  // Auto-seed sensible probes when a sheet is simulated for the first time
  useEffect(() => {
    if (!simActive || !activeSheet || !activeNetlist) return;
    setProbedNodeIdsBySheet((prev) => {
      if (prev[activeSheet.id] && prev[activeSheet.id].length > 0) {
        // Keep only still-valid node IDs
        const filtered = prev[activeSheet.id].filter(
          (nid) => nid > 0 && nid <= activeNetlist.nodeCount,
        );
        if (filtered.length > 0) return prev;
      }
      const seeded: number[] = [];
      // Prefer PORT nodes in probe mode (e.g. V_out), then other named nodes
      for (const comp of activeSheet.components) {
        if (comp.type === 'PORT' && comp.props.sim?.portMode !== 'source') {
          const nid = activeNetlist.pinToNode.get(`${comp.id}:p`);
          if (nid && nid > 0 && !seeded.includes(nid)) seeded.push(nid);
        }
      }
      // Also include a source PORT or primary input node so input vs output comparison is immediate
      for (const comp of activeSheet.components) {
        if (seeded.length >= 2) break;
        if (
          comp.type === 'AC_VOLTAGE' ||
          comp.type === 'PULSE_SOURCE' ||
          comp.type === 'DC_VOLTAGE' ||
          (comp.type === 'PORT' && comp.props.sim?.portMode === 'source')
        ) {
          const pinId = comp.type === 'PORT' ? 'p' : 'pos';
          const nid = activeNetlist.pinToNode.get(`${comp.id}:${pinId}`);
          if (nid && nid > 0 && !seeded.includes(nid)) seeded.push(nid);
        }
      }
      if (seeded.length === 0 && activeNetlist.nodeCount >= 1) {
        seeded.push(1);
        if (activeNetlist.nodeCount >= 2) seeded.push(2);
      }
      return { ...prev, [activeSheet.id]: seeded };
    });
  }, [simActive, activeSheet, activeNetlist]);

  const probes = useMemo<SimProbe[]>(() => {
    if (!activeNetlist || !sheetId) return [];
    const ids = probedNodeIdsBySheet[sheetId] ?? [];
    return ids
      .filter((nid) => nid > 0 && nid <= activeNetlist.nodeCount)
      .map((nid, idx) => ({
        id: `node:${nid}`,
        kind: 'node' as const,
        nodeId: nid,
        label: activeNetlist.nodeLabels[nid] ?? `N${nid}`,
        color: PROBE_COLORS[idx % PROBE_COLORS.length],
      }));
  }, [activeNetlist, sheetId, probedNodeIdsBySheet]);

  const toggleNodeProbe = useCallback(
    (nodeId: number) => {
      if (!sheetId || nodeId <= 0) return;
      setProbedNodeIdsBySheet((prev) => {
        const cur = prev[sheetId] ?? [];
        const exists = cur.includes(nodeId);
        const next = exists ? cur.filter((n) => n !== nodeId) : [...cur, nodeId];
        return { ...prev, [sheetId]: next };
      });
    },
    [sheetId],
  );

  const removeProbe = useCallback(
    (probeId: string) => {
      if (!sheetId) return;
      const m = probeId.match(/^node:(\d+)$/);
      if (!m) return;
      const nid = Number(m[1]);
      setProbedNodeIdsBySheet((prev) => ({
        ...prev,
        [sheetId]: (prev[sheetId] ?? []).filter((n) => n !== nid),
      }));
    },
    [sheetId],
  );

  const clearProbes = useCallback(() => {
    if (!sheetId) return;
    setProbedNodeIdsBySheet((prev) => ({ ...prev, [sheetId]: [] }));
  }, [sheetId]);

  const toggleSimActive = useCallback(() => {
    setSimActive((prev) => {
      const next = !prev;
      if (!next) setProbeToolActive(false);
      return next;
    });
  }, []);

  const overlayData = useMemo<SimOverlayData | null>(() => {
    if (!simActive || !dcResult) return null;
    let maxAbs = 1;
    for (const v of Object.values(dcResult.nodeVoltages)) {
      if (Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v));
    }
    return {
      active: true,
      showVoltageColors,
      showNodeBadges,
      probeToolActive,
      nodeVoltages: dcResult.nodeVoltages,
      wireVoltages: dcResult.wireVoltages,
      nodeLabels: dcResult.netlist.nodeLabels,
      nodePositions: dcResult.netlist.nodePositions,
      wireToNode: dcResult.netlist.wireToNode,
      pinToNode: dcResult.netlist.pinToNode,
      maxAbsVoltage: maxAbs,
      probes,
    };
  }, [simActive, dcResult, showVoltageColors, showNodeBadges, probeToolActive, probes]);

  return {
    simActive,
    setSimActive,
    toggleSimActive,
    analysisMode,
    setAnalysisMode,
    stopTime,
    setStopTime,
    tranZoom,
    setTranZoom,
    acStartHz,
    setAcStartHz,
    acStopHz,
    setAcStopHz,
    acZoomWin,
    setAcZoomWin,
    sweepSourceId: effectiveSweepSourceId,
    setSweepSourceId,
    sweepStart,
    setSweepStart,
    sweepStop,
    setSweepStop,
    sweepZoomWin,
    setSweepZoomWin,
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
    clearProbes,
    dcResult,
    tranResult,
    acResult,
    sweepResult,
    overlayData,
  };
}

export { formatEngineeringValue };
