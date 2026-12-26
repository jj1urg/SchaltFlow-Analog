export type SymbolStandard = 'iec' | 'ieee' | 'jis-legacy';
export type CanvasTheme = 'paper' | 'dark';
export type CrossingStyle = 'straight' | 'bridge';
export type RouteMode = 'grid' | 'free';
export type InputMode = 'auto' | 'trackpad' | 'mouse';
export type PinSide = 'left' | 'right' | 'top' | 'bottom';
export type LabelPosition =
  | 'auto'
  | 'top'
  | 'top-right'
  | 'right'
  | 'bottom-right'
  | 'bottom'
  | 'bottom-left'
  | 'left'
  | 'top-left'
  | 'hidden';
export type Rotation = 0 | 90 | 180 | 270;

export type ComponentCategory =
  | 'annotation'
  | 'passive'
  | 'sources'
  | 'semiconductors'
  | 'analog_ic'
  | 'digital'
  | 'dsp_rtl'
  | 'control';

export type ComponentSubcategory =
  // Annotation
  | 'terminals'
  | 'arrows'
  | 'notes'
  // Passive
  | 'resistors'
  | 'capacitors'
  | 'inductors'
  | 'switches'
  // Sources
  | 'voltage_sources'
  | 'current_sources'
  | 'ground_rails'
  // Semiconductors
  | 'diodes'
  | 'bjt'
  | 'fet'
  | 'thyristors'
  // Analog IC & Meters
  | 'amplifiers'
  | 'meters'
  // Digital
  | 'basic_gates'
  | 'compound_gates'
  // Signal Processing & RTL Datapath
  | 'dsp_ops'
  | 'dsp_delay'
  | 'rtl_datapath'
  // Control
  | 'blocks';

export type ComponentType =
  // Wiring & Annotations
  | 'PORT'
  | 'JUNCTION_NODE'
  | 'NET_LABEL'
  | 'TEST_POINT'
  | 'VOLTAGE_ARROW'
  | 'CURRENT_ARROW'
  | 'TEXT_LABEL'
  | 'FRAME_BOX'
  // Passive - Resistors
  | 'RESISTOR'
  | 'VARIABLE_RESISTOR'
  | 'TRIMMER_RESISTOR'
  | 'POTENTIOMETER'
  | 'THERMISTOR'
  | 'LDR'
  // Passive - Capacitors
  | 'CAPACITOR'
  | 'CAPACITOR_POL'
  | 'VARIABLE_CAPACITOR'
  | 'TRIMMER_CAPACITOR'
  // Passive - Inductors & Transformers
  | 'INDUCTOR'
  | 'INDUCTOR_CORE'
  | 'VARIABLE_INDUCTOR'
  | 'TRANSFORMER'
  // Passive - Switches, Protection & Transducers
  | 'SWITCH_SPST'
  | 'SWITCH_SPDT'
  | 'PUSH_BUTTON'
  | 'FUSE'
  | 'CRYSTAL'
  | 'LAMP'
  | 'SPEAKER'
  // Sources & Power
  | 'DC_VOLTAGE'
  | 'BATTERY'
  | 'AC_VOLTAGE'
  | 'PULSE_SOURCE'
  | 'CURRENT_SOURCE'
  | 'DEP_VOLTAGE'
  | 'DEP_CURRENT'
  | 'GND'
  | 'GND_SIGNAL'
  | 'GND_CHASSIS'
  | 'VCC'
  // Semiconductors
  | 'DIODE'
  | 'ZENER_DIODE'
  | 'LED'
  | 'SCHOTTKY_DIODE'
  | 'PHOTODIODE'
  | 'VARACTOR_DIODE'
  | 'TUNNEL_DIODE'
  | 'BJT_NPN'
  | 'BJT_PNP'
  | 'MOSFET_N'
  | 'MOSFET_P'
  | 'JFET_N'
  | 'JFET_P'
  | 'SCR'
  // Analog ICs & Meters
  | 'OPAMP'
  | 'COMPARATOR'
  | 'BUFFER_AMP'
  | 'IC_GENERIC'
  | 'VOLTMETER'
  | 'AMMETER'
  | 'OHMMETER'
  | 'WATTMETER'
  | 'OSCILLOSCOPE'
  // Digital Logic Gates (Optional)
  | 'LOGIC_AND'
  | 'LOGIC_OR'
  | 'LOGIC_NOT'
  | 'LOGIC_NAND'
  | 'LOGIC_NOR'
  | 'LOGIC_XOR'
  | 'LOGIC_XNOR'
  | 'LOGIC_BUF'
  // Signal Processing (DSP) & RTL Datapath
  | 'DSP_ADDER'
  | 'DSP_MULTIPLIER'
  | 'DSP_DELAY'
  | 'DSP_DOWNSAMPLE'
  | 'DSP_UPSAMPLE'
  | 'RTL_MUX'
  | 'RTL_REG'
  // Control Theory Block Diagram (Optional)
  | 'CTRL_BLOCK'
  | 'CTRL_SUM'
  | 'CTRL_GAIN'
  | 'CTRL_INTEGRATOR'
  | 'CTRL_SATURATION'
  | 'CTRL_BRANCH';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PinDef {
  id: string;
  name: string;
  /** Local offset from component center BEFORE flip/rotation */
  dx: number;
  dy: number;
  /** Outward direction in local coords BEFORE flip/rotation */
  side: PinSide;
  /** Optional polarity hint for rendering/export */
  polarity?: '+' | '-' | 'none';
}

export interface PinRef {
  componentId: string;
  pinId: string;
}

export type SumPortSign = '+' | '-' | 'out' | 'none';
export type MosfetStyle = 'discrete' | 'ic-4pin' | 'ic-3pin' | 'ic-digital';
export type MosfetCircleMode = 'auto' | 'show' | 'hide';
export type VccStyle = 'bar' | 'bar-circle' | 'arrow' | 'circle';
export type WireLineStyle = 'solid' | 'dashed' | 'dotted';
export type ExportAspectRatio = 'auto' | '16:9' | '4:3' | '3:2' | '1:1' | '4:5' | '3:4' | 'custom';
export type ExportAspectFitMode = 'contain' | 'crop';
export type SourceWaveform = 'dc' | 'sine' | 'pulse';
export type PortSimMode = 'probe' | 'source';

/** Optional simulation parameters stored cleanly alongside schematic props */
export interface ComponentSimParams {
  /** For PORT components: observe voltage as probe (default) or drive as excitation source */
  portMode?: PortSimMode;
  /** Excitation waveform for voltage/current sources or source-mode PORT */
  waveform?: SourceWaveform;
  /** DC voltage (V) or DC current (A) override (falls back to parsed `value`) */
  dcValue?: number;
  /** Peak amplitude (V or A) for sine / pulse sources */
  amplitude?: number;
  /** Frequency (Hz) for sine / pulse sources */
  frequency?: number;
  /** Phase (degrees) for sine / AC sources */
  phaseDeg?: number;
  /** DC offset (V or A) for sine / pulse sources */
  dcOffset?: number;
  /** Pulse high value (V or A) */
  pulseHigh?: number;
  /** Pulse low value (V or A) */
  pulseLow?: number;
  /** Pulse duty cycle (0..1, default 0.5) */
  dutyCycle?: number;
  /** AC small-signal magnitude (V or A, default 1 for AC_VOLTAGE or active excitation) */
  acMagnitude?: number;
  /** AC small-signal phase (degrees, default 0) */
  acPhaseDeg?: number;
  /** Potentiometer wiper ratio (0..1 from pin 1 to pin 2, default 0.5) */
  wiperPosition?: number;
  /** Ideal / finite open-loop DC gain for OPAMP (default 1e6) */
  openLoopGain?: number;
  /** Zener breakdown voltage (V, default 5.1) */
  zenerVoltage?: number;
  /** MOSFET threshold voltage magnitude |Vth| (V, default 1.0) */
  mosVth?: number;
  /** MOSFET transconductance parameter k = mu*Cox*(W/L) (A/V^2, default 2e-3) */
  mosKp?: number;
  /** MOSFET channel-length modulation lambda (1/V, default 0.02) */
  mosLambda?: number;
  /** BJT forward current gain beta_F / hFE (default 100) */
  bjtBeta?: number;
  /** Output rail high saturation voltage for OPAMP / COMPARATOR (V) */
  railHigh?: number;
  /** Output rail low saturation voltage for OPAMP / COMPARATOR (V) */
  railLow?: number;
  /** Logic gate HIGH output voltage (V, default 5) */
  logicVHigh?: number;
  /** Logic gate LOW output voltage (V, default 0) */
  logicVLow?: number;
  /** Logic gate input switching threshold (V, default (VHigh+VLow)/2) */
  logicThreshold?: number;
  /** Logic gate output impedance (Ohm, default 50) */
  logicRout?: number;
  /** Proportional gain K for CTRL_GAIN / CTRL_INTEGRATOR */
  ctrlGain?: number;
  /** Transfer function numerator coefficients (descending powers of s, e.g. "2, 8") */
  ctrlNum?: string;
  /** Transfer function denominator coefficients (descending powers of s, e.g. "1, 0") */
  ctrlDen?: string;
  /** Saturation lower limit for CTRL_SATURATION (default -1) */
  ctrlSatMin?: number;
  /** Saturation upper limit for CTRL_SATURATION (default +1) */
  ctrlSatMax?: number;
}

export interface CustomIcPinSpec {
  id: string;
  name: string;
  number?: string;
  side: PinSide;
}

export interface ComponentProps {
  sim?: ComponentSimParams;
  labelPosition?: LabelPosition;
  showRefDes?: boolean;
  showValue?: boolean;
  standardOverride?: SymbolStandard;
  opampSwapInputs?: boolean;
  opampPowerPins?: boolean;
  opampShape?: 'triangle' | 'iec-rect';
  comparatorHysteresis?: boolean;
  switchClosed?: boolean;
  switchPosition?: 'up' | 'down';
  pushButtonType?: 'no' | 'nc';
  dcSourceStyle?: 'auto' | 'circle' | 'cell' | 'battery';
  batteryStyle?: 'single' | 'multi';
  currentSourceStyle?: 'auto' | 'iec-bar' | 'arrow' | 'double-circle';
  sumStyle?: 'plain' | 'cross' | 'shaded';
  sumShowArrows?: boolean;
  sumLeftSign?: SumPortSign;
  sumRightSign?: SumPortSign;
  sumTopSign?: SumPortSign;
  sumBottomSign?: SumPortSign;
  arrowStyle?: 'curved' | 'straight' | 'double';
  arrowLength?: number;
  voltageArrowPolarity?: boolean;
  thermistorType?: 'ntc' | 'ptc';
  fontSize?: number;
  filledPort?: boolean;
  vccStyle?: VccStyle;
  mosfetStyle?: MosfetStyle;
  mosfetCircle?: MosfetCircleMode;
  mosfetShowBulk?: boolean;
  muxInputs?: 2 | 4;
  muxSelSide?: 'bottom' | 'top';
  regShowQn?: boolean;
  regShowReset?: boolean;
  regShowEnable?: boolean;
  /** Generic IC custom pin layout (free placement across left/right/top/bottom walls) */
  icPins?: CustomIcPinSpec[];
  /** Optional manual IC body width override (px, grid-snapped) */
  icWidth?: number;
  /** Optional manual IC body height override (px, grid-snapped) */
  icHeight?: number;
  /** Optional SPICE `.SUBCKT ... .ENDS` / `.MODEL` text for simulation */
  spiceSubckt?: string;
  /** Selected `.SUBCKT` name when the SPICE text defines multiple subcircuits */
  spiceSubcktName?: string;
  /** Optional mapping from `.SUBCKT` port index to `icPins[k].id` */
  spicePinMap?: string[];
  /** Enclosing frame box width (px, grid-aligned, default 240) */
  frameWidth?: number;
  /** Enclosing frame box height (px, grid-aligned, default 160) */
  frameHeight?: number;
  /** Enclosing frame border line style (default 'dashed') */
  frameLineStyle?: WireLineStyle;
  /** Enclosing frame corner radius in px (default 6) */
  frameRadius?: number;
  /** Enclosing frame title placement (default 'top-left') */
  frameTitlePosition?: 'top-left' | 'top-center' | 'bottom-left' | 'hidden';
}

export interface ComponentInstance {
  id: string;
  type: ComponentType;
  x: number;
  y: number;
  rotation: Rotation;
  flipX?: boolean;
  flipY?: boolean;
  /** Designator / Symbol name, e.g. R_1, C_1, U_1, V_{DD} */
  refDes: string;
  /** Engineering value or expression, e.g. 10k\Omega, 100\mu F, G(s) */
  value: string;
  props: ComponentProps;
}

export interface Wire {
  id: string;
  from?: PinRef;
  to?: PinRef;
  points: Point[];
  netLabel?: string;
  manual?: boolean;
  arrow?: 'none' | 'forward' | 'backward';
  lineStyle?: WireLineStyle;
}

export interface SheetDocument {
  id: string;
  name: string;
  components: ComponentInstance[];
  wires: Wire[];
}

export interface ProjectSettings {
  standard: SymbolStandard;
  canvasTheme: CanvasTheme;
  routeMode: RouteMode;
  crossingStyle: CrossingStyle;
  gridSize: number;
  showGrid: boolean;
  showPinDots: boolean;
  inputMode: InputMode;
}

export interface ProjectDocument {
  version: number;
  name: string;
  activeSheetId: string | null;
  openTabIds?: string[];
  sheets: Record<string, SheetDocument>;
  settings: ProjectSettings;
}

export interface SvgExportOptions {
  standard: SymbolStandard;
  transparentBackground: boolean;
  backgroundColor: string;
  strokeColor: string;
  strokeWidth: number;
  padding: number;
  crossingStyle: CrossingStyle;
  fontFamily: 'serif' | 'sans';
  scale: number;
  aspectRatio?: ExportAspectRatio;
  customAspectWidth?: number;
  customAspectHeight?: number;
  aspectFitMode?: ExportAspectFitMode;
  cropOffsetX?: number;
  cropOffsetY?: number;
  cropZoom?: number;
}

export interface CodeExportOptions {
  standard: SymbolStandard;
  standalone: boolean;
  crossingStyle: CrossingStyle;
  unitScaleCm: number;
}
