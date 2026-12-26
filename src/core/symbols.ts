import { computeGenericIcLayout, getComponentPins, getPinWorldPos } from './catalog';
import {
  ComponentInstance,
  Point,
  SheetDocument,
  SumPortSign,
  SymbolStandard,
  WireLineStyle,
} from './types';

/**
 * Unified DOM-independent vector primitives used by BOTH Canvas 2D renderer
 * and publication-quality SVG exporter so WYSIWYG === exported SVG.
 *
 * All coordinates are in the component's local coordinate system centered at (0, 0)
 * BEFORE flipX/flipY and rotation.
 */
export type SymbolPrimitive =
  | {
      kind: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      widthScale?: number;
      dashed?: boolean;
    }
  | {
      kind: 'polyline';
      points: Point[];
      close?: boolean;
      fill?: 'none' | 'stroke' | 'bg';
      widthScale?: number;
    }
  | {
      kind: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      rx?: number;
      lineStyle?: WireLineStyle;
      strokeColorOverride?: string;
      fill?: 'none' | 'stroke' | 'bg';
      widthScale?: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      r: number;
      fill?: 'none' | 'stroke' | 'bg';
      noStroke?: boolean;
      widthScale?: number;
    }
  | {
      kind: 'arc';
      cx: number;
      cy: number;
      r: number;
      startAngle: number;
      endAngle: number;
      ccw?: boolean;
      widthScale?: number;
    }
  | { kind: 'path'; d: string; fill?: 'none' | 'stroke' | 'bg'; widthScale?: number }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      fontSize: number;
      align?: 'left' | 'center' | 'right';
      bold?: boolean;
      italic?: boolean;
      /** Keep text upright even if component is rotated/flipped */
      keepUpright?: boolean;
    };

/**
 * Resolve horizontal text alignment after `keepUpright` cancels component flip/rotation,
 * so inward-aligned pin labels stay strictly inside the IC wall regardless of flipX/rotation.
 */
export function resolveUprightTextAlign(
  align: 'left' | 'center' | 'right' | undefined,
  comp: ComponentInstance,
  keepUpright?: boolean,
): 'left' | 'center' | 'right' {
  if (!align || align === 'center' || !keepUpright) return align ?? 'center';
  const rot = ((comp.rotation % 360) + 360) % 360;
  if (rot === 90 || rot === 270) return 'center';
  const invertedX = rot === 180 ? !comp.flipX : Boolean(comp.flipX);
  if (!invertedX) return align;
  return align === 'left' ? 'right' : 'left';
}

export function resolveComponentStandard(
  comp: ComponentInstance,
  globalStandard: SymbolStandard,
): SymbolStandard {
  return comp.props.standardOverride ?? globalStandard;
}

/**
 * Compute a map of `componentId -> Set<pinId>` for all pins currently connected to a wire
 * (either via explicit `from`/`to` PinRef or endpoint coordinate coincidence).
 */
export type PinConnectionState = 'unconnected' | 'direct' | 'wired';

function pointOnWireSegment(p: Point, a: Point, b: Point, tol = 1.5): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return Math.hypot(p.x - a.x, p.y - a.y) <= tol;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return Math.hypot(p.x - px, p.y - py) <= tol;
}

/**
 * Classify every pin in a sheet into:
 * - `'wired'`: attached to at least one wire (by PinRef or lying on a wire segment)
 * - `'direct'`: directly overlapping another component's pin without a wire
 * - `'unconnected'`: floating / unconnected
 */
export function buildPinConnectionStatusMap(
  sheet: SheetDocument,
): Map<string, Map<string, PinConnectionState>> {
  const statusMap = new Map<string, Map<string, PinConnectionState>>();
  const wiredKeys = new Set<string>();

  for (const w of sheet.wires) {
    if (w.from) wiredKeys.add(`${w.from.componentId}:${w.from.pinId}`);
    if (w.to) wiredKeys.add(`${w.to.componentId}:${w.to.pinId}`);
  }

  interface FlatPin {
    compId: string;
    pinId: string;
    key: string;
    pos: Point;
  }
  const allPins: FlatPin[] = [];
  for (const comp of sheet.components) {
    const compMap = new Map<string, PinConnectionState>();
    statusMap.set(comp.id, compMap);
    for (const pin of getComponentPins(comp)) {
      const pos = getPinWorldPos(comp, pin);
      const key = `${comp.id}:${pin.id}`;
      allPins.push({ compId: comp.id, pinId: pin.id, key, pos });
      compMap.set(pin.id, 'unconnected');
    }
  }

  // Mark pins lying geometrically on any wire polyline as 'wired'
  for (const fp of allPins) {
    if (wiredKeys.has(fp.key)) {
      statusMap.get(fp.compId)!.set(fp.pinId, 'wired');
      continue;
    }
    let onWire = false;
    for (const w of sheet.wires) {
      if (w.points.length === 1) {
        if (Math.hypot(fp.pos.x - w.points[0].x, fp.pos.y - w.points[0].y) <= 1.5) {
          onWire = true;
          break;
        }
      } else {
        for (let i = 0; i < w.points.length - 1; i++) {
          if (pointOnWireSegment(fp.pos, w.points[i], w.points[i + 1], 1.5)) {
            onWire = true;
            break;
          }
        }
      }
      if (onWire) break;
    }
    if (onWire) {
      statusMap.get(fp.compId)!.set(fp.pinId, 'wired');
    }
  }

  // Mark non-wired pins that directly coincide with another component's pin as 'direct'
  for (let i = 0; i < allPins.length; i++) {
    for (let j = i + 1; j < allPins.length; j++) {
      const a = allPins[i];
      const b = allPins[j];
      if (a.compId === b.compId) continue;
      if (Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) <= 1.5) {
        const aMap = statusMap.get(a.compId)!;
        const bMap = statusMap.get(b.compId)!;
        if (aMap.get(a.pinId) === 'unconnected') aMap.set(a.pinId, 'direct');
        if (bMap.get(b.pinId) === 'unconnected') bMap.set(b.pinId, 'direct');
      }
    }
  }

  return statusMap;
}

export function buildConnectedPinMap(sheet: SheetDocument): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const mark = (compId: string, pinId: string) => {
    let set = map.get(compId);
    if (!set) {
      set = new Set<string>();
      map.set(compId, set);
    }
    set.add(pinId);
  };

  // Collect all wire endpoint coordinates for fallback geometric matching
  const endpointCoords = new Set<string>();
  for (const w of sheet.wires) {
    if (w.from) mark(w.from.componentId, w.from.pinId);
    if (w.to) mark(w.to.componentId, w.to.pinId);
    if (w.points.length >= 2) {
      const a = w.points[0];
      const b = w.points[w.points.length - 1];
      endpointCoords.add(`${Math.round(a.x)},${Math.round(a.y)}`);
      endpointCoords.add(`${Math.round(b.x)},${Math.round(b.y)}`);
    }
  }

  for (const comp of sheet.components) {
    const pins = getComponentPins(comp);
    for (const pin of pins) {
      const pos = getPinWorldPos(comp, pin);
      if (endpointCoords.has(`${Math.round(pos.x)},${Math.round(pos.y)}`)) {
        mark(comp.id, pin.id);
      }
    }
  }

  return map;
}

function arrowHead(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  size = 6,
): SymbolPrimitive {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const a1 = angle + Math.PI * 0.82;
  const a2 = angle - Math.PI * 0.82;
  return {
    kind: 'polyline',
    points: [
      { x: tipX, y: tipY },
      { x: tipX + Math.cos(a1) * size, y: tipY + Math.sin(a1) * size },
      { x: tipX + Math.cos(a2) * size, y: tipY + Math.sin(a2) * size },
    ],
    close: true,
    fill: 'stroke',
    widthScale: 0.6,
  };
}

function pushResistorBody(prims: SymbolPrimitive[], isZigzag: boolean): void {
  if (isZigzag) {
    prims.push({ kind: 'line', x1: -40, y1: 0, x2: -24, y2: 0 });
    prims.push({
      kind: 'polyline',
      points: [
        { x: -24, y: 0 },
        { x: -20, y: -8 },
        { x: -12, y: 8 },
        { x: -4, y: -8 },
        { x: 4, y: 8 },
        { x: 12, y: -8 },
        { x: 20, y: 8 },
        { x: 24, y: 0 },
      ],
    });
    prims.push({ kind: 'line', x1: 24, y1: 0, x2: 40, y2: 0 });
  } else {
    prims.push({ kind: 'line', x1: -40, y1: 0, x2: -22, y2: 0 });
    prims.push({ kind: 'rect', x: -22, y: -8, w: 44, h: 16, fill: 'bg' });
    prims.push({ kind: 'line', x1: 22, y1: 0, x2: 40, y2: 0 });
  }
}

function pushInductorBody(prims: SymbolPrimitive[], std: SymbolStandard): void {
  prims.push({ kind: 'line', x1: -40, y1: 0, x2: -24, y2: 0 });
  prims.push({ kind: 'line', x1: 24, y1: 0, x2: 40, y2: 0 });
  if (std === 'jis-legacy') {
    prims.push({
      kind: 'path',
      d:
        'M -24 0 C -24 -13, -10 -13, -10 0 C -10 5, -14 5, -14 0 ' +
        'C -14 -13, 0 -13, 0 0 C 0 5, -4 5, -4 0 ' +
        'C -4 -13, 10 -13, 10 0 C 10 5, 6 5, 6 0 ' +
        'C 6 -13, 24 -13, 24 0',
    });
  } else {
    const r = 6;
    for (let i = 0; i < 4; i++) {
      const cx = -18 + i * 12;
      prims.push({ kind: 'arc', cx, cy: 0, r, startAngle: Math.PI, endAngle: 0, ccw: false });
    }
  }
}

function pushDiagonalArrow(prims: SymbolPrimitive[]): void {
  prims.push({ kind: 'line', x1: -16, y1: 16, x2: 14, y2: -14, widthScale: 0.95 });
  prims.push(arrowHead(17, -17, -16, 16, 6.5));
}

function pushTrimmerBar(prims: SymbolPrimitive[]): void {
  prims.push({ kind: 'line', x1: -16, y1: 16, x2: 15, y2: -15, widthScale: 0.95 });
  // Perpendicular preset T-bar at top-right end
  prims.push({ kind: 'line', x1: 10.5, y1: -19.5, x2: 19.5, y2: -10.5, widthScale: 1.1 });
}

function pushBatteryCell(prims: SymbolPrimitive[], multi: boolean): void {
  if (multi) {
    // 2-cell battery stack (long thin +, short thick - x 2)
    prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -12 });
    prims.push({ kind: 'line', x1: -18, y1: -12, x2: 18, y2: -12, widthScale: 1.05 });
    prims.push({ kind: 'line', x1: -9, y1: -4, x2: 9, y2: -4, widthScale: 2.2 });
    prims.push({ kind: 'line', x1: 0, y1: -4, x2: 0, y2: 4 });
    prims.push({ kind: 'line', x1: -18, y1: 4, x2: 18, y2: 4, widthScale: 1.05 });
    prims.push({ kind: 'line', x1: -9, y1: 12, x2: 9, y2: 12, widthScale: 2.2 });
    prims.push({ kind: 'line', x1: 0, y1: 12, x2: 0, y2: 40 });
    // small + mark
    prims.push({ kind: 'line', x1: 11, y1: -20, x2: 17, y2: -20, widthScale: 0.85 });
    prims.push({ kind: 'line', x1: 14, y1: -23, x2: 14, y2: -17, widthScale: 0.85 });
  } else {
    // Single battery cell (long thin +, short thick -)
    prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -5 });
    prims.push({ kind: 'line', x1: -18, y1: -5, x2: 18, y2: -5, widthScale: 1.1 });
    prims.push({ kind: 'line', x1: -10, y1: 5, x2: 10, y2: 5, widthScale: 2.2 });
    prims.push({ kind: 'line', x1: 0, y1: 5, x2: 0, y2: 40 });
    // small + mark
    prims.push({ kind: 'line', x1: 11, y1: -14, x2: 17, y2: -14, widthScale: 0.85 });
    prims.push({ kind: 'line', x1: 14, y1: -17, x2: 14, y2: -11, widthScale: 0.85 });
  }
}

function pushOpampSymbol(
  prims: SymbolPrimitive[],
  comp: ComponentInstance,
  isComparator: boolean,
): void {
  const swap = Boolean(comp.props.opampSwapInputs);
  const shape = comp.props.opampShape ?? 'triangle';
  const topY = -20;
  const botY = 20;
  const plusY = swap ? topY : botY;
  const minusY = swap ? botY : topY;

  if (shape === 'iec-rect') {
    // IEC 60617 / JIS C 0617 rectangular operational amplifier
    prims.push({ kind: 'line', x1: -60, y1: -20, x2: -36, y2: -20 });
    prims.push({ kind: 'line', x1: -60, y1: 20, x2: -36, y2: 20 });
    prims.push({ kind: 'line', x1: 36, y1: 0, x2: 60, y2: 0 });
    if (comp.props.opampPowerPins) {
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -34 });
      prims.push({ kind: 'line', x1: 0, y1: 34, x2: 0, y2: 40 });
    }
    prims.push({ kind: 'rect', x: -36, y: -34, w: 72, h: 68, fill: 'bg' });
    // Standard JIS/IEC qualifying symbol (∞ for op-amp, hysteresis or > for comparator)
    if (isComparator && comp.props.comparatorHysteresis !== false) {
      prims.push({
        kind: 'polyline',
        points: [
          { x: -4, y: 8 },
          { x: 10, y: 8 },
          { x: 14, y: -8 },
          { x: 22, y: -8 },
        ],
        widthScale: 0.9,
      });
      prims.push({
        kind: 'polyline',
        points: [
          { x: 2, y: 8 },
          { x: 6, y: -8 },
          { x: 16, y: -8 },
        ],
        widthScale: 0.9,
      });
    } else {
      prims.push({
        kind: 'text',
        x: 4,
        y: -14,
        text: isComparator ? '≷' : '∞',
        fontSize: 18,
        bold: false,
        keepUpright: true,
      });
    }
    // Input signs inside left edge
    prims.push({ kind: 'line', x1: -30, y1: minusY, x2: -20, y2: minusY, widthScale: 1.0 });
    prims.push({ kind: 'line', x1: -30, y1: plusY, x2: -20, y2: plusY, widthScale: 1.0 });
    prims.push({ kind: 'line', x1: -25, y1: plusY - 5, x2: -25, y2: plusY + 5, widthScale: 1.0 });
  } else {
    // True equilateral triangle: side L = 76 (-38..+38), height H = 76 * sqrt(3)/2 = 65.82 (-34..+31.82)
    const leftX = -34;
    const tipX = 31.82;
    const halfH = 38;
    prims.push({ kind: 'line', x1: -60, y1: -20, x2: leftX, y2: -20 });
    prims.push({ kind: 'line', x1: -60, y1: 20, x2: leftX, y2: 20 });
    prims.push({ kind: 'line', x1: tipX, y1: 0, x2: 60, y2: 0 });
    if (comp.props.opampPowerPins) {
      // Intersection of x = 0 with triangle edges: y = ±halfH * (tipX / (tipX - leftX)) ≈ ±18.37
      const edgeY = (halfH * tipX) / (tipX - leftX);
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -edgeY });
      prims.push({ kind: 'line', x1: 0, y1: edgeY, x2: 0, y2: 40 });
    }
    prims.push({
      kind: 'polyline',
      points: [
        { x: leftX, y: -halfH },
        { x: tipX, y: 0 },
        { x: leftX, y: halfH },
      ],
      close: true,
      fill: 'bg',
    });
    // Input signs
    prims.push({ kind: 'line', x1: -28, y1: minusY, x2: -19, y2: minusY, widthScale: 1.0 });
    prims.push({ kind: 'line', x1: -28, y1: plusY, x2: -19, y2: plusY, widthScale: 1.0 });
    prims.push({
      kind: 'line',
      x1: -23.5,
      y1: plusY - 4.5,
      x2: -23.5,
      y2: plusY + 4.5,
      widthScale: 1.0,
    });

    // Comparator hysteresis symbol inside triangle
    if (isComparator && comp.props.comparatorHysteresis !== false) {
      prims.push({
        kind: 'polyline',
        points: [
          { x: -12, y: 6 },
          { x: 0, y: 6 },
          { x: 4, y: -6 },
          { x: 10, y: -6 },
        ],
        widthScale: 0.85,
      });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -6, y: 6 },
          { x: -2, y: -6 },
          { x: 6, y: -6 },
        ],
        widthScale: 0.85,
      });
    }
  }
}

/**
 * Generate local-space vector primitives for a component under the chosen standard
 * (`iec` = IEC 60617 / JIS C 0617, `ieee` = IEEE/ANSI, `jis-legacy` = 旧JIS 慣用).
 *
 * When `connectedPinIds` is provided (from sheet wires), components with adaptive pins
 * (such as `CTRL_SUM`) automatically hide unused leads and render arrows/signs cleanly.
 */
export function buildSymbolPrimitives(
  comp: ComponentInstance,
  globalStandard: SymbolStandard,
  connectedPinIds?: ReadonlySet<string>,
): SymbolPrimitive[] {
  const std = resolveComponentStandard(comp, globalStandard);
  const isZigzag = std === 'ieee' || std === 'jis-legacy';
  const prims: SymbolPrimitive[] = [];

  switch (comp.type) {
    // --- Passive: Resistors ---
    case 'RESISTOR': {
      pushResistorBody(prims, isZigzag);
      break;
    }

    case 'VARIABLE_RESISTOR': {
      pushResistorBody(prims, isZigzag);
      pushDiagonalArrow(prims);
      break;
    }

    case 'TRIMMER_RESISTOR': {
      pushResistorBody(prims, isZigzag);
      pushTrimmerBar(prims);
      break;
    }

    case 'POTENTIOMETER': {
      pushResistorBody(prims, isZigzag);
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -10 });
      prims.push(arrowHead(0, -8, 0, -24, 6.5));
      break;
    }

    case 'THERMISTOR': {
      pushResistorBody(prims, isZigzag);
      // IEC 60617 thermistor hockey-stick diagonal bar
      prims.push({
        kind: 'polyline',
        points: [
          { x: -20, y: 15 },
          { x: -12, y: 15 },
          { x: 16, y: -15 },
        ],
        widthScale: 0.95,
      });
      const isPtc = comp.props.thermistorType === 'ptc';
      prims.push({
        kind: 'text',
        x: 20,
        y: -15,
        text: isPtc ? '+t°' : '-t°',
        fontSize: 9,
        keepUpright: true,
      });
      break;
    }

    case 'LDR': {
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 22, fill: 'bg', widthScale: 0.8 });
      pushResistorBody(prims, isZigzag);
      // Two incoming light arrows from top-left
      prims.push({ kind: 'line', x1: -24, y1: -24, x2: -14, y2: -14, widthScale: 0.85 });
      prims.push(arrowHead(-12, -12, -24, -24, 4.8));
      prims.push({ kind: 'line', x1: -15, y1: -28, x2: -5, y2: -18, widthScale: 0.85 });
      prims.push(arrowHead(-3, -16, -15, -28, 4.8));
      break;
    }

    // --- Passive: Capacitors ---
    case 'CAPACITOR': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -5, y2: 0 });
      prims.push({ kind: 'line', x1: -5, y1: -14, x2: -5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: -14, x2: 5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: 0, x2: 40, y2: 0 });
      break;
    }

    case 'CAPACITOR_POL': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -5, y2: 0 });
      prims.push({ kind: 'line', x1: 5, y1: 0, x2: 40, y2: 0 });
      // '+' mark on anode side
      prims.push({ kind: 'line', x1: -18, y1: -11, x2: -12, y2: -11, widthScale: 0.85 });
      prims.push({ kind: 'line', x1: -15, y1: -14, x2: -15, y2: -8, widthScale: 0.85 });
      if (std === 'iec') {
        prims.push({ kind: 'rect', x: -9, y: -14, w: 4, h: 28, fill: 'bg' });
        prims.push({ kind: 'rect', x: 5, y: -14, w: 4, h: 28, fill: 'stroke' });
      } else {
        prims.push({ kind: 'line', x1: -5, y1: -14, x2: -5, y2: 14, widthScale: 1.25 });
        prims.push({ kind: 'path', d: 'M 9 -14 Q 2 0 9 14', widthScale: 1.25 });
      }
      break;
    }

    case 'VARIABLE_CAPACITOR': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -5, y2: 0 });
      prims.push({ kind: 'line', x1: -5, y1: -14, x2: -5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: -14, x2: 5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: 0, x2: 40, y2: 0 });
      pushDiagonalArrow(prims);
      break;
    }

    case 'TRIMMER_CAPACITOR': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -5, y2: 0 });
      prims.push({ kind: 'line', x1: -5, y1: -14, x2: -5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: -14, x2: 5, y2: 14, widthScale: 1.25 });
      prims.push({ kind: 'line', x1: 5, y1: 0, x2: 40, y2: 0 });
      pushTrimmerBar(prims);
      break;
    }

    // --- Passive: Inductors & Transformers ---
    case 'INDUCTOR': {
      pushInductorBody(prims, std);
      break;
    }

    case 'INDUCTOR_CORE': {
      pushInductorBody(prims, std);
      prims.push({ kind: 'line', x1: -22, y1: -11.5, x2: 22, y2: -11.5, widthScale: 1.0 });
      prims.push({ kind: 'line', x1: -22, y1: -15, x2: 22, y2: -15, widthScale: 1.0 });
      break;
    }

    case 'VARIABLE_INDUCTOR': {
      pushInductorBody(prims, std);
      pushDiagonalArrow(prims);
      break;
    }

    case 'TRANSFORMER': {
      prims.push({ kind: 'line', x1: -40, y1: -20, x2: -18, y2: -20 });
      prims.push({ kind: 'line', x1: -40, y1: 20, x2: -18, y2: 20 });
      for (let i = 0; i < 3; i++) {
        const cy = -13.33 + i * 13.33;
        prims.push({
          kind: 'arc',
          cx: -18,
          cy,
          r: 6.67,
          startAngle: -Math.PI / 2,
          endAngle: Math.PI / 2,
          ccw: false,
        });
      }
      prims.push({ kind: 'line', x1: -3, y1: -22, x2: -3, y2: 22 });
      prims.push({ kind: 'line', x1: 3, y1: -22, x2: 3, y2: 22 });
      prims.push({ kind: 'line', x1: 18, y1: -20, x2: 40, y2: -20 });
      prims.push({ kind: 'line', x1: 18, y1: 20, x2: 40, y2: 20 });
      for (let i = 0; i < 3; i++) {
        const cy = -13.33 + i * 13.33;
        prims.push({
          kind: 'arc',
          cx: 18,
          cy,
          r: 6.67,
          startAngle: Math.PI / 2,
          endAngle: (Math.PI * 3) / 2,
          ccw: false,
        });
      }
      prims.push({ kind: 'circle', cx: -24, cy: -14, r: 2, fill: 'stroke' });
      prims.push({ kind: 'circle', cx: 24, cy: -14, r: 2, fill: 'stroke' });
      break;
    }

    // --- Passive: Switches, Protection & Transducers ---
    case 'SWITCH_SPST': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -18, y2: 0 });
      prims.push({ kind: 'line', x1: 18, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'circle', cx: -15, cy: 0, r: 3, fill: 'bg' });
      prims.push({ kind: 'circle', cx: 15, cy: 0, r: 3, fill: 'bg' });
      if (comp.props.switchClosed) {
        prims.push({ kind: 'line', x1: -12, y1: -1, x2: 12, y2: -1, widthScale: 1.2 });
      } else {
        prims.push({ kind: 'line', x1: -13, y1: -2, x2: 14, y2: -15, widthScale: 1.2 });
      }
      break;
    }

    case 'SWITCH_SPDT': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -18, y2: 0 });
      prims.push({ kind: 'line', x1: 18, y1: -20, x2: 40, y2: -20 });
      prims.push({ kind: 'line', x1: 18, y1: 20, x2: 40, y2: 20 });
      prims.push({ kind: 'circle', cx: -15, cy: 0, r: 3, fill: 'bg' });
      prims.push({ kind: 'circle', cx: 15, cy: -20, r: 3, fill: 'bg' });
      prims.push({ kind: 'circle', cx: 15, cy: 20, r: 3, fill: 'bg' });
      if (comp.props.switchPosition === 'down') {
        prims.push({ kind: 'line', x1: -12, y1: 1.5, x2: 13, y2: 18, widthScale: 1.2 });
      } else {
        prims.push({ kind: 'line', x1: -12, y1: -1.5, x2: 13, y2: -18, widthScale: 1.2 });
      }
      break;
    }

    case 'PUSH_BUTTON': {
      const isNc = comp.props.pushButtonType === 'nc';
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -17, y2: 0 });
      prims.push({ kind: 'line', x1: 17, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'circle', cx: -14, cy: 0, r: 2.8, fill: 'bg' });
      prims.push({ kind: 'circle', cx: 14, cy: 0, r: 2.8, fill: 'bg' });
      const barY = isNc ? 4 : -9;
      prims.push({ kind: 'line', x1: -16, y1: barY, x2: 16, y2: barY, widthScale: 1.2 });
      prims.push({ kind: 'line', x1: 0, y1: barY, x2: 0, y2: -18, widthScale: 1.0 });
      prims.push({ kind: 'line', x1: -8, y1: -18, x2: 8, y2: -18, widthScale: 1.2 });
      break;
    }

    case 'FUSE': {
      if (std === 'iec') {
        prims.push({ kind: 'line', x1: -40, y1: 0, x2: 40, y2: 0 });
        prims.push({ kind: 'rect', x: -20, y: -7, w: 40, h: 14, fill: 'none' });
      } else {
        prims.push({ kind: 'line', x1: -40, y1: 0, x2: -20, y2: 0 });
        prims.push({ kind: 'line', x1: 20, y1: 0, x2: 40, y2: 0 });
        prims.push({ kind: 'path', d: 'M -20 0 C -12 -14, -4 -14, 0 0 C 4 14, 12 14, 20 0' });
        prims.push({ kind: 'circle', cx: -20, cy: 0, r: 2.2, fill: 'bg' });
        prims.push({ kind: 'circle', cx: 20, cy: 0, r: 2.2, fill: 'bg' });
      }
      break;
    }

    case 'CRYSTAL': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -11, y2: 0 });
      prims.push({ kind: 'line', x1: 11, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'line', x1: -11, y1: -12, x2: -11, y2: 12, widthScale: 1.2 });
      prims.push({ kind: 'line', x1: 11, y1: -12, x2: 11, y2: 12, widthScale: 1.2 });
      prims.push({ kind: 'rect', x: -6, y: -15, w: 12, h: 30, fill: 'bg' });
      break;
    }

    case 'LAMP': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -16, y2: 0 });
      prims.push({ kind: 'line', x1: 16, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 16, fill: 'bg' });
      prims.push({ kind: 'line', x1: -11.3, y1: -11.3, x2: 11.3, y2: 11.3 });
      prims.push({ kind: 'line', x1: 11.3, y1: -11.3, x2: -11.3, y2: 11.3 });
      break;
    }

    case 'SPEAKER': {
      prims.push({ kind: 'line', x1: -40, y1: -20, x2: -14, y2: -20 });
      prims.push({ kind: 'line', x1: -14, y1: -20, x2: -14, y2: -12 });
      prims.push({ kind: 'line', x1: -40, y1: 20, x2: -14, y2: 20 });
      prims.push({ kind: 'line', x1: -14, y1: 20, x2: -14, y2: 12 });
      prims.push({ kind: 'rect', x: -14, y: -13, w: 14, h: 26, fill: 'bg' });
      prims.push({
        kind: 'polyline',
        points: [
          { x: 0, y: -13 },
          { x: 20, y: -26 },
          { x: 20, y: 26 },
          { x: 0, y: 13 },
        ],
        close: true,
        fill: 'bg',
      });
      break;
    }

    // --- Sources & Power ---
    case 'DC_VOLTAGE': {
      const styleOpt = comp.props.dcSourceStyle ?? 'auto';
      const resolved = styleOpt === 'auto' ? (std === 'jis-legacy' ? 'cell' : 'circle') : styleOpt;
      if (resolved === 'cell') {
        pushBatteryCell(prims, false);
      } else if (resolved === 'battery') {
        pushBatteryCell(prims, true);
      } else {
        prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -20 });
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 40 });
        prims.push({ kind: 'circle', cx: 0, cy: 0, r: 20, fill: 'bg' });
        prims.push({ kind: 'line', x1: -4.5, y1: -8, x2: 4.5, y2: -8, widthScale: 0.9 });
        prims.push({ kind: 'line', x1: 0, y1: -12.5, x2: 0, y2: -3.5, widthScale: 0.9 });
        prims.push({ kind: 'line', x1: -4.5, y1: 9, x2: 4.5, y2: 9, widthScale: 0.9 });
      }
      break;
    }

    case 'BATTERY': {
      pushBatteryCell(prims, comp.props.batteryStyle === 'multi');
      break;
    }

    case 'AC_VOLTAGE': {
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -20 });
      prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 40 });
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 20, fill: 'bg' });
      prims.push({ kind: 'path', d: 'M -11 0 C -7 -11, -3 -11, 0 0 C 3 11, 7 11, 11 0' });
      break;
    }

    case 'PULSE_SOURCE': {
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -20 });
      prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 40 });
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 20, fill: 'bg' });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -12, y: 5 },
          { x: -6, y: 5 },
          { x: -6, y: -6 },
          { x: 5, y: -6 },
          { x: 5, y: 5 },
          { x: 12, y: 5 },
        ],
        widthScale: 0.95,
      });
      break;
    }

    case 'CURRENT_SOURCE': {
      const styleOpt = comp.props.currentSourceStyle ?? 'auto';
      const resolved = styleOpt === 'auto' ? (std === 'iec' ? 'iec-bar' : 'arrow') : styleOpt;
      if (resolved === 'double-circle') {
        // Classic textbook double overlapping circles current source
        prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -21 });
        prims.push({ kind: 'line', x1: 0, y1: 21, x2: 0, y2: 40 });
        prims.push({ kind: 'circle', cx: 0, cy: -7.5, r: 13.5, fill: 'bg' });
        prims.push({ kind: 'circle', cx: 0, cy: 7.5, r: 13.5, fill: 'none' });
        prims.push({ kind: 'line', x1: 21, y1: 11, x2: 21, y2: -9, widthScale: 0.85 });
        prims.push(arrowHead(21, -12, 21, 11, 5.5));
      } else {
        prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -20 });
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 40 });
        prims.push({ kind: 'circle', cx: 0, cy: 0, r: 20, fill: 'bg' });
        if (resolved === 'iec-bar') {
          prims.push({ kind: 'line', x1: -20, y1: 0, x2: 20, y2: 0 });
          prims.push({ kind: 'line', x1: 26, y1: 10, x2: 26, y2: -10, widthScale: 0.85 });
          prims.push(arrowHead(26, -12, 26, 10, 5.5));
        } else {
          prims.push({ kind: 'line', x1: 0, y1: 12, x2: 0, y2: -9 });
          prims.push(arrowHead(0, -12, 0, 12, 6.5));
        }
      }
      break;
    }

    case 'DEP_VOLTAGE': {
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -22 });
      prims.push({ kind: 'line', x1: 0, y1: 22, x2: 0, y2: 40 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: 0, y: -22 },
          { x: 22, y: 0 },
          { x: 0, y: 22 },
          { x: -22, y: 0 },
        ],
        close: true,
        fill: 'bg',
      });
      prims.push({ kind: 'line', x1: -4, y1: -7, x2: 4, y2: -7, widthScale: 0.9 });
      prims.push({ kind: 'line', x1: 0, y1: -11, x2: 0, y2: -3, widthScale: 0.9 });
      prims.push({ kind: 'line', x1: -4, y1: 8, x2: 4, y2: 8, widthScale: 0.9 });
      break;
    }

    case 'DEP_CURRENT': {
      prims.push({ kind: 'line', x1: 0, y1: -40, x2: 0, y2: -22 });
      prims.push({ kind: 'line', x1: 0, y1: 22, x2: 0, y2: 40 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: 0, y: -22 },
          { x: 22, y: 0 },
          { x: 0, y: 22 },
          { x: -22, y: 0 },
        ],
        close: true,
        fill: 'bg',
      });
      prims.push({ kind: 'line', x1: 0, y1: 11, x2: 0, y2: -8 });
      prims.push(arrowHead(0, -12, 0, 11, 6));
      break;
    }

    case 'GND': {
      prims.push({ kind: 'line', x1: 0, y1: -20, x2: 0, y2: 0 });
      prims.push({ kind: 'line', x1: -14, y1: 0, x2: 14, y2: 0, widthScale: 1.15 });
      prims.push({ kind: 'line', x1: -9, y1: 5.5, x2: 9, y2: 5.5, widthScale: 1.05 });
      prims.push({ kind: 'line', x1: -4, y1: 11, x2: 4, y2: 11, widthScale: 1.0 });
      break;
    }

    case 'GND_SIGNAL': {
      prims.push({ kind: 'line', x1: 0, y1: -20, x2: 0, y2: -2 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -12, y: -2 },
          { x: 12, y: -2 },
          { x: 0, y: 15 },
        ],
        close: true,
        fill: 'bg',
      });
      break;
    }

    case 'GND_CHASSIS': {
      prims.push({ kind: 'line', x1: 0, y1: -20, x2: 0, y2: 0 });
      prims.push({ kind: 'line', x1: -12, y1: 0, x2: 12, y2: 0, widthScale: 1.1 });
      prims.push({ kind: 'line', x1: -12, y1: 0, x2: -17, y2: 10 });
      prims.push({ kind: 'line', x1: 0, y1: 0, x2: -5, y2: 10 });
      prims.push({ kind: 'line', x1: 12, y1: 0, x2: 7, y2: 10 });
      break;
    }

    case 'VCC': {
      const style = comp.props.vccStyle ?? 'bar';
      if (style === 'arrow') {
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: -4 });
        prims.push({
          kind: 'polyline',
          points: [
            { x: -8, y: 2 },
            { x: 0, y: -8 },
            { x: 8, y: 2 },
          ],
        });
      } else if (style === 'circle') {
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 2 });
        prims.push({ kind: 'circle', cx: 0, cy: -2, r: 4, fill: 'bg' });
      } else if (style === 'bar-circle') {
        // Horizontal power rail bar combined with open circle node (clean even on transparent SVG)
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: 2 });
        prims.push({ kind: 'line', x1: -13, y1: -2, x2: -4, y2: -2, widthScale: 1.3 });
        prims.push({ kind: 'line', x1: 4, y1: -2, x2: 13, y2: -2, widthScale: 1.3 });
        prims.push({ kind: 'circle', cx: 0, cy: -2, r: 4, fill: 'bg', widthScale: 1.1 });
      } else {
        prims.push({ kind: 'line', x1: 0, y1: 20, x2: 0, y2: -2 });
        prims.push({ kind: 'line', x1: -12, y1: -2, x2: 12, y2: -2, widthScale: 1.35 });
      }
      break;
    }

    // --- Semiconductors: Diodes ---
    case 'DIODE':
    case 'ZENER_DIODE':
    case 'LED':
    case 'SCHOTTKY_DIODE':
    case 'PHOTODIODE':
    case 'VARACTOR_DIODE':
    case 'TUNNEL_DIODE': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -10, y2: 0 });
      prims.push({
        kind: 'line',
        x1: comp.type === 'VARACTOR_DIODE' ? 14 : 10,
        y1: 0,
        x2: 40,
        y2: 0,
      });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -10, y: -11 },
          { x: 10, y: 0 },
          { x: -10, y: 11 },
        ],
        close: true,
        fill: std === 'ieee' ? 'stroke' : 'bg',
      });
      if (comp.type === 'ZENER_DIODE') {
        prims.push({
          kind: 'polyline',
          points: [
            { x: 5, y: -14 },
            { x: 10, y: -11 },
            { x: 10, y: 11 },
            { x: 15, y: 14 },
          ],
          widthScale: 1.15,
        });
      } else if (comp.type === 'SCHOTTKY_DIODE') {
        prims.push({
          kind: 'polyline',
          points: [
            { x: 6, y: -8 },
            { x: 6, y: -12 },
            { x: 10, y: -12 },
            { x: 10, y: 12 },
            { x: 14, y: 12 },
            { x: 14, y: 8 },
          ],
          widthScale: 1.1,
        });
      } else if (comp.type === 'TUNNEL_DIODE') {
        prims.push({
          kind: 'polyline',
          points: [
            { x: 5, y: -11 },
            { x: 10, y: -11 },
            { x: 10, y: 11 },
            { x: 5, y: 11 },
          ],
          widthScale: 1.15,
        });
      } else if (comp.type === 'VARACTOR_DIODE') {
        prims.push({ kind: 'line', x1: 10, y1: -11, x2: 10, y2: 11, widthScale: 1.2 });
        prims.push({ kind: 'line', x1: 14.5, y1: -11, x2: 14.5, y2: 11, widthScale: 1.2 });
      } else {
        prims.push({ kind: 'line', x1: 10, y1: -11, x2: 10, y2: 11, widthScale: 1.25 });
      }
      if (comp.type === 'LED') {
        prims.push({ kind: 'line', x1: -1, y1: -14, x2: 8, y2: -23, widthScale: 0.85 });
        prims.push(arrowHead(10, -25, -1, -14, 5));
        prims.push({ kind: 'line', x1: 6, y1: -10, x2: 15, y2: -19, widthScale: 0.85 });
        prims.push(arrowHead(17, -21, 6, -10, 5));
      } else if (comp.type === 'PHOTODIODE') {
        prims.push({ kind: 'line', x1: -12, y1: -24, x2: -3, y2: -15, widthScale: 0.85 });
        prims.push(arrowHead(-1, -13, -12, -24, 5));
        prims.push({ kind: 'line', x1: -4, y1: -27, x2: 5, y2: -18, widthScale: 0.85 });
        prims.push(arrowHead(7, -16, -4, -27, 5));
      }
      break;
    }

    // --- Semiconductors: BJT / MOSFET / JFET / SCR ---
    case 'BJT_NPN':
    case 'BJT_PNP': {
      if (std === 'iec' || std === 'jis-legacy') {
        prims.push({ kind: 'circle', cx: 3, cy: 0, r: 24, fill: 'bg', widthScale: 0.85 });
      }
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -8, y2: 0 });
      prims.push({ kind: 'line', x1: -8, y1: -16, x2: -8, y2: 16, widthScale: 1.6 });
      prims.push({ kind: 'line', x1: -8, y1: -7, x2: 20, y2: -24 });
      prims.push({ kind: 'line', x1: 20, y1: -24, x2: 20, y2: -40 });
      prims.push({ kind: 'line', x1: -8, y1: 7, x2: 20, y2: 24 });
      prims.push({ kind: 'line', x1: 20, y1: 24, x2: 20, y2: 40 });
      if (comp.type === 'BJT_NPN') {
        prims.push(arrowHead(15, 21, -8, 7, 7));
      } else {
        prims.push(arrowHead(-3, 10, 20, 24, 7));
      }
      break;
    }

    case 'MOSFET_N':
    case 'MOSFET_P': {
      const style = comp.props.mosfetStyle ?? (comp.props.mosfetShowBulk ? 'ic-4pin' : 'discrete');
      const circleMode = comp.props.mosfetCircle ?? 'auto';
      const showCircle =
        circleMode === 'show' ||
        (circleMode === 'auto' && style === 'discrete' && (std === 'iec' || std === 'jis-legacy'));

      if (showCircle) {
        prims.push({ kind: 'circle', cx: 4, cy: 0, r: 25, fill: 'bg', widthScale: 0.8 });
      }

      const isNmos = comp.type === 'MOSFET_N';

      if (style === 'ic-4pin') {
        // Integrated-circuit 4-terminal MOSFET: continuous S-B-D channel + independent bulk (B) pin
        prims.push({ kind: 'line', x1: -40, y1: 0, x2: -13, y2: 0 });
        prims.push({ kind: 'line', x1: -13, y1: -16, x2: -13, y2: 16, widthScale: 1.25 });
        prims.push({ kind: 'line', x1: -6, y1: -16, x2: -6, y2: 16, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: -14, x2: 20, y2: -14 });
        prims.push({ kind: 'line', x1: 20, y1: -14, x2: 20, y2: -40 });
        prims.push({ kind: 'line', x1: -6, y1: 14, x2: 20, y2: 14 });
        prims.push({ kind: 'line', x1: 20, y1: 14, x2: 20, y2: 40 });
        // Independent bulk / back-gate terminal extending right to (40, 0)
        prims.push({ kind: 'line', x1: -6, y1: 0, x2: 40, y2: 0 });
        if (isNmos) {
          prims.push(arrowHead(-5, 0, 14, 0, 6.5));
        } else {
          prims.push(arrowHead(14, 0, -5, 0, 6.5));
        }
      } else if (style === 'ic-3pin') {
        // Integrated-circuit 3-terminal MOSFET (Razavi/Sedra-Smith): continuous channel, no bulk, arrow on source
        prims.push({ kind: 'line', x1: -40, y1: 0, x2: -13, y2: 0 });
        prims.push({ kind: 'line', x1: -13, y1: -16, x2: -13, y2: 16, widthScale: 1.25 });
        prims.push({ kind: 'line', x1: -6, y1: -16, x2: -6, y2: 16, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: -14, x2: 20, y2: -14 });
        prims.push({ kind: 'line', x1: 20, y1: -14, x2: 20, y2: -40 });
        prims.push({ kind: 'line', x1: -6, y1: 14, x2: 20, y2: 14 });
        prims.push({ kind: 'line', x1: 20, y1: 14, x2: 20, y2: 40 });
        if (isNmos) {
          // NMOS: current arrow pointing outward on source leg
          prims.push(arrowHead(15, 14, -4, 14, 6.2));
        } else {
          // PMOS: current arrow pointing inward from source leg toward channel
          prims.push(arrowHead(-4, 14, 15, 14, 6.2));
        }
      } else if (style === 'ic-digital') {
        // Digital CMOS shorthand: continuous channel, no bulk, inversion bubble on PMOS gate
        if (isNmos) {
          prims.push({ kind: 'line', x1: -40, y1: 0, x2: -13, y2: 0 });
        } else {
          prims.push({ kind: 'line', x1: -40, y1: 0, x2: -21, y2: 0 });
          prims.push({ kind: 'circle', cx: -17, cy: 0, r: 4, fill: 'bg', widthScale: 1.05 });
        }
        prims.push({ kind: 'line', x1: -13, y1: -16, x2: -13, y2: 16, widthScale: 1.25 });
        prims.push({ kind: 'line', x1: -6, y1: -16, x2: -6, y2: 16, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: -14, x2: 20, y2: -14 });
        prims.push({ kind: 'line', x1: 20, y1: -14, x2: 20, y2: -40 });
        prims.push({ kind: 'line', x1: -6, y1: 14, x2: 20, y2: 14 });
        prims.push({ kind: 'line', x1: 20, y1: 14, x2: 20, y2: 40 });
      } else {
        // Discrete enhancement-mode MOSFET: 3-segment channel + bulk internally tied to source
        prims.push({ kind: 'line', x1: -40, y1: 0, x2: -13, y2: 0 });
        prims.push({ kind: 'line', x1: -13, y1: -16, x2: -13, y2: 16, widthScale: 1.25 });
        prims.push({ kind: 'line', x1: -6, y1: -18, x2: -6, y2: -9, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: -4.5, x2: -6, y2: 4.5, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: 9, x2: -6, y2: 18, widthScale: 1.35 });
        prims.push({ kind: 'line', x1: -6, y1: -14, x2: 20, y2: -14 });
        prims.push({ kind: 'line', x1: 20, y1: -14, x2: 20, y2: -40 });
        prims.push({ kind: 'line', x1: -6, y1: 14, x2: 20, y2: 14 });
        prims.push({ kind: 'line', x1: 20, y1: 14, x2: 20, y2: 40 });
        prims.push({ kind: 'line', x1: -6, y1: 0, x2: 20, y2: 0 });
        prims.push({ kind: 'line', x1: 20, y1: 0, x2: 20, y2: 14 });
        prims.push({ kind: 'circle', cx: 20, cy: 14, r: 2, fill: 'stroke' });
        if (isNmos) {
          prims.push(arrowHead(-5, 0, 14, 0, 6.5));
        } else {
          prims.push(arrowHead(13, 0, -5, 0, 6.5));
        }
      }
      break;
    }

    case 'JFET_N':
    case 'JFET_P': {
      if (std === 'iec' || std === 'jis-legacy') {
        prims.push({ kind: 'circle', cx: 4, cy: 0, r: 24, fill: 'bg', widthScale: 0.8 });
      }
      // Solid channel bar
      prims.push({ kind: 'line', x1: -6, y1: -18, x2: -6, y2: 18, widthScale: 1.5 });
      // Gate lead & arrow
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -6, y2: 0 });
      if (comp.type === 'JFET_N') {
        prims.push(arrowHead(-7, 0, -24, 0, 6.5));
      } else {
        prims.push(arrowHead(-20, 0, -6, 0, 6.5));
      }
      // Drain & Source
      prims.push({ kind: 'line', x1: -6, y1: -14, x2: 20, y2: -14 });
      prims.push({ kind: 'line', x1: 20, y1: -14, x2: 20, y2: -40 });
      prims.push({ kind: 'line', x1: -6, y1: 14, x2: 20, y2: 14 });
      prims.push({ kind: 'line', x1: 20, y1: 14, x2: 20, y2: 40 });
      break;
    }

    case 'SCR': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -10, y2: 0 });
      prims.push({ kind: 'line', x1: 10, y1: 0, x2: 40, y2: 0 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -10, y: -11 },
          { x: 10, y: 0 },
          { x: -10, y: 11 },
        ],
        close: true,
        fill: std === 'ieee' ? 'stroke' : 'bg',
      });
      prims.push({ kind: 'line', x1: 10, y1: -11, x2: 10, y2: 11, widthScale: 1.25 });
      // Gate lead angled from cathode bar
      prims.push({
        kind: 'polyline',
        points: [
          { x: 10, y: 7 },
          { x: 20, y: 18 },
          { x: 20, y: 40 },
        ],
      });
      break;
    }

    // --- Analog IC & Meters ---
    case 'OPAMP': {
      pushOpampSymbol(prims, comp, false);
      break;
    }

    case 'COMPARATOR': {
      pushOpampSymbol(prims, comp, true);
      break;
    }

    case 'BUFFER_AMP': {
      // Equilateral triangle: side 50.8 (-25.4..25.4), height 44 (-22..+22)
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -22, y2: 0 });
      prims.push({ kind: 'line', x1: 22, y1: 0, x2: 40, y2: 0 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -22, y: -25.4 },
          { x: 22, y: 0 },
          { x: -22, y: 25.4 },
        ],
        close: true,
        fill: 'bg',
      });
      break;
    }

    case 'IC_GENERIC': {
      const { halfW, halfH, pins } = computeGenericIcLayout(comp);
      // Pin leads from body wall to 20px-grid pin tip
      for (const p of pins) {
        if (p.side === 'left') {
          prims.push({ kind: 'line', x1: p.dx, y1: p.dy, x2: -halfW, y2: p.dy });
        } else if (p.side === 'right') {
          prims.push({ kind: 'line', x1: halfW, y1: p.dy, x2: p.dx, y2: p.dy });
        } else if (p.side === 'top') {
          prims.push({ kind: 'line', x1: p.dx, y1: p.dy, x2: p.dx, y2: -halfH });
        } else {
          prims.push({ kind: 'line', x1: p.dx, y1: halfH, x2: p.dx, y2: p.dy });
        }
      }
      // Rectangular IC body
      prims.push({
        kind: 'rect',
        x: -halfW,
        y: -halfH,
        w: halfW * 2,
        h: halfH * 2,
        fill: 'bg',
      });
      // Pin labels inside body + optional pin numbers just outside wall
      for (const p of pins) {
        if (p.name) {
          if (p.side === 'left') {
            prims.push({
              kind: 'text',
              x: -halfW + 6,
              y: p.dy,
              text: p.name,
              fontSize: 9.5,
              align: 'left',
              keepUpright: true,
            });
          } else if (p.side === 'right') {
            prims.push({
              kind: 'text',
              x: halfW - 6,
              y: p.dy,
              text: p.name,
              fontSize: 9.5,
              align: 'right',
              keepUpright: true,
            });
          } else if (p.side === 'top') {
            prims.push({
              kind: 'text',
              x: p.dx,
              y: -halfH + 10,
              text: p.name,
              fontSize: 9,
              align: 'center',
              keepUpright: true,
            });
          } else {
            prims.push({
              kind: 'text',
              x: p.dx,
              y: halfH - 10,
              text: p.name,
              fontSize: 9,
              align: 'center',
              keepUpright: true,
            });
          }
        }
        if (p.number) {
          if (p.side === 'left') {
            prims.push({
              kind: 'text',
              x: -halfW - 5,
              y: p.dy - 6,
              text: p.number,
              fontSize: 8,
              align: 'right',
              keepUpright: true,
            });
          } else if (p.side === 'right') {
            prims.push({
              kind: 'text',
              x: halfW + 5,
              y: p.dy - 6,
              text: p.number,
              fontSize: 8,
              align: 'left',
              keepUpright: true,
            });
          } else if (p.side === 'top') {
            prims.push({
              kind: 'text',
              x: p.dx + 6,
              y: -halfH - 6,
              text: p.number,
              fontSize: 8,
              align: 'left',
              keepUpright: true,
            });
          } else {
            prims.push({
              kind: 'text',
              x: p.dx + 6,
              y: halfH + 7,
              text: p.number,
              fontSize: 8,
              align: 'left',
              keepUpright: true,
            });
          }
        }
      }
      break;
    }

    case 'VOLTMETER':
    case 'AMMETER':
    case 'OHMMETER': {
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -18, y2: 0 });
      prims.push({ kind: 'line', x1: 18, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 18, fill: 'bg' });
      const letter = comp.type === 'VOLTMETER' ? 'V' : comp.type === 'AMMETER' ? 'A' : 'Ω';
      prims.push({
        kind: 'text',
        x: 0,
        y: 0,
        text: letter,
        fontSize: 16,
        bold: true,
        keepUpright: true,
      });
      break;
    }

    case 'WATTMETER': {
      prims.push({ kind: 'line', x1: -40, y1: -20, x2: -14, y2: -20 });
      prims.push({ kind: 'line', x1: -14, y1: -20, x2: -14, y2: -12 });
      prims.push({ kind: 'line', x1: -40, y1: 20, x2: -14, y2: 20 });
      prims.push({ kind: 'line', x1: -14, y1: 20, x2: -14, y2: 12 });
      prims.push({ kind: 'line', x1: 14, y1: -12, x2: 14, y2: -20 });
      prims.push({ kind: 'line', x1: 14, y1: -20, x2: 40, y2: -20 });
      prims.push({ kind: 'line', x1: 14, y1: 12, x2: 14, y2: 20 });
      prims.push({ kind: 'line', x1: 14, y1: 20, x2: 40, y2: 20 });
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 20, fill: 'bg' });
      prims.push({
        kind: 'text',
        x: 0,
        y: 0,
        text: 'W',
        fontSize: 15,
        bold: true,
        keepUpright: true,
      });
      break;
    }

    case 'OSCILLOSCOPE': {
      prims.push({ kind: 'line', x1: -40, y1: -20, x2: -22, y2: -20 });
      prims.push({ kind: 'line', x1: -40, y1: 20, x2: -22, y2: 20 });
      prims.push({ kind: 'rect', x: -22, y: -24, w: 46, h: 48, fill: 'bg' });
      prims.push({ kind: 'rect', x: -16, y: -16, w: 34, h: 24, fill: 'none', widthScale: 0.75 });
      prims.push({
        kind: 'path',
        d: 'M -13 -4 C -9 -14, -5 -14, -1 -4 C 3 6, 7 6, 11 -4 C 13 -9, 14 -9, 15 -4',
        widthScale: 0.9,
      });
      prims.push({ kind: 'circle', cx: -8, cy: 16, r: 2.5, fill: 'none', widthScale: 0.75 });
      prims.push({ kind: 'circle', cx: 8, cy: 16, r: 2.5, fill: 'none', widthScale: 0.75 });
      break;
    }

    // --- Digital Logic Gates ---
    case 'LOGIC_AND':
    case 'LOGIC_OR':
    case 'LOGIC_NAND':
    case 'LOGIC_NOR':
    case 'LOGIC_XOR':
    case 'LOGIC_XNOR': {
      const hasBubble =
        comp.type === 'LOGIC_NAND' || comp.type === 'LOGIC_NOR' || comp.type === 'LOGIC_XNOR';
      const outStart = hasBubble ? 38 : 30;
      prims.push({ kind: 'line', x1: 30, y1: 0, x2: 60, y2: 0 });
      if (std === 'iec') {
        prims.push({ kind: 'line', x1: -60, y1: -20, x2: -30, y2: -20 });
        prims.push({ kind: 'line', x1: -60, y1: 20, x2: -30, y2: 20 });
        prims.push({ kind: 'rect', x: -30, y: -30, w: 60, h: 60, fill: 'bg' });
        const sym =
          comp.type === 'LOGIC_AND' || comp.type === 'LOGIC_NAND'
            ? '&'
            : comp.type === 'LOGIC_XOR' || comp.type === 'LOGIC_XNOR'
              ? '=1'
              : '≥1';
        prims.push({
          kind: 'text',
          x: 0,
          y: 0,
          text: sym,
          fontSize: 16,
          bold: true,
          keepUpright: true,
        });
      } else {
        if (comp.type === 'LOGIC_AND' || comp.type === 'LOGIC_NAND') {
          prims.push({ kind: 'line', x1: -60, y1: -20, x2: -32, y2: -20 });
          prims.push({ kind: 'line', x1: -60, y1: 20, x2: -32, y2: 20 });
          prims.push({
            kind: 'path',
            d: 'M -32 -28 L 2 -28 A 28 28 0 0 1 2 28 L -32 28 Z',
            fill: 'bg',
          });
        } else {
          const isXorFamily = comp.type === 'LOGIC_XOR' || comp.type === 'LOGIC_XNOR';
          const leadEnd = isXorFamily ? -34 : -26;
          prims.push({ kind: 'line', x1: -60, y1: -20, x2: leadEnd, y2: -20 });
          prims.push({ kind: 'line', x1: -60, y1: 20, x2: leadEnd, y2: 20 });
          if (isXorFamily) {
            prims.push({ kind: 'path', d: 'M -39 -28 Q -25 0 -39 28' });
          }
          prims.push({
            kind: 'path',
            d: 'M -32 -28 Q -18 0 -32 28 L -6 28 Q 18 24 30 0 Q 18 -24 -6 -28 Z',
            fill: 'bg',
          });
        }
      }
      if (hasBubble) {
        prims.push({ kind: 'circle', cx: outStart - 4, cy: 0, r: 4, fill: 'bg' });
      }
      break;
    }

    case 'LOGIC_NOT':
    case 'LOGIC_BUF': {
      const hasBubble = comp.type === 'LOGIC_NOT';
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -20, y2: 0 });
      prims.push({ kind: 'line', x1: 18, y1: 0, x2: 40, y2: 0 });
      if (std === 'iec') {
        prims.push({ kind: 'rect', x: -20, y: -18, w: 38, h: 36, fill: 'bg' });
        prims.push({
          kind: 'text',
          x: -1,
          y: 0,
          text: '1',
          fontSize: 15,
          bold: true,
          keepUpright: true,
        });
      } else {
        prims.push({
          kind: 'polyline',
          points: [
            { x: -20, y: -18 },
            { x: 18, y: 0 },
            { x: -20, y: 18 },
          ],
          close: true,
          fill: 'bg',
        });
      }
      if (hasBubble) {
        prims.push({ kind: 'circle', cx: 22, cy: 0, r: 4, fill: 'bg' });
      }
      break;
    }

    // --- Signal Processing (DSP) & RTL Datapath ---
    case 'DSP_ADDER':
    case 'DSP_MULTIPLIER': {
      const isMul = comp.type === 'DSP_MULTIPLIER';
      const showArrows = comp.props.sumShowArrows ?? true;
      const r = 14;
      const extOff = r + 9.5;
      const extLat = 10.5;
      const isRot90 = comp.rotation === 90 || comp.rotation === 270;

      const ports: Array<{
        id: 'left' | 'right' | 'top' | 'bottom';
        sign: SumPortSign;
        outerX: number;
        outerY: number;
        edgeX: number;
        edgeY: number;
        extSignX: number;
        extSignY: number;
      }> = [
        {
          id: 'left',
          sign: comp.props.sumLeftSign ?? '+',
          outerX: -40,
          outerY: 0,
          edgeX: -r,
          edgeY: 0,
          extSignX: -extOff,
          extSignY: -extLat,
        },
        {
          id: 'right',
          sign: comp.props.sumRightSign ?? 'out',
          outerX: 40,
          outerY: 0,
          edgeX: r,
          edgeY: 0,
          extSignX: extOff,
          extSignY: -extLat,
        },
        {
          id: 'top',
          sign: comp.props.sumTopSign ?? 'none',
          outerX: 0,
          outerY: -40,
          edgeX: 0,
          edgeY: -r,
          extSignX: extLat,
          extSignY: -extOff,
        },
        {
          id: 'bottom',
          sign: comp.props.sumBottomSign ?? '+',
          outerX: 0,
          outerY: 40,
          edgeX: 0,
          edgeY: r,
          extSignX: extLat,
          extSignY: extOff,
        },
      ];

      const hasAnyConnected = Boolean(connectedPinIds && connectedPinIds.size > 0);
      const activePorts = ports.filter((p) => {
        if (hasAnyConnected) return connectedPinIds!.has(p.id) || p.sign === 'out';
        return p.sign !== 'none';
      });

      for (const p of activePorts) {
        prims.push({ kind: 'line', x1: p.outerX, y1: p.outerY, x2: p.edgeX, y2: p.edgeY });
        if (p.sign !== 'out' && showArrows) {
          prims.push(arrowHead(p.edgeX, p.edgeY, p.outerX, p.outerY, 5.8));
        }
      }

      prims.push({ kind: 'circle', cx: 0, cy: 0, r, fill: 'bg' });

      if (isMul) {
        // Multiplier / Mixer: full-diameter diagonal cross (⊗)
        const d = r * 0.707;
        prims.push({ kind: 'line', x1: -d, y1: -d, x2: d, y2: d, widthScale: 1.05 });
        prims.push({ kind: 'line', x1: d, y1: -d, x2: -d, y2: d, widthScale: 1.05 });
      } else {
        // Adder: full-diameter plus cross (⊕) reaching the circle rim, matching multiplier (⊗)
        prims.push({ kind: 'line', x1: -r, y1: 0, x2: r, y2: 0, widthScale: 1.05 });
        prims.push({ kind: 'line', x1: 0, y1: -r, x2: 0, y2: r, widthScale: 1.05 });
        // Optional outside minus bars on subtracted inputs
        const half = 4.4;
        for (const p of activePorts) {
          if (p.sign !== '-') continue;
          if (isRot90) {
            prims.push({
              kind: 'line',
              x1: p.extSignX,
              y1: p.extSignY - half,
              x2: p.extSignX,
              y2: p.extSignY + half,
              widthScale: 1.08,
            });
          } else {
            prims.push({
              kind: 'line',
              x1: p.extSignX - half,
              y1: p.extSignY,
              x2: p.extSignX + half,
              y2: p.extSignY,
              widthScale: 1.08,
            });
          }
        }
      }
      break;
    }

    case 'DSP_DELAY': {
      // Compact square unit-delay block [z^{-1}]
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -22, y2: 0 });
      prims.push({ kind: 'line', x1: 22, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'rect', x: -22, y: -22, w: 44, h: 44, fill: 'bg' });
      break;
    }

    case 'DSP_DOWNSAMPLE':
    case 'DSP_UPSAMPLE': {
      const isDown = comp.type === 'DSP_DOWNSAMPLE';
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -22, y2: 0 });
      prims.push({ kind: 'line', x1: 22, y1: 0, x2: 40, y2: 0 });
      prims.push({ kind: 'rect', x: -22, y: -22, w: 44, h: 44, fill: 'bg' });
      const ax = -8;
      if (isDown) {
        prims.push({ kind: 'line', x1: ax, y1: -11, x2: ax, y2: 9, widthScale: 1.05 });
        prims.push(arrowHead(ax, 12, ax, -11, 5.8));
      } else {
        prims.push({ kind: 'line', x1: ax, y1: 11, x2: ax, y2: -9, widthScale: 1.05 });
        prims.push(arrowHead(ax, -12, ax, 11, 5.8));
      }
      const factor = (comp.value || (isDown ? 'M' : 'L')).trim();
      if (factor) {
        prims.push({
          kind: 'text',
          x: 7,
          y: 0,
          text: factor,
          fontSize: 13.5,
          italic: true,
          keepUpright: true,
        });
      }
      break;
    }

    case 'RTL_MUX': {
      const n = comp.props.muxInputs === 4 ? 4 : 2;
      const selTop = comp.props.muxSelSide === 'top';
      const leftHalfH = n === 4 ? 52 : 32;
      const rightHalfH = n === 4 ? 32 : 18;
      const slopeMidY = (leftHalfH + rightHalfH) / 2;
      const selOuterY = n === 4 ? 60 : 40;
      const inYs = n === 4 ? [-40, -20, 20, 40] : [-20, 20];

      for (const iy of inYs) {
        prims.push({ kind: 'line', x1: -40, y1: iy, x2: -20, y2: iy });
      }
      prims.push({ kind: 'line', x1: 20, y1: 0, x2: 40, y2: 0 });
      prims.push({
        kind: 'line',
        x1: 0,
        y1: selTop ? -selOuterY : selOuterY,
        x2: 0,
        y2: selTop ? -slopeMidY : slopeMidY,
      });

      // Trapezoid multiplexer body
      prims.push({
        kind: 'polyline',
        points: [
          { x: -20, y: -leftHalfH },
          { x: 20, y: -rightHalfH },
          { x: 20, y: rightHalfH },
          { x: -20, y: leftHalfH },
        ],
        close: true,
        fill: 'bg',
      });

      inYs.forEach((iy, idx) => {
        prims.push({
          kind: 'text',
          x: -12,
          y: iy,
          text: String(idx),
          fontSize: 9.5,
          keepUpright: true,
        });
      });
      break;
    }

    case 'RTL_REG': {
      prims.push({ kind: 'line', x1: -40, y1: -20, x2: -22, y2: -20 });
      prims.push({ kind: 'line', x1: -40, y1: 20, x2: -22, y2: 20 });
      prims.push({ kind: 'line', x1: 22, y1: -20, x2: 40, y2: -20 });
      if (comp.props.regShowQn) {
        prims.push({ kind: 'line', x1: 29, y1: 20, x2: 40, y2: 20 });
      }
      if (comp.props.regShowReset) {
        prims.push({ kind: 'line', x1: 0, y1: 30, x2: 0, y2: 40 });
      }
      if (comp.props.regShowEnable) {
        prims.push({ kind: 'line', x1: 0, y1: -30, x2: 0, y2: -40 });
      }

      // Register / D-FF rectangular body
      prims.push({ kind: 'rect', x: -22, y: -30, w: 44, h: 60, fill: 'bg' });

      // Clock edge chevron triangle on left wall at y = +20
      prims.push({
        kind: 'polyline',
        points: [
          { x: -22, y: 14 },
          { x: -13, y: 20 },
          { x: -22, y: 26 },
        ],
        widthScale: 0.95,
      });

      // Pin labels inside body
      prims.push({ kind: 'text', x: -13, y: -20, text: 'D', fontSize: 10.5, keepUpright: true });
      prims.push({ kind: 'text', x: 13, y: -20, text: 'Q', fontSize: 10.5, keepUpright: true });
      if (comp.props.regShowQn) {
        prims.push({ kind: 'circle', cx: 25.5, cy: 20, r: 3.5, fill: 'bg', widthScale: 1.0 });
        prims.push({ kind: 'text', x: 12, y: 20, text: '~{Q}', fontSize: 10, keepUpright: true });
      }
      if (comp.props.regShowReset) {
        prims.push({ kind: 'text', x: 0, y: 22, text: 'R', fontSize: 9.5, keepUpright: true });
      }
      if (comp.props.regShowEnable) {
        prims.push({ kind: 'text', x: 0, y: -22, text: 'EN', fontSize: 9, keepUpright: true });
      }
      break;
    }

    // --- Control Theory Block Diagram ---
    case 'CTRL_BLOCK':
    case 'CTRL_INTEGRATOR': {
      prims.push({ kind: 'line', x1: -60, y1: 0, x2: -44, y2: 0 });
      prims.push({ kind: 'line', x1: 44, y1: 0, x2: 60, y2: 0 });
      prims.push(arrowHead(-44, 0, -60, 0, 5.5));
      prims.push({ kind: 'rect', x: -44, y: -22, w: 88, h: 44, fill: 'bg' });
      break;
    }

    case 'CTRL_SATURATION': {
      prims.push({ kind: 'line', x1: -60, y1: 0, x2: -44, y2: 0 });
      prims.push({ kind: 'line', x1: 44, y1: 0, x2: 60, y2: 0 });
      prims.push(arrowHead(-44, 0, -60, 0, 5.5));
      prims.push({ kind: 'rect', x: -44, y: -22, w: 88, h: 44, fill: 'bg' });
      // Axes
      prims.push({ kind: 'line', x1: -32, y1: 0, x2: 32, y2: 0, widthScale: 0.55 });
      prims.push({ kind: 'line', x1: 0, y1: -16, x2: 0, y2: 16, widthScale: 0.55 });
      // Saturation curve
      prims.push({
        kind: 'polyline',
        points: [
          { x: -28, y: 12 },
          { x: -12, y: 12 },
          { x: 12, y: -12 },
          { x: 28, y: -12 },
        ],
        widthScale: 1.15,
      });
      break;
    }

    case 'CTRL_GAIN': {
      // Equilateral gain triangle: side 46 (-23..23), height 40 (-20..20)
      prims.push({ kind: 'line', x1: -40, y1: 0, x2: -20, y2: 0 });
      prims.push({ kind: 'line', x1: 20, y1: 0, x2: 40, y2: 0 });
      prims.push({
        kind: 'polyline',
        points: [
          { x: -20, y: -23 },
          { x: 20, y: 0 },
          { x: -20, y: 23 },
        ],
        close: true,
        fill: 'bg',
      });
      break;
    }

    case 'CTRL_SUM': {
      const style = comp.props.sumStyle ?? 'plain';
      const showArrows = comp.props.sumShowArrows ?? true;
      const r = style === 'cross' ? 13 : style === 'shaded' ? 10.5 : 9.5;
      const extOff = r + 9.5;
      const extLat = 10.5;
      const intOff = r * 0.58;
      const isRot90 = comp.rotation === 90 || comp.rotation === 270;

      const ports: Array<{
        id: 'left' | 'right' | 'top' | 'bottom';
        sign: SumPortSign;
        outerX: number;
        outerY: number;
        edgeX: number;
        edgeY: number;
        extSignX: number;
        extSignY: number;
        intSignX: number;
        intSignY: number;
        sectorStartAngle: number;
        sectorEndAngle: number;
      }> = [
        {
          id: 'left',
          sign: comp.props.sumLeftSign ?? '+',
          outerX: -40,
          outerY: 0,
          edgeX: -r,
          edgeY: 0,
          extSignX: -extOff,
          extSignY: -extLat,
          intSignX: -intOff,
          intSignY: 0,
          sectorStartAngle: (3 * Math.PI) / 4,
          sectorEndAngle: (5 * Math.PI) / 4,
        },
        {
          id: 'right',
          sign: comp.props.sumRightSign ?? 'out',
          outerX: 40,
          outerY: 0,
          edgeX: r,
          edgeY: 0,
          extSignX: extOff,
          extSignY: -extLat,
          intSignX: intOff,
          intSignY: 0,
          sectorStartAngle: -Math.PI / 4,
          sectorEndAngle: Math.PI / 4,
        },
        {
          id: 'top',
          sign: comp.props.sumTopSign ?? 'none',
          outerX: 0,
          outerY: -40,
          edgeX: 0,
          edgeY: -r,
          extSignX: extLat,
          extSignY: -extOff,
          intSignX: 0,
          intSignY: -intOff,
          sectorStartAngle: (5 * Math.PI) / 4,
          sectorEndAngle: (7 * Math.PI) / 4,
        },
        {
          id: 'bottom',
          sign: comp.props.sumBottomSign ?? '-',
          outerX: 0,
          outerY: 40,
          edgeX: 0,
          edgeY: r,
          extSignX: extLat,
          extSignY: extOff,
          intSignX: 0,
          intSignY: intOff,
          sectorStartAngle: Math.PI / 4,
          sectorEndAngle: (3 * Math.PI) / 4,
        },
      ];

      const hasAnyConnected = Boolean(connectedPinIds && connectedPinIds.size > 0);
      const activePorts = ports.filter((p) => {
        if (hasAnyConnected) {
          return connectedPinIds!.has(p.id) || p.sign === 'out';
        }
        // When detached (e.g. palette preview or freshly dropped), show configured active ports only
        return p.sign !== 'none';
      });

      // Draw leads & incoming arrowheads for active (connected) ports
      for (const p of activePorts) {
        prims.push({ kind: 'line', x1: p.outerX, y1: p.outerY, x2: p.edgeX, y2: p.edgeY });
        const isInput = p.sign !== 'out';
        if (isInput && showArrows) {
          prims.push(arrowHead(p.edgeX, p.edgeY, p.outerX, p.outerY, 5.8));
        }
      }

      // Summing junction circle
      prims.push({ kind: 'circle', cx: 0, cy: 0, r, fill: 'bg' });

      if (style === 'cross') {
        const d = r * 0.707;
        prims.push({ kind: 'line', x1: -d, y1: -d, x2: d, y2: d, widthScale: 0.75 });
        prims.push({ kind: 'line', x1: d, y1: -d, x2: -d, y2: d, widthScale: 0.75 });
      } else if (style === 'shaded') {
        // Fill 90-degree quadrant sector for each negative ('-') input per JIS/control-theory convention
        for (const p of activePorts) {
          if (p.sign !== '-') continue;
          const x1 = Math.cos(p.sectorStartAngle) * r;
          const y1 = Math.sin(p.sectorStartAngle) * r;
          const x2 = Math.cos(p.sectorEndAngle) * r;
          const y2 = Math.sin(p.sectorEndAngle) * r;
          const f = (n: number) => Math.round(n * 100) / 100;
          prims.push({
            kind: 'path',
            d: `M 0 0 L ${f(x1)} ${f(y1)} A ${r} ${r} 0 0 1 ${f(x2)} ${f(y2)} Z`,
            fill: 'stroke',
            widthScale: 0.5,
          });
        }
        // Crisp outer rim over shaded sectors
        prims.push({ kind: 'circle', cx: 0, cy: 0, r, fill: 'none' });
      }

      // Draw crisp vector '+' / '−' polarity marks (equal stroke width & length, immune to tiny ASCII hyphen)
      if (style !== 'shaded') {
        const half = style === 'plain' ? 4.4 : 2.9;
        const wScale = style === 'plain' ? 1.08 : 0.92;
        for (const p of activePorts) {
          if (p.sign !== '+' && p.sign !== '-') continue;
          const sx = style === 'plain' ? p.extSignX : p.intSignX;
          const sy = style === 'plain' ? p.extSignY : p.intSignY;
          if (p.sign === '+') {
            prims.push({
              kind: 'line',
              x1: sx - half,
              y1: sy,
              x2: sx + half,
              y2: sy,
              widthScale: wScale,
            });
            prims.push({
              kind: 'line',
              x1: sx,
              y1: sy - half,
              x2: sx,
              y2: sy + half,
              widthScale: wScale,
            });
          } else if (isRot90) {
            // Keep minus bar horizontal in world space even when the summing node is rotated 90°/270°
            prims.push({
              kind: 'line',
              x1: sx,
              y1: sy - half,
              x2: sx,
              y2: sy + half,
              widthScale: wScale,
            });
          } else {
            prims.push({
              kind: 'line',
              x1: sx - half,
              y1: sy,
              x2: sx + half,
              y2: sy,
              widthScale: wScale,
            });
          }
        }
      }
      break;
    }

    case 'CTRL_BRANCH':
    case 'JUNCTION_NODE': {
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 3.2, fill: 'stroke', noStroke: true });
      break;
    }

    // --- Wiring & Annotations ---
    case 'PORT': {
      prims.push({
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 4.5,
        fill: comp.props.filledPort ? 'stroke' : 'bg',
        widthScale: 1.15,
      });
      break;
    }

    case 'NET_LABEL': {
      prims.push({ kind: 'circle', cx: 0, cy: 0, r: 3, fill: 'stroke' });
      break;
    }

    case 'TEST_POINT': {
      prims.push({ kind: 'line', x1: 0, y1: 0, x2: 0, y2: -10 });
      prims.push({ kind: 'circle', cx: 0, cy: -15, r: 5, fill: 'bg', widthScale: 1.1 });
      break;
    }

    case 'VOLTAGE_ARROW': {
      const len = Math.max(40, comp.props.arrowLength ?? 80);
      const half = len / 2 - 4;
      const style = comp.props.arrowStyle ?? 'curved';
      if (style === 'curved') {
        const bow = Math.min(18, Math.max(10, len * 0.18));
        prims.push({
          kind: 'path',
          d: `M 4 ${half} Q ${4 - bow} 0 4 ${-half}`,
          widthScale: 0.95,
        });
        prims.push(arrowHead(4, -half, 4 - bow, 0, 6.5));
        if (comp.props.voltageArrowPolarity) {
          prims.push({
            kind: 'text',
            x: 13,
            y: -half + 3,
            text: '+',
            fontSize: 11,
            bold: true,
            keepUpright: true,
          });
          prims.push({
            kind: 'text',
            x: 13,
            y: half - 3,
            text: '−',
            fontSize: 11,
            bold: true,
            keepUpright: true,
          });
        }
      } else {
        prims.push({
          kind: 'line',
          x1: 0,
          y1: style === 'double' ? half - 3 : half,
          x2: 0,
          y2: -half + 3,
          widthScale: 0.95,
        });
        prims.push(arrowHead(0, -half, 0, half, 6.5));
        if (style === 'double') {
          prims.push(arrowHead(0, half, 0, -half, 6.5));
        }
        if (comp.props.voltageArrowPolarity) {
          prims.push({
            kind: 'text',
            x: 10,
            y: -half + 4,
            text: '+',
            fontSize: 11,
            bold: true,
            keepUpright: true,
          });
          prims.push({
            kind: 'text',
            x: 10,
            y: half - 4,
            text: '−',
            fontSize: 11,
            bold: true,
            keepUpright: true,
          });
        }
      }
      break;
    }

    case 'CURRENT_ARROW': {
      const len = Math.max(36, comp.props.arrowLength ?? 60);
      const half = len / 2 - 8;
      prims.push({ kind: 'line', x1: -half, y1: 0, x2: half - 4, y2: 0, widthScale: 1.05 });
      prims.push(arrowHead(half, 0, -half, 0, 7));
      break;
    }

    case 'TEXT_LABEL': {
      // Rendered as pure math text in renderer & SVG exporter
      break;
    }

    case 'FRAME_BOX': {
      const w = Math.max(60, Math.min(2000, comp.props.frameWidth ?? 240));
      const h = Math.max(40, Math.min(1600, comp.props.frameHeight ?? 160));
      const rx = Math.max(0, Math.min(24, comp.props.frameRadius ?? 6));
      const lineStyle = comp.props.frameLineStyle ?? 'dashed';
      prims.push({
        kind: 'rect',
        x: -w / 2,
        y: -h / 2,
        w,
        h,
        rx,
        lineStyle,
        fill: 'none',
        widthScale: 0.9,
      });
      break;
    }
  }

  return prims;
}

export interface RelBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface SymbolVisualExtents {
  /** Positive distance from component center to leftmost visual ink */
  left: number;
  /** Positive distance from component center to rightmost visual ink */
  right: number;
  /** Positive distance from component center to topmost visual ink */
  top: number;
  /** Positive distance from component center to bottommost visual ink */
  bottom: number;
  /** Individual world-relative primitive bounding boxes (for quadrant clearance & overlap tests) */
  boxes: RelBox[];
}

function localRelToWorldRel(comp: ComponentInstance, lx: number, ly: number): Point {
  const fx = comp.flipX ? -lx : lx;
  const fy = comp.flipY ? -ly : ly;
  const rot = ((comp.rotation % 360) + 360) % 360;
  if (rot === 90) return { x: -fy, y: fx };
  if (rot === 180) return { x: -fx, y: -fy };
  if (rot === 270) return { x: fy, y: -fx };
  return { x: fx, y: fy };
}

function collectPathPoints(d: string): Point[] {
  const pts: Point[] = [];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return pts;

  let cmd = '';
  let i = 0;
  let curX = 0;
  let curY = 0;

  const readNum = () => {
    const v = Number(tokens[i++]);
    return Number.isFinite(v) ? v : 0;
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') continue;
    }
    switch (cmd) {
      case 'M':
      case 'L':
      case 'T': {
        curX = readNum();
        curY = readNum();
        pts.push({ x: curX, y: curY });
        if (cmd === 'M') cmd = 'L';
        break;
      }
      case 'm':
      case 'l':
      case 't': {
        curX += readNum();
        curY += readNum();
        pts.push({ x: curX, y: curY });
        if (cmd === 'm') cmd = 'l';
        break;
      }
      case 'H': {
        curX = readNum();
        pts.push({ x: curX, y: curY });
        break;
      }
      case 'h': {
        curX += readNum();
        pts.push({ x: curX, y: curY });
        break;
      }
      case 'V': {
        curY = readNum();
        pts.push({ x: curX, y: curY });
        break;
      }
      case 'v': {
        curY += readNum();
        pts.push({ x: curX, y: curY });
        break;
      }
      case 'Q':
      case 'S': {
        const x1 = readNum();
        const y1 = readNum();
        const x = readNum();
        const y = readNum();
        pts.push({ x: x1, y: y1 }, { x, y });
        curX = x;
        curY = y;
        break;
      }
      case 'C': {
        const x1 = readNum();
        const y1 = readNum();
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        pts.push({ x: x1, y: y1 }, { x: x2, y: y2 }, { x, y });
        curX = x;
        curY = y;
        break;
      }
      case 'A': {
        // rx ry x-axis-rotation large-arc-flag sweep-flag x y
        const rx = readNum();
        const ry = readNum();
        readNum();
        readNum();
        readNum();
        const x = readNum();
        const y = readNum();
        pts.push(
          { x: Math.min(curX, x) - rx * 0.2, y: Math.min(curY, y) - ry * 0.2 },
          { x: Math.max(curX, x) + rx * 0.2, y: Math.max(curY, y) + ry * 0.2 },
          { x, y },
        );
        curX = x;
        curY = y;
        break;
      }
      default:
        i++;
        break;
    }
  }
  return pts;
}

function angleInArc(angle: number, start: number, end: number, ccw: boolean): boolean {
  const norm = (a: number) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const a = norm(angle);
  const s = norm(start);
  const e = norm(end);
  if (!ccw) {
    return s <= e ? a >= s && a <= e : a >= s || a <= e;
  }
  return e <= s ? a >= e && a <= s : a >= e || a <= s;
}

function primitiveToWorldRelBox(comp: ComponentInstance, prim: SymbolPrimitive): RelBox | null {
  const pad = Math.max(1, 1.75 * ('widthScale' in prim ? (prim.widthScale ?? 1) : 1) * 0.55);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const includeLocal = (lx: number, ly: number) => {
    const p = localRelToWorldRel(comp, lx, ly);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };

  switch (prim.kind) {
    case 'line': {
      includeLocal(prim.x1, prim.y1);
      includeLocal(prim.x2, prim.y2);
      break;
    }
    case 'polyline': {
      if (prim.points.length === 0) return null;
      for (const pt of prim.points) includeLocal(pt.x, pt.y);
      break;
    }
    case 'rect': {
      includeLocal(prim.x, prim.y);
      includeLocal(prim.x + prim.w, prim.y);
      includeLocal(prim.x, prim.y + prim.h);
      includeLocal(prim.x + prim.w, prim.y + prim.h);
      break;
    }
    case 'circle': {
      const c = localRelToWorldRel(comp, prim.cx, prim.cy);
      const cPad = prim.noStroke ? 0 : pad;
      return {
        minX: c.x - prim.r - cPad,
        maxX: c.x + prim.r + cPad,
        minY: c.y - prim.r - cPad,
        maxY: c.y + prim.r + cPad,
      };
    }
    case 'arc': {
      includeLocal(
        prim.cx + Math.cos(prim.startAngle) * prim.r,
        prim.cy + Math.sin(prim.startAngle) * prim.r,
      );
      includeLocal(
        prim.cx + Math.cos(prim.endAngle) * prim.r,
        prim.cy + Math.sin(prim.endAngle) * prim.r,
      );
      const ccw = Boolean(prim.ccw);
      for (const card of [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]) {
        if (angleInArc(card, prim.startAngle, prim.endAngle, ccw)) {
          includeLocal(prim.cx + Math.cos(card) * prim.r, prim.cy + Math.sin(card) * prim.r);
        }
      }
      break;
    }
    case 'path': {
      const pts = collectPathPoints(prim.d);
      if (pts.length === 0) return null;
      for (const pt of pts) includeLocal(pt.x, pt.y);
      break;
    }
    case 'text': {
      const halfW = Math.max(prim.fontSize * 0.38, prim.text.length * prim.fontSize * 0.32);
      const halfH = prim.fontSize * 0.55;
      if (prim.keepUpright) {
        const c = localRelToWorldRel(comp, prim.x, prim.y);
        return {
          minX: c.x - halfW,
          maxX: c.x + halfW,
          minY: c.y - halfH,
          maxY: c.y + halfH,
        };
      }
      includeLocal(prim.x - halfW, prim.y - halfH);
      includeLocal(prim.x + halfW, prim.y + halfH);
      return { minX, maxX, minY, maxY };
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    minX: minX - pad,
    maxX: maxX + pad,
    minY: minY - pad,
    maxY: maxY + pad,
  };
}

/**
 * Compute exact world-relative visual extents of a component's rendered symbol primitives
 * (accounting for standard, style props, flipX/flipY, rotation, and connected pins).
 */
export function computeSymbolVisualExtents(
  comp: ComponentInstance,
  globalStandard: SymbolStandard = 'iec',
  connectedPinIds?: ReadonlySet<string>,
): SymbolVisualExtents {
  const prims = buildSymbolPrimitives(comp, globalStandard, connectedPinIds);
  const boxes: RelBox[] = [];
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;

  for (const prim of prims) {
    const box = primitiveToWorldRelBox(comp, prim);
    if (!box) continue;
    boxes.push(box);
    if (box.minX < minX) minX = box.minX;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxY > maxY) maxY = box.maxY;
  }

  return {
    left: Math.max(0, -minX),
    right: Math.max(0, maxX),
    top: Math.max(0, -minY),
    bottom: Math.max(0, maxY),
    boxes,
  };
}
