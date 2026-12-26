import { SheetDocument } from '../types';
import {
  CtrlTfState,
  CtrlTfStepCoeffs,
  evalLogicGateModel,
  evalSaturationModel,
  evalTransferFunctionAc,
  evalTransferFunctionDcGain,
  initCtrlTfState,
  prepareCtrlTfStep,
  stampComplexGainBranch,
} from './control';
import { cAbs, cAdd, cArgDeg, Complex, cSub, solveLinearComplex, solveLinearReal } from './linear';
import { extractNetlist } from './netlist';
import { evalBjtModel, evalDiodeModel, evalMosfetModel, evalSaturatingOpAmp } from './nonlinear';
import {
  AcOptions,
  AcResult,
  ComponentDcResult,
  DcResult,
  DcSweepOptions,
  DcSweepResult,
  ExtractedNetlist,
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

function addMatReal(A: number[][], rowNode: number, colNode: number, val: number): void {
  if (rowNode > 0 && colNode > 0) A[rowNode - 1][colNode - 1] += val;
}

function addMatComplex(A: Complex[][], rowNode: number, colNode: number, val: number): void {
  if (rowNode > 0 && colNode > 0) {
    A[rowNode - 1][colNode - 1] = cAdd(A[rowNode - 1][colNode - 1], { re: val, im: 0 });
  }
}

function addRhsReal(b: number[], rowNode: number, val: number): void {
  if (rowNode > 0) b[rowNode - 1] += val;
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

function stampLinearOpAmpReal(
  A: number[][],
  branchIdx: number,
  nPlus: number,
  nMinus: number,
  nOut: number,
  gain: number,
): void {
  if (nOut > 0) {
    A[nOut - 1][branchIdx] += 1;
    A[branchIdx][nOut - 1] += 1;
  }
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
    if (
      el.kind === 'vsource' ||
      el.kind === 'inductor' ||
      el.kind === 'vcvs' ||
      el.kind === 'opamp' ||
      el.kind === 'ctrl_sum' ||
      el.kind === 'ctrl_tf' ||
      el.kind === 'ctrl_sat'
    ) {
      elementBranch.set(el, idx++);
    }
  }
  return { totalBranches: idx - nodeCount, elementBranch };
}

function isNonlinearOpAmp(el: Extract<NetlistElement, { kind: 'opamp' }>): boolean {
  return (
    el.isComparator === true ||
    el.railHigh !== undefined ||
    el.railLow !== undefined ||
    el.nVp !== undefined ||
    el.nVn !== undefined
  );
}

function hasNonlinearElements(elements: NetlistElement[]): boolean {
  return elements.some(
    (el) =>
      el.kind === 'diode' ||
      el.kind === 'mosfet' ||
      el.kind === 'bjt' ||
      el.kind === 'logic_gate' ||
      el.kind === 'ctrl_sat' ||
      (el.kind === 'opamp' && isNonlinearOpAmp(el)),
  );
}

function resolveOpAmpRails(
  el: Extract<NetlistElement, { kind: 'opamp' }>,
  vOf: (nid: number) => number,
): { railLow: number; railHigh: number } {
  const railHigh = el.railHigh ?? (el.nVp !== undefined ? vOf(el.nVp) : 15);
  const railLow = el.railLow ?? (el.nVn !== undefined ? vOf(el.nVn) : el.isComparator ? 0 : -15);
  return { railLow, railHigh };
}

/**
 * Stamp nonlinear device linearized companion models at operating point `x` into (A, b).
 */
function stampNonlinearReal(
  elements: NetlistElement[],
  elementBranch: Map<NetlistElement, number>,
  x: number[],
  A: number[][],
  b: number[],
): void {
  const vOf = (nid: number) => (nid > 0 ? x[nid - 1] : 0);

  for (const el of elements) {
    if (el.kind === 'diode') {
      const vD = vOf(el.nA) - vOf(el.nK);
      const { iD, gD } = evalDiodeModel(vD, el.is, el.n, el.zenerVoltage);
      const iEq = iD - gD * vD;
      stampConductanceReal(A, el.nA, el.nK, gD);
      // Current iD leaves nA and enters nK -> companion current source from nA to nK (nPos=nK, nNeg=nA)
      stampCurrentReal(b, el.nK, el.nA, iEq);
    } else if (el.kind === 'mosfet') {
      const vG = vOf(el.nG);
      const vD = vOf(el.nD);
      const vS = vOf(el.nS);
      const m = evalMosfetModel(el.polarity, vG, vD, vS, el.vth, el.kp, el.lambda);
      // KCL at nD: +iDS = 0; KCL at nS: -iDS = 0
      addMatReal(A, el.nD, el.nG, m.gm);
      addMatReal(A, el.nD, el.nD, m.gds);
      addMatReal(A, el.nD, el.nS, m.gs);
      addMatReal(A, el.nS, el.nG, -m.gm);
      addMatReal(A, el.nS, el.nD, -m.gds);
      addMatReal(A, el.nS, el.nS, -m.gs);
      const iLin = m.gm * vG + m.gds * vD + m.gs * vS;
      const iEq = m.iDS - iLin;
      addRhsReal(b, el.nD, -iEq);
      addRhsReal(b, el.nS, iEq);
    } else if (el.kind === 'bjt') {
      const vB = vOf(el.nB);
      const vC = vOf(el.nC);
      const vE = vOf(el.nE);
      const q = evalBjtModel(el.polarity, vB, vC, vE, el.is, el.betaF, el.betaR);
      addMatReal(A, el.nB, el.nB, q.gBB);
      addMatReal(A, el.nB, el.nC, q.gBC);
      addMatReal(A, el.nB, el.nE, q.gBE);
      addMatReal(A, el.nC, el.nB, q.gCB);
      addMatReal(A, el.nC, el.nC, q.gCC);
      addMatReal(A, el.nC, el.nE, q.gCE);
      addMatReal(A, el.nE, el.nB, q.gEB);
      addMatReal(A, el.nE, el.nC, q.gEC);
      addMatReal(A, el.nE, el.nE, q.gEE);

      const iBLin = q.gBB * vB + q.gBC * vC + q.gBE * vE;
      const iCLin = q.gCB * vB + q.gCC * vC + q.gCE * vE;
      const iELin = q.gEB * vB + q.gEC * vC + q.gEE * vE;
      addRhsReal(b, el.nB, -(q.iB - iBLin));
      addRhsReal(b, el.nC, -(q.iC - iCLin));
      addRhsReal(b, el.nE, -(q.iE - iELin));
    } else if (el.kind === 'opamp' && isNonlinearOpAmp(el)) {
      const bi = elementBranch.get(el)!;
      const vDiff = vOf(el.nPlus) - vOf(el.nMinus);
      const { railLow, railHigh } = resolveOpAmpRails(el, vOf);
      const sat = evalSaturatingOpAmp(vDiff, el.gain, railLow, railHigh);
      // Branch current enters nOut; V_out - gainEff * (V_plus - V_minus) = vOut0 - gainEff * vDiff0
      if (el.nOut > 0) {
        A[el.nOut - 1][bi] += 1;
        A[bi][el.nOut - 1] += 1;
      }
      if (el.nPlus > 0) A[bi][el.nPlus - 1] -= sat.gainEff;
      if (el.nMinus > 0) A[bi][el.nMinus - 1] += sat.gainEff;
      b[bi] += sat.vOut - sat.gainEff * vDiff;
    } else if (el.kind === 'logic_gate') {
      const vA = vOf(el.nA);
      const vB = el.nB !== undefined ? vOf(el.nB) : 0;
      const lg = evalLogicGateModel(el.op, vA, vB, el.vHigh, el.vLow, el.vTh);
      const gOut = 1 / el.rOut;
      addMatReal(A, el.nOut, el.nOut, gOut);
      addMatReal(A, el.nOut, el.nA, -gOut * lg.dvOut_dvA);
      if (el.nB !== undefined) {
        addMatReal(A, el.nOut, el.nB, -gOut * lg.dvOut_dvB);
      }
      addRhsReal(b, el.nOut, gOut * (lg.vOut - lg.dvOut_dvA * vA - lg.dvOut_dvB * vB));
    } else if (el.kind === 'ctrl_sat') {
      const bi = elementBranch.get(el)!;
      const vIn = vOf(el.nIn);
      const sat = evalSaturationModel(vIn, el.satMin, el.satMax);
      if (el.nOut > 0) {
        A[el.nOut - 1][bi] += 1;
        A[bi][el.nOut - 1] += 1;
      }
      if (el.nIn > 0) A[bi][el.nIn - 1] -= sat.slope;
      b[bi] += sat.vOut - sat.slope * vIn;
    }
  }
}

interface NewtonSolveResult {
  sol: number[] | null;
  converged: boolean;
}

/**
 * Solve a general (linear or nonlinear) MNA step via damped Newton-Raphson with Gmin stepping fallback.
 */
function solveMnaNewton(
  netlist: ExtractedNetlist,
  elementBranch: Map<NetlistElement, number>,
  dim: number,
  stampLinearPart: (A: number[][], b: number[], gmin: number) => void,
  initialGuess?: number[],
): NewtonSolveResult {
  const nonlinear = hasNonlinearElements(netlist.elements);
  if (!nonlinear) {
    const A = allocRealMatrix(dim);
    const b = Array.from({ length: dim }, () => 0);
    stampLinearPart(A, b, G_MIN);
    const sol = solveLinearReal(A, b);
    return { sol, converged: sol !== null };
  }

  const N = netlist.nodeCount;
  const runNewtonWithGmin = (
    startX: number[],
    gmin: number,
    maxIter: number,
  ): NewtonSolveResult => {
    const x = [...startX];
    for (let iter = 0; iter < maxIter; iter++) {
      const A = allocRealMatrix(dim);
      const b = Array.from({ length: dim }, () => 0);
      stampLinearPart(A, b, gmin);
      stampNonlinearReal(netlist.elements, elementBranch, x, A, b);

      const nextX = solveLinearReal(A, b);
      if (!nextX) return { sol: null, converged: false };

      let maxNodeDelta = 0;
      for (let i = 0; i < N; i++) {
        const d = Math.abs(nextX[i] - x[i]);
        if (d > maxNodeDelta) maxNodeDelta = d;
      }

      // Limit per-iteration voltage jump on exponential junctions to guarantee smooth convergence
      const stepLimit = 0.65;
      const damp = maxNodeDelta > stepLimit ? stepLimit / maxNodeDelta : 1;
      for (let i = 0; i < dim; i++) {
        x[i] = x[i] + damp * (nextX[i] - x[i]);
      }

      if (maxNodeDelta < 1e-6 && damp === 1) {
        return { sol: x, converged: true };
      }
    }
    return { sol: x, converged: false };
  };

  const x0 = initialGuess ? [...initialGuess] : Array.from({ length: dim }, () => 0);
  const direct = runNewtonWithGmin(x0, G_MIN, 70);
  if (direct.converged && direct.sol) return direct;

  // Fallback: Gmin stepping (homotopy from 1e-3 down to 1e-12)
  let cur = [...x0];
  for (const gStep of [1e-3, 1e-5, 1e-7, 1e-9, G_MIN]) {
    const stage = runNewtonWithGmin(cur, gStep, 50);
    if (!stage.sol) return { sol: null, converged: false };
    cur = stage.sol;
    if (gStep === G_MIN && stage.converged) return stage;
  }
  return { sol: cur, converged: true };
}

function computeComponentDcResults(
  netlist: ExtractedNetlist,
  elementBranch: Map<NetlistElement, number>,
  sol: number[],
  nodeVoltages: Record<number, number>,
  sourceOverride?: { componentId: string; value: number },
): Record<string, ComponentDcResult> {
  const vOf = (nid: number) => nodeVoltages[nid] ?? 0;
  const componentResults: Record<string, ComponentDcResult> = {};

  for (const el of netlist.elements) {
    let voltage = 0;
    let current = 0;
    switch (el.kind) {
      case 'resistor':
        voltage = vOf(el.n1) - vOf(el.n2);
        current = voltage / el.resistance;
        break;
      case 'capacitor':
        voltage = vOf(el.n1) - vOf(el.n2);
        current = 0;
        break;
      case 'inductor':
        voltage = vOf(el.n1) - vOf(el.n2);
        current = sol[elementBranch.get(el)!];
        break;
      case 'vsource':
        voltage = vOf(el.nPos) - vOf(el.nNeg);
        current = sol[elementBranch.get(el)!];
        break;
      case 'isource':
        voltage = vOf(el.nPos) - vOf(el.nNeg);
        current =
          sourceOverride && sourceOverride.componentId === el.componentId
            ? sourceOverride.value
            : evalSourceValue(el.excitation, 0, true);
        break;
      case 'opamp':
        voltage = vOf(el.nOut);
        current = sol[elementBranch.get(el)!];
        break;
      case 'diode': {
        voltage = vOf(el.nA) - vOf(el.nK);
        current = evalDiodeModel(voltage, el.is, el.n, el.zenerVoltage).iD;
        break;
      }
      case 'mosfet': {
        const vG = vOf(el.nG);
        const vD = vOf(el.nD);
        const vS = vOf(el.nS);
        voltage = vD - vS;
        current = evalMosfetModel(el.polarity, vG, vD, vS, el.vth, el.kp, el.lambda).iDS;
        break;
      }
      case 'bjt': {
        const vB = vOf(el.nB);
        const vC = vOf(el.nC);
        const vE = vOf(el.nE);
        voltage = vC - vE;
        current = evalBjtModel(el.polarity, vB, vC, vE, el.is, el.betaF, el.betaR).iC;
        break;
      }
      case 'logic_gate': {
        const vA = vOf(el.nA);
        const vB = el.nB !== undefined ? vOf(el.nB) : 0;
        const lg = evalLogicGateModel(el.op, vA, vB, el.vHigh, el.vLow, el.vTh);
        voltage = vOf(el.nOut);
        current = (lg.vOut - voltage) / el.rOut;
        break;
      }
      case 'ctrl_sum':
      case 'ctrl_tf':
      case 'ctrl_sat': {
        voltage = vOf(el.nOut);
        current = sol[elementBranch.get(el)!];
        break;
      }
    }
    componentResults[el.componentId] = {
      componentId: el.componentId,
      refDes: el.refDes,
      voltage,
      current,
      power: voltage * current,
    };
  }
  return componentResults;
}

function solveDcRaw(
  netlist: ExtractedNetlist,
  sourceOverride?: { componentId: string; value: number },
  initialGuess?: number[],
): { sol: number[] | null; elementBranch: Map<NetlistElement, number>; converged: boolean } {
  const N = netlist.nodeCount;
  const { totalBranches, elementBranch } = assignBranches(netlist.elements, N);
  const dim = N + totalBranches;

  const stampLinear = (A: number[][], b: number[], gmin: number) => {
    for (let i = 0; i < N; i++) A[i][i] += gmin;
    for (const el of netlist.elements) {
      switch (el.kind) {
        case 'resistor':
          stampConductanceReal(A, el.n1, el.n2, 1 / el.resistance);
          break;
        case 'capacitor':
          stampConductanceReal(A, el.n1, el.n2, gmin);
          break;
        case 'inductor': {
          const bi = elementBranch.get(el)!;
          stampBranchVoltageReal(A, b, bi, el.n1, el.n2, 0);
          break;
        }
        case 'vsource': {
          const bi = elementBranch.get(el)!;
          const v =
            sourceOverride && sourceOverride.componentId === el.componentId
              ? sourceOverride.value
              : evalSourceValue(el.excitation, 0, true);
          stampBranchVoltageReal(A, b, bi, el.nPos, el.nNeg, v);
          break;
        }
        case 'isource': {
          const cur =
            sourceOverride && sourceOverride.componentId === el.componentId
              ? sourceOverride.value
              : evalSourceValue(el.excitation, 0, true);
          stampCurrentReal(b, el.nPos, el.nNeg, cur);
          break;
        }
        case 'vcvs': {
          const bi = elementBranch.get(el)!;
          if (el.nPos > 0) {
            A[el.nPos - 1][bi] += 1;
            A[bi][el.nPos - 1] += 1;
          }
          if (el.nNeg > 0) {
            A[el.nNeg - 1][bi] -= 1;
            A[bi][el.nNeg - 1] -= 1;
          }
          if (el.nCtrlPos > 0) A[bi][el.nCtrlPos - 1] -= el.gain;
          if (el.nCtrlNeg > 0) A[bi][el.nCtrlNeg - 1] += el.gain;
          break;
        }
        case 'vccs': {
          addMatReal(A, el.nPos, el.nCtrlPos, el.gm);
          addMatReal(A, el.nPos, el.nCtrlNeg, -el.gm);
          addMatReal(A, el.nNeg, el.nCtrlPos, -el.gm);
          addMatReal(A, el.nNeg, el.nCtrlNeg, el.gm);
          break;
        }
        case 'opamp': {
          if (!isNonlinearOpAmp(el)) {
            const bi = elementBranch.get(el)!;
            stampLinearOpAmpReal(A, bi, el.nPlus, el.nMinus, el.nOut, el.gain);
          }
          break;
        }
        case 'ctrl_sum': {
          const bi = elementBranch.get(el)!;
          if (el.nOut > 0) {
            A[el.nOut - 1][bi] += 1;
            A[bi][el.nOut - 1] += 1;
          }
          for (const inp of el.inputs) {
            if (inp.node > 0) A[bi][inp.node - 1] -= inp.sign;
          }
          break;
        }
        case 'ctrl_tf': {
          const bi = elementBranch.get(el)!;
          const dcGain = evalTransferFunctionDcGain(el.tf);
          if (el.nOut > 0) {
            A[el.nOut - 1][bi] += 1;
            A[bi][el.nOut - 1] += 1;
          }
          if (el.nIn > 0) A[bi][el.nIn - 1] -= dcGain;
          break;
        }
      }
    }
  };

  const res = solveMnaNewton(netlist, elementBranch, dim, stampLinear, initialGuess);
  return { sol: res.sol, elementBranch, converged: res.converged };
}

/**
 * Solve the DC operating point of a linear or nonlinear schematic using MNA + Newton-Raphson.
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

  const { sol, elementBranch } = solveDcRaw(netlist);
  if (!sol) {
    diagnostics.push({
      severity: 'error',
      message:
        '回路方程式が収束しませんでした（電圧源の短絡・インダクタループ・未接続ノードを確認してください）。',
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
  for (let i = 1; i <= netlist.nodeCount; i++) {
    nodeVoltages[i] = sol[i - 1];
  }
  const wireVoltages: Record<string, number> = {};
  for (const [wireId, nid] of netlist.wireToNode.entries()) {
    wireVoltages[wireId] = nodeVoltages[nid] ?? 0;
  }
  const componentResults = computeComponentDcResults(netlist, elementBranch, sol, nodeVoltages);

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
 * Sweep a voltage/current source or source-mode PORT across a DC range and compute VTC / I-V curves.
 */
export function solveDcSweep(sheet: SheetDocument, options: DcSweepOptions = {}): DcSweepResult {
  const netlist = extractNetlist(sheet);
  const diagnostics: SimDiagnostic[] = [...netlist.diagnostics];

  const sweepableSources = netlist.elements.filter(
    (el): el is Extract<NetlistElement, { kind: 'vsource' | 'isource' }> =>
      (el.kind === 'vsource' && !el.isAmmeter) || el.kind === 'isource',
  );
  const target =
    (options.sourceId
      ? sweepableSources.find((el) => el.componentId === options.sourceId)
      : undefined) ?? sweepableSources[0];

  if (!netlist.hasGround || !target) {
    if (!target) {
      diagnostics.push({
        severity: 'error',
        message: 'DC スイープ対象の電源（または仮想入力源モードの PORT）が見つかりません。',
      });
    }
    return {
      ok: false,
      netlist,
      sourceId: options.sourceId ?? '',
      sourceLabel: '',
      sourceUnit: 'V',
      sweepValues: [],
      nodeVoltages: {},
      componentCurrents: {},
      diagnostics,
    };
  }

  const startValue = options.startValue ?? 0;
  const stopValue = options.stopValue ?? 5;
  const steps = Math.max(2, Math.min(2000, Math.round(options.steps ?? 400)));

  const sweepValues: number[] = [];
  const nodeVoltages: Record<number, number[]> = { 0: [] };
  for (let nid = 1; nid <= netlist.nodeCount; nid++) nodeVoltages[nid] = [];
  const componentCurrents: Record<string, number[]> = {};
  for (const el of netlist.elements) componentCurrents[el.componentId] = [];

  let prevSol: number[] | undefined;

  for (let i = 0; i <= steps; i++) {
    const val = startValue + ((stopValue - startValue) * i) / steps;
    const { sol, elementBranch } = solveDcRaw(
      netlist,
      { componentId: target.componentId, value: val },
      prevSol,
    );
    if (!sol) {
      diagnostics.push({
        severity: 'error',
        message: `スイープ値 ${val.toFixed(3)} で収束しませんでした。`,
      });
      return {
        ok: false,
        netlist,
        sourceId: target.componentId,
        sourceLabel: target.refDes,
        sourceUnit: target.kind === 'isource' ? 'A' : 'V',
        sweepValues,
        nodeVoltages,
        componentCurrents,
        diagnostics,
      };
    }

    prevSol = sol;
    sweepValues.push(val);
    const nv: Record<number, number> = { 0: 0 };
    nodeVoltages[0].push(0);
    for (let nid = 1; nid <= netlist.nodeCount; nid++) {
      nv[nid] = sol[nid - 1];
      nodeVoltages[nid].push(sol[nid - 1]);
    }
    const compRes = computeComponentDcResults(netlist, elementBranch, sol, nv, {
      componentId: target.componentId,
      value: val,
    });
    for (const el of netlist.elements) {
      componentCurrents[el.componentId].push(compRes[el.componentId]?.current ?? 0);
    }
  }

  return {
    ok: true,
    netlist,
    sourceId: target.componentId,
    sourceLabel: target.refDes,
    sourceUnit: target.kind === 'isource' ? 'A' : 'V',
    sweepValues,
    nodeVoltages,
    componentCurrents,
    diagnostics,
  };
}

/**
 * Solve AC small-signal frequency response (linearizing nonlinear semiconductors at the DC operating point).
 */
export function solveAcAnalysis(sheet: SheetDocument, options: AcOptions = {}): AcResult {
  const netlist = extractNetlist(sheet);
  const diagnostics: SimDiagnostic[] = [...netlist.diagnostics];

  const startHz = Math.max(1e-3, options.startHz ?? 10);
  const stopHz = Math.max(startHz * (1 + 1e-6), options.stopHz ?? 1_000_000);
  const pointsPerDecade = Math.max(2, Math.round(options.pointsPerDecade ?? 120));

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

  // If nonlinear elements exist, solve the DC operating point first so we can linearize them!
  let dcSol: number[] | null = null;
  if (hasNonlinearElements(netlist.elements)) {
    const dcOp = solveDcRaw(netlist);
    if (!dcOp.sol) {
      diagnostics.push({
        severity: 'error',
        message: 'AC 小信号解析の前提となる DC 動作点が収束しませんでした。',
      });
      return { ok: false, netlist, frequencies: [], nodeMagDb: {}, nodePhaseDeg: {}, diagnostics };
    }
    dcSol = dcOp.sol;
  }
  const dcV = (nid: number) => (nid > 0 && dcSol ? dcSol[nid - 1] : 0);

  // Build sorted log-spaced frequency list + extra exact frequencies
  const decades = Math.log10(stopHz / startHz);
  const minPts =
    options.minTotalPoints !== undefined ? Math.max(2, Math.round(options.minTotalPoints)) : 2;
  const totalPts = Math.max(
    2,
    Math.min(2000, Math.max(Math.round(decades * pointsPerDecade), minPts)),
  );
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
  const frequencies: number[] = [];
  for (const f of freqList) {
    if (frequencies.length === 0 || Math.abs(f - frequencies[frequencies.length - 1]) > f * 1e-9) {
      frequencies.push(f);
    }
  }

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
        case 'vcvs': {
          const bi = elementBranch.get(el)!;
          if (el.nPos > 0) {
            A[el.nPos - 1][bi] = cAdd(A[el.nPos - 1][bi], { re: 1, im: 0 });
            A[bi][el.nPos - 1] = cAdd(A[bi][el.nPos - 1], { re: 1, im: 0 });
          }
          if (el.nNeg > 0) {
            A[el.nNeg - 1][bi] = cSub(A[el.nNeg - 1][bi], { re: 1, im: 0 });
            A[bi][el.nNeg - 1] = cSub(A[bi][el.nNeg - 1], { re: 1, im: 0 });
          }
          if (el.nCtrlPos > 0) {
            A[bi][el.nCtrlPos - 1] = cSub(A[bi][el.nCtrlPos - 1], { re: el.gain, im: 0 });
          }
          if (el.nCtrlNeg > 0) {
            A[bi][el.nCtrlNeg - 1] = cAdd(A[bi][el.nCtrlNeg - 1], { re: el.gain, im: 0 });
          }
          break;
        }
        case 'vccs': {
          addMatComplex(A, el.nPos, el.nCtrlPos, el.gm);
          addMatComplex(A, el.nPos, el.nCtrlNeg, -el.gm);
          addMatComplex(A, el.nNeg, el.nCtrlPos, -el.gm);
          addMatComplex(A, el.nNeg, el.nCtrlNeg, el.gm);
          break;
        }
        case 'opamp': {
          const bi = elementBranch.get(el)!;
          let gEff = el.gain;
          if (isNonlinearOpAmp(el)) {
            const { railLow, railHigh } = resolveOpAmpRails(el, dcV);
            gEff = evalSaturatingOpAmp(
              dcV(el.nPlus) - dcV(el.nMinus),
              el.gain,
              railLow,
              railHigh,
            ).gainEff;
          }
          if (el.nOut > 0) {
            A[el.nOut - 1][bi] = cAdd(A[el.nOut - 1][bi], { re: 1, im: 0 });
            A[bi][el.nOut - 1] = cAdd(A[bi][el.nOut - 1], { re: 1, im: 0 });
          }
          if (el.nPlus > 0) A[bi][el.nPlus - 1] = cSub(A[bi][el.nPlus - 1], { re: gEff, im: 0 });
          if (el.nMinus > 0) A[bi][el.nMinus - 1] = cAdd(A[bi][el.nMinus - 1], { re: gEff, im: 0 });
          break;
        }
        case 'diode': {
          const vD = dcV(el.nA) - dcV(el.nK);
          const { gD } = evalDiodeModel(vD, el.is, el.n, el.zenerVoltage);
          stampAdmittanceComplex(A, el.nA, el.nK, { re: gD, im: 0 });
          break;
        }
        case 'mosfet': {
          const m = evalMosfetModel(
            el.polarity,
            dcV(el.nG),
            dcV(el.nD),
            dcV(el.nS),
            el.vth,
            el.kp,
            el.lambda,
          );
          addMatComplex(A, el.nD, el.nG, m.gm);
          addMatComplex(A, el.nD, el.nD, m.gds);
          addMatComplex(A, el.nD, el.nS, m.gs);
          addMatComplex(A, el.nS, el.nG, -m.gm);
          addMatComplex(A, el.nS, el.nD, -m.gds);
          addMatComplex(A, el.nS, el.nS, -m.gs);
          break;
        }
        case 'bjt': {
          const q = evalBjtModel(
            el.polarity,
            dcV(el.nB),
            dcV(el.nC),
            dcV(el.nE),
            el.is,
            el.betaF,
            el.betaR,
          );
          addMatComplex(A, el.nB, el.nB, q.gBB);
          addMatComplex(A, el.nB, el.nC, q.gBC);
          addMatComplex(A, el.nB, el.nE, q.gBE);
          addMatComplex(A, el.nC, el.nB, q.gCB);
          addMatComplex(A, el.nC, el.nC, q.gCC);
          addMatComplex(A, el.nC, el.nE, q.gCE);
          addMatComplex(A, el.nE, el.nB, q.gEB);
          addMatComplex(A, el.nE, el.nC, q.gEC);
          addMatComplex(A, el.nE, el.nE, q.gEE);
          break;
        }
        case 'logic_gate': {
          const vA = dcV(el.nA);
          const vB = el.nB !== undefined ? dcV(el.nB) : 0;
          const lg = evalLogicGateModel(el.op, vA, vB, el.vHigh, el.vLow, el.vTh);
          const gOut = 1 / el.rOut;
          addMatComplex(A, el.nOut, el.nOut, gOut);
          addMatComplex(A, el.nOut, el.nA, -gOut * lg.dvOut_dvA);
          if (el.nB !== undefined) {
            addMatComplex(A, el.nOut, el.nB, -gOut * lg.dvOut_dvB);
          }
          break;
        }
        case 'ctrl_sum': {
          const bi = elementBranch.get(el)!;
          if (el.nOut > 0) {
            A[el.nOut - 1][bi] = cAdd(A[el.nOut - 1][bi], { re: 1, im: 0 });
            A[bi][el.nOut - 1] = cAdd(A[bi][el.nOut - 1], { re: 1, im: 0 });
          }
          for (const inp of el.inputs) {
            if (inp.node > 0) {
              A[bi][inp.node - 1] = cSub(A[bi][inp.node - 1], { re: inp.sign, im: 0 });
            }
          }
          break;
        }
        case 'ctrl_tf': {
          const bi = elementBranch.get(el)!;
          const h = evalTransferFunctionAc(el.tf, omega);
          stampComplexGainBranch(A, bi, el.nIn, el.nOut, h);
          break;
        }
        case 'ctrl_sat': {
          const bi = elementBranch.get(el)!;
          const slope = evalSaturationModel(dcV(el.nIn), el.satMin, el.satMax).slope;
          stampComplexGainBranch(A, bi, el.nIn, el.nOut, { re: slope, im: 0 });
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
 * Solve time-domain transient analysis (supports both linear and nonlinear circuits via Newton-Raphson).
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

  const stopTime = Math.max(1e-12, options.stopTime ?? 0.005);
  const steps = Math.max(10, Math.min(10000, Math.round(options.steps ?? 1600)));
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

  // Initial Newton guess from DC operating point
  let prevSol: number[] = Array.from({ length: dim }, () => 0);
  for (let nid = 1; nid <= N; nid++) prevSol[nid - 1] = dc0.nodeVoltages[nid] ?? 0;

  const capPrevV = new Map<NetlistElement, number>();
  const capPrevI = new Map<NetlistElement, number>();
  const indPrevI = new Map<NetlistElement, number>();
  const indPrevV = new Map<NetlistElement, number>();
  const ctrlTfStates = new Map<NetlistElement, CtrlTfState>();

  for (const el of netlist.elements) {
    if (el.kind === 'capacitor') {
      capPrevV.set(el, (dc0.nodeVoltages[el.n1] ?? 0) - (dc0.nodeVoltages[el.n2] ?? 0));
      capPrevI.set(el, 0);
    } else if (el.kind === 'inductor') {
      indPrevI.set(el, dc0.componentResults[el.componentId]?.current ?? 0);
      indPrevV.set(el, 0);
    } else if (el.kind === 'ctrl_tf') {
      ctrlTfStates.set(
        el,
        initCtrlTfState(el.tf, dc0.nodeVoltages[el.nIn] ?? 0, dc0.nodeVoltages[el.nOut] ?? 0),
      );
    }
  }

  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    const useBackwardEuler = step === 1;
    const capGeq = new Map<NetlistElement, number>();
    const capIeq = new Map<NetlistElement, number>();
    const ctrlTfStepMap = new Map<NetlistElement, CtrlTfStepCoeffs>();

    for (const el of netlist.elements) {
      if (el.kind === 'capacitor') {
        const vPrev = capPrevV.get(el) ?? 0;
        const iPrev = capPrevI.get(el) ?? 0;
        const geq = useBackwardEuler ? el.capacitance / dt : (2 * el.capacitance) / dt;
        const ieq = useBackwardEuler ? geq * vPrev : geq * vPrev + iPrev;
        capGeq.set(el, geq);
        capIeq.set(el, ieq);
      } else if (el.kind === 'ctrl_tf') {
        const st = ctrlTfStates.get(el) ?? { x1: 0, x2: 0, uPrev: 0 };
        ctrlTfStepMap.set(el, prepareCtrlTfStep(el.tf, st, dt, useBackwardEuler));
      }
    }

    const stampLinear = (A: number[][], b: number[], gmin: number) => {
      for (let i = 0; i < N; i++) A[i][i] += gmin;
      for (const el of netlist.elements) {
        switch (el.kind) {
          case 'resistor':
            stampConductanceReal(A, el.n1, el.n2, 1 / el.resistance);
            break;
          case 'capacitor': {
            const geq = capGeq.get(el) ?? 0;
            const ieq = capIeq.get(el) ?? 0;
            stampConductanceReal(A, el.n1, el.n2, geq);
            stampCurrentReal(b, el.n1, el.n2, ieq);
            break;
          }
          case 'inductor': {
            const bi = elementBranch.get(el)!;
            const iPrev = indPrevI.get(el) ?? 0;
            const vPrev = indPrevV.get(el) ?? 0;
            const req = useBackwardEuler ? el.inductance / dt : (2 * el.inductance) / dt;
            const veq = useBackwardEuler ? req * iPrev : req * iPrev + vPrev;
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
          case 'vcvs': {
            const bi = elementBranch.get(el)!;
            if (el.nPos > 0) {
              A[el.nPos - 1][bi] += 1;
              A[bi][el.nPos - 1] += 1;
            }
            if (el.nNeg > 0) {
              A[el.nNeg - 1][bi] -= 1;
              A[bi][el.nNeg - 1] -= 1;
            }
            if (el.nCtrlPos > 0) A[bi][el.nCtrlPos - 1] -= el.gain;
            if (el.nCtrlNeg > 0) A[bi][el.nCtrlNeg - 1] += el.gain;
            break;
          }
          case 'vccs': {
            addMatReal(A, el.nPos, el.nCtrlPos, el.gm);
            addMatReal(A, el.nPos, el.nCtrlNeg, -el.gm);
            addMatReal(A, el.nNeg, el.nCtrlPos, -el.gm);
            addMatReal(A, el.nNeg, el.nCtrlNeg, el.gm);
            break;
          }
          case 'opamp': {
            if (!isNonlinearOpAmp(el)) {
              const bi = elementBranch.get(el)!;
              stampLinearOpAmpReal(A, bi, el.nPlus, el.nMinus, el.nOut, el.gain);
            }
            break;
          }
          case 'ctrl_sum': {
            const bi = elementBranch.get(el)!;
            if (el.nOut > 0) {
              A[el.nOut - 1][bi] += 1;
              A[bi][el.nOut - 1] += 1;
            }
            for (const inp of el.inputs) {
              if (inp.node > 0) A[bi][inp.node - 1] -= inp.sign;
            }
            break;
          }
          case 'ctrl_tf': {
            const bi = elementBranch.get(el)!;
            const coeffs = ctrlTfStepMap.get(el)!;
            if (el.nOut > 0) {
              A[el.nOut - 1][bi] += 1;
              A[bi][el.nOut - 1] += 1;
            }
            if (el.nIn > 0) A[bi][el.nIn - 1] -= coeffs.gainU;
            b[bi] += coeffs.rhsConst;
            break;
          }
        }
      }
    };

    const { sol } = solveMnaNewton(netlist, elementBranch, dim, stampLinear, prevSol);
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

    prevSol = sol;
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
      } else if (el.kind === 'diode') {
        cur = evalDiodeModel(vNow(el.nA) - vNow(el.nK), el.is, el.n, el.zenerVoltage).iD;
      } else if (el.kind === 'mosfet') {
        cur = evalMosfetModel(
          el.polarity,
          vNow(el.nG),
          vNow(el.nD),
          vNow(el.nS),
          el.vth,
          el.kp,
          el.lambda,
        ).iDS;
      } else if (el.kind === 'bjt') {
        cur = evalBjtModel(
          el.polarity,
          vNow(el.nB),
          vNow(el.nC),
          vNow(el.nE),
          el.is,
          el.betaF,
          el.betaR,
        ).iC;
      } else if (el.kind === 'logic_gate') {
        const vA = vNow(el.nA);
        const vB = el.nB !== undefined ? vNow(el.nB) : 0;
        const lg = evalLogicGateModel(el.op, vA, vB, el.vHigh, el.vLow, el.vTh);
        cur = (lg.vOut - vNow(el.nOut)) / el.rOut;
      } else if (el.kind === 'ctrl_tf') {
        const coeffs = ctrlTfStepMap.get(el);
        if (coeffs) ctrlTfStates.set(el, coeffs.nextState(vNow(el.nIn)));
        cur = sol[elementBranch.get(el)!];
      } else if (el.kind === 'ctrl_sum' || el.kind === 'ctrl_sat') {
        cur = sol[elementBranch.get(el)!];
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
