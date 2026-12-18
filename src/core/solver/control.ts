import { cAdd, cDiv, Complex, cSub } from './linear';

export type LogicGateOp = 'AND' | 'OR' | 'NOT' | 'NAND' | 'NOR' | 'XOR' | 'XNOR' | 'BUF';

/** Rational transfer function H(s) = N(s) / D(s) in descending powers of s: [a_n, ..., a_1, a_0] */
export interface TransferFunction {
  num: number[];
  den: number[];
}

export interface LogicGateEval {
  vOut: number;
  dvOut_dvA: number;
  dvOut_dvB: number;
}

export interface SaturationEval {
  vOut: number;
  slope: number;
}

export interface CtrlTfState {
  x1: number;
  x2: number;
  uPrev: number;
}

export interface CtrlTfStepCoeffs {
  gainU: number;
  rhsConst: number;
  nextState: (uNew: number) => CtrlTfState;
}

const LOGIC_DV = 0.08;

function sigmoidWithDeriv(x: number): { s: number; ds: number } {
  const clamped = Math.max(-35, Math.min(35, x));
  const t = Math.tanh(clamped);
  const s = 0.5 * (1 + t);
  const ds = 0.5 * (1 - t * t);
  return { s, ds };
}

/**
 * Smooth, differentiable analog-digital gate transfer model (exact truth table at logic rails,
 * smooth transition around vTh for reliable Newton-Raphson convergence and realistic VTC).
 */
export function evalLogicGateModel(
  op: LogicGateOp,
  vA: number,
  vB: number,
  vHigh: number,
  vLow: number,
  vTh: number,
): LogicGateEval {
  const sa = sigmoidWithDeriv((vA - vTh) / LOGIC_DV);
  const sb = sigmoidWithDeriv((vB - vTh) / LOGIC_DV);
  const dsaDvA = sa.ds / LOGIC_DV;
  const dsbDvB = sb.ds / LOGIC_DV;

  let f = 0;
  let dfDsa = 0;
  let dfDsb = 0;

  switch (op) {
    case 'BUF':
      f = sa.s;
      dfDsa = 1;
      break;
    case 'NOT':
      f = 1 - sa.s;
      dfDsa = -1;
      break;
    case 'AND':
      f = sa.s * sb.s;
      dfDsa = sb.s;
      dfDsb = sa.s;
      break;
    case 'NAND':
      f = 1 - sa.s * sb.s;
      dfDsa = -sb.s;
      dfDsb = -sa.s;
      break;
    case 'OR':
      f = sa.s + sb.s - sa.s * sb.s;
      dfDsa = 1 - sb.s;
      dfDsb = 1 - sa.s;
      break;
    case 'NOR':
      f = (1 - sa.s) * (1 - sb.s);
      dfDsa = -(1 - sb.s);
      dfDsb = -(1 - sa.s);
      break;
    case 'XOR':
      f = sa.s + sb.s - 2 * sa.s * sb.s;
      dfDsa = 1 - 2 * sb.s;
      dfDsb = 1 - 2 * sa.s;
      break;
    case 'XNOR':
      f = 1 - (sa.s + sb.s - 2 * sa.s * sb.s);
      dfDsa = -(1 - 2 * sb.s);
      dfDsb = -(1 - 2 * sa.s);
      break;
  }

  const span = vHigh - vLow;
  return {
    vOut: vLow + span * f,
    dvOut_dvA: span * dfDsa * dsaDvA,
    dvOut_dvB: span * dfDsb * dsbDvB,
  };
}

function safeSoftplus(z: number): { val: number; deriv: number } {
  if (z > 30) return { val: z, deriv: 1 };
  if (z < -30) return { val: 0, deriv: 0 };
  const ez = Math.exp(z);
  return { val: Math.log(1 + ez), deriv: ez / (1 + ez) };
}

/**
 * Smooth overflow-safe saturation clamp [satMin, satMax] with exact unity slope inside the linear band.
 */
export function evalSaturationModel(vIn: number, satMin: number, satMax: number): SaturationEval {
  const lo = Math.min(satMin, satMax);
  const hi = Math.max(satMin, satMax);
  const span = Math.max(1e-3, hi - lo);
  const delta = span * 0.008;

  const upper = safeSoftplus((vIn - hi) / delta);
  const lower = safeSoftplus((lo - vIn) / delta);

  const vOut = vIn - delta * upper.val + delta * lower.val;
  const slope = Math.max(1e-6, 1 - upper.deriv - lower.deriv);
  return { vOut, slope };
}

/** Trim leading near-zero coefficients of a descending-power polynomial */
function trimPoly(coeffs: number[]): number[] {
  let start = 0;
  while (start < coeffs.length - 1 && Math.abs(coeffs[start]) < 1e-15) {
    start++;
  }
  return coeffs.slice(start);
}

/** Parse a polynomial in `s` up to degree 2 (e.g. "s^2 + 4s + 100", "0.01s + 1", "2s + 10", "5") */
function parsePolyInS(raw: string): number[] | null {
  let s = raw
    .trim()
    .replace(/\u2212/g, '-')
    .replace(/\s+/g, '')
    .replace(/\\cdot/g, '*')
    .replace(/\*/g, '');

  // Strip balanced outer parens
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      if (depth === 0) {
        wrapsAll = false;
        break;
      }
    }
    if (!wrapsAll) break;
    s = s.slice(1, -1);
  }
  if (!s) return null;

  // Handle simple product of two linear factors: `(s+a)(s+b)`
  const prodMatch = s.match(/^\(([^()]+)\)\(([^()]+)\)$/);
  if (prodMatch) {
    const p1 = parsePolyInS(prodMatch[1]);
    const p2 = parsePolyInS(prodMatch[2]);
    if (p1 && p2 && p1.length - 1 + (p2.length - 1) <= 2) {
      const res = Array.from({ length: p1.length + p2.length - 1 }, () => 0);
      for (let i = 0; i < p1.length; i++) {
        for (let j = 0; j < p2.length; j++) {
          res[i + j] += p1[i] * p2[j];
        }
      }
      return trimPoly(res);
    }
  }

  // Split into signed additive terms (respecting scientific notation like 1e-3)
  const terms: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const prev = i > 0 ? s[i - 1] : '';
    if ((ch === '+' || ch === '-') && i > 0 && prev !== 'e' && prev !== 'E' && prev !== '^') {
      if (cur) terms.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) terms.push(cur);

  let c2 = 0;
  let c1 = 0;
  let c0 = 0;

  for (const term of terms) {
    const t = term.replace(/^\+/, '');
    if (!t) continue;

    // s^2 term
    const m2 = t.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)?(?:[eE][+-]?\d+)?)?s\^\{?2\}?$/i);
    if (m2) {
      const coefRaw = m2[1] ?? '';
      const coef = coefRaw === '' || coefRaw === '+' ? 1 : coefRaw === '-' ? -1 : Number(coefRaw);
      if (!Number.isFinite(coef)) return null;
      c2 += coef;
      continue;
    }

    // s^1 term
    const m1 = t.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)?(?:[eE][+-]?\d+)?)?s(?:\^\{?1\}?)?$/i);
    if (m1) {
      const coefRaw = m1[1] ?? '';
      const coef = coefRaw === '' || coefRaw === '+' ? 1 : coefRaw === '-' ? -1 : Number(coefRaw);
      if (!Number.isFinite(coef)) return null;
      c1 += coef;
      continue;
    }

    // Constant term
    const num = Number(t);
    if (!Number.isFinite(num)) return null;
    c0 += num;
  }

  return trimPoly([c2, c1, c0]);
}

/** Parse comma/space-separated coefficient list like "2, 10" or "1, 4, 100" */
export function parseCoeffList(raw: string | undefined): number[] | null {
  if (!raw || !raw.trim()) return null;
  const parts = raw
    .trim()
    .split(/[,\s]+/)
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isFinite(n));
  return parts.length > 0 ? trimPoly(parts) : null;
}

/**
 * Parse a control transfer function expression into rational polynomial form H(s) = N(s) / D(s).
 * Supports plain gains, `1/(0.01s+1)`, `100/(s^2 + 4s + 100)`, `\frac{2s + 10}{s}`, and PI `2 + 10/s`.
 */
export function parseTransferFunction(raw: string | undefined): TransferFunction | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^\$|\$$/g, '')
    .trim();
  if (!cleaned) return null;

  // 1. LaTeX `\frac{num}{den}`
  const fracMatch = cleaned.match(/^\\d?frac\s*\{([\s\S]+?)\}\s*\{([\s\S]+?)\}$/);
  if (fracMatch) {
    const num = parsePolyInS(fracMatch[1]);
    const den = parsePolyInS(fracMatch[2]);
    if (num && den && den.some((c) => Math.abs(c) > 1e-15)) {
      return { num, den };
    }
    return null;
  }

  // 2. PI sum form: `Kp + Ki/s` or `Ki/s + Kp`
  const piMatch = cleaned
    .replace(/\s+/g, '')
    .match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([+-](?:\d+(?:\.\d+)?|\.\d+))\/s$/i);
  if (piMatch) {
    const kp = Number(piMatch[1]);
    const ki = Number(piMatch[2]);
    if (Number.isFinite(kp) && Number.isFinite(ki)) {
      return { num: trimPoly([kp, ki]), den: [1, 0] };
    }
  }

  // 3. Top-level rational division `N / D`
  let depth = 0;
  let slashIdx = -1;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '(' || ch === '{') depth++;
    else if (ch === ')' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === '/' && depth === 0) {
      slashIdx = i;
      break;
    }
  }
  if (slashIdx !== -1) {
    const num = parsePolyInS(cleaned.slice(0, slashIdx));
    const den = parsePolyInS(cleaned.slice(slashIdx + 1));
    if (num && den && den.some((c) => Math.abs(c) > 1e-15)) {
      return { num, den };
    }
    return null;
  }

  // 4. Plain polynomial / constant gain (only proper degree 0 accepted as pure gain)
  const poly = parsePolyInS(cleaned);
  if (poly && poly.length === 1) {
    return { num: poly, den: [1] };
  }

  return null;
}

/** Normalize a transfer function into canonical order <= 2 with monic denominator */
function normalizeTf(tf: TransferFunction): {
  order: 0 | 1 | 2;
  b2: number;
  b1: number;
  b0: number;
  a1: number;
  a0: number;
} {
  const den = trimPoly(tf.den);
  const num = trimPoly(tf.num);
  const degD = Math.min(2, den.length - 1) as 0 | 1 | 2;
  const lead = Math.abs(den[0]) > 1e-15 ? den[0] : 1;

  const getCoeff = (arr: number[], pow: number): number => {
    const idx = arr.length - 1 - pow;
    return idx >= 0 && idx < arr.length ? arr[idx] / lead : 0;
  };

  if (degD === 0) {
    return { order: 0, b2: 0, b1: 0, b0: getCoeff(num, 0), a1: 0, a0: 1 };
  }
  if (degD === 1) {
    return {
      order: 1,
      b2: 0,
      b1: getCoeff(num, 1),
      b0: getCoeff(num, 0),
      a1: 1,
      a0: getCoeff(den, 0),
    };
  }
  return {
    order: 2,
    b2: getCoeff(num, 2),
    b1: getCoeff(num, 1),
    b0: getCoeff(num, 0),
    a1: getCoeff(den, 1),
    a0: getCoeff(den, 0),
  };
}

/** Evaluate steady-state DC gain H(0); regularizes pure integrator poles (a0 = 0) with eps = 1e-6 */
export function evalTransferFunctionDcGain(tf: TransferFunction): number {
  const n = normalizeTf(tf);
  if (n.order === 0) return n.b0;
  const denom0 = Math.abs(n.a0) > 1e-12 ? n.a0 : 1e-6;
  return n.b0 / denom0;
}

/** Evaluate exact complex frequency response H(j*omega) */
export function evalTransferFunctionAc(tf: TransferFunction, omega: number): Complex {
  const n = normalizeTf(tf);
  if (n.order === 0) return { re: n.b0, im: 0 };
  if (n.order === 1) {
    const num: Complex = { re: n.b0, im: n.b1 * omega };
    const den: Complex = { re: n.a0, im: omega };
    return cDiv(num, den);
  }
  const w2 = omega * omega;
  const num: Complex = { re: n.b0 - n.b2 * w2, im: n.b1 * omega };
  const den: Complex = { re: n.a0 - w2, im: n.a1 * omega };
  return cDiv(num, den);
}

/** Initialize state-space companion state from DC operating point (u0, y0) */
export function initCtrlTfState(tf: TransferFunction, u0: number, y0: number): CtrlTfState {
  const n = normalizeTf(tf);
  if (n.order === 0) return { x1: 0, x2: 0, uPrev: u0 };
  if (n.order === 1) {
    const c0 = n.b0 - n.b1 * n.a0;
    const x1 =
      Math.abs(n.a0) > 1e-12 ? u0 / n.a0 : Math.abs(c0) > 1e-12 ? (y0 - n.b1 * u0) / c0 : 0;
    return { x1, x2: 0, uPrev: u0 };
  }
  const c0 = n.b0 - n.b2 * n.a0;
  const x1 = Math.abs(n.a0) > 1e-12 ? u0 / n.a0 : Math.abs(c0) > 1e-12 ? (y0 - n.b2 * u0) / c0 : 0;
  return { x1, x2: 0, uPrev: u0 };
}

/**
 * Compute exact single-step MNA companion equation `y_n - gainU * u_n = rhsConst`
 * for a 0th/1st/2nd-order transfer function using Backward Euler (step 1) or Trapezoidal (step >= 2).
 */
export function prepareCtrlTfStep(
  tf: TransferFunction,
  state: CtrlTfState,
  dt: number,
  backwardEuler: boolean,
): CtrlTfStepCoeffs {
  const n = normalizeTf(tf);
  if (n.order === 0) {
    return {
      gainU: n.b0,
      rhsConst: 0,
      nextState: (uNew) => ({ x1: 0, x2: 0, uPrev: uNew }),
    };
  }

  if (n.order === 1) {
    const d = n.b1;
    const c0 = n.b0 - n.b1 * n.a0;
    let alpha: number;
    let beta: number;
    if (backwardEuler) {
      const denom = 1 + n.a0 * dt;
      alpha = dt / denom;
      beta = state.x1 / denom;
    } else {
      const h = 0.5 * dt;
      const denom = 1 + n.a0 * h;
      alpha = h / denom;
      beta = ((1 - n.a0 * h) * state.x1 + h * state.uPrev) / denom;
    }
    return {
      gainU: d + c0 * alpha,
      rhsConst: c0 * beta,
      nextState: (uNew) => ({ x1: alpha * uNew + beta, x2: 0, uPrev: uNew }),
    };
  }

  // Order 2: controllable canonical form
  // x1' = x2, x2' = -a0*x1 - a1*x2 + u, y = c0*x1 + c1*x2 + d*u
  const d = n.b2;
  const c1 = n.b1 - n.b2 * n.a1;
  const c0 = n.b0 - n.b2 * n.a0;

  let gu1: number;
  let gu2: number;
  let h1: number;
  let h2: number;

  if (backwardEuler) {
    const det = 1 + n.a1 * dt + n.a0 * dt * dt;
    gu1 = (dt * dt) / det;
    gu2 = dt / det;
    const r1 = state.x1;
    const r2 = state.x2;
    h1 = ((1 + n.a1 * dt) * r1 + dt * r2) / det;
    h2 = (-n.a0 * dt * r1 + r2) / det;
  } else {
    const h = 0.5 * dt;
    const det = 1 + n.a1 * h + n.a0 * h * h;
    gu1 = (h * h) / det;
    gu2 = h / det;
    const r1 = state.x1 + h * state.x2;
    const r2 = -n.a0 * h * state.x1 + (1 - n.a1 * h) * state.x2 + h * state.uPrev;
    h1 = ((1 + n.a1 * h) * r1 + h * r2) / det;
    h2 = (-n.a0 * h * r1 + r2) / det;
  }

  return {
    gainU: d + c0 * gu1 + c1 * gu2,
    rhsConst: c0 * h1 + c1 * h2,
    nextState: (uNew) => ({
      x1: gu1 * uNew + h1,
      x2: gu2 * uNew + h2,
      uPrev: uNew,
    }),
  };
}

/** Helper to stamp complex gain `V_out - H(jw)*V_in = 0` into complex MNA matrix */
export function stampComplexGainBranch(
  A: Complex[][],
  bi: number,
  nIn: number,
  nOut: number,
  gain: Complex,
): void {
  if (nOut > 0) {
    A[nOut - 1][bi] = cAdd(A[nOut - 1][bi], { re: 1, im: 0 });
    A[bi][nOut - 1] = cAdd(A[bi][nOut - 1], { re: 1, im: 0 });
  }
  if (nIn > 0) {
    A[bi][nIn - 1] = cSub(A[bi][nIn - 1], gain);
  }
}
