import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Mouse, Sparkles, Touchpad, ZoomIn, ZoomOut } from 'lucide-react';
import {
  componentsInRect,
  computeTouchPanVelocity,
  computeWheelPanVelocity,
  FloatingWireEndHit,
  FrameCorner,
  FrameHandleHit,
  hitTestComponent,
  hitTestFloatingWireEnd,
  hitTestFrameHandle,
  hitTestPin,
  hitTestWire,
  hitTestWireHandle,
  PanSample,
  PinHit,
  projectPointToSegment,
  screenToWorld,
  stepInertiaVelocity,
  Viewport,
  WheelPanSample,
  WireHandleHit,
  WireHit,
  wiresInRect,
} from '../canvas/hitTest';
import { renderSchematicCanvas } from '../canvas/renderer';
import {
  COMPONENT_CATALOG,
  getComponentBounds,
  getPinWorldSide,
  GRID_SIZE,
  snapToGrid,
  STANDARD_LABELS,
} from '../core/catalog';
import { buildVoltageHeatmapLegend } from '../core/heatmap';
import {
  dragWireSegment,
  dragWireWaypoint,
  inferWireEndOutwardSide,
  routeWire,
  simplifyPolyline,
} from '../core/routing';
import {
  ComponentInstance,
  ComponentType,
  InputMode,
  PinRef,
  PinSide,
  Point,
  ProjectDocument,
  SheetDocument,
  Wire,
} from '../core/types';
import { classifyWheelGesture } from '../core/wheelInput';
import type { SimOverlayData } from '../store/useAnalogSimulation';
import { DragComponentPayload } from './ComponentPalette';
import { ContextMenuState } from './ContextMenu';

interface SchematicCanvasProps {
  project: ProjectDocument;
  sheet: SheetDocument;
  selectedComponentIds: Set<string>;
  selectedWireIds: Set<string>;
  onSelect: (comps: Set<string>, wires: Set<string>) => void;
  onAddComponentAt: (type: ComponentType, x: number, y: number) => void;
  onReplaceComponent: (id: string, type: ComponentType) => void;
  onMoveComponents: (positions: Map<string, Point>, recordHistory: boolean) => void;
  onResizeFrame?: (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    recordHistory: boolean,
  ) => void;
  onAddWire: (
    startPt: Point,
    endPt: Point,
    from?: PinRef,
    to?: PinRef,
    startSide?: PinSide,
    endSide?: PinSide,
    customPoints?: Point[],
  ) => void;
  onExtendFloatingWire: (
    wireId: string,
    end: 'start' | 'end',
    targetPt: Point,
    targetPin?: PinRef,
    targetSide?: PinSide,
    customPoints?: Point[],
    targetFloatingEnd?: { wireId: string; end: 'start' | 'end' },
  ) => void;
  onUpdateWirePoints: (wireId: string, points: Point[], recordHistory: boolean) => void;
  onQuickEditWireLabel: (wire: Wire) => void;
  onOpenContextMenu: (menu: ContextMenuState) => void;
  onChangeInputMode: (mode: InputMode) => void;
  draggingComponent: DragComponentPayload | null;
  dragCursor: { x: number; y: number } | null;
  onDragOverCanvasChange: (over: boolean) => void;
  onDropComplete: () => void;
  viewportRef: React.MutableRefObject<Viewport>;
  fitTrigger: number;
  simOverlay?: SimOverlayData | null;
  onToggleProbeNode?: (nodeId: number) => void;
}

interface WiringSession {
  startPt: Point;
  fromPin?: PinRef;
  startSide?: PinSide;
  extendingWire?: { wireId: string; end: 'start' | 'end' };
  waypoints: Point[];
}

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  project,
  sheet,
  selectedComponentIds,
  selectedWireIds,
  onSelect,
  onAddComponentAt,
  onReplaceComponent,
  onMoveComponents,
  onResizeFrame,
  onAddWire,
  onExtendFloatingWire,
  onUpdateWirePoints,
  onQuickEditWireLabel,
  onOpenContextMenu,
  onChangeInputMode,
  draggingComponent,
  dragCursor,
  onDragOverCanvasChange,
  onDropComplete,
  viewportRef,
  fitTrigger,
  simOverlay,
  onToggleProbeNode,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [vp, setVp] = useState<Viewport>({ x: 60, y: 40, zoom: 1.15 });
  // Authoritative viewport ref (single source of truth; never clobbered by stale React renders)
  const vpStateRef = useRef<Viewport>(vp);
  const pendingVpRef = useRef<Viewport | null>(null);

  const [hoveredPin, setHoveredPin] = useState<PinHit | null>(null);
  const [hoveredFloatingEnd, setHoveredFloatingEnd] = useState<FloatingWireEndHit | null>(null);
  const [hoveredCompId, setHoveredCompId] = useState<string | null>(null);
  const [hoveredWire, setHoveredWire] = useState<WireHit | null>(null);
  const [hoveredWireHandle, setHoveredWireHandle] = useState<WireHandleHit | null>(null);
  const [hoveredFrameHandle, setHoveredFrameHandle] = useState<FrameHandleHit | null>(null);
  const frameResizeRef = useRef<{
    id: string;
    corner: FrameCorner;
    anchorX: number;
    anchorY: number;
    lastX: number;
    lastY: number;
    lastW: number;
    lastH: number;
    moved: boolean;
  } | null>(null);
  const [wiring, setWiring] = useState<WiringSession | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point>({ x: 0, y: 0 });
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(
    null,
  );
  const [spaceDown, setSpaceDown] = useState(false);
  const [touchHoldMode, setTouchHoldMode] = useState<
    'comp-hold' | 'wire-hold' | 'marquee-hold' | 'context-hold' | null
  >(null);
  const [dragGhostWorld, setDragGhostWorld] = useState<Point | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const coordsSpanRef = useRef<HTMLSpanElement>(null);
  const lastCoordsRef = useRef<Point>({ x: 0, y: 0 });
  const updateCoordsDisplay = useCallback((pt: Point) => {
    const rx = Math.round(pt.x);
    const ry = Math.round(pt.y);
    if (lastCoordsRef.current.x === rx && lastCoordsRef.current.y === ry) return;
    lastCoordsRef.current = { x: rx, y: ry };
    if (coordsSpanRef.current) {
      coordsSpanRef.current.textContent = `X: ${rx}, Y: ${ry}`;
    }
  }, []);

  const prevDraggingRef = useRef<DragComponentPayload | null>(null);
  const suppressContextMenuUntilRef = useRef<number>(0);

  useEffect(() => {
    if (prevDraggingRef.current && !draggingComponent) {
      suppressContextMenuUntilRef.current = performance.now() + 450;
    }
    prevDraggingRef.current = draggingComponent;
    if (!draggingComponent) {
      setDragGhostWorld(null);
      setReplaceTargetId(null);
      onDragOverCanvasChange(false);
    }
  }, [draggingComponent, onDragOverCanvasChange]);

  // Track palette touch/desktop drag cursor into canvas ghost & replace-target highlight
  useEffect(() => {
    if (!draggingComponent || !dragCursor) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const inside =
      dragCursor.x >= rect.left &&
      dragCursor.x <= rect.right &&
      dragCursor.y >= rect.top &&
      dragCursor.y <= rect.bottom;
    if (!inside) {
      setDragGhostWorld(null);
      setReplaceTargetId(null);
      onDragOverCanvasChange(false);
      return;
    }
    const wPt = screenToWorld(
      { x: dragCursor.x - rect.left, y: dragCursor.y - rect.top },
      vpStateRef.current,
    );
    const hit = hitTestComponent(wPt, sheet);
    setReplaceTargetId(hit && hit.type !== draggingComponent.type ? hit.id : null);
    setDragGhostWorld(wPt);
    onDragOverCanvasChange(true);
  }, [draggingComponent, dragCursor, sheet, onDragOverCanvasChange]);

  const ghostComponent: ComponentInstance | null = useMemo(() => {
    if (!draggingComponent || !dragGhostWorld) return null;
    const entry = COMPONENT_CATALOG[draggingComponent.type];
    const gs = project.settings.gridSize || GRID_SIZE;
    const x =
      project.settings.routeMode === 'grid'
        ? snapToGrid(dragGhostWorld.x, gs)
        : Math.round(dragGhostWorld.x);
    const y =
      project.settings.routeMode === 'grid'
        ? snapToGrid(dragGhostWorld.y, gs)
        : Math.round(dragGhostWorld.y);
    return {
      id: '__ghost__',
      type: draggingComponent.type,
      x,
      y,
      rotation: 0,
      refDes: entry.refPrefix,
      value: entry.defaultValue,
      props: { ...entry.defaultProps },
    };
  }, [draggingComponent, dragGhostWorld, project.settings.gridSize, project.settings.routeMode]);

  // Compute interactive wiring preview polyline
  const wiringPreview: Point[] | null = useMemo(() => {
    if (!wiring) return null;
    const gs = project.settings.gridSize || GRID_SIZE;
    let targetPt = cursorWorld;
    let endSide: PinSide | undefined;
    let toPin: PinRef | undefined;

    if (hoveredPin) {
      targetPt = hoveredPin.pos;
      endSide = getPinWorldSide(hoveredPin.component, hoveredPin.pin);
      toPin = { componentId: hoveredPin.component.id, pinId: hoveredPin.pin.id };
    } else if (hoveredFloatingEnd) {
      targetPt = hoveredFloatingEnd.pos;
    } else if (hoveredWire && hoveredWire.wire.id !== wiring.extendingWire?.wireId) {
      const segA = hoveredWire.wire.points[hoveredWire.segIndex];
      const segB = hoveredWire.wire.points[hoveredWire.segIndex + 1];
      const proj = projectPointToSegment(cursorWorld, segA, segB);
      targetPt =
        project.settings.routeMode === 'grid'
          ? { x: snapToGrid(proj.x, gs), y: snapToGrid(proj.y, gs) }
          : proj;
    } else if (project.settings.routeMode === 'grid') {
      targetPt = { x: snapToGrid(cursorWorld.x, gs), y: snapToGrid(cursorWorld.y, gs) };
    }

    if (project.settings.routeMode === 'free') {
      return simplifyPolyline([wiring.startPt, ...wiring.waypoints, targetPt]);
    }

    return routeWire(wiring.startPt, targetPt, sheet, {
      startSide: wiring.startSide,
      endSide,
      routeMode: 'grid',
      fromPin: wiring.fromPin,
      toPin,
      ignoreWireId: wiring.extendingWire?.wireId,
      gridSize: gs,
    });
  }, [wiring, cursorWorld, hoveredPin, hoveredFloatingEnd, hoveredWire, project.settings, sheet]);

  // Keep latest render parameters in a ref so ResizeObserver and high-FPS pan/pinch
  // can repaint synchronously BEFORE browser paint (zero 1-frame stretching during sidebar slide!)
  const renderParamsRef = useRef({
    project,
    sheet,
    vp,
    selectedComponentIds,
    selectedWireIds,
    hoveredComponentId: hoveredCompId,
    hoveredPin,
    hoveredWire,
    hoveredWireHandle,
    hoveredFrameHandle,
    hoveredFloatingEnd,
    wiringPreview,
    marquee,
    ghostComponent,
    replaceTargetId,
    simOverlay,
  });
  renderParamsRef.current = {
    project,
    sheet,
    vp: vpStateRef.current,
    selectedComponentIds,
    selectedWireIds,
    hoveredComponentId: hoveredCompId,
    hoveredPin,
    hoveredWire,
    hoveredWireHandle,
    hoveredFrameHandle,
    hoveredFloatingEnd,
    wiringPreview,
    marquee,
    ghostComponent,
    replaceTargetId,
    simOverlay,
  };

  const drawCanvasNow = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.ceil(rect.width));
    const h = Math.max(1, Math.ceil(rect.height));
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);

    // Explicitly lock CSS px size to backing-store size / dpr so CSS NEVER stretches the bitmap
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    } else if (canvas.style.width !== `${w}px` || canvas.style.height !== `${h}px`) {
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderSchematicCanvas(ctx, w, h, {
      ...renderParamsRef.current,
      vp: vpStateRef.current,
    });
  }, []);

  // High-frequency viewport updater: single authoritative ref + rAF React state sync
  const vpRafRef = useRef<number | null>(null);
  const stopInertiaRef = useRef<() => void>(() => {});
  const setVpSynced = useCallback(
    (updater: Viewport | ((prev: Viewport) => Viewport)) => {
      stopInertiaRef.current();
      if (vpRafRef.current !== null) {
        window.cancelAnimationFrame(vpRafRef.current);
        vpRafRef.current = null;
      }
      pendingVpRef.current = null;
      const next = typeof updater === 'function' ? updater(vpStateRef.current) : updater;
      vpStateRef.current = next;
      viewportRef.current = next;
      renderParamsRef.current.vp = next;
      drawCanvasNow();
      setVp(next);
    },
    [drawCanvasNow, viewportRef],
  );

  const scheduleVpUpdate = useCallback(
    (updater: (prev: Viewport) => Viewport) => {
      const base = pendingVpRef.current ?? vpStateRef.current;
      const next = updater(base);
      pendingVpRef.current = next;
      vpStateRef.current = next;
      viewportRef.current = next;
      renderParamsRef.current.vp = next;
      drawCanvasNow();
      if (vpRafRef.current === null) {
        vpRafRef.current = window.requestAnimationFrame(() => {
          vpRafRef.current = null;
          pendingVpRef.current = null;
          setVp(vpStateRef.current);
        });
      }
    },
    [drawCanvasNow, viewportRef],
  );

  useEffect(() => {
    viewportRef.current = vpStateRef.current;
  }, [vp, viewportRef]);

  useEffect(
    () => () => {
      if (vpRafRef.current !== null) window.cancelAnimationFrame(vpRafRef.current);
    },
    [],
  );

  // Synchronous ResizeObserver: repaints before browser paint so sidebar animations never stretch canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      drawCanvasNow();
    });
    obs.observe(el);
    window.addEventListener('resize', drawCanvasNow);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', drawCanvasNow);
    };
  }, [drawCanvasNow]);

  // Main Canvas Render Effect
  useEffect(() => {
    drawCanvasNow();
  }, [
    drawCanvasNow,
    vp,
    project,
    sheet,
    selectedComponentIds,
    selectedWireIds,
    hoveredCompId,
    hoveredPin,
    hoveredWire,
    hoveredWireHandle,
    hoveredFrameHandle,
    hoveredFloatingEnd,
    wiringPreview,
    marquee,
    ghostComponent,
    replaceTargetId,
    simOverlay,
  ]);

  const sheetViewportsRef = useRef<Map<string, Viewport>>(new Map());

  const fitToView = useCallback(() => {
    stopInertiaRef.current();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const w = rect.width || 800;
    const h = rect.height || 600;
    if (sheet.components.length === 0 && sheet.wires.length === 0) {
      setVpSynced({ x: 80, y: 60, zoom: 1.15 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of sheet.components) {
      const b = getComponentBounds(c);
      minX = Math.min(minX, b.x - 24);
      minY = Math.min(minY, b.y - 24);
      maxX = Math.max(maxX, b.x + b.width + 24);
      maxY = Math.max(maxY, b.y + b.height + 24);
    }
    for (const wire of sheet.wires) {
      for (const p of wire.points) {
        minX = Math.min(minX, p.x - 16);
        minY = Math.min(minY, p.y - 16);
        maxX = Math.max(maxX, p.x + 16);
        maxY = Math.max(maxY, p.y + 16);
      }
    }
    const contentW = Math.max(120, maxX - minX);
    const contentH = Math.max(120, maxY - minY);
    const pad = 64;
    const zoom = Math.max(
      0.3,
      Math.min(1.6, Math.min((w - pad * 2) / contentW, (h - pad * 2) / contentH)),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setVpSynced({ x: w / 2 - cx * zoom, y: h / 2 - cy * zoom, zoom });
  }, [sheet, setVpSynced]);

  // Preserve per-sheet zoom/pan across tab switches
  const prevSheetIdRef = useRef<string | null>(null);
  const fitToViewRef = useRef(fitToView);
  fitToViewRef.current = fitToView;

  useEffect(() => {
    if (prevSheetIdRef.current && prevSheetIdRef.current !== sheet.id) {
      sheetViewportsRef.current.set(prevSheetIdRef.current, vpStateRef.current);
      setWiring(null);
    }
    if (prevSheetIdRef.current !== sheet.id) {
      prevSheetIdRef.current = sheet.id;
      const saved = sheetViewportsRef.current.get(sheet.id);
      if (saved) setVpSynced(saved);
      else fitToViewRef.current();
    }
  }, [sheet.id, setVpSynced]);

  const prevFitRef = useRef(fitTrigger);
  useEffect(() => {
    if (fitTrigger !== prevFitRef.current) {
      prevFitRef.current = fitTrigger;
      fitToViewRef.current();
    }
  }, [fitTrigger]);

  // Spacebar pan + Escape cancel wiring
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceDown(true);
      } else if (e.key === 'Escape') {
        setWiring(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Keep latest callbacks/state in ref for native non-passive wheel & touch listeners
  const touchCtxRef = useRef({
    project,
    sheet,
    selectedComponentIds,
    selectedWireIds,
    wiring,
    draggingComponent,
    onSelect,
    onMoveComponents,
    onAddWire,
    onExtendFloatingWire,
    onUpdateWirePoints,
    onOpenContextMenu,
  });
  touchCtxRef.current = {
    project,
    sheet,
    selectedComponentIds,
    selectedWireIds,
    wiring,
    draggingComponent,
    onSelect,
    onMoveComponents,
    onAddWire,
    onExtendFloatingWire,
    onUpdateWirePoints,
    onOpenContextMenu,
  };

  // Unified native wheel (trackpad/mouse adaptive inertia) + full mobile/tablet touch controller
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let wheelSamples: WheelPanSample[] = [];
    let wheelInertiaTimer: number | null = null;
    let inertiaRaf: number | null = null;

    const clearWheelInertia = () => {
      if (wheelInertiaTimer !== null) {
        window.clearTimeout(wheelInertiaTimer);
        wheelInertiaTimer = null;
      }
      wheelSamples = [];
    };

    // Smooth exponential-decay inertia animation for 1-finger touch pan & trackpad glide.
    // Draws directly on each rAF from authoritative `vpStateRef` (avoiding double-rAF / stale React vp oscillation).
    const stopInertia = (sync = true) => {
      if (inertiaRaf !== null) {
        window.cancelAnimationFrame(inertiaRaf);
        inertiaRaf = null;
        if (sync) {
          setVp(vpStateRef.current);
        }
      }
    };
    stopInertiaRef.current = () => {
      clearWheelInertia();
      stopInertia(true);
    };

    const startInertia = (initVx: number, initVy: number) => {
      stopInertia(false);
      if (vpRafRef.current !== null) {
        window.cancelAnimationFrame(vpRafRef.current);
        vpRafRef.current = null;
      }
      pendingVpRef.current = null;

      let vx = initVx;
      let vy = initVy;
      let lastT = performance.now();
      const tick = (now: number) => {
        const dt = now - lastT;
        lastT = now;
        const step = stepInertiaVelocity(vx, vy, dt);
        vx = step.vx;
        vy = step.vy;
        if (Math.abs(step.dx) > 0.01 || Math.abs(step.dy) > 0.01) {
          const prev = vpStateRef.current;
          const next: Viewport = {
            zoom: prev.zoom,
            x: prev.x + step.dx,
            y: prev.y + step.dy,
          };
          vpStateRef.current = next;
          viewportRef.current = next;
          renderParamsRef.current.vp = next;
          drawCanvasNow();
          updateCoordsDisplay(
            screenToWorld({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, next),
          );
        }
        if (step.active) {
          inertiaRaf = window.requestAnimationFrame(tick);
        } else {
          inertiaRaf = null;
          setVp(vpStateRef.current);
        }
      };
      inertiaRaf = window.requestAnimationFrame(tick);
    };

    let lastTrackpadTs = -Infinity;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopInertia(false);
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const mode = touchCtxRef.current.project.settings.inputMode;
      const now = performance.now();

      const gesture = classifyWheelGesture({
        mode,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        now,
        lastTrackpadTs,
      });
      lastTrackpadTs = gesture.nextLastTrackpadTs;

      if (gesture.action === 'zoom') {
        clearWheelInertia();
        const factor = gesture.zoomFactor ?? 1;
        scheduleVpUpdate((cur) => {
          const nextZoom = Math.max(0.2, Math.min(4.5, cur.zoom * factor));
          const ratio = nextZoom / cur.zoom;
          return {
            x: sx - (sx - cur.x) * ratio,
            y: sy - (sy - cur.y) * ratio,
            zoom: nextZoom,
          };
        });
      } else {
        const dx = gesture.panDx ?? 0;
        const dy = gesture.panDy ?? 0;
        wheelSamples.push({ dx, dy, t: now });
        if (wheelSamples.length > 10) wheelSamples.shift();
        scheduleVpUpdate((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));

        if (wheelInertiaTimer !== null) window.clearTimeout(wheelInertiaTimer);
        wheelInertiaTimer = window.setTimeout(() => {
          const vel = computeWheelPanVelocity(wheelSamples, performance.now());
          wheelSamples = [];
          if (Math.hypot(vel.x, vel.y) > 0.05) startInertia(vel.x, vel.y);
        }, 42);
      }
    };

    // Prevent Safari pinch page-zoom gestures inside canvas
    const onGesture = (e: Event) => {
      e.preventDefault();
    };

    const recordPanSample = (samples: PanSample[], x: number, y: number, now: number) => {
      samples.push({ x, y, t: now });
      while (samples.length > 8 || (samples.length > 2 && now - samples[0].t > 100)) {
        samples.shift();
      }
    };

    let pinchState: { dist: number; cx: number; cy: number } | null = null;
    let singleTouch: {
      mode: 'pending' | 'pan' | 'drag-comp' | 'drag-wire' | 'marquee-hold' | 'marquee';
      startClientX: number;
      startClientY: number;
      lastClientX: number;
      lastClientY: number;
      startWorld: Point;
      marqueeEndWorld?: Point;
      pinHit: PinHit | null;
      floatHit: FloatingWireEndHit | null;
      handleHit: WireHandleHit | null;
      compHit: ComponentInstance | null;
      wireHit: WireHit | null;
      compStartPos: Map<string, Point>;
      movedComp: boolean;
      lastCompSig: string;
      wireDragKind?: 'vertex' | 'segment';
      wireId?: string;
      wireOrigPoints?: Point[];
      wireTargetIndex?: number;
      wireLastPoints?: Point[];
      wireLastSig?: string;
      movedWire: boolean;
      wireFromLongPress: boolean;
      panSamples: PanSample[];
      holdTimer: number | null;
    } | null = null;

    const clearSingleHoldTimer = () => {
      if (singleTouch?.holdTimer !== null && singleTouch?.holdTimer !== undefined) {
        window.clearTimeout(singleTouch.holdTimer);
        singleTouch.holdTimer = null;
      }
    };

    const cancelSingleTouch = () => {
      clearSingleHoldTimer();
      if (singleTouch && singleTouch.mode !== 'pending' && singleTouch.mode !== 'pan') {
        setTouchHoldMode(null);
        setHoveredWireHandle(null);
        setMarquee(null);
      }
      singleTouch = null;
    };

    const clientToWorld = (clientX: number, clientY: number): Point => {
      const rect = canvas.getBoundingClientRect();
      return screenToWorld({ x: clientX - rect.left, y: clientY - rect.top }, vpStateRef.current);
    };

    const initialTouchPreviewPt = (
      startPt: Point,
      side: PinSide | undefined,
      gs: number,
    ): Point => {
      const dist = (gs || GRID_SIZE) * 5;
      switch (side) {
        case 'left':
          return { x: startPt.x - dist, y: startPt.y };
        case 'top':
          return { x: startPt.x, y: startPt.y - dist };
        case 'bottom':
          return { x: startPt.x, y: startPt.y + dist };
        case 'right':
        default:
          return { x: startPt.x + dist, y: startPt.y };
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (touchCtxRef.current.draggingComponent) {
        cancelSingleTouch();
        return;
      }
      e.preventDefault();
      clearWheelInertia();
      stopInertia(false);

      if (e.touches.length === 2) {
        cancelSingleTouch();
        const [t1, t2] = [e.touches[0], e.touches[1]];
        pinchState = {
          dist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY),
          cx: (t1.clientX + t2.clientX) / 2,
          cy: (t1.clientY + t2.clientY) / 2,
        };
        return;
      }

      if (e.touches.length === 1) {
        pinchState = null;
        const t = e.touches[0];
        const ctx = touchCtxRef.current;
        const curZoom = vpStateRef.current.zoom;
        const worldPt = clientToWorld(t.clientX, t.clientY);
        updateCoordsDisplay(worldPt);

        const pinHit = hitTestPin(worldPt, ctx.sheet, 18 / curZoom);
        const floatHit = !pinHit ? hitTestFloatingWireEnd(worldPt, ctx.sheet, 18 / curZoom) : null;
        const handleHit =
          !ctx.wiring && !pinHit && !floatHit
            ? hitTestWireHandle(worldPt, ctx.sheet, ctx.selectedWireIds, 22 / curZoom)
            : null;
        const compHit =
          !pinHit && !floatHit && !handleHit ? hitTestComponent(worldPt, ctx.sheet) : null;
        const wireHit =
          !pinHit && !floatHit && !handleHit && !compHit
            ? hitTestWire(worldPt, ctx.sheet, 14 / curZoom)
            : null;

        // Touching a visible handle on a selected wire drags immediately
        if (handleHit) {
          setHoveredWireHandle(handleHit);
          singleTouch = {
            mode: 'drag-wire',
            startClientX: t.clientX,
            startClientY: t.clientY,
            lastClientX: t.clientX,
            lastClientY: t.clientY,
            startWorld: worldPt,
            pinHit: null,
            floatHit: null,
            handleHit,
            compHit: null,
            wireHit: null,
            compStartPos: new Map(),
            movedComp: false,
            lastCompSig: '',
            wireDragKind: handleHit.kind,
            wireId: handleHit.wire.id,
            wireOrigPoints: handleHit.wire.points.map((p) => ({ x: p.x, y: p.y })),
            wireTargetIndex: handleHit.index,
            movedWire: false,
            wireFromLongPress: false,
            panSamples: [],
            holdTimer: null,
          };
          return;
        }

        const st = {
          mode: 'pending' as
            | 'pending'
            | 'pan'
            | 'drag-comp'
            | 'drag-wire'
            | 'marquee-hold'
            | 'marquee',
          startClientX: t.clientX,
          startClientY: t.clientY,
          lastClientX: t.clientX,
          lastClientY: t.clientY,
          startWorld: worldPt,
          marqueeEndWorld: undefined as Point | undefined,
          pinHit,
          floatHit,
          handleHit: null as WireHandleHit | null,
          compHit,
          wireHit,
          compStartPos: new Map<string, Point>(),
          movedComp: false,
          lastCompSig: '',
          wireDragKind: undefined as 'vertex' | 'segment' | undefined,
          wireId: undefined as string | undefined,
          wireOrigPoints: undefined as Point[] | undefined,
          wireTargetIndex: undefined as number | undefined,
          wireLastPoints: undefined as Point[] | undefined,
          wireLastSig: undefined as string | undefined,
          movedWire: false,
          wireFromLongPress: false,
          panSamples: [{ x: t.clientX, y: t.clientY, t: performance.now() }],
          holdTimer: null as number | null,
        };
        singleTouch = st;

        // Long-press: 300ms on component/wire -> drag or context menu; 500ms on empty -> marquee or context menu
        if (!ctx.wiring && !pinHit && !floatHit) {
          const isEmpty = !compHit && !wireHit;
          st.holdTimer = window.setTimeout(
            () => {
              if (
                singleTouch !== st ||
                st.mode !== 'pending' ||
                touchCtxRef.current.draggingComponent ||
                performance.now() < suppressContextMenuUntilRef.current
              ) {
                return;
              }
              st.holdTimer = null;
              const cur = touchCtxRef.current;
              if (compHit) {
                st.mode = 'drag-comp';
                const nextSel = cur.selectedComponentIds.has(compHit.id)
                  ? new Set(cur.selectedComponentIds)
                  : new Set([compHit.id]);
                cur.onSelect(nextSel, new Set());
                st.compStartPos = new Map();
                for (const c of cur.sheet.components) {
                  if (nextSel.has(c.id)) st.compStartPos.set(c.id, { x: c.x, y: c.y });
                }
                setTouchHoldMode('comp-hold');
              } else if (wireHit) {
                st.mode = 'drag-wire';
                st.wireFromLongPress = true;
                st.wireDragKind = 'segment';
                st.wireId = wireHit.wire.id;
                st.wireOrigPoints = wireHit.wire.points.map((p) => ({ x: p.x, y: p.y }));
                st.wireTargetIndex = wireHit.segIndex;
                if (!cur.selectedWireIds.has(wireHit.wire.id)) {
                  cur.onSelect(new Set(), new Set([wireHit.wire.id]));
                }
                setTouchHoldMode('wire-hold');
              } else if (isEmpty) {
                st.mode = 'marquee-hold';
                st.marqueeEndWorld = st.startWorld;
                setTouchHoldMode('marquee-hold');
              }
              try {
                navigator.vibrate?.(18);
              } catch {
                // ignore unsupported vibrate
              }
            },
            isEmpty ? 500 : 300,
          );
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchState) {
        e.preventDefault();
        const [t1, t2] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const cx = (t1.clientX + t2.clientX) / 2;
        const cy = (t1.clientY + t2.clientY) / 2;
        const panDx = cx - pinchState.cx;
        const panDy = cy - pinchState.cy;
        const factor = pinchState.dist > 1 ? dist / pinchState.dist : 1;
        const rect = canvas.getBoundingClientRect();
        const sx = cx - rect.left;
        const sy = cy - rect.top;
        scheduleVpUpdate((prev) => {
          const movedX = prev.x + panDx;
          const movedY = prev.y + panDy;
          const newZoom = Math.max(0.2, Math.min(4.5, prev.zoom * factor));
          const wx = (sx - movedX) / prev.zoom;
          const wy = (sy - movedY) / prev.zoom;
          return { zoom: newZoom, x: sx - wx * newZoom, y: sy - wy * newZoom };
        });
        updateCoordsDisplay(
          screenToWorld({ x: rect.width / 2, y: rect.height / 2 }, vpStateRef.current),
        );
        pinchState = { dist, cx, cy };
        return;
      }

      if (e.touches.length === 1 && singleTouch) {
        e.preventDefault();
        const t = e.touches[0];
        const dxTotal = t.clientX - singleTouch.startClientX;
        const dyTotal = t.clientY - singleTouch.startClientY;

        if (singleTouch.mode === 'pending') {
          if (Math.hypot(dxTotal, dyTotal) > 8) {
            clearSingleHoldTimer();
            singleTouch.mode = 'pan';
          }
        }

        if (singleTouch.mode === 'marquee-hold' && Math.hypot(dxTotal, dyTotal) > 6) {
          singleTouch.mode = 'marquee';
        }

        if (singleTouch.mode === 'marquee') {
          const worldPt = clientToWorld(t.clientX, t.clientY);
          updateCoordsDisplay(worldPt);
          singleTouch.marqueeEndWorld = worldPt;
          setMarquee({
            x1: singleTouch.startWorld.x,
            y1: singleTouch.startWorld.y,
            x2: worldPt.x,
            y2: worldPt.y,
          });
        } else if (singleTouch.mode === 'pan') {
          const stepDx = t.clientX - singleTouch.lastClientX;
          const stepDy = t.clientY - singleTouch.lastClientY;
          recordPanSample(singleTouch.panSamples, t.clientX, t.clientY, performance.now());
          if (stepDx !== 0 || stepDy !== 0) {
            scheduleVpUpdate((prev) => ({ ...prev, x: prev.x + stepDx, y: prev.y + stepDy }));
            updateCoordsDisplay(
              screenToWorld(
                { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 },
                vpStateRef.current,
              ),
            );
          }
        } else if (singleTouch.mode === 'drag-comp') {
          const cur = touchCtxRef.current;
          const worldPt = clientToWorld(t.clientX, t.clientY);
          updateCoordsDisplay(worldPt);
          const dx = worldPt.x - singleTouch.startWorld.x;
          const dy = worldPt.y - singleTouch.startWorld.y;
          const gs = cur.project.settings.gridSize || GRID_SIZE;
          const snap = cur.project.settings.routeMode === 'grid';
          const positions = new Map<string, Point>();
          let sig = '';
          for (const [cid, orig] of singleTouch.compStartPos.entries()) {
            const nx = snap ? snapToGrid(orig.x + dx, gs) : Math.round(orig.x + dx);
            const ny = snap ? snapToGrid(orig.y + dy, gs) : Math.round(orig.y + dy);
            positions.set(cid, { x: nx, y: ny });
            sig += `${cid}:${nx},${ny};`;
          }
          if (sig !== singleTouch.lastCompSig && positions.size > 0) {
            singleTouch.lastCompSig = sig;
            cur.onMoveComponents(positions, !singleTouch.movedComp);
            singleTouch.movedComp = true;
          }
        } else if (singleTouch.mode === 'drag-wire') {
          const cur = touchCtxRef.current;
          const worldPt = clientToWorld(t.clientX, t.clientY);
          updateCoordsDisplay(worldPt);
          if (
            Math.hypot(dxTotal, dyTotal) > 3 &&
            singleTouch.wireId &&
            singleTouch.wireOrigPoints &&
            singleTouch.wireTargetIndex !== undefined
          ) {
            const gs = cur.project.settings.gridSize || GRID_SIZE;
            const mode = cur.project.settings.routeMode;
            const nextPts =
              singleTouch.wireDragKind === 'vertex'
                ? dragWireWaypoint(
                    singleTouch.wireOrigPoints,
                    singleTouch.wireTargetIndex,
                    worldPt,
                    mode,
                    gs,
                  )
                : dragWireSegment(
                    singleTouch.wireOrigPoints,
                    singleTouch.wireTargetIndex,
                    worldPt,
                    mode,
                    gs,
                  );
            const sig = nextPts.map((p) => `${p.x},${p.y}`).join(';');
            if (sig !== singleTouch.wireLastSig) {
              const firstMove = !singleTouch.movedWire;
              singleTouch.wireLastSig = sig;
              singleTouch.wireLastPoints = nextPts;
              singleTouch.movedWire = true;
              cur.onUpdateWirePoints(singleTouch.wireId, nextPts, firstMove);
            }
          }
        }

        singleTouch.lastClientX = t.clientX;
        singleTouch.lastClientY = t.clientY;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchState && e.touches.length === 1) {
        // Transition smoothly from 2-finger pinch to 1-finger pan without jumping
        pinchState = null;
        const rem = e.touches[0];
        singleTouch = {
          mode: 'pan',
          startClientX: rem.clientX,
          startClientY: rem.clientY,
          lastClientX: rem.clientX,
          lastClientY: rem.clientY,
          startWorld: clientToWorld(rem.clientX, rem.clientY),
          pinHit: null,
          floatHit: null,
          handleHit: null,
          compHit: null,
          wireHit: null,
          compStartPos: new Map(),
          movedComp: false,
          lastCompSig: '',
          movedWire: false,
          wireFromLongPress: false,
          panSamples: [{ x: rem.clientX, y: rem.clientY, t: performance.now() }],
          holdTimer: null,
        };
        return;
      }

      if (e.touches.length < 2) pinchState = null;
      if (e.touches.length > 0) return;

      const st = singleTouch;
      if (!st) return;
      clearSingleHoldTimer();
      singleTouch = null;
      const cur = touchCtxRef.current;

      if (st.mode === 'pan') {
        const vel = computeTouchPanVelocity(st.panSamples, performance.now());
        if (vel.x !== 0 || vel.y !== 0) startInertia(vel.x, vel.y);
        return;
      }

      if (st.mode === 'drag-comp') {
        setTouchHoldMode(null);
        if (!st.movedComp && st.compHit) {
          cur.onOpenContextMenu({
            x: st.startClientX,
            y: st.startClientY,
            target: { kind: 'component', component: st.compHit },
          });
        }
        return;
      }

      if (st.mode === 'drag-wire') {
        setTouchHoldMode(null);
        setHoveredWireHandle(null);
        if (st.movedWire && st.wireId && st.wireLastPoints) {
          cur.onUpdateWirePoints(st.wireId, simplifyPolyline(st.wireLastPoints), false);
        } else if (!st.movedWire && st.wireFromLongPress && st.wireHit) {
          cur.onOpenContextMenu({
            x: st.startClientX,
            y: st.startClientY,
            target: { kind: 'wire', wire: st.wireHit.wire },
          });
        }
        return;
      }

      if (st.mode === 'marquee') {
        setTouchHoldMode(null);
        setMarquee(null);
        const endW = st.marqueeEndWorld ?? st.startWorld;
        const rect = { x1: st.startWorld.x, y1: st.startWorld.y, x2: endW.x, y2: endW.y };
        cur.onSelect(
          new Set(componentsInRect(rect, cur.sheet)),
          new Set(wiresInRect(rect, cur.sheet)),
        );
        return;
      }

      if (st.mode === 'marquee-hold') {
        setTouchHoldMode(null);
        cur.onOpenContextMenu({
          x: st.startClientX,
          y: st.startClientY,
          target: { kind: 'canvas' },
        });
        return;
      }

      if (st.mode !== 'pending') return;

      // --- Quick single-finger TAP handling ---
      if (st.pinHit) {
        const pinHit = st.pinHit;
        const pinSide = getPinWorldSide(pinHit.component, pinHit.pin);
        const pinRef: PinRef = { componentId: pinHit.component.id, pinId: pinHit.pin.id };
        if (!cur.wiring) {
          const previewEnd = initialTouchPreviewPt(
            pinHit.pos,
            pinSide,
            cur.project.settings.gridSize,
          );
          setHoveredPin(null);
          setHoveredFloatingEnd(null);
          setHoveredWire(null);
          setCursorWorld(previewEnd);
          setWiring({ startPt: pinHit.pos, fromPin: pinRef, startSide: pinSide, waypoints: [] });
        } else if (cur.wiring.extendingWire) {
          cur.onExtendFloatingWire(
            cur.wiring.extendingWire.wireId,
            cur.wiring.extendingWire.end,
            pinHit.pos,
            pinRef,
            pinSide,
            cur.project.settings.routeMode === 'free'
              ? simplifyPolyline([cur.wiring.startPt, ...cur.wiring.waypoints, pinHit.pos])
              : undefined,
          );
          setWiring(null);
        } else {
          const samePin =
            cur.wiring.fromPin &&
            cur.wiring.fromPin.componentId === pinRef.componentId &&
            cur.wiring.fromPin.pinId === pinRef.pinId;
          if (!samePin) {
            cur.onAddWire(
              cur.wiring.startPt,
              pinHit.pos,
              cur.wiring.fromPin,
              pinRef,
              cur.wiring.startSide,
              pinSide,
              cur.project.settings.routeMode === 'free'
                ? simplifyPolyline([cur.wiring.startPt, ...cur.wiring.waypoints, pinHit.pos])
                : undefined,
            );
          }
          setWiring(null);
        }
        return;
      }

      if (st.floatHit) {
        const floatHit = st.floatHit;
        const startSide = inferWireEndOutwardSide(floatHit.wire.points, floatHit.end);
        if (!cur.wiring) {
          setCursorWorld(
            initialTouchPreviewPt(floatHit.pos, startSide, cur.project.settings.gridSize),
          );
          setWiring({
            startPt: floatHit.pos,
            startSide,
            extendingWire: { wireId: floatHit.wire.id, end: floatHit.end },
            waypoints: [],
          });
        } else if (cur.wiring.extendingWire) {
          cur.onExtendFloatingWire(
            cur.wiring.extendingWire.wireId,
            cur.wiring.extendingWire.end,
            floatHit.pos,
            undefined,
            startSide,
            undefined,
            { wireId: floatHit.wire.id, end: floatHit.end },
          );
          setWiring(null);
        } else {
          cur.onExtendFloatingWire(
            floatHit.wire.id,
            floatHit.end,
            cur.wiring.startPt,
            cur.wiring.fromPin,
            cur.wiring.startSide,
          );
          setWiring(null);
        }
        return;
      }

      if (cur.wiring) {
        if (st.wireHit && st.wireHit.wire.id !== cur.wiring.extendingWire?.wireId) {
          const a = st.wireHit.wire.points[st.wireHit.segIndex];
          const b = st.wireHit.wire.points[st.wireHit.segIndex + 1];
          const proj = projectPointToSegment(st.startWorld, a, b);
          const gs = cur.project.settings.gridSize || GRID_SIZE;
          const snapPt =
            cur.project.settings.routeMode === 'grid'
              ? { x: snapToGrid(proj.x, gs), y: snapToGrid(proj.y, gs) }
              : proj;
          if (cur.wiring.extendingWire) {
            cur.onExtendFloatingWire(
              cur.wiring.extendingWire.wireId,
              cur.wiring.extendingWire.end,
              snapPt,
            );
          } else {
            cur.onAddWire(
              cur.wiring.startPt,
              snapPt,
              cur.wiring.fromPin,
              undefined,
              cur.wiring.startSide,
            );
          }
          setWiring(null);
          return;
        }
        if (cur.project.settings.routeMode === 'free') {
          setCursorWorld(st.startWorld);
          setWiring((prev) =>
            prev ? { ...prev, waypoints: [...prev.waypoints, st.startWorld] } : null,
          );
        } else {
          setWiring(null);
        }
        return;
      }

      if (st.compHit) {
        cur.onSelect(new Set([st.compHit.id]), new Set());
        return;
      }

      if (st.wireHit) {
        cur.onSelect(new Set(), new Set([st.wireHit.wire.id]));
        return;
      }

      cur.onSelect(new Set(), new Set());
    };

    const onTouchCancel = () => {
      pinchState = null;
      stopInertia(false);
      cancelSingleTouch();
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('gesturestart', onGesture, { passive: false });
    canvas.addEventListener('gesturechange', onGesture, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchCancel);

    return () => {
      clearWheelInertia();
      stopInertia(false);
      stopInertiaRef.current = () => {};
      cancelSingleTouch();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('gesturestart', onGesture);
      canvas.removeEventListener('gesturechange', onGesture);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [scheduleVpUpdate, drawCanvasNow, viewportRef, updateCoordsDisplay]);

  // Mouse interaction refs
  const panDragRef = useRef<{ startScreen: Point; startVp: Viewport } | null>(null);
  const compDragRef = useRef<{
    startWorld: Point;
    origPositions: Map<string, Point>;
    moved: boolean;
  } | null>(null);
  const wireDragRef = useRef<{
    wireId: string;
    kind: 'vertex' | 'segment';
    index: number;
    origPoints: Point[];
    moved: boolean;
  } | null>(null);
  const marqueeRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const getLocalScreenPt = (clientX: number, clientY: number): Point => {
    const rect = containerRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    stopInertiaRef.current();
    const screenPt = getLocalScreenPt(e.clientX, e.clientY);
    const curVp = vpStateRef.current;
    const worldPt = screenToWorld(screenPt, curVp);

    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      panDragRef.current = { startScreen: screenPt, startVp: { ...curVp } };
      return;
    }

    if (e.button !== 0) return;

    // Simulation click-to-probe mode: clicking a pin, wire, or PORT toggles its voltage probe
    if (simOverlay?.active && simOverlay.probeToolActive && onToggleProbeNode) {
      const tol = 11 / Math.sqrt(curVp.zoom);
      const pHit = hitTestPin(worldPt, sheet, tol);
      if (pHit) {
        const nid = simOverlay.pinToNode.get(`${pHit.component.id}:${pHit.pin.id}`);
        if (nid && nid > 0) {
          onToggleProbeNode(nid);
          return;
        }
      }
      const wHit = hitTestWire(worldPt, sheet, 8 / Math.sqrt(curVp.zoom));
      if (wHit) {
        const nid = simOverlay.wireToNode.get(wHit.wire.id);
        if (nid && nid > 0) {
          onToggleProbeNode(nid);
          return;
        }
      }
      const cHit = hitTestComponent(worldPt, sheet);
      if (
        cHit &&
        (cHit.type === 'PORT' || cHit.type === 'TEST_POINT' || cHit.type === 'NET_LABEL')
      ) {
        const nid = simOverlay.pinToNode.get(`${cHit.id}:p`);
        if (nid && nid > 0) {
          onToggleProbeNode(nid);
          return;
        }
      }
      return;
    }

    const gs = project.settings.gridSize || GRID_SIZE;
    const pinHit = hitTestPin(worldPt, sheet, 11 / Math.sqrt(curVp.zoom));
    const floatHit = !pinHit
      ? hitTestFloatingWireEnd(worldPt, sheet, 11 / Math.sqrt(curVp.zoom))
      : null;

    if (wiring) {
      if (pinHit) {
        const toPin: PinRef = { componentId: pinHit.component.id, pinId: pinHit.pin.id };
        const endSide = getPinWorldSide(pinHit.component, pinHit.pin);
        if (wiring.extendingWire) {
          onExtendFloatingWire(
            wiring.extendingWire.wireId,
            wiring.extendingWire.end,
            pinHit.pos,
            toPin,
            endSide,
            project.settings.routeMode === 'free' ? [...wiring.waypoints, pinHit.pos] : undefined,
          );
        } else {
          onAddWire(
            wiring.startPt,
            pinHit.pos,
            wiring.fromPin,
            toPin,
            wiring.startSide,
            endSide,
            project.settings.routeMode === 'free'
              ? [wiring.startPt, ...wiring.waypoints, pinHit.pos]
              : undefined,
          );
        }
        setWiring(null);
        return;
      }

      if (floatHit) {
        if (wiring.extendingWire) {
          onExtendFloatingWire(
            wiring.extendingWire.wireId,
            wiring.extendingWire.end,
            floatHit.pos,
            undefined,
            undefined,
            project.settings.routeMode === 'free'
              ? [wiring.startPt, ...wiring.waypoints, floatHit.pos]
              : undefined,
            { wireId: floatHit.wire.id, end: floatHit.end },
          );
        } else {
          onExtendFloatingWire(
            floatHit.wire.id,
            floatHit.end,
            wiring.startPt,
            wiring.fromPin,
            wiring.startSide,
          );
        }
        setWiring(null);
        return;
      }

      const wireHit = hitTestWire(worldPt, sheet, 8 / Math.sqrt(curVp.zoom));
      if (wireHit && wireHit.wire.id !== wiring.extendingWire?.wireId) {
        const segA = wireHit.wire.points[wireHit.segIndex];
        const segB = wireHit.wire.points[wireHit.segIndex + 1];
        const proj = projectPointToSegment(worldPt, segA, segB);
        const target =
          project.settings.routeMode === 'grid'
            ? { x: snapToGrid(proj.x, gs), y: snapToGrid(proj.y, gs) }
            : proj;
        if (wiring.extendingWire) {
          onExtendFloatingWire(wiring.extendingWire.wireId, wiring.extendingWire.end, target);
        } else {
          onAddWire(
            wiring.startPt,
            target,
            wiring.fromPin,
            undefined,
            wiring.startSide,
            undefined,
            project.settings.routeMode === 'free'
              ? [wiring.startPt, ...wiring.waypoints, target]
              : undefined,
          );
        }
        setWiring(null);
        return;
      }

      if (project.settings.routeMode === 'free') {
        setWiring({ ...wiring, waypoints: [...wiring.waypoints, worldPt] });
        return;
      }

      const snapEnd = { x: snapToGrid(worldPt.x, gs), y: snapToGrid(worldPt.y, gs) };
      if (wiring.extendingWire) {
        onExtendFloatingWire(wiring.extendingWire.wireId, wiring.extendingWire.end, snapEnd);
      } else {
        onAddWire(wiring.startPt, snapEnd, wiring.fromPin, undefined, wiring.startSide);
      }
      setWiring(null);
      return;
    }

    if (pinHit) {
      setWiring({
        startPt: pinHit.pos,
        fromPin: { componentId: pinHit.component.id, pinId: pinHit.pin.id },
        startSide: getPinWorldSide(pinHit.component, pinHit.pin),
        waypoints: [],
      });
      return;
    }

    if (floatHit) {
      setWiring({
        startPt: floatHit.pos,
        startSide: inferWireEndOutwardSide(floatHit.wire.points, floatHit.end),
        extendingWire: { wireId: floatHit.wire.id, end: floatHit.end },
        waypoints: [],
      });
      return;
    }

    const frameHandleHit = hitTestFrameHandle(
      worldPt,
      sheet,
      selectedComponentIds,
      9 / Math.sqrt(curVp.zoom),
    );
    if (frameHandleHit && onResizeFrame) {
      const b = getComponentBounds(frameHandleHit.component);
      const isLeft = frameHandleHit.corner === 'nw' || frameHandleHit.corner === 'sw';
      const isTop = frameHandleHit.corner === 'nw' || frameHandleHit.corner === 'ne';
      frameResizeRef.current = {
        id: frameHandleHit.component.id,
        corner: frameHandleHit.corner,
        anchorX: isLeft ? b.x + b.width : b.x,
        anchorY: isTop ? b.y + b.height : b.y,
        lastX: frameHandleHit.component.x,
        lastY: frameHandleHit.component.y,
        lastW: b.width,
        lastH: b.height,
        moved: false,
      };
      return;
    }

    const handleHit = hitTestWireHandle(worldPt, sheet, selectedWireIds, 9 / Math.sqrt(curVp.zoom));
    if (handleHit) {
      wireDragRef.current = {
        wireId: handleHit.wire.id,
        kind: handleHit.kind,
        index: handleHit.index,
        origPoints: handleHit.wire.points.map((p) => ({ ...p })),
        moved: false,
      };
      return;
    }

    const compHit = hitTestComponent(worldPt, sheet);
    if (compHit) {
      let nextComps = new Set(selectedComponentIds);
      let nextWires = e.shiftKey ? new Set(selectedWireIds) : new Set<string>();
      if (e.shiftKey) {
        if (nextComps.has(compHit.id)) nextComps.delete(compHit.id);
        else nextComps.add(compHit.id);
      } else if (!nextComps.has(compHit.id)) {
        nextComps = new Set([compHit.id]);
        nextWires = new Set();
      }
      onSelect(nextComps, nextWires);

      const origPositions = new Map<string, Point>();
      for (const c of sheet.components) {
        if (nextComps.has(c.id)) origPositions.set(c.id, { x: c.x, y: c.y });
      }
      compDragRef.current = { startWorld: worldPt, origPositions, moved: false };
      return;
    }

    const wireHit = hitTestWire(worldPt, sheet, 7 / Math.sqrt(curVp.zoom));
    if (wireHit) {
      const nextComps = e.shiftKey ? new Set(selectedComponentIds) : new Set<string>();
      const nextWires = e.shiftKey ? new Set(selectedWireIds) : new Set<string>();
      if (e.shiftKey && nextWires.has(wireHit.wire.id)) nextWires.delete(wireHit.wire.id);
      else nextWires.add(wireHit.wire.id);
      onSelect(nextComps, nextWires);

      wireDragRef.current = {
        wireId: wireHit.wire.id,
        kind: 'segment',
        index: wireHit.segIndex,
        origPoints: wireHit.wire.points.map((p) => ({ ...p })),
        moved: false,
      };
      return;
    }

    if (!e.shiftKey) onSelect(new Set(), new Set());
    marqueeRef.current = { x1: worldPt.x, y1: worldPt.y, x2: worldPt.x, y2: worldPt.y };
    setMarquee(marqueeRef.current);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const screenPt = getLocalScreenPt(e.clientX, e.clientY);
    const curVp = vpStateRef.current;
    const worldPt = screenToWorld(screenPt, curVp);
    setCursorWorld(worldPt);
    updateCoordsDisplay(worldPt);

    if (panDragRef.current) {
      const dx = screenPt.x - panDragRef.current.startScreen.x;
      const dy = screenPt.y - panDragRef.current.startScreen.y;
      const startVp = panDragRef.current.startVp;
      scheduleVpUpdate(() => ({ ...startVp, x: startVp.x + dx, y: startVp.y + dy }));
      return;
    }

    if (frameResizeRef.current && onResizeFrame) {
      const fr = frameResizeRef.current;
      const gs = project.settings.gridSize || GRID_SIZE;
      const step = project.settings.routeMode === 'grid' ? gs : 10;
      const sx = Math.round(worldPt.x / step) * step;
      const sy = Math.round(worldPt.y / step) * step;
      const isLeft = fr.corner === 'nw' || fr.corner === 'sw';
      const isTop = fr.corner === 'nw' || fr.corner === 'ne';
      const x1 = isLeft ? Math.min(sx, fr.anchorX - 60) : fr.anchorX;
      const x2 = isLeft ? fr.anchorX : Math.max(sx, fr.anchorX + 60);
      const y1 = isTop ? Math.min(sy, fr.anchorY - 40) : fr.anchorY;
      const y2 = isTop ? fr.anchorY : Math.max(sy, fr.anchorY + 40);
      const nextW = Math.max(60, Math.min(2000, x2 - x1));
      const nextH = Math.max(40, Math.min(1600, y2 - y1));
      const nextX = (x1 + x2) / 2;
      const nextY = (y1 + y2) / 2;
      fr.lastX = nextX;
      fr.lastY = nextY;
      fr.lastW = nextW;
      fr.lastH = nextH;
      fr.moved = true;
      onResizeFrame(fr.id, nextX, nextY, nextW, nextH, false);
      return;
    }

    if (compDragRef.current) {
      const dx = worldPt.x - compDragRef.current.startWorld.x;
      const dy = worldPt.y - compDragRef.current.startWorld.y;
      if (Math.hypot(dx, dy) > 2) compDragRef.current.moved = true;
      if (compDragRef.current.moved) {
        const gs = project.settings.gridSize || GRID_SIZE;
        const snap = project.settings.routeMode === 'grid';
        const nextPos = new Map<string, Point>();
        for (const [id, orig] of compDragRef.current.origPositions.entries()) {
          nextPos.set(id, {
            x: snap ? snapToGrid(orig.x + dx, gs) : Math.round(orig.x + dx),
            y: snap ? snapToGrid(orig.y + dy, gs) : Math.round(orig.y + dy),
          });
        }
        onMoveComponents(nextPos, false);
      }
      return;
    }

    if (wireDragRef.current) {
      const drag = wireDragRef.current;
      const gs = project.settings.gridSize || GRID_SIZE;
      const nextPts =
        drag.kind === 'vertex'
          ? dragWireWaypoint(drag.origPoints, drag.index, worldPt, project.settings.routeMode, gs)
          : dragWireSegment(drag.origPoints, drag.index, worldPt, project.settings.routeMode, gs);
      drag.moved = true;
      onUpdateWirePoints(drag.wireId, nextPts, false);
      return;
    }

    if (marqueeRef.current) {
      marqueeRef.current = { ...marqueeRef.current, x2: worldPt.x, y2: worldPt.y };
      setMarquee({ ...marqueeRef.current });
      return;
    }

    const tol = 11 / Math.sqrt(curVp.zoom);
    const pHit = hitTestPin(worldPt, sheet, tol);
    setHoveredPin(pHit);
    const fHit = !pHit ? hitTestFloatingWireEnd(worldPt, sheet, tol) : null;
    setHoveredFloatingEnd(fHit);
    const fhHit =
      !pHit && !fHit
        ? hitTestFrameHandle(worldPt, sheet, selectedComponentIds, 9 / Math.sqrt(curVp.zoom))
        : null;
    setHoveredFrameHandle(fhHit);
    const hHit =
      !pHit && !fHit && !fhHit
        ? hitTestWireHandle(worldPt, sheet, selectedWireIds, 9 / Math.sqrt(curVp.zoom))
        : null;
    setHoveredWireHandle(hHit);
    const cHit = !pHit && !fHit && !fhHit && !hHit ? hitTestComponent(worldPt, sheet) : null;
    setHoveredCompId(cHit?.id ?? null);
    const wHit =
      !pHit && !fHit && !fhHit && !hHit && !cHit
        ? hitTestWire(worldPt, sheet, 7 / Math.sqrt(curVp.zoom))
        : null;
    setHoveredWire(wHit);
  };

  const handleMouseUp = () => {
    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }
    if (frameResizeRef.current) {
      const fr = frameResizeRef.current;
      if (fr.moved && onResizeFrame) {
        onResizeFrame(fr.id, fr.lastX, fr.lastY, fr.lastW, fr.lastH, true);
      }
      frameResizeRef.current = null;
      return;
    }
    if (compDragRef.current) {
      if (compDragRef.current.moved) {
        const finalPos = new Map<string, Point>();
        for (const id of compDragRef.current.origPositions.keys()) {
          const cur = sheet.components.find((c) => c.id === id);
          if (cur) finalPos.set(id, { x: cur.x, y: cur.y });
        }
        onMoveComponents(finalPos, true);
      }
      compDragRef.current = null;
      return;
    }
    if (wireDragRef.current) {
      if (wireDragRef.current.moved) {
        const w = sheet.wires.find((x) => x.id === wireDragRef.current!.wireId);
        if (w) onUpdateWirePoints(w.id, w.points, true);
      }
      wireDragRef.current = null;
      return;
    }
    if (marqueeRef.current) {
      const rect = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      if (Math.hypot(rect.x2 - rect.x1, rect.y2 - rect.y1) > 4) {
        const cIds = new Set(componentsInRect(rect, sheet));
        const wIds = new Set(wiresInRect(rect, sheet));
        onSelect(cIds, wIds);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    const curVp = vpStateRef.current;
    const worldPt = screenToWorld(getLocalScreenPt(e.clientX, e.clientY), curVp);
    const wHit = hitTestWire(worldPt, sheet, 8 / Math.sqrt(curVp.zoom));
    if (wHit) onQuickEditWireLabel(wHit.wire);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (performance.now() < suppressContextMenuUntilRef.current) return;
    if (wiring) {
      setWiring(null);
      return;
    }
    const curVp = vpStateRef.current;
    const worldPt = screenToWorld(getLocalScreenPt(e.clientX, e.clientY), curVp);
    const cHit = hitTestComponent(worldPt, sheet);
    if (cHit) {
      if (!selectedComponentIds.has(cHit.id)) onSelect(new Set([cHit.id]), new Set());
      onOpenContextMenu({
        x: e.clientX,
        y: e.clientY,
        target: { kind: 'component', component: cHit },
      });
      return;
    }
    const wHit = hitTestWire(worldPt, sheet, 8 / Math.sqrt(curVp.zoom));
    if (wHit) {
      if (!selectedWireIds.has(wHit.wire.id)) onSelect(new Set(), new Set([wHit.wire.id]));
      onOpenContextMenu({ x: e.clientX, y: e.clientY, target: { kind: 'wire', wire: wHit.wire } });
      return;
    }
    onOpenContextMenu({ x: e.clientX, y: e.clientY, target: { kind: 'canvas' } });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const rawType = e.dataTransfer.getData('application/x-schaltflow-analog') as ComponentType | '';
    const compType = rawType || draggingComponent?.type;
    if (!compType) return;
    const worldPt = screenToWorld(getLocalScreenPt(e.clientX, e.clientY), vpStateRef.current);
    const hit = hitTestComponent(worldPt, sheet);
    if (hit && hit.type !== compType) {
      onReplaceComponent(hit.id, compType);
    } else {
      onAddComponentAt(compType, worldPt.x, worldPt.y);
    }
    setDragGhostWorld(null);
    setReplaceTargetId(null);
    onDragOverCanvasChange(false);
    onDropComplete();
  };

  const cursorClass =
    spaceDown || panDragRef.current
      ? 'cursor-grab'
      : wiring || hoveredPin || hoveredFloatingEnd
        ? 'cursor-crosshair'
        : hoveredWireHandle?.kind === 'vertex'
          ? 'cursor-move'
          : (hoveredWireHandle?.orientation ?? hoveredWire?.orientation) === 'h'
            ? 'cursor-ns'
            : (hoveredWireHandle?.orientation ?? hoveredWire?.orientation) === 'v'
              ? 'cursor-ew'
              : hoveredWireHandle || hoveredWire
                ? 'cursor-move'
                : hoveredCompId
                  ? 'cursor-pointer'
                  : 'cursor-default';

  const zoomStep = (factor: number) => {
    const container = containerRef.current;
    const w = container?.clientWidth || 800;
    const h = container?.clientHeight || 600;
    setVpSynced((cur) => {
      const nextZoom = Math.max(0.2, Math.min(4.5, cur.zoom * factor));
      const cx = w / 2;
      const cy = h / 2;
      const ratio = nextZoom / cur.zoom;
      return { x: cx - (cx - cur.x) * ratio, y: cy - (cy - cur.y) * ratio, zoom: nextZoom };
    });
  };

  const inputMode = project.settings.inputMode;
  const heatmapLegend =
    simOverlay?.active && simOverlay.showVoltageColors
      ? buildVoltageHeatmapLegend(simOverlay.maxAbsVoltage, project.settings.canvasTheme)
      : null;

  return (
    <div
      ref={containerRef}
      className={`canvas-container ${simOverlay?.probeToolActive ? 'cursor-crosshair' : cursorClass}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = replaceTargetId ? 'move' : 'copy';
        const wPt = screenToWorld(getLocalScreenPt(e.clientX, e.clientY), vpStateRef.current);
        setDragGhostWorld(wPt);
        const hit = hitTestComponent(wPt, sheet);
        setReplaceTargetId(
          hit && draggingComponent && hit.type !== draggingComponent.type ? hit.id : null,
        );
        onDragOverCanvasChange(true);
      }}
      onDragLeave={(e) => {
        if (
          containerRef.current &&
          !containerRef.current.contains(e.relatedTarget as Node | null)
        ) {
          setDragGhostWorld(null);
          setReplaceTargetId(null);
          onDragOverCanvasChange(false);
        }
      }}
      onDrop={handleDrop}
    >
      <canvas
        ref={canvasRef}
        className="schematic-canvas"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
      />

      {/* Touch Long-Press Banner */}
      {touchHoldMode && (
        <div className="wiring-banner">
          {touchHoldMode === 'comp-hold'
            ? '長押し中 — ドラッグで移動 / そのまま離すとメニュー'
            : touchHoldMode === 'wire-hold'
              ? '長押し中 — ドラッグで配線調整 / そのまま離すとメニュー'
              : touchHoldMode === 'marquee-hold'
                ? '長押し中 — ドラッグで範囲選択 / そのまま離すとメニュー'
                : '指を離すとメニューを表示します'}
        </div>
      )}

      {/* Wiring Mode Banner */}
      {wiring && (
        <div className="wiring-banner">
          {wiring.extendingWire ? 'フローティング配線を延長中' : '配線中'} —
          接続先の端子・配線をクリック (右クリック / Esc でキャンセル)
        </div>
      )}

      {/* Replace Target Banner */}
      {replaceTargetId && (
        <div className="wiring-banner amber">ドロップでパーツ差し替え（接続配線を維持）</div>
      )}

      {/* Voltage Heatmap Color Bar & Axis Legend (Simulation mode) */}
      {heatmapLegend && (
        <div
          className={`voltage-heatmap-legend ${project.settings.canvasTheme === 'paper' ? 'paper' : 'dark'}`}
          role="region"
          aria-label="電位ヒートマップ凡例"
        >
          <div className="heatmap-legend-head">
            <span className="heatmap-legend-title">電位ヒートマップ</span>
            <span className="heatmap-legend-unit">
              {heatmapLegend.ticks[0].label} 〜 {heatmapLegend.ticks[4].label}
            </span>
          </div>
          <div className="heatmap-bar-wrap">
            <div className="heatmap-bar" style={{ background: heatmapLegend.gradientCss }} />
            <div className="heatmap-ticks-marks" aria-hidden="true">
              {heatmapLegend.ticks.map((tk) => (
                <span
                  key={tk.positionPct}
                  className={`heatmap-tick-mark ${tk.voltage === 0 ? 'zero' : ''}`}
                  style={{ left: `${tk.positionPct}%` }}
                />
              ))}
            </div>
          </div>
          <div className="heatmap-axis-labels">
            {heatmapLegend.ticks.map((tk, idx) => (
              <span
                key={tk.positionPct}
                className={`heatmap-axis-label ${idx === 0 ? 'start' : idx === heatmapLegend.ticks.length - 1 ? 'end' : idx === 2 ? 'zero' : 'mid'}`}
              >
                {tk.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Floating Bottom Status & Zoom Controls (LogicFlow-aligned) */}
      <div className="canvas-statusbar">
        <div className="statusbar-left">
          <span ref={coordsSpanRef} className="status-chip status-chip-coords">
            X: {lastCoordsRef.current.x}, Y: {lastCoordsRef.current.y}
          </span>
          <span className="status-chip status-chip-route">
            {project.settings.routeMode === 'grid' ? '直交グリッド配線' : '自由配線'}
          </span>
          <span className="status-chip chip-std">{STANDARD_LABELS[project.settings.standard]}</span>
        </div>

        {/* Input Mode Switcher (Auto / Trackpad / Mouse — hidden on touch UI) */}
        <div
          className="input-mode-toggle"
          title="操作デバイス切替（自動: 二本指パン＆ホイールズーム自動判別 / トラックパッド: 二本指移動・ピンチズーム / マウス: ホイールズーム）"
        >
          <button
            className={`mode-seg ${inputMode === 'auto' ? 'active' : ''}`}
            onClick={() => onChangeInputMode('auto')}
          >
            <Sparkles size={12} />
            <span>自動</span>
          </button>
          <button
            className={`mode-seg ${inputMode === 'trackpad' ? 'active' : ''}`}
            onClick={() => onChangeInputMode('trackpad')}
          >
            <Touchpad size={12} />
            <span>トラックパッド</span>
          </button>
          <button
            className={`mode-seg ${inputMode === 'mouse' ? 'active' : ''}`}
            onClick={() => onChangeInputMode('mouse')}
          >
            <Mouse size={12} />
            <span>マウス</span>
          </button>
        </div>

        <div className="zoom-controls">
          <button className="icon-btn" onClick={() => zoomStep(1 / 1.2)} title="縮小">
            <ZoomOut size={14} />
          </button>
          <span className="zoom-pct">{Math.round(vp.zoom * 100)}%</span>
          <button className="icon-btn" onClick={() => zoomStep(1.2)} title="拡大">
            <ZoomIn size={14} />
          </button>
          <button className="icon-btn" onClick={fitToView} title="全体表示 (F)">
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
