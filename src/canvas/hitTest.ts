import { getComponentBounds, getComponentPins, getPinWorldPos } from '../core/catalog';
import { getSegmentOrientation } from '../core/routing';
import { ComponentInstance, PinDef, Point, SheetDocument, Wire } from '../core/types';

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface PanSample {
  x: number;
  y: number;
  t: number;
}

export interface WheelPanSample {
  dx: number;
  dy: number;
  t: number;
}

export function computeWheelPanVelocity(
  samples: WheelPanSample[],
  now: number,
  maxSpeedPxPerMs = 2.8,
  minSpeedPxPerMs = 0.22,
): Point {
  if (samples.length < 3) return { x: 0, y: 0 };
  const last = samples[samples.length - 1];
  if (now - last.t > 120) return { x: 0, y: 0 };

  let startIdx = samples.length - 1;
  while (startIdx > 0 && last.t - samples[startIdx - 1].t <= 65) {
    startIdx--;
  }
  if (samples.length - startIdx < 3) return { x: 0, y: 0 };

  const refTime = startIdx > 0 ? samples[startIdx - 1].t : samples[startIdx].t;
  const spanMs = last.t - refTime;
  if (spanMs < 14) return { x: 0, y: 0 };

  let sumDx = 0;
  let sumDy = 0;
  const sumStart = startIdx > 0 ? startIdx : startIdx + 1;
  for (let i = sumStart; i < samples.length; i++) {
    sumDx += samples[i].dx;
    sumDy += samples[i].dy;
  }

  let vx = sumDx / spanMs;
  let vy = sumDy / spanMs;
  const avgSpeed = Math.hypot(vx, vy);
  if (avgSpeed < minSpeedPxPerMs) return { x: 0, y: 0 };

  const tailPrev = samples[samples.length - 2];
  const tailDt = Math.max(8, last.t - tailPrev.t);
  const tailSpeed = Math.hypot(last.dx, last.dy) / tailDt;
  if (tailSpeed < minSpeedPxPerMs * 0.85) return { x: 0, y: 0 };

  if (avgSpeed > maxSpeedPxPerMs) {
    const s = maxSpeedPxPerMs / avgSpeed;
    vx *= s;
    vy *= s;
  }
  return { x: vx, y: vy };
}

export function computeTouchPanVelocity(
  samples: PanSample[],
  now: number,
  maxSpeedPxPerMs = 3.2,
  minSpeedPxPerMs = 0.08,
): Point {
  if (samples.length < 2) return { x: 0, y: 0 };
  const last = samples[samples.length - 1];
  if (now - last.t > 80) return { x: 0, y: 0 };
  let first = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    first = samples[i];
    if (last.t - first.t >= 30) break;
  }
  const dt = last.t - first.t;
  if (dt < 4) return { x: 0, y: 0 };
  let vx = (last.x - first.x) / dt;
  let vy = (last.y - first.y) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < minSpeedPxPerMs) return { x: 0, y: 0 };
  if (speed > maxSpeedPxPerMs) {
    const scale = maxSpeedPxPerMs / speed;
    vx *= scale;
    vy *= scale;
  }
  return { x: vx, y: vy };
}

export function stepInertiaVelocity(
  vx: number,
  vy: number,
  dtMs: number,
  tauMs = 280,
  stopSpeedPxPerMs = 0.015,
): { dx: number; dy: number; vx: number; vy: number; active: boolean } {
  const dt = Math.max(0, Math.min(64, dtMs));
  const decay = Math.exp(-dt / tauMs);
  const dx = vx * tauMs * (1 - decay);
  const dy = vy * tauMs * (1 - decay);
  const nextVx = vx * decay;
  const nextVy = vy * decay;
  const active = Math.hypot(nextVx, nextVy) >= stopSpeedPxPerMs;
  return { dx, dy, vx: active ? nextVx : 0, vy: active ? nextVy : 0, active };
}

export function screenToWorld(screen: Point, vp: Viewport): Point {
  return {
    x: (screen.x - vp.x) / vp.zoom,
    y: (screen.y - vp.y) / vp.zoom,
  };
}

export function worldToScreen(world: Point, vp: Viewport): Point {
  return {
    x: world.x * vp.zoom + vp.x,
    y: world.y * vp.zoom + vp.y,
  };
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function projectPointToSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { x: a.x, y: a.y };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export interface PinHit {
  component: ComponentInstance;
  pin: PinDef;
  pos: Point;
  dist: number;
}

export function hitTestPin(worldPt: Point, sheet: SheetDocument, radius = 11): PinHit | null {
  let best: PinHit | null = null;
  for (let i = sheet.components.length - 1; i >= 0; i--) {
    const comp = sheet.components[i];
    const pins = getComponentPins(comp);
    for (const pin of pins) {
      const pos = getPinWorldPos(comp, pin);
      const dist = Math.hypot(worldPt.x - pos.x, worldPt.y - pos.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { component: comp, pin, pos, dist };
      }
    }
  }
  return best;
}

function isPointOnFrameBorder(worldPt: Point, comp: ComponentInstance, tol = 10): boolean {
  const b = getComponentBounds(comp);
  const inOuter =
    worldPt.x >= b.x - tol &&
    worldPt.x <= b.x + b.width + tol &&
    worldPt.y >= b.y - tol &&
    worldPt.y <= b.y + b.height + tol;
  if (!inOuter) return false;
  const inInner =
    worldPt.x > b.x + tol &&
    worldPt.x < b.x + b.width - tol &&
    worldPt.y > b.y + tol &&
    worldPt.y < b.y + b.height - tol;
  return !inInner;
}

export function hitTestComponent(worldPt: Point, sheet: SheetDocument): ComponentInstance | null {
  // Pass 1: foreground (non-FRAME_BOX) components always take priority
  for (let i = sheet.components.length - 1; i >= 0; i--) {
    const comp = sheet.components[i];
    if (comp.type === 'FRAME_BOX') continue;
    const b = getComponentBounds(comp);
    if (
      worldPt.x >= b.x &&
      worldPt.x <= b.x + b.width &&
      worldPt.y >= b.y &&
      worldPt.y <= b.y + b.height
    ) {
      return comp;
    }
  }
  // Pass 2: background FRAME_BOX components only capture clicks near their border
  for (let i = sheet.components.length - 1; i >= 0; i--) {
    const comp = sheet.components[i];
    if (comp.type !== 'FRAME_BOX') continue;
    if (isPointOnFrameBorder(worldPt, comp, 10)) {
      return comp;
    }
  }
  return null;
}

export interface WireHit {
  wire: Wire;
  segIndex: number;
  dist: number;
  orientation: 'h' | 'v' | 'diag';
}

export function hitTestWire(worldPt: Point, sheet: SheetDocument, threshold = 7): WireHit | null {
  let best: WireHit | null = null;
  for (let i = sheet.wires.length - 1; i >= 0; i--) {
    const wire = sheet.wires[i];
    for (let s = 0; s < wire.points.length - 1; s++) {
      const a = wire.points[s];
      const b = wire.points[s + 1];
      const d = distToSegment(worldPt, a, b);
      if (d <= threshold && (!best || d < best.dist)) {
        best = { wire, segIndex: s, dist: d, orientation: getSegmentOrientation(a, b) };
      }
    }
  }
  return best;
}

export interface WireHandleHit {
  kind: 'vertex' | 'segment';
  wire: Wire;
  index: number;
  pos: Point;
  orientation?: 'h' | 'v' | 'diag';
  dist: number;
}

export type FrameCorner = 'nw' | 'ne' | 'sw' | 'se';

export interface FrameHandleHit {
  component: ComponentInstance;
  corner: FrameCorner;
  pos: Point;
  dist: number;
}

export function getFrameCornerPositions(
  comp: ComponentInstance,
): Array<{ corner: FrameCorner; pos: Point }> {
  const b = getComponentBounds(comp);
  return [
    { corner: 'nw', pos: { x: b.x, y: b.y } },
    { corner: 'ne', pos: { x: b.x + b.width, y: b.y } },
    { corner: 'sw', pos: { x: b.x, y: b.y + b.height } },
    { corner: 'se', pos: { x: b.x + b.width, y: b.y + b.height } },
  ];
}

export function hitTestFrameHandle(
  worldPt: Point,
  sheet: SheetDocument,
  selectedComponentIds: Set<string>,
  radius = 9,
): FrameHandleHit | null {
  if (selectedComponentIds.size === 0) return null;
  let best: FrameHandleHit | null = null;
  for (const comp of sheet.components) {
    if (comp.type !== 'FRAME_BOX' || !selectedComponentIds.has(comp.id)) continue;
    for (const { corner, pos } of getFrameCornerPositions(comp)) {
      const dist = Math.hypot(worldPt.x - pos.x, worldPt.y - pos.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { component: comp, corner, pos, dist };
      }
    }
  }
  return best;
}

export function hitTestWireHandle(
  worldPt: Point,
  sheet: SheetDocument,
  selectedWireIds: Set<string>,
  radius = 9,
): WireHandleHit | null {
  if (selectedWireIds.size === 0) return null;
  let best: WireHandleHit | null = null;

  for (const wire of sheet.wires) {
    if (!selectedWireIds.has(wire.id)) continue;
    for (let i = 1; i < wire.points.length - 1; i++) {
      const pt = wire.points[i];
      const dist = Math.hypot(worldPt.x - pt.x, worldPt.y - pt.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { kind: 'vertex', wire, index: i, pos: pt, dist };
      }
    }
    if (best?.kind === 'vertex') continue;

    for (let s = 0; s < wire.points.length - 1; s++) {
      const a = wire.points[s];
      const b = wire.points[s + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 16) continue;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.hypot(worldPt.x - mid.x, worldPt.y - mid.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = {
          kind: 'segment',
          wire,
          index: s,
          pos: mid,
          orientation: getSegmentOrientation(a, b),
          dist,
        };
      }
    }
  }
  return best;
}

export interface FloatingWireEndHit {
  wire: Wire;
  end: 'start' | 'end';
  pos: Point;
  dist: number;
}

export function isWireEndpointFloating(
  wire: Wire,
  end: 'start' | 'end',
  sheet: SheetDocument,
): boolean {
  if (wire.points.length < 2) return false;
  if (end === 'start' && wire.from) return false;
  if (end === 'end' && wire.to) return false;
  const pt = end === 'start' ? wire.points[0] : wire.points[wire.points.length - 1];
  const EPS = 3;
  for (const other of sheet.wires) {
    if (other.id === wire.id || other.points.length < 2) continue;
    for (let s = 0; s < other.points.length - 1; s++) {
      if (distToSegment(pt, other.points[s], other.points[s + 1]) <= EPS) return false;
    }
  }
  for (const comp of sheet.components) {
    for (const pin of getComponentPins(comp)) {
      const p = getPinWorldPos(comp, pin);
      if (Math.hypot(pt.x - p.x, pt.y - p.y) <= EPS) return false;
    }
  }
  return true;
}

export function hitTestFloatingWireEnd(
  worldPt: Point,
  sheet: SheetDocument,
  radius = 11,
): FloatingWireEndHit | null {
  let best: FloatingWireEndHit | null = null;
  for (const wire of sheet.wires) {
    if (wire.points.length < 2) continue;
    const checks: Array<{ end: 'start' | 'end'; pt: Point }> = [
      { end: 'start', pt: wire.points[0] },
      { end: 'end', pt: wire.points[wire.points.length - 1] },
    ];
    for (const { end, pt } of checks) {
      if (!isWireEndpointFloating(wire, end, sheet)) continue;
      const dist = Math.hypot(worldPt.x - pt.x, worldPt.y - pt.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { wire, end, pos: pt, dist };
      }
    }
  }
  return best;
}

export function componentsInRect(
  rect: { x1: number; y1: number; x2: number; y2: number },
  sheet: SheetDocument,
): string[] {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const ids: string[] = [];
  for (const comp of sheet.components) {
    const b = getComponentBounds(comp);
    if (b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY) {
      ids.push(comp.id);
    }
  }
  return ids;
}

export function wiresInRect(
  rect: { x1: number; y1: number; x2: number; y2: number },
  sheet: SheetDocument,
): string[] {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const ids: string[] = [];
  for (const w of sheet.wires) {
    for (const pt of w.points) {
      if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) {
        ids.push(w.id);
        break;
      }
    }
  }
  return ids;
}
