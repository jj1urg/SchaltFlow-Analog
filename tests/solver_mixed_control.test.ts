import { describe, expect, it } from 'vitest';
import { createSampleProject } from '../src/core/samples';
import {
  parseTransferFunction,
  solveAcAnalysis,
  solveDcOperatingPoint,
  solveDcSweep,
  solveTransientAnalysis,
} from '../src/core/solver';
import type { ComponentInstance, SheetDocument, Wire } from '../src/core/types';

function makeSheet(components: ComponentInstance[], wires: Wire[]): SheetDocument {
  return { id: 'test_2c', name: 'Stage2CTest', components, wires };
}

function w(id: string, c1: string, p1: string, c2: string, p2: string): Wire {
  return {
    id,
    from: { componentId: c1, pinId: p1 },
    to: { componentId: c2, pinId: p2 },
    points: [],
  };
}

describe('Stage 2C: Mixed-Signal Digital Logic Gates', () => {
  it('evaluates all 8 basic logic gates (AND/OR/NOT/NAND/NOR/XOR/XNOR/BUF) across truth-table inputs', () => {
    const cases: {
      type: 'LOGIC_AND' | 'LOGIC_OR' | 'LOGIC_NAND' | 'LOGIC_NOR' | 'LOGIC_XOR' | 'LOGIC_XNOR';
      expected: [number, number, number, number]; // [00, 01, 10, 11]
    }[] = [
      { type: 'LOGIC_AND', expected: [0, 0, 0, 5] },
      { type: 'LOGIC_OR', expected: [0, 5, 5, 5] },
      { type: 'LOGIC_NAND', expected: [5, 5, 5, 0] },
      { type: 'LOGIC_NOR', expected: [5, 0, 0, 0] },
      { type: 'LOGIC_XOR', expected: [0, 5, 5, 0] },
      { type: 'LOGIC_XNOR', expected: [5, 0, 0, 5] },
    ];

    const inputPairs: [number, number][] = [
      [0, 0],
      [0, 5],
      [5, 0],
      [5, 5],
    ];

    for (const tc of cases) {
      inputPairs.forEach(([va, vb], idx) => {
        const sheet = makeSheet(
          [
            {
              id: 'pa',
              type: 'PORT',
              x: 0,
              y: 0,
              rotation: 0,
              refDes: 'A',
              value: '',
              props: { sim: { portMode: 'source', waveform: 'dc', dcValue: va } },
            },
            {
              id: 'pb',
              type: 'PORT',
              x: 0,
              y: 80,
              rotation: 0,
              refDes: 'B',
              value: '',
              props: { sim: { portMode: 'source', waveform: 'dc', dcValue: vb } },
            },
            {
              id: 'u1',
              type: tc.type,
              x: 200,
              y: 40,
              rotation: 0,
              refDes: 'U1',
              value: '',
              props: {},
            },
            {
              id: 'py',
              type: 'PORT',
              x: 360,
              y: 40,
              rotation: 0,
              refDes: 'Y',
              value: '',
              props: {},
            },
          ],
          [
            w('w1', 'pa', 'p', 'u1', 'a'),
            w('w2', 'pb', 'p', 'u1', 'b'),
            w('w3', 'u1', 'y', 'py', 'p'),
          ],
        );
        const dc = solveDcOperatingPoint(sheet);
        expect(dc.ok).toBe(true);
        const yNode = dc.netlist.pinToNode.get('py:p')!;
        expect(dc.nodeVoltages[yNode]).toBeCloseTo(tc.expected[idx], 1);
      });
    }

    // Also test unary NOT and BUF
    for (const [type, vin, vout] of [
      ['LOGIC_NOT', 0, 5],
      ['LOGIC_NOT', 5, 0],
      ['LOGIC_BUF', 0, 0],
      ['LOGIC_BUF', 5, 5],
    ] as const) {
      const sheet = makeSheet(
        [
          {
            id: 'pa',
            type: 'PORT',
            x: 0,
            y: 0,
            rotation: 0,
            refDes: 'A',
            value: '',
            props: { sim: { portMode: 'source', waveform: 'dc', dcValue: vin } },
          },
          {
            id: 'u1',
            type,
            x: 160,
            y: 0,
            rotation: 0,
            refDes: 'U1',
            value: '',
            props: {},
          },
          {
            id: 'py',
            type: 'PORT',
            x: 320,
            y: 0,
            rotation: 0,
            refDes: 'Y',
            value: '',
            props: {},
          },
        ],
        [w('w1', 'pa', 'p', 'u1', 'a'), w('w2', 'u1', 'y', 'py', 'p')],
      );
      const dc = solveDcOperatingPoint(sheet);
      expect(dc.ok).toBe(true);
      expect(dc.nodeVoltages[dc.netlist.pinToNode.get('py:p')!]).toBeCloseTo(vout, 1);
    }
  });

  it('simulates mixed-signal RC delay driving a LOGIC_NOT gate into an analog load', () => {
    // Pulse 0->5V -> R=1k -> C=1uF (tau = 1ms, crosses 2.5V at t = ln(2)*1ms = 0.693ms) -> LOGIC_NOT -> R_load=10k -> GND
    const sheet = makeSheet(
      [
        {
          id: 'v1',
          type: 'PULSE_SOURCE',
          x: 0,
          y: 0,
          rotation: 0,
          refDes: 'V1',
          value: '5V',
          props: {
            sim: {
              waveform: 'pulse',
              pulseLow: 0,
              pulseHigh: 5,
              frequency: 100,
              dutyCycle: 0.9,
            },
          },
        },
        {
          id: 'r1',
          type: 'RESISTOR',
          x: 120,
          y: 0,
          rotation: 0,
          refDes: 'R1',
          value: '1k',
          props: {},
        },
        {
          id: 'c1',
          type: 'CAPACITOR',
          x: 240,
          y: 80,
          rotation: 90,
          refDes: 'C1',
          value: '1uF',
          props: {},
        },
        {
          id: 'u1',
          type: 'LOGIC_NOT',
          x: 360,
          y: 0,
          rotation: 0,
          refDes: 'U1',
          value: '',
          props: {},
        },
        {
          id: 'rl',
          type: 'RESISTOR',
          x: 480,
          y: 80,
          rotation: 90,
          refDes: 'RL',
          value: '10k',
          props: {},
        },
        { id: 'gnd', type: 'GND', x: 240, y: 200, rotation: 0, refDes: '', value: '', props: {} },
      ],
      [
        w('w1', 'v1', 'pos', 'r1', '1'),
        w('w2', 'r1', '2', 'c1', '1'),
        w('w3', 'c1', '1', 'u1', 'a'),
        w('w4', 'u1', 'y', 'rl', '1'),
        w('w5', 'v1', 'neg', 'gnd', 'gnd'),
        w('w6', 'c1', '2', 'gnd', 'gnd'),
        w('w7', 'rl', '2', 'gnd', 'gnd'),
      ],
    );

    const tran = solveTransientAnalysis(sheet, { stopTime: 0.003, steps: 150 });
    expect(tran.ok).toBe(true);
    const outNode = tran.netlist.pinToNode.get('u1:y')!;
    const vOut = tran.nodeVoltages[outNode];

    // At t = 0 (Vc = 0V < 2.5V), NOT output is HIGH (~5V)
    expect(vOut[0]).toBeGreaterThan(4.8);
    // At t = 0.2ms (Vc ~ 0.9V < 2.5V), NOT output is still HIGH
    expect(vOut[10]).toBeGreaterThan(4.5);
    // At t = 2.0ms (Vc ~ 4.3V > 2.5V), NOT output has switched LOW (~0V)
    expect(vOut[100]).toBeLessThan(0.2);
  });
});

describe('Stage 2C: Control Theory Block Diagrams (Step, Bode, Feedback, Saturation)', () => {
  it('parses rational transfer functions (gain, 1st-order, 2nd-order, PI, LaTeX \\frac)', () => {
    expect(parseTransferFunction('1/(0.01s+1)')).toEqual({
      num: [1],
      den: [0.01, 1],
    });
    expect(parseTransferFunction('100/(s^2 + 4s + 100)')).toEqual({
      num: [100],
      den: [1, 4, 100],
    });
    expect(parseTransferFunction('\\frac{2s + 10}{s}')).toEqual({
      num: [2, 10],
      den: [1, 0],
    });
    expect(parseTransferFunction('2 + 10/s')).toEqual({
      num: [2, 10],
      den: [1, 0],
    });
  });

  it('simulates closed-loop unity feedback (CTRL_SUM + CTRL_GAIN + CTRL_INTEGRATOR) with exact DC, step, and Bode response', () => {
    // R -> SUM(+, -) -> GAIN(10) -> INTEGRATOR(1/s) -> Y, feedback Y -> SUM(-)
    // Closed loop T(s) = 10 / (s + 10): DC gain = 1, tau = 0.1s, fc = 10/(2*pi) = 1.5915 Hz
    const sheet = makeSheet(
      [
        {
          id: 'r',
          type: 'PORT',
          x: 0,
          y: 0,
          rotation: 0,
          refDes: 'R',
          value: '',
          props: {
            sim: {
              portMode: 'source',
              waveform: 'pulse',
              dcValue: 1,
              pulseLow: 0,
              pulseHigh: 1,
              frequency: 0.5,
              dutyCycle: 0.99,
              acMagnitude: 1,
              acPhaseDeg: 0,
            },
          },
        },
        {
          id: 'sum',
          type: 'CTRL_SUM',
          x: 120,
          y: 0,
          rotation: 0,
          refDes: '',
          value: '',
          props: {
            sumLeftSign: '+',
            sumRightSign: 'out',
            sumBottomSign: '-',
            sumTopSign: 'none',
          },
        },
        {
          id: 'k',
          type: 'CTRL_GAIN',
          x: 240,
          y: 0,
          rotation: 0,
          refDes: '',
          value: '10',
          props: {},
        },
        {
          id: 'integ',
          type: 'CTRL_INTEGRATOR',
          x: 380,
          y: 0,
          rotation: 0,
          refDes: '',
          value: '1/s',
          props: {},
        },
        { id: 'y', type: 'PORT', x: 520, y: 0, rotation: 0, refDes: 'Y', value: '', props: {} },
      ],
      [
        w('w1', 'r', 'p', 'sum', 'left'),
        w('w2', 'sum', 'right', 'k', 'in'),
        w('w3', 'k', 'out', 'integ', 'in'),
        w('w4', 'integ', 'out', 'y', 'p'),
        w('w5', 'y', 'p', 'sum', 'bottom'),
      ],
    );

    // 1. Transient unit step response: y(0.1s) = 1 - e^-1 = 0.6321, y(0.5s) = 0.9933
    const tran = solveTransientAnalysis(sheet, { stopTime: 0.5, steps: 250 });
    expect(tran.ok).toBe(true);
    const yNode = tran.netlist.pinToNode.get('y:p')!;
    const yWave = tran.nodeVoltages[yNode];
    expect(yWave[0]).toBeCloseTo(0, 3);
    // Step index 50 -> t = 0.1s
    expect(yWave[50]).toBeCloseTo(1 - Math.exp(-1), 2);
    expect(yWave[250]).toBeCloseTo(1 - Math.exp(-5), 2);

    // 2. AC Bode response at fc = 10/(2*pi) Hz -> -3.01 dB, -45 deg
    const fc = 10 / (2 * Math.PI);
    const ac = solveAcAnalysis(sheet, {
      startHz: 0.1,
      stopHz: 100,
      pointsPerDecade: 10,
      extraFrequencies: [fc],
    });
    expect(ac.ok).toBe(true);
    const fcIdx = ac.frequencies.findIndex((f) => Math.abs(f - fc) < 1e-6);
    expect(fcIdx).toBeGreaterThanOrEqual(0);
    expect(ac.nodeMagDb[yNode][fcIdx]).toBeCloseTo(-3.01, 1);
    expect(ac.nodePhaseDeg[yNode][fcIdx]).toBeCloseTo(-45, 1);

    // 3. DC OP with DC 1V input -> steady-state error = 0 (Y = 1.0V)
    sheet.components[0].props.sim!.waveform = 'dc';
    const dc = solveDcOperatingPoint(sheet);
    expect(dc.ok).toBe(true);
    expect(dc.nodeVoltages[yNode]).toBeCloseTo(1.0, 3);
  });

  it('simulates 2nd-order underdamped CTRL_BLOCK (overshoot + resonant Bode peak) and CTRL_SATURATION clamping', () => {
    // 2nd-order plant: G(s) = 100 / (s^2 + 4s + 100) -> wn = 10 rad/s, zeta = 0.2
    // Step peak overshoot = 1 + exp(-pi*0.2 / sqrt(0.96)) = 1.5266
    const sheet2nd = makeSheet(
      [
        {
          id: 'r',
          type: 'PORT',
          x: 0,
          y: 0,
          rotation: 0,
          refDes: 'R',
          value: '',
          props: {
            sim: {
              portMode: 'source',
              waveform: 'pulse',
              dcValue: 1,
              pulseLow: 0,
              pulseHigh: 1,
              frequency: 0.2,
              dutyCycle: 0.99,
              acMagnitude: 1,
            },
          },
        },
        {
          id: 'g',
          type: 'CTRL_BLOCK',
          x: 160,
          y: 0,
          rotation: 0,
          refDes: '',
          value: '100/(s^2 + 4s + 100)',
          props: {},
        },
        { id: 'y', type: 'PORT', x: 320, y: 0, rotation: 0, refDes: 'Y', value: '', props: {} },
      ],
      [w('w1', 'r', 'p', 'g', 'in'), w('w2', 'g', 'out', 'y', 'p')],
    );

    const tran = solveTransientAnalysis(sheet2nd, { stopTime: 1.5, steps: 300 });
    expect(tran.ok).toBe(true);
    const yNode = tran.netlist.pinToNode.get('y:p')!;
    const yWave = tran.nodeVoltages[yNode];
    const peak = Math.max(...yWave);
    expect(peak).toBeGreaterThan(1.48);
    expect(peak).toBeLessThan(1.58);
    expect(yWave[yWave.length - 1]).toBeCloseTo(1.0, 1);

    // AC Bode peak at resonant frequency (~1.53 Hz) > +7 dB
    const fr = (10 * Math.sqrt(1 - 2 * 0.2 * 0.2)) / (2 * Math.PI);
    const ac = solveAcAnalysis(sheet2nd, {
      startHz: 0.1,
      stopHz: 100,
      extraFrequencies: [fr],
    });
    expect(ac.ok).toBe(true);
    const frIdx = ac.frequencies.findIndex((f) => Math.abs(f - fr) < 1e-6);
    expect(ac.nodeMagDb[yNode][frIdx]).toBeGreaterThan(7.5);

    // CTRL_SATURATION clamping [-1, 1] via DC Sweep [-3, +3]
    const sheetSat = makeSheet(
      [
        {
          id: 'r',
          type: 'PORT',
          x: 0,
          y: 0,
          rotation: 0,
          refDes: 'R',
          value: '',
          props: { sim: { portMode: 'source', waveform: 'dc', dcValue: 0 } },
        },
        {
          id: 'sat',
          type: 'CTRL_SATURATION',
          x: 160,
          y: 0,
          rotation: 0,
          refDes: 'SAT',
          value: '',
          props: { sim: { ctrlSatMin: -1, ctrlSatMax: 1 } },
        },
        { id: 'y', type: 'PORT', x: 320, y: 0, rotation: 0, refDes: 'Y', value: '', props: {} },
      ],
      [w('w1', 'r', 'p', 'sat', 'in'), w('w2', 'sat', 'out', 'y', 'p')],
    );

    const sweep = solveDcSweep(sheetSat, {
      sourceId: 'r',
      startValue: -3,
      stopValue: 3,
      steps: 60,
    });
    expect(sweep.ok).toBe(true);
    const satYNode = sweep.netlist.pinToNode.get('y:p')!;
    const sy = sweep.nodeVoltages[satYNode];
    expect(sy[0]).toBeCloseTo(-1.0, 2); // input = -3 -> -1
    expect(sy[35]).toBeCloseTo(0.5, 2); // input = +0.5 -> +0.5
    expect(sy[60]).toBeCloseTo(1.0, 2); // input = +3 -> +1
  });

  it('simulates the built-in sample sheet `フィードバック制御系` out of the box (DC, Tran step, AC Bode)', () => {
    const sample = createSampleProject().sheets['sheet_ctrl'];
    expect(sample).toBeDefined();

    const dc = solveDcOperatingPoint(sample);
    expect(dc.ok).toBe(true);

    const tran = solveTransientAnalysis(sample, { stopTime: 2.0, steps: 200 });
    expect(tran.ok).toBe(true);
    const yNode = tran.netlist.pinToNode.get('y_out:p')!;
    const yWave = tran.nodeVoltages[yNode];
    expect(yWave[0]).toBeCloseTo(0, 2);
    expect(yWave[yWave.length - 1]).toBeCloseTo(1.0, 1);

    const ac = solveAcAnalysis(sample, { startHz: 0.1, stopHz: 100 });
    expect(ac.ok).toBe(true);
    expect(ac.nodeMagDb[yNode].length).toBeGreaterThan(10);
  });
});
