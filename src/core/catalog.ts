import {
  ComponentCategory,
  ComponentInstance,
  ComponentProps,
  ComponentSubcategory,
  ComponentType,
  CustomIcPinSpec,
  PinDef,
  PinSide,
  Point,
  Rect,
  Rotation,
  SymbolStandard,
} from './types';

export const DEFAULT_IC_PINS: CustomIcPinSpec[] = [
  { id: 'p1', name: 'IN', number: '1', side: 'left' },
  { id: 'p2', name: 'GND', number: '2', side: 'left' },
  { id: 'p3', name: 'OUT', number: '3', side: 'right' },
  { id: 'p4', name: 'VCC', number: '4', side: 'right' },
];

function computeIcGridOffsets(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  if (count % 2 === 1) {
    const half = (count - 1) / 2;
    return Array.from({ length: count }, (_, i) => (i - half) * 20);
  }
  const half = count / 2;
  const out: number[] = [];
  for (let i = -half; i <= half; i++) {
    if (i !== 0) out.push(i * 20);
  }
  return out;
}

export interface GenericIcLayout {
  halfW: number;
  halfH: number;
  pins: (PinDef & { number?: string })[];
}

/** Compute symmetric, 20px-grid-aligned body box & pin coordinates for `IC_GENERIC`. */
export function computeGenericIcLayout(comp: ComponentInstance): GenericIcLayout {
  const specs =
    comp.props.icPins && comp.props.icPins.length > 0 ? comp.props.icPins : DEFAULT_IC_PINS;
  const bySide: Record<PinSide, CustomIcPinSpec[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  for (const s of specs) {
    bySide[s.side]?.push(s);
  }

  const leftOff = computeIcGridOffsets(bySide.left.length);
  const rightOff = computeIcGridOffsets(bySide.right.length);
  const topOff = computeIcGridOffsets(bySide.top.length);
  const bottomOff = computeIcGridOffsets(bySide.bottom.length);

  const maxAbsLR = Math.max(
    0,
    ...leftOff.map((v) => Math.abs(v)),
    ...rightOff.map((v) => Math.abs(v)),
  );
  const maxAbsTB = Math.max(
    0,
    ...topOff.map((v) => Math.abs(v)),
    ...bottomOff.map((v) => Math.abs(v)),
  );

  // Give extra horizontal breathing room when both left and right walls carry pin names
  const autoMinHalfW = bySide.left.length > 0 && bySide.right.length > 0 ? 40 : 40;
  const manualHalfW =
    comp.props.icWidth && comp.props.icWidth > 0
      ? Math.max(40, Math.round(comp.props.icWidth / 40) * 20)
      : 0;
  const manualHalfH =
    comp.props.icHeight && comp.props.icHeight > 0
      ? Math.max(40, Math.round(comp.props.icHeight / 40) * 20)
      : 0;

  const halfW = Math.max(autoMinHalfW, maxAbsTB + 20, manualHalfW);
  const halfH = Math.max(40, maxAbsLR + 20, manualHalfH);

  const pins: (PinDef & { number?: string })[] = [];
  bySide.left.forEach((s, i) => {
    pins.push({
      id: s.id,
      name: s.name,
      number: s.number,
      dx: -(halfW + 20),
      dy: leftOff[i],
      side: 'left',
    });
  });
  bySide.right.forEach((s, i) => {
    pins.push({
      id: s.id,
      name: s.name,
      number: s.number,
      dx: halfW + 20,
      dy: rightOff[i],
      side: 'right',
    });
  });
  bySide.top.forEach((s, i) => {
    pins.push({
      id: s.id,
      name: s.name,
      number: s.number,
      dx: topOff[i],
      dy: -(halfH + 20),
      side: 'top',
    });
  });
  bySide.bottom.forEach((s, i) => {
    pins.push({
      id: s.id,
      name: s.name,
      number: s.number,
      dx: bottomOff[i],
      dy: halfH + 20,
      side: 'bottom',
    });
  });

  return { halfW, halfH, pins };
}

export const GRID_SIZE = 20;

export function snapToGrid(v: number, gridSize = GRID_SIZE): number {
  return Math.round(v / gridSize) * gridSize;
}

export interface CatalogEntry {
  type: ComponentType;
  name: string;
  shortName: string;
  category: ComponentCategory;
  subcategory: ComponentSubcategory;
  description: string;
  width: number;
  height: number;
  refPrefix: string;
  defaultValue: string;
  defaultProps: ComponentProps;
  /** Whether this component is a horizontal two-terminal bipole */
  isTwoTerminal?: boolean;
  /** Whether this component is a vertical two-terminal source */
  isTwoTerminalSource?: boolean;
}

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  annotation: '端子・ラベル・注釈',
  passive: '受動素子 (R / L / C)',
  sources: '電源・接地',
  semiconductors: '半導体 (ダイオード / Tr)',
  analog_ic: 'オペアンプ・計器',
  digital: '論理ゲート (デジタル)',
  dsp_rtl: '信号処理・RTL (DSP / データパス)',
  control: '制御・ブロック線図',
};

export const ORDERED_CATEGORIES: ComponentCategory[] = [
  'annotation',
  'passive',
  'sources',
  'semiconductors',
  'analog_ic',
  'digital',
  'dsp_rtl',
  'control',
];

export const SUBCATEGORY_LABELS: Record<ComponentSubcategory, string> = {
  terminals: '端子・ノード',
  arrows: '電圧・電流矢印',
  notes: 'テキスト注釈',
  resistors: '抵抗',
  capacitors: 'コンデンサ',
  inductors: 'インダクタ・トランス',
  switches: 'スイッチ・保護・変換器',
  voltage_sources: '電圧源・電池',
  current_sources: '電流源',
  ground_rails: '接地・電源レール',
  diodes: 'ダイオード',
  bjt: 'バイポーラトランジスタ (BJT)',
  fet: '電界効果トランジスタ (FET)',
  thyristors: 'サイリスタ',
  amplifiers: 'オペアンプ・増幅器',
  meters: '計測器',
  basic_gates: '基本論理ゲート',
  compound_gates: '複合・否定ゲート',
  dsp_ops: '演算器 (加算・乗算)',
  dsp_delay: '遅延・レート変換',
  rtl_datapath: 'RTL データパス',
  blocks: 'ブロック・演算要素',
};

export const CATEGORY_SUBCATEGORIES: Record<ComponentCategory, ComponentSubcategory[]> = {
  annotation: ['terminals', 'arrows', 'notes'],
  passive: ['resistors', 'capacitors', 'inductors', 'switches'],
  sources: ['voltage_sources', 'current_sources', 'ground_rails'],
  semiconductors: ['diodes', 'bjt', 'fet', 'thyristors'],
  analog_ic: ['amplifiers', 'meters'],
  digital: ['basic_gates', 'compound_gates'],
  dsp_rtl: ['dsp_ops', 'dsp_delay', 'rtl_datapath'],
  control: ['blocks'],
};

export const STANDARD_LABELS: Record<SymbolStandard, string> = {
  iec: 'IEC / JIS (現行)',
  ieee: 'IEEE / ANSI',
  'jis-legacy': '旧JIS (慣用)',
};

export const COMPONENT_CATALOG: Record<ComponentType, CatalogEntry> = {
  // --- Wiring & Annotations ---
  PORT: {
    type: 'PORT',
    name: '入出力端子 (Port)',
    shortName: 'Port',
    category: 'annotation',
    subcategory: 'terminals',
    description: '白丸 / 黒丸の入出力端子 (V_in, V_out など)',
    width: 40,
    height: 40,
    refPrefix: 'V_{in}',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, filledPort: false, labelPosition: 'left' },
  },
  JUNCTION_NODE: {
    type: 'JUNCTION_NODE',
    name: '並列接続節点 (Node)',
    shortName: '•',
    category: 'annotation',
    subcategory: 'terminals',
    description: '複数配線を等電位で並列分岐させる接続節点（同ラベルで遠隔等電位接続も可）',
    width: 24,
    height: 24,
    refPrefix: '',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  NET_LABEL: {
    type: 'NET_LABEL',
    name: 'ノードラベル',
    shortName: 'Net',
    category: 'annotation',
    subcategory: 'terminals',
    description: '電位名・ノード名ラベル',
    width: 40,
    height: 24,
    refPrefix: 'V_A',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'top' },
  },
  TEST_POINT: {
    type: 'TEST_POINT',
    name: 'テストポイント (TP)',
    shortName: 'TP',
    category: 'annotation',
    subcategory: 'terminals',
    description: '測定用チェック端子',
    width: 40,
    height: 40,
    refPrefix: 'TP',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'top' },
  },
  VOLTAGE_ARROW: {
    type: 'VOLTAGE_ARROW',
    name: '電圧矢印 (V)',
    shortName: 'V↕',
    category: 'annotation',
    subcategory: 'arrows',
    description: '端子間・素子間の電圧を示す矢印 (弧状/直線/両矢印)',
    width: 36,
    height: 80,
    refPrefix: 'V_1',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      arrowStyle: 'curved',
      arrowLength: 80,
      voltageArrowPolarity: false,
      labelPosition: 'right',
    },
  },
  CURRENT_ARROW: {
    type: 'CURRENT_ARROW',
    name: '電流矢印 (I)',
    shortName: 'I→',
    category: 'annotation',
    subcategory: 'arrows',
    description: '電流の向きと記号を示す注釈矢印',
    width: 60,
    height: 28,
    refPrefix: 'I_1',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      arrowLength: 60,
      labelPosition: 'top',
    },
  },
  TEXT_LABEL: {
    type: 'TEXT_LABEL',
    name: '数式テキスト注釈',
    shortName: 'Text',
    category: 'annotation',
    subcategory: 'notes',
    description: '回路図上の自由テキスト・数式注記',
    width: 100,
    height: 28,
    refPrefix: '',
    defaultValue: 'V_{out} = -\\frac{R_f}{R_1} V_{in}',
    defaultProps: { showRefDes: false, showValue: true, fontSize: 14, labelPosition: 'auto' },
  },
  FRAME_BOX: {
    type: 'FRAME_BOX',
    name: '囲み枠線 (Frame)',
    shortName: 'Frame',
    category: 'annotation',
    subcategory: 'notes',
    description: '機能ブロックや領域を囲む注釈枠線（実線・破線・点線）',
    width: 240,
    height: 160,
    refPrefix: '',
    defaultValue: '',
    defaultProps: {
      showRefDes: false,
      showValue: true,
      frameWidth: 240,
      frameHeight: 160,
      frameLineStyle: 'dashed',
      frameRadius: 6,
      frameTitlePosition: 'top-left',
      fontSize: 12,
      labelPosition: 'auto',
    },
  },

  // --- Passive: Resistors ---
  RESISTOR: {
    type: 'RESISTOR',
    name: '抵抗器 (Resistor)',
    shortName: 'R',
    category: 'passive',
    subcategory: 'resistors',
    description: '固定抵抗器 (IEC矩形 / IEEE・旧JISジグザグ)',
    width: 80,
    height: 40,
    refPrefix: 'R',
    defaultValue: '10k\\Omega',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  VARIABLE_RESISTOR: {
    type: 'VARIABLE_RESISTOR',
    name: '可変抵抗 (Variable R)',
    shortName: 'VR',
    category: 'passive',
    subcategory: 'resistors',
    description: '2端子可変抵抗器 / レオスタット (斜め矢印)',
    width: 80,
    height: 44,
    refPrefix: 'VR',
    defaultValue: '10k\\Omega',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  TRIMMER_RESISTOR: {
    type: 'TRIMMER_RESISTOR',
    name: '半固定抵抗 (Trimmer)',
    shortName: 'RV',
    category: 'passive',
    subcategory: 'resistors',
    description: '2端子半固定抵抗器 / プリセット抵抗 (T字バー)',
    width: 80,
    height: 44,
    refPrefix: 'RV',
    defaultValue: '10k\\Omega',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  POTENTIOMETER: {
    type: 'POTENTIOMETER',
    name: '摺動抵抗 (Potentiometer)',
    shortName: 'POT',
    category: 'passive',
    subcategory: 'resistors',
    description: '3端子摺動抵抗 / ポテンショメータ (ワイパー端子付き)',
    width: 80,
    height: 80,
    refPrefix: 'VR',
    defaultValue: '10k\\Omega',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
  },
  THERMISTOR: {
    type: 'THERMISTOR',
    name: 'サーミスタ (Thermistor)',
    shortName: 'TH',
    category: 'passive',
    subcategory: 'resistors',
    description: '温度依存抵抗 (NTC / PTC)',
    width: 80,
    height: 44,
    refPrefix: 'TH',
    defaultValue: '10k\\Omega',
    defaultProps: {
      showRefDes: true,
      showValue: true,
      thermistorType: 'ntc',
      labelPosition: 'auto',
    },
    isTwoTerminal: true,
  },
  LDR: {
    type: 'LDR',
    name: '光導電セル (LDR / CdS)',
    shortName: 'LDR',
    category: 'passive',
    subcategory: 'resistors',
    description: 'フォトレジスタ (受光矢印付き抵抗)',
    width: 80,
    height: 48,
    refPrefix: 'R',
    defaultValue: 'CdS',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },

  // --- Passive: Capacitors ---
  CAPACITOR: {
    type: 'CAPACITOR',
    name: 'コンデンサ (Capacitor)',
    shortName: 'C',
    category: 'passive',
    subcategory: 'capacitors',
    description: '無極性コンデンサ',
    width: 80,
    height: 40,
    refPrefix: 'C',
    defaultValue: '100nF',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  CAPACITOR_POL: {
    type: 'CAPACITOR_POL',
    name: '電解コンデンサ (Polarized)',
    shortName: 'C+',
    category: 'passive',
    subcategory: 'capacitors',
    description: '極性ありコンデンサ (+ / -)',
    width: 80,
    height: 40,
    refPrefix: 'C',
    defaultValue: '10\\mu F',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  VARIABLE_CAPACITOR: {
    type: 'VARIABLE_CAPACITOR',
    name: '可変コンデンサ (バリコン)',
    shortName: 'VC',
    category: 'passive',
    subcategory: 'capacitors',
    description: '容量可変コンデンサ (斜め矢印)',
    width: 80,
    height: 44,
    refPrefix: 'VC',
    defaultValue: '50pF',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  TRIMMER_CAPACITOR: {
    type: 'TRIMMER_CAPACITOR',
    name: '半固定コンデンサ (トリマ)',
    shortName: 'TC',
    category: 'passive',
    subcategory: 'capacitors',
    description: '調整用トリマコンデンサ (T字バー)',
    width: 80,
    height: 44,
    refPrefix: 'TC',
    defaultValue: '20pF',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },

  // --- Passive: Inductors & Transformers ---
  INDUCTOR: {
    type: 'INDUCTOR',
    name: 'インダクタ (空心コイル)',
    shortName: 'L',
    category: 'passive',
    subcategory: 'inductors',
    description: '空心コイル / インダクタ',
    width: 80,
    height: 40,
    refPrefix: 'L',
    defaultValue: '10mH',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  INDUCTOR_CORE: {
    type: 'INDUCTOR_CORE',
    name: '鉄心入りインダクタ',
    shortName: 'L_c',
    category: 'passive',
    subcategory: 'inductors',
    description: '磁気コア (鉄心) 付きコイル',
    width: 80,
    height: 44,
    refPrefix: 'L',
    defaultValue: '100mH',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  VARIABLE_INDUCTOR: {
    type: 'VARIABLE_INDUCTOR',
    name: '可変インダクタ',
    shortName: 'VL',
    category: 'passive',
    subcategory: 'inductors',
    description: 'インダクタンス可変コイル (斜め矢印)',
    width: 80,
    height: 44,
    refPrefix: 'L',
    defaultValue: '10\\mu H',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  TRANSFORMER: {
    type: 'TRANSFORMER',
    name: '変圧器 (Transformer)',
    shortName: 'T',
    category: 'passive',
    subcategory: 'inductors',
    description: '鉄心入り2巻線トランス (4端子)',
    width: 80,
    height: 80,
    refPrefix: 'T',
    defaultValue: '1:n',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
  },

  // --- Passive: Switches, Protection & Transducers ---
  SWITCH_SPST: {
    type: 'SWITCH_SPST',
    name: 'スイッチ (SPST)',
    shortName: 'SW',
    category: 'passive',
    subcategory: 'switches',
    description: '単極単投スイッチ (開閉切替可)',
    width: 80,
    height: 40,
    refPrefix: 'S',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      switchClosed: false,
      labelPosition: 'auto',
    },
    isTwoTerminal: true,
  },
  SWITCH_SPDT: {
    type: 'SWITCH_SPDT',
    name: '切替スイッチ (SPDT)',
    shortName: 'SPDT',
    category: 'passive',
    subcategory: 'switches',
    description: '単極双投 3端子切替スイッチ (上/下接点切替可)',
    width: 80,
    height: 60,
    refPrefix: 'S',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      switchPosition: 'up',
      labelPosition: 'auto',
    },
  },
  PUSH_BUTTON: {
    type: 'PUSH_BUTTON',
    name: '押しボタンスイッチ',
    shortName: 'PB',
    category: 'passive',
    subcategory: 'switches',
    description: 'モーメンタリ押しボタン (常開 NO / 常閉 NC)',
    width: 80,
    height: 44,
    refPrefix: 'SW',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      pushButtonType: 'no',
      labelPosition: 'auto',
    },
    isTwoTerminal: true,
  },
  FUSE: {
    type: 'FUSE',
    name: 'ヒューズ (Fuse)',
    shortName: 'F',
    category: 'passive',
    subcategory: 'switches',
    description: '保護ヒューズ',
    width: 80,
    height: 40,
    refPrefix: 'F',
    defaultValue: '1A',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  CRYSTAL: {
    type: 'CRYSTAL',
    name: '水晶振動子 (XTAL)',
    shortName: 'XTAL',
    category: 'passive',
    subcategory: 'switches',
    description: '水晶発振子 / 圧電共振子',
    width: 80,
    height: 44,
    refPrefix: 'X',
    defaultValue: '16MHz',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  LAMP: {
    type: 'LAMP',
    name: 'ランプ / 電球 (Lamp)',
    shortName: 'LP',
    category: 'passive',
    subcategory: 'switches',
    description: '表示灯 / 白熱電球 (円内×)',
    width: 80,
    height: 44,
    refPrefix: 'L',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  SPEAKER: {
    type: 'SPEAKER',
    name: 'スピーカ (Speaker)',
    shortName: 'SP',
    category: 'passive',
    subcategory: 'switches',
    description: '電気音響変換器 / スピーカ',
    width: 80,
    height: 60,
    refPrefix: 'SP',
    defaultValue: '8\\Omega',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'right' },
  },

  // --- Sources & Power ---
  DC_VOLTAGE: {
    type: 'DC_VOLTAGE',
    name: '直流電圧源 (DC Voltage)',
    shortName: 'VDC',
    category: 'sources',
    subcategory: 'voltage_sources',
    description: '独立直流電圧源 (円形± / 単セル・組電池の慣習図切替可)',
    width: 60,
    height: 80,
    refPrefix: 'V',
    defaultValue: '5V',
    defaultProps: {
      showRefDes: true,
      showValue: true,
      dcSourceStyle: 'auto',
      labelPosition: 'auto',
    },
    isTwoTerminalSource: true,
  },
  BATTERY: {
    type: 'BATTERY',
    name: '直流電池 (平行線記号)',
    shortName: 'BAT',
    category: 'sources',
    subcategory: 'voltage_sources',
    description: '長さの異なる平行線の直流電源記号 (単セル / 組電池)',
    width: 60,
    height: 80,
    refPrefix: 'E',
    defaultValue: '5V',
    defaultProps: {
      showRefDes: true,
      showValue: true,
      batteryStyle: 'single',
      labelPosition: 'auto',
    },
    isTwoTerminalSource: true,
  },
  AC_VOLTAGE: {
    type: 'AC_VOLTAGE',
    name: '交流電圧源 (AC Voltage)',
    shortName: 'VAC',
    category: 'sources',
    subcategory: 'voltage_sources',
    description: '独立正弦波交流電圧源',
    width: 60,
    height: 80,
    refPrefix: 'v',
    defaultValue: 'v_{in}',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
    isTwoTerminalSource: true,
  },
  PULSE_SOURCE: {
    type: 'PULSE_SOURCE',
    name: 'パルス電圧源 (Pulse)',
    shortName: 'VPUL',
    category: 'sources',
    subcategory: 'voltage_sources',
    description: '矩形波・ステップ信号源',
    width: 60,
    height: 80,
    refPrefix: 'v',
    defaultValue: 'v_p(t)',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
    isTwoTerminalSource: true,
  },
  DEP_VOLTAGE: {
    type: 'DEP_VOLTAGE',
    name: '従属電圧源 (Controlled V)',
    shortName: 'E/H',
    category: 'sources',
    subcategory: 'voltage_sources',
    description: 'ひし形従属電圧源 (VCVS / CCVS)',
    width: 60,
    height: 80,
    refPrefix: 'E',
    defaultValue: 'A v_1',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
    isTwoTerminalSource: true,
  },
  CURRENT_SOURCE: {
    type: 'CURRENT_SOURCE',
    name: '独立電流源 (Current)',
    shortName: 'IDC',
    category: 'sources',
    subcategory: 'current_sources',
    description: '独立電流源 (IEC横棒 / 矢印 / 二重丸慣習図切替可)',
    width: 60,
    height: 80,
    refPrefix: 'I',
    defaultValue: '1mA',
    defaultProps: {
      showRefDes: true,
      showValue: true,
      currentSourceStyle: 'auto',
      labelPosition: 'auto',
    },
    isTwoTerminalSource: true,
  },
  DEP_CURRENT: {
    type: 'DEP_CURRENT',
    name: '従属電流源 (Controlled I)',
    shortName: 'G/F',
    category: 'sources',
    subcategory: 'current_sources',
    description: 'ひし形従属電流源 (VCCS / CCCS)',
    width: 60,
    height: 80,
    refPrefix: 'G',
    defaultValue: 'g_m v_{gs}',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
    isTwoTerminalSource: true,
  },
  GND: {
    type: 'GND',
    name: '接地 (GND)',
    shortName: 'GND',
    category: 'sources',
    subcategory: 'ground_rails',
    description: '基準電位 / アース記号 (3本線)',
    width: 40,
    height: 40,
    refPrefix: 'GND',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
  },
  GND_SIGNAL: {
    type: 'GND_SIGNAL',
    name: '信号接地 (三角アース)',
    shortName: 'SGND',
    category: 'sources',
    subcategory: 'ground_rails',
    description: 'アナログ基準電位 / シグナルグランド',
    width: 40,
    height: 40,
    refPrefix: 'SGND',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
  },
  GND_CHASSIS: {
    type: 'GND_CHASSIS',
    name: 'シャーシ接地 (Chassis)',
    shortName: 'FG',
    category: 'sources',
    subcategory: 'ground_rails',
    description: 'フレームグランド / 筐体接地',
    width: 40,
    height: 40,
    refPrefix: 'FG',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
  },
  VCC: {
    type: 'VCC',
    name: '電源レール (VDD / VCC)',
    shortName: 'VDD',
    category: 'sources',
    subcategory: 'ground_rails',
    description: '正負電源シンボル (V_DD, V_CC など)',
    width: 40,
    height: 40,
    refPrefix: 'V_{DD}',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, vccStyle: 'bar', labelPosition: 'top' },
  },

  // --- Semiconductors: Diodes ---
  DIODE: {
    type: 'DIODE',
    name: 'ダイオード (Diode)',
    shortName: 'D',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: '一般整流・スイッチングダイオード',
    width: 80,
    height: 40,
    refPrefix: 'D',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  ZENER_DIODE: {
    type: 'ZENER_DIODE',
    name: 'ツェナーダイオード',
    shortName: 'ZD',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: '定電圧ダイオード (Zener)',
    width: 80,
    height: 40,
    refPrefix: 'D',
    defaultValue: '5.1V',
    defaultProps: { showRefDes: true, showValue: true, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  SCHOTTKY_DIODE: {
    type: 'SCHOTTKY_DIODE',
    name: 'ショットキーダイオード',
    shortName: 'SBD',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: 'ショットキーバリアダイオード',
    width: 80,
    height: 40,
    refPrefix: 'D',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  LED: {
    type: 'LED',
    name: '発光ダイオード (LED)',
    shortName: 'LED',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: '発光ダイオード (放射光矢印付き)',
    width: 80,
    height: 44,
    refPrefix: 'LED',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  PHOTODIODE: {
    type: 'PHOTODIODE',
    name: 'フォトダイオード (PD)',
    shortName: 'PD',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: '受光ダイオード (入射光矢印付き)',
    width: 80,
    height: 44,
    refPrefix: 'PD',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  VARACTOR_DIODE: {
    type: 'VARACTOR_DIODE',
    name: '可変容量ダイオード',
    shortName: 'VC',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: 'バラクタ / バリキャップダイオード',
    width: 80,
    height: 40,
    refPrefix: 'D',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  TUNNEL_DIODE: {
    type: 'TUNNEL_DIODE',
    name: 'トンネルダイオード',
    shortName: 'TD',
    category: 'semiconductors',
    subcategory: 'diodes',
    description: 'エサキダイオード (コの字カソード)',
    width: 80,
    height: 40,
    refPrefix: 'D',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },

  // --- Semiconductors: BJT / FET / Thyristor ---
  BJT_NPN: {
    type: 'BJT_NPN',
    name: 'NPN トランジスタ',
    shortName: 'NPN',
    category: 'semiconductors',
    subcategory: 'bjt',
    description: 'バイポーラトランジスタ (NPN: B/C/E)',
    width: 80,
    height: 80,
    refPrefix: 'Q',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  BJT_PNP: {
    type: 'BJT_PNP',
    name: 'PNP トランジスタ',
    shortName: 'PNP',
    category: 'semiconductors',
    subcategory: 'bjt',
    description: 'バイポーラトランジスタ (PNP: B/C/E)',
    width: 80,
    height: 80,
    refPrefix: 'Q',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  MOSFET_N: {
    type: 'MOSFET_N',
    name: 'NMOS トランジスタ',
    shortName: 'NMOS',
    category: 'semiconductors',
    subcategory: 'fet',
    description: 'Nチャネル MOSFET (標準 3端子 / IC 4端子 独立B / IC 3端子 バックゲート省略対応)',
    width: 80,
    height: 80,
    refPrefix: 'M',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  MOSFET_P: {
    type: 'MOSFET_P',
    name: 'PMOS トランジスタ',
    shortName: 'PMOS',
    category: 'semiconductors',
    subcategory: 'fet',
    description: 'Pチャネル MOSFET (標準 3端子 / IC 4端子 独立B / IC 3端子 バックゲート省略対応)',
    width: 80,
    height: 80,
    refPrefix: 'M',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  JFET_N: {
    type: 'JFET_N',
    name: 'Nch JFET',
    shortName: 'NJF',
    category: 'semiconductors',
    subcategory: 'fet',
    description: 'Nチャネル 接合型電界効果トランジスタ (G/D/S)',
    width: 80,
    height: 80,
    refPrefix: 'J',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  JFET_P: {
    type: 'JFET_P',
    name: 'Pch JFET',
    shortName: 'PJF',
    category: 'semiconductors',
    subcategory: 'fet',
    description: 'Pチャネル 接合型電界効果トランジスタ (G/D/S)',
    width: 80,
    height: 80,
    refPrefix: 'J',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'right' },
  },
  SCR: {
    type: 'SCR',
    name: 'サイリスタ (SCR)',
    shortName: 'SCR',
    category: 'semiconductors',
    subcategory: 'thyristors',
    description: 'ゲート付き整流素子 (A/K/G)',
    width: 80,
    height: 80,
    refPrefix: 'Q',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'top' },
  },

  // --- Analog IC & Meters ---
  OPAMP: {
    type: 'OPAMP',
    name: 'オペアンプ (Op-Amp)',
    shortName: 'OPA',
    category: 'analog_ic',
    subcategory: 'amplifiers',
    description: '演算増幅器 (正三角形 / JIS四角切替・±入替・電源端子対応)',
    width: 120,
    height: 80,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      opampSwapInputs: false,
      opampPowerPins: false,
      opampShape: 'triangle',
      labelPosition: 'top',
    },
  },
  COMPARATOR: {
    type: 'COMPARATOR',
    name: 'コンパレータ (Comparator)',
    shortName: 'CMP',
    category: 'analog_ic',
    subcategory: 'amplifiers',
    description: '電圧比較器 (シュミットヒステリシス記号表示可)',
    width: 120,
    height: 80,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      opampSwapInputs: false,
      opampPowerPins: false,
      opampShape: 'triangle',
      comparatorHysteresis: true,
      labelPosition: 'top',
    },
  },
  BUFFER_AMP: {
    type: 'BUFFER_AMP',
    name: '増幅器 / バッファ (Amp)',
    shortName: 'AMP',
    category: 'analog_ic',
    subcategory: 'amplifiers',
    description: '1入力・1出力の汎用三角形アンプ',
    width: 80,
    height: 60,
    refPrefix: 'A',
    defaultValue: '',
    defaultProps: { showRefDes: true, showValue: false, labelPosition: 'top' },
    isTwoTerminal: true,
  },
  IC_GENERIC: {
    type: 'IC_GENERIC',
    name: '汎用 IC / SPICE モデル',
    shortName: 'IC',
    category: 'analog_ic',
    subcategory: 'amplifiers',
    description:
      '自由ピン配置の矩形 IC シンボル（未設定時は開放 R=∞、SPICE .SUBCKT 読込で解析対応）',
    width: 120,
    height: 120,
    refPrefix: 'U',
    defaultValue: 'IC',
    defaultProps: {
      showRefDes: true,
      showValue: true,
      labelPosition: 'top',
      icPins: [
        { id: 'p1', name: 'IN', number: '1', side: 'left' },
        { id: 'p2', name: 'GND', number: '2', side: 'left' },
        { id: 'p3', name: 'OUT', number: '3', side: 'right' },
        { id: 'p4', name: 'VCC', number: '4', side: 'right' },
      ],
    },
  },
  VOLTMETER: {
    type: 'VOLTMETER',
    name: '電圧計 (Voltmeter)',
    shortName: 'V',
    category: 'analog_ic',
    subcategory: 'meters',
    description: 'アナログ/デジタル電圧計記号',
    width: 80,
    height: 40,
    refPrefix: 'V',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  AMMETER: {
    type: 'AMMETER',
    name: '電流計 (Ammeter)',
    shortName: 'A',
    category: 'analog_ic',
    subcategory: 'meters',
    description: 'アナログ/デジタル電流計記号',
    width: 80,
    height: 40,
    refPrefix: 'A',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  OHMMETER: {
    type: 'OHMMETER',
    name: '抵抗計 (Ohmmeter)',
    shortName: 'Ω',
    category: 'analog_ic',
    subcategory: 'meters',
    description: '抵抗測定器記号',
    width: 80,
    height: 40,
    refPrefix: 'M',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'auto' },
    isTwoTerminal: true,
  },
  WATTMETER: {
    type: 'WATTMETER',
    name: '電力計 (Wattmeter)',
    shortName: 'W',
    category: 'analog_ic',
    subcategory: 'meters',
    description: '4端子電力計記号 (電流/電圧端子)',
    width: 80,
    height: 60,
    refPrefix: 'W',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  OSCILLOSCOPE: {
    type: 'OSCILLOSCOPE',
    name: 'オシロスコープ (OSC)',
    shortName: 'OSC',
    category: 'analog_ic',
    subcategory: 'meters',
    description: '波形観測プローブ / オシロスコープ記号',
    width: 80,
    height: 60,
    refPrefix: 'OSC',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },

  // --- Digital Logic Gates (Optional) ---
  LOGIC_AND: {
    type: 'LOGIC_AND',
    name: 'AND ゲート',
    shortName: 'AND',
    category: 'digital',
    subcategory: 'basic_gates',
    description: '2入力論理積 (IEC矩形 & / IEEE D字)',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_OR: {
    type: 'LOGIC_OR',
    name: 'OR ゲート',
    shortName: 'OR',
    category: 'digital',
    subcategory: 'basic_gates',
    description: '2入力論理和 (IEC矩形 ≥1 / IEEE曲線)',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_NOT: {
    type: 'LOGIC_NOT',
    name: 'NOT ゲート',
    shortName: 'NOT',
    category: 'digital',
    subcategory: 'basic_gates',
    description: '論理否定 / インバータ',
    width: 80,
    height: 40,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_BUF: {
    type: 'LOGIC_BUF',
    name: 'バッファ (BUF)',
    shortName: 'BUF',
    category: 'digital',
    subcategory: 'basic_gates',
    description: '非反転バッファ',
    width: 80,
    height: 40,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_NAND: {
    type: 'LOGIC_NAND',
    name: 'NAND ゲート',
    shortName: 'NAND',
    category: 'digital',
    subcategory: 'compound_gates',
    description: '2入力否定論理積',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_NOR: {
    type: 'LOGIC_NOR',
    name: 'NOR ゲート',
    shortName: 'NOR',
    category: 'digital',
    subcategory: 'compound_gates',
    description: '2入力否定論理和',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_XOR: {
    type: 'LOGIC_XOR',
    name: 'XOR ゲート',
    shortName: 'XOR',
    category: 'digital',
    subcategory: 'compound_gates',
    description: '2入力排他的論理和',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },
  LOGIC_XNOR: {
    type: 'LOGIC_XNOR',
    name: 'XNOR ゲート',
    shortName: 'XNOR',
    category: 'digital',
    subcategory: 'compound_gates',
    description: '2入力否定排他的論理和 (一致)',
    width: 120,
    height: 60,
    refPrefix: 'U',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'top' },
  },

  // --- Signal Processing (DSP) & RTL Datapath ---
  DSP_ADDER: {
    type: 'DSP_ADDER',
    name: '加算器 (⊕)',
    shortName: '⊕',
    category: 'dsp_rtl',
    subcategory: 'dsp_ops',
    description: 'DSP / RTL 用 円内＋加算器 (未接続端子自動非表示・減算−記号・矢印切替可)',
    width: 80,
    height: 80,
    refPrefix: '',
    defaultValue: '',
    defaultProps: {
      showRefDes: false,
      showValue: false,
      sumShowArrows: true,
      sumLeftSign: '+',
      sumRightSign: 'out',
      sumBottomSign: '+',
      sumTopSign: 'none',
      labelPosition: 'hidden',
    },
  },
  DSP_MULTIPLIER: {
    type: 'DSP_MULTIPLIER',
    name: '乗算器 / ミキサ (⊗)',
    shortName: '⊗',
    category: 'dsp_rtl',
    subcategory: 'dsp_ops',
    description: 'DSP / RTL / 通信用 円内×乗算器・ミキサ (未接続端子自動非表示・矢印切替可)',
    width: 80,
    height: 80,
    refPrefix: '',
    defaultValue: '',
    defaultProps: {
      showRefDes: false,
      showValue: false,
      sumShowArrows: true,
      sumLeftSign: '+',
      sumRightSign: 'out',
      sumBottomSign: '+',
      sumTopSign: 'none',
      labelPosition: 'hidden',
    },
  },
  DSP_DELAY: {
    type: 'DSP_DELAY',
    name: '遅延ブロック (z⁻¹)',
    shortName: 'z⁻¹',
    category: 'dsp_rtl',
    subcategory: 'dsp_delay',
    description: '離散時間 単位遅延ブロック (z^{-1}, z^{-N}, D へ自由編集可)',
    width: 80,
    height: 60,
    refPrefix: '',
    defaultValue: 'z^{-1}',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
  },
  DSP_DOWNSAMPLE: {
    type: 'DSP_DOWNSAMPLE',
    name: '間引き器 (↓M)',
    shortName: '↓M',
    category: 'dsp_rtl',
    subcategory: 'dsp_delay',
    description: 'ダウンサンプラ / デシメータブロック (倍率 M を自由編集可)',
    width: 80,
    height: 60,
    refPrefix: '',
    defaultValue: 'M',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'top' },
  },
  DSP_UPSAMPLE: {
    type: 'DSP_UPSAMPLE',
    name: '補間器 (↑L)',
    shortName: '↑L',
    category: 'dsp_rtl',
    subcategory: 'dsp_delay',
    description: 'アップサンプラ / インターポレータブロック (倍率 L を自由編集可)',
    width: 80,
    height: 60,
    refPrefix: '',
    defaultValue: 'L',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'top' },
  },
  RTL_MUX: {
    type: 'RTL_MUX',
    name: 'マルチプレクサ (MUX)',
    shortName: 'MUX',
    category: 'dsp_rtl',
    subcategory: 'rtl_datapath',
    description: 'RTL データパス用 台形マルチプレクサ (2:1 / 4:1・選択線上下切替可)',
    width: 80,
    height: 80,
    refPrefix: '',
    defaultValue: '',
    defaultProps: {
      showRefDes: false,
      showValue: false,
      muxInputs: 2,
      muxSelSide: 'bottom',
      labelPosition: 'top',
    },
  },
  RTL_REG: {
    type: 'RTL_REG',
    name: 'レジスタ / D-FF',
    shortName: 'REG',
    category: 'dsp_rtl',
    subcategory: 'rtl_datapath',
    description: 'RTL 設計図用 クロック三角付きレジスタ / D-FF (Q̄・R・EN 端子切替可)',
    width: 80,
    height: 80,
    refPrefix: 'REG',
    defaultValue: '',
    defaultProps: {
      showRefDes: true,
      showValue: false,
      regShowQn: false,
      regShowReset: false,
      regShowEnable: false,
      labelPosition: 'top',
    },
  },

  // --- Control Theory Block Diagram (Optional) ---
  CTRL_BLOCK: {
    type: 'CTRL_BLOCK',
    name: '伝達関数ブロック',
    shortName: 'G(s)',
    category: 'control',
    subcategory: 'blocks',
    description: '制御理論の伝達関数ブロック',
    width: 120,
    height: 60,
    refPrefix: '',
    defaultValue: 'G(s)',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
  },
  CTRL_SUM: {
    type: 'CTRL_SUM',
    name: '加え合わせ点 (Σ)',
    shortName: 'Σ',
    category: 'control',
    subcategory: 'blocks',
    description: '未接続端子自動非表示・白丸＋矢印＋外側± / 負入力黒塗り象限 / ×内包切替対応',
    width: 80,
    height: 80,
    refPrefix: '',
    defaultValue: '',
    defaultProps: {
      showRefDes: false,
      showValue: false,
      sumStyle: 'plain',
      sumShowArrows: true,
      sumLeftSign: '+',
      sumRightSign: 'out',
      sumBottomSign: '-',
      sumTopSign: 'none',
      labelPosition: 'hidden',
    },
  },
  CTRL_GAIN: {
    type: 'CTRL_GAIN',
    name: 'ゲインブロック (K)',
    shortName: 'K',
    category: 'control',
    subcategory: 'blocks',
    description: '比例ゲイン正三角形ブロック',
    width: 80,
    height: 60,
    refPrefix: '',
    defaultValue: 'K',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
  },
  CTRL_INTEGRATOR: {
    type: 'CTRL_INTEGRATOR',
    name: '積分器ブロック (1/s)',
    shortName: '1/s',
    category: 'control',
    subcategory: 'blocks',
    description: 'ラプラス変換積分要素ブロック',
    width: 120,
    height: 60,
    refPrefix: '',
    defaultValue: '1/s',
    defaultProps: { showRefDes: false, showValue: true, labelPosition: 'auto' },
  },
  CTRL_SATURATION: {
    type: 'CTRL_SATURATION',
    name: '飽和要素 (Saturation)',
    shortName: 'SAT',
    category: 'control',
    subcategory: 'blocks',
    description: '非線形飽和特性ブロック',
    width: 120,
    height: 60,
    refPrefix: '',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
  },
  CTRL_BRANCH: {
    type: 'CTRL_BRANCH',
    name: '引き出し点 (分岐点)',
    shortName: '•',
    category: 'control',
    subcategory: 'blocks',
    description: 'ブロック線図の信号分岐ドット',
    width: 24,
    height: 24,
    refPrefix: '',
    defaultValue: '',
    defaultProps: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
  },
};

export function getComponentPins(comp: ComponentInstance): PinDef[] {
  switch (comp.type) {
    case 'RESISTOR':
    case 'VARIABLE_RESISTOR':
    case 'TRIMMER_RESISTOR':
    case 'THERMISTOR':
    case 'LDR':
    case 'CAPACITOR':
    case 'VARIABLE_CAPACITOR':
    case 'TRIMMER_CAPACITOR':
    case 'INDUCTOR':
    case 'INDUCTOR_CORE':
    case 'VARIABLE_INDUCTOR':
    case 'SWITCH_SPST':
    case 'PUSH_BUTTON':
    case 'FUSE':
    case 'CRYSTAL':
    case 'LAMP':
    case 'BUFFER_AMP':
    case 'VOLTMETER':
    case 'AMMETER':
    case 'OHMMETER':
      return [
        { id: '1', name: '1', dx: -40, dy: 0, side: 'left' },
        { id: '2', name: '2', dx: 40, dy: 0, side: 'right' },
      ];
    case 'CAPACITOR_POL':
      return [
        { id: 'pos', name: '+', dx: -40, dy: 0, side: 'left', polarity: '+' },
        { id: 'neg', name: '-', dx: 40, dy: 0, side: 'right', polarity: '-' },
      ];
    case 'POTENTIOMETER':
      return [
        { id: '1', name: '1', dx: -40, dy: 0, side: 'left' },
        { id: '2', name: '2', dx: 40, dy: 0, side: 'right' },
        { id: 'w', name: 'W', dx: 0, dy: -40, side: 'top' },
      ];
    case 'SWITCH_SPDT':
      return [
        { id: 'com', name: 'COM', dx: -40, dy: 0, side: 'left' },
        { id: 't1', name: '1', dx: 40, dy: -20, side: 'right' },
        { id: 't2', name: '2', dx: 40, dy: 20, side: 'right' },
      ];
    case 'SPEAKER':
    case 'OSCILLOSCOPE':
      return [
        { id: '1', name: '+', dx: -40, dy: -20, side: 'left' },
        { id: '2', name: '-', dx: -40, dy: 20, side: 'left' },
      ];
    case 'TRANSFORMER':
      return [
        { id: 'p1', name: 'P1', dx: -40, dy: -20, side: 'left' },
        { id: 'p2', name: 'P2', dx: -40, dy: 20, side: 'left' },
        { id: 's1', name: 'S1', dx: 40, dy: -20, side: 'right' },
        { id: 's2', name: 'S2', dx: 40, dy: 20, side: 'right' },
      ];
    case 'WATTMETER':
      return [
        { id: 'i1', name: 'I1', dx: -40, dy: -20, side: 'left' },
        { id: 'v1', name: 'V1', dx: -40, dy: 20, side: 'left' },
        { id: 'i2', name: 'I2', dx: 40, dy: -20, side: 'right' },
        { id: 'v2', name: 'V2', dx: 40, dy: 20, side: 'right' },
      ];
    case 'DC_VOLTAGE':
    case 'BATTERY':
    case 'AC_VOLTAGE':
    case 'PULSE_SOURCE':
    case 'CURRENT_SOURCE':
    case 'DEP_VOLTAGE':
    case 'DEP_CURRENT':
      return [
        { id: 'pos', name: '+', dx: 0, dy: -40, side: 'top', polarity: '+' },
        { id: 'neg', name: '-', dx: 0, dy: 40, side: 'bottom', polarity: '-' },
      ];
    case 'GND':
    case 'GND_SIGNAL':
    case 'GND_CHASSIS':
      return [{ id: 'gnd', name: 'GND', dx: 0, dy: -20, side: 'top' }];
    case 'VCC':
      return [{ id: 'vcc', name: 'VCC', dx: 0, dy: 20, side: 'bottom' }];
    case 'DIODE':
    case 'ZENER_DIODE':
    case 'LED':
    case 'SCHOTTKY_DIODE':
    case 'PHOTODIODE':
    case 'VARACTOR_DIODE':
    case 'TUNNEL_DIODE':
      return [
        { id: 'a', name: 'A', dx: -40, dy: 0, side: 'left' },
        { id: 'k', name: 'K', dx: 40, dy: 0, side: 'right' },
      ];
    case 'BJT_NPN':
    case 'BJT_PNP':
      return [
        { id: 'b', name: 'B', dx: -40, dy: 0, side: 'left' },
        { id: 'c', name: 'C', dx: 20, dy: -40, side: 'top' },
        { id: 'e', name: 'E', dx: 20, dy: 40, side: 'bottom' },
      ];
    case 'MOSFET_N':
    case 'MOSFET_P': {
      const pins: PinDef[] = [
        { id: 'g', name: 'G', dx: -40, dy: 0, side: 'left' },
        { id: 'd', name: 'D', dx: 20, dy: -40, side: 'top' },
        { id: 's', name: 'S', dx: 20, dy: 40, side: 'bottom' },
      ];
      if (comp.props.mosfetStyle === 'ic-4pin' || comp.props.mosfetShowBulk) {
        pins.push({ id: 'b', name: 'B', dx: 40, dy: 0, side: 'right' });
      }
      return pins;
    }
    case 'JFET_N':
    case 'JFET_P':
      return [
        { id: 'g', name: 'G', dx: -40, dy: 0, side: 'left' },
        { id: 'd', name: 'D', dx: 20, dy: -40, side: 'top' },
        { id: 's', name: 'S', dx: 20, dy: 40, side: 'bottom' },
      ];
    case 'SCR':
      return [
        { id: 'a', name: 'A', dx: -40, dy: 0, side: 'left' },
        { id: 'k', name: 'K', dx: 40, dy: 0, side: 'right' },
        { id: 'g', name: 'G', dx: 20, dy: 40, side: 'bottom' },
      ];
    case 'OPAMP':
    case 'COMPARATOR': {
      const swap = Boolean(comp.props.opampSwapInputs);
      const pins: PinDef[] = [
        {
          id: 'in_top',
          name: swap ? '+' : '-',
          dx: -60,
          dy: -20,
          side: 'left',
          polarity: swap ? '+' : '-',
        },
        {
          id: 'in_bot',
          name: swap ? '-' : '+',
          dx: -60,
          dy: 20,
          side: 'left',
          polarity: swap ? '-' : '+',
        },
        { id: 'out', name: 'OUT', dx: 60, dy: 0, side: 'right' },
      ];
      if (comp.props.opampPowerPins) {
        pins.push(
          { id: 'vp', name: 'V+', dx: 0, dy: -40, side: 'top', polarity: '+' },
          { id: 'vn', name: 'V-', dx: 0, dy: 40, side: 'bottom', polarity: '-' },
        );
      }
      return pins;
    }
    case 'LOGIC_AND':
    case 'LOGIC_OR':
    case 'LOGIC_NAND':
    case 'LOGIC_NOR':
    case 'LOGIC_XOR':
    case 'LOGIC_XNOR':
      return [
        { id: 'a', name: 'A', dx: -60, dy: -20, side: 'left' },
        { id: 'b', name: 'B', dx: -60, dy: 20, side: 'left' },
        { id: 'y', name: 'Y', dx: 60, dy: 0, side: 'right' },
      ];
    case 'LOGIC_NOT':
    case 'LOGIC_BUF':
      return [
        { id: 'a', name: 'A', dx: -40, dy: 0, side: 'left' },
        { id: 'y', name: 'Y', dx: 40, dy: 0, side: 'right' },
      ];
    case 'CTRL_BLOCK':
    case 'CTRL_INTEGRATOR':
    case 'CTRL_SATURATION':
      return [
        { id: 'in', name: 'IN', dx: -60, dy: 0, side: 'left' },
        { id: 'out', name: 'OUT', dx: 60, dy: 0, side: 'right' },
      ];
    case 'CTRL_GAIN':
      return [
        { id: 'in', name: 'IN', dx: -40, dy: 0, side: 'left' },
        { id: 'out', name: 'OUT', dx: 40, dy: 0, side: 'right' },
      ];
    case 'DSP_ADDER':
    case 'DSP_MULTIPLIER':
    case 'CTRL_SUM':
      return [
        { id: 'left', name: 'L', dx: -40, dy: 0, side: 'left' },
        { id: 'right', name: 'R', dx: 40, dy: 0, side: 'right' },
        { id: 'top', name: 'T', dx: 0, dy: -40, side: 'top' },
        { id: 'bottom', name: 'B', dx: 0, dy: 40, side: 'bottom' },
      ];
    case 'DSP_DELAY':
    case 'DSP_DOWNSAMPLE':
    case 'DSP_UPSAMPLE':
      return [
        { id: 'in', name: 'IN', dx: -40, dy: 0, side: 'left' },
        { id: 'out', name: 'OUT', dx: 40, dy: 0, side: 'right' },
      ];
    case 'RTL_MUX': {
      const n = comp.props.muxInputs === 4 ? 4 : 2;
      const selTop = comp.props.muxSelSide === 'top';
      const selDy = n === 4 ? (selTop ? -60 : 60) : selTop ? -40 : 40;
      const pins: PinDef[] =
        n === 4
          ? [
              { id: 'd0', name: '0', dx: -40, dy: -40, side: 'left' },
              { id: 'd1', name: '1', dx: -40, dy: -20, side: 'left' },
              { id: 'd2', name: '2', dx: -40, dy: 20, side: 'left' },
              { id: 'd3', name: '3', dx: -40, dy: 40, side: 'left' },
            ]
          : [
              { id: 'd0', name: '0', dx: -40, dy: -20, side: 'left' },
              { id: 'd1', name: '1', dx: -40, dy: 20, side: 'left' },
            ];
      pins.push(
        { id: 'y', name: 'Y', dx: 40, dy: 0, side: 'right' },
        { id: 'sel', name: 'SEL', dx: 0, dy: selDy, side: selTop ? 'top' : 'bottom' },
      );
      return pins;
    }
    case 'RTL_REG': {
      const pins: PinDef[] = [
        { id: 'd', name: 'D', dx: -40, dy: -20, side: 'left' },
        { id: 'clk', name: 'CLK', dx: -40, dy: 20, side: 'left' },
        { id: 'q', name: 'Q', dx: 40, dy: -20, side: 'right' },
      ];
      if (comp.props.regShowQn) {
        pins.push({ id: 'qn', name: '~{Q}', dx: 40, dy: 20, side: 'right' });
      }
      if (comp.props.regShowReset) {
        pins.push({ id: 'rst', name: 'R', dx: 0, dy: 40, side: 'bottom' });
      }
      if (comp.props.regShowEnable) {
        pins.push({ id: 'en', name: 'EN', dx: 0, dy: -40, side: 'top' });
      }
      return pins;
    }
    case 'IC_GENERIC':
      return computeGenericIcLayout(comp).pins.map(({ id, name, dx, dy, side }) => ({
        id,
        name,
        dx,
        dy,
        side,
      }));
    case 'PORT':
    case 'JUNCTION_NODE':
    case 'NET_LABEL':
    case 'TEST_POINT':
    case 'CTRL_BRANCH':
      return [{ id: 'p', name: 'P', dx: 0, dy: 0, side: 'right' }];
    case 'TEXT_LABEL':
    case 'FRAME_BOX':
    case 'CURRENT_ARROW':
    case 'VOLTAGE_ARROW':
      return [];
  }
}

/** Transform local coordinates (dx, dy) into world coordinates respecting flipX/flipY then rotation */
export function localToWorld(comp: ComponentInstance, lx: number, ly: number): Point {
  const fx = comp.flipX ? -lx : lx;
  const fy = comp.flipY ? -ly : ly;
  const rot = (((comp.rotation % 360) + 360) % 360) as Rotation;
  let rx = fx;
  let ry = fy;
  if (rot === 90) {
    rx = -fy;
    ry = fx;
  } else if (rot === 180) {
    rx = -fx;
    ry = -fy;
  } else if (rot === 270) {
    rx = fy;
    ry = -fx;
  }
  return { x: comp.x + rx, y: comp.y + ry };
}

export function getPinWorldPos(comp: ComponentInstance, pin: PinDef): Point {
  return localToWorld(comp, pin.dx, pin.dy);
}

export function getPinWorldSide(comp: ComponentInstance, pin: PinDef): PinSide {
  let side = pin.side;
  if (comp.flipX) {
    if (side === 'left') side = 'right';
    else if (side === 'right') side = 'left';
  }
  if (comp.flipY) {
    if (side === 'top') side = 'bottom';
    else if (side === 'bottom') side = 'top';
  }
  const steps = Math.round((((comp.rotation % 360) + 360) % 360) / 90) % 4;
  const order: PinSide[] = ['right', 'bottom', 'left', 'top'];
  const idx = order.indexOf(side);
  return order[(idx + steps) % 4];
}

export function getComponentBodySize(comp: ComponentInstance): { width: number; height: number } {
  const entry = COMPONENT_CATALOG[comp.type];
  if (comp.type === 'TEXT_LABEL') {
    const textLen = Math.max(4, (comp.value || comp.refDes || 'Text').length);
    return { width: Math.max(80, Math.min(280, textLen * 9 + 20)), height: 28 };
  }
  if (comp.type === 'FRAME_BOX') {
    const w = Math.max(60, Math.min(2000, comp.props.frameWidth ?? entry.width));
    const h = Math.max(40, Math.min(1600, comp.props.frameHeight ?? entry.height));
    return { width: w, height: h };
  }
  if (comp.type === 'VOLTAGE_ARROW') {
    const len = comp.props.arrowLength ?? 80;
    const style = comp.props.arrowStyle ?? 'curved';
    return { width: style === 'curved' ? 38 : 28, height: Math.max(40, len) };
  }
  if (comp.type === 'CURRENT_ARROW') {
    const len = comp.props.arrowLength ?? 60;
    return { width: Math.max(36, len), height: 28 };
  }
  if (comp.type === 'RTL_MUX' && comp.props.muxInputs === 4) {
    return { width: 80, height: 120 };
  }
  if (comp.type === 'IC_GENERIC') {
    const { halfW, halfH } = computeGenericIcLayout(comp);
    return { width: (halfW + 20) * 2, height: (halfH + 20) * 2 };
  }
  return { width: entry.width, height: entry.height };
}

/** World-space bounding box of the component body (for hit testing & A* routing obstacle avoidance) */
export function getComponentBounds(comp: ComponentInstance): Rect {
  const { width, height } = getComponentBodySize(comp);
  const rotated = comp.rotation === 90 || comp.rotation === 270;
  const w = rotated ? height : width;
  const h = rotated ? width : height;
  return {
    x: comp.x - w / 2,
    y: comp.y - h / 2,
    width: w,
    height: h,
  };
}

/** Tighter obstacle box used by A* router so pins at the boundary are never blocked */
export function getComponentObstacleBounds(comp: ComponentInstance): Rect | null {
  if (
    comp.type === 'PORT' ||
    comp.type === 'JUNCTION_NODE' ||
    comp.type === 'NET_LABEL' ||
    comp.type === 'TEST_POINT' ||
    comp.type === 'TEXT_LABEL' ||
    comp.type === 'FRAME_BOX' ||
    comp.type === 'CURRENT_ARROW' ||
    comp.type === 'VOLTAGE_ARROW' ||
    comp.type === 'CTRL_BRANCH'
  ) {
    return null;
  }
  const b = getComponentBounds(comp);
  const insetX = Math.min(12, b.width * 0.2);
  const insetY = Math.min(12, b.height * 0.2);
  return {
    x: b.x + insetX,
    y: b.y + insetY,
    width: Math.max(8, b.width - insetX * 2),
    height: Math.max(8, b.height - insetY * 2),
  };
}

/** Generate next automatic RefDes like R_1, R_2, C_1, U_1 */
export function nextRefDes(type: ComponentType, existing: ComponentInstance[]): string {
  const entry = COMPONENT_CATALOG[type];
  const prefix = entry.refPrefix;
  if (!prefix) return '';
  if (
    type === 'GND' ||
    type === 'GND_SIGNAL' ||
    type === 'GND_CHASSIS' ||
    type === 'VCC' ||
    type === 'PORT' ||
    type === 'JUNCTION_NODE' ||
    type === 'NET_LABEL' ||
    type === 'TEXT_LABEL' ||
    type === 'FRAME_BOX' ||
    type === 'VOLTMETER' ||
    type === 'AMMETER' ||
    type === 'OHMMETER' ||
    type === 'WATTMETER' ||
    type === 'OSCILLOSCOPE'
  ) {
    return prefix;
  }
  if (type === 'CURRENT_ARROW') {
    let n = 1;
    const used = new Set(existing.map((c) => c.refDes));
    while (used.has(`I_${n}`)) n++;
    return `I_${n}`;
  }
  if (type === 'VOLTAGE_ARROW') {
    let n = 1;
    const used = new Set(existing.map((c) => c.refDes));
    while (used.has(`V_${n}`)) n++;
    return `V_${n}`;
  }
  const used = new Set(existing.map((c) => c.refDes));
  let n = 1;
  while (used.has(`${prefix}_${n}`) || used.has(`${prefix}${n}`)) {
    n++;
  }
  return `${prefix}_${n}`;
}

export function getCompatibleReplacementTypes(type: ComponentType): ComponentType[] {
  const entry = COMPONENT_CATALOG[type];
  if (entry.isTwoTerminal) {
    return (Object.keys(COMPONENT_CATALOG) as ComponentType[]).filter(
      (t) => t !== type && Boolean(COMPONENT_CATALOG[t].isTwoTerminal),
    );
  }
  if (entry.isTwoTerminalSource) {
    return (Object.keys(COMPONENT_CATALOG) as ComponentType[]).filter(
      (t) => t !== type && Boolean(COMPONENT_CATALOG[t].isTwoTerminalSource),
    );
  }
  if (
    type === 'BJT_NPN' ||
    type === 'BJT_PNP' ||
    type === 'MOSFET_N' ||
    type === 'MOSFET_P' ||
    type === 'JFET_N' ||
    type === 'JFET_P'
  ) {
    return (
      ['BJT_NPN', 'BJT_PNP', 'MOSFET_N', 'MOSFET_P', 'JFET_N', 'JFET_P'] as ComponentType[]
    ).filter((t) => t !== type);
  }
  if (type === 'OPAMP' || type === 'COMPARATOR') {
    return [type === 'OPAMP' ? 'COMPARATOR' : 'OPAMP'];
  }
  if (
    type === 'LOGIC_AND' ||
    type === 'LOGIC_OR' ||
    type === 'LOGIC_NAND' ||
    type === 'LOGIC_NOR' ||
    type === 'LOGIC_XOR' ||
    type === 'LOGIC_XNOR'
  ) {
    return (
      [
        'LOGIC_AND',
        'LOGIC_OR',
        'LOGIC_NAND',
        'LOGIC_NOR',
        'LOGIC_XOR',
        'LOGIC_XNOR',
      ] as ComponentType[]
    ).filter((t) => t !== type);
  }
  if (type === 'LOGIC_NOT' || type === 'LOGIC_BUF') {
    return [type === 'LOGIC_NOT' ? 'LOGIC_BUF' : 'LOGIC_NOT'];
  }
  if (type === 'GND' || type === 'GND_SIGNAL' || type === 'GND_CHASSIS') {
    return (['GND', 'GND_SIGNAL', 'GND_CHASSIS'] as ComponentType[]).filter((t) => t !== type);
  }
  if (type === 'DSP_ADDER' || type === 'DSP_MULTIPLIER' || type === 'CTRL_SUM') {
    return (['DSP_ADDER', 'DSP_MULTIPLIER', 'CTRL_SUM'] as ComponentType[]).filter(
      (t) => t !== type,
    );
  }
  if (type === 'DSP_DELAY' || type === 'DSP_DOWNSAMPLE' || type === 'DSP_UPSAMPLE') {
    return (['DSP_DELAY', 'DSP_DOWNSAMPLE', 'DSP_UPSAMPLE'] as ComponentType[]).filter(
      (t) => t !== type,
    );
  }
  if (type === 'CTRL_BLOCK' || type === 'CTRL_INTEGRATOR' || type === 'CTRL_SATURATION') {
    return (['CTRL_BLOCK', 'CTRL_INTEGRATOR', 'CTRL_SATURATION'] as ComponentType[]).filter(
      (t) => t !== type,
    );
  }
  if (type === 'PORT' || type === 'NET_LABEL' || type === 'TEST_POINT' || type === 'CTRL_BRANCH') {
    return (['PORT', 'NET_LABEL', 'TEST_POINT', 'CTRL_BRANCH'] as ComponentType[]).filter(
      (t) => t !== type,
    );
  }
  return [];
}
