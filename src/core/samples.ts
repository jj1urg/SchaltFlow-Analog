import { ProjectDocument, SheetDocument } from './types';

function createInvertingAmpSheet(): SheetDocument {
  return {
    id: 'sheet_inv_amp',
    name: '反転増幅回路',
    components: [
      {
        id: 'vin',
        type: 'PORT',
        x: 120,
        y: 220,
        rotation: 0,
        refDes: 'V_{in}',
        value: '',
        props: {
          showRefDes: true,
          showValue: false,
          labelPosition: 'left',
          sim: {
            portMode: 'source',
            waveform: 'dc',
            dcValue: 1,
            amplitude: 1,
            frequency: 1000,
            dcOffset: 0,
            acMagnitude: 1,
            acPhaseDeg: 0,
          },
        },
      },
      {
        id: 'r1',
        type: 'RESISTOR',
        x: 220,
        y: 220,
        rotation: 0,
        refDes: 'R_1',
        value: '10k\\Omega',
        props: { showRefDes: true, showValue: true, labelPosition: 'top' },
      },
      {
        id: 'rf',
        type: 'RESISTOR',
        x: 380,
        y: 120,
        rotation: 0,
        refDes: 'R_f',
        value: '100k\\Omega',
        props: { showRefDes: true, showValue: true, labelPosition: 'top' },
      },
      {
        id: 'u1',
        type: 'OPAMP',
        x: 380,
        y: 240,
        rotation: 0,
        refDes: 'U_1',
        value: '',
        props: {
          showRefDes: true,
          showValue: false,
          opampSwapInputs: false,
          opampPowerPins: false,
          labelPosition: 'bottom',
        },
      },
      {
        id: 'gnd1',
        type: 'GND',
        x: 280,
        y: 320,
        rotation: 0,
        refDes: 'GND',
        value: '',
        props: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
      },
      {
        id: 'vout',
        type: 'PORT',
        x: 520,
        y: 240,
        rotation: 0,
        refDes: 'V_{out}',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
    ],
    wires: [
      {
        id: 'w1',
        from: { componentId: 'vin', pinId: 'p' },
        to: { componentId: 'r1', pinId: '1' },
        points: [
          { x: 120, y: 220 },
          { x: 180, y: 220 },
        ],
      },
      {
        id: 'w2',
        from: { componentId: 'r1', pinId: '2' },
        to: { componentId: 'u1', pinId: 'in_top' },
        points: [
          { x: 260, y: 220 },
          { x: 320, y: 220 },
        ],
      },
      {
        id: 'w3',
        from: { componentId: 'rf', pinId: '1' },
        points: [
          { x: 340, y: 120 },
          { x: 280, y: 120 },
          { x: 280, y: 220 },
        ],
      },
      {
        id: 'w4',
        from: { componentId: 'rf', pinId: '2' },
        points: [
          { x: 420, y: 120 },
          { x: 480, y: 120 },
          { x: 480, y: 240 },
        ],
      },
      {
        id: 'w5',
        from: { componentId: 'u1', pinId: 'out' },
        to: { componentId: 'vout', pinId: 'p' },
        points: [
          { x: 440, y: 240 },
          { x: 520, y: 240 },
        ],
      },
      {
        id: 'w6',
        from: { componentId: 'u1', pinId: 'in_bot' },
        to: { componentId: 'gnd1', pinId: 'gnd' },
        points: [
          { x: 320, y: 260 },
          { x: 280, y: 260 },
          { x: 280, y: 300 },
        ],
      },
    ],
  };
}

function createRcLpfSheet(): SheetDocument {
  return {
    id: 'sheet_rc_lpf',
    name: 'RC ローパスフィルタ',
    components: [
      {
        id: 'vs',
        type: 'AC_VOLTAGE',
        x: 160,
        y: 220,
        rotation: 0,
        refDes: 'v_{in}',
        value: 'v_{in}(t)',
        props: { showRefDes: false, showValue: true, labelPosition: 'left' },
      },
      {
        id: 'r1',
        type: 'RESISTOR',
        x: 280,
        y: 140,
        rotation: 0,
        refDes: 'R_1',
        value: '1k\\Omega',
        props: { showRefDes: true, showValue: true, labelPosition: 'top' },
      },
      {
        id: 'c1',
        type: 'CAPACITOR',
        x: 380,
        y: 220,
        rotation: 90,
        refDes: 'C_1',
        value: '100nF',
        props: { showRefDes: true, showValue: true, labelPosition: 'right' },
      },
      {
        id: 'vout',
        type: 'PORT',
        x: 460,
        y: 140,
        rotation: 0,
        refDes: 'v_{out}',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
      {
        id: 'gnd1',
        type: 'GND',
        x: 280,
        y: 340,
        rotation: 0,
        refDes: 'GND',
        value: '',
        props: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
      },
      {
        id: 'i1',
        type: 'CURRENT_ARROW',
        x: 200,
        y: 120,
        rotation: 0,
        refDes: 'i(t)',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'top' },
      },
    ],
    wires: [
      {
        id: 'w1',
        from: { componentId: 'vs', pinId: 'pos' },
        to: { componentId: 'r1', pinId: '1' },
        points: [
          { x: 160, y: 180 },
          { x: 160, y: 140 },
          { x: 240, y: 140 },
        ],
      },
      {
        id: 'w2',
        from: { componentId: 'r1', pinId: '2' },
        to: { componentId: 'vout', pinId: 'p' },
        points: [
          { x: 320, y: 140 },
          { x: 460, y: 140 },
        ],
      },
      {
        id: 'w3',
        from: { componentId: 'c1', pinId: '1' },
        points: [
          { x: 380, y: 180 },
          { x: 380, y: 140 },
        ],
      },
      {
        id: 'w4',
        from: { componentId: 'vs', pinId: 'neg' },
        to: { componentId: 'c1', pinId: '2' },
        points: [
          { x: 160, y: 260 },
          { x: 160, y: 300 },
          { x: 380, y: 300 },
          { x: 380, y: 260 },
        ],
      },
      {
        id: 'w5',
        from: { componentId: 'gnd1', pinId: 'gnd' },
        points: [
          { x: 280, y: 320 },
          { x: 280, y: 300 },
        ],
      },
    ],
  };
}

function createCmosInverterSheet(): SheetDocument {
  return {
    id: 'sheet_cmos_inv',
    name: 'CMOS インバータ',
    components: [
      {
        id: 'vdd',
        type: 'VCC',
        x: 340,
        y: 80,
        rotation: 0,
        refDes: 'V_{DD}',
        value: '',
        props: {
          showRefDes: true,
          showValue: false,
          vccStyle: 'bar',
          labelPosition: 'top',
          sim: { dcValue: 5 },
        },
      },
      {
        id: 'mp',
        type: 'MOSFET_P',
        x: 320,
        y: 160,
        rotation: 0,
        flipY: true,
        refDes: 'M_p',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
      {
        id: 'mn',
        type: 'MOSFET_N',
        x: 320,
        y: 280,
        rotation: 0,
        refDes: 'M_n',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
      {
        id: 'gnd',
        type: 'GND',
        x: 340,
        y: 360,
        rotation: 0,
        refDes: 'GND',
        value: '',
        props: { showRefDes: false, showValue: false, labelPosition: 'hidden' },
      },
      {
        id: 'vin',
        type: 'PORT',
        x: 180,
        y: 220,
        rotation: 0,
        refDes: 'V_{in}',
        value: '',
        props: {
          showRefDes: true,
          showValue: false,
          labelPosition: 'left',
          sim: {
            portMode: 'source',
            waveform: 'pulse',
            dcValue: 0,
            pulseLow: 0,
            pulseHigh: 5,
            frequency: 1000,
            dutyCycle: 0.5,
            acMagnitude: 1,
            acPhaseDeg: 0,
          },
        },
      },
      {
        id: 'vout',
        type: 'PORT',
        x: 440,
        y: 220,
        rotation: 0,
        refDes: 'V_{out}',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
    ],
    wires: [
      {
        id: 'w1',
        from: { componentId: 'vdd', pinId: 'vcc' },
        to: { componentId: 'mp', pinId: 's' },
        points: [
          { x: 340, y: 100 },
          { x: 340, y: 120 },
        ],
      },
      {
        id: 'w2',
        from: { componentId: 'mp', pinId: 'd' },
        to: { componentId: 'mn', pinId: 'd' },
        points: [
          { x: 340, y: 200 },
          { x: 340, y: 240 },
        ],
      },
      {
        id: 'w3',
        from: { componentId: 'mn', pinId: 's' },
        to: { componentId: 'gnd', pinId: 'gnd' },
        points: [
          { x: 340, y: 320 },
          { x: 340, y: 340 },
        ],
      },
      {
        id: 'w4',
        from: { componentId: 'mp', pinId: 'g' },
        to: { componentId: 'mn', pinId: 'g' },
        points: [
          { x: 280, y: 160 },
          { x: 240, y: 160 },
          { x: 240, y: 280 },
          { x: 280, y: 280 },
        ],
      },
      {
        id: 'w5',
        from: { componentId: 'vin', pinId: 'p' },
        points: [
          { x: 180, y: 220 },
          { x: 240, y: 220 },
        ],
      },
      {
        id: 'w6',
        from: { componentId: 'vout', pinId: 'p' },
        points: [
          { x: 440, y: 220 },
          { x: 340, y: 220 },
        ],
      },
    ],
  };
}

function createFeedbackControlSheet(): SheetDocument {
  return {
    id: 'sheet_ctrl',
    name: 'フィードバック制御系',
    components: [
      {
        id: 'r_in',
        type: 'PORT',
        x: 100,
        y: 180,
        rotation: 0,
        refDes: 'R(s)',
        value: '',
        props: {
          showRefDes: true,
          showValue: false,
          labelPosition: 'left',
          sim: {
            portMode: 'source',
            waveform: 'pulse',
            dcValue: 1,
            pulseLow: 0,
            pulseHigh: 1,
            frequency: 0.2,
            dutyCycle: 0.99,
            acMagnitude: 1,
            acPhaseDeg: 0,
          },
        },
      },
      {
        id: 'sum',
        type: 'CTRL_SUM',
        x: 200,
        y: 180,
        rotation: 0,
        refDes: '',
        value: '',
        props: {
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
      {
        id: 'c_blk',
        type: 'CTRL_BLOCK',
        x: 340,
        y: 180,
        rotation: 0,
        refDes: '',
        value: 'C(s)',
        props: {
          showRefDes: false,
          showValue: true,
          labelPosition: 'auto',
          sim: { ctrlNum: '2, 8', ctrlDen: '1, 0' },
        },
      },
      {
        id: 'g_blk',
        type: 'CTRL_BLOCK',
        x: 500,
        y: 180,
        rotation: 0,
        refDes: '',
        value: 'G(s)',
        props: {
          showRefDes: false,
          showValue: true,
          labelPosition: 'auto',
          sim: { ctrlNum: '1', ctrlDen: '0.2, 1' },
        },
      },
      {
        id: 'h_blk',
        type: 'CTRL_BLOCK',
        x: 420,
        y: 300,
        rotation: 180,
        refDes: '',
        value: 'H(s)',
        props: {
          showRefDes: false,
          showValue: true,
          labelPosition: 'auto',
          sim: { ctrlNum: '1', ctrlDen: '1' },
        },
      },
      {
        id: 'y_out',
        type: 'PORT',
        x: 640,
        y: 180,
        rotation: 0,
        refDes: 'Y(s)',
        value: '',
        props: { showRefDes: true, showValue: false, labelPosition: 'right' },
      },
    ],
    wires: [
      {
        id: 'w1',
        from: { componentId: 'r_in', pinId: 'p' },
        to: { componentId: 'sum', pinId: 'left' },
        points: [
          { x: 100, y: 180 },
          { x: 160, y: 180 },
        ],
      },
      {
        id: 'w2',
        from: { componentId: 'sum', pinId: 'right' },
        to: { componentId: 'c_blk', pinId: 'in' },
        netLabel: 'E(s)',
        points: [
          { x: 240, y: 180 },
          { x: 280, y: 180 },
        ],
      },
      {
        id: 'w3',
        from: { componentId: 'c_blk', pinId: 'out' },
        to: { componentId: 'g_blk', pinId: 'in' },
        netLabel: 'U(s)',
        points: [
          { x: 400, y: 180 },
          { x: 440, y: 180 },
        ],
      },
      {
        id: 'w4',
        from: { componentId: 'g_blk', pinId: 'out' },
        to: { componentId: 'y_out', pinId: 'p' },
        points: [
          { x: 560, y: 180 },
          { x: 640, y: 180 },
        ],
      },
      {
        id: 'w5',
        from: { componentId: 'h_blk', pinId: 'in' },
        points: [
          { x: 480, y: 300 },
          { x: 600, y: 300 },
          { x: 600, y: 180 },
        ],
      },
      {
        id: 'w6',
        from: { componentId: 'h_blk', pinId: 'out' },
        to: { componentId: 'sum', pinId: 'bottom' },
        points: [
          { x: 360, y: 300 },
          { x: 200, y: 300 },
          { x: 200, y: 220 },
        ],
      },
    ],
  };
}

export function createSampleProject(): ProjectDocument {
  const s1 = createInvertingAmpSheet();
  const s2 = createRcLpfSheet();
  const s3 = createCmosInverterSheet();
  const s4 = createFeedbackControlSheet();
  return {
    version: 1,
    name: 'Sample Schematics',
    activeSheetId: s1.id,
    openTabIds: [s1.id, s2.id, s3.id, s4.id],
    sheets: {
      [s1.id]: s1,
      [s2.id]: s2,
      [s3.id]: s3,
      [s4.id]: s4,
    },
    settings: {
      standard: 'iec',
      canvasTheme: 'paper',
      routeMode: 'grid',
      crossingStyle: 'straight',
      gridSize: 20,
      showGrid: true,
      showPinDots: true,
      inputMode: 'auto',
    },
  };
}
