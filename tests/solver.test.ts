import { describe, expect, it } from 'vitest';
import { createSampleProject } from '../src/core/samples';
import {
  extractNetlist,
  formatEngineeringValue,
  parseEngineeringValue,
  solveAcAnalysis,
  solveDcOperatingPoint,
  solveLinearComplex,
  solveLinearReal,
  solveTransientAnalysis,
} from '../src/core/solver';
import { ComponentInstance, SheetDocument, Wire } from '../src/core/types';

function makeSheet(components: ComponentInstance[], wires: Wire[], name = 'Test'): SheetDocument {
  return { id: 'sheet_test', name, components, wires };
}

function comp(
  id: string,
  type: ComponentInstance['type'],
  x: number,
  y: number,
  refDes: string,
  value = '',
  props: ComponentInstance['props'] = {},
  rotation: ComponentInstance['rotation'] = 0,
): ComponentInstance {
  return { id, type, x, y, rotation, refDes, value, props };
}

function wire(
  id: string,
  from: { componentId: string; pinId: string },
  to: { componentId: string; pinId: string },
): Wire {
  return {
    id,
    from,
    to,
    points: [],
  };
}

describe('Engineering Value Parser & Formatter', () => {
  it('parses SI prefixes, TeX/Unicode units, and math notation cleanly', () => {
    expect(parseEngineeringValue('10k\\Omega')).toBeCloseTo(10_000, 6);
    expect(parseEngineeringValue('4.7kΩ')).toBeCloseTo(4_700, 6);
    expect(parseEngineeringValue('100\\mu F')).toBeCloseTo(100e-6, 12);
    expect(parseEngineeringValue('100uF')).toBeCloseTo(100e-6, 12);
    expect(parseEngineeringValue('2.2nF')).toBeCloseTo(2.2e-9, 15);
    expect(parseEngineeringValue('470pF')).toBeCloseTo(470e-12, 18);
    expect(parseEngineeringValue('10mH')).toBeCloseTo(10e-3, 9);
    expect(parseEngineeringValue('3.3V')).toBeCloseTo(3.3, 6);
    expect(parseEngineeringValue('-12.5mV')).toBeCloseTo(-12.5e-3, 9);
    expect(parseEngineeringValue('1.5MHz')).toBeCloseTo(1.5e6, 3);
    expect(parseEngineeringValue('2.4GHz')).toBeCloseTo(2.4e9, 0);
    expect(parseEngineeringValue('100\\text{mA}')).toBeCloseTo(0.1, 6);
    expect(parseEngineeringValue('470')).toBeCloseTo(470, 6);
    expect(parseEngineeringValue('v_{in}(t)')).toBeNull();
    expect(parseEngineeringValue('')).toBeNull();
  });

  it('formats engineering values with readable SI prefixes', () => {
    expect(formatEngineeringValue(0, 'V')).toBe('0 V');
    expect(formatEngineeringValue(3.3, 'V')).toBe('3.30 V');
    expect(formatEngineeringValue(0.00124, 'A')).toBe('1.24 mA');
    expect(formatEngineeringValue(1591.55, 'Hz')).toBe('1.59 kHz');
    expect(formatEngineeringValue(-10.0, 'V')).toBe('-10.0 V');
  });
});

describe('Linear Matrix Solvers (Real & Complex LU)', () => {
  it('solves real linear systems accurately with partial pivoting', () => {
    // 0*x + 2*y = 4, 3*x + 1*y = 11  =>  x = 3, y = 2
    const x = solveLinearReal(
      [
        [0, 2],
        [3, 1],
      ],
      [4, 11],
    );
    expect(x).not.toBeNull();
    expect(x![0]).toBeCloseTo(3, 9);
    expect(x![1]).toBeCloseTo(2, 9);
  });

  it('solves complex linear systems accurately', () => {
    // (1 + j) * z0 = 2  =>  z0 = 1 - j
    // z0 + (2 - j) * z1 = 1 + 2j => (2 - j)*z1 = 3j => z1 = 3j(2+j)/5 = (-3 + 6j)/5 = -0.6 + 1.2j
    const z = solveLinearComplex(
      [
        [
          { re: 1, im: 1 },
          { re: 0, im: 0 },
        ],
        [
          { re: 1, im: 0 },
          { re: 2, im: -1 },
        ],
      ],
      [
        { re: 2, im: 0 },
        { re: 1, im: 2 },
      ],
    );
    expect(z).not.toBeNull();
    expect(z![0].re).toBeCloseTo(1, 9);
    expect(z![0].im).toBeCloseTo(-1, 9);
    expect(z![1].re).toBeCloseTo(-0.6, 9);
    expect(z![1].im).toBeCloseTo(1.2, 9);
  });
});

describe('Netlist Extraction (Geometric T-Junctions, GND, VCC, PORT)', () => {
  it('extracts the sample inverting amplifier with geometric T-junctions accurately', () => {
    const proj = createSampleProject();
    const invSheet = proj.sheets['sheet_inv_amp'];
    const nl = extractNetlist(invSheet);

    expect(nl.hasGround).toBe(true);
    // R1.2, Rf.1, and U1.in_top must share the exact same summing node via geometric T-junction w3
    const nR1_2 = nl.pinToNode.get('r1:2');
    const nRf_1 = nl.pinToNode.get('rf:1');
    const nU1_in = nl.pinToNode.get('u1:in_top');
    expect(nR1_2).toBeDefined();
    expect(nR1_2).toBe(nRf_1);
    expect(nR1_2).toBe(nU1_in);

    // Rf.2, U1.out, and Vout.p must share the same output node via geometric T-junction w4
    const nRf_2 = nl.pinToNode.get('rf:2');
    const nU1_out = nl.pinToNode.get('u1:out');
    const nVout = nl.pinToNode.get('vout:p');
    expect(nRf_2).toBe(nU1_out);
    expect(nU1_out).toBe(nVout);

    // U1.in_bot and GND must both be node 0
    expect(nl.pinToNode.get('u1:in_bot')).toBe(0);
    expect(nl.pinToNode.get('gnd1:gnd')).toBe(0);
  });

  it('reports a clear error diagnostic when no GND reference is placed', () => {
    const sheet = makeSheet(
      [
        comp('v1', 'DC_VOLTAGE', 100, 100, 'V_1', '5V'),
        comp('r1', 'RESISTOR', 220, 100, 'R_1', '1k\\Omega'),
      ],
      [
        wire('w1', { componentId: 'v1', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
        wire('w2', { componentId: 'v1', pinId: 'neg' }, { componentId: 'r1', pinId: '2' }),
      ],
    );
    const res = solveDcOperatingPoint(sheet);
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.severity === 'error' && /GND|接地/.test(d.message))).toBe(
      true,
    );
  });
});

describe('MNA Stage 2A — DC Operating Point', () => {
  it('solves a voltage divider and reports exact node voltages, branch currents, and power', () => {
    const sheet = makeSheet(
      [
        comp('v1', 'DC_VOLTAGE', 100, 140, 'V_1', '10V'),
        comp('r1', 'RESISTOR', 220, 100, 'R_1', '10k\\Omega'),
        comp('r2', 'RESISTOR', 220, 180, 'R_2', '10k\\Omega'),
        comp('gnd', 'GND', 100, 240, 'GND'),
      ],
      [
        wire('w1', { componentId: 'v1', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
        wire('w2', { componentId: 'r1', pinId: '2' }, { componentId: 'r2', pinId: '1' }),
        wire('w3', { componentId: 'r2', pinId: '2' }, { componentId: 'v1', pinId: 'neg' }),
        wire('w4', { componentId: 'v1', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    const vMidNode = dc.netlist.pinToNode.get('r1:2')!;
    expect(dc.nodeVoltages[vMidNode]).toBeCloseTo(5.0, 5);
    expect(dc.componentResults['r1'].current).toBeCloseTo(0.0005, 7);
    expect(dc.componentResults['r1'].power).toBeCloseTo(0.0025, 7);
  });

  it('solves the sample inverting amplifier (R1=10k, Rf=100k, Vin=1V -> Vout=-10V)', () => {
    const proj = createSampleProject();
    const invSheet = structuredClone(proj.sheets['sheet_inv_amp']);
    const vinComp = invSheet.components.find((c) => c.id === 'vin')!;
    vinComp.props.sim = { portMode: 'source', waveform: 'dc', dcValue: 1.0 };

    const dc = solveDcOperatingPoint(invSheet);
    expect(dc.ok).toBe(true);
    const vOutNode = dc.netlist.pinToNode.get('vout:p')!;
    const vInvNode = dc.netlist.pinToNode.get('u1:in_top')!;
    expect(dc.nodeVoltages[vOutNode]).toBeCloseTo(-10.0, 2);
    expect(Math.abs(dc.nodeVoltages[vInvNode])).toBeLessThan(1e-3);
  });

  it('handles current sources, VCC rails, switches, potentiometers, and DC open-C / short-L', () => {
    const sheet = makeSheet(
      [
        comp('vcc', 'VCC', 100, 80, 'V_{DD}', '5V'),
        comp('pot', 'POTENTIOMETER', 200, 140, 'RV_1', '10k\\Omega', {
          sim: { wiperPosition: 0.3 },
        }),
        comp('sw', 'SWITCH_SPST', 320, 140, 'SW_1', '', { switchClosed: true }),
        comp('l1', 'INDUCTOR', 420, 140, 'L_1', '10mH'),
        comp('c1', 'CAPACITOR', 420, 220, 'C_1', '100uF'),
        comp('rload', 'RESISTOR', 520, 180, 'R_L', '100k\\Omega'),
        comp('gnd', 'GND', 200, 260, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vcc', pinId: 'vcc' }, { componentId: 'pot', pinId: '1' }),
        wire('w2', { componentId: 'pot', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w3', { componentId: 'pot', pinId: 'w' }, { componentId: 'sw', pinId: '1' }),
        wire('w4', { componentId: 'sw', pinId: '2' }, { componentId: 'l1', pinId: '1' }),
        wire('w5', { componentId: 'l1', pinId: '2' }, { componentId: 'c1', pinId: '1' }),
        wire('w6', { componentId: 'c1', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w7', { componentId: 'l1', pinId: '2' }, { componentId: 'rload', pinId: '1' }),
        wire('w8', { componentId: 'rload', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    // Wiper at 0.3 from pin 1 (5V) toward pin 2 (0V) => Thevenin V = 5 * (1 - 0.3) = 3.5V, Rth = 2.1kΩ
    // Loaded by 100kΩ => V_out = 3.5 * 100 / (100 + 2.1) ≈ 3.428V
    const vOutNode = dc.netlist.pinToNode.get('l1:2')!;
    expect(dc.nodeVoltages[vOutNode]).toBeCloseTo(3.5 * (100 / 102.1), 2);
  });
});

describe('MNA Stage 2A — AC Small-Signal Frequency Analysis (Bode)', () => {
  it('computes exact Bode magnitude (-3.01dB) and phase (-45 deg) at fc for sample RC LPF', () => {
    const proj = createSampleProject();
    const rcSheet = proj.sheets['sheet_rc_lpf'];
    const fc = 1 / (2 * Math.PI * 1000 * 100e-9); // 1591.55 Hz

    const ac = solveAcAnalysis(rcSheet, {
      startHz: 10,
      stopHz: 100_000,
      pointsPerDecade: 20,
      extraFrequencies: [fc],
    });
    expect(ac.ok).toBe(true);
    const vOutNode = ac.netlist.pinToNode.get('vout:p')!;
    const idxFc = ac.frequencies.findIndex((f) => Math.abs(f - fc) < 1e-3);
    expect(idxFc).toBeGreaterThanOrEqual(0);

    const magDbFc = ac.nodeMagDb[vOutNode][idxFc];
    const phaseFc = ac.nodePhaseDeg[vOutNode][idxFc];
    expect(magDbFc).toBeCloseTo(-3.0103, 1);
    expect(phaseFc).toBeCloseTo(-45.0, 1);

    // Low frequency (10 Hz) ≈ 0 dB, 0 deg
    expect(ac.nodeMagDb[vOutNode][0]).toBeGreaterThan(-0.05);
    expect(Math.abs(ac.nodePhaseDeg[vOutNode][0])).toBeLessThan(1.0);

    // High frequency (100 kHz) ≈ -35.96 dB, -89.1 deg
    const last = ac.frequencies.length - 1;
    expect(ac.nodeMagDb[vOutNode][last]).toBeCloseTo(-35.96, 0);
    expect(ac.nodePhaseDeg[vOutNode][last]).toBeCloseTo(-89.1, 0);
  });

  it('computes flat +20dB gain and 180 deg inversion for the sample inverting amplifier', () => {
    const proj = createSampleProject();
    const invSheet = structuredClone(proj.sheets['sheet_inv_amp']);
    const vinComp = invSheet.components.find((c) => c.id === 'vin')!;
    vinComp.props.sim = { portMode: 'source', acMagnitude: 1.0, acPhaseDeg: 0 };

    const ac = solveAcAnalysis(invSheet, { startHz: 100, stopHz: 10_000, pointsPerDecade: 5 });
    expect(ac.ok).toBe(true);
    const vOutNode = ac.netlist.pinToNode.get('vout:p')!;
    for (let i = 0; i < ac.frequencies.length; i++) {
      expect(ac.nodeMagDb[vOutNode][i]).toBeCloseTo(20.0, 1);
      expect(Math.abs(Math.abs(ac.nodePhaseDeg[vOutNode][i]) - 180)).toBeLessThan(1.0);
    }
  });
});

describe('MNA Stage 2A — Transient Time-Domain Analysis', () => {
  it('accurately simulates an RC step response (63.2% at t=tau)', () => {
    // Pulse source stepping from 0V to 10V at t=0 -> R=1kΩ, C=1uF (tau = 1ms)
    const sheet = makeSheet(
      [
        comp('vs', 'PULSE_SOURCE', 100, 140, 'V_s', '10V', {
          sim: {
            waveform: 'pulse',
            pulseLow: 0,
            pulseHigh: 10,
            frequency: 50, // period 20ms, high for 10ms
            dutyCycle: 0.5,
          },
        }),
        comp('r1', 'RESISTOR', 220, 100, 'R_1', '1k\\Omega'),
        comp('c1', 'CAPACITOR', 320, 140, 'C_1', '1uF'),
        comp('gnd', 'GND', 100, 220, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vs', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
        wire('w2', { componentId: 'r1', pinId: '2' }, { componentId: 'c1', pinId: '1' }),
        wire('w3', { componentId: 'c1', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vs', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const tran = solveTransientAnalysis(sheet, { stopTime: 0.005, steps: 250 });
    expect(tran.ok).toBe(true);
    const vCapNode = tran.netlist.pinToNode.get('c1:1')!;

    // Find sample closest to t = 1ms (tau)
    const idxTau = tran.times.findIndex((t) => t >= 0.001 - 1e-9);
    const expectedTau = 10 * (1 - Math.exp(-1)); // 6.3212 V
    expect(tran.nodeVoltages[vCapNode][idxTau]).toBeCloseTo(expectedTau, 1);

    // At t = 5ms (5*tau), expected ≈ 9.9326 V
    const lastIdx = tran.times.length - 1;
    expect(tran.nodeVoltages[vCapNode][lastIdx]).toBeCloseTo(10 * (1 - Math.exp(-5)), 1);
  });

  it('accurately simulates an RL step current response (63.2% at t=L/R)', () => {
    // R = 100Ω, L = 10mH => tau = L/R = 0.1ms; V = 10V => I_inf = 0.1A
    const sheet = makeSheet(
      [
        comp('vs', 'PULSE_SOURCE', 100, 140, 'V_s', '10V', {
          sim: {
            waveform: 'pulse',
            pulseLow: 0,
            pulseHigh: 10,
            frequency: 500, // period 2ms, high for 1ms
            dutyCycle: 0.5,
          },
        }),
        comp('r1', 'RESISTOR', 220, 100, 'R_1', '100\\Omega'),
        comp('l1', 'INDUCTOR', 320, 140, 'L_1', '10mH'),
        comp('gnd', 'GND', 100, 220, 'GND'),
      ],
      [
        wire('w1', { componentId: 'vs', pinId: 'pos' }, { componentId: 'r1', pinId: '1' }),
        wire('w2', { componentId: 'r1', pinId: '2' }, { componentId: 'l1', pinId: '1' }),
        wire('w3', { componentId: 'l1', pinId: '2' }, { componentId: 'gnd', pinId: 'gnd' }),
        wire('w4', { componentId: 'vs', pinId: 'neg' }, { componentId: 'gnd', pinId: 'gnd' }),
      ],
    );

    const tran = solveTransientAnalysis(sheet, { stopTime: 0.0005, steps: 250 });
    expect(tran.ok).toBe(true);
    const idxTau = tran.times.findIndex((t) => t >= 0.0001 - 1e-9);
    const expectedCurrent = 0.1 * (1 - Math.exp(-1)); // 0.06321 A
    expect(tran.componentCurrents['l1'][idxTau]).toBeCloseTo(expectedCurrent, 2);
  });

  it('simulates a 1kHz sine wave inverted by 10x in the sample inverting amplifier', () => {
    const proj = createSampleProject();
    const invSheet = structuredClone(proj.sheets['sheet_inv_amp']);
    const vinComp = invSheet.components.find((c) => c.id === 'vin')!;
    vinComp.props.sim = {
      portMode: 'source',
      waveform: 'sine',
      amplitude: 1.0,
      frequency: 1000,
      dcOffset: 0,
    };

    const tran = solveTransientAnalysis(invSheet, { stopTime: 0.002, steps: 200 });
    expect(tran.ok).toBe(true);
    const vOutNode = tran.netlist.pinToNode.get('vout:p')!;
    // At t = 0.25ms (quarter cycle, sin = +1), Vout should be ≈ -10V
    const idxQ1 = tran.times.findIndex((t) => t >= 0.00025 - 1e-9);
    expect(tran.nodeVoltages[vOutNode][idxQ1]).toBeCloseTo(-10.0, 1);
    // At t = 0.75ms (3/4 cycle, sin = -1), Vout should be ≈ +10V
    const idxQ3 = tran.times.findIndex((t) => t >= 0.00075 - 1e-9);
    expect(tran.nodeVoltages[vOutNode][idxQ3]).toBeCloseTo(10.0, 1);
  });
});
