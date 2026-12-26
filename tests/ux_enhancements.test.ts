import { describe, expect, it } from 'vitest';
import { hitTestComponent } from '../src/canvas/hitTest';
import {
  COMPONENT_CATALOG,
  getComponentBodySize,
  getComponentObstacleBounds,
  getComponentPins,
} from '../src/core/catalog';
import {
  buildSelectionClipboard,
  computeNextPasteOffset,
  cutSelectionFromSheet,
  pasteClipboardIntoSheet,
} from '../src/core/clipboard';
import { exportSheetToSvg } from '../src/core/exporters/svg';
import { computeComponentLabels } from '../src/core/labelLayout';
import {
  AC_RANGE_PRESETS,
  applyPinchZoomFactor,
  computeLeftFixedZoomWindow,
  computeTransientStepCount,
  computeVoltageYTicks,
  MAX_TRAN_ZOOM,
  panNormalizedWindow,
  parseNumericDraft,
  STOP_TIME_PRESETS,
  zoomNormalizedWindow,
} from '../src/core/plotUtils';
import {
  extractNetlist,
  solveAcAnalysis,
  solveDcSweep,
  solveTransientAnalysis,
} from '../src/core/solver';
import { buildPinConnectionStatusMap, buildSymbolPrimitives } from '../src/core/symbols';
import type { ComponentInstance, SheetDocument } from '../src/core/types';

function makeComp(
  id: string,
  type: ComponentInstance['type'],
  x: number,
  y: number,
  extra: Partial<ComponentInstance> = {},
): ComponentInstance {
  return {
    id,
    type,
    x,
    y,
    rotation: 0,
    refDes: id,
    value: '',
    props: {},
    ...extra,
  };
}

describe('SchaltFlow Analog — UX & High-Frequency Enhancements', () => {
  it('classifies pins into unconnected, direct pin-to-pin overlap, and wired states', () => {
    // R1 at x=100 has pins at x=60 (a) and x=140 (b)
    // R2 at x=180 has pins at x=140 (a) and x=220 (b) -> R1:b and R2:a directly overlap at (140, 100)
    // R3 at x=340 has pins at x=300 (a) and x=380 (b), wired from R2:b to R3:a
    const sheet: SheetDocument = {
      id: 's1',
      name: 'Sheet 1',
      components: [
        makeComp('R1', 'RESISTOR', 100, 100),
        makeComp('R2', 'RESISTOR', 180, 100),
        makeComp('R3', 'RESISTOR', 340, 100),
      ],
      wires: [
        {
          id: 'w1',
          from: { componentId: 'R2', pinId: '2' },
          to: { componentId: 'R3', pinId: '1' },
          points: [
            { x: 220, y: 100 },
            { x: 300, y: 100 },
          ],
        },
      ],
    };

    const status = buildPinConnectionStatusMap(sheet);
    expect(status.get('R1')?.get('1')).toBe('unconnected');
    expect(status.get('R1')?.get('2')).toBe('direct');
    expect(status.get('R2')?.get('1')).toBe('direct');
    expect(status.get('R2')?.get('2')).toBe('wired');
    expect(status.get('R3')?.get('1')).toBe('wired');
    expect(status.get('R3')?.get('2')).toBe('unconnected');
  });

  it('supports FRAME_BOX annotation with border-only hit testing, zero netlist warnings, and background SVG export', () => {
    expect(COMPONENT_CATALOG.FRAME_BOX).toBeDefined();
    const frame = makeComp('F1', 'FRAME_BOX', 200, 200, {
      value: 'フィルタ段',
      props: {
        frameWidth: 240,
        frameHeight: 160,
        frameLineStyle: 'dashed',
        frameRadius: 8,
        showValue: true,
      },
    });
    const rInside = makeComp('R1', 'RESISTOR', 200, 200, { value: '1k' });
    const gnd = makeComp('G1', 'GND', 160, 240);

    expect(getComponentPins(frame)).toHaveLength(0);
    expect(getComponentObstacleBounds(frame)).toBeNull();
    expect(getComponentBodySize(frame)).toEqual({ width: 240, height: 160 });

    const prims = buildSymbolPrimitives(frame, 'iec');
    const rectPrim = prims.find((p) => p.kind === 'rect');
    expect(rectPrim).toBeDefined();

    const labels = computeComponentLabels(frame, 'iec');
    expect(labels.some((l) => l.text === 'フィルタ段')).toBe(true);

    const sheet: SheetDocument = {
      id: 's1',
      name: 'Sheet 1',
      components: [rInside, frame, gnd],
      wires: [
        {
          id: 'w1',
          points: [
            { x: 160, y: 200 },
            { x: 160, y: 240 },
          ],
        },
      ],
    };

    // Clicking inside empty interior of frame should NOT select the frame
    expect(hitTestComponent({ x: 260, y: 230 }, sheet)).toBeNull();
    // Clicking the resistor inside the frame selects the resistor even if frame is later in array
    expect(hitTestComponent({ x: 200, y: 200 }, sheet)?.id).toBe('R1');
    // Clicking right on the frame border (top edge y = 200 - 80 = 120) selects the frame
    expect(hitTestComponent({ x: 200, y: 120 }, sheet)?.id).toBe('F1');

    // Netlist ignores FRAME_BOX without warning
    const net = extractNetlist(sheet);
    expect(net.diagnostics.filter((d) => d.componentId === 'F1')).toHaveLength(0);

    // SVG export draws frames behind wires
    const svg = exportSheetToSvg(sheet);
    expect(svg).toContain('data-component="FRAME_BOX"');
    expect(svg.indexOf('data-component="FRAME_BOX"')).toBeLessThan(svg.indexOf('id="wires"'));
  });

  it('provides high-frequency AC presets up to 10 GHz and accurately solves RF RC filter up to 10 GHz', () => {
    expect(AC_RANGE_PRESETS.some((p) => p.stopHz === 1_000_000_000)).toBe(true);
    expect(AC_RANGE_PRESETS.some((p) => p.stopHz === 10_000_000_000)).toBe(true);
    expect(STOP_TIME_PRESETS.some((p) => p.value <= 1e-8)).toBe(true);

    // RF low-pass filter: R = 50 Ohm, C = 1 / (2*pi*50*1e9) = 3.18309886 pF -> fc = 1 GHz
    const sheet: SheetDocument = {
      id: 'rf',
      name: 'RF LPF',
      components: [
        makeComp('V1', 'AC_VOLTAGE', 100, 200, {
          value: '1V',
          props: { sim: { waveform: 'sine', amplitude: 1, frequency: 1e9, acMagnitude: 1 } },
        }),
        makeComp('R1', 'RESISTOR', 200, 160, { value: '50' }),
        makeComp('C1', 'CAPACITOR', 280, 200, { rotation: 90, value: '3.1831pF' }),
        makeComp('G1', 'GND', 100, 260),
        makeComp('G2', 'GND', 280, 260),
        makeComp('P_OUT', 'PORT', 320, 160, { refDes: 'Vout' }),
      ],
      wires: [
        {
          id: 'w1',
          from: { componentId: 'V1', pinId: 'p' },
          to: { componentId: 'R1', pinId: 'a' },
          points: [
            { x: 100, y: 160 },
            { x: 160, y: 160 },
          ],
        },
        {
          id: 'w2',
          from: { componentId: 'R1', pinId: 'b' },
          to: { componentId: 'C1', pinId: 'a' },
          points: [
            { x: 240, y: 160 },
            { x: 280, y: 160 },
          ],
        },
        {
          id: 'w3',
          from: { componentId: 'C1', pinId: 'a' },
          to: { componentId: 'P_OUT', pinId: 'p' },
          points: [
            { x: 280, y: 160 },
            { x: 320, y: 160 },
          ],
        },
        {
          id: 'w4',
          from: { componentId: 'V1', pinId: 'n' },
          to: { componentId: 'G1', pinId: 'gnd' },
          points: [
            { x: 100, y: 240 },
            { x: 100, y: 260 },
          ],
        },
        {
          id: 'w5',
          from: { componentId: 'C1', pinId: 'b' },
          to: { componentId: 'G2', pinId: 'gnd' },
          points: [
            { x: 280, y: 240 },
            { x: 280, y: 260 },
          ],
        },
      ],
    };

    const ac = solveAcAnalysis(sheet, {
      startHz: 1_000_000,
      stopHz: 10_000_000_000,
      pointsPerDecade: 10,
      extraFrequencies: [1_000_000_000, 10_000_000_000],
    });
    expect(ac.ok).toBe(true);
    const outNode = ac.netlist.pinToNode.get('P_OUT:p')!;
    const idx1G = ac.frequencies.findIndex((f) => Math.abs(f - 1e9) < 1e3);
    const idx10G = ac.frequencies.findIndex((f) => Math.abs(f - 10e9) < 1e4);
    expect(idx1G).toBeGreaterThan(-1);
    expect(idx10G).toBeGreaterThan(-1);
    // At fc = 1 GHz -> -3.01 dB
    expect(ac.nodeMagDb[outNode][idx1G]).toBeCloseTo(-3.01, 1);
    // At 10 * fc = 10 GHz -> -20.04 dB
    expect(ac.nodeMagDb[outNode][idx10G]).toBeCloseTo(-20.04, 1);
  });

  it('always includes 0 V in voltage Y-axis ticks when 0 is in range without label overlap', () => {
    const cases: Array<[number, number]> = [
      [-1.2, 4.8],
      [-0.25, 5.25],
      [-5.5, 5.5],
      [-3.1, 0.1],
      [0, 5],
    ];
    for (const [yMin, yMax] of cases) {
      const ticks = computeVoltageYTicks(yMin, yMax, 180);
      expect(ticks.some((t) => Math.abs(t.value) < 1e-9)).toBe(true);
      // Verify no two tick labels are closer than 14px vertically
      const ys = ticks.map((t) => ((yMax - t.value) / (yMax - yMin)) * 180).sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) {
        expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(13.5);
      }
    }
  });

  it('parses numeric drafts while preserving empty state as invalid without coercing to 0 or 1', () => {
    expect(parseNumericDraft('')).toEqual({ valid: false, empty: true, value: null });
    expect(parseNumericDraft('   ')).toEqual({ valid: false, empty: true, value: null });
    expect(parseNumericDraft('-', { allowEngineering: true })).toEqual({
      valid: false,
      empty: false,
      value: null,
    });
    expect(parseNumericDraft('1000', { min: 0.1 })).toEqual({
      valid: true,
      empty: false,
      value: 1000,
    });
    expect(parseNumericDraft('0', { min: 0.1 })).toEqual({
      valid: false,
      empty: false,
      value: null,
    });
    expect(parseNumericDraft('1G', { allowEngineering: true, min: 0.1 })).toEqual({
      valid: true,
      empty: false,
      value: 1_000_000_000,
    });
    expect(parseNumericDraft('10GHz', { allowEngineering: true, min: 0.1 })).toEqual({
      valid: true,
      empty: false,
      value: 10_000_000_000,
    });
  });

  it('cuts selected components and internal wires into clipboard and restores cleanly on paste', () => {
    const sheet: SheetDocument = {
      id: 's1',
      name: 'Sheet 1',
      components: [
        makeComp('R1', 'RESISTOR', 100, 100, { refDes: 'R_1', value: '1k' }),
        makeComp('R2', 'RESISTOR', 220, 100, { refDes: 'R_2', value: '2k' }),
        makeComp('R3', 'RESISTOR', 360, 100, { refDes: 'R_3', value: '3k' }),
      ],
      wires: [
        {
          id: 'w12',
          from: { componentId: 'R1', pinId: '2' },
          to: { componentId: 'R2', pinId: '1' },
          points: [
            { x: 140, y: 100 },
            { x: 180, y: 100 },
          ],
        },
        {
          id: 'w23',
          from: { componentId: 'R2', pinId: '2' },
          to: { componentId: 'R3', pinId: '1' },
          points: [
            { x: 260, y: 100 },
            { x: 320, y: 100 },
          ],
        },
      ],
    };

    const selComps = new Set(['R1', 'R2']);
    const selWires = new Set<string>();
    const clip = buildSelectionClipboard(sheet, selComps, selWires, true);
    expect(clip.components).toHaveLength(2);
    expect(clip.wires).toHaveLength(1);
    expect(clip.wires[0].id).toBe('w12');
    expect(clip.fromCut).toBe(true);

    const afterCut = cutSelectionFromSheet(sheet, selComps, selWires);
    expect(afterCut.components.map((c) => c.id)).toEqual(['R3']);
    // Both w12 (internal) and w23 (attached to deleted R2) are removed
    expect(afterCut.wires).toHaveLength(0);

    // First paste after cut uses offset 0, subsequent pastes cascade 40, 80, 120...
    expect(computeNextPasteOffset(clip, 40)).toBe(0);
    clip.pasteCount += 1;
    expect(computeNextPasteOffset(clip, 40)).toBe(40);
    clip.pasteCount += 1;
    expect(computeNextPasteOffset(clip, 40)).toBe(80);
    clip.pasteCount += 1;
    expect(computeNextPasteOffset(clip, 40)).toBe(120);

    // Consecutive pastes after copy cascade 40, 80, 120...
    const copyClip = buildSelectionClipboard(sheet, selComps, selWires, false);
    expect(computeNextPasteOffset(copyClip, 40)).toBe(40);
    copyClip.pasteCount += 1;
    expect(computeNextPasteOffset(copyClip, 40)).toBe(80);
    copyClip.pasteCount += 1;
    expect(computeNextPasteOffset(copyClip, 40)).toBe(120);

    const pasted = pasteClipboardIntoSheet(
      afterCut,
      clip,
      0,
      (prefix, idx) => `${prefix}_new_${idx}`,
    );
    expect(pasted.sheet.components).toHaveLength(3);
    expect(pasted.sheet.wires).toHaveLength(1);
    expect(pasted.newCompIds.size).toBe(2);
    expect(pasted.newWireIds.size).toBe(1);
  });

  it('samples transient waveforms at high resolution (>5x finer than 240 steps) and supports left-fixed pinch zoom', () => {
    // Step count should be at least 5x finer than legacy 240 steps
    expect(computeTransientStepCount(false)).toBeGreaterThanOrEqual(1500);
    expect(computeTransientStepCount(true)).toBeGreaterThanOrEqual(1200);

    // Left-fixed zoom keeps tStart === 0 and shrinks tEnd = stopTime / zoom
    expect(computeLeftFixedZoomWindow(1e-3, 1)).toEqual({ tStart: 0, tEnd: 1e-3, zoom: 1 });
    expect(computeLeftFixedZoomWindow(1e-3, 4)).toEqual({ tStart: 0, tEnd: 2.5e-4, zoom: 4 });
    expect(computeLeftFixedZoomWindow(1e-3, 0.2)).toEqual({ tStart: 0, tEnd: 1e-3, zoom: 1 });
    expect(computeLeftFixedZoomWindow(1e-3, 9999).zoom).toBe(MAX_TRAN_ZOOM);

    expect(applyPinchZoomFactor(2, 1.5)).toBeCloseTo(3, 5);
    expect(applyPinchZoomFactor(1, 0.5)).toBe(1);
    expect(applyPinchZoomFactor(MAX_TRAN_ZOOM, 2)).toBe(MAX_TRAN_ZOOM);

    // Solver supports >2000 steps (e.g. 2500 steps) cleanly without clamping to 2000
    const sheet: SheetDocument = {
      id: 'tran_hi',
      name: 'HighRes Tran',
      components: [
        makeComp('V1', 'AC_VOLTAGE', 100, 200, {
          value: '1V',
          props: { sim: { waveform: 'sine', amplitude: 1, frequency: 1e6 } },
        }),
        makeComp('R1', 'RESISTOR', 200, 160, { value: '1k' }),
        makeComp('G1', 'GND', 100, 260),
        makeComp('G2', 'GND', 260, 260),
      ],
      wires: [
        {
          id: 'w1',
          from: { componentId: 'V1', pinId: 'p' },
          to: { componentId: 'R1', pinId: '1' },
          points: [
            { x: 100, y: 160 },
            { x: 160, y: 160 },
          ],
        },
        {
          id: 'w2',
          from: { componentId: 'R1', pinId: '2' },
          to: { componentId: 'G2', pinId: 'gnd' },
          points: [
            { x: 240, y: 160 },
            { x: 260, y: 260 },
          ],
        },
        {
          id: 'w3',
          from: { componentId: 'V1', pinId: 'n' },
          to: { componentId: 'G1', pinId: 'gnd' },
          points: [
            { x: 100, y: 240 },
            { x: 100, y: 260 },
          ],
        },
      ],
    };
    const tran = solveTransientAnalysis(sheet, { stopTime: 1e-5, steps: 2500 });
    expect(tran.ok).toBe(true);
    expect(tran.times.length).toBe(2501);
  });

  it('samples AC Bode and DC Sweep at 5x higher default resolution and supports JUNCTION_NODE equipotential branching', () => {
    expect(COMPONENT_CATALOG.JUNCTION_NODE).toBeDefined();
    const jNode = makeComp('J1', 'JUNCTION_NODE', 200, 160);
    expect(getComponentPins(jNode)).toHaveLength(1);
    expect(getComponentObstacleBounds(jNode)).toBeNull();

    // Parallel branches joined via JUNCTION_NODE: V1 -> R1 -> J1 -> (R2 || R3) -> GND
    // R1 = 1k, R2 = 2k, R3 = 2k => R2 || R3 = 1k => V(J1) = 0.5 * V1
    const sheet: SheetDocument = {
      id: 'j_test',
      name: 'Junction Parallel',
      components: [
        makeComp('V1', 'DC_VOLTAGE', 80, 200, {
          value: '10V',
          props: { sim: { waveform: 'dc', dcValue: 10, acMagnitude: 1 } },
        }),
        makeComp('R1', 'RESISTOR', 140, 160, { value: '1k' }),
        jNode,
        makeComp('R2', 'RESISTOR', 260, 140, { value: '2k' }),
        makeComp('R3', 'RESISTOR', 260, 200, { value: '2k' }),
        makeComp('C1', 'CAPACITOR', 260, 260, { value: '100nF' }),
        makeComp('G1', 'GND', 80, 260),
        makeComp('G2', 'GND', 320, 260),
      ],
      wires: [
        {
          id: 'w1',
          from: { componentId: 'V1', pinId: 'p' },
          to: { componentId: 'R1', pinId: '1' },
          points: [
            { x: 80, y: 160 },
            { x: 100, y: 160 },
          ],
        },
        {
          id: 'w2',
          from: { componentId: 'R1', pinId: '2' },
          to: { componentId: 'J1', pinId: 'p' },
          points: [
            { x: 180, y: 160 },
            { x: 200, y: 160 },
          ],
        },
        {
          id: 'w3',
          from: { componentId: 'J1', pinId: 'p' },
          to: { componentId: 'R2', pinId: '1' },
          points: [
            { x: 200, y: 160 },
            { x: 220, y: 140 },
          ],
        },
        {
          id: 'w4',
          from: { componentId: 'J1', pinId: 'p' },
          to: { componentId: 'R3', pinId: '1' },
          points: [
            { x: 200, y: 160 },
            { x: 220, y: 200 },
          ],
        },
        {
          id: 'w5',
          from: { componentId: 'J1', pinId: 'p' },
          to: { componentId: 'C1', pinId: '1' },
          points: [
            { x: 200, y: 160 },
            { x: 220, y: 260 },
          ],
        },
        {
          id: 'w6',
          from: { componentId: 'R2', pinId: '2' },
          to: { componentId: 'G2', pinId: 'gnd' },
          points: [
            { x: 300, y: 140 },
            { x: 320, y: 260 },
          ],
        },
        {
          id: 'w7',
          from: { componentId: 'R3', pinId: '2' },
          to: { componentId: 'G2', pinId: 'gnd' },
          points: [
            { x: 300, y: 200 },
            { x: 320, y: 260 },
          ],
        },
        {
          id: 'w8',
          from: { componentId: 'C1', pinId: '2' },
          to: { componentId: 'G2', pinId: 'gnd' },
          points: [
            { x: 300, y: 260 },
            { x: 320, y: 260 },
          ],
        },
        {
          id: 'w9',
          from: { componentId: 'V1', pinId: 'n' },
          to: { componentId: 'G1', pinId: 'gnd' },
          points: [
            { x: 80, y: 240 },
            { x: 80, y: 260 },
          ],
        },
      ],
    };

    const net = extractNetlist(sheet);
    expect(net.diagnostics.filter((d) => d.componentId === 'J1')).toHaveLength(0);
    // R1:2, R2:1, R3:1, C1:1, and J1:p must all share the exact same electrical node
    const jNid = net.pinToNode.get('J1:p')!;
    expect(net.pinToNode.get('R1:2')).toBe(jNid);
    expect(net.pinToNode.get('R2:1')).toBe(jNid);
    expect(net.pinToNode.get('R3:1')).toBe(jNid);
    expect(net.pinToNode.get('C1:1')).toBe(jNid);

    // Default AC Bode resolution >= 100 pts/decade (3 decades -> >= 300 points)
    const ac = solveAcAnalysis(sheet, { startHz: 100, stopHz: 100_000 });
    expect(ac.ok).toBe(true);
    expect(ac.frequencies.length).toBeGreaterThanOrEqual(300);

    // Default DC Sweep resolution >= 300 steps & supports up to 1000+ steps without clamping at 400
    const sweepDefault = solveDcSweep(sheet, { startValue: 0, stopValue: 10 });
    expect(sweepDefault.ok).toBe(true);
    expect(sweepDefault.sweepValues.length).toBeGreaterThanOrEqual(301);
    expect(sweepDefault.nodeVoltages[jNid].at(-1)).toBeCloseTo(5.0, 2);

    const sweepFine = solveDcSweep(sheet, { startValue: 0, stopValue: 10, steps: 600 });
    expect(sweepFine.ok).toBe(true);
    expect(sweepFine.sweepValues.length).toBe(601);

    const svg = exportSheetToSvg(sheet);
    expect(svg).toContain('data-component="JUNCTION_NODE"');

    // JUNCTION_NODE circle matches wire solder junction dots identically (r = 3.2, fill-only without stroke widening)
    const jPrims = buildSymbolPrimitives(jNode, 'iec');
    const jDot = jPrims.find((p) => p.kind === 'circle');
    expect(jDot && jDot.kind === 'circle' ? jDot.r : 0).toBeCloseTo(3.2, 4);
    expect(jDot && jDot.kind === 'circle' ? jDot.noStroke : false).toBe(true);

    // Bounded normalized zoom & pan window for AC Bode and DC Sweep stays strictly within [0, 1]
    const z1 = zoomNormalizedWindow({ u0: 0, u1: 1 }, 4, 0.5);
    expect(z1.u1 - z1.u0).toBeCloseTo(0.25, 5);
    expect(z1.u0).toBeCloseTo(0.375, 5);
    expect(z1.u1).toBeCloseTo(0.625, 5);

    // Clamping at boundaries
    const zEdge = zoomNormalizedWindow({ u0: 0, u1: 1 }, 4, 0.02);
    expect(zEdge.u0).toBeGreaterThanOrEqual(0);
    expect(zEdge.u1).toBeLessThanOrEqual(1);
    expect(zEdge.u1 - zEdge.u0).toBeCloseTo(0.25, 5);

    const zOut = zoomNormalizedWindow(z1, 0.1, 0.5);
    expect(zOut).toEqual({ u0: 0, u1: 1 });

    const panned = panNormalizedWindow(z1, 0.9);
    expect(panned.u1).toBeCloseTo(1, 5);
    expect(panned.u0).toBeCloseTo(0.75, 5);
  });

  it('re-samples AC Bode analysis densely across any zoomed narrow frequency window (including <10% span)', () => {
    const vin = makeComp('v1', 'AC_VOLTAGE', 0, 0, {
      refDes: 'V1',
      value: '1V',
      sim: {
        waveform: 'sine',
        dcValue: 0,
        amplitude: 1,
        frequency: 1000,
        acMagnitude: 1,
        acPhaseDeg: 0,
      },
    });
    const r1 = makeComp('r1', 'RESISTOR', 100, -40, { refDes: 'R1', value: '1k' });
    const c1 = makeComp('c1', 'CAPACITOR', 200, 0, { refDes: 'C1', value: '100n' }, 90);
    const gnd = makeComp('g1', 'GND', 0, 80, { refDes: 'GND' });
    const sheet: SheetDocument = {
      id: 'ac-zoom-sheet',
      name: 'AC Zoom',
      components: [vin, r1, c1, gnd],
      wires: [
        {
          id: 'w1',
          from: { componentId: 'v1', pinId: 'pos' },
          to: { componentId: 'r1', pinId: '1' },
          points: [
            { x: 0, y: -40 },
            { x: 60, y: -40 },
          ],
        },
        {
          id: 'w2',
          from: { componentId: 'r1', pinId: '2' },
          to: { componentId: 'c1', pinId: '1' },
          points: [
            { x: 140, y: -40 },
            { x: 200, y: -40 },
          ],
        },
        {
          id: 'w3',
          from: { componentId: 'c1', pinId: '2' },
          to: { componentId: 'g1', pinId: 'gnd' },
          points: [
            { x: 200, y: 40 },
            { x: 0, y: 80 },
          ],
        },
        {
          id: 'w4',
          from: { componentId: 'v1', pinId: 'neg' },
          to: { componentId: 'g1', pinId: 'gnd' },
          points: [
            { x: 0, y: 40 },
            { x: 0, y: 80 },
          ],
        },
      ],
    };

    // Full 10 Hz .. 1 MHz sweep (5 decades)
    const full = solveAcAnalysis(sheet, { startHz: 10, stopHz: 1_000_000, minTotalPoints: 600 });
    expect(full.ok).toBe(true);
    expect(full.frequencies.length).toBeGreaterThanOrEqual(600);

    // 2x zoom (2.5 decades): must maintain >= 600 points (2x finer log spacing than full sweep)
    const zoom2x = solveAcAnalysis(sheet, {
      startHz: 100,
      stopHz: Math.pow(10, 4.5),
      minTotalPoints: 600,
    });
    expect(zoom2x.ok).toBe(true);
    expect(zoom2x.frequencies.length).toBeGreaterThanOrEqual(600);
    const fullLogStep = Math.log10(full.frequencies[1] / full.frequencies[0]);
    const z2LogStep = Math.log10(zoom2x.frequencies[1] / zoom2x.frequencies[0]);
    expect(z2LogStep).toBeLessThan(fullLogStep * 0.6);

    // Extreme 100x+ zoom into a narrow <6% band around 1591 Hz (1550 Hz .. 1630 Hz):
    // must NOT clamp stopHz to startHz * 1.1 and must still yield >= 600 finely spaced points
    const narrow = solveAcAnalysis(sheet, {
      startHz: 1550,
      stopHz: 1630,
      minTotalPoints: 600,
    });
    expect(narrow.ok).toBe(true);
    expect(narrow.frequencies[0]).toBeCloseTo(1550, 2);
    expect(narrow.frequencies[narrow.frequencies.length - 1]).toBeCloseTo(1630, 2);
    expect(narrow.frequencies.length).toBeGreaterThanOrEqual(600);
    const narrowStepHz = narrow.frequencies[1] - narrow.frequencies[0];
    expect(narrowStepHz).toBeLessThan(0.2);
  });
});
