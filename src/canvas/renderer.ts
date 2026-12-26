import { getComponentBounds, getComponentPins, getPinWorldPos, GRID_SIZE } from '../core/catalog';
import { computeComponentLabels } from '../core/labelLayout';
import { layoutMathLabel } from '../core/mathLabel';
import { findWireCrossings, findWireJunctions } from '../core/routing';
import { mapVoltageToColor } from '../core/heatmap';
import { formatEngineeringValue } from '../core/solver';
import {
  buildConnectedPinMap,
  buildPinConnectionStatusMap,
  buildSymbolPrimitives,
  PinConnectionState,
  resolveUprightTextAlign,
  SymbolPrimitive,
} from '../core/symbols';
import type { SimOverlayData } from '../store/useAnalogSimulation';
import {
  CanvasTheme,
  ComponentInstance,
  Point,
  ProjectDocument,
  SheetDocument,
  SymbolStandard,
  Wire,
} from '../core/types';
import {
  FloatingWireEndHit,
  FrameHandleHit,
  getFrameCornerPositions,
  isWireEndpointFloating,
  PinHit,
  Viewport,
  WireHandleHit,
  WireHit,
} from './hitTest';

export interface RenderPalette {
  bg: string;
  gridDot: string;
  gridMajor: string;
  stroke: string;
  wire: string;
  selected: string;
  selectedFill: string;
  hover: string;
  pinDot: string;
  pinUnconnected: string;
  pinDirect: string;
  pinHover: string;
  labelBg: string;
  replaceHighlight: string;
}

export function getThemePalette(theme: CanvasTheme): RenderPalette {
  if (theme === 'paper') {
    return {
      bg: '#ffffff',
      gridDot: '#cbd5e1',
      gridMajor: '#94a3b8',
      stroke: '#0f172a',
      wire: '#0f172a',
      selected: '#0284c7',
      selectedFill: 'rgba(2, 132, 199, 0.08)',
      hover: '#0ea5e9',
      pinDot: '#0284c7',
      pinUnconnected: '#64748b',
      pinDirect: '#059669',
      pinHover: '#f59e0b',
      labelBg: 'rgba(255, 255, 255, 0.85)',
      replaceHighlight: '#f59e0b',
    };
  }
  return {
    bg: '#070b14',
    gridDot: '#1e293b',
    gridMajor: '#334155',
    stroke: '#f1f5f9',
    wire: '#e2e8f0',
    selected: '#38bdf8',
    selectedFill: 'rgba(56, 189, 248, 0.12)',
    hover: '#7dd3fc',
    pinDot: '#38bdf8',
    pinUnconnected: '#94a3b8',
    pinDirect: '#10b981',
    pinHover: '#fbbf24',
    labelBg: 'rgba(15, 23, 42, 0.82)',
    replaceHighlight: '#f59e0b',
  };
}

const FONT_SERIF = '"STIX Two Text", "Cambria Math", "Times New Roman", Georgia, serif';

/** Draw a TeX math/engineering label (radicals, fractions, scripts, accents, Greek, symbols) */
export function drawMathText(
  ctx: CanvasRenderingContext2D,
  raw: string,
  x: number,
  y: number,
  options: {
    fontSize: number;
    color: string;
    align?: 'left' | 'center' | 'right';
    italic?: boolean;
    bold?: boolean;
    fontFamily?: string;
  },
): void {
  const family = options.fontFamily ?? FONT_SERIF;

  const fontFor = (fontSize: number, style: { italic: boolean; bold: boolean }) =>
    `${style.italic ? 'italic ' : ''}${style.bold ? '600 ' : ''}${fontSize}px ${family}`;

  const box = layoutMathLabel(
    raw,
    {
      fontSize: options.fontSize,
      italic: options.italic ?? false,
      bold: options.bold ?? false,
    },
    (text, fontSize, style) => {
      ctx.font = fontFor(fontSize, style);
      return ctx.measureText(text).width;
    },
  );
  if (box.ops.length === 0) return;

  let originX = x;
  if (options.align === 'center') originX -= box.width / 2;
  else if (options.align === 'right') originX -= box.width;

  ctx.save();
  ctx.fillStyle = options.color;
  ctx.strokeStyle = options.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';

  for (const op of box.ops) {
    switch (op.kind) {
      case 'text': {
        ctx.font = fontFor(op.fontSize, { italic: op.italic, bold: op.bold });
        ctx.fillText(op.text, originX + op.x, y + op.y);
        break;
      }
      case 'line': {
        ctx.lineWidth = op.strokeWidth;
        ctx.beginPath();
        ctx.moveTo(originX + op.x1, y + op.y1);
        ctx.lineTo(originX + op.x2, y + op.y2);
        ctx.stroke();
        break;
      }
      case 'polyline': {
        if (op.points.length < 2) break;
        ctx.lineWidth = op.strokeWidth;
        ctx.beginPath();
        ctx.moveTo(originX + op.points[0].x, y + op.points[0].y);
        for (let i = 1; i < op.points.length; i++) {
          ctx.lineTo(originX + op.points[i].x, y + op.points[i].y);
        }
        ctx.stroke();
        break;
      }
      case 'circle': {
        ctx.beginPath();
        ctx.arc(originX + op.cx, y + op.cy, op.r, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }
  }
  ctx.restore();
}

function drawPrimitive(
  ctx: CanvasRenderingContext2D,
  prim: SymbolPrimitive,
  baseStrokeWidth: number,
  strokeColor: string,
  bgColor: string,
  comp: ComponentInstance,
): void {
  const lw = baseStrokeWidth * (prim.widthScale ?? 1);
  ctx.lineWidth = lw;
  ctx.strokeStyle = strokeColor;
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'square';

  switch (prim.kind) {
    case 'line': {
      ctx.save();
      if (prim.dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(prim.x1, prim.y1);
      ctx.lineTo(prim.x2, prim.y2);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'polyline': {
      if (prim.points.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(prim.points[0].x, prim.points[0].y);
      for (let i = 1; i < prim.points.length; i++) {
        ctx.lineTo(prim.points[i].x, prim.points[i].y);
      }
      if (prim.close) ctx.closePath();
      if (prim.fill === 'bg') {
        ctx.fillStyle = bgColor;
        ctx.fill();
      } else if (prim.fill === 'stroke') {
        ctx.fillStyle = strokeColor;
        ctx.fill();
      }
      ctx.stroke();
      break;
    }
    case 'rect': {
      ctx.save();
      if (prim.strokeColorOverride) {
        ctx.strokeStyle = prim.strokeColorOverride;
      }
      if (prim.lineStyle === 'dashed') {
        ctx.setLineDash([7, 5]);
      } else if (prim.lineStyle === 'dotted') {
        ctx.lineCap = 'round';
        ctx.setLineDash([1, 5]);
      }
      ctx.beginPath();
      if (prim.rx && prim.rx > 0 && typeof ctx.roundRect === 'function') {
        ctx.roundRect(prim.x, prim.y, prim.w, prim.h, prim.rx);
      } else {
        ctx.rect(prim.x, prim.y, prim.w, prim.h);
      }
      if (prim.fill === 'bg') {
        ctx.fillStyle = bgColor;
        ctx.fill();
      } else if (prim.fill === 'stroke') {
        ctx.fillStyle = prim.strokeColorOverride ?? strokeColor;
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'circle': {
      ctx.beginPath();
      ctx.arc(prim.cx, prim.cy, prim.r, 0, Math.PI * 2);
      if (prim.fill === 'bg') {
        ctx.fillStyle = bgColor;
        ctx.fill();
      } else if (prim.fill === 'stroke') {
        ctx.fillStyle = strokeColor;
        ctx.fill();
      }
      if (!prim.noStroke) {
        ctx.stroke();
      }
      break;
    }
    case 'arc': {
      ctx.beginPath();
      ctx.arc(prim.cx, prim.cy, prim.r, prim.startAngle, prim.endAngle, Boolean(prim.ccw));
      ctx.stroke();
      break;
    }
    case 'path': {
      const p2d = new Path2D(prim.d);
      if (prim.fill === 'bg') {
        ctx.fillStyle = bgColor;
        ctx.fill(p2d);
      } else if (prim.fill === 'stroke') {
        ctx.fillStyle = strokeColor;
        ctx.fill(p2d);
      }
      ctx.stroke(p2d);
      break;
    }
    case 'text': {
      ctx.save();
      ctx.translate(prim.x, prim.y);
      if (prim.keepUpright) {
        if (comp.flipX) ctx.scale(-1, 1);
        if (comp.flipY) ctx.scale(1, -1);
        ctx.rotate((-comp.rotation * Math.PI) / 180);
      }
      drawMathText(ctx, prim.text, 0, 0, {
        fontSize: prim.fontSize,
        color: strokeColor,
        align: resolveUprightTextAlign(prim.align, comp, prim.keepUpright),
        bold: prim.bold,
        italic: prim.italic,
      });
      ctx.restore();
      break;
    }
  }
}

export function drawComponent(
  ctx: CanvasRenderingContext2D,
  comp: ComponentInstance,
  standard: SymbolStandard,
  palette: RenderPalette,
  options: {
    selected?: boolean;
    hovered?: boolean;
    ghost?: boolean;
    replaceTarget?: boolean;
    showPinDots?: boolean;
    hoveredPinId?: string | null;
    hoveredPinPos?: Point | null;
    baseStrokeWidth?: number;
    strokeColorOverride?: string;
    connectedPinIds?: ReadonlySet<string>;
    pinStatuses?: ReadonlyMap<string, PinConnectionState>;
  } = {},
): void {
  const {
    selected = false,
    hovered = false,
    ghost = false,
    replaceTarget = false,
    showPinDots = true,
    hoveredPinId = null,
    hoveredPinPos = null,
    baseStrokeWidth = 1.75,
    strokeColorOverride,
    connectedPinIds,
    pinStatuses,
  } = options;

  const strokeColor = replaceTarget
    ? palette.replaceHighlight
    : selected
      ? palette.selected
      : (strokeColorOverride ?? palette.stroke);

  ctx.save();
  if (ghost) ctx.globalAlpha = 0.65;

  // Selection / hover bounding halo
  if (selected || hovered || replaceTarget) {
    const b = getComponentBounds(comp);
    ctx.save();
    ctx.fillStyle = replaceTarget ? 'rgba(245, 158, 11, 0.14)' : palette.selectedFill;
    ctx.strokeStyle = replaceTarget
      ? palette.replaceHighlight
      : selected
        ? palette.selected
        : palette.hover;
    ctx.lineWidth = replaceTarget ? 1.8 : 1.1;
    ctx.setLineDash(selected ? [] : [4, 3]);
    ctx.fillRect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
    ctx.strokeRect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
    ctx.restore();
  }

  // Transform into component local coordinate space (rotation then flip, matching localToWorld)
  ctx.save();
  ctx.translate(comp.x, comp.y);
  ctx.rotate((comp.rotation * Math.PI) / 180);
  if (comp.flipX) ctx.scale(-1, 1);
  if (comp.flipY) ctx.scale(1, -1);

  const prims = buildSymbolPrimitives(comp, standard, connectedPinIds);
  for (const prim of prims) {
    drawPrimitive(ctx, prim, baseStrokeWidth, strokeColor, palette.bg, comp);
  }
  ctx.restore();

  // World-space upright labels (RefDes & Value)
  const labels = computeComponentLabels(comp, standard, connectedPinIds);
  for (const lbl of labels) {
    drawMathText(ctx, lbl.text, lbl.x, lbl.y, {
      fontSize: lbl.fontSize,
      color: strokeColor,
      align: lbl.align,
      italic: lbl.italic,
      bold: lbl.bold,
    });
  }

  // Editor pin dots (3-state color coding: gray=unconnected, emerald=direct overlap, sky=wired)
  if (showPinDots && !ghost) {
    const pins = getComponentPins(comp);
    for (const pin of pins) {
      const pos = getPinWorldPos(comp, pin);
      const isHot =
        hoveredPinId === pin.id ||
        Boolean(
          hoveredPinPos && Math.hypot(pos.x - hoveredPinPos.x, pos.y - hoveredPinPos.y) <= 1.5,
        );
      const state: PinConnectionState = pinStatuses?.get(pin.id) ?? 'unconnected';
      const dotColor = isHot
        ? palette.pinHover
        : state === 'wired'
          ? palette.pinDot
          : state === 'direct'
            ? palette.pinDirect
            : palette.pinUnconnected;
      // Keep direct-overlap emerald dot the exact same base size (2.6) as other pins
      const dotRadius = isHot ? 5.2 : 2.6;
      const dotAlpha = isHot ? 1 : state === 'direct' ? 0.92 : state === 'wired' ? 0.72 : 0.55;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.globalAlpha = dotAlpha;
      ctx.fill();
      if (isHot) {
        ctx.strokeStyle = palette.bg;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();
}

/** Trace a sharp 90-degree schematic wire path (with optional bridge hop arcs on horizontal segments) */
function drawWirePath(
  ctx: CanvasRenderingContext2D,
  wire: Wire,
  bridgeMap: Map<string, number[]>,
  strokeColor: string,
  lineWidth: number,
  crossingStyle: 'straight' | 'bridge',
): void {
  const pts = wire.points;
  if (pts.length < 2) return;

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'miter'; // Crisp 90-degree corners per standard electrical schematics
  if (wire.lineStyle === 'dashed') {
    ctx.lineCap = 'butt';
    ctx.setLineDash([6, 5]);
  } else if (wire.lineStyle === 'dotted') {
    ctx.lineCap = 'round';
    ctx.setLineDash([0.5, 5.5]);
  } else {
    ctx.lineCap = 'square';
  }
  ctx.beginPath();

  const HOP_R = 5.5;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (i === 0) ctx.moveTo(a.x, a.y);

    const isHoriz = Math.abs(a.y - b.y) < 0.5;
    if (crossingStyle === 'bridge' && isHoriz) {
      const key = `${wire.id}:${Math.round(a.y)}`;
      const xs = bridgeMap.get(key);
      if (xs && xs.length > 0) {
        const dir = b.x >= a.x ? 1 : -1;
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const hops = xs
          .filter((hx) => hx > minX + HOP_R + 1 && hx < maxX - HOP_R - 1)
          .sort((u, v) => (dir > 0 ? u - v : v - u));
        for (const hx of hops) {
          ctx.lineTo(hx - dir * HOP_R, a.y);
          ctx.arc(hx, a.y, HOP_R, dir > 0 ? Math.PI : 0, dir > 0 ? 0 : Math.PI, dir < 0);
        }
      }
    }
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Optional current arrow on longest segment
  if (wire.arrow && wire.arrow !== 'none') {
    let bestSeg = 0;
    let bestLen = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (len > bestLen) {
        bestLen = len;
        bestSeg = i;
      }
    }
    if (bestLen >= 16) {
      const p1 = pts[bestSeg];
      const p2 = pts[bestSeg + 1];
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const ang =
        wire.arrow === 'forward'
          ? Math.atan2(p2.y - p1.y, p2.x - p1.x)
          : Math.atan2(p1.y - p2.y, p1.x - p2.x);
      const sz = 7;
      ctx.beginPath();
      ctx.moveTo(mx + Math.cos(ang) * sz * 0.5, my + Math.sin(ang) * sz * 0.5);
      ctx.lineTo(mx + Math.cos(ang + Math.PI * 0.8) * sz, my + Math.sin(ang + Math.PI * 0.8) * sz);
      ctx.lineTo(mx + Math.cos(ang - Math.PI * 0.8) * sz, my + Math.sin(ang - Math.PI * 0.8) * sz);
      ctx.closePath();
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }
  }

  // Optional net label on wire
  if (wire.netLabel?.trim()) {
    let bestSeg = 0;
    let bestLen = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (len > bestLen) {
        bestLen = len;
        bestSeg = i;
      }
    }
    const p1 = pts[bestSeg];
    const p2 = pts[bestSeg + 1];
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const isHoriz = Math.abs(p1.y - p2.y) < 0.5;
    drawMathText(ctx, wire.netLabel.trim(), isHoriz ? mx : mx + 8, isHoriz ? my - 10 : my, {
      fontSize: 12,
      color: strokeColor,
      align: isHoriz ? 'center' : 'left',
      italic: true,
    });
  }

  ctx.restore();
}

export interface CanvasRenderState {
  project: ProjectDocument;
  sheet: SheetDocument;
  vp: Viewport;
  selectedComponentIds: Set<string>;
  selectedWireIds: Set<string>;
  hoveredComponentId: string | null;
  hoveredPin: PinHit | null;
  hoveredWire: WireHit | null;
  hoveredWireHandle: WireHandleHit | null;
  hoveredFrameHandle?: FrameHandleHit | null;
  hoveredFloatingEnd: FloatingWireEndHit | null;
  wiringPreview: Point[] | null;
  marquee: { x1: number; y1: number; x2: number; y2: number } | null;
  ghostComponent: ComponentInstance | null;
  replaceTargetId: string | null;
  simOverlay?: SimOverlayData | null;
}

export function renderSchematicCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: CanvasRenderState,
): void {
  const { project, sheet, vp } = state;
  const { settings } = project;
  const palette = getThemePalette(settings.canvasTheme);

  // Fill background
  ctx.save();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle schematic dot grid
  if (settings.showGrid) {
    const gs = settings.gridSize || GRID_SIZE;
    const step = gs * vp.zoom;
    if (step >= 6) {
      const startX = Math.floor(-vp.x / step) * gs;
      const endX = Math.ceil((width - vp.x) / step) * gs;
      const startY = Math.floor(-vp.y / step) * gs;
      const endY = Math.ceil((height - vp.y) / step) * gs;

      for (let gx = startX; gx <= endX; gx += gs) {
        const sx = gx * vp.zoom + vp.x;
        const isMajorX = gx % (gs * 5) === 0;
        for (let gy = startY; gy <= endY; gy += gs) {
          const sy = gy * vp.zoom + vp.y;
          const isMajor = isMajorX && gy % (gs * 5) === 0;
          ctx.fillStyle = isMajor ? palette.gridMajor : palette.gridDot;
          const r = isMajor ? 1.35 : 0.9;
          ctx.fillRect(sx - r / 2, sy - r / 2, r, r);
        }
      }
    }
  }

  // World transform
  ctx.translate(vp.x, vp.y);
  ctx.scale(vp.zoom, vp.zoom);

  // Compute crossings & junctions
  const crossings = settings.crossingStyle === 'bridge' ? findWireCrossings(sheet.wires) : [];
  const bridgeMap = new Map<string, number[]>();
  for (const c of crossings) {
    const key = `${c.horizWireId}:${Math.round(c.y)}`;
    let arr = bridgeMap.get(key);
    if (!arr) {
      arr = [];
      bridgeMap.set(key, arr);
    }
    arr.push(c.x);
  }
  const junctions = findWireJunctions(sheet.wires);

  const simOverlay = state.simOverlay?.active ? state.simOverlay : null;
  const probeColorByNode = new Map<number, string>();
  if (simOverlay) {
    for (const p of simOverlay.probes) {
      if (p.nodeId !== undefined) probeColorByNode.set(p.nodeId, p.color);
    }
  }

  // Draw background enclosing frames (FRAME_BOX) behind wires and components
  for (const comp of sheet.components) {
    if (comp.type !== 'FRAME_BOX') continue;
    const isSel = state.selectedComponentIds.has(comp.id);
    drawComponent(ctx, comp, settings.standard, palette, {
      selected: isSel,
      hovered: state.hoveredComponentId === comp.id,
      replaceTarget: state.replaceTargetId === comp.id,
      showPinDots: false,
    });
    if (isSel) {
      for (const { corner, pos } of getFrameCornerPositions(comp)) {
        const isHot =
          state.hoveredFrameHandle?.component.id === comp.id &&
          state.hoveredFrameHandle.corner === corner;
        const hs = isHot ? 5 : 3.8;
        ctx.save();
        ctx.fillStyle = isHot ? palette.pinHover : palette.bg;
        ctx.strokeStyle = palette.selected;
        ctx.lineWidth = 1.6;
        ctx.fillRect(pos.x - hs, pos.y - hs, hs * 2, hs * 2);
        ctx.strokeRect(pos.x - hs, pos.y - hs, hs * 2, hs * 2);
        ctx.restore();
      }
    }
  }

  // Precompute wire visual styling so probed heatmap wires can draw clean 3-layer stacks:
  // 1) outer probe glow, 2) high-contrast bg separator casing, 3) inner live voltage heatmap core
  interface WireDrawEntry {
    wire: Wire;
    color: string;
    lw: number;
    probeGlowColor: string | null;
  }
  const wireEntries: WireDrawEntry[] = sheet.wires.map((wire) => {
    const isSel = state.selectedWireIds.has(wire.id);
    const isHov = state.hoveredWire?.wire.id === wire.id;
    let baseWireColor = palette.wire;
    let probeGlowColor: string | null = null;
    if (simOverlay) {
      const nid = simOverlay.wireToNode.get(wire.id);
      const probeColor = nid !== undefined ? probeColorByNode.get(nid) : undefined;
      const hasHeatmapColor = simOverlay.showVoltageColors && wire.id in simOverlay.wireVoltages;
      if (hasHeatmapColor) {
        baseWireColor = mapVoltageToColor(
          simOverlay.wireVoltages[wire.id],
          simOverlay.maxAbsVoltage,
          settings.canvasTheme,
        );
        if (probeColor) {
          probeGlowColor = probeColor;
        }
      } else if (probeColor) {
        baseWireColor = probeColor;
      }
    }
    const color = isSel ? palette.selected : isHov ? palette.hover : baseWireColor;
    const lw = isSel ? 2.4 : isHov ? 2.2 : simOverlay?.showVoltageColors ? 2.2 : 1.75;
    return { wire, color, lw, probeGlowColor };
  });

  // Pass A: Outer probe glow underlay
  for (const { wire, lw, probeGlowColor } of wireEntries) {
    if (!probeGlowColor) continue;
    ctx.save();
    ctx.globalAlpha = settings.canvasTheme === 'paper' ? 0.55 : 0.68;
    ctx.shadowColor = probeGlowColor;
    ctx.shadowBlur = 10;
    drawWirePath(ctx, wire, bridgeMap, probeGlowColor, lw + 8.6, settings.crossingStyle);
    ctx.restore();
  }

  // Pass B: Crisp high-contrast dark/white separator casing between probe glow and voltage wire
  for (const { wire, lw, probeGlowColor } of wireEntries) {
    if (!probeGlowColor) continue;
    ctx.save();
    drawWirePath(ctx, wire, bridgeMap, palette.bg, lw + 3.8, settings.crossingStyle);
    ctx.restore();
  }

  // Pass C: Main wire strokes (sharp 90° angles!) + floating endpoint rings
  for (const { wire, color, lw } of wireEntries) {
    drawWirePath(ctx, wire, bridgeMap, color, lw, settings.crossingStyle);

    // Floating endpoint rings so users can easily extend disconnected wires
    if (wire.points.length >= 2) {
      const ends: Array<{ end: 'start' | 'end'; pt: Point }> = [
        { end: 'start', pt: wire.points[0] },
        { end: 'end', pt: wire.points[wire.points.length - 1] },
      ];
      for (const { end, pt } of ends) {
        if (!isWireEndpointFloating(wire, end, sheet)) continue;
        const isHot =
          state.hoveredFloatingEnd?.wire.id === wire.id && state.hoveredFloatingEnd.end === end;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isHot ? 5.5 : 3.8, 0, Math.PI * 2);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        ctx.strokeStyle = isHot ? palette.pinHover : palette.selected;
        ctx.lineWidth = isHot ? 2 : 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Draw solder junction dots (match live voltage/probe color during simulation)
  for (const j of junctions) {
    const isSel = state.selectedWireIds.has(j.wireId);
    let jColor = palette.wire;
    if (!isSel && simOverlay) {
      const nid = simOverlay.wireToNode.get(j.wireId);
      const probeColor = nid !== undefined ? probeColorByNode.get(nid) : undefined;
      if (simOverlay.showVoltageColors && j.wireId in simOverlay.wireVoltages) {
        jColor = mapVoltageToColor(
          simOverlay.wireVoltages[j.wireId],
          simOverlay.maxAbsVoltage,
          settings.canvasTheme,
        );
      } else if (probeColor) {
        jColor = probeColor;
      }
    }
    ctx.beginPath();
    ctx.arc(j.x, j.y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = isSel ? palette.selected : jColor;
    ctx.fill();
  }

  // Draw draggable handles on selected wires
  for (const wire of sheet.wires) {
    if (!state.selectedWireIds.has(wire.id)) continue;
    for (let i = 1; i < wire.points.length - 1; i++) {
      const pt = wire.points[i];
      const isHot =
        state.hoveredWireHandle?.kind === 'vertex' &&
        state.hoveredWireHandle.wire.id === wire.id &&
        state.hoveredWireHandle.index === i;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isHot ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isHot ? palette.pinHover : palette.bg;
      ctx.fill();
      ctx.strokeStyle = palette.selected;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    for (let s = 0; s < wire.points.length - 1; s++) {
      const a = wire.points[s];
      const b = wire.points[s + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 16) continue;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const isHot =
        state.hoveredWireHandle?.kind === 'segment' &&
        state.hoveredWireHandle.wire.id === wire.id &&
        state.hoveredWireHandle.index === s;
      ctx.fillStyle = isHot ? palette.pinHover : palette.selected;
      ctx.fillRect(mid.x - 3, mid.y - 3, 6, 6);
    }
  }

  // Compute connected pins & 3-state pin statuses per component
  const connectedPinsByComp = buildConnectedPinMap(sheet);
  const pinStatusByComp = buildPinConnectionStatusMap(sheet);

  // Draw components (excluding background FRAME_BOX already rendered behind wires)
  for (const comp of sheet.components) {
    if (comp.type === 'FRAME_BOX') continue;
    const hoveredPinId =
      state.hoveredPin && state.hoveredPin.component.id === comp.id
        ? state.hoveredPin.pin.id
        : null;
    let strokeColorOverride: string | undefined;
    let showPinDotsForComp = settings.showPinDots;
    if (comp.type === 'JUNCTION_NODE' && simOverlay) {
      showPinDotsForComp = false;
      const firstPinId = getComponentPins(comp)[0]?.id ?? 'p';
      const nid = simOverlay.pinToNode.get(`${comp.id}:${firstPinId}`);
      if (nid !== undefined) {
        const probeColor = probeColorByNode.get(nid);
        if (simOverlay.showVoltageColors && nid in simOverlay.nodeVoltages) {
          strokeColorOverride = mapVoltageToColor(
            simOverlay.nodeVoltages[nid],
            simOverlay.maxAbsVoltage,
            settings.canvasTheme,
          );
        } else if (probeColor) {
          strokeColorOverride = probeColor;
        }
      }
    }
    drawComponent(ctx, comp, settings.standard, palette, {
      selected: state.selectedComponentIds.has(comp.id),
      hovered: state.hoveredComponentId === comp.id,
      replaceTarget: state.replaceTargetId === comp.id,
      showPinDots: showPinDotsForComp,
      strokeColorOverride,
      hoveredPinId,
      hoveredPinPos: state.hoveredPin?.pos ?? null,
      connectedPinIds: connectedPinsByComp.get(comp.id),
      pinStatuses: pinStatusByComp.get(comp.id),
    });
  }

  // Simulation floating node voltage badges & probe rings (only in Simulation mode)
  if (simOverlay && simOverlay.showNodeBadges) {
    ctx.save();
    ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    const drawnNodes = new Set<number>();

    // Always draw badges for probed nodes first, then named non-GND nodes (up to 10 badges total)
    const candidateNodeIds: number[] = [];
    for (const p of simOverlay.probes) {
      if (p.nodeId !== undefined && p.nodeId > 0) candidateNodeIds.push(p.nodeId);
    }
    for (const nidStr of Object.keys(simOverlay.nodeVoltages)) {
      const nid = Number(nidStr);
      if (nid > 0 && !candidateNodeIds.includes(nid)) candidateNodeIds.push(nid);
    }

    for (const nid of candidateNodeIds.slice(0, 10)) {
      if (drawnNodes.has(nid)) continue;
      const pos = simOverlay.nodePositions[nid];
      const v = simOverlay.nodeVoltages[nid];
      if (!pos || v === undefined || !Number.isFinite(v)) continue;
      drawnNodes.add(nid);

      const probeColor = probeColorByNode.get(nid);
      const label = simOverlay.nodeLabels[nid] ?? `N${nid}`;
      const text = `${label}: ${formatEngineeringValue(v, 'V')}`;
      const tw = ctx.measureText(text).width;
      const padX = 5;
      const bw = tw + padX * 2;
      const bh = 18;
      const bx = pos.x + 8;
      const by = pos.y - bh - 6;

      // Subtle leader tick from badge toward node position (stops short of pin so component pin dot colors are never overwritten)
      ctx.beginPath();
      ctx.moveTo(pos.x + 4, pos.y - 4);
      ctx.lineTo(bx + 2, by + bh);
      ctx.strokeStyle = probeColor ?? '#64748b';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Pill badge
      ctx.fillStyle =
        settings.canvasTheme === 'paper' ? 'rgba(15, 23, 42, 0.88)' : 'rgba(15, 23, 42, 0.92)';
      ctx.strokeStyle = probeColor ?? '#475569';
      ctx.lineWidth = probeColor ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = probeColor ?? '#f8fafc';
      ctx.fillText(text, bx + padX, by + bh / 2);
    }
    ctx.restore();
  }

  // Interactive wiring preview (crisp dashed sharp-corner polyline)
  if (state.wiringPreview && state.wiringPreview.length >= 2) {
    ctx.save();
    ctx.strokeStyle = palette.selected;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'miter';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(state.wiringPreview[0].x, state.wiringPreview[0].y);
    for (let i = 1; i < state.wiringPreview.length; i++) {
      ctx.lineTo(state.wiringPreview[i].x, state.wiringPreview[i].y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Drag-and-drop ghost preview
  if (state.ghostComponent && !state.replaceTargetId) {
    drawComponent(ctx, state.ghostComponent, settings.standard, palette, {
      ghost: true,
      showPinDots: false,
    });
  }

  // Marquee selection box
  if (state.marquee) {
    const x = Math.min(state.marquee.x1, state.marquee.x2);
    const y = Math.min(state.marquee.y1, state.marquee.y2);
    const w = Math.abs(state.marquee.x2 - state.marquee.x1);
    const h = Math.abs(state.marquee.y2 - state.marquee.y1);
    ctx.save();
    ctx.fillStyle = palette.selectedFill;
    ctx.strokeStyle = palette.selected;
    ctx.lineWidth = 1.2 / vp.zoom;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  ctx.restore();
}

/** Render a standalone component preview onto a small overlay canvas during drag */
export function renderComponentDragPreview(
  canvas: HTMLCanvasElement,
  comp: ComponentInstance,
  standard: SymbolStandard,
  theme: CanvasTheme,
  zoom: number,
): { cssWidth: number; cssHeight: number } {
  const b = getComponentBounds(comp);
  const pad = 22;
  const cssWidth = Math.max(84, Math.ceil((b.width + pad * 2) * zoom));
  const cssHeight = Math.max(64, Math.ceil((b.height + pad * 2) * zoom));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { cssWidth, cssHeight };

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  ctx.translate(cssWidth / 2, cssHeight / 2);
  ctx.scale(zoom, zoom);

  const palette = getThemePalette(theme);
  drawComponent(ctx, { ...comp, x: 0, y: 0 }, standard, palette, {
    ghost: false,
    showPinDots: false,
  });

  return { cssWidth, cssHeight };
}
