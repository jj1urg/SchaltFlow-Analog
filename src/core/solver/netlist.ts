import { getComponentPins, getPinWorldPos } from '../catalog';
import { formatPlainMathLabel } from '../mathLabel';
import { ComponentInstance, Point, SheetDocument, SumPortSign } from '../types';
import { LogicGateOp, parseCoeffList, parseTransferFunction, TransferFunction } from './control';
import { expandSpiceSubcktToNetlist, parseSpiceLibrary } from './spiceSubckt';
import { ExtractedNetlist, NetlistElement, SimDiagnostic, SourceExcitation } from './types';
import { parseEngineeringValue } from './valueParser';

const GEOM_EPS = 2.5;

function pointNearPoint(a: Point, b: Point, eps = GEOM_EPS): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

function pointOnSegment(p: Point, a: Point, b: Point, eps = GEOM_EPS): boolean {
  const minX = Math.min(a.x, b.x) - eps;
  const maxX = Math.max(a.x, b.x) + eps;
  const minY = Math.min(a.y, b.y) - eps;
  const maxY = Math.max(a.y, b.y) + eps;
  if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return pointNearPoint(p, a, eps);
  const cross = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx);
  return cross / Math.sqrt(lenSq) <= eps;
}

function pointOnPolyline(p: Point, pts: Point[], eps = GEOM_EPS): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointOnSegment(p, pts[i], pts[i + 1], eps)) return true;
  }
  if (pts.length === 1) return pointNearPoint(p, pts[0], eps);
  return false;
}

class UnionFind {
  private parent = new Map<string, string>();

  add(k: string): void {
    if (!this.parent.has(k)) this.parent.set(k, k);
  }

  find(k: string): string {
    this.add(k);
    let cur = k;
    while (this.parent.get(cur) !== cur) {
      cur = this.parent.get(cur)!;
    }
    let walk = k;
    while (walk !== cur) {
      const next = this.parent.get(walk)!;
      this.parent.set(walk, cur);
      walk = next;
    }
    return cur;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

function cleanLabel(raw: string): string {
  return formatPlainMathLabel(raw).trim();
}

function buildSourceExcitation(
  comp: ComponentInstance,
  kind: 'voltage' | 'current',
): SourceExcitation {
  const sim = comp.props.sim ?? {};
  const parsed = parseEngineeringValue(comp.value);

  const defaultWaveform =
    comp.type === 'AC_VOLTAGE' ? 'sine' : comp.type === 'PULSE_SOURCE' ? 'pulse' : 'dc';
  const waveform = sim.waveform ?? defaultWaveform;

  const fallbackDc = kind === 'voltage' ? 5 : 1e-3;
  const dcValue = sim.dcValue ?? (waveform === 'dc' ? (parsed ?? fallbackDc) : (sim.dcOffset ?? 0));
  const amplitude =
    sim.amplitude ?? (waveform === 'sine' ? (parsed ?? (kind === 'voltage' ? 1 : 1e-3)) : 1);
  const frequency = sim.frequency ?? 1000;
  const phaseDeg = sim.phaseDeg ?? 0;
  const dcOffset = sim.dcOffset ?? 0;
  const pulseLow = sim.pulseLow ?? 0;
  const pulseHigh = sim.pulseHigh ?? parsed ?? (kind === 'voltage' ? 5 : 1e-3);
  const dutyCycle = Math.max(0.01, Math.min(0.99, sim.dutyCycle ?? 0.5));
  const acMagnitude =
    sim.acMagnitude ?? (comp.type === 'AC_VOLTAGE' || comp.type === 'PORT' ? 1 : 0);
  const acPhaseDeg = sim.acPhaseDeg ?? 0;

  return {
    waveform,
    dcValue,
    amplitude,
    frequency,
    phaseDeg,
    dcOffset,
    pulseLow,
    pulseHigh,
    dutyCycle,
    acMagnitude,
    acPhaseDeg,
  };
}

/**
 * Extract an electrical netlist from a SheetDocument using Union-Find across
 * explicit PinRefs, geometric wire-to-pin / T-junction connections, NET_LABELs,
 * and unified GND / VCC rails.
 */
export function extractNetlist(sheet: SheetDocument): ExtractedNetlist {
  const uf = new UnionFind();
  const diagnostics: SimDiagnostic[] = [];

  interface PinEntry {
    key: string;
    comp: ComponentInstance;
    pinId: string;
    pos: Point;
  }

  const pins: PinEntry[] = [];
  const pinPosMap = new Map<string, Point>();

  // 1. Register all component pins
  for (const comp of sheet.components) {
    for (const p of getComponentPins(comp)) {
      const key = `${comp.id}:${p.id}`;
      const pos = getPinWorldPos(comp, p);
      uf.add(key);
      pins.push({ key, comp, pinId: p.id, pos });
      pinPosMap.set(key, pos);
    }
  }

  // 2. Register all wires and bind explicit PinRefs
  for (const w of sheet.wires) {
    const wKey = `wire:${w.id}`;
    uf.add(wKey);
    if (w.from) {
      const pk = `${w.from.componentId}:${w.from.pinId}`;
      uf.union(wKey, pk);
    }
    if (w.to) {
      const pk = `${w.to.componentId}:${w.to.pinId}`;
      uf.union(wKey, pk);
    }
  }

  // 3. Geometric connectivity:
  //    - Any pin lying on a wire polyline connects to that wire
  //    - Any wire endpoint lying on another wire polyline (T-junction or shared vertex) connects them
  //    - Coincident pins connect directly
  for (const w of sheet.wires) {
    if (w.points.length === 0) continue;
    const wKey = `wire:${w.id}`;
    for (const pe of pins) {
      if (pointOnPolyline(pe.pos, w.points)) {
        uf.union(wKey, pe.key);
      }
    }
  }

  for (let i = 0; i < sheet.wires.length; i++) {
    const wi = sheet.wires[i];
    if (wi.points.length === 0) continue;
    const endpointsI =
      wi.points.length === 1 ? [wi.points[0]] : [wi.points[0], wi.points[wi.points.length - 1]];
    for (let j = i + 1; j < sheet.wires.length; j++) {
      const wj = sheet.wires[j];
      if (wj.points.length === 0) continue;
      const endpointsJ =
        wj.points.length === 1 ? [wj.points[0]] : [wj.points[0], wj.points[wj.points.length - 1]];

      let connected = false;
      for (const ep of endpointsI) {
        if (pointOnPolyline(ep, wj.points)) {
          connected = true;
          break;
        }
      }
      if (!connected) {
        for (const ep of endpointsJ) {
          if (pointOnPolyline(ep, wi.points)) {
            connected = true;
            break;
          }
        }
      }
      if (connected) {
        uf.union(`wire:${wi.id}`, `wire:${wj.id}`);
      }
    }
  }

  // Coincident pins (e.g. components placed touching pin-to-pin)
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      if (pointNearPoint(pins[i].pos, pins[j].pos)) {
        uf.union(pins[i].key, pins[j].key);
      }
    }
  }

  // 4. Semantic net unification:
  //    - All GND / GND_SIGNAL / GND_CHASSIS share node 0
  //    - Matching NET_LABELs and wire.netLabels share a net
  //    - Matching VCC labels share the same rail
  const gndKeys: string[] = [];
  const namedNetOwners = new Map<string, string>();
  const vccByLabel = new Map<string, { key: string; comp: ComponentInstance }>();

  const registerNamedNet = (name: string, key: string) => {
    const norm = name.trim();
    if (!norm) return;
    const existing = namedNetOwners.get(norm);
    if (existing) {
      uf.union(existing, key);
    } else {
      namedNetOwners.set(norm, key);
    }
  };

  for (const comp of sheet.components) {
    if (comp.type === 'GND' || comp.type === 'GND_SIGNAL' || comp.type === 'GND_CHASSIS') {
      gndKeys.push(`${comp.id}:gnd`);
    } else if (comp.type === 'NET_LABEL' || comp.type === 'JUNCTION_NODE') {
      const lbl = cleanLabel(comp.refDes || comp.value);
      if (lbl) registerNamedNet(lbl, `${comp.id}:p`);
    } else if (comp.type === 'VCC') {
      const lbl = cleanLabel(comp.refDes || comp.value || 'VCC');
      const vccKey = `${comp.id}:vcc`;
      const existing = vccByLabel.get(lbl);
      if (existing) {
        uf.union(existing.key, vccKey);
      } else {
        vccByLabel.set(lbl, { key: vccKey, comp });
      }
    }
  }

  for (const w of sheet.wires) {
    if (w.netLabel?.trim()) {
      registerNamedNet(cleanLabel(w.netLabel), `wire:${w.id}`);
    }
  }

  const hasExplicitGround = gndKeys.length > 0;
  const hasSignalFlowBlocks = sheet.components.some(
    (c) => c.type.startsWith('LOGIC_') || c.type.startsWith('CTRL_'),
  );
  // Signal-flow control diagrams and logic circuits implicitly reference node 0 without requiring a GND symbol
  const hasGround = hasExplicitGround || hasSignalFlowBlocks;
  for (let i = 1; i < gndKeys.length; i++) {
    uf.union(gndKeys[0], gndKeys[i]);
  }
  const gndRoot = hasExplicitGround ? uf.find(gndKeys[0]) : null;

  // 5. Assign sequential integer node IDs (0 = GND, 1..N = non-ground nets)
  const rootToNode = new Map<string, number>();
  if (gndRoot) rootToNode.set(gndRoot, 0);

  let nextNodeId = 1;
  const getNodeId = (key: string): number => {
    const r = uf.find(key);
    let id = rootToNode.get(r);
    if (id === undefined) {
      id = nextNodeId++;
      rootToNode.set(r, id);
    }
    return id;
  };

  const pinToNode = new Map<string, number>();
  const wireToNode = new Map<string, number>();
  const nodePositions: Record<number, Point> = {};
  const nodeLabels: Record<number, string> = {};
  if (hasGround) nodeLabels[0] = 'GND';

  for (const pe of pins) {
    const nid = getNodeId(pe.key);
    pinToNode.set(pe.key, nid);
    if (!nodePositions[nid]) nodePositions[nid] = pe.pos;
  }

  for (const w of sheet.wires) {
    const nid = getNodeId(`wire:${w.id}`);
    wireToNode.set(w.id, nid);
    if (!nodePositions[nid] && w.points.length > 0) {
      nodePositions[nid] = w.points[Math.floor(w.points.length / 2)];
    }
    if (nid !== 0 && w.netLabel?.trim() && !nodeLabels[nid]) {
      nodeLabels[nid] = cleanLabel(w.netLabel);
    }
  }

  // Prefer human-friendly labels from PORT, NET_LABEL, VCC, TEST_POINT
  for (const comp of sheet.components) {
    if (
      comp.type === 'PORT' ||
      comp.type === 'JUNCTION_NODE' ||
      comp.type === 'NET_LABEL' ||
      comp.type === 'TEST_POINT' ||
      comp.type === 'VCC'
    ) {
      const pinId = comp.type === 'VCC' ? 'vcc' : 'p';
      const nid = pinToNode.get(`${comp.id}:${pinId}`);
      if (nid !== undefined && nid !== 0) {
        const lbl = cleanLabel(comp.refDes || comp.value);
        if (lbl) {
          nodeLabels[nid] = lbl;
          const pos = pinPosMap.get(`${comp.id}:${pinId}`);
          if (pos) nodePositions[nid] = pos;
        }
      }
    }
  }

  let nodeCount = nextNodeId - 1;
  for (let nid = 1; nid <= nodeCount; nid++) {
    if (!nodeLabels[nid]) nodeLabels[nid] = `N${nid}`;
  }

  // 6. Emit MNA elements for supported Stage 2A components
  const elements: NetlistElement[] = [];
  const emittedVccNodes = new Set<number>();

  const pinNode = (compId: string, pinId: string): number =>
    pinToNode.get(`${compId}:${pinId}`) ?? 0;

  for (const comp of sheet.components) {
    const refDes = cleanLabel(comp.refDes) || comp.id;

    switch (comp.type) {
      // Passive resistors
      case 'RESISTOR':
      case 'VARIABLE_RESISTOR':
      case 'TRIMMER_RESISTOR':
      case 'THERMISTOR':
      case 'LDR':
      case 'LAMP':
      case 'SPEAKER': {
        const fallback = comp.type === 'SPEAKER' ? 8 : comp.type === 'LAMP' ? 100 : 1000;
        const rawVal = parseEngineeringValue(comp.value);
        const resistance = Math.max(1e-6, rawVal !== null && rawVal > 0 ? rawVal : fallback);
        elements.push({
          kind: 'resistor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, '1'),
          n2: pinNode(comp.id, '2'),
          resistance,
        });
        break;
      }

      case 'POTENTIOMETER': {
        const rawVal = parseEngineeringValue(comp.value);
        const totalR = Math.max(1e-3, rawVal !== null && rawVal > 0 ? rawVal : 10_000);
        const alpha = Math.max(0.001, Math.min(0.999, comp.props.sim?.wiperPosition ?? 0.5));
        const n1 = pinNode(comp.id, '1');
        const n2 = pinNode(comp.id, '2');
        const nw = pinNode(comp.id, 'w');
        elements.push(
          {
            kind: 'resistor',
            componentId: `${comp.id}__a`,
            refDes: `${refDes}(1-W)`,
            n1,
            n2: nw,
            resistance: totalR * alpha,
          },
          {
            kind: 'resistor',
            componentId: `${comp.id}__b`,
            refDes: `${refDes}(W-2)`,
            n1: nw,
            n2,
            resistance: totalR * (1 - alpha),
          },
        );
        break;
      }

      // Capacitors
      case 'CAPACITOR':
      case 'VARIABLE_CAPACITOR':
      case 'TRIMMER_CAPACITOR':
      case 'CAPACITOR_POL': {
        const rawVal = parseEngineeringValue(comp.value);
        const capacitance = Math.max(1e-15, rawVal !== null && rawVal > 0 ? rawVal : 1e-6);
        const p1 = comp.type === 'CAPACITOR_POL' ? 'pos' : '1';
        const p2 = comp.type === 'CAPACITOR_POL' ? 'neg' : '2';
        elements.push({
          kind: 'capacitor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, p1),
          n2: pinNode(comp.id, p2),
          capacitance,
        });
        break;
      }

      // Inductors
      case 'INDUCTOR':
      case 'INDUCTOR_CORE':
      case 'VARIABLE_INDUCTOR': {
        const rawVal = parseEngineeringValue(comp.value);
        const inductance = Math.max(1e-12, rawVal !== null && rawVal > 0 ? rawVal : 1e-3);
        elements.push({
          kind: 'inductor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, '1'),
          n2: pinNode(comp.id, '2'),
          inductance,
        });
        break;
      }

      // Switches & fuse
      case 'SWITCH_SPST':
      case 'PUSH_BUTTON': {
        const closed =
          comp.type === 'PUSH_BUTTON'
            ? comp.props.pushButtonType === 'nc'
              ? !comp.props.switchClosed
              : Boolean(comp.props.switchClosed)
            : Boolean(comp.props.switchClosed);
        elements.push({
          kind: 'resistor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, '1'),
          n2: pinNode(comp.id, '2'),
          resistance: closed ? 1e-3 : 1e9,
        });
        break;
      }

      case 'SWITCH_SPDT': {
        const isUp = (comp.props.switchPosition ?? 'up') === 'up';
        const nCom = pinNode(comp.id, 'com');
        elements.push(
          {
            kind: 'resistor',
            componentId: `${comp.id}__t1`,
            refDes: `${refDes}(1)`,
            n1: nCom,
            n2: pinNode(comp.id, 't1'),
            resistance: isUp ? 1e-3 : 1e9,
          },
          {
            kind: 'resistor',
            componentId: `${comp.id}__t2`,
            refDes: `${refDes}(2)`,
            n1: nCom,
            n2: pinNode(comp.id, 't2'),
            resistance: isUp ? 1e9 : 1e-3,
          },
        );
        break;
      }

      case 'FUSE': {
        elements.push({
          kind: 'resistor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, '1'),
          n2: pinNode(comp.id, '2'),
          resistance: 1e-3,
        });
        break;
      }

      // Independent voltage sources
      case 'DC_VOLTAGE':
      case 'BATTERY':
      case 'AC_VOLTAGE':
      case 'PULSE_SOURCE': {
        elements.push({
          kind: 'vsource',
          componentId: comp.id,
          refDes,
          nPos: pinNode(comp.id, 'pos'),
          nNeg: pinNode(comp.id, 'neg'),
          excitation: buildSourceExcitation(comp, 'voltage'),
        });
        break;
      }

      case 'VCC': {
        const nVcc = pinNode(comp.id, 'vcc');
        if (nVcc !== 0 && !emittedVccNodes.has(nVcc)) {
          emittedVccNodes.add(nVcc);
          const parsedV = parseEngineeringValue(comp.value);
          const v = comp.props.sim?.dcValue ?? parsedV ?? 5;
          elements.push({
            kind: 'vsource',
            componentId: comp.id,
            refDes,
            nPos: nVcc,
            nNeg: 0,
            excitation: {
              waveform: 'dc',
              dcValue: v,
              amplitude: 0,
              frequency: 1000,
              phaseDeg: 0,
              dcOffset: v,
              pulseLow: v,
              pulseHigh: v,
              dutyCycle: 0.5,
              acMagnitude: 0,
              acPhaseDeg: 0,
            },
          });
        }
        break;
      }

      case 'PORT': {
        if (comp.props.sim?.portMode === 'source') {
          const nPort = pinNode(comp.id, 'p');
          elements.push({
            kind: 'vsource',
            componentId: comp.id,
            refDes,
            nPos: nPort,
            nNeg: 0,
            excitation: buildSourceExcitation(comp, 'voltage'),
          });
        }
        break;
      }

      case 'CURRENT_SOURCE': {
        elements.push({
          kind: 'isource',
          componentId: comp.id,
          refDes,
          nPos: pinNode(comp.id, 'pos'),
          nNeg: pinNode(comp.id, 'neg'),
          excitation: buildSourceExcitation(comp, 'current'),
        });
        break;
      }

      case 'OPAMP':
      case 'COMPARATOR': {
        const swap = Boolean(comp.props.opampSwapInputs);
        const nPlus = pinNode(comp.id, swap ? 'in_top' : 'in_bot');
        const nMinus = pinNode(comp.id, swap ? 'in_bot' : 'in_top');
        const nOut = pinNode(comp.id, 'out');
        const isComp = comp.type === 'COMPARATOR';
        const hasPowerPins = Boolean(comp.props.opampPowerPins);
        const nVp = hasPowerPins ? pinNode(comp.id, 'vp') : undefined;
        const nVn = hasPowerPins ? pinNode(comp.id, 'vn') : undefined;
        elements.push({
          kind: 'opamp',
          componentId: comp.id,
          refDes,
          nPlus,
          nMinus,
          nOut,
          gain: comp.props.sim?.openLoopGain ?? (isComp ? 1e5 : 1e6),
          railHigh: comp.props.sim?.railHigh ?? (isComp ? 5 : undefined),
          railLow: comp.props.sim?.railLow ?? (isComp ? 0 : undefined),
          nVp,
          nVn,
          isComparator: isComp,
        });
        break;
      }

      // Stage 2B Semiconductors: Diodes, MOSFETs, BJTs
      case 'DIODE':
      case 'LED':
      case 'SCHOTTKY_DIODE':
      case 'ZENER_DIODE':
      case 'PHOTODIODE': {
        const parsedVal = parseEngineeringValue(comp.value);
        let is = 1e-14;
        let n = 1.0;
        let zenerVoltage: number | undefined;
        if (comp.type === 'LED') {
          is = 1e-19;
          n = 1.8;
        } else if (comp.type === 'SCHOTTKY_DIODE') {
          is = 1e-8;
          n = 1.05;
        } else if (comp.type === 'ZENER_DIODE') {
          zenerVoltage = Math.max(0.5, comp.props.sim?.zenerVoltage ?? parsedVal ?? 5.1);
        }
        elements.push({
          kind: 'diode',
          componentId: comp.id,
          refDes,
          nA: pinNode(comp.id, 'a'),
          nK: pinNode(comp.id, 'k'),
          is,
          n,
          zenerVoltage,
        });
        break;
      }

      case 'MOSFET_N':
      case 'MOSFET_P': {
        elements.push({
          kind: 'mosfet',
          componentId: comp.id,
          refDes,
          polarity: comp.type === 'MOSFET_N' ? 'n' : 'p',
          nG: pinNode(comp.id, 'g'),
          nD: pinNode(comp.id, 'd'),
          nS: pinNode(comp.id, 's'),
          vth: Math.abs(comp.props.sim?.mosVth ?? 1.0),
          kp: Math.max(1e-6, comp.props.sim?.mosKp ?? 2e-3),
          lambda: Math.max(0, comp.props.sim?.mosLambda ?? 0.02),
        });
        break;
      }

      case 'BJT_NPN':
      case 'BJT_PNP': {
        elements.push({
          kind: 'bjt',
          componentId: comp.id,
          refDes,
          polarity: comp.type === 'BJT_NPN' ? 'npn' : 'pnp',
          nB: pinNode(comp.id, 'b'),
          nC: pinNode(comp.id, 'c'),
          nE: pinNode(comp.id, 'e'),
          is: 1e-14,
          betaF: Math.max(1, comp.props.sim?.bjtBeta ?? 100),
          betaR: 2,
        });
        break;
      }

      case 'BUFFER_AMP': {
        elements.push({
          kind: 'opamp',
          componentId: comp.id,
          refDes,
          nPlus: pinNode(comp.id, 'in'),
          nMinus: 0,
          nOut: pinNode(comp.id, 'out'),
          gain: 1,
        });
        break;
      }

      case 'VOLTMETER':
      case 'OSCILLOSCOPE': {
        elements.push({
          kind: 'resistor',
          componentId: comp.id,
          refDes,
          n1: pinNode(comp.id, '1'),
          n2: pinNode(comp.id, '2'),
          resistance: 1e9,
          isVoltmeter: true,
        });
        break;
      }

      case 'AMMETER': {
        elements.push({
          kind: 'vsource',
          componentId: comp.id,
          refDes,
          nPos: pinNode(comp.id, '1'),
          nNeg: pinNode(comp.id, '2'),
          excitation: {
            waveform: 'dc',
            dcValue: 0,
            amplitude: 0,
            frequency: 1000,
            phaseDeg: 0,
            dcOffset: 0,
            pulseLow: 0,
            pulseHigh: 0,
            dutyCycle: 0.5,
            acMagnitude: 0,
            acPhaseDeg: 0,
          },
          isAmmeter: true,
        });
        break;
      }

      // Stage 2C: Mixed-Signal Digital Logic Gates
      case 'LOGIC_AND':
      case 'LOGIC_OR':
      case 'LOGIC_NOT':
      case 'LOGIC_NAND':
      case 'LOGIC_NOR':
      case 'LOGIC_XOR':
      case 'LOGIC_XNOR':
      case 'LOGIC_BUF': {
        const op = comp.type.slice('LOGIC_'.length) as LogicGateOp;
        const vHigh = comp.props.sim?.logicVHigh ?? 5;
        const vLow = comp.props.sim?.logicVLow ?? 0;
        const vTh = comp.props.sim?.logicThreshold ?? 0.5 * (vHigh + vLow);
        const rOut = Math.max(1, comp.props.sim?.logicRout ?? 50);
        const isUnary = op === 'NOT' || op === 'BUF';
        elements.push({
          kind: 'logic_gate',
          componentId: comp.id,
          refDes,
          op,
          nA: pinNode(comp.id, 'a'),
          nB: isUnary ? undefined : pinNode(comp.id, 'b'),
          nOut: pinNode(comp.id, 'y'),
          vHigh,
          vLow,
          vTh,
          rOut,
        });
        break;
      }

      // Stage 2C: Control Theory Block Diagram Elements
      case 'CTRL_SUM': {
        const portDefs: { pinId: string; sign: SumPortSign }[] = [
          { pinId: 'left', sign: comp.props.sumLeftSign ?? '+' },
          { pinId: 'right', sign: comp.props.sumRightSign ?? 'out' },
          { pinId: 'top', sign: comp.props.sumTopSign ?? 'none' },
          { pinId: 'bottom', sign: comp.props.sumBottomSign ?? '-' },
        ];
        const outDef = portDefs.find((pd) => pd.sign === 'out') ?? portDefs[1];
        const inputs: { node: number; sign: 1 | -1 }[] = [];
        for (const pd of portDefs) {
          if (pd.sign === '+' || pd.sign === '-') {
            inputs.push({ node: pinNode(comp.id, pd.pinId), sign: pd.sign === '+' ? 1 : -1 });
          }
        }
        elements.push({
          kind: 'ctrl_sum',
          componentId: comp.id,
          refDes: refDes || 'Σ',
          inputs,
          nOut: pinNode(comp.id, outDef.pinId),
        });
        break;
      }

      case 'CTRL_GAIN': {
        const parsedK = parseEngineeringValue(comp.value);
        const k = comp.props.sim?.ctrlGain ?? parsedK ?? 1;
        elements.push({
          kind: 'ctrl_tf',
          componentId: comp.id,
          refDes: refDes || comp.value || 'K',
          nIn: pinNode(comp.id, 'in'),
          nOut: pinNode(comp.id, 'out'),
          tf: { num: [k], den: [1] },
        });
        break;
      }

      case 'CTRL_INTEGRATOR': {
        const parsedTf = parseTransferFunction(comp.value);
        const k =
          comp.props.sim?.ctrlGain ??
          (parsedTf && parsedTf.den.length === 2 && parsedTf.den[1] === 0
            ? parsedTf.num[parsedTf.num.length - 1] / parsedTf.den[0]
            : undefined) ??
          1;
        elements.push({
          kind: 'ctrl_tf',
          componentId: comp.id,
          refDes: refDes || comp.value || '1/s',
          nIn: pinNode(comp.id, 'in'),
          nOut: pinNode(comp.id, 'out'),
          tf: { num: [k], den: [1, 0] },
        });
        break;
      }

      case 'CTRL_BLOCK': {
        const customNum = parseCoeffList(comp.props.sim?.ctrlNum);
        const customDen = parseCoeffList(comp.props.sim?.ctrlDen);
        let tf: TransferFunction;
        if (customNum && customDen && customDen.some((c) => Math.abs(c) > 1e-15)) {
          tf = { num: customNum, den: customDen };
        } else {
          tf = parseTransferFunction(comp.value) ?? { num: [1], den: [1] };
        }
        elements.push({
          kind: 'ctrl_tf',
          componentId: comp.id,
          refDes: refDes || comp.value || 'G(s)',
          nIn: pinNode(comp.id, 'in'),
          nOut: pinNode(comp.id, 'out'),
          tf,
        });
        break;
      }

      case 'CTRL_SATURATION': {
        const satMin = comp.props.sim?.ctrlSatMin ?? -1;
        const satMax = comp.props.sim?.ctrlSatMax ?? 1;
        elements.push({
          kind: 'ctrl_sat',
          componentId: comp.id,
          refDes: refDes || 'SAT',
          nIn: pinNode(comp.id, 'in'),
          nOut: pinNode(comp.id, 'out'),
          satMin,
          satMax,
        });
        break;
      }

      case 'IC_GENERIC': {
        const subcktText = comp.props.spiceSubckt?.trim();
        if (!subcktText) {
          // Open-circuit (R = infinity) when no SPICE model is attached — valid schematic IC!
          break;
        }
        const lib = parseSpiceLibrary(subcktText);
        for (const gw of lib.warnings) {
          diagnostics.push({ severity: 'warning', componentId: comp.id, message: gw });
        }
        const compPins = getComponentPins(comp);
        const pinMap = comp.props.spicePinMap;
        const selectedSub = comp.props.spiceSubcktName
          ? lib.subckts.find(
              (s) => s.name.toUpperCase() === comp.props.spiceSubcktName!.toUpperCase(),
            )
          : lib.subckts[0];
        if (!selectedSub) {
          diagnostics.push({
            severity: 'warning',
            componentId: comp.id,
            message: `素子 "${refDes}" の SPICE テキストに有効な .SUBCKT 定義が見つからないため開放（R = ∞）として扱いました。`,
          });
          break;
        }
        const extNodes = selectedSub.ports.map((portName, idx) => {
          const mappedPinId = pinMap?.[idx];
          const matchedPin =
            (mappedPinId ? compPins.find((p) => p.id === mappedPinId) : undefined) ??
            compPins.find((p) => p.name.toUpperCase() === portName.toUpperCase()) ??
            compPins[idx];
          return matchedPin ? pinNode(comp.id, matchedPin.id) : 0;
        });
        const subWarnings: string[] = [];
        expandSpiceSubcktToNetlist(
          lib,
          selectedSub.name,
          extNodes,
          comp.id,
          refDes || selectedSub.name,
          (label) => {
            const nid = ++nodeCount;
            nodeLabels[nid] = label;
            nodePositions[nid] = { x: comp.x, y: comp.y };
            return nid;
          },
          elements,
          subWarnings,
        );
        for (const sw of subWarnings) {
          diagnostics.push({ severity: 'warning', componentId: comp.id, message: sw });
        }
        break;
      }

      // Annotations, grounds, test points -> no MNA element needed
      case 'GND':
      case 'GND_SIGNAL':
      case 'GND_CHASSIS':
      case 'JUNCTION_NODE':
      case 'NET_LABEL':
      case 'TEST_POINT':
      case 'VOLTAGE_ARROW':
      case 'CURRENT_ARROW':
      case 'TEXT_LABEL':
      case 'FRAME_BOX':
      case 'CTRL_BRANCH':
        break;

      // Remaining specialized symbols (DSP/RTL/SCR/JFET/Transformer) not yet modeled
      default: {
        diagnostics.push({
          severity: 'warning',
          componentId: comp.id,
          message: `素子 "${refDes}" (${comp.type}) は現在の解析モデルでは未対応のため無視されました。`,
        });
        break;
      }
    }
  }

  if (!hasGround) {
    diagnostics.push({
      severity: 'error',
      message: 'GND（接地）が回路に配置されていません。解析するには GND 記号を接続してください。',
    });
  }

  return {
    hasGround,
    nodeCount,
    nodeLabels,
    nodePositions,
    pinToNode,
    wireToNode,
    elements,
    diagnostics,
  };
}
