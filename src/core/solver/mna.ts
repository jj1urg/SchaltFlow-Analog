import { SheetDocument } from '../types';
import { cAbs, cAdd, cArgDeg, Complex, cSub, solveLinearComplex, solveLinearReal } from './linear';
import { extractNetlist } from './netlist';
import {
  AcOptions,
  AcResult,
  ComponentDcResult,
  DcResult,
  NetlistElement,
  SimDiagnostic,
  SourceExcitation,
  TransientOptions,
  TransientResult,
} from './types';

const G_MIN = 1e-12;

function evalSourceValue(ex: SourceExcitation, t: number, isInitialDcOp: boolean): number {
  if (ex.waveform === 'dc') return ex.dcValue;
  if (ex.waveform === 'sine') {
    if (isInitialDcOp) return ex.dcOffset;
    const rad = 2 * Math.PI * ex.frequency * t + (ex.phaseDeg * Math.PI) / 180;
    return ex.dcOffset + ex.amplitude * Math.sin(rad);
  }
  // pulse
  if (isInitialDcOp) return ex.pulseLow;
  const period = ex.frequency > 0 ? 1 / ex.frequency : 1;
  const phase = ((t % period) + period) % period;
  return phase < period * ex.dutyCycle ? ex.pulseHigh : ex.pulseLow;
}

function allocRealMatrix(n: number): number[][] {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
}

function allocComplexMatrix(n: number): Complex[][] {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => ({ re: 0, im: 0 })));
}

function stampConductanceReal(A: number[][], n1: number, n2: number, g: number): void {
  if (n1 > 0) A[n1 - 1][n1 - 1] += g;
  if (n2 > 0) A[n2 - 1][n2 - 1] += g;
  if (n1 > 0 && n2 > 0) {
    A[n1 - 1][n2 - 1] -= g;
    A[n2 - 1][n1 - 1] -= g;
  }
}

function stampAdmittanceComplex(A: Complex[][], n1: number, n2: number, y: Complex): void {
  if (n1 > 0) A[n1 - 1][n1 - 1] = cAdd(A[n1 - 1][n1 - 1], y);
  if (n2 > 0) A[n2 - 1][n2 - 1] = cAdd(A[n2 - 1][n2 - 1], y);
  if (n1 > 0 && n2 > 0) {
    A[n1 - 1][n2 - 1] = cSub(A[n1 - 1][n2 - 1], y);
    A[n2 - 1][n1 - 1] = cSub(A[n2 - 1][n1 - 1], y);
  }
}

function stampCurrentReal(b: number[], nPos: number, nNeg: number, current: number): void {
  // Current exits nPos into the circuit and enters nNeg
  if (nPos > 0) b[nPos - 1] += current;
  if (nNeg > 0) b[nNeg - 1] -= current;
}

function stampBranchVoltageReal(
  A: number[][],
  b: number[],
  branchIdx: number,
  nPos: number,
  nNeg: number,
  voltage: number,
): void {
  if (nPos > 0) {
    A[nPos - 1][branchIdx] += 1;
    A[branchIdx][nPos - 1] += 1;
  }
  if (nNeg > 0) {
    A[nNeg - 1][branchIdx] -= 1;
    A[branchIdx][nNeg - 1] -= 1;
  }
  b[branchIdx] += voltage;
}

function stampOpAmpReal(
  A: number[][],
  branchIdx: number,
  nPlus: number,
  nMinus: number,
  nOut: number,
  gain: number,
): void {
  // Branch current enters node nOut
  if (nOut > 0) {
    A[nOut - 1][branchIdx] += 1;
    A[branchIdx][nOut - 1] += 1;
  }
  // Constraint: V_out - gain * (V_plus - V_minus) = 0
  if (nPlus > 0) A[branchIdx][nPlus - 1] -= gain;
  if (nMinus > 0) A[branchIdx][nMinus - 1] += gain;
}

interface BranchIndexMap {
  totalBranches: number;
  elementBranch: Map<NetlistElement, number>;
}

function assignBranches(elements: NetlistElement[], nodeCount: number): BranchIndexMap {
  const elementBranch = new Map<NetlistElement, number>();
  let idx = nodeCount;
  for (const el of elements) {
    if (el.kind === 'vsource' || el.kind === 'inductor' || el.kind === 'opamp') {
      elementBranch.set(el, idx++);
    }
  }
  return { totalBranches: idx - nodeCount, elementBranch };
}

/**
 * Solve the DC operating point of a linear schematic using Modified Nodal Analysis (MNA).
 */
export function solveDcOperatingPoint(sheet: SheetDocument): DcResult {
  const netlist = extractNetlist(sheet);
  const diagnostics: SimDiagnostic[] = [...netlist.diagnostics];

  if (!netlist.hasGround) {
    return {
      ok: false,
      netlist,
      nodeVoltages: { 0: 0 },
      wireVoltages: {},
      componentResults: {},
      diagnostics,
    };
  }

  const N = netlist.nodeCount;
  const { totalBranches, elementBranch } = assignBranches(netlist.elements, N);
  const dim = N + totalBranches;
  const A = allocRealMatrix(dim);
  const b = Array.from({ length: dim }, () => 0);

  // Tiny Gmin to prevent singular matrices on floating nodes
  for (let i = 0; i < N; i++) {
    A[i][i] += G_MIN;
  }

  for (const el of netlist.elements) {
    switch (el.kind) {
      case 'resistor':
        stampConductanceReal(A, el.n1, el.n2, 1 / el.resistance);
        break;
      case 'capacitor':
        // Open circuit in DC
        stampConductanceReal(A, el.n1, el.n2, G_MIN);
        break;
      case 'inductor': {
        // Short circuit (0V source) in DC
        const bi = elementBranch.get(el)!;
        stampBranchVoltageReal(A, b, bi, el.n1, el.n2, 0);
        break;
      }
      case 'vsource': {
        const bi = elementBranch.get(el)!;
        const v = evalSourceValue(el.excitation, 0, true);
        stampBranchVoltageReal(A, b, bi, el.nPos, el.nNeg, v);
        break;
      }
      case 'isource': {
        const cur = evalSourceValue(el.excitation, 0, true);
        stampCurrentReal(b, el.nPos, el.nNeg, cur);
        break;
      }
      case 'opamp': {
        const bi = elementBranch.get(el)!;
        stampOpAmpReal(A, bi, el.nPlus, el.nMinus, el.nOut, el.gain);
        break;
      }
    }
  }

  const sol = solveLinearReal(A, b);
  if (!sol) {
    diagnostics.push({
      severity: 'error',
      message:
        '回路方程式が特異行列になりました（電圧源の短絡・インダクタループ・未接続ノードを確認してください）。',
    });
    return {
      ok: false,
      netlist,
      nodeVoltages: { 0: 0 },
      wireVoltages: {},
      componentResults: {},
      diagnostics,
    };
  }

  const nodeVoltages: Record<number, number> = { 0: 0 };
  for (let i = 1; i <= N; i++) {
    nodeVoltages[i] = sol[i - 1];
  }

  const wireVoltages: Record<string, number> = {};
  for (const [wireId, nid] of netlist.wireToNode.entries()) {
    wireVoltages[wireId] = nodeVoltages[nid] ?? 0;
  }

  const componentResults: Record<string, ComponentDcResult> = {};
  for (const el of netlist.elements) {
    let voltage = 0;
    let current = 0;
    if (el.kind === 'resistor') {
      voltage = (nodeVoltages[el.n1] ?? 0) - (nodeVoltages[el.n2] ?? 0);
      current = voltage / el.resistance;
    } else if (el.kind === 'capacitor') {
      voltage = (nodeVoltages[el.n1] ?? 0) - (nodeVoltages[el.n2] ?? 0);
      current = 0;
    } else if (el.kind === 'inductor') {
      voltage = (nodeVoltages[el.n1] ?? 0) - (nodeVoltages[el.n2] ?? 0);
      current = sol[elementBranch.get(el)!];
    } else if (el.kind === 'vsource') {
      voltage = (nodeVoltages[el.nPos] ?? 0) - (nodeVoltages[el.nNeg] ?? 0);
      current = sol[elementBranch.get(el)!];
    } else if (el.kind === 'isource') {
      voltage = (nodeVoltages[el.nPos] ?? 0) - (nodeVoltages[el.nNeg] ?? 0);
      current = evalSourceValue(el.excitation, 0, true);
    } else if (el.kind === 'opamp') {
      voltage = nodeVoltages[el.nOut] ?? 0;
      current = sol[elementBranch.get(el)!];
    }
    componentResults[el.componentId] = {
      componentId: el.componentId,
      refDes: el.refDes,
      voltage,
      current,
      power: voltage * current,
    };
  }

  return {
    ok: true,
    netlist,
    nodeVoltages,
    wireVoltages,
    componentResults,
    diagnostics,
  };
}

/**
 * Solve AC small-signal frequency response (Bode magnitude in dB and phase in degrees).
 */
export function solveAcAnalysis(sheet: SheetDocument, options: AcOptions = {}): AcResult {
  const netlist = extractNetlist(sheet);
  const diagnostics: SimDiagnostic[] = [...netlist.diagnostics];

  const startHz = Math.max(1e-3, options.startHz ?? 10);
  const stopHz = Math.max(startHz * 1.1, options.stopHz ?? 1_000_000);
  const pointsPerDecade = Math.max(2, Math.min(200, Math.round(options.pointsPerDecade ?? 20)));

  if (!netlist.hasGround) {
    return {
      ok: false,
      netlist,
      frequencies: [],
      nodeMagDb: {},
      nodePhaseDeg: {},
      diagnostics,
    };
  }

  // Build sorted log-spaced frequency list + any requested exact frequencies
  const decades = Math.log10(stopHz / startHz);
  const totalPts = Math.max(2, Math.round(decades * pointsPerDecade));
  const freqList: number[] = [];
  for (let i = 0; i <= totalPts; i++) {
    freqList.push(startHz * Math.pow(10, (decades * i) / totalPts));
  }
  if (options.extraFrequencies) {
    for (const f of options.extraFrequencies) {
      if (Number.isFinite(f) && f > 0) freqList.push(f);
    }
  }
  freqList.sort((a, b) => a - b);
  // Deduplicate near-identical frequencies
  const frequencies: number[] = [];
  for (const f of freqList) {
    if (frequencies.length === 0 || Math.abs(f - frequencies[frequencies.length - 1]) > f * 1e-9) {
      frequencies.push(f);
    }
  }

  // Check if at least one source has AC excitation > 0; if none, auto-excite the first non-VCC/non-ammeter source
  let hasExplicitAc = false;
  for (const el of netlist.elements) {
    if (
      (el.kind === 'vsource' && !el.isAmmeter && el.excitation.acMagnitude > 0) ||
      (el.kind === 'isource' && el.excitation.acMagnitude > 0)
    ) {
      hasExplicitAc = true;
      break;
    }
  }
  let autoAcElement: NetlistElement | null = null;
  if (!hasExplicitAc) {
    autoAcElement =
      netlist.elements.find(
        (el) => (el.kind === 'vsource' && !el.isAmmeter) || el.kind === 'isource',
      ) ?? null;
    if (autoAcElement) {
      diagnostics.push({
        severity: 'info',
        componentId: autoAcElement.componentId,
        message: `AC 振幅が指定された電源がないため、"${autoAcElement.refDes}" を 1V∠0° の小信号入力源として解析しました。`,
      });
    } else {
      diagnostics.push({
        severity: 'warning',
        message: 'AC 解析用の入力電源（AC電源または入力源モードのPORT）が見つかりませんでした。',
      });
    }
  }

  const N = netlist.nodeCount;
  const { totalBranches, elementBranch } = assignBranches(netlist.elements, N);
  const dim = N + totalBranches;

  const nodeMagDb: Record<number, number[]> = { 0: frequencies.map(() => -300) };
  const nodePhaseDeg: Record<number, number[]> = { 0: frequencies.map(() => 0) };
  for (let nid = 1; nid <= N; nid++) {
    nodeMagDb[nid] = [];
    nodePhaseDeg[nid] = [];
  }

  for (const f of frequencies) {
    const omega = 2 * Math.PI * f;
    const A = allocComplexMatrix(dim);
    const b: Complex[] = Array.from({ length: dim }, () => ({ re: 0, im: 0 }));

    for (let i = 0; i < N; i++) {
      A[i][i] = cAdd(A[i][i], { re: G_MIN, im: 0 });
    }

    for (const el of netlist.elements) {
      switch (el.kind) {
        case 'resistor':
          stampAdmittanceComplex(A, el.n1, el.n2, { re: 1 / el.resistance, im: 0 });
          break;
        case 'capacitor':
          stampAdmittanceComplex(A, el.n1, el.n2, { re: 0, im: omega * el.capacitance });
          break;
        case 'inductor': {
          // V_n1 - V_n2 - j*omega*L * I_L = 0
          const bi = elementBranch.get(el)!;
          if (el.n1 > 0) {
            A[el.n1 - 1][bi] = cAdd(A[el.n1 - 1][bi], { re: 1, im: 0 });
            A[bi][el.n1 - 1] = cAdd(A[bi][el.n1 - 1], { re: 1, im: 0 });
          }
          if (el.n2 > 0) {
            A[el.n2 - 1][bi] = cSub(A[el.n2 - 1][bi], { re: 1, im: 0 });
            A[bi][el.n2 - 1] = cSub(A[bi][el.n2 - 1], { re: 1, im: 0 });
          }
          A[bi][bi] = cSub(A[bi][bi], { re: 0, im: omega * el.inductance });
          break;
        }
        case 'vsource': {
          const bi = elementBranch.get(el)!;
          if (el.nPos > 0) {
            A[el.nPos - 1][bi] = cAdd(A[el.nPos - 1][bi], { re: 1, im: 0 });
            A[bi][el.nPos - 1] = cAdd(A[bi][el.nPos - 1], { re: 1, im: 0 });
          }
          if (el.nNeg > 0) {
            A[el.nNeg - 1][bi] = cSub(A[el.nNeg - 1][bi], { re: 1, im: 0 });
            A[bi][el.nNeg - 1] = cSub(A[bi][el.nNeg - 1], { re: 1, im: 0 });
          }
          const mag = el === autoAcElement ? 1 : el.excitation.acMagnitude;
          const rad = (el.excitation.acPhaseDeg * Math.PI) / 180;
          b[bi] = cAdd(b[bi], { re: mag * Math.cos(rad), im: mag * Math.sin(rad) });
          break;
        }
        case 'isource': {
          const mag = el === autoAcElement ? 1 : el.excitation.acMagnitude;
          const rad = (el.excitation.acPhaseDeg * Math.PI) / 180;
          const phasor: Complex = { re: mag * Math.cos(rad), im: mag * Math.sin(rad) };
          if (el.nPos > 0) b[el.nPos - 1] = cAdd(b[el.nPos - 1], phasor);
          if (el.nNeg > 0) b[el.nNeg - 1] = cSub(b[el.nNeg - 1], phasor);
          break;
        }
        case 'opamp': {
          const bi = elementBranch.get(el)!;
          if (el.nOut > 0) {
            A[el.nOut - 1][bi] = cAdd(A[el.nOut - 1][bi], { re: 1, im: 0 });
            A[bi][el.nOut - 1] = cAdd(A[bi][el.nOut - 1], { re: 1, im: 0 });
          }
          if (el.nPlus > 0) A[bi][el.nPlus - 1] = cSub(A[bi][el.nPlus - 1], { re: el.gain, im: 0 });
          if (el.nMinus > 0) {
            A[bi][el.nMinus - 1] = cAdd(A[bi][el.nMinus - 1], { re: el.gain, im: 0 });
          }
          break;
        }
      }
    }

    const sol = solveLinearComplex(A, b);
    if (!sol) {
      diagnostics.push({
        severity: 'error',
        message: `周波数 ${f.toPrecision(3)} Hz で回路方程式が解けませんでした。`,
      });
      return {
        ok: false,
        netlist,
        frequencies: [],
        nodeMagDb: {},
        nodePhaseDeg: {},
        diagnostics,
      };
    }

    for (let nid = 1; nid <= N; nid++) {
      const z = sol[nid - 1];
      const mag = cAbs(z);
      nodeMagDb[nid].push(20 * Math.log10(Math.max(1e-15, mag)));
      nodePhaseDeg[nid].push(cArgDeg(z));
    }
  }

  return {
    ok: true,
    netlist,
    frequencies,
    nodeMagDb,
    nodePhaseDeg,
    diagnostics,
  };
}

/**
 * Solve time-domain transient analysis using DC operating point initialization at t=0,
 * Backward Euler on step 1 (to prevent trapezoidal ringing on step edges), and
 * Trapezoidal integration for subsequent steps.
 */
export function solveTransientAnalysis(
  sheet: SheetDocument,
  options: TransientOptions = {},
): TransientResult {
  const dc0 = solveDcOperatingPoint(sheet);
  const netlist = dc0.netlist;
  const diagnostics: SimDiagnostic[] = [...dc0.diagnostics];

  if (!dc0.ok) {
    return {
      ok: false,
      netlist,
      times: [],
      nodeVoltages: {},
      componentCurrents: {},
      diagnostics,
    };
  }

  const stopTime = Math.max(1e-9, options.stopTime ?? 0.005);
  const steps = Math.max(10, Math.min(2000, Math.round(options.steps ?? 250)));
  const dt = stopTime / steps;

  const N = netlist.nodeCount;
  const { totalBranches, elementBranch } = assignBranches(netlist.elements, N);
  const dim = N + totalBranches;

  const times: number[] = [0];
  const nodeVoltages: Record<number, number[]> = { 0: [0] };
  for (let nid = 1; nid <= N; nid++) {
    nodeVoltages[nid] = [dc0.nodeVoltages[nid] ?? 0];
  }

  const componentCurrents: Record<string, number[]> = {};
  for (const el of netlist.elements) {
    componentCurrents[el.componentId] = [dc0.componentResults[el.componentId]?.current ?? 0];
  }

  // Reactive state tracked across timesteps
  const capPrevV = new Map<NetlistElement, number>();
  const capPrevI = new Map<NetlistElement, number>();
  const indPrevI = new Map<NetlistElement, number>();
  const indPrevV = new Map<NetlistElement, number>();

  for (const el of netlist.elements) {
    if (el.kind === 'capacitor') {
      capPrevV.set(el, (dc0.nodeVoltages[el.n1] ?? 0) - (dc0.nodeVoltages[el.n2] ?? 0));
      capPrevI.set(el, 0);
    } else if (el.kind === 'inductor') {
      indPrevI.set(el, dc0.componentResults[el.componentId]?.current ?? 0);
      indPrevV.set(el, 0);
    }
  }

  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    const useBackwardEuler = step === 1;
    const A = allocRealMatrix(dim);
    const b = Array.from({ length: dim }, () => 0);

    for (let i = 0; i < N; i++) {
      A[i][i] += G_MIN;
    }

    const capGeq = new Map<NetlistElement, number>();
    const capIeq = new Map<NetlistElement, number>();

    for (const el of netlist.elements) {
      switch (el.kind) {
        case 'resistor':
          stampConductanceReal(A, el.n1, el.n2, 1 / el.resistance);
          break;
        case 'capacitor': {
          const vPrev = capPrevV.get(el) ?? 0;
          const iPrev = capPrevI.get(el) ?? 0;
          const geq = useBackwardEuler ? el.capacitance / dt : (2 * el.capacitance) / dt;
          const ieq = useBackwardEuler ? geq * vPrev : geq * vPrev + iPrev;
          capGeq.set(el, geq);
          capIeq.set(el, ieq);
          stampConductanceReal(A, el.n1, el.n2, geq);
          // Companion current source injects ieq into n1 and extracts from n2
          stampCurrentReal(b, el.n1, el.n2, ieq);
          break;
        }
        case 'inductor': {
          const bi = elementBranch.get(el)!;
          const iPrev = indPrevI.get(el) ?? 0;
          const vPrev = indPrevV.get(el) ?? 0;
          const req = useBackwardEuler ? el.inductance / dt : (2 * el.inductance) / dt;
          const veq = useBackwardEuler ? req * iPrev : req * iPrev + vPrev;
          // V_n1 - V_n2 - req * I_L = -veq
          if (el.n1 > 0) {
            A[el.n1 - 1][bi] += 1;
            A[bi][el.n1 - 1] += 1;
          }
          if (el.n2 > 0) {
            A[el.n2 - 1][bi] -= 1;
            A[bi][el.n2 - 1] -= 1;
          }
          A[bi][bi] -= req;
          b[bi] -= veq;
          break;
        }
        case 'vsource': {
          const bi = elementBranch.get(el)!;
          const v = evalSourceValue(el.excitation, t, false);
          stampBranchVoltageReal(A, b, bi, el.nPos, el.nNeg, v);
          break;
        }
        case 'isource': {
          const cur = evalSourceValue(el.excitation, t, false);
          stampCurrentReal(b, el.nPos, el.nNeg, cur);
          break;
        }
        case 'opamp': {
          const bi = elementBranch.get(el)!;
          stampOpAmpReal(A, bi, el.nPlus, el.nMinus, el.nOut, el.gain);
          break;
        }
      }
    }

    const sol = solveLinearReal(A, b);
    if (!sol) {
      diagnostics.push({
        severity: 'error',
        message: `時刻 t = ${t.toExponential(2)} s で過渡解析が収束しませんでした。`,
      });
      return {
        ok: false,
        netlist,
        times,
        nodeVoltages,
        componentCurrents,
        diagnostics,
      };
    }

    times.push(t);
    nodeVoltages[0].push(0);
    const vNow = (nid: number) => (nid > 0 ? sol[nid - 1] : 0);
    for (let nid = 1; nid <= N; nid++) {
      nodeVoltages[nid].push(sol[nid - 1]);
    }

    for (const el of netlist.elements) {
      let cur = 0;
      if (el.kind === 'resistor') {
        cur = (vNow(el.n1) - vNow(el.n2)) / el.resistance;
      } else if (el.kind === 'capacitor') {
        const vNew = vNow(el.n1) - vNow(el.n2);
        const geq = capGeq.get(el) ?? 0;
        const ieq = capIeq.get(el) ?? 0;
        cur = geq * vNew - ieq;
        capPrevV.set(el, vNew);
        capPrevI.set(el, cur);
      } else if (el.kind === 'inductor') {
        cur = sol[elementBranch.get(el)!];
        indPrevI.set(el, cur);
        indPrevV.set(el, vNow(el.n1) - vNow(el.n2));
      } else if (el.kind === 'vsource' || el.kind === 'opamp') {
        cur = sol[elementBranch.get(el)!];
      } else if (el.kind === 'isource') {
        cur = evalSourceValue(el.excitation, t, false);
      }
      componentCurrents[el.componentId].push(cur);
    }
  }

  return {
    ok: true,
    netlist,
    times,
    nodeVoltages,
    componentCurrents,
    diagnostics,
  };
}
