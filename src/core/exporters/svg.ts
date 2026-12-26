import { COMPONENT_CATALOG, getComponentBounds } from '../catalog';
import { computeComponentLabels } from '../labelLayout';
import { layoutMathLabel, measureMathLabelBox } from '../mathLabel';
import { findWireCrossings, findWireJunctions } from '../routing';
import {
  buildConnectedPinMap,
  buildSymbolPrimitives,
  resolveUprightTextAlign,
  SymbolPrimitive,
} from '../symbols';
import {
  ComponentInstance,
  ComponentType,
  ExportAspectRatio,
  Rect,
  SheetDocument,
  SvgExportOptions,
  SymbolStandard,
  Wire,
} from '../types';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

function svgMathText(
  raw: string,
  x: number,
  y: number,
  options: {
    fontSize: number;
    color: string;
    align: 'left' | 'center' | 'right';
    italic?: boolean;
    bold?: boolean;
    fontFamily: string;
  },
): string {
  const box = layoutMathLabel(raw, {
    fontSize: options.fontSize,
    italic: options.italic ?? false,
    bold: options.bold ?? false,
  });
  if (box.ops.length === 0) return '';

  let originX = x;
  if (options.align === 'center') originX -= box.width / 2;
  else if (options.align === 'right') originX -= box.width;

  const escFamily = escXml(options.fontFamily);

  // Fast path: single plain text op emits a clean <text> element directly
  if (box.ops.length === 1 && box.ops[0].kind === 'text') {
    const op = box.ops[0];
    const anchor =
      options.align === 'center' ? 'middle' : options.align === 'right' ? 'end' : 'start';
    const fontStyle = op.italic ? ' font-style="italic"' : '';
    const fontWeight = op.bold ? ' font-weight="600"' : '';
    return `<text x="${fmt(x)}" y="${fmt(y + op.y)}" fill="${options.color}" font-family="${escFamily}" font-size="${fmt(op.fontSize)}" text-anchor="${anchor}" dominant-baseline="central"${fontStyle}${fontWeight}>${escXml(op.text)}</text>`;
  }

  const parts: string[] = [];
  for (const op of box.ops) {
    switch (op.kind) {
      case 'text': {
        const fontStyle = op.italic ? ' font-style="italic"' : '';
        const fontWeight = op.bold ? ' font-weight="600"' : '';
        parts.push(
          `<text x="${fmt(originX + op.x)}" y="${fmt(y + op.y)}" fill="${options.color}" font-family="${escFamily}" font-size="${fmt(op.fontSize)}" text-anchor="start" dominant-baseline="central"${fontStyle}${fontWeight}>${escXml(op.text)}</text>`,
        );
        break;
      }
      case 'line': {
        parts.push(
          `<line x1="${fmt(originX + op.x1)}" y1="${fmt(y + op.y1)}" x2="${fmt(originX + op.x2)}" y2="${fmt(y + op.y2)}" stroke="${options.color}" stroke-width="${fmt(op.strokeWidth)}" stroke-linecap="round" />`,
        );
        break;
      }
      case 'polyline': {
        const pts = op.points.map((p) => `${fmt(originX + p.x)},${fmt(y + p.y)}`).join(' ');
        parts.push(
          `<polyline points="${pts}" fill="none" stroke="${options.color}" stroke-width="${fmt(op.strokeWidth)}" stroke-linejoin="miter" stroke-linecap="round" />`,
        );
        break;
      }
      case 'circle': {
        parts.push(
          `<circle cx="${fmt(originX + op.cx)}" cy="${fmt(y + op.cy)}" r="${fmt(op.r)}" fill="${options.color}" />`,
        );
        break;
      }
    }
  }

  return `<g class="math-label">${parts.join('')}</g>`;
}

function primitiveToSvg(
  prim: SymbolPrimitive,
  baseStrokeWidth: number,
  strokeColor: string,
  bgFill: string,
  fontFamily: string,
  comp: ComponentInstance,
): string {
  const lw = fmt(baseStrokeWidth * (prim.widthScale ?? 1));
  const resolveFill = (f?: 'none' | 'stroke' | 'bg') => {
    if (f === 'stroke') return strokeColor;
    if (f === 'bg') return bgFill;
    return 'none';
  };

  switch (prim.kind) {
    case 'line': {
      const dash = prim.dashed ? ' stroke-dasharray="4 3"' : '';
      return `<line x1="${fmt(prim.x1)}" y1="${fmt(prim.y1)}" x2="${fmt(prim.x2)}" y2="${fmt(prim.y2)}" stroke="${strokeColor}" stroke-width="${lw}" stroke-linecap="square"${dash} />`;
    }
    case 'polyline': {
      const pts = prim.points.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' ');
      const tag = prim.close ? 'polygon' : 'polyline';
      return `<${tag} points="${pts}" fill="${resolveFill(prim.fill)}" stroke="${strokeColor}" stroke-width="${lw}" stroke-linejoin="miter" stroke-linecap="square" />`;
    }
    case 'rect': {
      const rxAttr = prim.rx && prim.rx > 0 ? ` rx="${fmt(prim.rx)}" ry="${fmt(prim.rx)}"` : '';
      const dashAttr =
        prim.lineStyle === 'dashed'
          ? ' stroke-dasharray="7 5"'
          : prim.lineStyle === 'dotted'
            ? ' stroke-dasharray="1 5" stroke-linecap="round"'
            : '';
      const col = prim.strokeColorOverride ?? strokeColor;
      return `<rect x="${fmt(prim.x)}" y="${fmt(prim.y)}" width="${fmt(prim.w)}" height="${fmt(prim.h)}"${rxAttr} fill="${resolveFill(prim.fill)}" stroke="${col}" stroke-width="${lw}" stroke-linejoin="miter"${dashAttr} />`;
    }
    case 'circle': {
      if (prim.noStroke) {
        return `<circle cx="${fmt(prim.cx)}" cy="${fmt(prim.cy)}" r="${fmt(prim.r)}" fill="${resolveFill(prim.fill)}" stroke="none" />`;
      }
      return `<circle cx="${fmt(prim.cx)}" cy="${fmt(prim.cy)}" r="${fmt(prim.r)}" fill="${resolveFill(prim.fill)}" stroke="${strokeColor}" stroke-width="${lw}" />`;
    }
    case 'arc': {
      const x1 = prim.cx + Math.cos(prim.startAngle) * prim.r;
      const y1 = prim.cy + Math.sin(prim.startAngle) * prim.r;
      const x2 = prim.cx + Math.cos(prim.endAngle) * prim.r;
      const y2 = prim.cy + Math.sin(prim.endAngle) * prim.r;
      const sweep = prim.ccw ? 0 : 1;
      let delta = prim.endAngle - prim.startAngle;
      if (prim.ccw && delta > 0) delta -= Math.PI * 2;
      if (!prim.ccw && delta < 0) delta += Math.PI * 2;
      const largeArc = Math.abs(delta) > Math.PI ? 1 : 0;
      return `<path d="M ${fmt(x1)} ${fmt(y1)} A ${fmt(prim.r)} ${fmt(prim.r)} 0 ${largeArc} ${sweep} ${fmt(x2)} ${fmt(y2)}" fill="none" stroke="${strokeColor}" stroke-width="${lw}" stroke-linecap="round" />`;
    }
    case 'path': {
      return `<path d="${prim.d}" fill="${resolveFill(prim.fill)}" stroke="${strokeColor}" stroke-width="${lw}" stroke-linejoin="miter" stroke-linecap="square" />`;
    }
    case 'text': {
      const transforms: string[] = [`translate(${fmt(prim.x)}, ${fmt(prim.y)})`];
      if (prim.keepUpright) {
        if (comp.flipX) transforms.push('scale(-1, 1)');
        if (comp.flipY) transforms.push('scale(1, -1)');
        if (comp.rotation !== 0) transforms.push(`rotate(${-comp.rotation})`);
      }
      const inner = svgMathText(prim.text, 0, 0, {
        fontSize: prim.fontSize,
        color: strokeColor,
        align: resolveUprightTextAlign(prim.align, comp, prim.keepUpright),
        bold: prim.bold,
        italic: prim.italic,
        fontFamily,
      });
      return `<g transform="${transforms.join(' ')}">${inner}</g>`;
    }
  }
}

function wireToSvg(
  wire: Wire,
  bridgeMap: Map<string, number[]>,
  strokeColor: string,
  strokeWidth: number,
  crossingStyle: 'straight' | 'bridge',
  fontFamily: string,
): string {
  const pts = wire.points;
  if (pts.length < 2) return '';
  const HOP_R = 5.5;
  const cmds: string[] = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (i === 0) cmds.push(`M ${fmt(a.x)} ${fmt(a.y)}`);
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
          cmds.push(`L ${fmt(hx - dir * HOP_R)} ${fmt(a.y)}`);
          const sweep = dir > 0 ? 1 : 0;
          cmds.push(
            `A ${fmt(HOP_R)} ${fmt(HOP_R)} 0 0 ${sweep} ${fmt(hx + dir * HOP_R)} ${fmt(a.y)}`,
          );
        }
      }
    }
    cmds.push(`L ${fmt(b.x)} ${fmt(b.y)}`);
  }

  const lineCap =
    wire.lineStyle === 'dashed' ? 'butt' : wire.lineStyle === 'dotted' ? 'round' : 'square';
  const dashAttr =
    wire.lineStyle === 'dashed'
      ? ' stroke-dasharray="6 5"'
      : wire.lineStyle === 'dotted'
        ? ' stroke-dasharray="0.5 5.5"'
        : '';

  const parts: string[] = [
    `<path d="${cmds.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="${fmt(strokeWidth)}" stroke-linejoin="miter" stroke-linecap="${lineCap}"${dashAttr} />`,
  ];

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
      const a1 = ang + Math.PI * 0.8;
      const a2 = ang - Math.PI * 0.8;
      const poly = [
        `${fmt(mx + Math.cos(ang) * sz * 0.5)},${fmt(my + Math.sin(ang) * sz * 0.5)}`,
        `${fmt(mx + Math.cos(a1) * sz)},${fmt(my + Math.sin(a1) * sz)}`,
        `${fmt(mx + Math.cos(a2) * sz)},${fmt(my + Math.sin(a2) * sz)}`,
      ].join(' ');
      parts.push(`<polygon points="${poly}" fill="${strokeColor}" />`);
    }
  }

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
    parts.push(
      svgMathText(wire.netLabel.trim(), isHoriz ? mx : mx + 8, isHoriz ? my - 10 : my, {
        fontSize: 12,
        color: strokeColor,
        align: isHoriz ? 'center' : 'left',
        italic: true,
        fontFamily,
      }),
    );
  }

  return parts.join('\n    ');
}

export function computeSheetContentBounds(
  sheet: SheetDocument,
  standard: SymbolStandard = 'iec',
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const connectedPinMap = buildConnectedPinMap(sheet);

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const comp of sheet.components) {
    const b = getComponentBounds(comp);
    include(b.x, b.y);
    include(b.x + b.width, b.y + b.height);
    for (const lbl of computeComponentLabels(comp, standard, connectedPinMap.get(comp.id))) {
      const m = measureMathLabelBox(lbl.text, lbl.fontSize, {
        italic: lbl.italic,
        bold: lbl.bold,
      });
      const approxW = Math.max(20, m.width + 4);
      const topH = Math.max(lbl.fontSize * 0.75, m.ascent + 2);
      const botH = Math.max(lbl.fontSize * 0.75, m.descent + 2);
      if (lbl.align === 'center') {
        include(lbl.x - approxW / 2, lbl.y - topH);
        include(lbl.x + approxW / 2, lbl.y + botH);
      } else if (lbl.align === 'left') {
        include(lbl.x, lbl.y - topH);
        include(lbl.x + approxW, lbl.y + botH);
      } else {
        include(lbl.x - approxW, lbl.y - topH);
        include(lbl.x, lbl.y + botH);
      }
    }
  }

  for (const wire of sheet.wires) {
    for (const pt of wire.points) {
      include(pt.x - 4, pt.y - 4);
      include(pt.x + 4, pt.y + 4);
    }
    if (wire.netLabel?.trim() && wire.points.length >= 2) {
      const mid = wire.points[Math.floor(wire.points.length / 2)];
      include(mid.x - 30, mid.y - 18);
      include(mid.x + 30, mid.y + 18);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 320, maxY: 200 };
  }
  return { minX, minY, maxX, maxY };
}

export function resolveAspectRatioValue(
  ratio: ExportAspectRatio | undefined,
  customW = 16,
  customH = 9,
): number | null {
  switch (ratio ?? 'auto') {
    case 'auto':
      return null;
    case '16:9':
      return 16 / 9;
    case '4:3':
      return 4 / 3;
    case '3:2':
      return 3 / 2;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:4':
      return 3 / 4;
    case 'custom': {
      const w = Number.isFinite(customW) && customW > 0 ? customW : 16;
      const h = Number.isFinite(customH) && customH > 0 ? customH : 9;
      return Math.max(0.15, Math.min(8, w / h));
    }
  }
}

export interface ExportFramingResult {
  /** Tight schematic bounds + padding */
  contentBox: Rect;
  /** Final exported viewBox after aspect ratio, fit mode, zoom, and crop offset */
  exportBox: Rect;
  /** Union of contentBox and exportBox for crop-preview visualization */
  previewBox: Rect;
  /** True when exportBox clips part of contentBox */
  clipped: boolean;
}

export function computeExportViewBox(
  sheet: SheetDocument,
  partialOptions: Partial<SvgExportOptions> = {},
): ExportFramingResult {
  const opts: SvgExportOptions = { ...DEFAULT_SVG_EXPORT_OPTIONS, ...partialOptions };
  const bounds = computeSheetContentBounds(sheet, opts.standard);
  const contentBox: Rect = {
    x: bounds.minX - opts.padding,
    y: bounds.minY - opts.padding,
    width: Math.max(40, bounds.maxX - bounds.minX + opts.padding * 2),
    height: Math.max(40, bounds.maxY - bounds.minY + opts.padding * 2),
  };

  const targetRatio = resolveAspectRatioValue(
    opts.aspectRatio,
    opts.customAspectWidth,
    opts.customAspectHeight,
  );

  if (targetRatio === null) {
    return {
      contentBox,
      exportBox: { ...contentBox },
      previewBox: { ...contentBox },
      clipped: false,
    };
  }

  const fitMode = opts.aspectFitMode ?? 'contain';
  const curRatio = contentBox.width / contentBox.height;
  let ew = contentBox.width;
  let eh = contentBox.height;

  // Both 'contain' and 'crop' start at 1.0x with the full schematic cleanly inside the target ratio;
  // in 'crop' mode the user can then zoom in (> 1.0x) and pan freely to frame any region.
  if (curRatio < targetRatio) {
    ew = contentBox.height * targetRatio;
  } else {
    eh = contentBox.width / targetRatio;
  }

  const zoom = Math.max(0.4, Math.min(4, opts.cropZoom ?? 1));
  if (fitMode === 'crop' && zoom !== 1) {
    ew /= zoom;
    eh /= zoom;
  }

  const cx =
    contentBox.x + contentBox.width / 2 + (fitMode === 'crop' ? (opts.cropOffsetX ?? 0) : 0);
  const cy =
    contentBox.y + contentBox.height / 2 + (fitMode === 'crop' ? (opts.cropOffsetY ?? 0) : 0);

  const exportBox: Rect = {
    x: cx - ew / 2,
    y: cy - eh / 2,
    width: Math.max(20, ew),
    height: Math.max(20, eh),
  };

  const eps = 0.5;
  const clipped =
    exportBox.x > contentBox.x + eps ||
    exportBox.y > contentBox.y + eps ||
    exportBox.x + exportBox.width < contentBox.x + contentBox.width - eps ||
    exportBox.y + exportBox.height < contentBox.y + contentBox.height - eps;

  const pMinX = Math.min(contentBox.x, exportBox.x);
  const pMinY = Math.min(contentBox.y, exportBox.y);
  const pMaxX = Math.max(contentBox.x + contentBox.width, exportBox.x + exportBox.width);
  const pMaxY = Math.max(contentBox.y + contentBox.height, exportBox.y + exportBox.height);

  return {
    contentBox,
    exportBox,
    previewBox: {
      x: pMinX,
      y: pMinY,
      width: Math.max(40, pMaxX - pMinX),
      height: Math.max(40, pMaxY - pMinY),
    },
    clipped,
  };
}

export const DEFAULT_SVG_EXPORT_OPTIONS: SvgExportOptions = {
  standard: 'iec',
  transparentBackground: false,
  backgroundColor: '#ffffff',
  strokeColor: '#000000',
  strokeWidth: 1.75,
  padding: 24,
  crossingStyle: 'straight',
  fontFamily: 'serif',
  scale: 1,
  aspectRatio: 'auto',
  customAspectWidth: 16,
  customAspectHeight: 9,
  aspectFitMode: 'contain',
  cropOffsetX: 0,
  cropOffsetY: 0,
  cropZoom: 1,
};

function buildSheetSvgBody(
  sheet: SheetDocument,
  opts: SvgExportOptions,
  fontFamily: string,
  bgFill: string,
): { wireSvg: string; junctionSvg: string; compSvg: string } {
  const crossings = opts.crossingStyle === 'bridge' ? findWireCrossings(sheet.wires) : [];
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
  const connectedPinsByComp = buildConnectedPinMap(sheet);

  const wireSvg = sheet.wires
    .map((w) =>
      wireToSvg(w, bridgeMap, opts.strokeColor, opts.strokeWidth, opts.crossingStyle, fontFamily),
    )
    .filter(Boolean)
    .join('\n    ');

  const junctionSvg = junctions
    .map((j) => `<circle cx="${fmt(j.x)}" cy="${fmt(j.y)}" r="3.2" fill="${opts.strokeColor}" />`)
    .join('\n    ');

  const renderCompGroup = (comp: ComponentInstance) => {
    const prims = buildSymbolPrimitives(comp, opts.standard, connectedPinsByComp.get(comp.id));
    const transforms: string[] = [`translate(${fmt(comp.x)}, ${fmt(comp.y)})`];
    if (comp.rotation !== 0) transforms.push(`rotate(${comp.rotation})`);
    if (comp.flipX || comp.flipY) {
      transforms.push(`scale(${comp.flipX ? -1 : 1}, ${comp.flipY ? -1 : 1})`);
    }
    const primStr = prims
      .map((p) => primitiveToSvg(p, opts.strokeWidth, opts.strokeColor, bgFill, fontFamily, comp))
      .join('\n      ');
    const labels = computeComponentLabels(comp, opts.standard, connectedPinsByComp.get(comp.id))
      .map((lbl) =>
        svgMathText(lbl.text, lbl.x, lbl.y, {
          fontSize: lbl.fontSize,
          color: opts.strokeColor,
          align: lbl.align,
          italic: lbl.italic,
          bold: lbl.bold,
          fontFamily,
        }),
      )
      .join('\n    ');

    return `<g data-component="${escXml(comp.type)}" data-ref="${escXml(comp.refDes)}">
    <g transform="${transforms.join(' ')}">
      ${primStr}
    </g>
    ${labels}
  </g>`;
  };

  const frameSvg = sheet.components
    .filter((c) => c.type === 'FRAME_BOX')
    .map(renderCompGroup)
    .join('\n  ');

  const compSvg = sheet.components
    .filter((c) => c.type !== 'FRAME_BOX')
    .map(renderCompGroup)
    .join('\n  ');

  return { frameSvg, wireSvg, junctionSvg, compSvg };
}

/**
 * Export a schematic sheet as a crisp, standalone publication-quality SVG.
 * White or transparent background selectable; crisp black lines and sharp 90° wire corners.
 * Supports custom aspect ratios (contain / crop) while defaulting to tight auto-fit.
 */
export function exportSheetToSvg(
  sheet: SheetDocument,
  partialOptions: Partial<SvgExportOptions> = {},
): string {
  const opts: SvgExportOptions = { ...DEFAULT_SVG_EXPORT_OPTIONS, ...partialOptions };
  const fontFamily =
    opts.fontFamily === 'serif'
      ? "'STIX Two Text', 'Times New Roman', Georgia, serif"
      : "'Inter', 'Helvetica Neue', Arial, sans-serif";

  const { exportBox } = computeExportViewBox(sheet, opts);
  const { x: vx, y: vy, width: vw, height: vh } = exportBox;
  const outW = vw * opts.scale;
  const outH = vh * opts.scale;
  const bgFill = opts.transparentBackground ? 'none' : opts.backgroundColor;

  const { frameSvg, wireSvg, junctionSvg, compSvg } = buildSheetSvgBody(
    sheet,
    opts,
    fontFamily,
    bgFill,
  );

  const bgRect = opts.transparentBackground
    ? ''
    : `\n  <rect x="${fmt(vx)}" y="${fmt(vy)}" width="${fmt(vw)}" height="${fmt(vh)}" fill="${opts.backgroundColor}" />`;

  const framesLayer = frameSvg ? `\n  <g id="frames">\n  ${frameSvg}\n  </g>` : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(outW)}" height="${fmt(outH)}" viewBox="${fmt(vx)} ${fmt(vy)} ${fmt(vw)} ${fmt(vh)}" overflow="hidden">${bgRect}${framesLayer}
  <g id="wires">
    ${wireSvg}
  </g>
  <g id="junctions">
    ${junctionSvg}
  </g>
  <g id="components">
  ${compSvg}
  </g>
</svg>
`;
}

export interface ExportPreviewResult {
  svg: string;
  framing: ExportFramingResult;
  /** Full preview SVG viewBox (previewBox + outer framing gutter) */
  previewViewBox: Rect;
}

export interface LayoutViewportLike {
  innerWidth: number;
  innerHeight: number;
  clientWidth?: number;
  clientHeight?: number;
}

/**
 * Compute the updated crop offset when dragging the crop frame in the export preview.
 * Dragging right/down (+deltaClientX / +deltaClientY) moves the crop frame right/down
 * across the schematic.
 */
export function applyCropPreviewDrag(
  startOffset: { x: number; y: number },
  deltaClientX: number,
  deltaClientY: number,
  scalePerPx: number,
): { x: number; y: number } {
  return {
    x: Math.round(startOffset.x + deltaClientX * scalePerPx),
    y: Math.round(startOffset.y + deltaClientY * scalePerPx),
  };
}

/**
 * Resolve the unzoomed layout viewport size for ExportModal sizing.
 * Deliberately ignores `window.visualViewport` so browser/touch pinch-zoom
 * preserves the pre-zoom modal layout instead of shrinking the preview.
 */
export function resolveExportModalViewport(vp: LayoutViewportLike): {
  width: number;
  height: number;
} {
  const width =
    typeof vp.clientWidth === 'number' && Number.isFinite(vp.clientWidth) && vp.clientWidth > 0
      ? vp.clientWidth
      : Number.isFinite(vp.innerWidth) && vp.innerWidth > 0
        ? vp.innerWidth
        : 1;
  const height =
    typeof vp.clientHeight === 'number' && Number.isFinite(vp.clientHeight) && vp.clientHeight > 0
      ? vp.clientHeight
      : Number.isFinite(vp.innerHeight) && vp.innerHeight > 0
        ? vp.innerHeight
        : 1;
  return { width, height };
}

export interface ExportPreviewDisplaySize {
  width: number;
  height: number;
  scale: number;
}

/**
 * Fit a preview SVG's natural dimensions proportionally inside the available
 * stage bounds without upscaling beyond 1x so small circuits remain crisp and
 * the export modal dynamically expands or contracts vertically to match.
 */
export function computeExportPreviewSize(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number,
): ExportPreviewDisplaySize {
  const nw = Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 1;
  const nh = Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 1;
  const mw = Number.isFinite(maxWidth) && maxWidth > 0 ? maxWidth : 1;
  const mh = Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : 1;
  const scale = Math.min(1, mw / nw, mh / nh);
  return {
    width: Math.max(1, Math.min(Math.floor(mw), Math.floor(nw * scale))),
    height: Math.max(1, Math.min(Math.floor(mh), Math.floor(nh * scale))),
    scale,
  };
}

/**
 * Render an SVG preview showing the FULL schematic plus a crisp export boundary
 * frame and shaded outer gutter/mask indicating the exact exported region
 * (for both auto-fit and fixed/cropped aspect ratios).
 */
export function exportSheetToCropPreviewSvg(
  sheet: SheetDocument,
  partialOptions: Partial<SvgExportOptions> = {},
): ExportPreviewResult {
  const opts: SvgExportOptions = { ...DEFAULT_SVG_EXPORT_OPTIONS, ...partialOptions };
  const fontFamily =
    opts.fontFamily === 'serif'
      ? "'STIX Two Text', 'Times New Roman', Georgia, serif"
      : "'Inter', 'Helvetica Neue', Arial, sans-serif";

  const framing = computeExportViewBox(sheet, opts);
  const { previewBox, exportBox } = framing;
  const pad = Math.max(12, Math.round(Math.max(previewBox.width, previewBox.height) * 0.025));
  const pvX = previewBox.x - pad;
  const pvY = previewBox.y - pad;
  const pvW = previewBox.width + pad * 2;
  const pvH = previewBox.height + pad * 2;
  const bgFill = opts.transparentBackground ? 'none' : opts.backgroundColor;

  const { frameSvg, wireSvg, junctionSvg, compSvg } = buildSheetSvgBody(
    sheet,
    opts,
    fontFamily,
    bgFill,
  );

  // Even-odd compound path shades everything OUTSIDE exportBox so the exported range
  // (including padding in auto mode and cropped regions in fixed aspect modes) is unmistakably visible
  const outerRectPath = `M ${fmt(pvX)} ${fmt(pvY)} H ${fmt(pvX + pvW)} V ${fmt(pvY + pvH)} H ${fmt(pvX)} Z`;
  const innerRectPath = `M ${fmt(exportBox.x)} ${fmt(exportBox.y)} H ${fmt(exportBox.x + exportBox.width)} V ${fmt(exportBox.y + exportBox.height)} H ${fmt(exportBox.x)} Z`;

  const frameStroke = framing.clipped ? '#f59e0b' : '#0284c7';

  const bgRect = opts.transparentBackground
    ? ''
    : `\n  <rect x="${fmt(exportBox.x)}" y="${fmt(exportBox.y)}" width="${fmt(exportBox.width)}" height="${fmt(exportBox.height)}" fill="${opts.backgroundColor}" />`;

  const overlaySvg = `\n  <g id="export-frame-overlay" pointer-events="none">
    <path d="${outerRectPath} ${innerRectPath}" fill="rgba(15, 23, 42, 0.42)" fill-rule="evenodd" />
    <rect x="${fmt(exportBox.x)}" y="${fmt(exportBox.y)}" width="${fmt(exportBox.width)}" height="${fmt(exportBox.height)}" fill="none" stroke="${frameStroke}" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" />
  </g>`;

  const framesLayer = frameSvg ? `\n  <g id="frames">\n  ${frameSvg}\n  </g>` : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(pvW)}" height="${fmt(pvH)}" viewBox="${fmt(pvX)} ${fmt(pvY)} ${fmt(pvW)} ${fmt(pvH)}">${bgRect}${framesLayer}
  <g id="wires">
    ${wireSvg}
  </g>
  <g id="junctions">
    ${junctionSvg}
  </g>
  <g id="components">
  ${compSvg}
  </g>${overlaySvg}
</svg>`;

  return {
    svg,
    framing,
    previewViewBox: { x: pvX, y: pvY, width: pvW, height: pvH },
  };
}

/** Generate a tiny inline SVG string for palette preview thumbnails */
export function buildPaletteIconSvg(type: ComponentType, standard: SymbolStandard): string {
  const entry = COMPONENT_CATALOG[type];
  const dummy: ComponentInstance = {
    id: '__icon__',
    type,
    x: 0,
    y: 0,
    rotation: 0,
    refDes: type === 'TEXT_LABEL' ? 'T' : '',
    value:
      type === 'CTRL_BLOCK'
        ? 'G(s)'
        : type === 'CTRL_INTEGRATOR'
          ? '1/s'
          : type === 'CTRL_GAIN'
            ? 'K'
            : type === 'DSP_DELAY'
              ? 'z^{-1}'
              : type === 'DSP_DOWNSAMPLE'
                ? 'M'
                : type === 'DSP_UPSAMPLE'
                  ? 'L'
                  : type === 'TEXT_LABEL'
                    ? 'f(x)'
                    : '',
    props: {
      ...entry.defaultProps,
      ...(type === 'FRAME_BOX' ? { frameWidth: 68, frameHeight: 44, frameRadius: 4 } : {}),
      showRefDes: false,
      showValue:
        type === 'CTRL_BLOCK' ||
        type === 'CTRL_INTEGRATOR' ||
        type === 'CTRL_GAIN' ||
        type === 'DSP_DELAY' ||
        type === 'DSP_DOWNSAMPLE' ||
        type === 'DSP_UPSAMPLE' ||
        type === 'TEXT_LABEL',
    },
  };
  const prims = buildSymbolPrimitives(dummy, standard);
  const w = Math.max(88, entry.width + 16);
  const h = Math.max(56, entry.height + 16);
  const primStr = prims
    .map((p) => primitiveToSvg(p, 2.2, 'currentColor', 'none', 'Georgia, serif', dummy))
    .join('');
  const labelStr =
    type === 'CTRL_BLOCK' ||
    type === 'CTRL_INTEGRATOR' ||
    type === 'CTRL_GAIN' ||
    type === 'DSP_DELAY' ||
    type === 'TEXT_LABEL'
      ? svgMathText(dummy.value, 0, 0, {
          fontSize: 15,
          color: 'currentColor',
          align: 'center',
          italic: true,
          fontFamily: 'Georgia, serif',
        })
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-w / 2} ${-h / 2} ${w} ${h}" width="38" height="26">${primStr}${labelStr}</svg>`;
}
