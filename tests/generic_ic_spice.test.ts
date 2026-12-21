import { describe, expect, it } from 'vitest';
import { COMPONENT_CATALOG, getComponentBodySize, getComponentPins } from '../src/core/catalog';
import { exportSheetToCircuiTikz } from '../src/core/exporters/circuitikz';
import { exportSheetToSvg } from '../src/core/exporters/svg';
import { exportSheetToTypst } from '../src/core/exporters/typst';
import { solveAcAnalysis, solveDcOperatingPoint, solveTransientAnalysis } from '../src/core/solver';
import {
  buildSpiceTextareaPropsPatch,
  parseSpiceLibrary,
  resetGenericIcSpiceProps,
} from '../src/core/solver/spiceSubckt';
import { buildSymbolPrimitives, resolveUprightTextAlign } from '../src/core/symbols';
import { ComponentInstance, SheetDocument, Wire } from '../src/core/types';

function makeComp(
  id: string,
  type: ComponentInstance['type'],
  x: number,
  y: number,
  refDes: string,
  value: string,
  props: ComponentInstance['props'] = {},
): ComponentInstance {
  return { id, type, x, y, rotation: 0, refDes, value, props };
}

function wireBetween(
  id: string,
  a: ComponentInstance,
  aPinId: string,
  b: ComponentInstance,
  bPinId: string,
): Wire {
  const pa = getComponentPins(a).find((p) => p.id === aPinId);
  const pb = getComponentPins(b).find((p) => p.id === bPinId);
  if (!pa) throw new Error(`Pin ${aPinId} not found on ${a.id}`);
  if (!pb) throw new Error(`Pin ${bPinId} not found on ${b.id}`);
  return {
    id,
    from: { componentId: a.id, pinId: aPinId },
    to: { componentId: b.id, pinId: bPinId },
    // Explicit pin-to-pin endpoints (avoid accidental geometric collisions with unrelated pins)
    points: [],
  };
}

describe('Generic IC (`IC_GENERIC`) geometry, custom pins, and exporters', () => {
  it('places arbitrary left/right/top/bottom pins symmetrically on the 20px grid and renders symbols + exporters', () => {
    expect(COMPONENT_CATALOG.IC_GENERIC).toBeDefined();
    const ic = makeComp('u1', 'IC_GENERIC', 200, 200, 'U_1', 'NE555', {
      icPins: [
        { id: 'p1', name: 'TRIG', number: '2', side: 'left' },
        { id: 'p2', name: 'THRES', number: '6', side: 'left' },
        { id: 'p3', name: 'CTRL', number: '5', side: 'left' },
        { id: 'p4', name: 'DISCH', number: '7', side: 'left' },
        { id: 'p5', name: 'OUT', number: '3', side: 'right' },
        { id: 'p6', name: 'VCC', number: '8', side: 'top' },
        { id: 'p7', name: 'RST', number: '4', side: 'top' },
        { id: 'p8', name: 'GND', number: '1', side: 'bottom' },
      ],
    });

    const pins = getComponentPins(ic);
    expect(pins).toHaveLength(8);
    for (const p of pins) {
      expect(Math.abs(p.dx) % 20).toBe(0);
      expect(Math.abs(p.dy) % 20).toBe(0);
    }

    const size = getComponentBodySize(ic);
    expect(size.width).toBeGreaterThanOrEqual(120);
    expect(size.height).toBeGreaterThanOrEqual(160);

    const prims = buildSymbolPrimitives(ic, 'iec');
    expect(prims.some((pr) => pr.kind === 'rect')).toBe(true);
    const trigPrim = prims.find((pr) => pr.kind === 'text' && pr.text === 'TRIG');
    const outPrim = prims.find((pr) => pr.kind === 'text' && pr.text === 'OUT');
    expect(trigPrim && trigPrim.kind === 'text' ? trigPrim.align : null).toBe('left');
    expect(outPrim && outPrim.kind === 'text' ? outPrim.align : null).toBe('right');
    expect(resolveUprightTextAlign('left', { ...ic, flipX: true }, true)).toBe('right');
    expect(resolveUprightTextAlign('right', { ...ic, rotation: 180 }, true)).toBe('left');
    expect(resolveUprightTextAlign('left', { ...ic, rotation: 90 }, true)).toBe('center');

    const sheet: SheetDocument = { id: 's1', name: 'IC Test', components: [ic], wires: [] };
    const svg = exportSheetToSvg(sheet, {
      standard: 'iec',
      transparentBackground: false,
      backgroundColor: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 2,
      padding: 20,
      crossingStyle: 'straight',
      fontFamily: 'serif',
      scale: 1,
    });
    expect(svg).toContain('<rect');
    expect(svg).toContain('TRIG');

    const tex = exportSheetToCircuiTikz(sheet, {
      standard: 'iec',
      standalone: false,
      crossingStyle: 'straight',
      unitScaleCm: 0.025,
    });
    expect(tex).toContain('NE555');

    const typ = exportSheetToTypst(sheet, {
      standard: 'iec',
      standalone: false,
      crossingStyle: 'straight',
      unitScaleCm: 0.025,
    });
    expect(typ).toContain('Generic IC');
    expect(typ).toContain('555');
  });

  it('treats IC_GENERIC without a SPICE model as open-circuit (R = infinity) without blocking simulation', () => {
    const v1 = makeComp('v1', 'DC_VOLTAGE', 100, 200, 'V_1', '10V');
    const r1 = makeComp('r1', 'RESISTOR', 200, 140, 'R_1', '1k');
    const ic = makeComp('u1', 'IC_GENERIC', 340, 140, 'U_1', 'MCU', {
      icPins: [
        { id: 'in', name: 'ADC0', side: 'left' },
        { id: 'gnd', name: 'GND', side: 'bottom' },
      ],
    });
    const gnd = makeComp('g1', 'GND', 100, 300, 'GND', '');

    const sheet: SheetDocument = {
      id: 's_open',
      name: 'Open IC',
      components: [v1, r1, ic, gnd],
      wires: [
        wireBetween('w1', v1, 'pos', r1, '1'),
        wireBetween('w2', r1, '2', ic, 'in'),
        wireBetween('w3', v1, 'neg', gnd, 'gnd'),
        wireBetween('w4', ic, 'gnd', gnd, 'gnd'),
      ],
    };

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    expect(dc.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    // Zero current through R1 because IC input is open (R = infinity) -> V(ADC0) = 10V
    const adcNode = dc.netlist.pinToNode.get('u1:in')!;
    expect(dc.nodeVoltages[adcNode]).toBeCloseTo(10, 4);
  });
});

describe('SPICE .SUBCKT parser & MNA simulation integration', () => {
  it('parses comments, + continuations, .PARAM, .MODEL, SPICE suffixes (1m vs 1meg), and warns on unsupported behavioral lines', () => {
    const lib = `
* Sample SPICE library
.PARAM RBASE=1k
.MODEL D_STD D(IS=1e-14 N=1.05 BV=5.1)
.SUBCKT MY_STAGE IN OUT GND
+ ; line continuation comment
R1 IN MID {RBASE}
R2 MID OUT 1meg
R3 OUT GND 100m
D1 IN OUT D_STD
B1 OUT GND V=V(IN)*2 ; unsupported behavioral line
.ENDS MY_STAGE
`;
    const parsed = parseSpiceLibrary(lib);
    expect(parsed.subckts).toHaveLength(1);
    const sc = parsed.subckts[0];
    expect(sc.name).toBe('MY_STAGE');
    expect(sc.ports).toEqual(['IN', 'OUT', 'GND']);
    expect(sc.elements).toHaveLength(4);
    expect(sc.elements[0]).toMatchObject({ kind: 'R', value: 1000 });
    expect(sc.elements[1]).toMatchObject({ kind: 'R', value: 1e6 });
    expect(sc.elements[2]).toMatchObject({ kind: 'R', value: 0.1 });
    expect(sc.elements[3]).toMatchObject({ kind: 'D', modelName: 'D_STD' });
    expect(parsed.models.get('D_STD')?.params.BV).toBeCloseTo(5.1, 6);
    expect(sc.warnings.length).toBeGreaterThanOrEqual(1);
  });

  it('simulates a resistive divider & RC low-pass .SUBCKT across DC, AC, and Transient analyses', () => {
    const subckt = `
.SUBCKT RC_LPF IN OUT GND
R1 IN OUT 1k
C1 OUT GND 1u
.ENDS
`;
    const v1 = makeComp('v1', 'AC_VOLTAGE', 100, 200, 'V_1', '1V', {
      sim: { waveform: 'dc', dcValue: 10, acMagnitude: 1, acPhaseDeg: 0 },
    });
    const ic = makeComp('u1', 'IC_GENERIC', 280, 200, 'U_1', 'RC_LPF', {
      icPins: [
        { id: 'in', name: 'IN', side: 'left' },
        { id: 'out', name: 'OUT', side: 'right' },
        { id: 'gnd', name: 'GND', side: 'bottom' },
      ],
      spiceSubckt: subckt,
    });
    const rLoad = makeComp('rl', 'RESISTOR', 420, 200, 'R_L', '1k');
    const gnd = makeComp('g1', 'GND', 100, 320, 'GND', '');

    const sheet: SheetDocument = {
      id: 's_rc',
      name: 'RC Subckt',
      components: [v1, ic, rLoad, gnd],
      wires: [
        wireBetween('w1', v1, 'pos', ic, 'in'),
        wireBetween('w2', ic, 'out', rLoad, '1'),
        wireBetween('w3', rLoad, '2', gnd, 'gnd'),
        wireBetween('w4', ic, 'gnd', gnd, 'gnd'),
        wireBetween('w5', v1, 'neg', gnd, 'gnd'),
      ],
    };

    // DC: R1=1k in subckt + R_L=1k outside -> 10V / 2 = 5.0V
    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const outNode = dc.netlist.pinToNode.get('u1:out')!;
    expect(dc.nodeVoltages[outNode]).toBeCloseTo(5.0, 3);

    // AC: Thevenin R_eq = 500 Ohm, C = 1uF -> fc = 1 / (2*pi*500*1e-6) ≈ 318.31 Hz -> |H(fc)| = 0.5 / sqrt(2) ≈ -9.03 dB
    const fc = 1 / (2 * Math.PI * 500 * 1e-6);
    const ac = solveAcAnalysis(sheet, { startHz: 10, stopHz: 100_000, extraFrequencies: [fc] });
    expect(ac.ok).toBe(true);
    const fcIdx = ac.frequencies.findIndex((f) => Math.abs(f - fc) < 1e-3);
    expect(fcIdx).toBeGreaterThanOrEqual(0);
    expect(ac.nodeMagDb[outNode][fcIdx]).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 1);

    // Transient with pulse step: settles toward 5V
    v1.props.sim = { waveform: 'pulse', pulseLow: 0, pulseHigh: 10, frequency: 10, dutyCycle: 0.9 };
    const tran = solveTransientAnalysis(sheet, { stopTime: 0.005, steps: 100 });
    expect(tran.ok).toBe(true);
    const lastV = tran.nodeVoltages[outNode][tran.nodeVoltages[outNode].length - 1];
    expect(lastV).toBeGreaterThan(4.8);
    expect(lastV).toBeLessThan(5.1);
  });

  it('simulates a SPICE Op-Amp macro-model (.SUBCKT with E VCVS & G VCCS) wired as a -2x inverting amplifier', () => {
    const opampMacro = `
* Classic 1-pole macro-model using VCCS (G) + VCVS (E)
.SUBCKT OPA_MACRO INP INM OUT
Rin INP INM 1meg
G1 0 INT INP INM 1e-3
Rint INT 0 100meg
Eout OUT 0 INT 0 1
Rout OUT OUT_INT 1m
.ENDS
`;
    // Simpler direct E-source output stage so OUT is driven cleanly by Eout:
    const cleanMacro = `
.SUBCKT OPA_MACRO INP INM OUT
Rin INP INM 10meg
G1 0 INT INP INM 1e-3
Rint INT 0 100meg
E1 OUT 0 INT 0 1
.ENDS
`;
    expect(parseSpiceLibrary(opampMacro).subckts).toHaveLength(1);

    const vin = makeComp('v1', 'DC_VOLTAGE', 80, 200, 'V_{in}', '2V');
    const rin = makeComp('r1', 'RESISTOR', 180, 180, 'R_{in}', '1k');
    const rf = makeComp('r2', 'RESISTOR', 300, 100, 'R_f', '2k');
    const u1 = makeComp('u1', 'IC_GENERIC', 300, 200, 'U_1', 'OPA_MACRO', {
      icPins: [
        { id: 'inp', name: '+', side: 'left' },
        { id: 'inm', name: '-', side: 'left' },
        { id: 'out', name: 'OUT', side: 'right' },
      ],
      spiceSubckt: cleanMacro,
    });
    const gnd = makeComp('g1', 'GND', 80, 300, 'GND', '');

    const sheet: SheetDocument = {
      id: 's_opa',
      name: 'Macro OpAmp',
      components: [vin, rin, rf, u1, gnd],
      wires: [
        wireBetween('w1', vin, 'pos', rin, '1'),
        wireBetween('w2', rin, '2', u1, 'inm'),
        wireBetween('w3', rin, '2', rf, '1'),
        wireBetween('w4', rf, '2', u1, 'out'),
        wireBetween('w5', u1, 'inp', gnd, 'gnd'),
        wireBetween('w6', vin, 'neg', gnd, 'gnd'),
      ],
    };

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const outNode = dc.netlist.pinToNode.get('u1:out')!;
    // Inverting gain = -Rf / Rin = -2 -> Vout ≈ -4.0V
    expect(dc.nodeVoltages[outNode]).toBeCloseTo(-4.0, 2);
  });

  it('simulates nonlinear diode .MODEL and nested X subcircuit expansion inside .SUBCKT', () => {
    const lib = `
.MODEL D_SILICON D(IS=1e-14 N=1)
.SUBCKT DIODE_CELL A K
D1 A K D_SILICON
.ENDS
.SUBCKT CLAMP_IC IN OUT GND
Rser IN OUT 1k
X1 OUT GND DIODE_CELL
.ENDS
`;
    const vin = makeComp('v1', 'DC_VOLTAGE', 100, 200, 'V_1', '5V');
    const u1 = makeComp('u1', 'IC_GENERIC', 260, 200, 'U_1', 'CLAMP_IC', {
      icPins: [
        { id: 'in', name: 'IN', side: 'left' },
        { id: 'out', name: 'OUT', side: 'right' },
        { id: 'gnd', name: 'GND', side: 'bottom' },
      ],
      spiceSubckt: lib,
      spiceSubcktName: 'CLAMP_IC',
    });
    const gnd = makeComp('g1', 'GND', 100, 320, 'GND', '');

    const sheet: SheetDocument = {
      id: 's_diode',
      name: 'Diode Subckt',
      components: [vin, u1, gnd],
      wires: [
        wireBetween('w1', vin, 'pos', u1, 'in'),
        wireBetween('w2', u1, 'gnd', gnd, 'gnd'),
        wireBetween('w3', vin, 'neg', gnd, 'gnd'),
      ],
    };

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const outNode = dc.netlist.pinToNode.get('u1:out')!;
    // Forward diode drop around ~0.65 - 0.75 V
    expect(dc.nodeVoltages[outNode]).toBeGreaterThan(0.55);
    expect(dc.nodeVoltages[outNode]).toBeLessThan(0.85);
  });

  it('resets a SPICE-modeled IC_GENERIC cleanly back to Hi-Z (open-circuit R = infinity) on explicit reset or empty text', () => {
    const subckt = `
.SUBCKT HALF_DIV IN OUT GND
R1 IN OUT 1k
R2 OUT GND 1k
.ENDS
`;
    const vin = makeComp('v1', 'DC_VOLTAGE', 100, 200, 'V_1', '5V');
    const rPullDown = makeComp('r_pd', 'RESISTOR', 420, 260, 'R_pd', '10k');
    const u1 = makeComp('u1', 'IC_GENERIC', 260, 200, 'U_1', 'HALF_DIV', {
      icPins: [
        { id: 'in', name: 'IN', side: 'left' },
        { id: 'out', name: 'OUT', side: 'right' },
        { id: 'gnd', name: 'GND', side: 'bottom' },
      ],
      spiceSubckt: subckt,
      spiceSubcktName: 'HALF_DIV',
      spicePinMap: ['in', 'out', 'gnd'],
    });
    const gnd = makeComp('g1', 'GND', 100, 340, 'GND', '');

    const makeSheet = (icComp: ComponentInstance): SheetDocument => ({
      id: 's_reset',
      name: 'SPICE Reset Test',
      components: [vin, rPullDown, icComp, gnd],
      wires: [
        wireBetween('w1', vin, 'pos', icComp, 'in'),
        wireBetween('w2', icComp, 'out', rPullDown, '1'),
        wireBetween('w3', rPullDown, '2', gnd, 'gnd'),
        wireBetween('w4', icComp, 'gnd', gnd, 'gnd'),
        wireBetween('w5', vin, 'neg', gnd, 'gnd'),
      ],
    });

    // With SPICE model attached -> output voltage is non-zero (~2.38V)
    const dcActive = solveDcOperatingPoint(makeSheet(u1));
    expect(dcActive.ok).toBe(true);
    const outNodeActive = dcActive.netlist.pinToNode.get('u1:out')!;
    expect(dcActive.nodeVoltages[outNodeActive]).toBeGreaterThan(2.0);

    // Clearing the textarea clears ALL SPICE metadata (spiceSubckt, spiceSubcktName, spicePinMap)
    const emptyPatch = buildSpiceTextareaPropsPatch('   \n  ');
    expect(emptyPatch.spiceSubckt).toBeUndefined();
    expect(emptyPatch.spiceSubcktName).toBeUndefined();
    expect(emptyPatch.spicePinMap).toBeUndefined();

    const u1Cleared: ComponentInstance = { ...u1, props: { ...u1.props, ...emptyPatch } };
    const dcCleared = solveDcOperatingPoint(makeSheet(u1Cleared));
    expect(dcCleared.ok).toBe(true);
    const outNodeCleared = dcCleared.netlist.pinToNode.get('u1:out')!;
    // Back to Hi-Z open-circuit: pulled down to 0V with zero conduction through IC
    expect(dcCleared.nodeVoltages[outNodeCleared]).toBeCloseTo(0, 6);

    // Explicit reset helper also wipes all SPICE fields cleanly
    const resetPatch = resetGenericIcSpiceProps();
    const u1Reset: ComponentInstance = { ...u1, props: { ...u1.props, ...resetPatch } };
    expect(u1Reset.props.spiceSubckt).toBeUndefined();
    expect(u1Reset.props.spiceSubcktName).toBeUndefined();
    expect(u1Reset.props.spicePinMap).toBeUndefined();
    const dcReset = solveDcOperatingPoint(makeSheet(u1Reset));
    expect(dcReset.ok).toBe(true);
    const outNodeReset = dcReset.netlist.pinToNode.get('u1:out')!;
    expect(dcReset.nodeVoltages[outNodeReset]).toBeCloseTo(0, 6);
  });
});
