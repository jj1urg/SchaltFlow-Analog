export interface Complex {
  re: number;
  im: number;
}

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

export function cDiv(a: Complex, b: Complex): Complex {
  const denom = b.re * b.re + b.im * b.im;
  if (denom === 0) return { re: 0, im: 0 };
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

export function cAbs(z: Complex): number {
  return Math.hypot(z.re, z.im);
}

export function cArgDeg(z: Complex): number {
  return (Math.atan2(z.im, z.re) * 180) / Math.PI;
}

/**
 * Solve real linear system A * x = b using Gaussian elimination with partial pivoting.
 * Does not mutate input arrays. Returns `null` if the matrix is singular.
 */
export function solveLinearReal(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0) return [];
  const M: number[][] = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxVal) || maxVal < 1e-18) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivot;
      if (factor === 0) continue;
      M[r][col] = 0;
      for (let c = col + 1; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = Array.from({ length: n }, () => 0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    x[r] = sum / M[r][r];
    if (!Number.isFinite(x[r])) return null;
  }
  return x;
}

/**
 * Solve complex linear system A * x = b using Gaussian elimination with partial pivoting.
 * Does not mutate input arrays. Returns `null` if the matrix is singular.
 */
export function solveLinearComplex(A: Complex[][], b: Complex[]): Complex[] | null {
  const n = b.length;
  if (n === 0) return [];
  const M: Complex[][] = A.map((row, i) => [
    ...row.map((z) => ({ re: z.re, im: z.im })),
    { re: b[i].re, im: b[i].im },
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxMag = cAbs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const mag = cAbs(M[r][col]);
      if (mag > maxMag) {
        maxMag = mag;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxMag) || maxMag < 1e-18) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      if (M[r][col].re === 0 && M[r][col].im === 0) continue;
      const factor = cDiv(M[r][col], pivot);
      M[r][col] = { re: 0, im: 0 };
      for (let c = col + 1; c <= n; c++) {
        M[r][c] = cSub(M[r][c], cMul(factor, M[col][c]));
      }
    }
  }

  const x: Complex[] = Array.from({ length: n }, () => ({ re: 0, im: 0 }));
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum = cSub(sum, cMul(M[r][c], x[c]));
    }
    x[r] = cDiv(sum, M[r][r]);
    if (!Number.isFinite(x[r].re) || !Number.isFinite(x[r].im)) return null;
  }
  return x;
}
