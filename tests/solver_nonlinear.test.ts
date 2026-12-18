import { describe, expect, it } from 'vitest';
import { createSampleProject } from '../src/core/samples';
import {
  solveAcAnalysis,
  solveDcOperatingPoint,
  solveDcSweep,
  solveTransientAnalysis,
} from '../src/core/solver';
import { ComponentInstance, SheetDocument, Wire } from '../src/core/types';

function makeSheet(components: ComponentInstance[], wires: Wire[], name = 'NLTest'): SheetDocument {
  return { id: 'sheet_nl_test', name, components, wires };
}

function comp(
  id: string,
  type: ComponentInstance['type'],
  x: number,
  y: number,
  refDes: string,
  value = '',
  props: ComponentInstance['props'] = {},
): ComponentInstance {
  return { id, type, x, y, rotation: 0, refDes, value, props };
}

function wire(
  id: string,
  from: { componentId: string; pinId: string },
  to: { componentId: string; pinId: string },
): Wire {
  return { id, from, to, points: [] };
}

describe('MNA Stage 2B — Diodes, LED, Schottky, and Zener Regulator', () => {
  it('solves forward and reverse biased standard diode, LED, and Schottky diode', () => {
    const buildDiodeCircuit = (type: 'DIODE' | 'LED' | 'SCHOTTKY_DIODE', vSource: string) =>
      makeSheet(
        [
          comp('v1', 'DC_VOLTAGE', 100, 140, 'V_1', vSource),
          comp('r1', 'RESISTOR', 200, 100, 'R_1', '1k\\Omega'),
          comp('d1', type, 300, 140, 'D_1'),
          comp('gnd', 'GND', 100, 220, 'GND'),
        ],
        [
          wire('w1', { componentId: 'v1', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
          wire('w2', { componentId: 'r1', pinId: '2' }, { componentId: 'd1', pinId: 'a' }),
          wire('w3', { componentId: 'd1', pinId: 'k' }, { componentId: 'gnd', pinId: 'gnd' }),
          wire('w4', { componentId: 'v1', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
        ],
      );

    // Standard Si diode forward bias (~0.62 - 0.78 V)
    const dcSi = solveDcOperatingPoint(buildDiodeCircuit('DIODE', '5V'));
    expect(dcSi.ok).toBe(true);
    const vAnodeSi = dcSi.nodeVoltages[dcSi.netlist.pinToNode.get('d1:a')!];
    expect(vAnodeSi).toBeGreaterThan(0.58);
    expect(vAnodeSi).toBeLessThan(0.8);
    expect(dcSi.componentResults['d1'].current).toBeCloseTo((5 - vAnodeSi) / 1000, 4);

    // Reverse biased Si diode blocks current
    const dcRev = solveDcOperatingPoint(buildDiodeCircuit('DIODE', '-5V'));
    expect(dcRev.ok).toBe(true);
    expect(Math.abs(dcRev.componentResults['d1'].current)).toBeLessThan(1e-6);

    // LED forward voltage higher (~1.7 - 2.2 V)
    const dcLed = solveDcOperatingPoint(buildDiodeCircuit('LED', '5V'));
    expect(dcLed.ok).toBe(true);
    const vAnodeLed = dcLed.nodeVoltages[dcLed.netlist.pinToNode.get('d1:a')!];
    expect(vAnodeLed).toBeGreaterThan(1.65);
    expect(vAnodeLed).toBeLessThan(2.25);

    // Schottky lower forward drop (~0.2 - 0.45 V)
    const dcSch = solveDcOperatingPoint(buildDiodeCircuit('SCHOTTKY_DIODE', '5V'));
    expect(dcSch.ok).toBe(true);
    const vAnodeSch = dcSch.nodeVoltages[dcSch.netlist.pinToNode.get('d1:a')!];
    expect(vAnodeSch).toBeGreaterThan(0.2);
    expect(vAnodeSch).toBeLessThan(0.45);
  });

  it('regulates voltage using a reverse-biased 5.1V Zener diode', () => {
    const sheet = makeSheet(
      [
        comp('v1', 'DC_VOLTAGE', 100, 140, 'V_1', '12V'),
        comp('r1', 'RESISTOR', 200, 100, 'R_1', '1k\\Omega'),
        comp('dz', 'ZENER_DIODE', 300, 140, 'D_Z', '5.1V'),
        comp('gnd', 'GND', 100, 220, 'GND'),
      ],
      [
        wire('w1', { componentId: 'v1', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
        // Reverse bias: cathode (k) to positive rail via R1, anode (a) to GND
        wire('w2', { componentId: 'r1', pinId: '2' }, { componentId: 'dz', pinId: 'k' }),
        wire('w3', { componentId: 'dz', pinId: 'a' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'v1', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const vReg = dc.nodeVoltages[dc.netlist.pinToNode.get('dz:k')!];
    expect(vReg).toBeGreaterThan(4.95);
    expect(vReg).toBeLessThan(5.3);
  });

  it('simulates a half-wave diode rectifier in transient analysis', () => {
    const sheet = makeSheet(
      [
        comp('vs', 'AC_VOLTAGE', 100, 140, 'V_s', '5V', {
          sim: { waveform: 'sine', amplitude: 5, frequency: 1000, dcOffset: 0 },
        }),
        comp('d1', 'DIODE', 200, 100, 'D_1'),
        comp('rl', 'RESISTOR', 300, 140, 'R_L', '1k\\Omega'),
        comp('gnd', 'GND', 100, 220, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vs', pinId: 'pos' }, { componentId: 'd1', pinId: 'a' }),
        wire('w2', { componentId: 'd1', pinId: 'k' }, { componentId: 'rl', pinId: '1' }),
        wire('w3', { componentId: 'rl', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vs', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const tran = solveTransientAnalysis(sheet, { stopTime: 0.001, steps: 100 });
    expect(tran.ok).toBe(true);
    const vOutNode = tran.netlist.pinToNode.get('rl:1')!;
    // Quarter cycle (t = 0.25ms, Vs = +5V): Vout ≈ 5 - 0.7 = 4.3V
    const idxPos = tran.times.findIndex((t) => t >= 0.00025 - 1e-9);
    expect(tran.nodeVoltages[vOutNode][idxPos]).toBeGreaterThan(4.0);
    expect(tran.nodeVoltages[vOutNode][idxPos]).toBeLessThan(4.5);
    // 3/4 cycle (t = 0.75ms, Vs = -5V): diode blocks, Vout ≈ 0V
    const idxNeg = tran.times.findIndex((t) => t >= 0.00075 - 1e-9);
    expect(Math.abs(tran.nodeVoltages[vOutNode][idxNeg])).toBeLessThan(0.05);
  });
});

describe('MNA Stage 2B — MOSFET Level-1, CMOS Inverter VTC Sweep, and Small-Signal AC', () => {
  it('computes accurate CMOS Inverter DC logic levels and VTC via DC Sweep on sample sheet', () => {
    const proj = createSampleProject();
    const cmosSheet = structuredClone(proj.sheets['sheet_cmos_inv']);
    const vinComp = cmosSheet.components.find((c) => c.id === 'vin')!;
    vinComp.props.sim = { portMode: 'source', waveform: 'dc', dcValue: 0 };

    // Vin = 0V -> Vout ≈ 5V
    const dcLow = solveDcOperatingPoint(cmosSheet);
    expect(dcLow.ok).toBe(true);
    const vOutNode = dcLow.netlist.pinToNode.get('vout:p')!;
    expect(dcLow.nodeVoltages[vOutNode]).toBeGreaterThan(4.9);

    // Vin = 5V -> Vout ≈ 0V
    vinComp.props.sim = { portMode: 'source', waveform: 'dc', dcValue: 5 };
    const dcHigh = solveDcOperatingPoint(cmosSheet);
    expect(dcHigh.ok).toBe(true);
    expect(dcHigh.nodeVoltages[vOutNode]).toBeLessThan(0.1);

    // DC Sweep 0V -> 5V produces classic VTC crossing Vdd/2 = 2.5V at Vin = 2.5V
    const sweep = solveDcSweep(cmosSheet, {
      sourceId: 'vin',
      startValue: 0,
      stopValue: 5,
      steps: 50,
    });
    expect(sweep.ok).toBe(true);
    expect(sweep.sweepValues.length).toBe(51);
    const vOutCurve = sweep.nodeVoltages[vOutNode];
    expect(vOutCurve[0]).toBeGreaterThan(4.9);
    expect(vOutCurve[50]).toBeLessThan(0.1);
    // Midpoint at index 25 (Vin = 2.5V): symmetric NMOS/PMOS -> Vout ≈ 2.5V
    expect(vOutCurve[25]).toBeCloseTo(2.5, 0);
    // Steep inverting transition around midpoint
    expect(vOutCurve[20]).toBeGreaterThan(4.0);
    expect(vOutCurve[30]).toBeLessThan(1.0);
  });

  it('linearizes NMOS common-source amplifier at DC operating point for AC small-signal gain', () => {
    // VDD = 10V, RD = 2kΩ, NMOS (Vth=1V, k=2mA/V^2, lambda=0), Vgs = 2V
    // Id = 0.5 * 2e-3 * (2 - 1)^2 = 1mA => Vds = 10 - 2 = 8V (saturation)
    // gm = k * (Vgs - Vth) = 2e-3 * 1 = 2 mS => Av = -gm * RD = -4.0 (+12.04 dB, 180 deg)
    const sheet = makeSheet(
      [
        comp('vdd', 'VCC', 200, 60, 'V_{DD}', '10V'),
        comp('rd', 'RESISTOR', 200, 120, 'R_D', '2k\\Omega'),
        comp('mn', 'MOSFET_N', 200, 200, 'M_1', '', {
          sim: { mosVth: 1.0, mosKp: 2e-3, mosLambda: 0 },
        }),
        comp('vg', 'DC_VOLTAGE', 100, 200, 'V_G', '2V', {
          sim: { waveform: 'dc', dcValue: 2.0, acMagnitude: 1.0, acPhaseDeg: 0 },
        }),
        comp('gnd', 'GND', 200, 280, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vdd', pinId: 'vcc' }, { componentId: 'rd', pinId: '1' }),
        wire('w2', { componentId: 'rd', pinId: '2' }, { componentId: 'mn', pinId: 'd' }),
        wire('w3', { componentId: 'mn', pinId: 's' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vg', pinId: 'pos' }, { componentId: 'mn', pinId: 'g' }),
        wire('w5', { componentId: 'vg', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const vDrainNode = dc.netlist.pinToNode.get('mn:d')!;
    expect(dc.nodeVoltages[vDrainNode]).toBeCloseTo(8.0, 2);

    const ac = solveAcAnalysis(sheet, { startHz: 100, stopHz: 1000, pointsPerDecade: 2 });
    expect(ac.ok).toBe(true);
    // |Av| = 4.0 -> 20*log10(4) = 12.04 dB, phase = ±180 deg
    expect(ac.nodeMagDb[vDrainNode][0]).toBeCloseTo(12.04, 1);
    expect(Math.abs(Math.abs(ac.nodePhaseDeg[vDrainNode][0]) - 180)).toBeLessThan(1.0);
  });
});

describe('MNA Stage 2B — BJT (NPN & PNP) and Rail-Saturating Op-Amp / Comparator', () => {
  it('solves an active-region NPN common-emitter bias circuit accurately', () => {
    // Vcc = 10V, Rc = 1kΩ, Vb = 2.7V, Rb = 100kΩ, beta = 100
    // Vbe ≈ 0.67V => Ib ≈ (2.7 - 0.67)/100k ≈ 20.3uA => Ic ≈ 2.03mA => Vc ≈ 7.97V
    const sheet = makeSheet(
      [
        comp('vcc', 'VCC', 240, 60, 'V_{CC}', '10V'),
        comp('rc', 'RESISTOR', 240, 120, 'R_C', '1k\\Omega'),
        comp('q1', 'BJT_NPN', 240, 200, 'Q_1', '', { sim: { bjtBeta: 100 } }),
        comp('vb', 'DC_VOLTAGE', 80, 200, 'V_B', '2.7V'),
        comp('rb', 'RESISTOR', 160, 200, 'R_B', '100k\\Omega'),
        comp('gnd', 'GND', 240, 280, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vcc', pinId: 'vcc' }, { componentId: 'rc', pinId: '1' }),
        wire('w2', { componentId: 'rc', pinId: '2' }, { componentId: 'q1', pinId: 'c' }),
        wire('w3', { componentId: 'q1', pinId: 'e' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vb', pinId: 'pos' }, { componentId: 'rb', pinId: '1' }),
        wire('w5', { componentId: 'rb', pinId: '2' }, { componentId: 'q1', pinId: 'b' }),
        wire('w6', { componentId: 'vb', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const vB = dc.nodeVoltages[dc.netlist.pinToNode.get('q1:b')!];
    const vC = dc.nodeVoltages[dc.netlist.pinToNode.get('q1:c')!];
    expect(vB).toBeGreaterThan(0.55);
    expect(vB).toBeLessThan(0.8);
    expect(vC).toBeGreaterThan(7.4);
    expect(vC).toBeLessThan(8.4);
  });

  it('clamps saturating OPAMP and COMPARATOR outputs cleanly to their supply rails', () => {
    // Inverting amp with 10x gain, Vin = 1V -> ideal -10V, clamped to railLow = -5V
    const proj = createSampleProject();
    const invSheet = structuredClone(proj.sheets['sheet_inv_amp']);
    const u1 = invSheet.components.find((c) => c.id === 'u1')!;
    u1.props.sim = { openLoopGain: 1e5, railHigh: 5, railLow: -5 };

    const dcOp = solveDcOperatingPoint(invSheet);
    expect(dcOp.ok).toBe(true);
    const vOutOp = dcOp.nodeVoltages[dcOp.netlist.pinToNode.get('vout:p')!];
    expect(vOutOp).toBeCloseTo(-5.0, 1);

    // Comparator with V+ = 3V, V- = 2V -> outputs railHigh = 5V
    const cmpSheet = makeSheet(
      [
        comp('vp', 'DC_VOLTAGE', 60, 160, 'V_p', '3V'),
        comp('vn', 'DC_VOLTAGE', 140, 160, 'V_n', '2V'),
        comp('u1', 'COMPARATOR', 280, 160, 'U_1', '', {
          sim: { railHigh: 5, railLow: 0 },
        }),
        comp('gnd', 'GND', 100, 280, 'GND'),
      ],
      [
        // Default COMPARATOR: in_top is '-', in_bot is '+'
        wire('w1', { componentId: 'vn', pinId: 'pos' }, { componentId: 'u1', pinId: 'in_top' }),
        wire('w2', { componentId: 'vp', pinId: 'pos' }, { componentId: 'u1', pinId: 'in_bot' }),
        wire('w3', { componentId: 'vp', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vn', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );
    const dcCmp = solveDcOperatingPoint(cmpSheet);
    expect(dcCmp.ok).toBe(true);
    const vOutCmp = dcCmp.nodeVoltages[dcCmp.netlist.pinToNode.get('u1:out')!];
    expect(vOutCmp).toBeCloseTo(5.0, 1);
  });
});
