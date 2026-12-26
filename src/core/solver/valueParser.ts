const SI_PREFIX_FACTORS: Record<string, number> = {
  T: 1e12,
  G: 1e9,
  Meg: 1e6,
  MEG: 1e6,
  M: 1e6,
  k: 1e3,
  K: 1e3,
  m: 1e-3,
  u: 1e-6,
  μ: 1e-6,
  µ: 1e-6,
  n: 1e-9,
  p: 1e-12,
  f: 1e-15,
};

/**
 * Parse a schematic value string (including TeX/Unicode units like `10k\Omega`,
 * `100\mu F`, `4.7mH`, `3.3V`, `1.5MHz`, `100\text{mA}`) into an SI base number.
 * Returns `null` when the string is symbolic or empty (e.g. `v_{in}(t)`).
 */
export function parseEngineeringValue(raw: string): number | null {
  if (!raw) return null;
  // Normalize TeX math wrappers and Greek/unit macros
  let s = raw
    .trim()
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\\Omega\b/g, 'Ω')
    .replace(/\\omega\b/g, 'Ω')
    .replace(/\\mu\b/g, 'u')
    .replace(/\\,/g, '')
    .replace(/\\;/g, '')
    .replace(/\\!/g, '')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');

  if (!s) return null;

  // Match leading numeric literal (with optional scientific exponent) + remaining prefix/unit
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(.*)$/i);
  if (!m) return null;

  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;

  const tail = m[2];
  if (!tail) return num;

  // Strip standalone base units when there is no SI prefix (e.g., "10Ω", "5V", "2A", "1F", "1H", "50Hz", "1s", "5W")
  if (/^(?:Ω|ohm|ohms|V|A|F|H|Hz|s|W)$/i.test(tail)) {
    return num;
  }

  // Check multi-char prefix "Meg" first
  const megM = tail.match(/^(Meg|MEG)(?:Ω|ohm|ohms|V|A|F|H|Hz|s|W)?$/);
  if (megM) {
    return num * 1e6;
  }

  // Single-char SI prefix optionally followed by an electrical unit
  const prefM = tail.match(/^([TGMkKmuμµnpf])(?:Ω|ohm|ohms|V|A|F|H|Hz|s|W)?$/);
  if (prefM) {
    const factor = SI_PREFIX_FACTORS[prefM[1]];
    if (factor !== undefined) return num * factor;
  }

  return null;
}

const FORMAT_SCALES: Array<{ threshold: number; factor: number; prefix: string }> = [
  { threshold: 1e12, factor: 1e12, prefix: 'T' },
  { threshold: 1e9, factor: 1e9, prefix: 'G' },
  { threshold: 1e6, factor: 1e6, prefix: 'M' },
  { threshold: 1e3, factor: 1e3, prefix: 'k' },
  { threshold: 1, factor: 1, prefix: '' },
  { threshold: 1e-3, factor: 1e-3, prefix: 'm' },
  { threshold: 1e-6, factor: 1e-6, prefix: 'µ' },
  { threshold: 1e-9, factor: 1e-9, prefix: 'n' },
  { threshold: 1e-12, factor: 1e-12, prefix: 'p' },
  { threshold: 1e-15, factor: 1e-15, prefix: 'f' },
];

/**
 * Format a numeric quantity with an appropriate SI prefix and `sigDigits` significant digits (default 3).
 */
export function formatEngineeringValue(value: number, unit: string, sigDigits = 3): string {
  if (!Number.isFinite(value)) return `— ${unit}`.trim();
  const abs = Math.abs(value);
  if (abs < 1e-18) return unit ? `0 ${unit}` : '0';

  const scale =
    FORMAT_SCALES.find((s) => abs >= s.threshold * 0.9999) ??
    FORMAT_SCALES[FORMAT_SCALES.length - 1];
  const scaled = value / scale.factor;
  const absScaled = Math.abs(scaled);

  const sd = Math.max(2, Math.min(6, Math.round(sigDigits)));
  let decimals: number;
  if (absScaled >= 100) {
    decimals = Math.max(0, sd - 3);
  } else if (absScaled >= 10) {
    decimals = Math.max(0, sd - 2);
  } else {
    decimals = Math.max(0, sd - 1);
  }
  const digits = scaled.toFixed(decimals);
  const unitStr = `${scale.prefix}${unit}`;
  return unitStr ? `${digits} ${unitStr}` : digits;
}
