/**
 * Lightweight SPICE `.SUBCKT` / `.MODEL` / `.PARAM` parser & MNA expander
 * for SchaltFlow-Analog's Generic IC (`IC_GENERIC`) custom simulation models.
 *
 * Supports representative linear & nonlinear SPICE primitives:
 *   R, C, L, V, I, E (VCVS), G (VCCS), D (Diode/Zener), Q (BJT), M (MOSFET), X (nested subckt)
 * Unsupported behavioral / proprietary lines are skipped with clear warnings (never crashes).
 *
 * Strictly DOM-free Pure TypeScript.
 */

import { NetlistElement, SourceExcitation } from './types';

export interface SpiceModelDef {
  name: string;
  type: 'D' | 'NPN' | 'PNP' | 'NMOS' | 'PMOS';
  params: Record<string, number>;
}

export type SpiceElementAst =
  | { kind: 'R'; name: string; n1: string; n2: string; value: number }
  | { kind: 'C'; name: string; n1: string; n2: string; value: number }
  | { kind: 'L'; name: string; n1: string; n2: string; value: number }
  | {
      kind: 'V';
      name: string;
      nPos: string;
      nNeg: string;
      dcValue: number;
      acMag: number;
      acPhaseDeg: number;
    }
  | {
      kind: 'I';
      name: string;
      nPos: string;
      nNeg: string;
      dcValue: number;
      acMag: number;
      acPhaseDeg: number;
    }
  | {
      kind: 'E';
      name: string;
      nPos: string;
      nNeg: string;
      nCtrlPos: string;
      nCtrlNeg: string;
      gain: number;
    }
  | {
      kind: 'G';
      name: string;
      nPos: string;
      nNeg: string;
      nCtrlPos: string;
      nCtrlNeg: string;
      gm: number;
    }
  | { kind: 'D'; name: string; nA: string; nK: string; modelName: string }
  | { kind: 'Q'; name: string; nC: string; nB: string; nE: string; modelName: string }
  | {
      kind: 'M';
      name: string;
      nD: string;
      nG: string;
      nS: string;
      modelName: string;
      w?: number;
      l?: number;
    }
  | {
      kind: 'X';
      name: string;
      nodes: string[];
      subcktName: string;
      params: Record<string, number>;
    };

export interface ParsedSpiceSubckt {
  name: string;
  ports: string[];
  params: Record<string, number>;
  elements: SpiceElementAst[];
  models: Map<string, SpiceModelDef>;
  warnings: string[];
}

export interface ParsedSpiceLibrary {
  subckts: ParsedSpiceSubckt[];
  models: Map<string, SpiceModelDef>;
  params: Record<string, number>;
  warnings: string[];
}

/**
 * Parse a SPICE numeric literal with standard SPICE suffixes:
 *   T=1e12, G=1e9, MEG=1e6, K=1e3, M=1e-3 (milli!), U=1e-6, N=1e-9, P=1e-12, F=1e-15, MIL=25.4e-6
 * Also resolves `{PARAM}` or bare parameter names from `params`.
 */
export function parseSpiceNumber(raw: string, params: Record<string, number> = {}): number | null {
  let s = raw.trim();
  if (!s) return null;
  if (s.startsWith('{') && s.endsWith('}')) {
    s = s.slice(1, -1).trim();
  }
  const upperKey = s.toUpperCase();
  if (params[upperKey] !== undefined) return params[upperKey];

  // Try simple arithmetic expression over params if braces or operators appear (e.g. `2*RBASE`)
  if (
    /^[0-9a-zA-Z_.+\-*/()\s]+$/.test(s) &&
    /[+\-*/]/.test(s) &&
    !/^[+-]?\d*\.?\d+(?:[eE][+-]?\d+)?[a-zA-Z]*$/.test(s)
  ) {
    const resolved = evalSimpleSpiceExpr(s, params);
    if (resolved !== null) return resolved;
  }

  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)$/);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const suffix = m[2].toLowerCase();
  if (!suffix) return num;
  if (suffix.startsWith('meg')) return num * 1e6;
  if (suffix.startsWith('mil')) return num * 25.4e-6;
  switch (suffix[0]) {
    case 't':
      return num * 1e12;
    case 'g':
      return num * 1e9;
    case 'k':
      return num * 1e3;
    case 'm':
      return num * 1e-3;
    case 'u':
      return num * 1e-6;
    case 'n':
      return num * 1e-9;
    case 'p':
      return num * 1e-12;
    case 'f':
      return num * 1e-15;
    default:
      // Trailing unit letters like `V`, `A`, `OHM`, `HZ`, `F`, `H`
      return num;
  }
}

function evalSimpleSpiceExpr(expr: string, params: Record<string, number>): number | null {
  // Replace identifiers with numeric values from params or SPICE suffixed numbers
  const tokens = expr.match(/[a-zA-Z_]\w*|\d+\.?\d*(?:[eE][+-]?\d+)?[a-zA-Z]*|[+\-*/()]/g);
  if (!tokens) return null;
  let pos = 0;
  const parseAdd = (): number | null => {
    let left = parseMul();
    if (left === null) return null;
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++];
      const right = parseMul();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const parseMul = (): number | null => {
    let left = parseUnary();
    if (left === null) return null;
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++];
      const right = parseUnary();
      if (right === null) return null;
      if (op === '/' && right === 0) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  const parseUnary = (): number | null => {
    if (tokens[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (tokens[pos] === '-') {
      pos++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    if (tokens[pos] === '(') {
      pos++;
      const v = parseAdd();
      if (v === null || tokens[pos] !== ')') return null;
      pos++;
      return v;
    }
    const tok = tokens[pos++];
    if (!tok) return null;
    return parseSpiceNumber(tok, params);
  };
  const val = parseAdd();
  return pos === tokens.length ? val : null;
}

/** Join SPICE `+` continuation lines and strip `*` full-line & `;` inline comments */
function preprocessSpiceLines(rawText: string): string[] {
  const rawLines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const joined: string[] = [];

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('*')) continue;
    // Strip inline `;` comment
    const semiIdx = raw.indexOf(';');
    const clean = (semiIdx !== -1 ? raw.slice(0, semiIdx) : raw).trim();
    if (!clean) continue;

    if (clean.startsWith('+')) {
      const cont = clean.slice(1).trim();
      if (joined.length > 0 && cont) {
        joined[joined.length - 1] = `${joined[joined.length - 1]} ${cont}`;
      }
    } else {
      joined.push(clean);
    }
  }
  return joined;
}

function parseKeyValParams(
  text: string,
  baseParams: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const cleaned = text.replace(/[()]/g, ' ');
  for (const m of cleaned.matchAll(/([a-zA-Z_]\w*)\s*=\s*(\{[^}]+\}|[^\s,)]+)/g)) {
    const val = parseSpiceNumber(m[2], baseParams);
    if (val !== null) out[m[1].toUpperCase()] = val;
  }
  return out;
}

function parseModelDirective(line: string, params: Record<string, number>): SpiceModelDef | null {
  // .MODEL name type (p1=v1 p2=v2)  OR  .MODEL name type p1=v1 p2=v2
  const m = line.match(/^\.MODEL\s+(\S+)\s+(\w+)([\s\S]*)$/i);
  if (!m) return null;
  const name = m[1].toUpperCase();
  const rawType = m[2].toUpperCase();
  let type: SpiceModelDef['type'] | null = null;
  if (rawType === 'D') type = 'D';
  else if (rawType === 'NPN') type = 'NPN';
  else if (rawType === 'PNP') type = 'PNP';
  else if (rawType === 'NMOS') type = 'NMOS';
  else if (rawType === 'PMOS') type = 'PMOS';
  if (!type) return null;

  const modelParams = parseKeyValParams(m[3] ?? '', params);
  return { name, type, params: modelParams };
}

/**
 * Parse a SPICE `.lib` / `.sub` / `.mod` / `.cir` text into `.SUBCKT` definitions,
 * `.MODEL` cards, and `.PARAM` constants.
 */
export function parseSpiceLibrary(text: string): ParsedSpiceLibrary {
  const lines = preprocessSpiceLines(text);
  const globalModels = new Map<string, SpiceModelDef>();
  const globalParams: Record<string, number> = {};
  const subckts: ParsedSpiceSubckt[] = [];
  const globalWarnings: string[] = [];

  let active: ParsedSpiceSubckt | null = null;

  for (const line of lines) {
    const upper = line.toUpperCase();

    if (upper.startsWith('.PARAM')) {
      const targetParams = active ? active.params : globalParams;
      const parsed = parseKeyValParams(line.slice(6), { ...globalParams, ...targetParams });
      Object.assign(targetParams, parsed);
      continue;
    }

    if (upper.startsWith('.MODEL')) {
      const env = active ? { ...globalParams, ...active.params } : globalParams;
      const md = parseModelDirective(line, env);
      if (md) {
        if (active) active.models.set(md.name, md);
        else globalModels.set(md.name, md);
      } else {
        (active ? active.warnings : globalWarnings).push(
          `未対応の .MODEL をスキップ: ${line.slice(0, 60)}`,
        );
      }
      continue;
    }

    if (upper.startsWith('.SUBCKT')) {
      const rest = line.slice(7).trim();
      const paramsSplit = rest.split(/\bPARAMS:/i);
      const headerTokens = paramsSplit[0].trim().split(/\s+/).filter(Boolean);
      if (headerTokens.length >= 2) {
        const subName = headerTokens[0];
        const ports: string[] = [];
        const inlineParamTokens: string[] = [];
        for (const tok of headerTokens.slice(1)) {
          if (tok.includes('=')) inlineParamTokens.push(tok);
          else ports.push(tok);
        }
        const subParams: Record<string, number> = {
          ...parseKeyValParams(inlineParamTokens.join(' '), globalParams),
          ...(paramsSplit[1] ? parseKeyValParams(paramsSplit[1], globalParams) : {}),
        };
        active = {
          name: subName,
          ports,
          params: subParams,
          elements: [],
          models: new Map(),
          warnings: [],
        };
      }
      continue;
    }

    if (upper.startsWith('.ENDS')) {
      if (active) {
        subckts.push(active);
        active = null;
      }
      continue;
    }

    // Ignore benign SPICE meta directives
    if (upper.startsWith('.')) continue;

    if (!active) continue;

    // Parse an element line inside the active `.SUBCKT`
    const env = { ...globalParams, ...active.params };
    const tokens = line.split(/\s+/).filter(Boolean);
    if (tokens.length < 3) continue;

    const elName = tokens[0];
    const kindCh = elName[0].toUpperCase();

    // Detect unsupported behavioral syntax like `VALUE={...}`, `TABLE`, `POLY`
    if (/\b(?:VALUE\s*=|TABLE\b|POLY\b|LAPLACE\b|FREQ\b)/i.test(line)) {
      active.warnings.push(`未対応のビヘイビア SPICE 構文をスキップ: ${elName}`);
      continue;
    }

    if (kindCh === 'R' && tokens.length >= 4) {
      const val = parseSpiceNumber(tokens[3], env);
      if (val !== null && val > 0) {
        active.elements.push({ kind: 'R', name: elName, n1: tokens[1], n2: tokens[2], value: val });
      } else {
        active.warnings.push(`抵抗値を解釈できないためスキップ: ${elName}`);
      }
      continue;
    }

    if (kindCh === 'C' && tokens.length >= 4) {
      const val = parseSpiceNumber(tokens[3], env);
      if (val !== null && val > 0) {
        active.elements.push({ kind: 'C', name: elName, n1: tokens[1], n2: tokens[2], value: val });
      } else {
        active.warnings.push(`容量値を解釈できないためスキップ: ${elName}`);
      }
      continue;
    }

    if (kindCh === 'L' && tokens.length >= 4) {
      const val = parseSpiceNumber(tokens[3], env);
      if (val !== null && val > 0) {
        active.elements.push({ kind: 'L', name: elName, n1: tokens[1], n2: tokens[2], value: val });
      } else {
        active.warnings.push(`インダクタンス値を解釈できないためスキップ: ${elName}`);
      }
      continue;
    }

    if ((kindCh === 'V' || kindCh === 'I') && tokens.length >= 4) {
      let dcValue = 0;
      let acMag = 0;
      let acPhaseDeg = 0;
      let idx = 3;
      let parsedAny = false;
      while (idx < tokens.length) {
        const kw = tokens[idx].toUpperCase();
        if (kw === 'DC' && idx + 1 < tokens.length) {
          const v = parseSpiceNumber(tokens[idx + 1], env);
          if (v !== null) {
            dcValue = v;
            parsedAny = true;
          }
          idx += 2;
        } else if (kw === 'AC' && idx + 1 < tokens.length) {
          const m = parseSpiceNumber(tokens[idx + 1], env);
          if (m !== null) {
            acMag = m;
            parsedAny = true;
          }
          idx += 2;
          if (idx < tokens.length) {
            const ph = parseSpiceNumber(tokens[idx], env);
            if (ph !== null) {
              acPhaseDeg = ph;
              idx++;
            }
          }
        } else {
          const v = parseSpiceNumber(tokens[idx], env);
          if (v !== null && !parsedAny) {
            dcValue = v;
            parsedAny = true;
          }
          idx++;
        }
      }
      if (parsedAny) {
        active.elements.push({
          kind: kindCh,
          name: elName,
          nPos: tokens[1],
          nNeg: tokens[2],
          dcValue,
          acMag,
          acPhaseDeg,
        });
      } else {
        active.warnings.push(`未対応の電源構文をスキップ: ${elName}`);
      }
      continue;
    }

    if (kindCh === 'E' && tokens.length >= 6) {
      const gain = parseSpiceNumber(tokens[5], env);
      if (gain !== null) {
        active.elements.push({
          kind: 'E',
          name: elName,
          nPos: tokens[1],
          nNeg: tokens[2],
          nCtrlPos: tokens[3],
          nCtrlNeg: tokens[4],
          gain,
        });
      } else {
        active.warnings.push(`未対応の VCVS (E) 構文をスキップ: ${elName}`);
      }
      continue;
    }

    if (kindCh === 'G' && tokens.length >= 6) {
      const gm = parseSpiceNumber(tokens[5], env);
      if (gm !== null) {
        active.elements.push({
          kind: 'G',
          name: elName,
          nPos: tokens[1],
          nNeg: tokens[2],
          nCtrlPos: tokens[3],
          nCtrlNeg: tokens[4],
          gm,
        });
      } else {
        active.warnings.push(`未対応の VCCS (G) 構文をスキップ: ${elName}`);
      }
      continue;
    }

    if (kindCh === 'D' && tokens.length >= 4) {
      active.elements.push({
        kind: 'D',
        name: elName,
        nA: tokens[1],
        nK: tokens[2],
        modelName: tokens[3].toUpperCase(),
      });
      continue;
    }

    if (kindCh === 'Q' && tokens.length >= 5) {
      // Qname nC nB nE [nSub] modelName
      const modelTok = tokens.length >= 6 && !tokens[5].includes('=') ? tokens[5] : tokens[4];
      active.elements.push({
        kind: 'Q',
        name: elName,
        nC: tokens[1],
        nB: tokens[2],
        nE: tokens[3],
        modelName: modelTok.toUpperCase(),
      });
      continue;
    }

    if (kindCh === 'M' && tokens.length >= 6) {
      // Mname nD nG nS nB modelName [W=... L=...]
      const modelName = tokens[5].toUpperCase();
      const extra = parseKeyValParams(tokens.slice(6).join(' '), env);
      active.elements.push({
        kind: 'M',
        name: elName,
        nD: tokens[1],
        nG: tokens[2],
        nS: tokens[3],
        modelName,
        w: extra.W,
        l: extra.L,
      });
      continue;
    }

    if (kindCh === 'X' && tokens.length >= 3) {
      // Xname n1 n2 ... subcktName [PARAMS: ...]
      const paramsSplit = line.split(/\bPARAMS:/i);
      const baseToks = paramsSplit[0].trim().split(/\s+/).filter(Boolean);
      const callParams = paramsSplit[1] ? parseKeyValParams(paramsSplit[1], env) : {};
      // Strip any trailing `key=val` tokens before locating subcktName
      const cleanToks: string[] = [];
      for (const tok of baseToks.slice(1)) {
        if (tok.includes('=')) {
          Object.assign(callParams, parseKeyValParams(tok, env));
        } else {
          cleanToks.push(tok);
        }
      }
      if (cleanToks.length >= 2) {
        const subcktName = cleanToks[cleanToks.length - 1];
        const nodes = cleanToks.slice(0, -1);
        active.elements.push({
          kind: 'X',
          name: elName,
          nodes,
          subcktName,
          params: callParams,
        });
        continue;
      }
    }

    active.warnings.push(`未対応の SPICE 素子をスキップ: ${elName}`);
  }

  // Handle missing `.ENDS` gracefully
  if (active) subckts.push(active);

  return { subckts, models: globalModels, params: globalParams, warnings: globalWarnings };
}

function makeDcExcitation(dcValue: number, acMag: number, acPhaseDeg: number): SourceExcitation {
  return {
    waveform: 'dc',
    dcValue,
    amplitude: 0,
    frequency: 1000,
    phaseDeg: 0,
    dcOffset: 0,
    pulseLow: 0,
    pulseHigh: 0,
    dutyCycle: 0.5,
    acMagnitude: acMag,
    acPhaseDeg,
  };
}

/**
 * Expand a selected `.SUBCKT` from a parsed SPICE library into flat `NetlistElement[]`,
 * binding `.SUBCKT` port names to external MNA node IDs and allocating fresh internal node IDs.
 */
export function expandSpiceSubcktToNetlist(
  lib: ParsedSpiceLibrary,
  subcktName: string | undefined,
  externalPortNodes: number[],
  componentId: string,
  refDes: string,
  allocInternalNode: (label: string) => number,
  outElements: NetlistElement[],
  outWarnings: string[],
  depth = 0,
): boolean {
  if (depth > 4) {
    outWarnings.push(`"${refDes}": SPICE サブサーキットのネスト上限 (4) を超えました。`);
    return false;
  }
  const sc = subcktName
    ? lib.subckts.find((s) => s.name.toUpperCase() === subcktName.toUpperCase())
    : lib.subckts[0];
  if (!sc) {
    outWarnings.push(`"${refDes}": 指定された .SUBCKT "${subcktName ?? ''}" が見つかりません。`);
    return false;
  }

  for (const w of sc.warnings) {
    outWarnings.push(`"${refDes}" (${sc.name}): ${w}`);
  }

  const nodeMap = new Map<string, number>();
  nodeMap.set('0', 0);
  nodeMap.set('GND', 0);

  sc.ports.forEach((portName, idx) => {
    const extNode = externalPortNodes[idx];
    if (extNode !== undefined) {
      nodeMap.set(portName.toUpperCase(), extNode);
    }
  });

  const resolveNode = (rawName: string): number => {
    const key = rawName.toUpperCase();
    const existing = nodeMap.get(key);
    if (existing !== undefined) return existing;
    const id = allocInternalNode(`${refDes}.${rawName}`);
    nodeMap.set(key, id);
    return id;
  };

  const lookupModel = (modelName: string): SpiceModelDef | undefined =>
    sc.models.get(modelName) ?? lib.models.get(modelName);

  for (const el of sc.elements) {
    const childId = `${componentId}__${el.name}`;
    const childRef = `${refDes}.${el.name}`;
    switch (el.kind) {
      case 'R':
        outElements.push({
          kind: 'resistor',
          componentId: childId,
          refDes: childRef,
          n1: resolveNode(el.n1),
          n2: resolveNode(el.n2),
          resistance: Math.max(1e-6, el.value),
        });
        break;
      case 'C':
        outElements.push({
          kind: 'capacitor',
          componentId: childId,
          refDes: childRef,
          n1: resolveNode(el.n1),
          n2: resolveNode(el.n2),
          capacitance: Math.max(1e-18, el.value),
        });
        break;
      case 'L':
        outElements.push({
          kind: 'inductor',
          componentId: childId,
          refDes: childRef,
          n1: resolveNode(el.n1),
          n2: resolveNode(el.n2),
          inductance: Math.max(1e-15, el.value),
        });
        break;
      case 'V':
        outElements.push({
          kind: 'vsource',
          componentId: childId,
          refDes: childRef,
          nPos: resolveNode(el.nPos),
          nNeg: resolveNode(el.nNeg),
          excitation: makeDcExcitation(el.dcValue, el.acMag, el.acPhaseDeg),
        });
        break;
      case 'I':
        outElements.push({
          kind: 'isource',
          componentId: childId,
          refDes: childRef,
          nPos: resolveNode(el.nPos),
          nNeg: resolveNode(el.nNeg),
          excitation: makeDcExcitation(el.dcValue, el.acMag, el.acPhaseDeg),
        });
        break;
      case 'E':
        outElements.push({
          kind: 'vcvs',
          componentId: childId,
          refDes: childRef,
          nPos: resolveNode(el.nPos),
          nNeg: resolveNode(el.nNeg),
          nCtrlPos: resolveNode(el.nCtrlPos),
          nCtrlNeg: resolveNode(el.nCtrlNeg),
          gain: el.gain,
        });
        break;
      case 'G':
        outElements.push({
          kind: 'vccs',
          componentId: childId,
          refDes: childRef,
          nPos: resolveNode(el.nPos),
          nNeg: resolveNode(el.nNeg),
          nCtrlPos: resolveNode(el.nCtrlPos),
          nCtrlNeg: resolveNode(el.nCtrlNeg),
          gm: el.gm,
        });
        break;
      case 'D': {
        const md = lookupModel(el.modelName);
        outElements.push({
          kind: 'diode',
          componentId: childId,
          refDes: childRef,
          nA: resolveNode(el.nA),
          nK: resolveNode(el.nK),
          is: md?.params.IS ?? 1e-14,
          n: md?.params.N ?? 1.0,
          zenerVoltage: md?.params.BV,
        });
        break;
      }
      case 'Q': {
        const md = lookupModel(el.modelName);
        const polarity: 'npn' | 'pnp' = md?.type === 'PNP' ? 'pnp' : 'npn';
        outElements.push({
          kind: 'bjt',
          componentId: childId,
          refDes: childRef,
          polarity,
          nC: resolveNode(el.nC),
          nB: resolveNode(el.nB),
          nE: resolveNode(el.nE),
          is: md?.params.IS ?? 1e-14,
          betaF: md?.params.BF ?? 100,
          betaR: md?.params.BR ?? 1,
        });
        break;
      }
      case 'M': {
        const md = lookupModel(el.modelName);
        const polarity: 'n' | 'p' = md?.type === 'PMOS' ? 'p' : 'n';
        const vth = Math.abs(md?.params.VTO ?? md?.params.VT0 ?? 1.0);
        const baseKp = md?.params.KP ?? 2e-3;
        const wlRatio = el.w && el.l && el.l > 0 ? el.w / el.l : 1;
        outElements.push({
          kind: 'mosfet',
          componentId: childId,
          refDes: childRef,
          polarity,
          nD: resolveNode(el.nD),
          nG: resolveNode(el.nG),
          nS: resolveNode(el.nS),
          vth,
          kp: Math.max(1e-9, baseKp * wlRatio),
          lambda: md?.params.LAMBDA ?? 0.02,
        });
        break;
      }
      case 'X': {
        const childPortNodes = el.nodes.map((nn) => resolveNode(nn));
        expandSpiceSubcktToNetlist(
          lib,
          el.subcktName,
          childPortNodes,
          childId,
          childRef,
          allocInternalNode,
          outElements,
          outWarnings,
          depth + 1,
        );
        break;
      }
    }
  }

  return true;
}

export interface GenericIcSpicePropsReset {
  spiceSubckt: undefined;
  spiceSubcktName: undefined;
  spicePinMap: undefined;
}

/**
 * Return a `ComponentProps` patch that completely detaches any custom SPICE
 * `.SUBCKT` model / port mapping so `IC_GENERIC` returns cleanly to open-circuit
 * Hi-Z (`R = ∞`) behavior during simulation.
 */
export function resetGenericIcSpiceProps(): GenericIcSpicePropsReset {
  return {
    spiceSubckt: undefined,
    spiceSubcktName: undefined,
    spicePinMap: undefined,
  };
}

/**
 * Build the `ComponentProps` patch when editing the SPICE model textarea.
 * Clearing the textarea (empty or whitespace-only) resets all SPICE metadata
 * back to Hi-Z so no stale `spiceSubcktName` or `spicePinMap` remains.
 */
export function buildSpiceTextareaPropsPatch(rawText: string): {
  spiceSubckt: string | undefined;
  spiceSubcktName?: undefined;
  spicePinMap?: undefined;
} {
  if (!rawText.trim()) {
    return resetGenericIcSpiceProps();
  }
  return { spiceSubckt: rawText };
}
