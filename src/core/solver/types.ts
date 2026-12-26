import { Point, SourceWaveform } from '../types';
import type { LogicGateOp, TransferFunction } from './control';

export type SimAnalysisMode = 'dc' | 'tran' | 'ac' | 'sweep';

export interface SimDiagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  componentId?: string;
}

export interface SourceExcitation {
  waveform: SourceWaveform;
  dcValue: number;
  amplitude: number;
  frequency: number;
  phaseDeg: number;
  dcOffset: number;
  pulseLow: number;
  pulseHigh: number;
  dutyCycle: number;
  acMagnitude: number;
  acPhaseDeg: number;
}

export type NetlistElement =
  | {
      kind: 'resistor';
      componentId: string;
      refDes: string;
      n1: number;
      n2: number;
      resistance: number;
      /** Optional meter tag for Voltmeter/Oscilloscope high-Z sensor */
      isVoltmeter?: boolean;
    }
  | {
      kind: 'capacitor';
      componentId: string;
      refDes: string;
      n1: number;
      n2: number;
      capacitance: number;
    }
  | {
      kind: 'inductor';
      componentId: string;
      refDes: string;
      n1: number;
      n2: number;
      inductance: number;
    }
  | {
      kind: 'vsource';
      componentId: string;
      refDes: string;
      nPos: number;
      nNeg: number;
      excitation: SourceExcitation;
      isAmmeter?: boolean;
    }
  | {
      kind: 'isource';
      componentId: string;
      refDes: string;
      /** Current exits nPos into the circuit and enters nNeg */
      nPos: number;
      nNeg: number;
      excitation: SourceExcitation;
    }
  | {
      kind: 'vcvs';
      componentId: string;
      refDes: string;
      nPos: number;
      nNeg: number;
      nCtrlPos: number;
      nCtrlNeg: number;
      gain: number;
    }
  | {
      kind: 'vccs';
      componentId: string;
      refDes: string;
      nPos: number;
      nNeg: number;
      nCtrlPos: number;
      nCtrlNeg: number;
      gm: number;
    }
  | {
      kind: 'opamp';
      componentId: string;
      refDes: string;
      nPlus: number;
      nMinus: number;
      nOut: number;
      gain: number;
      railHigh?: number;
      railLow?: number;
      nVp?: number;
      nVn?: number;
      isComparator?: boolean;
    }
  | {
      kind: 'diode';
      componentId: string;
      refDes: string;
      nA: number;
      nK: number;
      is: number;
      n: number;
      zenerVoltage?: number;
    }
  | {
      kind: 'mosfet';
      componentId: string;
      refDes: string;
      polarity: 'n' | 'p';
      nG: number;
      nD: number;
      nS: number;
      vth: number;
      kp: number;
      lambda: number;
    }
  | {
      kind: 'bjt';
      componentId: string;
      refDes: string;
      polarity: 'npn' | 'pnp';
      nB: number;
      nC: number;
      nE: number;
      is: number;
      betaF: number;
      betaR: number;
    }
  | {
      kind: 'logic_gate';
      componentId: string;
      refDes: string;
      op: LogicGateOp;
      nA: number;
      nB?: number;
      nOut: number;
      vHigh: number;
      vLow: number;
      vTh: number;
      rOut: number;
    }
  | {
      kind: 'ctrl_sum';
      componentId: string;
      refDes: string;
      inputs: { node: number; sign: 1 | -1 }[];
      nOut: number;
    }
  | {
      kind: 'ctrl_tf';
      componentId: string;
      refDes: string;
      nIn: number;
      nOut: number;
      tf: TransferFunction;
    }
  | {
      kind: 'ctrl_sat';
      componentId: string;
      refDes: string;
      nIn: number;
      nOut: number;
      satMin: number;
      satMax: number;
    };

export interface ExtractedNetlist {
  hasGround: boolean;
  /** Count of non-ground nodes (IDs 1..nodeCount; node 0 is GND) */
  nodeCount: number;
  nodeLabels: Record<number, string>;
  nodePositions: Record<number, Point>;
  /** Key: `${componentId}:${pinId}` -> nodeId */
  pinToNode: Map<string, number>;
  /** Key: wireId -> nodeId */
  wireToNode: Map<string, number>;
  elements: NetlistElement[];
  diagnostics: SimDiagnostic[];
}

export interface ComponentDcResult {
  componentId: string;
  refDes: string;
  voltage: number;
  current: number;
  power: number;
}

export interface DcResult {
  ok: boolean;
  netlist: ExtractedNetlist;
  nodeVoltages: Record<number, number>;
  wireVoltages: Record<string, number>;
  componentResults: Record<string, ComponentDcResult>;
  diagnostics: SimDiagnostic[];
}

export interface TransientOptions {
  /** Total simulation duration in seconds (default: 0.005 = 5ms) */
  stopTime?: number;
  /** Number of fixed time steps (default: 250) */
  steps?: number;
}

export interface TransientResult {
  ok: boolean;
  netlist: ExtractedNetlist;
  times: number[];
  /** Node voltage waveforms keyed by nodeId */
  nodeVoltages: Record<number, number[]>;
  /** Component current waveforms keyed by componentId */
  componentCurrents: Record<string, number[]>;
  diagnostics: SimDiagnostic[];
}

export interface AcOptions {
  /** Start frequency in Hz (default: 10) */
  startHz?: number;
  /** Stop frequency in Hz (default: 1_000_000) */
  stopHz?: number;
  /** Log-spaced points per decade (default: 120) */
  pointsPerDecade?: number;
  /** Minimum total log-spaced sample points across [startHz, stopHz] (useful for zoomed windows) */
  minTotalPoints?: number;
  /** Optional extra exact frequencies (Hz) to include in sweep */
  extraFrequencies?: number[];
}

export interface AcResult {
  ok: boolean;
  netlist: ExtractedNetlist;
  frequencies: number[];
  /** Magnitude in dB keyed by nodeId */
  nodeMagDb: Record<number, number[]>;
  /** Phase in degrees (-180..180) keyed by nodeId */
  nodePhaseDeg: Record<number, number[]>;
  diagnostics: SimDiagnostic[];
}

export interface DcSweepOptions {
  /** Component ID of the voltage/current source or source-mode PORT to sweep */
  sourceId?: string;
  /** Sweep start value (V or A, default: 0) */
  startValue?: number;
  /** Sweep stop value (V or A, default: 5) */
  stopValue?: number;
  /** Number of sweep intervals (default: 50 -> 51 points) */
  steps?: number;
}

export interface DcSweepResult {
  ok: boolean;
  netlist: ExtractedNetlist;
  sourceId: string;
  sourceLabel: string;
  sourceUnit: 'V' | 'A';
  sweepValues: number[];
  nodeVoltages: Record<number, number[]>;
  componentCurrents: Record<string, number[]>;
  diagnostics: SimDiagnostic[];
}

export interface SimProbe {
  id: string;
  kind: 'node' | 'current';
  nodeId?: number;
  componentId?: string;
  label: string;
  color: string;
}
