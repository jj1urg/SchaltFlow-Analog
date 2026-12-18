const VT = 0.02585; // Thermal voltage kT/q at 300K (V)
const G_LEAK = 1e-12;
const I_CRIT = 100; // Linear tangent continuation threshold (100 A) to prevent exp() overflow

/** Evaluate exponential junction current and derivative with overflow-safe linear continuation */
function evalExpJunction(v: number, is: number, n: number): { i: number; g: number } {
  const nVt = n * VT;
  const maxArg = Math.min(80, Math.log(I_CRIT / Math.max(1e-24, is)));
  const arg = v / nVt;
  if (arg > maxArg) {
    const eMax = Math.exp(maxArg);
    const gMax = (is / nVt) * eMax;
    const iMax = is * (eMax - 1);
    return {
      i: iMax + gMax * (v - maxArg * nVt),
      g: gMax,
    };
  }
  if (arg < -40) {
    return { i: -is, g: G_LEAK };
  }
  const e = Math.exp(arg);
  return {
    i: is * (e - 1),
    g: (is / nVt) * e + G_LEAK,
  };
}

export interface DiodeEval {
  iD: number;
  gD: number;
}

/**
 * Evaluate Shockley diode (with optional Zener reverse breakdown calibrated at Izt = 5 mA).
 * Current flows from Anode (nA) to Cathode (nK).
 */
export function evalDiodeModel(
  vD: number,
  is: number,
  n: number,
  zenerVoltage?: number,
): DiodeEval {
  const fwd = evalExpJunction(vD, is, n);
  let iD = fwd.i;
  let gD = fwd.g;

  if (zenerVoltage !== undefined && zenerVoltage > 0) {
    // Breakdown current equals I_ZT = 5mA right at -vD = zenerVoltage
    const izt = 5e-3;
    const nZ = 1.0;
    const nVtZ = nZ * VT;
    const vRev = -vD - zenerVoltage;
    const maxRevArg = Math.log(I_CRIT / izt);
    const arg = vRev / nVtZ;
    if (arg > maxRevArg) {
      const eMax = Math.exp(maxRevArg);
      const gMax = (izt / nVtZ) * eMax;
      const iMax = izt * eMax;
      iD -= iMax + gMax * (vRev - maxRevArg * nVtZ);
      gD += gMax;
    } else if (arg > -30) {
      const e = Math.exp(arg);
      iD -= izt * e;
      gD += (izt / nVtZ) * e;
    }
  }

  return { iD, gD: Math.max(G_LEAK, gD) };
}

export interface MosfetEval {
  /** Drain-to-source current (positive into drain for NMOS; negative into drain for PMOS) */
  iDS: number;
  /** d(iDS) / d(vG) */
  gm: number;
  /** d(iDS) / d(vD) */
  gds: number;
  /** d(iDS) / d(vS) */
  gs: number;
}

/**
 * Evaluate Level-1 Shichman-Hodges MOSFET model (NMOS & PMOS) with channel-length modulation
 * and full drain/source electrical symmetry.
 */
export function evalMosfetModel(
  polarity: 'n' | 'p',
  vG: number,
  vD: number,
  vS: number,
  vth: number,
  kp: number,
  lambda: number,
): MosfetEval {
  const s = polarity === 'n' ? 1 : -1;
  const vdsRaw = s * (vD - vS);

  // Handle drain-source reversal symmetrically
  if (vdsRaw < 0) {
    const rev = evalMosfetModel(polarity, vG, vS, vD, vth, kp, lambda);
    return {
      iDS: -rev.iDS,
      gm: -rev.gm,
      gds: -rev.gs,
      gs: -rev.gds,
    };
  }

  const vgsEff = s * (vG - vS);
  const vdsEff = vdsRaw;
  const vov = vgsEff - vth;

  if (vov <= 0) {
    return { iDS: 0, gm: 0, gds: G_LEAK, gs: -G_LEAK };
  }

  let iEff: number;
  let gmEff: number;
  let gdsEff: number;

  if (vdsEff < vov) {
    // Linear (Triode) region
    const i0 = kp * (vov * vdsEff - 0.5 * vdsEff * vdsEff);
    const mod = 1 + lambda * vdsEff;
    iEff = i0 * mod;
    gmEff = kp * vdsEff * mod;
    gdsEff = kp * (vov - vdsEff) * mod + i0 * lambda + G_LEAK;
  } else {
    // Saturation region
    const i0 = 0.5 * kp * vov * vov;
    const mod = 1 + lambda * vdsEff;
    iEff = i0 * mod;
    gmEff = kp * vov * mod;
    gdsEff = i0 * lambda + G_LEAK;
  }

  const iDS = s * iEff;
  // Chain rule: s * (d/dvgsEff) * s = +gmEff, s * (d/dvdsEff) * s = +gdsEff
  return {
    iDS,
    gm: gmEff,
    gds: gdsEff,
    gs: -(gmEff + gdsEff),
  };
}

export interface BjtEval {
  iB: number;
  iC: number;
  iE: number;
  // Partial derivatives d(i_row) / d(v_col)
  gBB: number;
  gBC: number;
  gBE: number;
  gCB: number;
  gCC: number;
  gCE: number;
  gEB: number;
  gEC: number;
  gEE: number;
}

/**
 * Evaluate simplified Ebers-Moll BJT model (NPN & PNP) with exact analytical 3x3 Jacobian.
 */
export function evalBjtModel(
  polarity: 'npn' | 'pnp',
  vB: number,
  vC: number,
  vE: number,
  is: number,
  betaF: number,
  betaR: number,
): BjtEval {
  const s = polarity === 'npn' ? 1 : -1;
  const vbe = s * (vB - vE);
  const vbc = s * (vB - vC);

  const fwd = evalExpJunction(vbe, is, 1.0);
  const rev = evalExpJunction(vbc, is, 1.0);

  const invBf = 1 / Math.max(1, betaF);
  const invBr = 1 / Math.max(0.5, betaR);

  const iC = s * (fwd.i - rev.i * (1 + invBr));
  const iB = s * (fwd.i * invBf + rev.i * invBr);
  const iE = -(iC + iB);

  const gF = fwd.g;
  const gR = rev.g;

  // Exact partial derivatives (note s * s = +1)
  const gCB = gF - gR * (1 + invBr);
  const gCC = gR * (1 + invBr) + G_LEAK;
  const gCE = -gF;

  const gBB = gF * invBf + gR * invBr + G_LEAK;
  const gBC = -gR * invBr;
  const gBE = -gF * invBf;

  const gEB = -(gCB + gBB);
  const gEC = -(gCC + gBC);
  const gEE = -(gCE + gBE);

  return { iB, iC, iE, gBB, gBC, gBE, gCB, gCC, gCE, gEB, gEC, gEE };
}

export interface SatOpAmpEval {
  vOut: number;
  gainEff: number;
}

/**
 * Smooth hyperbolic-tangent rail-saturating op-amp / comparator transfer function.
 */
export function evalSaturatingOpAmp(
  vDiff: number,
  gain: number,
  railLow: number,
  railHigh: number,
): SatOpAmpEval {
  const lo = Math.min(railLow, railHigh - 0.02);
  const hi = Math.max(railHigh, lo + 0.02);
  const mid = 0.5 * (hi + lo);
  const swing = 0.5 * (hi - lo);
  const u = (gain * vDiff) / swing;
  const t = Math.tanh(u);
  const sech2 = Math.abs(u) > 20 ? 0 : 1 - t * t;
  return {
    vOut: mid + swing * t,
    gainEff: gain * sech2 + 1e-6,
  };
}
