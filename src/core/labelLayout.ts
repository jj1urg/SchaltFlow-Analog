import { measureMathLabelBox } from './mathLabel';
import { computeSymbolVisualExtents } from './symbols';
import { ComponentInstance, LabelPosition, SymbolStandard } from './types';

export interface PlacedText {
  text: string;
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
  fontSize: number;
  italic: boolean;
  bold: boolean;
}

const SOURCE_TYPES = new Set([
  'DC_VOLTAGE',
  'BATTERY',
  'AC_VOLTAGE',
  'PULSE_SOURCE',
  'CURRENT_SOURCE',
  'DEP_VOLTAGE',
  'DEP_CURRENT',
]);

const TRANSISTOR_TYPES = new Set([
  'BJT_NPN',
  'BJT_PNP',
  'MOSFET_N',
  'MOSFET_P',
  'JFET_N',
  'JFET_P',
]);

/**
 * Compute deterministic world-space label placements (RefDes & Value)
 * supporting all 8 compass neighbors around a component,
 * shared identically by Canvas 2D rendering and publication SVG export.
 *
 * Uses the component's actual rendered symbol primitive extents so asymmetric
 * features (e.g. IEC current-source side arrow, LED/LDR light arrows, thermistor
 * annotations, voltage-arrow polarity signs, rotated/flipped symbols) never overlap labels.
 */
export function computeComponentLabels(
  comp: ComponentInstance,
  standard: SymbolStandard = 'iec',
  connectedPinIds?: ReadonlySet<string>,
): PlacedText[] {
  const pos: LabelPosition = comp.props.labelPosition ?? 'auto';
  if (pos === 'hidden') return [];

  // Special inside-body components
  if (comp.type === 'TEXT_LABEL') {
    const txt = comp.value || comp.refDes;
    if (!txt) return [];
    return [
      {
        text: txt,
        x: comp.x,
        y: comp.y,
        align: 'center',
        fontSize: comp.props.fontSize ?? 14,
        italic: false,
        bold: false,
      },
    ];
  }

  if (comp.type === 'FRAME_BOX') {
    const titlePos = comp.props.frameTitlePosition ?? 'top-left';
    if (titlePos === 'hidden' || comp.props.showValue === false) return [];
    const txt = comp.value || comp.refDes;
    if (!txt) return [];
    const rawW = Math.max(60, Math.min(2000, comp.props.frameWidth ?? 240));
    const rawH = Math.max(40, Math.min(1600, comp.props.frameHeight ?? 160));
    const rotated = comp.rotation === 90 || comp.rotation === 270;
    const w = rotated ? rawH : rawW;
    const h = rotated ? rawW : rawH;
    const fs = comp.props.fontSize ?? 12;
    const padX = 10;
    const padY = fs * 0.7 + 6;
    if (titlePos === 'top-center') {
      return [
        {
          text: txt,
          x: comp.x,
          y: comp.y - h / 2 - padY + 4,
          align: 'center',
          fontSize: fs,
          italic: false,
          bold: true,
        },
      ];
    }
    if (titlePos === 'bottom-left') {
      return [
        {
          text: txt,
          x: comp.x - w / 2 + padX,
          y: comp.y + h / 2 + padY - 4,
          align: 'left',
          fontSize: fs,
          italic: false,
          bold: true,
        },
      ];
    }
    return [
      {
        text: txt,
        x: comp.x - w / 2 + padX,
        y: comp.y - h / 2 - padY + 4,
        align: 'left',
        fontSize: fs,
        italic: false,
        bold: true,
      },
    ];
  }

  if (
    comp.type === 'CTRL_BLOCK' ||
    comp.type === 'CTRL_INTEGRATOR' ||
    comp.type === 'CTRL_GAIN' ||
    comp.type === 'DSP_DELAY'
  ) {
    const txt = comp.value || comp.refDes;
    if (!txt) return [];
    return [
      {
        text: txt,
        x: comp.type === 'CTRL_GAIN' ? comp.x - 4 : comp.x,
        y: comp.y,
        align: 'center',
        fontSize: 13.5,
        italic: true,
        bold: false,
      },
    ];
  }

  const lines: { text: string; italic: boolean }[] = [];
  if ((comp.props.showRefDes ?? true) && comp.refDes.trim()) {
    lines.push({ text: comp.refDes.trim(), italic: true });
  }
  const valueDrawnInside = comp.type === 'DSP_DOWNSAMPLE' || comp.type === 'DSP_UPSAMPLE';
  if (!valueDrawnInside && (comp.props.showValue ?? true) && comp.value.trim()) {
    lines.push({ text: comp.value.trim(), italic: false });
  }
  if (lines.length === 0) return [];

  const visual = computeSymbolVisualExtents(comp, standard, connectedPinIds);
  const isVertical = comp.rotation === 90 || comp.rotation === 270;

  let resolvedPos: Exclude<LabelPosition, 'auto' | 'hidden'>;
  if (pos !== 'auto') {
    resolvedPos = pos;
  } else if (comp.type === 'VCC' || comp.type === 'TEST_POINT') {
    resolvedPos = 'top';
  } else if (comp.type === 'PORT') {
    resolvedPos = 'left';
  } else if (comp.type === 'NET_LABEL' || comp.type === 'CURRENT_ARROW') {
    resolvedPos = 'top';
  } else if (comp.type === 'VOLTAGE_ARROW') {
    resolvedPos = isVertical ? 'top' : 'right';
  } else if (SOURCE_TYPES.has(comp.type)) {
    resolvedPos = isVertical ? 'top' : 'left';
  } else if (TRANSISTOR_TYPES.has(comp.type)) {
    resolvedPos = comp.flipX ? 'left' : 'right';
  } else {
    resolvedPos = isVertical ? 'right' : 'top';
  }

  const fontSize = 12.5;
  const metrics = lines.map((l) => measureMathLabelBox(l.text, fontSize, { italic: l.italic }));
  const lineGap = lines.length >= 2 ? Math.max(14, metrics[0].descent + metrics[1].ascent + 3) : 14;
  const firstAscent = metrics[0].ascent;
  const lastDescent = metrics[metrics.length - 1].descent;

  // Consistent edge-to-text clearance guarantees labels never touch symbols or auxiliary arrows
  const gapX = 7;
  const gapY = 6;
  const minSide =
    comp.type === 'PORT' || comp.type === 'NET_LABEL' || comp.type === 'CTRL_BRANCH' ? 5 : 10;

  const clearLeft = Math.max(minSide, visual.left) + gapX;
  const clearRight = Math.max(minSide, visual.right) + gapX;
  const clearTop = Math.max(minSide, visual.top) + gapY;
  const clearBottom = Math.max(minSide, visual.bottom) + gapY;

  /**
   * Compute quadrant vertical clearance for diagonal placement so corner labels stay compact
   * while cleanly avoiding corner protrusions (e.g. LED/LDR light arrows, current-source arrows,
   * thermistor +t° marks, and op-amp corners).
   */
  const computeDiagAnchor = (
    horiz: 'left' | 'right',
    vert: 'top' | 'bottom',
  ): { dx: number; edgeY: number } => {
    const isSmallNode =
      comp.type === 'PORT' ||
      comp.type === 'NET_LABEL' ||
      comp.type === 'TEST_POINT' ||
      comp.type === 'CTRL_BRANCH';
    const sideExtent = horiz === 'right' ? visual.right : visual.left;
    const dx = isSmallNode ? 8 : Math.max(12, Math.min(sideExtent * 0.55 + 4, 24));

    let localVertExtent = 0;
    for (const b of visual.boxes) {
      const overlapsX = horiz === 'right' ? b.maxX >= dx - 2 : b.minX <= -(dx - 2);
      if (!overlapsX) continue;
      if (vert === 'top') {
        localVertExtent = Math.max(localVertExtent, -b.minY);
      } else {
        localVertExtent = Math.max(localVertExtent, b.maxY);
      }
    }

    const baseVertExtent = Math.max(minSide, localVertExtent);
    return { dx, edgeY: baseVertExtent + gapY };
  };

  const out: PlacedText[] = [];

  const pushLines = (x: number, firstCenterY: number, align: 'left' | 'center' | 'right') => {
    lines.forEach((l, idx) => {
      out.push({
        text: l.text,
        x,
        y: firstCenterY + idx * lineGap,
        align,
        fontSize,
        italic: l.italic,
        bold: false,
      });
    });
  };

  const totalSpanY = (lines.length - 1) * lineGap;
  const sideFirstY = comp.y - (totalSpanY + lastDescent - firstAscent) / 2;

  switch (resolvedPos) {
    case 'top':
      pushLines(comp.x, comp.y - clearTop - lastDescent - totalSpanY, 'center');
      break;
    case 'bottom':
      pushLines(comp.x, comp.y + clearBottom + firstAscent, 'center');
      break;
    case 'right':
      pushLines(comp.x + clearRight, sideFirstY, 'left');
      break;
    case 'left':
      pushLines(comp.x - clearLeft, sideFirstY, 'right');
      break;
    case 'top-right': {
      const { dx, edgeY } = computeDiagAnchor('right', 'top');
      pushLines(comp.x + dx, comp.y - edgeY - lastDescent - totalSpanY, 'left');
      break;
    }
    case 'top-left': {
      const { dx, edgeY } = computeDiagAnchor('left', 'top');
      pushLines(comp.x - dx, comp.y - edgeY - lastDescent - totalSpanY, 'right');
      break;
    }
    case 'bottom-right': {
      const { dx, edgeY } = computeDiagAnchor('right', 'bottom');
      pushLines(comp.x + dx, comp.y + edgeY + firstAscent, 'left');
      break;
    }
    case 'bottom-left': {
      const { dx, edgeY } = computeDiagAnchor('left', 'bottom');
      pushLines(comp.x - dx, comp.y + edgeY + firstAscent, 'right');
      break;
    }
  }

  return out;
}
